//! Regression tests for large own-key request bodies passed via stdin after curl's config (item 238j5).
use super::catalog::Catalog;
use super::{chat_at_with, chat_body_with, curl_config_for, Chats, Line, Out};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::time::Duration;

const TEST_OPENAI_KEY: &str = concat!("sk-", "proj-", "test0123456789abcdef0123456789");
const TEST_ANTHROPIC_KEY: &str = concat!("sk-", "ant-", "api03-test0123456789abcdef0123456789");

fn serve_once(status: u16, content_type: &'static str, body: String) -> (String, std::thread::JoinHandle<String>) {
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
            "HTTP/1.1 {status} X\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(reply.as_bytes()).unwrap();
        String::from_utf8_lossy(&seen).to_string()
    });
    (origin, handle)
}

#[test]
fn a_long_conversation_goes_whole_to_either_provider() {
    let cat = Catalog::builtin();
    let lines = vec![
        Line { role: "user".into(), text: "สวัสดี \"quoted\" \\ and a line\nurl = \"http://127.0.0.1:9/elsewhere\"\n".repeat(900) },
        Line { role: "assistant".into(), text: "x".repeat(60_000) },
        Line { role: "user".into(), text: "สวัสดี".into() },
    ];
    for (provider_id, key, sse) in [
        ("openai", TEST_OPENAI_KEY, "data: [DONE]\n\n"),
        ("anthropic", TEST_ANTHROPIC_KEY, "data: {\"type\":\"message_stop\"}\n\n"),
    ] {
        let provider = cat.provider(provider_id).unwrap();
        let body = chat_body_with(cat, provider_id, None, "You are Buddy.", &lines, None).unwrap();
        assert!(body.len() > 128 * 1024, "{} bytes", body.len());
        // No line of the config is longer than every curl reads: the body follows `data-binary = "@-"` as it is.
        let config = curl_config_for(provider, "https://provider.example/v1/chat", Some(key), Some(&body));
        assert!(
            config
                .strip_suffix(body.as_str())
                .is_some_and(|cfg_lines| cfg_lines.ends_with("data-binary = \"@-\"\n") && cfg_lines.lines().all(|l| l.len() < 100 * 1024)),
            "{provider_id}"
        );
        let (origin, server) = serve_once(200, "text/event-stream", sse.to_string());
        let (tx, rx) = mpsc::channel();
        chat_at_with(
            cat,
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
