//! A paired phone's session in the trusted core (item 206c, docs/remote-access.md, "The channel in the core"). Before it,
//! the page held each phone's K as a Web Crypto key, answered every hello, and sealed and opened every record, so a
//! script injected into the window held what opens every phone's session. Now the shell learns each K from the phone's own
//! keychain record (`learn`, beside `remote_gate::learn`), answers the hello, checks the finish and keeps the open
//! channel, and no keychain read hands the page K. Since item 206h pairing makes a new phone's K in the shell too
//! (`remote_pairing.rs`), so the desktop app's page never holds one. Since item 206d the
//! relay's socket is the shell's (`remote_relay.rs`), and since item 206g the doors' streams end in the shell too
//! (`remote_door_link.rs`): each feeds its streams to this table directly, and those sessions are the shell's own, which
//! the page's commands cannot name and its reset does not end. The page's own commands below stay for a page that hands
//! the shell frames itself.
//!
//! This is `packages/remote-channel`'s `session.ts` (the Mac's side), `keys.ts` and `channel.ts`, ported step for step onto
//! ring's ECDH P-256, HKDF-SHA-256, HMAC-SHA-256 and AES-256-GCM. The bytes on the wire are the same, so a phone cannot
//! tell which side answered it; `remote_channel_vector.json`, written by `coreChannel.test.ts` from the package itself,
//! pins them:
//!
//! ```text
//! hello    phone -> Mac   0x20 0x01 | device id (16) | phone key (65)          83 bytes
//! welcome  Mac -> phone   0x21 0x01 | Mac key (65) | Mac proof (32)            99 bytes
//! finish   phone -> Mac   0x22 0x01 | phone proof (32)                         34 bytes
//! th     = SHA-256("manut-remote-v1 session" || host id (32) || hello || welcome[0..67))
//! keys   = HKDF-SHA-256(IKM = K, salt = ECDH secret, info = "manut-remote-v1 session <name>" || 0x00 || th)
//! record = 0x30 | AES-256-GCM(flags || chunk), AAD 0x30 0x01, nonce = IV XOR the record number
//! ```
//!
//! Each session has an id the shell draws (`Sessions::hello`), never the road's stream number, which a road gives again
//! once a stream closes: a late frame for a closed stream can then never reach the session that took its number. Every
//! session ends with the switch, a new server (`reset`), and its phone leaving the record or being learned without its K.
//! No error text crosses to the page: only the package's own refusal words.
//!
//! The table is shared by every phone, and a hello costs the sender nothing it has to prove: the device id travels in clear
//! in every hello, so anyone on a road who saw one can say it (item 206e). One device therefore holds at most
//! `SESSIONS_PER_DEVICE` sessions, a handshake whose finish has not come within `HANDSHAKE_WAIT` is dropped, and a hello must
//! name the device the road opened its stream for.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::agreement::{self, EphemeralPrivateKey, UnparsedPublicKey, ECDH_P256};
use ring::{hkdf, hmac};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::lock::LockOrRecover;
#[cfg(any(target_os = "macos", test))]
use crate::remote_keys::Doc;

const HELLO: u8 = 0x20;
const WELCOME: u8 = 0x21;
const FINISH: u8 = 0x22;
pub(crate) const VERSION: u8 = 0x01;
const RECORD_TYPE: u8 = 0x30;
const MORE: u8 = 0x00;
const LAST: u8 = 0x01;
/// An uncompressed P-256 public key: `04`, X, Y.
pub const PUBLIC_KEY_BYTES: usize = 65;
pub(crate) const HASH_BYTES: usize = 32;
const TAG_BYTES: usize = 16;
pub const HELLO_BYTES: usize = 2 + 16 + PUBLIC_KEY_BYTES;
const WELCOME_CORE_BYTES: usize = 2 + PUBLIC_KEY_BYTES;
pub const WELCOME_BYTES: usize = WELCOME_CORE_BYTES + HASH_BYTES;
pub const FINISH_BYTES: usize = 2 + HASH_BYTES;
const LABEL: &[u8] = b"manut-remote-v1 session";
/// The relay's largest payload in one binary message (`MAX_FRAME_BYTES`).
pub const MAX_FRAME_BYTES: usize = 65_532;
const RECORD_OVERHEAD: usize = 1 + 1 + TAG_BYTES;
pub const MAX_CHUNK_BYTES: usize = MAX_FRAME_BYTES - RECORD_OVERHEAD;
/// Records one key seals in one direction (`RECORD_LIMIT`, RFC 8446 section 5.5); the counter never wraps.
pub const RECORD_LIMIT: u64 = 1 << 24;
/// The largest whole message either way (`DEFAULT_MAX_MESSAGE_BYTES`): a chat's catch-up is about 1 MB at most.
pub const MAX_MESSAGE_BYTES: usize = 4 * 1024 * 1024;
/// Sessions the shell keeps at once, handshakes included. The relay holds eight devices a Mac, and each of the three roads
/// may carry one stream of each, with room for a redial whose old stream has not closed yet. Past it a hello is `busy`.
pub const SESSIONS_MAX: usize = 32;
/// Sessions one device holds at once, handshakes included: one on each of the three roads and a redial whose old stream
/// has not closed yet. Past it that device's hello is `busy`, so a device, or anyone who saw its id, cannot take the slots
/// every other phone needs (item 206e). Eight devices at this many fill `SESSIONS_MAX` exactly.
pub const SESSIONS_PER_DEVICE: usize = 4;
/// How long a handshake waits for the phone's finish. A phone answers a welcome in one round trip; a hello whose finish
/// never comes would otherwise hold its slot until the stream closed, and a stream need never close (item 206e). Past it
/// the handshake is dropped, and a finish that comes later is `closed`.
pub const HANDSHAKE_WAIT: Duration = Duration::from_secs(10);

/// The words the package refuses with (`RemoteChannelError`), and `busy` for a full table. Nothing else reaches the page.
pub mod word {
    pub const MALFORMED: &str = "malformed";
    pub const UNKNOWN_DEVICE: &str = "unknown_device";
    pub const UNAUTHENTICATED: &str = "unauthenticated";
    pub const CLOSED: &str = "closed";
    pub const TOO_LARGE: &str = "too_large";
    pub const EXHAUSTED: &str = "exhausted";
    pub const INVALID: &str = "invalid";
    pub const BUSY: &str = "busy";
    pub const OFF: &str = "off";
}

/// One direction's key and IV. The IV is the only derived value kept as bytes, and is wiped when dropped.
pub(crate) struct DirectionKeys {
    key: LessSafeKey,
    iv: Zeroizing<[u8; 12]>,
}

pub(crate) struct HandshakeKeys {
    pub(crate) phone_confirm: hmac::Key,
    pub(crate) mac_confirm: hmac::Key,
    phone_to_mac: DirectionKeys,
    mac_to_phone: DirectionKeys,
}

/// An HKDF output length, as ring asks for one.
struct Len(usize);

impl hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

/// HKDF-SHA-256 with K as the input keying material and the ECDH secret as the salt (`derive` in keys.ts).
pub(crate) fn derive(secret: &[u8; 32], ecdh: &[u8], label: &str, th: &[u8; 32], out: &mut [u8]) -> Result<(), &'static str> {
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, ecdh).extract(secret);
    let info: [&[u8]; 3] = [label.as_bytes(), &[0], th];
    prk.expand(&info, Len(out.len())).and_then(|okm| okm.fill(out)).map_err(|_| word::INVALID)
}

fn direction(secret: &[u8; 32], ecdh: &[u8], purpose: &str, name: &str, th: &[u8; 32]) -> Result<DirectionKeys, &'static str> {
    let mut key = Zeroizing::new([0u8; 32]);
    let mut iv = Zeroizing::new([0u8; 12]);
    derive(secret, ecdh, &format!("manut-remote-v1 {purpose} {name} key"), th, &mut *key)?;
    derive(secret, ecdh, &format!("manut-remote-v1 {purpose} {name} iv"), th, &mut *iv)?;
    let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &*key).map_err(|_| word::INVALID)?);
    Ok(DirectionKeys { key, iv })
}

/// Every key one handshake needs (`handshakeKeys` in keys.ts). The derived bytes are wiped once they are a key, but ring's
/// key types (`hmac::Key`, `LessSafeKey`) are not wiped on drop: ring offers no way to, so their copies stay in freed
/// memory until it is used again.
pub(crate) fn handshake_keys(purpose: &str, secret: &[u8; 32], ecdh: &[u8], th: &[u8; 32]) -> Result<HandshakeKeys, &'static str> {
    let confirm = |name: &str| -> Result<hmac::Key, &'static str> {
        let mut raw = Zeroizing::new([0u8; 32]);
        derive(secret, ecdh, &format!("manut-remote-v1 {purpose} {name}"), th, &mut *raw)?;
        Ok(hmac::Key::new(hmac::HMAC_SHA256, &*raw))
    };
    Ok(HandshakeKeys {
        phone_confirm: confirm("phone confirm")?,
        mac_confirm: confirm("mac confirm")?,
        phone_to_mac: direction(secret, ecdh, purpose, "phone to mac", th)?,
        mac_to_phone: direction(secret, ecdh, purpose, "mac to phone", th)?,
    })
}

fn transcript_hash(host: &[u8; 32], hello: &[u8], welcome_core: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(LABEL);
    hash.update(host);
    hash.update(hello);
    hash.update(welcome_core);
    hash.finalize().into()
}

/// A device id from 16 bytes, in the relay's upper-case 8-4-4-4-12 form (`uuidFromBytes`).
pub(crate) fn uuid_from_bytes(bytes: &[u8]) -> String {
    let hex = data_encoding::HEXUPPER.encode(bytes);
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

pub(crate) fn header(bytes: &[u8], kind: u8, length: usize) -> Result<(), &'static str> {
    if bytes.len() != length || bytes[0] != kind || bytes[1] != VERSION {
        return Err(word::MALFORMED);
    }
    Ok(())
}

/// The Mac's side between its welcome and the phone's finish (`MacSessionHandshake`).
pub struct Pending {
    device: String,
    keys: HandshakeKeys,
    th: [u8; 32],
}

/// A handshake in the table: what waits for the finish, and when its hello was answered.
struct Waiting {
    pending: Pending,
    since: Instant,
}

impl Pending {
    pub fn device(&self) -> &str {
        &self.device
    }

    /// Checks the phone's proof. Only then is the device the one the session belongs to.
    pub fn finish(self, finish: &[u8]) -> Result<Channel, &'static str> {
        header(finish, FINISH, FINISH_BYTES)?;
        hmac::verify(&self.keys.phone_confirm, &self.th, &finish[2..]).map_err(|_| word::UNAUTHENTICATED)?;
        Ok(Channel::mac(self.device, self.keys))
    }
}

/// Answers a hello with a throwaway key the caller made (`acceptSessionWith`): the welcome to send and what waits for the
/// finish. `secret_for` gives the K kept for a device, or nothing for one not kept, which is refused before anything is
/// sent.
fn accept_with(
    hello: &[u8],
    host: &[u8; 32],
    secret_for: impl FnOnce(&str) -> Option<Zeroizing<[u8; 32]>>,
    own: EphemeralPrivateKey,
) -> Result<(Vec<u8>, Pending), &'static str> {
    header(hello, HELLO, HELLO_BYTES)?;
    let device = uuid_from_bytes(&hello[2..18]);
    let secret = secret_for(&device).ok_or(word::UNKNOWN_DEVICE)?;
    let peer = &hello[18..];
    // ring refuses a point that is not on the curve, as Web Crypto does; the length and the `04` are checked first so a
    // compressed or short key is refused the same way.
    if peer.len() != PUBLIC_KEY_BYTES || peer[0] != 0x04 {
        return Err(word::MALFORMED);
    }
    let public = own.compute_public_key().map_err(|_| word::INVALID)?;
    let mut core = Vec::with_capacity(WELCOME_BYTES);
    core.extend_from_slice(&[WELCOME, VERSION]);
    core.extend_from_slice(public.as_ref());
    let th = transcript_hash(host, hello, &core);
    let keys = agreement::agree_ephemeral(own, &UnparsedPublicKey::new(&ECDH_P256, peer), |ecdh| {
        handshake_keys("session", &secret, ecdh, &th)
    })
    .map_err(|_| word::MALFORMED)??;
    let proof = hmac::sign(&keys.mac_confirm, &th);
    core.extend_from_slice(proof.as_ref());
    Ok((core, Pending { device, keys, th }))
}

fn nonce(iv: &[u8; 12], counter: u64) -> Nonce {
    let mut out = *iv;
    for (o, c) in out[4..].iter_mut().zip(counter.to_be_bytes()) {
        *o ^= c;
    }
    Nonce::assume_unique_for_key(out)
}

/// One open session, the Mac's side (`Channel` in channel.ts). The first record that cannot be opened closes it for good.
pub struct Channel {
    device: String,
    send: DirectionKeys,
    receive: DirectionKeys,
    record_limit: u64,
    max_message: usize,
    sent: u64,
    received: u64,
    chunks: Vec<u8>,
    closed: bool,
}

impl Channel {
    pub(crate) fn mac(device: String, keys: HandshakeKeys) -> Channel {
        Channel {
            device,
            send: keys.mac_to_phone,
            receive: keys.phone_to_mac,
            record_limit: RECORD_LIMIT,
            max_message: MAX_MESSAGE_BYTES,
            sent: 0,
            received: 0,
            chunks: Vec::new(),
            closed: false,
        }
    }

    pub fn device(&self) -> &str {
        &self.device
    }

    /// Ends the session: nothing more is sealed or opened, and what was held of a message is dropped.
    pub fn close(&mut self) {
        self.closed = true;
        self.chunks.zeroize();
        self.send.iv.zeroize();
        self.receive.iv.zeroize();
    }

    /// One whole message as the frames to send, in order. Refusing to seal sends nothing, so the session goes on.
    pub fn seal(&mut self, message: &[u8]) -> Result<Vec<Vec<u8>>, &'static str> {
        if self.closed {
            return Err(word::CLOSED);
        }
        if message.len() > self.max_message {
            return Err(word::TOO_LARGE);
        }
        let count = message.len().div_ceil(MAX_CHUNK_BYTES).max(1);
        if self.sent + count as u64 > self.record_limit {
            return Err(word::EXHAUSTED);
        }
        let first = self.sent;
        self.sent += count as u64;
        let mut frames = Vec::with_capacity(count);
        for i in 0..count {
            let chunk = message.get(i * MAX_CHUNK_BYTES..((i + 1) * MAX_CHUNK_BYTES).min(message.len())).unwrap_or(&[]);
            let mut frame = Vec::with_capacity(RECORD_OVERHEAD + chunk.len());
            frame.push(if i == count - 1 { LAST } else { MORE });
            frame.extend_from_slice(chunk);
            let sealed = self.send.key.seal_in_place_append_tag(nonce(&self.send.iv, first + i as u64), Aad::from([RECORD_TYPE, VERSION]), &mut frame);
            if sealed.is_err() {
                // Counters were spent and nothing can be sent in their place, so the session cannot go on.
                self.close();
                return Err(word::CLOSED);
            }
            frame.insert(0, RECORD_TYPE);
            frames.push(frame);
        }
        Ok(frames)
    }

    /// Opens one frame: the whole message when it was the last chunk, `None` while more are to come. Any refusal closes the
    /// session.
    pub fn open(&mut self, frame: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
        if self.closed {
            return Err(word::CLOSED);
        }
        let opened = self.open_now(frame);
        if opened.is_err() {
            self.close();
        }
        opened
    }

    fn open_now(&mut self, frame: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
        if frame.len() > MAX_FRAME_BYTES {
            return Err(word::TOO_LARGE);
        }
        if frame.len() < RECORD_OVERHEAD || frame[0] != RECORD_TYPE {
            return Err(word::MALFORMED);
        }
        if self.received >= self.record_limit {
            return Err(word::EXHAUSTED);
        }
        let mut boxed = Zeroizing::new(frame[1..].to_vec());
        let plain = self
            .receive
            .key
            .open_in_place(nonce(&self.receive.iv, self.received), Aad::from([RECORD_TYPE, VERSION]), &mut boxed)
            .map_err(|_| word::UNAUTHENTICATED)?;
        self.received += 1;
        let flags = plain[0];
        if flags != MORE && flags != LAST {
            return Err(word::MALFORMED);
        }
        let chunk = &plain[1..];
        if self.chunks.len() + chunk.len() > self.max_message {
            return Err(word::TOO_LARGE);
        }
        self.chunks.extend_from_slice(chunk);
        if flags == MORE {
            return Ok(None);
        }
        Ok(Some(std::mem::take(&mut self.chunks)))
    }
}

impl Drop for Channel {
    fn drop(&mut self) {
        self.close();
    }
}

enum State {
    Finish(Waiting),
    Open(Channel),
}

impl State {
    fn device(&self) -> &str {
        match self {
            State::Finish(w) => w.pending.device(),
            State::Open(c) => c.device(),
        }
    }

    /// A handshake whose finish has waited `HANDSHAKE_WAIT` or longer. An open session never expires here.
    fn expired(&self, now: Instant) -> bool {
        matches!(self, State::Finish(w) if now.saturating_duration_since(w.since) >= HANDSHAKE_WAIT)
    }
}

/// Every session the shell holds, and the K and host id it learned from the keychain record.
#[derive(Default)]
pub struct Sessions {
    host: Option<[u8; 32]>,
    secrets: HashMap<String, Zeroizing<[u8; 32]>>,
    sessions: HashMap<u64, State>,
    /// The sessions a road the shell holds answers, by id: the relay's socket (item 206d, `remote_relay.rs`) and the doors
    /// (item 206g, `remote_door_link.rs`). The page never names one: its
    /// commands refuse these ids as `closed`, and its reset at each new server leaves them running, so a paired phone's
    /// session outlives the page reloading. Ids are never given twice, so an id left here after its session ended names
    /// nothing; `take_id` prunes them.
    held: std::collections::HashSet<u64>,
    next: u64,
    /// Whether the server now running serves phones: false in the webhook-only mode (item 274) and after a reset, so a
    /// hello is refused until a new server says it is the whole one.
    phones: bool,
}

#[cfg(any(target_os = "macos", test))]
fn k_bytes(hex: &str) -> Option<Zeroizing<[u8; 32]>> {
    let decoded = Zeroizing::new(data_encoding::HEXLOWER_PERMISSIVE.decode(hex.as_bytes()).ok()?);
    let mut out = Zeroizing::new([0u8; 32]);
    if decoded.len() != 32 {
        return None;
    }
    out.copy_from_slice(&decoded);
    Some(out)
}

impl Sessions {
    /// Learns what the keychain holds. A phone no longer kept, or kept with another K, loses every session it has: its
    /// channel was keyed with what it no longer holds.
    #[cfg(any(target_os = "macos", test))]
    pub fn learn(&mut self, doc: &Doc) {
        let host = doc.host.as_ref().and_then(|h| crate::remote_keys::host_id(&h.x, &h.y)).and_then(|id| crate::remote_door::bytes32(&id));
        let secrets: HashMap<String, Zeroizing<[u8; 32]>> = doc.devices.iter().filter_map(|d| k_bytes(&d.k).map(|k| (d.id.clone(), k))).collect();
        let same_host = host == self.host;
        let before = std::mem::replace(&mut self.secrets, secrets);
        let kept = |device: &str, now: &HashMap<String, Zeroizing<[u8; 32]>>| {
            same_host && now.get(device).is_some_and(|k| before.get(device).is_some_and(|b| **b == **k))
        };
        let now = &self.secrets;
        self.sessions.retain(|_, s| kept(s.device(), now));
        self.host = host;
    }

    /// Learns that nothing is kept: every session ends.
    #[cfg(any(target_os = "macos", test))]
    pub fn learn_none(&mut self) {
        self.host = None;
        self.secrets.clear();
        self.sessions.clear();
    }

    /// Ends every session (the switch off, or a mode with no phones), the roads' included, keeping what was learned.
    pub fn reset(&mut self) {
        self.sessions.clear();
        self.held.clear();
        self.phones = false;
    }

    /// Begins a new server: every session the page held ends, and phones are admitted only if it is the whole mode. The
    /// roads' sessions are the shell's, not the page's, so a new server in the whole mode (the page reloading, say)
    /// leaves them running; the webhook-only mode ends them too, since it serves no phone.
    pub fn begin(&mut self, phones: bool) {
        if phones {
            let held = &self.held;
            self.sessions.retain(|id, _| held.contains(id));
        } else {
            self.reset();
        }
        self.phones = phones;
    }

    /// Whether `device` is a phone the record keeps, as a road asks when a stream opens: a stream for any other
    /// device is the shell's own pairing door's (`remote_pairing.rs`), or is closed.
    pub fn knows(&self, device: &str) -> bool {
        self.secrets.contains_key(device)
    }

    /// Whether the server now running serves phones, which a door reads as a stream opens (`remote_door_link.rs`): false
    /// in the webhook-only mode and after a reset, until a new server says it is the whole one.
    pub fn serves_phones(&self) -> bool {
        self.phones
    }

    /// Whether `id` is a session the table still holds: a keychain read that could not be read clears the table, and a road
    /// that reattaches a page checks each of its streams' sessions against it.
    pub fn holds(&self, id: u64) -> bool {
        self.sessions.contains_key(&id)
    }

    /// Whether `id` is a session a road the shell holds answers now.
    #[cfg(test)]
    pub fn is_shells(&self, id: u64) -> bool {
        self.held.contains(&id) && self.sessions.contains_key(&id)
    }

    /// Refuses (`closed`) a session a road the shell holds answers, for the page's commands, which may name only the page's
    /// own.
    pub fn page_owns(&self, id: u64) -> Result<(), &'static str> {
        if self.held.contains(&id) {
            return Err(word::CLOSED);
        }
        Ok(())
    }

    /// A hello on a stream a road the shell holds opened for `claimed`, admitted as the page's is (`hello_for_phones`), and
    /// held as the shell's. The caller reads the switch inside this table's lock.
    pub fn hello_for_shell(&mut self, switch_on: bool, hello: &[u8], claimed: &str, now: Instant) -> Result<(u64, Vec<u8>), &'static str> {
        let (id, welcome) = self.hello_for_phones(switch_on, hello, claimed, now)?;
        self.held.insert(id);
        Ok((id, welcome))
    }

    /// The device of an open session, or `None` while it is a handshake or gone.
    #[cfg(test)]
    pub fn device_of(&self, id: u64) -> Option<&str> {
        match self.sessions.get(&id) {
            Some(State::Open(c)) => Some(c.device()),
            _ => None,
        }
    }

    /// A hello from the page, admitted only while the switch is on and the server serves phones. The caller reads the
    /// switch while it holds this table's lock, so a reset that follows the switch's turning off always runs after this
    /// check and clears whatever it inserted.
    pub fn hello_for_phones(&mut self, switch_on: bool, hello: &[u8], claimed: &str, now: Instant) -> Result<(u64, Vec<u8>), &'static str> {
        if !switch_on || !self.phones {
            return Err(word::OFF);
        }
        self.hello(hello, claimed, now)
    }

    /// Opens a frame given as base64. Text that cannot be decoded ends the session as any other refusal does.
    pub fn open_b64(&mut self, id: u64, frame: &str) -> Result<Option<Vec<u8>>, &'static str> {
        match from_b64(frame, MAX_FRAME_BYTES) {
            Ok(bytes) => self.open(id, &bytes),
            Err(refusal) => {
                self.close(id);
                Err(refusal)
            }
        }
    }

    /// Checks a finish given as base64; text that cannot be decoded ends the session, as a wrong finish does.
    pub fn finish_b64(&mut self, id: u64, finish: &str, now: Instant) -> Result<String, &'static str> {
        match from_b64(finish, FINISH_BYTES) {
            Ok(bytes) => self.finish(id, &bytes, now),
            Err(refusal) => {
                self.close(id);
                Err(refusal)
            }
        }
    }

    fn take_id(&mut self) -> u64 {
        let sessions = &self.sessions;
        self.held.retain(|id| sessions.contains_key(id));
        self.next += 1;
        self.next
    }

    /// Drops every handshake whose finish has waited too long, before anything counts the table or looks a session up.
    fn expire(&mut self, now: Instant) {
        self.sessions.retain(|_, s| !s.expired(now));
    }

    /// Answers a hello with `own` as the throwaway key, on a stream the road opened for `claimed`: the new session's id and
    /// the welcome. The hello's shape and its device are checked before any slot is counted, so a hello for another device
    /// than the stream's is refused whatever the table holds.
    pub fn hello_with(&mut self, hello: &[u8], claimed: &str, own: EphemeralPrivateKey, now: Instant) -> Result<(u64, Vec<u8>), &'static str> {
        let host = self.host.ok_or(word::OFF)?;
        header(hello, HELLO, HELLO_BYTES)?;
        // The road's device is checked by the road (the relay's token, the door's proof); the hello's is only said. Both
        // are the relay's upper-case spelling, so they are compared exactly.
        if uuid_from_bytes(&hello[2..18]) != claimed {
            return Err(word::UNAUTHENTICATED);
        }
        self.expire(now);
        if self.sessions.len() >= SESSIONS_MAX || self.sessions.values().filter(|s| s.device() == claimed).count() >= SESSIONS_PER_DEVICE {
            return Err(word::BUSY);
        }
        let secrets = &self.secrets;
        let (welcome, pending) = accept_with(hello, &host, |device| secrets.get(device).cloned(), own)?;
        let id = self.take_id();
        self.sessions.insert(id, State::Finish(Waiting { pending, since: now }));
        Ok((id, welcome))
    }

    pub fn hello(&mut self, hello: &[u8], claimed: &str, now: Instant) -> Result<(u64, Vec<u8>), &'static str> {
        let own = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).map_err(|_| word::INVALID)?;
        self.hello_with(hello, claimed, own, now)
    }

    /// Checks a finish: the device it proved. A wrong one ends the session, and so does one that came too late.
    pub fn finish(&mut self, id: u64, finish: &[u8], now: Instant) -> Result<String, &'static str> {
        self.expire(now);
        let pending = match self.sessions.remove(&id) {
            Some(State::Finish(w)) => w.pending,
            Some(open @ State::Open(_)) => {
                self.sessions.insert(id, open);
                return Err(word::CLOSED);
            }
            None => return Err(word::CLOSED),
        };
        // Unpaired between the hello and the finish: `learn` already ended it, so it is not found above.
        let channel = pending.finish(finish)?;
        let device = channel.device().to_owned();
        self.sessions.insert(id, State::Open(channel));
        Ok(device)
    }

    fn channel(&mut self, id: u64) -> Result<&mut Channel, &'static str> {
        match self.sessions.get_mut(&id) {
            Some(State::Open(c)) => Ok(c),
            _ => Err(word::CLOSED),
        }
    }

    /// Opens one frame of an open session; a refusal ends the session.
    pub fn open(&mut self, id: u64, frame: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
        let opened = self.channel(id)?.open(frame);
        if opened.is_err() {
            self.sessions.remove(&id);
        }
        opened
    }

    /// Seals one message for an open session. `too_large` and `exhausted` send nothing and keep it, as the package does.
    pub fn seal(&mut self, id: u64, message: &[u8]) -> Result<Vec<Vec<u8>>, &'static str> {
        let sealed = self.channel(id)?.seal(message);
        if sealed == Err(word::CLOSED) {
            self.sessions.remove(&id);
        }
        sealed
    }

    pub fn close(&mut self, id: u64) {
        self.sessions.remove(&id);
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.sessions.len()
    }
}

/// The one table for the process: the page's commands and the relay socket (`remote_relay.rs`) both use it.
pub(crate) static SESSIONS: LazyLock<Mutex<Sessions>> = LazyLock::new(|| Mutex::new(Sessions::default()));

fn with<T>(f: impl FnOnce(&mut Sessions) -> T) -> T {
    f(&mut SESSIONS.lock_or_recover())
}

/// Learns the keychain record, beside `remote_gate::learn`, each time the shell reads or writes it.
#[cfg(any(target_os = "macos", test))]
pub fn learn(doc: Option<&Doc>) {
    with(|s| match doc {
        Some(doc) => s.learn(doc),
        None => s.learn_none(),
    });
}

/// Ends every session (the switch turned off).
pub fn reset() {
    with(Sessions::reset);
}

fn b64(bytes: &[u8]) -> String {
    data_encoding::BASE64.encode(bytes)
}

fn from_b64(text: &str, max: usize) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    // Checked before decoding, so an oversized text is never decoded whole.
    if text.len() > max.div_ceil(3) * 4 {
        return Err(word::TOO_LARGE);
    }
    data_encoding::BASE64.decode(text.as_bytes()).map(Zeroizing::new).map_err(|_| word::MALFORMED)
}

#[derive(serde::Serialize, Debug)]
pub struct Welcome {
    pub id: u64,
    pub welcome: String,
}

/// A phone's hello on a stream the road opened for `device`: the session's id and the welcome to send back. Refused while
/// the switch is off.
#[tauri::command]
pub async fn remote_channel_hello(hello: String, device: String) -> Result<Welcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = from_b64(&hello, HELLO_BYTES)?;
        // The switch is read inside the table's lock (the gate's lock is never held while this one is taken, so the
        // order is safe), so no reset can fall between the check and the insert.
        with(|s| s.hello_for_phones(crate::remote_keys::gate().is_on(), &bytes, &device, Instant::now())).map(|(id, welcome)| Welcome { id, welcome: b64(&welcome) })
    })
    .await
    .map_err(|_| word::INVALID.to_string())?
    .map_err(String::from)
}

/// The phone's finish: the device the session belongs to.
#[tauri::command]
pub async fn remote_channel_finish(id: u64, finish: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with(|s| s.page_owns(id).and_then(|()| s.finish_b64(id, &finish, Instant::now())))
    })
    .await
    .map_err(|_| word::INVALID.to_string())?
    .map_err(String::from)
}

/// One frame from the phone: the whole message (base64) once its last chunk is in, else nothing.
#[tauri::command]
pub async fn remote_channel_open(id: u64, frame: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with(|s| s.page_owns(id).and_then(|()| s.open_b64(id, &frame))).map(|m| m.map(|m| b64(&Zeroizing::new(m))))
    })
    .await
    .map_err(|_| word::INVALID.to_string())?
    .map_err(String::from)
}

/// One message to the phone (base64): the frames to send, in order.
#[tauri::command]
pub async fn remote_channel_seal(id: u64, message: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = from_b64(&message, MAX_MESSAGE_BYTES)?;
        with(|s| s.page_owns(id).and_then(|()| s.seal(id, &bytes))).map(|frames| frames.iter().map(|f| b64(f)).collect())
    })
    .await
    .map_err(|_| word::INVALID.to_string())?
    .map_err(String::from)
}

/// Ends one session; nothing is said back.
#[tauri::command]
pub fn remote_channel_close(id: u64) {
    // A session the relay socket holds is the shell's to end, never the page's.
    with(|s| {
        if s.page_owns(id).is_ok() {
            s.close(id);
        }
    });
}

/// Ends every session, as a new server begins with none. `phones` is false for the webhook-only mode, whose hellos the
/// shell then refuses itself, whatever the page sends.
#[tauri::command]
pub fn remote_channel_reset(phones: bool) {
    with(|s| s.begin(phones));
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::remote_keys::{Device, HostKey};
    use serde_json::Value;

    /// A phone for other modules' tests (the relay socket's, `remote_relay.rs`): says its hello, answers the welcome, then
    /// seals and opens records, all through this module's own phone side.
    pub(crate) struct TestPhone {
        phone: Phone,
        own: Option<(Vec<u8>, EphemeralPrivateKey)>,
        channel: Option<Channel>,
    }

    impl TestPhone {
        /// A phone `id` holding K = `k` repeated, for the record `test_doc` makes.
        pub(crate) fn new(id: &str, k: u8) -> Self {
            TestPhone { phone: phone(id, k), own: None, channel: None }
        }

        pub(crate) fn hello(&mut self) -> Vec<u8> {
            let (hello, own) = self.phone.hello();
            self.own = Some((hello.clone(), own));
            hello
        }

        /// The finish for `welcome`; the phone's channel is then open.
        pub(crate) fn finish(&mut self, welcome: &[u8]) -> Result<Vec<u8>, &'static str> {
            let (hello, own) = self.own.take().ok_or(word::CLOSED)?;
            let (finish, keys) = self.phone.welcome(&hello, own, welcome)?;
            self.channel = Some(phone_channel(keys));
            Ok(finish)
        }

        pub(crate) fn seal(&mut self, message: &[u8]) -> Vec<Vec<u8>> {
            self.channel.as_mut().expect("open").seal(message).unwrap()
        }

        pub(crate) fn open(&mut self, frame: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
            self.channel.as_mut().ok_or(word::CLOSED)?.open(frame)
        }
    }

    /// The record the test phones belong to: made-up host coordinates and each `(id, k)` as a phone.
    pub(crate) fn test_doc(phones: &[(&str, u8)]) -> Doc {
        doc(phones.iter().map(|(id, k)| device(id, *k)).collect())
    }

    /// The phone's side, test-only (`startSession` and `receiveWelcome`), so a whole session runs in Rust.
    struct Phone {
        device: String,
        secret: [u8; 32],
        host: [u8; 32],
    }

    impl Phone {
        fn hello(&self) -> (Vec<u8>, EphemeralPrivateKey) {
            let own = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).unwrap();
            let mut hello = vec![HELLO, VERSION];
            hello.extend(data_encoding::HEXUPPER.decode(self.device.replace('-', "").as_bytes()).unwrap());
            hello.extend_from_slice(own.compute_public_key().unwrap().as_ref());
            (hello, own)
        }

        /// The finish, and the phone's own keys (to seal toward the Mac and open what it sends).
        fn welcome(&self, hello: &[u8], own: EphemeralPrivateKey, welcome: &[u8]) -> Result<(Vec<u8>, HandshakeKeys), &'static str> {
            header(welcome, WELCOME, WELCOME_BYTES)?;
            let th = transcript_hash(&self.host, hello, &welcome[..WELCOME_CORE_BYTES]);
            let keys = agreement::agree_ephemeral(own, &UnparsedPublicKey::new(&ECDH_P256, &welcome[2..WELCOME_CORE_BYTES]), |ecdh| {
                handshake_keys("session", &self.secret, ecdh, &th)
            })
            .map_err(|_| word::MALFORMED)??;
            hmac::verify(&keys.mac_confirm, &th, &welcome[WELCOME_CORE_BYTES..]).map_err(|_| word::UNAUTHENTICATED)?;
            let mut finish = vec![FINISH, VERSION];
            finish.extend_from_slice(hmac::sign(&keys.phone_confirm, &th).as_ref());
            Ok((finish, keys))
        }
    }

    /// A channel from the phone's side, from the same keys the other way round.
    pub(crate) fn phone_channel(keys: HandshakeKeys) -> Channel {
        Channel {
            device: String::new(),
            send: keys.phone_to_mac,
            receive: keys.mac_to_phone,
            record_limit: RECORD_LIMIT,
            max_message: MAX_MESSAGE_BYTES,
            sent: 0,
            received: 0,
            chunks: Vec::new(),
            closed: false,
        }
    }

    const DEVICE: &str = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
    const OTHER: &str = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";

    fn host_key() -> HostKey {
        // Made-up coordinates: only their hash, the host id, is used here.
        HostKey { d: crate::remote_keys::b64url(&[3; 32]), x: crate::remote_keys::b64url(&[1; 32]), y: crate::remote_keys::b64url(&[2; 32]) }
    }

    fn device(id: &str, k: u8) -> Device {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": "Phone", "pairedAt": 1, "lastSeen": null, "k": data_encoding::HEXLOWER.encode(&[k; 32]),
            "tokenHash": "A".repeat(43), "credentialId": "AAAA", "publicKey": "A".repeat(87), "signCount": 0,
        }))
        .unwrap()
    }

    fn doc(devices: Vec<Device>) -> Doc {
        Doc { v: 1, host: Some(host_key()), devices }
    }

    fn host_bytes() -> [u8; 32] {
        let id = crate::remote_keys::host_id(&host_key().x, &host_key().y).unwrap();
        crate::remote_door::bytes32(&id).unwrap()
    }

    fn phone(id: &str, k: u8) -> Phone {
        Phone { device: id.to_owned(), secret: [k; 32], host: host_bytes() }
    }

    /// A whole session through `Sessions`: the session's id and the phone's channel.
    fn open_session(s: &mut Sessions, p: &Phone) -> (u64, Channel) {
        let (hello, own) = p.hello();
        let (id, welcome) = say(s, &hello).unwrap();
        let (finish, keys) = p.welcome(&hello, own, &welcome).unwrap();
        assert_eq!(fin(s, id, &finish).unwrap(), p.device);
        (id, phone_channel(keys))
    }

    /// A hello on a stream the road opened for the device the hello names, now.
    fn say(s: &mut Sessions, hello: &[u8]) -> Result<(u64, Vec<u8>), &'static str> {
        let claimed = if hello.len() >= 18 { uuid_from_bytes(&hello[2..18]) } else { DEVICE.to_owned() };
        s.hello(hello, &claimed, Instant::now())
    }

    fn fin(s: &mut Sessions, id: u64, finish: &[u8]) -> Result<String, &'static str> {
        s.finish(id, finish, Instant::now())
    }

    /// The `i`th made-up device id, in the relay's upper-case spelling.
    fn nth(i: usize) -> String {
        format!("{i:08X}-0000-4000-8000-{i:012X}")
    }

    #[test]
    fn a_whole_session_carries_messages_both_ways_and_in_chunks() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, mut phone) = open_session(&mut s, &phone(DEVICE, 1));
        for frame in phone.seal(b"{\"t\":\"status\"}").unwrap() {
            assert_eq!(s.open(id, &frame).unwrap().as_deref(), Some(&b"{\"t\":\"status\"}"[..]));
        }
        // Larger than one chunk: two frames, the first opening to nothing yet.
        let big = vec![7u8; MAX_CHUNK_BYTES + 1];
        let frames = s.seal(id, &big).unwrap();
        assert_eq!(frames.len(), 2);
        assert!(frames.iter().all(|f| f.len() <= MAX_FRAME_BYTES));
        assert_eq!(phone.open(&frames[0]).unwrap(), None);
        assert_eq!(phone.open(&frames[1]).unwrap(), Some(big));
        // Exactly one chunk is one frame.
        assert_eq!(s.seal(id, &vec![1u8; MAX_CHUNK_BYTES]).unwrap().len(), 1);
    }

    #[test]
    fn a_phone_not_kept_or_with_another_k_or_a_wrong_finish_gets_no_session() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (hello, _) = phone(OTHER, 1).hello();
        assert_eq!(say(&mut s, &hello), Err(word::UNKNOWN_DEVICE));
        // Another K: the Mac's proof does not check on the phone, and the phone's finish would not check here.
        let wrong = phone(DEVICE, 2);
        let (hello, own) = wrong.hello();
        let (id, welcome) = say(&mut s, &hello).unwrap();
        assert_eq!(wrong.welcome(&hello, own, &welcome).err(), Some(word::UNAUTHENTICATED));
        let mut finish = vec![FINISH, VERSION];
        finish.extend_from_slice(&[0u8; 32]);
        assert_eq!(fin(&mut s, id, &finish), Err(word::UNAUTHENTICATED));
        // Ended by the wrong finish: a second try finds nothing.
        assert_eq!(fin(&mut s, id, &finish), Err(word::CLOSED));
        assert_eq!(s.len(), 0);
    }

    #[test]
    fn malformed_handshakes_are_refused_by_their_shape() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (hello, _) = phone(DEVICE, 1).hello();
        assert_eq!(say(&mut s, &hello[..HELLO_BYTES - 1]), Err(word::MALFORMED));
        let mut long = hello.clone();
        long.push(0);
        assert_eq!(say(&mut s, &long), Err(word::MALFORMED));
        let mut version = hello.clone();
        version[1] = 2;
        assert_eq!(say(&mut s, &version), Err(word::MALFORMED));
        // A compressed point, and a point off the curve.
        let mut compressed = hello.clone();
        compressed[18] = 0x02;
        assert_eq!(say(&mut s, &compressed), Err(word::MALFORMED));
        let mut off = hello.clone();
        off[19..].fill(1);
        assert_eq!(say(&mut s, &off), Err(word::MALFORMED));
        assert_eq!(s.len(), 0);
    }

    #[test]
    fn no_record_no_session_and_a_full_table_is_busy() {
        let mut s = Sessions::default();
        let (hello, _) = phone(DEVICE, 1).hello();
        assert_eq!(say(&mut s, &hello), Err(word::OFF));
        // One device more than the table holds at its per-device limit: the last is turned away by the table's own limit.
        let devices = SESSIONS_MAX / SESSIONS_PER_DEVICE;
        s.learn(&doc((0..=devices).map(|i| device(&nth(i), 1)).collect()));
        for i in 0..devices {
            for _ in 0..SESSIONS_PER_DEVICE {
                let (hello, _) = phone(&nth(i), 1).hello();
                say(&mut s, &hello).unwrap();
            }
        }
        assert_eq!(s.len(), SESSIONS_MAX);
        let (hello, _) = phone(&nth(devices), 1).hello();
        assert_eq!(say(&mut s, &hello), Err(word::BUSY));
        s.reset();
        assert_eq!(s.len(), 0);
        assert!(say(&mut s, &hello).is_ok());
    }

    #[test]
    fn one_device_holds_at_most_its_own_share_of_the_table() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1), device(OTHER, 3)]));
        // Open sessions count as handshakes do: two of each.
        let (open, _) = open_session(&mut s, &phone(DEVICE, 1));
        open_session(&mut s, &phone(DEVICE, 1));
        let mut waiting = Vec::new();
        for _ in 2..SESSIONS_PER_DEVICE {
            let (hello, _) = phone(DEVICE, 1).hello();
            waiting.push(say(&mut s, &hello).unwrap().0);
        }
        // One past the device's limit is busy, with the table far from full, and another phone is not held up.
        let (hello, _) = phone(DEVICE, 1).hello();
        assert_eq!(say(&mut s, &hello), Err(word::BUSY));
        assert_eq!(s.len(), SESSIONS_PER_DEVICE);
        open_session(&mut s, &phone(OTHER, 3));
        // A session that ends, open or still in its handshake, gives its place back.
        s.close(open);
        assert!(say(&mut s, &hello).is_ok());
        assert_eq!(say(&mut s, &hello), Err(word::BUSY));
        s.close(waiting[0]);
        assert!(say(&mut s, &hello).is_ok());
    }

    #[test]
    fn a_handshake_whose_finish_does_not_come_is_dropped_at_its_wait() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let start = Instant::now();
        let just_before = start + HANDSHAKE_WAIT - Duration::from_millis(1);
        let p = phone(DEVICE, 1);
        // An open session, finished one moment inside its wait, which never expires after it.
        let (hello, own) = p.hello();
        let (open, welcome) = s.hello(&hello, DEVICE, start).unwrap();
        let (finish, keys) = p.welcome(&hello, own, &welcome).unwrap();
        assert_eq!(s.finish(open, &finish, just_before).unwrap(), DEVICE);
        let mut phone_side = phone_channel(keys);
        // Handshakes that fill the rest of the device's places, the first of which has its finish ready but late.
        let (late_hello, late_own) = p.hello();
        let (late, late_welcome) = s.hello(&late_hello, DEVICE, start).unwrap();
        let (late_finish, _) = p.welcome(&late_hello, late_own, &late_welcome).unwrap();
        for _ in 2..SESSIONS_PER_DEVICE {
            let (hello, _) = p.hello();
            s.hello(&hello, DEVICE, start).unwrap();
        }
        let (hello, _) = p.hello();
        // One moment before the wait ends they still hold their places.
        assert_eq!(s.hello(&hello, DEVICE, just_before), Err(word::BUSY));
        // At the wait they are dropped: a new hello is taken, and the late finish finds nothing.
        let at = start + HANDSHAKE_WAIT;
        assert!(s.hello(&hello, DEVICE, at).is_ok());
        assert_eq!(s.len(), 2);
        assert_eq!(s.finish(late, &late_finish, at), Err(word::CLOSED));
        // The open session goes on long after.
        let later = start + HANDSHAKE_WAIT * 360;
        assert!(s.hello(&p.hello().0, DEVICE, later).is_ok());
        let frame = phone_side.seal(b"still here").unwrap().remove(0);
        assert_eq!(s.open(open, &frame).unwrap().as_deref(), Some(&b"still here"[..]));
    }

    #[test]
    fn a_hello_for_another_device_than_the_streams_is_refused() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1), device(OTHER, 3)]));
        let (hello, _) = phone(DEVICE, 1).hello();
        let now = Instant::now();
        // Another paired device's stream, the same id in another spelling, and no device at all.
        assert_eq!(s.hello(&hello, OTHER, now), Err(word::UNAUTHENTICATED));
        assert_eq!(s.hello(&hello, &DEVICE.to_lowercase(), now), Err(word::UNAUTHENTICATED));
        assert_eq!(s.hello(&hello, "", now), Err(word::UNAUTHENTICATED));
        assert_eq!(s.len(), 0);
        // Refused before any place is counted: a device at its limit is still told the mismatch, not busy.
        for _ in 0..SESSIONS_PER_DEVICE {
            say(&mut s, &phone(OTHER, 3).hello().0).unwrap();
        }
        assert_eq!(s.hello(&phone(OTHER, 3).hello().0, DEVICE, now), Err(word::UNAUTHENTICATED));
        assert!(s.hello(&hello, DEVICE, now).is_ok());
    }

    #[test]
    fn unpair_a_new_k_or_an_unreadable_record_ends_that_phones_sessions_only() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1), device(OTHER, 3)]));
        let (a, mut pa) = open_session(&mut s, &phone(DEVICE, 1));
        let (b, _) = open_session(&mut s, &phone(OTHER, 3));
        // A handshake under way for the phone that leaves ends too.
        let (hello, _) = phone(DEVICE, 1).hello();
        let (pending, _) = say(&mut s, &hello).unwrap();
        s.learn(&doc(vec![device(OTHER, 3)]));
        let frame = pa.seal(b"x").unwrap().remove(0);
        assert_eq!(s.open(a, &frame), Err(word::CLOSED));
        assert_eq!(fin(&mut s, pending, &[FINISH, VERSION]), Err(word::CLOSED));
        assert!(s.seal(b, b"y").is_ok());
        // The same phone kept with a new K: its session was keyed with the old one.
        s.learn(&doc(vec![device(OTHER, 4)]));
        assert_eq!(s.seal(b, b"y"), Err(word::CLOSED));
        let (c, _) = open_session(&mut s, &phone(OTHER, 4));
        s.learn_none();
        assert_eq!(s.seal(c, b"z"), Err(word::CLOSED));
    }

    #[test]
    fn a_changed_repeated_or_reordered_record_ends_the_session() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, mut phone) = open_session(&mut s, &phone(DEVICE, 1));
        let first = phone.seal(b"one").unwrap().remove(0);
        let second = phone.seal(b"two").unwrap().remove(0);
        assert!(s.open(id, &second).is_err());
        assert_eq!(s.open(id, &first), Err(word::CLOSED));

        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, mut phone) = open_session(&mut s, &super::tests::phone(DEVICE, 1));
        let mut changed = phone.seal(b"one").unwrap().remove(0);
        changed[5] ^= 1;
        assert_eq!(s.open(id, &changed), Err(word::UNAUTHENTICATED));

        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, mut phone) = open_session(&mut s, &super::tests::phone(DEVICE, 1));
        let frame = phone.seal(b"one").unwrap().remove(0);
        assert!(s.open(id, &frame).is_ok());
        assert_eq!(s.open(id, &frame), Err(word::UNAUTHENTICATED));
        // A record the Mac sealed cannot be sent back to it.
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, _) = open_session(&mut s, &super::tests::phone(DEVICE, 1));
        let own = s.seal(id, b"back").unwrap().remove(0);
        assert_eq!(s.open(id, &own), Err(word::UNAUTHENTICATED));
    }

    #[test]
    fn the_message_limit_and_the_frame_limit_hold_at_one_past() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, _) = open_session(&mut s, &phone(DEVICE, 1));
        assert_eq!(s.seal(id, &vec![0u8; MAX_MESSAGE_BYTES + 1]), Err(word::TOO_LARGE));
        // Refusing to seal ends nothing.
        assert_eq!(s.seal(id, &vec![0u8; MAX_MESSAGE_BYTES]).unwrap().len(), MAX_MESSAGE_BYTES.div_ceil(MAX_CHUNK_BYTES));
        assert_eq!(s.open(id, &vec![RECORD_TYPE; MAX_FRAME_BYTES + 1]), Err(word::TOO_LARGE));
        // The phone's message one byte past the limit: refused as its chunks arrive, and the session ends.
        let (id, mut phone) = open_session(&mut s, &phone(DEVICE, 1));
        phone.max_message = MAX_MESSAGE_BYTES + 1;
        let frames = phone.seal(&vec![0u8; MAX_MESSAGE_BYTES + 1]).unwrap();
        let last = frames.len() - 1;
        for frame in &frames[..last] {
            assert_eq!(s.open(id, frame), Ok(None));
        }
        assert_eq!(s.open(id, &frames[last]), Err(word::TOO_LARGE));
        assert_eq!(s.seal(id, b"x"), Err(word::CLOSED));
    }

    #[test]
    fn the_relay_sockets_sessions_outlive_a_new_server_and_the_page_cannot_name_them() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1), device(OTHER, 2)]));
        s.begin(true);
        // One session the relay socket holds, one the page holds.
        let mut relay_phone = TestPhone::new(DEVICE, 1);
        let hello = relay_phone.hello();
        let (relay, welcome) = s.hello_for_shell(true, &hello, DEVICE, Instant::now()).unwrap();
        let finish = relay_phone.finish(&welcome).unwrap();
        assert_eq!(s.finish(relay, &finish, Instant::now()).as_deref(), Ok(DEVICE));
        let (page, _) = open_session(&mut s, &phone(OTHER, 2));
        assert!(s.is_shells(relay) && !s.is_shells(page));
        assert_eq!(s.device_of(relay), Some(DEVICE));
        // The page may name only its own.
        assert_eq!(s.page_owns(relay), Err(word::CLOSED));
        assert_eq!(s.page_owns(page), Ok(()));
        // The page reloading begins a new server: its own session ends, the relay's goes on.
        s.begin(true);
        assert!(s.is_shells(relay));
        assert_eq!(s.device_of(page), None);
        assert_eq!(s.len(), 1);
        // The webhook-only mode, and the switch's turning off, end the relay's too.
        s.begin(false);
        assert_eq!(s.len(), 0);
        assert!(!s.is_shells(relay));
        // Only a kept phone is the relay socket's to answer; any other stream is the pairing door's.
        assert!(s.knows(DEVICE) && !s.knows(&nth(9)));
    }

    #[test]
    fn a_hello_needs_the_switch_and_a_server_that_serves_phones() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (hello, _) = phone(DEVICE, 1).hello();
        // No server has begun: refused, as in the webhook-only mode.
        assert_eq!(s.hello_for_phones(true, &hello, DEVICE, Instant::now()), Err(word::OFF));
        s.begin(false);
        assert_eq!(s.hello_for_phones(true, &hello, DEVICE, Instant::now()), Err(word::OFF));
        s.begin(true);
        assert_eq!(s.hello_for_phones(false, &hello, DEVICE, Instant::now()), Err(word::OFF));
        assert!(s.hello_for_phones(true, &hello, DEVICE, Instant::now()).is_ok());
        // The switch turning off resets: a hello after it is refused until a new server begins.
        s.reset();
        assert_eq!(s.len(), 0);
        assert_eq!(s.hello_for_phones(true, &hello, DEVICE, Instant::now()), Err(word::OFF));
    }

    #[test]
    fn a_frame_or_finish_that_cannot_be_decoded_ends_its_session() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, _) = open_session(&mut s, &phone(DEVICE, 1));
        assert_eq!(s.open_b64(id, "!!!!"), Err(word::MALFORMED));
        assert_eq!(s.len(), 0);
        let (id, _) = open_session(&mut s, &phone(DEVICE, 1));
        assert_eq!(s.open_b64(id, &"A".repeat(MAX_FRAME_BYTES.div_ceil(3) * 4 + 4)), Err(word::TOO_LARGE));
        assert_eq!(s.len(), 0);
        let (hello, _) = phone(DEVICE, 1).hello();
        let (id, _) = s.hello(&hello, DEVICE, Instant::now()).unwrap();
        assert_eq!(s.finish_b64(id, "!!!!", Instant::now()), Err(word::MALFORMED));
        assert_eq!(s.len(), 0);
    }

    #[test]
    fn the_receive_counter_ends_one_past_its_limit() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, mut phone) = open_session(&mut s, &phone(DEVICE, 1));
        if let Some(State::Open(c)) = s.sessions.get_mut(&id) {
            c.record_limit = 2;
        }
        for _ in 0..2 {
            let frame = phone.seal(b"a").unwrap().remove(0);
            assert_eq!(s.open(id, &frame).unwrap().as_deref(), Some(&b"a"[..]));
        }
        let frame = phone.seal(b"a").unwrap().remove(0);
        assert_eq!(s.open(id, &frame), Err(word::EXHAUSTED));
        assert_eq!(s.len(), 0);
    }

    #[test]
    fn the_record_counter_ends_at_its_limit() {
        let mut s = Sessions::default();
        s.learn(&doc(vec![device(DEVICE, 1)]));
        let (id, _) = open_session(&mut s, &phone(DEVICE, 1));
        if let Some(State::Open(c)) = s.sessions.get_mut(&id) {
            c.record_limit = 2;
        }
        assert!(s.seal(id, b"a").is_ok());
        assert_eq!(s.seal(id, &vec![0u8; MAX_CHUNK_BYTES + 1]), Err(word::EXHAUSTED));
        assert!(s.seal(id, b"b").is_ok());
        assert_eq!(s.seal(id, b"c"), Err(word::EXHAUSTED));
    }

    #[test]
    fn base64_from_the_page_is_bounded_before_it_is_decoded() {
        assert_eq!(from_b64(&"A".repeat(HELLO_BYTES.div_ceil(3) * 4 + 4), HELLO_BYTES).err(), Some(word::TOO_LARGE));
        assert_eq!(from_b64("!!!!", HELLO_BYTES).err(), Some(word::MALFORMED));
        assert_eq!(from_b64(&b64(&[1u8; HELLO_BYTES]), HELLO_BYTES).unwrap().len(), HELLO_BYTES);
    }

    /// The package's own bytes (`coreChannel.test.ts` writes them from `@manut/remote-channel` with fixed throwaway keys):
    /// the transcript, both proofs, every key, and a record each way are the same here.
    #[test]
    fn matches_the_bytes_the_package_makes() {
        let v: Value = serde_json::from_str(include_str!("remote_channel_vector.json")).unwrap();
        let hex = |k: &str| data_encoding::HEXLOWER.decode(v[k].as_str().unwrap().as_bytes()).unwrap();
        let host: [u8; 32] = crate::remote_door::bytes32(v["hostId"].as_str().unwrap()).unwrap();
        let secret: [u8; 32] = hex("k").try_into().unwrap();
        let (hello, welcome, finish, ecdh) = (hex("hello"), hex("welcome"), hex("finish"), hex("ecdh"));
        assert_eq!(uuid_from_bytes(&hello[2..18]), v["deviceId"].as_str().unwrap());
        let th = transcript_hash(&host, &hello, &welcome[..WELCOME_CORE_BYTES]);
        assert_eq!(data_encoding::HEXLOWER.encode(&th), v["th"].as_str().unwrap());
        let keys = handshake_keys("session", &secret, &ecdh, &th).unwrap();
        assert!(hmac::verify(&keys.mac_confirm, &th, &welcome[WELCOME_CORE_BYTES..]).is_ok());
        let pending = Pending { device: v["deviceId"].as_str().unwrap().to_owned(), keys, th };
        let mut mac = pending.finish(&finish).unwrap();
        assert_eq!(mac.open(&hex("phoneRecord")).unwrap(), Some(v["phoneMessage"].as_str().unwrap().as_bytes().to_vec()));
        assert_eq!(mac.seal(v["macMessage"].as_str().unwrap().as_bytes()).unwrap(), vec![hex("macRecord")]);
        // The production responder, on the fixture's hello with a random key of its own: its welcome has the fixture's
        // two header bytes and length (its key and proof differ, as the key does).
        let own = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).unwrap();
        let (made, _) = accept_with(&hello, &host, |_| Some(Zeroizing::new(secret)), own).unwrap();
        assert_eq!(made[..2], welcome[..2]);
        assert_eq!(made.len(), welcome.len());
    }
}
