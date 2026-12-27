//! Four wire formats behind one trait (item 394): `anthropic_messages`, `openai_chat`, `gemini_native`, `ollama_chat`.
//!
//! Each wire builds a words-only chat request body (never offering tools unless an explicit try-out check passes one),
//! reads one stream line, extracts provider token usage, and maps an HTTP failure to a plain [`Failure`] reason.

pub mod anthropic_messages;
pub mod gemini_native;
pub mod ollama_chat;
pub mod openai_chat;

use super::catalog::{ModelSpec, ProviderSpec, WireKind};
use super::{Failure, Line, MAX_BODY};
use serde_json::Value;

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
            self.input_tokens = Some(i);
        }
        if let Some(o) = next.output_tokens {
            self.output_tokens = Some(o);
        }
    }

    #[cfg(test)]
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
