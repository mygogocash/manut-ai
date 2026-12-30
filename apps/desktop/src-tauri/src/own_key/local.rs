//! Local model discovery, version and network-exposure checks, context sizing, and memory recommendations (item 397).
//!
//! Security and safety invariants (S1, S8, S9):
//! - Probes ONLY on demand (when Settings opens or the person presses "Find a model on this computer").
//! - Talks to Ollama at `http://127.0.0.1:11434` and LM Studio at `http://127.0.0.1:1234` using the IP literal
//!   `127.0.0.1`, NEVER `localhost`. Every curl call uses `--noproxy *`, `--proto =http`, `--max-redirs 0`, a 2-second
//!   timeout, stripped proxy/CA env vars, and ZERO auth/key headers.
//! - Refuses Ollama older than `0.17.1` (CVE-2026-7482: heap out-of-bounds read in the GGUF loader).
//! - Probes this computer's own non-loopback IPv4 interface address on the same port (read-only, no key, no body) and
//!   warns if other machines on the network can reach the server.
//! - Flags any Ollama model in `/api/tags` carrying `remote_host` or `remote_model` as `cloud: true` ("Ollama Cloud")
//!   so it is never labelled "on this computer" and requires explicit S9 consent before use.
//! - Computes `options.num_ctx` for Ollama's `/api/chat` and refuses with `Failure::PromptTooLong` if the prompt plus
//!   minimum reply room does not fit in the model's context window.
//! - Never installs, starts, downloads, or deletes any model.

use super::catalog::Catalog;
use super::limits::estimate_input_tokens;
use super::store::{has_consent_for_note, record_consent, upsert_local_connection, KeyStore, LimitConfig, LimitMode, OsKeyStore};
use super::{Failure, Line, MAX_TOKENS, STATUS_MARK, STRIPPED_CURL_ENV};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::Ipv4Addr;
use std::path::Path;
use std::process::{Command, Stdio};

pub const OLLAMA_ORIGIN: &str = "http://127.0.0.1:11434";
pub const LMSTUDIO_ORIGIN: &str = "http://127.0.0.1:1234";
pub const OLLAMA_PORT: u16 = 11434;
pub const LMSTUDIO_PORT: u16 = 1234;

/// Minimum safe Ollama version: fixes CVE-2026-7482 (checked 2026-12-27 against Ollama / Debian / Snyk advisories).
pub const MIN_OLLAMA_VERSION: (u64, u64, u64) = (0, 17, 1);
pub const MIN_OLLAMA_VERSION_STR: &str = "0.17.1";

const MAX_LOCAL_BODY: usize = 512 * 1024;
const MAX_SHOW_MODELS: usize = 24;
const MAX_MODEL_ID_LEN: usize = 160;

/// Target `options.num_ctx` requested from Ollama `/api/chat` when the model supports at least that much, so a small
/// server default never silently truncates Manut's instructions.
pub const TARGET_LOCAL_NUM_CTX: u64 = 16_384;
/// Upper ceiling on requested `num_ctx` to avoid requesting excessive KV cache on huge-context models.
pub const MAX_LOCAL_NUM_CTX: u64 = 65_536;
/// Minimum tokens reserved for the reply when checking whether a prompt fits.
pub const MIN_LOCAL_REPLY_TOKENS: u64 = 512;
/// Conservative context fallback when a local server does not report the model's context window.
pub const DEFAULT_UNKNOWN_LOCAL_CTX: u64 = 8_192;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedLocalModel {
    pub tag: String,
    pub name: String,
    pub purpose: String,
    pub source_url: String,
    pub checked_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecommendation {
    /// `"small"` (< 32 GB), `"medium"` (32-47 GB), or `"large"` (>= 48 GB).
    pub tier: String,
    pub suggested_models: Vec<SuggestedLocalModel>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelInfo {
    pub id: String,
    pub name: String,
    /// True when `/api/tags` contains `remote_host` or `remote_model` (runs in Ollama's cloud, never "on this computer").
    pub cloud: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_tokens: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerReport {
    pub provider: String,
    /// `"ready"`, `"old_version"`, `"not_found"`, `"timeout"`, or `"error"`.
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_version: Option<String>,
    pub exposed_on_network: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exposed_address: Option<String>,
    pub models: Vec<LocalModelInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalScanResult {
    pub memory_gb: Option<u64>,
    pub recommendation: MemoryRecommendation,
    pub servers: Vec<LocalServerReport>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum LocalHttpOutcome {
    Ok { status: u16, body: String },
    NotFound,
    Timeout,
    Error,
}

/// Validates a SemVer 2.0 dot-separated prerelease or build-metadata identifier list (`[0-9A-Za-z-]+`).
fn valid_semver_ident_list(s: &str) -> bool {
    !s.is_empty()
        && s.split('.').all(|ident| {
            !ident.is_empty() && ident.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

/// Parses a semver version string (such as `"0.17.1"`, `"v0.17.2"`, or `"0.17.1-rc1"`), returning
/// `(major, minor, patch, is_prerelease)`. Returns `None` on malformed input (including empty prerelease suffixes
/// such as `"0.17.1-"` or empty/invalid build metadata such as `"0.17.1+"`) so callers fail closed.
pub fn parse_semver_triple(raw: &str) -> Option<(u64, u64, u64, bool)> {
    let trimmed = raw.trim();
    let trimmed = trimmed.strip_prefix('v').or_else(|| trimmed.strip_prefix('V')).unwrap_or(trimmed);
    if trimmed.is_empty() {
        return None;
    }
    let (before_build, build) = match trimmed.split_once('+') {
        Some((left, right)) => (left, Some(right)),
        None => (trimmed, None),
    };
    if let Some(meta) = build {
        if !valid_semver_ident_list(meta) {
            return None;
        }
    }
    let (core, is_pre) = match before_build.split_once('-') {
        Some((c, pre)) => {
            if !valid_semver_ident_list(pre) {
                return None;
            }
            (c, true)
        }
        None => (before_build, false),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch, is_pre))
}

/// Returns `true` iff `raw` is Ollama `>= 0.17.1` (non-prerelease for exact 0.17.1). Fails closed on invalid strings.
pub fn is_ollama_version_safe(raw: &str) -> bool {
    let Some((maj, min, pat, is_pre)) = parse_semver_triple(raw) else {
        return false;
    };
    match (maj, min, pat).cmp(&MIN_OLLAMA_VERSION) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Equal => !is_pre,
        std::cmp::Ordering::Less => false,
    }
}

/// Sanitizes an untrusted server version string before returning it to the UI (S8): accepts only bounded ASCII semver
/// tokens so a poisoned local server cannot inject URLs or spoofed messages into the refusal alert.
pub(crate) fn sanitize_version_display(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 32
        || !trimmed.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
        || parse_semver_triple(trimmed).is_none()
    {
        return None;
    }
    Some(trimmed.to_owned())
}

/// Validates a discovered or user-selected local model id: non-empty, bounded length, no control chars or whitespace.
pub fn valid_local_model_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_MODEL_ID_LEN
        && id.bytes().all(|b| b > 0x20 && b < 0x7f && b != b'"' && b != b'\\')
}

/// Total physical RAM in whole GiB (rounded), read-only with no subprocesses or new crates.
pub fn system_memory_gb() -> Option<u64> {
    #[cfg(target_os = "macos")]
    {
        let mut mem: u64 = 0;
        let mut size = std::mem::size_of::<u64>();
        let mut mib = [libc::CTL_HW, libc::HW_MEMSIZE];
        // SAFETY: `mib` has length 2 and `mem`/`size` point to valid initialized stack storage.
        let rc = unsafe {
            libc::sysctl(
                mib.as_mut_ptr(),
                2,
                (&mut mem as *mut u64).cast::<libc::c_void>(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if rc == 0 && mem > 0 {
            let gib = 1024u64 * 1024 * 1024;
            return Some((mem + gib / 2) / gib);
        }
        None
    }
    #[cfg(target_os = "linux")]
    {
        let text = std::fs::read_to_string("/proc/meminfo").ok()?;
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("MemTotal:") {
                let kb = rest.split_whitespace().next()?.parse::<u64>().ok()?;
                let gib_kb = 1024u64 * 1024;
                return Some((kb + gib_kb / 2) / gib_kb);
            }
        }
        None
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

/// Suggests local model capability by physical memory (item 397):
/// - under 32 GB: sorting and short summaries only;
/// - from 32 GB: Gemma 4 26B (`gemma4:26b`) for Thai drafts;
/// - from 48 GB: Qwen4 35B A3B (`qwen4:35b-a3b`) and Gemma 4 26B.
pub fn recommend_for_memory_gb(memory_gb: Option<u64>) -> MemoryRecommendation {
    let gb = memory_gb.unwrap_or(0);
    if gb >= 48 {
        MemoryRecommendation {
            tier: "large".into(),
            suggested_models: vec![
                SuggestedLocalModel {
                    tag: "qwen4:35b-a3b".into(),
                    name: "Qwen4 35B A3B".into(),
                    purpose: "thai_drafts_strong".into(),
                    source_url: "https://ollama.com/library/qwen4".into(),
                    checked_at: "2026-12-27".into(),
                },
                SuggestedLocalModel {
                    tag: "gemma4:26b".into(),
                    name: "Gemma 4 26B".into(),
                    purpose: "thai_drafts".into(),
                    source_url: "https://ollama.com/library/gemma4".into(),
                    checked_at: "2026-12-27".into(),
                },
            ],
        }
    } else if gb >= 32 {
        MemoryRecommendation {
            tier: "medium".into(),
            suggested_models: vec![SuggestedLocalModel {
                tag: "gemma4:26b".into(),
                name: "Gemma 4 26B".into(),
                purpose: "thai_drafts".into(),
                source_url: "https://ollama.com/library/gemma4".into(),
                checked_at: "2026-12-27".into(),
            }],
        }
    } else {
        MemoryRecommendation { tier: "small".into(), suggested_models: Vec::new() }
    }
}

/// Plans `num_ctx` and `max_reply_tokens` for a local model call, refusing with `Failure::PromptTooLong` when the
/// prompt plus minimum reply budget does not fit inside the effective context window (`available.min(MAX_LOCAL_NUM_CTX)`),
/// and guaranteeing `input_est + max_reply <= num_ctx` so Ollama never evicts Manut's instructions mid-reply.
pub fn plan_local_context(system: &str, lines: &[Line], known_context_tokens: Option<u64>) -> Result<(u64, u32), Failure> {
    let available = known_context_tokens.filter(|&c| c > 0).unwrap_or(DEFAULT_UNKNOWN_LOCAL_CTX);
    let effective_max = available.min(MAX_LOCAL_NUM_CTX);
    let input_est = estimate_input_tokens(system, lines);
    if input_est.saturating_add(MIN_LOCAL_REPLY_TOKENS) > effective_max {
        return Err(Failure::PromptTooLong);
    }
    let desired = input_est
        .saturating_add(MAX_TOKENS as u64)
        .max(TARGET_LOCAL_NUM_CTX)
        .min(effective_max);
    let max_reply = desired.saturating_sub(input_est).min(MAX_TOKENS as u64).max(1) as u32;
    Ok((desired, max_reply))
}

const MAX_LAN_INTERFACES: usize = 8;

/// Discovers all active non-loopback, non-link-local IPv4 addresses on this computer (private RFC1918 addresses first,
/// bounded to `MAX_LAN_INTERFACES`), so multi-interface hosts (VPN/Docker + Wi-Fi) and Windows still detect LAN-open
/// local model servers. Never reads environment variables or files.
pub fn discover_local_lan_ipv4s() -> Vec<Ipv4Addr> {
    #[cfg(unix)]
    {
        let mut ifap: *mut libc::ifaddrs = std::ptr::null_mut();
        // SAFETY: `ifap` is a valid out-pointer; freed via `freeifaddrs` below.
        if unsafe { libc::getifaddrs(&mut ifap) } != 0 || ifap.is_null() {
            return Vec::new();
        }
        let mut private_ips = Vec::new();
        let mut other_ips = Vec::new();
        let mut cur = ifap;
        while !cur.is_null() {
            // SAFETY: `cur` is a valid node in the linked list returned by `getifaddrs`.
            let ifa = unsafe { &*cur };
            let is_up = (ifa.ifa_flags as i32 & libc::IFF_UP) != 0;
            let is_loop = (ifa.ifa_flags as i32 & libc::IFF_LOOPBACK) != 0;
            if is_up && !is_loop && !ifa.ifa_addr.is_null() {
                // SAFETY: checking `sa_family` before casting to `sockaddr_in`.
                let family = unsafe { (*ifa.ifa_addr).sa_family } as i32;
                if family == libc::AF_INET {
                    // SAFETY: `sa_family == AF_INET` guarantees `sockaddr_in` layout.
                    let sin = unsafe { &*(ifa.ifa_addr.cast::<libc::sockaddr_in>()) };
                    let ip = Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr));
                    if !ip.is_loopback() && !ip.is_unspecified() && !ip.is_link_local() {
                        if ip.is_private() {
                            if !private_ips.contains(&ip) {
                                private_ips.push(ip);
                            }
                        } else if !other_ips.contains(&ip) {
                            other_ips.push(ip);
                        }
                    }
                }
            }
            cur = ifa.ifa_next;
        }
        // SAFETY: `ifap` was returned by `getifaddrs`.
        unsafe { libc::freeifaddrs(ifap) };
        private_ips.extend(other_ips);
        private_ips.truncate(MAX_LAN_INTERFACES);
        private_ips
    }
    #[cfg(not(unix))]
    {
        // Routing-table lookup via an unconnected-style UDP socket bind+connect sends zero packets and needs no crate.
        if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
            if sock.connect("192.0.2.1:80").is_ok() {
                if let Ok(std::net::SocketAddr::V4(addr)) = sock.local_addr() {
                    let ip = *addr.ip();
                    if !ip.is_loopback() && !ip.is_unspecified() && !ip.is_link_local() {
                        return vec![ip];
                    }
                }
            }
        }
        Vec::new()
    }
}

/// Validates a plain-http local probe URL: permits ONLY `http://127.0.0.1:<port>/<path>` (never `localhost`) or,
/// exclusively for the read-only LAN exposure check with `body.is_none()`, `http://<lan_ip>:<port>/<path>`.
pub(crate) fn validate_local_probe_url(url: &str, allow_lan_ipv4: Option<Ipv4Addr>, has_body: bool) -> bool {
    if url.is_empty() || url.bytes().any(|b| b < 0x20 || b == b'"' || b == b' ' || b == 0x7f) {
        return false;
    }
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let Some((authority, path)) = rest.split_once('/') else {
        return false;
    };
    if path.contains("..") {
        return false;
    }
    let Some((host, port_str)) = authority.rsplit_once(':') else {
        return false;
    };
    let Ok(port) = port_str.parse::<u16>() else {
        return false;
    };
    if port == 0 {
        return false;
    }
    if host == "127.0.0.1" {
        return true;
    }
    if !has_body {
        if let (Some(allowed), Ok(parsed)) = (allow_lan_ipv4, host.parse::<Ipv4Addr>()) {
            return parsed == allowed;
        }
    }
    false
}

/// Executes a bounded 2-second plain-http local probe via system `curl --noproxy * --proto =http`, with zero auth
/// headers and stripped proxy/CA env vars (S1, S8).
fn local_curl(url: &str, body: Option<&str>, allow_lan_ipv4: Option<Ipv4Addr>) -> LocalHttpOutcome {
    if !validate_local_probe_url(url, allow_lan_ipv4, body.is_some()) {
        return LocalHttpOutcome::Error;
    }
    let mut config = String::with_capacity(256 + url.len() * 2 + body.map_or(0, crate::api_link::config_body_room));
    crate::api_link::config_line(&mut config, "url", url);
    if let Some(b) = body {
        crate::api_link::config_line(&mut config, "request", "POST");
        crate::api_link::config_line(&mut config, "header", "Content-Type: application/json");
        crate::api_link::config_body(&mut config, b);
    }

    let mut cmd = Command::new(crate::api_link::curl_program());
    cmd.args([
        "-q",
        "--silent",
        "--show-error",
        "--globoff",
        "--noproxy",
        "*",
        "--proto",
        "=http",
        "--max-redirs",
        "0",
        "--connect-timeout",
        "2",
        "--max-time",
        "2",
        "--write-out",
        "\\n__manut_status__:%{http_code}",
        "--config",
        "-",
    ]);
    for var in STRIPPED_CURL_ENV {
        cmd.env_remove(var);
    }
    let mut child = match cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() {
        Ok(c) => c,
        Err(_) => return LocalHttpOutcome::Error,
    };
    let wrote = child.stdin.take().is_some_and(|mut s| s.write_all(config.as_bytes()).is_ok());
    if !wrote {
        let _ = child.kill();
        let _ = child.wait();
        return LocalHttpOutcome::Error;
    }

    let mut status: Option<u16> = None;
    let mut out = String::new();
    let mut overflow = false;
    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut raw = Vec::new();
            let n = match reader.by_ref().take((MAX_LOCAL_BODY + 1) as u64).read_until(b'\n', &mut raw) {
                Ok(n) => n,
                Err(_) => break,
            };
            if n == 0 {
                break;
            }
            let line = String::from_utf8_lossy(&raw);
            if let Some(code) = line.strip_prefix(STATUS_MARK) {
                status = code.trim().parse::<u16>().ok();
            } else if out.len() + line.len() <= MAX_LOCAL_BODY {
                out.push_str(&line);
            } else {
                overflow = true;
            }
        }
    }
    let exit_code = child.wait().ok().and_then(|s| s.code());
    if overflow {
        return LocalHttpOutcome::Error;
    }
    match (status, exit_code) {
        (_, Some(28)) => LocalHttpOutcome::Timeout,
        (Some(s), Some(0)) if s != 0 => LocalHttpOutcome::Ok { status: s, body: out },
        (_, Some(7)) => LocalHttpOutcome::NotFound,
        (Some(s), _) if s != 0 => LocalHttpOutcome::Ok { status: s, body: out },
        _ => LocalHttpOutcome::Error,
    }
}

/// Checks whether a server answers on any of `lan_probes` (this computer's own network addresses on the same port).
fn check_lan_exposure_many(lan_probes: &[(String, Option<Ipv4Addr>)], probe_path: &str) -> (bool, Option<String>) {
    for (origin, allow_ip) in lan_probes {
        let url = format!("{}{}", origin.trim_end_matches('/'), probe_path);
        match local_curl(&url, None, *allow_ip) {
            LocalHttpOutcome::Ok { status, .. } if (200..500).contains(&status) => {
                let addr = origin.strip_prefix("http://").unwrap_or(origin).to_owned();
                return (true, Some(addr));
            }
            _ => {}
        }
    }
    (false, None)
}

/// Extracts context length from Ollama's `/api/show` JSON (`model_info["*.context_length"]` or `parameters` `num_ctx`).
pub fn parse_ollama_show_context(body: &str) -> Option<u64> {
    let v: Value = serde_json::from_str(body).ok()?;
    let mut from_params: Option<u64> = None;
    if let Some(params) = v.get("parameters").and_then(Value::as_str) {
        for line in params.lines() {
            let mut parts = line.split_whitespace();
            if parts.next() == Some("num_ctx") {
                if let Some(n) = parts.next().and_then(|s| s.parse::<u64>().ok()).filter(|&n| n > 0) {
                    from_params = Some(n);
                }
            }
        }
    }
    let mut from_info: Option<u64> = None;
    if let Some(info) = v.get("model_info").and_then(Value::as_object) {
        for (k, val) in info {
            if k.ends_with(".context_length") || k == "context_length" {
                if let Some(n) = val.as_u64().filter(|&n| n > 0) {
                    from_info = Some(n);
                    break;
                }
            }
        }
    }
    match (from_info, from_params) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    }
}

/// Parses Ollama's `/api/tags` JSON, flagging any model with non-empty `remote_host` or `remote_model` as cloud-backed.
pub fn parse_ollama_tags(body: &str) -> Option<Vec<LocalModelInfo>> {
    let v: Value = serde_json::from_str(body).ok()?;
    let models = v.get("models")?.as_array()?;
    let mut out = Vec::new();
    for entry in models {
        let id = entry
            .get("model")
            .and_then(Value::as_str)
            .or_else(|| entry.get("name").and_then(Value::as_str))
            .map(str::trim)
            .unwrap_or("");
        if !valid_local_model_id(id) {
            continue;
        }
        let remote_host = entry
            .get("remote_host")
            .and_then(Value::as_str)
            .or_else(|| entry.pointer("/details/remote_host").and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let remote_model = entry
            .get("remote_model")
            .and_then(Value::as_str)
            .or_else(|| entry.pointer("/details/remote_model").and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let cloud = remote_host.is_some() || remote_model.is_some();
        out.push(LocalModelInfo {
            id: id.to_owned(),
            name: id.to_owned(),
            cloud,
            remote_host,
            context_tokens: None,
        });
    }
    Some(out)
}

/// Verifies Ollama at `origin` is reachable and at least version `0.17.1` (CVE-2026-7482).
pub fn verify_ollama_version_at(origin: &str) -> Result<String, Failure> {
    let url = format!("{}/api/version", origin.trim_end_matches('/'));
    match local_curl(&url, None, None) {
        LocalHttpOutcome::Ok { status: 200, body } => {
            let ver = serde_json::from_str::<Value>(&body)
                .ok()
                .and_then(|v| v.get("version").and_then(Value::as_str).map(str::to_owned))
                .unwrap_or_default();
            if is_ollama_version_safe(&ver) {
                Ok(ver)
            } else {
                Err(Failure::OldVersion)
            }
        }
        LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => Err(Failure::Offline),
        _ => Err(Failure::Failed),
    }
}

/// Verifies Ollama at `origin` is `>= 0.17.1`, looks up `model_id` in `/api/tags`, and authoritatively returns
/// `(cloud_backed, discovered_context_tokens)` so neither a client nor a post-save tag swap can hide Ollama Cloud.
pub fn verify_ollama_model_at(origin: &str, model_id: &str) -> Result<(bool, Option<u64>), Failure> {
    let base = origin.trim_end_matches('/');
    verify_ollama_version_at(base)?;
    let tags_url = format!("{base}/api/tags");
    let models = match local_curl(&tags_url, None, None) {
        LocalHttpOutcome::Ok { status: 200, body } => parse_ollama_tags(&body).ok_or(Failure::Failed)?,
        LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => return Err(Failure::Offline),
        _ => return Err(Failure::Failed),
    };
    let found = models.into_iter().find(|m| m.id == model_id).ok_or(Failure::Model)?;
    let ctx = if found.cloud {
        None
    } else {
        let show_url = format!("{base}/api/show");
        let req = json!({"model": found.id}).to_string();
        match local_curl(&show_url, Some(&req), None) {
            LocalHttpOutcome::Ok { status: 200, body } => parse_ollama_show_context(&body),
            _ => None,
        }
    };
    Ok((found.cloud, ctx))
}

/// Bounded 2-second test for a local provider (`ollama`, `lmstudio`, or custom `local: true` catalog row).
pub fn test_local_at(catalog: &Catalog, provider_id: &str, origin_override: Option<&str>) -> &'static str {
    if provider_id == "ollama" {
        let base = origin_override.unwrap_or(OLLAMA_ORIGIN).trim_end_matches('/');
        if let Err(f) = verify_ollama_version_at(base) {
            return f.word();
        }
        return match local_curl(&format!("{base}/api/tags"), None, None) {
            LocalHttpOutcome::Ok { status: 200, .. } => "ok",
            LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => Failure::Offline.word(),
            _ => Failure::Failed.word(),
        };
    }
    if provider_id == "lmstudio" {
        let base = origin_override.unwrap_or(LMSTUDIO_ORIGIN).trim_end_matches('/');
        let first = local_curl(&format!("{base}/api/v0/models"), None, None);
        let outcome = match first {
            LocalHttpOutcome::Ok { status: 200, .. } | LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => first,
            _ => local_curl(&format!("{base}/v1/models"), None, None),
        };
        return match outcome {
            LocalHttpOutcome::Ok { status: 200, .. } => "ok",
            LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => Failure::Offline.word(),
            _ => Failure::Failed.word(),
        };
    }
    let Some(spec) = catalog.provider(provider_id) else {
        return Failure::BadKey.word();
    };
    let url = match origin_override {
        Some(o) => format!("{}{}", o.trim_end_matches('/'), spec.paths.test.as_deref().unwrap_or(&spec.paths.models)),
        None => match catalog.endpoint_url(provider_id, "test", None) {
            Some(u) => u,
            None => return Failure::BadKey.word(),
        },
    };
    match local_curl(&url, None, None) {
        LocalHttpOutcome::Ok { status: 200, .. } => "ok",
        LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => Failure::Offline.word(),
        _ => Failure::Failed.word(),
    }
}

/// Scans an Ollama server at `origin` (always `127.0.0.1:<port>`), enforcing the 0.17.1 minimum version, checking LAN
/// exposure on `lan_probe_origin`, flagging cloud models (`remote_host`/`remote_model`), and reading context windows.
#[cfg(test)]
pub fn scan_ollama_at(origin: &str, lan_probe_origin: Option<&str>, allow_lan_ipv4: Option<Ipv4Addr>) -> LocalServerReport {
    let probes: Vec<(String, Option<Ipv4Addr>)> = lan_probe_origin
        .map(|o| vec![(o.to_owned(), allow_lan_ipv4)])
        .unwrap_or_default();
    scan_ollama_with_probes(origin, &probes)
}

fn scan_ollama_with_probes(origin: &str, lan_probes: &[(String, Option<Ipv4Addr>)]) -> LocalServerReport {
    let base = origin.trim_end_matches('/');
    let ver_url = format!("{base}/api/version");
    let version = match local_curl(&ver_url, None, None) {
        LocalHttpOutcome::Ok { status: 200, body } => serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| v.get("version").and_then(Value::as_str).map(str::to_owned)),
        LocalHttpOutcome::NotFound => {
            return LocalServerReport {
                provider: "ollama".into(),
                status: "not_found".into(),
                version: None,
                min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
                exposed_on_network: false,
                exposed_address: None,
                models: Vec::new(),
            };
        }
        LocalHttpOutcome::Timeout => {
            return LocalServerReport {
                provider: "ollama".into(),
                status: "timeout".into(),
                version: None,
                min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
                exposed_on_network: false,
                exposed_address: None,
                models: Vec::new(),
            };
        }
        _ => {
            return LocalServerReport {
                provider: "ollama".into(),
                status: "error".into(),
                version: None,
                min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
                exposed_on_network: false,
                exposed_address: None,
                models: Vec::new(),
            };
        }
    };

    let (exposed_on_network, exposed_address) = check_lan_exposure_many(lan_probes, "/api/version");

    let Some(ver_raw) = version else {
        return LocalServerReport {
            provider: "ollama".into(),
            status: "old_version".into(),
            version: None,
            min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
            exposed_on_network,
            exposed_address,
            models: Vec::new(),
        };
    };

    let safe_ver = sanitize_version_display(&ver_raw);
    if !is_ollama_version_safe(&ver_raw) {
        return LocalServerReport {
            provider: "ollama".into(),
            status: "old_version".into(),
            version: safe_ver,
            min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
            exposed_on_network,
            exposed_address,
            models: Vec::new(),
        };
    }
    let ver = safe_ver.unwrap_or(ver_raw);

    let tags_url = format!("{base}/api/tags");
    let mut models = match local_curl(&tags_url, None, None) {
        LocalHttpOutcome::Ok { status: 200, body } => match parse_ollama_tags(&body) {
            Some(list) => list,
            None => {
                return LocalServerReport {
                    provider: "ollama".into(),
                    status: "error".into(),
                    version: Some(ver),
                    min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
                    exposed_on_network,
                    exposed_address,
                    models: Vec::new(),
                };
            }
        },
        LocalHttpOutcome::Timeout => {
            return LocalServerReport {
                provider: "ollama".into(),
                status: "timeout".into(),
                version: Some(ver),
                min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
                exposed_on_network,
                exposed_address,
                models: Vec::new(),
            };
        }
        _ => {
            return LocalServerReport {
                provider: "ollama".into(),
                status: "error".into(),
                version: Some(ver),
                min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
                exposed_on_network,
                exposed_address,
                models: Vec::new(),
            };
        }
    };

    let show_url = format!("{base}/api/show");
    for m in models.iter_mut().filter(|m| !m.cloud).take(MAX_SHOW_MODELS) {
        let req = json!({"model": m.id}).to_string();
        match local_curl(&show_url, Some(&req), None) {
            LocalHttpOutcome::Ok { status: 200, body } => {
                m.context_tokens = parse_ollama_show_context(&body);
            }
            LocalHttpOutcome::Timeout => break,
            _ => {}
        }
    }

    LocalServerReport {
        provider: "ollama".into(),
        status: "ready".into(),
        version: Some(ver),
        min_version: Some(MIN_OLLAMA_VERSION_STR.into()),
        exposed_on_network,
        exposed_address,
        models,
    }
}

/// Parses LM Studio `/api/v0/models` or `/v1/models` JSON into `LocalModelInfo` entries.
pub fn parse_lmstudio_models(body: &str) -> Option<Vec<LocalModelInfo>> {
    let v: Value = serde_json::from_str(body).ok()?;
    let data = v.get("data")?.as_array()?;
    let mut out = Vec::new();
    for entry in data {
        let id = entry.get("id").and_then(Value::as_str).map(str::trim).unwrap_or("");
        if !valid_local_model_id(id) {
            continue;
        }
        // Skip embedding-only models when LM Studio reports model type.
        if entry.get("type").and_then(Value::as_str) == Some("embeddings") {
            continue;
        }
        let ctx = entry
            .get("loaded_context_length")
            .and_then(Value::as_u64)
            .or_else(|| entry.get("max_context_length").and_then(Value::as_u64))
            .filter(|&n| n > 0);
        out.push(LocalModelInfo {
            id: id.to_owned(),
            name: id.to_owned(),
            cloud: false,
            remote_host: None,
            context_tokens: ctx,
        });
    }
    Some(out)
}

/// Scans an LM Studio server at `origin` (always `127.0.0.1:<port>`), trying `/api/v0/models` for context metadata
/// before falling back to `/v1/models`, and probing LAN exposure on `lan_probe_origin`.
#[cfg(test)]
pub fn scan_lmstudio_at(origin: &str, lan_probe_origin: Option<&str>, allow_lan_ipv4: Option<Ipv4Addr>) -> LocalServerReport {
    let probes: Vec<(String, Option<Ipv4Addr>)> = lan_probe_origin
        .map(|o| vec![(o.to_owned(), allow_lan_ipv4)])
        .unwrap_or_default();
    scan_lmstudio_with_probes(origin, &probes)
}

fn scan_lmstudio_with_probes(origin: &str, lan_probes: &[(String, Option<Ipv4Addr>)]) -> LocalServerReport {
    let base = origin.trim_end_matches('/');
    let v0_url = format!("{base}/api/v0/models");
    let v1_url = format!("{base}/v1/models");

    let first = local_curl(&v0_url, None, None);
    let outcome = match first {
        LocalHttpOutcome::Ok { status: 200, ref body } if parse_lmstudio_models(body).is_some() => first,
        LocalHttpOutcome::NotFound | LocalHttpOutcome::Timeout => first,
        _ => local_curl(&v1_url, None, None),
    };

    match outcome {
        LocalHttpOutcome::Ok { status: 200, body } => {
            let (exposed_on_network, exposed_address) = check_lan_exposure_many(lan_probes, "/v1/models");
            match parse_lmstudio_models(&body) {
                Some(models) => LocalServerReport {
                    provider: "lmstudio".into(),
                    status: "ready".into(),
                    version: None,
                    min_version: None,
                    exposed_on_network,
                    exposed_address,
                    models,
                },
                None => LocalServerReport {
                    provider: "lmstudio".into(),
                    status: "error".into(),
                    version: None,
                    min_version: None,
                    exposed_on_network,
                    exposed_address,
                    models: Vec::new(),
                },
            }
        }
        LocalHttpOutcome::NotFound => LocalServerReport {
            provider: "lmstudio".into(),
            status: "not_found".into(),
            version: None,
            min_version: None,
            exposed_on_network: false,
            exposed_address: None,
            models: Vec::new(),
        },
        LocalHttpOutcome::Timeout => LocalServerReport {
            provider: "lmstudio".into(),
            status: "timeout".into(),
            version: None,
            min_version: None,
            exposed_on_network: false,
            exposed_address: None,
            models: Vec::new(),
        },
        _ => LocalServerReport {
            provider: "lmstudio".into(),
            status: "error".into(),
            version: None,
            min_version: None,
            exposed_on_network: false,
            exposed_address: None,
            models: Vec::new(),
        },
    }
}

/// On-demand scan of Ollama (`127.0.0.1:11434`) and LM Studio (`127.0.0.1:1234`) plus RAM-based recommendations.
pub fn scan_local_models() -> LocalScanResult {
    let memory_gb = system_memory_gb();
    let recommendation = recommend_for_memory_gb(memory_gb);
    let lan_ips = discover_local_lan_ipv4s();
    let ollama_probes: Vec<(String, Option<Ipv4Addr>)> = lan_ips
        .iter()
        .map(|&ip| (format!("http://{ip}:{OLLAMA_PORT}"), Some(ip)))
        .collect();
    let lms_probes: Vec<(String, Option<Ipv4Addr>)> = lan_ips
        .iter()
        .map(|&ip| (format!("http://{ip}:{LMSTUDIO_PORT}"), Some(ip)))
        .collect();
    let servers = vec![
        scan_ollama_with_probes(OLLAMA_ORIGIN, &ollama_probes),
        scan_lmstudio_with_probes(LMSTUDIO_ORIGIN, &lms_probes),
    ];
    LocalScanResult { memory_gb, recommendation, servers }
}

/// Saves a local model connection (`ollama` or `lmstudio`) without touching the OS keychain.
/// For Ollama, authoritatively checks `/api/version >= 0.17.1`, derives `cloud_backed` from `/api/tags`
/// (`remote_host`/`remote_model`), reads context from `/api/show`, and enforces `(ollama, ollama_cloud)` S9 consent.
#[allow(clippy::too_many_arguments)]
pub fn save_local_connection_at_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    provider_id: &str,
    model_id: &str,
    context_tokens: Option<u64>,
    cloud_backed: bool,
    consent_words: Option<&str>,
    ollama_origin_override: Option<&str>,
) -> Result<(), String> {
    let Some(spec) = catalog.provider(provider_id) else {
        return Err("provider".into());
    };
    if !spec.local || spec.auth.kind != "none" {
        return Err("refused".into());
    }
    let model_id = model_id.trim();
    if !valid_local_model_id(model_id) {
        return Err("model".into());
    }
    let (effective_cloud, effective_ctx) = if provider_id == "ollama" {
        let origin = ollama_origin_override.unwrap_or(OLLAMA_ORIGIN);
        let (server_cloud, server_ctx) = verify_ollama_model_at(origin, model_id).map_err(|f| f.word().to_string())?;
        (server_cloud, server_ctx.or(context_tokens.filter(|&c| c > 0)))
    } else if provider_id == "lmstudio" {
        let origin = ollama_origin_override.unwrap_or(LMSTUDIO_ORIGIN);
        let server_ctx = match local_curl(&format!("{}/api/v0/models", origin.trim_end_matches('/')), None, None) {
            LocalHttpOutcome::Ok { status: 200, body } => parse_lmstudio_models(&body)
                .and_then(|list| list.into_iter().find(|m| m.id == model_id))
                .and_then(|m| m.context_tokens),
            _ => None,
        };
        (false, server_ctx.or(context_tokens.filter(|&c| c > 0)))
    } else {
        (cloud_backed, context_tokens.filter(|&c| c > 0))
    };

    if effective_cloud {
        if let Some(words) = consent_words.map(str::trim).filter(|w| !w.is_empty()) {
            record_consent(home, catalog, provider_id, "ollama_cloud", words)?;
        } else if !has_consent_for_note(home, provider_id, "ollama_cloud")? {
            return Err("consent_required".into());
        }
    }
    let label = if effective_cloud {
        format!("Ollama Cloud ({model_id})")
    } else {
        format!("{} ({model_id})", spec.name)
    };
    let limit = LimitConfig {
        mode: LimitMode::Unlimited,
        daily_satang: None,
        monthly_satang: None,
        daily_messages: None,
    };
    upsert_local_connection(
        home,
        catalog,
        keys,
        provider_id,
        provider_id,
        &label,
        model_id,
        effective_ctx,
        effective_cloud,
        limit,
    )
}

pub fn save_local_connection(
    home: &Path,
    provider_id: &str,
    model_id: &str,
    context_tokens: Option<u64>,
    cloud_backed: bool,
    consent_words: Option<&str>,
) -> Result<(), String> {
    save_local_connection_at_with(
        home,
        Catalog::builtin(),
        &OsKeyStore,
        provider_id,
        model_id,
        context_tokens,
        cloud_backed,
        consent_words,
        None,
    )
}

#[cfg(test)]
mod semver_tests {
    use super::{is_ollama_version_safe, parse_semver_triple, sanitize_version_display};

    #[test]
    fn rejects_empty_prerelease_and_invalid_build_metadata_fail_closed() {
        for bad in [
            "",
            "   ",
            "0.17.1-",
            "0.17.1+",
            "0.17.1-+build.1",
            "0.17.1-rc1+",
            "0.17.1+a+b",
            "0.17.1+a..b",
            "0.17.1+.a",
            "0.17.1+a.",
            "0.17.1+bad!meta",
            "0.17.1+bad meta",
            "0.17.1-rc..1",
            "0.17.1-.rc1",
            "0.17.1-rc1.",
            "0.17.1-rc!",
            "vv0.17.1",
        ] {
            assert_eq!(parse_semver_triple(bad), None, "expected parse_semver_triple({bad:?}) to fail closed");
            assert!(!is_ollama_version_safe(bad), "expected is_ollama_version_safe({bad:?}) to be false");
            assert_eq!(sanitize_version_display(bad), None, "expected sanitize_version_display({bad:?}) to be None");
        }
    }

    #[test]
    fn accepts_valid_semver_with_prerelease_and_build_metadata() {
        assert_eq!(parse_semver_triple("0.17.1"), Some((0, 17, 1, false)));
        assert_eq!(parse_semver_triple("v0.17.1+build.42"), Some((0, 17, 1, false)));
        assert!(is_ollama_version_safe("0.17.1+build.42"));
        assert_eq!(parse_semver_triple("0.17.1-rc.1+sha.abc123"), Some((0, 17, 1, true)));
        assert!(!is_ollama_version_safe("0.17.1-rc.1+sha.abc123"));
        assert_eq!(parse_semver_triple("0.17.2-rc.1+sha.abc123"), Some((0, 17, 2, true)));
        assert!(is_ollama_version_safe("0.17.2-rc.1+sha.abc123"));
    }
}
