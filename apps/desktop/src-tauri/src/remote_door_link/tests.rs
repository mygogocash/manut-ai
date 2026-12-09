//! The doors' streams ending in the shell (item 206g), over real sockets: a tailnet door on 127.0.0.1 and a local door on a
//! loopback stand-in, each with the hub as its events, and a phone that says the door's hello, then the channel's
//! handshake, then sealed records, through `remote_channel.rs`'s own phone side.

use super::*;
use crate::remote_channel::tests::{test_doc, TestPhone};
use crate::remote_pairing::tests::{page as pairing_page, registered, FakePair, PairPhone};
use crate::remote_pairing::GrantLevel;
use crate::remote_passkey::testing::{authenticator, Shape};
use crate::remote_door::{local_hello, DeviceEntry, Door, Hellos};
use crate::remote_sim_acts::tests::{road_acts, road_grace, road_listing, road_views};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::Duration;
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

const HOST: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ORIGIN: &str = "https://dev.manut.xyz";
/// A phone the record keeps (K = 1 repeated, `test_doc`).
const DEVICE: &str = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
/// A device the door lets in that the record does not keep: a phone in the middle of pairing.
const NEWCOMER: &str = "11111111-2222-3333-4444-555555555555";
/// How long a test waits for a signal before it fails.
const WAIT: Duration = Duration::from_secs(5);

struct FakeEnv {
    on: AtomicBool,
    sessions: Mutex<Sessions>,
    pair: Arc<FakePair>,
    pairing: Arc<Pairing>,
    acts: Arc<Acts>,
    /// Main's page as this test counts it, standing in for the app's (`page_now`), which other tests share.
    page: AtomicU64,
    /// Run once, the next time the switch is read: what a test does at that very moment.
    at_read: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

impl FakeEnv {
    fn new() -> Arc<Self> {
        let mut sessions = Sessions::default();
        sessions.learn(&test_doc(&[(DEVICE, 1)]));
        sessions.begin(true);
        let pair = FakePair::new();
        let pairing = Arc::new(Pairing::new(pair.clone()));
        Arc::new(FakeEnv { on: AtomicBool::new(true), sessions: Mutex::new(sessions), pair, pairing, acts: road_acts(DEVICE), page: AtomicU64::new(0), at_read: Mutex::new(None) })
    }
}

impl Env for FakeEnv {
    fn switch_on(&self) -> bool {
        let on = self.on.load(Ordering::SeqCst);
        let at_read = self.at_read.lock().unwrap().take();
        if let Some(at_read) = at_read {
            at_read();
        }
        on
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
    fn page(&self) -> u64 {
        self.page.load(Ordering::SeqCst)
    }
}

/// A page whose events arrive on a channel, so a test waits on the signal itself; it can be made unreachable, as a
/// reloading page is.
struct Page {
    rx: mpsc::Receiver<Value>,
    tx: mpsc::Sender<Value>,
    gone: Arc<AtomicBool>,
}

impl Page {
    fn new() -> Self {
        let (tx, rx) = mpsc::channel();
        Page { rx, tx, gone: Arc::new(AtomicBool::new(false)) }
    }

    fn sink(&self) -> Sink {
        let (tx, gone) = (self.tx.clone(), self.gone.clone());
        Box::new(move |event| !gone.load(Ordering::SeqCst) && tx.send(event.clone()).is_ok())
    }

    fn next(&self) -> Value {
        self.rx.recv_timeout(WAIT).expect("the page heard nothing")
    }

    /// Nothing more within a short while: for what must never reach the page.
    fn quiet(&self) -> bool {
        self.rx.recv_timeout(Duration::from_millis(300)).is_err()
    }
}

fn token(n: u8) -> ([u8; 32], String, [u8; 32], String) {
    let t = [n; 32];
    let hash: [u8; 32] = Sha256::digest(t).into();
    (t, data_encoding::BASE64URL_NOPAD.encode(&t), hash, data_encoding::BASE64URL_NOPAD.encode(&hash))
}

fn entries() -> Vec<DeviceEntry> {
    vec![DeviceEntry { id: DEVICE.into(), token_hash: token(1).3 }, DeviceEntry { id: NEWCOMER.into(), token_hash: token(2).3 }]
}

fn unb64(value: &Value) -> Vec<u8> {
    data_encoding::BASE64.decode(value.as_str().unwrap().as_bytes()).unwrap()
}

/// A tailnet door with the hub as its events, and a page attached.
fn tailnet(env: &Arc<FakeEnv>) -> (Door, Arc<Hub>, Page) {
    let hub = Hub::new(env.clone());
    let page = Page::new();
    hub.attach(page.sink());
    let door = Door::start(SocketAddr::from(([127, 0, 0, 1], 0)), HOST, ORIGIN, hub.clone()).unwrap().with_hub(hub.clone());
    door.set_devices(&entries());
    (door, hub, page)
}

/// A local door on a loopback stand-in with the hub as its events, and a page attached.
fn local(env: &Arc<FakeEnv>) -> (Door, Arc<Hub>, Page) {
    let hub = Hub::new(env.clone());
    let page = Page::new();
    hub.attach(page.sink());
    let door = Door::stand_in_for(hub.clone(), Duration::from_secs(5), Duration::from_secs(60), Hellos::default()).with_hub(hub.clone());
    door.set_devices(&entries());
    (door, hub, page)
}

type Client = WebSocket<TcpStream>;

/// A phone through the door's front: the tailnet's hello carries the token, the local road's a proof made with its hash.
fn dial(door: &Door, device: &str, n: u8, local_road: bool) -> Client {
    dial_with(door, device, [n; 32], local_road)
}

/// A device through the door's front with the door token `raw`.
fn dial_with(door: &Door, device: &str, raw: [u8; 32], local_road: bool) -> Client {
    let mut req = format!("ws://{}/relay/v1/hosts/{HOST}/phone", door.addr()).into_client_request().unwrap();
    if !local_road {
        req.headers_mut().insert("Origin", ORIGIN.parse().unwrap());
    }
    let tcp = TcpStream::connect(door.addr()).unwrap();
    tcp.set_read_timeout(Some(WAIT)).unwrap();
    let (mut ws, _) = tungstenite::client(req, tcp).unwrap();
    let token = data_encoding::BASE64URL_NOPAD.encode(&raw);
    let hash: [u8; 32] = Sha256::digest(raw).into();
    let hello = if local_road {
        local_hello(HOST, device, &hash, crate::remote_door::now_secs(), &crate::remote_door::random32().unwrap())
    } else {
        json!({"t": "hello", "v": 1, "device": device, "token": token}).to_string()
    };
    ws.send(Message::Text(hello.into())).unwrap();
    match ws.read().unwrap() {
        Message::Text(t) => assert_eq!(serde_json::from_str::<Value>(t.as_str()).unwrap()["t"], "ready"),
        other => panic!("not ready: {other:?}"),
    }
    ws
}

fn binary(ws: &mut Client) -> Vec<u8> {
    loop {
        match ws.read().expect("the phone heard nothing") {
            Message::Binary(b) => return b.to_vec(),
            Message::Text(t) if t.as_str() == "pong" => {}
            other => panic!("not a frame: {other:?}"),
        }
    }
}

/// Whether the phone's socket was closed by the Mac within the wait: a close frame or the connection ending. A read that
/// only timed out (the socket is still up, and silent) is not a close, so a test of a close cannot pass on silence.
fn closed(ws: &mut Client) -> bool {
    loop {
        match ws.read() {
            Ok(Message::Close(_)) => return true,
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => return false,
            Err(_) => return true,
            Ok(Message::Binary(_)) => return false,
            Ok(_) => {}
        }
    }
}

/// A kept phone's whole handshake: the phone, the stream and the session's id as the page was handed them.
fn handshake(ws: &mut Client, page: &Page) -> (TestPhone, u32, u64) {
    let mut phone = TestPhone::new(DEVICE, 1);
    ws.send(Message::Binary(phone.hello().into())).unwrap();
    let welcome = binary(ws);
    ws.send(Message::Binary(phone.finish(&welcome).unwrap().into())).unwrap();
    let session = page.next();
    assert_eq!(session["t"], "session", "the page is handed the open session, and nothing of the handshake: {session}");
    assert_eq!(session["device"], DEVICE);
    (phone, session["stream"].as_u64().unwrap() as u32, session["session"].as_u64().unwrap())
}

fn a_kept_phones_session_is_answered_in_the_shell(local_road: bool) {
    let env = FakeEnv::new();
    let (door, hub, page) = if local_road { local(&env) } else { tailnet(&env) };
    let mut ws = dial(&door, DEVICE, 1, local_road);
    let (mut phone, stream, session) = handshake(&mut ws, &page);
    // The phone's message reaches the page whole and opened, never as a frame.
    for f in phone.seal(b"{\"t\":\"status\"}") {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    let message = page.next();
    assert_eq!(message["t"], "message");
    assert_eq!(unb64(&message["message"]), b"{\"t\":\"status\"}");
    // The page's answer is sealed in the shell for exactly that session.
    hub.page_message(stream, session, b"{\"t\":\"ok\"}").unwrap();
    assert_eq!(phone.open(&binary(&mut ws)).unwrap().as_deref(), Some(&b"{\"t\":\"ok\"}"[..]));
    // A message named for another session on that stream is refused, and sends nothing.
    assert_eq!(hub.page_message(stream, session + 1, b"x"), Err("closed"));
    assert!(page.quiet(), "nothing else reached the page");
    assert!(env.sessions.lock().unwrap().is_shells(session), "the session is the shell's, which the page's commands cannot name");
}

#[test]
fn over_the_tailnet_door_a_kept_phones_session_is_answered_in_the_shell_and_the_page_sees_only_whole_messages() {
    a_kept_phones_session_is_answered_in_the_shell(false);
}

#[test]
fn over_the_local_door_a_kept_desktops_session_is_answered_in_the_shell_and_the_page_sees_only_whole_messages() {
    a_kept_phones_session_is_answered_in_the_shell(true);
}

/// A phone's simulator requests are the shell's (item 206i): the page is told nothing of them, and the phone reads the
/// shell's answer, sealed for its session, whether it is answered later (a listing) or at once (a name that stays on the
/// Mac). Every other message still reaches the page.
fn a_phones_simulator_requests_are_answered_by_the_shell(local_road: bool) {
    let env = FakeEnv::new();
    let (door, _hub, page) = if local_road { local(&env) } else { tailnet(&env) };
    let mut ws = dial(&door, DEVICE, 1, local_road);
    let (mut phone, _stream, _session) = handshake(&mut ws, &page);
    for f in phone.seal(br#"{"t":"sim_list","id":1}"#) {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    let answer: Value = serde_json::from_slice(&phone.open(&binary(&mut ws)).unwrap().unwrap()).unwrap();
    assert_eq!(answer, json!({"t": "simulators", "id": 1, "simulators": road_listing()}));
    for f in phone.seal(br#"{"t":"sim_erase","id":2,"simulator":"android:Pixel_8_API_35"}"#) {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    let answer: Value = serde_json::from_slice(&phone.open(&binary(&mut ws)).unwrap().unwrap()).unwrap();
    assert_eq!(answer, json!({"t": "refused", "id": 2, "request": "sim_erase", "reason": "stays_on_mac"}));
    assert!(page.quiet(), "the page heard nothing of either");
    for f in phone.seal(br#"{"t":"status","id":3}"#) {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    assert_eq!(unb64(&page.next()["message"]), br#"{"t":"status","id":3}"#);
}

#[test]
fn over_the_tailnet_door_a_phones_simulator_requests_are_answered_by_the_shell_and_never_reach_the_page() {
    a_phones_simulator_requests_are_answered_by_the_shell(false);
}

#[test]
fn over_the_local_door_a_phones_simulator_requests_are_answered_by_the_shell_and_never_reach_the_page() {
    a_phones_simulator_requests_are_answered_by_the_shell(true);
}

/// A phone's view of a simulator is the shell's (item 206j): the opening and its frame reach the phone alone, the page hears
/// nothing of either, and the phone leaving ends the view.
fn a_phones_simulator_view_is_the_shells_and_ends_with_its_stream(local_road: bool) {
    let env = FakeEnv::new();
    let (door, _hub, page) = if local_road { local(&env) } else { tailnet(&env) };
    let mut ws = dial(&door, DEVICE, 1, local_road);
    let (mut phone, stream, _session) = handshake(&mut ws, &page);
    road_grace(&env.acts, DEVICE, stream);
    // `road_listing()` lists the iPhone as on.
    for f in phone.seal(br#"{"t":"view_open","id":1,"simulator":"ios:0A1B2C3D-0000-4000-8000-00000000ABCD"}"#) {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    let opened: Value = serde_json::from_slice(&phone.open(&binary(&mut ws)).unwrap().unwrap()).unwrap();
    assert_eq!(opened["t"], "done", "{opened}");
    let view = opened["view"].as_str().unwrap().to_owned();
    let poll = json!({"t": "view_input", "id": 2, "view": view, "action": {"kind": "picture", "frame": null, "offset": 0}}).to_string();
    for f in phone.seal(poll.as_bytes()) {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    let frame: Value = serde_json::from_slice(&phone.open(&binary(&mut ws)).unwrap().unwrap()).unwrap();
    assert!(frame["picture"]["data"].is_string(), "{frame}");
    assert!(page.quiet(), "the page heard nothing of the view or its frame");
    assert_eq!(road_views(&env.acts), 1);
    // The stream table ends the session's views before it tells the page the stream closed, so by the time the page hears
    // it the view is gone, without waiting for the sweep's next look.
    drop(ws);
    assert_eq!(page.next()["t"], "close");
    assert_eq!(road_views(&env.acts), 0);
}

#[test]
fn over_the_tailnet_door_a_phones_simulator_view_is_the_shells_and_ends_with_its_stream() {
    a_phones_simulator_view_is_the_shells_and_ends_with_its_stream(false);
}

#[test]
fn over_the_local_door_a_phones_simulator_view_is_the_shells_and_ends_with_its_stream() {
    a_phones_simulator_view_is_the_shells_and_ends_with_its_stream(true);
}

fn a_session_outlives_the_page_reloading(local_road: bool) {
    let env = FakeEnv::new();
    let (door, hub, first) = if local_road { local(&env) } else { tailnet(&env) };
    let mut ws = dial(&door, DEVICE, 1, local_road);
    let (mut phone, stream, session) = handshake(&mut ws, &first);
    // Main's page begins loading another: what the phone sends meanwhile waits in the shell.
    hub.detach();
    first.gone.store(true, Ordering::SeqCst);
    for f in phone.seal(b"while reloading") {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    // The phone's frame crosses a socket and a thread: the next page attaches once the hub holds it, which the test waits
    // for on the hub's own record.
    wait_until(|| hub.queued() == 1);
    // The next page attaches to the same door: it is handed the session and what waited.
    let second = Page::new();
    let attached = hub.attach(second.sink());
    assert_eq!(attached.sessions, vec![json!({"stream": stream, "device": DEVICE, "session": session})]);
    assert_eq!(attached.queued.len(), 1);
    assert_eq!(unb64(&attached.queued[0]["message"]), b"while reloading");
    // No new handshake: the second page answers on the same session, and the phone reads it.
    hub.page_message(stream, session, b"after").unwrap();
    assert_eq!(phone.open(&binary(&mut ws)).unwrap().as_deref(), Some(&b"after"[..]));
}

/// Waits for `ready` to hold, failing the test after `WAIT`.
fn wait_until(ready: impl Fn() -> bool) {
    let until = std::time::Instant::now() + WAIT;
    while !ready() {
        assert!(std::time::Instant::now() < until, "waited too long");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn over_the_tailnet_door_a_session_outlives_the_page_reloading_with_no_new_handshake() {
    a_session_outlives_the_page_reloading(false);
}

#[test]
fn over_the_local_door_a_session_outlives_the_page_reloading_with_no_new_handshake() {
    a_session_outlives_the_page_reloading(true);
}

/// Item 206h: a phone pairs through the door, its every frame answered by the shell's pairing, and the page that reads the
/// door hears nothing of it: no open, no frame, no close.
fn a_phone_pairs_through_the_door_and_the_page_sees_no_frame(local_road: bool) {
    let env = FakeEnv::new();
    let (door, _hub, page) = if local_road { local(&env) } else { tailnet(&env) };
    let (sink, told) = pairing_page();
    let started = env.pairing.start(None, sink, std::time::Instant::now()).unwrap();
    let mut phone = PairPhone::scan(&started.link);
    let mut devices = entries();
    devices.push(DeviceEntry { id: phone.door_id.clone(), token_hash: started.token_hash.clone() });
    door.set_devices(&devices);
    let mut ws = dial_with(&door, &phone.door_id, phone.token, local_road);
    ws.send(Message::Binary(phone.commit().into())).unwrap();
    let proof = phone.proof(&binary(&mut ws));
    ws.send(Message::Binary(proof.into())).unwrap();
    let code = phone.confirm(&binary(&mut ws));
    env.pairing.allow(started.pairing, &code, GrantLevel::default(), std::time::Instant::now()).unwrap();
    let grant = vec![binary(&mut ws), binary(&mut ws)];
    let (id, _token, k, challenge, _) = phone.read_grant(&grant);
    let a = authenticator(0xc1, 0);
    for f in phone.seal(&registered(&a, &challenge, "Phone", &Shape::default())) {
        ws.send(Message::Binary(f.into())).unwrap();
    }
    // The passkey crosses a socket and a thread: the test waits for the pairing's own word to the page.
    let registered = std::iter::from_fn(|| told.recv_timeout(WAIT).ok()).find(|e| e["phase"] == "registered");
    assert!(registered.is_some(), "the passkey checked out");
    let kept = env.pairing.keep(started.pairing, std::time::Instant::now()).unwrap();
    env.pairing.finish(started.pairing, true, std::time::Instant::now()).unwrap();
    let paired: Value = serde_json::from_slice(&phone.read(&binary(&mut ws))).unwrap();
    assert_eq!(paired, json!({"t": "paired"}));
    assert!(closed(&mut ws), "the pairing's stream ends once the phone is told");
    assert_eq!(kept.id, id);
    let record = env.pair.kept();
    assert_eq!(record[0].k, data_encoding::HEXLOWER.encode(&k));
    assert!(page.quiet(), "the door's page heard nothing of the pairing");
}

#[test]
fn over_the_tailnet_door_a_phone_pairs_in_the_shell_and_the_page_sees_no_frame() {
    a_phone_pairs_through_the_door_and_the_page_sees_no_frame(false);
}

#[test]
fn over_the_local_door_a_desktop_pairs_in_the_shell_and_the_page_sees_no_frame() {
    a_phone_pairs_through_the_door_and_the_page_sees_no_frame(true);
}

#[test]
fn a_stream_for_a_device_neither_kept_nor_pairing_is_closed_at_once_and_the_page_never_hears_of_it() {
    let env = FakeEnv::new();
    let (door, hub, page) = tailnet(&env);
    // No pairing open: the newcomer the door lets in is no one's.
    let mut ws = dial(&door, NEWCOMER, 2, false);
    assert!(closed(&mut ws));
    assert!(page.quiet());
    // A pairing open for another door changes nothing for it.
    let started = env.pairing.start(None, pairing_page().0, std::time::Instant::now()).unwrap();
    assert_ne!(PairPhone::scan(&started.link).door_id, NEWCOMER);
    let mut again = dial(&door, NEWCOMER, 2, false);
    assert!(closed(&mut again));
    assert!(page.quiet());
    assert!(!hub.page_close(0), "a number the page was not handed is left alone");
}

#[test]
fn a_hello_with_the_switch_off_ends_the_stream_and_the_page_never_hears_of_it() {
    let env = FakeEnv::new();
    let (door, _hub, page) = tailnet(&env);
    let mut ws = dial(&door, DEVICE, 1, false);
    // The switch goes off after the stream opened: the hello is read against it at that moment.
    env.on.store(false, Ordering::SeqCst);
    ws.send(Message::Binary(TestPhone::new(DEVICE, 1).hello().into())).unwrap();
    assert!(closed(&mut ws), "refused, the phone's stream ends");
    assert!(page.quiet());
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
}

#[test]
fn a_stream_opened_while_the_switch_is_off_or_no_server_serves_phones_is_closed_at_once() {
    for webhook_only in [false, true] {
        let env = FakeEnv::new();
        if webhook_only {
            env.sessions.lock().unwrap().begin(false);
        } else {
            env.on.store(false, Ordering::SeqCst);
        }
        let (door, _hub, page) = tailnet(&env);
        let mut ws = dial(&door, NEWCOMER, 2, false);
        assert!(closed(&mut ws), "even a pairing stream is closed when no phone is served");
        assert!(page.quiet());
    }
}

#[test]
fn a_wrong_finish_ends_the_stream_without_telling_the_page() {
    let env = FakeEnv::new();
    let (door, _hub, page) = tailnet(&env);
    let mut ws = dial(&door, DEVICE, 1, false);
    ws.send(Message::Binary(TestPhone::new(DEVICE, 1).hello().into())).unwrap();
    binary(&mut ws);
    ws.send(Message::Binary(vec![0x22, 0x01].into_iter().chain([0u8; 32]).collect::<Vec<u8>>().into())).unwrap();
    assert!(closed(&mut ws));
    assert!(page.quiet());
    assert_eq!(env.sessions.lock().unwrap().len(), 0);
}

#[test]
fn the_switch_going_off_ends_every_stream_and_the_door_stopping_ends_every_session() {
    let env = FakeEnv::new();
    let (door, hub, page) = tailnet(&env);
    let mut ws = dial(&door, DEVICE, 1, false);
    let (_phone, stream, _session) = handshake(&mut ws, &page);
    hub.end_all();
    assert_eq!(page.next(), json!({"t": "close", "stream": stream, "reason": "closed"}));
    assert!(closed(&mut ws));
    assert_eq!(env.sessions.lock().unwrap().len(), 0);

    let mut again = dial(&door, DEVICE, 1, false);
    let (_phone, _stream, session) = handshake(&mut again, &page);
    door.stop();
    assert!(!env.sessions.lock().unwrap().is_shells(session), "the door's stop ends its sessions at once");
    assert!(closed(&mut again));
}

#[test]
fn a_door_that_is_gone_takes_nothing_from_its_hub() {
    let env = FakeEnv::new();
    let (door, hub, page) = tailnet(&env);
    let mut ws = dial(&door, DEVICE, 1, false);
    let (_phone, stream, session) = handshake(&mut ws, &page);
    drop(door);
    assert!(closed(&mut ws));
    // The hub was stopped with its door: nothing is handed on, and nothing panics.
    assert!(hub.page_message(stream, session, b"late").is_err());
}

#[test]
fn a_replaced_socket_ends_the_old_session_and_the_new_one_is_answered() {
    let env = FakeEnv::new();
    let (door, _hub, page) = tailnet(&env);
    let mut old = dial(&door, DEVICE, 1, false);
    let (_phone, old_stream, old_session) = handshake(&mut old, &page);
    // The same device again: the door replaces the older socket, holding its own table while it tells the hub. The hub
    // must not call back into the door there, or this would hang.
    let mut new = dial(&door, DEVICE, 1, false);
    assert_eq!(page.next(), json!({"t": "close", "stream": old_stream, "reason": "replaced"}));
    assert!(!env.sessions.lock().unwrap().is_shells(old_session));
    let (_phone, new_stream, _) = handshake(&mut new, &page);
    assert_ne!(new_stream, old_stream);
}

/// Every page command of both doors answers main's page only, checked in its own handler (the ACL is not what refuses
/// here: the same calls from main reach the handler and get its answer).
#[test]
fn the_door_commands_answer_main_only() {
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::webview::InvokeRequest;
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::remote_door::door_devices,
            crate::remote_door::door_status,
            crate::remote_door::door_close,
            crate::local_door::local_door_devices,
            crate::local_door::local_door_status,
            crate::local_door::local_door_close,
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
    let calls = [
        ("door_devices", json!({"devices": []})),
        ("door_status", json!({"state": "available"})),
        ("door_close", json!({"stream": 1})),
        ("local_door_devices", json!({"devices": []})),
        ("local_door_status", json!({"state": "available"})),
        ("local_door_close", json!({"stream": 1})),
    ];
    for (cmd, body) in calls {
        assert_eq!(call(&other, cmd, body.clone()).unwrap_err(), json!("off"), "{cmd} from another window");
        // From main the handler runs: with no door, each says nothing was there.
        assert!(call(&main, cmd, body).is_ok(), "{cmd} from main");
    }
}

/// A door's stand-in that records what the hub hands it: it can refuse every frame, as a door does once its phone has left,
/// or hold the next frame until the test lets it go, as a door's send can be overtaken by another thread's.
#[derive(Default)]
struct FakeOut {
    refuse: AtomicBool,
    sent: Mutex<Vec<(u32, Vec<u8>)>>,
    closed: Mutex<Vec<u32>>,
    /// Told when the next frame arrives, which then waits for the second.
    hold: Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>>,
}

impl DoorOut for FakeOut {
    fn send(&self, stream: u32, payload: Vec<u8>) -> bool {
        let hold = self.hold.lock().unwrap().take();
        if let Some((held, release)) = hold {
            held.send(()).unwrap();
            release.recv_timeout(WAIT).expect("the test never let the frame go");
        }
        if self.refuse.load(Ordering::SeqCst) {
            return false;
        }
        self.sent.lock().unwrap().push((stream, payload));
        true
    }

    fn close(&self, stream: u32) -> bool {
        self.closed.lock().unwrap().push(stream);
        true
    }
}

/// The stream number the stand-in's phone is on.
const STREAM: u32 = 7;

/// A hub over the stand-in, with a page attached.
fn stand_in(env: &Arc<FakeEnv>) -> (Arc<Hub>, Arc<FakeOut>, Page) {
    let hub = Hub::new(env.clone());
    let out = Arc::new(FakeOut::default());
    hub.set_out(out.clone());
    let page = Page::new();
    hub.attach(page.sink());
    (hub, out, page)
}

/// A kept phone's handshake through the hub's own events: the phone and the session's id.
fn stand_in_handshake(hub: &Arc<Hub>, out: &FakeOut, page: &Page) -> (TestPhone, u64) {
    hub.open(STREAM, DEVICE);
    let mut phone = TestPhone::new(DEVICE, 1);
    hub.frame(STREAM, &phone.hello());
    let welcome = out.sent.lock().unwrap().pop().expect("the shell answered the hello").1;
    hub.frame(STREAM, &phone.finish(&welcome).unwrap());
    let session = page.next();
    assert_eq!(session["t"], "session");
    (phone, session["session"].as_u64().unwrap())
}

#[test]
fn a_message_the_door_refuses_is_refused_to_the_page_and_its_session_ends() {
    let env = FakeEnv::new();
    let (hub, out, page) = stand_in(&env);
    let (_phone, session) = stand_in_handshake(&hub, &out, &page);
    // The phone left after the hub found its session and before the door took the frames.
    out.refuse.store(true, Ordering::SeqCst);
    assert_eq!(hub.page_message(STREAM, session, b"lost"), Err("closed"), "the door took nothing, so the page is not told it did");
    assert!(!env.sessions.lock().unwrap().is_shells(session), "the session ends, since its record counter was spent");
    assert_eq!(*out.closed.lock().unwrap(), vec![STREAM]);
    assert!(page.quiet(), "the page was handed the refusal itself, and hears no second close");
    assert_eq!(hub.page_message(STREAM, session, b"again"), Err("closed"));
}

#[test]
fn two_messages_on_one_session_reach_the_door_in_the_order_they_were_sealed() {
    let env = FakeEnv::new();
    let (hub, out, page) = stand_in(&env);
    let (mut phone, session) = stand_in_handshake(&hub, &out, &page);
    let (held_tx, held_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    *out.hold.lock().unwrap() = Some((held_tx, release_rx));
    // An old page's last reply is sealed, and its send is held on its way to the door.
    let first = {
        let hub = hub.clone();
        std::thread::spawn(move || hub.page_message(STREAM, session, b"first"))
    };
    held_rx.recv_timeout(WAIT).expect("the first message reached the door");
    // The next page's first reply comes meanwhile. It must wait for the first: it is given a short while to pass it.
    let (done_tx, done_rx) = mpsc::channel();
    let second = {
        let hub = hub.clone();
        std::thread::spawn(move || {
            let sent = hub.page_message(STREAM, session, b"second");
            let _ = done_tx.send(());
            sent
        })
    };
    let passed = done_rx.recv_timeout(Duration::from_millis(300)).is_ok();
    release_tx.send(()).unwrap();
    assert_eq!(first.join().unwrap(), Ok(()));
    assert_eq!(second.join().unwrap(), Ok(()));
    assert!(!passed, "the second message reached the door while the first was still on its way");
    // The phone opens the records in the order the door sends them, and reads both.
    let sent: Vec<Vec<u8>> = out.sent.lock().unwrap().iter().map(|(_, f)| f.clone()).collect();
    let opened: Vec<Vec<u8>> = sent.iter().map(|f| phone.open(f).expect("each record opens in order").unwrap()).collect();
    assert_eq!(opened, vec![b"first".to_vec(), b"second".to_vec()]);
}

#[test]
fn a_switch_off_that_falls_between_the_admission_and_the_insert_still_ends_the_stream() {
    let env = FakeEnv::new();
    let (hub, out, _page) = stand_in(&env);
    // The switch goes off, and its sweep runs, at the moment the opening stream reads the switch as on.
    let (swept_tx, swept_rx) = mpsc::channel();
    let sweep = {
        let (env, hub) = (env.clone(), hub.clone());
        move || {
            let switch_off = std::thread::spawn(move || {
                env.on.store(false, Ordering::SeqCst);
                hub.end_all();
                let _ = swept_tx.send(());
            });
            // The sweep may not run before the stream is in the table: it is given a short while.
            let _ = swept_rx.recv_timeout(Duration::from_millis(300));
            drop(switch_off);
        }
    };
    *env.at_read.lock().unwrap() = Some(Box::new(sweep));
    hub.open(STREAM, DEVICE);
    wait_until(|| !hub.streams.lock().unwrap().has_streams() && out.closed.lock().unwrap().contains(&STREAM));
}

#[test]
fn a_door_command_from_a_page_that_has_gone_takes_nothing_and_the_next_page_gets_it() {
    let env = FakeEnv::new();
    let (hub, out, first) = stand_in(&env);
    let (mut phone, session) = stand_in_handshake(&hub, &out, &first);
    // The old page asks for the door, and main begins loading another while Tailscale is asked; a phone's message waits.
    let old = env.page.load(Ordering::SeqCst);
    hub.detach();
    env.page.fetch_add(1, Ordering::SeqCst);
    for f in phone.seal(b"meanwhile") {
        hub.frame(STREAM, &f);
    }
    assert_eq!(hub.queued(), 1);
    // The old command finishes now: it is handed nothing, and drains nothing.
    let gone = Page::new();
    assert!(hub.attach_from(old, gone.sink()).is_none());
    assert_eq!(hub.queued(), 1, "what waited is still there for the page that replaced it");
    assert!(gone.quiet());
    // The new page's own command is handed the session and the message.
    let next = Page::new();
    let attached = hub.attach_from(env.page.load(Ordering::SeqCst), next.sink()).expect("the page that is main's now");
    assert_eq!(attached.sessions, vec![json!({"stream": STREAM, "device": DEVICE, "session": session})]);
    assert_eq!(unb64(&attached.queued[0]["message"]), b"meanwhile");
}

#[test]
fn a_page_sink_lets_go_once_main_loads_another_page() {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let env = FakeEnv::new();
    let (hub, out, _first) = stand_in(&env);
    let page = Page::new();
    hub.attach(fenced(&COUNT, 0, { let sink = page.sink(); move |event| sink(event) }));
    let (mut phone, _session) = stand_in_handshake(&hub, &out, &page);
    // Main begins loading another page, and the doors' `detach_page` could not reach the hub: the sink lets go itself.
    COUNT.fetch_add(1, Ordering::SeqCst);
    for f in phone.seal(b"after the reload") {
        hub.frame(STREAM, &f);
    }
    assert!(page.quiet(), "nothing reaches the page that went");
    assert_eq!(hub.queued(), 1, "it waits for the next page");
}
