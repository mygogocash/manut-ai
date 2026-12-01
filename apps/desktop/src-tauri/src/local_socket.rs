//! The desktop's own side of the local road (item 108j, docs/multi-machine.md part 12): a plain socket from this Mac to
//! another machine's local door, opened by the shell and handed to the page over a Tauri channel, so that neither content
//! policy names anything for it (R10: the policies name only the relay and `wss://*.ts.net:47100`) and the browser page
//! can never use it. What crosses is the local door's hello and the channel's sealed records; the page holds the keys.
//!
//! The shell dials only what R9 lets the door listen on: a private address, as a number, on the one fixed port. It never
//! resolves a name, never takes a port from the page, and refuses a host id that is not a host id, so a page that is led
//! astray cannot use this to knock on anything but a local door.
//!
//! The socket is plain, on a network anyone may listen to or pose as the machine on, so the door token never goes on it.
//! The page hands the shell the token's SHA-256 (the key of the door's proof, never the token), and the shell says the
//! hello itself, first: a proof bound to the machine's host id, the device, this Mac's clock and a nonce drawn for this
//! socket (`remote_door::local_hello`), which the door takes once. After it the page may send binary frames, the channel's
//! sealed records, and the text `ping`; any other text is refused here, so no page can put a hello of its own, or a token,
//! on this road.
//!
//! What the page sends goes out at the door's pace: the worker writes the next message only once the last has reached the
//! network, and a message from the page waits for room in its socket's short queue rather than being refused. So a message
//! of any size, in as many frames as the channel cuts it into, crosses whole, and the shell holds at most the queue and one
//! message for a socket. A door that leaves what was written unsent for `STALL` has stopped reading, and the socket ends.
use std::collections::HashMap;
use std::io::ErrorKind;
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::{mpsc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tungstenite::{HandshakeError, Message};

use crate::lock::LockOrRecover;
use crate::remote_door::{bytes32, device_ok, getrandom_fill, host_ok, local_hello, now_secs, socket_config, MAX_MESSAGE, MAX_PAYLOAD};

/// How long a dial may take, the connect and the upgrade together.
const DIAL: Duration = Duration::from_secs(2);
/// How long what the shell wrote may stand unsent before the door is taken to have stopped reading and the socket ends
/// (1006). The shell writes one message at a time (the worker in `open`), so this is one message of at most 64 KiB not
/// carried in 20 seconds: a road too slow for a session, whose every request waits 20 seconds for its answer.
const STALL: Duration = Duration::from_secs(20);
/// The most a message from the page waits for room in its socket's queue (`send_in`). The worker makes room or ends the
/// socket within `STALL`, so while it runs this is never reached; it bounds the wait if it ever stopped.
const SEND_WAIT: Duration = Duration::from_secs(30);
/// How often the socket's worker looks for a message to send and one to read.
const TICK: Duration = Duration::from_millis(10);
/// The most messages the worker reads from the door in one tick before it looks at what the page queued again.
const READS: usize = 64;
/// Sockets open or being opened at once, all machines together.
const SOCKETS_MAX: usize = 32;
/// Messages the page has handed one socket that are not written yet, each a frame of at most 64 KiB. A message from the page
/// waits for room here (`send_in`), so this is what the shell holds for a socket, never how much the page may send.
const QUEUE_MAX: usize = 16;

/// How long a dial may take and how long a socket's writes may stand still: the app's, or a test's.
#[derive(Clone, Copy)]
struct Limits {
    dial: Duration,
    stall: Duration,
}

const LIMITS: Limits = Limits { dial: DIAL, stall: STALL };

struct Connection {
    socket: TcpStream,
    tx: mpsc::SyncSender<Message>,
}

/// The sockets the shell holds for the page. An entry is `None` while its socket is still being opened.
#[derive(Default)]
struct Sockets {
    next: u32,
    entries: HashMap<u32, Option<Connection>>,
}

type Registry = Mutex<Sockets>;

static SOCKETS: LazyLock<Registry> = LazyLock::new(Registry::default);

impl Sockets {
    /// A place for a socket that is being opened, counted with the open ones.
    fn reserve(&mut self) -> Result<u32, String> {
        if self.entries.len() >= SOCKETS_MAX {
            return Err("local sockets full".into());
        }
        // A number is never reused while an old worker might still finish removing its own entry.
        self.next = self.next.checked_add(1).ok_or("local sockets exhausted")?;
        self.entries.insert(self.next, None);
        Ok(self.next)
    }
}

/// Holds a place in the registry until the worker, or a dial that failed, lets go of it.
struct Reservation {
    registry: &'static Registry,
    id: u32,
}

impl Drop for Reservation {
    fn drop(&mut self) {
        self.registry.lock_or_recover().entries.remove(&self.id);
    }
}

/// The address to dial and the URL to ask for, or why the page may not have it. The address is a number the page was told
/// inside the channel; it may carry an IPv6 zone, which stays in the address and out of the URL, where it has no place.
pub fn target(address: &str, host: &str) -> Result<(SocketAddr, String), String> {
    let addr: SocketAddr = address.parse().map_err(|_| "invalid local address")?;
    if !crate::local_door::local_address(addr) || !host_ok(host) {
        return Err("invalid local road".into());
    }
    let named = SocketAddr::new(addr.ip(), addr.port());
    Ok((addr, format!("ws://{named}/relay/v1/hosts/{host}/phone")))
}

/// The hello this socket says for `device` to the door of `host`, with `key` (base64url of the door token's SHA-256), at
/// this Mac's clock and with a nonce of its own; or why there is none. A device id or a key that does not read is refused
/// before anything is dialled.
pub fn hello_for(host: &str, device: &str, key: &str) -> Result<String, String> {
    let key = bytes32(key).filter(|_| device_ok(device) && host_ok(host)).ok_or("invalid local road")?;
    let mut nonce = [0u8; 32];
    if !getrandom_fill(&mut nonce) {
        return Err("local road unavailable".into());
    }
    Ok(local_hello(host, device, &key, now_secs(), &nonce))
}

/// Dials `addr` within the limits' `dial`, asks for `url`, says `hello` before anything else, and starts the worker that
/// carries messages both ways: what the door says goes to `heard` as `{"t":"text","data"}`, `{"t":"binary","data"}`
/// (base64) and, once, `{"t":"close","code"}`. Returns the socket's number. `heard` answering false means the page has
/// gone, and the worker ends.
fn open(registry: &'static Registry, addr: SocketAddr, url: String, hello: String, limits: Limits, heard: impl Fn(Value) -> bool + Send + 'static) -> Result<u32, String> {
    const GONE: &str = "local road unavailable";
    let id = registry.lock_or_recover().reserve()?;
    let reservation = Reservation { registry, id };
    let started = Instant::now();
    let tcp = TcpStream::connect_timeout(&addr, limits.dial).map_err(|_| GONE)?;
    let socket = tcp.try_clone().map_err(|_| GONE)?;
    let _ = tcp.set_nodelay(true);
    tcp.set_nonblocking(true).map_err(|_| GONE)?;
    // The door's own limits, the write buffer's cap among them. The worker never fills it (it writes one message at a time,
    // below); the cap is the bound should that ever change.
    let config = socket_config(MAX_MESSAGE);
    let mut handshake = tungstenite::client::client_with_config(url, tcp, Some(config));
    let mut ws = loop {
        if started.elapsed() >= limits.dial {
            return Err(GONE.into());
        }
        match handshake {
            Ok((ws, _)) => break ws,
            Err(HandshakeError::Interrupted(mid)) => {
                std::thread::sleep(TICK);
                handshake = mid.handshake();
            }
            Err(HandshakeError::Failure(_)) => return Err(GONE.into()),
        }
    };
    let (tx, rx) = mpsc::sync_channel::<Message>(QUEUE_MAX);
    // The hello is queued before the page is given the socket's number, so it is the first message the door reads.
    tx.try_send(Message::Text(hello.into())).map_err(|_| GONE)?;
    registry.lock_or_recover().entries.insert(id, Some(Connection { socket, tx }));
    std::thread::Builder::new()
        .name("local-client".into())
        .spawn(move || {
            let _reservation = reservation;
            let would_block = |e: &tungstenite::Error| matches!(e, tungstenite::Error::Io(io) if io.kind() == ErrorKind::WouldBlock);
            // Since when part of what was written has waited for the network, or None while nothing waits.
            let mut stalled: Option<Instant> = None;
            let code = 'worker: loop {
                // the page let go of it
                if !registry.lock_or_recover().entries.contains_key(&id) {
                    break 1000;
                }
                // The page's next message is taken only once everything written before it has gone to the network, so a door
                // that reads slowly leaves the page's messages in the queue, where the page waits for room (`send_in`), and
                // never more than one in the library's buffer. What was written and stands still for `stall` is a door that
                // has stopped reading.
                if let Some(since) = stalled {
                    match ws.flush() {
                        Ok(()) => stalled = None,
                        Err(e) if would_block(&e) => {
                            if since.elapsed() >= limits.stall {
                                break 1006;
                            }
                        }
                        Err(_) => break 1006,
                    }
                }
                while stalled.is_none() {
                    let Ok(message) = rx.try_recv() else { break };
                    match ws.send(message) {
                        Ok(()) => {}
                        Err(e) if would_block(&e) => stalled = Some(Instant::now()),
                        Err(_) => break 'worker 1006,
                    }
                }
                // what the door has said, up to `READS` messages before the page's queue is looked at again
                for _ in 0..READS {
                    match ws.read() {
                        Ok(Message::Text(t)) => {
                            if !heard(json!({"t": "text", "data": t.as_str()})) {
                                break 'worker 1000;
                            }
                        }
                        Ok(Message::Binary(b)) => {
                            if !heard(json!({"t": "binary", "data": data_encoding::BASE64.encode(&b)})) {
                                break 'worker 1000;
                            }
                        }
                        Ok(Message::Close(frame)) => break 'worker frame.map(|f| u16::from(f.code)).unwrap_or(1000),
                        Ok(_) => {}
                        Err(e) if would_block(&e) => break,
                        Err(_) => break 'worker 1006,
                    }
                }
                std::thread::sleep(TICK);
            };
            heard(json!({"t": "close", "code": code}));
        })
        .map_err(|_| {
            registry.lock_or_recover().entries.remove(&id);
            GONE.to_string()
        })?;
    Ok(id)
}

/// A message for the door on `socket`: binary as standard base64, or the text `ping`. A full queue is waited on, up to
/// `wait`, rather than refused: the worker takes the next message only as the door reads, so this is how a message of any
/// size, cut into as many frames as it needs, goes out whole at the door's own pace. False when there is no such socket or
/// it ended while the message waited, the message is too large, or it is any other text: the shell has said the hello, and
/// after it the relay protocol has no text from a device but the keepalive, so a page that tries to send a hello, a token
/// or anything else in words is refused here and nothing goes out.
fn send_in(registry: &Registry, socket: u32, data: String, binary: bool, wait: Duration) -> bool {
    let message = if binary {
        if data.len() > MAX_MESSAGE * 2 {
            return false;
        }
        let Ok(bytes) = data_encoding::BASE64.decode(data.as_bytes()) else { return false };
        if bytes.len() > MAX_PAYLOAD {
            return false;
        }
        Message::Binary(bytes.into())
    } else {
        if data != "ping" {
            return false;
        }
        Message::Text(data.into())
    };
    // The registry is not held while the message waits: the worker looks at it every tick.
    let Some(tx) = registry.lock_or_recover().entries.get(&socket).and_then(Option::as_ref).map(|s| s.tx.clone()) else { return false };
    let until = Instant::now() + wait;
    let mut message = message;
    loop {
        match tx.try_send(message) {
            Ok(()) => return true,
            // the page let go of the socket meanwhile, and nothing more goes out on it
            Err(mpsc::TrySendError::Full(_)) if !registry.lock_or_recover().entries.contains_key(&socket) => return false,
            Err(mpsc::TrySendError::Full(back)) if Instant::now() < until => {
                message = back;
                std::thread::sleep(TICK);
            }
            // the worker ended (its end dropped the queue), or the wait ran out
            Err(_) => return false,
        }
    }
}

/// The page lets go of `socket`: it closes at once, and the page is not told again.
fn disconnect_in(registry: &Registry, socket: u32) {
    if let Some(open) = registry.lock_or_recover().entries.remove(&socket).flatten() {
        let _ = open.socket.shutdown(Shutdown::Both);
    }
}

/// Opens a socket to the local door at `address` of the machine `host`, for `device`, whose hello the shell says with `key`
/// (base64url of the door token's SHA-256: the page never hands the shell the token for this road). All four are the
/// page's, and are checked here as the door checks what it is asked: a private address on the one port, a host id and a
/// device id that are ones, and a key of 32 bytes.
#[tauri::command]
pub async fn local_connect(address: String, host: String, device: String, key: String, on_event: tauri::ipc::Channel<Value>) -> Result<u32, String> {
    let (addr, url) = target(&address, &host)?;
    let hello = hello_for(&host, &device, &key)?;
    tauri::async_runtime::spawn_blocking(move || open(&SOCKETS, addr, url, hello, LIMITS, move |event| on_event.send(event).is_ok()))
        .await
        .map_err(|_| "local road unavailable".to_string())?
}

/// Answers once the message is in its socket's queue, or false (`send_in`). Off the main thread, since a message may wait
/// there for room while the door reads; the page sends one message at a time and waits for this answer before the next.
#[tauri::command]
pub async fn local_send(socket: u32, data: String, binary: bool) -> bool {
    tauri::async_runtime::spawn_blocking(move || send_in(&SOCKETS, socket, data, binary, SEND_WAIT)).await.unwrap_or(false)
}

#[tauri::command]
pub fn local_disconnect(socket: u32) {
    disconnect_in(&SOCKETS, socket);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_door::{DeviceEntry, Door, Heard};
    use sha2::{Digest, Sha256};
    use std::sync::Arc;

    const HOST: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const DEVICE: &str = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";

    /// A registry of a test's own, so that tests running side by side cannot see each other's sockets.
    fn registry() -> &'static Registry {
        Box::leak(Box::new(Registry::default()))
    }

    fn held(registry: &Registry) -> usize {
        registry.lock().unwrap().entries.len()
    }

    /// `local_send` as the page calls it, waiting as long as the app's own command does.
    fn send(registry: &Registry, socket: u32, data: String, binary: bool) -> bool {
        send_in(registry, socket, data, binary, SEND_WAIT)
    }

    #[test]
    fn pending_sockets_count_toward_the_cap_and_removed_numbers_are_not_reused() {
        let mut sockets = Sockets::default();
        let old = sockets.reserve().unwrap();
        sockets.entries.remove(&old);
        let new = sockets.reserve().unwrap();
        assert_ne!(old, new);
        sockets.entries.remove(&old);
        assert!(sockets.entries.contains_key(&new));
        for _ in 1..SOCKETS_MAX {
            sockets.reserve().unwrap();
        }
        assert!(sockets.reserve().is_err());
    }

    #[test]
    fn the_shell_never_resolves_a_name_or_dials_a_public_address_or_another_port() {
        for addr in [
            "0.0.0.0:47101", "[::]:47101", "8.8.8.8:47101", "127.0.0.1:47101", "[::1]:47101", "[2001:4860::1]:47101", "100.64.0.1:47101",
            "192.168.1.1:80", "192.168.1.1:47100", "192.168.1.1", "shop.local:47101", "localhost:47101", "[::ffff:192.168.1.1]:47101", "",
            // Tailscale's own IPv6 range is the tailnet's, which the tailnet's door is for
            "[fd7a:115c:a1e0::1]:47101",
        ] {
            assert!(target(addr, HOST).is_err(), "{addr}");
        }
        assert!(target("192.168.1.1:47101", HOST).is_ok());
        assert!(target("10.0.0.5:47101", HOST).is_ok());
        assert!(target("[fd12::5]:47101", HOST).is_ok());
        for host in ["bad/host", "", "short", &"A".repeat(44), &format!("{}.", "A".repeat(42))] {
            assert!(target("192.168.1.1:47101", host).is_err(), "{host}");
        }
    }

    #[test]
    fn the_url_names_the_one_route_and_carries_no_zone() {
        let (addr, url) = target("192.168.1.20:47101", HOST).unwrap();
        assert_eq!(addr, "192.168.1.20:47101".parse::<SocketAddr>().unwrap());
        assert_eq!(url, format!("ws://192.168.1.20:47101/relay/v1/hosts/{HOST}/phone"));
        let (addr, url) = target("[fe80::1%4]:47101", HOST).unwrap();
        // the zone is the interface number, which the socket needs and a URL cannot hold
        assert!(matches!(addr, SocketAddr::V6(a) if a.scope_id() == 4));
        assert_eq!(url, format!("ws://[fe80::1]:47101/relay/v1/hosts/{HOST}/phone"));
    }

    /// Everything the page would hear from one socket.
    #[derive(Clone, Default)]
    struct Page(Arc<Mutex<Vec<Value>>>);

    impl Page {
        fn heard(&self) -> impl Fn(Value) -> bool + Send + 'static {
            let list = self.0.clone();
            move |event| {
                list.lock().unwrap().push(event);
                true
            }
        }

        fn wait(&self, n: usize) -> Vec<Value> {
            for _ in 0..300 {
                if self.0.lock().unwrap().len() >= n {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            self.0.lock().unwrap().clone()
        }
    }

    /// The device's door token as the page holds it, and what the page hands the shell for this road: base64url of the
    /// token's SHA-256, which is also the hash the door is told.
    fn token() -> ([u8; 32], String) {
        let t = [1u8; 32];
        let hash: [u8; 32] = Sha256::digest(t).into();
        (t, data_encoding::BASE64URL_NOPAD.encode(&hash))
    }

    fn door_with_device() -> (Door, Arc<Heard>, String) {
        let (door, heard) = Door::stand_in(Duration::from_secs(5), Duration::from_secs(60));
        let (_, key) = token();
        door.set_devices(&[DeviceEntry { id: DEVICE.into(), token_hash: key.clone() }]);
        (door, heard, key)
    }

    fn url(door: &Door) -> String {
        format!("ws://{}/relay/v1/hosts/{HOST}/phone", door.addr())
    }

    /// The hello the shell says for `DEVICE` with `key`, as `local_connect` makes it.
    fn hello(key: &str) -> String {
        hello_for(HOST, DEVICE, key).unwrap()
    }

    #[test]
    fn a_socket_says_hello_to_the_door_and_carries_frames_both_ways_and_the_close() {
        let reg = registry();
        let (door, heard, key) = door_with_device();
        let page = Page::default();
        // the shell says the hello itself: the page sends nothing before the door's `ready`
        let id = open(reg, door.addr(), url(&door), hello(&key), LIMITS, page.heard()).unwrap();
        assert_eq!(held(reg), 1);
        let events = page.wait(1);
        assert_eq!(events[0]["t"], "text");
        assert_eq!(serde_json::from_str::<Value>(events[0]["data"].as_str().unwrap()).unwrap(), json!({"t": "ready", "v": 1}));
        let log = heard.wait(1);
        let stream: u32 = log.iter().find_map(|l| l.strip_prefix("open ")).expect("the door's page was told of the stream").split(' ').next().unwrap().parse().unwrap();
        // a frame from the page reaches the door's page, and one from the door's page reaches this one
        assert!(send(reg, id, data_encoding::BASE64.encode(b"sealed record"), true));
        assert!(heard.wait(2).iter().any(|l| l == &format!("frame {stream} sealed record")));
        assert!(door.send(stream, b"sealed answer".to_vec()));
        let events = page.wait(2);
        assert_eq!(events[1], json!({"t": "binary", "data": data_encoding::BASE64.encode(b"sealed answer")}));
        // the door closing the stream ends the socket, and the page is told once
        assert!(door.close_stream(stream));
        let events = page.wait(3);
        assert_eq!(events[2], json!({"t": "close", "code": 1000}));
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(page.wait(3).len(), 3, "the close is told once");
        assert!(!send(reg, id, "ping".into(), false), "a closed socket takes nothing");
        assert_eq!(held(reg), 0, "and its place is free");
    }

    #[test]
    fn a_message_too_large_or_not_base64_is_not_sent_and_an_unknown_socket_takes_nothing() {
        let reg = registry();
        assert!(!send(reg, u32::MAX, "ping".into(), false));
        assert!(!send(reg, u32::MAX, "x".into(), true));
        assert!(!send(reg, 1, "!!not base64!!".into(), true));
        assert!(!send(reg, 1, data_encoding::BASE64.encode(&vec![0u8; MAX_PAYLOAD + 1]), true));
    }

    #[test]
    fn the_page_may_send_frames_and_ping_and_no_other_text() {
        let reg = registry();
        let (door, _heard, key) = door_with_device();
        let page = Page::default();
        let id = open(reg, door.addr(), url(&door), hello(&key), LIMITS, page.heard()).unwrap();
        page.wait(1);
        let (raw, _) = token();
        let refused = [
            // the relay's hello, which carries the token: the page's own hello on this road is the shell's to say
            json!({"t": "hello", "v": 1, "device": DEVICE, "token": data_encoding::BASE64URL_NOPAD.encode(&raw)}).to_string(),
            // a proof hello of the page's making is refused too: only the shell says one, once, first
            hello(&key),
            "pong".into(),
            "ping ".into(),
            "".into(),
            "x".repeat(MAX_MESSAGE + 1),
        ];
        for text in refused {
            assert!(!send(reg, id, text.clone(), false), "the shell took {text:.40}");
        }
        assert!(send(reg, id, "ping".into(), false));
        assert!(send(reg, id, data_encoding::BASE64.encode(b"sealed record"), true));
        // the refusals did not end it: the door answers the ping
        assert!(page.wait(2).iter().any(|e| e == &json!({"t": "text", "data": "pong"})));
    }

    #[test]
    fn a_hello_is_made_only_for_a_device_id_a_host_id_and_a_key_that_read() {
        let (_, key) = token();
        let hello = hello_for(HOST, DEVICE, &key).unwrap();
        let said: Value = serde_json::from_str(&hello).unwrap();
        let mut fields: Vec<&str> = said.as_object().unwrap().keys().map(String::as_str).collect();
        fields.sort_unstable();
        assert_eq!(fields, ["device", "nonce", "proof", "t", "ts", "v"], "no token, and nothing else");
        // each hello has a nonce of its own, so that the door takes each once
        assert_ne!(said["nonce"], serde_json::from_str::<Value>(&hello_for(HOST, DEVICE, &key).unwrap()).unwrap()["nonce"]);
        assert!(said["ts"].as_u64().unwrap().abs_diff(now_secs()) <= 2);
        for (host, device, key) in [
            ("short", DEVICE, key.as_str()),
            (HOST, "e621e1f8-c36c-495a-93fc-0c247a3e6e5f", key.as_str()),
            (HOST, "", key.as_str()),
            (HOST, DEVICE, "short"),
            (HOST, DEVICE, ""),
            (HOST, DEVICE, &key[..42]),
        ] {
            assert!(hello_for(host, device, key).is_err(), "{host} {device} {key}");
        }
    }

    #[test]
    fn letting_go_closes_the_socket_at_once_and_frees_its_place() {
        let reg = registry();
        let (door, heard, key) = door_with_device();
        let page = Page::default();
        let id = open(reg, door.addr(), url(&door), hello(&key), LIMITS, page.heard()).unwrap();
        page.wait(1);
        disconnect_in(reg, id);
        // the door sees its device go
        assert!(heard.wait(2).iter().any(|l| l.starts_with("close ")));
        for _ in 0..200 {
            if held(reg) == 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(held(reg), 0);
    }

    #[test]
    fn a_dial_that_fails_leaves_nothing_reserved() {
        let reg = registry();
        let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = gone.local_addr().unwrap();
        drop(gone);
        assert!(open(reg, addr, format!("ws://{addr}/relay/v1/hosts/{HOST}/phone"), hello(&token().1), LIMITS, |_| true).is_err());
        assert_eq!(held(reg), 0);
    }

    #[test]
    fn an_upgrade_that_never_finishes_gives_up_within_the_dial_time() {
        // a listener that accepts and says nothing: the upgrade cannot finish, and the dial must not hang
        let reg = registry();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let started = Instant::now();
        let result = open(reg, addr, format!("ws://{addr}/relay/v1/hosts/{HOST}/phone"), hello(&token().1), Limits { dial: Duration::from_millis(300), stall: STALL }, |_| true);
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(2), "took {:?}", started.elapsed());
        assert_eq!(held(reg), 0);
        drop(listener);
    }

    #[test]
    fn a_door_that_turns_a_device_away_ends_the_socket_without_a_word() {
        let reg = registry();
        let (door, _heard, key) = door_with_device();
        let page = Page::default();
        // a device the door does not know: the local door says nothing, and the socket just ends
        let stranger = hello_for(HOST, "11111111-2222-3333-4444-555555555555", &key).unwrap();
        open(reg, door.addr(), url(&door), stranger, LIMITS, page.heard()).unwrap();
        let events = page.wait(1);
        assert_eq!(events, vec![json!({"t": "close", "code": 1006})], "no text, no close code from the door");
    }

    /// The network between this Mac and a machine's door, as someone on the same Wi-Fi sees it: every byte is carried both
    /// ways, and a copy is kept of every byte this Mac sent.
    fn wire(door: SocketAddr) -> (SocketAddr, Arc<Mutex<Vec<u8>>>, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let kept = seen.clone();
        let carrying = std::thread::spawn(move || {
            let (desktop, _) = listener.accept().unwrap();
            let machine = TcpStream::connect(door).unwrap();
            let (mut back, mut to_desktop) = (machine.try_clone().unwrap(), desktop.try_clone().unwrap());
            std::thread::spawn(move || {
                let _ = std::io::copy(&mut back, &mut to_desktop);
                let _ = to_desktop.shutdown(Shutdown::Both);
            });
            let (mut from_desktop, mut to_machine) = (desktop, machine);
            let mut chunk = [0u8; 16 * 1024];
            loop {
                match from_desktop.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        kept.lock().unwrap().extend_from_slice(&chunk[..n]);
                        if to_machine.write_all(&chunk[..n]).is_err() {
                            break;
                        }
                    }
                }
            }
            let _ = to_machine.shutdown(Shutdown::Both);
        });
        (addr, seen, carrying)
    }

    /// What a client's bytes say: the request's head, then each WebSocket frame's payload unmasked, as the door reads it. A
    /// client masks every frame, so a token sent in one would not show in the bytes themselves; this reads every frame and
    /// fails on any byte it cannot account for.
    fn read_wire(bytes: &[u8]) -> (Vec<u8>, Vec<(u8, Vec<u8>)>) {
        let head = bytes.windows(4).position(|w| w == b"\r\n\r\n").expect("an upgrade request") + 4;
        let mut rest = &bytes[head..];
        let mut frames = Vec::new();
        while !rest.is_empty() {
            assert!(rest.len() >= 2, "a frame cut short");
            let opcode = rest[0] & 0x0f;
            let (len, mut at) = match rest[1] & 0x7f {
                126 => (u16::from_be_bytes([rest[2], rest[3]]) as usize, 4),
                127 => (u64::from_be_bytes(rest[2..10].try_into().unwrap()) as usize, 10),
                n => (n as usize, 2),
            };
            assert!(rest[1] & 0x80 != 0, "a client frame that is not masked");
            let mask = [rest[at], rest[at + 1], rest[at + 2], rest[at + 3]];
            at += 4;
            assert!(rest.len() >= at + len, "a frame cut short");
            frames.push((opcode, rest[at..at + len].iter().enumerate().map(|(i, b)| b ^ mask[i % 4]).collect()));
            rest = &rest[at + len..];
        }
        (bytes[..head].to_vec(), frames)
    }

    fn holds(hay: &[u8], needle: &[u8]) -> bool {
        hay.windows(needle.len()).any(|w| w == needle)
    }

    /// The blocker this fix is for: on the local road the door token used to go in the hello, in the clear, on a network
    /// anyone can listen to. Everything this Mac sends for a whole connection (the upgrade, the hello, the page's frames and
    /// keepalives, a page that tries to send the token itself, and the close) is read here as the network would carry it,
    /// and none of it holds the token, as bytes or as base64url, base64 or hex. Nor does it hold the proof's key, the token's
    /// SHA-256: whoever holds that can make a hello of their own, so on the wire it would open this door as the token did.
    /// The door on the other side is the real one, and lets the device in, so what was read is a connection that worked.
    #[test]
    fn nothing_this_mac_sends_on_the_local_road_holds_the_door_token() {
        let reg = registry();
        let (door, heard, key) = door_with_device();
        let (via, seen, carrying) = wire(door.addr());
        let page = Page::default();
        let url = format!("ws://{via}/relay/v1/hosts/{HOST}/phone");
        let id = open(reg, via, url, hello(&key), LIMITS, page.heard()).unwrap();
        assert_eq!(page.wait(1)[0], json!({"t": "text", "data": "{\"t\":\"ready\",\"v\":1}"}), "the door took the shell's hello");
        let (raw, _) = token();
        let hash: [u8; 32] = Sha256::digest(raw).into();
        let forms: Vec<Vec<u8>> = [raw, hash]
            .iter()
            .flat_map(|secret| {
                [
                    secret.to_vec(),
                    data_encoding::BASE64URL_NOPAD.encode(secret).into_bytes(),
                    data_encoding::BASE64.encode(secret).into_bytes(),
                    data_encoding::BASE64_NOPAD.encode(secret).into_bytes(),
                    data_encoding::HEXLOWER.encode(secret).into_bytes(),
                    data_encoding::HEXUPPER.encode(secret).into_bytes(),
                ]
            })
            .collect();
        // the page's side of a session: records both ways, a keepalive, and a page that tries to say the old hello
        assert!(send(reg, id, data_encoding::BASE64.encode(b"sealed record one"), true));
        let stream: u32 = heard.wait(1)[0].split(' ').nth(1).unwrap().parse().unwrap();
        assert!(door.send(stream, b"sealed answer".to_vec()));
        assert!(send(reg, id, "ping".into(), false));
        let old = json!({"t": "hello", "v": 1, "device": DEVICE, "token": data_encoding::BASE64URL_NOPAD.encode(&raw)}).to_string();
        assert!(!send(reg, id, old, false), "the shell refused the page's own hello");
        assert!(send(reg, id, data_encoding::BASE64.encode(b"sealed record two"), true));
        assert!(page.wait(3).iter().any(|e| e == &json!({"t": "text", "data": "pong"})));
        assert!(heard.wait(3).iter().any(|l| l.ends_with("sealed record two")));
        disconnect_in(reg, id);
        carrying.join().unwrap();
        let bytes = seen.lock().unwrap().clone();
        let (head, frames) = read_wire(&bytes);
        // what was read is the whole connection: the hello first, the two records and the ping in order, then the end
        let texts: Vec<String> = frames.iter().filter(|(op, _)| *op == 1).map(|(_, p)| String::from_utf8(p.clone()).unwrap()).collect();
        assert_eq!(texts.len(), 2, "{texts:?}");
        let said: Value = serde_json::from_str(&texts[0]).unwrap();
        assert_eq!((said["t"].as_str(), said.get("token")), (Some("hello"), None));
        assert!(said["proof"].is_string());
        assert_eq!(texts[1], "ping");
        assert_eq!(frames.iter().filter(|(op, _)| *op == 2).map(|(_, p)| p.clone()).collect::<Vec<_>>(), [b"sealed record one".to_vec(), b"sealed record two".to_vec()]);
        for form in &forms {
            assert!(!holds(&bytes, form), "the bytes on the wire hold the token or its key");
            assert!(!holds(&head, form), "the upgrade request holds the token or its key");
            for (_, payload) in &frames {
                assert!(!holds(payload, form), "a message on the wire holds the token or its key: {:?}", String::from_utf8_lossy(payload));
            }
        }
    }

    /// A door that stops reading must neither make the shell hold whatever the page goes on sending nor keep the page waiting
    /// for good. The shell takes the page's messages only as the door reads, so each send waits while the shell holds its
    /// queue and one message; once what was written has stood unsent for the stall time the socket ends (1006), the page is
    /// told, and the send that was waiting answers false. What the shell took is the queue, one message and what the two
    /// ends' network buffers hold, far less than a page could offer.
    #[test]
    fn a_door_that_stops_reading_ends_the_socket_before_the_shell_holds_more_than_its_cap() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (done, finished) = mpsc::channel::<()>();
        let door = std::thread::spawn(move || {
            let (tcp, _) = listener.accept().unwrap();
            let mut ws = tungstenite::accept(tcp).unwrap();
            let _hello = ws.read().unwrap();
            ws.send(Message::Text(r#"{"t":"ready","v":1}"#.into())).unwrap();
            // from here it reads nothing, and holds the socket open until the test is done
            let _ = finished.recv();
        });
        let reg = registry();
        let page = Page::default();
        let limits = Limits { dial: DIAL, stall: Duration::from_millis(500) };
        let id = open(reg, addr, format!("ws://{addr}/relay/v1/hosts/{HOST}/phone"), hello(&token().1), limits, page.heard()).unwrap();
        page.wait(1);
        let frame = data_encoding::BASE64.encode(&vec![9u8; MAX_PAYLOAD]);
        let mut taken = 0usize;
        let started = Instant::now();
        // one message at a time, each after the last was answered, as the page sends them (`localSocket.ts`)
        while send(reg, id, frame.clone(), true) {
            taken += MAX_PAYLOAD;
            assert!(taken < 32 << 20 && started.elapsed() < Duration::from_secs(30), "the shell took {taken} bytes for a door that read none");
        }
        assert!(page.wait(2).contains(&json!({"t": "close", "code": 1006})), "the page was not told the socket ended");
        assert!(!send(reg, id, frame, true), "an ended socket takes nothing more");
        done.send(()).unwrap();
        door.join().unwrap();
    }

    /// The network between this Mac and a machine's door, carrying about `per_ms` bytes a millisecond each way, so that what
    /// either end sends in a burst waits in the shell or the door rather than all in the network.
    fn slow_wire(door: SocketAddr, per_ms: usize) -> SocketAddr {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (desktop, _) = listener.accept().unwrap();
            let machine = TcpStream::connect(door).unwrap();
            let carry = move |mut from: TcpStream, mut to: TcpStream| {
                let mut chunk = vec![0u8; per_ms];
                while let Ok(n @ 1..) = from.read(&mut chunk) {
                    if to.write_all(&chunk[..n]).is_err() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(1));
                }
                let _ = to.shutdown(Shutdown::Both);
            };
            let (from_machine, to_desktop) = (machine.try_clone().unwrap(), desktop.try_clone().unwrap());
            std::thread::spawn(move || carry(from_machine, to_desktop));
            carry(desktop, machine);
        });
        addr
    }

    /// The lead's second review: a message the channel cuts into more frames than the page's or the shell's queue held (a
    /// project move's 2 MiB chunk is about 43 frames, the channel's largest message 65) ended the socket, and a phone's
    /// queue in the door held 128 messages. Three of the largest messages' worth of frames, far past each of those, cross a
    /// slow road to a real door whole and in order, from the page to the door and from the door to the page, every send is
    /// taken, and the socket stays open.
    #[test]
    fn a_burst_far_past_the_old_limits_crosses_a_slow_local_road_whole_both_ways() {
        let reg = registry();
        let (door, heard, key) = door_with_device();
        let via = slow_wire(door.addr(), 16 * 1024);
        let page = Page::default();
        let id = open(reg, via, format!("ws://{via}/relay/v1/hosts/{HOST}/phone"), hello(&key), LIMITS, page.heard()).unwrap();
        assert!(page.wait(1)[0]["data"].as_str().is_some_and(|t| t.contains("ready")));
        let stream: u32 = heard.wait(1)[0].split(' ').nth(1).unwrap().parse().unwrap();
        let frames = 3 * crate::remote_door::LARGEST_MESSAGE_FRAMES;
        let frame = |n: usize| {
            let mut f = vec![b'x'; MAX_PAYLOAD];
            f[..8].copy_from_slice(format!("{n:08}").as_bytes());
            f
        };
        // from the page to the door, handed over as fast as the shell answers
        for n in 0..frames {
            assert!(send(reg, id, data_encoding::BASE64.encode(&frame(n)), true), "frame {n} from the page was refused");
        }
        assert!(heard.wait_count(1 + frames, Duration::from_secs(60)), "the door's page heard {} lines", heard.all().len());
        let prefix = format!("frame {stream} ");
        let got: Vec<String> = heard.all().into_iter().filter_map(|l| l.strip_prefix(&prefix).map(str::to_string)).collect();
        assert_eq!(got.len(), frames);
        for (n, payload) in got.iter().enumerate() {
            assert_eq!((&payload[..8], payload.len()), (format!("{n:08}").as_str(), MAX_PAYLOAD), "frame {n} at the door");
        }
        // from the door to the page, all at once
        for n in 0..frames {
            assert!(door.send(stream, frame(n)), "frame {n} from the door was refused");
        }
        let binaries = || page.0.lock().unwrap().iter().filter(|e| e["t"] == "binary").count();
        let until = Instant::now() + Duration::from_secs(60);
        while binaries() < frames && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        let events = page.0.lock().unwrap().clone();
        let got: Vec<Vec<u8>> = events.iter().filter(|e| e["t"] == "binary").map(|e| data_encoding::BASE64.decode(e["data"].as_str().unwrap().as_bytes()).unwrap()).collect();
        assert_eq!(got.len(), frames, "the page got {} of {frames}", got.len());
        for (n, payload) in got.iter().enumerate() {
            assert!(payload == &frame(n), "frame {n} at the page is not the one sent");
        }
        assert!(!events.iter().any(|e| e["t"] == "close"), "the socket ended");
        assert!(!heard.all().iter().any(|l| l.starts_with("close ")), "the door's page heard the stream close");
        disconnect_in(reg, id);
    }
}
