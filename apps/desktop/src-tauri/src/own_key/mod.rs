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
pub mod limits;
pub mod local;
pub mod provider_limits;
pub mod store;
pub mod tryout;
pub mod wire;

use catalog::{Catalog, LimitReaderKind, ModelLevel, ModelSpec, ProviderSpec, WireKind, DEFAULT_SATANG_PER_USD};
use limits::{now_ms, worst_case_millisatang, ConnectionUsageView, KeyMeter, SettleOutcome};
use provider_limits::{fetch_provider_limit_at, ProviderLimitState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use store::{
    find_connection, has_consent, has_consent_for_note, list_consents, list_views, load_or_upgrade, record_consent,
    remove_connection, set_connection_untested, unseal_key, update_connection_level, update_connection_limit,
    upsert_connection, upsert_connection_with_untested, CompanyConsent, ConnectionRecord, ConnectionView, KeyStore,
    KeyTier, LimitConfig, OsKeyStore, TryoutSummary,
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
    /// The prompt and instructions do not fit in the local model's context window (item 397).
    PromptTooLong,
    /// The local Ollama server is older than the minimum safe version (0.17.1, CVE-2026-7482).
    OldVersion,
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
            Failure::PromptTooLong => "prompt_too_long",
            Failure::OldVersion => "old_version",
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
    Warning(&'static str),
    Done,
    Error(Failure),
}

impl Out {
    pub fn wire(&self) -> Value {
        match self {
            Out::Delta(text) => json!({"event": "delta", "text": text}),
            Out::Warning(kind) => json!({"event": "warning", "kind": kind}),
            Out::Done => json!({"event": "done"}),
            Out::Error(f) => json!({"event": "error", "kind": f.word()}),
        }
    }
}

/// Final outcome and usage summary collected by the streaming reader.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamInfo {
    pub final_out: Out,
    pub usage: UsageAcc,
    pub status: Option<u16>,
    pub saw_delta: bool,
    pub stopped: bool,
}

/// The compiled-in endpoint for `provider` and `what` (`chat`, `models`, `limit`).
#[cfg(test)]
pub fn endpoint(provider: &str, what: &str) -> Option<String> {
    Catalog::builtin().endpoint_url(provider, what, None)
}

/// Resolves a model spec for `provider`: looks up an explicit local/catalog `model_id` first, otherwise resolves by
/// the connection's chosen tier `level` (`save_money`, `recommended`, `strongest`, item 398).
pub(crate) fn resolve_model_spec(
    provider: &ProviderSpec,
    model_id: Option<&str>,
    level: ModelLevel,
    context_tokens: Option<u64>,
) -> Result<ModelSpec, &'static str> {
    if let Some(mid) = model_id {
        if let Some(found) = provider.models.iter().find(|m| m.id == mid && m.level == level) {
            return Ok(found.clone());
        }
        if let Some(found) = provider.models.iter().find(|m| m.id == mid) {
            return Ok(found.clone());
        }
        if provider.local && local::valid_local_model_id(mid) {
            return Ok(ModelSpec {
                id: mid.to_owned(),
                name: mid.to_owned(),
                level: ModelLevel::Recommended,
                input_micros_usd: 0,
                output_micros_usd: 0,
                long_prompt: None,
                max_output_tokens: MAX_TOKENS,
                context_tokens: context_tokens.filter(|&c| c > 0).unwrap_or(local::DEFAULT_UNKNOWN_LOCAL_CTX),
                reasoning: None,
                source_url: String::new(),
                checked_at: "2026-12-27".into(),
            });
        }
        return Err("model");
    }
    provider.model_for_level(level).cloned().ok_or("model")
}

/// The JSON body of a streamed chat request built by the provider's wire module, with no tools offered.
#[cfg(test)]
pub fn chat_body_with(
    catalog: &Catalog,
    provider_id: &str,
    model_id: Option<&str>,
    system: &str,
    lines: &[Line],
    extra: Option<&Value>,
) -> Result<String, &'static str> {
    let provider = catalog.provider(provider_id).ok_or("provider")?;
    let model = resolve_model_spec(provider, model_id, ModelLevel::Recommended, None)?;
    let max_tokens = model.max_output_tokens.min(MAX_TOKENS);
    wire_for(provider.wire).build_body(provider, &model, system, lines, max_tokens, extra)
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
    let room = 512 + url.len() * 2 + key_len + extra_len + body.map_or(0, crate::api_link::config_body_room);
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
        crate::api_link::config_body(&mut config, body);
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

    /// Ends every chat's request tracked by this [`Chats`] instance. A dropped `Child` handle does not end its process,
    /// so quit and a page reload call this alongside `tryout::cancel_all_tryouts()`, or a provider connection would
    /// outlive the page and keep spending the key.
    pub fn stop_all(&self) {
        let ids: Vec<u32> = self.live.lock().map(|m| m.keys().copied().collect()).unwrap_or_default();
        for id in ids {
            self.stop(id);
        }
    }
}

/// Decides how a settled stream should be charged against a reserved hold (item 395):
/// - Exact provider token counts when both input and output tokens were reported.
/// - Worst-case hold (`Unreadable`) when HTTP 200 ran or deltas arrived without readable usage (broken streams,
///   missing usage chunks, Stop without usage).
/// - Zero (`ReleasedFailed`) when the provider refused or was unreachable before answering.
pub(crate) fn settle_outcome_for(model: &ModelSpec, info: &StreamInfo) -> SettleOutcome {
    let completed_cleanly = !info.stopped && matches!(info.final_out, Out::Done | Out::Error(Failure::Cut | Failure::Declined));
    if completed_cleanly {
        if let Some((input_tokens, output_tokens)) = info.usage.complete() {
            match model.cost_millisatang(input_tokens, output_tokens, DEFAULT_SATANG_PER_USD) {
                Ok(millisatang) => return SettleOutcome::Exact { input_tokens, output_tokens, millisatang },
                Err(_) => return SettleOutcome::Unreadable,
            }
        }
    }
    if info.status == Some(200) || info.saw_delta || info.stopped || completed_cleanly {
        return SettleOutcome::Unreadable;
    }
    SettleOutcome::ReleasedFailed
}

/// Panic-safe guard around a reserved meter hold so an unexpected thread exit always settles and frees `active_chats`.
pub(crate) struct HoldGuard {
    pub(crate) meter: Arc<KeyMeter>,
    pub(crate) home: PathBuf,
    pub(crate) conn: ConnectionRecord,
    pub(crate) is_local: bool,
    pub(crate) hold_id: Option<u64>,
}

impl HoldGuard {
    pub(crate) fn settle(&mut self, outcome: SettleOutcome, at_ms: u64) -> bool {
        if let Some(id) = self.hold_id.take() {
            return self.meter.settle(&self.home, &self.conn, self.is_local, id, outcome, at_ms);
        }
        false
    }
}

impl Drop for HoldGuard {
    fn drop(&mut self) {
        if let Some(id) = self.hold_id.take() {
            self.meter.settle(&self.home, &self.conn, self.is_local, id, SettleOutcome::Unreadable, now_ms());
        }
    }
}

/// Streams one answer from `provider_id` in `catalog` at `url` with `key` for `lines`, on a thread of its own, and
/// returns its id at once. `sink` receives deltas and then one `Done` or `Error`; `on_usage` receives the accumulated
/// provider token counts once the stream settles.
#[cfg(test)]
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
        let info = reader.run(&provider, &chats2, id, &mut sink);
        on_usage(info.usage, &info.final_out);
        sink(info.final_out);
    });
    Ok(id)
}

/// Metered chat streaming (item 395): validates inputs, reserves worst-case budget and runaway-brake slots behind
/// `meter`'s single lock BEFORE `curl` starts, streams deltas without ever cutting an in-flight answer for an 80%
/// warning, settles exact / unreadable / failed usage when the stream ends, and runs `on_no_credit` after a provider
/// `NoCredit` stop so provider limits can be refreshed at most once a minute.
#[allow(clippy::too_many_arguments)]
pub fn chat_metered_at_with<F, R>(
    home: &Path,
    catalog: &Catalog,
    chats: &Arc<Chats>,
    meter: &Arc<KeyMeter>,
    conn: &ConnectionRecord,
    model_id: Option<&str>,
    url: &str,
    key: Option<&str>,
    chat_key: &str,
    system: &str,
    lines: &[Line],
    extra: Option<&Value>,
    at_ms: u64,
    mut sink: F,
    on_no_credit: Option<R>,
) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
    R: FnOnce() + Send + 'static,
{
    let provider = catalog.provider(&conn.provider).ok_or_else(|| "provider".to_string())?.clone();
    if provider.auth.kind != "none" {
        let k = key.ok_or_else(|| "none".to_string())?;
        catalog.checked_key(&provider.id, k).map_err(String::from)?;
    }
    let effective_model_id = model_id.or(conn.model.as_deref());
    let model = resolve_model_spec(&provider, effective_model_id, conn.level, conn.context_tokens).map_err(String::from)?;
    let (max_tokens, effective_extra) = if provider.local {
        let (chosen_num_ctx, max_reply) = local::plan_local_context(system, lines, conn.context_tokens)
            .map_err(|f| f.word().to_string())?;
        let merged = if provider.wire == WireKind::OllamaChat {
            let mut base = extra.cloned().unwrap_or_else(|| json!({}));
            if let Some(obj) = base.as_object_mut() {
                let opts = obj.entry("options").or_insert_with(|| json!({}));
                if let Some(omap) = opts.as_object_mut() {
                    omap.entry("num_ctx").or_insert_with(|| json!(chosen_num_ctx));
                }
            }
            Some(base)
        } else {
            extra.cloned()
        };
        (max_reply.min(model.max_output_tokens).min(MAX_TOKENS), merged)
    } else {
        (model.max_output_tokens.min(MAX_TOKENS), extra.cloned())
    };
    let body = wire_for(provider.wire)
        .build_body(&provider, &model, system, lines, max_tokens, effective_extra.as_ref())
        .map_err(String::from)?;
    let worst_msat = if provider.local {
        0
    } else {
        worst_case_millisatang(&model, system, lines, max_tokens).map_err(String::from)?
    };
    let trimmed_chat = chat_key.trim();
    let effective_chat_key = if trimmed_chat.is_empty() { conn.id.as_str() } else { trimmed_chat };

    let grant = meter
        .reserve(home, conn, provider.local, effective_chat_key, worst_msat, at_ms)
        .map_err(|deny| deny.word().to_string())?;
    let mut guard = HoldGuard {
        meter: meter.clone(),
        home: home.to_path_buf(),
        conn: conn.clone(),
        is_local: provider.local,
        hold_id: Some(grant.hold_id),
    };

    let config = curl_config_for(&provider, url, key, Some(&body));
    let mut child = match spawn_curl(url, &config) {
        Ok(c) => c,
        Err(f) => {
            guard.settle(SettleOutcome::ReleasedFailed, at_ms);
            return Err(f.word().to_string());
        }
    };
    drop(config);
    let stdout_child = child.stdout.take();
    let (id, slot) = match chats.hold(child) {
        Ok(held) => held,
        Err(e) => {
            guard.settle(SettleOutcome::ReleasedFailed, at_ms);
            return Err(e);
        }
    };
    let chats2 = chats.clone();
    let was_untested = conn.untested;
    let untested_conn_id = conn.id.clone();
    let untested_home = home.to_path_buf();
    std::thread::spawn(move || {
        if grant.near_limit {
            sink(Out::Warning("near_limit"));
        }
        let mut reader = Child2 { slot: slot.clone(), stdout: stdout_child };
        let info = reader.run(&provider, &chats2, id, &mut sink);
        let outcome = settle_outcome_for(&model, &info);
        let post_near = guard.settle(outcome, at_ms);
        if info.final_out == Out::Done && was_untested {
            let _ = set_connection_untested(&untested_home, &untested_conn_id, false);
        }
        if post_near && !grant.near_limit && matches!(info.final_out, Out::Done | Out::Error(Failure::Cut)) {
            sink(Out::Warning("near_limit"));
        }
        let is_no_credit = info.final_out == Out::Error(Failure::NoCredit);
        sink(info.final_out);
        if is_no_credit {
            if let Some(refresh) = on_no_credit {
                refresh();
            }
        }
    });
    Ok(id)
}

/// The reading half of a chat whose process sits in a shared slot, so Stop can reach it while the answer is read.
struct Child2 {
    slot: Arc<Mutex<Option<Child>>>,
    stdout: Option<std::process::ChildStdout>,
}

impl Child2 {
    fn run<F: FnMut(Out)>(&mut self, provider: &ProviderSpec, chats: &Chats, id: u32, sink: &mut F) -> StreamInfo {
        let Some(stdout) = self.stdout.take() else {
            let _ = chats.release(id);
            return StreamInfo {
                final_out: Out::Error(Failure::Failed),
                usage: UsageAcc::default(),
                status: None,
                saw_delta: false,
                stopped: false,
            };
        };
        let wire = wire_for(provider.wire);
        let mut reader = BufReader::new(stdout);
        let mut status: Option<u16> = None;
        let mut other = String::new();
        let mut ended: Option<Out> = None;
        let mut usage = UsageAcc::default();
        let mut line_overflow = false;
        let mut saw_delta = false;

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
                        Piece::Text(text) => {
                            saw_delta = true;
                            sink(Out::Delta(text));
                        }
                        Piece::TextAndEnd(text) => {
                            saw_delta = true;
                            sink(Out::Delta(text));
                            ended = Some(Out::Done);
                        }
                        Piece::TextAndError(text, f) => {
                            saw_delta = true;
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
        let final_out = if line_overflow {
            Out::Error(Failure::Failed)
        } else {
            settle(provider, status, ended, code, stopped, &other)
        };
        StreamInfo { final_out, usage, status, saw_delta, stopped }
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

/// Per-save cancellation token and child-process handle so closing Settings, removing a key, or starting a newer save
/// stops validation before `curl` spawns, or kills `curl` immediately if cancellation races with child registration.
struct ActiveSaveTest {
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl ActiveSaveTest {
    fn new() -> Self {
        Self { cancelled: AtomicBool::new(false), child: Mutex::new(None) }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.child.lock() {
            if let Some(child) = guard.as_mut() {
                let _ = child.kill();
            }
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

/// Stores `child` into `active` unless cancellation already arrived, in which case `child` is killed and reaped
/// immediately and `false` is returned.
fn register_child_or_kill(active: &ActiveSaveTest, mut child: Child) -> bool {
    {
        let mut guard = active.child.lock().unwrap_or_else(|e| e.into_inner());
        if active.is_cancelled() {
            drop(guard);
            let _ = child.kill();
            let _ = child.wait();
            return false;
        }
        *guard = Some(child);
    }
    if active.is_cancelled() {
        if let Some(mut c) = active.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        return false;
    }
    true
}

/// RAII guard that unregisters this save operation's cancellation handle on exit if it is still current.
struct SaveTestRegistration {
    map_key: (PathBuf, String),
    active: Arc<ActiveSaveTest>,
}

impl Drop for SaveTestRegistration {
    fn drop(&mut self) {
        let mut kids = test_children_map().lock().unwrap_or_else(|e| e.into_inner());
        if kids.get(&self.map_key).is_some_and(|cur| Arc::ptr_eq(cur, &self.active)) {
            kids.remove(&self.map_key);
        }
    }
}

/// Per-(home, provider) generation and active test handle map so cancelling Settings, removing a key, or starting a
/// newer save immediately stops an in-flight test curl and prevents a stale result from persisting (item 396).
static SAVE_APPLY_LOCK: Mutex<()> = Mutex::new(());
static SAVE_GEN: OnceLock<Mutex<HashMap<(PathBuf, String), u64>>> = OnceLock::new();
static TEST_CHILDREN: OnceLock<Mutex<HashMap<(PathBuf, String), Arc<ActiveSaveTest>>>> = OnceLock::new();

fn save_gen_map() -> &'static Mutex<HashMap<(PathBuf, String), u64>> {
    SAVE_GEN.get_or_init(|| Mutex::new(HashMap::new()))
}

fn test_children_map() -> &'static Mutex<HashMap<(PathBuf, String), Arc<ActiveSaveTest>>> {
    TEST_CHILDREN.get_or_init(|| Mutex::new(HashMap::new()))
}

fn bump_save_gen_locked(home: &Path, provider: &str) -> u64 {
    let key = (home.to_path_buf(), provider.to_owned());
    let next = {
        let mut gens = save_gen_map().lock().unwrap_or_else(|e| e.into_inner());
        let entry = gens.entry(key.clone()).or_insert(0);
        *entry += 1;
        *entry
    };
    let old_active = {
        let mut kids = test_children_map().lock().unwrap_or_else(|e| e.into_inner());
        kids.remove(&key)
    };
    if let Some(active) = old_active {
        active.cancel();
    }
    next
}

fn current_save_gen(home: &Path, provider: &str) -> u64 {
    let key = (home.to_path_buf(), provider.to_owned());
    save_gen_map()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&key)
        .copied()
        .unwrap_or(0)
}

/// Cancels any in-flight `own_key_save_box` test for `provider` under `home` so closing Settings or removing a key
/// kills the test curl immediately and prevents stale persistence.
pub fn cancel_save_box(home: &Path, provider: &str) {
    let _apply = SAVE_APPLY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let _ = bump_save_gen_locked(home, provider);
}

/// Tests `key` against `provider_id` in `catalog` at `url` with a request that costs nothing.
pub fn test_at_with(catalog: &Catalog, provider_id: &str, url: &str, key: Option<&str>) -> &'static str {
    test_at_with_slot(catalog, provider_id, url, key, None)
}

fn test_at_with_slot(
    catalog: &Catalog,
    provider_id: &str,
    url: &str,
    key: Option<&str>,
    active: Option<Arc<ActiveSaveTest>>,
) -> &'static str {
    if active.as_ref().is_some_and(|a| a.is_cancelled()) {
        return "cancelled";
    }
    let Some(provider) = catalog.provider(provider_id) else {
        return Failure::BadKey.word();
    };
    if provider.auth.kind != "none" {
        let Some(k) = key else { return "none" };
        if catalog.checked_key(provider_id, k).is_err() {
            return Failure::BadKey.word();
        }
    }
    if active.as_ref().is_some_and(|a| a.is_cancelled()) {
        return "cancelled";
    }
    let config = curl_config_for(provider, url, key, None);
    let mut child = match spawn_curl(url, &config) {
        Ok(c) => c,
        Err(f) => return f.word(),
    };
    drop(config);
    let stdout = child.stdout.take();
    if let Some(ref act) = active {
        if !register_child_or_kill(act, child) {
            return "cancelled";
        }
    } else {
        let mut status = None;
        let mut other = String::new();
        if let Some(out) = stdout {
            let mut reader = BufReader::new(out);
            while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_STREAM_LINE) {
                if let Some(code) = line.strip_prefix(STATUS_MARK) {
                    status = code.trim().parse::<u16>().ok();
                } else if other.len() < MAX_ERROR {
                    other.push_str(&line);
                }
            }
        }
        let code = child.wait().ok().and_then(|s| s.code());
        return match status {
            Some(200) => "ok",
            Some(0) | None if code.is_some_and(offline_exit) => Failure::Offline.word(),
            Some(0) => Failure::Offline.word(),
            Some(s) => wire_for(provider.wire).map_failure(provider, s, &other).word(),
            None => Failure::Failed.word(),
        };
    }

    let mut status = None;
    let mut other = String::new();
    if let Some(out) = stdout {
        let mut reader = BufReader::new(out);
        while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_STREAM_LINE) {
            if let Some(code) = line.strip_prefix(STATUS_MARK) {
                status = code.trim().parse::<u16>().ok();
            } else if other.len() < MAX_ERROR {
                other.push_str(&line);
            }
        }
    }
    let child_opt = active.as_ref().and_then(|a| a.child.lock().ok().and_then(|mut g| g.take()));
    let code = child_opt.and_then(|mut c| c.wait().ok()).and_then(|s| s.code());
    if active.as_ref().is_some_and(|a| a.is_cancelled()) {
        return "cancelled";
    }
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
/// password values. Fails closed on OS keychain errors (`"keychain"`, `"unavailable"`), while `connections_with`
/// still exposes saved keyless local connections.
pub fn status_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<Value, String> {
    let file = load_or_upgrade(home, catalog, keys)?;
    let mut kept_providers = std::collections::HashSet::new();
    for conn in &file.connections {
        let is_keyless = catalog.provider(&conn.provider).is_some_and(|p| p.auth.kind == "none");
        let has = if is_keyless { true } else { keys.kept(&conn.id)? };
        if has {
            kept_providers.insert(conn.provider.as_str());
        }
    }
    let mut out = serde_json::Map::new();
    for p in &catalog.providers {
        out.insert(p.id.clone(), Value::Bool(kept_providers.contains(p.id.as_str())));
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

/// Refreshes the cached provider limit at `url` when due (at most once per minute unless `force` is true).
pub fn refresh_provider_limit_at(
    meter: &KeyMeter,
    conn_id: &str,
    spec: &ProviderSpec,
    url: &str,
    key: &str,
    force: bool,
    at_ms: u64,
) -> Option<ProviderLimitState> {
    if spec.limit_reader == LimitReaderKind::None {
        return Some(ProviderLimitState::Unsupported);
    }
    if !meter.try_claim_provider_limit_refresh(conn_id, at_ms, force) {
        return None;
    }
    let state = fetch_provider_limit_at(spec, url, key);
    meter.record_provider_limit(conn_id, state.clone(), at_ms);
    Some(state)
}

/// Refreshes a saved connection's provider limit from its compiled-in limit endpoint when due.
pub fn refresh_provider_limit_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    meter: &KeyMeter,
    id_or_provider: &str,
    force: bool,
    at_ms: u64,
) {
    let Ok(Some(conn)) = find_connection(home, catalog, keys, id_or_provider) else {
        return;
    };
    let Some(spec) = catalog.provider(&conn.provider) else {
        return;
    };
    if spec.limit_reader == LimitReaderKind::None {
        return;
    }
    if !meter.should_refresh_provider_limit(&conn.id, at_ms, force) {
        return;
    }
    let Some(url) = catalog.endpoint_url(&conn.provider, "limit", None) else {
        meter.record_provider_limit(&conn.id, ProviderLimitState::Unread, at_ms);
        return;
    };
    match keys.read(&conn.id).ok().flatten().and_then(|s| unseal_key(&conn.id, &conn.provider, s).ok()) {
        Some(raw) => {
            let _ = refresh_provider_limit_at(meter, &conn.id, spec, &url, &raw, force, at_ms);
        }
        None => {
            meter.record_provider_limit(&conn.id, ProviderLimitState::Unread, at_ms);
        }
    }
}

/// Outcome of the K4 one-box save-and-test command (`own_key_save_box`): a refused key is never kept, while an
/// offline test keeps the key marked `untested: true` ("not tested yet").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBoxResult {
    pub kept: bool,
    pub test: String,
    pub untested: bool,
}

/// Lists all per-company consents recorded in `~/.manut/ai-consents.json` (S9, item 396).
pub fn consents_with(home: &Path, _catalog: &Catalog, _keys: &dyn KeyStore) -> Result<Vec<CompanyConsent>, String> {
    list_consents(home)
}

pub fn consents(home: &Path) -> Result<Vec<CompanyConsent>, String> {
    consents_with(home, Catalog::builtin(), &OsKeyStore)
}

/// K4 one-box save-and-test flow (item 396):
/// 1. Validates key format locally against `provider_id` (refuses admin keys and cross-provider prefixes).
/// 2. Enforces per-company consent (S9): records `consent_words` with UTC date, or refuses `consent_required` when
///    the person has not yet agreed for this company (or its current data-note id).
/// 3. Tests the key against THAT ONE provider (`test` endpoint, falling back to `models`, free).
/// 4. Keeps the key ONLY on `"ok"` (`untested: false`) or `"offline"` (`untested: true`, "not tested yet"), and never
///    persists if superseded by a newer save, removal, or cancel while the test was running. A refused key is never
///    persisted to keychain or `ai-connections.json`.
#[allow(clippy::too_many_arguments)]
pub fn save_box_at_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    meter: &KeyMeter,
    provider_id: &str,
    key: &str,
    key_tier: impl Into<KeyTier>,
    consent_words: Option<&str>,
    test_url_override: Option<&str>,
) -> Result<SaveBoxResult, String> {
    let key_tier = key_tier.into();
    let Some(spec) = catalog.provider(provider_id) else {
        return Ok(SaveBoxResult { kept: false, test: "refused".into(), untested: false });
    };
    if spec.local {
        return Ok(SaveBoxResult { kept: false, test: "refused".into(), untested: false });
    }
    if spec.auth.kind != "none" && catalog.checked_key(provider_id, key).is_err() {
        return Ok(SaveBoxResult { kept: false, test: "refused".into(), untested: false });
    }
    // Register the per-save cancellation token BEFORE consent I/O and network validation so a Settings close or
    // newer save stops this operation before `curl` spawns (or kills `curl` immediately on child registration).
    let active = Arc::new(ActiveSaveTest::new());
    let map_key = (home.to_path_buf(), provider_id.to_owned());
    let my_gen = {
        let _apply = SAVE_APPLY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let g = bump_save_gen_locked(home, provider_id);
        test_children_map()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(map_key.clone(), active.clone());
        g
    };
    let registration = SaveTestRegistration { map_key, active: active.clone() };

    if active.is_cancelled() {
        return Ok(SaveBoxResult { kept: false, test: "cancelled".into(), untested: false });
    }
    if let Some(words) = consent_words.map(str::trim).filter(|w| !w.is_empty()) {
        record_consent(home, catalog, provider_id, &spec.data_note.id, words)?;
    } else if !has_consent(home, catalog, provider_id)? {
        return Err("consent_required".into());
    }
    if active.is_cancelled() {
        return Ok(SaveBoxResult { kept: false, test: "cancelled".into(), untested: false });
    }

    let url = match test_url_override {
        Some(u) => u.to_owned(),
        None => catalog.endpoint_url(provider_id, "test", None).ok_or_else(|| "provider".to_string())?,
    };
    let test_result = test_at_with_slot(
        catalog,
        provider_id,
        &url,
        if spec.auth.kind == "none" { None } else { Some(key) },
        Some(active.clone()),
    );
    drop(registration);

    let _apply = SAVE_APPLY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if active.is_cancelled() || current_save_gen(home, provider_id) != my_gen || test_result == "cancelled" {
        return Ok(SaveBoxResult { kept: false, test: "cancelled".into(), untested: false });
    }
    match test_result {
        "ok" => {
            upsert_connection_with_untested(home, catalog, keys, provider_id, provider_id, None, Some(key_tier), None, Some(false), Some(key))?;
            meter.clear_provider_limit(provider_id);
            if test_url_override.is_none() {
                refresh_provider_limit_with(home, catalog, keys, meter, provider_id, true, now_ms());
            }
            Ok(SaveBoxResult { kept: true, test: "ok".into(), untested: false })
        }
        "offline" => {
            upsert_connection_with_untested(home, catalog, keys, provider_id, provider_id, None, Some(key_tier), None, Some(true), Some(key))?;
            meter.clear_provider_limit(provider_id);
            Ok(SaveBoxResult { kept: true, test: "offline".into(), untested: true })
        }
        other => Ok(SaveBoxResult { kept: false, test: other.into(), untested: false }),
    }
}

pub fn save_box(
    home: &Path,
    meter: &KeyMeter,
    provider_id: &str,
    key: &str,
    key_tier: impl Into<KeyTier>,
    consent_words: Option<&str>,
) -> Result<SaveBoxResult, String> {
    save_box_at_with(home, Catalog::builtin(), &OsKeyStore, meter, provider_id, key, key_tier, consent_words, None)
}

/// Legacy command entrypoint (`own_key_save(provider, key)`): requires S9 consent for cloud providers, saves
/// connection id = `provider`, preserving any existing custom label, limit or tryout on re-save, clears any cached
/// provider limit and reads a fresh one if the provider exposes a limit endpoint.
pub fn save(home: &Path, meter: &KeyMeter, provider: &str, key: &str) -> Result<(), String> {
    let cat = Catalog::builtin();
    if cat.provider(provider).is_none_or(|p| p.local) {
        return Err("refused".into());
    }
    if !has_consent(home, cat, provider)? {
        return Err("consent_required".into());
    }
    {
        let _apply = SAVE_APPLY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let _ = bump_save_gen_locked(home, provider);
        save_connection_with(home, cat, &OsKeyStore, provider, provider, None, None, None, Some(key))?;
    }
    meter.clear_provider_limit(provider);
    refresh_provider_limit_with(home, cat, &OsKeyStore, meter, provider, true, now_ms());
    Ok(())
}

/// Removes a connection by id (or provider id) from both the keychain and `ai-connections.json`, cancelling any
/// in-flight save-box test for that provider so a slow test cannot resurrect a removed key.
pub fn clear_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id: &str) -> Result<(), String> {
    let _apply = SAVE_APPLY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut ids_to_cancel = vec![id.to_owned()];
    let mut providers_to_bump = vec![id.to_owned()];
    if let Ok(Some(c)) = find_connection(home, catalog, keys, id) {
        ids_to_cancel.push(c.id.clone());
        providers_to_bump.push(c.provider);
    }
    for p in providers_to_bump {
        let _ = bump_save_gen_locked(home, &p);
    }
    for cid in ids_to_cancel {
        tryout::cancel_tryout(home, &cid);
    }
    remove_connection(home, catalog, keys, id)
}

pub fn clear(home: &Path, meter: &KeyMeter, id: &str) -> Result<(), String> {
    let matching_ids: Vec<String> = load_or_upgrade(home, Catalog::builtin(), &OsKeyStore)
        .map(|f| {
            f.connections
                .into_iter()
                .filter(|c| c.id == id || c.provider == id)
                .map(|c| c.id)
                .collect()
        })
        .unwrap_or_default();
    clear_with(home, Catalog::builtin(), &OsKeyStore, id)?;
    meter.clear_provider_limit(id);
    for cid in matching_ids {
        meter.clear_provider_limit(&cid);
    }
    Ok(())
}

/// Usage and limit snapshot for every saved connection (separate from the API gateway ledger). When `refresh` is
/// true, queries provider limit endpoints at most once a minute per connection.
pub fn usage_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    meter: &KeyMeter,
    refresh: bool,
    at_ms: u64,
) -> Result<Vec<ConnectionUsageView>, String> {
    let file = load_or_upgrade(home, catalog, keys)?;
    let mut out = Vec::with_capacity(file.connections.len());
    for conn in &file.connections {
        let Some(spec) = catalog.provider(&conn.provider) else {
            continue;
        };
        let has_reader = spec.limit_reader != LimitReaderKind::None;
        if refresh && has_reader && meter.should_refresh_provider_limit(&conn.id, at_ms, false) {
            refresh_provider_limit_with(home, catalog, keys, meter, &conn.id, false, at_ms);
        }
        out.push(meter.snapshot_checked(home, conn, spec.local, has_reader, at_ms)?);
    }
    Ok(out)
}

pub fn usage(home: &Path, meter: &KeyMeter, refresh: bool) -> Result<Vec<ConnectionUsageView>, String> {
    usage_with(home, Catalog::builtin(), &OsKeyStore, meter, refresh, now_ms())
}

/// Updates the spending/message limit configuration for one saved connection without modifying its key.
pub fn set_limit_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    limit: LimitConfig,
) -> Result<(), String> {
    update_connection_limit(home, catalog, keys, id_or_provider, limit)
}

pub fn set_limit(home: &Path, id_or_provider: &str, limit: LimitConfig) -> Result<(), String> {
    set_limit_with(home, Catalog::builtin(), &OsKeyStore, id_or_provider, limit)
}

/// Updates the tier level (`save_money`, `recommended`, `strongest`) for one saved connection (item 398).
pub fn set_level_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    level: ModelLevel,
) -> Result<(), String> {
    update_connection_level(home, catalog, keys, id_or_provider, level)
}

pub fn set_level(home: &Path, id_or_provider: &str, level: ModelLevel) -> Result<(), String> {
    set_level_with(home, Catalog::builtin(), &OsKeyStore, id_or_provider, level)
}

/// Runs the 5-check smoke test ("try-out") through `meter` (at most 6,000 output tokens total) and persists the
/// result (`ready`, `draft_only`, or `not_ready`) on the connection record (item 398).
pub fn run_tryout(home: &Path, meter: &Arc<KeyMeter>, id_or_provider: &str) -> Result<TryoutSummary, String> {
    tryout::run_tryout(home, meter, id_or_provider)
}

/// Raises the cap for TODAY ONLY (current Bangkok calendar day) for a saved connection.
pub fn bump_today_with(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    meter: &KeyMeter,
    id_or_provider: &str,
    extra_satang: Option<u64>,
    extra_messages: Option<u32>,
    at_ms: u64,
) -> Result<(), String> {
    let conn = find_connection(home, catalog, keys, id_or_provider)?.ok_or_else(|| "none".to_string())?;
    meter.bump_today(home, &conn.id, extra_satang, extra_messages, at_ms)
}

pub fn bump_today(
    home: &Path,
    meter: &KeyMeter,
    id_or_provider: &str,
    extra_satang: Option<u64>,
    extra_messages: Option<u32>,
) -> Result<(), String> {
    bump_today_with(home, Catalog::builtin(), &OsKeyStore, meter, id_or_provider, extra_satang, extra_messages, now_ms())
}

/// Tests the key kept for `id_or_provider` against its compiled-in test endpoint (`paths.test` or `paths.models`)
/// after verifying provider seal (S2) and per-company consent (S9). Local providers use the 2-second probe.
pub(crate) fn test_with_origin(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    origin_override: Option<&str>,
) -> Result<&'static str, String> {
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
    let spec = catalog.provider(&provider_id).ok_or("provider")?;
    if spec.local {
        return Ok(local::test_local_at(catalog, &provider_id, origin_override));
    }
    let url = catalog.endpoint_url(&provider_id, "test", None).ok_or("provider")?;
    if spec.auth.kind == "none" {
        if !has_consent(home, catalog, &provider_id)? {
            return Err("consent_required".into());
        }
        return Ok(test_at_with(catalog, &provider_id, &url, None));
    }
    match keys.read(&conn_id)? {
        Some(stored) => {
            let key = unseal_key(&conn_id, &provider_id, stored)?;
            if !has_consent(home, catalog, &provider_id)? {
                return Err("consent_required".into());
            }
            let res = test_at_with(catalog, &provider_id, &url, Some(&key));
            if res == "ok" {
                let _ = set_connection_untested(home, &conn_id, false);
            }
            Ok(res)
        }
        None => Ok("none"),
    }
}

pub fn test_with(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id_or_provider: &str) -> Result<&'static str, String> {
    test_with_origin(home, catalog, keys, id_or_provider, None)
}

pub fn test(home: &Path, id_or_provider: &str) -> Result<&'static str, String> {
    test_with(home, Catalog::builtin(), &OsKeyStore, id_or_provider)
}

/// Streams Buddy's answer through connection `id_or_provider` to its compiled-in chat endpoint after verifying the
/// keychain item's provider seal (S2), per-company consent (S9), Ollama 0.17.1 + authoritative `/api/tags` cloud
/// check (S8/S9), and the per-key meter and runaway brake (item 395).
#[allow(clippy::too_many_arguments)]
pub(crate) fn chat_with_origin<F>(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    chats: &Arc<Chats>,
    meter: &Arc<KeyMeter>,
    id_or_provider: &str,
    chat_key: &str,
    system: &str,
    lines: &[Line],
    at_ms: u64,
    origin_override: Option<&str>,
    sink: F,
) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    let mut conn = find_connection(home, catalog, keys, id_or_provider)?.ok_or_else(|| {
        if catalog.provider(id_or_provider).is_some() {
            "none".to_string()
        } else {
            "provider".to_string()
        }
    })?;
    let spec = catalog.provider(&conn.provider).ok_or("provider")?;
    if spec.id == "ollama" {
        let model_id = conn.model.as_deref().ok_or_else(|| "model".to_string())?;
        let origin = origin_override.unwrap_or(local::OLLAMA_ORIGIN);
        let (server_cloud, server_ctx) =
            local::verify_ollama_model_at(origin, model_id).map_err(|f| f.word().to_string())?;
        if server_cloud || conn.cloud_backed {
            if !has_consent_for_note(home, "ollama", "ollama_cloud")? {
                return Err("consent_required".into());
            }
        }
        conn.cloud_backed = server_cloud;
        if conn.context_tokens.is_none() {
            conn.context_tokens = server_ctx;
        }
    }
    let resolved = resolve_model_spec(spec, conn.model.as_deref(), conn.level, conn.context_tokens).map_err(String::from)?;
    let url = match (origin_override, spec.local) {
        (Some(orig), true) => format!("{}{}", orig.trim_end_matches('/'), spec.paths.chat),
        _ => catalog.endpoint_url(&conn.provider, "chat", Some(&resolved.id)).ok_or("provider")?,
    };
    let key = if spec.auth.kind == "none" {
        None
    } else {
        let stored = keys.read(&conn.id)?.ok_or("none")?;
        Some(unseal_key(&conn.id, &conn.provider, stored)?)
    };
    if !spec.local && !has_consent(home, catalog, &conn.provider)? {
        return Err("consent_required".into());
    }
    if spec.limit_reader != LimitReaderKind::None && meter.needs_provider_refresh_before_chat(&conn, spec.local, at_ms) {
        refresh_provider_limit_with(home, catalog, keys, meter, &conn.id, false, at_ms);
    }
    let on_no_credit: Option<Box<dyn FnOnce() + Send>> = if spec.limit_reader != LimitReaderKind::None {
        let home_clone = home.to_path_buf();
        let meter_clone = meter.clone();
        let conn_id = conn.id.clone();
        Some(Box::new(move || {
            refresh_provider_limit_with(&home_clone, Catalog::builtin(), &OsKeyStore, &meter_clone, &conn_id, false, now_ms());
        }))
    } else {
        None
    };
    let chosen_model = conn.model.clone();
    chat_metered_at_with(
        home,
        catalog,
        chats,
        meter,
        &conn,
        chosen_model.as_deref(),
        &url,
        key.as_deref().map(String::as_str),
        chat_key,
        system,
        lines,
        None,
        at_ms,
        sink,
        on_no_credit,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn chat_with<F>(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    chats: &Arc<Chats>,
    meter: &Arc<KeyMeter>,
    id_or_provider: &str,
    chat_key: &str,
    system: &str,
    lines: &[Line],
    at_ms: u64,
    sink: F,
) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    chat_with_origin(home, catalog, keys, chats, meter, id_or_provider, chat_key, system, lines, at_ms, None, sink)
}

#[allow(clippy::too_many_arguments)]
pub fn chat<F>(
    home: &Path,
    chats: &Arc<Chats>,
    meter: &Arc<KeyMeter>,
    id_or_provider: &str,
    chat_key: &str,
    system: &str,
    lines: &[Line],
    sink: F,
) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    chat_with(home, Catalog::builtin(), &OsKeyStore, chats, meter, id_or_provider, chat_key, system, lines, now_ms(), sink)
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod tier_tests;

#[cfg(test)]
mod long_body_tests;

#[cfg(test)]
mod save_cancel_tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::time::Duration;

    fn test_catalog() -> Catalog {
        let raw = r#"{
          "version": 1,
          "checkedAt": "2026-12-27",
          "providers": [
            {
              "id": "testco",
              "name": "TestCo",
              "wire": "openai_chat",
              "host": "api.example.test",
              "local": false,
              "paths": { "chat": "/v1/chat/completions", "models": "/v1/models", "test": "/v1/models" },
              "auth": { "kind": "header", "header": "Authorization", "prefix": "Bearer ", "extraHeaders": {} },
              "keyPrefixes": [{ "prefix": "tkey-", "certain": true }],
              "refusedPrefixes": [],
              "keyChars": "alnum_dash_underscore",
              "keyHintPrefix": "tkey-",
              "keyPage": "https://example.test/keys",
              "limitPage": "https://example.test/limits",
              "limitReader": "none",
              "dataNote": {
                "id": "testco_default",
                "sourceUrl": "https://example.test/privacy",
                "checkedAt": "2026-12-27",
                "summary": "TestCo test note."
              },
              "requestOptions": { "tokenLimitField": "max_completion_tokens", "storeFalse": true, "includeUsage": true, "extraBody": {} },
              "stopCodes": { "sourceUrl": "https://example.test/errors", "checkedAt": "2026-12-27", "noCreditHttp": [402], "noCreditMatches": [], "declinedMatches": [], "temporary402Matches": [] },
              "defaultModel": "test-model-1",
              "models": [
                {
                  "id": "test-model-1",
                  "name": "Test Model 1",
                  "level": "recommended",
                  "inputMicrosUsd": 1000000,
                  "outputMicrosUsd": 2000000,
                  "maxOutputTokens": 8000,
                  "contextTokens": 32000,
                  "sourceUrl": "https://example.test/models",
                  "checkedAt": "2026-12-27"
                }
              ]
            }
          ]
        }"#;
        Catalog::from_json(raw).expect("valid test catalog")
    }

    #[test]
    fn pre_cancelled_save_token_never_spawns_curl() {
        let cat = test_catalog();
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        listener.set_nonblocking(true).expect("nonblocking");

        let active = Arc::new(ActiveSaveTest::new());
        active.cancel();

        let url = format!("http://127.0.0.1:{}/v1/models", addr.port());
        let res = test_at_with_slot(&cat, "testco", &url, Some("tkey-demo000000000000000000"), Some(active));
        assert_eq!(res, "cancelled");
        assert!(
            matches!(listener.accept(), Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock),
            "pre-cancelled save token must not spawn curl or connect"
        );
    }

    #[test]
    fn post_spawn_child_registration_kills_child_if_cancelled_concurrently() {
        let active = ActiveSaveTest::new();
        active.cancel();
        let child = Command::new("sleep").arg("30").spawn().expect("spawn sleep");
        assert!(!register_child_or_kill(&active, child), "cancelled token must kill and reject newly spawned child");
        assert!(active.child.lock().unwrap().is_none(), "cancelled token must leave no live child handle");
    }

    #[test]
    fn cancel_save_box_kills_hanging_test_curl_and_persists_nothing() {
        let cat = test_catalog();
        let home = std::env::temp_dir().join(format!(
            "manut-save-cancel-{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&home).unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let srv = std::thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                let _ = tx.send(());
                let _ = done_rx.recv_timeout(Duration::from_secs(5));
                drop(stream);
            }
        });

        struct EmptyKeys;
        impl KeyStore for EmptyKeys {
            fn kept(&self, _account: &str) -> Result<bool, String> {
                Ok(false)
            }
            fn read(&self, _account: &str) -> Result<Option<Zeroizing<String>>, String> {
                Ok(None)
            }
            fn write(&self, _account: &str, _value: &str) -> Result<(), String> {
                panic!("cancelled save must never write to keychain");
            }
            fn clear(&self, _account: &str) -> Result<(), String> {
                Ok(())
            }
        }

        let home_clone = home.clone();
        let url = format!("http://127.0.0.1:{port}/v1/models");
        let worker = std::thread::spawn(move || {
            let meter = KeyMeter::new();
            save_box_at_with(
                &home_clone,
                &cat,
                &EmptyKeys,
                &meter,
                "testco",
                "tkey-demo000000000000000000",
                KeyTier::Paid,
                Some("Agreed to TestCo note."),
                Some(&url),
            )
        });

        rx.recv_timeout(Duration::from_secs(5)).expect("curl connected to hanging stand-in");
        cancel_save_box(&home, "testco");
        let res = worker.join().expect("worker joined").expect("save_box result");
        let _ = done_tx.send(());
        let _ = srv.join();
        let _ = std::fs::remove_dir_all(&home);

        assert_eq!(res, SaveBoxResult { kept: false, test: "cancelled".into(), untested: false });
    }
}
