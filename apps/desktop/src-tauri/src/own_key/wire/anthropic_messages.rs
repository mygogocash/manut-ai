//! Anthropic Messages API wire format (`POST /v1/messages`, SSE).

use super::super::catalog::{ModelSpec, ProviderSpec, ReasoningKind};
use super::super::{Failure, Line};
use super::{checked_lines, finish_body, map_common_failure, Piece, Usage, Wire};
use serde_json::{json, Map, Value};

pub struct AnthropicMessages;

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
        for (k, v) in &provider.request_options.extra_body {
            obj.insert(k.clone(), v.clone());
        }
        if let Some(Value::Object(map)) = extra {
            for (k, v) in map {
                obj.insert(k.clone(), v.clone());
            }
        }
        finish_body(Value::Object(obj))
    }

    fn read_stream_line(&self, _provider: &ProviderSpec, line: &str) -> Piece {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return Piece::Nothing;
        };
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return Piece::Nothing;
        };
        match v.get("type").and_then(Value::as_str) {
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
                let output = u.get("output_tokens").and_then(Value::as_u64);
                Some(Usage { input_tokens: Some(input), output_tokens: output })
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
