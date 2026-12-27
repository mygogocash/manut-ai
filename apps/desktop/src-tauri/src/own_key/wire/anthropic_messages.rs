//! Anthropic Messages API wire format (`POST /v1/messages`, SSE).

use super::super::catalog::{ModelSpec, ProviderSpec, ReasoningKind};
use super::super::{Failure, Line};
use super::{checked_lines, finish_body, map_common_failure, merge_safe_extra_body, Piece, TryoutToolCallAcc, Usage, Wire};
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
