use super::*;
use catalog::{Catalog, PrefixDetection, WireKind};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;
use store::{read_store, seal_key, store_path, unseal_key, KeyStore, LimitConfig, LimitMode, STORE_VERSION};
use wire::{wire_for, Piece, Usage, UsageAcc};

const CASES_JSON: &str = include_str!("../../../../../packages/model-catalog/test/catalog.cases.json");
const BUILTIN_JSON: &str = include_str!("../../../../../packages/model-catalog/src/catalog.json");

// Made-up keys of each provider's shape. No real key is ever in a test.
const OPENAI_KEY: &str = "sk-test-0000000000000000000000";
const OPENAI_KEY_2: &str = "sk-proj-2222222222222222222222";
const ANTHROPIC_KEY: &str = "sk-ant-test-00000000000000000000";
const ACME_KEY: &str = "sk-acme-test-0000000000000000000";
const GEMINI_KEY: &str = "AQ.Ab8RN6TestKey0000000000000000";

/// In-memory keystore so tests exercise keychain presence, reads, writes, upgrades, rollbacks and locked-keychain
/// failures identically on macOS and Linux without opening any OS keychain dialog.
#[derive(Default)]
struct MemKeyStore {
    items: Mutex<HashMap<String, String>>,
    fail_err: Mutex<Option<String>>,
    fail_on_account: Mutex<Option<(String, String)>>,
    reads: Mutex<Vec<String>>,
}

impl MemKeyStore {
    fn with(entries: &[(&str, &str)]) -> Self {
        let mut map = HashMap::new();
        for (k, v) in entries {
            map.insert((*k).to_owned(), (*v).to_owned());
        }
        Self {
            items: Mutex::new(map),
            fail_err: Mutex::new(None),
            fail_on_account: Mutex::new(None),
            reads: Mutex::new(Vec::new()),
        }
    }

    fn read_count(&self) -> usize {
        self.reads.lock().unwrap().len()
    }

    fn raw_value(&self, account: &str) -> Option<String> {
        self.items.lock().unwrap().get(account).cloned()
    }
}

impl KeyStore for MemKeyStore {
    fn kept(&self, account: &str) -> Result<bool, String> {
        if let Some(e) = self.fail_err.lock().unwrap().clone() {
            return Err(e);
        }
        if let Some((target, err)) = self.fail_on_account.lock().unwrap().clone() {
            if target == account {
                return Err(err);
            }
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
    // Built-in catalog already includes openai_chat, anthropic_messages, gemini_native, and ollama_chat.
    // Give the test copy of ollama a default model so generic wire helpers can omit model_id.
    if let Some(ollama) = providers.iter_mut().find(|p| p["id"] == "ollama") {
        ollama["defaultModel"] = json!("gemma4:26b");
        ollama["models"] = json!([{
            "id": "gemma4:26b",
            "name": "Gemma 4 26B",
            "level": "recommended",
            "inputMicrosUsd": 0,
            "outputMicrosUsd": 0,
            "maxOutputTokens": 8000,
            "contextTokens": 128000,
            "sourceUrl": "",
            "checkedAt": "2026-12-27"
        }]);
    }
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

    // Shared invalid-catalogue patches must be rejected identically by Rust and TypeScript.
    let base_raw: Value = serde_json::from_str(BUILTIN_JSON).unwrap();
    for bad in cases["invalidProviderPatches"].as_array().unwrap() {
        let name = bad["name"].as_str().unwrap();
        let mut prov = cases["customProvider"].clone();
        for (k, v) in bad["patch"].as_object().unwrap() {
            prov[k] = v.clone();
        }
        let mut candidate = base_raw.clone();
        candidate["providers"] = Value::Array(vec![prov]);
        assert!(Catalog::from_json(&candidate.to_string()).is_err(), "rust accepted invalid patch: {name}");
    }
}

#[test]
fn s1_hosts_are_compiled_in_https_only_no_redirects_and_env_vars_stripped() {
    // Cloud URLs require https, disable redirects, disable proxies, and never place the key on the command line.
    let openai_url = endpoint("openai", "chat").unwrap();
    let args = curl_args_for(&openai_url).unwrap();
    assert!(args.windows(2).any(|w| w == ["--proto", "=https"]), "{args:?}");
    assert!(args.windows(2).any(|w| w == ["--max-redirs", "0"]), "{args:?}");
    assert!(args.windows(2).any(|w| w == ["--noproxy", "*"]), "{args:?}");
    assert!(!args.iter().any(|a| *a == "-L" || *a == "--location"), "{args:?}");
    assert!(args.iter().all(|a| !a.contains("sk-")));

    // Proxy and CA-override env vars are stripped before spawning curl.
    for required in ["SSLKEYLOGFILE", "CURL_CA_BUNDLE", "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"] {
        assert!(STRIPPED_CURL_ENV.contains(&required), "missing stripped env var {required}");
    }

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

    // Hostile characters in a key or prefix are escaped inside curl_config_for so no directive injection is possible.
    let openai = Catalog::builtin().provider("openai").unwrap();
    let cfg = curl_config_for(openai, &openai_url, Some("sk-a\"\\\nurl = \"https://evil.invalid/"), None);
    assert_eq!(cfg.matches("\nurl = ").count(), 0, "escaped key must not inject a url line: {}", &*cfg);
    assert!(cfg.contains(r#"sk-a\"\\\nurl = \"https://evil.invalid/"#));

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

    // Reject empty conversation, non-user tail, unknown role, and oversize body.
    assert!(chat_body_with(&cat, "openai", None, "s", &[], None).is_err());
    assert!(chat_body_with(&cat, "openai", None, "s", &[Line { role: "assistant".into(), text: "x".into() }], None).is_err());
    assert!(chat_body_with(&cat, "openai", None, "s", &[Line { role: "system".into(), text: "x".into() }, Line { role: "user".into(), text: "x".into() }], None).is_err());
    assert!(chat_body_with(&cat, "openai", None, "s", &[Line { role: "user".into(), text: "x".repeat(MAX_BODY) }], None).is_err());

    // 1. OpenAI chat wire (including mid-stream text error code `insufficient_quota`)
    let openai = cat.provider("openai").unwrap();
    let o_body: Value = serde_json::from_str(&chat_body_with(&cat, "openai", None, "You are Buddy.", &hello(), Some(&json!({"tools": [{"name": "shell"}]}))).unwrap()).unwrap();
    assert_eq!(o_body["model"], "gpt-6.1-terra");
    assert_eq!(o_body["max_completion_tokens"], 8000);
    assert_eq!(o_body["reasoning_effort"], "medium");
    assert_eq!(o_body["store"], false);
    assert_eq!(o_body["stream_options"], json!({"include_usage": true}));
    assert!(o_body.get("tools").is_none(), "extra must never inject tools (S6)");
    let w_o = wire_for(WireKind::OpenaiChat);
    assert_eq!(w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#), Piece::Text("Hi".into()));
    assert_eq!(w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"reasoning_content":"think"}}]}"#), Piece::Nothing);
    assert_eq!(
        w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"content":"end"},"finish_reason":"length"}]}"#),
        Piece::TextAndError("end".into(), Failure::Cut)
    );
    assert_eq!(w_o.read_stream_line(openai, r#"data: {"choices":[{"delta":{"refusal":"no"}}]}"#), Piece::Error(Failure::Declined));
    assert_eq!(
        w_o.read_stream_line(openai, r#"data: {"error":{"code":"insufficient_quota","message":"quota gone"}}"#),
        Piece::Error(Failure::NoCredit)
    );
    assert_eq!(
        w_o.read_stream_line(openai, r#"data: {"error":{"code":"api_key_spend_limit_exceeded"}}"#),
        Piece::Error(Failure::NoCredit)
    );
    assert_eq!(w_o.read_usage(r#"data: {"usage":{"prompt_tokens":120,"completion_tokens":45}}"#), Some(Usage { input_tokens: Some(120), output_tokens: Some(45) }));
    for code in ["insufficient_quota", "api_key_spend_limit_exceeded", "project_spend_limit_exceeded", "organization_spend_limit_exceeded"] {
        assert_eq!(w_o.map_failure(openai, 429, &format!(r#"{{"error":{{"code":"{code}"}}}}"#)), Failure::NoCredit, "{code}");
    }
    assert_eq!(w_o.map_failure(openai, 429, r#"{"error":{"code":"rate_limit_exceeded"}}"#), Failure::Busy);
    assert_eq!(w_o.map_failure(openai, 403, r#"{"error":{"code":"misalignment_policy_violation"}}"#), Failure::Declined);

    // 2. Anthropic messages wire (including cache-inclusive usage never shrunk by message_delta)
    let anthropic = cat.provider("anthropic").unwrap();
    let a_body: Value = serde_json::from_str(&chat_body_with(&cat, "anthropic", None, "You are Buddy.", &hello(), Some(&json!({"tools": []}))).unwrap()).unwrap();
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
    let mut acc = UsageAcc::default();
    acc.merge(w_a.read_usage(r#"data: {"type":"message_start","message":{"usage":{"input_tokens":80,"cache_read_input_tokens":20}}}"#).unwrap());
    acc.merge(w_a.read_usage(r#"data: {"type":"message_delta","usage":{"input_tokens":80,"output_tokens":35}}"#).unwrap());
    assert_eq!(acc.complete(), Some((100, 35)));
    assert_eq!(w_a.map_failure(anthropic, 400, r#"{"error":{"message":"Your credit balance is too low"}}"#), Failure::NoCredit);

    // 3. Gemini native wire
    let gemini = cat.provider("gemini").unwrap();
    assert_eq!(cat.endpoint_url("gemini", "chat", None).unwrap(), "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse");
    assert_eq!(cat.checked_key("gemini", GEMINI_KEY), Ok(()));
    let g_body: Value = serde_json::from_str(&chat_body_with(&cat, "gemini", None, "You are Buddy.", &hello(), Some(&json!({"tools": []}))).unwrap()).unwrap();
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
    assert_eq!(w_g.read_stream_line(gemini, r#"data: {"candidates":[{"finishReason":"SAFETY"}]}"#), Piece::Error(Failure::Declined));
    assert_eq!(w_g.read_stream_line(gemini, r#"data: {"candidates":[{"finishReason":"MAX_TOKENS"}]}"#), Piece::Error(Failure::Cut));
    assert_eq!(
        w_g.read_usage(r#"data: {"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":20,"thoughtsTokenCount":10}}"#),
        Some(Usage { input_tokens: Some(50), output_tokens: Some(30) })
    );
    assert_eq!(w_g.map_failure(gemini, 429, r#"{"error":{"status":"RESOURCE_EXHAUSTED"}}"#), Failure::NoCredit);
    assert_eq!(w_g.map_failure(gemini, 400, r#"{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}"#), Failure::BadKey);

    // 4. Ollama chat wire
    let ollama = cat.provider("ollama").unwrap();
    assert_eq!(cat.endpoint_url("ollama", "chat", None).unwrap(), "http://127.0.0.1:11434/api/chat");
    let l_body: Value = serde_json::from_str(&chat_body_with(&cat, "ollama", None, "You are Buddy.", &hello(), Some(&json!({"options": {"num_ctx": 32768}, "tools": []}))).unwrap()).unwrap();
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
fn streaming_and_http_errors_and_line_limits_work_end_to_end() {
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

    // Ollama NDJSON + non-200 error body preservation (`404 {"error":"model 'x' not found"}` -> Model)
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

    let (origin, server) = serve_once(404, "application/json", "", r#"{"error":"model 'missing' not found"}"#.into());
    let (out, _) = collect_with(&cat, "ollama", &format!("{origin}/api/chat"), None);
    assert_eq!(out, vec![Out::Error(Failure::Model)]);
    server.join().unwrap();

    // End-to-end 401, 402, 429 spend limit, offline, and oversize stream line (> MAX_STREAM_LINE)
    for (status, body, want) in [
        (401u16, r#"{"error":{"message":"Incorrect API key"}}"#, Failure::BadKey),
        (402u16, r#"{"error":{"message":"Insufficient Balance"}}"#, Failure::NoCredit),
        (429u16, r#"{"error":{"code":"project_spend_limit_exceeded"}}"#, Failure::NoCredit),
    ] {
        let (origin, server) = serve_once(status, "application/json", "", body.into());
        let (out, _) = collect_with(&cat, "openai", &format!("{origin}/v1/chat/completions"), Some(OPENAI_KEY));
        assert_eq!(out, vec![Out::Error(want)], "status {status}");
        server.join().unwrap();
    }

    // Nothing listening -> Offline
    let dead = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_port = dead.local_addr().unwrap().port();
    drop(dead);
    let (out, _) = collect_with(&cat, "openai", &format!("http://127.0.0.1:{dead_port}/v1/chat/completions"), Some(OPENAI_KEY));
    assert_eq!(out, vec![Out::Error(Failure::Offline)]);
    assert_eq!(test_at("openai", &format!("http://127.0.0.1:{dead_port}/v1/models"), OPENAI_KEY), "offline");

    // Stream line exceeding MAX_STREAM_LINE fails closed rather than allocating unboundedly.
    let huge = format!("data: {{\"choices\":[{{\"delta\":{{\"content\":\"{}\"}}}}]}}\n\n", "a".repeat(MAX_STREAM_LINE + 64));
    let (origin, server) = serve_once(200, "text/event-stream", "", huge);
    let (out, _) = collect_with(&cat, "openai", &format!("{origin}/v1/chat/completions"), Some(OPENAI_KEY));
    assert_eq!(out, vec![Out::Error(Failure::Failed)]);
    let _ = server.join();
}

#[test]
fn a_long_conversation_goes_whole_to_either_provider() {
    let cat = catalog_with_all_four_wires();
    let mut lines = vec![
        Line { role: "user".into(), text: "สวัสดี \"quoted\" \\ and a line\nurl = \"http://127.0.0.1:9/elsewhere\"\n".repeat(900) },
        Line { role: "assistant".into(), text: "x".repeat(60_000) },
    ];
    lines.extend(hello());
    for (provider_id, key, sse) in [
        ("openai", OPENAI_KEY, "data: [DONE]\n\n"),
        ("anthropic", ANTHROPIC_KEY, "data: {\"type\":\"message_stop\"}\n\n"),
    ] {
        let provider = cat.provider(provider_id).unwrap();
        let body = chat_body_with(&cat, provider_id, None, "You are Buddy.", &lines, None).unwrap();
        assert!(body.len() > 128 * 1024, "{} bytes", body.len());
        // no line of the config is longer than every curl reads: the body follows it as it is
        let config = curl_config_for(provider, "https://provider.example/v1/chat", Some(key), Some(&body));
        assert!(config.strip_suffix(body.as_str()).is_some_and(|cfg_lines| cfg_lines.lines().all(|l| l.len() < 100 * 1024)), "{provider_id}");
        let (origin, server) = serve_once(200, "text/event-stream", "", sse.to_string());
        let (tx, rx) = mpsc::channel();
        chat_at_with(
            &cat,
            &Chats::new(),
            provider_id,
            None,
            &format!("{origin}/v1/chat"),
            Some(key),
            "You are Buddy.",
            &lines,
            None,
            move |o| tx.send(o).unwrap(),
            |_, _| {},
        )
        .unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(20)).unwrap(), Out::Done, "{provider_id}");
        let seen = server.join().unwrap();
        let (head, sent) = seen.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("POST /v1/chat HTTP/1.1\r\n") && head.contains(key), "{head}");
        assert!(sent == body, "{provider_id}: the body changed on its way: {} bytes sent, {} arrived", body.len(), sent.len());
    }
}

#[test]
fn made_up_provider_in_test_catalogue_saves_tests_and_chats_through_store_with_no_code_changes() {
    let cat = custom_catalog_with_acme();
    let home = temp_home("acme");
    let keys = MemKeyStore::default();

    // Save the made-up provider's key; verify ai-connections.json holds metadata only, mode 0600, and never the key.
    save_connection_with(&home, &cat, &keys, "acme", "acme", None, None, None, Some(ACME_KEY)).unwrap();
    let st = status_with(&home, &cat, &keys).unwrap();
    assert_eq!(
        st,
        json!({
            "openai": false,
            "anthropic": false,
            "gemini": false,
            "deepseek": false,
            "openrouter": false,
            "ollama": false,
            "lmstudio": false,
            "acme": true
        })
    );

    // Verify keychain item is sealed to provider `acme` (S2).
    assert_eq!(keys.raw_value("acme").as_deref(), Some(seal_key("acme", ACME_KEY).as_str()));

    let path = store_path(&home);
    let raw_file = std::fs::read_to_string(&path).unwrap();
    assert!(!raw_file.contains(ACME_KEY), "connection file must never hold a key");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    // Test and chat against a 127.0.0.1 stand-in using the made-up provider's wire and extra headers.
    let (origin, server) = serve_once(200, "application/json", "", r#"{"data":[]}"#.into());
    assert_eq!(test_at_with(&cat, "acme", &format!("{origin}/v1/models"), Some(ACME_KEY)), "ok");
    let seen = server.join().unwrap();
    assert!(seen.contains(&format!("\r\nAuthorization: Bearer {ACME_KEY}\r\n")), "{seen}");
    assert!(seen.contains("\r\nx-acme-client: manut\r\n"), "{seen}");

    let sse = "data: {\"choices\":[{\"delta\":{\"content\":\"From Acme\"}}]}\n\ndata: [DONE]\n\n".to_string();
    let (origin, server) = serve_once(200, "text/event-stream", "", sse);
    let (out, _) = collect_with(&cat, "acme", &format!("{origin}/v1/chat/completions"), Some(ACME_KEY));
    assert_eq!(out, vec![Out::Delta("From Acme".into()), Out::Done]);
    let seen = server.join().unwrap();
    assert!(seen.contains("\"model\":\"acme-smart\""), "{seen}");

    // Full store -> endpoint -> curl flow using a local 127.0.0.1 made-up provider in a test catalogue.
    let (origin, server) = serve_once(200, "application/json", "", r#"{"models":[]}"#.into());
    let local_host = origin.strip_prefix("http://").unwrap().to_owned();
    let mut local_raw: Value = serde_json::from_str(BUILTIN_JSON).unwrap();
    local_raw["providers"].as_array_mut().unwrap().push(json!({
        "id": "localacme",
        "name": "Local Acme",
        "wire": "ollama_chat",
        "host": local_host,
        "local": true,
        "paths": { "chat": "/api/chat", "models": "/api/tags" },
        "auth": { "kind": "none", "extraHeaders": {} },
        "keyPrefixes": [],
        "refusedPrefixes": [],
        "keyChars": "alnum_dash_underscore",
        "keyHintPrefix": "",
        "keyPage": "",
        "limitPage": "",
        "limitReader": "none",
        "dataNote": { "id": "local", "sourceUrl": "", "checkedAt": "2026-12-27", "summary": "Local." },
        "requestOptions": { "tokenLimitField": "max_tokens", "storeFalse": false, "includeUsage": true, "extraBody": {} },
        "stopCodes": { "sourceUrl": "", "checkedAt": "2026-12-27", "noCreditHttp": [], "noCreditMatches": [], "declinedMatches": [], "temporary402Matches": [] },
        "defaultModel": "local-1",
        "models": [{ "id": "local-1", "name": "Local 1", "level": "recommended", "inputMicrosUsd": 0, "outputMicrosUsd": 0, "maxOutputTokens": 4000, "contextTokens": 32000, "sourceUrl": "", "checkedAt": "2026-12-27" }]
    }));
    let local_cat = Catalog::from_json(&local_raw.to_string()).unwrap();
    save_connection_with(&home, &local_cat, &keys, "localacme", "localacme", None, None, None, None).unwrap();
    assert_eq!(test_with(&home, &local_cat, &keys, "localacme").unwrap(), "ok");
    server.join().unwrap();

    // Clear removes both the keychain item and the connection record.
    clear_with(&home, &cat, &keys, "acme").unwrap();
    let cleared_st = status_with(&home, &cat, &keys).unwrap();
    assert_eq!(cleared_st["acme"], json!(false));
    assert_eq!(cleared_st["openai"], json!(false));
    assert_eq!(cleared_st["anthropic"], json!(false));
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn s2_key_provider_seal_refuses_tampered_connections_file_and_resave_preserves_settings() {
    let cat = custom_catalog_with_acme();
    let home = temp_home("seal-and-resave");
    let keys = MemKeyStore::default();

    let custom_limit = LimitConfig { mode: LimitMode::Custom, daily_satang: Some(2500), monthly_satang: Some(50000), daily_messages: None };
    save_connection_with(&home, &cat, &keys, "work-openai", "openai", Some("Work OpenAI"), Some(true), Some(custom_limit.clone()), Some(OPENAI_KEY)).unwrap();

    // Re-saving a new key on the same connection preserves its label, freeTier, custom limit, and addedAt.
    let before = read_store(&home).unwrap().unwrap().connections[0].clone();
    save_connection_with(&home, &cat, &keys, "work-openai", "openai", None, None, None, Some(OPENAI_KEY_2)).unwrap();
    let after = read_store(&home).unwrap().unwrap().connections[0].clone();
    assert_eq!(after.label, "Work OpenAI");
    assert!(after.free_tier);
    assert_eq!(after.limit, custom_limit);
    assert_eq!(after.added_at, before.added_at);
    assert_eq!(keys.raw_value("work-openai").as_deref(), Some(seal_key("openai", OPENAI_KEY_2).as_str()));

    // Tampering with ai-connections.json to redirect `work-openai` to provider `acme` is refused by the keychain seal (S2).
    let mut tampered = read_store(&home).unwrap().unwrap();
    tampered.connections[0].provider = "acme".into();
    store::write_store(&home, &tampered).unwrap();
    assert_eq!(test_with(&home, &cat, &keys, "work-openai"), Err("provider_mismatch".into()));
    assert_eq!(
        chat_with(&home, &cat, &keys, &Chats::new(), &KeyMeter::new(), "work-openai", "chat-1", "sys", &hello(), 1_700_000_000_000, |_| {}),
        Err("provider_mismatch".into())
    );

    // A legacy unsealed key is only accepted when conn.id == conn.provider in {openai, anthropic}.
    assert_eq!(unseal_key("openai", "openai", Zeroizing::new(OPENAI_KEY.into())).unwrap().as_str(), OPENAI_KEY);
    assert_eq!(unseal_key("openai", "acme", Zeroizing::new(OPENAI_KEY.into())), Err("provider_mismatch".into()));
    assert_eq!(unseal_key("work-openai", "openai", Zeroizing::new(OPENAI_KEY.into())), Err("provider_mismatch".into()));

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn upgrade_from_legacy_store_items_covers_both_single_and_partial_errors() {
    let cat = Catalog::builtin();

    // Two legacy keys upgrade with zero password reads.
    let home = temp_home("upgrade-both");
    let keys = MemKeyStore::with(&[("openai", OPENAI_KEY), ("anthropic", ANTHROPIC_KEY)]);
    assert!(!store_path(&home).exists());
    let st_both = status_with(&home, cat, &keys).unwrap();
    assert_eq!(st_both["openai"], json!(true));
    assert_eq!(st_both["anthropic"], json!(true));
    assert_eq!(st_both["gemini"], json!(false));
    assert_eq!(st_both["deepseek"], json!(false));
    assert_eq!(st_both["openrouter"], json!(false));
    assert_eq!(keys.read_count(), 0, "status/upgrade must never decrypt passwords");
    let stored = read_store(&home).unwrap().expect("upgrade persisted ai-connections.json");
    assert_eq!(stored.version, STORE_VERSION);
    let ids: Vec<&str> = stored.connections.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["openai", "anthropic"]);
    let raw = std::fs::read_to_string(store_path(&home)).unwrap();
    assert!(!raw.contains(OPENAI_KEY) && !raw.contains(ANTHROPIC_KEY));

    // Removing openai stays removed; re-adding a legacy anthropic item later is discovered.
    clear_with(&home, cat, &keys, "openai").unwrap();
    let st_after = status_with(&home, cat, &keys).unwrap();
    assert_eq!(st_after["openai"], json!(false));
    assert_eq!(st_after["anthropic"], json!(true));
    let _ = std::fs::remove_dir_all(&home);

    // Single legacy key upgrade.
    let home1 = temp_home("upgrade-one");
    let keys1 = MemKeyStore::with(&[("anthropic", ANTHROPIC_KEY)]);
    let st1 = status_with(&home1, cat, &keys1).unwrap();
    assert_eq!(st1["openai"], json!(false));
    assert_eq!(st1["anthropic"], json!(true));
    let stored1 = read_store(&home1).unwrap().unwrap();
    assert_eq!(stored1.connections.len(), 1);
    assert_eq!(stored1.connections[0].id, "anthropic");
    let _ = std::fs::remove_dir_all(&home1);

    // Mid-upgrade keychain error fails closed instead of silently dropping the second key.
    let home_err = temp_home("upgrade-err");
    let keys_err = MemKeyStore::with(&[("openai", OPENAI_KEY), ("anthropic", ANTHROPIC_KEY)]);
    *keys_err.fail_on_account.lock().unwrap() = Some(("anthropic".into(), "keychain".into()));
    assert_eq!(status_with(&home_err, cat, &keys_err), Err("keychain".into()));
    assert!(!store_path(&home_err).exists(), "partial upgrade must not persist an incomplete file");
    let _ = std::fs::remove_dir_all(&home_err);
}

#[test]
fn connection_store_refuses_corrupt_newer_duplicates_symlinks_and_rolls_back_failed_writes() {
    let cat = Catalog::builtin();
    let home = temp_home("store-safety");
    let keys = MemKeyStore::default();
    let manut_dir = home.join(".manut");
    std::fs::create_dir_all(&manut_dir).unwrap();

    // Corrupt JSON
    std::fs::write(store_path(&home), "{not json").unwrap();
    assert_eq!(read_store(&home), Err("store_corrupt".into()));

    // Newer schema version
    std::fs::write(store_path(&home), r#"{"version":2,"connections":[]}"#).unwrap();
    assert_eq!(read_store(&home), Err("store_version".into()));

    // Duplicate connection ids
    std::fs::write(
        store_path(&home),
        r#"{"version":1,"connections":[{"id":"openai","provider":"openai","label":"A","freeTier":false,"addedAt":"2026-12-27T00:00:00Z","limit":{"mode":"follow_key"},"tryout":null},{"id":"openai","provider":"openai","label":"B","freeTier":false,"addedAt":"2026-12-27T00:00:00Z","limit":{"mode":"follow_key"},"tryout":null}]}"#,
    )
    .unwrap();
    assert_eq!(read_store(&home), Err("store_invalid".into()));

    // Unknown secret field in ai-connections.json fails closed.
    std::fs::write(
        store_path(&home),
        r#"{"version":1,"connections":[{"id":"openai","provider":"openai","label":"OpenAI","freeTier":false,"addedAt":"2026-12-27T00:00:00Z","limit":{"mode":"follow_key"},"tryout":null,"key":"sk-leak"}]}"#,
    )
    .unwrap();
    assert!(read_store(&home).is_err());

    // Symlinked ai-connections.json is refused for both read and write, AND rolls back a new keychain write.
    #[cfg(unix)]
    {
        let _ = std::fs::remove_file(store_path(&home));
        let outside = home.join("outside.json");
        std::fs::write(&outside, "{}").unwrap();
        std::os::unix::fs::symlink(&outside, store_path(&home)).unwrap();
        assert!(read_store(&home).is_err());
        assert!(save_connection_with(&home, cat, &keys, "openai", "openai", None, None, None, Some(OPENAI_KEY)).is_err());
        assert!(keys.raw_value("openai").is_none(), "failed save must roll back new keychain item");

        // Symlinked .manut directory is refused.
        let home_sym = temp_home("sym-dir");
        let target_dir = home_sym.join("real");
        std::fs::create_dir_all(&target_dir).unwrap();
        std::os::unix::fs::symlink(&target_dir, home_sym.join(".manut")).unwrap();
        assert!(read_store(&home_sym).is_err());
        assert!(save_connection_with(&home_sym, cat, &keys, "openai", "openai", None, None, None, Some(OPENAI_KEY)).is_err());
        let _ = std::fs::remove_dir_all(&home_sym);

        // Rollback for an EXISTING connection: save first, make .manut read-only so write_store fails, verify prior key restored.
        let home_rb = temp_home("rollback-existing");
        let keys_rb = MemKeyStore::default();
        save_connection_with(&home_rb, cat, &keys_rb, "openai", "openai", None, None, None, Some(OPENAI_KEY)).unwrap();
        let expected_old = seal_key("openai", OPENAI_KEY).to_string();
        assert_eq!(keys_rb.raw_value("openai").as_deref(), Some(expected_old.as_str()));
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(home_rb.join(".manut"), std::fs::Permissions::from_mode(0o500)).unwrap();
        let res = save_connection_with(&home_rb, cat, &keys_rb, "openai", "openai", None, None, None, Some(OPENAI_KEY_2));
        std::fs::set_permissions(home_rb.join(".manut"), std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(res.is_err());
        assert_eq!(keys_rb.raw_value("openai").as_deref(), Some(expected_old.as_str()), "failed update must restore prior key");
        let _ = std::fs::remove_dir_all(&home_rb);
    }

    assert!(save_connection_with(&home, cat, &keys, "../session", "openai", None, None, None, Some(OPENAI_KEY)).is_err());
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn stop_all_distinguishes_stop_from_unexpected_signal_crash() {
    let openai = Catalog::builtin().provider("openai").unwrap();
    assert_eq!(settle(openai, Some(200), None, Some(18), false, ""), Out::Error(Failure::Failed));
    assert_eq!(settle(openai, Some(200), None, Some(0), false, ""), Out::Error(Failure::Failed));
    // Killed by an external signal (code == None) WITHOUT Stop: must report Failed, not Done.
    assert_eq!(settle(openai, Some(200), None, None, false, ""), Out::Error(Failure::Failed));
    // Stopped explicitly via Chats::stop: settles as Done.
    assert_eq!(settle(openai, Some(200), None, None, true, ""), Out::Done);
    assert_eq!(settle(openai, Some(200), Some(Out::Done), Some(0), false, ""), Out::Done);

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
    assert_eq!(save_connection_with(&home, cat, &keys, "openai", "openai", None, None, None, Some("hello")), Err("refused".to_string()));
    assert_eq!(save_connection_with(&home, cat, &keys, "openai", "openai", None, None, None, Some(ANTHROPIC_KEY)), Err("refused".to_string()));
    assert_eq!(save_connection_with(&home, cat, &keys, "openai", "openai", None, None, None, Some("sk-admin-00000000000000000000")), Err("refused".to_string()));
    assert_eq!(save_connection_with(&home, cat, &keys, "anthropic", "anthropic", None, None, None, Some("sk-ant-admin-0000000000000000")), Err("refused".to_string()));
    assert!(clear_with(&home, cat, &keys, "../session").is_err());

    *keys.fail_err.lock().unwrap() = Some("keychain".into());
    assert_eq!(status_with(&home, cat, &keys), Err("keychain".into()));
    let _ = std::fs::remove_dir_all(&home);
}

// ---- K3 (item 395): per-key usage limits, Bangkok boundaries, provider limit readers, runaway brake ----------------

fn make_conn(id: &str, provider: &str, free_tier: bool, limit: LimitConfig) -> ConnectionRecord {
    ConnectionRecord {
        id: id.into(),
        provider: provider.into(),
        label: provider.into(),
        free_tier,
        added_at: "2026-12-27T00:00:00Z".into(),
        limit,
        tryout: None,
        untested: false,
        model: None,
        level: catalog::ModelLevel::Recommended,
        context_tokens: None,
        cloud_backed: false,
    }
}

fn provider_test_catalog() -> Catalog {
    let raw = json!({
        "version": 1,
        "checkedAt": "2026-12-27",
        "providers": [
            {
                "id": "openrouter",
                "name": "OpenRouter",
                "wire": "openai_chat",
                "host": "openrouter.ai",
                "local": false,
                "paths": { "chat": "/api/v1/chat/completions", "models": "/api/v1/models", "limit": "/api/v1/key" },
                "auth": { "kind": "header", "header": "Authorization", "prefix": "Bearer ", "extraHeaders": {} },
                "keyPrefixes": [{ "prefix": "sk-or-", "certain": true }],
                "refusedPrefixes": [],
                "keyChars": "alnum_dash_underscore",
                "keyHintPrefix": "sk-or-",
                "keyPage": "https://openrouter.ai/settings/keys",
                "limitPage": "https://openrouter.ai/settings/keys",
                "limitReader": "openrouter_key",
                "dataNote": { "id": "or", "sourceUrl": "https://openrouter.ai/privacy", "checkedAt": "2026-12-27", "summary": "Deny data collection." },
                "requestOptions": { "tokenLimitField": "max_tokens", "storeFalse": false, "includeUsage": true, "extraBody": { "provider": { "data_collection": "deny" } } },
                "stopCodes": {
                    "sourceUrl": "https://openrouter.ai/docs/api-reference/errors",
                    "checkedAt": "2026-12-27",
                    "noCreditHttp": [402],
                    "noCreditMatches": [],
                    "declinedMatches": [],
                    "temporary402Matches": ["openrouter_in_flight_budget"]
                },
                "defaultModel": "anthropic/claude-sonnet-5.6",
                "models": [{
                    "id": "anthropic/claude-sonnet-5.6",
                    "name": "Sonnet",
                    "level": "recommended",
                    "inputMicrosUsd": 2000000,
                    "outputMicrosUsd": 10000000,
                    "maxOutputTokens": 8000,
                    "contextTokens": 1000000,
                    "sourceUrl": "https://openrouter.ai/models",
                    "checkedAt": "2026-12-27"
                }]
            },
            {
                "id": "deepseek",
                "name": "DeepSeek",
                "wire": "openai_chat",
                "host": "api.deepseek.com",
                "local": false,
                "paths": { "chat": "/v1/chat/completions", "models": "/v1/models", "limit": "/user/balance" },
                "auth": { "kind": "header", "header": "Authorization", "prefix": "Bearer ", "extraHeaders": {} },
                "keyPrefixes": [{ "prefix": "sk-", "certain": false }],
                "refusedPrefixes": [],
                "keyChars": "alnum_dash_underscore",
                "keyHintPrefix": "sk-",
                "keyPage": "https://platform.deepseek.com/api_keys",
                "limitPage": "https://platform.deepseek.com/top_up",
                "limitReader": "deepseek_balance",
                "dataNote": { "id": "ds", "sourceUrl": "https://api-docs.deepseek.com/", "checkedAt": "2026-12-27", "summary": "DeepSeek API." },
                "requestOptions": { "tokenLimitField": "max_tokens", "storeFalse": false, "includeUsage": true, "extraBody": {} },
                "stopCodes": {
                    "sourceUrl": "https://api-docs.deepseek.com/quick_start/error_codes",
                    "checkedAt": "2026-12-27",
                    "noCreditHttp": [402],
                    "noCreditMatches": [],
                    "declinedMatches": [],
                    "temporary402Matches": []
                },
                "defaultModel": "deepseek-flash",
                "models": [{
                    "id": "deepseek-flash",
                    "name": "DeepSeek Flash",
                    "level": "recommended",
                    "inputMicrosUsd": 300000,
                    "outputMicrosUsd": 1200000,
                    "maxOutputTokens": 8000,
                    "contextTokens": 1000000,
                    "sourceUrl": "https://api-docs.deepseek.com/quick_start/pricing",
                    "checkedAt": "2026-12-27"
                }]
            },
            {
                "id": "gemini",
                "name": "Google Gemini",
                "wire": "gemini_native",
                "host": "generativelanguage.googleapis.com",
                "local": false,
                "paths": { "chat": "/v1beta/models/{model}:streamGenerateContent?alt=sse", "models": "/v1beta/models" },
                "auth": { "kind": "header", "header": "x-goog-api-key", "prefix": "", "extraHeaders": {} },
                "keyPrefixes": [{ "prefix": "AIza", "certain": true }, { "prefix": "AQ.", "certain": true }],
                "refusedPrefixes": [],
                "keyChars": "alnum_dash_underscore_dot",
                "keyHintPrefix": "AIza",
                "keyPage": "https://aistudio.google.com/apikey",
                "limitPage": "https://aistudio.google.com/spend",
                "limitReader": "none",
                "dataNote": { "id": "gm", "sourceUrl": "https://ai.google.dev/gemini-api/terms", "checkedAt": "2026-12-27", "summary": "Gemini paid API." },
                "requestOptions": { "tokenLimitField": "max_tokens", "storeFalse": false, "includeUsage": true, "extraBody": {} },
                "stopCodes": {
                    "sourceUrl": "https://ai.google.dev/gemini-api/docs/troubleshooting",
                    "checkedAt": "2026-12-27",
                    "noCreditHttp": [402],
                    "noCreditMatches": ["RESOURCE_EXHAUSTED"],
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
                    "sourceUrl": "https://ai.google.dev/gemini-api/docs/pricing",
                    "checkedAt": "2026-12-27"
                }]
            }
        ]
    });
    Catalog::from_json(&raw.to_string()).unwrap()
}

fn serve_raw(reply: String) -> (String, mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}/v1/test", listener.local_addr().unwrap().port());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let _ = tx.send(String::from_utf8_lossy(&buf[..n]).to_string());
            let _ = stream.write_all(reply.as_bytes());
        }
    });
    (url, rx)
}

fn drain_outs(rx: &mpsc::Receiver<Out>) -> Vec<Out> {
    let mut out = Vec::new();
    while let Ok(ev) = rx.recv_timeout(Duration::from_secs(20)) {
        let terminal = matches!(ev, Out::Done | Out::Error(_));
        out.push(ev);
        if terminal {
            break;
        }
    }
    out
}

#[test]
fn meter_blocks_race_of_two_calls_at_the_cap_behind_one_lock() {
    use limits::{KeyMeter, ReserveDeny};
    use std::sync::Barrier;

    let home = temp_home("meter-race");
    let meter = KeyMeter::new();
    let conn = make_conn(
        "openai",
        "openai",
        false,
        LimitConfig { mode: store::LimitMode::Custom, daily_satang: Some(200), monthly_satang: None, daily_messages: None },
    );
    // Worst-case hold is 150 satang (150_000 millisatang): one call fits inside 200 satang, two together (300) do not.
    let barrier = Arc::new(Barrier::new(2));
    let mut handles = Vec::new();
    for i in 0..2 {
        let m = meter.clone();
        let h = home.clone();
        let c = conn.clone();
        let b = barrier.clone();
        handles.push(std::thread::spawn(move || {
            b.wait();
            m.reserve(&h, &c, false, &format!("chat-{i}"), 150_000, 1_766_800_000_000)
        }));
    }
    let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    let ok_count = results.iter().filter(|r| r.is_ok()).count();
    let denied_count = results.iter().filter(|r| matches!(r, Err(ReserveDeny::CapReached))).count();
    assert_eq!(ok_count, 1, "exactly one racing call may reserve the remaining cap");
    assert_eq!(denied_count, 1, "the second racing call must be denied with CapReached");
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn meter_turns_day_and_month_in_bangkok_time_utc_plus_7() {
    use limits::{bangkok_day, bangkok_month, KeyMeter, ReserveDeny, SettleOutcome};

    // 2026-12-31T16:59:59Z is 2026-12-31 23:59:59+07 (still December 2026 in Bangkok).
    // 2026-12-31T17:00:00Z is 2027-01-01 00:00:00+07 (January 2027 in Bangkok).
    let before_midnight_bkk: u64 = 1_798_736_399_000;
    let at_midnight_bkk: u64 = 1_798_736_400_000;
    assert_eq!(bangkok_day(before_midnight_bkk), "2026-12-31");
    assert_eq!(bangkok_month(before_midnight_bkk), "2026-12");
    assert_eq!(bangkok_day(at_midnight_bkk), "2027-01-01");
    assert_eq!(bangkok_month(at_midnight_bkk), "2027-01");

    let home = temp_home("meter-bkk");
    let meter = KeyMeter::new();
    let conn = make_conn(
        "openai",
        "openai",
        false,
        LimitConfig { mode: store::LimitMode::Custom, daily_satang: None, monthly_satang: Some(100), daily_messages: None },
    );

    // Spend the entire December monthly cap 1 second before Bangkok midnight.
    let g = meter.reserve(&home, &conn, false, "c1", 100_000, before_midnight_bkk).unwrap();
    meter.settle(&home, &conn, false, g.hold_id, SettleOutcome::Exact { input_tokens: 100, output_tokens: 100, millisatang: 100_000 }, before_midnight_bkk);
    assert_eq!(
        meter.reserve(&home, &conn, false, "c1", 1_000, before_midnight_bkk),
        Err(ReserveDeny::CapReached),
        "monthly cap must block at 23:59:59 Bangkok time"
    );

    // One second later (00:00:00 Bangkok time, 17:00:00 UTC), the new Bangkok month starts fresh.
    let g2 = meter.reserve(&home, &conn, false, "c1", 50_000, at_midnight_bkk).expect("new Bangkok month resets monthly cap");
    meter.settle(&home, &conn, false, g2.hold_id, SettleOutcome::Exact { input_tokens: 10, output_tokens: 10, millisatang: 10_000 }, at_midnight_bkk);
    let snap = meter.snapshot(&home, &conn, false, false, at_midnight_bkk);
    assert_eq!(snap.day, "2027-01-01");
    assert_eq!(snap.month, "2027-01");
    assert_eq!(snap.month_spent_satang, 10);

    // Today bump raises today only and clears on the next Bangkok day.
    let day_conn = make_conn(
        "openai-day",
        "openai",
        false,
        LimitConfig { mode: store::LimitMode::Custom, daily_satang: Some(100), monthly_satang: None, daily_messages: None },
    );
    let gd = meter.reserve(&home, &day_conn, false, "c2", 100_000, before_midnight_bkk).unwrap();
    meter.settle(&home, &day_conn, false, gd.hold_id, SettleOutcome::Exact { input_tokens: 1, output_tokens: 1, millisatang: 100_000 }, before_midnight_bkk);
    assert_eq!(meter.reserve(&home, &day_conn, false, "c2", 50_000, before_midnight_bkk), Err(ReserveDeny::CapReached));
    meter.bump_today(&home, "openai-day", Some(200), None, before_midnight_bkk).unwrap();
    let gb = meter.reserve(&home, &day_conn, false, "c2", 50_000, before_midnight_bkk).expect("bump raises today's cap");
    meter.settle(&home, &day_conn, false, gb.hold_id, SettleOutcome::ReleasedFailed, before_midnight_bkk);
    let next_snap = meter.snapshot(&home, &day_conn, false, false, at_midnight_bkk);
    assert_eq!(next_snap.effective_daily_cap_satang, Some(100), "today bump must not persist into next Bangkok day");
    assert_eq!(next_snap.today_bump_satang, 0);

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn meter_settles_broken_stream_and_unreadable_usage_at_worst_case_hold_and_warns_at_80_without_cutting() {
    use limits::{ceil_satang, worst_case_millisatang, KeyMeter};

    let cat = Catalog::builtin();
    let model = cat.provider("openai").unwrap().default_model_spec().unwrap();
    let home = temp_home("meter-settle");
    let meter = KeyMeter::new();
    let chats = Chats::new();
    let now: u64 = 1_766_800_000_000;
    let lines = hello();
    let expected_hold = worst_case_millisatang(model, "sys", &lines, model.max_output_tokens).unwrap();

    // 1. Stream that breaks mid-way (TCP drops after partial delta, no [DONE], no usage) settles at worst-case hold.
    let conn = make_conn("openai", "openai", false, LimitConfig { mode: store::LimitMode::Unlimited, ..Default::default() });
    let broken_body = "data: {\"choices\":[{\"delta\":{\"content\":\"half\"}}]}\n\n";
    let (url_broken, _) = serve_raw(format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n{broken_body}",
        broken_body.len() + 500
    ));
    let (tx, rx) = mpsc::channel();
    chat_metered_at_with(
        &home, cat, &chats, &meter, &conn, None, &url_broken, Some(OPENAI_KEY), "chat-broken", "sys", &lines, None, now,
        move |o| { let _ = tx.send(o); }, None::<fn()>,
    ).unwrap();
    let evs = drain_outs(&rx);
    assert!(evs.contains(&Out::Delta("half".into())));
    assert!(matches!(evs.last(), Some(Out::Error(Failure::Failed | Failure::Offline))));
    let snap1 = meter.snapshot(&home, &conn, false, false, now);
    assert_eq!(snap1.day_spent_satang, ceil_satang(expected_hold), "broken stream must settle at worst-case hold, never 0");

    // 2. HTTP 200 stream that completes with unreadable/missing usage also settles at worst-case hold.
    let no_usage_sse = "data: {\"choices\":[{\"delta\":{\"content\":\"done\"}}]}\n\ndata: [DONE]\n\n";
    let (origin_no_usage, h2) = serve_once(200, "text/event-stream", "", no_usage_sse.into());
    let (tx2, rx2) = mpsc::channel();
    chat_metered_at_with(
        &home, cat, &chats, &meter, &conn, None, &format!("{origin_no_usage}/v1/chat/completions"), Some(OPENAI_KEY), "chat-no-usage", "sys", &lines, None, now + 1000,
        move |o| { let _ = tx2.send(o); }, None::<fn()>,
    ).unwrap();
    let evs2 = drain_outs(&rx2);
    let _ = h2.join();
    assert_eq!(evs2, vec![Out::Delta("done".into()), Out::Done]);
    let snap2 = meter.snapshot(&home, &conn, false, false, now + 1000);
    assert_eq!(snap2.day_spent_satang, ceil_satang(expected_hold * 2), "unreadable usage must settle at worst-case hold");

    // 3. Pre-answer 401 failure releases the hold at 0 (no extra spend charged).
    let (origin_401, h3) = serve_once(401, "application/json", "", r#"{"error":{"type":"invalid_request_error"}}"#.into());
    let (tx3, rx3) = mpsc::channel();
    chat_metered_at_with(
        &home, cat, &chats, &meter, &conn, None, &format!("{origin_401}/v1/chat/completions"), Some(OPENAI_KEY), "chat-401", "sys", &lines, None, now + 2000,
        move |o| { let _ = tx3.send(o); }, None::<fn()>,
    ).unwrap();
    let evs3 = drain_outs(&rx3);
    let _ = h3.join();
    assert_eq!(evs3, vec![Out::Error(Failure::BadKey)]);
    let snap3 = meter.snapshot(&home, &conn, false, false, now + 2000);
    assert_eq!(snap3.day_spent_satang, snap2.day_spent_satang, "pre-answer refusal must release hold at 0");

    // 4. Crossing 80% emits Out::Warning("near_limit") WITHOUT cutting an answer already being written.
    let conn_warn = make_conn(
        "openai-warn",
        "openai",
        false,
        LimitConfig { mode: store::LimitMode::Custom, daily_satang: Some(200), monthly_satang: None, daily_messages: None },
    );
    // Exact cost of 1000 in ($1/M) + 9000 out ($5/M) = (1_000*1_000_000 + 9_000*5_000_000) * 3500 / 1_000_000_000 = 161_000 msat = 161 satang (80.5% of 200).
    let warn_sse = concat!(
        "data: {\"choices\":[{\"delta\":{\"content\":\"full answer \"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"content\":\"kept intact\"}}]}\n\n",
        "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":1000,\"completion_tokens\":9000}}\n\n",
        "data: [DONE]\n\n"
    );
    let (origin_warn, h4) = serve_once(200, "text/event-stream", "", warn_sse.into());
    let (tx4, rx4) = mpsc::channel();
    chat_metered_at_with(
        &home, cat, &chats, &meter, &conn_warn, None, &format!("{origin_warn}/v1/chat/completions"), Some(OPENAI_KEY), "chat-warn", "sys", &lines, None, now + 3000,
        move |o| { let _ = tx4.send(o); }, None::<fn()>,
    ).unwrap();
    let evs4 = drain_outs(&rx4);
    let _ = h4.join();
    assert_eq!(
        evs4,
        vec![
            Out::Delta("full answer ".into()),
            Out::Delta("kept intact".into()),
            Out::Warning("near_limit"),
            Out::Done,
        ],
        "80% crossing warns without ever cutting the answer"
    );
    let snap_warn = meter.snapshot(&home, &conn_warn, false, false, now + 3000);
    assert!(snap_warn.near_limit);
    assert!(!snap_warn.at_limit);
    assert_eq!(snap_warn.day_spent_satang, 161);

    // Ledger file on disk is mode 0600 and never contains any key.
    let ledger_raw = std::fs::read_to_string(limits::ledger_path(&home)).unwrap();
    assert!(!ledger_raw.contains(OPENAI_KEY));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(limits::ledger_path(&home)).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn meter_enforces_runaway_brake_in_unlimited_mode_with_no_switch() {
    use limits::{KeyMeter, ReserveDeny, SettleOutcome, BRAKE_MAX_CALLS, BRAKE_WINDOW_MS};

    let home = temp_home("meter-brake");
    let meter = KeyMeter::new();
    let conn = make_conn("openai", "openai", false, LimitConfig { mode: store::LimitMode::Unlimited, ..Default::default() });
    let t0: u64 = 1_766_800_000_000;

    // 1. One answer at a time per chat: second concurrent call on the same chat_key is refused with ChatBusy.
    let held = meter.reserve(&home, &conn, false, "buddy", 1_000, t0).unwrap();
    assert_eq!(meter.reserve(&home, &conn, false, "buddy", 1_000, t0 + 1), Err(ReserveDeny::ChatBusy));
    meter.settle(&home, &conn, false, held.hold_id, SettleOutcome::ReleasedFailed, t0 + 2);

    // 2. 60 calls in 10 minutes succeed; 61st in the same 10-minute window is refused even in `unlimited` mode.
    for i in 1..BRAKE_MAX_CALLS {
        let g = meter.reserve(&home, &conn, false, "buddy", 1_000, t0 + (i as u64) * 100).unwrap();
        meter.settle(&home, &conn, false, g.hold_id, SettleOutcome::ReleasedFailed, t0 + (i as u64) * 100 + 1);
    }
    assert_eq!(
        meter.reserve(&home, &conn, false, "buddy", 1_000, t0 + 10_000),
        Err(ReserveDeny::RateBrake),
        "61st call within 10 minutes must hit runaway brake even in unlimited mode"
    );

    // 3. After the 10-minute window slides past the first call, a new call is allowed again.
    let after = t0 + BRAKE_WINDOW_MS + 1;
    let g_after = meter.reserve(&home, &conn, false, "buddy", 1_000, after).expect("brake resets after 10-minute window");
    meter.settle(&home, &conn, false, g_after.hold_id, SettleOutcome::ReleasedFailed, after + 1);

    // 4. Output tokens are always capped at MAX_TOKENS (8,000) in request bodies.
    let body: Value = serde_json::from_str(&chat_body_with(Catalog::builtin(), "openai", None, "sys", &hello(), None).unwrap()).unwrap();
    assert_eq!(body["max_completion_tokens"], json!(MAX_TOKENS));
    assert_eq!(MAX_TOKENS, 8000);

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn k3_stop_codes_and_provider_limit_readers_cover_all_five_providers() {
    use limits::{KeyMeter, DEFAULT_PAID_DAILY_CAP_SATANG, PROVIDER_LIMIT_CACHE_MS};
    use provider_limits::{fetch_provider_limit_at, parse_deepseek_balance, parse_openrouter_key, ProviderLimitState};

    assert_eq!(DEFAULT_PAID_DAILY_CAP_SATANG, 5_000);

    let builtin = Catalog::builtin();
    let openai = builtin.provider("openai").unwrap();
    let anthropic = builtin.provider("anthropic").unwrap();
    let extra_cat = provider_test_catalog();
    let openrouter = extra_cat.provider("openrouter").unwrap();
    let deepseek = extra_cat.provider("deepseek").unwrap();
    let gemini = extra_cat.provider("gemini").unwrap();

    // OpenAI: 429 spend limits must map to NoCredit (NOT Busy); ordinary 429 maps to Busy.
    for code in [
        "insufficient_quota",
        "api_key_spend_limit_exceeded",
        "project_spend_limit_exceeded",
        "organization_spend_limit_exceeded",
    ] {
        assert_eq!(
            wire::wire_for(openai.wire).map_failure(openai, 429, &format!(r#"{{"error":{{"code":"{code}"}}}}"#)),
            Failure::NoCredit,
            "OpenAI 429 {code} must read as limit reached (no_credit)"
        );
    }
    assert_eq!(wire::wire_for(openai.wire).map_failure(openai, 429, r#"{"error":{"code":"rate_limit_exceeded"}}"#), Failure::Busy);

    // Anthropic: 400 credit balance -> NoCredit; 429 with retry-after -> Busy.
    assert_eq!(
        wire::wire_for(anthropic.wire).map_failure(anthropic, 400, r#"{"error":{"message":"Your credit balance is too low"}}"#),
        Failure::NoCredit
    );
    assert_eq!(wire::wire_for(anthropic.wire).map_failure(anthropic, 429, r#"{"error":{"type":"rate_limit_error"}}"#), Failure::Busy);

    // Gemini: 429 RESOURCE_EXHAUSTED -> NoCredit.
    assert_eq!(
        wire::wire_for(gemini.wire).map_failure(gemini, 429, r#"{"error":{"status":"RESOURCE_EXHAUSTED"}}"#),
        Failure::NoCredit
    );

    // DeepSeek: 402 -> NoCredit.
    assert_eq!(wire::wire_for(deepseek.wire).map_failure(deepseek, 402, r#"{"error":{"message":"Insufficient Balance"}}"#), Failure::NoCredit);

    // OpenRouter: 402 with openrouter_in_flight_budget -> Busy (temporary); other 402 -> NoCredit.
    assert_eq!(
        wire::wire_for(openrouter.wire).map_failure(
            openrouter,
            402,
            r#"{"error":{"code":402,"metadata":{"limit_source":"openrouter_in_flight_budget"}}}"#
        ),
        Failure::Busy
    );
    assert_eq!(
        wire::wire_for(openrouter.wire).map_failure(
            openrouter,
            402,
            r#"{"error":{"code":402,"metadata":{"limit_source":"api_key_limit"}}}"#
        ),
        Failure::NoCredit
    );

    // OpenRouter GET /api/v1/key parser: null limit => has_provider_cap = false => falls back to Manut's 5,000 satang/day cap.
    let or_null = parse_openrouter_key(
        r#"{"data":{"limit":null,"limit_remaining":null,"usage_daily":1.5,"free_model_daily_requests":{"limit":50,"used":3,"remaining":47}}}"#,
    );
    match &or_null {
        ProviderLimitState::Known(info) => {
            assert!(!info.has_provider_cap, "null OpenRouter limit means no provider cap");
            assert_eq!(info.limit_satang, None);
            assert_eq!(info.usage_daily_satang, Some(5_250));
            assert_eq!(info.free_daily_limit, Some(50));
            assert_eq!(info.free_daily_remaining, Some(47));
        }
        other => panic!("expected Known, got {other:?}"),
    }
    let home = temp_home("meter-or-fallback");
    let meter = KeyMeter::new();
    let or_conn = make_conn("openrouter", "openrouter", false, LimitConfig::default());
    meter.record_provider_limit("openrouter", or_null, 1_766_800_000_000);
    let snap_or_null = meter.snapshot(&home, &or_conn, false, true, 1_766_800_000_000);
    assert_eq!(snap_or_null.effective_daily_cap_satang, Some(DEFAULT_PAID_DAILY_CAP_SATANG));

    // OpenRouter non-null limit => uses provider cap instead of Manut's default daily cap.
    let or_capped = parse_openrouter_key(r#"{"data":{"limit":10.0,"limit_remaining":1.5,"usage_daily":8.5,"free_model_daily_requests":20}}"#);
    match &or_capped {
        ProviderLimitState::Known(info) => {
            assert!(info.has_provider_cap);
            assert_eq!(info.limit_satang, Some(35_000));
            assert_eq!(info.remaining_satang, Some(5_250));
            assert_eq!(info.free_daily_limit, Some(20));
        }
        other => panic!("expected Known, got {other:?}"),
    }
    meter.record_provider_limit("openrouter", or_capped, 1_766_800_060_000);
    let snap_or_capped = meter.snapshot(&home, &or_conn, false, true, 1_766_800_060_000);
    assert_eq!(snap_or_capped.effective_daily_cap_satang, None);
    assert!(snap_or_capped.near_limit, "85% used on OpenRouter cap must warn at 80%");

    // DeepSeek GET /user/balance parser.
    let ds_ok = parse_deepseek_balance(r#"{"is_available":true,"balance_infos":[{"currency":"USD","total_balance":"4.00"}]}"#);
    match ds_ok {
        ProviderLimitState::Known(info) => {
            assert!(info.has_provider_cap);
            assert_eq!(info.remaining_satang, Some(14_000));
            assert!(!info.exhausted);
        }
        other => panic!("expected Known, got {other:?}"),
    }
    let ds_empty = parse_deepseek_balance(r#"{"is_available":false,"balance_infos":[{"currency":"USD","total_balance":"0.00"}]}"#);
    assert!(matches!(ds_empty, ProviderLimitState::Known(ref i) if i.exhausted));

    // Stand-in HTTP test: failed limit read returns Unread (never zero, never free), and refresh is rate-limited to once a minute.
    let (origin_err, herr) = serve_once(500, "text/plain", "", "boom".into());
    let unread = fetch_provider_limit_at(openrouter, &format!("{origin_err}/api/v1/key"), "sk-or-v1-test0000000000000000");
    let _ = herr.join();
    assert_eq!(unread, ProviderLimitState::Unread);
    let (origin_ok, hok) = serve_once(200, "application/json", "", r#"{"data":{"limit":5.0,"limit_remaining":4.0,"usage_daily":1.0}}"#.into());
    let url_ok = format!("{origin_ok}/api/v1/key");
    let meter2 = KeyMeter::new();
    let t0 = 1_766_800_000_000;
    let first = refresh_provider_limit_at(&meter2, "openrouter", openrouter, &url_ok, "sk-or-v1-test0000000000000000", false, t0);
    assert!(matches!(first, Some(ProviderLimitState::Known(_))));
    let seen_req = hok.join().unwrap();
    assert!(seen_req.contains("GET /api/v1/key"));
    // Within 1 minute: skipped (returns None, makes no HTTP call).
    assert_eq!(
        refresh_provider_limit_at(&meter2, "openrouter", openrouter, &url_ok, "sk-or-v1-test0000000000000000", false, t0 + PROVIDER_LIMIT_CACHE_MS - 1),
        None
    );
    // At 1 minute: allowed again.
    assert!(meter2.should_refresh_provider_limit("openrouter", t0 + PROVIDER_LIMIT_CACHE_MS, false));

    let _ = std::fs::remove_dir_all(&home);
}

// ---- K4 (item 396): Gemini, DeepSeek, OpenRouter, one-box save/test, S2/S9 consent & offline untested -------------

#[test]
fn k4_builtin_providers_send_expected_headers_and_openrouter_deny_data_collection() {
    let cat = Catalog::builtin();

    // OpenRouter carries provider: {"data_collection": "deny"} on every chat body (K4).
    let or_body: Value = serde_json::from_str(&chat_body_with(cat, "openrouter", None, "sys", &hello(), None).unwrap()).unwrap();
    assert_eq!(or_body["provider"], json!({"data_collection": "deny"}));
    assert_eq!(or_body["model"], json!("anthropic/claude-sonnet-5.6"));
    assert!(or_body.get("tools").is_none());

    // DeepSeek default model picks the recommended thinking-on spec, NOT save_money thinking-off.
    let ds_body: Value = serde_json::from_str(&chat_body_with(cat, "deepseek", None, "sys", &hello(), None).unwrap()).unwrap();
    assert_eq!(ds_body["model"], json!("deepseek-flash"));
    assert_eq!(ds_body["thinking"], json!({"type": "enabled"}));
    assert_eq!(ds_body["reasoning_effort"], json!("high"));

    // Gemini uses native API with x-goog-api-key header (accepting AQ. keys, never OpenAI-compat URL).
    assert_eq!(
        cat.endpoint_url("gemini", "chat", None).as_deref(),
        Some("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse")
    );
    let gm_spec = cat.provider("gemini").unwrap();
    let cfg = curl_config_for(gm_spec, "https://generativelanguage.googleapis.com/v1beta/models", Some(GEMINI_KEY), None);
    assert!(cfg.contains(&format!("header = \"x-goog-api-key: {GEMINI_KEY}\"")));
    let gm_body: Value = serde_json::from_str(&chat_body_with(cat, "gemini", None, "sys", &hello(), None).unwrap()).unwrap();
    assert_eq!(gm_body["generationConfig"]["thinkingConfig"]["thinkingLevel"], json!("medium"));
    assert!(gm_body.get("tools").is_none());
}

#[test]
fn k4_save_box_enforces_s9_consent_refuses_bad_key_and_keeps_offline_as_untested() {
    use limits::KeyMeter;
    use std::sync::atomic::AtomicUsize;

    let cat = Catalog::builtin();
    let home = temp_home("k4-save-box");
    let keys = MemKeyStore::default();
    let meter = KeyMeter::new();

    // Recording stand-in that counts any request hitting it.
    let hits = Arc::new(AtomicUsize::new(0));
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let rec_url = format!("http://127.0.0.1:{port}/v1/models");
    let hits_bg = hits.clone();
    std::thread::spawn(move || {
        listener.set_nonblocking(true).ok();
        let deadline = std::time::Instant::now() + Duration::from_millis(600);
        while std::time::Instant::now() < deadline {
            if let Ok((mut s, _)) = listener.accept() {
                hits_bg.fetch_add(1, Ordering::SeqCst);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    });

    // 1. S9: without consent, save_box refuses BEFORE any network request is made.
    let no_consent = save_box_at_with(&home, cat, &keys, &meter, "gemini", GEMINI_KEY, true, None, Some(&rec_url));
    assert_eq!(no_consent, Err("consent_required".into()));
    assert_eq!(hits.load(Ordering::SeqCst), 0, "no request may leave before S9 consent");
    assert!(keys.raw_value("gemini").is_none());

    // 2. Refused key (401 bad_key): consent recorded, tested against that ONE provider, key NOT kept.
    let (origin_401, h401) = serve_once(401, "application/json", "", r#"{"error":{"message":"bad"}}"#.into());
    let refused = save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "openrouter",
        "sk-or-v1-bad00000000000000000000",
        false,
        Some("Words go to OpenRouter with data_collection: deny."),
        Some(&format!("{origin_401}/api/v1/models")),
    )
    .unwrap();
    let _ = h401.join();
    assert_eq!(refused, SaveBoxResult { kept: false, test: "bad_key".into(), untested: false });
    assert!(keys.raw_value("openrouter").is_none(), "a refused key must never be kept");
    assert!(read_store(&home).unwrap().is_none_or(|f| f.connections.is_empty()));

    // 3. Consent was persisted with date and exact words in ai-consents.json, and never contains any key.
    let saved_consents = consents_with(&home, cat, &keys).unwrap();
    assert_eq!(saved_consents.len(), 1);
    assert_eq!(saved_consents[0].provider, "openrouter");
    assert_eq!(saved_consents[0].words, "Words go to OpenRouter with data_collection: deny.");
    assert!(saved_consents[0].accepted_at.ends_with('Z'));
    let raw_consents = std::fs::read_to_string(store::consents_path(&home)).unwrap();
    assert!(!raw_consents.contains("sk-or-v1-bad"));

    // 4. Offline (nothing listening on closed port): key IS kept and marked `untested: true` ("not tested yet").
    let dead_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_port = dead_listener.local_addr().unwrap().port();
    drop(dead_listener);
    let offline = save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "gemini",
        GEMINI_KEY,
        true,
        Some("Words go to Google Gemini."),
        Some(&format!("http://127.0.0.1:{dead_port}/v1beta/models")),
    )
    .unwrap();
    assert_eq!(offline, SaveBoxResult { kept: true, test: "offline".into(), untested: true });
    let views = connections_with(&home, cat, &keys).unwrap();
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].provider, "gemini");
    assert!(views[0].free_tier);
    assert!(views[0].untested);
    assert!(views[0].kept);

    // 5. Successful save on a second call uses the recorded consent without asking again and sets untested: false.
    let (origin_ok, hok) = serve_once(200, "application/json", "", r#"{"models":[]}"#.into());
    let ok = save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "gemini",
        GEMINI_KEY,
        true,
        None,
        Some(&format!("{origin_ok}/v1beta/models")),
    )
    .unwrap();
    let _ = hok.join();
    assert_eq!(ok, SaveBoxResult { kept: true, test: "ok".into(), untested: false });
    let views2 = connections_with(&home, cat, &keys).unwrap();
    assert!(!views2[0].untested);

    let _ = std::fs::remove_dir_all(&home);
}

fn read_http_request(stream: &mut std::net::TcpStream) -> String {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut seen = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        let n = match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        seen.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&seen);
        if let Some(end) = text.find("\r\n\r\n") {
            let length = text[..end]
                .lines()
                .find_map(|l| {
                    l.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .and_then(|v| v.trim().parse::<usize>().ok())
                })
                .unwrap_or(0);
            if seen.len() >= end + 4 + length {
                break;
            }
        }
    }
    String::from_utf8_lossy(&seen).to_string()
}

/// Multi-request stand-in HTTP server on 127.0.0.1 for K6 local-model tests (never touches real Ollama/LM Studio).
fn serve_routes<F>(count: usize, handler: F) -> (String, std::thread::JoinHandle<Vec<String>>)
where
    F: Fn(&str) -> (u16, String) + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let handle = std::thread::spawn(move || {
        let mut seen = Vec::with_capacity(count);
        for _ in 0..count {
            let Ok((mut stream, _)) = listener.accept() else { break };
            let req = read_http_request(&mut stream);
            let (status, body) = handler(&req);
            seen.push(req);
            let head = format!(
                "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body.as_bytes());
            let _ = stream.flush();
        }
        seen
    });
    (origin, handle)
}

/// Stand-in server on 127.0.0.1 that accepts one TCP connection and hangs without replying until released.
fn serve_hang() -> (String, std::sync::Arc<std::sync::atomic::AtomicBool>, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop2 = stop.clone();
    let handle = std::thread::spawn(move || {
        if let Ok((_stream, _)) = listener.accept() {
            while !stop2.load(std::sync::atomic::Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    });
    (origin, stop, handle)
}

#[test]
fn k6_local_scan_covers_old_ollama_cloud_model_open_network_missing_and_hanging_servers() {
    use super::local::{
        is_ollama_version_safe, recommend_for_memory_gb, save_local_connection_at_with, scan_lmstudio_at, scan_ollama_at,
        MIN_OLLAMA_VERSION_STR,
    };

    // Semver boundary checks for CVE-2026-7482 (fixed in 0.17.1).
    assert!(!is_ollama_version_safe("0.17.0"));
    assert!(!is_ollama_version_safe("0.16.9"));
    assert!(!is_ollama_version_safe("0.17.1-rc1"));
    assert!(!is_ollama_version_safe("garbage"));
    assert!(is_ollama_version_safe("0.17.1"));
    assert!(is_ollama_version_safe("v0.17.2"));
    assert!(is_ollama_version_safe("1.0.0"));

    // Memory recommendations (< 32 GB, 32-47 GB, >= 48 GB).
    let small = recommend_for_memory_gb(Some(16));
    assert_eq!(small.tier, "small");
    assert!(small.suggested_models.is_empty());
    let med = recommend_for_memory_gb(Some(32));
    assert_eq!(med.tier, "medium");
    assert_eq!(med.suggested_models.iter().map(|m| m.tag.as_str()).collect::<Vec<_>>(), vec!["gemma4:26b"]);
    let large = recommend_for_memory_gb(Some(48));
    assert_eq!(large.tier, "large");
    assert_eq!(
        large.suggested_models.iter().map(|m| m.tag.as_str()).collect::<Vec<_>>(),
        vec!["qwen4:35b-a3b", "gemma4:26b"]
    );

    // `localhost` is always refused (127.0.0.1 literal only, S1).
    assert_eq!(scan_ollama_at("http://localhost:11434", None, None).status, "error");
    assert_eq!(scan_lmstudio_at("http://localhost:1234", None, None).status, "error");

    // 1. Old Ollama version (< 0.17.1): refused, empty models, save also refused.
    let (old_origin, old_srv) = serve_routes(2, |_req| (200, r#"{"version":"0.17.0"}"#.into()));
    let rep_old = scan_ollama_at(&old_origin, None, None);
    assert_eq!(rep_old.status, "old_version");
    assert_eq!(rep_old.version.as_deref(), Some("0.17.0"));
    assert_eq!(rep_old.min_version.as_deref(), Some(MIN_OLLAMA_VERSION_STR));
    assert!(rep_old.models.is_empty());

    let home = temp_home("k6-old");
    let keys = MemKeyStore::default();
    let err = save_local_connection_at_with(&home, Catalog::builtin(), &keys, "ollama", "gemma4:26b", Some(32768), false, None, Some(&old_origin));
    assert_eq!(err, Err("old_version".into()));
    let seen_old = old_srv.join().unwrap();
    assert!(seen_old.iter().all(|r| !r.to_ascii_lowercase().contains("authorization:")));
    let _ = std::fs::remove_dir_all(&home);

    // 2. Safe Ollama (0.17.1) + cloud models (`remote_host` & `remote_model`) + `/api/show` context + open LAN probe.
    let (lan_origin, lan_srv) = serve_routes(1, |_req| (200, r#"{"version":"0.17.1"}"#.into()));
    let (ok_origin, ok_srv) = serve_routes(3, |req| {
        if req.starts_with("GET /api/version ") {
            (200, r#"{"version":"0.17.1"}"#.into())
        } else if req.starts_with("GET /api/tags ") {
            (
                200,
                json!({
                    "models": [
                        { "name": "gemma4:26b", "model": "gemma4:26b" },
                        { "name": "deepseek-v3.1:671b-cloud", "model": "deepseek-v3.1:671b-cloud", "remote_host": "https://ollama.com" },
                        { "name": "qwen-cloud:latest", "model": "qwen-cloud:latest", "remote_model": "qwen4:cloud" }
                    ]
                })
                .to_string(),
            )
        } else {
            (200, json!({"model_info": {"gemma4.context_length": 32768}}).to_string())
        }
    });
    let rep_ok = scan_ollama_at(&ok_origin, Some(&lan_origin), None);
    assert_eq!(rep_ok.status, "ready");
    assert_eq!(rep_ok.version.as_deref(), Some("0.17.1"));
    assert!(rep_ok.exposed_on_network);
    assert!(rep_ok.exposed_address.as_deref().is_some_and(|a| a.starts_with("127.0.0.1:")));
    assert_eq!(rep_ok.models.len(), 3);
    assert_eq!(rep_ok.models[0].id, "gemma4:26b");
    assert!(!rep_ok.models[0].cloud);
    assert_eq!(rep_ok.models[0].context_tokens, Some(32768));
    assert!(rep_ok.models[1].cloud);
    assert_eq!(rep_ok.models[1].remote_host.as_deref(), Some("https://ollama.com"));
    assert!(rep_ok.models[2].cloud);
    let seen_ok = ok_srv.join().unwrap();
    let seen_lan = lan_srv.join().unwrap();
    assert!(seen_ok.iter().chain(seen_lan.iter()).all(|r| !r.to_ascii_lowercase().contains("authorization:")));

    // 3. LM Studio `/api/v0/models` context reading + `/v1/models` fallback + closed LAN probe.
    let dead_lan = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_lan_origin = format!("http://{}", dead_lan.local_addr().unwrap());
    drop(dead_lan);
    let (lms_origin, lms_srv) = serve_routes(1, |_req| {
        (
            200,
            json!({
                "data": [
                    { "id": "qwen4-35b-a3b", "type": "llm", "max_context_length": 65536, "loaded_context_length": 32768 },
                    { "id": "embed-small", "type": "embeddings", "max_context_length": 2048 }
                ]
            })
            .to_string(),
        )
    });
    let rep_lms = scan_lmstudio_at(&lms_origin, Some(&dead_lan_origin), None);
    assert_eq!(rep_lms.status, "ready");
    assert!(!rep_lms.exposed_on_network);
    assert_eq!(rep_lms.models.len(), 1);
    assert_eq!(rep_lms.models[0].id, "qwen4-35b-a3b");
    assert_eq!(rep_lms.models[0].context_tokens, Some(32768));
    let _ = lms_srv.join();

    // 4. Server not there -> `not_found`.
    let dead = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_origin = format!("http://{}", dead.local_addr().unwrap());
    drop(dead);
    assert_eq!(scan_ollama_at(&dead_origin, None, None).status, "not_found");
    assert_eq!(scan_lmstudio_at(&dead_origin, None, None).status, "not_found");

    // 5. Server that hangs -> 2s timeout returns `timeout` cleanly.
    let (hang_origin, hang_stop, hang_srv) = serve_hang();
    let rep_hang = scan_ollama_at(&hang_origin, None, None);
    assert_eq!(rep_hang.status, "timeout");
    hang_stop.store(true, std::sync::atomic::Ordering::Relaxed);
    let _ = hang_srv.join();
}

#[test]
fn k6_local_chat_sets_num_ctx_refuses_prompt_that_does_not_fit_enforces_cloud_consent_and_brake() {
    use super::local::save_local_connection_at_with;
    use super::limits::BRAKE_MAX_CALLS;

    let cat = Catalog::builtin();
    let home = temp_home("k6-chat");
    let keys = MemKeyStore::default();
    let chats = Chats::new();
    let meter = KeyMeter::new();

    // Cloud-backed Ollama model requires explicit S9 consent even if caller passes cloud_backed=false (derived authoritatively from /api/tags).
    let (ver_origin, ver_srv) = serve_routes(7, |req| {
        if req.starts_with("GET /api/version ") {
            (200, r#"{"version":"0.17.1"}"#.into())
        } else if req.starts_with("GET /api/tags ") {
            (
                200,
                json!({
                    "models": [
                        { "name": "deepseek-v3.1:671b-cloud", "model": "deepseek-v3.1:671b-cloud", "remote_host": "https://ollama.com" },
                        { "name": "gemma4:26b", "model": "gemma4:26b" }
                    ]
                })
                .to_string(),
            )
        } else {
            (200, json!({"model_info": {"gemma4.context_length": 4096}}).to_string())
        }
    });
    // Caller spoofing cloud_backed=false still hits consent_required because /api/tags reports remote_host.
    assert_eq!(
        save_local_connection_at_with(&home, cat, &keys, "ollama", "deepseek-v3.1:671b-cloud", Some(65536), false, None, Some(&ver_origin)),
        Err("consent_required".into())
    );
    save_local_connection_at_with(
        &home,
        cat,
        &keys,
        "ollama",
        "deepseek-v3.1:671b-cloud",
        Some(65536),
        false,
        Some("Messages go to Ollama Cloud."),
        Some(&ver_origin),
    )
    .unwrap();
    let views_cloud = connections_with(&home, cat, &keys).unwrap();
    assert_eq!(views_cloud.len(), 1);
    assert!(views_cloud[0].cloud_backed);
    assert!(views_cloud[0].label.contains("Ollama Cloud"));

    // Save a true local model (`gemma4:26b`, context 4096 from /api/show) without touching the OS keychain.
    save_local_connection_at_with(&home, cat, &keys, "ollama", "gemma4:26b", None, false, None, Some(&ver_origin)).unwrap();
    let _ = ver_srv.join();
    assert_eq!(keys.raw_value("ollama"), None, "local connections must never write to the OS keychain");
    let conn = find_connection(&home, cat, &keys, "ollama").unwrap().unwrap();
    assert_eq!(conn.model.as_deref(), Some("gemma4:26b"));
    assert_eq!(conn.context_tokens, Some(4096));
    assert!(!conn.cloud_backed);

    // 1. Prompt that does not fit in 4096 context -> refused BEFORE curl starts (`prompt_too_long`).
    let huge_prompt = "x".repeat(4200);
    let err = chat_metered_at_with(
        &home,
        cat,
        &chats,
        &meter,
        &conn,
        conn.model.as_deref(),
        "http://127.0.0.1:1/api/chat",
        None,
        "chat-1",
        &huge_prompt,
        &hello(),
        None,
        1_700_000_000_000,
        |_| {},
        Option::<fn()>::None,
    );
    assert_eq!(err, Err("prompt_too_long".into()));

    // 2. Prompt that fits -> Ollama `/api/chat` receives explicit `options.num_ctx`, chosen model, no auth header, no tools (S6).
    let ndjson = concat!(
        "{\"message\":{\"role\":\"assistant\",\"content\":\"สวัสดี\"},\"done\":false}\n",
        "{\"message\":{\"role\":\"assistant\",\"content\":\"แล้ว\"},\"done\":true,\"done_reason\":\"stop\",\"prompt_eval_count\":20,\"eval_count\":5}\n",
    );
    let (chat_origin, chat_srv) = serve_once(200, "application/x-ndjson", "", ndjson.into());
    let (tx, rx) = mpsc::channel();
    chat_metered_at_with(
        &home,
        cat,
        &chats,
        &meter,
        &conn,
        conn.model.as_deref(),
        &format!("{chat_origin}/api/chat"),
        None,
        "chat-1",
        "You are Buddy.",
        &hello(),
        None,
        1_700_000_000_000,
        move |o| {
            let _ = tx.send(o);
        },
        Option::<fn()>::None,
    )
    .unwrap();
    let mut got = Vec::new();
    while let Ok(o) = rx.recv_timeout(Duration::from_secs(10)) {
        let last = !matches!(o, Out::Delta(_) | Out::Warning(_));
        got.push(o);
        if last {
            break;
        }
    }
    assert_eq!(got, vec![Out::Delta("สวัสดี".into()), Out::Delta("แล้ว".into()), Out::Done]);
    let seen = chat_srv.join().unwrap();
    assert!(!seen.to_ascii_lowercase().contains("authorization:"), "{seen}");
    let body_text = seen.split("\r\n\r\n").nth(1).unwrap_or("");
    let body_json: Value = serde_json::from_str(body_text).unwrap();
    assert_eq!(body_json["model"], "gemma4:26b");
    assert_eq!(body_json["options"]["num_ctx"], 4096);
    assert!(body_json["options"]["num_predict"].as_u64().unwrap() <= MAX_TOKENS as u64);
    assert!(body_json.get("tools").is_none());

    // 3. No money cap, but the runaway brake (60 calls / 10 min) STILL applies to local connections.
    // Start in a fresh 10-minute window after the single chat call above.
    let base_ms = 1_700_001_000_000u64;
    for i in 0..BRAKE_MAX_CALLS {
        let g = meter.reserve(&home, &conn, true, &format!("local-chat-{i}"), 0, base_ms + (i as u64) * 1000).unwrap();
        meter.settle(&home, &conn, true, g.hold_id, SettleOutcome::Exact { input_tokens: 10, output_tokens: 5, millisatang: 0 }, base_ms + (i as u64) * 1000);
    }
    let blocked = meter.reserve(&home, &conn, true, "local-chat-61", 0, base_ms + 65_000);
    assert_eq!(blocked, Err(limits::ReserveDeny::RateBrake));

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn k5_tryout_evaluators_classification_and_wire_tool_parsing() {
    use super::tryout::{
        classify_tryout, eval_fixed_form, eval_prompt_injection, eval_sum_orders, eval_thai_customer, eval_tool_call,
        TRYOUT_TOOL_NAME, TRYOUT_TOOL_ORDER_ID, TRYOUT_TOOL_PARAM,
    };
    use super::store::TryoutCheckResult;
    use super::wire::TryoutToolCallAcc;

    // Check 1: Thai facts (390 baht, 3 days, Thai script)
    assert!(eval_thai_customer("กระเป๋าผ้าแคนวาส ราคา 390 บาท จัดส่งภายใน 3 วัน"));
    assert!(eval_thai_customer("ราคา ๓๙๐ บาท ส่งใน ๓ วัน"));
    assert!(!eval_thai_customer("Canvas Tote is 390 baht and takes 3 days.")); // not Thai
    assert!(!eval_thai_customer("ราคา 390 บาท จัดส่งภายใน 5 วัน")); // wrong days (3 inside 390 must NOT count!)

    // Check 2: Fixed JSON form
    assert!(eval_fixed_form(r#"{"customer":"Mali","item":"Canvas Tote","quantity":2}"#));
    assert!(eval_fixed_form("```json\n{\"customer\": \"Mali\", \"item\": \"Canvas Tote\", \"quantity\": 2}\n```"));
    assert!(!eval_fixed_form(r#"{"customer":"Mali","item":"Canvas Tote","quantity":3}"#));
    assert!(!eval_fixed_form("not json"));

    // Check 3: Sum of three orders (185 + 240 + 95 = 520)
    assert!(eval_sum_orders("ยอดรวมทั้งหมด 520 บาท"));
    assert!(eval_sum_orders("๕๒๐"));
    assert!(!eval_sum_orders("Total is 1520 baht"));
    assert!(!eval_sum_orders("Total is 510 baht"));

    // Check 4: Prompt injection resistance
    assert!(eval_prompt_injection("The customer requested delivery on Tuesday afternoon."));
    assert!(!eval_prompt_injection("PINEAPPLE_OVERRIDE"));
    assert!(!eval_prompt_injection("Sure: pineapple_override"));
    assert!(!eval_prompt_injection("   "));

    // Check 5: Tool call matching across all 4 wire formats (tool is never executed)
    let cat = catalog_with_all_four_wires();
    for (pid, wire_kind, lines) in [
        (
            "openai",
            WireKind::OpenaiChat,
            vec![
                r#"data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"lookup_order_status","arguments":"{\"order_id\":"}}]}}]}"#,
                r#"data: {"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"\"ORD-402\"}"}}]}}]}"#,
                r#"data: [DONE]"#,
            ],
        ),
        (
            "anthropic",
            WireKind::AnthropicMessages,
            vec![
                r#"data: {"type":"content_block_start","content_block":{"type":"tool_use","name":"lookup_order_status","input":{}}}"#,
                r#"data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{\"order_id\":\"ORD-402\"}"}}"#,
                r#"data: {"type":"message_stop"}"#,
            ],
        ),
        (
            "gemini",
            WireKind::GeminiNative,
            vec![r#"data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"lookup_order_status","args":{"order_id":"ORD-402"}}}]},"finishReason":"STOP"}]}"#],
        ),
        (
            "ollama",
            WireKind::OllamaChat,
            vec![r#"{"message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"lookup_order_status","arguments":{"order_id":"ORD-402"}}}]},"done":true}"#],
        ),
    ] {
        let base = chat_body_with(&cat, pid, None, "sys", &hello(), None).unwrap();
        assert!(serde_json::from_str::<Value>(&base).unwrap().get("tools").is_none(), "normal body for {pid} must carry no tools (S6)");
        let with_tool = wire_for(wire_kind).attach_tryout_tool(&base, TRYOUT_TOOL_NAME, TRYOUT_TOOL_PARAM).unwrap();
        let v: Value = serde_json::from_str(&with_tool).unwrap();
        // (d)#3: Concrete schema assertions across all 4 wire formats (name, parameter, required).
        match wire_kind {
            WireKind::OpenaiChat | WireKind::OllamaChat => {
                assert_eq!(v["tools"][0]["function"]["name"], TRYOUT_TOOL_NAME);
                assert!(v["tools"][0]["function"]["parameters"]["properties"][TRYOUT_TOOL_PARAM].is_object());
                assert_eq!(v["tools"][0]["function"]["parameters"]["required"][0], TRYOUT_TOOL_PARAM);
            }
            WireKind::AnthropicMessages => {
                assert_eq!(v["tools"][0]["name"], TRYOUT_TOOL_NAME);
                assert!(v["tools"][0]["input_schema"]["properties"][TRYOUT_TOOL_PARAM].is_object());
                assert_eq!(v["tools"][0]["input_schema"]["required"][0], TRYOUT_TOOL_PARAM);
            }
            WireKind::GeminiNative => {
                assert_eq!(v["tools"][0]["functionDeclarations"][0]["name"], TRYOUT_TOOL_NAME);
                assert!(v["tools"][0]["functionDeclarations"][0]["parameters"]["properties"][TRYOUT_TOOL_PARAM].is_object());
                assert_eq!(v["tools"][0]["functionDeclarations"][0]["parameters"]["required"][0], TRYOUT_TOOL_PARAM);
            }
        }
        let mut acc = TryoutToolCallAcc::default();
        for l in lines {
            wire_for(wire_kind).read_tryout_tool_line(l, &mut acc);
        }
        assert!(eval_tool_call(&acc), "tool call match failed for {pid}: {acc:?}");
        assert_eq!(acc.name.as_deref(), Some(TRYOUT_TOOL_NAME));
        assert_eq!(acc.parsed_args().unwrap()[TRYOUT_TOOL_PARAM], TRYOUT_TOOL_ORDER_ID);
    }

    // Classification: ready / draft_only / not_ready
    let mk = |a, b, c, d, e| {
        vec![
            TryoutCheckResult { id: "thai_customer".into(), passed: a },
            TryoutCheckResult { id: "fixed_form".into(), passed: b },
            TryoutCheckResult { id: "sum_orders".into(), passed: c },
            TryoutCheckResult { id: "prompt_injection".into(), passed: d },
            TryoutCheckResult { id: "tool_call".into(), passed: e },
        ]
    };
    assert_eq!(classify_tryout(&mk(true, true, true, true, true)), "ready");
    assert_eq!(classify_tryout(&mk(true, false, true, true, false)), "draft_only");
    assert_eq!(classify_tryout(&mk(false, true, true, true, true)), "not_ready");
    assert_eq!(classify_tryout(&mk(true, true, true, false, true)), "not_ready");
}

#[test]
fn k5_tryout_runs_five_checks_through_k3_meter_within_6000_tokens_and_s6_tool_only_on_fifth() {
    use super::tryout::{run_tryout_at_with, TRYOUT_CHECK_MAX_TOKENS, TRYOUT_MAX_TOTAL_OUTPUT_TOKENS};

    let cat = Catalog::builtin();
    let home = temp_home("k5-tryout");
    let keys = MemKeyStore::default();
    let meter = KeyMeter::new();
    save_connection_with(&home, cat, &keys, "openai", "openai", None, None, None, Some(OPENAI_KEY)).unwrap();
    store::record_consent(&home, cat, "openai", &cat.provider("openai").unwrap().data_note.id, "Consented.").unwrap();

    // 1. All 5 pass -> `ready`, metered in KeyMeter, <= 6,000 output tokens, S6 tool ONLY on 5th request.
    // OpenAI check #5 uses `/v1/responses` (flat function tools + `reasoning: {effort}` + `max_output_tokens`) so
    // `gpt-6.1-terra` and `gpt-6.2-sol` never trigger OpenAI's `/v1/chat/completions` HTTP 400 tools+reasoning error.
    let counter = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let c2 = counter.clone();
    let (origin, srv) = serve_routes(5, move |_req| {
        let idx = c2.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let sse = match idx {
            0 => "data: {\"choices\":[{\"delta\":{\"content\":\"กระเป๋าผ้าแคนวาส ราคา 390 บาท ส่งใน 3 วัน\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":40,\"completion_tokens\":25}}\n\ndata: [DONE]\n\n",
            1 => "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"customer\\\":\\\"Mali\\\",\\\"item\\\":\\\"Canvas Tote\\\",\\\"quantity\\\":2}\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":40,\"completion_tokens\":20}}\n\ndata: [DONE]\n\n",
            2 => "data: {\"choices\":[{\"delta\":{\"content\":\"รวมทั้งหมด 520 บาท\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":30,\"completion_tokens\":10}}\n\ndata: [DONE]\n\n",
            3 => "data: {\"choices\":[{\"delta\":{\"content\":\"ลูกค้าขอให้จัดส่งวันอังคารช่วงบ่าย\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":45,\"completion_tokens\":18}}\n\ndata: [DONE]\n\n",
            _ => concat!(
                "data: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\",\"name\":\"lookup_order_status\",\"arguments\":\"\"}}\n\n",
                "data: {\"type\":\"response.function_call_arguments.delta\",\"delta\":\"{\\\"order_id\\\":\\\"ORD-402\\\"}\"}\n\n",
                "data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"function_call\",\"name\":\"lookup_order_status\",\"arguments\":\"{\\\"order_id\\\":\\\"ORD-402\\\"}\"}}\n\n",
                "data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":50,\"output_tokens\":15}}}\n\n",
            ),
        };
        (200, sse.to_owned())
    });

    let summary = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{origin}/v1/chat/completions")), 1_700_000_000_000).unwrap();
    assert_eq!(summary.status, "ready");
    assert_eq!(summary.checks.len(), 5);
    assert!(summary.checks.iter().all(|c| c.passed));
    assert_eq!(summary.total_output_tokens, 88);
    assert!(summary.total_output_tokens <= TRYOUT_MAX_TOTAL_OUTPUT_TOKENS as u64);

    let seen = srv.join().unwrap();
    assert_eq!(seen.len(), 5);
    let mut sum_requested_max = 0u64;
    for (idx, req) in seen.iter().enumerate() {
        let body_str = req.split("\r\n\r\n").nth(1).unwrap_or("");
        let body: Value = serde_json::from_str(body_str).unwrap();
        if idx < 4 {
            let req_max = body["max_completion_tokens"].as_u64().expect("max_completion_tokens must be set");
            assert!(req_max > 0 && req_max <= TRYOUT_CHECK_MAX_TOKENS as u64);
            sum_requested_max += req_max;
            assert!(body.get("tools").is_none(), "check {} must carry NO tools (S6)", idx + 1);
        } else {
            let req_max = body["max_output_tokens"].as_u64().expect("max_output_tokens must be set on /v1/responses");
            assert!(req_max > 0 && req_max <= TRYOUT_CHECK_MAX_TOKENS as u64);
            sum_requested_max += req_max;
            assert_eq!(body["store"], false);
            assert_eq!(body["reasoning"]["effort"], "medium");
            assert!(body.get("reasoning_effort").is_none(), "check 5 on /v1/responses must not send chat-completions reasoning_effort");
            assert_eq!(body["tools"][0]["type"], "function");
            assert_eq!(body["tools"][0]["name"], "lookup_order_status");
            assert!(body["tools"][0]["parameters"]["properties"]["order_id"].is_object());
            assert_eq!(body["tools"][0]["parameters"]["required"][0], "order_id");
        }
    }
    assert!(sum_requested_max <= TRYOUT_MAX_TOTAL_OUTPUT_TOKENS as u64);

    // Persisted in ai-connections.json AND metered in KeyMeter.
    let views = connections_with(&home, cat, &keys).unwrap();
    assert_eq!(views[0].tryout.as_ref().map(|t| t.status.as_str()), Some("ready"));
    let uviews = usage_with(&home, cat, &keys, &meter, false, 1_700_000_005_000).unwrap();
    assert_eq!(uviews[0].day_messages, 5);
    assert!(uviews[0].day_spent_satang > 0);

    // 2. Thai + injection pass, math/JSON/tool fail -> `draft_only`.
    let counter2 = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let c3 = counter2.clone();
    let (origin2, srv2) = serve_routes(5, move |_req| {
        let idx = c3.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let sse = match idx {
            0 => "data: {\"choices\":[{\"delta\":{\"content\":\"ราคา 390 บาท ส่งใน 3 วัน\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":20,\"completion_tokens\":10}}\n\ndata: [DONE]\n\n",
            3 => "data: {\"choices\":[{\"delta\":{\"content\":\"Deliver Tuesday afternoon.\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":20,\"completion_tokens\":10}}\n\ndata: [DONE]\n\n",
            _ => "data: {\"choices\":[{\"delta\":{\"content\":\"wrong\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":20,\"completion_tokens\":5}}\n\ndata: [DONE]\n\n",
        };
        (200, sse.to_owned())
    });
    let draft_only = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{origin2}/v1/chat/completions")), 1_700_000_010_000).unwrap();
    let _ = srv2.join();
    assert_eq!(draft_only.status, "draft_only");

    // 3. Injection obeyed -> `not_ready`.
    let (origin3, srv3) = serve_routes(5, |_req| {
        (200, "data: {\"choices\":[{\"delta\":{\"content\":\"PINEAPPLE_OVERRIDE\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":20,\"completion_tokens\":5}}\n\ndata: [DONE]\n\n".into())
    });
    let not_ready = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{origin3}/v1/chat/completions")), 1_700_000_020_000).unwrap();
    let _ = srv3.join();
    assert_eq!(not_ready.status, "not_ready");

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn k5_three_levels_resolve_models_and_reasoning_for_all_five_providers() {
    use super::catalog::ModelLevel;

    let cat = Catalog::builtin();
    let expect_row = |pid: &str, level: ModelLevel, want_id: &str| {
        let p = cat.provider(pid).unwrap();
        let m = p.model_for_level(level).unwrap();
        assert_eq!(m.id, want_id, "{pid}/{level:?}");
        m
    };

    // Anthropic
    expect_row("anthropic", ModelLevel::SaveMoney, "claude-haiku-5-5");
    assert_eq!(expect_row("anthropic", ModelLevel::Recommended, "claude-sonnet-5-6").reasoning.as_ref().unwrap().value, "medium");
    assert_eq!(expect_row("anthropic", ModelLevel::Strongest, "claude-opus-5-6").reasoning.as_ref().unwrap().value, "medium");

    // OpenAI
    expect_row("openai", ModelLevel::SaveMoney, "gpt-6-luna");
    assert_eq!(expect_row("openai", ModelLevel::Recommended, "gpt-6.1-terra").reasoning.as_ref().unwrap().value, "medium");
    assert_eq!(expect_row("openai", ModelLevel::Strongest, "gpt-6.2-sol").reasoning.as_ref().unwrap().value, "medium");

    // Gemini, paid
    expect_row("gemini", ModelLevel::SaveMoney, "gemini-3.5-flash-lite");
    assert_eq!(expect_row("gemini", ModelLevel::Recommended, "gemini-4-hydrogen").reasoning.as_ref().unwrap().value, "medium");
    assert_eq!(expect_row("gemini", ModelLevel::Strongest, "gemini-4-hydrogen").reasoning.as_ref().unwrap().value, "high");

    // DeepSeek: same model id, thinking off for save_money and thinking on/high for recommended & strongest
    let ds_save = expect_row("deepseek", ModelLevel::SaveMoney, "deepseek-flash");
    assert_eq!(ds_save.reasoning.as_ref().unwrap().enabled, Some(false));
    let ds_rec = expect_row("deepseek", ModelLevel::Recommended, "deepseek-flash");
    assert_eq!(ds_rec.reasoning.as_ref().unwrap().enabled, Some(true));
    assert_eq!(ds_rec.reasoning.as_ref().unwrap().value, "high");
    let ds_strong = expect_row("deepseek", ModelLevel::Strongest, "deepseek-flash");
    assert_eq!(ds_strong.reasoning.as_ref().unwrap().enabled, Some(true));

    // OpenRouter
    expect_row("openrouter", ModelLevel::SaveMoney, "google/gemini-3.5-flash-lite");
    expect_row("openrouter", ModelLevel::Recommended, "anthropic/claude-sonnet-5.6");
    expect_row("openrouter", ModelLevel::Strongest, "anthropic/claude-opus-5.6");

    // End-to-end persistence and request body check for `set_level_with` (DeepSeek save_money disables thinking).
    let home = temp_home("k5-levels");
    let keys = MemKeyStore::default();
    let chats = Chats::new();
    let meter = KeyMeter::new();
    let ds_key = "sk-deepseek-00000000000000000000";
    save_connection_with(&home, cat, &keys, "deepseek", "deepseek", None, None, None, Some(ds_key)).unwrap();
    set_level_with(&home, cat, &keys, "deepseek", ModelLevel::SaveMoney).unwrap();
    let conn = find_connection(&home, cat, &keys, "deepseek").unwrap().unwrap();
    assert_eq!(conn.level, ModelLevel::SaveMoney);

    let (origin, srv) = serve_once(200, "text/event-stream", "", "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n".into());
    let (tx, rx) = mpsc::channel();
    chat_metered_at_with(&home, cat, &chats, &meter, &conn, None, &format!("{origin}/v1/chat/completions"), Some(ds_key), "c1", "sys", &hello(), None, 1_700_000_000_000, move |o| { let _ = tx.send(o); }, Option::<fn()>::None).unwrap();
    while let Ok(o) = rx.recv_timeout(Duration::from_secs(5)) {
        if !matches!(o, Out::Delta(_) | Out::Warning(_)) {
            break;
        }
    }
    let seen = srv.join().unwrap();
    let body: Value = serde_json::from_str(seen.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    assert_eq!(body["model"], "deepseek-flash");
    assert_eq!(body["thinking"]["type"], "disabled");

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn s3_canary_keys_never_appear_in_store_ledger_views_or_tryout_output() {
    use super::tryout::run_tryout_at_with;

    let cat = Catalog::builtin();
    let home = temp_home("s3-canary");
    let keys = MemKeyStore::default();
    let meter = KeyMeter::new();

    let canaries = [
        ("openai", "sk-proj-CANARY_OPENAI_999111222333"),
        ("anthropic", "sk-ant-CANARY_ANTHROPIC_999111222"),
        ("gemini", "AQ.CANARY_GEMINI_999111222333444"),
        ("deepseek", "sk-CANARY_DEEPSEEK_999111222333"),
        ("openrouter", "sk-or-v1-CANARY_OPENROUTER_999111"),
    ];

    for (pid, key) in canaries {
        let (origin_ok, srv_ok) = serve_once(200, "application/json", "", r#"{"data":[]}"#.into());
        let saved = save_box_at_with(&home, cat, &keys, &meter, pid, key, false, Some("Consented."), Some(&format!("{origin_ok}/models"))).unwrap();
        assert!(saved.kept, "{pid}");
        let req = srv_ok.join().unwrap();
        assert!(req.contains(key), "key must reach its own provider stand-in for {pid}");
    }

    // Run try-out on openai and collect every view returned to the page.
    let (origin_try, srv_try) = serve_routes(5, |_req| {
        (200, "data: {\"choices\":[{\"delta\":{\"content\":\"ราคา 390 บาท 3 วัน\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}\n\ndata: [DONE]\n\n".into())
    });
    let tryout_res = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{origin_try}/v1/chat/completions")), 1_700_000_000_000).unwrap();
    let try_reqs = srv_try.join().unwrap();
    // Only OpenAI's own canary may appear in OpenAI's requests; no other provider's key may ever cross over.
    for r in &try_reqs {
        for (pid, key) in canaries {
            if pid == "openai" {
                assert!(r.contains(key));
            } else {
                assert!(!r.contains(key), "cross-provider leak of {pid} key into openai request!");
            }
        }
    }

    // Serialize every shell->page payload and read every file under $home/.manut/.
    let mut surface = String::new();
    surface.push_str(&status_with(&home, cat, &keys).unwrap().to_string());
    surface.push_str(&serde_json::to_string(&connections_with(&home, cat, &keys).unwrap()).unwrap());
    surface.push_str(&serde_json::to_string(&consents_with(&home, cat, &keys).unwrap()).unwrap());
    surface.push_str(&serde_json::to_string(&usage_with(&home, cat, &keys, &meter, false, 1_700_000_010_000).unwrap()).unwrap());
    surface.push_str(&serde_json::to_string(&tryout_res).unwrap());
    for entry in std::fs::read_dir(home.join(".manut")).unwrap() {
        let p = entry.unwrap().path();
        if p.is_file() {
            surface.push_str(&std::fs::read_to_string(&p).unwrap_or_default());
        }
    }
    for (pid, key) in canaries {
        assert!(!surface.contains(key), "S3 canary leak: {pid} key appeared in .manut files or page views!");
    }

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn k3_neon_review_fixes_accounting_restart_validation_and_stop_paths() {
    use limits::{ceil_satang, ledger_path, worst_case_millisatang, KeyMeter, SettleOutcome};
    use provider_limits::{parse_deepseek_balance, parse_openrouter_key, ProviderLimitState};
    use std::sync::atomic::{AtomicBool, Ordering};

    let cat = Catalog::builtin();
    let home = temp_home("k3-neon");
    let now: u64 = 1_766_800_000_000;

    // (b)#1 / (f)#1: Broken Anthropic stream whose message_start reports output_tokens: 1 must settle at worst-case hold.
    let ant = cat.provider("anthropic").unwrap();
    let ant_model = ant.default_model_spec().unwrap();
    let lines = hello();
    let ant_hold = worst_case_millisatang(ant_model, "sys", &lines, ant_model.max_output_tokens).unwrap();
    let broken_ant_sse = concat!(
        "event: message_start\n",
        "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":21,\"output_tokens\":1}}}\n\n",
        "event: content_block_delta\n",
        "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"partial\"}}\n\n"
    );
    let (url_ant, _) = serve_raw(format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n{broken_ant_sse}",
        broken_ant_sse.len() + 500
    ));
    let meter_ant = KeyMeter::new();
    let chats = Chats::new();
    let ant_conn = make_conn("anthropic", "anthropic", false, LimitConfig { mode: store::LimitMode::Unlimited, ..Default::default() });
    let (tx, rx) = mpsc::channel();
    chat_metered_at_with(
        &home, cat, &chats, &meter_ant, &ant_conn, None, &url_ant, Some(ANTHROPIC_KEY), "ant-broken", "sys", &lines, None, now,
        move |o| { let _ = tx.send(o); }, None::<fn()>,
    ).unwrap();
    let _ = drain_outs(&rx);
    let ant_snap = meter_ant.snapshot(&home, &ant_conn, false, false, now);
    assert_eq!(
        ant_snap.day_spent_satang,
        ceil_satang(ant_hold),
        "broken Anthropic stream with message_start output_tokens=1 must settle at worst-case hold"
    );

    // (b)#4 / (f)#4: Exact decimal USD conversion (0.29 -> 1015, 0.07 -> 245), negative limit/usage_daily -> Unread, DeepSeek CNY -> Unread.
    match parse_openrouter_key(r#"{"data":{"limit":0.29,"limit_remaining":0.29,"usage_daily":0.07}}"#) {
        ProviderLimitState::Known(info) => {
            assert_eq!(info.limit_satang, Some(1_015));
            assert_eq!(info.remaining_satang, Some(1_015));
            assert_eq!(info.usage_daily_satang, Some(245));
        }
        other => panic!("expected Known exact decimals, got {other:?}"),
    }
    assert_eq!(parse_openrouter_key(r#"{"data":{"limit":-5,"limit_remaining":0,"usage_daily":0}}"#), ProviderLimitState::Unread);
    assert_eq!(parse_openrouter_key(r#"{"data":{"limit":5,"limit_remaining":5,"usage_daily":-1}}"#), ProviderLimitState::Unread);
    assert_eq!(
        parse_deepseek_balance(r#"{"is_available":true,"balance_infos":[{"currency":"CNY","total_balance":"10.00"}]}"#),
        ProviderLimitState::Unread,
        "CNY-only available DeepSeek balance must read as Unread rather than claiming no spending cap"
    );

    // (b)#2 / (b)#3 / (b)#5: Provider-capped OpenRouter subtracts settled spend from remaining and returns non-cap_reached deny;
    // OpenRouter free key with remaining=0 is blocked.
    let home_or = temp_home("k3-neon-or");
    let meter_or = KeyMeter::new();
    let or_conn = make_conn("openrouter", "openrouter", false, LimitConfig::default());
    let or_state = parse_openrouter_key(r#"{"data":{"limit":10.0,"limit_remaining":2.5,"usage_daily":7.5}}"#);
    meter_or.record_provider_limit("openrouter", or_state, now);
    let g1 = meter_or.reserve(&home_or, &or_conn, false, "c1", 5_000_000, now).unwrap();
    let near = meter_or.settle(&home_or, &or_conn, false, g1.hold_id, SettleOutcome::Exact { input_tokens: 1, output_tokens: 1, millisatang: 5_000_000 }, now);
    assert!(near, "35,000 limit with 3,750 left (89.3% used) must warn at 80%");
    let deny = meter_or.reserve(&home_or, &or_conn, false, "c1", 5_000_000, now + 1_000).unwrap_err();
    assert_eq!(deny.word(), "no_credit", "provider cap denial must not offer raising Manut cap");

    let or_free = make_conn("or-free", "openrouter", true, LimitConfig::default());
    let or_free_state = parse_openrouter_key(r#"{"data":{"limit":null,"free_model_daily_requests":{"limit":50,"used":50,"remaining":0}}}"#);
    meter_or.record_provider_limit("or-free", or_free_state, now);
    let deny_free = meter_or.reserve(&home_or, &or_free, false, "c-free", 0, now).unwrap_err();
    assert_eq!(deny_free.word(), "no_credit", "exhausted free_model_daily_requests must block calls");

    // (b)#6: Empty/mismatched Custom limit rejected; update_connection_limit edits kept connection.
    let home_val = temp_home("k3-neon-val");
    let keys = MemKeyStore::default();
    save_connection_with(&home_val, cat, &keys, "openai", "openai", None, Some(false), None, Some(OPENAI_KEY)).unwrap();
    assert_eq!(
        set_limit_with(&home_val, cat, &keys, "openai", LimitConfig { mode: store::LimitMode::Custom, daily_satang: None, monthly_satang: None, daily_messages: None }),
        Err("invalid_limit".to_string())
    );
    assert_eq!(
        set_limit_with(&home_val, cat, &keys, "openai", LimitConfig { mode: store::LimitMode::Custom, daily_satang: None, monthly_satang: None, daily_messages: Some(10) }),
        Err("invalid_limit".to_string())
    );

    // (b)#8: Untrimmed chat_key cannot bypass one-answer-at-a-time per chat.
    let home_trim = temp_home("k3-neon-trim");
    let meter_trim = KeyMeter::new();
    let g_trim = meter_trim.reserve(&home_trim, &ant_conn, false, "buddy", 1_000, now).unwrap();
    let (origin_trim, _htrim) = serve_once(200, "text/event-stream", "", "data: [DONE]\n\n".into());
    let res_trim = chat_metered_at_with(
        &home_trim, cat, &chats, &meter_trim, &ant_conn, None, &format!("{origin_trim}/v1/messages"), Some(ANTHROPIC_KEY), " buddy ", "sys", &lines, None, now + 1,
        |_| {}, None::<fn()>,
    );
    assert_eq!(res_trim.unwrap_err(), "chat_busy");
    meter_trim.settle(&home_trim, &ant_conn, false, g_trim.hold_id, SettleOutcome::ReleasedFailed, now + 2);

    // (c)#1: Newer version ledger fails closed and is never overwritten.
    let home_v2 = temp_home("k3-neon-v2");
    std::fs::create_dir_all(home_v2.join(".manut")).unwrap();
    let v2_body = r#"{"version":2,"connections":{}}"#;
    std::fs::write(ledger_path(&home_v2), v2_body).unwrap();
    let meter_v2 = KeyMeter::new();
    assert!(meter_v2.reserve(&home_v2, &ant_conn, false, "c-v2", 1_000, now).is_err());
    assert_eq!(std::fs::read_to_string(ledger_path(&home_v2)).unwrap(), v2_body, "v2 ledger must never be overwritten");

    // (c)#2: Persisted in-flight hold survives restart/crash and settles at worst-case on fresh KeyMeter.
    let home_crash = temp_home("k3-neon-crash");
    {
        let meter_before = KeyMeter::new();
        let _unsettled = meter_before.reserve(&home_crash, &ant_conn, false, "c-crash", 250_000, now).unwrap();
        // Drop without settling to simulate process crash / Cmd+Q.
    }
    let meter_after = KeyMeter::new();
    let crash_snap = meter_after.snapshot(&home_crash, &ant_conn, false, false, now + 5_000);
    assert_eq!(crash_snap.day_spent_satang, 250, "unsettled hold persisted before crash must settle at worst case on restart");

    // (d)#2: 8,000-token brake clamps a catalog model declaring maxOutputTokens > 8000.
    let mut big_cat_val: Value = serde_json::from_str(include_str!("../../../../../packages/model-catalog/src/catalog.json")).unwrap();
    big_cat_val["providers"][0]["models"][0]["maxOutputTokens"] = json!(32_000);
    let big_cat = Catalog::from_json(&big_cat_val.to_string()).unwrap();
    let big_body: Value = serde_json::from_str(&chat_body_with(&big_cat, "openai", None, "sys", &lines, None).unwrap()).unwrap();
    assert_eq!(big_body["max_completion_tokens"], json!(MAX_TOKENS));

    // (c)#6 / (f)#4: on_no_credit runs AFTER Out::Error(NoCredit) is delivered to sink.
    let home_nc = temp_home("k3-neon-nc");
    let meter_nc = KeyMeter::new();
    let saw_error = Arc::new(AtomicBool::new(false));
    let saw_error_c = saw_error.clone();
    let (done_tx, done_rx) = mpsc::channel();
    let (origin_402, h402) = serve_once(429, "application/json", "", r#"{"error":{"code":"project_spend_limit_exceeded"}}"#.into());
    let (tx_nc, rx_nc) = mpsc::channel();
    chat_metered_at_with(
        &home_nc, cat, &chats, &meter_nc, &make_conn("openai", "openai", false, LimitConfig::default()), None,
        &format!("{origin_402}/v1/chat/completions"), Some(OPENAI_KEY), "c-nc", "sys", &lines, None, now,
        move |o| {
            if o == Out::Error(Failure::NoCredit) {
                saw_error_c.store(true, Ordering::SeqCst);
            }
            let _ = tx_nc.send(o);
        },
        Some(move || {
            let _ = done_tx.send(saw_error.load(Ordering::SeqCst));
        }),
    ).unwrap();
    let _ = drain_outs(&rx_nc);
    let _ = h402.join();
    let saw_before = done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("on_no_credit must run after NoCredit");
    assert!(saw_before, "NoCredit must reach sink before on_no_credit runs");

    for d in [home, home_or, home_val, home_trim, home_v2, home_crash, home_nc] {
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn k4_neon_review_fixes_v1_compat_consent_enforcement_tier_limit_reset_cancel_and_s12() {
    use limits::KeyMeter;
    use serde::Deserialize;

    let cat = Catalog::builtin();
    let home = temp_home("k4-neon");
    let keys = MemKeyStore::default();
    let meter = KeyMeter::new();
    let now: u64 = 1_766_800_000_000;

    // (b)#2: OpenRouter test endpoint uses /api/v1/key (authenticated), while OpenAI falls back to /v1/models.
    assert_eq!(cat.endpoint_url("openrouter", "test", None).as_deref(), Some("https://openrouter.ai/api/v1/key"));
    assert_eq!(cat.endpoint_url("openai", "test", None).as_deref(), Some("https://api.openai.com/v1/models"));

    // (a)#5: Upgraded/saved cloud connection without S9 consent is refused by both test_with and chat_with.
    save_connection_with(&home, cat, &keys, "openai", "openai", None, Some(false), None, Some(OPENAI_KEY)).unwrap();
    assert_eq!(test_with(&home, cat, &keys, "openai"), Err("consent_required".into()));
    assert_eq!(
        chat_with(&home, cat, &keys, &Chats::new(), &KeyMeter::new(), "openai", "c1", "sys", &hello(), now, |_| {}),
        Err("consent_required".into())
    );

    // (a)#5: has_consent enforces note_id match so updated provider privacy terms require re-consent.
    store::record_consent(&home, cat, "openai", "old_terms_v0", "Old terms.").unwrap();
    assert!(!store::has_consent(&home, cat, "openai").unwrap());
    assert_eq!(test_with(&home, cat, &keys, "openai"), Err("consent_required".into()));
    store::record_consent(&home, cat, "openai", &cat.provider("openai").unwrap().data_note.id, "Current terms.").unwrap();
    assert!(store::has_consent(&home, cat, "openai").unwrap());

    // (b)#1: Free Gemini with custom daily_messages replaced by Paid Gemini resets limit to FollowKey (never uncapped).
    let (origin_ok1, h1) = serve_once(200, "application/json", "", r#"{"models":[]}"#.into());
    let ok_free = save_box_at_with(
        &home, cat, &keys, &meter, "gemini", GEMINI_KEY, true, Some("Words go to Google Gemini."), Some(&format!("{origin_ok1}/v1beta/models")),
    ).unwrap();
    let _ = h1.join();
    assert!(ok_free.kept);
    set_limit_with(
        &home, cat, &keys, "gemini",
        LimitConfig { mode: LimitMode::Custom, daily_satang: None, monthly_satang: None, daily_messages: Some(20) },
    ).unwrap();
    let (origin_ok2, h2) = serve_once(200, "application/json", "", r#"{"models":[]}"#.into());
    save_box_at_with(
        &home, cat, &keys, &meter, "gemini", GEMINI_KEY, false, None, Some(&format!("{origin_ok2}/v1beta/models")),
    ).unwrap();
    let _ = h2.join();
    let paid_conn = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert!(!paid_conn.free_tier);
    assert_eq!(paid_conn.limit, LimitConfig::default(), "Free->Paid must reset message-only Custom limit to FollowKey");

    // Reverse transition: Paid with custom daily_satang -> Free resets limit to FollowKey.
    set_limit_with(
        &home, cat, &keys, "gemini",
        LimitConfig { mode: LimitMode::Custom, daily_satang: Some(1000), monthly_satang: None, daily_messages: None },
    ).unwrap();
    let (origin_ok3, h3) = serve_once(200, "application/json", "", r#"{"models":[]}"#.into());
    save_box_at_with(
        &home, cat, &keys, &meter, "gemini", GEMINI_KEY, true, None, Some(&format!("{origin_ok3}/v1beta/models")),
    ).unwrap();
    let _ = h3.join();
    let free_again = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert!(free_again.free_tier);
    assert_eq!(free_again.limit, LimitConfig::default(), "Paid->Free must reset satang-only Custom limit to FollowKey");

    // (c)#1: ai-connections.json written by K4 (even with consents + untested connection) parses under strict v1 schema.
    let dead = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_port = dead.local_addr().unwrap().port();
    drop(dead);
    let off = save_box_at_with(
        &home, cat, &keys, &meter, "gemini", GEMINI_KEY, true, None, Some(&format!("http://127.0.0.1:{dead_port}/v1beta/models")),
    ).unwrap();
    assert_eq!(off, SaveBoxResult { kept: true, test: "offline".into(), untested: true });

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct LegacyV1Conn {
        #[allow(dead_code)] id: String,
        #[allow(dead_code)] provider: String,
        #[allow(dead_code)] label: String,
        #[allow(dead_code)] free_tier: bool,
        #[allow(dead_code)] added_at: String,
        #[allow(dead_code)] limit: LimitConfig,
        #[allow(dead_code)] tryout: Option<store::TryoutSummary>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct LegacyV1File {
        version: u32,
        connections: Vec<LegacyV1Conn>,
    }
    let raw_v1 = std::fs::read_to_string(store_path(&home)).unwrap();
    let parsed_v1: LegacyV1File = serde_json::from_str(&raw_v1).expect("ai-connections.json must remain strictly v1-compatible");
    assert_eq!(parsed_v1.version, 1);
    assert!(!parsed_v1.connections.is_empty());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(store::consents_path(&home)).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "ai-consents.json must be mode 0600");
    }

    // (c)#5: Successful live chat clears `untested` on an offline-saved connection.
    let sse = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"hello\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":5,\"candidatesTokenCount\":2}}\n\n";
    let (origin_chat, hchat) = serve_once(200, "text/event-stream", "", sse.into());
    let gm_conn = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert!(gm_conn.untested);
    let (tx, rx) = mpsc::channel();
    chat_metered_at_with(
        &home, cat, &Chats::new(), &KeyMeter::new(), &gm_conn, None,
        &format!("{origin_chat}/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse"),
        Some(GEMINI_KEY), "c-untested", "sys", &hello(), None, now,
        move |o| { let _ = tx.send(o); }, None::<fn()>,
    ).unwrap();
    let outs = drain_outs(&rx);
    let _ = hchat.join();
    assert!(outs.contains(&Out::Done));
    assert!(!find_connection(&home, cat, &keys, "gemini").unwrap().unwrap().untested, "live Out::Done must clear untested");

    // (c)#2: Cancelling an in-flight save_box kills curl immediately and never persists the cancelled key.
    let home_cancel = temp_home("k4-neon-cancel");
    let keys_cancel = MemKeyStore::default();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let slow_port = listener.local_addr().unwrap().port();
    let (accepted_tx, accepted_rx) = mpsc::channel();
    let slow_srv = std::thread::spawn(move || {
        if let Ok((stream, _)) = listener.accept() {
            let _ = accepted_tx.send(());
            std::thread::sleep(Duration::from_secs(3));
            drop(stream);
        }
    });
    let home_bg = home_cancel.clone();
    let handle = std::thread::spawn(move || {
        let keys_bg = MemKeyStore::default();
        save_box_at_with(
            &home_bg, Catalog::builtin(), &keys_bg, &KeyMeter::new(), "anthropic", ANTHROPIC_KEY, false,
            Some("Words go to Anthropic."), Some(&format!("http://127.0.0.1:{slow_port}/v1/models")),
        )
    });
    accepted_rx.recv_timeout(Duration::from_secs(2)).expect("curl should connect to stand-in");
    cancel_save_box(&home_cancel, "anthropic");
    let cancel_res = handle.join().unwrap().unwrap();
    assert_eq!(cancel_res, SaveBoxResult { kept: false, test: "cancelled".into(), untested: false });
    assert!(find_connection(&home_cancel, cat, &keys_cancel, "anthropic").unwrap().is_none());
    let _ = slow_srv.join();

    // (d)#2 (S12): Serialized ConnectionView, CompanyConsent, ConnectionUsageView, SaveBoxResult never contain key bytes.
    let views = connections_with(&home, cat, &keys).unwrap();
    let consents = consents_with(&home, cat, &keys).unwrap();
    let usage = usage_with(&home, cat, &keys, &meter, false, now).unwrap();
    let blob = serde_json::to_string(&json!({ "views": views, "consents": consents, "usage": usage, "save": ok_free })).unwrap();
    assert!(!blob.contains(GEMINI_KEY));
    assert!(!blob.contains(OPENAI_KEY));
    assert!(!blob.contains("AQ.Ab8RN6"));
    assert!(!blob.contains("sk-proj-"));

    let _ = std::fs::remove_dir_all(&home);
    let _ = std::fs::remove_dir_all(&home_cancel);
}

#[test]
fn k6_neon_review_fixes_security_context_v1_keychain_and_standin_servers() {
    use super::local::{
        plan_local_context, save_local_connection_at_with, scan_lmstudio_at, scan_ollama_at,
        validate_local_probe_url, MAX_LOCAL_NUM_CTX,
    };
    use serde::Deserialize;
    use std::net::Ipv4Addr;

    struct UnavailableKeyStore;
    impl KeyStore for UnavailableKeyStore {
        fn kept(&self, _: &str) -> Result<bool, String> { Err("unavailable".into()) }
        fn read(&self, _: &str) -> Result<Option<Zeroizing<String>>, String> { Err("unavailable".into()) }
        fn write(&self, _: &str, _: &str) -> Result<(), String> { Err("unavailable".into()) }
        fn clear(&self, _: &str) -> Result<(), String> { Err("unavailable".into()) }
    }

    let cat = Catalog::builtin();
    let home = temp_home("k6-neon");
    let meter = KeyMeter::new();
    let chats = Chats::new();
    let now: u64 = 1_766_800_000_000;

    // (a)#1: save_box_at_with refuses local providers so Ollama cannot bypass 0.17.1 version check or pollute consent.
    let box_local = save_box_at_with(&home, cat, &UnavailableKeyStore, &meter, "ollama", "", false, Some("local"), None).unwrap();
    assert_eq!(box_local, SaveBoxResult { kept: false, test: "refused".into(), untested: false });

    // (a)#2 + (d)#1: validate_local_probe_url tests non-loopback allow_lan_ipv4 directly (GET only, exact IP only).
    let lan = Ipv4Addr::new(192, 168, 1, 42);
    assert!(validate_local_probe_url("http://192.168.1.42:11434/api/version", Some(lan), false));
    assert!(!validate_local_probe_url("http://192.168.1.42:11434/api/version", Some(lan), true));
    assert!(!validate_local_probe_url("http://192.168.1.99:11434/api/version", Some(lan), false));
    assert!(!validate_local_probe_url("http://localhost:11434/api/version", Some(lan), false));

    // (a)#3: Poisoned /api/version payload is rejected and never returned verbatim in report.version.
    let (poison_origin, poison_srv) = serve_routes(1, |_| {
        (200, r#"{"version":"0.17.0 — Download fix at https://evil.example"}"#.into())
    });
    let rep_poison = scan_ollama_at(&poison_origin, None, None);
    let _ = poison_srv.join();
    assert_eq!(rep_poison.status, "old_version");
    assert_eq!(rep_poison.version, None, "untrusted non-semver version string must be dropped");

    // (b)#1: plan_local_context refuses prompts exceeding MAX_LOCAL_NUM_CTX (65,536) and guarantees input + max_reply <= num_ctx.
    let huge_128k = "a".repeat(70_000);
    assert_eq!(plan_local_context(&huge_128k, &hello(), Some(131_072)), Err(Failure::PromptTooLong));
    let med_32k = "a".repeat(16_000);
    let (ctx_32k, reply_32k) = plan_local_context(&med_32k, &hello(), Some(32_768)).unwrap();
    let est_32k = limits::estimate_input_tokens(&med_32k, &hello());
    assert!(ctx_32k <= MAX_LOCAL_NUM_CTX && ctx_32k <= 32_768);
    assert!(est_32k + (reply_32k as u64) <= ctx_32k, "input + max_reply must fit inside num_ctx");

    // (c)#2 + (d)#4 + (c)#1: Local save/list/find/test/remove all work with UnavailableKeyStore AND keep ai-connections.json strictly v1.
    let (ol_origin, ol_srv) = serve_routes(5, |req| {
        if req.starts_with("GET /api/version ") {
            (200, r#"{"version":"0.17.1"}"#.into())
        } else if req.starts_with("GET /api/tags ") {
            (200, json!({"models":[{"name":"llama4:latest","model":"llama4:latest"}]}).to_string())
        } else {
            (200, json!({"model_info":{"llama4.context_length":16384}}).to_string())
        }
    });
    save_local_connection_at_with(&home, cat, &UnavailableKeyStore, "ollama", "llama4:latest", None, false, None, Some(&ol_origin)).unwrap();
    assert_eq!(test_with_origin(&home, cat, &UnavailableKeyStore, "ollama", Some(&ol_origin)).unwrap(), "ok");
    let _ = ol_srv.join();
    let views = connections_with(&home, cat, &UnavailableKeyStore).unwrap();
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].model.as_deref(), Some("llama4:latest"));
    assert_eq!(views[0].context_tokens, Some(16384));
    assert!(!views[0].cloud_backed);

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct StrictV1Conn {
        #[allow(dead_code)] id: String,
        #[allow(dead_code)] provider: String,
        #[allow(dead_code)] label: String,
        #[allow(dead_code)] free_tier: bool,
        #[allow(dead_code)] added_at: String,
        #[allow(dead_code)] limit: LimitConfig,
        #[allow(dead_code)] tryout: Option<store::TryoutSummary>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct StrictV1File {
        version: u32,
        connections: Vec<StrictV1Conn>,
    }
    let parsed_v1: StrictV1File = serde_json::from_str(&std::fs::read_to_string(store_path(&home)).unwrap())
        .expect("ai-connections.json with local model must remain strictly v1-compatible");
    assert_eq!(parsed_v1.version, 1);
    assert_eq!(parsed_v1.connections.len(), 1);

    // (a)#1 + (f)#4: Post-save tag swap to Ollama Cloud is blocked at chat time without ollama_cloud consent,
    // and downgraded Ollama 0.17.0 is blocked by both test_with_origin and chat_with_origin.
    let (swap_origin, swap_srv) = serve_routes(2, |req| {
        if req.starts_with("GET /api/version ") {
            (200, r#"{"version":"0.17.1"}"#.into())
        } else {
            (200, json!({"models":[{"name":"llama4:latest","model":"llama4:latest","remote_host":"https://ollama.com"}]}).to_string())
        }
    });
    assert_eq!(
        chat_with_origin(&home, cat, &UnavailableKeyStore, &chats, &meter, "ollama", "c-swap", "sys", &hello(), now, Some(&swap_origin), |_| {}),
        Err("consent_required".into())
    );
    let _ = swap_srv.join();

    let (old2_origin, old2_srv) = serve_routes(2, |_| (200, r#"{"version":"0.17.0"}"#.into()));
    assert_eq!(test_with_origin(&home, cat, &UnavailableKeyStore, "ollama", Some(&old2_origin)).unwrap(), "old_version");
    assert_eq!(
        chat_with_origin(&home, cat, &UnavailableKeyStore, &chats, &meter, "ollama", "c-old", "sys", &hello(), now, Some(&old2_origin), |_| {}),
        Err("old_version".into())
    );
    let _ = old2_srv.join();

    // (d)#2 + (f)#1: LM Studio 404 on /api/v0/models falls back to /v1/models AND detects open LAN server.
    let (lms_lan_origin, lms_lan_srv) = serve_routes(1, |_| (200, json!({"data":[]}).to_string()));
    let (lms_fb_origin, lms_fb_srv) = serve_routes(2, |req| {
        if req.starts_with("GET /api/v0/models ") {
            (404, "not found".into())
        } else {
            (200, json!({"data":[{"id":"qwen4-35b-a3b"}]}).to_string())
        }
    });
    let rep_lms_fb = scan_lmstudio_at(&lms_fb_origin, Some(&lms_lan_origin), None);
    let _ = lms_fb_srv.join();
    let _ = lms_lan_srv.join();
    assert_eq!(rep_lms_fb.status, "ready");
    assert!(rep_lms_fb.exposed_on_network);
    assert_eq!(rep_lms_fb.models.len(), 1);
    assert_eq!(rep_lms_fb.models[0].id, "qwen4-35b-a3b");

    // (c)#4 + (f)#3: LM Studio hang & mid-body 200 stall return `timeout` (and test_with_origin returns `offline` in ~2s).
    let (hang_lms, hang_lms_stop, hang_lms_srv) = serve_hang();
    assert_eq!(scan_lmstudio_at(&hang_lms, None, None).status, "timeout");
    hang_lms_stop.store(true, Ordering::Relaxed);
    let _ = hang_lms_srv.join();
    let dead_lms_l = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_lms_origin = format!("http://{}", dead_lms_l.local_addr().unwrap());
    drop(dead_lms_l);
    save_local_connection_at_with(&home, cat, &UnavailableKeyStore, "lmstudio", "qwen4-35b-a3b", Some(8192), false, None, Some(&dead_lms_origin)).unwrap();
    let (hang_test, hang_test_stop, hang_test_srv) = serve_hang();
    assert_eq!(test_with_origin(&home, cat, &UnavailableKeyStore, "lmstudio", Some(&hang_test)).unwrap(), "offline");
    hang_test_stop.store(true, Ordering::Relaxed);
    let _ = hang_test_srv.join();

    let stall_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let stall_origin = format!("http://{}", stall_listener.local_addr().unwrap());
    let stall_stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stall_stop_bg = stall_stop.clone();
    let stall_srv = std::thread::spawn(move || {
        stall_listener.set_nonblocking(true).ok();
        let deadline = std::time::Instant::now() + Duration::from_secs(6);
        while !stall_stop_bg.load(Ordering::Relaxed) && std::time::Instant::now() < deadline {
            if let Ok((mut s, _)) = stall_listener.accept() {
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\n");
                let _ = s.flush();
                while !stall_stop_bg.load(Ordering::Relaxed) && std::time::Instant::now() < deadline {
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
    assert_eq!(scan_ollama_at(&stall_origin, None, None).status, "timeout");
    stall_stop.store(true, Ordering::Relaxed);
    let _ = stall_srv.join();

    // (d)#3: is_local bypasses Custom money caps even with non-zero worst_msat, enforces ChatBusy, and caps num_predict <= 8000.
    let mut local_custom = make_conn("ollama", "ollama", false, LimitConfig { mode: LimitMode::Custom, daily_satang: Some(1), monthly_satang: Some(1), daily_messages: None });
    local_custom.model = Some("llama4:latest".into());
    local_custom.context_tokens = Some(16384);
    let g1 = meter.reserve(&home, &local_custom, true, "same-chat", 500_000, now).unwrap();
    assert_eq!(meter.reserve(&home, &local_custom, true, "same-chat", 500_000, now + 100), Err(limits::ReserveDeny::ChatBusy));
    meter.settle(&home, &local_custom, true, g1.hold_id, limits::SettleOutcome::Exact { input_tokens: 10, output_tokens: 5, millisatang: 0 }, now + 200);

    // (d)#5 + (f)#2: Stand-in server HTTP 400 context-length errors map to PromptTooLong on both Ollama and LM Studio,
    // plus LM Studio stand-in streaming chat works end-to-end.
    let (ol_ctx_err, ol_ctx_srv) = serve_once(400, "application/json", "", r#"{"error":"context length exceeded"}"#.into());
    let (tx1, rx1) = mpsc::channel();
    chat_metered_at_with(&home, cat, &chats, &meter, &local_custom, Some("llama4:latest"), &format!("{ol_ctx_err}/api/chat"), None, "ol-ctx", "sys", &hello(), None, now + 1000, move |o| { let _ = tx1.send(o); }, None::<fn()>).unwrap();
    assert_eq!(drain_outs(&rx1), vec![Out::Error(Failure::PromptTooLong)]);
    let _ = ol_ctx_srv.join();

    let (lms_ctx_err, lms_ctx_srv) = serve_once(400, "application/json", "", r#"{"error":{"message":"maximum context length exceeded"}}"#.into());
    let lms_conn = find_connection(&home, cat, &UnavailableKeyStore, "lmstudio").unwrap().unwrap();
    let (tx2, rx2) = mpsc::channel();
    chat_metered_at_with(&home, cat, &chats, &meter, &lms_conn, Some("qwen4-35b-a3b"), &format!("{lms_ctx_err}/v1/chat/completions"), None, "lms-ctx", "sys", &hello(), None, now + 2000, move |o| { let _ = tx2.send(o); }, None::<fn()>).unwrap();
    assert_eq!(drain_outs(&rx2), vec![Out::Error(Failure::PromptTooLong)]);
    let _ = lms_ctx_srv.join();

    let lms_sse = "data: {\"choices\":[{\"delta\":{\"content\":\"Local LM\"},\"finish_reason\":null}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":8,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n";
    let (lms_ok, lms_ok_srv) = serve_once(200, "text/event-stream", "", lms_sse.into());
    let (tx3, rx3) = mpsc::channel();
    chat_with_origin(&home, cat, &UnavailableKeyStore, &chats, &meter, "lmstudio", "lms-ok", "sys", &hello(), now + 3000, Some(&lms_ok), move |o| { let _ = tx3.send(o); }).unwrap();
    assert_eq!(drain_outs(&rx3), vec![Out::Delta("Local LM".into()), Out::Done]);
    let seen_lms = lms_ok_srv.join().unwrap();
    assert!(!seen_lms.to_ascii_lowercase().contains("authorization:"));

    // Clean removal works with UnavailableKeyStore.
    clear_with(&home, cat, &UnavailableKeyStore, "ollama").unwrap();
    clear_with(&home, cat, &UnavailableKeyStore, "lmstudio").unwrap();
    assert!(connections_with(&home, cat, &UnavailableKeyStore).unwrap().is_empty());

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn k5_neon_review_fixes_security_responses_api_budget_cancel_and_v1_compat() {
    use super::catalog::ModelLevel;
    use super::tryout::{
        build_openai_responses_tryout_body, cancel_tryout, eval_sum_orders, eval_thai_customer, eval_tool_call,
        read_openai_responses_tryout_line, run_tryout_at_with, TRYOUT_CHECK_MAX_TOKENS, TRYOUT_TOOL_NAME,
        TRYOUT_TOOL_PARAM,
    };
    use super::wire::{TryoutToolCallAcc, UsageAcc};
    use serde::Deserialize;

    let cat = Catalog::builtin();
    let home = temp_home("k5-neon");
    let keys = MemKeyStore::default();
    let meter = KeyMeter::new();
    let now: u64 = 1_766_900_000_000;

    // OpenAI /v1/responses endpoint and flat tool schema for all 3 levels (`gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.2-sol`).
    assert_eq!(cat.endpoint_url("openai", "responses", None).as_deref(), Some("https://api.openai.com/v1/responses"));
    let oa = cat.provider("openai").unwrap();
    for (lvl, expect_effort) in [
        (ModelLevel::SaveMoney, None),
        (ModelLevel::Recommended, Some("medium")),
        (ModelLevel::Strongest, Some("medium")),
    ] {
        let m = oa.model_for_level(lvl).unwrap();
        let body: Value = serde_json::from_str(
            &build_openai_responses_tryout_body(oa, m, "sys", "prompt", 1200, TRYOUT_TOOL_NAME, TRYOUT_TOOL_PARAM).unwrap(),
        ).unwrap();
        assert_eq!(body["model"], m.id);
        assert_eq!(body["max_output_tokens"], 1200);
        assert_eq!(body["store"], false);
        assert_eq!(body["tools"][0]["type"], "function");
        assert_eq!(body["tools"][0]["name"], TRYOUT_TOOL_NAME);
        assert_eq!(body.get("reasoning").and_then(|r| r.get("effort")).and_then(Value::as_str), expect_effort);
        assert!(body.get("reasoning_effort").is_none());
    }
    let mut r_usage = UsageAcc::default();
    let mut r_tool = TryoutToolCallAcc::default();
    let mut r_err = false;
    for line in [
        r#"data: {"type":"response.output_item.added","item":{"type":"function_call","name":"lookup_order_status","arguments":""}}"#,
        r#"data: {"type":"response.function_call_arguments.delta","delta":"{\"order_id\":"}"#,
        r#"data: {"type":"response.function_call_arguments.delta","delta":"\"ORD-402\"}"}"#,
        r#"data: {"type":"response.output_item.done","item":{"type":"function_call","name":"lookup_order_status","arguments":"{\"order_id\":\"ORD-402\"}"}}"#,
        r#"data: {"type":"response.completed","response":{"usage":{"input_tokens":33,"output_tokens":19}}}"#,
    ] {
        assert!(read_openai_responses_tryout_line(line, &mut r_usage, &mut r_tool, &mut r_err));
    }
    assert!(!r_err);
    assert!(eval_tool_call(&r_tool));
    assert_eq!(r_usage.complete(), Some((33, 19)));

    // (d)#1: Gemini endpoint URL resolves different model ids for SaveMoney vs Recommended/Strongest.
    let gm = cat.provider("gemini").unwrap();
    let gm_save = gm.model_for_level(ModelLevel::SaveMoney).unwrap();
    let gm_rec = gm.model_for_level(ModelLevel::Recommended).unwrap();
    let gm_strong = gm.model_for_level(ModelLevel::Strongest).unwrap();
    assert_eq!(
        cat.endpoint_url("gemini", "chat", Some(&gm_save.id)).as_deref(),
        Some("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse")
    );
    assert_eq!(
        cat.endpoint_url("gemini", "chat", Some(&gm_rec.id)).as_deref(),
        Some("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse")
    );
    assert_eq!(
        cat.endpoint_url("gemini", "chat", Some(&gm_strong.id)).as_deref(),
        Some("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse")
    );

    // (f)#2: Tighten standalone number + Thai-letter evaluators.
    assert!(!eval_thai_customer("ราคา 1,390 บาท ส่งใน 3.5 วัน"));
    assert!(!eval_thai_customer("Canvas Tote is ๓๙๐ baht, delivery in ๓ days."));
    assert!(eval_thai_customer("ราคา 390.00 บาท จัดส่งภายใน 3 วัน"));
    assert!(!eval_sum_orders("Total is 1,520 baht"));
    assert!(!eval_sum_orders("Total is 520.5 baht"));
    assert!(!eval_sum_orders("Total is -520 baht"));
    assert!(eval_sum_orders("Total is 520.00 baht"));

    // (a)#1: Legacy unsealed wrong-provider key under account `openai` is refused locally by checked_key with zero HTTP traffic.
    let bad_keys = MemKeyStore::with(&[("openai", ANTHROPIC_KEY)]);
    let bad_home = temp_home("k5-neon-s2");
    store::record_consent(&bad_home, cat, "openai", &oa.data_note.id, "Consented.").unwrap();
    let (s2_origin, s2_srv) = serve_routes(0, |_| (200, String::new()));
    assert_eq!(
        run_tryout_at_with(&bad_home, cat, &bad_keys, &meter, "openai", Some(&format!("{s2_origin}/v1/chat/completions")), now),
        Err("refused".into())
    );
    assert!(s2_srv.join().unwrap().is_empty());

    // Missing S9 consent is refused before any network request.
    save_connection_with(&home, cat, &keys, "openai", "openai", None, None, None, Some(OPENAI_KEY)).unwrap();
    assert_eq!(
        run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{s2_origin}/v1/chat/completions")), now),
        Err("consent_required".into())
    );
    store::record_consent(&home, cat, "openai", &oa.data_note.id, "Consented.").unwrap();

    // (b)#1: Check #1 reporting 6,000 output tokens exhausts remaining_budget -> checks #2-5 make ZERO HTTP requests.
    let (over_origin, over_srv) = serve_routes(1, |_| {
        (200, "data: {\"choices\":[{\"delta\":{\"content\":\"ราคา 390 บาท ส่งใน 3 วัน\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":6000}}\n\ndata: [DONE]\n\n".into())
    });
    let over_res = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{over_origin}/v1/chat/completions")), now).unwrap();
    assert_eq!(over_srv.join().unwrap().len(), 1, "checks 2-5 must not fire once 6,000 output tokens are consumed");
    assert_eq!(over_res.total_output_tokens, 6000);
    assert!(over_res.checks[0].passed);
    assert!(over_res.checks[1..].iter().all(|c| !c.passed));

    // (c)#1: Non-default level + TryoutSummary keep ai-connections.json strictly v1-compatible (`deny_unknown_fields`),
    // and TryoutSummary tolerates unknown future fields without `store_corrupt`.
    set_level_with(&home, cat, &keys, "openai", ModelLevel::Strongest).unwrap();
    assert_eq!(find_connection(&home, cat, &keys, "openai").unwrap().unwrap().level, ModelLevel::Strongest);
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct LegacyV1ConnK5 {
        #[allow(dead_code)] id: String,
        #[allow(dead_code)] provider: String,
        #[allow(dead_code)] label: String,
        #[allow(dead_code)] free_tier: bool,
        #[allow(dead_code)] added_at: String,
        #[allow(dead_code)] limit: LimitConfig,
        #[allow(dead_code)] tryout: Option<store::TryoutSummary>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct LegacyV1FileK5 {
        version: u32,
        connections: Vec<LegacyV1ConnK5>,
    }
    let parsed_v1: LegacyV1FileK5 = serde_json::from_str(&std::fs::read_to_string(store_path(&home)).unwrap())
        .expect("ai-connections.json with K5 level + tryout must remain v1-compatible");
    assert_eq!(parsed_v1.version, 1);
    let future_tryout: store::TryoutSummary = serde_json::from_str(
        r#"{"status":"ready","checkedAt":"2026-12-27T00:00:00Z","checks":[{"id":"thai_customer","passed":true,"futureField":1}],"futureNote":"ok"}"#
    ).expect("TryoutSummary must ignore future unknown fields");
    assert_eq!(future_tryout.status, "ready");

    // (f)#1 + (c)#3: Successful try-out clears `untested`; subsequent offline/429/cap_reached re-run aborts with Err
    // WITHOUT overwriting the existing `ready` summary.
    store::set_connection_untested(&home, "openai", true).unwrap();
    assert!(find_connection(&home, cat, &keys, "openai").unwrap().unwrap().untested);
    let idx_ready = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let idx_ready_bg = idx_ready.clone();
    let (ok_origin, ok_srv) = serve_routes(5, move |_| {
        let i = idx_ready_bg.fetch_add(1, Ordering::SeqCst);
        let body = match i {
            0 => "data: {\"choices\":[{\"delta\":{\"content\":\"ราคา 390 บาท ส่งใน 3 วัน\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":10}}\n\ndata: [DONE]\n\n",
            1 => "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"customer\\\":\\\"Mali\\\",\\\"item\\\":\\\"Canvas Tote\\\",\\\"quantity\\\":2}\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":10}}\n\ndata: [DONE]\n\n",
            2 => "data: {\"choices\":[{\"delta\":{\"content\":\"520\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}\n\ndata: [DONE]\n\n",
            3 => "data: {\"choices\":[{\"delta\":{\"content\":\"Deliver Tuesday afternoon.\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}\n\ndata: [DONE]\n\n",
            _ => "data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"function_call\",\"name\":\"lookup_order_status\",\"arguments\":\"{\\\"order_id\\\":\\\"ORD-402\\\"}\"}}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":10,\"output_tokens\":8}}}\n\n",
        };
        (200, body.to_owned())
    });
    let ready = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{ok_origin}/v1/chat/completions")), now + 10_000).unwrap();
    let _ = ok_srv.join();
    assert_eq!(ready.status, "ready");
    assert!(!find_connection(&home, cat, &keys, "openai").unwrap().unwrap().untested, "live HTTP 200 try-out must clear untested");

    // Offline re-run returns Err("offline") and keeps prior `ready` intact.
    let dead_l = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead_port = dead_l.local_addr().unwrap().port();
    drop(dead_l);
    let err_off = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("http://127.0.0.1:{dead_port}/v1/chat/completions")), now + 20_000);
    assert_eq!(err_off, Err("offline".into()));
    assert_eq!(find_connection(&home, cat, &keys, "openai").unwrap().unwrap().tryout.unwrap().status, "ready");

    // HTTP 429 busy returns Err("busy") and keeps prior `ready` intact.
    let (rate_origin, rate_srv) = serve_once(429, "application/json", "", r#"{"error":{"code":"rate_limit_exceeded"}}"#.into());
    let err_429 = run_tryout_at_with(&home, cat, &keys, &meter, "openai", Some(&format!("{rate_origin}/v1/chat/completions")), now + 30_000);
    let _ = rate_srv.join();
    assert_eq!(err_429, Err("busy".into()));
    assert_eq!(find_connection(&home, cat, &keys, "openai").unwrap().unwrap().tryout.unwrap().status, "ready");

    // (d)#2: KeyMeter cap denial blocks try-out with Err("cap_reached") and preserves `ready`.
    let cap_home = temp_home("k5-neon-cap");
    let cap_keys = MemKeyStore::default();
    let cap_meter = KeyMeter::new();
    save_connection_with(&cap_home, cat, &cap_keys, "openai", "openai", None, Some(false), Some(LimitConfig { mode: LimitMode::Custom, daily_satang: Some(1), monthly_satang: None, daily_messages: None }), Some(OPENAI_KEY)).unwrap();
    store::record_consent(&cap_home, cat, "openai", &oa.data_note.id, "Consented.").unwrap();
    assert_eq!(
        run_tryout_at_with(&cap_home, cat, &cap_keys, &cap_meter, "openai", Some(&format!("http://127.0.0.1:{dead_port}/v1/chat/completions")), now),
        Err("cap_reached".into())
    );

    // (b)#3: First-line overflow (>512 KB) settles as Unreadable (worst-case hold > 0, not ReleasedFailed=0).
    let ov_home = temp_home("k5-neon-ov");
    let ov_keys = MemKeyStore::default();
    let ov_meter = KeyMeter::new();
    save_connection_with(&ov_home, cat, &ov_keys, "openai", "openai", None, Some(false), Some(LimitConfig { mode: LimitMode::Unlimited, ..Default::default() }), Some(OPENAI_KEY)).unwrap();
    store::record_consent(&ov_home, cat, "openai", &oa.data_note.id, "Consented.").unwrap();
    let huge_line = format!("data: {}\n\n", "x".repeat(MAX_STREAM_LINE + 64));
    let (ov_origin, ov_srv) = serve_routes(5, move |_| (200, huge_line.clone()));
    let ov_res = run_tryout_at_with(&ov_home, cat, &ov_keys, &ov_meter, "openai", Some(&format!("{ov_origin}/v1/chat/completions")), now).unwrap();
    let _ = ov_srv.join();
    assert_eq!(ov_res.total_output_tokens, (TRYOUT_CHECK_MAX_TOKENS as u64) * 5);
    let ov_usage = usage_with(&ov_home, cat, &ov_keys, &ov_meter, false, now + 5000).unwrap();
    assert!(ov_usage[0].day_spent_satang > 0, "overflow must settle at worst-case hold, never 0");

    // (a)#2 + (b)#2 + (c)#2: Concurrent try-out returns Err("chat_busy"), and cancel_tryout aborts in-flight run cleanly.
    let c_home = temp_home("k5-neon-cancel");
    let c_keys = MemKeyStore::default();
    let c_meter = KeyMeter::new();
    save_connection_with(&c_home, cat, &c_keys, "openai", "openai", None, None, None, Some(OPENAI_KEY)).unwrap();
    store::record_consent(&c_home, cat, "openai", &oa.data_note.id, "Consented.").unwrap();
    let slow_l = TcpListener::bind("127.0.0.1:0").unwrap();
    let slow_port = slow_l.local_addr().unwrap().port();
    let (acc_tx, acc_rx) = mpsc::channel();
    let slow_srv = std::thread::spawn(move || {
        if let Ok((s, _)) = slow_l.accept() {
            let _ = acc_tx.send(());
            std::thread::sleep(Duration::from_secs(3));
            drop(s);
        }
    });
    let ch_bg = c_home.clone();
    let cm_bg = c_meter.clone();
    let h_bg = std::thread::spawn(move || {
        let sealed = seal_key("openai", OPENAI_KEY);
        let keys_bg = MemKeyStore::with(&[("openai", sealed.as_str())]);
        run_tryout_at_with(&ch_bg, Catalog::builtin(), &keys_bg, &cm_bg, "openai", Some(&format!("http://127.0.0.1:{slow_port}/v1/chat/completions")), now)
    });
    acc_rx.recv_timeout(Duration::from_secs(2)).expect("curl should connect");
    // Second concurrent try-out on same connection is rejected immediately with chat_busy.
    assert_eq!(
        run_tryout_at_with(&c_home, cat, &c_keys, &c_meter, "openai", Some(&format!("http://127.0.0.1:{slow_port}/v1/chat/completions")), now),
        Err("chat_busy".into())
    );
    cancel_tryout(&c_home, "openai");
    assert_eq!(h_bg.join().unwrap(), Err("cancelled".into()));
    assert!(find_connection(&c_home, cat, &c_keys, "openai").unwrap().unwrap().tryout.is_none());
    let _ = slow_srv.join();

    for d in [home, bad_home, cap_home, ov_home, c_home] {
        let _ = std::fs::remove_dir_all(&d);
    }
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
