//! The allowance's answer as it is written (item 304d; docs/decisions/304d-buddy-stream-shell.md): one request to
//! apps/api's `POST /v1/buddy/hosted/stream`, whose newline-delimited answer reaches the page piece by piece on a Tauri
//! channel, where `api_request` (api_link.rs) hands back only a whole body.
//!
//! What it reuses. The address, the token and the body are checked by `api_link`'s own checks, the request is
//! `api_link`'s own curl config on curl's standard input (so the session token is never on a command line `ps` could
//! read), curl is found and started as `api_link` starts it, with the same first flags (`CURL_BASE`), `SSLKEYLOGFILE` taken
//! out and the person's `.curlrc` skipped. Stop reaches a request through a registry of `own_key`'s kind
//! (`own_key::Chats`), a registry of its own so an id of the key's road can never stop this one.
//!
//! What it may reach. Only the allowance's stream path, exactly, on an address `api_link::checked_url` takes, as a POST
//! with a bearer token and a JSON body. Anything else is refused before curl runs.
//!
//! What the page is told. `{event:"status", status}` once the answer's head has come, then `{event:"text", text}` for each
//! piece of its body as it arrives (a refusal's body too, which the page reads whole), then one
//! `{event:"end", how}`, where `how` is one of [`End`]'s words. Never curl's own words, a header, or the token.
//!
//! Its limits ([`LIMITS`]) match the desktop's line reader (`HostedLines` in src/runtime/hosted.ts): past a line's bytes
//! or an answer's, the request is stopped and ends `limit`. A silence longer than the API's own (it ends a stalled
//! answer at 30 seconds) ends `idle`, and a request longer than any answer of the allowance's token cap ends `limit`.

use crate::api_link;
use crate::own_key::Chats;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

/// The one path this command reaches (apps/api/src/buddy-hosted.ts, `BUDDY_HOSTED_STREAM_PATH`).
pub const STREAM_PATH: &str = "/v1/buddy/hosted/stream";

/// What one streamed request may take before the shell stops it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// UTF-8 bytes in one line of the body, its newline not counted (`HOSTED_MAX_LINE_BYTES`). Past it: `limit`.
    pub line_bytes: usize,
    /// UTF-8 bytes in the whole body (`HOSTED_MAX_STREAM_BYTES`). Past it: `limit`.
    pub answer_bytes: usize,
    /// The longest wait for the next byte. Past it: `idle`.
    pub idle: Duration,
    /// The longest a request may run from its start. Past it: `limit`.
    pub total: Duration,
}

/// The app's limits. The byte limits are the desktop reader's, so the shell stops a stream exactly where the page would
/// stop reading it. The API ends an answer that has been silent for 30 seconds (`STREAM_IDLE_MS`) with a `broken` line of
/// its own, so 45 seconds of silence here means the connection itself is gone. An answer is at most 1,024 tokens
/// (`MAX_OUTPUT_TOKENS`), a few seconds' writing, so five minutes is only ever passed by a request that is stuck.
pub const LIMITS: Limits = Limits {
    line_bytes: 64 * 1024,
    answer_bytes: 6 * 256 * 1024 + 64 * 1024,
    idle: Duration::from_secs(45),
    total: Duration::from_secs(300),
};

/// curl's own last resort, a little past [`LIMITS`]' total, should this shell's clock not stop it first.
const CURL_MAX_TIME: &str = "310";
/// The most the answer's head (its status line and headers, and any `100 Continue` before them) may be. Past it: `failed`.
const MAX_HEAD: usize = 16 * 1024;
/// The most read from curl at once.
const READ_CHUNK: usize = 8 * 1024;
/// The most chunks read from curl and not yet handed on. Past it, the reading thread waits, and so curl does.
const MAX_PENDING_CHUNKS: usize = 64;

/// What the page is told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Status(u16),
    Text(String),
    End(End),
}

/// How a streamed request ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    /// The answer came to its end and curl closed cleanly. Whether it was a whole answer is the body's to say.
    Done,
    /// The person's Stop (or the page leaving) killed it.
    Stopped,
    /// It passed a line's bytes, an answer's bytes or the total time, and was stopped there.
    Limit,
    /// Nothing came for [`Limits::idle`], and it was stopped there.
    Idle,
    /// The answer had begun and the connection broke before its end.
    Broken,
    /// No answer at all: the host could not be reached.
    Offline,
    /// The request could not be made, or its answer was not one. The reason stays in the shell.
    Failed,
}

impl End {
    pub fn word(self) -> &'static str {
        match self {
            End::Done => "done",
            End::Stopped => "stopped",
            End::Limit => "limit",
            End::Idle => "idle",
            End::Broken => "broken",
            End::Offline => "offline",
            End::Failed => "failed",
        }
    }
}

impl Event {
    pub fn wire(&self) -> Value {
        match self {
            Event::Status(status) => json!({"event": "status", "status": status}),
            Event::Text(text) => json!({"event": "text", "text": text}),
            Event::End(end) => json!({"event": "end", "how": end.word()}),
        }
    }
}

/// Whether the shell makes this request: the stream path exactly (no query, no look-alike), on an address
/// `api_link::checked_url` takes, with a token of the API's shape and a JSON body within its limit.
pub fn checked(url: &str, bearer: &str, body: &str) -> Result<(), &'static str> {
    api_link::checked_url(url)?;
    if api_link::api_path(url) != STREAM_PATH {
        return Err("not the stream path");
    }
    api_link::checked_bearer(bearer)?;
    api_link::checked_body(url, "POST", body)?;
    Ok(())
}

/// The request as curl reads it: `api_link`'s own config for a POST, and an empty `Expect`, so curl sends the body at once
/// rather than waiting for a `100 Continue`.
pub fn curl_config(url: &str, bearer: &str, body: &str) -> Zeroizing<String> {
    api_link::curl_config_with(url, "POST", Some(bearer), Some(body), &[("header", "Expect:")])
}

/// curl's command line: nothing secret. `--no-buffer` hands each piece on as it comes, `--include` puts the status
/// before the body (a stream has no end to write it at), and `--suppress-connect-headers` keeps a proxy's own head out.
pub fn curl_args() -> Vec<&'static str> {
    let mut args = api_link::CURL_BASE.to_vec();
    args.extend(["--no-buffer", "--include", "--suppress-connect-headers", "--max-time", CURL_MAX_TIME, "--config", "-"]);
    args
}

/// Starts one streamed request on a thread of its own and returns its id at once, for Stop. `sink` hears a status, the
/// body's pieces, and then exactly one end. Refused with `failed` before curl runs unless [`checked`] takes the request.
pub fn start<F>(streams: &Arc<Chats>, url: &str, bearer: &str, body: &str, sink: F) -> Result<u32, String>
where
    F: FnMut(Event) + Send + 'static,
{
    start_with(streams, &api_link::curl_program(), LIMITS, url, bearer, body, sink)
}

fn start_with<F>(streams: &Arc<Chats>, program: &Path, limits: Limits, url: &str, bearer: &str, body: &str, mut sink: F) -> Result<u32, String>
where
    F: FnMut(Event) + Send + 'static,
{
    checked(url, bearer, body).map_err(|_| "failed".to_string())?;
    let config = curl_config(url, bearer, body);
    let mut child = Command::new(program)
        .args(curl_args())
        .env_remove("SSLKEYLOGFILE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "failed".to_string())?;
    // curl reads its whole config before it starts, so the config goes in and the pipe closes before any answer is read.
    let wrote = child.stdin.take().is_some_and(|mut stdin| stdin.write_all(config.as_bytes()).is_ok());
    drop(config);
    let stdout = child.stdout.take();
    let (Some(stdout), true) = (stdout, wrote) else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("failed".into());
    };
    let (id, slot) = streams.hold(child)?;
    let streams = streams.clone();
    std::thread::spawn(move || {
        let (cut, status_seen) = read(stdout, &slot, limits, &mut sink);
        let code = slot.lock().ok().and_then(|mut c| c.as_mut().and_then(|c| c.wait().ok())).and_then(|s| s.code());
        // Released only now, so Stop can reach curl for as long as it runs. Gone already means Stop took it.
        let stopped = !streams.release(id);
        sink(Event::End(settle(stopped, cut, status_seen, code)));
    });
    Ok(id)
}

/// How a request ended, from whether Stop took it, the limit that cut it, whether its status came, and curl's exit code.
/// Stop comes first: the page asked for the end, whatever else happened at the same time.
fn settle(stopped: bool, cut: Option<End>, status_seen: bool, code: Option<i32>) -> End {
    if stopped {
        return End::Stopped;
    }
    if let Some(end) = cut {
        return end;
    }
    match code {
        Some(0) if status_seen => End::Done,
        _ if status_seen => End::Broken,
        Some(code) if api_link::offline_exit(code) => End::Offline,
        _ => End::Failed,
    }
}

fn kill(slot: &Mutex<Option<Child>>) {
    if let Ok(mut child) = slot.lock() {
        if let Some(child) = child.as_mut() {
            let _ = child.kill();
        }
    }
}

/// Reads curl's output until it closes or a limit cuts it (curl is killed then). Answers the limit that cut it, if one
/// did, and whether the status came.
fn read<F: FnMut(Event)>(mut stdout: impl Read + Send + 'static, slot: &Mutex<Option<Child>>, limits: Limits, sink: &mut F) -> (Option<End>, bool) {
    let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(MAX_PENDING_CHUNKS);
    // A thread of its own reads, so this one can wait on the clock: a blocked read cannot time out by itself.
    std::thread::spawn(move || {
        let mut buf = [0u8; READ_CHUNK];
        loop {
            match stdout.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });
    let started = Instant::now();
    let mut last = started;
    let mut answer = Answer::new(limits);
    loop {
        let now = Instant::now();
        let idle_left = limits.idle.saturating_sub(now - last);
        let total_left = limits.total.saturating_sub(now - started);
        match rx.recv_timeout(idle_left.min(total_left)) {
            Ok(chunk) => {
                last = Instant::now();
                if let Some(end) = answer.push(&chunk, sink) {
                    kill(slot);
                    return (Some(end), answer.status_seen());
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                kill(slot);
                return (Some(if total_left <= idle_left { End::Limit } else { End::Idle }), answer.status_seen());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return (answer.finish(), answer.status_seen()),
        }
    }
}

/// curl's output read as it comes: the head, then the body in whole UTF-8 characters, held to [`Limits`]' bytes.
struct Answer {
    limits: Limits,
    head: Vec<u8>,
    status: Option<u16>,
    /// The start of a UTF-8 character split between two reads, held until the rest comes.
    held: Vec<u8>,
    line: usize,
    total: usize,
}

impl Answer {
    fn new(limits: Limits) -> Self {
        Self { limits, head: Vec::new(), status: None, held: Vec::new(), line: 0, total: 0 }
    }

    fn status_seen(&self) -> bool {
        self.status.is_some()
    }

    /// Takes the next chunk. An end when it must stop here.
    fn push<F: FnMut(Event)>(&mut self, chunk: &[u8], sink: &mut F) -> Option<End> {
        if self.status.is_some() {
            return self.body(chunk, sink);
        }
        self.head.extend_from_slice(chunk);
        loop {
            let Some(at) = self.head.windows(4).position(|w| w == b"\r\n\r\n") else {
                // A head of exactly MAX_HEAD bytes may still be waiting for the last bytes of its terminator (up to three
                // of the four), so only content past that allowance is too long. The `at > MAX_HEAD` check below
                // refuses a head whose content is over the limit once the terminator arrives.
                return (self.head.len() > MAX_HEAD + 3).then_some(End::Failed);
            };
            if at > MAX_HEAD {
                return Some(End::Failed);
            }
            let Some(status) = status_of(&self.head[..at]) else { return Some(End::Failed) };
            let rest = self.head.split_off(at + 4);
            // An interim answer (`100 Continue`) is followed by the real one.
            if (100..200).contains(&status) {
                self.head = rest;
                continue;
            }
            self.head = Vec::new();
            self.status = Some(status);
            sink(Event::Status(status));
            return self.body(&rest, sink);
        }
    }

    fn body<F: FnMut(Event)>(&mut self, bytes: &[u8], sink: &mut F) -> Option<End> {
        // Checked before anything of this chunk is handed on, so nothing past a limit reaches the page.
        self.total += bytes.len();
        if self.total > self.limits.answer_bytes {
            return Some(End::Limit);
        }
        for &b in bytes {
            if b == b'\n' {
                self.line = 0;
            } else {
                self.line += 1;
                if self.line > self.limits.line_bytes {
                    return Some(End::Limit);
                }
            }
        }
        self.held.extend_from_slice(bytes);
        let whole = match std::str::from_utf8(&self.held) {
            Ok(_) => self.held.len(),
            // The end of a character still to come: hand on what is whole and hold the rest.
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => return Some(End::Failed),
        };
        if whole > 0 {
            let rest = self.held.split_off(whole);
            let text = std::mem::replace(&mut self.held, rest);
            // Checked just above, so this moves the bytes without copying them.
            if let Ok(text) = String::from_utf8(text) {
                sink(Event::Text(text));
            }
        }
        None
    }

    /// curl closed its output. A character left half-written is an answer cut short.
    fn finish(&self) -> Option<End> {
        if self.status.is_some() && !self.held.is_empty() {
            return Some(End::Broken);
        }
        if self.status.is_none() && !self.head.is_empty() {
            return Some(End::Failed);
        }
        None
    }
}

/// The status of a head's first line, `HTTP/1.1 200 OK` or `HTTP/2 200`.
fn status_of(head: &[u8]) -> Option<u16> {
    let line = head.split(|&b| b == b'\r' || b == b'\n').next()?;
    let line = std::str::from_utf8(line).ok()?;
    let mut parts = line.split(' ');
    if !parts.next()?.starts_with("HTTP/") {
        return None;
    }
    let code = parts.next()?;
    if code.len() != 3 {
        return None;
    }
    code.parse().ok().filter(|c| (100..600).contains(c))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc::Receiver;

    const TOKEN: &str = "tok-stream-0000";
    const BODY: &str = r#"{"requestId":"buddy-1234567890abcdef","system":"s","messages":[{"role":"user","text":"hi"}]}"#;
    const OK_HEAD: &str = "HTTP/1.1 200 OK\r\ncontent-type: application/x-ndjson\r\nconnection: close\r\n\r\n";

    fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
        hay.windows(needle.len()).position(|w| w == needle)
    }

    /// Reads one HTTP request (its head and its `content-length` of body) and hands it back.
    fn read_request(stream: &mut TcpStream) -> String {
        stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let mut seen = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = stream.read(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            seen.extend_from_slice(&buf[..n]);
            if let Some(end) = find(&seen, b"\r\n\r\n") {
                let head = String::from_utf8_lossy(&seen[..end]).to_string();
                let length = head
                    .lines()
                    .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap()))
                    .unwrap_or(0);
                while seen.len() < end + 4 + length {
                    let n = stream.read(&mut buf).unwrap();
                    if n == 0 {
                        break;
                    }
                    seen.extend_from_slice(&buf[..n]);
                }
                break;
            }
        }
        String::from_utf8_lossy(&seen).to_string()
    }

    /// A one-request server on this computer that runs `script` on the connection after reading the request, and hands
    /// back the request it got.
    fn serve<S: FnOnce(&mut TcpStream) + Send + 'static>(script: S) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}{STREAM_PATH}", listener.local_addr().unwrap().port());
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let seen = read_request(&mut stream);
            script(&mut stream);
            seen
        });
        (url, handle)
    }

    fn run(limits: Limits, url: &str) -> (Arc<Chats>, u32, Receiver<Event>) {
        run_with(limits, url, BODY)
    }

    fn run_with(limits: Limits, url: &str, body: &str) -> (Arc<Chats>, u32, Receiver<Event>) {
        let streams = Chats::new();
        let (tx, rx) = mpsc::channel();
        let id = start_with(&streams, &api_link::curl_program(), limits, url, TOKEN, body, move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        (streams, id, rx)
    }

    /// Every event until the end, which must come within twenty seconds.
    fn until_end(rx: &Receiver<Event>) -> Vec<Event> {
        let mut seen = Vec::new();
        loop {
            let e = rx.recv_timeout(Duration::from_secs(20)).expect("an end");
            let end = matches!(e, Event::End(_));
            seen.push(e);
            if end {
                return seen;
            }
        }
    }

    fn text_of(events: &[Event]) -> String {
        events.iter().filter_map(|e| if let Event::Text(t) = e { Some(t.as_str()) } else { None }).collect()
    }

    #[test]
    fn a_piece_reaches_the_page_before_the_next_is_written_and_the_token_is_only_in_a_header() {
        let (go_on, wait) = mpsc::channel::<()>();
        let (url, server) = serve(move |s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            s.write_all(b"{\"type\":\"text\",\"text\":\"Hel\"}\n").unwrap();
            s.flush().unwrap();
            // The rest is written only once the page has the first piece: a request that buffered would never get here.
            wait.recv_timeout(Duration::from_secs(20)).unwrap();
            s.write_all(b"{\"type\":\"text\",\"text\":\"lo\"}\n{\"type\":\"end\",\"outcome\":\"done\"}\n").unwrap();
        });
        let (_streams, _id, rx) = run(LIMITS, &url);
        assert_eq!(rx.recv_timeout(Duration::from_secs(20)).unwrap(), Event::Status(200));
        let first = rx.recv_timeout(Duration::from_secs(20)).unwrap();
        assert_eq!(first, Event::Text("{\"type\":\"text\",\"text\":\"Hel\"}\n".into()));
        go_on.send(()).unwrap();
        let rest = until_end(&rx);
        assert_eq!(rest.last(), Some(&Event::End(End::Done)));
        assert_eq!(text_of(&rest), "{\"type\":\"text\",\"text\":\"lo\"}\n{\"type\":\"end\",\"outcome\":\"done\"}\n");
        let seen = server.join().unwrap();
        assert!(seen.starts_with(&format!("POST {STREAM_PATH} HTTP/1.1\r\n")), "{seen}");
        assert!(seen.contains(&format!("\r\nAuthorization: Bearer {TOKEN}\r\n")), "{seen}");
        assert!(seen.ends_with(BODY), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("expect: 100"), "{seen}");
        assert!(curl_args().iter().all(|a| !a.contains(TOKEN)));
        // The token never reaches the page: no event says it.
        assert!(rest.iter().all(|e| !e.wire().to_string().contains(TOKEN)));
    }

    #[test]
    fn a_long_conversation_goes_whole_with_every_header_before_it() {
        let (url, server) = serve(|s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            s.write_all(b"{\"type\":\"end\",\"outcome\":\"done\"}\n").unwrap();
        });
        // as long as the shell lets one be
        let mut body = String::from("{\"text\":\"");
        body.extend("สวัสดี \\\"".chars().cycle().take(100_000));
        body.push_str(&"x".repeat(256 * 1024 - body.len() - 2));
        body.push_str("\"}");
        assert_eq!(checked(&url, TOKEN, &body), Ok(()));
        let (_streams, _id, rx) = run_with(LIMITS, &url, &body);
        assert_eq!(until_end(&rx).last(), Some(&Event::End(End::Done)));
        let seen = server.join().unwrap();
        let (head, sent) = seen.split_once("\r\n\r\n").unwrap();
        assert!(head.contains(&format!("\r\nAuthorization: Bearer {TOKEN}\r\n")), "{head}");
        assert!(sent == body, "the body changed on its way: {} bytes sent, {} arrived", body.len(), sent.len());
        // a curl that asks first whether it may send a body is told not to, whatever the body's length
        assert!(curl_config(&url, TOKEN, &body).split_once("header = \"Expect:\"\n").is_some_and(|(_, after)| after.ends_with(&body)));
    }

    #[test]
    fn reaches_only_the_stream_path_with_a_token_and_a_body_and_refuses_before_running() {
        assert_eq!(checked(&format!("https://api.manut.ai{STREAM_PATH}"), TOKEN, BODY), Ok(()));
        assert_eq!(checked(&format!("http://localhost:8787{STREAM_PATH}"), TOKEN, BODY), Ok(()));
        for url in [
            "https://api.manut.ai/v1/buddy/hosted/chat",
            "https://api.manut.ai/v1/buddy/hosted/stream/",
            "https://api.manut.ai/v1/buddy/hosted/stream?x=1",
            "https://api.manut.ai/v1/buddy/hosted/streamx",
            "https://api.manut.ai/v1/schedules",
            "http://api.manut.ai/v1/buddy/hosted/stream",
            "https://user@api.manut.ai/v1/buddy/hosted/stream",
        ] {
            assert!(checked(url, TOKEN, BODY).is_err(), "{url}");
        }
        let url = format!("https://api.manut.ai{STREAM_PATH}");
        assert!(checked(&url, "", BODY).is_err());
        assert!(checked(&url, "tok\nX-Other: 1", BODY).is_err());
        assert!(checked(&url, TOKEN, "{\"a\":\"\u{1}\"}").is_err());
        assert!(checked(&url, TOKEN, &"x".repeat(256 * 1024 + 1)).is_err());
        #[cfg(unix)]
        {
            // The stand-in is a shell script, which only a Unix launches, so the whole block is Unix's; the validation above runs
            // everywhere. It drains its stdin first: the parent writes the config to that pipe, and a child that exited before
            // the write would give the parent a broken pipe and fail the control for a reason that has nothing to do with it
            // (CodeRabbit on #1036).
            // Refused with the plain word and no process. The stand-in program leaves a marker file when it runs, so a refusal
            // that came after a launch would show; a missing program fails the same way before or after the check.
            let dir = std::env::temp_dir().join(format!("manut-api-stream-spawn-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let marker = dir.join("ran");
            let program = dir.join("fake-curl");
            std::fs::write(&program, format!("#!/bin/sh\ncat >/dev/null\ntouch '{}'\n", marker.display())).unwrap();
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700)).unwrap();
            let streams = Chats::new();
            let refused = start_with(&streams, &program, LIMITS, "https://api.manut.ai/v1/schedules", TOKEN, BODY, |_| {});
            assert_eq!(refused, Err("failed".into()));
            assert!(!marker.exists(), "the program ran for a refused request");
            // The control: the same stand-in, given a request that passes the check, does run, so the marker can show a launch.
            let (done, ended) = mpsc::channel();
            let ok_url = format!("https://api.manut.ai{STREAM_PATH}");
            let started = start_with(&streams, &program, LIMITS, &ok_url, TOKEN, BODY, move |e| {
                if matches!(e, Event::End(_)) {
                    let _ = done.send(());
                }
            });
            assert!(started.is_ok());
            ended.recv_timeout(Duration::from_secs(20)).expect("an end");
            assert!(marker.exists(), "the stand-in never ran, so the marker proves nothing");
            let _ = std::fs::remove_dir_all(&dir);
            // Nothing was held, so there is nothing to let go of.
            assert!(!streams.release(1));
        }
    }

    #[test]
    fn stop_kills_curl_ends_stopped_once_and_a_second_stop_does_nothing() {
        let (release, hold) = mpsc::channel::<()>();
        let (url, _server) = serve(move |s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            s.write_all(b"{\"type\":\"text\",\"text\":\"one\"}\n").unwrap();
            s.flush().unwrap();
            // Holds the connection open: only Stop ends this request.
            let _ = hold.recv_timeout(Duration::from_secs(30));
        });
        let (streams, id, rx) = run(LIMITS, &url);
        assert_eq!(rx.recv_timeout(Duration::from_secs(20)).unwrap(), Event::Status(200));
        assert!(matches!(rx.recv_timeout(Duration::from_secs(20)).unwrap(), Event::Text(_)));
        streams.stop(id);
        assert_eq!(rx.recv_timeout(Duration::from_secs(20)).unwrap(), Event::End(End::Stopped));
        streams.stop(id);
        // Nothing after the end: the thread has let go of the sink.
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        drop(release);
    }

    #[test]
    fn stop_all_ends_every_stream_as_stopped() {
        let (release, hold) = mpsc::channel::<()>();
        let (url, _server) = serve(move |s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            s.write_all(b"{\"type\":\"text\",\"text\":\"one\"}\n").unwrap();
            s.flush().unwrap();
            let _ = hold.recv_timeout(Duration::from_secs(30));
        });
        let (streams, _id, rx) = run(LIMITS, &url);
        assert_eq!(rx.recv_timeout(Duration::from_secs(20)).unwrap(), Event::Status(200));
        streams.stop_all();
        assert_eq!(until_end(&rx).last(), Some(&Event::End(End::Stopped)));
        drop(release);
    }

    /// A body of `lines` lines, each of `len` bytes and a newline.
    fn answer_of(len: usize, lines: usize) -> Vec<u8> {
        let mut body = Vec::new();
        for _ in 0..lines {
            body.extend(std::iter::repeat_n(b'a', len));
            body.push(b'\n');
        }
        body
    }

    fn served(body: Vec<u8>, limits: Limits) -> Vec<Event> {
        let (url, _server) = serve(move |s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            let _ = s.write_all(&body);
        });
        let (_streams, _id, rx) = run(limits, &url);
        until_end(&rx)
    }

    #[test]
    fn a_line_at_the_limit_passes_and_one_byte_more_is_stopped_at_the_limit() {
        let at = served(answer_of(LIMITS.line_bytes, 1), LIMITS);
        assert_eq!(at.last(), Some(&Event::End(End::Done)));
        assert_eq!(text_of(&at).len(), LIMITS.line_bytes + 1);
        let over = served(answer_of(LIMITS.line_bytes + 1, 1), LIMITS);
        assert_eq!(over.last(), Some(&Event::End(End::Limit)));
        // Nothing of the line past the limit reached the page.
        assert!(text_of(&over).len() <= LIMITS.line_bytes);
    }

    #[test]
    fn an_answer_at_the_limit_passes_and_one_byte_more_is_stopped_at_the_limit() {
        // 24 lines of 63 KiB and their newlines, topped up to the limit exactly with empty lines.
        let mut body = answer_of(63 * 1024, 24);
        body.extend(std::iter::repeat_n(b'\n', LIMITS.answer_bytes - body.len()));
        assert_eq!(body.len(), LIMITS.answer_bytes);
        let at = served(body.clone(), LIMITS);
        assert_eq!(at.last(), Some(&Event::End(End::Done)));
        assert_eq!(text_of(&at).len(), LIMITS.answer_bytes);
        body.push(b'\n');
        let over = served(body, LIMITS);
        assert_eq!(over.last(), Some(&Event::End(End::Limit)));
        assert!(text_of(&over).len() <= LIMITS.answer_bytes);
    }

    #[test]
    fn a_silence_past_the_idle_limit_ends_idle_and_one_within_it_does_not() {
        let quick = Limits { idle: Duration::from_millis(600), ..LIMITS };
        let (release, hold) = mpsc::channel::<()>();
        let (url, _server) = serve(move |s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            s.write_all(b"{\"type\":\"text\",\"text\":\"x\"}\n").unwrap();
            let _ = hold.recv_timeout(Duration::from_secs(30));
        });
        let (_streams, _id, rx) = run(quick, &url);
        assert_eq!(until_end(&rx).last(), Some(&Event::End(End::Idle)));
        drop(release);
        // Pieces 150 ms apart never let the idle clock run out.
        let (url, _server) = serve(|s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            for _ in 0..6 {
                s.write_all(b"{\"type\":\"text\",\"text\":\"x\"}\n").unwrap();
                s.flush().unwrap();
                std::thread::sleep(Duration::from_millis(150));
            }
        });
        let (_streams, _id, rx) = run(quick, &url);
        assert_eq!(until_end(&rx).last(), Some(&Event::End(End::Done)));
    }

    #[test]
    fn a_request_past_the_total_time_ends_at_the_limit_however_often_it_writes() {
        let short = Limits { total: Duration::from_millis(700), idle: Duration::from_secs(10), ..LIMITS };
        let (url, _server) = serve(|s| {
            s.write_all(OK_HEAD.as_bytes()).unwrap();
            for _ in 0..100 {
                if s.write_all(b"{\"type\":\"text\",\"text\":\"x\"}\n").is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        });
        let (_streams, _id, rx) = run(short, &url);
        assert_eq!(until_end(&rx).last(), Some(&Event::End(End::Limit)));
    }

    #[test]
    fn a_refusal_after_a_continue_comes_with_its_own_status_and_body() {
        let (url, _server) = serve(|s| {
            let body = r#"{"error":"already_sent"}"#;
            let reply = format!(
                "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 409 Conflict\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            s.write_all(reply.as_bytes()).unwrap();
        });
        let (_streams, _id, rx) = run(LIMITS, &url);
        let events = until_end(&rx);
        assert_eq!(events.first(), Some(&Event::Status(409)));
        assert_eq!(text_of(&events), r#"{"error":"already_sent"}"#);
        assert_eq!(events.last(), Some(&Event::End(End::Done)));
    }

    #[test]
    fn a_connection_that_breaks_part_way_ends_broken_and_nothing_listening_is_offline() {
        let (url, _server) = serve(|s| {
            s.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 1000\r\nconnection: close\r\n\r\n{\"type\":\"text\",\"text\":\"x\"}\n").unwrap();
            // Closed with most of the promised body unsent.
        });
        let (_streams, _id, rx) = run(LIMITS, &url);
        let events = until_end(&rx);
        assert_eq!(events.first(), Some(&Event::Status(200)));
        assert_eq!(events.last(), Some(&Event::End(End::Broken)));
        let free = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = free.local_addr().unwrap().port();
        drop(free);
        let (_streams, _id, rx) = run(LIMITS, &format!("http://127.0.0.1:{port}{STREAM_PATH}"));
        assert_eq!(until_end(&rx), vec![Event::End(End::Offline)]);
    }

    #[test]
    fn a_character_split_between_reads_is_handed_on_whole_and_bytes_that_are_not_text_fail() {
        let mut answer = Answer::new(LIMITS);
        let mut seen = Vec::new();
        let mut sink = |e: Event| seen.push(e);
        let whole = format!("{OK_HEAD}สวัสดี 👋\n");
        // Every byte on its own, so each character is split at every point it can be.
        for b in whole.as_bytes() {
            assert_eq!(answer.push(std::slice::from_ref(b), &mut sink), None);
        }
        assert_eq!(answer.finish(), None);
        assert_eq!(seen.first(), Some(&Event::Status(200)));
        assert_eq!(text_of(&seen), "สวัสดี 👋\n");
        assert!(seen.iter().all(|e| !matches!(e, Event::Text(t) if t.is_empty())));
        let mut answer = Answer::new(LIMITS);
        assert_eq!(answer.push(OK_HEAD.as_bytes(), &mut |_| {}), None);
        assert_eq!(answer.push(&[0xff, b'a'], &mut |_| {}), Some(End::Failed));
        // Half a character left when curl closes is an answer cut short.
        let mut answer = Answer::new(LIMITS);
        assert_eq!(answer.push(&[OK_HEAD.as_bytes(), &[0xe0, 0xb8]].concat(), &mut |_| {}), None);
        assert_eq!(answer.finish(), Some(End::Broken));
    }

    #[test]
    fn a_head_at_its_limit_is_read_and_one_past_it_or_not_a_status_fails() {
        let filler = |n: usize| format!("HTTP/1.1 200 OK\r\nx: {}", "a".repeat(n));
        let at = filler(MAX_HEAD - "HTTP/1.1 200 OK\r\nx: ".len());
        assert_eq!(at.len(), MAX_HEAD);
        let mut answer = Answer::new(LIMITS);
        assert_eq!(answer.push(format!("{at}\r\n\r\n").as_bytes(), &mut |_| {}), None);
        assert!(answer.status_seen());
        // The terminator split across reads, at every point, still reads a head that is exactly at the limit.
        for cut in 1..4 {
            let whole = format!("{at}\r\n\r\n");
            let (first, second) = whole.as_bytes().split_at(MAX_HEAD + cut);
            let mut answer = Answer::new(LIMITS);
            assert_eq!(answer.push(first, &mut |_| {}), None, "cut {cut}");
            assert!(!answer.status_seen(), "cut {cut}");
            assert_eq!(answer.push(second, &mut |_| {}), None, "cut {cut}");
            assert!(answer.status_seen(), "cut {cut}");
        }
        // One byte of content past the limit fails even with a terminator prefix, and without any terminator.
        let mut answer = Answer::new(LIMITS);
        assert_eq!(answer.push(format!("{at}a\r\n\r").as_bytes(), &mut |_| {}), Some(End::Failed));
        let mut answer = Answer::new(LIMITS);
        assert_eq!(answer.push(format!("{at}a\r\n\r\n").as_bytes(), &mut |_| {}), Some(End::Failed));
        let mut answer = Answer::new(LIMITS);
        assert_eq!(answer.push(filler(MAX_HEAD).as_bytes(), &mut |_| {}), Some(End::Failed));
        for head in ["SMTP 200 OK", "HTTP/1.1 2000 OK", "HTTP/1.1 abc", "HTTP/1.1 700 Odd"] {
            let mut answer = Answer::new(LIMITS);
            assert_eq!(answer.push(format!("{head}\r\n\r\n").as_bytes(), &mut |_| {}), Some(End::Failed), "{head}");
        }
        assert_eq!(status_of(b"HTTP/2 200 \r\nx: y"), Some(200));
    }

    #[test]
    fn settles_stop_first_then_a_limit_then_what_curl_said() {
        assert_eq!(settle(true, Some(End::Limit), true, Some(0)), End::Stopped);
        assert_eq!(settle(false, Some(End::Limit), true, None), End::Limit);
        assert_eq!(settle(false, None, true, Some(0)), End::Done);
        assert_eq!(settle(false, None, true, Some(18)), End::Broken);
        assert_eq!(settle(false, None, false, Some(7)), End::Offline);
        assert_eq!(settle(false, None, false, Some(0)), End::Failed);
        assert_eq!(settle(false, None, false, Some(2)), End::Failed);
    }
}
