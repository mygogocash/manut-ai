//! The Mac's one socket to the relay, in the trusted core (item 206d, docs/remote-access.md, "The relay's socket in the
//! core"; docs/relay-protocol-v1.md, sections 5 to 11). Before it the page held the socket (`remote/link.ts`): it dialled
//! the relay, asked the shell to sign the challenge, and handed every phone's frame to the shell and back, so each frame
//! crossed the page twice and a reload of the page ended every phone's session. Now the socket ends here:
//!
//! - The shell keeps the API origin itself (`keep_origin`, from the switch's turning on, until it turns off), and dials
//!   only `/relay/v1/hosts/<hostID>/socket` on that origin, read at each dial. The passkey check binds to the same kept
//!   origin (`remote_gate::remote_passkey_begin`). An origin outside the relay's own (`https://manut.xyz` and its
//!   subdomains at the default port, or plain http on this computer for `wrangler dev`) is never kept.
//! - It signs the relay's challenge with the relay key the shell already holds (`remote_keys::sign_host`), and checks the
//!   signature against that key's public half before it sends it: an unsigned or wrongly signed hello is never sent, and
//!   the socket is dropped and dialled again later.
//! - A stream the relay opens for a phone the record keeps is answered here, through `remote_channel.rs`: the hello, the
//!   welcome, the finish and every record. The page is handed each whole message and hands back each message to send, and
//!   never sees a frame of a phone's session, its K, or the session's keys. A stream for the open pairing's door is
//!   answered by the pairing in the shell (item 206h, `remote_pairing.rs`), and one for any other device is closed. The
//!   streams and the reload queue below are the table the doors share since item 206g (`remote_streams.rs`).
//! - The devices the relay lets in, each phone's push address and APNs token and the Mac's presence are kept here and said
//!   again at every `ready`, as `link.ts` did; the relay's other messages (webhook addresses, deliveries, Live Activity
//!   refusals) are handed to the page as they come.
//! - The page attaches to the socket with an event channel (`remote_relay_start`). When main's page begins loading another,
//!   it lets go of that channel (`detach_page`), and what arrives meanwhile is queued, up to `PAGE_QUEUE_MAX` events and
//!   `PAGE_QUEUE_BYTES` bytes. The page that attaches next is handed the sessions still open and the queue, so a paired
//!   phone's session goes on across the reload, with no new handshake.
//!
//! Every command checks that its caller is the main window in its own handler, and the socket reads the switch and the
//! kept origin at the moment of use. Nothing here is logged, and no error names a key, a token, a frame or a message.
//!
//! The socket keeps itself up as the page's did: a ping every 50 seconds, a wait that doubles from one second to 60 after a
//! drop, the longest wait after the relay said another copy of this Mac's key took it (4409), and 15 minutes while the
//! relay is switched off or out of today's budget (a 503 or 429 on the upgrade, which the shell, unlike a page, can read,
//! or a close with 4503 or 4429).

use std::collections::{BTreeMap, VecDeque};
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};
use tungstenite::protocol::WebSocketConfig;
use tungstenite::{Message, WebSocket};

use crate::lock::LockOrRecover;
use crate::remote_channel::{word, Sessions, MAX_FRAME_BYTES, MAX_MESSAGE_BYTES};
use crate::remote_pairing::{PairWire, Pairing};
use crate::remote_sim_acts::{Acts, Reply};
use crate::remote_streams::{ActsHook, PairingHook, Road, Streams};
use crate::remote_keys::{b64url, from_b64url, is_b64url, is_device_id};

/// A ping every 50 seconds, which the relay answers without waking (section 11).
pub const PING_EVERY: Duration = Duration::from_secs(50);
const RETRY_FIRST: Duration = Duration::from_secs(1);
const RETRY_MAX: Duration = Duration::from_secs(60);
/// How often a Mac whose relay is switched off, or out of today's budget, dials again.
pub const OFF_RETRY: Duration = Duration::from_secs(15 * 60);
/// The relay closes a Mac socket that is not through its hello within 15 seconds (`RelayObject.authTimeoutMs`); the shell
/// gives up on its own at the same time, so a socket that never answers cannot hang it.
pub const HELLO_TIMEOUT: Duration = Duration::from_secs(15);
/// How long a dial may take to reach the relay's address, and its upgrade to be answered.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// How long one write may wait on a relay that stopped reading before the socket is dropped.
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);
/// At most this many of the relay's resolved addresses are tried at each dial.
const ADDRESSES_MAX: usize = 8;
/// How long the socket's thread waits for the relay between looks at what the page asked it to send: short while a stream
/// is open, so a phone's answer is not held, and longer while none is, so an idle Mac wakes rarely.
const POLL_BUSY: Duration = Duration::from_millis(20);
const POLL_IDLE: Duration = Duration::from_millis(250);
/// The relay's largest binary message: a four-byte stream number and at most `MAX_FRAME_BYTES` (section 9).
const STREAM_HEADER_BYTES: usize = 4;
/// The largest message the relay may send this socket. A frame is at most 65,536 bytes; a webhook delivery carries its
/// sender's event, which the relay bounds below this. Past it the library refuses the message and the socket is dialled
/// again.
pub const RELAY_MESSAGE_MAX: usize = 1024 * 1024;
/// The socket's own write buffer, past which a write fails and the socket is dropped (a relay that stopped reading).
const WRITE_BUFFER_MAX: usize = 8 * 1024 * 1024;
/// What the page and the sessions may have waiting to go to the relay: two whole 4 MiB messages in frames. Past it a new
/// message is refused (`busy`), and the page ends that stream.
pub const OUTBOX_BYTES_MAX: usize = 2 * (MAX_MESSAGE_BYTES + MAX_MESSAGE_BYTES / MAX_FRAME_BYTES * 22 + 1024);
/// The streams' limits (`STREAMS_MAX` open at once, and the reload queue's `PAGE_QUEUE_MAX` events and `PAGE_QUEUE_BYTES`
/// bytes) are the shared stream table's, the same for the relay and the doors (`remote_streams.rs`).
pub use crate::remote_streams::Sink;
#[cfg(test)]
use crate::remote_streams::{PAGE_QUEUE_BYTES, PAGE_QUEUE_MAX, STREAMS_MAX};
/// The largest message the page may ask the relay to carry (a `hook` with its secret is the largest, far below this).
pub const PAGE_MESSAGE_MAX: usize = 16 * 1024;

const CLOSE_REPLACED: u16 = 4409;
const CLOSE_OVER_BUDGET: u16 = 4429;
const CLOSE_DISABLED: u16 = 4503;

// --- The kept API origin ---------------------------------------------------------------------------------------------

static ORIGIN: Mutex<Option<String>> = Mutex::new(None);

/// The origin in its one spelling, or `None` for any origin the relay does not live at: `https://manut.xyz` or a subdomain
/// at the default port, or plain http on this computer (the API in development). Nothing after the host is taken.
pub fn normal_origin(origin: &str) -> Option<String> {
    let url = tauri::Url::parse(origin).ok()?;
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() || url.path() != "/" {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    match url.scheme() {
        "https" if url.port().is_none() && (host == "manut.xyz" || host.ends_with(".manut.xyz")) && !host.starts_with('.') => Some(format!("https://{host}")),
        "http" if host == "localhost" || host == "127.0.0.1" => Some(match url.port() {
            Some(port) => format!("http://{host}:{port}"),
            None => format!("http://{host}"),
        }),
        _ => None,
    }
}

/// Keeps `origin` as the one the relay and the passkey check bind to, from the switch's turning on. `Ok(true)` when it
/// replaced a different one: the caller then ends everything bound to the old (`remote_switch` in lib.rs). Refused
/// (`invalid`) for an origin the relay does not live at, and nothing is kept.
pub fn keep_origin(origin: &str) -> Result<bool, &'static str> {
    let origin = normal_origin(origin).ok_or(word::INVALID)?;
    let mut kept = ORIGIN.lock_or_recover();
    let changed = kept.as_deref().is_some_and(|k| k != origin);
    *kept = Some(origin);
    Ok(changed)
}

/// Forgets the kept origin, as the switch turns off.
pub fn forget_origin() {
    *ORIGIN.lock_or_recover() = None;
}

/// The origin kept now, read at each use.
pub fn kept_origin() -> Option<String> {
    ORIGIN.lock_or_recover().clone()
}

/// The relay's socket address for `host_id` on `origin`, or `None` for an origin the relay does not live at.
pub fn relay_url(origin: &str, host_id: &str) -> Option<String> {
    if !is_b64url(host_id, 43, 43) {
        return None;
    }
    let origin = normal_origin(origin)?;
    let path = format!("/relay/v1/hosts/{host_id}/socket");
    if let Some(host) = origin.strip_prefix("https://") {
        return Some(format!("wss://{host}{path}"));
    }
    origin.strip_prefix("http://").map(|host| format!("ws://{host}{path}"))
}

// --- The relay key's public half and the hello -----------------------------------------------------------------------

/// The relay key's public half, as the record keeps it (base64url X and Y).
#[derive(Clone, Debug, PartialEq)]
pub struct HostPublicKey {
    pub x: String,
    pub y: String,
}

impl HostPublicKey {
    /// The uncompressed point, `04 || X || Y`.
    fn point(&self) -> Option<Vec<u8>> {
        let x = from_b64url(&self.x).filter(|b| b.len() == 32)?;
        let y = from_b64url(&self.y).filter(|b| b.len() == 32)?;
        let mut point = Vec::with_capacity(65);
        point.push(0x04);
        point.extend_from_slice(&x);
        point.extend_from_slice(&y);
        Some(point)
    }

    pub fn host_id(&self) -> Option<String> {
        crate::remote_keys::host_id(&self.x, &self.y)
    }
}

/// The string the Mac signs for the relay's challenge, exactly as `verifyHostHello` in apps/api/src/relay.ts checks it.
pub fn challenge_message(host_id: &str, nonce: &str) -> String {
    format!("gospark-relay-v1|host|{host_id}|{nonce}")
}

/// The relay's challenge: its 32-byte nonce, base64url, or `None` for anything else.
fn challenge_nonce(text: &str) -> Option<String> {
    let message: Value = serde_json::from_str(text).ok()?;
    let nonce = message.get("nonce")?.as_str()?;
    (message.get("t")? == "challenge" && message.get("v")? == 1 && is_b64url(nonce, 43, 43)).then(|| nonce.to_owned())
}

/// The hello to send for `nonce`, signed as `sig` (raw P-256 `r || s`, base64url), once the signature is checked against
/// the relay key's public half: `None` for a signature that is missing, malformed or not that key's over that challenge,
/// which is then never sent.
pub fn signed_hello(host: &HostPublicKey, nonce: &str, sig: &str) -> Option<String> {
    let point = host.point()?;
    let host_id = host.host_id()?;
    let raw = from_b64url(sig).filter(|b| b.len() == 64)?;
    let key = ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, &point);
    key.verify(challenge_message(&host_id, nonce).as_bytes(), &raw).ok()?;
    Some(json!({"t": "hello", "v": 1, "key": b64url(&point), "sig": sig}).to_string())
}

// --- What the socket needs from the shell ----------------------------------------------------------------------------

/// What the socket reads from the shell at the moment of use. The real one reads the keychain, the switch and the kept
/// origin; a test's hands in its own.
pub trait Env: Send + Sync + 'static {
    fn switch_on(&self) -> bool;
    fn origin(&self) -> Option<String>;
    fn host(&self) -> Option<HostPublicKey>;
    /// The relay's challenge signed with the relay key (raw `r || s`, base64url).
    fn sign(&self, message: &str) -> Result<String, String>;
    fn sessions(&self) -> &Mutex<Sessions>;
    /// The pairing a stream for an unknown device may belong to (item 206h): the app's one, or a test's.
    fn pairing(&self) -> Arc<Pairing> {
        crate::remote_pairing::PAIRING.clone()
    }
    /// Where a phone's simulator requests are answered (item 206i): the app's acts, or a test's.
    fn acts(&self) -> Arc<Acts> {
        crate::remote_sim_acts::ACTS.clone()
    }
    /// Where a phone's reads go while no page is attached (item 222): the app's core, or none for a test's road.
    fn reads(&self) -> Option<Arc<crate::remote_reads::Reads>> {
        Some(crate::remote_reads::READS.clone())
    }
}

struct ShellEnv;

impl Env for ShellEnv {
    fn switch_on(&self) -> bool {
        crate::remote_keys::gate().is_on()
    }

    fn origin(&self) -> Option<String> {
        kept_origin()
    }

    fn host(&self) -> Option<HostPublicKey> {
        let text = crate::remote_keys::read().ok()??;
        let doc: Value = serde_json::from_str(&text).ok()?;
        let host = doc.get("host")?;
        Some(HostPublicKey { x: host.get("x")?.as_str()?.to_owned(), y: host.get("y")?.as_str()?.to_owned() })
    }

    fn sign(&self, message: &str) -> Result<String, String> {
        crate::remote_keys::sign_host(message)
    }

    fn sessions(&self) -> &Mutex<Sessions> {
        &crate::remote_channel::SESSIONS
    }
}

// --- The link: what the socket holds, without the socket -------------------------------------------------------------

/// Which link the page asked for: the whole one, or the webhook-only one (item 274), which serves no phone.
#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Phones,
    Hooks,
}

/// Where the socket stands, in `link.ts`'s words.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum LinkState {
    Stopped,
    Connecting,
    Ready,
    Waiting,
    Unavailable,
}

impl LinkState {
    pub fn word(self) -> &'static str {
        match self {
            LinkState::Stopped => "stopped",
            LinkState::Connecting => "connecting",
            LinkState::Ready => "ready",
            LinkState::Waiting => "waiting",
            LinkState::Unavailable => "unavailable",
        }
    }
}

/// What the attaching page is handed: where the socket stands, the phones' sessions still open, and what was queued.
#[derive(serde::Serialize, Debug)]
pub struct Attached {
    pub state: &'static str,
    pub sessions: Vec<Value>,
    pub queued: Vec<Value>,
}

/// What waits to go to the relay, in order, and whether the socket is past its `ready` and so may carry it. It is the
/// relay's side of the streams' `Road`.
struct Outbox {
    messages: VecDeque<Message>,
    bytes: usize,
    ready: bool,
}

impl Outbox {
    /// Queues one message for the relay; false (nothing queued) past `OUTBOX_BYTES_MAX`.
    fn push(&mut self, message: Message) -> bool {
        let len = text_len(&message);
        if self.bytes + len > OUTBOX_BYTES_MAX {
            return false;
        }
        self.bytes += len;
        self.messages.push_back(message);
        true
    }

    fn json(&mut self, value: Value) -> bool {
        self.push(Message::Text(value.to_string().into()))
    }

    fn clear(&mut self) {
        self.messages.clear();
        self.bytes = 0;
    }
}

impl Road for Outbox {
    fn frame(&mut self, stream: u32, payload: &[u8]) -> bool {
        self.push(frame(stream, payload))
    }

    fn room(&self, frames: &[Vec<u8>]) -> bool {
        let total: usize = frames.iter().map(|f| f.len() + STREAM_HEADER_BYTES).sum();
        self.bytes + total <= OUTBOX_BYTES_MAX
    }

    fn close(&mut self, stream: u32) {
        if self.ready {
            self.json(json!({"t": "close", "v": 1, "stream": stream}));
        }
    }

    fn up(&self) -> bool {
        self.ready
    }
}

pub struct Link {
    mode: Mode,
    state: LinkState,
    /// Every device the relay should let in, with its token hash: the paired phones and an open pairing door.
    wanted: BTreeMap<String, String>,
    /// Each paired phone's push address (item 78d), and each iPhone's `pushToken` message (item 241), said again at every
    /// `ready`.
    webpush: BTreeMap<String, Value>,
    apns: BTreeMap<String, Value>,
    presence: Option<Value>,
    /// The phones' streams and the page that reads them (`remote_streams.rs`, shared with the doors).
    streams: Streams,
    out: Outbox,
    /// The `ready` the page is handed for the socket up now (its webhook addresses and those it could not read), kept while
    /// that socket is ready and gone when it drops. A page that attaches is handed this, never a queued one: a queued
    /// `ready` could belong to a socket that has since gone, and a page that reloaded after taking the live one would get
    /// none.
    ready: Option<Value>,
}

fn text_len(message: &Message) -> usize {
    message.len()
}

fn frame(stream: u32, payload: &[u8]) -> Message {
    let mut bytes = Vec::with_capacity(STREAM_HEADER_BYTES + payload.len());
    bytes.extend_from_slice(&stream.to_be_bytes());
    bytes.extend_from_slice(payload);
    Message::Binary(bytes.into())
}

fn is_digest(value: &Value) -> bool {
    value.as_str().is_some_and(|v| is_b64url(v, 43, 43))
}

fn is_device(value: &Value) -> bool {
    value.as_str().is_some_and(is_device_id)
}

fn device_field(message: &Map<String, Value>) -> Option<String> {
    message.get("id").filter(|v| is_device(v)).and_then(Value::as_str).map(str::to_owned)
}

/// `[A-Za-z0-9_-]` exactly `len` characters long, or between `min` and `max`.
fn b64url_len(value: Option<&Value>, min: usize, max: usize) -> bool {
    value.and_then(Value::as_str).is_some_and(|s| (min..=max).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'))
}

/// Whether a control message the page asks the relay to carry has the fields the relay requires of it, in the relay's own
/// shapes (apps/api/src/hooks.ts, live-activity.ts and relay-object.ts): a hook's id of 43 base64url characters, its kind
/// one the relay keeps, its secret 16 to 256 printable ASCII characters and an optional ask of 22; a settle's ask; a
/// delivery's id of at most 128; a push's kind and at most `MAX_DEVICES` device ids; an activity's two counts of 0 to 999.
fn control_ok(kind: &str, fields: &Map<String, Value>) -> bool {
    const HOOK_KINDS: [&str; 2] = ["github", "stripe"];
    const PUSH_KINDS: [&str; 3] = ["decision", "finished", "failed"];
    const MAX_DEVICES: usize = 8;
    const MAX_ACTIVITY_COUNT: u64 = 999;
    let hook_id = || b64url_len(fields.get("id"), 43, 43);
    match kind {
        "hook" => {
            let secret = fields.get("secret").and_then(Value::as_str).is_some_and(|s| (16..=256).contains(&s.len()) && s.bytes().all(|c| (0x21..=0x7e).contains(&c)));
            let ask = fields.get("ask").is_none_or(|a| b64url_len(Some(a), 22, 22));
            hook_id() && fields.get("kind").and_then(Value::as_str).is_some_and(|k| HOOK_KINDS.contains(&k)) && secret && ask
        }
        "unhook" => hook_id(),
        "confirm" | "revert" => hook_id() && b64url_len(fields.get("ask"), 22, 22),
        "taken" => b64url_len(fields.get("hook"), 43, 43) && b64url_len(fields.get("id"), 1, 128),
        "push" => {
            let kind_ok = fields.get("kind").and_then(Value::as_str).is_some_and(|k| PUSH_KINDS.contains(&k));
            let devices_ok = match fields.get("devices") {
                None => true,
                Some(Value::Array(list)) => list.len() <= MAX_DEVICES && list.iter().all(is_device),
                Some(_) => false,
            };
            kind_ok && devices_ok
        }
        "activity" => ["needsYou", "working"].iter().all(|k| fields.get(*k).and_then(Value::as_u64).is_some_and(|n| n <= MAX_ACTIVITY_COUNT)),
        _ => false,
    }
}

/// The queued events not of a session that a reloaded page is handed again: the relay's own messages. Its `ready` is not
/// queued at all (`Link::ready`).
fn relay_kept(event: &Value) -> bool {
    matches!(event.get("t").and_then(Value::as_str), Some("relay"))
}

impl Link {
    pub fn new(mode: Mode) -> Self {
        Link {
            mode,
            state: LinkState::Connecting,
            wanted: BTreeMap::new(),
            webpush: BTreeMap::new(),
            apns: BTreeMap::new(),
            presence: None,
            streams: Streams::new(),
            out: Outbox { messages: VecDeque::new(), bytes: 0, ready: false },
            ready: None,
        }
    }

    fn json(&mut self, value: Value) -> bool {
        self.out.json(value)
    }

    /// The devices the page holds as it starts a link (item 206k), wanted from the first `ready` on: a link made anew
    /// (a page start after a mode switch) would otherwise revoke every phone the relay lists before the page's `device`
    /// messages, sent after the start's answer, reached it. A phone the page no longer holds is not in the list, and a
    /// `revoke` the page sends meanwhile takes it out, so the `ready` still revokes either.
    fn seed(&mut self, devices: Vec<StartDevice>) {
        for d in devices {
            self.wanted.insert(d.id, d.token_hash);
        }
    }

    /// Takes what waits for the relay, in order.
    fn take_outbox(&mut self) -> Vec<Message> {
        self.out.bytes = 0;
        self.out.messages.drain(..).collect()
    }

    fn set_state(&mut self, state: LinkState) {
        if self.state == state {
            return;
        }
        self.state = state;
        // Only to a page that is attached: the next one is handed the state as it then is.
        self.streams.tell_attached(&json!({"t": "state", "state": state.word()}));
    }

    /// A new socket is being dialled.
    fn dialling(&mut self) {
        self.out.ready = false;
        self.ready = None;
        self.set_state(LinkState::Connecting);
    }

    /// The socket is gone: every stream on it ends, and the page hears of those it knew.
    fn socket_down(&mut self, reason: &str, sessions: &Mutex<Sessions>) {
        self.out.ready = false;
        self.ready = None;
        self.out.clear();
        self.streams.road_down(reason, sessions);
    }

    /// The relay accepted the hello: the devices, push addresses, tokens and presence go again, and the page hears the
    /// relay's webhook addresses. False for a `ready` that is not one.
    fn on_ready(&mut self, text: &str, _sessions: &Mutex<Sessions>) -> bool {
        let Ok(Value::Object(message)) = serde_json::from_str::<Value>(text) else { return false };
        let Some(listed) = message.get("devices").and_then(Value::as_array) else { return false };
        if message.get("t").and_then(Value::as_str) != Some("ready") || message.get("v") != Some(&json!(1)) {
            return false;
        }
        self.out.ready = true;
        let wanted: Vec<(String, String)> = self.wanted.iter().map(|(a, b)| (a.clone(), b.clone())).collect();
        for (id, token_hash) in wanted {
            self.json(json!({"t": "device", "v": 1, "id": id, "tokenHash": token_hash}));
        }
        for id in listed.iter().filter_map(Value::as_str).filter(|id| is_device_id(id)) {
            if !self.wanted.contains_key(id) {
                self.json(json!({"t": "revoke", "v": 1, "id": id}));
            }
        }
        let pushes: Vec<Value> = self.webpush.iter().chain(self.apns.iter()).filter(|(id, _)| self.wanted.contains_key(*id)).map(|(_, m)| m.clone()).collect();
        for message in pushes {
            self.json(message);
        }
        if let Some(presence) = self.presence.clone() {
            self.json(presence);
        }
        self.set_state(LinkState::Ready);
        // After the state, as link.ts orders it, so the page can already send `unhook` for an address it no longer keeps.
        let mut ready = Map::new();
        ready.insert("t".into(), json!("ready"));
        for key in ["hooks", "unreadable"] {
            if let Some(value) = message.get(key) {
                ready.insert(key.into(), value.clone());
            }
        }
        let ready = Value::Object(ready);
        self.ready = Some(ready.clone());
        self.streams.tell_attached(&ready);
        true
    }

    /// One text message from the relay after `ready`.
    fn on_text(&mut self, text: &str, env: &dyn Env) {
        if text == "pong" {
            return;
        }
        let Ok(Value::Object(message)) = serde_json::from_str::<Value>(text) else { return };
        if message.get("v") != Some(&json!(1)) {
            return;
        }
        let stream = message.get("stream").and_then(Value::as_u64).and_then(|s| u32::try_from(s).ok());
        match (message.get("t").and_then(Value::as_str), stream) {
            (Some("open"), Some(stream)) => {
                if let Some(device) = message.get("device").and_then(Value::as_str).filter(|d| is_device_id(d)) {
                    // Item 274: the webhook-only link serves no phone, whatever a relay that ignored the revokes opens.
                    let allow = self.mode == Mode::Phones;
                    self.streams.on_open(stream, device.to_owned(), allow, &mut self.out, env.sessions());
                }
            }
            (Some("close"), Some(stream)) => {
                let reason = message.get("reason").and_then(Value::as_str).unwrap_or("closed").to_owned();
                self.streams.closed_by_road(stream, &reason, env.sessions());
            }
            (Some(kind @ ("webpush" | "pushToken")), _) => {
                // The relay forgot an address its push service said is gone, or a token APNs said is no longer active:
                // it is not said again, and the page forgets it too.
                let gone = if kind == "webpush" { message.get("endpoint") } else { message.get("token") };
                if let (Some(Value::Null), Some(id)) = (gone, device_field(&message)) {
                    if kind == "webpush" { self.webpush.remove(&id) } else { self.apns.remove(&id) };
                    self.streams.emit(json!({"t": "relay", "message": Value::Object(message)}), None);
                }
            }
            _ => {
                self.streams.emit(json!({"t": "relay", "message": Value::Object(message)}), None);
            }
        }
    }

    /// One binary message from the relay: a stream's frame.
    fn on_binary(&mut self, bytes: &[u8], env: &dyn Env) {
        if bytes.len() < STREAM_HEADER_BYTES {
            return;
        }
        let stream = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        let switch_on = || env.switch_on();
        self.streams.on_frame(stream, &bytes[STREAM_HEADER_BYTES..], &switch_on, &mut self.out, env.sessions());
    }

    /// One message the page asks the relay to carry. Only the Mac's own messages are taken, each in its shape; what the
    /// relay must hear again at every `ready` is kept here. `Ok(true)` when it went now, `Ok(false)` when it waits for
    /// the next `ready` or, for news of now, is not kept.
    pub fn page_send(&mut self, message: Value) -> Result<bool, &'static str> {
        if message.to_string().len() > PAGE_MESSAGE_MAX {
            return Err(word::TOO_LARGE);
        }
        let Value::Object(fields) = &message else { return Err(word::INVALID) };
        if fields.get("v") != Some(&json!(1)) {
            return Err(word::INVALID);
        }
        let id = device_field(fields);
        let phones = self.mode == Mode::Phones;
        match fields.get("t").and_then(Value::as_str) {
            Some("device") => {
                // Item 274: the webhook-only link lets no phone in, whatever the page asks.
                let (Some(id), Some(hash)) = (id, fields.get("tokenHash").filter(|v| is_digest(v)).and_then(Value::as_str)) else { return Err(word::INVALID) };
                if !phones {
                    return Err(word::OFF);
                }
                self.wanted.insert(id, hash.to_owned());
            }
            Some("revoke") => {
                let Some(id) = id else { return Err(word::INVALID) };
                // The relay's `revoke` deletes the device with its push address and its token.
                self.wanted.remove(&id);
                self.webpush.remove(&id);
                self.apns.remove(&id);
            }
            Some("webpush") => {
                let Some(id) = id else { return Err(word::INVALID) };
                match fields.get("endpoint") {
                    Some(Value::Null) => {
                        self.webpush.remove(&id);
                    }
                    Some(Value::String(_)) if phones => {
                        self.webpush.insert(id, message.clone());
                    }
                    _ => return Err(word::INVALID),
                }
            }
            Some("pushToken") => {
                let Some(id) = id else { return Err(word::INVALID) };
                match fields.get("token") {
                    Some(Value::Null) => {
                        self.apns.remove(&id);
                    }
                    Some(Value::String(_)) if phones => {
                        self.apns.insert(id, message.clone());
                    }
                    _ => return Err(word::INVALID),
                }
            }
            Some("status") => {
                let state = fields.get("state").and_then(Value::as_str);
                if !matches!(state, Some("available" | "paused" | "sleeping" | "off")) || !fields.get("at").is_some_and(Value::is_u64) {
                    return Err(word::INVALID);
                }
                self.presence = Some(message.clone());
            }
            Some("push" | "activity") if !phones => return Err(word::OFF),
            Some(kind @ ("push" | "activity" | "hook" | "unhook" | "confirm" | "revert" | "taken")) => {
                // The relay closes the whole socket at a message it knows but cannot read, which ends every phone on it,
                // so each is checked here in the relay's own shape and refused alone.
                if !control_ok(kind, fields) {
                    return Err(word::INVALID);
                }
            }
            _ => return Err(word::INVALID),
        }
        if !self.out.ready {
            return Ok(false);
        }
        Ok(self.json(message))
    }

    /// One whole message for the phone on `stream` (`Streams::page_message`): refused (`closed`) unless `session` is the
    /// session open on that stream now, and `busy` past `OUTBOX_BYTES_MAX`, which sends nothing.
    pub fn page_message(&mut self, stream: u32, session: u64, message: &[u8], sessions: &Mutex<Sessions>) -> Result<(), &'static str> {
        self.streams.page_message(stream, session, message, &mut self.out, sessions)
    }

    /// A message the shell answered a phone with: as `page_message`, and the page is told when it ends the stream
    /// (`Streams::reply_message`).
    pub fn reply_message(&mut self, stream: u32, session: u64, message: &[u8], sessions: &Mutex<Sessions>) -> Result<(), &'static str> {
        self.streams.reply_message(stream, session, message, &mut self.out, sessions)
    }

    /// A chat answer or change the shell made from the core: as `reply_message`, and nothing is sent while a page is
    /// attached, checked under the link's lock with the send (`Streams::core_message`).
    pub fn core_message(&mut self, stream: u32, session: u64, message: &[u8], sessions: &Mutex<Sessions>) -> Result<(), &'static str> {
        self.streams.core_message(stream, session, message, &mut self.out, sessions)
    }

    /// Lets this link carry the pairing's door (item 206h), reaching it through `me` outside a frame.
    fn set_pairing(&mut self, me: Weak<Mutex<Link>>, env: Arc<dyn Env>) {
        self.streams.set_pairing(PairingHook {
            pairing: env.pairing(),
            wire: {
                let (me, env) = (me.clone(), env.clone());
                Box::new(move |stream, token| Arc::new(RelayWire { link: me.clone(), stream, token, env: env.clone() }))
            },
        });
        self.streams.set_acts(ActsHook {
            acts: env.acts(),
            reads: env.reads(),
            reply: Box::new(move |stream, session| Arc::new(RelayReply { link: me.clone(), stream, session, env: env.clone() })),
        });
    }

    /// The page ends a stream; nothing comes back for it.
    pub fn page_close(&mut self, stream: u32, sessions: &Mutex<Sessions>) {
        self.streams.page_close(stream, &mut self.out, sessions);
    }

    /// A page attaches: the pairing door's streams end (the page that read them is gone), and it is handed the state, the
    /// phones' sessions still open, and what was queued for those sessions and from the relay.
    pub fn attach(&mut self, page: Sink, sessions: &Mutex<Sessions>) -> Attached {
        let mut snapshot = self.streams.attach(page, &relay_kept, &mut self.out, sessions);
        // The socket's `ready` comes before anything the relay said after it, and only while that socket is still ready.
        if let Some(ready) = self.ready.as_ref().filter(|_| self.state == LinkState::Ready) {
            snapshot.queued.insert(0, ready.clone());
        }
        Attached { state: self.state.word(), sessions: snapshot.sessions, queued: snapshot.queued }
    }

    /// The page is going: what arrives now waits for the next.
    pub fn detach(&mut self) {
        self.streams.detach();
    }

    /// The link ends for good: every session it held ends, and nothing more reaches any page.
    fn stop(&mut self, sessions: &Mutex<Sessions>) {
        self.streams.stop(sessions);
        self.out.ready = false;
        self.ready = None;
        self.state = LinkState::Stopped;
    }

    fn has_streams(&self) -> bool {
        self.streams.has_streams()
    }
}

// --- The socket ------------------------------------------------------------------------------------------------------

/// The relay's socket: plain on this computer, TLS everywhere else.
enum Conn {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Conn {
    fn tcp(&self) -> &TcpStream {
        match self {
            Conn::Plain(s) => s,
            Conn::Tls(s) => &s.sock,
        }
    }
}

impl Read for Conn {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Conn::Plain(s) => s.read(buf),
            Conn::Tls(s) => s.read(buf),
        }
    }
}

impl Write for Conn {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self {
            Conn::Plain(s) => s.write(buf),
            Conn::Tls(s) => s.write(buf),
        }
    }

    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Conn::Plain(s) => s.flush(),
            Conn::Tls(s) => s.flush(),
        }
    }
}

/// The TLS settings, made once: the system's own certificate check (Security on macOS), as the updater's requests use.
static TLS: LazyLock<Option<Arc<rustls::ClientConfig>>> = LazyLock::new(|| {
    use rustls_platform_verifier::ConfigVerifierExt;
    rustls::ClientConfig::with_platform_verifier().ok().map(Arc::new)
});

/// Why a dial ended.
#[derive(Debug, PartialEq)]
enum Ended {
    /// The relay is switched off or out of today's budget: wait `OFF_RETRY`.
    Off,
    /// Another copy of this Mac's key took the relay: wait the longest.
    Replaced,
    /// Anything else: wait and dial again; `ready` says whether the socket came up first.
    Dropped { ready: bool },
    /// The link was stopped, or the switch or the origin went.
    Stopped,
}

fn socket_config() -> WebSocketConfig {
    WebSocketConfig::default().max_message_size(Some(RELAY_MESSAGE_MAX)).max_frame_size(Some(RELAY_MESSAGE_MAX)).max_write_buffer_size(WRITE_BUFFER_MAX)
}

fn connect(url: &str) -> Result<WebSocket<Conn>, Ended> {
    let parsed = tauri::Url::parse(url).map_err(|_| Ended::Dropped { ready: false })?;
    let host = parsed.host_str().ok_or(Ended::Dropped { ready: false })?.to_owned();
    let tls = parsed.scheme() == "wss";
    let port = parsed.port_or_known_default().ok_or(Ended::Dropped { ready: false })?;
    let addrs: Vec<SocketAddr> = (host.as_str(), port).to_socket_addrs().map_err(|_| Ended::Dropped { ready: false })?.take(ADDRESSES_MAX).collect();
    let tcp = connect_any(&addrs, CONNECT_TIMEOUT).ok_or(Ended::Dropped { ready: false })?;
    let _ = tcp.set_nodelay(true);
    tcp.set_read_timeout(Some(CONNECT_TIMEOUT)).map_err(|_| Ended::Dropped { ready: false })?;
    tcp.set_write_timeout(Some(WRITE_TIMEOUT)).map_err(|_| Ended::Dropped { ready: false })?;
    let conn = if tls {
        let config = TLS.clone().ok_or(Ended::Dropped { ready: false })?;
        let name = rustls::pki_types::ServerName::try_from(host).map_err(|_| Ended::Dropped { ready: false })?;
        let client = rustls::ClientConnection::new(config, name).map_err(|_| Ended::Dropped { ready: false })?;
        Conn::Tls(Box::new(rustls::StreamOwned::new(client, tcp)))
    } else {
        Conn::Plain(tcp)
    };
    match tungstenite::client::client_with_config(url, conn, Some(socket_config())) {
        Ok((ws, _)) => Ok(ws),
        // The upgrade's own answer, which a page could not read: a relay switched off says 503, one out of today's budget 429.
        Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(answer))) if matches!(answer.status().as_u16(), 503 | 429) => Err(Ended::Off),
        Err(_) => Err(Ended::Dropped { ready: false }),
    }
}

fn would_block(error: &tungstenite::Error) -> bool {
    matches!(error, tungstenite::Error::Io(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut))
}

/// What a close code says about the next wait.
fn ended_by(code: u16, ready: bool) -> Ended {
    match code {
        CLOSE_DISABLED | CLOSE_OVER_BUDGET => Ended::Off,
        CLOSE_REPLACED => Ended::Replaced,
        _ => Ended::Dropped { ready },
    }
}

/// One socket's life: dial, say the hello, carry everything until it drops or the link stops.
fn dial_once(link: &Mutex<Link>, env: &dyn Env, stop: &AtomicBool) -> Ended {
    // Read at the moment of use: the switch, the kept origin and the relay key.
    let (Some(origin), true) = (env.origin(), env.switch_on()) else { return Ended::Stopped };
    let Some(host) = env.host() else { return Ended::Dropped { ready: false } };
    let Some(host_id) = host.host_id() else { return Ended::Dropped { ready: false } };
    let Some(url) = relay_url(&origin, &host_id) else { return Ended::Stopped };
    link.lock_or_recover().dialling();
    let mut ws = match connect(&url) {
        Ok(ws) => ws,
        Err(ended) => return ended,
    };
    let began = Instant::now();
    let mut hello_sent = false;
    let mut ready = false;
    let mut next_ping = Instant::now() + PING_EVERY;
    let ended = loop {
        if stop.load(Ordering::SeqCst) {
            let _ = ws.close(None);
            let _ = ws.flush();
            break Ended::Stopped;
        }
        if !ready && began.elapsed() >= HELLO_TIMEOUT {
            break Ended::Dropped { ready: false };
        }
        let (outbox, busy) = {
            let mut l = link.lock_or_recover();
            (if ready { l.take_outbox() } else { Vec::new() }, l.has_streams())
        };
        let mut failed = false;
        for message in outbox {
            if let Err(e) = ws.write(message) {
                if !would_block(&e) {
                    failed = true;
                    break;
                }
            }
        }
        if ready && Instant::now() >= next_ping {
            next_ping = Instant::now() + PING_EVERY;
            if ws.write(Message::Text("ping".into())).is_err() {
                failed = true;
            }
        }
        if failed || ws.flush().is_err_and(|e| !would_block(&e)) {
            break Ended::Dropped { ready };
        }
        let _ = ws.get_ref().tcp().set_read_timeout(Some(if busy { POLL_BUSY } else { POLL_IDLE }));
        match ws.read() {
            Ok(Message::Text(text)) => {
                let text = text.as_str();
                if ready {
                    link.lock_or_recover().on_text(text, env);
                } else if !hello_sent {
                    let Some(nonce) = challenge_nonce(text) else { break Ended::Dropped { ready: false } };
                    // Signed outside the link's lock: the keychain may take a moment. Read the switch again first.
                    if !env.switch_on() {
                        break Ended::Stopped;
                    }
                    let Some(hello) = env.sign(&challenge_message(&host_id, &nonce)).ok().and_then(|sig| signed_hello(&host, &nonce, &sig)) else {
                        break Ended::Dropped { ready: false };
                    };
                    if ws.send(Message::Text(hello.into())).is_err() {
                        break Ended::Dropped { ready: false };
                    }
                    hello_sent = true;
                } else if link.lock_or_recover().on_ready(text, env.sessions()) {
                    ready = true;
                    next_ping = Instant::now() + PING_EVERY;
                } else {
                    break Ended::Dropped { ready: false };
                }
            }
            Ok(Message::Binary(bytes)) => {
                if ready {
                    link.lock_or_recover().on_binary(&bytes, env);
                }
            }
            Ok(Message::Close(frame)) => break ended_by(frame.map(|f| u16::from(f.code)).unwrap_or(1005), ready),
            Ok(_) => {}
            Err(e) if would_block(&e) => {}
            Err(_) => break Ended::Dropped { ready },
        }
    };
    link.lock_or_recover().socket_down("closed", env.sessions());
    ended
}

/// The socket's thread: dial, and after each drop wait the right while and dial again, until stopped.
fn run(link: Arc<Mutex<Link>>, env: Arc<dyn Env>, stop: Arc<AtomicBool>) {
    let mut failures: u32 = 0;
    while !stop.load(Ordering::SeqCst) {
        let wait = match dial_once(&link, &*env, &stop) {
            Ended::Stopped => break,
            Ended::Off => {
                link.lock_or_recover().set_state(LinkState::Unavailable);
                OFF_RETRY
            }
            ended => {
                if ended == (Ended::Dropped { ready: true }) {
                    failures = 0;
                }
                if ended == Ended::Replaced {
                    // Dialling at once would take the relay back from the other copy and back again.
                    failures = failures.max(6);
                }
                let wait = RETRY_FIRST.saturating_mul(1 << failures.min(6)).min(RETRY_MAX);
                failures = (failures + 1).min(16);
                link.lock_or_recover().set_state(LinkState::Waiting);
                wait
            }
        };
        let until = Instant::now() + wait;
        while Instant::now() < until && !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100).min(until.saturating_duration_since(Instant::now())));
        }
    }
}

/// How the pairing reaches its stream on the relay outside a frame (item 206h): through the link's outbox, which the
/// socket's thread drains, under the link's lock. A link that is gone takes nothing.
struct RelayWire {
    link: Weak<Mutex<Link>>,
    stream: u32,
    token: u64,
    env: Arc<dyn Env>,
}

impl PairWire for RelayWire {
    fn send(&self, frames: Vec<Vec<u8>>) -> bool {
        self.link.upgrade().is_some_and(|link| {
            let mut l = link.lock_or_recover();
            let Link { streams, out, .. } = &mut *l;
            streams.pairing_send(self.stream, self.token, &frames, out, self.env.sessions())
        })
    }

    fn close(&self) {
        if let Some(link) = self.link.upgrade() {
            let mut l = link.lock_or_recover();
            let Link { streams, out, .. } = &mut *l;
            streams.pairing_close(self.stream, self.token, out, self.env.sessions());
        }
    }
}

/// How a simulator act's answer reaches the session it came on over the relay (item 206i): sealed for exactly that session
/// and queued on the link's outbox, under the link's lock. A link that is gone, or a stream that now holds another
/// session, takes nothing.
struct RelayReply {
    link: Weak<Mutex<Link>>,
    stream: u32,
    session: u64,
    env: Arc<dyn Env>,
}

impl Reply for RelayReply {
    fn send(&self, message: &[u8]) -> bool {
        self.link.upgrade().is_some_and(|link| link.lock_or_recover().reply_message(self.stream, self.session, message, self.env.sessions()).is_ok())
    }

    fn alive(&self) -> bool {
        self.link.upgrade().is_some_and(|link| link.lock_or_recover().streams.session_of(self.stream) == Some(self.session))
    }

    fn page_attached(&self) -> bool {
        // A link that is gone carries nothing either way; it says yes, so nothing is answered beside a page it cannot see.
        self.link.upgrade().is_none_or(|link| link.lock_or_recover().streams.page_attached())
    }

    fn send_unpaged(&self, message: &[u8]) -> bool {
        self.link.upgrade().is_some_and(|link| link.lock_or_recover().core_message(self.stream, self.session, message, self.env.sessions()).is_ok())
    }
}

/// The first of `addrs` that takes a connection, tried in order within `total` between them: a name that resolves to an
/// address nothing answers on first (`localhost` as `::1` while `wrangler dev` listens on `127.0.0.1`, or a relay with one
/// address down) still reaches the one that does. None when none did in time.
fn connect_any(addrs: &[SocketAddr], total: Duration) -> Option<TcpStream> {
    let deadline = Instant::now() + total;
    for addr in addrs {
        let left = deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
        if let Ok(tcp) = TcpStream::connect_timeout(addr, left) {
            return Some(tcp);
        }
    }
    None
}

// --- The one running link, and the page's commands -------------------------------------------------------------------

struct Running {
    mode: Mode,
    link: Arc<Mutex<Link>>,
    stop: Arc<AtomicBool>,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// The most devices a start may name: the relay keeps eight devices a Mac (the seven phones `remote_keys::MAX_PHONES` and
/// one pairing door), so a longer list is not one the page holds.
pub const START_DEVICES_MAX: usize = crate::remote_keys::MAX_PHONES + 1;

/// One device the page holds as it starts the link: its id and its door token's hash, never a secret.
#[derive(serde::Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StartDevice {
    pub id: String,
    pub token_hash: String,
}

/// The start's device list, checked whole: at most `START_DEVICES_MAX`, each id in the relay's form and each hash a
/// digest, and none at all in the webhook-only mode, which lets no phone in (item 274). Anything else refuses the start.
fn checked_devices(mode: Mode, devices: &[StartDevice]) -> Result<(), &'static str> {
    if devices.len() > START_DEVICES_MAX || (mode != Mode::Phones && !devices.is_empty()) {
        return Err(word::INVALID);
    }
    if devices.iter().all(|d| is_device_id(&d.id) && is_b64url(&d.token_hash, 43, 43)) {
        Ok(())
    } else {
        Err(word::INVALID)
    }
}

/// Starts the link in `mode` with `env`, or attaches `page` to the one running in that mode. A link running in the other
/// mode is stopped first. Refused (`off`) while the switch is off, and (`invalid`) without a kept origin the relay lives at
/// or with a device list `checked_devices` refuses. A link made here wants `devices` from its first `ready` (item 206k);
/// one already running keeps what it wants, which the page's own messages have kept current.
fn start_with(mode: Mode, devices: Vec<StartDevice>, page: Sink, env: Arc<dyn Env>) -> Result<Attached, &'static str> {
    if !env.switch_on() {
        return Err(word::OFF);
    }
    checked_devices(mode, &devices)?;
    let origin = env.origin().ok_or(word::INVALID)?;
    normal_origin(&origin).ok_or(word::INVALID)?;
    let mut running = RUNNING.lock_or_recover();
    if let Some(r) = running.as_ref() {
        if r.mode == mode && !r.stop.load(Ordering::SeqCst) {
            return Ok(r.link.lock_or_recover().attach(page, env.sessions()));
        }
    }
    if let Some(old) = running.take() {
        old.stop.store(true, Ordering::SeqCst);
        old.link.lock_or_recover().stop(env.sessions());
    }
    let link = Arc::new(Mutex::new(Link::new(mode)));
    link.lock_or_recover().seed(devices);
    link.lock_or_recover().set_pairing(Arc::downgrade(&link), env.clone());
    let stop = Arc::new(AtomicBool::new(false));
    let attached = link.lock_or_recover().attach(page, env.sessions());
    let (l, s, e) = (link.clone(), stop.clone(), env.clone());
    std::thread::Builder::new().name("relay-socket".into()).spawn(move || run(l, e, s)).map_err(|_| word::BUSY)?;
    *running = Some(Running { mode, link, stop });
    Ok(attached)
}

/// Stops the link, ending every session it held. Nothing more reaches any page.
pub fn stop() {
    if let Some(old) = RUNNING.lock_or_recover().take() {
        old.stop.store(true, Ordering::SeqCst);
        old.link.lock_or_recover().stop(&crate::remote_channel::SESSIONS);
    }
}

/// Main's page began loading another: the link lets go of its channel and queues for the next.
pub fn detach_page() {
    if let Some(r) = RUNNING.lock_or_recover().as_ref() {
        r.link.lock_or_recover().detach();
    }
}

fn with_link<T>(f: impl FnOnce(&mut Link) -> Result<T, &'static str>) -> Result<T, &'static str> {
    let link = RUNNING.lock_or_recover().as_ref().map(|r| r.link.clone()).ok_or(word::CLOSED)?;
    let mut held = link.lock_or_recover();
    f(&mut held)
}

/// Every command here answers main's page only: no other window speaks for the Mac to the relay.
pub(crate) fn main_only<R: tauri::Runtime>(webview: &tauri::Webview<R>) -> Result<(), String> {
    if webview.label() == crate::MAIN {
        Ok(())
    } else {
        Err(word::OFF.into())
    }
}

/// Bounded before decoding, so an oversized argument is never decoded whole.
fn from_b64(text: &str, max: usize) -> Result<zeroize::Zeroizing<Vec<u8>>, String> {
    if text.len() > max.div_ceil(3) * 4 {
        return Err(word::TOO_LARGE.into());
    }
    data_encoding::BASE64.decode(text.as_bytes()).map(zeroize::Zeroizing::new).map_err(|_| word::MALFORMED.into())
}

/// Starts the relay's socket in the shell, or attaches this page to the one running: where it stands, the phones' sessions
/// open on it, and what arrived while no page was attached. Its events then come over `events`. `devices` is every phone the
/// page holds (item 206k), which a link made now wants from its first `ready`; an empty list is the webhook-only mode's.
#[tauri::command]
pub fn remote_relay_start(webview: tauri::Webview, mode: Mode, devices: Vec<StartDevice>, events: tauri::ipc::Channel<Value>) -> Result<Attached, String> {
    main_only(&webview)?;
    let sink: Sink = Box::new(move |event| events.send(event.clone()).is_ok());
    start_with(mode, devices, sink, Arc::new(ShellEnv)).map_err(String::from)
}

/// Stops the relay's socket, as the switch turns off or the mode changes.
#[tauri::command]
pub fn remote_relay_stop(webview: tauri::Webview) -> Result<(), String> {
    main_only(&webview)?;
    stop();
    Ok(())
}

/// One of the Mac's own messages to the relay (`Link::page_send`): whether it went now.
#[tauri::command]
pub fn remote_relay_send(webview: tauri::Webview, message: Value) -> Result<bool, String> {
    main_only(&webview)?;
    with_link(|l| l.page_send(message)).map_err(String::from)
}

/// One whole message (base64) for the phone whose session `session` is open on `stream`.
#[tauri::command]
pub async fn remote_relay_message(webview: tauri::Webview, stream: u32, session: u64, message: String) -> Result<(), String> {
    main_only(&webview)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = from_b64(&message, MAX_MESSAGE_BYTES)?;
        with_link(|l| l.page_message(stream, session, &bytes, &crate::remote_channel::SESSIONS)).map_err(String::from)
    })
    .await
    .map_err(|_| word::INVALID.to_string())?
}

/// Ends one stream; nothing comes back for it.
#[tauri::command]
pub fn remote_relay_close(webview: tauri::Webview, stream: u32) -> Result<(), String> {
    main_only(&webview)?;
    let _ = with_link(|l| {
        l.page_close(stream, &crate::remote_channel::SESSIONS);
        Ok(())
    });
    Ok(())
}

#[cfg(test)]
mod tests;
