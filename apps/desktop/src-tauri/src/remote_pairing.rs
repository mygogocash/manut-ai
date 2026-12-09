//! "Pair a phone", the Mac's side, in the trusted core (item 206h; docs/remote-access.md, "Pairing in the core"). Until it,
//! the page ran the whole pairing (`src/remote/pairing.ts` on `@manut/remote-channel`'s `macPairing`): it read the pairing
//! door's raw frames on every road, made the new phone's K, sealed it into the grant, checked the passkey, and handed the
//! keychain the record with K in it. So a script injected into the window could read K, or keep a phone with a K it chose.
//! Now the shell does each step, and the page is handed only what it draws: the code to show, that the phone committed, that
//! the digits may be typed, that the passkey checked out, and the new phone's name once it is kept.
//!
//! This is the package's `pairing.ts` (the Mac's side), `offer.ts`, `grant.ts` and the registration half of `webauthn.ts`,
//! ported step for step onto `remote_channel.rs`'s key schedule, so a phone cannot tell which side answered it;
//! `remote_pairing_vector.json`, written by `corePairing.test.ts` from the package itself, pins the bytes:
//!
//! ```text
//! commit   phone -> Mac   0x10 0x01 | SHA-256("manut-remote-v1 pair commit" || phone key) (32)   34 bytes
//! key      Mac -> phone   0x11 0x01 | Mac key (65)                                                67 bytes
//! proof    phone -> Mac   0x12 0x01 | phone key (65) | phone proof (32)                           99 bytes
//! confirm  Mac -> phone   0x13 0x01 | Mac proof (32)                                              34 bytes
//! th          = SHA-256("manut-remote-v1 pair" || host id (32) || door id (16) || commit || key || proof[0..67))
//! keys        = HKDF-SHA-256(IKM = pairing secret, salt = ECDH secret, info = label || 0x00 || th)
//! check code  = the first 4 bytes of HKDF(..., "manut-remote-v1 pair check code"), big-endian, mod 10,000
//! grant       = 0x40 0x01 | device id (16) | door token (32) | K (32), sealed on the pairing channel
//! ```
//!
//! Every rule the page kept holds here: one code at a time, its two minutes (`PAIRING_TTL`), spent at the first commit
//! whatever it brings; the digits compared once, without an early exit, and a wrong or late code ends the pairing; the
//! passkey's own two minutes from the digits on (`REGISTRATION_TTL`); a passkey that belongs to another phone, or a Mac
//! that keeps seven already, refused; and the phone kept only through the shell's own pairing window
//! (`remote_keys::keep_pending`). What the page decided by itself, whether the person or phone that asked may still pair
//! (`may` in serve.ts and host.ts), it still decides, at the same two moments as before: before the keychain write
//! (`keep`) and after it (`finish`), each within `KEEP_WAIT`, and a page that does not answer keeps nothing.
//!
//! Since item 206k the phone `keep` writes is pending (an item of its own, `remote_keys::PENDING_ACCOUNT`): the gate, the
//! sessions and the page's read leave it out, but for the open pairing's own read-back. `finish` moves it among the paired
//! phones before the phone is told, and reads the switch and the record again once that write is back. A pairing cut off
//! between the two (the app quitting, or a removal the keychain refused) leaves it pending, never paired, and the app's
//! start and each new pairing sweep it.
//!
//! The pairing door's stream is bound here when a road opens it (`bind`), and its frames are answered here
//! (`on_frame`), under the road's own lock: what they send goes back to that road to send. Everything else that sends
//! (the grant after the digits, the outcome after the keychain write, the close at an expiry or a cancel) goes through the
//! road's `PairWire`, never while this or any road's lock is held. Nothing here is logged, and no error names a key, a
//! code, a frame or a message.

use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use ring::agreement::{self, EphemeralPrivateKey, UnparsedPublicKey, ECDH_P256};
use ring::hmac;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::lock::LockOrRecover;
use crate::remote_channel::{derive, handshake_keys, header, uuid_from_bytes, word, Channel, HandshakeKeys, HASH_BYTES, PUBLIC_KEY_BYTES, VERSION};
use crate::remote_keys::{b64url, from_b64url, Device, Doc, Level, MAX_PHONES};
use crate::remote_passkey::{verify_registration, Registration, Rp};
use crate::remote_streams::Sink;

const COMMIT: u8 = 0x10;
const KEY: u8 = 0x11;
const PROOF: u8 = 0x12;
const CONFIRM: u8 = 0x13;
const GRANT: u8 = 0x40;
pub(crate) const COMMIT_BYTES: usize = 2 + HASH_BYTES;
const KEY_BYTES: usize = 2 + PUBLIC_KEY_BYTES;
const PROOF_CORE_BYTES: usize = 2 + PUBLIC_KEY_BYTES;
pub(crate) const PROOF_BYTES: usize = PROOF_CORE_BYTES + HASH_BYTES;
const CONFIRM_BYTES: usize = 2 + HASH_BYTES;
const LABEL: &[u8] = b"manut-remote-v1 pair";
const COMMIT_LABEL: &[u8] = b"manut-remote-v1 pair commit";
const OFFER_VERSION: u8 = 0x01;
const OFFER_VERSION_TAILNET: u8 = 0x02;
const TAILNET_NAME_MAX: usize = 253;

/// How long a code pairs, from when the Mac shows it, the typed digits included (`PAIRING_TTL_MS`).
pub const PAIRING_TTL: Duration = Duration::from_secs(120);
/// How long the phone has to make its passkey once the digits were typed (`REGISTRATION_TTL_MS`).
pub const REGISTRATION_TTL: Duration = Duration::from_secs(120);
/// How long the shell waits for the page's word at each of its two moments (`keep`, `finish`). The page answers at once
/// unless something it must check is slow; a page that is gone, or a script that holds the answer back, keeps nothing.
pub const KEEP_WAIT: Duration = Duration::from_secs(15);
/// The largest registration message the phone may send, its three base64url fields and its name: past it the pairing is
/// refused before the message is parsed.
pub const REGISTRATION_MAX_BYTES: usize = 96 * 1024;
/// The longest base64url field of the registration (the page's 24,000 characters).
pub const FIELD_CHARS_MAX: usize = 24_000;
/// The longest name a phone is kept by, in characters (`MAX_NAME` in keys.ts).
const NAME_MAX_CHARS: usize = 64;
/// How often the shell's own clock looks for a pairing past its time.
pub const TICK: Duration = Duration::from_millis(250);

/// Why a pairing ended, as the page shows it (`PairingFailure`).
pub mod why {
    pub const WRONG_CODE: &str = "wrong_code";
    pub const EXPIRED: &str = "expired";
    pub const REFUSED: &str = "refused";
    pub const FULL: &str = "full";
    pub const TAKEN: &str = "taken";
    pub const CANCELLED: &str = "cancelled";
}

// --- The package's pure parts, for the vector test and the test phone ------------------------------------------------

pub(crate) fn commitment(phone_key: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(COMMIT_LABEL);
    hash.update(phone_key);
    hash.finalize().into()
}

pub(crate) fn transcript(host: &[u8; 32], door: &[u8; 16], commit: &[u8], key: &[u8], proof_core: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(LABEL);
    hash.update(host);
    hash.update(door);
    hash.update(commit);
    hash.update(key);
    hash.update(proof_core);
    hash.finalize().into()
}

/// The keys and the check code both sides compute once the transcript is complete (`pairingKeys`). The code is its four
/// ASCII digits, wiped when dropped.
pub(crate) fn pairing_keys(secret: &[u8; 32], ecdh: &[u8], th: &[u8; 32]) -> Result<(HandshakeKeys, Zeroizing<[u8; 4]>), &'static str> {
    let keys = handshake_keys("pair", secret, ecdh, th)?;
    let mut raw = Zeroizing::new([0u8; 4]);
    derive(secret, ecdh, "manut-remote-v1 pair check code", th, &mut *raw)?;
    let mut text = Zeroizing::new(format!("{:04}", u32::from_be_bytes(*raw) % 10_000));
    let mut code = Zeroizing::new([0u8; 4]);
    code.copy_from_slice(text.as_bytes());
    text.zeroize();
    Ok((keys, code))
}

/// A device id's 16 bytes, from the relay's 8-4-4-4-12 form in either case (`uuidToBytes`).
pub(crate) fn uuid_to_bytes(id: &str) -> Option<[u8; 16]> {
    let hex: String = id.chars().filter(|c| *c != '-').collect();
    if id.len() != 36 || hex.len() != 32 {
        return None;
    }
    let bytes = data_encoding::HEXUPPER_PERMISSIVE.decode(hex.as_bytes()).ok()?;
    bytes.try_into().ok()
}

/// A version-4 id in the relay's upper-case form, from 16 random bytes (`uuidV4`).
fn uuid_v4(mut bytes: [u8; 16]) -> String {
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    uuid_from_bytes(&bytes)
}

/// A Mac's name on a tailnet as the package reads it (`tailnetNameOk`): lowercase DNS labels of 1 to 63 letters, digits
/// and hyphens, none starting or ending with one, at most 253 characters, under ts.net with a label of its own.
pub(crate) fn tailnet_name_ok(name: &str) -> bool {
    let labels: Vec<&str> = name.split('.').collect();
    name.len() <= TAILNET_NAME_MAX
        && name.ends_with(".ts.net")
        && labels.len() >= 3
        && labels.iter().all(|l| {
            let b = l.as_bytes();
            (1..=63).contains(&b.len())
                && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
                && b[0] != b'-'
                && b[b.len() - 1] != b'-'
        })
}

/// The code the QR code carries (`encodePairingOffer`): version 1, or version 2 with the Mac's tailnet name after it.
pub(crate) fn encode_offer(host: &[u8; 32], door: &[u8; 16], token: &[u8; 32], secret: &[u8; 32], tailnet: Option<&str>) -> Zeroizing<String> {
    let mut bytes = Zeroizing::new(Vec::with_capacity(1 + 32 + 16 + 32 + 32 + 1 + TAILNET_NAME_MAX));
    bytes.push(if tailnet.is_some() { OFFER_VERSION_TAILNET } else { OFFER_VERSION });
    bytes.extend_from_slice(host);
    bytes.extend_from_slice(door);
    bytes.extend_from_slice(token);
    bytes.extend_from_slice(secret);
    if let Some(name) = tailnet {
        bytes.push(name.len() as u8);
        bytes.extend_from_slice(name.as_bytes());
    }
    Zeroizing::new(b64url(&bytes))
}

/// The grant the phone is handed once the digits hold (`encodePairingGrant`).
pub(crate) fn encode_grant(device: &[u8; 16], token: &[u8; 32], k: &[u8; 32]) -> Zeroizing<Vec<u8>> {
    let mut out = Zeroizing::new(Vec::with_capacity(2 + 16 + 32 + 32));
    out.extend_from_slice(&[GRANT, VERSION]);
    out.extend_from_slice(device);
    out.extend_from_slice(token);
    out.extend_from_slice(k);
    out
}

/// The hash the relay and the doors keep of a door token (`doorTokenHash`): base64url of the SHA-256 of its 32 bytes.
pub(crate) fn token_hash(token: &[u8; 32]) -> String {
    b64url(&Sha256::digest(token))
}

/// Whitespace as JavaScript's `\s` and `trim` read it: Unicode's, and the byte-order mark.
fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// A phone's own name as the Mac keeps it (`cleanName` in keys.ts): control and line-separator characters become spaces,
/// runs of space become one, no space at either end, at most 64 characters.
pub(crate) fn clean_name(name: &str) -> String {
    let mut folded = String::with_capacity(name.len());
    let mut space = false;
    for c in name.chars() {
        let c = if (c as u32) <= 0x1f || (0x7f..=0x9f).contains(&(c as u32)) || c == '\u{2028}' || c == '\u{2029}' { ' ' } else { c };
        if js_space(c) {
            space = true;
            continue;
        }
        if space && !folded.is_empty() {
            folded.push(' ');
        }
        space = false;
        folded.push(c);
    }
    let cut: String = folded.chars().take(NAME_MAX_CHARS).collect();
    cut.trim_end_matches(js_space).to_owned()
}

// --- Where a pairing's stream is, and what the shell reads at the moment of use --------------------------------------

/// The road a pairing's stream came by, as the pairing reaches it outside a frame: the grant after the digits, the outcome
/// after the keychain write, and the close at an expiry or a cancel. Never called while the pairing's lock is held.
pub trait PairWire: Send + Sync {
    /// Sends every frame, in order; false when the road could not take them.
    fn send(&self, frames: Vec<Vec<u8>>) -> bool;
    /// Ends the stream on the Mac's side.
    fn close(&self);
}

/// What the pairing reads from the rest of the shell, at the moment it is needed. The real one reads the switch, the session
/// table, the kept origin and the keychain; a test's hands in its own.
pub trait PairEnv: Send + Sync + 'static {
    fn switch_on(&self) -> bool;
    /// Whether the server now running serves phones: false in the webhook-only mode (item 274).
    fn serves_phones(&self) -> bool;
    /// The API origin the switch kept (`remote_relay::kept_origin`), never one the page names.
    fn origin(&self) -> Option<String>;
    fn record(&self) -> Result<Option<Doc>, String>;
    /// Opens or closes the keychain's window for adding one phone (`Gate::set_pairing`).
    fn window(&self, open: bool) -> Result<(), &'static str>;
    /// Keeps the phone pending, spending the window (`remote_keys::keep_pending`, item 206k): the gate, the sessions and the
    /// page's read leave it out until `promote`.
    fn add(&self, device: Device) -> Result<(), String>;
    /// Moves the pending phone among the paired phones (`remote_keys::promote`), before it is told it paired.
    fn promote(&self, id: &str) -> Result<(), String>;
    /// Whether the phone is paired now and not pending, read again after the write; a read that fails is an error.
    fn is_paired(&self, id: &str) -> Result<bool, String>;
    /// Clears every pending phone but `spare` (`remote_keys::sweep_pending`).
    fn sweep(&self, spare: Option<&str>) -> Result<(), String>;
    /// Forgets a phone kept by a pairing that then failed, pending or paired.
    fn remove(&self, id: &str);
    fn fill(&self, out: &mut [u8]) -> Result<(), &'static str>;
    /// Milliseconds since 1970, for what the page shows and the record's dates; never what decides an expiry.
    fn wall_ms(&self) -> u64;
    /// The monotonic clock, read once a keychain read or write is back: the app's, or a test's.
    fn now(&self) -> Instant {
        Instant::now()
    }
}

pub struct ShellEnv;

impl PairEnv for ShellEnv {
    fn switch_on(&self) -> bool {
        crate::remote_keys::gate().is_on()
    }

    fn serves_phones(&self) -> bool {
        crate::remote_channel::SESSIONS.lock_or_recover().serves_phones()
    }

    fn origin(&self) -> Option<String> {
        crate::remote_relay::kept_origin()
    }

    fn record(&self) -> Result<Option<Doc>, String> {
        crate::remote_keys::read_doc()
    }

    fn window(&self, open: bool) -> Result<(), &'static str> {
        crate::remote_keys::gate().set_pairing(open, Instant::now())
    }

    fn add(&self, device: Device) -> Result<(), String> {
        crate::remote_keys::keep_pending(device)
    }

    fn promote(&self, id: &str) -> Result<(), String> {
        crate::remote_keys::promote(id)
    }

    fn is_paired(&self, id: &str) -> Result<bool, String> {
        crate::remote_keys::is_paired(id)
    }

    fn sweep(&self, spare: Option<&str>) -> Result<(), String> {
        crate::remote_keys::sweep_pending(spare).map(|_| ())
    }

    fn remove(&self, id: &str) {
        // A removal the keychain refuses leaves a pending phone pending, which the next sweep clears. A phone the finish
        // had already moved among the paired phones stays paired then, since the sweeps read only the pending item: it
        // shows in the paired list, where Unpair removes it (docs/remote-access.md, "Pending until the last word").
        let _ = crate::remote_keys::remove_device(id);
    }

    fn fill(&self, out: &mut [u8]) -> Result<(), &'static str> {
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), out).map_err(|_| word::INVALID)
    }

    fn wall_ms(&self) -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }
}

// --- One pairing ------------------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Step {
    /// The code is shown; the first frame on the door's stream spends it.
    Commit,
    /// The Mac's key went; the phone's proof is awaited.
    Proof,
    /// The phone shows its digits; the person types them.
    Code,
    /// The grant and the passkey request went; the phone's passkey is awaited.
    Registration,
    /// The passkey checked out; the page's word before the keychain write is awaited.
    Registered,
    /// The keychain is being written.
    Keeping,
    /// Kept pending; the page's word before the phone is told is awaited.
    Kept,
    /// The page said yes, and the pending phone is being moved among the paired phones, outside the lock.
    Promoting,
    /// The page said yes, and the phone is being told it is paired, outside the lock; the page hears once it was.
    Telling,
}

struct Exchange {
    own: EphemeralPrivateKey,
    commit: Vec<u8>,
    key: Vec<u8>,
}

struct Grant {
    device: [u8; 16],
    token: Zeroizing<[u8; 32]>,
    k: Zeroizing<[u8; 32]>,
}

struct Open {
    generation: u64,
    door_id: String,
    host: [u8; 32],
    door: [u8; 16],
    rp: Rp,
    /// The first instant at which the code no longer pairs, typed digits included.
    expires: Instant,
    /// When the step under way runs out: the code's expiry, then the passkey's two minutes, then each `KEEP_WAIT`.
    deadline: Instant,
    step: Step,
    /// The code's secret, until the first commit spends it.
    secret: Option<Zeroizing<[u8; 32]>>,
    exchange: Option<Exchange>,
    pending: Option<(HandshakeKeys, Zeroizing<[u8; 4]>)>,
    channel: Option<Channel>,
    grant: Option<Grant>,
    challenge: Zeroizing<[u8; 32]>,
    level: GrantLevel,
    /// The stream the door's road opened for it, and how to reach that road.
    bound: Option<(u64, Arc<dyn PairWire>)>,
    /// The phone whose passkey checked out, until the page says it may be kept.
    device: Option<Device>,
    /// The phone once kept: its id, its name and its door token's hash.
    kept: Option<(String, String, String)>,
    /// The id of the phone this pairing is keeping or kept pending, from the keychain write on, so a sweep spares it.
    held: Option<String>,
    page: Sink,
}

impl Open {
    fn tell(&self, event: Value) {
        let mut event = event;
        event["t"] = json!("pairing");
        event["pairing"] = json!(self.generation);
        let _ = (self.page)(&event);
    }

    /// Seals one message for the phone on the pairing channel, or nothing once there is none.
    fn say(&mut self, message: &Value) -> Vec<Vec<u8>> {
        let text = Zeroizing::new(message.to_string());
        self.channel.as_mut().and_then(|c| c.seal(text.as_bytes()).ok()).unwrap_or_default()
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        if let Some(c) = self.channel.as_mut() {
            c.close();
        }
    }
}

/// What a pairing grants the new phone (item 108b): Answer by default; Terminal and Manage only beside Work.
#[derive(Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct GrantLevel {
    pub level: Level,
    pub terminal: bool,
    pub manage: bool,
}

/// What the page is handed when a code is made: what it shows, and the door it registers with the relay and the doors.
/// The link carries the code's secret, which is what the QR code is; nothing else here is secret.
#[derive(Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub pairing: u64,
    pub door_id: String,
    pub token_hash: String,
    pub link: String,
    pub expires_at: u64,
}

/// Never prints the link, which holds the code's secret.
impl std::fmt::Debug for Started {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Started").field("pairing", &self.pairing).field("door_id", &self.door_id).field("link", &"<redacted>").finish()
    }
}

/// The phone once kept, for the page to register its door before the phone is told.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub id: String,
    pub name: String,
    pub token_hash: String,
}

/// What the road does after a frame of the pairing's stream: send these, then close the stream if asked.
#[derive(Default, Debug, PartialEq, Eq)]
pub struct Out {
    pub frames: Vec<Vec<u8>>,
    pub close: bool,
}

/// What must happen once a pairing ended, outside every lock: the stream closed at its road, and a phone kept by it
/// forgotten.
#[derive(Default)]
struct After {
    frames: Vec<Vec<u8>>,
    wire: Option<Arc<dyn PairWire>>,
    remove: Option<String>,
}

#[derive(Default)]
struct State {
    open: Option<Open>,
    generation: u64,
    tokens: u64,
}

pub struct Pairing {
    env: Arc<dyn PairEnv>,
    state: Mutex<State>,
}

/// The one pairing of the app.
pub static PAIRING: LazyLock<Arc<Pairing>> = LazyLock::new(|| Arc::new(Pairing::new(Arc::new(ShellEnv))));

impl Pairing {
    pub fn new(env: Arc<dyn PairEnv>) -> Self {
        Pairing { env, state: Mutex::new(State::default()) }
    }

    /// Ends the open pairing under the lock: the window closes, every secret it held is zeroed (the `Drop`s), and the page
    /// is told why (or, for one that paired, what). What must reach a road or the keychain is handed back for after.
    fn end(&self, state: &mut State, event: Value) -> After {
        let Some(mut open) = state.open.take() else { return After::default() };
        let _ = self.env.window(false);
        open.tell(event);
        After { frames: Vec::new(), wire: open.bound.take().map(|(_, w)| w), remove: open.kept.take().map(|(id, _, _)| id) }
    }

    fn fail(&self, state: &mut State, reason: &str) -> After {
        self.end(state, json!({"phase": "failed", "reason": reason}))
    }

    /// Tells the phone why, on the pairing channel when there is one, then ends.
    fn refuse(&self, state: &mut State, reason: &str) -> After {
        let frames = state.open.as_mut().map(|o| o.say(&json!({"t": "refused", "reason": reason}))).unwrap_or_default();
        let mut after = self.fail(state, reason);
        after.frames = frames;
        after
    }

    /// Does what an ending asks of the road and the keychain, with no lock held.
    fn finish_after(&self, after: After) {
        if let Some(wire) = after.wire {
            if !after.frames.is_empty() {
                wire.send(after.frames);
            }
            wire.close();
        }
        if let Some(id) = after.remove {
            self.env.remove(&id);
        }
    }

    /// Whether `generation` is the pairing open now.
    fn is_open(state: &State, generation: u64) -> bool {
        state.open.as_ref().is_some_and(|o| o.generation == generation)
    }

    /// Makes a new code, for the page to show. Refused while the switch is off or the server serves no phone (`off`),
    /// while another pairing is open (`busy`), without a kept origin or relay key (`invalid`), and when the Mac keeps
    /// seven phones already (`full`). `tailnet` is the Mac's name on the person's tailnet while that road is on.
    /// The app always starts through `start_for`, naming the page; this is the tests' shorthand.
    #[cfg(test)]
    pub fn start(&self, tailnet: Option<&str>, page: Sink, now: Instant) -> Result<Started, &'static str> {
        self.start_for(tailnet, page, now, &|| true)
    }

    /// `start` for a page that is main's while `current` says so: checked under the pairing's lock, right before the
    /// pairing opens, and refused (`closed`) once main has begun loading another (CodeRabbit on #908). The keychain read
    /// can take seconds, and a reload meanwhile finds no pairing open to end, so without it the old page's request would
    /// open one the new page never shows, and the new page's own Pair would be `busy` until it expired.
    pub fn start_for(&self, tailnet: Option<&str>, page: Sink, now: Instant, current: &dyn Fn() -> bool) -> Result<Started, &'static str> {
        if !self.env.switch_on() || !self.env.serves_phones() {
            return Err(word::OFF);
        }
        if self.state.lock_or_recover().open.is_some() {
            return Err(word::BUSY);
        }
        if tailnet.is_some_and(|n| !tailnet_name_ok(n)) {
            return Err(word::INVALID);
        }
        // Item 206k: what an earlier pairing left pending (the app quit before its last word, or the keychain refused its
        // removal) is cleared first. No pairing is open, so none is spared; a sweep that fails refuses the new pairing,
        // whose own phone could not be kept pending beside the old one anyway, and the old one stays pending.
        self.env.sweep(None).map_err(|_| word::INVALID)?;
        let rp = self.env.origin().and_then(|o| Rp::of_origin(&o)).ok_or(word::INVALID)?;
        let doc = self.env.record().map_err(|_| word::INVALID)?.ok_or(word::INVALID)?;
        let host_key = doc.host.as_ref().ok_or(word::INVALID)?;
        let host_id = crate::remote_keys::host_id(&host_key.x, &host_key.y).ok_or(word::INVALID)?;
        let host = crate::remote_door::bytes32(&host_id).ok_or(word::INVALID)?;
        if doc.devices.len() >= MAX_PHONES {
            return Err(why::FULL);
        }
        drop(doc);
        let mut door = [0u8; 16];
        let mut token = Zeroizing::new([0u8; 32]);
        let mut secret = Zeroizing::new([0u8; 32]);
        self.env.fill(&mut door)?;
        self.env.fill(&mut *token)?;
        self.env.fill(&mut *secret)?;
        let door_id = uuid_v4(door);
        let door = uuid_to_bytes(&door_id).ok_or(word::INVALID)?;
        let code = encode_offer(&host, &door, &token, &secret, tailnet);
        let link = format!("{}/app/#pair={}", rp.origin, code.as_str());
        let hash = token_hash(&token);
        // The Mac keeps no door token: the relay and the doors are handed only its hash.
        token.zeroize();
        let mut state = self.state.lock_or_recover();
        // Checked again with the lock held: another start, or the switch going off, may have come between.
        if state.open.is_some() {
            return Err(word::BUSY);
        }
        if !self.env.switch_on() || !self.env.serves_phones() {
            return Err(word::OFF);
        }
        if !current() {
            return Err(word::CLOSED);
        }
        // The keychain takes a new phone only while this window is open, so nothing but this pairing can add one.
        self.env.window(true)?;
        state.generation += 1;
        let generation = state.generation;
        // Both clocks start here, once the keychain read is back, so the countdown the page shows and the shell's own
        // expiry end together however long the read took (CodeRabbit on #908).
        let now = self.env.now().max(now);
        let expires = now + PAIRING_TTL;
        let expires_at = self.env.wall_ms().saturating_add(PAIRING_TTL.as_millis() as u64);
        state.open = Some(Open {
            generation,
            door_id: door_id.clone(),
            host,
            door,
            rp,
            expires,
            deadline: expires,
            step: Step::Commit,
            secret: Some(secret),
            exchange: None,
            pending: None,
            channel: None,
            grant: None,
            challenge: Zeroizing::new([0u8; 32]),
            level: GrantLevel::default(),
            bound: None,
            device: None,
            kept: None,
            held: None,
            page,
        });
        Ok(Started { pairing: generation, door_id, token_hash: hash, link, expires_at })
    }

    /// Ends the pairing `generation`, if it is the one open, as the person's Cancel, the switch, or a reload of the page.
    pub fn cancel(&self, generation: Option<u64>) {
        let after = {
            let mut state = self.state.lock_or_recover();
            if generation.is_some_and(|g| !Self::is_open(&state, g)) {
                return;
            }
            self.refuse(&mut state, why::CANCELLED)
        };
        self.finish_after(after);
    }

    /// A road opened a stream for `device`. Bound when it is this pairing's door and the switch is on; a later one replaces
    /// an earlier one, as the relay does, and the earlier one is closed (on a thread of its own, since the road calling
    /// this holds its lock, and the earlier stream may be on that road). `None` for any other device: the road refuses it.
    pub fn bind(&self, device: &str, wire: impl FnOnce(u64) -> Arc<dyn PairWire>) -> Option<u64> {
        if !self.env.switch_on() {
            return None;
        }
        let (token, old) = {
            let mut state = self.state.lock_or_recover();
            state.tokens += 1;
            let token = state.tokens;
            let open = state.open.as_mut().filter(|o| o.door_id == device)?;
            (token, open.bound.replace((token, wire(token))).map(|(_, w)| w))
        };
        if let Some(old) = old {
            let _ = std::thread::Builder::new().name("pairing-close".into()).spawn(move || old.close());
        }
        Some(token)
    }

    /// The pairing open now, if any.
    pub fn open_generation(&self) -> Option<u64> {
        self.state.lock_or_recover().open.as_ref().map(|o| o.generation)
    }

    /// The phone the open pairing kept pending and the page is reading back before its last word (item 206k), the one
    /// pending phone the page's read may show; `None` at every other moment.
    pub fn read_back_id(&self) -> Option<String> {
        let state = self.state.lock_or_recover();
        state.open.as_ref().filter(|o| o.step == Step::Kept).and_then(|o| o.kept.as_ref()).map(|(id, _, _)| id.clone())
    }

    /// Clears what earlier pairings left pending, sparing the open pairing's own phone (item 206k): at the app's start, in
    /// case it quit between a pairing's `keep` and its `finish`. A sweep that fails leaves them pending, and the next start
    /// or pairing tries again.
    pub fn sweep_stale(&self) -> Result<(), String> {
        let spare = self.state.lock_or_recover().open.as_ref().and_then(|o| o.held.clone());
        self.env.sweep(spare.as_deref())
    }

    /// The stream `token` ended. A pairing waiting for the phone's proof or its passkey cannot finish without it; one that
    /// waits for the digits or the page keeps going, as before.
    pub fn stream_closed(&self, token: u64) {
        let mut state = self.state.lock_or_recover();
        let Some(open) = state.open.as_mut() else { return };
        if !open.bound.as_ref().is_some_and(|(t, _)| *t == token) {
            return;
        }
        open.bound = None;
        if matches!(open.step, Step::Proof | Step::Registration | Step::Registered) {
            // The stream is gone already, so nothing is handed back to close.
            let _ = self.fail(&mut state, why::REFUSED);
        }
    }

    /// One frame of the stream `token`, under its road's lock: what to send back on it, and whether it ends. A stream that
    /// is not this pairing's is ended.
    pub fn on_frame(&self, token: u64, frame: &[u8], now: Instant) -> Out {
        let mut state = self.state.lock_or_recover();
        let Some(open) = state.open.as_mut().filter(|o| o.bound.as_ref().is_some_and(|(t, _)| *t == token)) else {
            return Out { frames: Vec::new(), close: true };
        };
        let read = match open.step {
            Step::Commit => {
                // The code is spent at the first commit, whatever it brings: the QR code goes now.
                open.step = Step::Proof;
                open.tell(json!({"phase": "checking"}));
                receive_commit(open, frame, now).map(|key| vec![key])
            }
            Step::Proof => receive_proof(open, frame, now).map(|confirm| {
                open.step = Step::Code;
                open.tell(json!({"phase": "code"}));
                vec![confirm]
            }),
            Step::Registration => match open.channel.as_mut().map(|c| c.open(frame)) {
                Some(Ok(None)) => Ok(Vec::new()),
                Some(Ok(Some(message))) => {
                    let message = Zeroizing::new(message);
                    return match self.register(open, &message, now) {
                        Ok(()) => Out::default(),
                        Err(reason) => {
                            let after = self.refuse(&mut state, reason);
                            Out { frames: after.frames, close: true }
                        }
                    };
                }
                _ => Err(word::MALFORMED),
            },
            // Nothing is read while the person types the digits.
            Step::Code => Err(word::MALFORMED),
            // Nothing more is read once the passkey came: what the phone sends now is dropped.
            Step::Registered | Step::Keeping | Step::Kept | Step::Promoting | Step::Telling => Ok(Vec::new()),
        };
        match read {
            Ok(frames) => Out { frames, close: false },
            Err(problem) => {
                let reason = if problem == why::EXPIRED { why::EXPIRED } else { why::REFUSED };
                // The road closes the stream itself; nothing is handed back.
                let _ = self.fail(&mut state, reason);
                Out { frames: Vec::new(), close: true }
            }
        }
    }

    /// The phone's passkey, read and checked (`#register` in pairing.ts). The keychain is not touched here: the page is
    /// asked first (`keep`).
    fn register(&self, open: &mut Open, message: &[u8], now: Instant) -> Result<(), &'static str> {
        // The passkey's own two minutes are checked here too, not only by the clock's next tick: a last frame that came
        // after them would otherwise replace the deadline with the page's and keep the pairing alive (CodeRabbit on #908).
        if now >= open.deadline {
            return Err(why::EXPIRED);
        }
        if message.len() > REGISTRATION_MAX_BYTES {
            return Err(why::REFUSED);
        }
        let Ok(Value::Object(body)) = serde_json::from_slice::<Value>(message) else { return Err(why::REFUSED) };
        let field = |name: &str| body.get(name).and_then(Value::as_str).and_then(field_bytes);
        let (Some(credential_id), Some(client_data_json), Some(authenticator_data)) = (field("credentialId"), field("clientDataJSON"), field("authenticatorData")) else {
            return Err(why::REFUSED);
        };
        let name = body.get("name").and_then(Value::as_str).map(clean_name).unwrap_or_default();
        if body.get("t").and_then(Value::as_str) != Some("registered") || name.is_empty() {
            return Err(why::REFUSED);
        }
        let registration = Registration { credential_id: &credential_id, client_data_json: &client_data_json, authenticator_data: &authenticator_data };
        let passkey = verify_registration(&registration, &open.challenge, &open.rp).map_err(|_| why::REFUSED)?;
        if !self.env.switch_on() || !self.env.serves_phones() {
            return Err(why::REFUSED);
        }
        let grant = open.grant.as_ref().ok_or(why::REFUSED)?;
        let at = self.env.wall_ms();
        let device = Device {
            id: uuid_from_bytes(&grant.device),
            name,
            paired_at: at,
            last_seen: Some(at),
            k: data_encoding::HEXLOWER.encode(&*grant.k),
            token_hash: token_hash(&grant.token),
            credential_id: b64url(&passkey.credential_id),
            public_key: b64url(&passkey.public_key),
            sign_count: passkey.sign_count,
            level: open.level.level,
            terminal: open.level.terminal,
            manage: open.level.manage,
        };
        open.device = Some(device);
        open.step = Step::Registered;
        open.deadline = now + KEEP_WAIT;
        open.tell(json!({"phase": "registered"}));
        Ok(())
    }

    /// The four digits the person typed from the phone (`typeCode`). Taken once: a wrong or late code ends the pairing. The
    /// grant and the passkey request then go to the phone. `closed` while no digits are awaited on a stream (the pairing
    /// goes on, as before), `invalid` for a grant that gives Terminal or Manage without Work.
    pub fn allow(&self, generation: u64, typed: &str, level: GrantLevel, now: Instant) -> Result<(), &'static str> {
        if level.level != Level::Work && (level.terminal || level.manage) {
            return Err(word::INVALID);
        }
        let (frames, wire) = {
            let mut state = self.state.lock_or_recover();
            if !Self::is_open(&state, generation) {
                return Err(word::CLOSED);
            }
            let switch_on = self.env.switch_on();
            let open = state.open.as_mut().ok_or(word::CLOSED)?;
            if open.step != Step::Code || open.bound.is_none() {
                return Err(word::CLOSED);
            }
            if !switch_on {
                let after = self.refuse(&mut state, why::REFUSED);
                drop(state);
                self.finish_after(after);
                return Err(why::REFUSED);
            }
            open.step = Step::Registration;
            open.level = level;
            let (keys, code) = open.pending.take().ok_or(word::CLOSED)?;
            let entered = Zeroizing::new(typed.trim_matches(js_space).as_bytes().to_vec());
            let matches = entered.len() == code.len() && entered.iter().zip(code.iter()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
            drop(code);
            if now >= open.expires || !matches {
                drop(keys);
                let reason = if now < open.expires { why::WRONG_CODE } else { why::EXPIRED };
                let after = self.fail(&mut state, reason);
                drop(state);
                self.finish_after(after);
                return Err(reason);
            }
            let mut device = [0u8; 16];
            let mut grant = Grant { device: [0; 16], token: Zeroizing::new([0; 32]), k: Zeroizing::new([0; 32]) };
            let filled = self.env.fill(&mut device).and_then(|_| self.env.fill(&mut *grant.token)).and_then(|_| self.env.fill(&mut *grant.k)).and_then(|_| self.env.fill(&mut *open.challenge));
            grant.device = uuid_to_bytes(&uuid_v4(device)).unwrap_or_default();
            let mut channel = Channel::mac(open.door_id.clone(), keys);
            let request = json!({"t": "passkey", "challenge": b64url(&*open.challenge), "rp": {"id": open.rp.id}, "user": uuid_from_bytes(&grant.device)});
            let sealed = filled.and_then(|_| {
                let mut frames = channel.seal(&encode_grant(&grant.device, &grant.token, &grant.k))?;
                frames.extend(channel.seal(request.to_string().as_bytes())?);
                Ok(frames)
            });
            open.channel = Some(channel);
            open.grant = Some(grant);
            // The passkey has its own two minutes, from the digits on: the person makes it on the phone.
            open.deadline = now + REGISTRATION_TTL;
            match sealed {
                Ok(frames) => (frames, open.bound.as_ref().map(|(_, w)| w.clone())),
                Err(_) => {
                    let after = self.fail(&mut state, why::REFUSED);
                    drop(state);
                    self.finish_after(after);
                    return Err(why::REFUSED);
                }
            }
        };
        if let Some(wire) = wire {
            wire.send(frames);
        }
        Ok(())
    }

    /// The page's word before the keychain write: the phone whose passkey checked out is kept, through the keychain's own
    /// window. A pairing cancelled, or a switch turned off, while the keychain wrote forgets the phone again. Refused with
    /// the reason the page shows (`taken`, `full`, `refused`, `expired`), or `closed` when nothing waits for this word.
    pub fn keep(&self, generation: u64, now: Instant) -> Result<Kept, &'static str> {
        let device = {
            let mut state = self.state.lock_or_recover();
            if !Self::is_open(&state, generation) {
                return Err(word::CLOSED);
            }
            let switch_on = self.env.switch_on() && self.env.serves_phones();
            let open = state.open.as_mut().ok_or(word::CLOSED)?;
            if open.step != Step::Registered {
                return Err(word::CLOSED);
            }
            let reason = if !switch_on { Some(why::REFUSED) } else if now >= open.deadline { Some(why::EXPIRED) } else { None };
            if let Some(reason) = reason {
                let after = self.refuse(&mut state, reason);
                drop(state);
                self.finish_after(after);
                return Err(reason);
            }
            open.step = Step::Keeping;
            let device = open.device.take().ok_or(word::CLOSED)?;
            open.held = Some(device.id.clone());
            device
        };
        let (id, name, hash) = (device.id.clone(), device.name.clone(), device.token_hash.clone());
        let added = self.env.add(device);
        let mut state = self.state.lock_or_recover();
        if !Self::is_open(&state, generation) || !self.env.switch_on() {
            // Cancelled or switched off while the keychain wrote: the phone is not kept.
            let after = if Self::is_open(&state, generation) { self.refuse(&mut state, why::REFUSED) } else { After::default() };
            drop(state);
            self.finish_after(after);
            if added.is_ok() {
                self.env.remove(&id);
            }
            return Err(why::REFUSED);
        }
        if let Err(error) = added {
            let reason = match error.as_str() {
                "credential_taken" => why::TAKEN,
                "full" => why::FULL,
                _ => why::REFUSED,
            };
            let after = self.refuse(&mut state, reason);
            drop(state);
            self.finish_after(after);
            return Err(reason);
        }
        let open = state.open.as_mut().ok_or(word::CLOSED)?;
        open.step = Step::Kept;
        // The page's wait starts once the write is back, not when it began: a keychain that took most of `KEEP_WAIT` to
        // write would otherwise leave the page no time to answer, and the phone would be forgotten for the keychain's delay.
        open.deadline = self.env.now().max(now) + KEEP_WAIT;
        open.kept = Some((id.clone(), name.clone(), hash.clone()));
        Ok(Kept { id, name, token_hash: hash })
    }

    /// The page's word after the keychain write. Yes: the pending phone is moved among the paired phones (item 206k), the
    /// switch and the record are read again once that write is back, and only then is the phone told it is paired; only once
    /// its road took that does the pairing end and the page hear the phone's name, so the page's next move (revoking the
    /// code's door, which ends the stream) cannot come before it. No, a late word, the switch gone, a phone whose stream has
    /// ended, a move the keychain refused or a road that refused the outcome: the phone is forgotten again, and the page is
    /// told it failed, since a phone that never heard `paired` keeps nothing of this Mac.
    pub fn finish(&self, generation: u64, yes: bool, now: Instant) -> Result<(), &'static str> {
        let id = {
            let mut state = self.state.lock_or_recover();
            if !Self::is_open(&state, generation) {
                return Err(word::CLOSED);
            }
            let switch_on = self.env.switch_on();
            let open = state.open.as_mut().ok_or(word::CLOSED)?;
            if open.step != Step::Kept {
                return Err(word::CLOSED);
            }
            if !yes || !switch_on || now >= open.deadline {
                let reason = if yes && switch_on { why::EXPIRED } else { why::REFUSED };
                let after = self.refuse(&mut state, reason);
                drop(state);
                self.finish_after(after);
                return Err(reason);
            }
            if open.bound.is_none() {
                // The phone's stream ended while the page read the record back: nothing can tell it.
                let after = self.fail(&mut state, why::REFUSED);
                drop(state);
                self.finish_after(after);
                return Err(why::REFUSED);
            }
            open.step = Step::Promoting;
            open.kept.as_ref().map(|(id, _, _)| id.clone()).ok_or(word::CLOSED)?
        };
        // The keychain is written with no lock held, as `keep`'s write is; then the record is read again, so the phone is
        // told only what the keychain now holds (rule 4: checked again after the wait).
        let promoted = self.env.promote(&id).and_then(|()| self.env.is_paired(&id));
        let (frames, wire) = {
            let mut state = self.state.lock_or_recover();
            if !Self::is_open(&state, generation) {
                // Cancelled or switched off while the keychain wrote: that ending forgot the phone, which `kept` still
                // named, and it is forgotten once more here, after the write, in case the ending's removal came first.
                drop(state);
                self.env.remove(&id);
                return Err(word::CLOSED);
            }
            let switch_on = self.env.switch_on();
            let open = state.open.as_mut().ok_or(word::CLOSED)?;
            let wire = open.bound.as_ref().map(|(_, w)| w.clone());
            let (Ok(true), true, Some(wire)) = (promoted, switch_on, wire) else {
                let after = self.refuse(&mut state, why::REFUSED);
                drop(state);
                self.finish_after(after);
                return Err(why::REFUSED);
            };
            let frames = open.say(&json!({"t": "paired"}));
            open.step = Step::Telling;
            (frames, wire)
        };
        // Sent with no lock held, as every send of the pairing's is.
        let told = !frames.is_empty() && wire.send(frames);
        let after = {
            let mut state = self.state.lock_or_recover();
            if !Self::is_open(&state, generation) {
                // Cancelled while the phone was told: the cancel's ending forgot the phone.
                return Err(word::CLOSED);
            }
            if !told {
                let after = self.fail(&mut state, why::REFUSED);
                drop(state);
                self.finish_after(after);
                return Err(why::REFUSED);
            }
            let open = state.open.as_mut().ok_or(word::CLOSED)?;
            let (id, name, _) = open.kept.take().ok_or(word::CLOSED)?;
            self.end(&mut state, json!({"phase": "paired", "name": name, "id": id}))
        };
        self.finish_after(after);
        Ok(())
    }

    /// The shell's own clock: a pairing past its step's time ends as expired (and a phone kept by it is forgotten). False
    /// once `generation` is no longer open, so the clock's thread stops.
    pub fn tick(&self, generation: u64, now: Instant) -> bool {
        let after = {
            let mut state = self.state.lock_or_recover();
            let Some(open) = state.open.as_ref().filter(|o| o.generation == generation) else { return false };
            // The keychain write is not cut short: `keep` decides once it is back.
            if matches!(open.step, Step::Keeping | Step::Promoting | Step::Telling) || now < open.deadline {
                return true;
            }
            self.refuse(&mut state, why::EXPIRED)
        };
        self.finish_after(after);
        false
    }

    /// The pairing open now and its step, for the tests.
    #[cfg(test)]
    fn step(&self) -> Option<Step> {
        self.state.lock_or_recover().open.as_ref().map(|o| o.step)
    }
}

/// The phone's commitment, answered with the Mac's key. The code's secret is gone after this, whatever it brought.
fn receive_commit(open: &mut Open, commit: &[u8], now: Instant) -> Result<Vec<u8>, &'static str> {
    let secret = open.secret.take();
    if now >= open.expires {
        return Err(why::EXPIRED);
    }
    header(commit, COMMIT, COMMIT_BYTES)?;
    // Kept as the secret it is until the proof: the key schedule needs it once more.
    open.secret = secret;
    let own = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).map_err(|_| word::INVALID)?;
    let public = own.compute_public_key().map_err(|_| word::INVALID)?;
    let mut key = Vec::with_capacity(KEY_BYTES);
    key.extend_from_slice(&[KEY, VERSION]);
    key.extend_from_slice(public.as_ref());
    open.exchange = Some(Exchange { own, commit: commit.to_vec(), key: key.clone() });
    Ok(key)
}

/// The phone's key and proof: its key must open its commitment, and its proof must hold. Answered with the Mac's proof,
/// so the phone shows its digits. The Mac never shows its own: the person types the phone's into `allow`.
fn receive_proof(open: &mut Open, proof: &[u8], now: Instant) -> Result<Vec<u8>, &'static str> {
    let exchange = open.exchange.take().ok_or(word::CLOSED)?;
    let secret = open.secret.take().ok_or(word::CLOSED)?;
    if now >= open.expires {
        return Err(why::EXPIRED);
    }
    header(proof, PROOF, PROOF_BYTES)?;
    let phone_key = &proof[2..2 + PUBLIC_KEY_BYTES];
    let opened = commitment(phone_key);
    if !equal(&opened, &exchange.commit[2..]) {
        return Err(word::UNAUTHENTICATED);
    }
    let th = transcript(&open.host, &open.door, &exchange.commit, &exchange.key, &proof[..PROOF_CORE_BYTES]);
    let (keys, code) = agreement::agree_ephemeral(exchange.own, &UnparsedPublicKey::new(&ECDH_P256, phone_key), |ecdh| pairing_keys(&secret, ecdh, &th))
        .map_err(|_| word::MALFORMED)??;
    hmac::verify(&keys.phone_confirm, &th, &proof[PROOF_CORE_BYTES..]).map_err(|_| word::UNAUTHENTICATED)?;
    let mut confirm = Vec::with_capacity(CONFIRM_BYTES);
    confirm.extend_from_slice(&[CONFIRM, VERSION]);
    confirm.extend_from_slice(hmac::sign(&keys.mac_confirm, &th).as_ref());
    open.pending = Some((keys, code));
    Ok(confirm)
}

/// One base64url field of the registration, bounded before it is decoded: `None` past `FIELD_CHARS_MAX` or when it is
/// not base64url.
fn field_bytes(text: &str) -> Option<Zeroizing<Vec<u8>>> {
    if text.len() > FIELD_CHARS_MAX {
        return None;
    }
    from_b64url(text)
}

/// Compares without an early exit.
fn equal(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

// --- The page's commands ----------------------------------------------------------------------------------------------

/// The shell's clock for one pairing, on a thread of its own: it looks every `TICK` and stops once the pairing ends.
fn run_clock(pairing: Arc<Pairing>, generation: u64) {
    let _ = std::thread::Builder::new().name("pairing-clock".into()).spawn(move || {
        while pairing.tick(generation, Instant::now()) {
            std::thread::sleep(TICK);
        }
    });
}

/// Ends the pairing open now, as the switch turns off or main's page begins loading another, on a thread of its own: a
/// phone kept by it is forgotten in the keychain, which must not wait on the caller's thread. Which pairing is read here,
/// before the thread starts, so a pairing the next page starts meanwhile is never the one ended.
pub fn end_now() {
    let Some(generation) = PAIRING.open_generation() else { return };
    let _ = std::thread::Builder::new().name("pairing-end".into()).spawn(move || PAIRING.cancel(Some(generation)));
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, &'static str> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|_| word::INVALID.to_string())?.map_err(String::from)
}

/// Makes a new code (`Pairing::start`): what the page shows, and the door it registers. Its events (`checking`, `code`,
/// `registered`, `paired`, `failed`) come over `events`, each naming the pairing.
#[tauri::command]
pub async fn remote_pairing_start<R: tauri::Runtime>(webview: tauri::Webview<R>, tailnet: Option<String>, events: tauri::ipc::Channel<Value>) -> Result<Started, String> {
    crate::remote_relay::main_only(&webview)?;
    // The page counted now: its events go to it only while it is main's, and the pairing opens only while it still is.
    let page = crate::remote_door_link::page_now();
    let sink = crate::remote_door_link::page_sink(events, page);
    let current = move || crate::remote_door_link::page_now() == page;
    let started = blocking(move || PAIRING.start_for(tailnet.as_deref(), sink, Instant::now(), &current)).await?;
    run_clock(PAIRING.clone(), started.pairing);
    Ok(started)
}

/// The digits the person typed, and what the new phone may do.
#[tauri::command]
pub async fn remote_pairing_allow<R: tauri::Runtime>(webview: tauri::Webview<R>, pairing: u64, code: String, grant: GrantLevel) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    let code = Zeroizing::new(code);
    blocking(move || PAIRING.allow(pairing, &code, grant, Instant::now())).await
}

/// The page's word before the keychain write: the phone as kept.
#[tauri::command]
pub async fn remote_pairing_keep<R: tauri::Runtime>(webview: tauri::Webview<R>, pairing: u64) -> Result<Kept, String> {
    crate::remote_relay::main_only(&webview)?;
    blocking(move || PAIRING.keep(pairing, Instant::now())).await
}

/// The page's word after the keychain write.
#[tauri::command]
pub async fn remote_pairing_finish<R: tauri::Runtime>(webview: tauri::Webview<R>, pairing: u64, yes: bool) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    blocking(move || PAIRING.finish(pairing, yes, Instant::now())).await
}

/// Ends the pairing `pairing`, if it is the one open.
#[tauri::command]
pub async fn remote_pairing_cancel<R: tauri::Runtime>(webview: tauri::Webview<R>, pairing: u64) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    blocking(move || {
        PAIRING.cancel(Some(pairing));
        Ok(())
    })
    .await
}

#[cfg(test)]
pub(crate) mod tests;
