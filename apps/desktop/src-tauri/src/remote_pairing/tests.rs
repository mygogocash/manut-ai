//! Pairing in the shell (item 206h), each rule of the page's `pairing.test.ts` with each refusal, on a stand-in shell and a
//! stand-in road, with the clock in the test's hands. The phone here is the package's phone side (`PhonePairing`), ported
//! for the tests only, so a whole pairing runs in Rust; `matches_the_bytes_the_package_makes` pins both sides to the
//! package's own bytes. The doors' and the relay's tests (`remote_door_link/tests.rs`, `remote_relay/tests.rs`) pair a
//! phone through their real roads with the same pieces.

use super::*;
use crate::remote_channel::tests::phone_channel;
use crate::remote_keys::{HostKey, PendingDoc};
use crate::remote_passkey::testing::{authenticator, registration, Authenticator, Shape, ORIGIN};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;

/// How long a test waits for a signal from another thread before it fails.
const WAIT: Duration = Duration::from_secs(5);

// --- The stand-in shell ----------------------------------------------------------------------------------------------

/// The shell as the pairing reads it: the switch, the server, the origin, and a keychain record kept in memory, with the
/// keychain's own window and rules (`remote_keys::with_device`).
pub(crate) struct FakePair {
    pub on: AtomicBool,
    pub phones: AtomicBool,
    pub origin: Mutex<Option<String>>,
    pub doc: Mutex<Doc>,
    /// The pending item (item 206k), by the keychain's own rules (`remote_keys::with_pending`, `promoted`).
    pub pending: Mutex<PendingDoc>,
    /// Refuses the move among the paired phones, as a keychain that will not write.
    pub refuse_promote: AtomicBool,
    /// Refuses the sweep, as a keychain that will not read or write the pending item.
    pub refuse_sweep: AtomicBool,
    /// Run inside the move among the paired phones, to stand for what happens while it waits.
    pub during_promote: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    pub window: Mutex<bool>,
    pub removed: Mutex<Vec<String>>,
    /// Run inside the keychain write, to stand for what happens while it waits.
    pub during_add: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    pub wall: Mutex<u64>,
    /// The monotonic clock as the pairing reads it after a keychain write, when a test sets it.
    pub clock: Mutex<Option<Instant>>,
}

fn host_key() -> HostKey {
    // Made-up coordinates: only their hash, the host id, is used here.
    HostKey { d: b64url(&[3; 32]), x: b64url(&[1; 32]), y: b64url(&[2; 32]) }
}

impl FakePair {
    pub(crate) fn new() -> Arc<Self> {
        Arc::new(FakePair {
            on: AtomicBool::new(true),
            phones: AtomicBool::new(true),
            origin: Mutex::new(Some(ORIGIN.into())),
            doc: Mutex::new(Doc { v: 1, host: Some(host_key()), devices: Vec::new() }),
            pending: Mutex::new(PendingDoc::default()),
            refuse_promote: AtomicBool::new(false),
            refuse_sweep: AtomicBool::new(false),
            during_promote: Mutex::new(None),
            window: Mutex::new(false),
            removed: Mutex::new(Vec::new()),
            during_add: Mutex::new(None),
            wall: Mutex::new(1_000_000),
            clock: Mutex::new(None),
        })
    }

    /// The paired phones.
    pub(crate) fn kept(&self) -> Vec<Device> {
        self.doc.lock().unwrap().devices.clone()
    }

    /// The pending phones.
    pub(crate) fn pending(&self) -> Vec<Device> {
        self.pending.lock().unwrap().devices.clone()
    }
}

impl PairEnv for FakePair {
    fn switch_on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }
    fn serves_phones(&self) -> bool {
        self.phones.load(Ordering::SeqCst)
    }
    fn origin(&self) -> Option<String> {
        self.origin.lock().unwrap().clone()
    }
    fn record(&self) -> Result<Option<Doc>, String> {
        Ok(Some(self.doc.lock().unwrap().clone()))
    }
    fn window(&self, open: bool) -> Result<(), &'static str> {
        if open && !self.switch_on() {
            return Err("off");
        }
        *self.window.lock().unwrap() = open;
        Ok(())
    }
    fn add(&self, device: Device) -> Result<(), String> {
        {
            // The keychain's own gate: one phone a window, and only while the switch is on.
            let mut window = self.window.lock().unwrap();
            if !*window || !self.switch_on() {
                return Err("no_pairing".into());
            }
            *window = false;
            let doc = self.doc.lock().unwrap();
            let mut pending = self.pending.lock().unwrap();
            *pending = crate::remote_keys::with_pending(&doc, pending.clone(), device)?;
        }
        // What happens after the write took, before its answer is back.
        if let Some(during) = self.during_add.lock().unwrap().take() {
            during();
        }
        Ok(())
    }
    fn promote(&self, id: &str) -> Result<(), String> {
        if self.refuse_promote.load(Ordering::SeqCst) {
            return Err("keychain".into());
        }
        {
            let mut doc = self.doc.lock().unwrap();
            let mut pending = self.pending.lock().unwrap();
            let (next, left) = crate::remote_keys::promoted(doc.clone(), pending.clone(), id)?;
            (*doc, *pending) = (next, left);
        }
        if let Some(during) = self.during_promote.lock().unwrap().take() {
            during();
        }
        Ok(())
    }
    fn is_paired(&self, id: &str) -> Result<bool, String> {
        let paired = self.doc.lock().unwrap().devices.iter().any(|d| d.id == id);
        Ok(paired && !self.pending().iter().any(|d| d.id == id))
    }
    fn sweep(&self, spare: Option<&str>) -> Result<(), String> {
        if self.refuse_sweep.load(Ordering::SeqCst) {
            return Err("keychain".into());
        }
        // The keychain's own rule (`remote_keys::swept`): a pending item it would read as damaged is cleared whole.
        let mut pending = self.pending.lock().unwrap();
        *pending = crate::remote_keys::swept(pending.clone(), spare);
        Ok(())
    }
    fn remove(&self, id: &str) {
        self.removed.lock().unwrap().push(id.into());
        let mut doc = self.doc.lock().unwrap();
        *doc = crate::remote_keys::without_device(doc.clone(), id);
        let mut pending = self.pending.lock().unwrap();
        *pending = crate::remote_keys::without_pending(pending.clone(), id).0;
    }
    fn fill(&self, out: &mut [u8]) -> Result<(), &'static str> {
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), out).map_err(|_| "invalid")
    }
    fn wall_ms(&self) -> u64 {
        *self.wall.lock().unwrap()
    }
    fn now(&self) -> Instant {
        self.clock.lock().unwrap().unwrap_or_else(Instant::now)
    }
}

/// A kept phone for a record, made up: what fills the Mac's seven places, or holds a passkey a newcomer tries to reuse.
pub(crate) fn kept_phone(n: u8, credential: &[u8]) -> Device {
    serde_json::from_value(json!({
        "id": format!("{n:08X}-0000-4000-8000-000000000000"), "name": "Phone", "pairedAt": 1, "lastSeen": null,
        "k": data_encoding::HEXLOWER.encode(&[n; 32]), "tokenHash": "A".repeat(43), "credentialId": b64url(credential),
        "publicKey": "A".repeat(87), "signCount": 0,
    }))
    .unwrap()
}

// --- The stand-in road and page --------------------------------------------------------------------------------------

/// A road that records what the pairing sends it from outside a frame, and signals its close.
#[derive(Default)]
pub(crate) struct FakeWire {
    pub frames: Mutex<Vec<Vec<u8>>>,
    pub closed: AtomicBool,
    pub closes: Mutex<Option<mpsc::Sender<()>>>,
    /// Refuses every send, as a road does once its phone has gone.
    pub refuse: AtomicBool,
}

impl PairWire for FakeWire {
    fn send(&self, frames: Vec<Vec<u8>>) -> bool {
        if self.refuse.load(Ordering::SeqCst) {
            return false;
        }
        self.frames.lock().unwrap().extend(frames);
        true
    }
    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        if let Some(tx) = self.closes.lock().unwrap().as_ref() {
            let _ = tx.send(());
        }
    }
}

impl FakeWire {
    fn take(&self) -> Vec<Vec<u8>> {
        std::mem::take(&mut *self.frames.lock().unwrap())
    }
}

/// A page whose events arrive on a channel.
pub(crate) fn page() -> (Sink, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    (Box::new(move |e: &Value| tx.send(e.clone()).is_ok()), rx)
}

/// Every event the page was told so far.
fn told(rx: &mpsc::Receiver<Value>) -> Vec<Value> {
    rx.try_iter().collect()
}

fn phases(rx: &mpsc::Receiver<Value>) -> Vec<String> {
    told(rx).iter().map(|e| e["phase"].as_str().unwrap_or("").to_owned()).collect()
}

// --- The phone's side, test-only -------------------------------------------------------------------------------------

/// The phone that scanned a code (`startPairing`, `PhonePairing`): it reads the link, commits, proves, checks the Mac's
/// proof, shows its digits, and then reads and sends records on the pairing channel.
pub(crate) struct PairPhone {
    host: [u8; 32],
    door: [u8; 16],
    pub door_id: String,
    pub token: [u8; 32],
    secret: [u8; 32],
    pub tailnet: Option<String>,
    own: Option<EphemeralPrivateKey>,
    phone_key: Vec<u8>,
    commit: Vec<u8>,
    pending: Option<(HandshakeKeys, [u8; 32], Zeroizing<[u8; 4]>)>,
    channel: Option<Channel>,
}

impl PairPhone {
    /// Reads the code after `#pair=` (`readPairingLink`).
    pub(crate) fn scan(link: &str) -> PairPhone {
        let code = link.split_once("#pair=").expect("a pairing link").1;
        let bytes = from_b64url(code).expect("base64url");
        assert!(bytes.len() >= 113, "a code of 113 bytes or more");
        let tailnet = match bytes[0] {
            OFFER_VERSION => {
                assert_eq!(bytes.len(), 113);
                None
            }
            OFFER_VERSION_TAILNET => {
                let n = bytes[113] as usize;
                assert_eq!(bytes.len(), 114 + n);
                Some(String::from_utf8(bytes[114..].to_vec()).unwrap())
            }
            other => panic!("version {other}"),
        };
        let door: [u8; 16] = bytes[33..49].try_into().unwrap();
        PairPhone {
            host: bytes[1..33].try_into().unwrap(),
            door,
            door_id: uuid_from_bytes(&door),
            token: bytes[49..81].try_into().unwrap(),
            secret: bytes[81..113].try_into().unwrap(),
            tailnet,
            own: None,
            phone_key: Vec::new(),
            commit: Vec::new(),
            pending: None,
            channel: None,
        }
    }

    pub(crate) fn commit(&mut self) -> Vec<u8> {
        let own = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).unwrap();
        self.phone_key = own.compute_public_key().unwrap().as_ref().to_vec();
        self.own = Some(own);
        let mut commit = vec![COMMIT, VERSION];
        commit.extend_from_slice(&commitment(&self.phone_key));
        self.commit = commit.clone();
        commit
    }

    /// The Mac's key, answered with the phone's key and proof.
    pub(crate) fn proof(&mut self, key: &[u8]) -> Vec<u8> {
        header(key, KEY, KEY_BYTES).unwrap();
        let mut proof = vec![PROOF, VERSION];
        proof.extend_from_slice(&self.phone_key);
        let th = transcript(&self.host, &self.door, &self.commit, key, &proof);
        let secret = self.secret;
        let (keys, code) = agreement::agree_ephemeral(self.own.take().unwrap(), &UnparsedPublicKey::new(&ECDH_P256, &key[2..]), |ecdh| pairing_keys(&secret, ecdh, &th)).unwrap().unwrap();
        proof.extend_from_slice(hmac::sign(&keys.phone_confirm, &th).as_ref());
        self.pending = Some((keys, th, code));
        proof
    }

    /// The Mac's proof checked: the digits the phone shows, and its end of the pairing channel.
    pub(crate) fn confirm(&mut self, confirm: &[u8]) -> String {
        let (keys, th, code) = self.pending.take().unwrap();
        header(confirm, CONFIRM, CONFIRM_BYTES).unwrap();
        hmac::verify(&keys.mac_confirm, &th, &confirm[2..]).expect("the Mac's proof holds");
        self.channel = Some(phone_channel(keys));
        String::from_utf8(code.to_vec()).unwrap()
    }

    pub(crate) fn read(&mut self, frame: &[u8]) -> Vec<u8> {
        self.channel.as_mut().unwrap().open(frame).unwrap().expect("one record a message here")
    }

    pub(crate) fn seal(&mut self, message: &[u8]) -> Vec<Vec<u8>> {
        self.channel.as_mut().unwrap().seal(message).unwrap()
    }

    /// The grant and the passkey request, read: the device id, its door token, K and the challenge.
    pub(crate) fn read_grant(&mut self, frames: &[Vec<u8>]) -> (String, [u8; 32], [u8; 32], [u8; 32], Value) {
        assert_eq!(frames.len(), 2, "the grant, then the passkey request");
        let grant = self.read(&frames[0]);
        assert_eq!(grant.len(), 82);
        assert_eq!(&grant[..2], &[GRANT, VERSION]);
        let request: Value = serde_json::from_slice(&self.read(&frames[1])).unwrap();
        let challenge: [u8; 32] = from_b64url(request["challenge"].as_str().unwrap()).unwrap().to_vec().try_into().unwrap();
        (uuid_from_bytes(&grant[2..18]), grant[18..50].try_into().unwrap(), grant[50..82].try_into().unwrap(), challenge, request)
    }
}

/// The phone's passkey made for `challenge`, as the registration message it sends.
pub(crate) fn registered(a: &Authenticator, challenge: &[u8; 32], name: &str, shape: &Shape) -> Vec<u8> {
    let r = registration(a, challenge, shape);
    json!({
        "t": "registered", "name": name, "credentialId": b64url(&r.credential_id),
        "clientDataJSON": b64url(&r.client_data_json), "authenticatorData": b64url(&r.authenticator_data),
    })
    .to_string()
    .into_bytes()
}

// --- The pieces put together -----------------------------------------------------------------------------------------

struct Run {
    env: Arc<FakePair>,
    pairing: Arc<Pairing>,
    wire: Arc<FakeWire>,
    rx: mpsc::Receiver<Value>,
    started: Started,
    phone: PairPhone,
    token: u64,
    t0: Instant,
}

impl Run {
    /// A code made at `t0`, its stream bound, nothing read yet.
    fn new() -> Run {
        Run::with(FakePair::new())
    }

    fn with(env: Arc<FakePair>) -> Run {
        let pairing = Arc::new(Pairing::new(env.clone()));
        let (sink, rx) = page();
        let t0 = Instant::now();
        // The code's clock starts once the keychain read is back (`PairEnv::now`): held at `t0` unless the test set it, so
        // each step's second is counted from `t0` exactly.
        env.clock.lock().unwrap().get_or_insert(t0);
        let started = pairing.start(None, sink, t0).expect("a code");
        let phone = PairPhone::scan(&started.link);
        let wire = Arc::new(FakeWire::default());
        let w = wire.clone();
        let token = pairing.bind(&phone.door_id, move |_| w).expect("the door's stream is the pairing's");
        Run { env, pairing, wire, rx, started, phone, token, t0 }
    }

    fn at(&self, secs: u64) -> Instant {
        self.t0 + Duration::from_secs(secs)
    }

    /// Through the commit and the proof: the digits the phone shows.
    fn to_code(&mut self) -> String {
        let commit = self.phone.commit();
        let out = self.pairing.on_frame(self.token, &commit, self.at(1));
        assert!(!out.close);
        let proof = self.phone.proof(&out.frames[0]);
        let out = self.pairing.on_frame(self.token, &proof, self.at(2));
        assert!(!out.close);
        self.phone.confirm(&out.frames[0])
    }

    /// Through the digits: the grant's device id and K, and the challenge.
    fn to_registration(&mut self, level: GrantLevel) -> (String, [u8; 32], [u8; 32]) {
        let code = self.to_code();
        self.pairing.allow(self.started.pairing, &format!(" {code} "), level, self.at(3)).expect("the digits hold");
        let (id, _token, k, challenge, request) = self.phone.read_grant(&self.wire.take());
        assert_eq!(request["t"], "passkey");
        assert_eq!(request["rp"]["id"], "manut.xyz");
        assert_eq!(request["user"], id.as_str());
        (id, k, challenge)
    }

    /// Through the passkey: the page has been told `registered`.
    fn to_registered(&mut self, a: &Authenticator, level: GrantLevel) -> (String, [u8; 32]) {
        let (id, k, challenge) = self.to_registration(level);
        for f in self.phone.seal(&registered(a, &challenge, "  Kim's\tiPhone\n", &Shape::default())) {
            assert_eq!(self.pairing.on_frame(self.token, &f, self.at(4)), Out::default());
        }
        assert_eq!(phases(&self.rx).last().map(String::as_str), Some("registered"));
        (id, k)
    }

    /// What the phone reads from the frames the road was handed since.
    fn phone_heard(&mut self) -> Vec<Value> {
        let frames = self.wire.take();
        frames.iter().map(|f| serde_json::from_slice(&self.phone.read(f)).unwrap()).collect()
    }
}

// --- The tests ---------------------------------------------------------------------------------------------------------

#[test]
fn a_whole_pairing_keeps_the_phone_with_the_k_the_phone_was_given_and_the_page_sees_none_of_it() {
    let a = authenticator(0xc1, 3);
    let mut run = Run::new();
    assert!(*run.env.window.lock().unwrap(), "the keychain's window opens with the code");
    assert!(run.started.link.starts_with("https://manut.xyz/app/#pair="));
    assert_eq!(run.started.token_hash, token_hash(&run.phone.token), "the page is handed the door token's hash, for the relay");
    assert_eq!(run.started.expires_at, 1_000_000 + 120_000);
    let work = GrantLevel { level: Level::Work, terminal: true, manage: false };
    let (id, k) = run.to_registered(&a, work);
    assert!(run.env.kept().is_empty(), "nothing is kept before the page's word");
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    assert_eq!(kept, Kept { id: id.clone(), name: "Kim's iPhone".into(), token_hash: kept.token_hash.clone() });
    // Item 206k: kept pending, never among the paired phones, until the page's last word.
    assert!(run.env.kept().is_empty(), "nothing is paired before the last word");
    assert_eq!(run.pairing.read_back_id().as_deref(), Some(id.as_str()), "the page may read back the open pairing's own phone");
    let record = run.env.pending();
    assert_eq!(record.len(), 1);
    let d = &record[0];
    assert_eq!(d.k, data_encoding::HEXLOWER.encode(&k), "the keychain holds the K the phone was given");
    assert_eq!(d.public_key, b64url(&a.passkey.public_key));
    assert_eq!(d.credential_id, b64url(&a.passkey.credential_id));
    assert_eq!((d.sign_count, d.level, d.terminal, d.manage), (3, Level::Work, true, false));
    assert_eq!((d.paired_at, d.last_seen), (1_000_000, Some(1_000_000)));
    assert!(!*run.env.window.lock().unwrap(), "the window is spent");
    run.pairing.finish(run.started.pairing, true, run.at(6)).unwrap();
    assert_eq!(run.env.kept().iter().map(|d| d.id.clone()).collect::<Vec<_>>(), vec![id.clone()], "paired at the last word");
    assert!(run.env.pending().is_empty(), "and no longer pending");
    assert_eq!(run.pairing.read_back_id(), None);
    assert_eq!(run.phone_heard(), vec![json!({"t": "paired"})]);
    assert!(run.wire.closed.load(Ordering::SeqCst), "the stream closes once the phone is told");
    let events = told(&run.rx);
    assert_eq!(events.iter().map(|e| e["phase"].as_str().unwrap()).collect::<Vec<_>>(), vec!["paired"]);
    assert_eq!(events[0], json!({"t": "pairing", "pairing": run.started.pairing, "phase": "paired", "name": "Kim's iPhone", "id": id}));
    assert_eq!(run.pairing.step(), None);
    assert!(run.env.removed.lock().unwrap().is_empty());
}

#[test]
fn the_page_is_told_only_each_phase_and_never_a_key_a_code_or_a_frame() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    let code = run.to_code();
    let early = told(&run.rx);
    assert_eq!(early.iter().map(|e| e["phase"].as_str().unwrap()).collect::<Vec<_>>(), vec!["checking", "code"]);
    run.pairing.allow(run.started.pairing, &code, GrantLevel::default(), run.at(3)).unwrap();
    let (_id, _token, k, challenge, _) = run.phone.read_grant(&run.wire.take());
    for f in run.phone.seal(&registered(&a, &challenge, "Phone", &Shape::default())) {
        run.pairing.on_frame(run.token, &f, run.at(4));
    }
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.pairing.finish(run.started.pairing, true, run.at(6)).unwrap();
    let all: Vec<Value> = early.into_iter().chain(told(&run.rx)).collect();
    let text = serde_json::to_string(&all).unwrap();
    for secret in [data_encoding::HEXLOWER.encode(&k), b64url(&k), b64url(&run.phone.token)] {
        assert!(!text.contains(&secret), "the page never sees a secret: {text}");
    }
    for e in &all {
        let keys: Vec<&str> = e.as_object().unwrap().keys().map(String::as_str).collect();
        assert!(keys.iter().all(|k| ["t", "pairing", "phase", "name", "id"].contains(k)), "{e}");
    }
}

#[test]
fn one_code_at_a_time_and_none_without_the_switch_a_server_for_phones_an_origin_a_relay_key_or_room() {
    let env = FakePair::new();
    let pairing = Pairing::new(env.clone());
    let now = Instant::now();
    let first = pairing.start(None, page().0, now).unwrap();
    assert_eq!(pairing.start(None, page().0, now).unwrap_err(), "busy");
    pairing.cancel(Some(first.pairing));
    assert!(!*env.window.lock().unwrap(), "every ending closes the window");

    env.on.store(false, Ordering::SeqCst);
    assert_eq!(pairing.start(None, page().0, now).unwrap_err(), "off");
    env.on.store(true, Ordering::SeqCst);
    env.phones.store(false, Ordering::SeqCst);
    assert_eq!(pairing.start(None, page().0, now).unwrap_err(), "off", "the webhook-only mode pairs nothing");
    env.phones.store(true, Ordering::SeqCst);
    *env.origin.lock().unwrap() = None;
    assert_eq!(pairing.start(None, page().0, now).unwrap_err(), "invalid");
    *env.origin.lock().unwrap() = Some(ORIGIN.into());
    env.doc.lock().unwrap().host = None;
    assert_eq!(pairing.start(None, page().0, now).unwrap_err(), "invalid");
    env.doc.lock().unwrap().host = Some(host_key());
    env.doc.lock().unwrap().devices = (1..=MAX_PHONES as u8).map(|n| kept_phone(n, &[n; 16])).collect();
    assert_eq!(pairing.start(None, page().0, now).unwrap_err(), "full");
    env.doc.lock().unwrap().devices.pop();
    assert!(pairing.start(None, page().0, now).is_ok(), "one place free pairs");
    assert!(*env.window.lock().unwrap());
}

#[test]
fn a_tailnet_name_goes_in_the_code_and_one_that_is_not_a_tailnet_name_is_refused() {
    let pairing = Pairing::new(FakePair::new());
    for bad in ["mac.example.com", "ts.net", "MAC.tail1.ts.net", "-mac.tail1.ts.net", "mac..ts.net", &format!("{}.tail1.ts.net", "a".repeat(64))] {
        assert_eq!(pairing.start(Some(bad), page().0, Instant::now()).unwrap_err(), "invalid", "{bad}");
    }
    let started = pairing.start(Some("mac.tail1.ts.net"), page().0, Instant::now()).unwrap();
    assert_eq!(PairPhone::scan(&started.link).tailnet.as_deref(), Some("mac.tail1.ts.net"));
}

#[test]
fn the_code_is_spent_at_the_first_commit_whatever_it_brings() {
    let mut run = Run::new();
    let out = run.pairing.on_frame(run.token, b"not a commit", run.at(1));
    assert_eq!(out, Out { frames: Vec::new(), close: true });
    assert_eq!(phases(&run.rx), vec!["checking", "failed"]);
    assert_eq!(run.pairing.step(), None);
    // The real commit, after, finds no pairing.
    let commit = run.phone.commit();
    assert!(run.pairing.on_frame(run.token, &commit, run.at(2)).close);
    assert!(!*run.env.window.lock().unwrap());
}

#[test]
fn a_commit_or_a_proof_past_the_codes_two_minutes_is_expired() {
    let mut run = Run::new();
    let commit = run.phone.commit();
    assert!(run.pairing.on_frame(run.token, &commit, run.at(120)).close);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "expired");

    let mut run = Run::new();
    let commit = run.phone.commit();
    let key = run.pairing.on_frame(run.token, &commit, run.at(119)).frames.remove(0);
    let proof = run.phone.proof(&key);
    assert!(run.pairing.on_frame(run.token, &proof, run.at(120)).close);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "expired");
}

/// The code's two minutes start once the keychain read is back, as the countdown the page is shown does: a read that took
/// 30 seconds leaves the code its whole two minutes in the shell too (CodeRabbit on #908).
#[test]
fn the_codes_two_minutes_start_once_the_keychain_read_is_back() {
    let env = FakePair::new();
    let pairing = Arc::new(Pairing::new(env.clone()));
    let t0 = Instant::now();
    *env.clock.lock().unwrap() = Some(t0 + Duration::from_secs(30));
    let started = pairing.start(None, page().0, t0).unwrap();
    assert_eq!(started.expires_at, 1_000_000 + 120_000);
    let mut phone = PairPhone::scan(&started.link);
    let wire = Arc::new(FakeWire::default());
    let w = wire.clone();
    let token = pairing.bind(&phone.door_id, move |_| w).unwrap();
    let commit = phone.commit();
    assert!(!pairing.on_frame(token, &commit, t0 + Duration::from_secs(149)).close, "within two minutes of the read");
    assert!(pairing.tick(started.pairing, t0 + Duration::from_secs(149)));
    assert!(!pairing.tick(started.pairing, t0 + Duration::from_secs(150)), "and not past them");
}

/// A pairing asked for by a page that main has since replaced never opens, so the new page's own Pair is not `busy`
/// (CodeRabbit on #908).
#[test]
fn a_pairing_for_a_page_that_has_gone_never_opens() {
    let env = FakePair::new();
    let pairing = Arc::new(Pairing::new(env.clone()));
    assert_eq!(pairing.start_for(None, page().0, Instant::now(), &|| false).unwrap_err(), "closed");
    assert_eq!(pairing.step(), None);
    assert!(!*env.window.lock().unwrap(), "the keychain's window stays shut");
    assert!(pairing.start_for(None, page().0, Instant::now(), &|| true).is_ok(), "the page that is main's pairs");
}

/// The passkey's two minutes hold even when its last frame comes before the clock's next tick: that frame is refused as
/// expired, and the pairing ends (CodeRabbit on #908).
#[test]
fn a_registration_whose_last_frame_comes_past_its_two_minutes_is_expired() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    let (_id, _k, challenge) = run.to_registration(GrantLevel::default());
    let frames = run.phone.seal(&registered(&a, &challenge, "Phone", &Shape::default()));
    let (last, rest) = frames.split_last().unwrap();
    for f in rest {
        assert_eq!(run.pairing.on_frame(run.token, f, run.at(4)), Out::default());
    }
    // The digits were taken at second 3, so the passkey's two minutes end at second 123.
    let out = run.pairing.on_frame(run.token, last, run.at(123));
    assert!(out.close);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "expired");
    assert_eq!(run.pairing.step(), None);
    assert!(run.env.kept().is_empty());
}

#[test]
fn a_proof_whose_key_does_not_open_the_commitment_or_whose_proof_is_wrong_is_refused() {
    let mut run = Run::new();
    let commit = run.phone.commit();
    let key = run.pairing.on_frame(run.token, &commit, run.at(1)).frames.remove(0);
    let mut proof = run.phone.proof(&key);
    proof[10] ^= 1;
    assert!(run.pairing.on_frame(run.token, &proof, run.at(2)).close);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");

    let mut run = Run::new();
    let commit = run.phone.commit();
    let key = run.pairing.on_frame(run.token, &commit, run.at(1)).frames.remove(0);
    let mut proof = run.phone.proof(&key);
    let last = proof.len() - 1;
    proof[last] ^= 1;
    assert!(run.pairing.on_frame(run.token, &proof, run.at(2)).close);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");
    assert_eq!(run.pairing.step(), None);
}

#[test]
fn a_wrong_code_ends_the_pairing_and_there_is_no_second_guess() {
    let mut run = Run::new();
    let code = run.to_code();
    let wrong = format!("{:04}", (code.parse::<u32>().unwrap() + 1) % 10_000);
    assert_eq!(run.pairing.allow(run.started.pairing, &wrong, GrantLevel::default(), run.at(3)), Err("wrong_code"));
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "wrong_code");
    assert_eq!(run.pairing.allow(run.started.pairing, &code, GrantLevel::default(), run.at(3)), Err("closed"));
    assert!(run.wire.take().is_empty(), "no grant went");
    assert!(run.wire.closed.load(Ordering::SeqCst));
}

#[test]
fn the_right_code_typed_past_the_codes_two_minutes_is_expired() {
    let mut run = Run::new();
    let code = run.to_code();
    assert_eq!(run.pairing.allow(run.started.pairing, &code, GrantLevel::default(), run.at(120)), Err("expired"));
    assert!(run.wire.take().is_empty());
}

#[test]
fn digits_are_taken_only_while_awaited_on_a_stream_and_a_grant_wider_than_work_is_refused() {
    let mut run = Run::new();
    assert_eq!(run.pairing.allow(run.started.pairing, "1234", GrantLevel::default(), run.at(1)), Err("closed"), "before the phone's proof");
    let code = run.to_code();
    let wide = GrantLevel { level: Level::Answer, terminal: false, manage: true };
    assert_eq!(run.pairing.allow(run.started.pairing, &code, wide, run.at(3)), Err("invalid"));
    assert_eq!(run.pairing.step(), Some(Step::Code), "a refused grant spends nothing");
    // The phone's stream closed while the person typed: the digits are not taken, and the pairing waits, as before.
    run.pairing.stream_closed(run.token);
    assert_eq!(run.pairing.allow(run.started.pairing, &code, GrantLevel::default(), run.at(3)), Err("closed"));
    assert_eq!(run.pairing.step(), Some(Step::Code));
    // A frame while the digits are awaited is refused.
    let mut run = Run::new();
    run.to_code();
    assert!(run.pairing.on_frame(run.token, b"early", run.at(3)).close);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");
}

#[test]
fn the_stream_closing_while_the_proof_or_the_passkey_is_awaited_refuses_the_pairing() {
    let mut run = Run::new();
    let commit = run.phone.commit();
    run.pairing.on_frame(run.token, &commit, run.at(1));
    run.pairing.stream_closed(run.token);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");

    let mut run = Run::new();
    run.to_registration(GrantLevel::default());
    run.pairing.stream_closed(run.token + 1);
    assert_eq!(run.pairing.step(), Some(Step::Registration), "another stream's close is not this pairing's");
    run.pairing.stream_closed(run.token);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");
    assert_eq!(run.pairing.step(), None);
}

#[test]
fn the_passkey_has_its_own_two_minutes_from_the_digits_on() {
    let mut run = Run::new();
    run.to_registration(GrantLevel::default());
    // Typed at second 3: still waiting at 122, past the code's own expiry.
    assert!(run.pairing.tick(run.started.pairing, run.at(122)));
    assert!(!run.pairing.tick(run.started.pairing, run.at(123)));
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "expired");
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "expired"})]);
    assert!(run.wire.closed.load(Ordering::SeqCst));
}

#[test]
fn a_registration_that_is_not_one_is_refused_each_way() {
    let a = authenticator(0xc1, 0);
    let wrong_challenge = Shape { challenge: Some([0; 32]), ..Shape::default() };
    let cases: Vec<(&str, Box<dyn Fn(&[u8; 32]) -> Vec<u8>>)> = vec![
        ("not JSON", Box::new(|_| b"nope".to_vec())),
        ("a list", Box::new(|_| b"[]".to_vec())),
        ("another type", Box::new(|c| String::from_utf8(registered(&a, c, "Phone", &Shape::default())).unwrap().replace("\"registered\"", "\"other\"").into_bytes())),
        ("no name", Box::new(|c| registered(&a, c, " \n ", &Shape::default()))),
        ("a field that is not base64url", Box::new(|c| String::from_utf8(registered(&a, c, "Phone", &Shape::default())).unwrap().replace("\"credentialId\":\"", "\"credentialId\":\"*").into_bytes())),
        ("another challenge", Box::new(|c| registered(&a, c, "Phone", &wrong_challenge))),
    ];
    for (name, make) in cases {
        let mut run = Run::new();
        let (_, _, challenge) = run.to_registration(GrantLevel::default());
        let frames = run.phone.seal(&make(&challenge));
        let out = run.pairing.on_frame(run.token, &frames[0], run.at(4));
        assert!(out.close, "{name}");
        let heard: Value = serde_json::from_slice(&run.phone.read(&out.frames[0])).unwrap();
        assert_eq!(heard, json!({"t": "refused", "reason": "refused"}), "{name}");
        assert!(run.env.kept().is_empty(), "{name}");
    }
}

#[test]
fn a_registration_field_is_read_up_to_its_limit_and_not_past_it() {
    // `A` is zero bits, so any length but one past a multiple of four is base64url: the length alone decides.
    assert_eq!(field_bytes(&"A".repeat(FIELD_CHARS_MAX)).map(|b| b.len()), Some(FIELD_CHARS_MAX / 4 * 3));
    assert!(field_bytes(&"A".repeat(FIELD_CHARS_MAX + 1)).is_none(), "one past");
    assert!(field_bytes(&"A".repeat(FIELD_CHARS_MAX + 2)).is_none(), "two past, which base64url alone would take");
    assert!(field_bytes("*").is_none());
}

/// A registration message of exactly `total` bytes: the phone's own, with a padding field the shell does not read.
fn padded(mut body: Vec<u8>, total: usize) -> Vec<u8> {
    body.pop();
    let pad = total - body.len() - ",\"x\":\"\"}".len();
    body.extend_from_slice(format!(",\"x\":\"{}\"}}", " ".repeat(pad)).as_bytes());
    assert_eq!(body.len(), total);
    body
}

#[test]
fn a_registration_message_is_read_up_to_its_limit_and_refused_one_past() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    let (_, _, challenge) = run.to_registration(GrantLevel::default());
    let body = padded(registered(&a, &challenge, "Phone", &Shape::default()), REGISTRATION_MAX_BYTES);
    for f in run.phone.seal(&body) {
        assert!(!run.pairing.on_frame(run.token, &f, run.at(4)).close, "at the limit it is read");
    }
    assert_eq!(run.pairing.step(), Some(Step::Registered));

    let mut run = Run::new();
    let (_, _, challenge) = run.to_registration(GrantLevel::default());
    let body = padded(registered(&a, &challenge, "Phone", &Shape::default()), REGISTRATION_MAX_BYTES + 1);
    let closed = run.phone.seal(&body).iter().any(|f| run.pairing.on_frame(run.token, f, run.at(4)).close);
    assert!(closed, "one past is refused before it is parsed");
    assert_eq!(run.pairing.step(), None);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");
}

#[test]
fn a_passkey_that_belongs_to_another_phone_is_taken_and_a_full_mac_is_full() {
    let a = authenticator(0xc1, 0);
    let env = FakePair::new();
    env.doc.lock().unwrap().devices.push(kept_phone(1, &a.passkey.credential_id));
    let mut run = Run::with(env);
    run.to_registered(&a, GrantLevel::default());
    assert_eq!(run.pairing.keep(run.started.pairing, run.at(5)), Err("taken"));
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "taken"})]);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "taken");

    let env = FakePair::new();
    let mut run = Run::with(env.clone());
    // Six kept when the code was made; the seventh place went to another while the passkey was made.
    env.doc.lock().unwrap().devices = (1..=MAX_PHONES as u8).map(|n| kept_phone(n, &[n; 16])).collect();
    run.to_registered(&a, GrantLevel::default());
    assert_eq!(run.pairing.keep(run.started.pairing, run.at(5)), Err("full"));
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "full");
}

#[test]
fn the_pages_word_comes_in_time_or_nothing_is_kept() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    // Registered at second 4: the word before the write is due by 4 + KEEP_WAIT.
    assert!(run.pairing.tick(run.started.pairing, run.at(4) + KEEP_WAIT - Duration::from_millis(1)));
    assert!(!run.pairing.tick(run.started.pairing, run.at(4) + KEEP_WAIT));
    assert_eq!(run.pairing.keep(run.started.pairing, run.at(4) + KEEP_WAIT), Err("closed"));
    assert!(run.env.kept().is_empty());

    // Kept, and the word after the write never comes: the phone is forgotten again.
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    assert!(!run.pairing.tick(run.started.pairing, run.at(5) + KEEP_WAIT));
    assert_eq!(*run.env.removed.lock().unwrap(), vec![kept.id]);
    assert!(run.env.kept().is_empty());
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "expired"})]);
}

#[test]
fn the_page_saying_no_after_the_write_forgets_the_phone_and_tells_it() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    assert_eq!(run.pairing.finish(run.started.pairing, false, run.at(6)), Err("refused"));
    assert_eq!(*run.env.removed.lock().unwrap(), vec![kept.id]);
    assert!(run.env.kept().is_empty());
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "refused"})]);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");
}

#[test]
fn a_cancel_or_the_switch_going_off_while_the_record_is_written_keeps_nothing() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let (pairing, generation) = (run.pairing.clone(), run.started.pairing);
    *run.env.during_add.lock().unwrap() = Some(Box::new(move || pairing.cancel(Some(generation))));
    assert_eq!(run.pairing.keep(run.started.pairing, run.at(5)), Err("refused"));
    assert!(run.env.kept().is_empty(), "the write that finished after the cancel was undone");
    assert_eq!(run.env.removed.lock().unwrap().len(), 1);

    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let env = run.env.clone();
    // The switch goes off just after the write took.
    *run.env.during_add.lock().unwrap() = Some(Box::new(move || env.on.store(false, Ordering::SeqCst)));
    assert_eq!(run.pairing.keep(run.started.pairing, run.at(5)), Err("refused"));
    assert!(run.env.kept().is_empty(), "kept by the write, forgotten again");
    assert_eq!(run.env.removed.lock().unwrap().len(), 1);
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "refused");
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "refused"})]);
}

#[test]
fn a_cancel_after_the_write_forgets_the_phone() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.pairing.cancel(Some(run.started.pairing));
    assert!(run.env.kept().is_empty());
    assert_eq!(told(&run.rx).last().unwrap()["reason"], "cancelled");
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "cancelled"})]);
}

#[test]
fn a_late_word_for_an_older_pairing_changes_nothing_in_the_newer_one() {
    let old = Run::new();
    let old_generation = old.started.pairing;
    old.pairing.cancel(Some(old_generation));
    let (sink, _rx) = page();
    let newer = old.pairing.start(None, sink, old.t0).unwrap();
    assert_ne!(newer.pairing, old_generation);
    assert_eq!(old.pairing.allow(old_generation, "0000", GrantLevel::default(), old.t0), Err("closed"));
    assert_eq!(old.pairing.keep(old_generation, old.t0), Err("closed"));
    assert_eq!(old.pairing.finish(old_generation, true, old.t0), Err("closed"));
    old.pairing.cancel(Some(old_generation));
    assert_eq!(old.pairing.open_generation(), Some(newer.pairing), "the older one's cancel leaves the newer one open");
    assert!(!old.pairing.tick(old_generation, old.t0 + Duration::from_secs(600)), "the older one's clock stops");
    assert_eq!(old.pairing.open_generation(), Some(newer.pairing));
}

#[test]
fn only_the_open_pairings_door_is_bound_and_a_stream_it_does_not_hold_is_ended() {
    let env = FakePair::new();
    let mut run = Run::with(env.clone());
    let none = |_| -> Arc<dyn PairWire> { Arc::new(FakeWire::default()) };
    assert_eq!(run.pairing.bind("11111111-2222-3333-4444-555555555555", none), None, "another device");
    assert_eq!(run.pairing.bind(&run.phone.door_id.to_lowercase(), none), None, "the door id is matched exactly");
    assert_eq!(run.pairing.on_frame(run.token + 100, b"x", run.at(1)), Out { frames: Vec::new(), close: true });
    // A second stream for the door replaces the first, which is closed.
    let (tx, closes) = mpsc::channel();
    *run.wire.closes.lock().unwrap() = Some(tx);
    let second = Arc::new(FakeWire::default());
    let s = second.clone();
    let token = run.pairing.bind(&run.phone.door_id, move |_| s).unwrap();
    closes.recv_timeout(WAIT).expect("the first stream is closed");
    assert!(run.pairing.on_frame(run.token, b"x", run.at(1)).close, "the first stream no longer reaches the pairing");
    run.token = token;
    run.wire = second;
    run.to_code();
    // With the switch off no stream is bound.
    env.on.store(false, Ordering::SeqCst);
    assert_eq!(run.pairing.bind(&run.phone.door_id, none), None);
}

#[test]
fn every_secret_the_pairing_held_is_gone_when_it_ends() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    run.pairing.cancel(Some(run.started.pairing));
    assert!(run.pairing.state.lock().unwrap().open.is_none(), "the open pairing, with its secret, grant and channel, is dropped");
    assert!(!*run.env.window.lock().unwrap());
    let shown = format!("{:?}", run.started);
    assert!(!shown.contains("pair="), "the link is never printed: {shown}");
}

#[test]
fn a_name_is_kept_as_the_page_cleans_it() {
    assert_eq!(clean_name("  Kim's\tiPhone\n"), "Kim's iPhone");
    assert_eq!(clean_name("a\u{2028}b\u{0085}c\u{00a0}\u{3000}d\u{feff}"), "a b c d");
    assert_eq!(clean_name("\u{0007}"), "");
    assert_eq!(clean_name(&"é".repeat(64)), "é".repeat(64));
    assert_eq!(clean_name(&"é".repeat(65)), "é".repeat(64), "one past the limit is cut to it");
    assert_eq!(clean_name(&format!("{} x", "a".repeat(63))), "a".repeat(63), "a cut that ends on a space drops it");
    assert!(crate::remote_keys::valid_device(&{
        let mut d = kept_phone(1, &[1; 16]);
        d.name = clean_name(" \u{2003}iPad \u{0000} mini ");
        d
    }));
}

/// The package's own bytes (`corePairing.test.ts` writes them from `@manut/remote-channel` with fixed throwaway keys): the
/// commitment, the transcript, both proofs, the digits, the grant record and the registration record are the same here.
#[test]
fn matches_the_bytes_the_package_makes() {
    let v: Value = serde_json::from_str(include_str!("../remote_pairing_vector.json")).unwrap();
    let hex = |k: &str| data_encoding::HEXLOWER.decode(v[k].as_str().unwrap().as_bytes()).unwrap();
    let host: [u8; 32] = crate::remote_door::bytes32(v["hostId"].as_str().unwrap()).unwrap();
    let door = uuid_to_bytes(v["doorId"].as_str().unwrap()).unwrap();
    let secret: [u8; 32] = hex("secret").try_into().unwrap();
    let token: [u8; 32] = hex("doorToken").try_into().unwrap();
    assert_eq!(
        encode_offer(&host, &door, &token, &secret, None).as_str(),
        v["link"].as_str().unwrap().split_once("#pair=").unwrap().1,
        "the code in the QR code"
    );
    assert_eq!(
        encode_offer(&host, &door, &token, &secret, Some("mac.tail1.ts.net")).as_str(),
        v["tailnetLink"].as_str().unwrap().split_once("#pair=").unwrap().1
    );
    assert_eq!(token_hash(&token), v["doorTokenHash"].as_str().unwrap());
    let (commit, key, proof, confirm, ecdh) = (hex("commit"), hex("key"), hex("proof"), hex("confirm"), hex("ecdh"));
    assert_eq!(commitment(&proof[2..2 + PUBLIC_KEY_BYTES]), commit[2..]);
    let th = transcript(&host, &door, &commit, &key, &proof[..PROOF_CORE_BYTES]);
    assert_eq!(data_encoding::HEXLOWER.encode(&th), v["th"].as_str().unwrap());
    let (keys, code) = pairing_keys(&secret, &ecdh, &th).unwrap();
    assert_eq!(std::str::from_utf8(&*code).unwrap(), v["checkCode"].as_str().unwrap());
    assert!(hmac::verify(&keys.phone_confirm, &th, &proof[PROOF_CORE_BYTES..]).is_ok());
    assert_eq!(hmac::sign(&keys.mac_confirm, &th).as_ref(), &confirm[2..]);
    let mut mac = Channel::mac(String::new(), keys);
    let device = uuid_to_bytes(v["deviceId"].as_str().unwrap()).unwrap();
    let (grant_token, k): ([u8; 32], [u8; 32]) = (hex("grantToken").try_into().unwrap(), hex("k").try_into().unwrap());
    assert_eq!(mac.seal(&encode_grant(&device, &grant_token, &k)).unwrap(), vec![hex("grantRecord")]);
    assert_eq!(mac.open(&hex("phoneRecord")).unwrap(), Some(v["phoneMessage"].as_str().unwrap().as_bytes().to_vec()));
    assert_eq!(uuid_from_bytes(&door), v["doorId"].as_str().unwrap());
}

#[test]
fn the_digits_or_the_last_word_with_the_switch_off_keep_nothing() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    let code = run.to_code();
    run.env.on.store(false, Ordering::SeqCst);
    assert_eq!(run.pairing.allow(run.started.pairing, &code, GrantLevel::default(), run.at(3)), Err("refused"));
    assert!(run.wire.take().is_empty(), "no grant went");
    assert_eq!(run.pairing.step(), None);

    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.env.on.store(false, Ordering::SeqCst);
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert_eq!(*run.env.removed.lock().unwrap(), vec![kept.id]);
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "refused"})]);
}

/// Every pairing command answers main's page only, checked in its own handler: from another window each is `off` before it
/// reaches the pairing, and from main the same call reaches it and gets its answer (no pairing is open here, so the digits,
/// the two words and a cancel find nothing). `remote_pairing_start` makes the same check first; from main it then meets the
/// switch, which is off in a test, and answers `off` too, so it is not told apart here.
#[test]
fn the_pairing_commands_answer_main_only() {
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::webview::InvokeRequest;
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![
            super::remote_pairing_allow,
            super::remote_pairing_keep,
            super::remote_pairing_finish,
            super::remote_pairing_cancel,
        ])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let other = tauri::WebviewWindowBuilder::new(&app, "other", Default::default()).build().unwrap();
    let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default()).build().unwrap();
    let call = |window: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str, body: Value| {
        tauri::test::get_ipc_response(window, InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.into(),
        })
    };
    let grant = json!({"level": "answer", "terminal": false, "manage": false});
    let calls = [
        ("remote_pairing_allow", json!({"pairing": u64::MAX, "code": "0000", "grant": grant}), Some("closed")),
        ("remote_pairing_keep", json!({"pairing": u64::MAX}), Some("closed")),
        ("remote_pairing_finish", json!({"pairing": u64::MAX, "yes": true}), Some("closed")),
        ("remote_pairing_cancel", json!({"pairing": u64::MAX}), None),
    ];
    for (cmd, body, from_main) in calls {
        assert_eq!(call(&other, cmd, body.clone()).unwrap_err(), json!("off"), "{cmd} from another window");
        match from_main {
            Some(word) => assert_eq!(call(&main, cmd, body).unwrap_err(), json!(word), "{cmd} from main"),
            None => assert!(call(&main, cmd, body).is_ok(), "{cmd} from main"),
        }
    }
}

#[test]
fn the_pages_wait_after_the_keychain_write_starts_when_the_write_is_back() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    // The keychain takes sixteen seconds to write, longer than the page's whole wait.
    let (env, back) = (run.env.clone(), run.at(5) + Duration::from_secs(16));
    *run.env.during_add.lock().unwrap() = Some(Box::new(move || *env.clock.lock().unwrap() = Some(back)));
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    assert!(run.pairing.tick(run.started.pairing, back + Duration::from_secs(1)), "the clock leaves the page its wait");
    run.pairing.finish(run.started.pairing, true, back + Duration::from_secs(1)).unwrap();
    assert_eq!(run.phone_heard(), vec![json!({"t": "paired"})]);
    assert!(run.env.removed.lock().unwrap().is_empty());
}

#[test]
fn a_phone_whose_stream_ended_before_the_finish_is_not_reported_paired_and_is_forgotten() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    // The phone left while the page read the record back.
    run.pairing.stream_closed(run.token);
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert_eq!(*run.env.removed.lock().unwrap(), vec![kept.id]);
    let events = told(&run.rx);
    assert_eq!(events.last().unwrap()["phase"], "failed", "the page is never told it paired: {events:?}");
    assert!(events.iter().all(|e| e["phase"] != "paired"));
}

#[test]
fn a_road_that_refuses_the_outcome_leaves_the_phone_forgotten_and_the_page_told_it_failed() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.wire.refuse.store(true, Ordering::SeqCst);
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert_eq!(*run.env.removed.lock().unwrap(), vec![kept.id]);
    assert!(told(&run.rx).iter().all(|e| e["phase"] != "paired"));
    assert_eq!(run.pairing.step(), None);
}

// --- Item 206k: a phone is pending from the keychain write until the last word ----------------------------------------

/// A pairing cut off between `keep` and `finish` (the app quits) leaves its phone pending, never paired, and the next
/// start of the app, or the next pairing, sweeps it.
#[test]
fn a_pairing_cut_off_before_its_last_word_leaves_no_phone_paired_and_the_next_start_sweeps_it() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    let (id, _k) = run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    // The app quits here: the pairing's state goes with the process, and only the keychain stays.
    let env = run.env.clone();
    drop(run);
    assert!(env.kept().is_empty(), "no phone is paired");
    assert_eq!(env.pending().iter().map(|d| d.id.clone()).collect::<Vec<_>>(), vec![id]);
    let next = Pairing::new(env.clone());
    next.sweep_stale().unwrap();
    assert!(env.pending().is_empty(), "the app's start sweeps it");
    assert!(env.kept().is_empty(), "and never pairs it");

    // The same, swept by the next pairing's start instead.
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    let env = run.env.clone();
    drop(run);
    let next = Pairing::new(env.clone());
    next.start(None, page().0, Instant::now()).unwrap();
    assert!(env.pending().is_empty() && env.kept().is_empty());
}

/// A sweep the keychain refuses leaves the phone pending (never paired) and refuses the new pairing; the next sweep that
/// works clears it.
#[test]
fn a_sweep_that_fails_leaves_the_phone_pending_and_refuses_the_new_pairing() {
    let env = FakePair::new();
    env.pending.lock().unwrap().devices.push(kept_phone(1, &[1; 16]));
    env.refuse_sweep.store(true, Ordering::SeqCst);
    let pairing = Pairing::new(env.clone());
    assert!(pairing.sweep_stale().is_err());
    assert_eq!(pairing.start(None, page().0, Instant::now()).unwrap_err(), "invalid");
    assert_eq!(env.pending().len(), 1, "still pending");
    assert!(env.kept().is_empty(), "never paired");
    assert!(!*env.window.lock().unwrap(), "no window opened");
    env.refuse_sweep.store(false, Ordering::SeqCst);
    assert!(pairing.start(None, page().0, Instant::now()).is_ok());
    assert!(env.pending().is_empty());
}

/// The sweep at the app's start spares the open pairing's own pending phone, which then pairs.
#[test]
fn a_sweep_spares_the_open_pairings_own_phone() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    let (id, _k) = run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.pairing.sweep_stale().unwrap();
    assert_eq!(run.env.pending().iter().map(|d| d.id.clone()).collect::<Vec<_>>(), vec![id.clone()]);
    run.pairing.finish(run.started.pairing, true, run.at(6)).unwrap();
    assert_eq!(run.env.kept().iter().map(|d| d.id.clone()).collect::<Vec<_>>(), vec![id]);
}

/// A pending item holding more than `MAX_PENDING` phones is damaged, and the sweep clears it whole, the open pairing's own
/// phone too, as the keychain's sweep does: that pairing then cannot finish, and pairs nothing.
#[test]
fn a_sweep_clears_a_damaged_pending_item_whole() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.env.pending.lock().unwrap().devices.push(kept_phone(2, &[2; 16]));
    run.pairing.sweep_stale().unwrap();
    assert!(run.env.pending().is_empty(), "a damaged item is cleared whole");
    assert!(run.pairing.finish(run.started.pairing, true, run.at(6)).is_err());
    assert!(run.env.kept().is_empty(), "never paired");
}

/// A move among the paired phones that the keychain refuses tells the phone nothing but a refusal, and pairs nothing.
#[test]
fn a_finish_whose_keychain_move_is_refused_pairs_nothing() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.env.refuse_promote.store(true, Ordering::SeqCst);
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert!(run.env.kept().is_empty() && run.env.pending().is_empty());
    assert_eq!(*run.env.removed.lock().unwrap(), vec![kept.id]);
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "refused"})]);
    assert!(told(&run.rx).iter().all(|e| e["phase"] != "paired"));
}

/// Rule 4: the switch going off, or a cancel, while the keychain moved the phone is read after the write, and the phone
/// is forgotten again and never told it paired.
#[test]
fn the_switch_or_a_cancel_during_the_finishs_write_is_read_after_it() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    let env = run.env.clone();
    *run.env.during_promote.lock().unwrap() = Some(Box::new(move || env.on.store(false, Ordering::SeqCst)));
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert!(run.env.kept().is_empty(), "paired by the write, forgotten after it");
    assert_eq!(run.phone_heard(), vec![json!({"t": "refused", "reason": "refused"})]);

    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    let (pairing, generation) = (run.pairing.clone(), run.started.pairing);
    *run.env.during_promote.lock().unwrap() = Some(Box::new(move || pairing.cancel(Some(generation))));
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("closed"));
    assert!(run.env.kept().is_empty() && run.env.pending().is_empty());
    assert!(run.phone_heard().iter().all(|m| m["t"] != "paired"));

    // An Unpair that lands just after the move is read before the phone is told: it is never told it paired.
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    let (env, gone) = (run.env.clone(), kept.id.clone());
    *run.env.during_promote.lock().unwrap() = Some(Box::new(move || {
        let mut doc = env.doc.lock().unwrap();
        *doc = crate::remote_keys::without_device(doc.clone(), &gone);
    }));
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert!(run.phone_heard().iter().all(|m| m["t"] != "paired"));

    // A phone that a removal took from the pending item before the move is not found, so nothing is paired.
    let mut run = Run::new();
    run.to_registered(&a, GrantLevel::default());
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    run.env.pending.lock().unwrap().devices.retain(|d| d.id != kept.id);
    assert_eq!(run.pairing.finish(run.started.pairing, true, run.at(6)), Err("refused"));
    assert!(run.env.kept().is_empty());
}

/// The clock never cuts the move among the paired phones short, and only the open pairing's kept phone, at its last word,
/// is the page's to read back.
#[test]
fn the_read_back_is_the_kept_phone_only_while_its_last_word_is_awaited() {
    let a = authenticator(0xc1, 0);
    let mut run = Run::new();
    assert_eq!(run.pairing.read_back_id(), None);
    run.to_registered(&a, GrantLevel::default());
    assert_eq!(run.pairing.read_back_id(), None, "nothing is kept yet");
    let (pairing, generation, seen) = (run.pairing.clone(), run.started.pairing, Arc::new(Mutex::new(None)));
    let (seen_in, late) = (seen.clone(), run.at(5) + KEEP_WAIT * 4);
    let kept = run.pairing.keep(run.started.pairing, run.at(5)).unwrap();
    *run.env.during_promote.lock().unwrap() = Some(Box::new(move || {
        *seen_in.lock().unwrap() = Some((pairing.read_back_id(), pairing.tick(generation, late)));
    }));
    run.pairing.finish(run.started.pairing, true, run.at(6)).unwrap();
    assert_eq!(*seen.lock().unwrap(), Some((None, true)), "no read-back while it is moved, and the clock waits for it");
    assert_eq!(run.env.kept()[0].id, kept.id);
}
