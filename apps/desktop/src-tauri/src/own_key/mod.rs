//! Buddy through the person's own AI key (items 304, 388, 394; `docs/buddy-ai.md`): keys pasted in Settings › Manut's AI,
//! kept in the OS keychain by connection id and sent only to the provider's compiled-in host, from this shell.
//!
//! One catalogue (`packages/model-catalog/src/catalog.json`), read at compile time by [`catalog::Catalog`], holds every
//! provider's host, paths, auth header, key prefix rules, stop codes and token prices. Four wire modules behind one
//! [`wire::Wire`] trait (`anthropic_messages`, `openai_chat`, `gemini_native`, `ollama_chat`) handle request bodies,
//! stream parsing, usage extraction and error mapping. Adding a provider adds one row to the catalogue with no new
//! provider branches here.
//!
//! Connections live in `~/.manut/ai-connections.json` (mode 0600, atomic write, never holding a key; [`store`]). The
//! keychain account under service `xyz.manut.desktop.ai` is the connection id, and each written value is sealed to its
//! provider id (`manut-key:v1:<provider>:<key>`) so tampering with `ai-connections.json` cannot send a key to another
//! company. Legacy `openai` and `anthropic` keychain items upgrade automatically on first read without decrypting keys.

pub mod catalog;
pub mod store;
pub mod wire;

use catalog::{Catalog, ModelSpec, ProviderSpec};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use store::{
    find_connection, list_views, remove_connection, unseal_key, upsert_connection, ConnectionView, KeyStore,
    LimitConfig, OsKeyStore,
};
use wire::{wire_for, Piece, UsageAcc};
use zeroize::Zeroizing;

// Only the macOS keychain uses this so far, as for api_link's items.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const SERVICE: &str = "xyz.manut.desktop.ai";

/// The longest answer asked for, in the provider's tokens (8,000 leaves room for thinking before visible words).
pub const MAX_TOKENS: u32 = 8000;
/// The most a conversation sent may weigh, as JSON: the page keeps the newest lines that fit.
pub const MAX_BODY: usize = 200 * 1024;
/// The most of a non-stream answer (an error) read, to tell why it failed.
const MAX_ERROR: usize = 64 * 1024;
/// The most bytes read for a single stream line so a hostile or broken peer cannot exhaust memory.
pub const MAX_STREAM_LINE: usize = 512 * 1024;
const STATUS_MARK: &str = "__manut_status__:";

/// Environment variables cleared before spawning curl so neither a proxy nor a planted CA certificate bundle can
/// divert or intercept an API key request (S1).
pub const STRIPPED_CURL_ENV: [&str; 13] = [
    "SSLKEYLOGFILE",
    "CURL_CA_BUNDLE",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "CURL_HOME",
    "HTTP_PROXY",
    "http_proxy",
    "HTTPS_PROXY",
    "https_proxy",
    "ALL_PROXY",
    "all_proxy",
    "NO_PROXY",
    "no_proxy",
];

/// Why a key could not answer, or why an answer ended early, in the words the page turns into plain sentences (`src/runtime/ownKey.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// The provider refused the key: wrong, revoked, or for another provider.
    BadKey,
    /// The key is fine but its account has no credit or quota left, or hit a spend limit.
    NoCredit,
    /// Too many requests, or the provider is overloaded: try again later.
    Busy,
    /// The model this app asks for is not open to this key.
    Model,
    /// No network, or the provider did not answer in time.
    Offline,
    /// The provider's AI declined to answer this message.
    Declined,
    /// The answer reached the output token limit.
    Cut,
    /// Anything else. The reason stays in the shell.
    Failed,
}

impl Failure {
    pub fn word(self) -> &'static str {
        match self {
            Failure::BadKey => "bad_key",
            Failure::NoCredit => "no_credit",
            Failure::Busy => "busy",
            Failure::Model => "model",
            Failure::Offline => "offline",
            Failure::Declined => "declined",
            Failure::Cut => "cut",
            Failure::Failed => "failed",
        }
    }
}

/// One line of the conversation as the page sends it.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct Line {
    pub role: String,
    pub text: String,
}

/// What a streamed answer sends the page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Out {
    Delta(String),
    Done,
    Error(Failure),
}

impl Out {
    pub fn wire(&self) -> Value {
        match self {
            Out::Delta(text) => json!({"event": "delta", "text": text}),
            Out::Done => json!({"event": "done"}),
            Out::Error(f) => json!({"event": "error", "kind": f.word()}),
        }
    }
}

/// The compiled-in endpoint for `provider` and `what` (`chat`, `models`, `limit`).
#[cfg(test)]
pub fn endpoint(provider: &str, what: &str) -> Option<String> {
    Catalog::builtin().endpoint_url(provider, what, None)
}

/// The JSON body of a streamed chat request built by the provider's wire module, with no tools offered.
pub fn chat_body_with(
    catalog: &Catalog,
    provider_id: &str,
    model_id: Option<&str>,
    system: &str,
    lines: &[Line],
    extra: Option<&Value>,
) -> Result<String, &'static str> {
    let provider = catalog.provider(provider_id).ok_or("provider")?;
    let model: &ModelSpec = match model_id {
        Some(mid) => provider.models.iter().find(|m| m.id == mid).ok_or("model")?,
        None => provider.default_model_spec().ok_or("model")?,
    };
    let max_tokens = model.max_output_tokens.min(MAX_TOKENS);
    wire_for(provider.wire).build_body(provider, model, system, lines, max_tokens, extra)
}

/// Escapes `value` inside a curl config quoted string directly into `out`, avoiding intermediate allocations for keys.
fn escape_curl_into(out: &mut String, value: &str) {
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
}

/// Builds the curl stdin config for `provider`: the key goes only in the provider's declared header (escaped as curl
/// expects), wiped on drop and sized up front so no reallocation leaves a copy behind.
pub fn curl_config_for(provider: &ProviderSpec, url: &str, key: Option<&str>, body: Option<&str>) -> Zeroizing<String> {
    let key_len = key.map_or(0, |k| k.len() * 2);
    let extra_len: usize = provider.auth.extra_headers.iter().map(|(k, v)| k.len() + v.len() * 2 + 32).sum();
    let room = 512 + url.len() * 2 + key_len + extra_len + body.map_or(0, |b| b.len() * 2);
    let mut config = Zeroizing::new(String::with_capacity(room));
    crate::api_link::config_line(&mut config, "url", url);
    if provider.auth.kind == "header" {
        if let (Some(header), Some(k)) = (provider.auth.header.as_deref(), key) {
            let prefix = provider.auth.prefix.as_deref().unwrap_or("");
            config.push_str("header = \"");
            escape_curl_into(&mut config, header);
            config.push_str(": ");
            escape_curl_into(&mut config, prefix);
            escape_curl_into(&mut config, k);
            config.push_str("\"\n");
        }
    }
    for (hk, hv) in &provider.auth.extra_headers {
        crate::api_link::config_line(&mut config, "header", &format!("{hk}: {hv}"));
    }
    if let Some(body) = body {
        crate::api_link::config_line(&mut config, "request", "POST");
        crate::api_link::config_line(&mut config, "header", "Content-Type: application/json");
        crate::api_link::config_line(&mut config, "data-raw", body);
    }
    config
}

/// Validates `url` and selects strict curl arguments (S1):
/// - Remote hosts require `https://` and `--proto =https` with redirects disabled (`--max-redirs 0`, no `-L`).
/// - Plain `http://` is permitted ONLY to `127.0.0.1:<port>/...` (for K6 local models and local tests), with
///   `--noproxy *` and `--proto =http`. Plain `http://localhost` or any off-machine `http://` URL is refused.
pub fn curl_args_for(url: &str) -> Result<Vec<&'static str>, Failure> {
    if url.is_empty() || url.bytes().any(|b| b < 0x20 || b == b'"' || b == b' ' || b == 0x7f) {
        return Err(Failure::Failed);
    }
    let is_loopback_http = if let Some(rest) = url.strip_prefix("http://") {
        let Some((authority, path)) = rest.split_once('/') else {
            return Err(Failure::Failed);
        };
        if !catalog::is_loopback_ip_authority(authority) || !authority.contains(':') || path.contains("..") {
            return Err(Failure::Failed);
        }
        true
    } else if let Some(rest) = url.strip_prefix("https://") {
        let Some((authority, _path)) = rest.split_once('/') else {
            return Err(Failure::Failed);
        };
        if authority.is_empty() || authority.contains('@') || authority.contains('\\') {
            return Err(Failure::Failed);
        }
        false
    } else {
        return Err(Failure::Failed);
    };

    let mut args = vec!["-q", "--silent", "--show-error", "--no-buffer", "--globoff", "--noproxy", "*"];
    if is_loopback_http {
        args.push("--proto");
        args.push("=http");
    } else {
        args.push("--proto");
        args.push("=https");
    }
    args.extend_from_slice(&[
        "--max-redirs",
        "0",
        "--connect-timeout",
        "10",
        "--max-time",
        "300",
        "--write-out",
        "\\n__manut_status__:%{http_code}",
        "--config",
        "-",
    ]);
    Ok(args)
}

/// curl's exit codes that mean the host was not reached (as `api_link` reads them).
fn offline_exit(code: i32) -> bool {
    matches!(code, 5 | 6 | 7 | 28 | 35 | 52 | 55 | 56)
}

/// Starts curl with `config` on its standard input and strips proxy/CA environment variables (S1).
fn spawn_curl(url: &str, config: &str) -> Result<Child, Failure> {
    let args = curl_args_for(url)?;
    let mut cmd = Command::new(crate::api_link::curl_program());
    cmd.args(args);
    for var in STRIPPED_CURL_ENV {
        cmd.env_remove(var);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Failure::Failed)?;
    let wrote = child.stdin.take().is_some_and(|mut stdin| stdin.write_all(config.as_bytes()).is_ok());
    if !wrote {
        let _ = child.kill();
        let _ = child.wait();
        return Err(Failure::Failed);
    }
    Ok(child)
}

/// Reads at most `limit` bytes up to `\n` from `reader`, returning `Ok(Some(line))`, `Ok(None)` on EOF, or `Err(())`
/// when a single line exceeds `limit` bytes.
fn read_bounded_line<R: BufRead>(reader: &mut R, limit: usize) -> Result<Option<String>, ()> {
    let mut raw = Vec::new();
    let n = reader.take((limit + 1) as u64).read_until(b'\n', &mut raw).map_err(|_| ())?;
    if n == 0 {
        return Ok(None);
    }
    if raw.len() > limit {
        return Err(());
    }
    while matches!(raw.last(), Some(b'\n' | b'\r')) {
        raw.pop();
    }
    Ok(Some(String::from_utf8_lossy(&raw).into_owned()))
}

/// One request's process, shared between the thread that reads it and Stop.
pub(crate) type Slot = Arc<Mutex<Option<Child>>>;

/// The chats streaming now, so Stop can end one.
#[derive(Default)]
pub struct Chats {
    next: AtomicU32,
    live: Mutex<HashMap<u32, Slot>>,
}

impl Chats {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Ends chat `id`'s request; one that already ended is not an error.
    pub fn stop(&self, id: u32) {
        let held = self.live.lock().ok().and_then(|mut m| m.remove(&id));
        if let Some(child) = held {
            if let Ok(mut c) = child.lock() {
                if let Some(c) = c.as_mut() {
                    let _ = c.kill();
                }
            }
        }
    }

    /// Holds `child` under a new id, so Stop can reach it while another thread reads it, and gives back the id and the slot
    /// the reading thread waits on. The allowance's stream (`api_stream.rs`) holds its requests in a registry of this kind of
    /// its own, so an id of one road can never stop the other's.
    pub(crate) fn hold(&self, child: Child) -> Result<(u32, Slot), String> {
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let Ok(mut live) = self.live.lock() else {
            let mut child = child;
            let _ = child.kill();
            let _ = child.wait();
            return Err("lock".into());
        };
        let slot = Arc::new(Mutex::new(Some(child)));
        live.insert(id, slot.clone());
        Ok((id, slot))
    }

    /// Lets go of request `id` once it has ended. False when Stop took it first, which is how the reading thread learns that
    /// the person stopped it rather than curl dying unexpectedly.
    pub(crate) fn release(&self, id: u32) -> bool {
        self.live.lock().map(|mut m| m.remove(&id).is_some()).unwrap_or(false)
    }

    /// Ends every chat's request. A dropped `Child` handle does not end its process, so quit and a page reload call this,
    /// or a provider connection would outlive the page that wanted its answer and keep spending the person's key.
    pub fn stop_all(&self) {
        let ids: Vec<u32> = self.live.lock().map(|m| m.keys().copied().collect()).unwrap_or_default();
        for id in ids {
            self.stop(id);
        }
    }
}

/// Streams one answer from `provider_id` in `catalog` at `url` with `key` for `lines`, on a thread of its own, and
/// returns its id at once. `sink` receives deltas and then one `Done` or `Error`; `on_usage` receives the accumulated
/// provider token counts once the stream settles.
#[allow(clippy::too_many_arguments)]
pub fn chat_at_with<F, U>(
    catalog: &Catalog,
    chats: &Arc<Chats>,
    provider_id: &str,
    model_id: Option<&str>,
    url: &str,
    key: Option<&str>,
    system: &str,
    lines: &[Line],
    extra: Option<&Value>,
    mut sink: F,
    mut on_usage: U,
) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
    U: FnMut(UsageAcc, &Out) + Send + 'static,
{
    let provider = catalog.provider(provider_id).ok_or_else(|| "provider".to_string())?.clone();
    if provider.auth.kind != "none" {
        let k = key.ok_or_else(|| "none".to_string())?;
        catalog.checked_key(&provider.id, k).map_err(String::from)?;
    }
    let body = chat_body_with(catalog, &provider.id, model_id, system, lines, extra).map_err(String::from)?;
    let config = curl_config_for(&provider, url, key, Some(&body));
    let mut child = spawn_curl(url, &config).map_err(|f| f.word().to_string())?;
    drop(config);
    let stdout_child = child.stdout.take();
    let (id, slot) = chats.hold(child)?;
    let chats2 = chats.clone();
    std::thread::spawn(move || {
        let mut reader = Child2 { slot: slot.clone(), stdout: stdout_child };
        let (final_out, usage) = reader.run(&provider, &chats2, id, &mut sink);
        on_usage(usage, &final_out);
        sink(final_out);
    });
    Ok(id)
}

/// The reading half of a chat whose process sits in a shared slot, so Stop can reach it while the answer is read.
struct Child2 {
    slot: Arc<Mutex<Option<Child>>>,
    stdout: Option<std::process::ChildStdout>,
}

impl Child2 {
    fn run<F: FnMut(Out)>(&mut self, provider: &ProviderSpec, chats: &Chats, id: u32, sink: &mut F) -> (Out, UsageAcc) {
        let Some(stdout) = self.stdout.take() else {
            let _ = chats.release(id);
            return (Out::Error(Failure::Failed), UsageAcc::default());
        };
        let wire = wire_for(provider.wire);
        let mut reader = BufReader::new(stdout);
        let mut status: Option<u16> = None;
        let mut other = String::new();
        let mut ended: Option<Out> = None;
        let mut usage = UsageAcc::default();
        let mut line_overflow = false;

        loop {
            match read_bounded_line(&mut reader, MAX_STREAM_LINE) {
                Ok(None) => break,
                Err(()) => {
                    line_overflow = true;
                    if let Ok(mut c) = self.slot.lock() {
                        if let Some(child) = c.as_mut() {
                            let _ = child.kill();
                        }
                    }
                    break;
                }
                Ok(Some(line)) => {
                    if let Some(code) = line.strip_prefix(STATUS_MARK) {
                        status = code.trim().parse().ok();
                        continue;
                    }
                    // Keep non-SSE error text (including single-line JSON error bodies on Ollama/HTTP errors) bounded.
                    if !line.starts_with("data:") && !line.starts_with("event:") && other.len() < MAX_ERROR {
                        other.push_str(&line);
                        other.push('\n');
                    }
                    if let Some(u) = wire.read_usage(&line) {
                        usage.merge(u);
                    }
                    if ended.is_some() {
                        continue;
                    }
                    match wire.read_stream_line(provider, &line) {
                        Piece::Text(text) => sink(Out::Delta(text)),
                        Piece::TextAndEnd(text) => {
                            sink(Out::Delta(text));
                            ended = Some(Out::Done);
                        }
                        Piece::TextAndError(text, f) => {
                            sink(Out::Delta(text));
                            ended = Some(Out::Error(f));
                        }
                        Piece::End => ended = Some(Out::Done),
                        Piece::Error(f) => ended = Some(Out::Error(f)),
                        Piece::Nothing => {}
                    }
                }
            }
        }
        let code = self.slot.lock().ok().and_then(|mut c| c.as_mut().and_then(|c| c.wait().ok())).and_then(|s| s.code());
        let stopped = !chats.release(id);
        if line_overflow {
            return (Out::Error(Failure::Failed), usage);
        }
        (settle(provider, status, ended, code, stopped, &other), usage)
    }
}

/// How an answer ended, from its HTTP status, what its stream said, curl's exit code, whether Stop ended it, and
/// non-stream lines. Only a Stop kill (not an unexpected signal/crash) settles as `Out::Done`.
pub(crate) fn settle(
    provider: &ProviderSpec,
    status: Option<u16>,
    ended: Option<Out>,
    code: Option<i32>,
    stopped: bool,
    other: &str,
) -> Out {
    match (status, ended) {
        (Some(200), Some(out)) => out,
        _ if stopped => Out::Done,
        (Some(s), _) if s != 200 && s != 0 => Out::Error(wire_for(provider.wire).map_failure(provider, s, other)),
        _ if code.is_some_and(offline_exit) || status == Some(0) => Out::Error(Failure::Offline),
        _ => Out::Error(Failure::Failed),
    }
}

/// Tests `key` against `provider_id` in `catalog` at `url` with a request that costs nothing (models list).
pub fn test_at_with(catalog: &Catalog, provider_id: &str, url: &str, key: Option<&str>) -> &'static str {
    let Some(provider) = catalog.provider(provider_id) else {
        return Failure::BadKey.word();
    };
    if provider.auth.kind != "none" {
        let Some(k) = key else { return "none" };
        if catalog.checked_key(provider_id, k).is_err() {
            return Failure::BadKey.word();
        }
    }
    let config = curl_config_for(provider, url, key, None);
    let mut child = match spawn_curl(url, &config) {
        Ok(c) => c,
        Err(f) => return f.word(),
    };
    drop(config);
    let mut status = None;
    let mut other = String::new();
    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_STREAM_LINE) {
            if let Some(code) = line.strip_prefix(STATUS_MARK) {
                status = code.trim().parse::<u16>().ok();
            } else if other.len() < MAX_ERROR {
                other.push_str(&line);
            }
        }
    }
    let code = child.wait().ok().and_then(|s| s.code());
    match status {
        Some(200) => "ok",
        Some(0) | None if code.is_some_and(offline_exit) => Failure::Offline.word(),
        Some(0) => Failure::Offline.word(),
        Some(s) => wire_for(provider.wire).map_failure(provider, s, &other).word(),
        None => Failure::Failed.word(),
    }
}

#[cfg(test)]
pub fn test_at(provider: &str, url: &str, key: &str) -> &'static str {
    test_at_with(Catalog::builtin(), provider, url, Some(key))
}

// ---- connection-backed public operations ----------------------------------------------------------------------------

/// Whether each provider in `catalog` has at least one saved key kept in `keys` (`{<provider>: bool}`).
/// Upgrades legacy `openai`/`anthropic` keychain items into `ai-connections.json` on first call without reading
/// password values.
pub fn status_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<Value, String> {
    let views = list_views(home, catalog, keys)?;
    let mut out = serde_json::Map::new();
    for p in &catalog.providers {
        let has = views.iter().any(|v| v.provider == p.id && v.kept);
        out.insert(p.id.clone(), Value::Bool(has));
    }
    Ok(Value::Object(out))
}

pub fn status(home: &Path) -> Result<Value, String> {
    status_with(home, Catalog::builtin(), &OsKeyStore)
}

/// Lists all saved connection records alongside keychain presence (never returning keys).
pub fn connections_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<Vec<ConnectionView>, String> {
    list_views(home, catalog, keys)
}

pub fn connections(home: &Path) -> Result<Vec<ConnectionView>, String> {
    connections_with(home, Catalog::builtin(), &OsKeyStore)
}

/// Keeps `key` for `provider_id` under connection id `connection_id`, updating `~/.manut/ai-connections.json` and the
/// keychain (sealing the key to `provider_id`). When replacing an existing connection's key with `None` for optional
/// metadata fields, preserves existing `label`, `free_tier`, `limit`, `tryout` and `added_at`.
#[allow(clippy::too_many_arguments)]
pub fn save_connection_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    connection_id: &str,
    provider_id: &str,
    label: Option<&str>,
    free_tier: Option<bool>,
    limit: Option<LimitConfig>,
    key: Option<&str>,
) -> Result<(), String> {
    upsert_connection(home, catalog, keys, connection_id, provider_id, label, free_tier, limit, key)
}

/// Legacy command entrypoint (`own_key_save(provider, key)`): saves connection id = `provider`, preserving any
/// existing custom label, limit or tryout on re-save.
pub fn save(home: &Path, provider: &str, key: &str) -> Result<(), String> {
    save_connection_with(home, Catalog::builtin(), &OsKeyStore, provider, provider, None, None, None, Some(key))
}

/// Removes a connection by id (or provider id) from both the keychain and `ai-connections.json`.
pub fn clear_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id: &str) -> Result<(), String> {
    remove_connection(home, catalog, keys, id)
}

pub fn clear(home: &Path, id: &str) -> Result<(), String> {
    clear_with(home, Catalog::builtin(), &OsKeyStore, id)
}

/// Tests the key kept for `id_or_provider` against its compiled-in models endpoint after verifying provider seal (S2).
pub fn test_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id_or_provider: &str) -> Result<&'static str, String> {
    let conn = find_connection(home, catalog, keys, id_or_provider)?;
    let (conn_id, provider_id) = match conn {
        Some(c) => (c.id, c.provider),
        None => {
            if catalog.provider(id_or_provider).is_none() {
                return Err("provider".into());
            }
            return Ok("none");
        }
    };
    let url = catalog.endpoint_url(&provider_id, "models", None).ok_or("provider")?;
    let spec = catalog.provider(&provider_id).ok_or("provider")?;
    if spec.auth.kind == "none" {
        return Ok(test_at_with(catalog, &provider_id, &url, None));
    }
    match keys.read(&conn_id)? {
        Some(stored) => {
            let key = unseal_key(&conn_id, &provider_id, stored)?;
            Ok(test_at_with(catalog, &provider_id, &url, Some(&key)))
        }
        None => Ok("none"),
    }
}

pub fn test(home: &Path, id_or_provider: &str) -> Result<&'static str, String> {
    test_with(home, Catalog::builtin(), &OsKeyStore, id_or_provider)
}

/// Streams Buddy's answer through connection `id_or_provider` to its compiled-in chat endpoint after verifying the
/// keychain item's provider seal (S2).
pub fn chat_with<F>(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    chats: &Arc<Chats>,
    id_or_provider: &str,
    system: &str,
    lines: &[Line],
    sink: F,
) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    let conn = find_connection(home, catalog, keys, id_or_provider)?.ok_or_else(|| {
        if catalog.provider(id_or_provider).is_some() {
            "none".to_string()
        } else {
            "provider".to_string()
        }
    })?;
    let spec = catalog.provider(&conn.provider).ok_or("provider")?;
    let url = catalog.endpoint_url(&conn.provider, "chat", None).ok_or("provider")?;
    let key = if spec.auth.kind == "none" {
        None
    } else {
        let stored = keys.read(&conn.id)?.ok_or("none")?;
        Some(unseal_key(&conn.id, &conn.provider, stored)?)
    };
    chat_at_with(
        catalog,
        chats,
        &conn.provider,
        None,
        &url,
        key.as_deref().map(String::as_str),
        system,
        lines,
        None,
        sink,
        |_, _| {},
    )
}

pub fn chat<F>(home: &Path, chats: &Arc<Chats>, id_or_provider: &str, system: &str, lines: &[Line], sink: F) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    chat_with(home, Catalog::builtin(), &OsKeyStore, chats, id_or_provider, system, lines, sink)
}

#[cfg(test)]
mod tests;
