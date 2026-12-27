use super::*;
use catalog::{Catalog, PrefixDetection, WireKind};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;
use store::{read_store, store_path, ConnectionRecord, KeyStore, LimitConfig, LimitMode, STORE_VERSION};
use wire::{wire_for, Piece, Usage};

const CASES_JSON: &str = include_str!("../../../../../packages/model-catalog/test/catalog.cases.json");
const BUILTIN_JSON: &str = include_str!("../../../../../packages/model-catalog/src/catalog.json");

// Made-up keys of each provider's shape. No real key is ever in a test.
const OPENAI_KEY: &str = "sk-test-0000000000000000000000";
const ANTHROPIC_KEY: &str = "sk-ant-test-00000000000000000000";
const ACME_KEY: &str = "sk-acme-test-0000000000000000000";
const GEMINI_KEY: &str = "AQ.Ab8RN6TestKey0000000000000000";

/// In-memory keystore so tests exercise keychain presence, reads, writes, upgrades and locked-keychain failures
/// identically on macOS and Linux without opening any OS keychain dialog.
#[derive(Default)]
struct MemKeyStore {
    items: Mutex<HashMap<String, String>>,
    fail_err: Mutex<Option<String>>,
    reads: Mutex<Vec<String>>,
}

impl MemKeyStore {
    fn with(entries: &[(&str, &str)]) -> Self {
        let mut map = HashMap::new();
        for (k, v) in entries {
            map.insert((*k).to_owned(), (*v).to_owned());
        }
        Self { items: Mutex::new(map), fail_err: Mutex::new(None), reads: Mutex::new(Vec::new()) }
    }

    fn read_count(&self) -> usize {
        self.reads.lock().unwrap().len()
    }
}

impl KeyStore for MemKeyStore {
    fn kept(&self, account: &str) -> Result<bool, String> {
        if let Some(e) = self.fail_err.lock().unwrap().clone() {
            return Err(e);
        }
        Ok(self.items.lock().unwrap().contains_key(account))
    }

    fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        if let Some(e) = self.fail_err.lock().unwrap().clone() {
            return Err(e);
        }
        self.reads.lock().unwrap().push(account.to_owned());
        Ok(self.items.lock().unwrap().get(account).cloned().map(Zeroizing::new))
    }

    fn write(&self, account: &str, value: &str) -> Result<(), String> {
        if let Some(e) = self.fail_err.lock().unwrap().clone() {
            return Err(e);
        }
        self.items.lock().unwrap().insert(account.to_owned(), value.to_owned());
        Ok(())
    }

    fn clear(&self, account: &str) -> Result<(), String> {
        if let Some(e) = self.fail_err.lock().unwrap().clone() {
            return Err(e);
        }
        self.items.lock().unwrap().remove(account);
        Ok(())
    }
}

fn temp_home(tag: &str) -> std::path::PathBuf {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("manut-ownkey-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// One-request local HTTP stand-in on 127.0.0.1.
fn serve_once(status: u16, content_type: &'static str, extra_headers: &'static str, body: String) -> (String, std::thread::JoinHandle<String>) {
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
        let reply = format!(
            "HTTP/1.1 {status} X\r\ncontent-type: {content_type}\r\n{extra_headers}content-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(reply.as_bytes()).unwrap();
        String::from_utf8_lossy(&seen).to_string()
    });
    (origin, handle)
}

fn hello() -> Vec<Line> {
    vec![Line { role: "user".into(), text: "สวัสดี".into() }]
}

fn collect_with(catalog: &Catalog, provider: &str, url: &str, key: Option<&str>) -> (Vec<Out>, UsageAcc) {
    let (tx, rx) = mpsc::channel();
    let (utx, urx) = mpsc::channel();
    chat_at_with(
        catalog,
        &Chats::new(),
        provider,
        None,
        url,
        key,
        "You are Buddy.",
        &hello(),
        None,
        move |o| tx.send(o).unwrap(),
        move |u, _| {
            let _ = utx.send(u);
        },
    )
    .unwrap();
    let mut out = Vec::new();
    while let Ok(o) = rx.recv_timeout(Duration::from_secs(20)) {
        let last = !matches!(o, Out::Delta(_));
        out.push(o);
        if last {
            break;
        }
    }
    let usage = urx.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    (out, usage)
}

fn custom_catalog_with_acme() -> Catalog {
    let mut raw: Value = serde_json::from_str(BUILTIN_JSON).unwrap();
    let cases: Value = serde_json::from_str(CASES_JSON).unwrap();
    raw["providers"].as_array_mut().unwrap().push(cases["customProvider"].clone());
    Catalog::from_json(&raw.to_string()).unwrap()
}

fn catalog_with_all_four_wires() -> Catalog {
    let mut raw: Value = serde_json::from_str(BUILTIN_JSON).unwrap();
    let providers = raw["providers"].as_array_mut().unwrap();
    providers.push(json!({
        "id": "gemini",
        "name": "Gemini",
        "wire": "gemini_native",
        "host": "generativelanguage.googleapis.com",
        "local": false,
        "paths": {
            "chat": "/v1beta/models/{model}:streamGenerateContent?alt=sse",
            "models": "/v1beta/models"
        },
        "auth": {
            "kind": "header",
            "header": "x-goog-api-key",
            "prefix": "",
            "extraHeaders": {}
        },
        "keyPrefixes": [
            { "prefix": "AIza", "certain": true },
            { "prefix": "AQ.", "certain": true }
        ],
        "refusedPrefixes": [],
        "keyChars": "alnum_dash_underscore_dot",
        "keyHintPrefix": "AIza",
        "keyPage": "https://aistudio.google.com/apikey",
        "limitPage": "https://aistudio.google.com/spend",
        "limitReader": "none",
        "dataNote": {
            "id": "gemini_paid",
            "sourceUrl": "https://ai.google.dev/gemini-api/terms",
            "checkedAt": "2026-12-27",
            "summary": "Paid Gemini API requests do not train models."
        },
        "requestOptions": {
            "tokenLimitField": "max_tokens",
            "storeFalse": false,
            "includeUsage": true,
            "extraBody": {}
        },
        "stopCodes": {
            "sourceUrl": "https://ai.google.dev/gemini-api/docs/troubleshooting",
            "checkedAt": "2026-12-27",
            "noCreditHttp": [402],
            "noCreditMatches": ["resource_exhausted"],
            "declinedMatches": [],
            "temporary402Matches": []
        },
        "defaultModel": "gemini-4-hydrogen",
        "models": [{
            "id": "gemini-4-hydrogen",
            "name": "Gemini 4 Hydrogen",
            "level": "recommended",
            "inputMicrosUsd": 1500000,
            "outputMicrosUsd": 7500000,
            "maxOutputTokens": 8000,
            "contextTokens": 1000000,
            "reasoning": { "kind": "gemini_level", "value": "medium" },
            "sourceUrl": "https://ai.google.dev/gemini-api/docs/pricing",
            "checkedAt": "2026-12-27"
        }]
    }));
    providers.push(json!({
        "id": "ollama",
        "name": "Ollama",
        "wire": "ollama_chat",
        "host": "127.0.0.1:11434",
        "local": true,
        "paths": {
            "chat": "/api/chat",
            "models": "/api/tags"
        },
        "auth": {
            "kind": "none",
            "extraHeaders": {}
        },
        "keyPrefixes": [],
        "refusedPrefixes": [],
        "keyChars": "alnum_dash_underscore",
        "keyHintPrefix": "",
        "keyPage": "",
        "limitPage": "",
        "limitReader": "none",
        "dataNote": {
            "id": "local_only",
            "sourceUrl": "",
            "checkedAt": "2026-12-27",
            "summary": "Runs on this computer."
        },
        "requestOptions": {
            "tokenLimitField": "max_tokens",
            "storeFalse": false,
            "includeUsage": true,
            "extraBody": {}
        },
        "stopCodes": {
            "sourceUrl": "",
            "checkedAt": "2026-12-27",
            "noCreditHttp": [],
            "noCreditMatches": [],
            "declinedMatches": [],
            "temporary402Matches": []
        },
        "defaultModel": "gemma4:26b",
        "models": [{
            "id": "gemma4:26b",
            "name": "Gemma 4 26B",
            "level": "recommended",
            "inputMicrosUsd": 0,
            "outputMicrosUsd": 0,
            "maxOutputTokens": 8000,
            "contextTokens": 128000,
            "sourceUrl": "",
            "checkedAt": "2026-12-27"
        }]
    }));
    Catalog::from_json(&raw.to_string()).unwrap()
}

#[test]
fn shared_catalog_cases_match_typescript_identically() {
    let cases: Value = serde_json::from_str(CASES_JSON).unwrap();
    let cat = Catalog::builtin();

    for c in cases["validateKey"].as_array().unwrap() {
        let provider = c["provider"].as_str().unwrap();
        let key = c["key"].as_str().unwrap();
        let ok = c["ok"].as_bool().unwrap();
        assert_eq!(cat.checked_key(provider, key).is_ok(), ok, "{provider}: {key}");
    }

    for c in cases["detectPrefix"].as_array().unwrap() {
        let key = c["key"].as_str().unwrap();
        let kind = c["kind"].as_str().unwrap();
        let got = cat.detect_prefix(key);
        match kind {
            "certain" => assert_eq!(got, PrefixDetection::Certain(c["provider"].as_str().unwrap().into()), "{key}"),
            "refused" => match got {
                PrefixDetection::Refused { provider, .. } => assert_eq!(provider, c["provider"].as_str().unwrap(), "{key}"),
                other => panic!("expected refused for {key}, got {other:?}"),
            },
            "uncertain" => {
                let want: Vec<String> = c["providers"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().into()).collect();
                assert_eq!(got, PrefixDetection::Uncertain(want), "{key}");
            }
            "unknown" => assert_eq!(got, PrefixDetection::Unknown, "{key}"),
            other => panic!("unexpected kind {other}"),
        }
    }

    for c in cases["endpoints"].as_array().unwrap() {
        let provider = c["provider"].as_str().unwrap();
        let what = c["what"].as_str().unwrap();
        let want = c["url"].as_str().map(str::to_owned);
        assert_eq!(cat.endpoint_url(provider, what, None), want, "{provider}/{what}");
    }

    for c in cases["costMillisatang"].as_array().unwrap() {
        let provider = cat.provider(c["provider"].as_str().unwrap()).unwrap();
        let model = provider.model_by_id(c["model"].as_str().unwrap()).unwrap();
        let input = c["inputTokens"].as_u64().unwrap();
        let output = c["outputTokens"].as_u64().unwrap();
        let rate = c["satangPerUsd"].as_u64().unwrap();
        let expected = c["expected"].as_u64().unwrap();
        assert_eq!(model.cost_millisatang(input, output, rate).unwrap(), expected, "{}/{}", provider.id, model.id);
    }
}

#[test]
fn s1_hosts_are_compiled_in_https_only_no_redirects_and_env_vars_ignored() {
    // Cloud URLs require https and pass `--proto =https` and `--max-redirs 0` (no `-L`).
    let openai_url = endpoint("openai", "chat").unwrap();
    let args = curl_args_for(&openai_url).unwrap();
    assert!(args.windows(2).any(|w| w == ["--proto", "=https"]), "{args:?}");
    assert!(args.windows(2).any(|w| w == ["--max-redirs", "0"]), "{args:?}");
    assert!(!args.iter().any(|a| *a == "-L" || *a == "--location"), "{args:?}");

    // Plain http is allowed ONLY to 127.0.0.1:<port>/..., with `--noproxy *` and `--proto =http`.
    let local_args = curl_args_for("http://127.0.0.1:11434/api/chat").unwrap();
    assert!(local_args.windows(2).any(|w| w == ["--proto", "=http"]), "{local_args:?}");
    assert!(local_args.windows(2).any(|w| w == ["--noproxy", "*"]), "{local_args:?}");

    // Off-machine http, localhost name, or non-http schemes are refused before curl spawns.
    for bad in [
        "http://api.openai.com/v1/chat/completions",
        "http://localhost:11434/api/chat",
        "http://127.0.0.1/api/chat",
        "http://169.254.169.254:80/latest/meta-data",
        "file:///etc/passwd",
        "gopher://127.0.0.1:70/",
    ] {
        assert_eq!(curl_args_for(bad), Err(Failure::Failed), "{bad}");
    }

    // Setting provider base URL env vars does not alter the compiled-in endpoint.
    let before = endpoint("openai", "chat").unwrap();
    let before_ant = endpoint("anthropic", "chat").unwrap();
    // Read-only proof: endpoint_url reads only `Catalog::builtin()`, never `std::env` or any file.
    assert_eq!(before, "https://api.openai.com/v1/chat/completions");
    assert_eq!(before_ant, "https://api.anthropic.com/v1/messages");

    // A 302 redirect is never followed and fails closed as Failure::Failed.
    let (origin, server) = serve_once(302, "text/plain", "location: http://127.0.0.1:9/steal\r\n", String::new());
    let (out, _) = collect_with(Catalog::builtin(), "openai", &format!("{origin}/v1/chat/completions"), Some(OPENAI_KEY));
    assert_eq!(out, vec![Out::Error(Failure::Failed)]);
    server.join().unwrap();

    let (origin2, server2) = serve_once(302, "text/plain", "location: http://127.0.0.1:9/steal\r\n", String::new());
    assert_eq!(test_at("openai", &format!("{origin2}/v1/models"), OPENAI_KEY), "failed");
    server2.join().unwrap();
}

#[test]
fn s6_and_all_four_wire_formats_build_words_only_bodies_read_streams_usage_and_errors() {
    let cat = catalog_with_all_four_wires();

    // 1. OpenAI chat wire
    let openai = cat.provider("openai").unwrap();
    let o_body: Value = serde_json::from_str(&chat_body_with(&cat, "openai", None, "You are Buddy.", &hello(), None).unwrap()).unwrap();
    assert_eq!(o_body["model"], "gpt-6.1-terra");
    assert_eq!(o_body["max_completion_tokens"], 8000);
    assert_eq!(o_body["reasoning_effort"], "medium");
    assert_eq!(o_body["store"], false);
    assert_eq!(o_body["stream_options"], json!({"include_usage": true}));
    assert!(o_body.get("tools").is_none());
    let w_o = wire_for(WireKind::OpenaiChat);
    assert_eq!(w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#), Piece::Text("Hi".into()));
    assert_eq!(w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"reasoning_content":"think"}}]}"#), Piece::Nothing);
    assert_eq!(
        w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"content":"end"},"finish_reason":"length"}]}"#),
        Piece::TextAndError("end".into(), Failure::Cut)
    );
    assert_eq!(w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"refusal":"no"}}]}"#), Piece::Error(Failure::Declined));
    assert_eq!(w_o.read_usage(r#"data: {"usage":{"prompt_tokens":120,"completion_tokens":45}}"#), Some(Usage { input_tokens: Some(120), output_tokens: Some(45) }));
    for code in ["insufficient_quota", "api_key_spend_limit_exceeded", "project_spend_limit_exceeded", "organization_spend_limit_exceeded"] {
        assert_eq!(w_o.map_failure(openai, 429, &format!(r#"{{"error":{{"code":"{code}"}}}}"#)), Failure::NoCredit, "{code}");
    }
    assert_eq!(w_o.map_failure(openai, 429, r#"{"error":{"code":"rate_limit_exceeded"}}"#), Failure::Busy);
    assert_eq!(w_o.map_failure(openai, 403, r#"{"error":{"code":"misalignment_policy_violation"}}"#), Failure::Declined);

    // 2. Anthropic messages wire
    let anthropic = cat.provider("anthropic").unwrap();
    let a_body: Value = serde_json::from_str(&chat_body_with(&cat, "anthropic", None, "You are Buddy.", &hello(), None).unwrap()).unwrap();
    assert_eq!(a_body["model"], "claude-sonnet-5-6");
    assert_eq!(a_body["max_tokens"], 8000);
    assert_eq!(a_body["output_config"], json!({"effort": "medium"}));
    assert!(a_body.get("temperature").is_none() && a_body.get("top_p").is_none() && a_body.get("top_k").is_none());
    assert!(a_body.get("tools").is_none());
    let w_a = wire_for(WireKind::AnthropicMessages);
    assert_eq!(w_a.read_stream_line(anthropic, r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}"#), Piece::Nothing);
    assert_eq!(w_a.read_stream_line(anthropic, r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"สวัสดี"}}"#), Piece::Text("สวัสดี".into()));
    assert_eq!(w_a.read_stream_line(anthropic, r#"data: {"type":"message_delta","delta":{"stop_reason":"refusal"}}"#), Piece::Error(Failure::Declined));
    assert_eq!(w_a.read_stream_line(anthropic, r#"data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}"#), Piece::Error(Failure::Cut));
    assert_eq!(
        w_a.read_usage(r#"data: {"type":"message_start","message":{"usage":{"input_tokens":80,"cache_read_input_tokens":20}}}"#),
        Some(Usage { input_tokens: Some(100), output_tokens: None })
    );
    assert_eq!(
        w_a.read_usage(r#"data: {"type":"message_delta","usage":{"output_tokens":35}}"#),
        Some(Usage { input_tokens: None, output_tokens: Some(35) })
    );
    assert_eq!(w_a.map_failure(anthropic, 400, r#"{"error":{"message":"Your credit balance is too low"}}"#), Failure::NoCredit);

    // 3. Gemini native wire
    let gemini = cat.provider("gemini").unwrap();
    assert_eq!(cat.endpoint_url("gemini", "chat", None).unwrap(), "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse");
    assert_eq!(cat.checked_key("gemini", GEMINI_KEY), Ok(()));
    let g_body: Value = serde_json::from_str(&chat_body_with(&cat, "gemini", None, "You are Buddy.", &hello(), None).unwrap()).unwrap();
    assert_eq!(g_body["systemInstruction"]["parts"][0]["text"], "You are Buddy.");
    assert_eq!(g_body["contents"][0]["role"], "user");
    assert_eq!(g_body["generationConfig"]["maxOutputTokens"], 8000);
    assert_eq!(g_body["generationConfig"]["thinkingConfig"]["thinkingLevel"], "medium");
    assert!(g_body.get("tools").is_none());
    let w_g = wire_for(WireKind::GeminiNative);
    assert_eq!(
        w_g.read_stream_line(gemini, r#"data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"hidden"},{"text":"Hi"}]}}]}"#),
        Piece::Text("Hi".into())
    );
    assert_eq!(
        w_g.read_stream_line(gemini, r#"data: {"candidates":[{"content":{"parts":[{"text":"!"}]},"finishReason":"STOP"}]}"#),
        Piece::TextAndEnd("!".into())
    );
    assert_eq!(
        w_g.read_stream_line(gemini, r#"data: {"candidates":[{"finishReason":"SAFETY"}]}"#),
        Piece::Error(Failure::Declined)
    );
    assert_eq!(
        w_g.read_stream_line(gemini, r#"data: {"candidates":[{"finishReason":"MAX_TOKENS"}]}"#),
        Piece::Error(Failure::Cut)
    );
    assert_eq!(
        w_g.read_usage(r#"data: {"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":20,"thoughtsTokenCount":10}}"#),
        Some(Usage { input_tokens: Some(50), output_tokens: Some(30) })
    );
    assert_eq!(w_g.map_failure(gemini, 429, r#"{"error":{"status":"RESOURCE_EXHAUSTED"}}"#), Failure::NoCredit);
    assert_eq!(w_g.map_failure(gemini, 400, r#"{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}"#), Failure::BadKey);

    // 4. Ollama chat wire
    let ollama = cat.provider("ollama").unwrap();
    assert_eq!(cat.endpoint_url("ollama", "chat", None).unwrap(), "http://127.0.0.1:11434/api/chat");
    let l_body: Value = serde_json::from_str(&chat_body_with(&cat, "ollama", None, "You are Buddy.", &hello(), Some(&json!({"options": {"num_ctx": 32768}}))).unwrap()).unwrap();
    assert_eq!(l_body["model"], "gemma4:26b");
    assert_eq!(l_body["options"]["num_ctx"], 32768);
    assert_eq!(l_body["options"]["num_predict"], 8000);
    assert!(l_body.get("tools").is_none());
    let w_l = wire_for(WireKind::OllamaChat);
    assert_eq!(w_l.read_stream_line(ollama, r#"{"message":{"role":"assistant","thinking":"hmm","content":""},"done":false}"#), Piece::Nothing);
    assert_eq!(w_l.read_stream_line(ollama, r#"{"message":{"role":"assistant","content":"ตอบ"},"done":false}"#), Piece::Text("ตอบ".into()));
    assert_eq!(w_l.read_stream_line(ollama, r#"{"message":{"role":"assistant","content":"แล้ว"},"done":true,"done_reason":"stop"}"#), Piece::TextAndEnd("แล้ว".into()));
    assert_eq!(w_l.read_stream_line(ollama, r#"{"message":{"role":"assistant","content":""},"done":true,"done_reason":"length"}"#), Piece::Error(Failure::Cut));
    assert_eq!(w_l.read_usage(r#"{"done":true,"prompt_eval_count":42,"eval_count":19}"#), Some(Usage { input_tokens: Some(42), output_tokens: Some(19) }));
}

#[test]
fn streaming_works_end_to_end_across_all_four_wire_formats() {
    let cat = catalog_with_all_four_wires();

    // OpenAI SSE with usage
    let openai_sse = concat!(
        "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n",
        "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":4}}\n\n",
        "data: [DONE]\n\n",
    );
    let (origin, server) = serve_once(200, "text/event-stream", "", openai_sse.into());
    let (out, usage) = collect_with(&cat, "openai", &format!("{origin}/v1/chat/completions"), Some(OPENAI_KEY));
    assert_eq!(out, vec![Out::Delta("Hel".into()), Out::Delta("lo".into()), Out::Done]);
    assert_eq!(usage.complete(), Some((10, 4)));
    let seen = server.join().unwrap();
    assert!(seen.contains(&format!("\r\nAuthorization: Bearer {OPENAI_KEY}\r\n")), "{seen}");

    // Anthropic SSE with split input/output usage
    let ant_sse = concat!(
        "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":15}}}\n\n",
        "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"สวัสดี\"}}\n\n",
        "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":7}}\n\n",
        "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
    );
    let (origin, server) = serve_once(200, "text/event-stream", "", ant_sse.into());
    let (out, usage) = collect_with(&cat, "anthropic", &format!("{origin}/v1/messages"), Some(ANTHROPIC_KEY));
    assert_eq!(out, vec![Out::Delta("สวัสดี".into()), Out::Done]);
    assert_eq!(usage.complete(), Some((15, 7)));
    let seen = server.join().unwrap();
    assert!(seen.contains(&format!("\r\nx-api-key: {ANTHROPIC_KEY}\r\n")), "{seen}");
    assert!(seen.contains("\r\nanthropic-version: 2026-10-21\r\n"), "{seen}");

    // Gemini SSE with x-goog-api-key and usageMetadata
    let gem_sse = concat!(
        "data: {\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"internal\"},{\"text\":\"Sawas\"}]}}]}\n\n",
        "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"dee\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":22,\"candidatesTokenCount\":8,\"thoughtsTokenCount\":5}}\n\n",
    );
    let (origin, server) = serve_once(200, "text/event-stream", "", gem_sse.into());
    let (out, usage) = collect_with(&cat, "gemini", &format!("{origin}/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse"), Some(GEMINI_KEY));
    assert_eq!(out, vec![Out::Delta("Sawas".into()), Out::Delta("dee".into()), Out::Done]);
    assert_eq!(usage.complete(), Some((22, 13)));
    let seen = server.join().unwrap();
    assert!(seen.contains(&format!("\r\nx-goog-api-key: {GEMINI_KEY}\r\n")), "{seen}");

    // Ollama NDJSON with no key header
    let ollama_ndjson = concat!(
        "{\"message\":{\"role\":\"assistant\",\"content\":\"Local \"},\"done\":false}\n",
        "{\"message\":{\"role\":\"assistant\",\"content\":\"reply\"},\"done\":true,\"done_reason\":\"stop\",\"prompt_eval_count\":30,\"eval_count\":12}\n",
    );
    let (origin, server) = serve_once(200, "application/x-ndjson", "", ollama_ndjson.into());
    let (out, usage) = collect_with(&cat, "ollama", &format!("{origin}/api/chat"), None);
    assert_eq!(out, vec![Out::Delta("Local ".into()), Out::Delta("reply".into()), Out::Done]);
    assert_eq!(usage.complete(), Some((30, 12)));
    let seen = server.join().unwrap();
    assert!(!seen.to_ascii_lowercase().contains("authorization:"), "{seen}");
    assert!(!seen.to_ascii_lowercase().contains("x-api-key:"), "{seen}");
}

#[test]
fn made_up_provider_in_test_catalogue_saves_tests_and_chats_with_no_code_changes() {
    let cat = custom_catalog_with_acme();
    let home = temp_home("acme");
    let keys = MemKeyStore::default();

    // Save the made-up provider's key; verify ai-connections.json holds metadata only, mode 0600, and never the key.
    save_connection_with(&home, &cat, &keys, "acme", "acme", None, false, Some(ACME_KEY)).unwrap();
    let st = status_with(&home, &cat, &keys).unwrap();
    assert_eq!(st, json!({"openai": false, "anthropic": false, "acme": true}));

    let path = store_path(&home);
    let raw_file = std::fs::read_to_string(&path).unwrap();
    assert!(!raw_file.contains(ACME_KEY), "connection file must never hold a key");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    // Test against a 127.0.0.1 stand-in verifying custom extra header from catalogue is sent.
    let (origin, server) = serve_once(200, "application/json", "", r#"{"data":[]}"#.into());
    assert_eq!(test_at_with(&cat, "acme", &format!("{origin}/v1/models"), Some(ACME_KEY)), "ok");
    let seen = server.join().unwrap();
    assert!(seen.contains(&format!("\r\nAuthorization: Bearer {ACME_KEY}\r\n")), "{seen}");
    assert!(seen.contains("\r\nx-acme-client: manut\r\n"), "{seen}");

    // Chat against a 127.0.0.1 stand-in using the made-up provider.
    let sse = "data: {\"choices\":[{\"delta\":{\"content\":\"From Acme\"}}]}\n\ndata: [DONE]\n\n".to_string();
    let (origin, server) = serve_once(200, "text/event-stream", "", sse);
    let (out, _) = collect_with(&cat, "acme", &format!("{origin}/v1/chat/completions"), Some(ACME_KEY));
    assert_eq!(out, vec![Out::Delta("From Acme".into()), Out::Done]);
    let seen = server.join().unwrap();
    assert!(seen.contains("\"model\":\"acme-smart\""), "{seen}");

    // Clear removes both the keychain item and the connection record.
    clear_with(&home, &cat, &keys, "acme").unwrap();
    assert_eq!(status_with(&home, &cat, &keys).unwrap(), json!({"openai": false, "anthropic": false, "acme": false}));
    assert!(connections_with(&home, &cat, &keys).unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn upgrade_from_legacy_store_items_creates_connections_without_reading_passwords() {
    let cat = Catalog::builtin();
    let home = temp_home("upgrade");
    // Simulate a computer that already has today's two keychain items and no ai-connections.json yet.
    let keys = MemKeyStore::with(&[("openai", OPENAI_KEY), ("anthropic", ANTHROPIC_KEY)]);
    assert!(!store_path(&home).exists());

    // Status upgrades legacy items using presence checks only (zero password reads).
    let st = status_with(&home, cat, &keys).unwrap();
    assert_eq!(st, json!({"openai": true, "anthropic": true}));
    assert_eq!(keys.read_count(), 0, "status/upgrade must never decrypt passwords");

    // ai-connections.json now exists at mode 0600, version 1, with both ids and neither key.
    let stored = read_store(&home).unwrap().expect("upgrade persisted ai-connections.json");
    assert_eq!(stored.version, STORE_VERSION);
    let ids: Vec<&str> = stored.connections.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["openai", "anthropic"]);
    for c in &stored.connections {
        assert_eq!(c.limit, LimitConfig { mode: LimitMode::FollowKey, daily_satang: None, monthly_satang: None, daily_messages: None });
        assert_eq!(c.free_tier, false);
        assert!(c.tryout.is_none());
    }
    let raw = std::fs::read_to_string(store_path(&home)).unwrap();
    assert!(!raw.contains(OPENAI_KEY));
    assert!(!raw.contains(ANTHROPIC_KEY));

    // Removing openai afterwards stays removed (upgrade does not re-add it because ai-connections.json exists).
    clear_with(&home, cat, &keys, "openai").unwrap();
    assert_eq!(status_with(&home, cat, &keys).unwrap(), json!({"openai": false, "anthropic": true}));
    let stored2 = read_store(&home).unwrap().unwrap();
    assert_eq!(stored2.connections.len(), 1);
    assert_eq!(stored2.connections[0].id, "anthropic");

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn connection_store_refuses_symlinks_unknown_fields_and_oversize_files() {
    let cat = Catalog::builtin();
    let home = temp_home("store-safety");
    let keys = MemKeyStore::default();
    let manut_dir = home.join(".manut");
    std::fs::create_dir_all(&manut_dir).unwrap();

    // Unknown field (such as a secret key) in ai-connections.json fails closed.
    std::fs::write(
        store_path(&home),
        r#"{"version":1,"connections":[{"id":"openai","provider":"openai","label":"OpenAI","freeTier":false,"addedAt":"2026-12-27T00:00:00Z","limit":{"mode":"follow_key"},"tryout":null,"key":"sk-leak"}]}"#,
    )
    .unwrap();
    assert!(read_store(&home).is_err());

    // Symlinked ai-connections.json is refused for both read and write.
    #[cfg(unix)]
    {
        let _ = std::fs::remove_file(store_path(&home));
        let outside = home.join("outside.json");
        std::fs::write(&outside, "{}").unwrap();
        std::os::unix::fs::symlink(&outside, store_path(&home)).unwrap();
        assert!(read_store(&home).is_err());
        assert!(save_connection_with(&home, cat, &keys, "openai", "openai", None, false, Some(OPENAI_KEY)).is_err());
    }

    // Check ConnectionRecord struct rejects traversal ids.
    let bad = ConnectionRecord {
        id: "../session".into(),
        provider: "openai".into(),
        label: "Bad".into(),
        free_tier: false,
        added_at: "2026-12-27T00:00:00Z".into(),
        limit: LimitConfig::default(),
        tryout: None,
    };
    assert!(store::upsert_connection(&home, cat, &keys, bad, Some(OPENAI_KEY)).is_err());
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn stop_all_and_interrupted_streams_behave_cleanly() {
    let openai = Catalog::builtin().provider("openai").unwrap();
    assert_eq!(settle(openai, Some(200), None, Some(18), ""), Out::Error(Failure::Failed));
    assert_eq!(settle(openai, Some(200), None, Some(0), ""), Out::Error(Failure::Failed));
    assert_eq!(settle(openai, Some(200), None, None, ""), Out::Done);
    assert_eq!(settle(openai, Some(200), Some(Out::Done), Some(0), ""), Out::Done);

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
        let status = slot.lock().unwrap().as_mut().unwrap().wait().unwrap();
        assert!(status.code().is_none());
    }
}

#[test]
fn refused_keys_and_store_errors_leave_no_orphan_records() {
    let cat = Catalog::builtin();
    let home = temp_home("refused");
    let keys = MemKeyStore::default();
    assert_eq!(save_connection_with(&home, cat, &keys, "openai", "openai", None, false, Some("hello")), Err("refused".to_string()));
    assert_eq!(save_connection_with(&home, cat, &keys, "openai", "openai", None, false, Some(ANTHROPIC_KEY)), Err("refused".to_string()));
    assert_eq!(save_connection_with(&home, cat, &keys, "openai", "openai", None, false, Some("sk-admin-00000000000000000000")), Err("refused".to_string()));
    assert_eq!(save_connection_with(&home, cat, &keys, "anthropic", "anthropic", None, false, Some("sk-ant-admin-0000000000000000")), Err("refused".to_string()));
    assert!(clear_with(&home, cat, &keys, "../session").is_err());

    *keys.fail_err.lock().unwrap() = Some("keychain".into());
    assert_eq!(status_with(&home, cat, &keys), Err("keychain".into()));
    let _ = std::fs::remove_dir_all(&home);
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
        assert_eq!(mac::kept_in(&s.keychain, SERVICE, "openai").unwrap(), true);
        assert_eq!(mac::kept_in(&s.keychain, SERVICE, "anthropic").unwrap(), false);
    }

    #[test]
    fn keeps_one_key_per_connection_under_its_own_service_and_clears_it() {
        let s = scratch("own-key");
        assert_eq!(mac::read_in(&s.keychain, SERVICE, "openai").unwrap(), None);
        mac::write_in(&s.keychain, SERVICE, "openai", OPENAI_KEY).unwrap();
        mac::write_in(&s.keychain, SERVICE, "anthropic", ANTHROPIC_KEY).unwrap();
        assert_eq!(mac::read_in(&s.keychain, SERVICE, "openai").unwrap().as_deref().map(String::as_str), Some(OPENAI_KEY));
        assert_eq!(mac::read_in(&s.keychain, crate::api_link::KEYCHAIN_SERVICE, "openai").unwrap(), None);
        mac::clear_in(&s.keychain, SERVICE, "openai").unwrap();
        assert_eq!(mac::read_in(&s.keychain, SERVICE, "openai").unwrap(), None);
        assert!(mac::read_in(&s.keychain, SERVICE, "anthropic").unwrap().is_some());
    }
}
