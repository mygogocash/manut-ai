//! A paired phone's simulator acts answered in the shell (item 206i): every refusal the brief names (an unknown device, a
//! stream the shell did not open, a missing record, a phone not paired or not at Work, an unknown act, the switch off),
//! the passkey's challenge and the grace it begins, an answer that comes late, and each limit one past. The simulators are
//! a stand-in that records what it was asked, so no test starts one.

use super::*;
use crate::remote_keys::{Device, Doc, Level};
use crate::remote_passkey::testing::{assertion, authenticator, rp, Authenticator, Shape};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;

const PHONE: &str = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
const OTHER: &str = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";
const PIXEL: &str = "android:Pixel_8_API_35";
const IPHONE: &str = "ios:0A1B2C3D-0000-4000-8000-00000000ABCD";
/// How long a test waits for a signal before it fails.
const WAIT: Duration = Duration::from_secs(5);

/// A gate that waits: `release` lets one waiter go.
#[derive(Default)]
struct Hold {
    held: Mutex<Option<mpsc::Receiver<()>>>,
    entered: Mutex<Option<mpsc::Sender<()>>>,
}

impl Hold {
    /// From now on the next caller waits for `release`, and says when it began waiting on the returned receiver.
    fn arm(&self) -> (mpsc::Sender<()>, mpsc::Receiver<()>) {
        let (release, held) = mpsc::channel();
        let (entered, began) = mpsc::channel();
        *self.held.lock().unwrap() = Some(held);
        *self.entered.lock().unwrap() = Some(entered);
        (release, began)
    }

    fn pass(&self) {
        let held = self.held.lock().unwrap().take();
        if let Some(entered) = self.entered.lock().unwrap().take() {
            let _ = entered.send(());
        }
        if let Some(held) = held {
            let _ = held.recv_timeout(WAIT);
        }
    }
}

#[derive(Default)]
pub(crate) struct FakeTools {
    asked: Mutex<Vec<String>>,
    listing: Mutex<Option<Value>>,
    power_word: Mutex<Option<String>>,
    list_hold: Hold,
    /// Held while the simulators module looks the device up, before the act is checked again and begun.
    power_hold: Hold,
    /// Held while the act itself runs, once begun.
    act_hold: Hold,
    /// The picture the device shows: a PNG's bytes and its size, or the module's word.
    pub(crate) picture: Mutex<Option<Result<(Vec<u8>, u32, u32), String>>>,
    picture_hold: Hold,
    pub(crate) input_word: Mutex<Option<String>>,
    input_hold: Hold,
}

impl FakeTools {
    pub(crate) fn asked(&self) -> Vec<String> {
        self.asked.lock().unwrap().clone()
    }
}

fn listing(devices: usize) -> Value {
    let mut all: Vec<Value> = vec![
        json!({"id": PIXEL, "name": "Pixel 8", "platform": "android", "system": "Android", "state": "off"}),
        json!({"id": IPHONE, "name": "iPhone 17", "platform": "ios", "system": "iOS 27.2", "state": "on"}),
    ];
    all.truncate(devices);
    for n in all.len()..devices {
        all.push(json!({"id": format!("android:Extra_{n}"), "name": "Extra", "platform": "android", "system": "Android", "state": "off"}));
    }
    json!({"ios": "ready", "android": "ready", "devices": all})
}

impl Tools for FakeTools {
    fn list(&self) -> Result<Value, String> {
        self.asked.lock().unwrap().push("list".into());
        self.list_hold.pass();
        Ok(self.listing.lock().unwrap().clone().unwrap_or_else(|| listing(2)))
    }

    fn power(&self, id: &str, action: Action, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        // As the simulators module does: the device looked up first, then the act checked again just before it is begun.
        self.power_hold.pass();
        still()?;
        self.asked.lock().unwrap().push(format!("{action:?} {id}"));
        self.act_hold.pass();
        match self.power_word.lock().unwrap().clone() {
            Some(word) => Err(word),
            None => Ok(()),
        }
    }

    fn picture(&self, id: &str) -> Result<(Vec<u8>, u32, u32), String> {
        self.asked.lock().unwrap().push(format!("picture {id}"));
        self.picture_hold.pass();
        self.picture.lock().unwrap().clone().unwrap_or_else(|| Ok((png(1), 4, 8)))
    }

    fn input(&self, id: &str, input: &crate::simulators::Input, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        let what = match input {
            crate::simulators::Input::Click { x, y } => format!("tap {x} {y}"),
            crate::simulators::Input::Text { text } => format!("type {text}"),
        };
        // As the simulators module does: the device looked up first (held here), then the hold read again just before the
        // tap or the typing is sent, which is when it counts as asked.
        self.input_hold.pass();
        still()?;
        self.asked.lock().unwrap().push(format!("{what} {id}"));
        match self.input_word.lock().unwrap().clone() {
            Some(word) => Err(word),
            None => Ok(()),
        }
    }
}

/// A PNG's signature followed by `fill` bytes of `seed`: what a frame looks like to the shell, which reads only its signature.
pub(crate) fn png(fill: usize) -> Vec<u8> {
    png_of(fill, 7)
}

pub(crate) fn png_of(fill: usize, seed: u8) -> Vec<u8> {
    let mut bytes = vec![0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];
    bytes.extend(std::iter::repeat_n(seed, fill));
    bytes
}

pub(crate) struct FakeEnv {
    pub(crate) on: AtomicBool,
    pub(crate) gate: Mutex<Option<Gate>>,
    tools: Option<Arc<FakeTools>>,
    store_hold: Hold,
    /// Held while a challenge's nonce is made, after the request was admitted.
    nonce_hold: Hold,
    /// How many times main's page was woken to read the holds.
    pub(crate) woken: std::sync::atomic::AtomicUsize,
}

impl Env for FakeEnv {
    fn switch_on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }
    fn gate(&self) -> &Mutex<Option<Gate>> {
        &self.gate
    }
    fn tools(&self) -> Option<Arc<dyn Tools>> {
        self.tools.clone().map(|t| t as Arc<dyn Tools>)
    }
    fn store_count(&self, _device: &str, _count: u32) -> Result<(), String> {
        self.store_hold.pass();
        Ok(())
    }
    fn holds_changed(&self) {
        self.woken.fetch_add(1, Ordering::SeqCst);
    }
    fn nonce(&self) -> Option<[u8; 32]> {
        self.nonce_hold.pass();
        crate::remote_door::random32()
    }
}

/// A phone's record holding the stand-in authenticator's real passkey, at `level`.
fn device(id: &str, level: Level, a: &Authenticator) -> Device {
    Device {
        id: id.into(),
        name: "Phone".into(),
        paired_at: 1,
        last_seen: None,
        k: "0".repeat(64),
        token_hash: "A".repeat(43),
        credential_id: crate::remote_keys::b64url(&a.passkey.credential_id),
        public_key: crate::remote_keys::b64url(&a.passkey.public_key),
        sign_count: a.passkey.sign_count,
        level,
        terminal: false,
        manage: false,
    }
}

struct Setup {
    env: Arc<FakeEnv>,
    tools: Arc<FakeTools>,
    acts: Arc<Acts>,
    phone: Authenticator,
}

/// The shell with `PHONE` kept at `level`, its gate begun for the test's relying party, and the switch on.
fn setup(level: Level) -> Setup {
    setup_for(PHONE, level)
}

/// Acts for a road's tests (`remote_door_link`, `remote_relay`): `device` kept at Work, with the stand-in simulators, which
/// list `listing(2)`.
pub(crate) fn road_acts(device: &str) -> Arc<Acts> {
    setup_for(device, Level::Work).acts
}

/// Begins `device`'s grace on channel `stream` of a road's acts, so a road's test can open a view with no passkey.
pub(crate) fn road_grace(acts: &Acts, device: &str, stream: u32) {
    let mut gate = acts.env.gate().lock().unwrap();
    let gate = gate.as_mut().unwrap();
    let session = stream.to_string();
    let binding = Binding { device_id: device.into(), request_id: work_binding(device, &session), revision: 1, option_id: "o".into() };
    gate.prove(&binding, gate.epoch(), Instant::now());
    assert!(gate.renew(device, &session, gate.epoch(), Instant::now()));
}

/// The simulator views a road's acts hold open.
pub(crate) fn road_views(acts: &Acts) -> usize {
    acts.views_open()
}

/// The listing the stand-in simulators give, for a road's tests.
pub(crate) fn road_listing() -> Value {
    listing(2)
}

fn setup_for(id: &str, level: Level) -> Setup {
    let phone = authenticator(0xc1, 0);
    let mut gate = Gate::new();
    gate.learn(&Doc { v: 1, host: None, devices: vec![device(id, level, &phone)] });
    gate.begin(rp());
    let tools = Arc::new(FakeTools::default());
    let env = Arc::new(FakeEnv { on: AtomicBool::new(true), gate: Mutex::new(Some(gate)), tools: Some(tools.clone()), store_hold: Hold::default(), nonce_hold: Hold::default(), woken: Default::default() });
    let acts = Acts::new(env.clone());
    Setup { env, tools, acts, phone }
}

/// One session's reply: what it was sent, on a channel, and whether the session is still open.
struct FakeReply {
    alive: AtomicBool,
    tx: Mutex<mpsc::Sender<Value>>,
    /// Run once, the next time the session is looked at: what a test does at that very moment.
    at_alive: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

impl Reply for FakeReply {
    fn send(&self, message: &[u8]) -> bool {
        self.tx.lock().unwrap().send(serde_json::from_slice(message).unwrap()).is_ok()
    }
    fn alive(&self) -> bool {
        let at_alive = self.at_alive.lock().unwrap().take();
        if let Some(at_alive) = at_alive {
            at_alive();
        }
        self.alive.load(Ordering::SeqCst)
    }
    fn page_attached(&self) -> bool {
        // The simulator acts are the shell's whether or not a page is attached.
        false
    }
    fn send_unpaged(&self, message: &[u8]) -> bool {
        self.send(message)
    }
}

fn reply() -> (Arc<FakeReply>, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    (Arc::new(FakeReply { alive: AtomicBool::new(true), tx: Mutex::new(tx), at_alive: Mutex::new(None) }), rx)
}

/// Sends `request` on stream `stream` as `device`'s session 1, and returns what the session hears: the answer handed back
/// at once, or the one sent later.
fn ask_as(s: &Setup, device: &str, stream: u32, request: Value) -> Value {
    let (reply, rx) = reply();
    match s.acts.take(device, stream, 1, &request, reply) {
        Some(now) => serde_json::from_slice(&now).unwrap(),
        None => rx.recv_timeout(WAIT).expect("the phone heard nothing"),
    }
}

fn ask(s: &Setup, request: Value) -> Value {
    ask_as(s, PHONE, 7, request)
}

/// The phone's answer to `challenge`: its passkey's assertion over the bytes the challenge binds.
fn answer_to(s: &Setup, challenge: &Value, shape: &Shape) -> Value {
    let binding = Binding {
        device_id: PHONE.into(),
        request_id: challenge["binding"].as_str().unwrap().into(),
        revision: 1,
        option_id: challenge["option"].as_str().unwrap().into(),
    };
    let nonce: [u8; 32] = BASE64URL_NOPAD.decode(challenge["nonce"].as_str().unwrap().as_bytes()).unwrap().try_into().unwrap();
    let bytes = crate::remote_passkey::decision_challenge(&nonce, &binding).unwrap();
    let signed = assertion(&s.phone, &bytes, shape);
    let a = signed.answer(challenge["nonce"].as_str().unwrap(), &binding);
    json!({"challengeId": a.challenge_id, "credentialId": a.credential_id, "clientDataJSON": a.client_data_json, "authenticatorData": a.authenticator_data, "signature": a.signature})
}

fn power(id: u64, simulator: &str, action: &str) -> Value {
    json!({"t": "sim_power", "id": id, "simulator": simulator, "action": action})
}

fn reason(answer: &Value) -> &str {
    assert_eq!(answer["t"], "refused", "{answer}");
    answer["reason"].as_str().unwrap()
}

/// Begins this channel's grace as a passkey answer the shell checked would.
fn in_grace(s: &Setup, stream: u32) {
    let mut gate = s.env.gate.lock().unwrap();
    let gate = gate.as_mut().unwrap();
    let session = stream.to_string();
    let binding = Binding { device_id: PHONE.into(), request_id: work_binding(PHONE, &session), revision: 1, option_id: "o".into() };
    gate.prove(&binding, gate.epoch(), Instant::now());
    assert!(gate.renew(PHONE, &session, gate.epoch(), Instant::now()));
}

// --- What the shell's answers must match -------------------------------------------------------------------------------

/// Written from `@manut/remote-channel`'s `answerOption` by `src/remote/simActsVector.test.ts`, which fails when the two
/// differ: the option id a phone signs for a `sim_power`, so an answer bound here is one the phone made.
#[test]
fn the_option_id_is_the_one_the_phone_signs() {
    let vector: Value = serde_json::from_str(include_str!("../remote_sim_acts_vector.json")).unwrap();
    let cases = vector["options"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let action = Action::of(case["action"].as_str().unwrap()).unwrap();
        assert_eq!(answer_option(case["simulator"].as_str().unwrap(), action), case["option"].as_str().unwrap(), "{case}");
    }
    for case in vector["ids"].as_array().unwrap() {
        assert_eq!(sim_id_ok(case["id"].as_str().unwrap()), case["ok"].as_bool().unwrap(), "{case}");
    }
}

#[test]
fn a_simulator_id_is_only_a_shape_a_machine_gives_and_an_android_name_holds_its_limit() {
    for ok in [IPHONE, PIXEL, "android:a", &format!("android:{}", "a".repeat(100))] {
        assert!(sim_id_ok(ok), "{ok}");
    }
    for bad in [
        "ios:booted",
        "ios:0a1b2c3d-0000-4000-8000-00000000abcd",
        "android:-wipe-data",
        "android:R58M1234567 ; id",
        "android:",
        &format!("android:{}", "a".repeat(101)),
        "Pixel_8_API_35",
        "",
    ] {
        assert!(!sim_id_ok(bad), "{bad}");
    }
}

#[test]
fn only_a_message_named_sim_is_claimed_and_everything_else_goes_to_the_page() {
    assert!(claim(br#"{"t":"sim_list","id":1}"#).is_some());
    assert!(claim(br#"{"t":"sim_erase","id":1}"#).is_some(), "a name that stays on the Mac is refused here, not by the page");
    // The same name spelt with a JSON escape is the same request once decoded, so it is claimed too.
    assert!(claim(br#"{"t":"\u0073im_list","id":1}"#).is_some());
    assert!(claim(br#"{"t":"\u0073im_power","id":1}"#).is_some());
    assert!(claim(br#"{"t":"stat\u0075s","id":1}"#).is_none(), "an escape that spells another name still goes to the page");
    for other in [&br#"{"t":"list","id":1}"#[..], br#"{"t":"send","id":1,"message":"sim_list"}"#, br#"["sim_list"]"#, b"sim_list", br#"{"t":5,"x":"sim_"}"#] {
        assert!(claim(other).is_none(), "{}", String::from_utf8_lossy(other));
    }
}

/// A name spelled with JSON escapes is the same name once decoded, so it meets the shell's checks and limits too and never
/// reaches the page (CodeRabbit on #908).
#[test]
fn a_name_spelled_with_escapes_is_claimed_as_the_plain_one() {
    // `%` stands for the backslash, so each case reads as the escape it holds: `%u0073` is the letter s.
    let escape = |text: &str| text.replace('%', &char::from(92).to_string()).into_bytes();
    for escaped in [
        escape(r#"{"t":"%u0073im_list","id":1}"#),
        escape(r#"{"t":"sim%u005fpower","id":1}"#),
        escape(r#"{"t":"%u0076iew_close","id":1,"view":"00000000-0000-8000-8000-000000000000"}"#),
        escape(r#"{"t":"%u0076iew%u005fclose","id":1,"view":"00000000-0000-%u0038000-8000-000000000000"}"#),
    ] {
        let plain: Value = serde_json::from_slice(&escaped).unwrap();
        assert_eq!(claim(&escaped), claim(&serde_json::to_vec(&plain).unwrap()), "{}", String::from_utf8_lossy(&escaped));
        assert!(claim(&escaped).is_some(), "{}", String::from_utf8_lossy(&escaped));
    }
    assert!(claim(&escape(r#"{"t":"%u006cist","id":1}"#)).is_none(), "an escaped name that is not the shell's still goes to the page");
}

// --- A listing -----------------------------------------------------------------------------------------------------------

#[test]
fn a_phone_at_work_is_answered_its_listing_by_the_shell() {
    let s = setup(Level::Work);
    let answer = ask(&s, json!({"t": "sim_list", "id": 3}));
    assert_eq!(answer, json!({"t": "simulators", "id": 3, "simulators": listing(2)}));
    assert_eq!(s.tools.asked(), vec!["list"]);
}

#[test]
fn a_listing_hands_at_most_its_limit_of_devices() {
    let s = setup(Level::Work);
    *s.tools.listing.lock().unwrap() = Some(listing(LISTING_DEVICES_MAX + 1));
    let answer = ask(&s, json!({"t": "sim_list", "id": 3}));
    assert_eq!(answer["simulators"]["devices"].as_array().unwrap().len(), LISTING_DEVICES_MAX);
    *s.tools.listing.lock().unwrap() = Some(listing(LISTING_DEVICES_MAX));
    assert_eq!(ask(&s, json!({"t": "sim_list", "id": 4}))["simulators"]["devices"].as_array().unwrap().len(), LISTING_DEVICES_MAX);
}

/// A listing asked while one is on its way is given that one's answer, and a device an act of this channel ended on while
/// it looked is said busy (serve.ts `#simList`).
#[test]
fn listings_on_one_channel_share_the_one_on_its_way_and_say_busy_what_an_act_ended_on_meanwhile() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    let (release, began) = s.tools.list_hold.arm();
    let (first, first_rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "sim_list", "id": 1}), first).is_none());
    began.recv_timeout(WAIT).unwrap();
    let (second, second_rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "sim_list", "id": 2}), second).is_none());
    assert_eq!(ask(&s, power(3, PIXEL, "boot")), json!({"t": "done", "id": 3}));
    release.send(()).unwrap();
    for (rx, id) in [(first_rx, 1), (second_rx, 2)] {
        let answer = rx.recv_timeout(WAIT).unwrap();
        assert_eq!(answer["id"], id);
        assert_eq!(answer["simulators"]["devices"][0]["state"], "busy", "{answer}");
        assert_eq!(answer["simulators"]["devices"][1]["state"], "on");
    }
    assert_eq!(s.tools.asked().iter().filter(|a| *a == "list").count(), 1, "one listing ran for both");
}

/// A listing accepted while another is on its way is given that one's answer even when its own thread runs only after
/// that one has ended, and one accepted after it ended looks afresh (CodeRabbit on #908).
#[test]
fn a_listing_is_bound_to_the_one_on_its_way_when_it_is_accepted() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    let (release, began) = s.tools.list_hold.arm();
    let (first, first_rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "sim_list", "id": 1}), first).is_none());
    began.recv_timeout(WAIT).unwrap();
    // The second's thread is held at its first look at the session until the first has answered.
    let (go, wait) = mpsc::channel::<()>();
    let (second, second_rx) = reply();
    *second.at_alive.lock().unwrap() = Some(Box::new(move || {
        let _ = wait.recv_timeout(WAIT);
    }));
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "sim_list", "id": 2}), second).is_none());
    release.send(()).unwrap();
    assert_eq!(first_rx.recv_timeout(WAIT).unwrap()["id"], 1);
    go.send(()).unwrap();
    assert_eq!(second_rx.recv_timeout(WAIT).unwrap()["id"], 2);
    assert_eq!(s.tools.asked().iter().filter(|a| *a == "list").count(), 1, "the second was given the first's answer");
    assert_eq!(ask(&s, json!({"t": "sim_list", "id": 3}))["id"], 3);
    assert_eq!(s.tools.asked().iter().filter(|a| *a == "list").count(), 2, "one accepted after it ended looks afresh");
}

// --- Refusals ------------------------------------------------------------------------------------------------------------

#[test]
fn a_device_the_record_does_not_keep_is_refused_and_nothing_is_run() {
    let s = setup(Level::Work);
    assert_eq!(reason(&ask_as(&s, OTHER, 7, json!({"t": "sim_list", "id": 1}))), "unknown_device");
    assert_eq!(reason(&ask_as(&s, OTHER, 7, power(2, PIXEL, "boot"))), "unknown_device");
    assert!(s.tools.asked().is_empty());
}

/// A shell that has not read the keychain's record knows no phone: everything is refused.
#[test]
fn with_no_record_read_every_phone_is_refused() {
    let s = setup(Level::Work);
    *s.env.gate.lock().unwrap() = Some(Gate::new());
    assert_eq!(reason(&ask(&s, json!({"t": "sim_list", "id": 1}))), "unknown_device");
    assert_eq!(reason(&ask(&s, power(2, PIXEL, "boot"))), "unknown_device");
    // A record that keeps no phone (the last one unpaired): the same.
    s.env.gate.lock().unwrap().as_mut().unwrap().learn_none();
    assert_eq!(reason(&ask(&s, json!({"t": "sim_list", "id": 3}))), "unknown_device");
    assert!(s.tools.asked().is_empty());
}

#[test]
fn a_phone_below_work_is_refused_by_its_level() {
    for level in [Level::Watch, Level::Answer] {
        let s = setup(level);
        assert_eq!(reason(&ask(&s, json!({"t": "sim_list", "id": 1}))), "level");
        assert_eq!(reason(&ask(&s, power(2, PIXEL, "boot"))), "level");
        assert!(s.tools.asked().is_empty());
    }
}

#[test]
fn with_the_switch_off_nothing_is_offered() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    s.env.on.store(false, Ordering::SeqCst);
    assert_eq!(reason(&ask(&s, json!({"t": "sim_list", "id": 1}))), "not_offered");
    assert_eq!(reason(&ask(&s, power(2, PIXEL, "boot"))), "not_offered");
    assert!(s.tools.asked().is_empty());
}

#[test]
fn with_no_simulators_in_the_shell_nothing_is_offered() {
    let s = setup(Level::Work);
    let env = Arc::new(FakeEnv { on: AtomicBool::new(true), gate: Mutex::new(s.env.gate.lock().unwrap().take()), tools: None, store_hold: Hold::default(), nonce_hold: Hold::default(), woken: Default::default() });
    let acts = Acts::new(env);
    let (r, rx) = reply();
    assert!(acts.take(PHONE, 7, 1, &json!({"t": "sim_list", "id": 1}), r).is_none());
    assert_eq!(reason(&rx.recv_timeout(WAIT).unwrap()), "not_offered");
}

/// A session that is no longer the stream's (it closed, or the stream now holds a redial's) is answered nothing and has
/// nothing done for it: the shell answers only a session it opened and still holds.
#[test]
fn a_session_the_stream_no_longer_holds_is_sent_nothing_and_has_nothing_done() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    for request in [json!({"t": "sim_list", "id": 1}), power(2, PIXEL, "boot")] {
        let (r, rx) = reply();
        r.alive.store(false, Ordering::SeqCst);
        assert!(s.acts.take(PHONE, 7, 1, &request, r).is_none());
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "nothing was sent");
    }
    assert!(s.tools.asked().is_empty());
    assert_eq!(s.acts.running(), 0, "every slot was given back");
}

#[test]
fn an_unknown_act_a_field_too_many_and_a_name_that_stays_on_the_mac_are_refused_at_once() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    let cases = [
        (power(1, PIXEL, "erase"), "malformed"),
        (power(2, PIXEL, "install"), "malformed"),
        (power(3, "ios:booted", "boot"), "malformed"),
        (power(4, "android:-wipe-data", "boot"), "malformed"),
        (json!({"t": "sim_power", "id": 5, "simulator": PIXEL, "action": "boot", "path": "/tmp/app.apk"}), "malformed"),
        (json!({"t": "sim_power", "id": 6, "action": "boot"}), "malformed"),
        (json!({"t": "sim_list", "id": 7, "device": "x"}), "malformed"),
        (json!({"t": "sim_erase", "id": 8, "simulator": PIXEL}), "stays_on_mac"),
        (json!({"t": "sim_shell", "id": 9}), "unknown_request"),
    ];
    for (request, why) in cases {
        let (r, _rx) = reply();
        let now = s.acts.take(PHONE, 7, 1, &request, r).expect("answered at once");
        let answer: Value = serde_json::from_slice(&now).unwrap();
        assert_eq!(reason(&answer), why, "{request}");
        assert_eq!(answer["id"], request["id"]);
    }
    // With no id there is nothing to answer it by: refused with none.
    let (r, _rx) = reply();
    let answer: Value = serde_json::from_slice(&s.acts.take(PHONE, 7, 1, &json!({"t": "sim_list"}), r).unwrap()).unwrap();
    assert_eq!(answer, json!({"t": "refused", "id": null, "request": "sim_list", "reason": "malformed"}));
    assert!(s.tools.asked().is_empty());
}

#[test]
fn a_tools_own_words_reach_the_phone_only_when_they_are_fixed_words() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    *s.tools.power_word.lock().unwrap() = Some("not_off".into());
    assert_eq!(reason(&ask(&s, power(1, PIXEL, "boot"))), "not_off");
    *s.tools.power_word.lock().unwrap() = Some("/Users/someone/Library/Android: permission denied".into());
    assert_eq!(reason(&ask(&s, power(2, PIXEL, "boot"))), "not_taken");
}

// --- The passkey ---------------------------------------------------------------------------------------------------------

/// Out of grace, a start is challenged over exactly this simulator, action and channel; the phone's answer does it once
/// and begins the grace, inside which the next act asks nothing.
#[test]
fn an_act_out_of_grace_asks_for_the_passkey_and_the_answer_does_it_and_begins_the_grace() {
    let s = setup(Level::Work);
    let challenge = ask(&s, power(1, PIXEL, "boot"));
    assert_eq!(challenge["t"], "challenge");
    assert_eq!(challenge["id"], 1);
    assert_eq!(challenge["binding"], work_binding(PHONE, "7"));
    assert_eq!(challenge["option"], answer_option(PIXEL, Action::Boot));
    assert!(s.tools.asked().is_empty(), "nothing is done before the answer");
    let mut with = power(2, PIXEL, "boot");
    with["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(ask(&s, with.clone()), json!({"t": "done", "id": 2}));
    assert_eq!(s.tools.asked(), vec![format!("Boot {PIXEL}")]);
    // The same answer again: its challenge was spent.
    with["id"] = json!(3);
    assert_eq!(reason(&ask(&s, with)), "unknown");
    // Inside the grace the next act asks nothing.
    assert_eq!(ask(&s, power(4, IPHONE, "shutdown")), json!({"t": "done", "id": 4}));
    assert_eq!(s.tools.asked().len(), 2);
    // Another channel of the same phone has no grace of its own.
    assert_eq!(ask_as(&s, PHONE, 8, power(5, IPHONE, "shutdown"))["t"], "challenge");
}

#[test]
fn an_answer_for_another_simulator_or_action_does_nothing() {
    let s = setup(Level::Work);
    let challenge = ask(&s, power(1, PIXEL, "boot"));
    let mut other = power(2, IPHONE, "boot");
    other["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, other)), "other_choice");
    let challenge = ask(&s, power(3, PIXEL, "boot"));
    let mut other = power(4, PIXEL, "shutdown");
    other["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, other)), "other_choice");
    assert!(s.tools.asked().is_empty());
}

#[test]
fn an_answer_signed_by_another_key_is_refused() {
    let s = setup(Level::Work);
    let challenge = ask(&s, power(1, PIXEL, "boot"));
    let thief = Setup { phone: authenticator(0xc1, 0), ..setup(Level::Work) };
    let mut with = power(2, PIXEL, "boot");
    with["passkey"] = answer_to(&thief, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, with)), "bad_signature");
    assert!(s.tools.asked().is_empty());
}

/// A refused answer spends the challenge it names, even one refused before it was checked (serve.ts `#spendUnchecked`).
#[test]
fn an_answer_refused_before_its_check_still_spends_its_challenge() {
    let s = setup(Level::Work);
    let challenge = ask(&s, power(1, PIXEL, "boot"));
    let mut broken = power(2, PIXEL, "boot");
    broken["passkey"] = json!({"challengeId": challenge["nonce"], "credentialId": "AAAA"});
    assert_eq!(reason(&ask(&s, broken)), "malformed");
    let mut late = power(3, PIXEL, "boot");
    late["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, late)), "unknown", "its challenge is gone");
    // Refused at once, before any thread (an action no phone may ask), it is spent all the same.
    let challenge = ask(&s, power(4, PIXEL, "boot"));
    let mut erase = power(5, PIXEL, "erase");
    erase["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, erase)), "malformed");
    let mut late = power(6, PIXEL, "boot");
    late["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, late)), "unknown", "its challenge is gone");
    assert!(s.tools.asked().is_empty());
}

#[test]
fn a_passkey_field_one_past_its_limit_is_malformed() {
    let s = setup(Level::Work);
    // One past the limit, and the nearest length past it that is valid base64url (one character past never is, so the
    // gate would refuse it too): the shell's own limit refuses both before anything is decoded.
    for past in [ANSWER_FIELD_MAX + 1, ANSWER_FIELD_MAX + 4] {
        let challenge = ask(&s, power(1, PIXEL, "boot"));
        let mut answer = answer_to(&s, &challenge, &Shape::default());
        answer["signature"] = json!("A".repeat(past));
        let mut with = power(2, PIXEL, "boot");
        with["passkey"] = answer;
        assert_eq!(reason(&ask(&s, with)), "malformed", "{past}");
    }
    // At the limit the field is read, and only the signature it carries is wrong.
    let challenge = ask(&s, power(3, PIXEL, "boot"));
    let mut answer = answer_to(&s, &challenge, &Shape::default());
    answer["signature"] = json!("A".repeat(ANSWER_FIELD_MAX));
    let mut with = power(4, PIXEL, "boot");
    with["passkey"] = answer;
    assert_ne!(reason(&ask(&s, with)), "malformed");
    // A challenge id one past its limit names no challenge.
    let mut with = power(5, PIXEL, "boot");
    with["passkey"] = json!({"challengeId": "A".repeat(CHALLENGE_ID_MAX + 1), "credentialId": "A", "clientDataJSON": "A", "authenticatorData": "A", "signature": "A"});
    assert_eq!(reason(&ask(&s, with)), "malformed");
    assert!(s.tools.asked().is_empty());
}

// --- Checked again after each wait ---------------------------------------------------------------------------------------

/// The passkey's check waits on the keychain; the switch turned off meanwhile stops the act before it begins.
#[test]
fn the_switch_turned_off_while_the_passkey_is_stored_stops_the_act() {
    let s = setup(Level::Work);
    let challenge = ask(&s, power(1, PIXEL, "boot"));
    let mut with = power(2, PIXEL, "boot");
    with["passkey"] = answer_to(&s, &challenge, &Shape::default());
    let (release, began) = s.env.store_hold.arm();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &with, r).is_none());
    began.recv_timeout(WAIT).unwrap();
    s.env.on.store(false, Ordering::SeqCst);
    release.send(()).unwrap();
    assert_eq!(reason(&rx.recv_timeout(WAIT).unwrap()), "not_offered");
    assert!(s.tools.asked().is_empty());
}

/// The phone narrowed to Answer after it was admitted and before its challenge was issued: it is told `level`, and no
/// challenge is made for it (CodeRabbit on #908). An unchanged Work grant is still challenged.
#[test]
fn a_phone_narrowed_before_its_challenge_is_issued_is_told_level() {
    let s = setup(Level::Work);
    assert_eq!(ask(&s, power(1, PIXEL, "boot"))["t"], "challenge", "an unchanged grant is challenged");
    let (release, began) = s.env.nonce_hold.arm();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &power(2, PIXEL, "boot"), r).is_none());
    began.recv_timeout(WAIT).unwrap();
    s.env.gate.lock().unwrap().as_mut().unwrap().learn(&Doc { v: 1, host: None, devices: vec![device(PHONE, Level::Answer, &s.phone)] });
    release.send(()).unwrap();
    assert_eq!(reason(&rx.recv_timeout(WAIT).unwrap()), "level");
    assert!(s.tools.asked().is_empty());
}

/// The phone narrowed below Work while the passkey was stored: the act is not begun.
#[test]
fn a_phone_narrowed_while_the_passkey_is_stored_is_refused_before_the_act() {
    let s = setup(Level::Work);
    let challenge = ask(&s, power(1, PIXEL, "boot"));
    let mut with = power(2, PIXEL, "boot");
    with["passkey"] = answer_to(&s, &challenge, &Shape::default());
    let (release, began) = s.env.store_hold.arm();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &with, r).is_none());
    began.recv_timeout(WAIT).unwrap();
    s.env.gate.lock().unwrap().as_mut().unwrap().learn(&Doc { v: 1, host: None, devices: vec![device(PHONE, Level::Answer, &s.phone)] });
    release.send(()).unwrap();
    assert!(["level", "unknown"].contains(&reason(&rx.recv_timeout(WAIT).unwrap())));
    assert!(s.tools.asked().is_empty());
}

/// An act whose session closed while it ran is done (it cannot be taken back), but its answer reaches nobody and it
/// renews no grace.
#[test]
fn an_act_that_ends_after_its_session_closed_is_answered_to_nobody_and_renews_nothing() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    // Let the grace lapse in the gate's eyes by ending the channel's grace, as a close does, while the act runs.
    let (release, began) = s.tools.act_hold.arm();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &power(1, PIXEL, "boot"), r.clone()).is_none());
    began.recv_timeout(WAIT).unwrap();
    r.alive.store(false, Ordering::SeqCst);
    // The test's own handle goes, so the channel disconnects only when the worker has finished and dropped its reply: a bare
    // timeout would pass with the worker not yet done (CodeRabbit on #926).
    drop(r);
    s.env.gate.lock().unwrap().as_mut().unwrap().end(PHONE, "7");
    release.send(()).unwrap();
    assert!(matches!(rx.recv_timeout(WAIT), Err(mpsc::RecvTimeoutError::Disconnected)), "the worker ended and sent nothing");
    assert_eq!(s.tools.asked(), vec![format!("Boot {PIXEL}")]);
    assert!(!s.env.gate.lock().unwrap().as_ref().unwrap().in_grace(PHONE, "7", Instant::now()), "no grace was begun again");
}

/// The phone narrowed while its act ran: the act stands, but the phone is told why, and no grace is renewed.
#[test]
fn a_phone_narrowed_while_its_act_ran_is_told_and_renews_nothing() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    let (release, began) = s.tools.act_hold.arm();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &power(1, PIXEL, "boot"), r).is_none());
    began.recv_timeout(WAIT).unwrap();
    s.env.gate.lock().unwrap().as_mut().unwrap().learn(&Doc { v: 1, host: None, devices: vec![device(PHONE, Level::Answer, &s.phone)] });
    release.send(()).unwrap();
    assert_eq!(reason(&rx.recv_timeout(WAIT).unwrap()), "level");
    assert!(!s.env.gate.lock().unwrap().as_ref().unwrap().in_grace(PHONE, "7", Instant::now()));
}

/// The phone narrowed while the simulators module looked the device up, before the act began: the act is never begun,
/// and the phone is told why (CodeRabbit on #908). An unchanged grant goes on to the act, which the tests above show.
#[test]
fn a_phone_narrowed_while_the_device_is_looked_up_is_refused_before_the_act() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    let (release, began) = s.tools.power_hold.arm();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &power(1, PIXEL, "boot"), r).is_none());
    began.recv_timeout(WAIT).unwrap();
    s.env.gate.lock().unwrap().as_mut().unwrap().learn(&Doc { v: 1, host: None, devices: vec![device(PHONE, Level::Answer, &s.phone)] });
    release.send(()).unwrap();
    assert_eq!(reason(&rx.recv_timeout(WAIT).unwrap()), "level");
    assert!(s.tools.asked().is_empty(), "nothing was started");
}

// --- Limits --------------------------------------------------------------------------------------------------------------

/// Holds `n` acts of channel `stream` under way, each waiting on the tools; returns what releases them.
fn hold_acts(s: &Setup, stream: u32, n: usize) -> Vec<mpsc::Sender<()>> {
    in_grace(s, stream);
    let mut releases = Vec::new();
    for i in 0..n {
        let (release, began) = s.tools.power_hold.arm();
        let (r, _rx) = reply();
        assert!(s.acts.take(PHONE, stream, 1, &power(i as u64, PIXEL, "boot"), r).is_none(), "act {i} of stream {stream} taken");
        began.recv_timeout(WAIT).unwrap();
        releases.push(release);
    }
    releases
}

#[test]
fn a_channel_holds_its_limit_of_acts_and_one_past_is_busy() {
    let s = setup(Level::Work);
    let releases = hold_acts(&s, 7, ACTS_AT_ONCE);
    let (r, _rx) = reply();
    let answer: Value = serde_json::from_slice(&s.acts.take(PHONE, 7, 1, &power(99, PIXEL, "boot"), r).expect("at once")).unwrap();
    assert_eq!(reason(&answer), "busy");
    // A listing takes no place among the acts, as it took none beside the page's line: it is answered.
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "sim_list", "id": 1}), r).is_none());
    assert_eq!(rx.recv_timeout(WAIT).unwrap()["t"], "simulators");
    // Another channel still has room for acts.
    let (r, _rx) = reply();
    assert!(s.acts.take(PHONE, 8, 1, &power(2, PIXEL, "boot"), r).is_none());
    for release in releases {
        release.send(()).unwrap();
    }
}

#[test]
fn the_shell_holds_its_limit_of_acts_and_one_past_is_busy() {
    let s = setup(Level::Work);
    let mut releases = Vec::new();
    for stream in 0..(ACTS_MAX / ACTS_AT_ONCE) as u32 {
        releases.extend(hold_acts(&s, stream, ACTS_AT_ONCE));
    }
    assert_eq!(s.acts.running(), ACTS_MAX);
    let (r, _rx) = reply();
    let answer: Value = serde_json::from_slice(&s.acts.take(PHONE, 900, 1, &json!({"t": "sim_list", "id": 1}), r).expect("at once")).unwrap();
    assert_eq!(reason(&answer), "busy");
    for release in releases {
        release.send(()).unwrap();
    }
    let until = Instant::now() + WAIT;
    while s.acts.running() > 0 && Instant::now() < until {
        std::thread::yield_now();
    }
    assert_eq!(s.acts.running(), 0, "every slot was given back");
}

/// A simulator's view from the phone (item 206j).
mod views;
