//! Buddy through the person's own AI key (item 304, docs/buddy-ai.md): an OpenAI or Anthropic key the person pastes in
//! Settings › Buddy's AI, kept in the keychain and sent only to that provider, from this shell.
//!
//! The key. One generic password item per provider (service `xyz.manut.desktop.ai`, account `openai` or `anthropic`),
//! written and removed through `api_link`'s one keychain reader and writer. No command hands the key back to the page:
//! the page learns only whether one is kept ([`status`]). It is never logged, never put in a test (tests use made-up
//! values in a scratch keychain) and never put in an address.
//!
//! Requests. As `api_link` reaches apps/api, the shell runs the system's `curl` with the request as a config on its
//! standard input, so the key travels in a header and never on a command line another program could read. The address
//! is fixed here per provider ([`endpoint`]); the page names a provider, never a host, so the key can reach no other
//! one, and never Manut AI's own backend. The model is fixed here too ([`model_of`]).
//!
//! What the page is told. An answer streams back as `{event:"delta", text}` and ends with `{event:"done"}` or
//! `{event:"error", kind}`, where `kind` is one of [`Failure`]'s words. A provider's own error text is never passed on:
//! OpenAI's answer to a wrong key repeats part of the key.
//!
//! Buddy answers in words only on this road: no tool is offered to the model, so nothing it says can act. Anything that
//! acts still goes through the one ask path (packages/approval-core) on the roads that have tools.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use zeroize::Zeroizing;

// Only the macOS keychain uses this so far, as for api_link's items.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const SERVICE: &str = "xyz.manut.desktop.ai";

/// The providers a person may bring a key for, first in this slice.
pub const PROVIDERS: [&str; 2] = ["openai", "anthropic"];

/// The model each provider answers with. Fixed here so the page cannot pick a costlier one; a person who wants another
/// waits for the model menu (docs/buddy-ai.md, "Left").
pub fn model_of(provider: &str) -> Option<&'static str> {
    match provider {
        "openai" => Some("gpt-6.1-terra"),
        "anthropic" => Some("claude-sonnet-5-6"),
        _ => None,
    }
}

/// The longest answer asked for, in the provider's tokens. Both models think by default and thinking counts against this
/// limit, so 8,000 leaves room for reasoning before the visible answer begins.
const MAX_TOKENS: u32 = 8000;
/// The most a conversation sent may weigh, as JSON: the page keeps the newest lines that fit.
const MAX_BODY: usize = 200 * 1024;
/// The most of a non-stream answer (an error) read, to tell why it failed.
const MAX_ERROR: usize = 64 * 1024;
const MIN_KEY: usize = 20;
const MAX_KEY: usize = 512;
const STATUS_MARK: &str = "__manut_status__:";

/// Why a key could not answer, or why an answer ended early, in the words the page turns into plain sentences (src/runtime/ownKey.ts).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// The provider refused the key: wrong, revoked, or for another provider.
    BadKey,
    /// The key is fine but its account has no credit or quota left.
    NoCredit,
    /// Too many requests, or the provider is overloaded: try again later.
    Busy,
    /// The model this app asks for is not open to this key.
    Model,
    /// No network, or the provider did not answer in time.
    Offline,
    /// The provider's AI declined to answer this message (Anthropic `refusal`, OpenAI `content_filter` or model refusal).
    Declined,
    /// The answer reached the output token limit (Anthropic `max_tokens`, OpenAI `length`).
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

/// A key as a provider issues them: `sk-` (Anthropic's `sk-ant-`), then letters, digits, `-` and `_`. Anything else is
/// not a key, and nothing a header or a curl config string would have to escape gets through.
pub fn checked_key(provider: &str, key: &str) -> Result<(), &'static str> {
    let prefix = match provider {
        "openai" => "sk-",
        "anthropic" => "sk-ant-",
        _ => return Err("provider"),
    };
    if key.len() < MIN_KEY || key.len() > MAX_KEY || !key.starts_with(prefix) {
        return Err("not a key");
    }
    // An Anthropic key also starts with `sk-`, so pasted into the OpenAI row it would pass the check above and the whole
    // key would go to OpenAI in a header. This one known mismatch is refused; nothing else about the format is tightened.
    if provider == "openai" && key.starts_with("sk-ant-") {
        return Err("not a key");
    }
    if !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("not a key");
    }
    Ok(())
}

/// The provider's address for `what` (`chat` or `models`): fixed, https, on the provider's own host.
pub fn endpoint(provider: &str, what: &str) -> Option<&'static str> {
    match (provider, what) {
        ("openai", "chat") => Some("https://api.openai.com/v1/chat/completions"),
        ("openai", "models") => Some("https://api.openai.com/v1/models"),
        ("anthropic", "chat") => Some("https://api.anthropic.com/v1/messages"),
        ("anthropic", "models") => Some("https://api.anthropic.com/v1/models"),
        _ => None,
    }
}

/// One line of the conversation as the page sends it.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct Line {
    pub role: String,
    pub text: String,
}

/// The JSON body of a streamed chat request in `provider`'s own shape, or why it is refused: roles other than `user` and
/// `assistant`, an empty conversation, one that does not end with the person, or one too large.
pub fn chat_body(provider: &str, system: &str, lines: &[Line]) -> Result<String, &'static str> {
    let model = model_of(provider).ok_or("provider")?;
    if lines.is_empty() || lines.last().is_some_and(|l| l.role != "user") {
        return Err("conversation");
    }
    if lines.iter().any(|l| !matches!(l.role.as_str(), "user" | "assistant")) {
        return Err("conversation");
    }
    let body = match provider {
        "openai" => {
            let mut messages = vec![json!({"role": "system", "content": system})];
            messages.extend(lines.iter().map(|l| json!({"role": l.role, "content": l.text})));
            json!({
                "model": model,
                "stream": true,
                "max_completion_tokens": MAX_TOKENS,
                "reasoning_effort": "medium",
                "store": false,
                "messages": messages,
            })
        }
        _ => {
            let messages: Vec<Value> = lines.iter().map(|l| json!({"role": l.role, "content": l.text})).collect();
            // API version 2026-10-21 refuses temperature, top_p and top_k on every model, so none are sent.
            json!({
                "model": model,
                "stream": true,
                "max_tokens": MAX_TOKENS,
                "output_config": {"effort": "medium"},
                "system": system,
                "messages": messages,
            })
        }
    };
    let text = body.to_string();
    if text.len() > MAX_BODY {
        return Err("too large");
    }
    Ok(text)
}

/// The request as the config curl reads from its standard input: the key in the provider's own header, wiped when
/// dropped and sized up front so no reallocation leaves a copy.
pub fn curl_config(provider: &str, url: &str, key: &str, body: Option<&str>) -> Zeroizing<String> {
    let room = 512 + url.len() + key.len() + body.map_or(0, |b| b.len() * 2);
    let mut config = Zeroizing::new(String::with_capacity(room));
    crate::api_link::config_line(&mut config, "url", url);
    match provider {
        "openai" => {
            config.push_str("header = \"Authorization: Bearer ");
            config.push_str(key);
            config.push_str("\"\n");
        }
        _ => {
            config.push_str("header = \"x-api-key: ");
            config.push_str(key);
            config.push_str("\"\n");
            crate::api_link::config_line(&mut config, "header", "anthropic-version: 2026-10-21");
        }
    }
    if let Some(body) = body {
        crate::api_link::config_line(&mut config, "request", "POST");
        crate::api_link::config_line(&mut config, "header", "Content-Type: application/json");
        crate::api_link::config_line(&mut config, "data-raw", body);
    }
    config
}

/// curl's command line: nothing secret. `-N` so each piece of a streamed answer comes as it arrives.
fn curl_args() -> Vec<&'static str> {
    vec![
        "-q",
        "--silent",
        "--show-error",
        "--no-buffer",
        "--globoff",
        "--proto",
        "=https,http",
        "--connect-timeout",
        "10",
        "--max-time",
        "300",
        "--write-out",
        "\\n__manut_status__:%{http_code}",
        "--config",
        "-",
    ]
}

/// Why a request that came back with `status` and `body` (not a stream) failed.
pub fn failure_of(status: u16, body: &str) -> Failure {
    let lower = body.to_ascii_lowercase();
    match status {
        // OpenAI policy blocks can arrive as HTTP 403 (`misalignment_policy_violation`) rather than a bad key.
        403 if lower.contains("misalignment_policy_violation") || lower.contains("content_policy_violation") => Failure::Declined,
        401 | 403 => Failure::BadKey,
        402 => Failure::NoCredit,
        // OpenAI says `insufficient_quota` with a 429 when the account has no credit left.
        429 if lower.contains("insufficient_quota") => Failure::NoCredit,
        429 | 500..=599 => Failure::Busy,
        // Anthropic answers a 400 `invalid_request_error` whose message speaks of the credit balance.
        400 if lower.contains("credit balance") => Failure::NoCredit,
        // OpenAI prompt-level safety blocks can arrive as HTTP 400 (`invalid_prompt` / `content_policy_violation`).
        400 if lower.contains("invalid_prompt") || lower.contains("content_policy_violation") => Failure::Declined,
        404 => Failure::Model,
        400 if lower.contains("model") => Failure::Model,
        _ => Failure::Failed,
    }
}

/// What one line of a provider's stream says.
#[derive(Debug, PartialEq, Eq)]
pub enum Piece {
    Text(String),
    /// Final visible text accompanied by an early stop reason on the same chunk.
    TextAndError(String, Failure),
    End,
    Error(Failure),
    Nothing,
}

/// One `data:` line of `provider`'s server-sent events.
pub fn piece_of(provider: &str, line: &str) -> Piece {
    let Some(data) = line.strip_prefix("data:").map(str::trim) else { return Piece::Nothing };
    if data == "[DONE]" {
        return Piece::End;
    }
    let Ok(v) = serde_json::from_str::<Value>(data) else { return Piece::Nothing };
    match provider {
        "openai" => {
            if v.get("error").is_some() {
                return Piece::Error(failure_of(500, data));
            }
            let text = v.pointer("/choices/0/delta/content").and_then(Value::as_str).filter(|s| !s.is_empty());
            // Never forward the provider's own refusal text; map both content filters and model refusals to Declined.
            let stop = match v.pointer("/choices/0/finish_reason").and_then(Value::as_str) {
                Some("content_filter") => Some(Failure::Declined),
                Some("length") => Some(Failure::Cut),
                _ => match v.pointer("/choices/0/delta/refusal").and_then(Value::as_str) {
                    Some(r) if !r.is_empty() => Some(Failure::Declined),
                    _ => None,
                },
            };
            match (text, stop) {
                (Some(t), Some(f)) => Piece::TextAndError(t.to_owned(), f),
                (Some(t), None) => Piece::Text(t.to_owned()),
                (None, Some(f)) => Piece::Error(f),
                (None, None) => Piece::Nothing,
            }
        }
        _ => match v.get("type").and_then(Value::as_str) {
            Some("content_block_delta") => match v.pointer("/delta/type").and_then(Value::as_str) {
                Some("text_delta") => match v.pointer("/delta/text").and_then(Value::as_str) {
                    Some(text) if !text.is_empty() => Piece::Text(text.to_owned()),
                    _ => Piece::Nothing,
                },
                // Adaptive thinking emits thinking_delta and signature_delta before visible text; never show them.
                _ => Piece::Nothing,
            },
            Some("message_delta") => match v.pointer("/delta/stop_reason").and_then(Value::as_str) {
                Some("refusal") => Piece::Error(Failure::Declined),
                Some("max_tokens") => Piece::Error(Failure::Cut),
                _ => Piece::Nothing,
            },
            Some("message_stop") => Piece::End,
            Some("error") => match v.pointer("/error/type").and_then(Value::as_str) {
                Some("overloaded_error" | "rate_limit_error" | "api_error") => Piece::Error(Failure::Busy),
                Some("authentication_error" | "permission_error") => Piece::Error(Failure::BadKey),
                _ => Piece::Error(Failure::Failed),
            },
            _ => Piece::Nothing,
        },
    }
}

/// curl's exit codes that mean the host was not reached (as `api_link` reads them).
fn offline_exit(code: i32) -> bool {
    matches!(code, 5 | 6 | 7 | 28 | 35 | 52 | 55 | 56)
}

/// Starts curl with `config` on its standard input. The config goes in and the pipe closes before any answer is read.
fn spawn_curl(config: &str) -> Result<Child, Failure> {
    let mut child = Command::new(crate::api_link::curl_program())
        .args(curl_args())
        .env_remove("SSLKEYLOGFILE")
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
}

impl Chats {
    /// Holds `child` under a new id, so Stop can reach it while another thread reads it, and gives back the id and the slot
    /// the reading thread waits on. The allowance's stream (api_stream.rs) holds its requests in a registry of this kind of
    /// its own, so an id of one road can never stop the other's.
    pub(crate) fn hold(&self, child: Child) -> Result<(u32, Slot), String> {
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let Ok(mut live) = self.live.lock() else {
            // Nothing could stop it, so it is not let run.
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
    /// the person stopped it rather than the stream ending of itself.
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

/// Streams one answer from `provider` at `url` with `key` for the conversation `lines`, on a thread of its own, and
/// returns its id at once. `sink` hears the deltas and then one `Done` or `Error`.
pub fn chat_at<F>(chats: &Arc<Chats>, provider: &str, url: &str, key: &str, system: &str, lines: &[Line], mut sink: F) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    checked_key(provider, key).map_err(String::from)?;
    let body = chat_body(provider, system, lines).map_err(String::from)?;
    let config = curl_config(provider, url, key, Some(&body));
    let child = spawn_curl(&config).map_err(|f| f.word().to_string())?;
    drop(config);
    // The stdout is taken out before the child goes into the slot, so Stop can kill it while this thread reads.
    let mut child = child;
    let stdout_child = child.stdout.take();
    let (id, slot) = chats.hold(child)?;
    let provider = provider.to_owned();
    let chats2 = chats.clone();
    std::thread::spawn(move || {
        // A child whose stdout this thread reads: the reader below needs it back in a Child to wait on.
        let mut reader = Child2 { slot: slot.clone(), stdout: stdout_child };
        reader.run(&provider, &mut sink);
        if let Ok(mut m) = chats2.live.lock() {
            m.remove(&id);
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
    fn run<F: FnMut(Out)>(&mut self, provider: &str, sink: &mut F) {
        let Some(stdout) = self.stdout.take() else {
            sink(Out::Error(Failure::Failed));
            return;
        };
        let mut status: Option<u16> = None;
        let mut other = String::new();
        let mut ended: Option<Out> = None;
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Some(code) = line.strip_prefix(STATUS_MARK) {
                status = code.trim().parse().ok();
                continue;
            }
            if ended.is_some() {
                continue;
            }
            match piece_of(provider, &line) {
                Piece::Text(text) => {
                    sink(Out::Delta(text));
                }
                Piece::TextAndError(text, f) => {
                    sink(Out::Delta(text));
                    ended = Some(Out::Error(f));
                }
                Piece::End => ended = Some(Out::Done),
                Piece::Error(f) => ended = Some(Out::Error(f)),
                Piece::Nothing if !line.starts_with("data:") && !line.starts_with("event:") && other.len() < MAX_ERROR => {
                    other.push_str(&line);
                    other.push('\n');
                }
                Piece::Nothing => {}
            }
        }
        let code = self.slot.lock().ok().and_then(|mut c| c.as_mut().and_then(|c| c.wait().ok())).and_then(|s| s.code());
        sink(settle(status, ended, code, &other));
    }
}

/// How an answer ended, from its HTTP status, what its stream said, curl's exit code (none when it
/// was killed by Stop) and the lines that were not part of a stream.
fn settle(status: Option<u16>, ended: Option<Out>, code: Option<i32>, other: &str) -> Out {
    match (status, ended) {
        (Some(200), Some(out)) => out,
        // A stream that stopped before its own end marker is an interrupted answer, not a finished one, unless Stop
        // killed curl (no exit code), so the page keeps the partial text and says it broke off.
        _ if code.is_none() => Out::Done,
        (Some(s), _) if s != 200 && s != 0 => Out::Error(failure_of(s, other)),
        _ if code.is_some_and(offline_exit) || status == Some(0) => Out::Error(Failure::Offline),
        _ => Out::Error(Failure::Failed),
    }
}

/// Asks `provider` at `url` whether `key` is good, with a request that costs nothing (its list of models). Answers `ok`
/// or a [`Failure`] word.
pub fn test_at(provider: &str, url: &str, key: &str) -> &'static str {
    if checked_key(provider, key).is_err() {
        return Failure::BadKey.word();
    }
    let config = curl_config(provider, url, key, None);
    let mut child = match spawn_curl(&config) {
        Ok(c) => c,
        Err(f) => return f.word(),
    };
    drop(config);
    let mut status = None;
    let mut other = String::new();
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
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
        Some(s) => failure_of(s, &other).word(),
        None => Failure::Failed.word(),
    }
}

// ---- the keychain ---------------------------------------------------------------------------------------------------

/// Whether a key for each provider is kept, as `{openai: bool, anthropic: bool}`. The keys themselves stay in the keychain.
pub fn status() -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    return status_in(&crate::api_link::mac::default_keychain()?);
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

// Opening a chat must not request password data or prompt for permission to decrypt it.
#[cfg(target_os = "macos")]
fn status_in(keychain: &security_framework::os::macos::keychain::SecKeychain) -> Result<Value, String> {
    let mut out = serde_json::Map::new();
    for p in PROVIDERS {
        out.insert(p.into(), Value::Bool(crate::api_link::mac::kept_in(keychain, SERVICE, p)?));
    }
    Ok(Value::Object(out))
}

/// The key kept for `provider`, in a buffer wiped when dropped. Only this module reads it, to send it to the provider.
pub fn read(provider: &str) -> Result<Option<Zeroizing<String>>, String> {
    if !PROVIDERS.contains(&provider) {
        return Err("provider".into());
    }
    #[cfg(target_os = "macos")]
    return crate::api_link::mac::default_keychain()
        .and_then(|k| crate::api_link::mac::read_in(&k, SERVICE, provider).map_err(String::from));
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

/// Keeps `key` for `provider`, replacing one kept before. A value that is not a key of that provider is refused first.
pub fn save(provider: &str, key: &str) -> Result<(), String> {
    checked_key(provider, key).map_err(|_| "refused".to_string())?;
    #[cfg(target_os = "macos")]
    return crate::api_link::mac::default_keychain()
        .and_then(|k| crate::api_link::mac::write_in(&k, SERVICE, provider, key).map_err(String::from));
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

/// Removes the key kept for `provider`. Removing one that is not there is not an error.
pub fn clear(provider: &str) -> Result<(), String> {
    if !PROVIDERS.contains(&provider) {
        return Err("provider".into());
    }
    #[cfg(target_os = "macos")]
    return crate::api_link::mac::default_keychain().and_then(|k| crate::api_link::mac::clear_in(&k, SERVICE, provider).map_err(String::from));
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

/// Tests the key kept for `provider` against the provider itself. `none` when no key is kept.
pub fn test(provider: &str) -> Result<&'static str, String> {
    let url = endpoint(provider, "models").ok_or("provider")?;
    match read(provider)? {
        Some(key) => Ok(test_at(provider, url, &key)),
        None => Ok("none"),
    }
}

/// Streams Buddy's answer through the key kept for `provider`. Refused with `none` when no key is kept.
pub fn chat<F>(chats: &Arc<Chats>, provider: &str, system: &str, lines: &[Line], sink: F) -> Result<u32, String>
where
    F: FnMut(Out) + Send + 'static,
{
    let url = endpoint(provider, "chat").ok_or("provider")?;
    let key = read(provider)?.ok_or("none")?;
    chat_at(chats, provider, url, &key, system, lines, sink)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::time::Duration;

    // Made-up keys of each provider's shape. No real key is ever in a test.
    const OPENAI_KEY: &str = "sk-test-0000000000000000000000";
    const ANTHROPIC_KEY: &str = "sk-ant-test-00000000000000000000";

    /// A one-request HTTP server on this computer: answers `status` with `body` (as `content-type`) and hands back the
    /// request it got.
    fn serve_once(status: u16, content_type: &'static str, body: String) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 8192];
            loop {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                seen.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&seen).to_string();
                if let Some(end) = text.find("\r\n\r\n") {
                    let length = text[..end]
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap()))
                        .unwrap_or(0);
                    if seen.len() >= end + 4 + length {
                        break;
                    }
                }
            }
            let reply = format!("HTTP/1.1 {status} X\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&seen).to_string()
        });
        (origin, handle)
    }

    fn hello() -> Vec<Line> {
        vec![Line { role: "user".into(), text: "สวัสดี".into() }]
    }

    /// Runs one chat against `url` and collects what the page would hear.
    fn collect(provider: &str, url: &str, key: &str) -> Vec<Out> {
        let (tx, rx) = mpsc::channel();
        chat_at(&Chats::new(), provider, url, key, "You are Buddy.", &hello(), move |o| tx.send(o).unwrap()).unwrap();
        let mut out = Vec::new();
        while let Ok(o) = rx.recv_timeout(Duration::from_secs(20)) {
            let last = !matches!(o, Out::Delta(_));
            out.push(o);
            if last {
                break;
            }
        }
        out
    }

    #[test]
    fn only_a_key_of_the_providers_own_shape_is_taken() {
        assert_eq!(checked_key("openai", OPENAI_KEY), Ok(()));
        assert_eq!(checked_key("anthropic", ANTHROPIC_KEY), Ok(()));
        assert!(checked_key("anthropic", OPENAI_KEY).is_err(), "an OpenAI key is not an Anthropic one");
        for bad in ["", "sk-short", "pk-0000000000000000000000000", "sk-000000000000000000000\"\nurl = \"https://evil.example/", "sk-0000000000000000000000 x"] {
            assert!(checked_key("openai", bad).is_err(), "{bad:?}");
        }
        assert!(checked_key("openai", &format!("sk-{}", "a".repeat(MAX_KEY))).is_err());
        assert!(checked_key("gemini", OPENAI_KEY).is_err());
    }

    #[test]
    fn the_key_goes_only_in_the_providers_header_and_never_on_the_command_line() {
        let c = curl_config("openai", endpoint("openai", "chat").unwrap(), OPENAI_KEY, Some("{}"));
        assert!(c.starts_with("url = \"https://api.openai.com/v1/chat/completions\"\n"));
        assert!(c.contains(&format!("header = \"Authorization: Bearer {OPENAI_KEY}\"\n")));
        let a = curl_config("anthropic", endpoint("anthropic", "chat").unwrap(), ANTHROPIC_KEY, None);
        assert!(a.contains(&format!("header = \"x-api-key: {ANTHROPIC_KEY}\"\n")));
        assert!(a.contains("anthropic-version: 2026-10-21"));
        assert!(!a.contains("request ="), "a test of the key is a GET");
        assert!(curl_args().iter().all(|x| !x.contains("sk-")));
        // every address is the provider's own, over https
        for p in PROVIDERS {
            for what in ["chat", "models"] {
                let url = endpoint(p, what).unwrap();
                assert!(url.starts_with(&format!("https://api.{p}.com/v1/")), "{url}");
            }
        }
        assert_eq!(endpoint("manut", "chat"), None);
    }

    #[test]
    fn the_body_is_the_providers_own_shape_with_a_fixed_model_and_no_tools() {
        let o: Value = serde_json::from_str(&chat_body("openai", "You are Buddy.", &hello()).unwrap()).unwrap();
        assert_eq!(o["model"], "gpt-6.1-terra");
        assert_eq!(o["stream"], true);
        assert_eq!(o["max_completion_tokens"], 8000);
        assert!(o.get("max_tokens").is_none());
        assert_eq!(o["reasoning_effort"], "medium");
        assert_eq!(o["store"], false);
        assert_eq!(o["messages"][0], json!({"role": "system", "content": "You are Buddy."}));
        assert_eq!(o["messages"][1], json!({"role": "user", "content": "สวัสดี"}));
        let a: Value = serde_json::from_str(&chat_body("anthropic", "You are Buddy.", &hello()).unwrap()).unwrap();
        assert_eq!(a["model"], "claude-sonnet-5-6");
        assert_eq!(a["stream"], true);
        assert_eq!(a["max_tokens"], 8000);
        assert_eq!(a["output_config"], json!({"effort": "medium"}));
        assert_eq!(a["system"], "You are Buddy.");
        // API version 2026-10-21 refuses sampling parameters on every model
        assert!(a.get("temperature").is_none() && a.get("top_p").is_none() && a.get("top_k").is_none());
        // words only: no tool is ever offered, so nothing the model says can act
        assert!(o.get("tools").is_none() && a.get("tools").is_none());
        // a conversation that does not end with the person, or names another role, is refused
        assert!(chat_body("openai", "s", &[]).is_err());
        assert!(chat_body("openai", "s", &[Line { role: "assistant".into(), text: "x".into() }]).is_err());
        assert!(chat_body("openai", "s", &[Line { role: "system".into(), text: "x".into() }, Line { role: "user".into(), text: "x".into() }]).is_err());
        assert!(chat_body("openai", "s", &[Line { role: "user".into(), text: "x".repeat(MAX_BODY) }]).is_err());
    }

    #[test]
    fn a_refusal_is_read_as_plain_reasons_never_the_providers_words() {
        assert_eq!(failure_of(401, r#"{"error":{"message":"Incorrect API key provided: sk-test***0000"}}"#), Failure::BadKey);
        assert_eq!(failure_of(403, r#"{"error":{"message":"Forbidden"}}"#), Failure::BadKey);
        assert_eq!(failure_of(403, r#"{"error":{"code":"misalignment_policy_violation"}}"#), Failure::Declined);
        assert_eq!(failure_of(400, r#"{"error":{"code":"invalid_prompt"}}"#), Failure::Declined);
        assert_eq!(failure_of(400, r#"{"error":{"code":"content_policy_violation"}}"#), Failure::Declined);
        assert_eq!(failure_of(429, r#"{"error":{"type":"insufficient_quota","code":"insufficient_quota"}}"#), Failure::NoCredit);
        assert_eq!(failure_of(429, r#"{"error":{"type":"rate_limit_exceeded"}}"#), Failure::Busy);
        assert_eq!(
            failure_of(400, r#"{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}"#),
            Failure::NoCredit
        );
        assert_eq!(failure_of(404, "{}"), Failure::Model);
        assert_eq!(failure_of(529, "{}"), Failure::Busy);
        assert_eq!(failure_of(418, "{}"), Failure::Failed);
        assert_eq!(Out::Error(Failure::BadKey).wire(), json!({"event": "error", "kind": "bad_key"}));
        assert_eq!(Out::Error(Failure::Declined).wire(), json!({"event": "error", "kind": "declined"}));
        assert_eq!(Out::Error(Failure::Cut).wire(), json!({"event": "error", "kind": "cut"}));
    }

    #[test]
    fn each_providers_stream_is_read_piece_by_piece() {
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#), Piece::Text("Hi".into()));
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{"reasoning_content":"think"}}]}"#), Piece::Nothing);
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{},"finish_reason":"stop"}]}"#), Piece::Nothing);
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}"#), Piece::Error(Failure::Declined));
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{},"finish_reason":"length"}]}"#), Piece::Error(Failure::Cut));
        assert_eq!(
            piece_of("openai", r#"data: {"choices":[{"delta":{"content":"last"},"finish_reason":"length"}]}"#),
            Piece::TextAndError("last".into(), Failure::Cut)
        );
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{"refusal":"Cannot help"}}]}"#), Piece::Error(Failure::Declined));
        assert_eq!(piece_of("openai", "data: [DONE]"), Piece::End);
        assert_eq!(piece_of("openai", r#"data: {"choices":[{"delta":{"role":"assistant"}}]}"#), Piece::Nothing);
        assert_eq!(piece_of("anthropic", r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"step 1"}}"#), Piece::Nothing);
        assert_eq!(piece_of("anthropic", r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}"#), Piece::Nothing);
        assert_eq!(piece_of("anthropic", r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}"#), Piece::Text("Hi".into()));
        assert_eq!(piece_of("anthropic", r#"data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}"#), Piece::Nothing);
        assert_eq!(piece_of("anthropic", r#"data: {"type":"message_delta","delta":{"stop_reason":"refusal","stop_details":{"explanation":"no"}}}"#), Piece::Error(Failure::Declined));
        assert_eq!(piece_of("anthropic", r#"data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}"#), Piece::Error(Failure::Cut));
        assert_eq!(piece_of("anthropic", r#"data: {"type":"message_stop"}"#), Piece::End);
        assert_eq!(piece_of("anthropic", r#"data: {"type":"error","error":{"type":"overloaded_error","message":"x"}}"#), Piece::Error(Failure::Busy));
        assert_eq!(piece_of("anthropic", "event: ping"), Piece::Nothing);
    }

    #[test]
    fn an_answer_streams_from_openai_and_ends_done() {
        let sse = "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\ndata: [DONE]\n\n".to_string();
        let (origin, server) = serve_once(200, "text/event-stream", sse);
        let out = collect("openai", &format!("{origin}/v1/chat/completions"), OPENAI_KEY);
        assert_eq!(out, vec![Out::Delta("Hel".into()), Out::Delta("lo".into()), Out::Done]);
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /v1/chat/completions HTTP/1.1\r\n"), "{seen}");
        assert!(seen.contains(&format!("\r\nAuthorization: Bearer {OPENAI_KEY}\r\n")), "{seen}");
    }

    #[test]
    fn an_answer_streams_from_anthropic_and_ends_done() {
        let sse = "event: message_start\ndata: {\"type\":\"message_start\"}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"สวัส\"}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ดี\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n".to_string();
        let (origin, server) = serve_once(200, "text/event-stream", sse);
        let out = collect("anthropic", &format!("{origin}/v1/messages"), ANTHROPIC_KEY);
        assert_eq!(out, vec![Out::Delta("สวัส".into()), Out::Delta("ดี".into()), Out::Done]);
        let seen = server.join().unwrap();
        assert!(seen.contains(&format!("\r\nx-api-key: {ANTHROPIC_KEY}\r\n")), "{seen}");
        assert!(seen.contains("\r\nanthropic-version: 2026-10-21\r\n"), "{seen}");
        assert!(!seen.contains("Authorization:"), "{seen}");
    }

    #[test]
    fn a_wrong_key_or_no_credit_ends_with_its_reason() {
        let (origin, server) = serve_once(401, "application/json", r#"{"error":{"message":"Incorrect API key provided: sk-test***0000","code":"invalid_api_key"}}"#.into());
        assert_eq!(collect("openai", &format!("{origin}/v1/chat/completions"), OPENAI_KEY), vec![Out::Error(Failure::BadKey)]);
        server.join().unwrap();
        let (origin, server) = serve_once(400, "application/json", r#"{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low"}}"#.into());
        assert_eq!(collect("anthropic", &format!("{origin}/v1/messages"), ANTHROPIC_KEY), vec![Out::Error(Failure::NoCredit)]);
        server.join().unwrap();
    }

    #[test]
    fn nothing_listening_is_offline_and_a_test_reads_the_same_reasons() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        assert_eq!(collect("openai", &format!("http://127.0.0.1:{port}/v1/chat/completions"), OPENAI_KEY), vec![Out::Error(Failure::Offline)]);
        assert_eq!(test_at("openai", &format!("http://127.0.0.1:{port}/v1/models"), OPENAI_KEY), "offline");
        let (origin, server) = serve_once(200, "application/json", r#"{"data":[]}"#.into());
        assert_eq!(test_at("anthropic", &format!("{origin}/v1/models"), ANTHROPIC_KEY), "ok");
        assert!(server.join().unwrap().starts_with("GET /v1/models HTTP/1.1\r\n"));
        let (origin, server) = serve_once(401, "application/json", "{}".into());
        assert_eq!(test_at("anthropic", &format!("{origin}/v1/models"), ANTHROPIC_KEY), "bad_key");
        server.join().unwrap();
        // a key of the wrong shape is never sent anywhere
        assert_eq!(test_at("openai", "http://127.0.0.1:9/v1/models", "not-a-key"), "bad_key");
        assert!(chat_at(&Chats::new(), "openai", "http://127.0.0.1:9/v1/chat/completions", "not-a-key", "s", &hello(), |_| {}).is_err());
    }

    #[test]
    fn stop_all_kills_every_live_request() {
        let chats = Chats::new();
        let mut slots = Vec::new();
        for id in 1..=2u32 {
            let child = std::process::Command::new("sleep").arg("30").spawn().unwrap();
            let slot = Arc::new(Mutex::new(Some(child)));
            chats.live.lock().unwrap().insert(id, slot.clone());
            slots.push(slot);
        }
        chats.stop_all();
        assert!(chats.live.lock().unwrap().is_empty());
        for slot in slots {
            // `wait` returns at once because the child was killed, and it has no exit code
            let status = slot.lock().unwrap().as_mut().unwrap().wait().unwrap();
            assert!(status.code().is_none());
        }
    }

    #[test]
    fn a_stream_that_stops_before_its_end_marker_is_an_error_unless_stop_killed_it() {
        // text came, HTTP 200, curl exited with 18 (partial transfer) or 0 (clean close) but no end marker was seen
        assert_eq!(settle(Some(200), None, Some(18), ""), Out::Error(Failure::Failed));
        assert_eq!(settle(Some(200), None, Some(0), ""), Out::Error(Failure::Failed));
        // killed by Stop: no exit code, so that is the person's own end
        assert_eq!(settle(Some(200), None, None, ""), Out::Done);
        // the end marker seen is a finished answer
        assert_eq!(settle(Some(200), Some(Out::Done), Some(0), ""), Out::Done);
    }

    #[test]
    fn a_key_that_is_not_one_is_refused_before_it_is_kept() {
        assert_eq!(save("openai", "hello"), Err("refused".to_string()));
        assert_eq!(save("openai", ANTHROPIC_KEY), Err("refused".to_string()), "an Anthropic key is never kept as an OpenAI one");
        assert_eq!(test_at("openai", "http://127.0.0.1:9/v1/models", ANTHROPIC_KEY), "bad_key");
        assert_eq!(save("gemini", OPENAI_KEY), Err("refused".to_string()));
        assert!(clear("gemini").is_err());
        assert!(read("../session").is_err(), "only the providers' own items, never the API's session");
    }

    #[test]
    fn thinking_before_text_is_ignored_for_both_providers() {
        let openai_sse = concat!(
            "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":null},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"working it out\"},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Answer\"},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
            "data: [DONE]\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", openai_sse.into());
        assert_eq!(collect("openai", &format!("{origin}/v1/chat/completions"), OPENAI_KEY), vec![Out::Delta("Answer".into()), Out::Done]);
        server.join().unwrap();

        let anthropic_sse = concat!(
            "event: message_start\ndata: {\"type\":\"message_start\"}\n\n",
            "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"thinking\",\"thinking\":\"\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"working it out\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"signature_delta\",\"signature\":\"sig123\"}}\n\n",
            "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n",
            "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"ตอบแล้ว\"}}\n\n",
            "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":1}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", anthropic_sse.into());
        assert_eq!(collect("anthropic", &format!("{origin}/v1/messages"), ANTHROPIC_KEY), vec![Out::Delta("ตอบแล้ว".into()), Out::Done]);
        server.join().unwrap();
    }

    #[test]
    fn declined_and_cut_endings_stream_distinctly_for_both_providers() {
        // OpenAI content_filter -> Declined
        let openai_declined = concat!(
            "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":null},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"content_filter\"}]}\n\n",
            "data: [DONE]\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", openai_declined.into());
        assert_eq!(collect("openai", &format!("{origin}/v1/chat/completions"), OPENAI_KEY), vec![Out::Error(Failure::Declined)]);
        server.join().unwrap();

        // OpenAI length -> keeps partial text (including text on the final chunk) and ends Cut
        let openai_cut = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Part 1\"},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\" part 2\"},\"finish_reason\":\"length\"}]}\n\n",
            "data: [DONE]\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", openai_cut.into());
        assert_eq!(
            collect("openai", &format!("{origin}/v1/chat/completions"), OPENAI_KEY),
            vec![Out::Delta("Part 1".into()), Out::Delta(" part 2".into()), Out::Error(Failure::Cut)]
        );
        server.join().unwrap();

        // Anthropic refusal -> Declined (provider stop_details are never passed on)
        let anthropic_declined = concat!(
            "event: message_start\ndata: {\"type\":\"message_start\"}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\",\"stop_details\":{\"type\":\"refusal\",\"category\":\"policy\",\"explanation\":\"internal\"}}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", anthropic_declined.into());
        assert_eq!(collect("anthropic", &format!("{origin}/v1/messages"), ANTHROPIC_KEY), vec![Out::Error(Failure::Declined)]);
        server.join().unwrap();

        // Anthropic max_tokens -> keeps partial text and ends Cut
        let anthropic_cut = concat!(
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"plan\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"Half\"}}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", anthropic_cut.into());
        assert_eq!(
            collect("anthropic", &format!("{origin}/v1/messages"), ANTHROPIC_KEY),
            vec![Out::Delta("Half".into()), Out::Error(Failure::Cut)]
        );
        server.join().unwrap();

        // Thinking that exhausts the token limit before any visible text still ends Cut
        let anthropic_thinking_cut = concat!(
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"long thought\"}}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let (origin, server) = serve_once(200, "text/event-stream", anthropic_thinking_cut.into());
        assert_eq!(collect("anthropic", &format!("{origin}/v1/messages"), ANTHROPIC_KEY), vec![Out::Error(Failure::Cut)]);
        server.join().unwrap();
    }

    #[cfg(target_os = "macos")]
    mod keychain {
        use super::*;
        use crate::api_link::mac;
        use crate::api_link::scratch_keychain::scratch;

        #[test]
        fn status_checks_presence_even_when_the_password_cannot_be_read_as_text() {
            let s = scratch("own-key-status");
            s.keychain.set_generic_password(SERVICE, "openai", &[0xff]).unwrap();
            assert!(mac::read_in(&s.keychain, SERVICE, "openai").is_err());
            assert_eq!(status_in(&s.keychain).unwrap(), serde_json::json!({"openai": true, "anthropic": false}));
        }

        #[test]
        fn keeps_one_key_per_provider_under_its_own_service_and_clears_it() {
            let s = scratch("own-key");
            assert_eq!(mac::read_in(&s.keychain, SERVICE, "openai").unwrap(), None);
            mac::write_in(&s.keychain, SERVICE, "openai", OPENAI_KEY).unwrap();
            mac::write_in(&s.keychain, SERVICE, "anthropic", ANTHROPIC_KEY).unwrap();
            assert_eq!(mac::read_in(&s.keychain, SERVICE, "openai").unwrap().as_deref().map(String::as_str), Some(OPENAI_KEY));
            // apart from the API's own items
            assert_eq!(mac::read_in(&s.keychain, crate::api_link::KEYCHAIN_SERVICE, "openai").unwrap(), None);
            mac::clear_in(&s.keychain, SERVICE, "openai").unwrap();
            assert_eq!(mac::read_in(&s.keychain, SERVICE, "openai").unwrap(), None);
            assert!(mac::read_in(&s.keychain, SERVICE, "anthropic").unwrap().is_some());
            mac::clear_in(&s.keychain, SERVICE, "openai").unwrap();
        }
    }
}
