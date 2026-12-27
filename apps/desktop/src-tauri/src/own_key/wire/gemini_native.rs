//! Google Gemini native REST wire format (`POST /v1beta/models/{model}:streamGenerateContent?alt=sse`).
//! Uses the `x-goog-api-key` header (supplied by the catalogue's `auth`), because newer `AQ.` keys fail on the
//! OpenAI-compatible address.

use super::super::catalog::{ModelSpec, ProviderSpec, ReasoningKind};
use super::super::{Failure, Line};
use super::{
    checked_lines, finish_body, map_common_failure, map_stream_error, merge_safe_extra_body, Piece, TryoutToolCallAcc,
    Usage, Wire,
};
use serde_json::{json, Map, Value};

pub struct GeminiNative;

impl Wire for GeminiNative {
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
        let contents: Vec<Value> = lines
            .iter()
            .map(|l| {
                let role = if l.role == "assistant" { "model" } else { "user" };
                json!({"role": role, "parts": [{"text": l.text}]})
            })
            .collect();

        let mut gen_cfg = Map::new();
        gen_cfg.insert("maxOutputTokens".into(), json!(max_tokens));
        if let Some(r) = &model.reasoning {
            if r.kind == ReasoningKind::GeminiLevel && !r.value.is_empty() {
                gen_cfg.insert("thinkingConfig".into(), json!({"thinkingLevel": r.value}));
            }
        }

        let mut obj = Map::new();
        if !system.is_empty() {
            obj.insert("systemInstruction".into(), json!({"parts": [{"text": system}]}));
        }
        obj.insert("contents".into(), Value::Array(contents));
        obj.insert("generationConfig".into(), Value::Object(gen_cfg));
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
                "functionDeclarations": [{
                    "name": tool_name,
                    "description": "Look up the status of an order by its order id.",
                    "parameters": {
                        "type": "OBJECT",
                        "properties": {
                            param_name: { "type": "STRING", "description": "Order identifier such as ORD-402." }
                        },
                        "required": [param_name]
                    }
                }]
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
        if let Some(parts) = v.pointer("/candidates/0/content/parts").and_then(Value::as_array) {
            for part in parts {
                if let Some(fc) = part.get("functionCall") {
                    if let Some(name) = fc.get("name").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                        acc.name = Some(name.to_owned());
                    }
                    if let Some(args) = fc.get("args").filter(|a| a.is_object()) {
                        acc.args_value = Some(args.clone());
                    }
                }
            }
        }
    }

    fn read_stream_line(&self, provider: &ProviderSpec, line: &str) -> Piece {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return Piece::Nothing;
        };
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return Piece::Nothing;
        };
        if let Some(err) = v.get("error") {
            let status = err.get("code").and_then(Value::as_u64).and_then(|c| u16::try_from(c).ok());
            return Piece::Error(map_stream_error(provider, data, status));
        }
        if v.pointer("/promptFeedback/blockReason").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
            return Piece::Error(Failure::Declined);
        }
        let mut text = String::new();
        if let Some(parts) = v.pointer("/candidates/0/content/parts").and_then(Value::as_array) {
            for part in parts {
                // Gemini marks internal thinking parts with `"thought": true`; never display them.
                if part.get("thought").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                if let Some(s) = part.get("text").and_then(Value::as_str) {
                    text.push_str(s);
                }
            }
        }
        let finish = v.pointer("/candidates/0/finishReason").and_then(Value::as_str);
        match finish {
            Some("STOP") => {
                if text.is_empty() {
                    Piece::End
                } else {
                    Piece::TextAndEnd(text)
                }
            }
            Some("MAX_TOKENS") => {
                if text.is_empty() {
                    Piece::Error(Failure::Cut)
                } else {
                    Piece::TextAndError(text, Failure::Cut)
                }
            }
            Some("SAFETY" | "RECITATION" | "BLOCKLIST" | "PROHIBITED_CONTENT" | "SPII" | "IMAGE_SAFETY" | "MALFORMED_FUNCTION_CALL") => {
                Piece::Error(Failure::Declined)
            }
            Some(other) if !other.is_empty() && other != "FINISH_REASON_UNSPECIFIED" => {
                if text.is_empty() {
                    Piece::Error(Failure::Failed)
                } else {
                    Piece::TextAndError(text, Failure::Failed)
                }
            }
            _ => {
                if text.is_empty() {
                    Piece::Nothing
                } else {
                    Piece::Text(text)
                }
            }
        }
    }

    fn read_usage(&self, line: &str) -> Option<Usage> {
        let data = line.strip_prefix("data:").map(str::trim)?;
        let v: Value = serde_json::from_str(data).ok()?;
        let u = v.get("usageMetadata")?;
        let input = u.get("promptTokenCount").and_then(Value::as_u64);
        let candidates = u.get("candidatesTokenCount").and_then(Value::as_u64);
        let thoughts = u.get("thoughtsTokenCount").and_then(Value::as_u64).unwrap_or(0);
        // Gemini bills reasoning (`thoughtsTokenCount`) at the output token rate alongside `candidatesTokenCount`.
        let output = match candidates {
            Some(c) => Some(c.saturating_add(thoughts)),
            None if thoughts > 0 => Some(thoughts),
            None => None,
        };
        if input.is_some() || output.is_some() {
            Some(Usage { input_tokens: input, output_tokens: output })
        } else {
            None
        }
    }

    fn map_failure(&self, provider: &ProviderSpec, status: u16, body: &str) -> Failure {
        let lower = body.to_ascii_lowercase();
        if status == 400 && (lower.contains("api_key_invalid") || lower.contains("api key not valid")) {
            return Failure::BadKey;
        }
        if status == 429 && lower.contains("resource_exhausted") {
            return Failure::NoCredit;
        }
        map_common_failure(provider, status, body)
    }
}
