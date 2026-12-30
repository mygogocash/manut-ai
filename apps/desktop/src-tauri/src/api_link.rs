//! What the connected runtime needs from the shell (src/runtime/http/shell.ts): one HTTP request to apps/api, and one
//! keychain item that holds the session.
//!
//! Requests. The webview's own fetch is held to CORS, and the API's session routes answer none on purpose
//! (docs/pilot-api.md), so the page asks the shell. The shell runs the system's `curl`, as it reaches GitHub through
//! `gh`, which adds no HTTP library to the app. The request reaches curl on its standard input as a config file
//! (`--config -`), so the bearer token and the body are never on a command line another program could read; `-q`
//! keeps the person's own `.curlrc` out of it, and `SSLKEYLOGFILE` is taken out of curl's environment so no TLS key is
//! written anywhere. Whatever the page asks, only an https origin, or plain http on this computer (where
//! `wrangler dev` serves the API), and only paths under `/v1/` are reached, a PUT only to the shop's consent
//! (`PUT_PATHS`), and redirects are never followed. curl is
//! run by its full system path where there is one, so a `curl` earlier on PATH never sees a token.
//!
//! The keychain. One generic password item (service `xyz.manut.desktop.api`, account `session`) that these three
//! commands read, replace and delete. The page names no item, so it can reach no other. The item is made by this app,
//! so macOS lets this app read it without asking and asks the person before any other program reads it. macOS only
//! for now: elsewhere the commands answer `unavailable` and Connected cannot sign in. One more item sits beside it,
//! account `outpost`: this Mac's outpost and its credential (outpost/item.rs). The shell alone reads that one, and no
//! command hands it to the page. A third, account `shop-cache-key`, holds the key the kept read of the shop is sealed
//! with (shop_cache_key.rs); the page is handed that one, as it is the session, since it seals and opens the file.
//!
//! An answer that holds a secret (an outpost redeeming a sign-in's password) is read with `request_sealed`, into a
//! buffer sized up front and wiped when it is dropped.
//!
//! The page only ever learns `unsent`, `offline` or `failed` (or `unavailable` for the keychain), never curl's own words,
//! which could carry an address.

use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use zeroize::Zeroizing;

// Only the macOS keychain uses these so far; on other systems they wait for its counterpart.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const KEYCHAIN_SERVICE: &str = "xyz.manut.desktop.api";
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const KEYCHAIN_ACCOUNT: &str = "session";

/// The API itself refuses a larger body, so nothing larger is sent.
const MAX_BODY: usize = 256 * 1024;
/// Two routes take more, and only they are given the room, so no other route's limit moves. A member's face (apps/api
/// `MAX_FACE_BODY_BYTES` plus the 1 KiB its route adds) is a picture of at most 320 KiB decoded, base64-encoded in the JSON, which is about
/// 427 KiB.
const MAX_FACE_BODY: usize = (320 * 1024usize).div_ceil(3) * 4 + 256 + 1024;
const FACE_PATH: &str = "/v1/team/face";
/// The other is a message to Manut, which may carry a picture or a PDF (item 238j5; apps/api `MESSAGE_BODY_BYTES`): 3 MiB of a file, which is
/// 4 MiB as base64, and 192 KiB for the words around it.
const MAX_MESSAGE_BODY: usize = 4 * 1024 * 1024 + 192 * 1024;
const MESSAGE_PATH: &str = "/v1/chat/messages";
/// The largest answer read back. The tenant export is the largest one the runtime reads.
const MAX_ANSWER: usize = 16 * 1024 * 1024;
/// A session is a few hundred bytes; anything far larger is not one.
const MAX_SESSION: usize = 16 * 1024;
const MAX_BEARER: usize = 8 * 1024;
const MAX_URL: usize = 2048;
/// What curl writes after the body (its `--write-out`), so the status can be told apart from the body.
const STATUS_MARK: &str = "\n__manut_status__:";

/// One answer from the API, whatever its status: the page reads a 401 or a 503 as it reads a 200.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ApiAnswer {
    pub status: u16,
    pub body: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkError {
    /// The host was never reached: no network, no such host, nothing listening, no secure connection. curl writes the
    /// request only once it is connected, so nothing of it left this computer (item 383c3b).
    Unsent,
    /// No answer came back, and the request may have arrived: too slow, or the connection ended first.
    Offline,
    /// The request was refused before it ran, or curl failed some other way. The reason stays in the shell.
    Failed(&'static str),
}

impl LinkError {
    /// What the page is told.
    pub fn wire(self) -> String {
        match self {
            LinkError::Unsent => "unsent".into(),
            LinkError::Offline => "offline".into(),
            LinkError::Failed(_) => "failed".into(),
        }
    }
}

/// Plain http is allowed only to these: this computer.
const LOOPBACK: [&str; 3] = ["localhost", "127.0.0.1", "[::1]"];

/// An address the shell will reach for the page: `https://host[:port]/v1/...`, or plain http to this computer. No
/// user name before the host, no fragment, no `..` or `//` in the path, and nothing a curl config string would have
/// to escape.
pub fn checked_url(url: &str) -> Result<(), &'static str> {
    if url.len() > MAX_URL {
        return Err("address too long");
    }
    let (scheme, rest) = if let Some(rest) = url.strip_prefix("https://") {
        ("https", rest)
    } else if let Some(rest) = url.strip_prefix("http://") {
        ("http", rest)
    } else {
        return Err("not http or https");
    };
    let slash = rest.find('/').ok_or("no path")?;
    let (authority, path) = rest.split_at(slash);
    if authority.is_empty() || !authority.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']')) {
        return Err("not a host");
    }
    let host = if authority.starts_with('[') {
        let end = authority.find(']').ok_or("not a host")?;
        let (host, port) = authority.split_at(end + 1);
        checked_port(port)?;
        host
    } else {
        match authority.split_once(':') {
            Some((host, _)) => {
                checked_port(&authority[host.len()..])?;
                host
            }
            None => authority,
        }
    };
    if host.is_empty() || host.starts_with('.') || host.starts_with('-') {
        return Err("not a host");
    }
    if scheme == "http" && !LOOPBACK.contains(&host.to_ascii_lowercase().as_str()) {
        return Err("plain http off this computer");
    }
    // An encoded dot (`%2e`) is refused too: a server's URL parser reads `%2e%2e` as `..`, which would step outside
    // `/v1/`, and no API path the runtime asks for has one.
    if !path.starts_with("/v1/") || path.contains("..") || path.contains("//") || path.to_ascii_lowercase().contains("%2e") {
        return Err("not an API path");
    }
    if !path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.' | '~' | '%' | '?' | '=' | '&' | ':')) {
        return Err("not an API path");
    }
    Ok(())
}

/// `""` (no port) or `:` and a port from 1 to 65535.
fn checked_port(port: &str) -> Result<(), &'static str> {
    if port.is_empty() {
        return Ok(());
    }
    let digits = port.strip_prefix(':').ok_or("not a port")?;
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return Err("not a port");
    }
    match digits.parse::<u16>() {
        Ok(p) if p > 0 => Ok(()),
        _ => Err("not a port"),
    }
}

/// A bearer token as the API mints them: base64url or hex, nothing a header or a config string would have to escape. An MCP
/// address's bearer token (`mcp_servers.rs`) is held to the same shape: it is the same `Authorization: Bearer` header.
pub(crate) fn checked_bearer(token: &str) -> Result<(), &'static str> {
    if token.is_empty() || token.len() > MAX_BEARER {
        return Err("not a token");
    }
    if !token.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | '~' | '+' | '/' | '=')) {
        return Err("not a token");
    }
    Ok(())
}

/// A JSON body: within the API's own limit, and no control characters but line breaks and tabs (JSON writes the
/// others escaped, so one here means the page sent something that is not what it says).
pub(crate) fn checked_body(url: &str, method: &str, body: &str) -> Result<(), &'static str> {
    let limit = match (method, api_path(url)) {
        ("POST", FACE_PATH) => MAX_FACE_BODY,
        ("POST", MESSAGE_PATH) => MAX_MESSAGE_BODY,
        _ => MAX_BODY,
    };
    if body.len() > limit {
        return Err("body too large");
    }
    if body.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')) {
        return Err("control character in body");
    }
    Ok(())
}

/// `value` as a curl config string's inside: `\`, `"` and the line breaks escaped, as curl's config parser reads them.
fn escape_into(out: &mut String, value: &str) {
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
}

pub(crate) fn config_line(out: &mut String, key: &str, value: &str) {
    out.push_str(key);
    out.push_str(" = \"");
    escape_into(out, value);
    out.push_str("\"\n");
}

/// The longest body written as a line of the config. Each character may be written as two, so its line stays under the 100 KiB that some
/// curls take of one (`config_body`).
const MAX_LINE_BODY: usize = 32 * 1024;
/// The last line of a config whose body follows it: curl reads what is left of its standard input as the body.
const BODY_FOLLOWS: &str = "data-binary = \"@-\"\n";

/// Capacity needed by [`config_body`] for `body`: verbatim (`body.len() + 32`) when streamed after `data-binary = "@-"`,
/// or worst-case 2x escaping when written inline as `data-raw`.
pub(crate) fn config_body_room(body: &str) -> usize {
    if body.len() > MAX_LINE_BODY {
        body.len() + 32
    } else {
        body.len() * 2 + 32
    }
}

/// Ends a config with the request's body. Nothing may be written to `config` after it.
///
/// Some versions of curl take at most 100 KiB of one config line (7.77.0 to 8.1.2, of those whose source was read). At a longer one the older
/// of them stop reading and make the request without its body, and the newer make none. So a long body is no line of the config but follows it
/// on the same standard input, where curl reads it as it is, to the end: no part of it is read as the config.
pub(crate) fn config_body(config: &mut String, body: &str) {
    if body.len() > MAX_LINE_BODY {
        config.push_str(BODY_FOLLOWS);
        config.push_str(body);
    } else {
        // data-raw, not data: a body that starts with `@` is sent as written, never read from a file.
        config_line(config, "data-raw", body);
    }
}

/// The User-Agent the shell sends, so the API can tell the app's sessions from any other client's.
const APP_USER_AGENT: &str = "ManutAI-App";

/// The request as the config curl reads from its standard input. It holds the token, so it is wiped when dropped, and
/// it is sized up front so no copy of it is left behind by a reallocation.
pub fn curl_config(url: &str, method: &str, bearer: Option<&str>, body: Option<&str>) -> Zeroizing<String> {
    curl_config_with(url, method, bearer, body, &[])
}

/// `curl_config` with one more line or so of its own, as a key and its value: they go before the body, which ends the config.
pub(crate) fn curl_config_with(url: &str, method: &str, bearer: Option<&str>, body: Option<&str>, more: &[(&str, &str)]) -> Zeroizing<String> {
    // 320: the fixed lines come to under 200 bytes; `more`, `url`, `bearer` and `body` are sized up front so `Zeroizing<String>`
    // never reallocates after writing the bearer token.
    let more_room: usize = more.iter().map(|(k, v)| k.len() + v.len() * 2 + 8).sum();
    let room = 320 + url.len() * 2 + bearer.map_or(0, |t| t.len() * 2) + more_room + body.map_or(0, config_body_room);
    let mut config = Zeroizing::new(String::with_capacity(room));
    config_line(&mut config, "url", url);
    if method != "GET" {
        config_line(&mut config, "request", method);
    }
    config_line(&mut config, "header", "Accept: application/json");
    // Curl would otherwise send `curl/VERSION`, which the API lists on the owner's Security page as "Another device"; the API
    // reads this name as the app (`deviceKindOf` in apps/api/src/people.ts).
    config_line(&mut config, "user-agent", APP_USER_AGENT);
    if let Some(token) = bearer {
        config.push_str("header = \"Authorization: Bearer ");
        escape_into(&mut config, token);
        config.push_str("\"\n");
    }
    for (key, value) in more {
        config_line(&mut config, key, value);
    }
    if let Some(body) = body {
        config_line(&mut config, "header", "Content-Type: application/json");
        config_body(&mut config, body);
    }
    config
}

/// The start of every command line the shell runs curl with for the API: nothing secret. `-q` must come first to skip
/// `.curlrc`. The streamed request (api_stream.rs) starts with these too, so the two cannot drift apart.
pub(crate) const CURL_BASE: [&str; 8] = ["-q", "--silent", "--show-error", "--globoff", "--proto", "=http,https", "--connect-timeout", "10"];

/// curl's command line: nothing secret, the same for every request. The 30 seconds are for a request and its answer, unless the config says
/// another time (`time_to_send`): curl reads the config last, and the last limit it is given holds.
pub fn curl_args() -> Vec<&'static str> {
    let mut args = CURL_BASE.to_vec();
    args.extend(["--max-time", "30", "--write-out", "\\n__manut_status__:%{http_code}", "--config", "-"]);
    args
}

/// How many bytes of a large body are given a second of their own: half a megabit a second, a slow line's upload.
const BYTES_A_SECOND: usize = 64 * 1024;

/// The seconds curl may take over a request with a body of `len` bytes, or none for the 30 it always has. A body no larger than every route
/// takes gets those. A larger one, a picture's, gets the time it takes to go up beside them, so a slow line does not spend the answer's.
fn time_to_send(len: usize) -> Option<usize> {
    (len > MAX_BODY).then(|| 30 + len.div_ceil(BYTES_A_SECOND))
}

/// The config of a request the page asked for: `curl_config`, with the time a large body needs.
fn request_config(url: &str, method: &str, bearer: Option<&str>, body: Option<&str>) -> Zeroizing<String> {
    match body.and_then(|b| time_to_send(b.len())) {
        Some(seconds) => curl_config_with(url, method, bearer, body, &[("max-time", &seconds.to_string())]),
        None => curl_config(url, method, bearer, body),
    }
}

/// The system's own curl, by full path where the system keeps one.
pub(crate) fn curl_program() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\Windows"));
        let system = root.join("System32").join("curl.exe");
        if system.is_file() {
            return system;
        }
    }
    #[cfg(not(target_os = "windows"))]
    for candidate in ["/usr/bin/curl", "/bin/curl"] {
        if Path::new(candidate).is_file() {
            return PathBuf::from(candidate);
        }
    }
    PathBuf::from("curl")
}

/// The only paths the page may send a PUT to: the shop's consent to cloud work and its answer style, which its owner gives and withdraws in
/// Settings and which the API takes only as a PUT (docs/pilot-api.md, "What an owner session reaches"). Every other
/// request the page makes is a GET, a POST or a DELETE, so a PUT anywhere else is refused as any other method is: the
/// page gains these two routes and nothing more.
const PUT_PATHS: [&str; 2] = ["/v1/consent/cloud", "/v1/answers/style"];

/// The path of an address `checked_url` passed, with its query: everything from the first `/` after the host.
pub(crate) fn api_path(url: &str) -> &str {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")).unwrap_or(url);
    rest.find('/').map_or("", |slash| &rest[slash..])
}

/// Whether the shell makes a request with `method` to `url` for the page. A PUT is made only to a path of `PUT_PATHS`,
/// written exactly, so one with a query or a trailing slash is refused too.
fn checked_method(url: &str, method: &str) -> Result<(), &'static str> {
    match method {
        "GET" | "POST" | "DELETE" => Ok(()),
        "PUT" if PUT_PATHS.contains(&api_path(url)) => Ok(()),
        _ => Err("method"),
    }
}

/// One request to the API for the page. Refused before anything runs unless the address, method, token and body
/// all pass the checks above.
pub fn request(url: &str, method: &str, bearer: Option<&str>, body: Option<&str>) -> Result<ApiAnswer, LinkError> {
    checked_url(url).map_err(LinkError::Failed)?;
    checked_method(url, method).map_err(LinkError::Failed)?;
    if let Some(token) = bearer {
        checked_bearer(token).map_err(LinkError::Failed)?;
    }
    if let Some(body) = body {
        checked_body(url, method, body).map_err(LinkError::Failed)?;
    }
    run_curl(&curl_program(), &request_config(url, method, bearer, body))
}

/// The largest answer `fetch_link` reads: a bundle of skills is at most 128 KiB as stored (apps/api/src/artifact-store.ts), and
/// served as JSON with its title, so four times that leaves room for escaping and refuses anything that is not one.
const MAX_LINK_ANSWER: usize = 512 * 1024;

/// A skill link's JSON address (skill_links.rs): `https://host[:port]/a/<shop>.<secret>.json`, or plain http to this computer,
/// with nothing else in the path, no query and no fragment. The host is checked against the artifact origin before this.
pub fn checked_link_url(url: &str) -> Result<(), &'static str> {
    if url.len() > MAX_URL {
        return Err("address too long");
    }
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")).ok_or("not http or https")?;
    let slash = rest.find('/').ok_or("no path")?;
    let (authority, path) = rest.split_at(slash);
    // The same host rules as an API address: reuse them on a stand-in path.
    let scheme = if url.starts_with("https://") { "https" } else { "http" };
    checked_url(&format!("{scheme}://{authority}/v1/x"))?;
    let key = path.strip_prefix("/a/").and_then(|k| k.strip_suffix(".json")).ok_or("not a link")?;
    let (shop, secret) = key.split_once('.').ok_or("not a link")?;
    let b64 = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !b64(shop, 43) || !b64(secret, 32) {
        return Err("not a link");
    }
    Ok(())
}

/// One GET of a skill link's JSON from the artifact host: no token, no cookie, no body, redirects never followed, at most
/// `MAX_LINK_ANSWER` read. Refused before anything runs unless `checked_link_url` takes the address.
pub fn fetch_link(url: &str) -> Result<ApiAnswer, LinkError> {
    checked_link_url(url).map_err(LinkError::Failed)?;
    let config = curl_config(url, "GET", None, None);
    let mut out = Vec::new();
    match curl_into(&curl_program(), &config, &mut out, MAX_LINK_ANSWER)? {
        Some(0) => parse_answer(out),
        code => Err(ended(code)),
    }
}

/// The largest answer `request_sealed` reads. A redeem's answer is a few hundred bytes: a username and a password of
/// at most 1,024 characters, and five origins. An outpost's steps are read this way too (outpost/api.rs), and one ask
/// hands out at most five, each write at most 12 KB as JSON, some 62 KB in all: twice that leaves room.
const MAX_SEALED_ANSWER: usize = 128 * 1024;

/// One request whose answer holds a secret, such as an outpost redeeming a sign-in (outpost/api.rs). The same checks
/// and the same curl as `request`, but the answer is read into a buffer sized up front, so no reallocation leaves a
/// copy of it behind, and it comes back in a buffer that is wiped when it is dropped. Only the status and the body
/// come back, as from `request`.
pub fn request_sealed(url: &str, method: &str, bearer: Option<&str>, body: Option<&str>) -> Result<(u16, Zeroizing<String>), LinkError> {
    checked_url(url).map_err(LinkError::Failed)?;
    if !matches!(method, "GET" | "POST" | "DELETE") {
        return Err(LinkError::Failed("method"));
    }
    if let Some(token) = bearer {
        checked_bearer(token).map_err(LinkError::Failed)?;
    }
    if let Some(body) = body {
        checked_body(url, method, body).map_err(LinkError::Failed)?;
    }
    let config = curl_config(url, method, bearer, body);
    // Room for the largest answer read, the status mark and more than std's read_to_end probes with, so the buffer is
    // never full and never grows.
    let mut out = Zeroizing::new(Vec::with_capacity(MAX_SEALED_ANSWER + STATUS_MARK.len() + 128));
    match curl_into(&curl_program(), &config, &mut out, MAX_SEALED_ANSWER)? {
        Some(0) => parse_sealed(out),
        code => Err(ended(code)),
    }
}

/// The status and the body from curl's output, as `parse_answer` reads them, moved rather than copied into a buffer
/// that is wiped when dropped.
fn parse_sealed(mut out: Zeroizing<Vec<u8>>) -> Result<(u16, Zeroizing<String>), LinkError> {
    let mark = STATUS_MARK.as_bytes();
    let at = out.windows(mark.len()).rposition(|w| w == mark).ok_or(LinkError::Failed("no status"))?;
    let status: u16 = std::str::from_utf8(&out[at + mark.len()..])
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .ok_or(LinkError::Failed("no status"))?;
    if status == 0 {
        return Err(LinkError::Offline);
    }
    out.truncate(at);
    if std::str::from_utf8(&out).is_err() {
        return Err(LinkError::Failed("not text"));
    }
    // The bytes were just checked, so this moves the buffer into the String without copying it.
    let text = String::from_utf8(std::mem::take(&mut *out)).map_err(|_| LinkError::Failed("not text"))?;
    Ok((status, Zeroizing::new(text)))
}

/// What curl's exit code says of a request that brought no answer. The first four come before curl writes the request:
/// neither the proxy nor the host could be looked up (5, 6), nothing took the connection (7), or no secure one was made
/// (35). After the others the request may have arrived. A time limit (28) is one of those although the ten seconds to
/// connect end with it too, since the code does not say which limit it was.
fn ended(code: Option<i32>) -> LinkError {
    match code {
        Some(5 | 6 | 7 | 35) => LinkError::Unsent,
        Some(28 | 52 | 55 | 56) => LinkError::Offline,
        _ => LinkError::Failed("curl"),
    }
}

/// curl's exit codes that mean the host was not reached or did not answer (resolving, connecting, timing out, the
/// connection dropping), as opposed to a request that was wrong.
pub(crate) fn offline_exit(code: i32) -> bool {
    matches!(ended(Some(code)), LinkError::Unsent | LinkError::Offline)
}

fn run_curl(program: &Path, config: &str) -> Result<ApiAnswer, LinkError> {
    let mut out = Vec::new();
    match curl_into(program, config, &mut out, MAX_ANSWER)? {
        Some(0) => parse_answer(out),
        code => Err(ended(code)),
    }
}

/// Runs curl with `config` on its standard input and reads at most `max` bytes of answer (and curl's status mark) into
/// `out`. Answers curl's exit code.
fn curl_into(program: &Path, config: &str, out: &mut Vec<u8>, max: usize) -> Result<Option<i32>, LinkError> {
    let mut child = Command::new(program)
        .args(curl_args())
        .env_remove("SSLKEYLOGFILE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| LinkError::Failed("no curl"))?;
    // curl reads the whole config before it starts, so the config goes in and the pipe closes before any answer
    // comes back; nothing waits on a full pipe.
    let wrote = match child.stdin.take() {
        Some(mut stdin) => stdin.write_all(config.as_bytes()).is_ok(),
        None => false,
    };
    if !wrote {
        let _ = child.kill();
        let _ = child.wait();
        return Err(LinkError::Failed("config"));
    }
    let read = match child.stdout.take() {
        Some(stdout) => stdout.take((max + STATUS_MARK.len() + 8) as u64).read_to_end(out).is_ok(),
        None => false,
    };
    let too_large = out.len() > max + STATUS_MARK.len() + 4;
    if too_large || !read {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|_| LinkError::Failed("wait"))?;
    if !read {
        return Err(LinkError::Failed("read"));
    }
    if too_large {
        return Err(LinkError::Failed("answer too large"));
    }
    Ok(status.code())
}

/// The body and the status from curl's output: the body is everything before the last status mark.
fn parse_answer(out: Vec<u8>) -> Result<ApiAnswer, LinkError> {
    let text = String::from_utf8(out).map_err(|_| LinkError::Failed("not text"))?;
    let at = text.rfind(STATUS_MARK).ok_or(LinkError::Failed("no status"))?;
    let status: u16 = text[at + STATUS_MARK.len()..].trim().parse().map_err(|_| LinkError::Failed("no status"))?;
    if status == 0 {
        // curl writes 000 when no answer came back at all
        return Err(LinkError::Offline);
    }
    let mut body = text;
    body.truncate(at);
    Ok(ApiAnswer { status, body })
}

// ---- the keychain item ----------------------------------------------------------------------------------------------

/// The session as the keychain holds it, or None when there is none.
pub fn session_read() -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    return mac::default_keychain().and_then(|keychain| mac::read(&keychain).map_err(String::from));
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

/// Replaces the session the keychain holds.
pub fn session_write(value: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > MAX_SESSION {
        return Err("refused".into());
    }
    #[cfg(target_os = "macos")]
    return mac::default_keychain().and_then(|keychain| mac::write(&keychain, value).map_err(String::from));
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

/// Removes the session from the keychain. Removing one that is not there is not an error.
pub fn session_clear() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return mac::default_keychain().and_then(|keychain| mac::clear(&keychain).map_err(String::from));
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

#[cfg(target_os = "macos")]
pub(crate) mod mac {
    use super::{KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE};
    use security_framework::os::macos::keychain::SecKeychain;
    use zeroize::Zeroizing;

    /// errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    pub fn default_keychain() -> Result<SecKeychain, String> {
        SecKeychain::default().map_err(|_| "keychain".to_string())
    }

    pub fn read(keychain: &SecKeychain) -> Result<Option<String>, &'static str> {
        read_item(keychain, KEYCHAIN_ACCOUNT).map(|value| value.map(|v| v.as_str().to_owned()))
    }

    pub fn write(keychain: &SecKeychain, value: &str) -> Result<(), &'static str> {
        write_item(keychain, KEYCHAIN_ACCOUNT, value)
    }

    pub fn clear(keychain: &SecKeychain) -> Result<(), &'static str> {
        clear_item(keychain, KEYCHAIN_ACCOUNT)
    }

    /// One of this app's items by its account: `session`, `outpost` (outpost/item.rs) or `shop-cache-key`
    /// (shop_cache_key.rs). What it holds comes back in a buffer that is wiped when dropped.
    pub fn read_item(keychain: &SecKeychain, account: &str) -> Result<Option<Zeroizing<String>>, &'static str> {
        read_in(keychain, KEYCHAIN_SERVICE, account)
    }

    pub fn write_item(keychain: &SecKeychain, account: &str, value: &str) -> Result<(), &'static str> {
        write_in(keychain, KEYCHAIN_SERVICE, account, value)
    }

    pub fn clear_item(keychain: &SecKeychain, account: &str) -> Result<(), &'static str> {
        clear_in(keychain, KEYCHAIN_SERVICE, account)
    }

    /// The three above for an item of another service, so a feature that keeps its own items (the MCP servers' secrets,
    /// `mcp_servers.rs`, service `xyz.manut.desktop.mcp`) uses this one reading and writing and not a copy of it. The items
    /// above are this with the API's service.
    pub fn read_in(keychain: &SecKeychain, service: &str, account: &str) -> Result<Option<Zeroizing<String>>, &'static str> {
        match keychain.find_generic_password(service, account) {
            Ok((password, _item)) => {
                let bytes = Zeroizing::new(password.to_vec());
                std::str::from_utf8(&bytes).map(|text| Some(Zeroizing::new(text.to_owned()))).map_err(|_| "keychain")
            }
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(_) => Err("keychain"),
        }
    }

    /// Whether an item of `service` is there for `account`, from a search that asks for no data, no reference and no
    /// attributes (`SecItemCopyMatching` with no `kSecReturn*` key), so the value never leaves the keychain and the
    /// keychain has nothing to ask the person about. A page that only shows "kept" uses this and never [`read_in`]
    /// (`mcp_servers.rs`, slice b).
    pub fn kept_in(keychain: &SecKeychain, service: &str, account: &str) -> Result<bool, &'static str> {
        use security_framework::item::{ItemClass, ItemSearchOptions, Limit};
        let found = ItemSearchOptions::new()
            .class(ItemClass::generic_password())
            .keychains(std::slice::from_ref(keychain))
            .service(service)
            .account(account)
            .limit(Limit::Max(1))
            .search();
        match found {
            Ok(_) => Ok(true),
            Err(e) if e.code() == NOT_FOUND => Ok(false),
            Err(_) => Err("keychain"),
        }
    }

    pub fn write_in(keychain: &SecKeychain, service: &str, account: &str, value: &str) -> Result<(), &'static str> {
        keychain.set_generic_password(service, account, value.as_bytes()).map_err(|_| "keychain")
    }

    pub fn clear_in(keychain: &SecKeychain, service: &str, account: &str) -> Result<(), &'static str> {
        use core_foundation::base::TCFType;
        match keychain.find_generic_password(service, account) {
            Ok((_, item)) => {
                // `SecKeychainItem::delete` throws the status of the delete away, so a delete that failed would read as one that
                // worked, and a caller would forget an item that is still in the keychain (a server's secret, after Remove). The
                // call is made here instead and its status read. An item that went in the meantime is as good as deleted.
                // SAFETY: `item` is a live keychain item reference that this function owns, and the call only reads it.
                let status = unsafe { security_framework_sys::keychain_item::SecKeychainItemDelete(item.as_concrete_TypeRef()) };
                if status == 0 || status == NOT_FOUND {
                    Ok(())
                } else {
                    Err("keychain")
                }
            }
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(_) => Err("keychain"),
        }
    }
}

/// A keychain of a test's own in a temporary folder, so the person's login keychain is never touched. It is deleted,
/// and taken off the search list, when the test ends. Used by this file's tests and the outpost's (outpost/item.rs).
#[cfg(all(test, target_os = "macos"))]
pub(crate) mod scratch_keychain {
    use core_foundation::base::TCFType;
    use security_framework::os::macos::keychain::{CreateOptions, KeychainSettings, SecKeychain};
    use security_framework_sys::base::SecKeychainRef;
    use std::path::PathBuf;

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        /// Takes a keychain off the user's search list and deletes its file (not in security-framework-sys).
        fn SecKeychainDelete(keychain: SecKeychainRef) -> i32;
    }

    pub struct Scratch {
        pub keychain: SecKeychain,
        dir: PathBuf,
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            // SAFETY: the keychain reference is valid for as long as `self.keychain` lives, which outlasts the call.
            unsafe {
                SecKeychainDelete(self.keychain.as_concrete_TypeRef());
            }
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    pub fn scratch(tag: &str) -> Scratch {
        // No test may show a keychain dialog. On 1 Dec 2026 two test runs side by side on the owner's Mac made a scratch
        // keychain ask for its password in a window on the owner's screen, and on a locked screen such a window waits for
        // nobody. With dialogs off for the whole test process, the keychain answers that call with an error at once and
        // the test fails where it stands. They are never turned back on: tests run in parallel, and one test ending must
        // not turn dialogs on again under another.
        static NO_DIALOGS: std::sync::Once = std::sync::Once::new();
        NO_DIALOGS.call_once(|| std::mem::forget(SecKeychain::disable_user_interaction().unwrap()));
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("manut-{tag}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut keychain = CreateOptions::new().password("test-only").create(dir.join("test.keychain")).unwrap();
        // A new keychain locks itself when the Mac sleeps and after five minutes. With the screen locked it then waits
        // for someone to unlock it, and every test that writes to it hangs for ten minutes and fails (26 Nov 2026, in
        // gates run while the owner was away). A scratch keychain never locks itself.
        keychain.set_settings(&KeychainSettings::new()).unwrap();
        keychain.unlock(Some("test-only")).unwrap();
        Scratch { keychain, dir }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
        hay.windows(needle.len()).position(|w| w == needle)
    }

    /// A one-request HTTP server on this computer: it answers `status` with `body` and hands back the request it got.
    fn serve_once(status: u16, body: &'static str) -> (String, JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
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
            let reply = format!(
                "HTTP/1.1 {status} Answer\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&seen).to_string()
        });
        (origin, handle)
    }

    #[test]
    fn reads_an_answer_with_the_token_in_a_header_and_never_on_the_command_line() {
        let (origin, server) = serve_once(200, r#"{"schedules":[]}"#);
        let answer = request(&format!("{origin}/v1/schedules"), "GET", Some("tok-abc123"), None).unwrap();
        assert_eq!(answer, ApiAnswer { status: 200, body: r#"{"schedules":[]}"#.into() });
        let seen = server.join().unwrap();
        assert!(seen.starts_with("GET /v1/schedules HTTP/1.1\r\n"), "{seen}");
        assert!(seen.contains("\r\nAuthorization: Bearer tok-abc123\r\n"), "{seen}");
        assert!(seen.contains("\r\nAccept: application/json\r\n"), "{seen}");
        assert!(curl_args().iter().all(|a| !a.contains("tok-abc123")));
    }

    #[test]
    fn posts_a_body_exactly_as_the_page_wrote_it() {
        let (origin, server) = serve_once(200, r#"{"accessToken":"a"}"#);
        let body = r#"{"refreshToken":"r\"x\\y @z","deviceId":"ร้านมะลิ"}"#;
        let answer = request(&format!("{origin}/v1/auth/refresh"), "POST", None, Some(body)).unwrap();
        assert_eq!(answer.status, 200);
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /v1/auth/refresh HTTP/1.1\r\n"), "{seen}");
        assert!(seen.contains("\r\nContent-Type: application/json\r\n"), "{seen}");
        assert!(!seen.contains("Authorization:"), "{seen}");
        assert!(seen.ends_with(&format!("\r\n\r\n{body}")), "{seen}");
    }

    #[test]
    fn puts_the_shops_consent_exactly_as_the_page_wrote_it_and_no_other_path() {
        let (origin, server) = serve_once(200, r#"{"cloudWork":false,"updatedAt":"2026-12-03T10:00:00.000Z"}"#);
        let body = r#"{"enabled":false}"#;
        let answer = request(&format!("{origin}/v1/consent/cloud"), "PUT", Some("mos1.tok-abc123"), Some(body)).unwrap();
        assert_eq!(answer.status, 200);
        let seen = server.join().unwrap();
        assert!(seen.starts_with("PUT /v1/consent/cloud HTTP/1.1\r\n"), "{seen}");
        assert!(seen.contains("\r\nAuthorization: Bearer mos1.tok-abc123\r\n"), "{seen}");
        assert!(seen.contains("\r\nContent-Type: application/json\r\n"), "{seen}");
        assert!(seen.ends_with(&format!("\r\n\r\n{body}")), "{seen}");
        // Anywhere else, with a query or a trailing slash, the PUT is refused before anything runs (port 9 never answers,
        // so a request that ran would say offline instead).
        for url in [
            "http://127.0.0.1:9/v1/schedules",
            "http://127.0.0.1:9/v1/consent/cloud?tenant=shop-b",
            "http://127.0.0.1:9/v1/consent/cloud/",
            "http://127.0.0.1:9/v1/consent",
            "http://127.0.0.1:9/v1/admin/flags",
        ] {
            assert_eq!(request(url, "PUT", None, Some(body)), Err(LinkError::Failed("method")), "{url}");
        }
        // Only the plain road takes it: the sealed one reads secrets, and consent is none.
        assert!(matches!(
            request_sealed("http://127.0.0.1:9/v1/consent/cloud", "PUT", None, Some(body)),
            Err(LinkError::Failed("method"))
        ));
        // And no other method reaches the consent's path.
        for method in ["PATCH", "put", "HEAD", "OPTIONS"] {
            assert_eq!(request("http://127.0.0.1:9/v1/consent/cloud", method, None, Some(body)), Err(LinkError::Failed("method")), "{method}");
        }
    }

    #[test]
    fn puts_the_answer_style_exactly_as_the_page_wrote_it_and_no_look_alike_path() {
        let (origin, server) = serve_once(200, r#"{"tone":"plain","length":"short","instructions":"","updatedAt":null}"#);
        let body = r#"{"length":"short"}"#;
        let answer = request(&format!("{origin}/v1/answers/style"), "PUT", Some("mos1.tok-abc123"), Some(body)).unwrap();
        assert_eq!(answer.status, 200);
        let seen = server.join().unwrap();
        assert!(seen.starts_with("PUT /v1/answers/style HTTP/1.1\r\n"), "{seen}");
        assert!(seen.ends_with(&format!("\r\n\r\n{body}")), "{seen}");
        for url in [
            "http://127.0.0.1:9/v1/answers/style?tenant=shop-b",
            "http://127.0.0.1:9/v1/answers/style/",
            "http://127.0.0.1:9/v1/answers",
        ] {
            assert_eq!(request(url, "PUT", None, Some(body)), Err(LinkError::Failed("method")), "{url}");
        }
    }

    #[test]
    fn deletes_and_reads_a_refusal_or_a_server_error_as_an_answer() {
        let (origin, server) = serve_once(401, r#"{"error":"invalid_session"}"#);
        let answer = request(&format!("{origin}/v1/auth/session"), "DELETE", Some("tok"), None).unwrap();
        assert_eq!(answer, ApiAnswer { status: 401, body: r#"{"error":"invalid_session"}"#.into() });
        assert!(server.join().unwrap().starts_with("DELETE /v1/auth/session HTTP/1.1\r\n"));
        let (origin, server) = serve_once(503, "");
        assert_eq!(request(&format!("{origin}/v1/schedules"), "GET", None, None).unwrap(), ApiAnswer { status: 503, body: String::new() });
        server.join().unwrap();
    }

    #[test]
    fn says_unsent_when_nothing_takes_the_connection_on_every_road() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        drop(listener);
        assert_eq!(request(&format!("{origin}/v1/schedules"), "GET", None, None), Err(LinkError::Unsent));
        assert!(matches!(request_sealed(&format!("{origin}/v1/outposts/redeem"), "POST", None, None), Err(LinkError::Unsent)));
        let link = format!("{origin}/a/{}.{}.json", "a".repeat(43), "b".repeat(32));
        assert_eq!(fetch_link(&link), Err(LinkError::Unsent));
        assert_eq!(LinkError::Unsent.wire(), "unsent");
        assert_eq!(LinkError::Offline.wire(), "offline");
        assert_eq!(LinkError::Failed("x").wire(), "failed");
    }

    #[test]
    fn says_offline_and_never_unsent_when_the_request_arrived_and_no_answer_came() {
        // The host reads the whole request and closes the connection without a word, as one that fails while it works does.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 4096];
            while find(&seen, b"{\"text\":\"hi\"}").is_none() {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0, "the request ended before its body");
                seen.extend_from_slice(&buf[..n]);
            }
        });
        let sent = request(&format!("{origin}/v1/chat/messages"), "POST", Some("tok"), Some(r#"{"text":"hi"}"#));
        server.join().unwrap();
        assert_eq!(sent, Err(LinkError::Offline));
    }

    #[test]
    fn reads_curls_exit_codes_as_never_sent_perhaps_sent_or_failed() {
        for code in [5, 6, 7, 35] {
            assert_eq!(ended(Some(code)), LinkError::Unsent, "{code}");
            assert!(offline_exit(code), "{code}");
        }
        for code in [28, 52, 55, 56] {
            assert_eq!(ended(Some(code)), LinkError::Offline, "{code}");
            assert!(offline_exit(code), "{code}");
        }
        // an address or an option curl would not take, a certificate it did not trust, an end by a signal (no code)
        for code in [Some(1), Some(2), Some(3), Some(60), None] {
            assert_eq!(ended(code), LinkError::Failed("curl"), "{code:?}");
        }
        assert!(!offline_exit(60));
    }

    #[test]
    fn reaches_only_api_paths_on_https_origins_or_this_computer() {
        for ok in [
            "https://dev.manut.xyz/v1/schedules",
            "https://dev.manut.xyz:8443/v1/tenant/export",
            "https://DEV.manut.xyz/v1/tasks/task-1/events?after=3&limit=200",
            "http://localhost:8787/v1/auth/exchange",
            // asking for a sign-in code (Settings › Developer): a path under /v1/ like the rest, so no change to the shell
            "https://dev.manut.xyz/v1/auth/email/code",
            "http://localhost:8787/v1/auth/email/code",
            "http://127.0.0.1:8787/v1/schedules",
            "http://[::1]:8787/v1/schedules",
        ] {
            assert_eq!(checked_url(ok), Ok(()), "{ok}");
        }
        for bad in [
            "http://dev.manut.xyz/v1/schedules",
            "http://localhost.evil.example/v1/schedules",
            "https://dev.manut.xyz@evil.example/v1/schedules",
            "https://user:pw@dev.manut.xyz/v1/schedules",
            "https://dev.manut.xyz",
            "https://dev.manut.xyz/",
            "https://dev.manut.xyz/admin",
            "https://dev.manut.xyz/v1/../admin",
            "https://dev.manut.xyz/v1//x",
            // an encoded dot segment that a server's URL parser would read as `..`
            "https://dev.manut.xyz/v1/%2e%2e/admin",
            "https://dev.manut.xyz/v1/%2E./admin",
            "https://dev.manut.xyz/v1/x#frag",
            "https://dev.manut.xyz/v1/x y",
            "https://dev.manut.xyz/v1/x\"\nurl = \"https://evil.example/",
            "https://dev.manut.xyz:0/v1/x",
            "https://dev.manut.xyz:99999/v1/x",
            "https://dev.manut.xyz:+80/v1/x",
            "https://:80/v1/x",
            "file:///etc/passwd",
            "ftp://dev.manut.xyz/v1/x",
        ] {
            assert!(checked_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn refuses_a_method_token_or_body_it_was_not_made_for_without_running_anything() {
        let url = "http://127.0.0.1:9/v1/schedules";
        assert_eq!(request(url, "PUT", None, None), Err(LinkError::Failed("method")));
        assert!(matches!(request(url, "GET", Some("tok\nheader = \"X: y"), None), Err(LinkError::Failed(_))));
        assert!(matches!(request(url, "GET", Some(""), None), Err(LinkError::Failed(_))));
        assert!(matches!(request(url, "POST", None, Some(&"x".repeat(MAX_BODY + 1))), Err(LinkError::Failed(_))));
        assert!(matches!(request(url, "POST", None, Some("{\u{0}}")), Err(LinkError::Failed(_))));
        assert!(matches!(request("https://evil.example/admin", "GET", Some("tok"), None), Err(LinkError::Failed(_))));
    }

    #[test]
    fn gives_only_a_post_of_a_face_the_room_a_picture_needs() {
        // A 320 KiB picture is about 427 KiB (428 with its JSON) once base64-encoded in its JSON, more than any other route's body.
        let face = "http://127.0.0.1:9/v1/team/face";
        let picture = "x".repeat(420 * 1024);
        assert_eq!(checked_body(face, "POST", &picture), Ok(()));
        assert_eq!(checked_body(face, "POST", &"x".repeat(MAX_FACE_BODY + 1)), Err("body too large"));
        // No other route, and no other method of that route, gets it.
        assert_eq!(checked_body("http://127.0.0.1:9/v1/team/name", "POST", &picture), Err("body too large"));
        assert_eq!(checked_body("http://127.0.0.1:9/v1/team/face?x=1", "POST", &picture), Err("body too large"));
        assert_eq!(checked_body(face, "DELETE", &picture), Err("body too large"));
    }

    #[test]
    fn gives_only_a_post_of_a_message_the_room_a_picture_or_a_pdf_needs() {
        // The API's own limit for a message (MESSAGE_BODY_BYTES): 3 MiB of a file as base64, and the words around it.
        assert_eq!(MAX_MESSAGE_BODY, 4_390_912);
        let message = "http://127.0.0.1:9/v1/chat/messages";
        assert_eq!(checked_body(message, "POST", &"x".repeat(MAX_MESSAGE_BODY)), Ok(()));
        assert_eq!(checked_body(message, "POST", &"x".repeat(MAX_MESSAGE_BODY + 1)), Err("body too large"));
        // No look-alike, no other route of the chat's and no other method gets it, a face's route its own limit alone.
        for path in ["/v1/chat/messages?x=1", "/v1/chat/messages/", "/v1/chat/threads/remove", "/v1/schedules", FACE_PATH] {
            assert_eq!(checked_body(&format!("http://127.0.0.1:9{path}"), "POST", &"x".repeat(MAX_FACE_BODY + 1)), Err("body too large"), "{path}");
        }
        assert_eq!(checked_body(message, "DELETE", &"x".repeat(MAX_BODY + 1)), Err("body too large"));
    }

    #[test]
    fn sends_a_message_with_the_largest_file_whole() {
        let (origin, server) = serve_once(200, r#"{"answer":"A receipt."}"#);
        let head = r#"{"text":"What is on this \"receipt\"? ใบเสร็จ","file":{"name":"receipt.jpg","mediaType":"image/jpeg","data":""#;
        let mut body = String::from(head);
        body.extend("AbZ9+/".chars().cycle().take(MAX_MESSAGE_BODY - head.len() - 3));
        body.push_str("\"}}");
        assert_eq!(body.len(), MAX_MESSAGE_BODY);
        let answer = request(&format!("{origin}/v1/chat/messages"), "POST", Some("mos1.tok-abc123"), Some(&body)).unwrap();
        assert_eq!(answer, ApiAnswer { status: 200, body: r#"{"answer":"A receipt."}"#.into() });
        let seen = server.join().unwrap();
        let (head, sent) = seen.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("POST /v1/chat/messages HTTP/1.1\r\n"), "{head}");
        assert!(head.contains("\r\nContent-Type: application/json\r\n") || head.ends_with("\r\nContent-Type: application/json"), "{head}");
        assert_eq!(head.matches("Content-Type").count(), 1, "{head}");
        // not assert_eq: a failure would print four megabytes
        assert!(sent == body, "the body changed on its way: {} bytes sent, {} arrived", body.len(), sent.len());
    }

    #[test]
    fn a_long_body_follows_the_config_and_nothing_in_it_is_read_as_one() {
        // Lines that would change the request if curl read them as its config, and a start that names a file to `data-binary`.
        let trick = "@/etc/hosts\nurl = \"http://127.0.0.1:9/v1/elsewhere\"\nheader = \"X-Other: 1\"\n# \\\"\r\n\tร้าน\n";
        let body = trick.repeat(MAX_LINE_BODY / trick.len() + 1);
        assert!(body.len() > MAX_LINE_BODY);
        let (origin, server) = serve_once(200, "{}");
        assert_eq!(request(&format!("{origin}/v1/schedules"), "POST", Some("tok-abc123"), Some(&body)).unwrap().status, 200);
        let seen = server.join().unwrap();
        let (head, sent) = seen.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("POST /v1/schedules HTTP/1.1\r\n"), "{head}");
        assert!(head.contains("\r\nAuthorization: Bearer tok-abc123\r\n"), "{head}");
        assert!(!head.contains("X-Other"), "{head}");
        assert!(sent == body, "the body changed on its way: {} bytes sent, {} arrived", body.len(), sent.len());
    }

    #[test]
    fn no_line_of_a_config_is_longer_than_every_curl_reads() {
        // A quote is written as two characters, so these are the longest lines a body can make.
        for len in [1, MAX_LINE_BODY, MAX_LINE_BODY + 1, MAX_FACE_BODY] {
            let body = "\"".repeat(len);
            let config = curl_config("https://dev.manut.xyz/v1/team/face", "POST", Some("tok"), Some(&body));
            let lines = config.strip_suffix(&format!("{BODY_FOLLOWS}{body}")).unwrap_or(&config);
            assert_eq!(lines.len() < config.len(), len > MAX_LINE_BODY, "{len}");
            assert!(lines.lines().all(|l| l.len() < 100 * 1024), "{len}");
        }
    }

    #[test]
    fn a_large_body_gets_longer_to_arrive_and_every_other_request_the_time_it_had() {
        assert_eq!(time_to_send(0), None);
        assert_eq!(time_to_send(MAX_BODY), None);
        assert_eq!(time_to_send(MAX_BODY + 1), Some(35));
        assert_eq!(time_to_send(MAX_MESSAGE_BODY), Some(97));
        let url = "https://dev.manut.xyz/v1/chat/messages";
        let largest = "x".repeat(MAX_MESSAGE_BODY);
        let largest_cfg = request_config(url, "POST", Some("tok"), Some(&largest));
        assert!(largest_cfg.split_once("max-time = \"97\"\n").is_some_and(|(_, after)| after.ends_with(&largest)));
        // Verbatim `data-binary` body does not reserve 2x escaping room (~4.4 MiB saved on max-size uploads).
        assert!(largest_cfg.capacity() < MAX_MESSAGE_BODY + 4096, "capacity {}", largest_cfg.capacity());
        // Extra config lines in `more` are accounted for in initial capacity so Zeroizing<String> does not reallocate.
        let long_hdr = format!("X-Extra: {}", "\"".repeat(400));
        let with_more = curl_config_with(url, "GET", Some("tok"), None, &[("header", &long_hdr)]);
        assert!(with_more.contains("X-Extra:"));
        for body in [Some("{}"), None] {
            assert_eq!(request_config(url, "POST", Some("tok"), body), curl_config(url, "POST", Some("tok"), body));
        }
    }

    #[test]
    fn a_time_limit_in_the_config_wins_over_the_command_lines() {
        // The connection is taken and no answer ever comes: curl's own arguments would wait 30 seconds.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}/v1/chat/messages", listener.local_addr().unwrap().port());
        let config = curl_config_with(&url, "GET", None, None, &[("max-time", "1")]);
        let started = Instant::now();
        let mut out = Vec::new();
        assert_eq!(curl_into(&curl_program(), &config, &mut out, MAX_ANSWER), Ok(Some(28)));
        assert!(started.elapsed() < Duration::from_secs(15), "{:?}", started.elapsed());
    }

    #[test]
    fn writes_the_request_as_a_config_whose_strings_cannot_be_broken_out_of() {
        let config = curl_config("https://dev.manut.xyz/v1/auth/refresh", "POST", Some("tok"), Some("{\"a\":\"b\\\"c\nd\"}"));
        assert_eq!(
            config.as_str(),
            "url = \"https://dev.manut.xyz/v1/auth/refresh\"\nrequest = \"POST\"\nheader = \"Accept: application/json\"\nuser-agent = \"ManutAI-App\"\nheader = \"Authorization: Bearer tok\"\nheader = \"Content-Type: application/json\"\ndata-raw = \"{\\\"a\\\":\\\"b\\\\\\\"c\\nd\\\"}\"\n"
        );
        // a GET names no method and sends no body
        assert_eq!(
            curl_config("https://dev.manut.xyz/v1/schedules", "GET", None, None).as_str(),
            "url = \"https://dev.manut.xyz/v1/schedules\"\nheader = \"Accept: application/json\"\nuser-agent = \"ManutAI-App\"\n"
        );
        assert_eq!(curl_args()[0], "-q");
    }

    #[test]
    fn takes_the_status_from_the_last_mark_so_a_body_cannot_forge_one() {
        let out = format!("{{\"text\":\"{}200\"}}{}404", STATUS_MARK, STATUS_MARK).into_bytes();
        assert_eq!(parse_answer(out).unwrap(), ApiAnswer { status: 404, body: format!("{{\"text\":\"{}200\"}}", STATUS_MARK) });
        assert_eq!(parse_answer(format!("{}000", STATUS_MARK).into_bytes()), Err(LinkError::Offline));
        assert!(parse_answer(b"no mark".to_vec()).is_err());
    }

    #[test]
    fn reads_a_sealed_answer_with_its_status_and_refuses_one_too_large() {
        let (origin, server) = serve_once(200, r#"{"password":"p\"w é"}"#);
        let (status, body) = request_sealed(&format!("{origin}/v1/outposts/redeem"), "POST", Some("mo1_tok"), Some("{}")).unwrap();
        assert_eq!(status, 200);
        assert_eq!(body.as_str(), r#"{"password":"p\"w é"}"#);
        let seen = server.join().unwrap();
        assert!(seen.contains("\r\nAuthorization: Bearer mo1_tok\r\n"), "{seen}");
        // a refusal comes back with its status, as from `request`
        let (origin, server) = serve_once(409, r#"{"error":"grant_used"}"#);
        let (status, body) = request_sealed(&format!("{origin}/v1/outposts/redeem"), "POST", Some("mo1_tok"), Some("{}")).unwrap();
        assert_eq!((status, body.as_str()), (409, r#"{"error":"grant_used"}"#));
        server.join().unwrap();
        let large: &'static str = Box::leak("x".repeat(MAX_SEALED_ANSWER + 1024).into_boxed_str());
        let (origin, server) = serve_once(200, large);
        assert!(matches!(request_sealed(&format!("{origin}/v1/outposts/redeem"), "POST", None, None), Err(LinkError::Failed(_))));
        let _ = server.join();
        // the same address and token checks as `request`, before anything runs
        assert!(matches!(request_sealed("https://evil.example/admin", "POST", None, None), Err(LinkError::Failed(_))));
        assert!(matches!(parse_sealed(Zeroizing::new(format!("{}000", STATUS_MARK).into_bytes())), Err(LinkError::Offline)));
    }

    #[test]
    fn refuses_to_keep_an_empty_or_oversized_session() {
        assert_eq!(session_write(""), Err("refused".to_string()));
        assert_eq!(session_write(&"x".repeat(MAX_SESSION + 1)), Err("refused".to_string()));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn has_no_keychain_outside_macos_yet() {
        assert_eq!(session_read(), Err("unavailable".to_string()));
        assert_eq!(session_write("{}"), Err("unavailable".to_string()));
        assert_eq!(session_clear(), Err("unavailable".to_string()));
    }

    #[cfg(target_os = "macos")]
    mod keychain {
        use super::super::mac;
        use super::super::scratch_keychain::scratch;

        #[test]
        fn keeps_one_session_item_reads_replaces_and_clears_it() {
            let s = scratch("api-link");
            assert_eq!(mac::read(&s.keychain), Ok(None));
            mac::write(&s.keychain, r#"{"v":1,"accessToken":"a-1"}"#).unwrap();
            assert_eq!(mac::read(&s.keychain), Ok(Some(r#"{"v":1,"accessToken":"a-1"}"#.into())));
            mac::write(&s.keychain, r#"{"v":1,"accessToken":"a-2"}"#).unwrap();
            assert_eq!(mac::read(&s.keychain), Ok(Some(r#"{"v":1,"accessToken":"a-2"}"#.into())));
            mac::clear(&s.keychain).unwrap();
            assert_eq!(mac::read(&s.keychain), Ok(None));
            // clearing what is not there is not an error
            mac::clear(&s.keychain).unwrap();
        }

        #[test]
        fn a_scratch_keychain_turns_keychain_dialogs_off_for_the_whole_test_process() {
            use security_framework::os::macos::keychain::SecKeychain;
            let _s = scratch("no-dialogs");
            assert!(!SecKeychain::user_interaction_allowed().unwrap(), "a test could still show the owner a keychain dialog");
        }
    }
}
