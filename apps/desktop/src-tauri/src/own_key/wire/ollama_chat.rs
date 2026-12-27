//! Ollama native chat wire format (`POST /api/chat`, newline-delimited JSON).
//! Native `/api/chat` allows setting `options.num_ctx` explicitly so a small default context never silently cuts
//! Manut's instructions.

use super::super::catalog::{ModelSpec, ProviderSpec};
use super::super::{Failure, Line};
use super::{checked_lines, finish_body, map_common_failure, Piece, Usage, Wire};
use serde_json::{json, Map, Value};

pub struct OllamaChat;

impl Wire for OllamaChat {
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

        let mut options = Map::new();
        options.insert("num_predict".into(), json!(max_tokens));

        let mut obj = Map::new();
        obj.insert("model".into(), json!(model.id));
        obj.insert("stream".into(), json!(true));
        obj.insert("messages".into(), Value::Array(messages));
        obj.insert("options".into(), Value::Object(options));
        for (k, v) in &provider.request_options.extra_body {
            obj.insert(k.clone(), v.clone());
        }
        if let Some(Value::Object(map)) = extra {
            for (k, v) in map {
                if k == "options" {
                    if let (Some(Value::Object(dst)), Value::Object(src)) = (obj.get_mut("options"), v) {
                        for (ok, ov) in src {
                            dst.insert(ok.clone(), ov.clone());
                        }
                        continue;
                    }
                }
                obj.insert(k.clone(), v.clone());
            }
        }
        finish_body(Value::Object(obj))
    }

    fn read_stream_line(&self, provider: &ProviderSpec, line: &str) -> Piece {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return Piece::Nothing;
        }
        let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
            return Piece::Nothing;
        };
        if v.get("error").is_some() {
            return Piece::Error(self.map_failure(provider, 500, trimmed));
        }
        // Ignore `message.thinking`; only stream visible `message.content`.
        let text = v.pointer("/message/content").and_then(Value::as_str).filter(|s| !s.is_empty());
        let done = v.get("done").and_then(Value::as_bool) == Some(true);
        if done {
            let reason = v.get("done_reason").and_then(Value::as_str);
            return match (text, reason) {
                (Some(t), Some("length")) => Piece::TextAndError(t.to_owned(), Failure::Cut),
                (None, Some("length")) => Piece::Error(Failure::Cut),
                (Some(t), _) => Piece::TextAndEnd(t.to_owned()),
                (None, _) => Piece::End,
            };
        }
        match text {
            Some(t) => Piece::Text(t.to_owned()),
            None => Piece::Nothing,
        }
    }

    fn read_usage(&self, line: &str) -> Option<Usage> {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return None;
        }
        let v: Value = serde_json::from_str(trimmed).ok()?;
        let input = v.get("prompt_eval_count").and_then(Value::as_u64);
        let output = v.get("eval_count").and_then(Value::as_u64);
        if input.is_some() || output.is_some() {
            Some(Usage { input_tokens: input, output_tokens: output })
        } else {
            None
        }
    }

    fn map_failure(&self, provider: &ProviderSpec, status: u16, body: &str) -> Failure {
        let lower = body.to_ascii_lowercase();
        if lower.contains("model") && lower.contains("not found") {
            return Failure::Model;
        }
        map_common_failure(provider, status, body)
    }
}
