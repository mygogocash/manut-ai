//! Anthropic Messages API wire format (`POST /v1/messages`, SSE).

use super::super::catalog::{ModelSpec, ProviderSpec, ReasoningKind};
use super::super::{Failure, Line};
use super::{checked_lines, finish_body, map_common_failure, merge_safe_extra_body, Piece, TryoutToolCallAcc, Usage, Wire};
use serde_json::{json, Map, Value};

pub struct AnthropicMessages;

/// Maximum UTF-8 byte length kept for an opaque provider `redacted_thinking.data` payload so a hostile or broken
/// stream cannot grow memory unboundedly when preserving redacted blocks across turns.
pub const MAX_REDACTED_THINKING_BYTES: usize = 64 * 1024;

/// An opaque provider `redacted_thinking` content block. Its raw ciphertext `data` stays private and is never
/// formatted in `Debug` output so logs and visible chat text cannot leak it.
#[derive(Clone, PartialEq, Eq)]
pub struct RedactedThinkingBlock {
    #[allow(dead_code)] // Preserved for multi-turn assistant history round-trips when own_key/mod.rs wires blocks.
    data: String,
}

impl RedactedThinkingBlock {
    /// Wraps a non-empty opaque `data` payload when within [`MAX_REDACTED_THINKING_BYTES`], checking length before
    /// allocating so oversized stream payloads never cause a throwaway copy.
    pub fn new(data: &str) -> Option<Self> {
        if data.is_empty() || data.len() > MAX_REDACTED_THINKING_BYTES {
            return None;
        }
        Some(Self { data: data.to_owned() })
    }

    /// Serialises back into the exact provider content-block shape for multi-turn assistant history round-trips.
    #[allow(dead_code)] // Preserved for multi-turn assistant history round-trips when own_key/mod.rs wires blocks.
    pub fn as_content_block(&self) -> Value {
        json!({"type": "redacted_thinking", "data": self.data})
    }
}

impl std::fmt::Debug for RedactedThinkingBlock {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RedactedThinkingBlock([redacted])")
    }
}

/// Classified Anthropic SSE frame separating visible reply text, thinking deltas, non-fatal redacted thinking blocks,
/// stream completion, and terminal errors.
#[derive(Debug, PartialEq, Eq)]
pub enum StreamEvent {
    Text(String),
    #[allow(dead_code)] // Preserved for thought-stream forwarding when own_key/mod.rs exposes thinking events.
    Thinking(String),
    /// Provider emitted a `redacted_thinking` block. Non-fatal; carries the bounded opaque block when valid.
    #[allow(dead_code)] // Preserved for multi-turn redaction round-trips when own_key/mod.rs carries blocks.
    RedactedThinking(Option<RedactedThinkingBlock>),
    End,
    Error(Failure),
    Nothing,
}

/// Parses one Anthropic SSE `data:` line into a [`StreamEvent`], treating `redacted_thinking` non-fatally and never
/// forwarding opaque `data` bytes into visible answer text.
pub fn parse_stream_event(line: &str) -> StreamEvent {
    let Some(data) = line.strip_prefix("data:").map(str::trim) else {
        return StreamEvent::Nothing;
    };
    let Ok(v) = serde_json::from_str::<Value>(data) else {
        return StreamEvent::Nothing;
    };
    match v.get("type").and_then(Value::as_str) {
        Some("content_block_start") => match v.pointer("/content_block/type").and_then(Value::as_str) {
            Some("redacted_thinking") => {
                let block = v
                    .pointer("/content_block/data")
                    .and_then(Value::as_str)
                    .and_then(RedactedThinkingBlock::new);
                StreamEvent::RedactedThinking(block)
            }
            Some("thinking") => match v.pointer("/content_block/thinking").and_then(Value::as_str) {
                Some(text) if !text.is_empty() => StreamEvent::Thinking(text.to_owned()),
                _ => StreamEvent::Nothing,
            },
            _ => StreamEvent::Nothing,
        },
        Some("content_block_delta") => match v.pointer("/delta/type").and_then(Value::as_str) {
            Some("text_delta") => match v.pointer("/delta/text").and_then(Value::as_str) {
                Some(text) if !text.is_empty() => StreamEvent::Text(text.to_owned()),
                _ => StreamEvent::Nothing,
            },
            Some("thinking_delta") => match v.pointer("/delta/thinking").and_then(Value::as_str) {
                Some(text) if !text.is_empty() => StreamEvent::Thinking(text.to_owned()),
                _ => StreamEvent::Nothing,
            },
            // Defensive: handle a delta-shaped redacted_thinking frame non-fatally without leaking opaque data.
            Some("redacted_thinking") => {
                let block = v
                    .pointer("/delta/data")
                    .and_then(Value::as_str)
                    .and_then(RedactedThinkingBlock::new);
                StreamEvent::RedactedThinking(block)
            }
            // Adaptive thinking also emits signature_delta before visible text; never show it.
            _ => StreamEvent::Nothing,
        },
        Some("message_delta") => match v.pointer("/delta/stop_reason").and_then(Value::as_str) {
            Some("refusal") => StreamEvent::Error(Failure::Declined),
            Some("max_tokens") => StreamEvent::Error(Failure::Cut),
            _ => StreamEvent::Nothing,
        },
        Some("message_stop") => StreamEvent::End,
        Some("error") => match v.pointer("/error/type").and_then(Value::as_str) {
            Some("overloaded_error" | "rate_limit_error" | "api_error") => StreamEvent::Error(Failure::Busy),
            Some("authentication_error" | "permission_error") => StreamEvent::Error(Failure::BadKey),
            _ => StreamEvent::Error(Failure::Failed),
        },
        _ => StreamEvent::Nothing,
    }
}

impl Wire for AnthropicMessages {
    fn build_body(
        &self,
        provider: &ProviderSpec,
        model: &ModelSpec,
        system: &str,
        lines: &[Line],
        max_tokens: u32,
        extra: Option<&Value>,
    ) -> Result<String, &'static str> {
        checked_lines(lines)?;
        let messages: Vec<Value> = lines.iter().map(|l| json!({"role": l.role, "content": l.text})).collect();
        // API version 2026-10-21 refuses temperature, top_p and top_k on every model, so none are sent.
        let mut obj = Map::new();
        obj.insert("model".into(), json!(model.id));
        obj.insert("stream".into(), json!(true));
        obj.insert("max_tokens".into(), json!(max_tokens));
        if let Some(r) = &model.reasoning {
            if r.kind == ReasoningKind::AnthropicEffort && !r.value.is_empty() {
                obj.insert("output_config".into(), json!({"effort": r.value}));
            }
        }
        obj.insert("system".into(), json!(system));
        obj.insert("messages".into(), Value::Array(messages));
        merge_safe_extra_body(&mut obj, &provider.request_options.extra_body);
        let _ = extra;
        finish_body(Value::Object(obj))
    }

    fn attach_tryout_tool(&self, body_json: &str, tool_name: &str, param_name: &str) -> Result<String, &'static str> {
        let mut v: Value = serde_json::from_str(body_json).map_err(|_| "body")?;
        let obj = v.as_object_mut().ok_or("body")?;
        obj.insert(
            "tools".into(),
            json!([{
                "name": tool_name,
                "description": "Look up the status of an order by its order id.",
                "input_schema": {
                    "type": "object",
                    "properties": {
                        param_name: { "type": "string", "description": "Order identifier such as ORD-402." }
                    },
                    "required": [param_name]
                }
            }]),
        );
        finish_body(v)
    }

    fn read_tryout_tool_line(&self, line: &str, acc: &mut TryoutToolCallAcc) {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return;
        };
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return;
        };
        match v.get("type").and_then(Value::as_str) {
            Some("content_block_start") => {
                if v.pointer("/content_block/type").and_then(Value::as_str) == Some("tool_use") {
                    if let Some(name) = v.pointer("/content_block/name").and_then(Value::as_str) {
                        acc.name = Some(name.to_owned());
                    }
                    if let Some(input) = v.pointer("/content_block/input").filter(|x| x.is_object() && !x.as_object().is_none_or(|m| m.is_empty())) {
                        acc.args_value = Some(input.clone());
                    }
                }
            }
            Some("content_block_delta") => {
                if v.pointer("/delta/type").and_then(Value::as_str) == Some("input_json_delta") {
                    if let Some(part) = v.pointer("/delta/partial_json").and_then(Value::as_str) {
                        acc.args_json.push_str(part);
                    }
                }
            }
            _ => {}
        }
    }

    fn read_stream_line(&self, _provider: &ProviderSpec, line: &str) -> Piece {
        match parse_stream_event(line) {
            StreamEvent::Text(text) => Piece::Text(text),
            // Thinking deltas, signatures, and opaque redacted_thinking blocks are non-fatal stream parts; keep
            // them out of visible reply text so reasoning prose and opaque ciphertext never leak into answers.
            StreamEvent::Thinking(_) | StreamEvent::RedactedThinking(_) | StreamEvent::Nothing => Piece::Nothing,
            StreamEvent::End => Piece::End,
            StreamEvent::Error(f) => Piece::Error(f),
        }
    }

    fn read_usage(&self, line: &str) -> Option<Usage> {
        let data = line.strip_prefix("data:").map(str::trim)?;
        let v: Value = serde_json::from_str(data).ok()?;
        match v.get("type").and_then(Value::as_str) {
            Some("message_start") => {
                let u = v.pointer("/message/usage")?;
                let base = u.get("input_tokens").and_then(Value::as_u64)?;
                let cache_create = u.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
                let cache_read = u.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0);
                let input = base.saturating_add(cache_create).saturating_add(cache_read);
                // Real Anthropic SSE reports `output_tokens: 1` on `message_start`; only `message_delta` carries the final output count.
                Some(Usage { input_tokens: Some(input), output_tokens: None })
            }
            Some("message_delta") => {
                let u = v.get("usage")?;
                let input = u.get("input_tokens").and_then(Value::as_u64);
                let output = u.get("output_tokens").and_then(Value::as_u64);
                if input.is_some() || output.is_some() {
                    Some(Usage { input_tokens: input, output_tokens: output })
                } else {
                    None
                }
            }
            _ => None,
        }
    }

    fn map_failure(&self, provider: &ProviderSpec, status: u16, body: &str) -> Failure {
        map_common_failure(provider, status, body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::own_key::catalog::{Catalog, ModelLevel};

    fn hello() -> Vec<Line> {
        vec![Line { role: "user".into(), text: "Hello".into() }]
    }

    #[test]
    fn build_body_matches_alpha_for_all_three_anthropic_catalog_models() {
        // Request bodies stay byte-for-byte unchanged from alpha: no new `thinking` flags (neither enabling nor
        // `{"type":"disabled"}`) are added, `extra` is ignored, and spend remains bounded by `max_tokens`.
        let cat = Catalog::builtin();
        let provider = cat.provider("anthropic").unwrap();
        let cases = [
            (
                ModelLevel::SaveMoney,
                "claude-haiku-5-5",
                r#"{"max_tokens":8000,"messages":[{"content":"Hello","role":"user"}],"model":"claude-haiku-5-5","stream":true,"system":"Be helpful."}"#,
            ),
            (
                ModelLevel::Recommended,
                "claude-sonnet-5-6",
                r#"{"max_tokens":8000,"messages":[{"content":"Hello","role":"user"}],"model":"claude-sonnet-5-6","output_config":{"effort":"medium"},"stream":true,"system":"Be helpful."}"#,
            ),
            (
                ModelLevel::Strongest,
                "claude-opus-5-6",
                r#"{"max_tokens":8000,"messages":[{"content":"Hello","role":"user"}],"model":"claude-opus-5-6","output_config":{"effort":"medium"},"stream":true,"system":"Be helpful."}"#,
            ),
        ];

        assert_eq!(provider.models.len(), 3, "expected all three Anthropic catalog models to be covered");
        for (level, expected_id, expected_json) in cases {
            let model = provider.model_for_level(level).unwrap();
            assert_eq!(model.id, expected_id);
            let raw = AnthropicMessages
                .build_body(
                    provider,
                    model,
                    "Be helpful.",
                    &hello(),
                    model.max_output_tokens,
                    Some(&json!({"thinking": {"type": "enabled", "budget_tokens": 8192}})),
                )
                .unwrap();
            assert_eq!(raw, expected_json, "request body drifted for {expected_id}");
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert!(parsed.get("thinking").is_none(), "must not add thinking param for {expected_id}: {raw}");
        }
    }

    #[test]
    fn redacted_thinking_block_is_non_fatal_and_never_leaks_opaque_data() {
        let cat = Catalog::builtin();
        let anthropic = cat.provider("anthropic").unwrap();
        let opaque = "ErUBCkYICBgCIkOPAQUE_CIPHERTEXT_9911";
        let lines = [
            format!(r#"data: {{"type":"content_block_start","index":0,"content_block":{{"type":"redacted_thinking","data":"{opaque}","text":"should never surface"}}}}"#),
            r#"data: {"type":"content_block_stop","index":0}"#.to_string(),
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"thinking_delta","thinking":"private step"}}"#.to_string(),
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"signature_delta","signature":"sig_opaque_77"}}"#.to_string(),
            format!(r#"data: {{"type":"content_block_delta","index":0,"delta":{{"type":"redacted_thinking","data":"{opaque}"}}}}"#),
            r#"data: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}"#.to_string(),
            r#"data: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"Final answer."}}"#.to_string(),
            r#"data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}"#.to_string(),
            r#"data: {"type":"message_stop"}"#.to_string(),
        ];

        let pieces: Vec<Piece> = lines.iter().map(|l| AnthropicMessages.read_stream_line(anthropic, l)).collect();
        assert_eq!(
            pieces,
            vec![
                Piece::Nothing,
                Piece::Nothing,
                Piece::Nothing,
                Piece::Nothing,
                Piece::Nothing,
                Piece::Nothing,
                Piece::Text("Final answer.".into()),
                Piece::Nothing,
                Piece::End,
            ]
        );
        for p in &pieces {
            if let Piece::Text(t) | Piece::TextAndEnd(t) | Piece::TextAndError(t, _) = p {
                assert!(!t.contains(opaque), "opaque ciphertext leaked: {t}");
                assert!(!t.contains("should never surface"), "crafted text on redacted block leaked: {t}");
                assert!(!t.contains("private step"), "thinking delta leaked: {t}");
                assert!(!t.contains("sig_opaque_77"), "signature delta leaked: {t}");
            }
            assert!(!matches!(p, Piece::Error(_)), "redacted_thinking must never fail the stream: {p:?}");
        }
    }

    #[test]
    fn parse_stream_event_preserves_bounded_opaque_redacted_block_without_debug_leak() {
        let opaque = "ErUB_OPAQUE_BLOCK_DATA_XYZ";
        let start = format!(r#"data: {{"type":"content_block_start","index":0,"content_block":{{"type":"redacted_thinking","data":"{opaque}"}}}}"#);
        let parsed = parse_stream_event(&start);
        match &parsed {
            StreamEvent::RedactedThinking(Some(block)) => {
                assert_eq!(format!("{block:?}"), "RedactedThinkingBlock([redacted])");
                assert!(!format!("{block:?}").contains(opaque));
                assert!(!format!("{parsed:?}").contains(opaque));
                assert_eq!(block.as_content_block(), json!({"type": "redacted_thinking", "data": opaque}));
            }
            other => panic!("expected RedactedThinking(Some(_)), got {other:?}"),
        }

        // Empty or missing data still signals non-fatal redaction with no stored block.
        assert_eq!(
            parse_stream_event(r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"redacted_thinking","data":""}}"#),
            StreamEvent::RedactedThinking(None)
        );
        assert_eq!(
            parse_stream_event(r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"redacted_thinking"}}"#),
            StreamEvent::RedactedThinking(None)
        );

        // Limit + 1 bytes is dropped cleanly while keeping the redaction event non-fatal.
        let exact = "a".repeat(MAX_REDACTED_THINKING_BYTES);
        assert!(RedactedThinkingBlock::new(&exact).is_some());
        let oversized = "a".repeat(MAX_REDACTED_THINKING_BYTES + 1);
        assert!(RedactedThinkingBlock::new(&oversized).is_none());
        let over_line = format!(r#"data: {{"type":"content_block_start","index":0,"content_block":{{"type":"redacted_thinking","data":"{oversized}"}}}}"#);
        assert_eq!(parse_stream_event(&over_line), StreamEvent::RedactedThinking(None));

        // Thinking delta is classified cleanly while read_stream_line still withholds it from visible text.
        assert_eq!(
            parse_stream_event(r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}"#),
            StreamEvent::Thinking("plan".into())
        );
    }
}
