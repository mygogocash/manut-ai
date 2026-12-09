use super::*;
use crate::remote_channel::tests::{test_doc, TestPhone};
use crate::remote_pairing::tests::{page as pairing_page, registered, FakePair, PairPhone};
use crate::remote_pairing::GrantLevel;
use crate::remote_passkey::testing::{authenticator, Shape};
use crate::remote_sim_acts::tests::{road_acts, road_listing};
use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};
use std::net::TcpListener;
use std::sync::atomic::AtomicUsize;
use std::sync::mpsc;

const DEVICE: &str = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
const STRANGER: &str = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";
fn b64(bytes: &[u8]) -> String {
    data_encoding::BASE64.encode(bytes)
}

const HASH: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

fn key_pair() -> EcdsaKeyPair {
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
    EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng).unwrap()
}

fn public_of(key: &EcdsaKeyPair) -> HostPublicKey {
    let point = key.public_key().as_ref();
    HostPublicKey { x: b64url(&point[1..33]), y: b64url(&point[33..65]) }
}

fn sign_with(key: &EcdsaKeyPair, message: &str) -> String {
    b64url(key.sign(&SystemRandom::new(), message.as_bytes()).unwrap().as_ref())
}

/// How the test's relay key signs: as the record's key, as another key, or not at all.
#[derive(Clone, Copy, PartialEq)]
enum Signer {
    Right,
    Wrong,
    Refuses,
}

struct FakeEnv {
    on: AtomicBool,
    origin: Mutex<Option<String>>,
    key: EcdsaKeyPair,
    other: EcdsaKeyPair,
    signer: Mutex<Signer>,
    signed: AtomicUsize,
    sessions: Mutex<Sessions>,
    pair: Arc<FakePair>,
    pairing: Arc<Pairing>,
    acts: Arc<Acts>,
}

impl FakeEnv {
    fn new() -> Self {
        let mut sessions = Sessions::default();
        sessions.learn(&test_doc(&[(DEVICE, 1)]));
        sessions.begin(true);
        let pair = FakePair::new();
        FakeEnv {
            on: AtomicBool::new(true),
            origin: Mutex::new(Some("https://manut.xyz".into())),
            key: key_pair(),
            other: key_pair(),
            signer: Mutex::new(Signer::Right),
            signed: AtomicUsize::new(0),
            sessions: Mutex::new(sessions),
            pair: pair.clone(),
            pairing: Arc::new(Pairing::new(pair)),
            acts: road_acts(DEVICE),
        }
    }
}

impl Env for FakeEnv {
    fn switch_on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }
    fn origin(&self) -> Option<String> {
        self.origin.lock().unwrap().clone()
    }
    fn host(&self) -> Option<HostPublicKey> {
        Some(public_of(&self.key))
    }
    fn sign(&self, message: &str) -> Result<String, String> {
        self.signed.fetch_add(1, Ordering::SeqCst);
        match *self.signer.lock().unwrap() {
            Signer::Right => Ok(sign_with(&self.key, message)),
            Signer::Wrong => Ok(sign_with(&self.other, message)),
            Signer::Refuses => Err("off".into()),
        }
    }
    fn sessions(&self) -> &Mutex<Sessions> {
        &self.sessions
    }
    fn pairing(&self) -> Arc<Pairing> {
        self.pairing.clone()
    }
    fn acts(&self) -> Arc<Acts> {
        self.acts.clone()
    }
}

/// A page that keeps every event it is handed, and can be made unreachable, as a reloading page is.
#[derive(Clone, Default)]
struct Page {
    events: Arc<Mutex<Vec<Value>>>,
    gone: Arc<AtomicBool>,
}

impl Page {
    fn sink(&self) -> Sink {
        let (events, gone) = (self.events.clone(), self.gone.clone());
        Box::new(move |event| {
            if gone.load(Ordering::SeqCst) {
                return false;
            }
            events.lock().unwrap().push(event.clone());
            true
        })
    }

    fn take(&self) -> Vec<Value> {
        std::mem::take(&mut self.events.lock().unwrap())
    }
}

fn ready_text(devices: &[&str]) -> String {
    json!({"t": "ready", "v": 1, "devices": devices, "hooks": ["h_1"]}).to_string()
}

fn open_text(stream: u32, device: &str) -> String {
    json!({"t": "open", "v": 1, "stream": stream, "device": device}).to_string()
}

fn bin(stream: u32, payload: &[u8]) -> Vec<u8> {
    let mut b = stream.to_be_bytes().to_vec();
    b.extend_from_slice(payload);
    b
}

/// The relay's text messages and binary frames waiting in the link's outbox.
fn drain(link: &mut Link) -> (Vec<Value>, Vec<(u32, Vec<u8>)>) {
    let mut texts = Vec::new();
    let mut frames = Vec::new();
    for m in link.take_outbox() {
        match m {
            Message::Text(t) => texts.push(serde_json::from_str(t.as_str()).unwrap()),
            Message::Binary(b) => frames.push((u32::from_be_bytes([b[0], b[1], b[2], b[3]]), b[4..].to_vec())),
            _ => {}
        }
    }
    (texts, frames)
}

/// A link that is up, with a page attached.
fn up(env: &FakeEnv, mode: Mode) -> (Link, Page) {
    let mut link = Link::new(mode);
    let page = Page::default();
    link.attach(page.sink(), env.sessions());
    assert!(link.on_ready(&ready_text(&[]), env.sessions()));
    drain(&mut link);
    page.take();
    (link, page)
}

/// A kept phone's whole handshake on `stream`: the phone, its channel open on both sides, and the session's id.
fn handshake(link: &mut Link, env: &FakeEnv, stream: u32) -> (TestPhone, u64) {
    let mut phone = TestPhone::new(DEVICE, 1);
    link.on_text(&open_text(stream, DEVICE), env);
    link.on_binary(&bin(stream, &phone.hello()), env);
    let (_, frames) = drain(link);
    assert_eq!(frames.len(), 1, "the welcome");
    let finish = phone.finish(&frames[0].1).unwrap();
    link.on_binary(&bin(stream, &finish), env);
    let session = link.streams.session_of(stream).expect("open");
    (phone, session)
}

#[test]
fn only_the_relays_own_origins_are_kept_and_dialled() {
    let id = "B".repeat(43);
    for (origin, kept) in [
        ("https://manut.xyz", Some("https://manut.xyz")),
        ("https://manut.xyz/", Some("https://manut.xyz")),
        ("https://Dev.Manut.xyz", Some("https://dev.manut.xyz")),
        ("https://manut.xyz:443", Some("https://manut.xyz")),
        ("http://localhost:8787", Some("http://localhost:8787")),
        ("http://127.0.0.1:20601", Some("http://127.0.0.1:20601")),
        ("https://manut.xyz:8443", None),
        ("http://manut.xyz", None),
        ("https://evil.example", None),
        ("https://manut.xyz.evil.example", None),
        ("https://evilmanut.xyz", None),
        ("https://manut.xyz/app/", None),
        ("https://manut.xyz/?a=1", None),
        ("https://manut.xyz/#a", None),
        ("https://me@manut.xyz", None),
        ("http://192.168.1.2:8787", None),
        ("wss://manut.xyz", None),
        ("", None),
        ("not a url", None),
    ] {
        assert_eq!(normal_origin(origin).as_deref(), kept, "{origin}");
    }
    assert_eq!(relay_url("https://dev.manut.xyz", &id), Some(format!("wss://dev.manut.xyz/relay/v1/hosts/{id}/socket")));
    assert_eq!(relay_url("http://localhost:8787", &id), Some(format!("ws://localhost:8787/relay/v1/hosts/{id}/socket")));
    assert_eq!(relay_url("https://evil.example", &id), None);
    // A host id that is not 43 base64url characters names no socket.
    assert_eq!(relay_url("https://manut.xyz", &"B".repeat(44)), None);
    assert_eq!(relay_url("https://manut.xyz", "../x"), None);
}

#[test]
fn the_kept_origin_is_refused_outside_the_relays_and_a_new_one_says_it_changed() {
    forget_origin();
    assert_eq!(keep_origin("https://evil.example"), Err(word::INVALID));
    assert_eq!(kept_origin(), None);
    assert_eq!(keep_origin("https://manut.xyz/"), Ok(false));
    assert_eq!(keep_origin("https://manut.xyz"), Ok(false));
    assert_eq!(kept_origin().as_deref(), Some("https://manut.xyz"));
    assert_eq!(keep_origin("https://dev.manut.xyz"), Ok(true));
    // A refused origin leaves the kept one as it was.
    assert_eq!(keep_origin("http://manut.xyz"), Err(word::INVALID));
    assert_eq!(kept_origin().as_deref(), Some("https://dev.manut.xyz"));
    forget_origin();
    assert_eq!(kept_origin(), None);
}

#[test]
fn a_hello_is_sent_only_when_signed_by_the_relay_key_over_that_challenge() {
    let key = key_pair();
    let host = public_of(&key);
    let host_id = host.host_id().unwrap();
    let nonce = "N".repeat(43);
    let sig = sign_with(&key, &challenge_message(&host_id, &nonce));
    let hello: Value = serde_json::from_str(&signed_hello(&host, &nonce, &sig).unwrap()).unwrap();
    assert_eq!(hello["t"], "hello");
    assert_eq!(hello["sig"], sig.as_str());
    // The key the relay hashes to the host id: the uncompressed point.
    let point = from_b64url(hello["key"].as_str().unwrap()).unwrap();
    assert_eq!(point.len(), 65);
    assert_eq!(point[0], 4);
    // Another key's signature, a signature over another nonce, a cut one and none at all are refused.
    assert_eq!(signed_hello(&host, &nonce, &sign_with(&key_pair(), &challenge_message(&host_id, &nonce))), None);
    assert_eq!(signed_hello(&host, &nonce, &sign_with(&key, &challenge_message(&host_id, &"M".repeat(43)))), None);
    assert_eq!(signed_hello(&host, &nonce, &sig[..sig.len() - 2]), None);
    assert_eq!(signed_hello(&host, &nonce, ""), None);
    // The challenge itself is taken only in its one shape.
    assert_eq!(challenge_nonce(&json!({"t": "challenge", "v": 1, "nonce": nonce}).to_string()), Some(nonce.clone()));
    for bad in [json!({"t": "challenge", "v": 2, "nonce": nonce}), json!({"t": "ready", "v": 1, "nonce": nonce}), json!({"t": "challenge", "v": 1, "nonce": "short"})] {
        assert_eq!(challenge_nonce(&bad.to_string()), None);
    }
}

#[test]
fn a_kept_phones_session_is_answered_in_the_shell_and_the_page_sees_only_whole_messages() {
    let env = FakeEnv::new();
    let (mut link, page) = up(&env, Mode::Phones);
    let (mut phone, session) = handshake(&mut link, &env, 7);
    // The page heard nothing of the hello or the finish, only that the session is open, for which device, and its id.
    assert_eq!(page.take(), vec![json!({"t": "session", "stream": 7, "device": DEVICE, "session": session})]);
    // A message from the phone reaches the page whole, however many frames it took.
    let big = vec![b'x'; MAX_FRAME_BYTES * 2];
    for f in phone.seal(&big) {
        link.on_binary(&bin(7, &f), &env);
    }
    let events = page.take();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["t"], "message");
    assert_eq!(data_encoding::BASE64.decode(events[0]["message"].as_str().unwrap().as_bytes()).unwrap(), big);
    // The page's answer is sealed here and goes as frames on that stream.
    link.page_message(7, session, b"{\"t\":\"answer\"}", env.sessions()).unwrap();
    let (_, frames) = drain(&mut link);
    assert!(frames.iter().all(|(s, _)| *s == 7));
    let opened: Vec<_> = frames.iter().filter_map(|(_, f)| phone.open(f).unwrap()).collect();
    assert_eq!(opened, vec![b"{\"t\":\"answer\"}".to_vec()]);
    // Named for another session (an earlier one on the same stream number, say), or on a stream that is not open, nothing
    // is sent.
    assert_eq!(link.page_message(7, session + 1, b"x", env.sessions()), Err(word::CLOSED));
    assert_eq!(link.page_message(7, session - 1, b"x", env.sessions()), Err(word::CLOSED));
    assert_eq!(link.page_message(8, session, b"x", env.sessions()), Err(word::CLOSED));
    // The page held the session by its stream: the session itself is the relay's, which the page's commands refuse.
    assert_eq!(env.sessions.lock().unwrap().len(), 1);
    // A frame that does not open ends the session, and the page hears the stream close.
    link.on_binary(&bin(7, &[0x30; 40]), &env);
    assert_eq!(page.take(), vec![json!({"t": "close", "stream": 7, "reason": "closed"})]);
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
    let (texts, _) = drain(&mut link);
    assert_eq!(texts, vec![json!({"t": "close", "v": 1, "stream": 7})]);
}

/// A phone's simulator requests over the relay are the shell's (item 206i): the page hears nothing of them, and the phone
/// reads the shell's answer, sealed for its session and queued on the link's outbox once the act is done.
#[test]
fn a_phones_simulator_request_over_the_relay_is_answered_by_the_shell_and_never_reaches_the_page() {
    let env = Arc::new(FakeEnv::new());
    let link = Arc::new(Mutex::new(Link::new(Mode::Phones)));
    link.lock().unwrap().set_pairing(Arc::downgrade(&link), env.clone());
    let page = Page::default();
    {
        let mut l = link.lock().unwrap();
        l.attach(page.sink(), env.sessions());
        assert!(l.on_ready(&ready_text(&[]), env.sessions()));
        drain(&mut l);
    }
    let (mut phone, _session) = handshake(&mut link.lock().unwrap(), &env, 7);
    page.take();
    for f in phone.seal(br#"{"t":"sim_list","id":1}"#) {
        link.lock().unwrap().on_binary(&bin(7, &f), &*env);
    }
    // The answer comes from the act's own thread: waited for on the link's outbox, the signal it leaves.
    let until = Instant::now() + Duration::from_secs(5);
    let mut frames = Vec::new();
    while frames.is_empty() {
        assert!(Instant::now() < until, "the phone heard nothing");
        frames = drain(&mut link.lock().unwrap()).1;
        std::thread::yield_now();
    }
    let opened: Vec<Vec<u8>> = frames.iter().filter_map(|(s, f)| (*s == 7).then(|| phone.open(f).unwrap()).flatten()).collect();
    let answer: Value = serde_json::from_slice(&opened[0]).unwrap();
    assert_eq!(answer, json!({"t": "simulators", "id": 1, "simulators": road_listing()}));
    assert!(page.take().is_empty(), "the page heard nothing of it");
}

#[test]
fn a_hello_refused_by_the_switch_or_a_wrong_finish_ends_the_stream_without_telling_the_page() {
    let env = FakeEnv::new();
    let (mut link, page) = up(&env, Mode::Phones);
    // The switch off: the hello is refused in the shell, the stream closed.
    env.on.store(false, Ordering::SeqCst);
    let mut phone = TestPhone::new(DEVICE, 1);
    link.on_text(&open_text(3, DEVICE), &env);
    link.on_binary(&bin(3, &phone.hello()), &env);
    let (texts, frames) = drain(&mut link);
    assert!(frames.is_empty());
    assert_eq!(texts, vec![json!({"t": "close", "v": 1, "stream": 3})]);
    env.on.store(true, Ordering::SeqCst);
    // A finish that proves nothing ends the stream too.
    link.on_text(&open_text(4, DEVICE), &env);
    link.on_binary(&bin(4, &phone.hello()), &env);
    drain(&mut link);
    link.on_binary(&bin(4, &[0x22, 0x01, 0, 0]), &env);
    let (texts, _) = drain(&mut link);
    assert_eq!(texts, vec![json!({"t": "close", "v": 1, "stream": 4})]);
    assert!(page.take().is_empty());
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
}

/// Item 206h: a phone pairs over the relay, its every frame answered by the shell's pairing; the page that reads the link
/// hears nothing of it, and a stream for a device that is neither kept nor the pairing's door is closed at once.
#[test]
fn a_phone_pairs_over_the_relay_in_the_shell_and_the_page_sees_no_frame() {
    let env = Arc::new(FakeEnv::new());
    let link = Arc::new(Mutex::new(Link::new(Mode::Phones)));
    link.lock().unwrap().set_pairing(Arc::downgrade(&link), env.clone());
    let page = Page::default();
    {
        let mut l = link.lock().unwrap();
        l.attach(page.sink(), env.sessions());
        assert!(l.on_ready(&ready_text(&[]), env.sessions()));
        drain(&mut l);
    }
    page.take();
    // No pairing open: a device the record does not keep is no one's.
    link.lock().unwrap().on_text(&open_text(8, STRANGER), &*env);
    assert_eq!(drain(&mut link.lock().unwrap()).0, vec![json!({"t": "close", "v": 1, "stream": 8})]);
    let (sink, told) = pairing_page();
    let started = env.pairing.start(None, sink, Instant::now()).unwrap();
    let mut phone = PairPhone::scan(&started.link);
    link.lock().unwrap().on_text(&open_text(9, &phone.door_id), &*env);
    let send = |payload: &[u8]| -> Vec<Vec<u8>> {
        let mut l = link.lock().unwrap();
        l.on_binary(&bin(9, payload), &*env);
        drain(&mut l).1.into_iter().map(|(s, f)| {
            assert_eq!(s, 9);
            f
        }).collect()
    };
    let key = send(&phone.commit()).remove(0);
    let confirm = send(&phone.proof(&key)).remove(0);
    let code = phone.confirm(&confirm);
    env.pairing.allow(started.pairing, &code, GrantLevel::default(), Instant::now()).unwrap();
    let grant: Vec<Vec<u8>> = drain(&mut link.lock().unwrap()).1.into_iter().map(|(_, f)| f).collect();
    let (id, _token, k, challenge, _) = phone.read_grant(&grant);
    for f in phone.seal(&registered(&authenticator(0xc1, 0), &challenge, "Phone", &Shape::default())) {
        assert!(send(&f).is_empty());
    }
    assert_eq!(told.try_iter().last().unwrap()["phase"], "registered");
    assert_eq!(env.pairing.keep(started.pairing, Instant::now()).unwrap().id, id);
    env.pairing.finish(started.pairing, true, Instant::now()).unwrap();
    let (texts, frames) = drain(&mut link.lock().unwrap());
    assert_eq!(serde_json::from_slice::<Value>(&phone.read(&frames[0].1)).unwrap(), json!({"t": "paired"}));
    assert_eq!(texts, vec![json!({"t": "close", "v": 1, "stream": 9})], "the stream ends once the phone is told");
    assert_eq!(env.pair.kept()[0].k, data_encoding::HEXLOWER.encode(&k));
    assert!(page.take().is_empty(), "the page heard nothing of the pairing");
    // The page can neither send a whole message on the pairing's stream nor close it: it was never handed it.
    link.lock().unwrap().on_text(&open_text(10, &phone.door_id), &*env);
    assert_eq!(link.lock().unwrap().page_message(10, 0, b"x", env.sessions()), Err(word::CLOSED));
}

#[test]
fn the_webhook_link_serves_no_phone() {
    let env = FakeEnv::new();
    let (mut hooks, page) = up(&env, Mode::Hooks);
    hooks.on_text(&open_text(5, DEVICE), &env);
    hooks.on_text(&open_text(6, STRANGER), &env);
    assert_eq!(drain(&mut hooks).0, vec![json!({"t": "close", "v": 1, "stream": 5}), json!({"t": "close", "v": 1, "stream": 6})]);
    assert!(page.take().is_empty());
    // Nor does it let a phone in or push to one, whatever the page asks.
    assert_eq!(hooks.page_send(json!({"t": "device", "v": 1, "id": DEVICE, "tokenHash": HASH})), Err(word::OFF));
    assert_eq!(hooks.page_send(json!({"t": "push", "v": 1, "kind": "decision", "devices": [DEVICE]})), Err(word::OFF));
    assert_eq!(hooks.page_send(json!({"t": "unhook", "v": 1, "id": "h".repeat(43)})), Ok(true));
}

#[test]
fn the_streams_past_their_limit_are_closed_at_once() {
    let env = FakeEnv::new();
    let (mut link, page) = up(&env, Mode::Phones);
    // A kept phone's streams, waiting for their hellos: the page is told of none of them.
    for stream in 0..STREAMS_MAX as u32 {
        link.on_text(&open_text(stream, DEVICE), &env);
    }
    assert!(page.take().is_empty());
    assert!(drain(&mut link).0.is_empty(), "none was closed");
    link.on_text(&open_text(STREAMS_MAX as u32, DEVICE), &env);
    assert!(page.take().is_empty());
    assert_eq!(drain(&mut link).0, vec![json!({"t": "close", "v": 1, "stream": STREAMS_MAX})]);
}

#[test]
fn a_session_outlives_the_page_reloading_and_the_next_page_is_handed_it_with_what_waited() {
    let env = FakeEnv::new();
    let (mut link, page) = up(&env, Mode::Phones);
    let (mut phone, session) = handshake(&mut link, &env, 7);
    link.on_text(&open_text(9, STRANGER), &env);
    page.take();
    // The page begins loading another: what arrives now waits.
    link.detach();
    for f in phone.seal(b"while reloading") {
        link.on_binary(&bin(7, &f), &env);
    }
    link.on_text(&json!({"t": "delivery", "v": 1, "hook": "h_1"}).to_string(), &env);
    // A page that cannot be reached is detached too, and nothing is lost.
    let next = Page::default();
    let attached = link.attach(next.sink(), env.sessions());
    assert_eq!(attached.state, "ready");
    assert_eq!(attached.sessions, vec![json!({"stream": 7, "device": DEVICE, "session": session})]);
    // The socket is still ready, so its `ready` comes first, then what waited.
    assert_eq!(attached.queued.len(), 3);
    assert_eq!(attached.queued[0], json!({"t": "ready", "hooks": ["h_1"]}));
    assert_eq!(attached.queued[1]["message"], b64(b"while reloading"));
    assert_eq!(attached.queued[2], json!({"t": "relay", "message": {"t": "delivery", "v": 1, "hook": "h_1"}}));
    // The pairing door's stream belonged to the page that went, so it ends; the phone's session does not.
    assert_eq!(drain(&mut link).0, vec![json!({"t": "close", "v": 1, "stream": 9})]);
    link.page_message(7, session, b"after", env.sessions()).unwrap();
    let opened: Vec<_> = drain(&mut link).1.iter().filter_map(|(_, f)| phone.open(f).unwrap()).collect();
    assert_eq!(opened, vec![b"after".to_vec()]);
    // A page whose channel fails is let go, and the next event waits rather than being lost.
    next.gone.store(true, Ordering::SeqCst);
    for f in phone.seal(b"lost?") {
        link.on_binary(&bin(7, &f), &env);
    }
    let third = Page::default();
    assert_eq!(link.attach(third.sink(), env.sessions()).queued[1]["message"], b64(b"lost?"), "after the socket's ready");
}

#[test]
fn the_reload_queue_holds_its_limit_and_one_past_ends_that_phones_stream() {
    let env = FakeEnv::new();
    let (mut link, _page) = up(&env, Mode::Phones);
    let (mut phone, _) = handshake(&mut link, &env, 7);
    link.detach();
    for _ in 0..PAGE_QUEUE_MAX {
        link.on_text(&json!({"t": "unreadable", "v": 1, "ids": []}).to_string(), &env);
    }
    drain(&mut link);
    // One past the limit: the phone's message cannot wait, so its stream ends and it redials.
    for f in phone.seal(b"one past") {
        link.on_binary(&bin(7, &f), &env);
    }
    assert_eq!(drain(&mut link).0, vec![json!({"t": "close", "v": 1, "stream": 7})]);
    let next = Page::default();
    let attached = link.attach(next.sink(), env.sessions());
    // The socket's `ready` is handed beside the queue, not counted in it.
    assert_eq!(attached.queued.len(), PAGE_QUEUE_MAX + 1);
    assert_eq!(attached.queued[0]["t"], "ready");
    assert!(attached.sessions.is_empty());
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
}

#[test]
fn the_reload_queue_holds_its_byte_limit() {
    let env = FakeEnv::new();
    let (mut link, _page) = up(&env, Mode::Phones);
    let (mut phone, _) = handshake(&mut link, &env, 7);
    link.detach();
    // Messages of 1 MiB fill the queue's bytes after a few; the one that does not fit ends the stream.
    let mib = vec![b'y'; 1024 * 1024];
    let fit = PAGE_QUEUE_BYTES / (mib.len().div_ceil(3) * 4 + 64);
    for _ in 0..fit {
        for f in phone.seal(&mib) {
            link.on_binary(&bin(7, &f), &env);
        }
    }
    assert!(drain(&mut link).0.is_empty(), "every one fits");
    for f in phone.seal(&mib) {
        link.on_binary(&bin(7, &f), &env);
    }
    assert_eq!(drain(&mut link).0, vec![json!({"t": "close", "v": 1, "stream": 7})]);
}

#[test]
fn the_pages_messages_are_taken_in_their_shapes_and_said_again_at_every_ready() {
    let env = FakeEnv::new();
    let mut link = Link::new(Mode::Phones);
    let page = Page::default();
    link.attach(page.sink(), env.sessions());
    // Before `ready` nothing goes, but what the relay must hear is kept.
    assert_eq!(link.page_send(json!({"t": "device", "v": 1, "id": DEVICE, "tokenHash": HASH})), Ok(false));
    assert_eq!(link.page_send(json!({"t": "webpush", "v": 1, "id": DEVICE, "endpoint": "https://push.example/x"})), Ok(false));
    assert_eq!(link.page_send(json!({"t": "status", "v": 1, "state": "available", "at": 5})), Ok(false));
    assert_eq!(link.page_send(json!({"t": "push", "v": 1, "kind": "decision", "devices": [DEVICE]})), Ok(false));
    // Shapes that are not the Mac's own messages are refused.
    for bad in [
        json!({"t": "device", "v": 1, "id": "lower-case", "tokenHash": HASH}),
        json!({"t": "device", "v": 1, "id": DEVICE, "tokenHash": "short"}),
        json!({"t": "device", "v": 2, "id": DEVICE, "tokenHash": HASH}),
        json!({"t": "status", "v": 1, "state": "dancing", "at": 5}),
        json!({"t": "hello", "v": 1}),
        json!({"t": "open", "v": 1, "stream": 1}),
        json!(["device"]),
    ] {
        assert_eq!(link.page_send(bad.clone()), Err(word::INVALID), "{bad}");
    }
    // One byte past the limit is refused.
    let filler = "s".repeat(PAGE_MESSAGE_MAX);
    assert_eq!(link.page_send(json!({"t": "hook", "v": 1, "id": "h_1", "secret": filler})), Err(word::TOO_LARGE));
    // At `ready`: the device, its push address and the presence go again, and a device the relay lists that the Mac no
    // longer wants is revoked.
    assert!(link.on_ready(&ready_text(&[STRANGER]), env.sessions()));
    let (texts, _) = drain(&mut link);
    assert_eq!(
        texts,
        vec![
            json!({"t": "device", "v": 1, "id": DEVICE, "tokenHash": HASH}),
            json!({"t": "revoke", "v": 1, "id": STRANGER}),
            json!({"t": "webpush", "v": 1, "id": DEVICE, "endpoint": "https://push.example/x"}),
            json!({"t": "status", "v": 1, "state": "available", "at": 5}),
        ]
    );
    assert_eq!(page.take(), vec![json!({"t": "state", "state": "ready"}), json!({"t": "ready", "hooks": ["h_1"]})]);
    // A revoke forgets the device with its push address, so the next `ready` says neither.
    assert_eq!(link.page_send(json!({"t": "revoke", "v": 1, "id": DEVICE})), Ok(true));
    // The relay forgetting a push address is handed to the page and not said again.
    link.on_text(&json!({"t": "webpush", "v": 1, "id": DEVICE, "endpoint": null}).to_string(), &env);
    assert_eq!(page.take(), vec![json!({"t": "relay", "message": {"t": "webpush", "v": 1, "id": DEVICE, "endpoint": null}})]);
    drain(&mut link);
    link.socket_down("closed", env.sessions());
    assert!(link.on_ready(&ready_text(&[]), env.sessions()));
    assert_eq!(drain(&mut link).0, vec![json!({"t": "status", "v": 1, "state": "available", "at": 5})]);
}

#[test]
fn a_message_past_the_outbox_is_refused_and_ends_its_stream() {
    let env = FakeEnv::new();
    let (mut link, _page) = up(&env, Mode::Phones);
    let (_, session) = handshake(&mut link, &env, 7);
    let whole = vec![0u8; MAX_MESSAGE_BYTES];
    // Two whole messages fit while the relay is slow to read them; the third does not.
    link.page_message(7, session, &whole, env.sessions()).unwrap();
    link.page_message(7, session, &whole, env.sessions()).unwrap();
    assert_eq!(link.page_message(7, session, &whole, env.sessions()), Err(word::BUSY));
    assert_eq!(link.page_message(7, session, b"x", env.sessions()), Err(word::CLOSED));
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
}

/// A reply the shell itself sent (a simulator act's answer) that the road refuses ends its stream, and the page, which holds
/// a channel and a server session for it, is told; a send the page made is not (CodeRabbit on #926).
#[test]
fn a_shell_reply_past_the_outbox_tells_the_page_its_stream_closed_but_a_page_send_does_not() {
    let env = FakeEnv::new();
    let (mut link, page) = up(&env, Mode::Phones);
    let (_, session) = handshake(&mut link, &env, 7);
    let (_, other) = handshake(&mut link, &env, 9);
    page.take();
    let whole = vec![0u8; MAX_MESSAGE_BYTES];
    link.page_message(7, session, &whole, env.sessions()).unwrap();
    link.page_message(7, session, &whole, env.sessions()).unwrap();
    assert_eq!(link.reply_message(7, session, &whole, env.sessions()), Err(word::BUSY));
    assert_eq!(page.take(), vec![json!({"t": "close", "stream": 7, "reason": "closed"})]);
    // The same refusal of a page's own send is told to the page by its answer alone.
    assert_eq!(link.page_message(9, other, &whole, env.sessions()), Err(word::BUSY));
    assert!(page.take().is_empty(), "the page's own send needs no second notice");
}

#[test]
fn the_socket_going_down_ends_every_session_and_the_page_hears_each_stream_close() {
    let env = FakeEnv::new();
    let (mut link, page) = up(&env, Mode::Phones);
    let _ = handshake(&mut link, &env, 7);
    let _ = handshake(&mut link, &env, 9);
    page.take();
    link.socket_down("closed", env.sessions());
    let mut events = page.take();
    events.sort_by_key(|e| e["stream"].as_u64());
    assert_eq!(events, vec![json!({"t": "close", "stream": 7, "reason": "closed"}), json!({"t": "close", "stream": 9, "reason": "closed"})]);
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
    // Stopped, nothing more reaches any page.
    link.stop(env.sessions());
    link.on_text(&json!({"t": "delivery", "v": 1}).to_string(), &env);
    assert!(page.take().is_empty());
}

#[test]
fn a_link_is_not_started_with_the_switch_off_or_no_origin_kept() {
    let env = Arc::new(FakeEnv::new());
    env.on.store(false, Ordering::SeqCst);
    assert_eq!(start_with(Mode::Phones, Vec::new(), Page::default().sink(), env.clone()).err(), Some(word::OFF));
    env.on.store(true, Ordering::SeqCst);
    *env.origin.lock().unwrap() = None;
    assert_eq!(start_with(Mode::Phones, Vec::new(), Page::default().sink(), env.clone()).err(), Some(word::INVALID));
    *env.origin.lock().unwrap() = Some("https://evil.example".into());
    assert_eq!(start_with(Mode::Phones, Vec::new(), Page::default().sink(), env).err(), Some(word::INVALID));
}

// --- Against a real socket -------------------------------------------------------------------------------------------

/// A relay on this computer for one socket: it sends its challenge, checks the hello against `key`'s public half as
/// apps/api/src/relay.ts does, and then runs `then` on the socket. It reports whatever hello it was sent, or none, and
/// whether it held.
fn relay(key: HostPublicKey, then: impl FnOnce(&mut WebSocket<TcpStream>) + Send + 'static) -> (String, mpsc::Receiver<(Option<Value>, bool)>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let (tcp, _) = listener.accept().unwrap();
        tcp.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        let mut ws = tungstenite::accept(tcp).unwrap();
        let nonce = "Q".repeat(43);
        ws.send(Message::Text(json!({"t": "challenge", "v": 1, "nonce": nonce}).to_string().into())).unwrap();
        let hello = match ws.read() {
            Ok(Message::Text(t)) => serde_json::from_str::<Value>(t.as_str()).ok(),
            _ => None,
        };
        let good = hello.as_ref().is_some_and(|h| {
            let point = from_b64url(h["key"].as_str().unwrap_or("")).unwrap_or_default();
            let sig = from_b64url(h["sig"].as_str().unwrap_or("")).unwrap_or_default();
            let id = key.host_id().unwrap();
            point.as_slice() == key.point().unwrap().as_slice()
                && ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, &point[..])
                    .verify(challenge_message(&id, &nonce).as_bytes(), &sig)
                    .is_ok()
        });
        tx.send((hello.clone(), good)).unwrap();
        if good {
            ws.send(Message::Text(ready_text(&[]).into())).unwrap();
            then(&mut ws);
        }
    });
    (origin, rx)
}

#[test]
fn over_a_real_socket_the_hello_is_signed_and_a_phone_is_answered_in_the_shell() {
    let env = Arc::new(FakeEnv::new());
    let (done_tx, done_rx) = mpsc::channel::<Vec<u8>>();
    let (origin, hello) = relay(public_of(&env.key), move |ws| {
        let mut phone = TestPhone::new(DEVICE, 1);
        ws.send(Message::Text(open_text(11, DEVICE).into())).unwrap();
        ws.send(Message::Binary(bin(11, &phone.hello()).into())).unwrap();
        // The Mac's welcome, within the test's wait: a socket that fails or closes first ends this relay, and the test
        // hears of it as no answer, rather than leave this thread reading a dead socket.
        let deadline = Instant::now() + Duration::from_secs(20);
        let welcome = loop {
            match ws.read() {
                Ok(Message::Binary(b)) => break b[4..].to_vec(),
                Ok(_) if Instant::now() < deadline => {}
                _ => return,
            }
        };
        ws.send(Message::Binary(bin(11, &phone.finish(&welcome).unwrap()).into())).unwrap();
        for f in phone.seal(b"from the phone") {
            ws.send(Message::Binary(bin(11, &f).into())).unwrap();
        }
        // The Mac's answer, sealed in the shell; then the socket stays up until the Mac closes it.
        loop {
            match ws.read() {
                Ok(Message::Binary(b)) => {
                    if let Ok(Some(m)) = phone.open(&b[4..]) {
                        done_tx.send(m).unwrap();
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
    });
    *env.origin.lock().unwrap() = Some(origin);
    let link = Arc::new(Mutex::new(Link::new(Mode::Phones)));
    let page = Page::default();
    // The page signals the phone's message as it is handed it, so the test waits on that signal.
    let (heard_tx, heard_rx) = mpsc::channel::<()>();
    let sink = page.sink();
    let heard_tx = Mutex::new(heard_tx);
    link.lock().unwrap().attach(Box::new(move |event| {
        let taken = sink(event);
        if event["t"] == "message" {
            let _ = heard_tx.lock().unwrap().send(());
        }
        taken
    }), env.sessions());
    let stop = Arc::new(AtomicBool::new(false));
    let (l, e, s) = (link.clone(), env.clone(), stop.clone());
    let socket = std::thread::spawn(move || dial_once(&l, &*e, &s));
    assert!(hello.recv_timeout(Duration::from_secs(20)).unwrap().1, "the relay took a hello signed by the relay key");
    // Wait for the phone's message to reach the page, then answer it.
    heard_rx.recv_timeout(Duration::from_secs(20)).expect("the page was handed the phone's message");
    let events = page.take();
    assert!(!events.iter().any(|e| e["t"] == "frame" || e["t"] == "open"), "the page saw no frame of the session");
    let message = events.iter().find(|e| e["t"] == "message").unwrap();
    assert_eq!(message["message"], b64(b"from the phone"));
    let session = events.iter().find(|e| e["t"] == "session").unwrap()["session"].as_u64().unwrap();
    link.lock().unwrap().page_message(11, session, b"from the Mac", env.sessions()).unwrap();
    assert_eq!(done_rx.recv_timeout(Duration::from_secs(20)).unwrap(), b"from the Mac");
    stop.store(true, Ordering::SeqCst);
    assert_eq!(socket.join().unwrap(), Ended::Stopped);
    assert_eq!(env.sessions.lock().unwrap().len(), 0, "the stop ended the session");
}

#[test]
fn over_a_real_socket_an_unsigned_or_wrongly_signed_hello_is_never_sent() {
    for signer in [Signer::Wrong, Signer::Refuses] {
        let env = Arc::new(FakeEnv::new());
        *env.signer.lock().unwrap() = signer;
        let (origin, hello) = relay(public_of(&env.key), |_| {});
        *env.origin.lock().unwrap() = Some(origin);
        let link = Mutex::new(Link::new(Mode::Phones));
        let ended = dial_once(&link, &*env, &AtomicBool::new(false));
        assert_eq!(ended, Ended::Dropped { ready: false });
        assert_eq!(env.signed.load(Ordering::SeqCst), 1, "the challenge was put to the signer");
        // The relay saw the socket close with no hello at all, not a hello it refused.
        assert_eq!(hello.recv_timeout(Duration::from_secs(20)).unwrap(), (None, false));
    }
}

#[test]
fn over_a_real_socket_a_switched_off_relay_waits_long_and_another_copy_waits_longest() {
    // The upgrade answered 503, which the shell can read.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    std::thread::spawn(move || {
        let (mut tcp, _) = listener.accept().unwrap();
        let mut buf = [0u8; 4096];
        let _ = tcp.read(&mut buf);
        let _ = tcp.write_all(b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 14\r\n\r\nrelay_disabled");
    });
    let env = FakeEnv::new();
    *env.origin.lock().unwrap() = Some(origin);
    assert_eq!(dial_once(&Mutex::new(Link::new(Mode::Phones)), &env, &AtomicBool::new(false)), Ended::Off);
    // Closed with 4409 after `ready`.
    let env = FakeEnv::new();
    let (origin, _hello) = relay(public_of(&env.key), |ws| {
        let _ = ws.close(Some(tungstenite::protocol::CloseFrame { code: 4409.into(), reason: "replaced".into() }));
        let _ = ws.flush();
        let _ = ws.read();
    });
    *env.origin.lock().unwrap() = Some(origin);
    assert_eq!(dial_once(&Mutex::new(Link::new(Mode::Phones)), &env, &AtomicBool::new(false)), Ended::Replaced);
    // The switch off or no origin kept: no dial at all.
    let env = FakeEnv::new();
    env.on.store(false, Ordering::SeqCst);
    assert_eq!(dial_once(&Mutex::new(Link::new(Mode::Phones)), &env, &AtomicBool::new(false)), Ended::Stopped);
    assert_eq!(env.signed.load(Ordering::SeqCst), 0);
}

#[test]
fn a_ready_from_a_socket_that_dropped_while_no_page_was_attached_is_never_handed_to_the_next_page() {
    let env = FakeEnv::new();
    let mut link = Link::new(Mode::Phones);
    // The page is reloading: the socket comes up and drops before the next one attaches.
    assert!(link.on_ready(&ready_text(&[]), env.sessions()));
    link.socket_down("closed", env.sessions());
    link.set_state(LinkState::Waiting);
    let page = Page::default();
    let attached = link.attach(page.sink(), env.sessions());
    assert_eq!(attached.state, "waiting");
    assert!(attached.queued.iter().all(|e| e["t"] != "ready"), "a ready of a socket that is gone: {:?}", attached.queued);
}

#[test]
fn a_page_that_reloads_after_the_ready_is_handed_the_sockets_webhook_addresses_again() {
    let env = FakeEnv::new();
    let (mut link, first) = up(&env, Mode::Phones);
    // The first page took the live `ready` (in `up`); it reloads, and nothing arrives meanwhile.
    link.detach();
    first.gone.store(true, Ordering::SeqCst);
    let second = Page::default();
    let attached = link.attach(second.sink(), env.sessions());
    assert_eq!(attached.state, "ready");
    assert_eq!(attached.queued, vec![json!({"t": "ready", "hooks": ["h_1"]})]);
    // A page that attaches again before the socket drops is handed it again too, and none once the socket is gone.
    link.socket_down("closed", env.sessions());
    link.dialling();
    let third = Page::default();
    assert!(link.attach(third.sink(), env.sessions()).queued.is_empty());
}

#[test]
fn a_control_message_the_relay_could_not_read_is_refused_alone_and_never_closes_the_socket() {
    let env = FakeEnv::new();
    let (mut link, _page) = up(&env, Mode::Phones);
    let id = "A".repeat(43);
    let ask = "B".repeat(22);
    for good in [
        json!({"t": "hook", "v": 1, "id": id, "kind": "github", "secret": "s".repeat(16)}),
        json!({"t": "hook", "v": 1, "id": id, "kind": "stripe", "secret": "s".repeat(256), "ask": ask}),
        json!({"t": "unhook", "v": 1, "id": id}),
        json!({"t": "confirm", "v": 1, "id": id, "ask": ask}),
        json!({"t": "revert", "v": 1, "id": id, "ask": ask}),
        json!({"t": "taken", "v": 1, "hook": id, "id": "d".repeat(128)}),
        json!({"t": "push", "v": 1, "kind": "decision", "devices": [DEVICE]}),
        json!({"t": "push", "v": 1, "kind": "finished"}),
        json!({"t": "activity", "v": 1, "needsYou": 999, "working": 0}),
    ] {
        assert_eq!(link.page_send(good.clone()), Ok(true), "{good}");
    }
    drain(&mut link);
    for bad in [
        json!({"t": "hook", "v": 1}),
        json!({"t": "hook", "v": 1, "id": id, "kind": "gitlab", "secret": "s".repeat(16)}),
        json!({"t": "hook", "v": 1, "id": id, "kind": "github", "secret": "s".repeat(15)}),
        json!({"t": "hook", "v": 1, "id": id, "kind": "github", "secret": "s".repeat(257)}),
        json!({"t": "hook", "v": 1, "id": id, "kind": "github", "secret": "has space here!!"}),
        json!({"t": "hook", "v": 1, "id": id, "kind": "github", "secret": "s".repeat(16), "ask": null}),
        json!({"t": "unhook", "v": 1, "id": "A".repeat(42)}),
        json!({"t": "confirm", "v": 1, "id": id}),
        json!({"t": "revert", "v": 1, "id": id, "ask": "B".repeat(23)}),
        json!({"t": "taken", "v": 1, "hook": id, "id": "d".repeat(129)}),
        json!({"t": "taken", "v": 1, "hook": id}),
        json!({"t": "push", "v": 1, "kind": "news"}),
        json!({"t": "push", "v": 1, "kind": "decision", "devices": vec![DEVICE; 9]}),
        json!({"t": "push", "v": 1, "kind": "decision", "devices": "all"}),
        json!({"t": "activity", "v": 1, "needsYou": 1000, "working": 0}),
        json!({"t": "activity", "v": 1, "needsYou": -1, "working": 0}),
        json!({"t": "activity", "v": 1, "working": 0}),
    ] {
        assert_eq!(link.page_send(bad.clone()), Err(word::INVALID), "{bad}");
    }
    assert!(drain(&mut link).0.is_empty(), "nothing malformed reached the relay");
}

#[test]
fn a_dial_tries_the_next_address_when_the_first_takes_no_connection() {
    // The live listener is bound first and kept, so the port let go of below cannot be handed to it. A port nothing listens
    // on: bound, then let go, so a connection to it is refused at once.
    let live = TcpListener::bind("127.0.0.1:0").unwrap();
    let gone = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let tcp = connect_any(&[gone, live.local_addr().unwrap()], Duration::from_secs(5)).expect("the second address answers");
    assert_eq!(tcp.peer_addr().unwrap(), live.local_addr().unwrap());
    assert!(connect_any(&[gone], Duration::from_secs(5)).is_none());
    assert!(connect_any(&[], Duration::from_secs(5)).is_none());
}

// --- Item 206k: a fresh link wants the page's saved devices from its first `ready` ---------------------------------------

fn start_device(id: &str) -> StartDevice {
    StartDevice { id: id.into(), token_hash: HASH.into() }
}

/// A link made anew with the page's saved phones revokes none of them at its first `ready`, though the page's own
/// `device` messages have not reached it yet; a phone the relay lists that the page no longer holds is still revoked.
#[test]
fn a_fresh_link_revokes_no_saved_phone_and_still_revokes_one_the_page_no_longer_holds() {
    let env = FakeEnv::new();
    let mut link = Link::new(Mode::Phones);
    link.seed(vec![start_device(DEVICE)]);
    link.attach(Page::default().sink(), env.sessions());
    assert!(link.on_ready(&ready_text(&[DEVICE, STRANGER]), env.sessions()));
    assert_eq!(
        drain(&mut link).0,
        vec![json!({"t": "device", "v": 1, "id": DEVICE, "tokenHash": HASH}), json!({"t": "revoke", "v": 1, "id": STRANGER})],
        "the saved phone is said again, never revoked; the one the page no longer holds is revoked"
    );

    // Saved when the page started, removed (Unpair) before the relay's `ready`: revoked at it.
    let mut link = Link::new(Mode::Phones);
    link.seed(vec![start_device(DEVICE)]);
    link.attach(Page::default().sink(), env.sessions());
    assert_eq!(link.page_send(json!({"t": "revoke", "v": 1, "id": DEVICE})), Ok(false));
    assert!(link.on_ready(&ready_text(&[DEVICE]), env.sessions()));
    assert_eq!(drain(&mut link).0, vec![json!({"t": "revoke", "v": 1, "id": DEVICE})]);

    // With no list (the webhook-only mode's), every listed device is revoked, as before.
    let mut link = Link::new(Mode::Hooks);
    link.seed(Vec::new());
    link.attach(Page::default().sink(), env.sessions());
    assert!(link.on_ready(&ready_text(&[DEVICE]), env.sessions()));
    assert_eq!(drain(&mut link).0, vec![json!({"t": "revoke", "v": 1, "id": DEVICE})]);
}

/// The start's list is checked whole before anything starts: up to `START_DEVICES_MAX` and not one past it, each id and
/// hash in the relay's form, unknown fields refused, and none at all in the webhook-only mode.
#[test]
fn a_starts_device_list_is_checked_whole_and_refused_one_past_its_limit() {
    let ids: Vec<String> = (0..=START_DEVICES_MAX).map(|n| format!("{n:08X}-0000-4000-8000-000000000000")).collect();
    let list = |n: usize| ids[..n].iter().map(|id| start_device(id)).collect::<Vec<_>>();
    assert_eq!(checked_devices(Mode::Phones, &list(START_DEVICES_MAX)), Ok(()));
    assert_eq!(checked_devices(Mode::Phones, &list(START_DEVICES_MAX + 1)), Err(word::INVALID));
    assert_eq!(checked_devices(Mode::Phones, &[]), Ok(()));
    assert_eq!(checked_devices(Mode::Hooks, &[]), Ok(()), "an explicitly empty list is the webhook-only mode's");
    assert_eq!(checked_devices(Mode::Hooks, &list(1)), Err(word::INVALID), "the webhook-only mode lets no phone in");
    for bad in [
        StartDevice { id: DEVICE.to_lowercase(), token_hash: HASH.into() },
        StartDevice { id: DEVICE.into(), token_hash: "short".into() },
        StartDevice { id: DEVICE.into(), token_hash: format!("{}=", &HASH[..42]) },
    ] {
        assert_eq!(checked_devices(Mode::Phones, std::slice::from_ref(&bad)), Err(word::INVALID), "{bad:?}");
    }
    assert!(serde_json::from_value::<StartDevice>(json!({"id": DEVICE, "tokenHash": HASH, "k": "00"})).is_err());
    assert_eq!(serde_json::from_value::<StartDevice>(json!({"id": DEVICE, "tokenHash": HASH})).unwrap(), start_device(DEVICE));
    // A start that names a bad list is refused before any link is made.
    let env = Arc::new(FakeEnv::new());
    assert_eq!(start_with(Mode::Hooks, list(1), Page::default().sink(), env.clone()).err(), Some(word::INVALID));
    assert_eq!(start_with(Mode::Phones, list(START_DEVICES_MAX + 1), Page::default().sink(), env).err(), Some(word::INVALID));
}
