//! The phone's second road (item 78f, docs/remote-access.md, "The second road: Tailscale"): a door on this Mac that a
//! paired phone reaches over the person's own tailnet, through `tailscale serve`, instead of through the relay. It is the
//! first listener in the shell, so it is narrow on purpose:
//!
//! - It binds to 127.0.0.1 only. Tailscale reaches it through `serve` (`tailscale_serve.rs`), which gives the Mac a real
//!   certificate under its `ts.net` name and ends TLS there; nothing on any other network can open it.
//! - It speaks the phone's side of the relay's protocol and nothing else (docs/relay-protocol-v1.md, sections 2, 4, 6 to
//!   11): the route `/relay/v1/hosts/<hostID>/phone` of this Mac's own host id, from the phone page's own origin; a `hello`
//!   with a device id and token whose SHA-256 the page registered, compared in constant time, within 3 seconds; then
//!   binary frames of at most 65,532 bytes, the `ping` keepalive, and the relay's close codes. It is the relay object made
//!   small and local: it reads no frame (each carries `@manut/remote-channel`'s sealed records, which only the page and the
//!   phone hold keys for), decides nothing, and holds no key.
//! - The page says which devices may come in (`door_devices`, the same ids and token hashes it registers with the relay)
//!   and what a new phone is told about the Mac (`door_status`). Each stream's `open`, frames and `close` go to the door's
//!   events: in the app the shell's end of its streams (item 206g, `remote_door_link.rs`), which answers a paired phone's
//!   session itself and hands the page the open session and each whole message, and a pairing stream's raw frames.
//! - Every connection arrives from 127.0.0.1, so its limits count all connections together, never by address: at most 8
//!   that have not said a valid `hello` yet and 8 phones. A full waiting pool evicts its oldest socket for the new one.
//!
//! Pairing, the channel's key K and each ask's challenge are the same on this road as on the relay's: a tailnet holds
//! teammates' devices, shared devices and compromised ones, and TLS ends in Tailscale, not in Manut AI. Nothing here reads
//! a `Tailscale-User-Login` header as who someone is. Nothing is logged: no token, device id or frame reaches a log line
//! or an error.
//!
//! The local network's door (item 108j, `local_door.rs`) is this same door with a stricter front, because it listens on a
//! network the shop's customers may share. `Door::start_local` is its only way in: it refuses any address that is not one of
//! this machine's private ones, on the one fixed port. Before a valid `hello` it answers nothing at all: no `pong`, no
//! close code, and not even the 404 or 403 the tailnet's door gives a request it will not upgrade, only the end of the
//! socket. What it reads first is bounded twice: the library cuts a request's head off at 64 KiB (its own attack check),
//! and the first message after the upgrade may be `HELLO_MAX` bytes at most. It refuses any request that carries an
//! `Origin` (a browser page never uses it), and the upgrade and the hello together have `LOCAL_AUTH_WAIT` from the accept.
//! Switching it off shuts every socket at once rather than asking each to close.
//!
//! Its hello is not the relay's. On the tailnet and the relay the hello travels inside TLS; on a home or shop network it
//! would travel in the clear, and the door token in it would open this door, and the relay's, to anyone listening or posing
//! as this machine. So the token never crosses that network: the desktop's shell says a hello that carries a proof made
//! with the token's SHA-256 (`local_proof`), which is the hash this door already holds, bound to this door's host id, the
//! device, the desktop's clock and a fresh nonce (`local_hello_ok`). A hello is good within `HELLO_SKEW` of this machine's
//! clock, and the door refuses a nonce it took for that device while the hello could still be in time (`Nonces`), in a
//! record the local road's switch keeps for the whole run of the app and hands each door it makes, so turning the road off
//! and on forgets none. A hello that carries a token is refused here, whatever else it says.
//!
//! What a nonce taken once does not give is first delivery. The door says nothing before a hello, so it has no challenge of
//! its own for a hello to answer, and a hello is good on whichever socket brings it first: someone on the network who holds
//! back the desktop's hello and says it themselves gets a stream as that device. The channel's handshake still needs K, so
//! they read and send nothing; what they cost is the desktop's local road for a while (the newer socket of a device replaces
//! the older), and a moment in which the machine shows that device connected.
//!
//! The local door takes a socket only from a private address, holds at most `PEER_WAITING_MAX` waiting sockets from any one
//! address (`source_group`: on a home or shop network every device shares the network's IPv6 /64, so it is not one peer as
//! it is to the relay), and when full gives up only a socket that has waited `EVICT_AFTER` for its hello, far longer than a
//! desktop's hello takes, the oldest of the address that holds the most; with none that old it refuses the newcomer. So a
//! device cannot evict a paired desktop's socket in its hello however many addresses it takes, and to keep the road shut it
//! must win every place again within each `EVICT_AFTER`.
//!
//! Neither door holds more for a peer that stops reading than its caps: a phone's queue holds `OUT_BYTES_MAX` bytes, counted
//! in bytes so that no message, however many frames the channel cuts it into, finds it too small while the phone reads, and
//! its socket's write buffer `WRITE_BUFFER_MAX` bytes (`socket_config`, which the desktop's own local socket uses too). Past
//! either, the socket is shut and the page hears the stream close.
use std::cmp::Reverse;
use std::collections::{HashMap, VecDeque};
use std::io::ErrorKind;
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, LazyLock, Mutex};

use crate::lock::LockOrRecover;
use std::time::{Duration, Instant};

use ring::hmac;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::protocol::frame::coding::CloseCode;
use tungstenite::protocol::{CloseFrame, WebSocketConfig};
use tungstenite::{accept_hdr_with_config, Message, WebSocket};

/// The largest message on any hop, and the largest payload a phone may send (relay protocol, section 9).
pub const MAX_MESSAGE: usize = 65_536;
pub const MAX_PAYLOAD: usize = 65_532;
/// The tailnet's door's waits: a socket has this long from the accept to finish its upgrade, and then this long again to
/// say a valid `hello`. (The local door's upgrade and hello share one clock, `LOCAL_AUTH_WAIT`.)
pub const AUTH_WAIT: Duration = Duration::from_secs(3);
/// The local network's door gives a device 10 seconds (R9), upgrade included, then drops the socket without a word.
pub const LOCAL_AUTH_WAIT: Duration = Duration::from_secs(10);
/// How long a socket on the local door must have waited for its hello, counted from its accept, before a full pool may give
/// it up for a newcomer (item 108m). A desktop sends its upgrade as it connects and its hello one round trip after the
/// answer: a few milliseconds on a home or shop network, a few hundred on a crowded Wi-Fi, with the door's own reads every
/// 10 and 50 ms. A packet of either that is lost goes again after a timeout RFC 6298 sets at no less than a second, so two
/// seconds still covers one such loss, and a desktop in its hello is never evicted. A device that would keep the road shut
/// must renew all 8 places within every two seconds and win each race against the desktop's next try, five times the work
/// the 10-second wait asked of it, where one second would have doubled that again and covered no lost packet.
pub const EVICT_AFTER: Duration = Duration::from_secs(2);
/// The most the local door takes as the first message after the upgrade, which must be the `hello`: the local road's hello
/// (`local_hello`) is about 190 bytes, so a bigger first message is not one and is never buffered whole.
pub const HELLO_MAX: usize = 1024;
/// How often a socket that is still in its upgrade is looked at again.
const UPGRADE_TICK: Duration = Duration::from_millis(10);
/// Sockets that have not said `hello` yet, and phones, at once. All arrive from 127.0.0.1, so these count everyone.
pub const UNAUTH_MAX: usize = 8;
pub const PHONES_MAX: usize = 8;
/// A phone that has sent nothing, not even a `ping`, for this long is closed. The phone page pings every 50 seconds.
pub const IDLE: Duration = Duration::from_secs(180);
/// How often a phone's thread stops reading to send what the page queued.
const TICK: Duration = Duration::from_millis(50);
/// The words a local hello's proof begins with, so that a proof made for anything else can never stand in for one.
pub const LOCAL_HELLO_WORDS: &[u8] = b"manut local hello v1";
/// How far a local hello's `ts` may be from this machine's clock, either way, in seconds.
pub const HELLO_SKEW: u64 = 120;
/// The most nonces the local door keeps for one device. Only a hello with a good proof is kept, so only the holder of that
/// device's key can fill its share, and a full share refuses that device's hellos and no other's. A desktop says one hello
/// for each of the machine's addresses it reaches, each time it opens a session, and retries from a second apart.
pub const NONCES_PER_DEVICE: usize = 256;
/// The most sockets one source group (`source_group`: one address) may hold before a hello on the local door, as the relay
/// holds one to 4 (threat model RT-2). With `UNAUTH_MAX` at 8, one address can never fill the pool; what keeps a device that
/// holds several addresses from evicting a paired desktop's socket in its hello is that `Unauth::admit` gives up only a
/// socket that has waited `EVICT_AFTER`.
pub const PEER_WAITING_MAX: usize = 4;
/// The frames the channel cuts its largest message into: 4 MiB (`DEFAULT_MAX_MESSAGE_BYTES` in `@manut/remote-channel`) in
/// chunks of 65,514 bytes, each sealed into a frame of at most `MAX_PAYLOAD` bytes.
pub const LARGEST_MESSAGE_FRAMES: usize = 65;
/// What may wait for one phone's thread, in bytes (`Out::cost`): four of the largest messages a channel carries, about
/// 17 MB. Counted in bytes and not in messages, so neither one large message, however many frames it is cut into, nor a run
/// of small ones (a terminal's output) finds the queue full while the phone reads, and no more than this waits for a phone
/// that has stopped reading.
pub const OUT_BYTES_MAX: usize = 4 * LARGEST_MESSAGE_FRAMES * MAX_PAYLOAD;
/// What each waiting message costs beyond its own bytes, so that a run of empty ones is bounded too.
const OUT_COST: usize = 64;
/// What the socket library gathers before it writes (its own default), and the most its write buffer may hold: that and
/// four of the largest messages. Past it a send fails with `WriteBufferFull` instead of the buffer growing.
pub const WRITE_BUFFER: usize = 128 * 1024;
pub const WRITE_BUFFER_MAX: usize = WRITE_BUFFER + 4 * MAX_MESSAGE;

/// Close codes (relay protocol, section 10).
pub mod close {
    pub const NORMAL: u16 = 1000;
    pub const BAD_REQUEST: u16 = 4400;
    pub const UNAUTHENTICATED: u16 = 4401;
    pub const REVOKED: u16 = 4403;
    pub const HOST_UNAVAILABLE: u16 = 4404;
    pub const REPLACED: u16 = 4409;
    pub const TOO_LARGE: u16 = 4413;
    pub const OVER_BUDGET: u16 = 4429;
}

/// What the page is handed. Implemented over a Tauri channel in the app and by a recorder in the tests.
pub trait DoorEvents: Send + Sync {
    fn open(&self, stream: u32, device: &str);
    fn frame(&self, stream: u32, payload: &[u8]);
    fn close(&self, stream: u32, reason: &str);
}

/// What the Mac tells a phone that cannot come in now (relay protocol, section 8). `Available` lets phones in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HostState {
    Available,
    Paused,
    Sleeping,
    Off,
}

impl HostState {
    fn word(self) -> &'static str {
        match self {
            HostState::Available => "available",
            HostState::Paused => "paused",
            HostState::Sleeping => "sleeping",
            HostState::Off => "off",
        }
    }
}

/// One device the page lets in: its id and the SHA-256 of its 32 token bytes, both as the relay is told them.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEntry {
    pub id: String,
    pub token_hash: String,
}

/// The hash keys the local road's proof (`local_proof`): whoever holds it can say that device's hello to a local door on the
/// same network. So it is a credential there, and no log line or error made from an entry may hold it.
impl std::fmt::Debug for DeviceEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DeviceEntry").field("id", &self.id).field("token_hash", &"<redacted>").finish()
    }
}

enum Out {
    Frame(Vec<u8>),
    Text(String),
    Close(u16, &'static str),
}

impl Out {
    /// What the message costs a phone's queue: its bytes and `OUT_COST`.
    fn cost(&self) -> usize {
        OUT_COST
            + match self {
                Out::Frame(f) => f.len(),
                Out::Text(t) => t.len(),
                Out::Close(..) => 0,
            }
    }
}

struct Phone {
    device: String,
    tx: mpsc::Sender<Out>,
    /// What waits in `tx` for the phone's thread, in `Out::cost`: added here before a message is queued, taken off by the
    /// thread as it takes each one.
    queued: Arc<AtomicUsize>,
    /// The page or the door closed it on purpose: the page is not told again.
    quiet: Arc<AtomicBool>,
    socket: Arc<TcpStream>,
}

/// Queues `out` for a phone's thread. A phone that leaves `OUT_BYTES_MAX` waiting is not taking what it is sent, so its
/// socket is shut rather than its queue grown: its thread then ends, and the page hears the stream close. False when the
/// message was not queued.
fn tell(p: &Phone, out: Out) -> bool {
    let cost = out.cost();
    // Counted before it is queued, so the thread never takes off what was not added.
    if p.queued.fetch_add(cost, Ordering::SeqCst) + cost > OUT_BYTES_MAX {
        p.queued.fetch_sub(cost, Ordering::SeqCst);
        let _ = p.socket.shutdown(Shutdown::Both);
        return false;
    }
    if p.tx.send(out).is_err() {
        p.queued.fetch_sub(cost, Ordering::SeqCst);
        return false;
    }
    true
}

struct Inner {
    host_id: String,
    origin: String,
    devices: Mutex<HashMap<String, [u8; 32]>>,
    phones: Mutex<HashMap<u32, Phone>>,
    /// Each socket waiting for its hello.
    unauth: Mutex<VecDeque<Waiting>>,
    /// The local doors' record of the hellos they took (`local_hello_ok`), shared with the doors made before and after this
    /// one. Locked only inside `devices`' lock, and never the other way round.
    nonces: Hellos,
    /// Whether a socket from this address may be held at all. The local door takes private addresses only.
    peer_ok: fn(IpAddr) -> bool,
    state: Mutex<(HostState, u64)>,
    events: Arc<dyn DoorEvents>,
    stop: AtomicBool,
    auth_wait: Duration,
    local: bool,
    idle: Duration,
}

/// A socket waiting for its hello in the pool: the socket, the source group it came from (`source_group`), and when it was
/// accepted, which `Unauth::admit` reads to tell a socket in its hello from one that has waited `EVICT_AFTER`.
type Waiting = (Arc<TcpStream>, IpAddr, Instant);

/// The nonces of the local hellos taken, for each device, each kept while its hello's `ts` could still be in time, so the
/// same hello played again on another socket is refused (threat model RT-8's rule for a hello, on a road with no TLS to
/// hide it).
#[derive(Default)]
pub struct Nonces(HashMap<String, VecDeque<(u64, [u8; 32])>>);

/// The record of hellos taken that doors share. The local road's switch keeps one for the whole run of the app and hands it
/// to each door it makes (`local_door::Switch`): a door made afresh with an empty record would take again, for as long as
/// it is in time, a hello its predecessor took a moment before.
pub type Hellos = Arc<Mutex<Nonces>>;

impl Nonces {
    /// Takes `nonce` for `device` at `now`, or refuses it: seen for that device while still in time, or that device's share
    /// full of hellos still in time. A full share refuses rather than forgets one early, which would let that one be played
    /// again; only the holder of that device's key can fill it, it holds back no other device's hellos, and it empties as
    /// its hellos age out.
    fn take(&mut self, device: &str, nonce: [u8; 32], ts: u64, now: u64) -> bool {
        // A hello is in time while `now <= ts + HELLO_SKEW`, so one kept until then is kept for as long as it could be played.
        self.0.retain(|_, kept| {
            kept.retain(|(until, _)| *until >= now);
            !kept.is_empty()
        });
        let kept = self.0.entry(device.to_string()).or_default();
        if kept.len() >= NONCES_PER_DEVICE || kept.iter().any(|(_, n)| *n == nonce) {
            return false;
        }
        kept.push_back((ts.saturating_add(HELLO_SKEW), nonce));
        true
    }
}

/// The running door.
pub struct Door {
    inner: Arc<Inner>,
    addr: SocketAddr,
    listeners: Mutex<Vec<std::thread::JoinHandle<()>>>,
    /// The shell's end of this door's streams (item 206g, `remote_door_link.rs`), when the app made it with one: stopped with
    /// the door, so no session of it outlives its listener.
    hub: Option<Arc<crate::remote_door_link::Hub>>,
}

/// What the shell's end of the streams sends a door's phones through: the door's frames and closes, without the door. It
/// holds the door weakly, so the door (whose events are that same end) is never kept alive by it; once the door is gone,
/// every send is refused.
#[derive(Clone)]
pub struct DoorWire(std::sync::Weak<Inner>);

impl DoorWire {
    /// A frame for the phone on `stream` (`Door::send`).
    pub fn send(&self, stream: u32, payload: Vec<u8>) -> bool {
        self.0.upgrade().is_some_and(|inner| send_on(&inner, stream, payload))
    }

    /// Closes the phone on `stream` (`Door::close_stream`).
    pub fn close(&self, stream: u32) -> bool {
        self.0.upgrade().is_some_and(|inner| close_on(&inner, stream))
    }
}

/// A frame for the phone on `stream`. False when there is no such phone, the frame is too large, or the phone has left
/// `OUT_BYTES_MAX` waiting already, which shuts it (`tell`).
fn send_on(inner: &Inner, stream: u32, payload: Vec<u8>) -> bool {
    if payload.len() > MAX_PAYLOAD {
        return false;
    }
    inner.phones.lock_or_recover().get(&stream).is_some_and(|p| tell(p, Out::Frame(payload)))
}

/// Closes `stream` (1000) on the Mac's side; the events are not told again.
fn close_on(inner: &Inner, stream: u32) -> bool {
    let phones = inner.phones.lock_or_recover();
    let Some(p) = phones.get(&stream) else { return false };
    p.quiet.store(true, Ordering::SeqCst);
    tell(p, Out::Close(close::NORMAL, "closed"))
}

/// A device id as the relay takes one: a UUID in upper-case 8-4-4-4-12 form.
pub fn device_ok(id: &str) -> bool {
    let groups: Vec<&str> = id.split('-').collect();
    groups.len() == 5
        && groups.iter().zip([8, 4, 4, 4, 12]).all(|(g, n)| g.len() == n && g.bytes().all(|c| c.is_ascii_digit() || (b'A'..=b'F').contains(&c)))
}

/// A host id: 43 base64url characters.
pub fn host_ok(id: &str) -> bool {
    id.len() == 43 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// 32 bytes from 43 characters of base64url without padding, or None.
pub(crate) fn bytes32(text: &str) -> Option<[u8; 32]> {
    if text.len() != 43 {
        return None;
    }
    data_encoding::BASE64URL_NOPAD.decode(text.as_bytes()).ok()?.try_into().ok()
}

/// `a == b` in time that does not depend on where they differ.
fn same(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The device a `hello` names, when it is a readable hello (relay protocol, section 4) whose token's SHA-256 is that
/// device's registered hash.
fn hello_ok(text: &str, devices: &HashMap<String, [u8; 32]>) -> Option<String> {
    let v: Value = serde_json::from_str(text).ok()?;
    if v.get("t")?.as_str()? != "hello" || v.get("v")?.as_u64()? != 1 {
        return None;
    }
    let device = v.get("device")?.as_str()?;
    let token = bytes32(v.get("token")?.as_str()?)?;
    let want = devices.get(device)?;
    let got: [u8; 32] = Sha256::digest(token).into();
    same(&got, want).then(|| device.to_string())
}

/// What a local hello's proof is made over (docs/relay-protocol-v1.md, "The local road's hello"): `LOCAL_HELLO_WORDS`, the
/// door's host id, the device id, the desktop's clock in whole seconds as 8 big-endian bytes, and the 32 nonce bytes, each
/// after its length as 4 big-endian bytes, so that no two different hellos are made over the same bytes however their
/// fields are cut.
pub fn local_hello_message(host: &str, device: &str, ts: u64, nonce: &[u8; 32]) -> Vec<u8> {
    let ts = ts.to_be_bytes();
    let fields: [&[u8]; 5] = [LOCAL_HELLO_WORDS, host.as_bytes(), device.as_bytes(), &ts, nonce];
    let mut out = Vec::with_capacity(fields.iter().map(|f| 4 + f.len()).sum());
    for field in fields {
        // Every field here is far shorter than 4 GiB: the host id and the device id are checked before any proof is made.
        out.extend_from_slice(&(field.len() as u32).to_be_bytes());
        out.extend_from_slice(field);
    }
    out
}

/// A local hello's proof: HMAC-SHA256 over `local_hello_message`, keyed with the SHA-256 of the device's door token. That
/// hash is what the door holds for the device, so the token itself is needed neither to make the proof nor to check it.
pub fn local_proof(key: &[u8; 32], host: &str, device: &str, ts: u64, nonce: &[u8; 32]) -> [u8; 32] {
    let tag = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), &local_hello_message(host, device, ts, nonce));
    let mut out = [0u8; 32];
    out.copy_from_slice(tag.as_ref());
    out
}

/// The hello the desktop's shell says on the local road (local_socket.rs): its device, its clock, a nonce and the proof,
/// and no token.
pub fn local_hello(host: &str, device: &str, key: &[u8; 32], ts: u64, nonce: &[u8; 32]) -> String {
    let proof = local_proof(key, host, device, ts, nonce);
    let b64 = |b: &[u8]| data_encoding::BASE64URL_NOPAD.encode(b);
    json!({"t": "hello", "v": 1, "device": device, "ts": ts, "nonce": b64(nonce), "proof": b64(&proof)}).to_string()
}

/// The device a local hello names, when it is a proof hello for this door at `now` and nothing else: exactly the fields
/// `t`, `v`, `device`, `ts`, `nonce` and `proof`, so a hello that carries a token, the relay's form, is refused whatever
/// else it says; a device the door was told of; a `ts` within `HELLO_SKEW` of `now`; that device's proof over this door's
/// `host` id, checked in constant time; and a nonce not taken for that device while it could still be in time. The nonce
/// is taken only once the proof is good, so a hello from someone without the key never reaches the cache.
fn local_hello_ok(text: &str, devices: &HashMap<String, [u8; 32]>, host: &str, now: u64, nonces: &mut Nonces) -> Option<String> {
    let v: Value = serde_json::from_str(text).ok()?;
    let fields = v.as_object()?;
    if fields.len() != 6 {
        return None;
    }
    if fields.get("t")?.as_str()? != "hello" || fields.get("v")?.as_u64()? != 1 {
        return None;
    }
    let device = fields.get("device")?.as_str()?;
    let ts = fields.get("ts")?.as_u64()?;
    let nonce = bytes32(fields.get("nonce")?.as_str()?)?;
    let proof = bytes32(fields.get("proof")?.as_str()?)?;
    let key = devices.get(device)?;
    if now.abs_diff(ts) > HELLO_SKEW {
        return None;
    }
    hmac::verify(&hmac::Key::new(hmac::HMAC_SHA256, key), &local_hello_message(host, device, ts, &nonce), &proof).ok()?;
    nonces.take(device, nonce, ts, now).then(|| device.to_string())
}

/// A socket's limits, the door's and the desktop's local socket's alike: messages of at most `max` bytes in, and a write
/// buffer that stops at `WRITE_BUFFER_MAX`, so that a peer that stops reading makes the next send fail and the socket end,
/// instead of the shell holding everything sent to it.
pub fn socket_config(max: usize) -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(max))
        .max_frame_size(Some(max))
        .write_buffer_size(WRITE_BUFFER)
        .max_write_buffer_size(WRITE_BUFFER_MAX)
}

pub(crate) fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn close_with(ws: &mut WebSocket<TcpStream>, code: u16, reason: &'static str) {
    // The unauthenticated phase is nonblocking so partial frames cannot extend its deadline.
    let _ = ws.get_mut().set_nonblocking(false);
    let _ = ws.get_mut().set_read_timeout(Some(TICK));
    let _ = ws.get_mut().set_write_timeout(Some(TICK));
    let _ = ws.close(Some(CloseFrame { code: CloseCode::from(code), reason: reason.into() }));
    // let the close frame go out and the other side answer, briefly
    let until = Instant::now() + Duration::from_millis(300);
    while Instant::now() < until {
        match ws.read() {
            Ok(_) => continue,
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => continue,
            Err(_) => break,
        }
    }
}

/// The source group a peer is counted in before its hello: its own address, an IPv4 address written as IPv6 being that IPv4
/// address. The relay counts an IPv6 peer by its /64 (threat model RT-2; `relaySourceGroup` in apps/api/src/relay.ts), since
/// on the internet a /64 is one subscriber's. On a home or shop network the /64 is the network's own and every device on it
/// shares it: counted so, one neighbour's four silent sockets filled the group and kept the person's own desktop out.
/// Counted by address, a device that takes more addresses gets more places, but never one a socket in its hello holds
/// (`Unauth::admit`). (The tailnet's door sees every peer as 127.0.0.1, one group.)
pub fn source_group(peer: IpAddr) -> IpAddr {
    match peer {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(peer, IpAddr::V4),
        IpAddr::V4(_) => peer,
    }
}

/// Holds a waiting place until the valid hello or any early return. Socket identity keeps an evicted guard from
/// removing the socket that replaced it.
struct Unauth {
    inner: Arc<Inner>,
    socket: Option<Arc<TcpStream>>,
    started: Instant,
}
impl Unauth {
    /// A waiting place for `tcp`, which came from `peer`, or None when the door refuses it. On the local door `peer`'s
    /// address may hold `PEER_WAITING_MAX` places at most, and a full pool gives up a socket for the new one only when that
    /// socket has waited `EVICT_AFTER` for its hello: the oldest such socket of the address that holds the most places.
    /// With no socket that old, the new one is refused.
    ///
    /// Why so (item 108m, after the lead's two reviews of it): a device on a network with IPv6 holds several addresses (its
    /// IPv4 one, and in the network's /64 a lasting one and temporary ones) and may take as many more as it likes, since
    /// link-local and ULA addresses cost nothing. A pool that gave up its oldest socket let a device with seven addresses
    /// evict a paired desktop's socket while it said its hello, one round trip after its upgrade. One that never gave up a
    /// socket alone at its address let eight silent sockets on eight addresses refuse every newcomer, each place won again
    /// only when its 10-second wait ended, a time the device knows. Under this rule a socket in its hello is never evicted,
    /// however many addresses push, and a device that keeps the road shut must renew all eight places within every
    /// `EVICT_AFTER` and win each race against the desktop's next try. (The tailnet's door cannot tell its peers apart:
    /// every one arrives from 127.0.0.1, through `tailscale serve`, so a full pool there gives up its oldest at once, as it
    /// always did.)
    fn admit(inner: &Arc<Inner>, tcp: &TcpStream, peer: IpAddr) -> Option<Self> {
        Self::admit_at(inner, tcp, peer, Instant::now())
    }

    /// `admit` for a socket accepted at `now`, the clock the pool's rule reads, which a test sets.
    fn admit_at(inner: &Arc<Inner>, tcp: &TcpStream, peer: IpAddr, now: Instant) -> Option<Self> {
        let socket = Arc::new(tcp.try_clone().ok()?);
        let group = source_group(peer);
        let mut pool = inner.unauth.lock_or_recover();
        // The pool holds at most `UNAUTH_MAX` sockets, so counting a group's places again for each is cheap.
        let held = |pool: &VecDeque<Waiting>, g: IpAddr| pool.iter().filter(|(_, from, _)| *from == g).count();
        if inner.local && held(&pool, group) >= PEER_WAITING_MAX {
            return None;
        }
        if pool.len() >= UNAUTH_MAX {
            // Of the sockets that may go, the one of the group holding the most places, then the oldest, then the first in.
            let index = pool
                .iter()
                .enumerate()
                .filter(|(_, (_, _, since))| !inner.local || now.saturating_duration_since(*since) >= EVICT_AFTER)
                .min_by_key(|(i, (_, g, since))| (Reverse(held(&pool, *g)), *since, *i))
                .map(|(i, _)| i)?;
            if let Some((evicted, _, _)) = pool.remove(index) {
                let _ = evicted.shutdown(Shutdown::Both);
            }
        }
        pool.push_back((socket.clone(), group, now));
        Some(Self { inner: inner.clone(), socket: Some(socket), started: now })
    }

    /// False means this socket was already evicted, so it may not become a phone even if its hello was read meanwhile.
    fn done(&mut self) -> bool {
        let Some(socket) = self.socket.take() else { return false };
        let mut pool = self.inner.unauth.lock_or_recover();
        let Some(index) = pool.iter().position(|(s, _, _)| Arc::ptr_eq(s, &socket)) else { return false };
        pool.remove(index);
        true
    }
}
impl Drop for Unauth {
    fn drop(&mut self) {
        self.done();
    }
}

impl Door {
    /// Starts the door on `addr`, which must be a loopback address, for host `host_id`, letting in pages from `origin`.
    pub fn start(addr: SocketAddr, host_id: &str, origin: &str, events: Arc<dyn DoorEvents>) -> Result<Door, String> {
        Door::start_with(addr, host_id, origin, events, AUTH_WAIT)
    }

    pub fn start_with(addr: SocketAddr, host_id: &str, origin: &str, events: Arc<dyn DoorEvents>, auth_wait: Duration) -> Result<Door, String> {
        if !addr.ip().is_loopback() {
            return Err("the door listens on this Mac's own address only".into());
        }
        if !host_ok(host_id) {
            return Err("that is not this Mac's host id".into());
        }
        if !(origin.starts_with("https://") || origin.starts_with("http://127.0.0.1")) || origin.contains(char::is_whitespace) {
            return Err("that is not the phone page's origin".into());
        }
        let listener = TcpListener::bind(addr).map_err(|e| format!("the door could not open its port: {e}"))?;
        // Every peer of the tailnet's door is `tailscale serve` on 127.0.0.1, so there is no address to judge, and its hello
        // is the relay's, so its record of local hellos is never used.
        Self::from_listeners(vec![listener], host_id, origin, events, auth_wait, false, IDLE, |_| true, Hellos::default())
    }

    /// The local network's door (item 108j, R9): one listener on each of this machine's private addresses, all on the one
    /// fixed port and sharing one pool of waiting sockets, and `hellos`, the record of local hellos the doors before it
    /// took. Every address and the host id are checked before any port is bound, so a list with one public or wildcard
    /// address in it opens nothing, and one that cannot all be bound opens nothing either.
    pub fn start_local(addrs: &[SocketAddr], host_id: &str, events: Arc<dyn DoorEvents>, hellos: Hellos) -> Result<Door, String> {
        if addrs.is_empty() || addrs.iter().any(|a| !crate::local_door::local_address(*a)) {
            return Err("no private address for the local door".into());
        }
        if !host_ok(host_id) {
            return Err("invalid host id".into());
        }
        let listeners = addrs.iter().map(TcpListener::bind).collect::<Result<Vec<_>, _>>()
            .map_err(|_| "the local door could not open its port".to_string())?;
        // A listener on a private address can still be reached from elsewhere wherever a route leads to it (a router that
        // forwards the port, a VPN's route into the network), so each peer's own address is checked too.
        Self::from_listeners(listeners, host_id, "", events, LOCAL_AUTH_WAIT, true, IDLE, crate::local_door::private_address, hellos)
    }

    /// Whatever the listeners are, the door's behavior is the same; `local` selects the stricter front described above,
    /// and `peer_ok` the addresses a socket may come from. The tests call this with a loopback listener as a stand-in
    /// interface.
    #[allow(clippy::too_many_arguments)]
    fn from_listeners(listeners: Vec<TcpListener>, host_id: &str, origin: &str, events: Arc<dyn DoorEvents>, auth_wait: Duration, local: bool, idle: Duration, peer_ok: fn(IpAddr) -> bool, hellos: Hellos) -> Result<Door, String> {
        if !host_ok(host_id) { return Err("invalid host id".into()); }
        let addr = listeners.first().ok_or("no listener")?.local_addr().map_err(|_| "no listener address")?;
        for listener in &listeners { listener.set_nonblocking(true).map_err(|_| "listener did not start")?; }
        let inner = Arc::new(Inner {
            host_id: host_id.to_string(),
            origin: origin.trim_end_matches('/').to_string(),
            devices: Mutex::new(HashMap::new()),
            phones: Mutex::new(HashMap::new()),
            unauth: Mutex::new(VecDeque::new()),
            nonces: hellos,
            peer_ok,
            state: Mutex::new((HostState::Available, now_secs())),
            events,
            stop: AtomicBool::new(false),
            auth_wait,
            local,
            idle,
        });
        let mut handles = Vec::new();
        for listener in listeners {
            let i = inner.clone();
            match std::thread::Builder::new().name("remote-door".into()).spawn(move || {
                while !i.stop.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((s, from)) => {
                            // Refused without a word and before a waiting place is taken: a socket from an address the
                            // door does not take, or one more from an address that already holds its share of the pool.
                            let admitted = if (i.peer_ok)(from.ip()) { Unauth::admit(&i, &s, from.ip()) } else { None };
                            let Some(unauth) = admitted else {
                                let _ = s.shutdown(Shutdown::Both);
                                continue;
                            };
                            let i = i.clone();
                            let _ = std::thread::Builder::new().name("remote-door-phone".into()).spawn(move || serve(&i, s, unauth));
                        }
                        Err(_) => std::thread::sleep(TICK),
                    }
                }
            }) {
                Ok(handle) => handles.push(handle),
                Err(_) => {
                    inner.stop.store(true, Ordering::SeqCst);
                    for handle in handles { let _ = handle.join(); }
                    return Err("listener did not start".into());
                }
            }
        }
        Ok(Door { inner, addr, listeners: Mutex::new(handles), hub: None })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// The door's frames and closes, for the shell's end of its streams.
    pub fn wire(&self) -> DoorWire {
        DoorWire(Arc::downgrade(&self.inner))
    }

    /// Keeps `hub`, the shell's end of this door's streams, and gives it the door's wire. The door stops it when it stops.
    pub fn with_hub(mut self, hub: Arc<crate::remote_door_link::Hub>) -> Door {
        hub.set_wire(self.wire());
        self.hub = Some(hub);
        self
    }

    /// The shell's end of this door's streams, when it has one.
    pub fn hub(&self) -> Option<&Arc<crate::remote_door_link::Hub>> {
        self.hub.as_ref()
    }

    /// Whether this door serves `host_id`'s phones from `origin`'s page, as a page that reloaded asks before it attaches to
    /// it rather than make a new one.
    pub fn serves(&self, host_id: &str, origin: &str) -> bool {
        self.inner.host_id == host_id && self.inner.origin == origin.trim_end_matches('/')
    }

    /// The devices that may come in, as the page has them now. A phone whose device is gone, or whose token changed, is
    /// closed with 4403, as the relay closes a revoked device. Entries that cannot be read are left out.
    pub fn set_devices(&self, list: &[DeviceEntry]) {
        let next: HashMap<String, [u8; 32]> = list.iter().filter(|d| device_ok(&d.id)).filter_map(|d| Some((d.id.clone(), bytes32(&d.token_hash)?))).collect();
        let mut devices = self.inner.devices.lock_or_recover();
        for p in self.inner.phones.lock_or_recover().values() {
            let kept = next.get(&p.device);
            if kept.is_none() || kept != devices.get(&p.device) {
                tell(p, Out::Close(close::REVOKED, "revoked"));
            }
        }
        *devices = next;
    }

    /// What a new phone is told. `Off` also closes every phone, each after a `host` message (relay protocol, section 8).
    pub fn set_status(&self, state: HostState) {
        *self.inner.state.lock_or_recover() = (state, now_secs());
        if state == HostState::Off {
            for p in self.inner.phones.lock_or_recover().values() {
                // A phone whose queue is full is shut by the first, and the close need not be queued behind it.
                if tell(p, Out::Text(json!({"t": "host", "v": 1, "state": "off", "at": now_secs()}).to_string())) {
                    tell(p, Out::Close(close::HOST_UNAVAILABLE, "off"));
                }
            }
        }
    }

    /// A frame from the page to the phone on `stream`. False when there is no such phone, the frame is too large, or the
    /// phone has left `OUT_BYTES_MAX` waiting already, which shuts it (`tell`).
    /// Only the tests send through the door itself; the app sends through its hub's wire (`DoorWire`).
    #[cfg(test)]
    pub fn send(&self, stream: u32, payload: Vec<u8>) -> bool {
        send_on(&self.inner, stream, payload)
    }

    /// The page closes `stream` (1000); it is not told again.
    #[cfg(test)]
    pub fn close_stream(&self, stream: u32) -> bool {
        close_on(&self.inner, stream)
    }

    /// Closes every phone and stops listening. The tailnet's door asks each phone to close, so it hears why; the local
    /// network's door (R9: "turning the switch off closes every socket") shuts each socket outright, the ones still in their
    /// upgrade and the ones waiting for a hello as well, so nothing it holds can outlive the switch.
    pub fn stop(&self) {
        self.inner.stop.store(true, Ordering::SeqCst);
        // The shell's end first: every session it held ends now, and what the closes below report reaches no page.
        if let Some(hub) = &self.hub {
            hub.stop();
        }
        // Join only the nonblocking accept loop so the next road start can bind the same port at once.
        for listener in self.listeners.lock_or_recover().drain(..) {
            let _ = listener.join();
        }
        for (socket, _, _) in self.inner.unauth.lock_or_recover().drain(..) {
            let _ = socket.shutdown(Shutdown::Both);
        }
        for p in self.inner.phones.lock_or_recover().values() {
            if self.inner.local {
                let _ = p.socket.shutdown(Shutdown::Both);
            } else {
                tell(p, Out::Close(close::NORMAL, "closed"));
            }
        }
    }
}

impl Drop for Door {
    fn drop(&mut self) {
        self.stop();
    }
}

/// A random stream number no open phone has.
fn new_stream(phones: &HashMap<u32, Phone>) -> u32 {
    loop {
        let mut b = [0u8; 4];
        if getrandom_fill(&mut b) {
            let n = u32::from_be_bytes(b);
            if !phones.contains_key(&n) {
                return n;
            }
        }
    }
}

/// Fills `b` from the system's random source: ring's `SystemRandom`, which asks the operating system's own generator
/// through the `getrandom` crate on every platform the app is built for. It read `/dev/urandom` until item 202, a file
/// Windows does not have, so there every fill failed: no local hello could be made, and `new_stream` would have spun.
pub(crate) fn getrandom_fill(b: &mut [u8]) -> bool {
    use ring::rand::SecureRandom;
    ring::rand::SystemRandom::new().fill(b).is_ok()
}

/// 32 bytes from that same source, for a nonce, or None when it cannot give them. ring makes the array and fills it in one
/// call, so no array of ours exists before its bytes are random, and no later edit can hand one on unfilled (item 202:
/// CodeQL took the zeroed array that `getrandom_fill` then filled for a nonce written into the code).
pub(crate) fn random32() -> Option<[u8; 32]> {
    ring::rand::generate(&ring::rand::SystemRandom::new()).ok().map(ring::rand::Random::expose)
}

/// One connection, from the upgrade to its close.
fn serve(inner: &Arc<Inner>, tcp: TcpStream, mut unauth: Unauth) {
    // Nonblocking from the first byte, so that no read can run past the deadline however slowly the other side sends: the
    // upgrade and the hello share one clock that began at the accept.
    let _ = tcp.set_nonblocking(true);
    let _ = tcp.set_nodelay(true);
    let _ = tcp.set_write_timeout(Some(Duration::from_secs(10)));
    let route = format!("/relay/v1/hosts/{}/phone", inner.host_id);
    let origin = inner.origin.clone();
    let local = inner.local;
    // The tailnet's door turns a request it will not upgrade away with a 404 or 403, as the relay does. The local door
    // answers nothing but a good hello (R9), so it shuts the socket from inside the check, before the library writes that
    // answer: the write then fails, and a scanner on a shared network gets an end of file and no byte.
    let mute = if local { unauth.socket.clone() } else { None };
    let check = move |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        let refuse = |status: u16| {
            if let Some(socket) = &mute {
                let _ = socket.shutdown(Shutdown::Both);
            }
            let mut r = ErrorResponse::new(None);
            *r.status_mut() = tungstenite::http::StatusCode::from_u16(status).unwrap_or(tungstenite::http::StatusCode::FORBIDDEN);
            r
        };
        if req.uri().path() != route || req.uri().query().is_some() {
            return Err(refuse(404));
        }
        // a page of any other site, which a browser lets open a socket here, is refused before a hello is read
        if (local && req.headers().contains_key("origin"))
            || (!local && req.headers().get("origin").and_then(|o| o.to_str().ok()) != Some(origin.as_str())) {
            return Err(refuse(403));
        }
        Ok(resp)
    };
    // Before its hello a socket on the local door may send no more than a hello's worth; the full limit comes after it.
    let first = if local { HELLO_MAX } else { MAX_MESSAGE };
    let config = socket_config(first);
    let started = unauth.started;
    let mut handshake = accept_hdr_with_config(tcp, check, Some(config));
    let mut ws = loop {
        if inner.stop.load(Ordering::SeqCst) || started.elapsed() >= inner.auth_wait { return; }
        match handshake {
            Ok(ws) => break ws,
            Err(tungstenite::HandshakeError::Interrupted(mid)) => {
                std::thread::sleep(UPGRADE_TICK.min(inner.auth_wait.saturating_sub(started.elapsed())));
                handshake = mid.handshake();
            }
            Err(_) => return,
        }
    };
    if ws.get_mut().set_nonblocking(true).is_err() {
        return;
    }
    // The local door's upgrade and hello share one clock from the accept (R9). The tailnet's door gives the hello its whole
    // wait after the upgrade, as it did before the local door shared this code; its upgrade is bounded by the same wait.
    let started = if local { started } else { Instant::now() };

    // The hello, within the wait. The tailnet's door answers a `ping` keepalive meanwhile and tells a device it turns away
    // why (4401). The local door answers nothing and gives no reason: whatever is not a good hello, a ping or a pong
    // included, and a silence past the wait, ends the socket outright, so that a scanner on a shared network learns only
    // that something accepts a connection here.
    let socket = unauth.socket.as_ref().unwrap().clone();
    let refuse = |ws: &mut WebSocket<TcpStream>| {
        if local {
            let _ = socket.shutdown(Shutdown::Both);
        } else {
            close_with(ws, close::UNAUTHENTICATED, "unauthenticated");
        }
    };
    let device = loop {
        if inner.stop.load(Ordering::SeqCst) || started.elapsed() >= inner.auth_wait {
            return refuse(&mut ws);
        }
        match ws.read() {
            Ok(Message::Text(t)) if !local && t.as_str() == "ping" => {
                let _ = ws.send(Message::Text("pong".into()));
            }
            Ok(Message::Ping(_)) | Ok(Message::Pong(_)) if !local => {}
            Ok(Message::Text(t)) => {
                // The tailnet's hello is the relay's, inside TLS; the local door's carries a proof and never the token.
                let good = {
                    let devices = inner.devices.lock_or_recover();
                    if local {
                        local_hello_ok(t.as_str(), &devices, &inner.host_id, now_secs(), &mut inner.nonces.lock_or_recover())
                    } else {
                        hello_ok(t.as_str(), &devices)
                    }
                };
                match good {
                    Some(d) => {
                        if !unauth.done() {
                            return;
                        }
                        break d;
                    }
                    None => return refuse(&mut ws),
                }
            }
            Ok(_) => return refuse(&mut ws),
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                std::thread::sleep(TICK.min(inner.auth_wait.saturating_sub(started.elapsed())));
            }
            Err(_) => return,
        }
    };
    ws.set_config(|c| {
        c.max_message_size = Some(MAX_MESSAGE);
        c.max_frame_size = Some(MAX_MESSAGE);
    });
    let _ = ws.get_mut().set_nonblocking(false);
    let _ = ws.get_mut().set_read_timeout(Some(TICK));

    // the Mac takes phones only while available; otherwise the phone is told why, as the relay tells it
    let (state, at) = *inner.state.lock_or_recover();
    if state != HostState::Available {
        let _ = ws.send(Message::Text(json!({"t": "host", "v": 1, "state": state.word(), "at": at}).to_string().into()));
        return close_with(&mut ws, close::HOST_UNAVAILABLE, "host_unavailable");
    }

    // one socket a device: a newer hello replaces the older socket, and the page hears the old stream close first
    // The channel counts nothing itself: `tell` bounds what waits in it by bytes, through `queued`.
    let (tx, rx) = mpsc::channel::<Out>();
    let queued = Arc::new(AtomicUsize::new(0));
    let quiet = Arc::new(AtomicBool::new(false));
    let shut = socket.clone();
    let stream = {
        let mut phones = inner.phones.lock_or_recover();
        if inner.stop.load(Ordering::SeqCst) { return; }
        let old: Vec<u32> = phones.iter().filter(|(_, p)| p.device == device).map(|(s, _)| *s).collect();
        for s in old {
            if let Some(p) = phones.remove(&s) {
                p.quiet.store(true, Ordering::SeqCst);
                tell(&p, Out::Close(close::REPLACED, "replaced"));
                inner.events.close(s, "replaced");
            }
        }
        if phones.len() >= PHONES_MAX {
            drop(phones);
            return close_with(&mut ws, close::OVER_BUDGET, "over_budget");
        }
        let s = new_stream(&phones);
        phones.insert(s, Phone { device: device.clone(), tx, queued: queued.clone(), quiet: quiet.clone(), socket });
        s
    };
    // A send the write buffer cannot take: the peer has left `WRITE_BUFFER_MAX` bytes unread, so it is not reading.
    let full = |sent: tungstenite::Result<()>| matches!(sent, Err(tungstenite::Error::WriteBufferFull(_)));
    inner.events.open(stream, &device);
    if ws.send(Message::Text(json!({"t": "ready", "v": 1}).to_string().into())).is_err() {
        return finish(inner, stream, &quiet, "closed");
    }
    let _ = ws.get_mut().set_read_timeout(Some(TICK));

    let mut seen = Instant::now();
    let reason = loop {
        match ws.read() {
            Ok(Message::Binary(b)) => {
                seen = Instant::now();
                if b.len() > MAX_PAYLOAD {
                    close_with(&mut ws, close::TOO_LARGE, "too_large");
                    break "too_large";
                }
                inner.events.frame(stream, &b);
            }
            Ok(Message::Text(t)) if t.as_str() == "ping" => {
                seen = Instant::now();
                if full(ws.send(Message::Text("pong".into()))) {
                    let _ = shut.shutdown(Shutdown::Both);
                    break "slow";
                }
            }
            Ok(Message::Text(_)) => {
                close_with(&mut ws, close::BAD_REQUEST, "bad_request");
                break "bad_request";
            }
            Ok(Message::Ping(_)) | Ok(Message::Pong(_)) | Ok(Message::Frame(_)) => seen = Instant::now(),
            Ok(Message::Close(_)) => break "closed",
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(tungstenite::Error::Capacity(_)) => {
                close_with(&mut ws, close::TOO_LARGE, "too_large");
                break "too_large";
            }
            Err(_) => break "closed",
        }
        let mut closing = None;
        let mut slow = false;
        while let Ok(out) = rx.try_recv() {
            queued.fetch_sub(out.cost(), Ordering::SeqCst);
            let sent = match out {
                Out::Frame(f) => ws.send(Message::Binary(f.into())),
                Out::Text(t) => ws.send(Message::Text(t.into())),
                Out::Close(code, why) => {
                    closing = Some((code, why));
                    break;
                }
            };
            if full(sent) {
                slow = true;
                break;
            }
        }
        if slow {
            // No close frame: there is no room to write one, and a peer that reads nothing would not read it.
            let _ = shut.shutdown(Shutdown::Both);
            break "slow";
        }
        let _ = ws.flush();
        if let Some((code, why)) = closing {
            close_with(&mut ws, code, why);
            break why;
        }
        if seen.elapsed() >= inner.idle {
            close_with(&mut ws, close::NORMAL, "idle");
            break "idle";
        }
    };
    finish(inner, stream, &quiet, reason);
}

/// The phone on `stream` is gone: it leaves the door, and the page hears it unless the page or a newer socket closed it.
fn finish(inner: &Arc<Inner>, stream: u32, quiet: &AtomicBool, reason: &str) {
    let mut phones = inner.phones.lock_or_recover();
    let ours = phones.get(&stream).is_some_and(|p| std::ptr::eq(p.quiet.as_ref(), quiet));
    if ours {
        phones.remove(&stream);
    }
    drop(phones);
    if !quiet.load(Ordering::SeqCst) {
        inner.events.close(stream, reason);
    }
}

/// What the page would be handed, kept in a list for a test to read. Shared with `local_door.rs`'s tests.
#[cfg(test)]
#[derive(Default)]
pub(crate) struct Heard(Mutex<Vec<String>>);

#[cfg(test)]
impl DoorEvents for Heard {
    fn open(&self, stream: u32, device: &str) {
        self.0.lock().unwrap().push(format!("open {stream} {device}"));
    }
    fn frame(&self, stream: u32, payload: &[u8]) {
        self.0.lock().unwrap().push(format!("frame {stream} {}", String::from_utf8_lossy(payload)));
    }
    fn close(&self, stream: u32, reason: &str) {
        self.0.lock().unwrap().push(format!("close {stream} {reason}"));
    }
}

#[cfg(test)]
impl Heard {
    pub(crate) fn all(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }

    pub(crate) fn wait(&self, n: usize) -> Vec<String> {
        for _ in 0..200 {
            if self.all().len() >= n {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        self.all()
    }

    /// Whether `n` lines were heard within `limit`, looking at their count only: a test of many large frames would copy
    /// megabytes at each look.
    pub(crate) fn wait_count(&self, n: usize, limit: Duration) -> bool {
        let until = Instant::now() + limit;
        while self.0.lock().unwrap().len() < n {
            if Instant::now() >= until {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        true
    }
}

#[cfg(test)]
impl Door {
    /// A local door on a loopback listener, standing in for a private interface that a test cannot bind: the tests must not
    /// open a port on this machine's real network. Everything after the bind is the door `start_local` makes, `local` set,
    /// with loopback standing in for a private peer address too (`private_address` itself refuses loopback).
    pub(crate) fn stand_in(wait: Duration, idle: Duration) -> (Door, Arc<Heard>) {
        Door::stand_in_with(wait, idle, Hellos::default())
    }

    /// `stand_in` with the record of hellos the doors before it took, as the local road's switch hands each door it makes.
    pub(crate) fn stand_in_with(wait: Duration, idle: Duration, hellos: Hellos) -> (Door, Arc<Heard>) {
        let heard = Arc::new(Heard::default());
        (Door::stand_in_for(heard.clone(), wait, idle, hellos), heard)
    }

    /// `stand_in_with` handing its events to `events` (the shell's end of the streams, in `remote_door_link.rs`'s tests).
    pub(crate) fn stand_in_for(events: Arc<dyn DoorEvents>, wait: Duration, idle: Duration, hellos: Hellos) -> Door {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        Door::from_listeners(vec![listener], &"A".repeat(43), "", events, wait, true, idle, |ip| ip.is_loopback(), hellos).unwrap()
    }
}

/// Whether nothing accepts a connection at `addr` any more, for a test of a door that has let go of its port, waiting up to
/// five seconds for that. A connection that is still accepted is not always a door that kept its listener: on a busy machine
/// another test may have forked a child that has not yet run its exec, and until then the child holds a copy of every
/// descriptor of this process, a listener's too. A door that really keeps its listener keeps it for good, so a connection
/// still accepted after five seconds is the failure the tests look for. This asks for what the door promises (nothing
/// listens) and not for a bind of the same port, which can be refused for reasons that are no fault of the door: another
/// program's socket may sit on the freed port, and macOS hands ephemeral ports out in sequence.
#[cfg(test)]
pub(crate) fn nothing_listens(addr: SocketAddr) -> bool {
    nothing_listens_within(addr, Duration::from_secs(5))
}

/// `nothing_listens` with a wait of its own, so that a test can show in a moment that the check still fails for a port that
/// keeps its listener (item 295): a check that answered true whatever the port held would pass every test that asks it.
#[cfg(test)]
fn nothing_listens_within(addr: SocketAddr, wait: Duration) -> bool {
    let until = Instant::now() + wait;
    loop {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_err() {
            return true;
        }
        if Instant::now() >= until {
            return false;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

// ---- the app's door ---------------------------------------------------------------------------------------------------

/// Serializes road changes so a stale proxy is removed before a listener is replaced or rebound.
#[derive(Default)]
struct Road {
    door: Mutex<Option<Door>>,
    exiting: AtomicBool,
    /// One more at each turn off, under the door's lock. A turn on counts it when its command starts and binds nothing once
    /// it has moved: the command asks Tailscale first, and an off that finished meanwhile must not be followed by a door
    /// that nothing will turn off (the page drops the late answer).
    turn: AtomicU64,
}

impl Road {
    /// The turn a command starting now counts (`turn`).
    fn turn(&self) -> u64 {
        self.turn.load(Ordering::SeqCst)
    }

    fn on_with(&self, turn: u64, exe: Option<&std::path::Path>, port: u16, limit: Duration, bind: impl FnOnce() -> Result<Door, String>) -> Result<(), String> {
        let mut slot = self.door.lock_or_recover();
        if self.exiting.load(Ordering::SeqCst) {
            return Err("Manut AI is quitting".into());
        }
        if self.turn() != turn {
            return Err(crate::remote_channel::word::CLOSED.into());
        }
        // A crash can leave --bg pointing here. Remove it even if binding will fail, before any new hello can arrive.
        crate::tailscale_serve::serve_off_with(exe, port, limit)?;
        if let Some(old) = slot.take() {
            old.stop();
        }
        let door = bind()?;
        if door.addr().port() != port {
            return Err("the door is not on its own port".into());
        }
        crate::tailscale_serve::serve_on_with(exe, port, limit)?;
        *slot = Some(door);
        Ok(())
    }

    /// Attaches `page` to the running door when it serves `host_id` from `origin`: the door a reload of the page left. None
    /// with no such door, or while quitting.
    /// `page` is the page the command came from (`remote_door_link::page_now`): a page that has gone since attaches nothing.
    /// `serve` makes sure Tailscale still serves the door's port, under the door's lock and before anything is handed over:
    /// the entry can be removed while the listener stays (`tailscale serve reset`, another app), and a page told the road is
    /// on would show phones an address that leads nowhere. Its refusal is the answer, and the door and its sessions stay.
    fn attach(&self, host_id: &str, origin: &str, page: u64, serve: impl FnOnce() -> Result<(), String>, sink: crate::remote_streams::Sink) -> Result<Option<crate::remote_streams::Snapshot>, String> {
        let slot = self.door.lock_or_recover();
        if self.exiting.load(Ordering::SeqCst) {
            return Ok(None);
        }
        let Some(hub) = slot.as_ref().filter(|d| d.serves(host_id, origin)).and_then(|d| d.hub()) else { return Ok(None) };
        // The page tells this refusal from a fresh start that failed by its prefix: a refused reuse must leave the running door
        // and its phones' sessions alone, where a failed fresh start is cleaned up (CodeRabbit on #926).
        serve().map_err(|e| format!("{}{e}", crate::remote_door_link::DOOR_KEPT))?;
        Ok(hub.attach_from(page, sink))
    }

    fn off_with(&self, off: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        let mut slot = self.door.lock_or_recover();
        self.turn.fetch_add(1, Ordering::SeqCst);
        let served = off();
        slot.take();
        served
    }

    /// Both quit paths may arrive here. The worker owns the listener until off finishes; the event loop waits only once.
    fn shutdown_with(self: &Arc<Self>, off: impl FnOnce() -> Result<(), String> + Send + 'static, wait: Duration) -> Result<(), String> {
        if self.exiting.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        let road = self.clone();
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new().name("remote-door-exit".into()).spawn(move || {
            let mut slot = road.door.lock_or_recover();
            let result = if slot.is_some() { off() } else { Ok(()) };
            slot.take();
            let _ = tx.send(result);
        }).map_err(|_| "the door could not be stopped".to_string())?;
        rx.recv_timeout(wait).map_err(|_| "the door did not stop before quit".to_string())?
    }
}

static ROAD: LazyLock<Arc<Road>> = LazyLock::new(|| Arc::new(Road::default()));

/// A quit must finish even if another road change holds the lock or a CLI leaves its output pipe open.
const EXIT_WAIT: Duration = Duration::from_secs(2);

pub fn shutdown() {
    let _ = ROAD.shutdown_with(|| crate::tailscale_serve::serve_off_on_exit(crate::tailscale_serve::DOOR_PORT), EXIT_WAIT);
}

/// What turning the road on gives the page: the Mac's name on the tailnet and the door's port, for the pairing code, and
/// the phones' sessions still open on a door a reload of the page left running, with what waited for the page.
#[derive(serde::Serialize)]
pub struct DoorOn {
    pub name: String,
    pub port: u16,
    pub attached: crate::remote_door_link::Attached,
}

/// Every door command answers main's page only, and none opens a door while the switch is off (read at the moment of use).
fn door_allowed(webview: &tauri::Webview) -> Result<(), String> {
    crate::remote_relay::main_only(webview)?;
    if !crate::remote_keys::gate().is_on() {
        return Err(crate::remote_channel::word::OFF.into());
    }
    Ok(())
}

/// The running door's hub, for the page's commands: refused (`closed`) with no door.
fn hub() -> Result<Arc<crate::remote_door_link::Hub>, String> {
    ROAD.door.lock_or_recover().as_ref().and_then(|d| d.hub().cloned()).ok_or_else(|| crate::remote_channel::word::CLOSED.to_string())
}

/// Bounded before decoding, so an oversized argument is never decoded whole.
pub(crate) fn from_b64(text: &str, max: usize) -> Result<zeroize::Zeroizing<Vec<u8>>, String> {
    if text.len() > max.div_ceil(3) * 4 {
        return Err(crate::remote_channel::word::TOO_LARGE.into());
    }
    data_encoding::BASE64.decode(text.as_bytes()).map(zeroize::Zeroizing::new).map_err(|_| crate::remote_channel::word::MALFORMED.into())
}

/// The running door's hub without waiting: these two run on the event loop, and a road change holds the door's lock while
/// the Tailscale CLI runs, for up to `tailscale::LIMIT`. While it is held, None. Neither caller needs the wait: a page that
/// cannot be reached is let go of by the hub at its next event, and a session the switch ended is refused at its next frame,
/// since the session table was reset first.
fn hub_now() -> Option<Arc<crate::remote_door_link::Hub>> {
    let slot = match ROAD.door.try_lock() {
        Ok(slot) => slot,
        Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
        Err(std::sync::TryLockError::WouldBlock) => return None,
    };
    slot.as_ref().and_then(|d| d.hub().cloned())
}

/// Main's page began loading another: the door's streams let go of its channel and queue for the next (item 206g).
pub fn detach_page() {
    if let Some(hub) = hub_now() {
        hub.detach();
    }
}

/// The switch went off, or a different origin was kept: every phone's stream on the door ends; the door stays, and refuses
/// every hello until the switch is on again.
pub fn end_sessions() {
    if let Some(hub) = hub_now() {
        hub.end_all();
    }
}

/// Settings, Sharing and access, the Tailscale road switched on: only from main's page, only while the switch is on, and
/// only when Tailscale says this Mac is ready (HTTPS certificates on), the door starts on 127.0.0.1 and Tailscale serves it
/// on the door's one port. If serving fails, the door stops again, so a door is never left listening with no road to it. A
/// door already running for the same host and origin is the one a reload of the page left: the page attaches to it, and
/// every phone on it goes on.
#[tauri::command]
pub async fn tailscale_door_on(webview: tauri::Webview, host_id: String, origin: String, on_event: tauri::ipc::Channel<Value>) -> Result<DoorOn, String> {
    // The page this came from and the road's turn, counted before anything waits: a reload while Tailscale is asked makes
    // the page another's, and a turn off meanwhile means nothing is bound.
    let page = crate::remote_door_link::page_now();
    let turn = ROAD.turn();
    door_allowed(&webview)?;
    tauri::async_runtime::spawn_blocking(move || {
        let crate::tailscale::Tailscale::Ready { name } = crate::tailscale::read() else {
            return Err("Tailscale is not ready on this Mac".to_string());
        };
        // Read again after asking Tailscale, which can take a while: a switch turned off meanwhile opens nothing.
        if !crate::remote_keys::gate().is_on() {
            return Err(crate::remote_channel::word::OFF.into());
        }
        let port = crate::tailscale_serve::DOOR_PORT;
        let exe = crate::tailscale_serve::cli();
        let serve = || crate::tailscale_serve::serve_on_with(exe.as_deref(), port, crate::tailscale::LIMIT);
        if let Some(attached) = ROAD.attach(&host_id, &origin, page, serve, crate::remote_door_link::page_sink(on_event.clone(), page))? {
            return Ok(DoorOn { name, port, attached: attached.into() });
        }
        let hub = crate::remote_door_link::Hub::new(Arc::new(crate::remote_door_link::ShellEnv));
        // A page that has gone since makes no door either: the page that replaced it asks for its own.
        let attached = hub.attach_from(page, crate::remote_door_link::page_sink(on_event, page)).ok_or(crate::remote_channel::word::CLOSED)?;
        ROAD.on_with(turn, exe.as_deref(), port, crate::tailscale::LIMIT, || {
            // Read again under the door's lock: a switch turned off while Tailscale was asked binds nothing.
            if !crate::remote_keys::gate().is_on() {
                return Err(crate::remote_channel::word::OFF.into());
            }
            Ok(Door::start(SocketAddr::from(([127, 0, 0, 1], port)), &host_id, &origin, hub.clone())?.with_hub(hub.clone()))
        })?;
        Ok(DoorOn { name, port, attached: attached.into() })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The Tailscale road switched off: Tailscale stops serving the door's port (only that entry), and the door closes every
/// phone and stops listening, ending every session it held.
#[tauri::command]
pub async fn tailscale_door_off(webview: tauri::Webview) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    tauri::async_runtime::spawn_blocking(|| {
        ROAD.off_with(|| crate::tailscale_serve::serve_off(crate::tailscale_serve::DOOR_PORT))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The devices that may come in, as the page has them now (`Door::set_devices`).
#[tauri::command]
pub fn door_devices<R: tauri::Runtime>(webview: tauri::Webview<R>, devices: Vec<DeviceEntry>) -> Result<bool, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(ROAD.door.lock_or_recover().as_ref().map(|d| d.set_devices(&devices)).is_some())
}

/// What a new phone is told (`Door::set_status`).
#[tauri::command]
pub fn door_status<R: tauri::Runtime>(webview: tauri::Webview<R>, state: HostState) -> Result<bool, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(ROAD.door.lock_or_recover().as_ref().map(|d| d.set_status(state)).is_some())
}

/// One whole message (standard base64) for the phone whose session `session` is open on `stream`, sealed in the shell.
#[tauri::command]
pub async fn door_message(webview: tauri::Webview, stream: u32, session: u64, message: String) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = from_b64(&message, crate::remote_channel::MAX_MESSAGE_BYTES)?;
        hub()?.page_message(stream, session, &bytes).map_err(String::from)
    })
    .await
    .map_err(|_| crate::remote_channel::word::INVALID.to_string())?
}

/// Ends one stream the page was handed; false for any other.
#[tauri::command]
pub fn door_close<R: tauri::Runtime>(webview: tauri::Webview<R>, stream: u32) -> Result<bool, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(hub().is_ok_and(|h| h.page_close(stream)))
}
#[cfg(test)]
mod tests {
    use super::*;
    use tungstenite::client::IntoClientRequest;

    const HOST: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const ORIGIN: &str = "https://dev.manut.xyz";
    const DEVICE: &str = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
    const OTHER: &str = "11111111-2222-3333-4444-555555555555";

    fn token(n: u8) -> ([u8; 32], String, String) {
        let t = [n; 32];
        let hash: [u8; 32] = Sha256::digest(t).into();
        (t, data_encoding::BASE64URL_NOPAD.encode(&t), data_encoding::BASE64URL_NOPAD.encode(&hash))
    }

    /// Item 206g: a page that reloaded attaches to the running door, so its phones' sessions go on, but only for the same
    /// host and origin, and never while the app quits.
    #[test]
    fn a_page_that_reloaded_attaches_to_the_running_door_only_for_its_host_and_origin() {
        let road = Road::default();
        let sink = || -> crate::remote_streams::Sink { Box::new(|_| true) };
        let page = crate::remote_door_link::page_now();
        assert!(road.attach(HOST, ORIGIN, page, || Ok(()), sink()).unwrap().is_none(), "no door yet");
        let hub = crate::remote_door_link::Hub::new(Arc::new(crate::remote_door_link::ShellEnv));
        *road.door.lock().unwrap() = Some(Door::start(SocketAddr::from(([127, 0, 0, 1], 0)), HOST, ORIGIN, hub.clone()).unwrap().with_hub(hub));
        assert!(road.attach(HOST, "https://manut.xyz", page, || Ok(()), sink()).unwrap().is_none(), "another origin");
        assert!(road.attach(&"B".repeat(43), ORIGIN, page, || Ok(()), sink()).unwrap().is_none(), "another host");
        assert!(road.attach(HOST, ORIGIN, page, || Ok(()), sink()).unwrap().is_some());
        assert!(road.attach(HOST, &format!("{ORIGIN}/"), page, || Ok(()), sink()).unwrap().is_some(), "the origin in its one spelling");
        road.exiting.store(true, Ordering::SeqCst);
        assert!(road.attach(HOST, ORIGIN, page, || Ok(()), sink()).unwrap().is_none(), "not while quitting");
    }

    fn door(heard: &Arc<Heard>, wait: Duration) -> Door {
        let d = Door::start_with(SocketAddr::from(([127, 0, 0, 1], 0)), HOST, ORIGIN, heard.clone(), wait).unwrap();
        let (_, _, h1) = token(1);
        let (_, _, h2) = token(2);
        d.set_devices(&[DeviceEntry { id: DEVICE.into(), token_hash: h1 }, DeviceEntry { id: OTHER.into(), token_hash: h2 }]);
        d
    }

    type Client = WebSocket<TcpStream>;

    fn dial(d: &Door, path: &str, origin: Option<&str>) -> Result<Client, String> {
        let mut req = format!("ws://{}{path}", d.addr()).into_client_request().unwrap();
        if let Some(o) = origin {
            req.headers_mut().insert("Origin", o.parse().unwrap());
        }
        let tcp = TcpStream::connect(d.addr()).map_err(|e| e.to_string())?;
        tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        tungstenite::client(req, tcp).map(|(ws, _)| ws).map_err(|e| e.to_string())
    }

    fn route() -> String {
        format!("/relay/v1/hosts/{HOST}/phone")
    }

    fn local_door(wait: Duration, idle: Duration) -> (Door, Arc<Heard>) {
        // A stand-in interface uses loopback; production goes through start_local's private-address check.
        let (d, heard) = Door::stand_in(wait, idle);
        let (_, _, hash) = token(1);
        d.set_devices(&[DeviceEntry { id: DEVICE.into(), token_hash: hash }]);
        (d, heard)
    }

    /// The SHA-256 of `token(n)`: what the page hands the desktop's shell, and the key of a local hello's proof.
    fn key(n: u8) -> [u8; 32] {
        Sha256::digest(token(n).0).into()
    }

    fn nonce() -> [u8; 32] {
        random32().expect("the system's random source")
    }

    /// A local hello as the desktop's shell says it, for `device` with the key of `token(n)`, to this door, at `ts`, with a
    /// nonce of its own.
    fn proof(device: &str, n: u8, ts: u64) -> String {
        local_hello(HOST, device, &key(n), ts, &nonce())
    }

    fn local_hi(ws: &mut Client, device: &str, n: u8) {
        ws.send(Message::Text(proof(device, n, now_secs()).into())).unwrap();
    }

    // ---- the local network's door (item 108j, R9) ----------------------------------------------------------------------
    // A test cannot bind this machine's real private address, so a stand-in door listens on loopback (`Door::stand_in`) and
    // the rules are tried on it; what keeps the door off every other address is `start_local`'s check, tried on its own.

    /// What a socket got from the door when it waited for an answer.
    #[derive(Debug, PartialEq)]
    enum Reply {
        /// Closed with end of file or a reset: the door said nothing at all.
        Silence,
        /// Anything else the door sent first, a close frame included.
        Said(String),
        /// Still open when the wait ran out.
        Open,
    }

    fn listen(ws: &mut Client, wait: Duration) -> Reply {
        let _ = ws.get_mut().set_read_timeout(Some(Duration::from_millis(25)));
        let until = Instant::now() + wait;
        while Instant::now() < until {
            match ws.read() {
                Ok(m) => return Reply::Said(format!("{m:?}")),
                Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => continue,
                Err(_) => return Reply::Silence,
            }
        }
        Reply::Open
    }

    /// Waits up to 3 seconds for `check`, so a test does not depend on how busy the machine is.
    fn until(check: impl Fn() -> bool) -> bool {
        for _ in 0..300 {
            if check() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        check()
    }

    fn waiting(d: &Door) -> usize {
        d.inner.unauth.lock().unwrap().len()
    }

    #[test]
    fn the_local_door_refuses_to_bind_a_wildcard_loopback_public_address_or_another_port() {
        let refused = [
            // the wildcards, which would open the door on every network this machine is on
            "0.0.0.0:47101", "[::]:47101",
            // loopback is the tailnet door's, not this one's
            "127.0.0.1:47101", "[::1]:47101",
            // public addresses, IPv4 and IPv6, and Tailscale's own range
            "8.8.8.8:47101", "1.1.1.1:47101", "[2001:4860:4860::8888]:47101", "[2001:db8::1]:47101", "100.64.0.1:47101", "[fc00::1]:47101", "[::ffff:192.168.1.1]:47101",
            // private, but not the one port
            "192.168.1.1:0", "192.168.1.1:80", "192.168.1.1:443", "192.168.1.1:47100", "10.0.0.1:47100", "[fd12::1]:47100",
        ];
        for addr in refused {
            let opened = Door::start_local(&[addr.parse().unwrap()], HOST, Arc::new(Heard::default()), Hellos::default());
            assert!(opened.is_err(), "{addr} must not open a door");
        }
        // an empty list opens nothing, and one bad address in a list refuses the whole of it
        assert!(Door::start_local(&[], HOST, Arc::new(Heard::default()), Hellos::default()).is_err());
        let mixed = ["192.168.1.1:47101".parse().unwrap(), "0.0.0.0:47101".parse().unwrap()];
        assert!(Door::start_local(&mixed, HOST, Arc::new(Heard::default()), Hellos::default()).is_err());
        // and a host id that is not one opens nothing
        assert!(Door::start_local(&["192.168.1.1:47101".parse().unwrap()], "short", Arc::new(Heard::default()), Hellos::default()).is_err());
    }

    #[test]
    fn a_local_door_answers_nothing_but_a_good_hello() {
        let good = token(1).1;
        let mut padded: Value = serde_json::from_str(&proof(DEVICE, 1, now_secs())).unwrap();
        padded["pad"] = json!("x".repeat(HELLO_MAX));
        let mut wrong_version: Value = serde_json::from_str(&proof(DEVICE, 1, now_secs())).unwrap();
        wrong_version["v"] = json!(2);
        let messages = [
            ("a ping, which the tailnet's door would answer", Message::Text("ping".into())),
            ("a WebSocket ping frame", Message::Ping(vec![1, 2, 3].into())),
            ("a WebSocket pong frame", Message::Pong(vec![1].into())),
            ("binary", Message::Binary(vec![1, 2, 3].into())),
            ("words", Message::Text("hello?".into())),
            ("a hello with no device or proof", Message::Text("{\"t\":\"hello\",\"v\":1}".into())),
            ("a hello with the wrong version", Message::Text(wrong_version.to_string().into())),
            // the relay's hello, with the right token: on this road the token is never taken, not even a good one
            ("the relay's hello", Message::Text(json!({"t": "hello", "v": 1, "device": DEVICE, "token": good}).to_string().into())),
            ("a hello whose proof was made with another key", Message::Text(proof(DEVICE, 9, now_secs()).into())),
            ("a hello of a device the door does not know", Message::Text(proof(OTHER, 1, now_secs()).into())),
            ("a good hello padded past what a hello needs", Message::Text(padded.to_string().into())),
            ("a large frame", Message::Binary(vec![7u8; 40_000].into())),
        ];
        for (what, message) in messages {
            let (d, heard) = local_door(Duration::from_secs(5), IDLE);
            let mut ws = dial(&d, &route(), None).unwrap();
            // the frame may be refused before the end of it is read, and a socket that is already shut then fails to send
            let _ = ws.send(message);
            assert_eq!(listen(&mut ws, Duration::from_secs(3)), Reply::Silence, "{what}: no pong, no close code, no word");
            assert!(heard.all().is_empty(), "{what}: the page was told of a device that proved nothing");
            assert!(until(|| waiting(&d) == 0), "{what}: it still holds a waiting place");
        }
        // the same door lets the same device in with a good hello: it is the refusal that was tested, not a broken door
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        let mut ws = dial(&d, &route(), None).unwrap();
        local_hi(&mut ws, DEVICE, 1);
        assert_eq!(next(&mut ws), r#"{"t":"ready","v":1}"#);
        assert!(heard.wait(1)[0].starts_with("open "));
    }

    #[test]
    fn a_local_door_refuses_a_browser_page_a_wrong_route_and_a_query_before_any_hello() {
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        // any Origin at all: a browser always sends one, and the desktop's own socket never does
        assert!(dial(&d, &route(), Some(ORIGIN)).is_err());
        assert!(dial(&d, &route(), Some("http://192.168.1.50")).is_err());
        assert!(dial(&d, &route(), Some("null")).is_err());
        assert!(dial(&d, "/relay/v1/hosts/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB/phone", None).is_err());
        assert!(dial(&d, "/", None).is_err());
        assert!(dial(&d, &format!("{}?x=1", route()), None).is_err());
        assert!(heard.all().is_empty());
        assert!(until(|| waiting(&d) == 0));
        // without an Origin and on the route it is let in to say its hello
        assert!(dial(&d, &route(), None).is_ok());
    }

    /// One raw HTTP upgrade request on a plain socket, and what the door sent back: the bytes, and whether the socket had
    /// ended (a clean end or a reset) rather than gone quiet when the wait ran out.
    fn raw_upgrade(d: &Door, path: &str, extra: &str) -> (Vec<u8>, bool) {
        use std::io::{Read, Write};
        let mut socket = TcpStream::connect(d.addr()).unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let request = format!(
            "GET {path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n{extra}\r\n"
        );
        let _ = socket.write_all(request.as_bytes());
        let mut got = Vec::new();
        let mut chunk = [0u8; 512];
        loop {
            match socket.read(&mut chunk) {
                Ok(0) => return (got, true),
                Ok(n) => {
                    got.extend_from_slice(&chunk[..n]);
                    if got.windows(4).any(|w| w == b"\r\n\r\n") || got.len() > 4096 {
                        return (got, false);
                    }
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => return (got, false),
                Err(_) => return (got, true),
            }
        }
    }

    #[test]
    fn a_local_door_answers_a_request_it_will_not_upgrade_with_nothing_at_all() {
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        // the control: the same request, on the route and with no Origin, is upgraded, so the silence below is the refusal's
        let (said, _) = raw_upgrade(&d, &route(), "");
        assert!(said.starts_with(b"HTTP/1.1 101"), "a good request is upgraded: {:?}", String::from_utf8_lossy(&said));
        let other = "/relay/v1/hosts/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB/phone";
        let refused: [(&str, String, &str); 6] = [
            ("another host's route", other.to_string(), ""),
            ("the root", "/".to_string(), ""),
            ("a query on the route", format!("{}?x=1", route()), ""),
            ("a page's Origin", route(), "Origin: https://dev.manut.xyz\r\n"),
            ("a local page's Origin", route(), "Origin: http://192.168.1.50\r\n"),
            ("the Origin null", route(), "Origin: null\r\n"),
        ];
        for (what, path, extra) in refused {
            let (said, ended) = raw_upgrade(&d, &path, extra);
            assert!(said.is_empty(), "{what}: the door sent {:?}, not nothing", String::from_utf8_lossy(&said));
            assert!(ended, "{what}: the socket was left open, not ended");
        }
        assert!(heard.all().is_empty());
        assert!(until(|| waiting(&d) == 0), "a refused request keeps no waiting place");
    }

    #[test]
    fn turning_a_local_door_off_closes_every_socket_whatever_it_is_doing() {
        use std::io::{Read, Write};
        let (d, heard) = local_door(Duration::from_secs(8), IDLE);
        // one device that is in, one upgraded and waiting for its hello, one half-way through its upgrade, one bare
        let mut inside = dial(&d, &route(), None).unwrap();
        local_hi(&mut inside, DEVICE, 1);
        assert!(next(&mut inside).contains("ready"));
        let mut upgraded = dial(&d, &route(), None).unwrap();
        let mut partial = TcpStream::connect(d.addr()).unwrap();
        partial.write_all(b"GET /relay").unwrap();
        let mut bare = TcpStream::connect(d.addr()).unwrap();
        assert!(until(|| waiting(&d) == 2 + 1));
        let addr = d.addr();
        d.stop();
        // the places the waiting sockets held are given up in the call that turns the switch off, not whenever each socket's
        // own thread next looks at the switch
        assert_eq!(waiting(&d), 0, "the waiting places outlived the switch");
        // each one ends, at once and without a word
        assert_eq!(listen(&mut inside, Duration::from_secs(3)), Reply::Silence);
        assert_eq!(listen(&mut upgraded, Duration::from_secs(3)), Reply::Silence);
        for socket in [&mut partial, &mut bare] {
            socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            match socket.read(&mut [0u8; 8]) {
                Ok(0) => {}
                Ok(n) => panic!("a closed door sent {n} bytes"),
                Err(e) => assert!(!matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut), "still open: {e}"),
            }
        }
        assert_eq!(waiting(&d), 0);
        // the page hears the device's stream end once, and the port is free again
        assert!(until(|| heard.all().iter().any(|l| l.starts_with("close "))));
        assert_eq!(heard.all().iter().filter(|l| l.starts_with("close ")).count(), 1);
        assert!(nothing_listens(addr), "the door still accepts connections after the switch went off");
    }

    /// Item 295: the off tests of this door and of the local door (`local_door.rs`) ask `nothing_listens`, so it must still fail
    /// for a port whose listener stays, and pass once the listener has gone. A door that kept its listener keeps it for good.
    #[test]
    fn nothing_listens_fails_for_a_listener_that_stays_and_passes_once_it_is_gone() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let started = Instant::now();
        assert!(!nothing_listens_within(addr, Duration::from_millis(300)), "a port with a listener on it was taken for a closed one");
        assert!(started.elapsed() >= Duration::from_millis(300), "it gave up before its wait was over: {:?}", started.elapsed());
        drop(listener);
        assert!(nothing_listens(addr), "a port nobody listens on was taken for an open one");
    }

    /// Item 295, what the local door's off test met on CI's macOS runner (items 204 and 241, 2 Dec 2026). A program another
    /// test forks holds a copy of every descriptor this process has until it runs its own program, a listener's too, so a
    /// port whose door has let go still answers for a moment. `try_clone` leaves the same copy here, held for 700 ms: the one
    /// connect that test used to make found the port open, and `nothing_listens` waits for the copy to go.
    #[test]
    fn nothing_listens_waits_out_a_copy_of_the_listener_that_a_forked_program_still_holds() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let copy = listener.try_clone().unwrap();
        drop(listener);
        assert!(TcpStream::connect_timeout(&addr, Duration::from_secs(2)).is_ok(), "the copy did not keep the port open");
        let began = Instant::now();
        let letting_go = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(700));
            drop(copy);
        });
        assert!(nothing_listens(addr), "the port was still open after the copy went");
        assert!(began.elapsed() >= Duration::from_millis(700), "the port was taken for closed while the copy was held: {:?}", began.elapsed());
        letting_go.join().unwrap();
    }

    /// Whether the far end of `socket` was ended (end of file or a reset) within three seconds.
    fn ended(socket: &mut TcpStream) -> bool {
        use std::io::Read;
        socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        match socket.read(&mut [0u8; 8]) {
            Ok(0) => true,
            Ok(n) => panic!("a refused socket was sent {n} bytes"),
            Err(e) => !matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut),
        }
    }

    /// Whether `socket` is still held open, with nothing said to it.
    fn held_open(socket: &mut TcpStream) -> bool {
        use std::io::Read;
        socket.set_read_timeout(Some(Duration::from_millis(50))).unwrap();
        matches!(socket.read(&mut [0u8; 8]), Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut))
    }

    /// A connected pair of sockets on loopback: the door's end and the peer's.
    fn pair() -> (TcpStream, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let peer = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        (listener.accept().unwrap().0, peer)
    }

    /// Whether `place`'s socket still holds its place in `d`'s pool.
    fn in_pool(d: &Door, place: &Unauth) -> bool {
        let mine = place.socket.clone().unwrap();
        d.inner.unauth.lock().unwrap().iter().any(|(s, _, _)| Arc::ptr_eq(s, &mine))
    }

    /// The pool's own rules, with the address each socket came from, and when, set by the test: a loopback test cannot come
    /// from more than one address, and these rules are about many. The accept loop's part, that it hands the pool each
    /// peer's real address, is a later test's.
    #[test]
    fn a_local_door_holds_at_most_eight_sockets_before_a_hello_and_four_from_any_one_address() {
        assert_eq!((UNAUTH_MAX, PEER_WAITING_MAX), (8, 4));
        let (d, heard) = local_door(Duration::from_secs(30), IDLE);
        let from = |n: u8| IpAddr::from([192, 168, 1, n]);
        let t0 = Instant::now();
        let mut held = Vec::new();
        // twelve sockets from twelve addresses at once: eight are held, and with none of the eight waiting `EVICT_AFTER`
        // yet, the four after them are refused rather than push one of the eight out (item 108m)
        for n in 0..12u8 {
            let (door_end, peer) = pair();
            let place = Unauth::admit_at(&d.inner, &door_end, from(10 + n), t0);
            assert_eq!(place.is_some(), (n as usize) < UNAUTH_MAX, "socket {n} of twelve addresses");
            held.push((place, peer));
            assert_eq!(waiting(&d), (n as usize + 1).min(UNAUTH_MAX));
        }
        for (_, peer) in &mut held[..UNAUTH_MAX] {
            assert!(held_open(peer), "a held socket was closed");
        }
        drop(held);
        assert!(until(|| waiting(&d) == 0));
        // one address that opens six: four places, and the fifth and sixth refused, with nothing taken from the four
        let device = from(66);
        let mut flood = Vec::new();
        for n in 0..6 {
            let (door_end, peer) = pair();
            let place = Unauth::admit(&d.inner, &door_end, device);
            assert_eq!(place.is_some(), n < PEER_WAITING_MAX, "socket {n} of one address");
            flood.push((place, peer));
        }
        assert_eq!(waiting(&d), PEER_WAITING_MAX);
        // so one device cannot evict a paired desktop's socket, however many it opens: the pool never fills for it
        let (door_end, mut desktop) = pair();
        let desktop_place = Unauth::admit(&d.inner, &door_end, from(20)).expect("the desktop's place");
        for _ in 0..20 {
            let (door_end, _peer) = pair();
            assert!(Unauth::admit(&d.inner, &door_end, device).is_none());
        }
        assert!(held_open(&mut desktop), "the desktop's waiting socket was evicted");
        assert_eq!(waiting(&d), PEER_WAITING_MAX + 1);
        drop(desktop_place);
        // the tailnet's door cannot tell its peers apart (all come from 127.0.0.1), so it has only the pool's own cap
        let tailnet = door(&Arc::new(Heard::default()), AUTH_WAIT);
        let places: Vec<_> = (0..UNAUTH_MAX).map(|_| Unauth::admit(&tailnet.inner, &pair().0, IpAddr::from([127, 0, 0, 1]))).collect();
        assert!(places.iter().all(Option::is_some));
        assert!(heard.all().is_empty());
    }

    #[test]
    fn a_source_group_is_one_address_since_every_device_on_a_home_network_shares_its_64() {
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        assert_eq!(source_group(ip("192.168.1.66")), ip("192.168.1.66"));
        assert_ne!(source_group(ip("192.168.1.66")), source_group(ip("192.168.1.67")));
        // an IPv4 address written as IPv6 is that IPv4 address, as `relaySourceGroup` reads it
        assert_eq!(source_group(ip("::ffff:192.168.1.66")), ip("192.168.1.66"));
        // two devices on one network have addresses in its one /64, and each is a group of its own, as it is not at the relay
        assert_eq!(source_group(ip("fd12:3456:789a:1:aaaa:bbbb:cccc:dddd")), ip("fd12:3456:789a:1:aaaa:bbbb:cccc:dddd"));
        assert_ne!(source_group(ip("fd12:3456:789a:1::1")), source_group(ip("fd12:3456:789a:1::2")));
        assert_ne!(source_group(ip("fe80::1")), source_group(ip("fe80::2")));
    }

    /// The review's case: on a network with IPv6, every device's address is in the network's one /64. Counted by /64, a
    /// neighbour's four silent sockets filled the group, and a desktop at another address in it was refused before any
    /// eviction. Counted by address, the neighbour holds its four and is refused a fifth, and the desktop gets its place and
    /// keeps it however long the neighbour goes on trying.
    #[test]
    fn a_neighbours_silent_sockets_in_the_desktops_own_64_never_keep_the_desktop_out() {
        let (d, heard) = local_door(Duration::from_secs(30), IDLE);
        let network = |n: u16| IpAddr::from([0xfd12, 0x3456, 0x789a, 0x1, 0, 0, 0, n]);
        let (neighbour, desktop_at) = (network(0x66), network(0x20));
        let mut silent = Vec::new();
        for n in 0..6 {
            let (door_end, peer) = pair();
            let place = Unauth::admit(&d.inner, &door_end, neighbour);
            assert_eq!(place.is_some(), n < PEER_WAITING_MAX, "the neighbour's socket {n}");
            silent.push((place, peer));
        }
        let (door_end, mut desktop) = pair();
        let place = Unauth::admit(&d.inner, &door_end, desktop_at).expect("the desktop, in the neighbour's /64, was refused");
        for _ in 0..20 {
            let (door_end, _peer) = pair();
            assert!(Unauth::admit(&d.inner, &door_end, neighbour).is_none());
        }
        assert!(held_open(&mut desktop), "the desktop's waiting socket was shut");
        assert_eq!(waiting(&d), PEER_WAITING_MAX + 1);
        drop(place);
        assert!(heard.all().is_empty());
    }

    /// One device holds more than one address: on a network with IPv6 an IPv4 one and several in the network's /64, and it
    /// may take more. A device that fills all 8 places from six of them keeps a paired desktop out only while every one of
    /// its sockets has waited less than `EVICT_AFTER`, which is what it would take to be in its hello. From the moment one
    /// has waited that long, the desktop's socket takes its place, and then stays however many more the device opens while
    /// it says its hello: each of the device's own old sockets gives way to its newer ones, and once none is old the device
    /// is refused. (The tailnet's door, whose every peer is 127.0.0.1, gives up its oldest at once.)
    #[test]
    fn a_device_that_fills_the_pool_gives_way_to_a_desktop_once_a_socket_of_its_has_waited_the_grace() {
        let (d, heard) = local_door(Duration::from_secs(30), IDLE);
        let network = |n: u16| IpAddr::from([0xfd12, 0x3456, 0x789a, 0x1, 0, 0, 0, n]);
        let addresses: Vec<IpAddr> = std::iter::once(IpAddr::from([192, 168, 1, 66])).chain((1..=5).map(network)).collect();
        let (t0, ms) = (Instant::now(), |n: u64| Duration::from_millis(n));
        let mut device = Vec::new();
        // the device fills the pool from its addresses, round and round, a millisecond apart
        for n in 0..UNAUTH_MAX {
            let (door_end, peer) = pair();
            device.push((Unauth::admit_at(&d.inner, &door_end, addresses[n % addresses.len()], t0 + ms(n as u64)), peer));
        }
        assert_eq!(waiting(&d), UNAUTH_MAX);
        // A desktop that comes while every one of them is young enough to be in its hello is refused, and nothing is shut
        // for it.
        let (door_end, _) = pair();
        assert!(Unauth::admit_at(&d.inner, &door_end, network(0x20), t0 + EVICT_AFTER - ms(1)).is_none());
        assert!(device.iter_mut().all(|(_, peer)| held_open(peer)));
        // From the moment the oldest has waited `EVICT_AFTER`, the desktop gets a place, and that socket is the one that goes.
        let (door_end, mut desktop) = pair();
        let t1 = t0 + EVICT_AFTER;
        let place = Unauth::admit_at(&d.inner, &door_end, network(0x20), t1).expect("the desktop's place");
        assert!(ended(&mut device[0].1), "the oldest socket was not the one given up");
        assert!(device[1..].iter().all(|(p, _)| in_pool(&d, p.as_ref().unwrap())));
        // It stays, however many more the device opens on any of its addresses while it says its hello.
        for n in 0..40u64 {
            let (door_end, peer) = pair();
            let more = Unauth::admit_at(&d.inner, &door_end, addresses[n as usize % addresses.len()], t1 + ms(1 + n));
            assert_eq!(more.is_some(), n < (UNAUTH_MAX - 1) as u64, "the device's socket {n} after the desktop");
            device.push((more, peer));
            assert!(in_pool(&d, &place), "the desktop's waiting socket was evicted by the device's socket {n} after it");
            assert_eq!(waiting(&d), UNAUTH_MAX);
        }
        assert!(held_open(&mut desktop), "the desktop's waiting socket was shut");
        drop(place);
        assert!(heard.all().is_empty());
        // the tailnet's door has one group, 127.0.0.1, so a ninth gives up the oldest, as it always did
        let tailnet = door(&Arc::new(Heard::default()), AUTH_WAIT);
        let mut places: Vec<_> = (0..=UNAUTH_MAX)
            .map(|_| {
                let (door_end, peer) = pair();
                (Unauth::admit(&tailnet.inner, &door_end, IpAddr::from([127, 0, 0, 1])).expect("a place"), peer)
            })
            .collect();
        assert!(ended(&mut places[0].1), "the tailnet door's oldest is still held");
        for (_, peer) in &mut places[1..] {
            assert!(held_open(peer), "a newer socket on the tailnet door was shut");
        }
    }

    /// The flood that evicted a paired desktop before 108m: a device with forty addresses opens sockets as fast as it can
    /// after the desktop's, so that a pool that gave up its oldest gave up the desktop's at the device's eighth. A socket in
    /// its hello is never given up, however many addresses push and however fast, so the device gets the seven other places
    /// and refusals after them; a desktop that dialled two of the machine's addresses keeps both. Only a socket that has
    /// waited `EVICT_AFTER` without a hello goes, which a desktop in its hello never has.
    #[test]
    fn the_old_eviction_flood_from_forty_addresses_never_evicts_a_desktop_in_its_hello() {
        let (d, heard) = local_door(Duration::from_secs(30), IDLE);
        let network = |n: u16| IpAddr::from([0xfd12, 0x3456, 0x789a, 0x1, 0, 0, 0, n]);
        let t0 = Instant::now();
        // The desktop's socket waits, its hello not yet said, and the device opens a socket on each of its forty addresses,
        // then round again, ten microseconds apart.
        let (door_end, mut desktop) = pair();
        let place = Unauth::admit_at(&d.inner, &door_end, network(0x20), t0).expect("the desktop's place");
        let mut device = Vec::new();
        for n in 0..120u16 {
            let (door_end, peer) = pair();
            let at = t0 + Duration::from_micros(10 * (u64::from(n) + 1));
            device.push((Unauth::admit_at(&d.inner, &door_end, network(0x100 + n % 40), at), peer));
            assert!(in_pool(&d, &place), "the desktop's waiting socket was evicted by the device's socket {n}");
            assert_eq!(waiting(&d), (n as usize + 2).min(UNAUTH_MAX));
        }
        assert!(held_open(&mut desktop), "the desktop's waiting socket was shut");
        // The device holds the other seven places, one an address, and was refused every socket after them.
        assert_eq!(device.iter().filter(|(p, _)| p.is_some()).count(), UNAUTH_MAX - 1);
        // A socket still without its hello once it has waited `EVICT_AFTER` is no desktop in its hello: it is the one that
        // goes, though alone at its address.
        let (door_end, _late) = pair();
        let late = Unauth::admit_at(&d.inner, &door_end, network(0x2ff), t0 + EVICT_AFTER).expect("a place once one has waited");
        assert!(!in_pool(&d, &place) && ended(&mut desktop), "the socket that waited past the grace was kept");
        drop((place, device, late));
        assert!(until(|| waiting(&d) == 0));
        // A desktop that dialled two of the machine's addresses waits with two sockets from its one address, and keeps both
        // through a flood from sixty more addresses while it says its hello.
        let t2 = Instant::now();
        let (first, second) = (pair(), pair());
        let places = [&first.0, &second.0].map(|door_end| Unauth::admit_at(&d.inner, door_end, network(0x21), t2).expect("the desktop's place"));
        let mut device = Vec::new();
        for n in 0..60u16 {
            let (door_end, peer) = pair();
            device.push((Unauth::admit_at(&d.inner, &door_end, network(0x300 + n), t2 + Duration::from_millis(1 + u64::from(n))), peer));
        }
        assert!(places.iter().all(|place| in_pool(&d, place)), "the desktop lost a socket in its hello");
        assert_eq!(device.iter().filter(|(p, _)| p.is_some()).count(), UNAUTH_MAX - 2);
        assert!(heard.all().is_empty());
    }

    /// Of the sockets that have waited `EVICT_AFTER`, a full pool gives up the oldest of the address holding the most
    /// places, so one address's pile goes before a socket alone at its own, however much older that one is. And a device that
    /// would keep the door full against a desktop must open eight new sockets within every `EVICT_AFTER`, one for each place
    /// as it turns old: with seven, the desktop's next try takes the eighth.
    #[test]
    fn a_full_pool_gives_up_the_oldest_of_the_address_holding_the_most_and_staying_full_costs_eight_sockets_a_grace() {
        let from = |n: u8| IpAddr::from([192, 168, 1, n]);
        let (t0, ms) = (Instant::now(), |n: u64| Duration::from_millis(n));
        let (d, heard) = local_door(Duration::from_secs(30), IDLE);
        // One socket alone at its address (a desktop whose hello was lost), then three from one address and four from four.
        let open = |when: Instant, peer: IpAddr| {
            let (door_end, far) = pair();
            (Unauth::admit_at(&d.inner, &door_end, peer, when), far)
        };
        let mut pool = vec![open(t0, from(20))];
        pool.extend((0..3).map(|n| open(t0 + ms(1 + n), from(66))));
        pool.extend((0..4u8).map(|n| open(t0 + ms(10 + u64::from(n)), from(30 + n))));
        assert_eq!(waiting(&d), UNAUTH_MAX);
        let held = |n: usize| in_pool(&d, pool[n].0.as_ref().unwrap());
        // Every one has waited the grace: a newcomer takes the place of the oldest of the address holding three, not of the
        // older socket alone at its own, nor of a younger one of the three.
        let newcomer = open(t0 + EVICT_AFTER + ms(100), from(40));
        assert!(newcomer.0.is_some());
        assert!(held(0), "a socket alone at its address went before one of an address holding three");
        assert!(!held(1) && held(2) && held(3), "not the oldest of the three went");
        // With the three down to two, a group of four holding one each, and the lone one: the next goes from the two.
        let next = open(t0 + EVICT_AFTER + ms(101), from(41));
        assert!(next.0.is_some() && held(0) && !held(2) && held(3));
        drop((pool, newcomer, next));
        assert!(until(|| waiting(&d) == 0));

        // Staying full: eight places taken at t0 have all waited the grace at t1, and eight new sockets then take every one
        // of them, so a desktop a moment later is refused.
        let mut device: Vec<_> = (0..8u8).map(|n| open(t0, from(100 + n))).collect();
        let t1 = t0 + EVICT_AFTER;
        device.extend((0..8u8).map(|n| open(t1, from(110 + n))));
        assert!(device.iter().all(|(p, _)| p.is_some()));
        assert!(open(t1 + ms(1), from(20)).0.is_none(), "the desktop got in though every place was taken again");
        // Seven at the next turn leave one old place, which the desktop's next try takes.
        let t2 = t1 + EVICT_AFTER;
        device.extend((0..7u8).map(|n| open(t2, from(120 + n))));
        let desktop = open(t2 + ms(1), from(20));
        assert!(desktop.0.is_some(), "the desktop was kept out by seven new sockets");
        assert!(heard.all().is_empty());
    }

    #[test]
    fn the_local_door_hands_each_peers_own_address_to_the_pool_and_refuses_a_fifth_at_once() {
        use std::io::Write;
        let (d, heard) = local_door(Duration::from_secs(30), IDLE);
        // every socket here comes from 127.0.0.1, one address: four are held and each one after is shut at once, unanswered
        let mut sockets = Vec::new();
        for n in 0..7 {
            let mut socket = TcpStream::connect(d.addr()).unwrap();
            socket.write_all(b"GET /").unwrap();
            if n < PEER_WAITING_MAX {
                assert!(until(|| waiting(&d) == n + 1), "after {} connections the door holds {}", n + 1, waiting(&d));
            } else {
                assert!(ended(&mut socket), "socket {n} from one address was held");
            }
            sockets.push(socket);
        }
        for socket in &mut sockets[..PEER_WAITING_MAX] {
            assert!(held_open(socket), "a refusal took an older socket's place");
        }
        assert_eq!(waiting(&d), PEER_WAITING_MAX);
        assert!(heard.all().is_empty());
    }

    #[test]
    fn a_local_door_shuts_a_socket_from_an_address_that_is_not_private_before_reading_a_byte() {
        // The door start_local makes, its peer check and all, on a loopback listener: a peer at 127.0.0.1 is not on a
        // private network of this machine's (`private_address` refuses loopback), so it is shut as it is accepted.
        let heard = Arc::new(Heard::default());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let d = Door::from_listeners(vec![listener], HOST, "", heard.clone(), Duration::from_secs(5), true, IDLE, crate::local_door::private_address, Hellos::default()).unwrap();
        d.set_devices(&[DeviceEntry { id: DEVICE.into(), token_hash: token(1).2 }]);
        let mut bare = TcpStream::connect(d.addr()).unwrap();
        assert!(ended(&mut bare));
        // a device with a good hello gets no further: it is never upgraded
        assert!(dial(&d, &route(), None).is_err());
        assert_eq!(waiting(&d), 0);
        assert!(heard.all().is_empty());
        // and the check is `private_address` itself, which takes exactly R9's ranges (its table is in local_door.rs)
        for ip in ["192.168.1.20", "10.0.0.5", "172.16.4.4", "169.254.9.9", "fd12::5", "fe80::1"] {
            assert!((d.inner.peer_ok)(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["127.0.0.1", "::1", "8.8.8.8", "100.64.0.9", "fd7a:115c:a1e0::1", "2001:db8::1", "::ffff:192.168.1.20"] {
            assert!(!(d.inner.peer_ok)(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn a_local_door_gives_a_socket_ten_seconds_from_the_accept_for_the_upgrade_and_the_hello_together() {
        use std::io::{Read, Write};
        assert_eq!(LOCAL_AUTH_WAIT, Duration::from_secs(10));
        // the stand-in takes a short wait; what is tried is that the clock began at the accept and nothing resets it
        let (d, heard) = local_door(Duration::from_millis(600), IDLE);
        // A request whose head never ends, a piece of 134 bytes every 100 ms. The pieces are over the HTTP library's own
        // packet-size check (which ends a trickle of single bytes by itself) and far under its 64 KiB cap, so only the door's
        // clock, started at the accept, can end this socket.
        let mut trickle = TcpStream::connect(d.addr()).unwrap();
        trickle.set_nonblocking(true).unwrap();
        let first = format!("GET {} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n", route());
        let pad = format!("X-Pad: {}\r\n", "a".repeat(125));
        let started = Instant::now();
        let mut pieces = 0u64;
        let mut ended = None;
        while started.elapsed() < Duration::from_secs(5) && ended.is_none() {
            if started.elapsed() >= Duration::from_millis(100 * pieces) {
                let piece = if pieces == 0 { first.as_str() } else { pad.as_str() };
                let _ = trickle.write(piece.as_bytes());
                pieces += 1;
            }
            let mut byte = [0u8; 8];
            match trickle.read(&mut byte) {
                Ok(0) => ended = Some(started.elapsed()),
                Ok(n) => panic!("the door sent {n} bytes to a socket that had not upgraded"),
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                Err(_) => ended = Some(started.elapsed()),
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let ended = ended.expect("the door held a trickling socket past its wait");
        assert!(ended >= Duration::from_millis(500) && ended < Duration::from_secs(3), "closed after {ended:?}, not near the 600 ms wait");
        // an upgraded socket that never says hello: dropped at the same wait, without a close frame
        let mut ws = dial(&d, &route(), None).unwrap();
        let started = Instant::now();
        assert_eq!(listen(&mut ws, Duration::from_secs(5)), Reply::Silence);
        assert!(started.elapsed() < Duration::from_secs(3));
        assert!(heard.all().is_empty());
        assert!(until(|| waiting(&d) == 0));
    }

    #[test]
    fn a_local_device_that_says_nothing_is_closed_after_three_minutes_and_one_that_pings_is_not() {
        assert_eq!(IDLE, Duration::from_secs(180));
        // the stand-in's idle limit is short so the test is: what is tried is that it counts from the last thing said
        let (d, heard) = local_door(Duration::from_secs(5), Duration::from_millis(400));
        let mut silent = dial(&d, &route(), None).unwrap();
        local_hi(&mut silent, DEVICE, 1);
        assert!(next(&mut silent).contains("ready"));
        let started = Instant::now();
        assert_eq!(next(&mut silent), "close 1000");
        assert!(started.elapsed() >= Duration::from_millis(300), "closed after {:?}", started.elapsed());
        assert!(until(|| heard.all().last().is_some_and(|l| l.ends_with("idle"))));
        // a device that keeps pinging, as the desktop does every 30 seconds, stays
        let mut pinging = dial(&d, &route(), None).unwrap();
        local_hi(&mut pinging, DEVICE, 1);
        assert!(next(&mut pinging).contains("ready"));
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(1200) {
            pinging.send(Message::Text("ping".into())).unwrap();
            assert_eq!(next(&mut pinging), "pong");
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    #[test]
    fn after_its_hello_a_local_device_may_send_what_the_relay_protocol_allows() {
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        let mut ws = dial(&d, &route(), None).unwrap();
        local_hi(&mut ws, DEVICE, 1);
        assert!(next(&mut ws).contains("ready"));
        // the pre-hello limit is lifted: a frame of the largest size the protocol allows reaches the page
        ws.send(Message::Binary(vec![5u8; MAX_PAYLOAD].into())).unwrap();
        assert!(until(|| heard.all().iter().any(|l| l.starts_with("frame ") && l.len() > MAX_PAYLOAD)));
        // and a frame past it is still refused, with the protocol's own code
        ws.send(Message::Binary(vec![5u8; MAX_PAYLOAD + 1].into())).unwrap();
        assert_eq!(next(&mut ws), "close 4413");
    }

    // ---- the local road's hello (item 108j, the fix for the token sent in the clear) -----------------------------------

    /// The random source fills every byte it is given and draws afresh each time, on whatever system the tests run on: it
    /// read `/dev/urandom` until item 202, a file Windows does not have, and a nonce is only as good as this.
    #[test]
    fn the_random_source_fills_every_byte_and_draws_afresh() {
        assert_ne!(random32().unwrap(), random32().unwrap(), "two nonces alike");
        let mut long = [0u8; 64];
        assert!(getrandom_fill(&mut long));
        // all 32 bytes of either half left zero by a working source: one chance in 2^256
        assert!(long[..32].iter().any(|&x| x != 0) && long[32..].iter().any(|&x| x != 0), "a fill left a half untouched");
    }

    /// The proof's bytes, pinned by a vector computed apart from this code (Python's `hmac`, `hashlib` and `struct`), which
    /// the desktop's TypeScript stand-in checks too (`remote/testkit/localHello.test.ts`), and every field in it.
    #[test]
    fn the_local_proof_is_made_over_every_field_each_after_its_length() {
        let (k, host, ts, n) = (key(1), "A".repeat(43), 1_800_000_000u64, [2u8; 32]);
        assert_eq!(data_encoding::BASE64URL_NOPAD.encode(&k), "cs1uhCLEB_ttCYaQ8RMLfe1-wvf14dML2dUh8BU2N5M");
        assert_eq!(local_hello_message(&host, DEVICE, ts, &n).len(), 159);
        let proof = local_proof(&k, &host, DEVICE, ts, &n);
        assert_eq!(data_encoding::HEXLOWER.encode(&proof), "36e2a5a45dbcbca11cbc04926205fb44b822b78ef1dc63161a9a9243f9aba49b");
        // every field changes it: the key, the host, the device, the clock and the nonce
        let mut other = n;
        other[31] ^= 1;
        for changed in [
            local_proof(&key(2), &host, DEVICE, ts, &n),
            local_proof(&k, &format!("{}B", "A".repeat(42)), DEVICE, ts, &n),
            local_proof(&k, &host, OTHER, ts, &n),
            local_proof(&k, &host, DEVICE, ts + 1, &n),
            local_proof(&k, &host, DEVICE, ts, &other),
        ] {
            assert_ne!(changed, proof);
        }
        // each field after its length: the same bytes cut in another place are another message
        assert_ne!(local_hello_message("AB", "C", ts, &n), local_hello_message("A", "BC", ts, &n));
        let message = local_hello_message(&host, DEVICE, ts, &n);
        assert_eq!(&message[..4], &20u32.to_be_bytes());
        assert_eq!(&message[4..24], LOCAL_HELLO_WORDS);
        assert_eq!(&message[24..28], &43u32.to_be_bytes());
    }

    /// What `local_hello_ok` takes and refuses, at a clock the test sets.
    #[test]
    fn a_local_hello_is_taken_only_in_the_proof_form_for_this_door_and_device_in_time() {
        let devices: HashMap<String, [u8; 32]> = [(DEVICE.to_string(), key(1)), (OTHER.to_string(), key(2))].into();
        let now = 1_800_000_000u64;
        let check = |text: &str| local_hello_ok(text, &devices, HOST, now, &mut Nonces::default());
        let hello = |device: &str, n: u8, ts: u64| proof(device, n, ts);
        let edit = |text: &str, change: &dyn Fn(&mut serde_json::Map<String, Value>)| {
            let mut v: Value = serde_json::from_str(text).unwrap();
            change(v.as_object_mut().unwrap());
            v.to_string()
        };
        assert_eq!(check(&hello(DEVICE, 1, now)).as_deref(), Some(DEVICE));
        assert_eq!(check(&hello(OTHER, 2, now)).as_deref(), Some(OTHER));
        // in time: up to HELLO_SKEW either way, and not a second past it
        assert_eq!(HELLO_SKEW, 120);
        for ts in [now - 120, now - 1, now + 1, now + 120] {
            assert!(check(&hello(DEVICE, 1, ts)).is_some(), "ts {ts}");
        }
        for ts in [now - 121, now + 121, 0, u64::MAX] {
            assert!(check(&hello(DEVICE, 1, ts)).is_none(), "ts {ts}");
        }
        let good = hello(DEVICE, 1, now);
        let token = token(1).1;
        let refused: Vec<(&str, String)> = vec![
            ("the relay's hello, with the right token", json!({"t": "hello", "v": 1, "device": DEVICE, "token": token}).to_string()),
            ("a good proof that carries the token too", edit(&good, &|m| { m.insert("token".into(), json!(token)); })),
            ("a good proof with a field more", edit(&good, &|m| { m.insert("name".into(), json!("x")); })),
            ("no proof", edit(&good, &|m| { m.remove("proof"); })),
            ("no nonce", edit(&good, &|m| { m.remove("nonce"); })),
            ("no clock", edit(&good, &|m| { m.remove("ts"); })),
            ("a clock in words", edit(&good, &|m| { m.insert("ts".into(), json!(now.to_string())); })),
            ("a clock before 1970", edit(&good, &|m| { m.insert("ts".into(), json!(-1)); })),
            ("version 2", edit(&good, &|m| { m.insert("v".into(), json!(2)); })),
            ("another type", edit(&good, &|m| { m.insert("t".into(), json!("ready")); })),
            ("a nonce that is not 32 bytes", edit(&good, &|m| { m.insert("nonce".into(), json!("AAAA")); })),
            ("a proof that is not 32 bytes", edit(&good, &|m| { m.insert("proof".into(), json!("AAAA")); })),
            ("a proof of another device's, named as this one", edit(&hello(OTHER, 2, now), &|m| { m.insert("device".into(), json!(DEVICE)); })),
            ("this device named, with another device's key", hello(DEVICE, 2, now)),
            ("a device the door was not told of", hello("AAAAAAAA-0000-0000-0000-000000000000", 1, now)),
            ("a proof for another machine", local_hello(&"B".repeat(43), DEVICE, &key(1), now, &nonce())),
            ("a proof whose clock was changed after it was made", edit(&good, &|m| { m.insert("ts".into(), json!(now - 1)); })),
            ("a proof whose nonce was changed after it was made", edit(&good, &|m| { m.insert("nonce".into(), json!(data_encoding::BASE64URL_NOPAD.encode(&nonce()))); })),
            ("not JSON", "hello".into()),
            ("a list", "[]".into()),
        ];
        for (what, text) in refused {
            assert!(check(&text).is_none(), "{what} was taken");
        }
    }

    #[test]
    fn a_nonce_is_taken_once_for_a_device_while_its_hello_is_in_time_and_the_cache_never_forgets_one_early() {
        let now = 1_800_000_000u64;
        let n = nonce();
        let mut nonces = Nonces::default();
        assert!(nonces.take(DEVICE, n, now, now));
        assert!(!nonces.take(DEVICE, n, now, now), "the same nonce again");
        assert!(!nonces.take(DEVICE, n, now, now + HELLO_SKEW), "the same nonce while its hello is still in time");
        assert!(nonces.take(OTHER, n, now, now), "the same bytes for another device are its own nonce");
        // once its hello is out of time the nonce is let go, since the hello is refused for its clock anyway
        assert!(nonces.take(DEVICE, nonce(), now, now + HELLO_SKEW + 1));
        assert_eq!(nonces.0.values().map(VecDeque::len).sum::<usize>(), 1, "only the newest is kept, and no device is kept empty");
        // one device's share full of hellos still in time: it refuses rather than forget one early and takes again as they
        // age out, and meanwhile it holds back no other device's hello
        let mut full = Nonces::default();
        for _ in 0..NONCES_PER_DEVICE {
            assert!(full.take(DEVICE, nonce(), now, now));
        }
        let first = full.0[DEVICE][0].1;
        assert!(!full.take(DEVICE, nonce(), now, now), "a full share took one more");
        assert!(!full.take(DEVICE, first, now, now), "and still knows the first");
        assert!(full.take(OTHER, nonce(), now, now), "one device's hellos held back another's");
        assert!(full.take(DEVICE, nonce(), now + 10, now + HELLO_SKEW + 1));
        assert_eq!((full.0.len(), full.0[DEVICE].len()), (1, 1));
    }

    /// The review found it: the record lived in each door, and the road makes a new door each time it is turned on, so a
    /// hello taken just before was taken again after. Doors that share one record, as every door the local road's switch
    /// makes does (`local_door.rs`), refuse it: the road turned off and on, and the same hello said again within its time.
    #[test]
    fn a_hello_a_door_took_is_refused_by_the_next_door_that_shares_its_record() {
        let hellos = Hellos::default();
        let devices = [DeviceEntry { id: DEVICE.into(), token_hash: token(1).2 }];
        let said = proof(DEVICE, 1, now_secs());
        let (first, heard) = Door::stand_in_with(Duration::from_secs(5), IDLE, hellos.clone());
        first.set_devices(&devices);
        let mut ws = dial(&first, &route(), None).unwrap();
        ws.send(Message::Text(said.clone().into())).unwrap();
        assert!(next(&mut ws).contains("ready"));
        assert_eq!(heard.wait(1).len(), 1);
        drop(first);
        // turned on again: another door, on another port, with the same record
        let (second, heard) = Door::stand_in_with(Duration::from_secs(5), IDLE, hellos);
        second.set_devices(&devices);
        let mut again = dial(&second, &route(), None).unwrap();
        again.send(Message::Text(said.into())).unwrap();
        assert_eq!(listen(&mut again, Duration::from_secs(3)), Reply::Silence, "the hello was taken again after the road was turned on again");
        assert!(heard.all().is_empty());
        // the device itself, with a hello of its own, still comes in
        let mut fresh = dial(&second, &route(), None).unwrap();
        local_hi(&mut fresh, DEVICE, 1);
        assert!(next(&mut fresh).contains("ready"));
    }

    #[test]
    fn a_local_hello_played_again_on_another_socket_is_refused() {
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        let said = proof(DEVICE, 1, now_secs());
        let mut first = dial(&d, &route(), None).unwrap();
        first.send(Message::Text(said.clone().into())).unwrap();
        assert!(next(&mut first).contains("ready"));
        // someone on the network who recorded it says it again: on a new socket, while the first is still open, and after
        let mut again = dial(&d, &route(), None).unwrap();
        again.send(Message::Text(said.clone().into())).unwrap();
        assert_eq!(listen(&mut again, Duration::from_secs(3)), Reply::Silence);
        drop(first);
        assert!(until(|| heard.all().iter().any(|l| l.starts_with("close "))));
        let mut later = dial(&d, &route(), None).unwrap();
        later.send(Message::Text(said.into())).unwrap();
        assert_eq!(listen(&mut later, Duration::from_secs(3)), Reply::Silence);
        assert_eq!(heard.all().iter().filter(|l| l.starts_with("open ")).count(), 1, "{:?}", heard.all());
        // the device itself, with a hello of its own, still comes in
        let mut fresh = dial(&d, &route(), None).unwrap();
        local_hi(&mut fresh, DEVICE, 1);
        assert!(next(&mut fresh).contains("ready"));
    }

    #[test]
    fn a_local_door_refuses_a_token_a_proof_for_another_host_or_device_and_a_clock_out_of_time() {
        // Each hello is made as it is sent. The clocks are a few seconds past the window, since this door reads its own clock
        // a moment later in whole seconds; the exact edge, 120 seconds in and 121 out, is the test before this one's.
        let refused: [(&str, fn() -> String); 5] = [
            ("the relay's hello, with the right token", || json!({"t": "hello", "v": 1, "device": DEVICE, "token": token(1).1}).to_string()),
            ("a proof for another machine", || local_hello(&"B".repeat(43), DEVICE, &key(1), now_secs(), &nonce())),
            ("a proof of another device's, named as this one", || proof(DEVICE, 2, now_secs())),
            ("a clock past the window behind", || proof(DEVICE, 1, now_secs() - HELLO_SKEW - 5)),
            ("a clock past the window ahead", || proof(DEVICE, 1, now_secs() + HELLO_SKEW + 5)),
        ];
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        d.set_devices(&[DeviceEntry { id: DEVICE.into(), token_hash: token(1).2 }, DeviceEntry { id: OTHER.into(), token_hash: token(2).2 }]);
        for (what, make) in refused {
            let mut ws = dial(&d, &route(), None).unwrap();
            ws.send(Message::Text(make().into())).unwrap();
            assert_eq!(listen(&mut ws, Duration::from_secs(3)), Reply::Silence, "{what}");
        }
        assert!(heard.all().is_empty());
        assert!(until(|| waiting(&d) == 0));
    }

    #[test]
    fn the_tailnet_door_still_takes_the_relays_hello_and_not_the_local_one() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        ws.send(Message::Text(proof(DEVICE, 1, now_secs()).into())).unwrap();
        assert_eq!(next(&mut ws), "close 4401");
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &token(1).1);
        assert_eq!(next(&mut ws), r#"{"t":"ready","v":1}"#);
    }

    // ---- what a door holds for a peer that stops reading ---------------------------------------------------------------

    #[test]
    fn both_sockets_cap_their_write_buffer() {
        for max in [HELLO_MAX, MAX_MESSAGE] {
            let config = socket_config(max);
            assert_eq!((config.max_message_size, config.max_frame_size), (Some(max), Some(max)));
            assert_eq!(config.max_write_buffer_size, WRITE_BUFFER_MAX);
            // the library needs room for one whole message past the buffer it gathers before writing
            assert!(config.max_write_buffer_size >= config.write_buffer_size + MAX_MESSAGE + 14);
        }
    }

    /// A device that says its hello and then reads nothing: the page goes on sending, and the door takes `OUT_BYTES_MAX` for
    /// it and no more, shuts its socket and tells the page, instead of holding everything sent.
    #[test]
    fn a_local_device_that_stops_reading_is_shut_before_the_door_holds_more_than_its_cap() {
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        let mut ws = dial(&d, &route(), None).unwrap();
        local_hi(&mut ws, DEVICE, 1);
        assert!(next(&mut ws).contains("ready"));
        let stream: u32 = heard.wait(1)[0].split(' ').nth(1).unwrap().parse().unwrap();
        // from here the device reads nothing
        let frame = vec![7u8; MAX_PAYLOAD];
        let mut taken = 0usize;
        for _ in 0..2048 {
            if !d.send(stream, frame.clone()) {
                break;
            }
            taken += frame.len();
        }
        assert!(taken < 32 << 20, "the door took {taken} bytes for a device that read none");
        assert!(until(|| heard.all().iter().any(|l| l.starts_with(&format!("close {stream} ")))), "the page was not told: {:?}", heard.all());
        assert!(!d.send(stream, frame), "a shut device takes nothing more");
        drop(ws);
    }

    /// The channel's largest message is 4 MiB in 65 frames, and a phone's queue used to hold 128 messages: two such messages
    /// at once, or a terminal's run of small ones, filled it while the device was reading, and the door shut a device that
    /// was doing nothing wrong. Counted in bytes, a burst far past that count reaches a device that reads, whole and in order.
    #[test]
    fn a_device_that_reads_gets_every_message_of_a_burst_however_many_frames_it_is() {
        assert_eq!(LARGEST_MESSAGE_FRAMES, (4usize << 20).div_ceil(MAX_PAYLOAD - 18), "4 MiB in chunks of 65,514 bytes");
        let (d, heard) = local_door(Duration::from_secs(5), IDLE);
        let mut ws = dial(&d, &route(), None).unwrap();
        local_hi(&mut ws, DEVICE, 1);
        assert!(next(&mut ws).contains("ready"));
        let stream: u32 = heard.wait(1)[0].split(' ').nth(1).unwrap().parse().unwrap();
        // three of the largest messages, then a run of small ones, sent at once while the device reads on its own thread
        let (big, small) = (3 * LARGEST_MESSAGE_FRAMES, 2000);
        let reader = std::thread::spawn(move || {
            ws.get_mut().set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let mut got: Vec<Vec<u8>> = Vec::new();
            while got.len() < big + small {
                match ws.read() {
                    Ok(Message::Binary(b)) => got.push(b.to_vec()),
                    Ok(_) => {}
                    Err(e) => panic!("the socket ended after {} messages: {e}", got.len()),
                }
            }
            // handed back open, so that the page's record below is read before this end lets go of it
            (got, ws)
        });
        for n in 0..big {
            let mut frame = vec![b'x'; MAX_PAYLOAD];
            frame[..8].copy_from_slice(format!("{n:08}").as_bytes());
            assert!(d.send(stream, frame), "large frame {n} was refused");
        }
        for n in 0..small {
            assert!(d.send(stream, format!("{n:08}").into_bytes()), "small message {n} was refused");
        }
        let (got, _open) = reader.join().unwrap();
        for (n, frame) in got[..big].iter().enumerate() {
            assert_eq!((&frame[..8], frame.len()), (format!("{n:08}").as_bytes(), MAX_PAYLOAD), "large frame {n}");
        }
        for (n, frame) in got[big..].iter().enumerate() {
            assert_eq!(frame, format!("{n:08}").as_bytes(), "small message {n}");
        }
        assert_eq!(heard.all().len(), 1, "the page heard the stream close: {:?}", heard.all());
    }

    /// `Door::start` on a port a test freed a moment ago, tried again for five seconds while the bind is refused as in use.
    /// Another program's socket may sit on the freed port (macOS hands ephemeral ports out in sequence, so a loaded machine
    /// can land on one), and a child that another test forked may hold a copy of the old listener until its exec. Both let
    /// go soon, while a replaced door that kept its listener would keep it for good, so a bind still refused after five
    /// seconds fails the test, which is the property it is there for.
    fn start_when_free(addr: SocketAddr) -> Result<Door, String> {
        let until = Instant::now() + Duration::from_secs(5);
        loop {
            match Door::start(addr, HOST, ORIGIN, Arc::new(Heard::default())) {
                Err(e) if e.contains("Address already in use") && Instant::now() < until => std::thread::sleep(Duration::from_millis(50)),
                other => return other,
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn launch_removes_a_stale_entry_then_binds_before_serving() {
        use crate::tailscale_serve::tests::{calls, ours, stub, STATUS};
        let reserve = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).unwrap();
        let addr = reserve.local_addr().unwrap();
        drop(reserve);
        let port = addr.port();
        let dir = stub("launch-order", &ours(port), &ours(port), &json!({}));
        let exe = dir.join("tailscale");
        let road = Road::default();
        road.on_with(road.turn(), Some(&exe), port, Duration::from_secs(1), || {
            assert_eq!(calls(&dir), [STATUS.to_string(), format!("[serve][--yes][--https={port}][off]"), STATUS.to_string()]);
            start_when_free(addr)
        }).unwrap();
        assert!(TcpListener::bind(addr).is_err(), "the served port stays held by our listener");
        assert_eq!(&calls(&dir)[3..], [STATUS.to_string(), format!("[serve][--bg][--yes][--https={port}][http://127.0.0.1:{port}]"), STATUS.to_string()]);
        road.on_with(road.turn(), Some(&exe), port, Duration::from_secs(1), || start_when_free(addr))
            .expect("a replaced listener releases its port before the next bind");
        road.off_with(|| crate::tailscale_serve::serve_off_with(Some(&exe), port, Duration::from_secs(1))).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A door a reload left running is reused only while Tailscale still serves it: an entry removed meanwhile is served
    /// again before the page is handed anything, and a port someone else now serves is refused, the door and what waited
    /// for the page staying as they were.
    #[cfg(unix)]
    #[test]
    fn a_reused_door_is_served_again_when_its_entry_went_and_refused_when_another_holds_the_port() {
        use crate::tailscale_serve::tests::{calls, ours, stub, STATUS};
        let hub = crate::remote_door_link::Hub::new(Arc::new(crate::remote_door_link::ShellEnv));
        let door = Door::start(SocketAddr::from(([127, 0, 0, 1], 0)), HOST, ORIGIN, hub.clone()).unwrap().with_hub(hub);
        let port = door.addr().port();
        let road = Road::default();
        *road.door.lock().unwrap() = Some(door);
        let sink = || -> crate::remote_streams::Sink { Box::new(|_| true) };
        let page = crate::remote_door_link::page_now();
        // `tailscale serve reset` took the door's entry away; the listener stayed.
        let dir = stub("reuse-gone", &json!({}), &ours(port), &json!({}));
        let exe = dir.join("tailscale");
        let serve = || crate::tailscale_serve::serve_on_with(Some(&exe), port, Duration::from_secs(1));
        assert!(road.attach(HOST, ORIGIN, page, serve, sink()).unwrap().is_some());
        assert_eq!(calls(&dir), [STATUS.to_string(), format!("[serve][--bg][--yes][--https={port}][http://127.0.0.1:{port}]"), STATUS.to_string()]);
        std::fs::remove_dir_all(dir).unwrap();
        // Someone else serves the port now: the page is told so, and the door stays.
        let theirs = json!({"TCP": {port.to_string(): {"HTTPS": true}}, "Web": {format!("mac:{port}"): {"Handlers": {"/": {"Proxy": "http://127.0.0.1:1"}}}}});
        let dir = stub("reuse-taken", &theirs, &theirs, &theirs);
        let exe = dir.join("tailscale");
        let serve = || crate::tailscale_serve::serve_on_with(Some(&exe), port, Duration::from_secs(1));
        let refused = road.attach(HOST, ORIGIN, page, serve, sink()).unwrap_err();
        assert!(refused.starts_with(crate::remote_door_link::DOOR_KEPT) && refused.contains("something else"), "{refused}");
        assert!(road.door.lock().unwrap().is_some(), "the door and its sessions stay");
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A turn on that counted the road before an off finished binds nothing after it: the page drops the late answer, so
    /// nothing would ever turn that door off.
    #[test]
    fn a_turn_on_that_an_off_overtook_binds_nothing() {
        let road = Road::default();
        let turn = road.turn();
        road.off_with(|| Ok(())).unwrap();
        let bound = AtomicBool::new(false);
        let refused = road.on_with(turn, None, 4430, Duration::from_secs(1), || {
            bound.store(true, Ordering::SeqCst);
            Err("bound".into())
        });
        assert_eq!(refused.unwrap_err(), crate::remote_channel::word::CLOSED);
        assert!(!bound.load(Ordering::SeqCst), "nothing was bound");
        assert!(road.door.lock().unwrap().is_none());
    }

    #[cfg(unix)]
    #[test]
    fn a_port_held_by_another_program_loses_the_stale_entry_and_is_never_served() {
        use crate::tailscale_serve::tests::{calls, ours, stub, STATUS};
        let squatter = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).unwrap();
        let addr = squatter.local_addr().unwrap();
        let port = addr.port();
        let dir = stub("launch-busy", &ours(port), &ours(port), &json!({}));
        let exe = dir.join("tailscale");
        let road = Road::default();
        assert!(road.on_with(road.turn(), Some(&exe), port, Duration::from_secs(1), || {
            Door::start(addr, HOST, ORIGIN, Arc::new(Heard::default()))
        }).unwrap_err().contains("could not open its port"));
        assert_eq!(calls(&dir), [STATUS.to_string(), format!("[serve][--yes][--https={port}][off]"), STATUS.to_string()]);
        assert!(road.door.lock().unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn exit_removes_the_serve_entry_once_while_the_listener_still_holds_its_port() {
        use crate::tailscale_serve::tests::{calls, ours, stub, STATUS};
        let d = door(&Arc::new(Heard::default()), AUTH_WAIT);
        let addr = d.addr();
        let port = addr.port();
        let road = Arc::new(Road { door: Mutex::new(Some(d)), ..Default::default() });
        let dir = stub("exit-once", &ours(port), &ours(port), &json!({}));
        let exe = dir.join("tailscale");
        road.shutdown_with(move || {
            assert!(TcpListener::bind(addr).is_err(), "cleanup must run before the listener lets go");
            crate::tailscale_serve::serve_off_with(Some(&exe), port, Duration::from_millis(500))
        }, EXIT_WAIT).unwrap();
        road.shutdown_with(|| panic!("a second quit must not run off again"), EXIT_WAIT).unwrap();
        assert_eq!(calls(&dir), [STATUS.to_string(), format!("[serve][--yes][--https={port}][off]"), STATUS.to_string()]);
        assert!(road.door.lock().unwrap().is_none());
        assert_eq!(road.on_with(road.turn(), None, port, Duration::from_secs(1), || panic!("no bind during quit")).unwrap_err(), "Manut AI is quitting");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn exit_is_bounded_when_the_tailscale_off_command_hangs() {
        use crate::tailscale_serve::tests::{calls, ours, stub};
        let d = door(&Arc::new(Heard::default()), AUTH_WAIT);
        let port = d.addr().port();
        let road = Arc::new(Road { door: Mutex::new(Some(d)), ..Default::default() });
        let dir = stub("exit-hung", &ours(port), &ours(port), &json!({}));
        let exe = dir.join("tailscale");
        let script = std::fs::read_to_string(&exe).unwrap().replace("cp \"$dir/off.json\" \"$dir/now.json\"", "exec sleep 30");
        // Written again as a new file while the old one is held open for writing, as a program another test forked
        // meanwhile would hold it: written in place, the stub would not start on Linux (test_programs.rs).
        let held = crate::test_programs::held_for_writing(&exe);
        crate::test_programs::write_program(&exe, script, 0o755);
        let start = Instant::now();
        assert!(road.shutdown_with(move || crate::tailscale_serve::serve_off_with(Some(&exe), port, Duration::from_millis(500)), EXIT_WAIT).is_err());
        assert!(start.elapsed() < EXIT_WAIT);
        assert_eq!(calls(&dir).iter().filter(|c| c.ends_with("[off]")).count(), 1, "{:?}", calls(&dir));
        drop(held);
        assert!(road.door.lock().unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn exit_wait_is_bounded_even_while_another_road_change_holds_the_lock() {
        let road = Arc::new(Road::default());
        let lock = road.door.lock().unwrap();
        let start = Instant::now();
        assert!(road.shutdown_with(|| panic!("an unused road needs no CLI"), Duration::from_millis(100)).is_err());
        assert!(start.elapsed() < Duration::from_secs(1));
        drop(lock);
        road.shutdown_with(|| panic!("quit stays once only"), EXIT_WAIT).unwrap();
    }

    fn hello(ws: &mut Client, device: &str, tok: &str) {
        ws.send(Message::Text(json!({"t": "hello", "v": 1, "device": device, "token": tok}).to_string().into())).unwrap();
    }

    /// What the phone reads next: a text, a binary as text, or the close code.
    fn next(ws: &mut Client) -> String {
        loop {
            match ws.read() {
                Ok(Message::Text(t)) => return t.as_str().to_string(),
                Ok(Message::Binary(b)) => return format!("bin {}", String::from_utf8_lossy(&b)),
                Ok(Message::Close(Some(f))) => return format!("close {}", u16::from(f.code)),
                Ok(Message::Close(None)) => return "close".into(),
                Ok(_) => continue,
                Err(e) => return format!("gone {e}"),
            }
        }
    }

    #[test]
    fn it_listens_on_this_macs_own_address_only() {
        let heard = Arc::new(Heard::default());
        assert!(Door::start(SocketAddr::from(([0, 0, 0, 0], 0)), HOST, ORIGIN, heard.clone()).is_err());
        assert!(Door::start(SocketAddr::from(([192, 168, 1, 2], 0)), HOST, ORIGIN, heard.clone()).is_err());
        assert!(Door::start(SocketAddr::from(([127, 0, 0, 1], 0)), "short", ORIGIN, heard.clone()).is_err());
        let d = door(&heard, AUTH_WAIT);
        assert!(d.addr().ip().is_loopback());
    }

    #[test]
    fn only_this_macs_route_from_the_phone_pages_origin_is_upgraded() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        assert!(dial(&d, "/relay/v1/hosts/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB/phone", Some(ORIGIN)).unwrap_err().contains("404"));
        assert!(dial(&d, "/relay/v1/hosts/x/socket", Some(ORIGIN)).unwrap_err().contains("404"));
        assert!(dial(&d, &format!("{}?a=1", route()), Some(ORIGIN)).unwrap_err().contains("404"));
        assert!(dial(&d, &route(), Some("https://evil.example")).unwrap_err().contains("403"));
        assert!(dial(&d, &route(), None).unwrap_err().contains("403"));
        assert!(dial(&d, &route(), Some(ORIGIN)).is_ok());
        assert!(heard.all().is_empty());
    }

    #[test]
    fn a_wrong_token_an_unknown_device_or_no_hello_in_time_is_4401_and_the_page_hears_nothing() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, Duration::from_millis(300));
        let (_, t2, _) = token(2);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &t2);
        assert_eq!(next(&mut ws), "close 4401");
        let (_, t1, _) = token(1);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, "AAAAAAAA-0000-0000-0000-000000000000", &t1);
        assert_eq!(next(&mut ws), "close 4401");
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        ws.send(Message::Text("not json".into())).unwrap();
        assert_eq!(next(&mut ws), "close 4401");
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        ws.send(Message::Binary(vec![1, 2].into())).unwrap();
        assert_eq!(next(&mut ws), "close 4401");
        // the keepalive is answered, but it is not a hello, and the wait still runs out
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        ws.send(Message::Text("ping".into())).unwrap();
        assert_eq!(next(&mut ws), "pong");
        assert_eq!(next(&mut ws), "close 4401");
        assert!(heard.all().is_empty());
    }

    #[test]
    fn a_known_phone_gets_a_stream_and_frames_go_both_ways_unread() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let (_, t1, _) = token(1);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &t1);
        assert_eq!(next(&mut ws), r#"{"t":"ready","v":1}"#);
        let opened = heard.wait(1);
        let stream: u32 = opened[0].split(' ').nth(1).unwrap().parse().unwrap();
        assert_eq!(opened[0], format!("open {stream} {DEVICE}"));
        ws.send(Message::Binary(b"sealed record".to_vec().into())).unwrap();
        assert_eq!(heard.wait(2)[1], format!("frame {stream} sealed record"));
        assert!(d.send(stream, b"from the mac".to_vec()));
        assert_eq!(next(&mut ws), "bin from the mac");
        ws.send(Message::Text("ping".into())).unwrap();
        assert_eq!(next(&mut ws), "pong");
        assert!(!d.send(stream, vec![0; MAX_PAYLOAD + 1]), "a frame past the payload limit is refused");
        assert!(!d.send(stream ^ 1, b"x".to_vec()), "no such stream");
        // the page closes it: 1000, and the page is not told again
        assert!(d.close_stream(stream));
        assert_eq!(next(&mut ws), "close 1000");
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(heard.all().len(), 2);
    }

    #[test]
    fn a_text_message_after_ready_is_4400_and_a_message_past_the_limit_closes() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let (_, t1, _) = token(1);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &t1);
        next(&mut ws);
        ws.send(Message::Text(r#"{"t":"approve"}"#.into())).unwrap();
        assert_eq!(next(&mut ws), "close 4400");
        let closed = heard.wait(2);
        assert!(closed[1].ends_with("bad_request"), "{closed:?}");
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &t1);
        next(&mut ws);
        ws.send(Message::Binary(vec![7; MAX_PAYLOAD + 1].into())).unwrap();
        assert_eq!(next(&mut ws), "close 4413");
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &t1);
        next(&mut ws);
        let _ = ws.send(Message::Binary(vec![7; MAX_MESSAGE + 10].into()));
        let r = next(&mut ws);
        assert!(r.starts_with("close") || r.starts_with("gone"), "{r}");
    }

    #[test]
    fn a_newer_socket_of_the_same_device_replaces_the_older_and_the_page_hears_the_old_close_first() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let (_, t1, _) = token(1);
        let mut first = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut first, DEVICE, &t1);
        next(&mut first);
        let mut second = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut second, DEVICE, &t1);
        assert_eq!(next(&mut second), r#"{"t":"ready","v":1}"#);
        assert_eq!(next(&mut first), "close 4409");
        let h = heard.wait(3);
        let old = h[0].split(' ').nth(1).unwrap().to_string();
        assert_eq!(h[1], format!("close {old} replaced"));
        assert!(h[2].starts_with("open ") && h[2].ends_with(DEVICE));
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(heard.all().len(), 3, "the replaced stream is not closed to the page twice");
    }

    #[test]
    fn a_revoked_device_is_closed_with_4403_and_a_paused_mac_tells_a_new_phone_why() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let (_, t1, _) = token(1);
        let (_, t2, h2) = token(2);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, DEVICE, &t1);
        next(&mut ws);
        d.set_devices(&[DeviceEntry { id: OTHER.into(), token_hash: h2.clone() }]);
        assert_eq!(next(&mut ws), "close 4403");
        assert!(heard.wait(2)[1].ends_with("revoked"));
        d.set_status(HostState::Paused);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, OTHER, &t2);
        let host: Value = serde_json::from_str(&next(&mut ws)).unwrap();
        assert_eq!((host["t"].as_str(), host["state"].as_str()), (Some("host"), Some("paused")));
        assert_eq!(next(&mut ws), "close 4404");
        // off closes the phones that are in, after telling them
        d.set_status(HostState::Available);
        let mut ws = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut ws, OTHER, &t2);
        next(&mut ws);
        d.set_status(HostState::Off);
        let host: Value = serde_json::from_str(&next(&mut ws)).unwrap();
        assert_eq!(host["state"], "off");
        assert_eq!(next(&mut ws), "close 4404");
    }

    #[test]
    fn eight_idle_sockets_do_not_keep_out_a_phone_with_a_valid_hello() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let mut idle: Vec<_> = (0..UNAUTH_MAX).map(|_| dial(&d, &route(), Some(ORIGIN)).unwrap()).collect();
        let mut phone = dial(&d, &route(), Some(ORIGIN)).expect("a new phone must be admitted to the full waiting pool");
        hello(&mut phone, DEVICE, &token(1).1);
        assert_eq!(next(&mut phone), r#"{"t":"ready","v":1}"#);
        let oldest = next(&mut idle[0]);
        assert!(oldest.starts_with("close") || oldest.starts_with("gone"), "the oldest socket must be closed: {oldest}");
        idle[1].send(Message::Text("ping".into())).unwrap();
        assert_eq!(next(&mut idle[1]), "pong", "the next oldest socket is still admitted");
        // A valid hello frees its waiting place, so another idle socket cannot evict this phone.
        let _new_idle = dial(&d, &route(), Some(ORIGIN)).unwrap();
        idle[1].send(Message::Text("ping".into())).unwrap();
        assert_eq!(next(&mut idle[1]), "pong", "the valid hello already freed its waiting place");
        phone.send(Message::Text("ping".into())).unwrap();
        assert_eq!(next(&mut phone), "pong");
        phone.send(Message::Binary(b"sealed after eviction".to_vec().into())).unwrap();
        assert!(heard.wait(2)[1].ends_with("sealed after eviction"));
    }

    #[test]
    fn an_idle_socket_is_closed_three_seconds_after_the_upgrade() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        let mut idle = dial(&d, &route(), Some(ORIGIN)).unwrap();
        let start = Instant::now();
        assert_eq!(next(&mut idle), "close 4401");
        assert!(start.elapsed() >= Duration::from_millis(2800));
        assert!(start.elapsed() < Duration::from_millis(4500), "the hello deadline is three seconds");
        assert!(heard.all().is_empty());
    }

    /// The tailnet's door gives the hello its whole wait after the upgrade, as before the local door shared this code (a
    /// nit of the lead's second review: the local door's one clock from the accept had come to cover the tailnet's too).
    #[test]
    fn the_tailnet_door_counts_the_hellos_wait_from_the_end_of_the_upgrade() {
        use std::io::{Read, Write};
        let d = door(&Arc::new(Heard::default()), Duration::from_millis(800));
        // an upgrade that takes 500 ms: the request's head in two pieces
        let mut tcp = TcpStream::connect(d.addr()).unwrap();
        tcp.write_all(format!("GET {} HTTP/1.1\r\nHost: x\r\nOrigin: {ORIGIN}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n", route()).as_bytes()).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        tcp.write_all(b"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").unwrap();
        tcp.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut head = Vec::new();
        let mut byte = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            assert_eq!(tcp.read(&mut byte).unwrap(), 1, "the door ended the upgrade");
            head.push(byte[0]);
        }
        assert!(head.starts_with(b"HTTP/1.1 101"), "{}", String::from_utf8_lossy(&head));
        let upgraded = Instant::now();
        let mut ws = WebSocket::from_raw_socket(tcp, tungstenite::protocol::Role::Client, None);
        assert_eq!(next(&mut ws), "close 4401");
        assert!(upgraded.elapsed() >= Duration::from_millis(650), "the hello had {:?} after a 500 ms upgrade, not its 800", upgraded.elapsed());
    }

    #[test]
    fn a_valid_hello_leaves_the_waiting_pool_even_when_the_mac_is_paused() {
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        d.set_status(HostState::Paused);
        let mut phone = dial(&d, &route(), Some(ORIGIN)).unwrap();
        hello(&mut phone, DEVICE, &token(1).1);
        assert!(next(&mut phone).contains("paused"));
        assert!(d.inner.unauth.lock().unwrap().is_empty(), "a valid hello frees its place before host-state checks");
        assert_eq!(next(&mut phone), "close 4404");
    }

    #[test]
    fn a_partial_first_frame_cannot_hold_a_waiting_place_past_the_deadline() {
        use std::io::Write;
        let heard = Arc::new(Heard::default());
        let d = door(&heard, Duration::from_millis(200));
        let mut phone = dial(&d, &route(), Some(ORIGIN)).unwrap();
        // A masked text frame promises 128 payload bytes but sends only one.
        phone.get_mut().write_all(&[0x81, 0xfe, 0, 128, 0, 0, 0, 0, b'a']).unwrap();
        let start = Instant::now();
        assert_eq!(next(&mut phone), "close 4401");
        assert!(start.elapsed() < Duration::from_secs(2));
        assert!(heard.all().is_empty());
    }

    /// The hash keys the local road's proof, so printing an entry, alone or in a list, shows the device and never the hash.
    #[test]
    fn a_device_entry_never_shows_its_token_hash() {
        let hash = token(1).2;
        let entry = DeviceEntry { id: DEVICE.into(), token_hash: hash.clone() };
        let shown = format!("{entry:?} {:#?}", vec![entry.clone()]);
        assert!(!shown.contains(&hash[..12]), "{shown}");
        assert!(shown.contains(DEVICE) && shown.contains("<redacted>"), "{shown}");
    }

    #[test]
    fn device_ids_and_hashes_are_read_as_the_relay_reads_them() {
        assert!(device_ok(DEVICE));
        assert!(!device_ok("e621e1f8-c36c-495a-93fc-0c247a3e6e5f"), "upper case only, as Swift writes one");
        assert!(!device_ok("E621E1F8C36C495A93FC0C247A3E6E5F"));
        assert!(bytes32(&token(1).1).is_some());
        assert!(bytes32("AAAA").is_none());
        assert!(bytes32(&format!("{}=", &token(1).1[..42])).is_none());
        let heard = Arc::new(Heard::default());
        let d = door(&heard, AUTH_WAIT);
        d.set_devices(&[DeviceEntry { id: "lower-case-is-not-read".into(), token_hash: token(1).2 }, DeviceEntry { id: DEVICE.into(), token_hash: "short".into() }]);
        assert!(d.inner.devices.lock().unwrap().is_empty());
        assert!(same(&[1; 32], &[1; 32]) && !same(&[1; 32], &[2; 32]));
    }
}
