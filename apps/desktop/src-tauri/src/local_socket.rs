//! The desktop's own side of the local road (item 108j, docs/multi-machine.md part 12): a plain socket from this Mac to
//! another machine's local door, opened by the shell and handed to the page over a Tauri channel, so that neither content
//! policy names anything for it (R10: the policies name only the relay and `wss://*.ts.net:47100`) and the browser page
//! can never use it. What crosses is the relay protocol's `hello` and the channel's sealed records; the page holds the keys.
//!
//! The shell dials only what R9 lets the door listen on: a private address, as a number, on the one fixed port. It never
//! resolves a name, never takes a port from the page, and refuses a host id that is not a host id, so a page that is led
//! astray cannot use this to knock on anything but a local door.
use std::collections::HashMap;
use std::io::ErrorKind;
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::{mpsc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tungstenite::{protocol::WebSocketConfig, HandshakeError, Message};

use crate::lock::LockOrRecover;
use crate::remote_door::{host_ok, MAX_MESSAGE, MAX_PAYLOAD};

/// How long a dial may take, the connect and the upgrade together.
const DIAL: Duration = Duration::from_secs(2);
/// How often the socket's worker looks for a message to send and one to read.
const TICK: Duration = Duration::from_millis(10);
/// Sockets open or being opened at once, all machines together.
const SOCKETS_MAX: usize = 32;
/// Messages the page may have queued for one socket.
const QUEUE_MAX: usize = 16;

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

/// Dials `addr` within `dial`, asks for `url`, and starts the worker that carries messages both ways: what the door says
/// goes to `heard` as `{"t":"text","data"}`, `{"t":"binary","data"}` (base64) and, once, `{"t":"close","code"}`. Returns the
/// socket's number. `heard` answering false means the page has gone, and the worker ends.
fn open(registry: &'static Registry, addr: SocketAddr, url: String, dial: Duration, heard: impl Fn(Value) -> bool + Send + 'static) -> Result<u32, String> {
    const GONE: &str = "local road unavailable";
    let id = registry.lock_or_recover().reserve()?;
    let reservation = Reservation { registry, id };
    let started = Instant::now();
    let tcp = TcpStream::connect_timeout(&addr, dial).map_err(|_| GONE)?;
    let socket = tcp.try_clone().map_err(|_| GONE)?;
    let _ = tcp.set_nodelay(true);
    tcp.set_nonblocking(true).map_err(|_| GONE)?;
    let config = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
    let mut handshake = tungstenite::client::client_with_config(url, tcp, Some(config));
    let mut ws = loop {
        if started.elapsed() >= dial {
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
    registry.lock_or_recover().entries.insert(id, Some(Connection { socket, tx }));
    std::thread::Builder::new()
        .name("local-client".into())
        .spawn(move || {
            let _reservation = reservation;
            let would_block = |e: &tungstenite::Error| matches!(e, tungstenite::Error::Io(io) if io.kind() == ErrorKind::WouldBlock);
            let code = 'worker: loop {
                // the page let go of it
                if !registry.lock_or_recover().entries.contains_key(&id) {
                    break 1000;
                }
                while let Ok(message) = rx.try_recv() {
                    // a message the socket cannot take yet is queued by the library and goes out with the next flush
                    match ws.send(message) {
                        Ok(()) => {}
                        Err(e) if would_block(&e) => {}
                        Err(_) => break 'worker 1006,
                    }
                }
                match ws.read() {
                    Ok(Message::Text(t)) => {
                        if !heard(json!({"t": "text", "data": t.as_str()})) {
                            break 1000;
                        }
                    }
                    Ok(Message::Binary(b)) => {
                        if !heard(json!({"t": "binary", "data": data_encoding::BASE64.encode(&b)})) {
                            break 1000;
                        }
                    }
                    Ok(Message::Close(frame)) => break frame.map(|f| u16::from(f.code)).unwrap_or(1000),
                    Ok(_) => {}
                    Err(e) if would_block(&e) => {}
                    Err(_) => break 1006,
                }
                match ws.flush() {
                    Ok(()) => {}
                    Err(e) if would_block(&e) => {}
                    Err(_) => break 1006,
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

/// A message for the door on `socket`: text as it is, or binary as standard base64. False when there is no such socket, the
/// message is too large or its queue is full.
fn send_in(registry: &Registry, socket: u32, data: String, binary: bool) -> bool {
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
        if data.len() > MAX_MESSAGE {
            return false;
        }
        Message::Text(data.into())
    };
    registry.lock_or_recover().entries.get(&socket).and_then(Option::as_ref).is_some_and(|s| s.tx.try_send(message).is_ok())
}

/// The page lets go of `socket`: it closes at once, and the page is not told again.
fn disconnect_in(registry: &Registry, socket: u32) {
    if let Some(open) = registry.lock_or_recover().entries.remove(&socket).flatten() {
        let _ = open.socket.shutdown(Shutdown::Both);
    }
}

/// Opens a socket to the local door at `address` of the machine `host`. The address and the host are the page's, and are
/// checked here as the door checks what it is asked: a private address on the one port, and a host id that is one.
#[tauri::command]
pub async fn local_connect(address: String, host: String, on_event: tauri::ipc::Channel<Value>) -> Result<u32, String> {
    let (addr, url) = target(&address, &host)?;
    tauri::async_runtime::spawn_blocking(move || open(&SOCKETS, addr, url, DIAL, move |event| on_event.send(event).is_ok()))
        .await
        .map_err(|_| "local road unavailable".to_string())?
}

#[tauri::command]
pub fn local_send(socket: u32, data: String, binary: bool) -> bool {
    send_in(&SOCKETS, socket, data, binary)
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

    fn token() -> (String, String) {
        let t = [1u8; 32];
        let hash: [u8; 32] = Sha256::digest(t).into();
        (data_encoding::BASE64URL_NOPAD.encode(&t), data_encoding::BASE64URL_NOPAD.encode(&hash))
    }

    fn door_with_device() -> (Door, Arc<Heard>, String) {
        let (door, heard) = Door::stand_in(Duration::from_secs(5), Duration::from_secs(60));
        let (token, hash) = token();
        door.set_devices(&[DeviceEntry { id: DEVICE.into(), token_hash: hash }]);
        (door, heard, token)
    }

    fn url(door: &Door) -> String {
        format!("ws://{}/relay/v1/hosts/{HOST}/phone", door.addr())
    }

    fn hello(token: &str) -> String {
        json!({"t": "hello", "v": 1, "device": DEVICE, "token": token}).to_string()
    }

    #[test]
    fn a_socket_says_hello_to_the_door_and_carries_frames_both_ways_and_the_close() {
        let reg = registry();
        let (door, heard, token) = door_with_device();
        let page = Page::default();
        let id = open(reg, door.addr(), url(&door), DIAL, page.heard()).unwrap();
        assert_eq!(held(reg), 1);
        assert!(send_in(reg, id, hello(&token), false));
        let events = page.wait(1);
        assert_eq!(events[0]["t"], "text");
        assert_eq!(serde_json::from_str::<Value>(events[0]["data"].as_str().unwrap()).unwrap(), json!({"t": "ready", "v": 1}));
        let log = heard.wait(1);
        let stream: u32 = log.iter().find_map(|l| l.strip_prefix("open ")).expect("the door's page was told of the stream").split(' ').next().unwrap().parse().unwrap();
        // a frame from the page reaches the door's page, and one from the door's page reaches this one
        assert!(send_in(reg, id, data_encoding::BASE64.encode(b"sealed record"), true));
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
        assert!(!send_in(reg, id, "late".into(), false), "a closed socket takes nothing");
        assert_eq!(held(reg), 0, "and its place is free");
    }

    #[test]
    fn a_message_too_large_or_not_base64_is_not_sent_and_an_unknown_socket_takes_nothing() {
        let reg = registry();
        assert!(!send_in(reg, u32::MAX, "x".into(), false));
        assert!(!send_in(reg, u32::MAX, "x".into(), true));
        assert!(!send_in(reg, 1, "x".repeat(MAX_MESSAGE + 1), false));
        assert!(!send_in(reg, 1, "!!not base64!!".into(), true));
        assert!(!send_in(reg, 1, data_encoding::BASE64.encode(&vec![0u8; MAX_PAYLOAD + 1]), true));
    }

    #[test]
    fn letting_go_closes_the_socket_at_once_and_frees_its_place() {
        let reg = registry();
        let (door, heard, token) = door_with_device();
        let page = Page::default();
        let id = open(reg, door.addr(), url(&door), DIAL, page.heard()).unwrap();
        assert!(send_in(reg, id, hello(&token), false));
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
        assert!(open(reg, addr, format!("ws://{addr}/relay/v1/hosts/{HOST}/phone"), DIAL, |_| true).is_err());
        assert_eq!(held(reg), 0);
    }

    #[test]
    fn an_upgrade_that_never_finishes_gives_up_within_the_dial_time() {
        // a listener that accepts and says nothing: the upgrade cannot finish, and the dial must not hang
        let reg = registry();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let started = Instant::now();
        let result = open(reg, addr, format!("ws://{addr}/relay/v1/hosts/{HOST}/phone"), Duration::from_millis(300), |_| true);
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(2), "took {:?}", started.elapsed());
        assert_eq!(held(reg), 0);
        drop(listener);
    }

    #[test]
    fn a_door_that_turns_a_device_away_ends_the_socket_without_a_word() {
        let reg = registry();
        let (door, _heard, _token) = door_with_device();
        let page = Page::default();
        let id = open(reg, door.addr(), url(&door), DIAL, page.heard()).unwrap();
        // a device the door does not know: the local door says nothing, and the socket just ends
        let stranger = json!({"t": "hello", "v": 1, "device": "11111111-2222-3333-4444-555555555555", "token": token().0}).to_string();
        assert!(send_in(reg, id, stranger, false));
        let events = page.wait(1);
        assert_eq!(events, vec![json!({"t": "close", "code": 1006})], "no text, no close code from the door");
    }
}
