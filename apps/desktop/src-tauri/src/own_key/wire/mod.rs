//! Four wire formats behind one trait (item 394): `anthropic_messages`, `openai_chat`, `gemini_native`, `ollama_chat`.
//!
//! Each wire builds a words-only chat request body (never offering tools on this road), reads one stream line,
//! extracts provider token usage, and maps an HTTP failure to a plain [`Failure`] reason.

pub mod anthropic_messages;
pub mod gemini_native;
pub mod ollama_chat;
pub mod openai_chat;

use super::catalog::{is_reserved_body_key, ModelSpec, ProviderSpec, WireKind};
use super::{Failure, Line, MAX_BODY};
use serde_json::{Map, Value};

/// Token counts extracted from a provider's stream line. Providers split input and output across chunks (for example
/// Anthropic sends input in `message_start` and output in `message_delta`), so [`UsageAcc`] merges partial updates.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

/// Accumulates token usage across every line of one streamed response.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UsageAcc {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

impl UsageAcc {
    pub fn merge(&mut self, next: Usage) {
        if let Some(i) = next.input_tokens {
            // Never allow a later partial count (such as Anthropic message_delta without cache tokens) to shrink an
            // earlier inclusive input token count.
            self.input_tokens = Some(self.input_tokens.map_or(i, |prev| prev.max(i)));
        }
        if let Some(o) = next.output_tokens {
            self.output_tokens = Some(self.output_tokens.map_or(o, |prev| prev.max(o)));
        }
    }

    pub fn complete(&self) -> Option<(u64, u64)> {
        Some((self.input_tokens?, self.output_tokens?))
    }
}

/// What one line of a provider's stream carries.
#[derive(Debug, PartialEq, Eq)]
pub enum Piece {
    Text(String),
    /// Final visible text accompanied by a normal end on the same chunk (Gemini SSE, Ollama NDJSON).
    TextAndEnd(String),
    /// Final visible text accompanied by an early stop reason on the same chunk.
    TextAndError(String, Failure),
    End,
    Error(Failure),
    Nothing,
}

/// Accumulator for the single made-up tool call checked by K5 try-out check #5 (S6). Never executed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TryoutToolCallAcc {
    pub name: Option<String>,
    pub args_json: String,
    pub args_value: Option<Value>,
}

impl TryoutToolCallAcc {
    pub fn parsed_args(&self) -> Option<Value> {
        if let Some(v) = &self.args_value {
            return Some(v.clone());
        }
        serde_json::from_str::<Value>(self.args_json.trim()).ok()
    }
}

/// One wire format implementation. Every provider row in `catalog.json` picks one of the four.
pub trait Wire: Sync {
    /// Builds the streamed chat JSON body for `provider` and `model`.
    fn build_body(
        &self,
        provider: &ProviderSpec,
        model: &ModelSpec,
        system: &str,
        lines: &[Line],
        max_tokens: u32,
        extra: Option<&Value>,
    ) -> Result<String, &'static str>;

    /// Attaches the one compiled-in made-up tool definition (`tool_name`, `param_name`) for K5 try-out check #5 ONLY
    /// (S6: never exposed to normal chat or page callers, and the tool is never executed).
    fn attach_tryout_tool(&self, body_json: &str, tool_name: &str, param_name: &str) -> Result<String, &'static str>;

    /// Extracts streamed or complete tool-call fragments for K5 try-out check #5 ONLY.
    fn read_tryout_tool_line(&self, line: &str, acc: &mut TryoutToolCallAcc);

    /// Reads one stream line (SSE `data:` line or NDJSON line) into a [`Piece`].
    fn read_stream_line(&self, provider: &ProviderSpec, line: &str) -> Piece;

    /// Reads token usage from one stream line, when that line carries counts.
    fn read_usage(&self, line: &str) -> Option<Usage>;

    /// Maps a non-200 HTTP status and body to a plain [`Failure`] without forwarding raw provider text.
    fn map_failure(&self, provider: &ProviderSpec, status: u16, body: &str) -> Failure;
}

static ANTHROPIC: anthropic_messages::AnthropicMessages = anthropic_messages::AnthropicMessages;
static OPENAI: openai_chat::OpenaiChat = openai_chat::OpenaiChat;
static GEMINI: gemini_native::GeminiNative = gemini_native::GeminiNative;
static OLLAMA: ollama_chat::OllamaChat = ollama_chat::OllamaChat;

pub fn wire_for(kind: WireKind) -> &'static dyn Wire {
    match kind {
        WireKind::AnthropicMessages => &ANTHROPIC,
        WireKind::OpenaiChat => &OPENAI,
        WireKind::GeminiNative => &GEMINI,
        WireKind::OllamaChat => &OLLAMA,
    }
}

/// Validates conversation invariants shared by every wire format: non-empty, ends with `user`, and only `user`/`assistant`.
pub(crate) fn checked_lines(lines: &[Line]) -> Result<(), &'static str> {
    if lines.is_empty() || lines.last().is_some_and(|l| l.role != "user") {
        return Err("conversation");
    }
    if lines.iter().any(|l| !matches!(l.role.as_str(), "user" | "assistant")) {
        return Err("conversation");
    }
    Ok(())
}

/// Serializes `body` and enforces the shared byte cap so no request leaves oversized.
pub(crate) fn finish_body(body: Value) -> Result<String, &'static str> {
    let text = body.to_string();
    if text.len() > MAX_BODY {
        return Err("too large");
    }
    Ok(text)
}

/// Merges provider catalogue `extra_body` entries while refusing any reserved or tool-enabling key (S6).
pub(crate) fn merge_safe_extra_body(dst: &mut Map<String, Value>, extra_body: &std::collections::BTreeMap<String, Value>) {
    for (k, v) in extra_body {
        if !is_reserved_body_key(k) {
            dst.insert(k.clone(), v.clone());
        }
    }
}

/// Maps a mid-stream error JSON object (where `error.code` is often text rather than an HTTP status) using the
/// provider's catalogue stop codes first.
pub(crate) fn map_stream_error(provider: &ProviderSpec, body: &str, numeric_status: Option<u16>) -> Failure {
    if let Some(status) = numeric_status.filter(|&s| (400..600).contains(&s)) {
        return map_common_failure(provider, status, body);
    }
    let lower = body.to_ascii_lowercase();
    let sc = &provider.stop_codes;
    if sc.temporary402_matches.iter().any(|m| lower.contains(&m.to_ascii_lowercase())) {
        return Failure::Busy;
    }
    if sc.declined_matches.iter().any(|m| lower.contains(&m.to_ascii_lowercase())) {
        return Failure::Declined;
    }
    if sc.no_credit_matches.iter().any(|m| lower.contains(&m.to_ascii_lowercase())) {
        return Failure::NoCredit;
    }
    if lower.contains("invalid_api_key") || lower.contains("authentication_error") || lower.contains("permission_error") {
        return Failure::BadKey;
    }
    if lower.contains("rate_limit") || lower.contains("overloaded") {
        return Failure::Busy;
    }
    if lower.contains("model_not_found") || (lower.contains("model") && lower.contains("not found")) {
        return Failure::Model;
    }
    Failure::Failed
}

/// Shared catalog-driven stop-code lookup before wire-specific defaults.
pub(crate) fn map_common_failure(provider: &ProviderSpec, status: u16, body: &str) -> Failure {
    // Redirects (3xx) are never followed (S1) and always fail closed.
    if (300..400).contains(&status) {
        return Failure::Failed;
    }
    let lower = body.to_ascii_lowercase();
    let sc = &provider.stop_codes;
    if status == 402 && sc.temporary402_matches.iter().any(|m| lower.contains(&m.to_ascii_lowercase())) {
        return Failure::Busy;
    }
    if sc.no_credit_http.contains(&status) {
        return Failure::NoCredit;
    }
    if matches!(status, 400 | 403) && sc.declined_matches.iter().any(|m| lower.contains(&m.to_ascii_lowercase())) {
        return Failure::Declined;
    }
    if matches!(status, 400 | 429) && sc.no_credit_matches.iter().any(|m| lower.contains(&m.to_ascii_lowercase())) {
        return Failure::NoCredit;
    }
    match status {
        401 | 403 => Failure::BadKey,
        402 => Failure::NoCredit,
        429 | 500..=599 => Failure::Busy,
        404 => Failure::Model,
        400 if lower.contains("model") => Failure::Model,
        _ => Failure::Failed,
    }
}
