//! OpenAI-compatible Chat Completions wire format (`POST /v1/chat/completions`, SSE).
//! Shared by OpenAI, DeepSeek, OpenRouter, LM Studio and any OpenAI-shaped catalogue provider.

use super::super::catalog::{ModelSpec, ProviderSpec, ReasoningKind, TokenLimitField};
use super::super::{Failure, Line};
use super::{
    checked_lines, finish_body, map_common_failure, map_stream_error, merge_safe_extra_body, Piece, TryoutToolCallAcc,
    Usage, Wire,
};
use serde_json::{json, Map, Value};

pub struct OpenaiChat;

impl Wire for OpenaiChat {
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
        let mut messages = vec![json!({"role": "system", "content": system})];
        messages.extend(lines.iter().map(|l| json!({"role": l.role, "content": l.text})));

        let mut obj = Map::new();
        obj.insert("model".into(), json!(model.id));
        obj.insert("stream".into(), json!(true));
        let limit_key = match provider.request_options.token_limit_field {
            TokenLimitField::MaxCompletionTokens => "max_completion_tokens",
            TokenLimitField::MaxTokens => "max_tokens",
        };
        obj.insert(limit_key.into(), json!(max_tokens));
        if provider.request_options.store_false {
            obj.insert("store".into(), json!(false));
        }
        if provider.request_options.include_usage {
            obj.insert("stream_options".into(), json!({"include_usage": true}));
        }
        if let Some(r) = &model.reasoning {
            match r.kind {
                ReasoningKind::OpenaiEffort if !r.value.is_empty() => {
                    obj.insert("reasoning_effort".into(), json!(r.value));
                }
                ReasoningKind::DeepseekThinking => {
                    let on = r.enabled.unwrap_or(true);
                    obj.insert("thinking".into(), json!({"type": if on { "enabled" } else { "disabled" }}));
                    if !r.value.is_empty() {
                        obj.insert("reasoning_effort".into(), json!(r.value));
                    }
                }
                _ => {}
            }
        }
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
                "type": "function",
                "function": {
                    "name": tool_name,
                    "description": "Look up the status of an order by its order id.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            param_name: { "type": "string", "description": "Order identifier such as ORD-402." }
                        },
                        "required": [param_name]
                    }
                }
            }]),
        );
        obj.insert("tool_choice".into(), json!("auto"));
        finish_body(v)
    }

    fn read_tryout_tool_line(&self, line: &str, acc: &mut TryoutToolCallAcc) {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return;
        };
        if data == "[DONE]" {
            return;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return;
        };
        let tc = v
            .pointer("/choices/0/delta/tool_calls/0/function")
            .or_else(|| v.pointer("/choices/0/message/tool_calls/0/function"));
        let Some(func) = tc else {
            return;
        };
        if let Some(name) = func.get("name").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            acc.name = Some(name.to_owned());
        }
        if let Some(args) = func.get("arguments").and_then(Value::as_str) {
            acc.args_json.push_str(args);
        } else if let Some(args_obj) = func.get("arguments").filter(|a| a.is_object()) {
            acc.args_value = Some(args_obj.clone());
        }
    }

    fn read_stream_line(&self, provider: &ProviderSpec, line: &str) -> Piece {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return Piece::Nothing;
        };
        if data == "[DONE]" {
            return Piece::End;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return Piece::Nothing;
        };
        if let Some(err) = v.get("error") {
            let status = err.get("code").and_then(Value::as_u64).and_then(|c| u16::try_from(c).ok());
            return Piece::Error(map_stream_error(provider, data, status));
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

    fn read_usage(&self, line: &str) -> Option<Usage> {
        let data = line.strip_prefix("data:").map(str::trim)?;
        if data == "[DONE]" {
            return None;
        }
        let v: Value = serde_json::from_str(data).ok()?;
        let u = v.get("usage")?;
        if u.is_null() {
            return None;
        }
        let input = u.get("prompt_tokens").and_then(Value::as_u64);
        let output = u.get("completion_tokens").and_then(Value::as_u64);
        if input.is_some() || output.is_some() {
            Some(Usage { input_tokens: input, output_tokens: output })
        } else {
            None
        }
    }

    fn map_failure(&self, provider: &ProviderSpec, status: u16, body: &str) -> Failure {
        let lower = body.to_ascii_lowercase();
        if matches!(status, 400 | 413)
            && (lower.contains("context length")
                || lower.contains("context_length_exceeded")
                || lower.contains("prompt is too long")
                || lower.contains("exceeds the context"))
        {
            return Failure::PromptTooLong;
        }
        map_common_failure(provider, status, body)
    }
}
