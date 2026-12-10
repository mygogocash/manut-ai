//! A paired phone's simulator acts, decided in the shell (item 206i; docs/remote-access.md, "The simulator acts in the
//! core"). Until it, a phone's `sim_list` and `sim_power` reached the page as whole messages (item 206g), and the page's
//! server (`src/remote/serve.ts`) decided them: whether the phone's level covered them, whether the person's passkey was
//! needed, and then the act itself through the shell's `simulators_*` commands. A script in the main window could have
//! called those commands as if a phone had asked. Now the stream table (`remote_streams.rs`) hands every message whose
//! name begins `sim_` here instead of to the page, on every road, and this answers it from what only the shell holds:
//!
//! - What a request needs, and whether the phone holds it, is the shell's gate (`remote_gate.rs`): its compiled request
//!   table and the level in the phone's keychain record. A phone the record does not keep, or a record the shell has not
//!   read, is refused everything (`unknown_device`), and a name the table does not hold is refused.
//! - `sim_power` asks for the person's passkey as it did in the page: once in Work's 15 minutes of grace on this channel,
//!   kept on the shell's clock. The challenge is issued, checked against the phone's own record and spent by the gate
//!   (item 206b), over exactly the request (the simulator and the action) and this channel, as the page bound it. There is
//!   no other way to an act: no grace and no checked answer means a challenge.
//! - The switch is read at the moment of use: when the request is taken, again after every wait (the passkey's check,
//!   the listing, the act) and right before the act. So are the phone's level and its stream: a stream that closed, or now
//!   holds another session, has nothing to answer, and its act is not begun.
//! - The answer goes back only to the session the request came on (`Reply`, bound to the stream and the session's id), so
//!   an answer that comes late reaches neither a closed stream nor the redial that took its number.
//!
//! What crosses to the phone is a fixed word, the listing (each device's id, name, system and state), or a challenge.
//! Nothing here is logged, the page is told nothing of these requests, and no error names a key, a token, a frame or a
//! tool's output: a word the simulators module says that is not one of `WORDS` is `not_taken`.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

use data_encoding::BASE64URL_NOPAD;
use serde::Serialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::lock::LockOrRecover;
use crate::remote_gate::{work_binding, Form, Gate, Passkey};
use crate::remote_passkey::{Answer, Binding};

/// The requests a phone may make of this Mac's simulators. Any other name beginning `sim_` (`sim_erase`, which stays on
/// the Mac) is still answered here, and refused, so it never reaches the page either.
pub const SIM_LIST: &str = "sim_list";
pub const SIM_POWER: &str = "sim_power";

/// Starts and shut downs one channel may have under way at once: the page's `BESIDE_AT_ONCE` (host.ts), where they waited
/// beside the line. Past it the request is refused `busy`, which the phone reads as in use, rather than queued. A listing
/// takes no place here, as it took none beside the line: a channel runs one at a time, and the others share it.
pub const ACTS_AT_ONCE: usize = 4;
/// Requests the whole shell may have under way at once, listings and acts, each on a thread of its own: eight phones, each
/// on a road or two. Past it the request is refused `busy`.
pub const ACTS_MAX: usize = 32;
/// The most devices a listing hands a phone: what every client reads of one (`readSimListing`'s 200). Past it the rest are
/// left out.
pub const LISTING_DEVICES_MAX: usize = 200;
/// The longest base64url field of a passkey answer, checked before decoding: serve.ts's `bytes`.
pub const ANSWER_FIELD_MAX: usize = 24_000;
/// The longest challenge id an answer may name: serve.ts's `text(challengeId, 64)`.
pub const CHALLENGE_ID_MAX: usize = 64;

/// The words the simulators module may say that a phone may hear (simulators.ts `WORDS`); any other is `not_taken`.
const WORDS: [&str; 6] = ["unknown_device", "not_off", "not_on", "not_started", "not_stopped", "busy"];

/// The label of a decision's option id (`answerOption` in `@manut/remote-channel`'s decision.ts).
const ANSWER_LABEL: &[u8] = b"manut-remote-v1 answer";

/// Start or shut down: all a phone may ask (`SIM_ACTIONS`). Erasing stays on the Mac.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Boot,
    Shutdown,
}

impl Action {
    fn of(word: &str) -> Option<Action> {
        match word {
            "boot" => Some(Action::Boot),
            "shutdown" => Some(Action::Shutdown),
            _ => None,
        }
    }
}

/// How an answer reaches the one session a request came on. Bound to a stream and that session's id by the road.
pub trait Reply: Send + Sync {
    /// Seals `message` for that session and sends it; false when the session is no longer open on the stream.
    fn send(&self, message: &[u8]) -> bool;
    /// Whether that session is still the one open on the stream.
    fn alive(&self) -> bool;
    /// Whether a page is attached to the road now (item 222b). While one is, the page answers a phone's chat requests, so
    /// the shell's own answers to them (`remote_chat_acts.rs`, `remote_live.rs`) stand down. A road that cannot tell says
    /// yes, so the shell never answers beside a page it could not see.
    fn page_attached(&self) -> bool;
    /// `send`, but only while no page is attached, checked under the same road lock as the send itself, so a page that
    /// attaches just before can never be answered beside: false when a page is attached or the session is no longer open.
    /// Every chat answer and change the shell sends from the core goes through this; an act's receipt does not, since the act
    /// it reports is done whoever answers next (item 222b).
    fn send_unpaged(&self, message: &[u8]) -> bool;
}

/// This Mac's simulators, as the acts reach them. The real one is the app's `simulators::Simulators`; a test's records
/// what it was asked.
pub trait Tools: Send + Sync {
    fn list(&self) -> Result<Value, String>;
    /// Starts or shuts down the device. `still` is called once the device has been looked up and any wait is over, right
    /// before the command or process action that changes its power, and its refusal begins nothing.
    fn power(&self, id: &str, action: Action, still: &dyn Fn() -> Result<(), String>) -> Result<(), String>;
    /// The device's screen now: a PNG's bytes, its width and its height (item 206j).
    fn picture(&self, id: &str) -> Result<(Vec<u8>, u32, u32), String>;
    /// A tap or typing on the device (item 206j). `still` is called once the device has been looked up and any wait is over,
    /// right before the tap or the typing is sent, and its refusal sends nothing.
    fn input(&self, id: &str, input: &crate::simulators::Input, still: &dyn Fn() -> Result<(), String>) -> Result<(), String>;
}

impl Tools for crate::simulators::Simulators {
    fn list(&self) -> Result<Value, String> {
        serde_json::to_value(crate::simulators::Simulators::list(self)).map_err(|_| "not_taken".to_string())
    }

    fn power(&self, id: &str, action: Action, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        match action {
            Action::Boot => self.start_if(id, still),
            Action::Shutdown => self.stop_if(id, still),
        }
    }

    fn picture(&self, id: &str) -> Result<(Vec<u8>, u32, u32), String> {
        let picture = crate::simulators::Simulators::picture(self, id)?;
        // Bounded before decoding: the simulators module fits a picture within the frame's limit, and this is the check
        // that does not rest on it.
        if picture.data.len() > views::FRAME_MAX_BYTES.div_ceil(3) * 4 {
            return Err("no_picture".into());
        }
        let bytes = BASE64URL_NOPAD.decode(picture.data.as_bytes()).map_err(|_| "no_picture".to_string())?;
        Ok((bytes, picture.width, picture.height))
    }

    fn input(&self, id: &str, input: &crate::simulators::Input, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        crate::simulators::Simulators::input_if(self, id, input, still)
    }
}

/// What the acts read from the rest of the shell, at the moment of use. The real one reads the switch, the app's gate,
/// its simulators and the keychain; a test's hands in its own.
pub trait Env: Send + Sync + 'static {
    fn switch_on(&self) -> bool;
    fn gate(&self) -> &Mutex<Option<Gate>>;
    /// None before the app made its simulators, which offers no act.
    fn tools(&self) -> Option<Arc<dyn Tools>>;
    /// Stores a passkey's counter that moved on, in the phone's keychain record (`remote_keys::store_answer_count`).
    fn store_count(&self, device: &str, count: u32) -> Result<(), String>;
    fn nonce(&self) -> Option<[u8; 32]> {
        crate::remote_door::random32()
    }
    fn wall_ms(&self) -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }
    /// Which simulators a phone holds Take control of changed (item 206j): main's page is woken to read them again
    /// (`remote_sim_holds`). Nothing but the wake crosses here.
    fn holds_changed(&self) {}
}

/// The app's simulators, given once they are made (lib.rs `setup`).
static TOOLS: std::sync::OnceLock<Arc<crate::simulators::Simulators>> = std::sync::OnceLock::new();
/// The app, so a change of the phones' holds can wake main's page (item 206j).
static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

pub fn install(tools: Arc<crate::simulators::Simulators>, app: tauri::AppHandle) {
    let _ = TOOLS.set(tools);
    let _ = APP.set(app);
}

/// The event that wakes main's page to read the holds again. It carries nothing.
pub const HOLDS_EVENT: &str = "remote-sim-holds";

pub struct ShellEnv;

impl Env for ShellEnv {
    fn switch_on(&self) -> bool {
        crate::remote_keys::gate().is_on()
    }

    fn gate(&self) -> &Mutex<Option<Gate>> {
        crate::remote_gate::gate_lock()
    }

    fn tools(&self) -> Option<Arc<dyn Tools>> {
        TOOLS.get().map(|t| t.clone() as Arc<dyn Tools>)
    }

    fn store_count(&self, device: &str, count: u32) -> Result<(), String> {
        crate::remote_keys::store_answer_count(device, self.wall_ms(), count)
    }

    fn holds_changed(&self) {
        use tauri::Emitter;
        if let Some(app) = APP.get() {
            let _ = app.emit_to(crate::MAIN, HOLDS_EVENT, ());
        }
    }
}

/// The app's one set of acts, which every road hands its phones' simulator requests to.
pub static ACTS: std::sync::LazyLock<Arc<Acts>> = std::sync::LazyLock::new(|| Acts::new(Arc::new(ShellEnv)));

/// A request read whole, before any thread is spent on it.
#[derive(Debug)]
enum Act {
    List,
    Power { simulator: String, action: Action, passkey: Option<Value> },
}

/// One channel: the device its handshake proved, the road's stream and the session open on it.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
struct Key {
    device: String,
    stream: u32,
    session: u64,
}

impl Key {
    /// The page named a channel's Work session by the stream's number (host.ts `String(stream)`), and the phone signs that
    /// name inside the binding its status gave it, so the gate's grace and challenges are keyed by the same.
    fn session_name(&self) -> String {
        self.stream.to_string()
    }
}

/// A listing on its way for one channel, which the channel's other listings share (serve.ts `#simList`, item 110b), with
/// the devices an act of this channel ended on while it looked: those are said busy, since it may have looked before.
struct Listing {
    answer: Mutex<Option<Result<Value, String>>>,
    ready: Condvar,
    acted: Mutex<HashSet<String>>,
}

#[derive(Default)]
struct Channel {
    /// Requests under way, listings included.
    running: usize,
    /// Starts and shut downs under way, held to `ACTS_AT_ONCE`.
    powers: usize,
    listing: Option<Arc<Listing>>,
}

#[derive(Default)]
struct State {
    running: usize,
    /// Only channels with an act under way are here, so there are never more than `ACTS_MAX` of them.
    channels: HashMap<Key, Channel>,
}

pub struct Acts {
    env: Arc<dyn Env>,
    state: Mutex<State>,
    /// The simulators' views the phones have open (item 206j).
    views: views::Views,
}

/// Reads the name of a message a road opened, and whether it is a simulator request this module answers: an object whose
/// `t` is a string beginning `sim_`, or a simulator's view (item 206j, `views::claims`): a `view_open` that names a
/// `simulator`, and a `view_input` or `view_close` of a view this shell names (`views::is_shell_view`). Anything else, a
/// preview's view included, goes to the page as before.
pub fn claim(message: &[u8]) -> Option<Value> {
    // Cheap first: a message that names neither `sim_` nor `view_` anywhere is never parsed here. A message holding any JSON
    // escape of the form backslash-u is parsed whatever it seems to name, since the escape can spell either name, and a
    // name that reached the page that way would skip the shell's checks and limits (CodeRabbit on #908).
    let escaped = message.windows(2).any(|w| w == [b'\\', b'u']);
    if !escaped && !message.windows(4).any(|w| w == b"sim_") && !message.windows(5).any(|w| w == b"view_") {
        return None;
    }
    let value: Value = serde_json::from_slice(message).ok()?;
    let name = value.get("t").and_then(Value::as_str)?;
    (name.starts_with("sim_") || views::claims(&value)).then_some(value)
}

/// The id of a phone's simulator (machine-client's `SIM_ID`): `ios:` and an upper-case UUID, or `android:` and a virtual
/// device's name.
pub fn sim_id_ok(id: &str) -> bool {
    if let Some(udid) = id.strip_prefix("ios:") {
        let groups: Vec<&str> = udid.split('-').collect();
        return groups.len() == 5
            && groups.iter().zip([8, 4, 4, 4, 12]).all(|(g, n)| g.len() == n && g.bytes().all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b)));
    }
    if let Some(name) = id.strip_prefix("android:") {
        let bytes = name.as_bytes();
        return !bytes.is_empty()
            && bytes.len() <= 100
            && bytes[0].is_ascii_alphanumeric()
            && bytes.iter().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    }
    false
}

/// The option id a `sim_power`'s passkey binds: `answerOption(JSON.stringify(["sim_power", {simulator, action}]))`, field
/// in the order serve.ts builds them, so the phone's answer for one simulator and action holds for no other.
pub fn answer_option(simulator: &str, action: Action) -> String {
    #[derive(Serialize)]
    struct Payload<'a> {
        simulator: &'a str,
        action: Action,
    }
    option_of(&serde_json::to_string(&(SIM_POWER, Payload { simulator, action })).unwrap_or_default())
}

/// `answerOption(request)` for a request's JSON text as the phone's `JSON.stringify` writes it.
pub(crate) fn option_of(request: &str) -> String {
    option_of_json(&serde_json::to_string(&("text", request)).unwrap_or_default())
}

/// `answerOption`'s id of an answer already written as its JSON (`["text", ...]` or `["answers", ...]`), as decision.ts
/// hashes it: the label, a zero byte and the JSON's UTF-8. A question's answers from a phone (item 222b,
/// `remote_chat_acts.rs`) are written so, an interview's as `["answers", [[id, text or null], ...]]`.
pub(crate) fn option_of_json(json: &str) -> String {
    let mut hash = Sha256::new();
    hash.update(ANSWER_LABEL);
    hash.update([0u8]);
    hash.update(json.as_bytes());
    format!("answer:{}", BASE64URL_NOPAD.encode(&hash.finalize()))
}

/// The refusal a phone reads, as serve.ts writes one.
fn refused(id: Option<u64>, name: Option<&str>, reason: &str) -> Value {
    let name = name.filter(|n| !n.is_empty() && n.len() <= 32 && n.bytes().all(|b| b.is_ascii_lowercase() || b == b'_' || b == b'.'));
    json!({"t": "refused", "id": id, "request": name, "reason": reason})
}

fn bytes(value: &Value) -> Vec<u8> {
    serde_json::to_vec(value).unwrap_or_default()
}

/// The challenge id a passkey answer names, when it names one a refusal can spend.
pub(crate) fn challenge_id(passkey: Option<&Value>) -> Option<String> {
    let id = passkey?.get("challengeId")?.as_str()?;
    (!id.is_empty() && id.len() <= CHALLENGE_ID_MAX).then(|| id.to_owned())
}

/// The phone's answer as the gate checks it: the challenge it names and the assertion's four fields as it sent them, with
/// the request, revision and option this shell bound, never ones the phone says. `malformed` for a field missing, not a
/// string, or past its limit.
fn read_answer(passkey: &Value, request_id: &str, option_id: &str) -> Result<Answer, &'static str> {
    read_answer_at(passkey, request_id, 1, option_id)
}

/// [`read_answer`] at `revision`: an ask's answer from a phone (item 222b, `remote_chat_acts.rs`) binds the ask's generation
/// there, which this shell chose, never one the phone says.
pub(crate) fn read_answer_at(passkey: &Value, request_id: &str, revision: u32, option_id: &str) -> Result<Answer, &'static str> {
    let body = passkey.as_object().ok_or("malformed")?;
    let field = |name: &str| -> Result<String, &'static str> {
        let text = body.get(name).and_then(Value::as_str).ok_or("malformed")?;
        if text.is_empty() || text.len() > ANSWER_FIELD_MAX {
            return Err("malformed");
        }
        Ok(text.to_owned())
    };
    let challenge = challenge_id(Some(passkey)).ok_or("malformed")?;
    Ok(Answer {
        challenge_id: challenge,
        request_id: request_id.to_owned(),
        revision,
        option_id: option_id.to_owned(),
        credential_id: field("credentialId")?,
        client_data_json: field("clientDataJSON")?,
        authenticator_data: field("authenticatorData")?,
        signature: field("signature")?,
    })
}

/// Reads a request whole: its id, its name, and only the fields its name takes, each of its shape. Refused here, before any
/// thread or passkey is spent, as serve.ts refuses before any challenge.
fn read(request: &Value) -> Result<(u64, Act), Value> {
    let object = request.as_object();
    let name = request.get("t").and_then(Value::as_str);
    let id = request.get("id").and_then(Value::as_u64).filter(|id| *id <= 9_007_199_254_740_991);
    let Some(id) = id else { return Err(refused(None, name, "malformed")) };
    let refuse = |reason: &str| refused(Some(id), name, reason);
    let only = |object: &Map<String, Value>, fields: &[&str]| object.keys().all(|k| k == "t" || k == "id" || fields.contains(&k.as_str()));
    let object = object.ok_or_else(|| refuse("malformed"))?;
    match name {
        Some(SIM_LIST) => {
            if !only(object, &[]) {
                return Err(refuse("malformed"));
            }
            Ok((id, Act::List))
        }
        Some(SIM_POWER) => {
            if !only(object, &["simulator", "action", "passkey"]) {
                return Err(refuse("malformed"));
            }
            let simulator = object.get("simulator").and_then(Value::as_str).filter(|s| sim_id_ok(s));
            let action = object.get("action").and_then(Value::as_str).and_then(Action::of);
            let (Some(simulator), Some(action)) = (simulator, action) else { return Err(refuse("malformed")) };
            Ok((id, Act::Power { simulator: simulator.to_owned(), action, passkey: object.get("passkey").cloned() }))
        }
        // Erasing stays on the Mac, and any other `sim_` name is no request at all.
        Some(other) => Err(refuse(if crate::remote_gate::stays_on_mac(other) { "stays_on_mac" } else { "unknown_request" })),
        None => Err(refuse("malformed")),
    }
}

/// Gives back a slot when an act ends, however it ends.
struct Slot<'a> {
    acts: &'a Acts,
    key: Key,
    power: bool,
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let mut state = self.acts.state.lock_or_recover();
        state.running = state.running.saturating_sub(1);
        if let Some(channel) = state.channels.get_mut(&self.key) {
            channel.running = channel.running.saturating_sub(1);
            if self.power {
                channel.powers = channel.powers.saturating_sub(1);
            }
            if channel.running == 0 {
                state.channels.remove(&self.key);
            }
        }
    }
}

impl Acts {
    pub fn new(env: Arc<dyn Env>) -> Arc<Acts> {
        Arc::new(Acts {
            env,
            state: Mutex::new(State::default()),
            views: views::Views::default(),
        })
    }

    /// Takes one simulator request that arrived on `stream`, in the session `session` of `device`. Called by the stream
    /// table under its own lock, so it never sends through `reply` itself: what can be answered at once (a malformed
    /// request, an unknown name, no room for another act) is handed back for the table to send, and anything else runs on
    /// a thread of its own, which answers through `reply` once done.
    pub fn take(self: &Arc<Self>, device: &str, stream: u32, session: u64, request: &Value, reply: Arc<dyn Reply>) -> Option<Vec<u8>> {
        // A request refused here spends the challenge its passkey answer names, as one refused later does (`answer`).
        let refuse_now = |refusal: Value| {
            self.spend(device, request.get("passkey"));
            Some(bytes(&refusal))
        };
        let key = Key { device: device.to_owned(), stream, session };
        // A simulator's view (item 206j) is read whole here too, and answered on a thread of its own under the same limits.
        if request.get("t").and_then(Value::as_str).is_some_and(|t| t.starts_with("view_")) {
            let read = match views::read(request) {
                Ok(read) => read,
                Err(refusal) => return refuse_now(refusal),
            };
            let (id, name) = (read.id, read.name);
            let acts = self.clone();
            return self.run(key, id, name, false, reply, refuse_now, move |key, reply| acts.view_answer(key, &read, reply));
        }
        let (id, act) = match read(request) {
            Ok(read) => read,
            Err(refusal) => return refuse_now(refusal),
        };
        let power = !matches!(act, Act::List);
        let name = if power { SIM_POWER } else { SIM_LIST };
        // A listing accepted while one of this channel's is on its way is bound to that one here, under the state's lock,
        // and not when its thread happens to run, by which time that one may have ended and a fresh lookup would begin
        // (CodeRabbit on #908). One accepted after it ended still looks afresh.
        let joined = if power { None } else { self.state.lock_or_recover().channels.get(&key).and_then(|c| c.listing.clone()) };
        let acts = self.clone();
        self.run(key, id, name, power, reply, refuse_now, move |key, reply| acts.answer(key, id, &act, reply.as_ref(), joined))
    }

    /// Takes a place for one request read whole and answers it on a thread of its own: refused `busy` at once past
    /// `ACTS_MAX`, or past `ACTS_AT_ONCE` for a Start or a Shut down.
    #[allow(clippy::too_many_arguments)]
    fn run(
        self: &Arc<Self>,
        key: Key,
        id: u64,
        name: &str,
        power: bool,
        reply: Arc<dyn Reply>,
        refuse_now: impl FnOnce(Value) -> Option<Vec<u8>>,
        answer: impl FnOnce(&Key, &Arc<dyn Reply>) -> Value + Send + 'static,
    ) -> Option<Vec<u8>> {
        {
            let mut state = self.state.lock_or_recover();
            let powers = state.channels.get(&key).map_or(0, |c| c.powers);
            if state.running >= ACTS_MAX || (power && powers >= ACTS_AT_ONCE) {
                drop(state);
                return refuse_now(refused(Some(id), Some(name), "busy"));
            }
            state.running += 1;
            let channel = state.channels.entry(key.clone()).or_default();
            channel.running += 1;
            if power {
                channel.powers += 1;
            }
        }
        let acts = self.clone();
        let call_key = key.clone();
        let spawned = std::thread::Builder::new().name("remote-sim-act".into()).spawn(move || {
            let _slot = Slot { acts: &acts, key: call_key.clone(), power };
            let answer = answer(&call_key, &reply);
            // A session that closed meanwhile is sent nothing; `send` checks it again under the road's lock.
            if reply.alive() {
                reply.send(&bytes(&answer));
            }
        });
        if spawned.is_err() {
            drop(Slot { acts: self, key, power });
            return refuse_now(refused(Some(id), Some(name), "busy"));
        }
        None
    }

    /// The answer to one request, and a refused passkey answer's challenge spent (serve.ts `#spendUnchecked`).
    fn answer(&self, key: &Key, id: u64, act: &Act, reply: &dyn Reply, joined: Option<Arc<Listing>>) -> Value {
        let name = if matches!(act, Act::List) { SIM_LIST } else { SIM_POWER };
        match self.decide(key, id, act, reply, joined) {
            Ok(answer) => answer,
            Err(reason) => {
                if let Act::Power { passkey, .. } = act {
                    self.spend(&key.device, passkey.as_ref());
                }
                refused(Some(id), Some(name), reason)
            }
        }
    }

    /// Spends, unchecked, the challenge a refused request's passkey answer names, when it waits for `device` (serve.ts
    /// `#spendUnchecked`), so it does not hold one of the phone's four places for its whole minute.
    fn spend(&self, device: &str, passkey: Option<&Value>) {
        if let Some(challenge) = challenge_id(passkey) {
            let mut gate = self.env.gate().lock_or_recover();
            gate.get_or_insert_with(Gate::new).spend(&challenge, device);
        }
    }

    /// Whether `key` may still have `name` done: the switch on, the session still the stream's, and the phone's record
    /// covering it. Read at every step, since any of the three can change during a wait. On success, the gate's count of
    /// grants and the passkey the request needs.
    fn may(&self, key: &Key, name: &str, reply: &dyn Reply) -> Result<(u64, Passkey), &'static str> {
        if !self.env.switch_on() {
            return Err("not_offered");
        }
        if !reply.alive() {
            return Err("unknown_device");
        }
        let mut gate = self.env.gate().lock_or_recover();
        let gate = gate.get_or_insert_with(Gate::new);
        let passkey = gate.admit(&key.device, name, Form::Full)?;
        Ok((gate.epoch(), passkey))
    }

    fn decide(&self, key: &Key, id: u64, act: &Act, reply: &dyn Reply, joined: Option<Arc<Listing>>) -> Result<Value, &'static str> {
        let tools = self.env.tools().ok_or("not_offered")?;
        match act {
            Act::List => {
                self.may(key, SIM_LIST, reply)?;
                let listing = self.listing(key, tools.as_ref(), joined)?;
                self.may(key, SIM_LIST, reply)?;
                Ok(json!({"t": "simulators", "id": id, "simulators": listing}))
            }
            Act::Power { simulator, action, passkey } => {
                let (epoch, needs) = self.may(key, SIM_POWER, reply)?;
                let request_id = work_binding(&key.device, &key.session_name());
                let option_id = answer_option(simulator, *action);
                if let Some(passkey) = passkey {
                    self.check(key, passkey, &option_id)?;
                    return self.power(key, id, simulator, *action, epoch, tools.as_ref(), reply);
                }
                if self.in_grace(key, needs) {
                    return self.power(key, id, simulator, *action, epoch, tools.as_ref(), reply);
                }
                self.challenge(key, id, SIM_POWER, request_id, option_id, reply)
            }
        }
    }

    /// Whether this channel needs no passkey for a request that needs `needs`: none, or Work's grace on the shell's clock.
    fn in_grace(&self, key: &Key, needs: Passkey) -> bool {
        match needs {
            Passkey::None => true,
            Passkey::Session => self.env.gate().lock_or_recover().get_or_insert_with(Gate::new).in_grace(&key.device, &key.session_name(), Instant::now()),
            Passkey::Each => false,
        }
    }

    /// Checks a passkey answer bound to this channel and `option_id` by the gate's own two halves, which begins the grace.
    fn check(&self, key: &Key, passkey: &Value, option_id: &str) -> Result<(), &'static str> {
        let answer = read_answer(passkey, &work_binding(&key.device, &key.session_name()), option_id)?;
        let checked = crate::remote_gate::check_answer(self.env.gate(), &key.device, &answer)?;
        crate::remote_gate::finish_answer(self.env.gate(), checked, |count| self.env.store_count(&key.device, count)).map(|_| ())
    }

    /// A challenge from the gate, bound to this channel and `option_id`.
    /// The switch, the session and the phone's grant are read again after the nonce is made, the grant under the same gate
    /// lock that issues the challenge (CodeRabbit on #908): `Gate::issue` checks only that the phone is kept, so a phone
    /// narrowed to Answer since `may` would otherwise be handed a passkey prompt whose answer is refused anyway.
    fn challenge(&self, key: &Key, id: u64, name: &str, request_id: String, option_id: String, reply: &dyn Reply) -> Result<Value, &'static str> {
        let nonce = self.env.nonce().ok_or("busy")?;
        if !self.env.switch_on() {
            return Err("not_offered");
        }
        if !reply.alive() {
            return Err("unknown_device");
        }
        let binding = Binding { device_id: key.device.clone(), request_id: request_id.clone(), revision: 1, option_id: option_id.clone() };
        let issued = {
            let mut gate = self.env.gate().lock_or_recover();
            let gate = gate.get_or_insert_with(Gate::new);
            gate.admit(&key.device, name, Form::Full)?;
            gate.issue(binding, nonce, Instant::now(), self.env.wall_ms())
        }
        .map_err(|why| if why == "busy" || why == "unknown_device" { why } else { "not_taken" })?;
        Ok(json!({"t": "challenge", "id": id, "binding": request_id, "revision": 1, "option": option_id, "nonce": issued.id, "expiresAt": issued.expires_at}))
    }

    /// Starts or shuts down one simulator, once the passkey or the grace allowed it. Checked again right before the act,
    /// since the passkey's check waited on the keychain; the act's own word if it failed, otherwise the check made again
    /// after it (an act done for a phone narrowed meanwhile stands, but renews nothing and says why); Work's grace renewed
    /// only for a session still open, under the count the request was admitted with.
    #[allow(clippy::too_many_arguments)]
    fn power(&self, key: &Key, id: u64, simulator: &str, action: Action, epoch: u64, tools: &dyn Tools, reply: &dyn Reply) -> Result<Value, &'static str> {
        self.may(key, SIM_POWER, reply)?;
        // Checked again inside the simulators module, after its own listing and any wait for an Android device's console,
        // right before the act (CodeRabbit on #908): a phone narrowed during `simctl list` begins nothing. Its refusal is
        // kept here so the phone hears it, and not the module's word.
        let refused: std::cell::Cell<Option<&'static str>> = std::cell::Cell::new(None);
        let still = || {
            self.may(key, SIM_POWER, reply).map(|_| ()).map_err(|why| {
                refused.set(Some(why));
                why.to_string()
            })
        };
        let done = tools.power(simulator, action, &still);
        if let Some(why) = refused.get() {
            return Err(why);
        }
        // Whatever its answer, a listing of this channel that looked while it ran may have seen the device before it.
        if let Some(listing) = self.state.lock_or_recover().channels.get(key).and_then(|c| c.listing.clone()) {
            listing.acted.lock_or_recover().insert(simulator.to_owned());
        }
        if let Err(word) = done {
            return Err(WORDS.iter().find(|w| **w == word).copied().unwrap_or("not_taken"));
        }
        self.may(key, SIM_POWER, reply)?;
        let mut gate = self.env.gate().lock_or_recover();
        gate.get_or_insert_with(Gate::new).renew(&key.device, &key.session_name(), epoch, Instant::now());
        Ok(json!({"t": "done", "id": id}))
    }

    /// The simulators as this channel's listing finds them: one at a time for each channel, a listing asked while one is on
    /// its way given that one's answer (it never waits for the next, which could outlast the phone's 90 seconds), with each
    /// device an act of this channel ended on meanwhile said busy, and at most `LISTING_DEVICES_MAX` devices.
    fn listing(&self, key: &Key, tools: &dyn Tools, joined: Option<Arc<Listing>>) -> Result<Value, &'static str> {
        let (shared, mine) = {
            let mut state = self.state.lock_or_recover();
            let channel = state.channels.entry(key.clone()).or_default();
            match joined.as_ref().or(channel.listing.as_ref()) {
                Some(shared) => (shared.clone(), false),
                None => {
                    let shared = Arc::new(Listing { answer: Mutex::new(None), ready: Condvar::new(), acted: Mutex::new(HashSet::new()) });
                    channel.listing = Some(shared.clone());
                    (shared, true)
                }
            }
        };
        if mine {
            let found = tools.list();
            {
                let mut state = self.state.lock_or_recover();
                if let Some(channel) = state.channels.get_mut(key) {
                    if channel.listing.as_ref().is_some_and(|l| Arc::ptr_eq(l, &shared)) {
                        channel.listing = None;
                    }
                }
            }
            *shared.answer.lock_or_recover() = Some(found);
            shared.ready.notify_all();
        }
        let mut answer = shared.answer.lock_or_recover();
        while answer.is_none() {
            answer = shared.ready.wait(answer).unwrap_or_else(|e| e.into_inner());
        }
        let mut listing = answer.clone().unwrap_or_else(|| Err("not_taken".into())).map_err(|_| "not_taken")?;
        drop(answer);
        let acted = shared.acted.lock_or_recover().clone();
        if let Some(devices) = listing.get_mut("devices").and_then(Value::as_array_mut) {
            devices.truncate(LISTING_DEVICES_MAX);
            for device in devices.iter_mut() {
                if device.get("id").and_then(Value::as_str).is_some_and(|id| acted.contains(id)) {
                    device["state"] = json!("busy");
                }
            }
        }
        Ok(listing)
    }

    /// Acts under way, for the tests.
    #[cfg(test)]
    pub fn running(&self) -> usize {
        self.state.lock_or_recover().running
    }
}

pub mod views;

#[cfg(test)]
pub(crate) mod tests;
