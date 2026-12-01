//! Native client only. Page output credit is forwarded explicitly; receipt on this socket grants no credit.
use super::door::{self, Incoming};
use super::messages::{self, Envelope, Health, Message};
use super::records::*;
use std::collections::HashMap;
use std::io::{self, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, Weak};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

pub fn session_id(key: u32) -> String {
    let random = super::os::random();
    let suffix: String = random[..8].iter().map(|b| format!("{b:02x}")).collect();
    format!("s{key}-{suffix}")
}
fn failed() -> String {
    "terminal helper unavailable".into()
}
type Sink = Arc<Mutex<Box<dyn FnMut(crate::sessions::Output) + Send>>>;
type Reply = mpsc::SyncSender<Result<Message, String>>;
struct Inner {
    write: Mutex<UnixStream>,
    serial: Mutex<()>,
    waiting: Mutex<Option<Reply>>,
    sinks: Mutex<HashMap<String, Sink>>,
    dead: AtomicBool,
    io: AtomicU64,
}
impl Drop for Inner {
    fn drop(&mut self) {
        if let Ok(stream) = self.write.get_mut() {
            let _ = stream.shutdown(std::net::Shutdown::Both);
        }
    }
}
pub struct Client {
    inner: Arc<Inner>,
    /// What the daemon said of its own context in `hello-ack`. It asks once, as it starts, so it holds for the connection.
    health: Health,
}
impl Client {
    pub fn connect(path: &Path, key: Zeroizing<[u8; 32]>) -> Result<Arc<Self>, String> {
        let (stream, health) = door::connect_app_health(path, key).map_err(|_| failed())?;
        Self::from_stream_with(stream, health)
    }
    #[cfg(test)]
    pub(crate) fn from_stream(stream: UnixStream) -> Result<Arc<Self>, String> {
        Self::from_stream_with(stream, Health::Healthy)
    }
    pub(crate) fn from_stream_with(stream: UnixStream, health: Health) -> Result<Arc<Self>, String> {
        stream.set_nonblocking(true).map_err(|_| failed())?;
        let read = stream.try_clone().map_err(|_| failed())?;
        let inner = Arc::new(Inner {
            write: Mutex::new(stream),
            serial: Mutex::new(()),
            waiting: Mutex::new(None),
            sinks: Mutex::new(HashMap::new()),
            dead: AtomicBool::new(false),
            io: AtomicU64::new(0),
        });
        let weak = Arc::downgrade(&inner);
        std::thread::Builder::new()
            .name("manut-daemon-output".into())
            .spawn(move || read_loop(read, weak))
            .map_err(|_| failed())?;
        Ok(Arc::new(Self { inner, health }))
    }
    pub fn alive(&self) -> bool {
        !self.inner.dead.load(Ordering::Acquire)
    }
    /// A degraded daemon is still this app's own and keeps everything it holds. The value decides only where new terminals
    /// go and what the page says (rule S9).
    pub fn health(&self) -> Health {
        self.health
    }
    pub fn io(&self) -> u64 {
        self.inner.io.load(Ordering::Relaxed)
    }
    pub fn send(&self, message: Message, tail: &[u8]) -> Result<(), String> {
        // A page can finish drawing old bytes after timeout/takeover. Do not send that terminal's late credit,
        // resize or input after its sink has been detached, or turn it into a refusal for unrelated sessions.
        if let Message::Input { id } | Message::Ack { id, .. } | Message::Resize { id, .. } =
            &message
        {
            if !self.inner.sinks.lock().unwrap().contains_key(id) {
                return Err("terminal session detached".into());
            }
        }
        if !self.alive() {
            return Err(failed());
        }
        let bytes = messages::encode(
            &Envelope {
                protocol: Version,
                message,
            },
            tail,
        )
        .map_err(|_| failed())?;
        let mut stream = self.inner.write.lock().map_err(|_| failed())?;
        let until = Instant::now() + Duration::from_secs(3);
        let mut offset = 0;
        while offset < bytes.len() {
            match stream.write(&bytes[offset..]) {
                Ok(n) if n > 0 => offset += n,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                Err(e) if e.kind() == io::ErrorKind::WouldBlock && Instant::now() < until => {
                    std::thread::sleep(Duration::from_millis(2))
                }
                _ => {
                    self.inner.dead.store(true, Ordering::Release);
                    let _ = stream.shutdown(std::net::Shutdown::Both);
                    return Err(failed());
                }
            }
        }
        Ok(())
    }
    fn request(&self, message: Message) -> Result<Message, String> {
        let _serial = self.inner.serial.lock().map_err(|_| failed())?;
        let (tx, rx) = mpsc::sync_channel(1);
        *self.inner.waiting.lock().unwrap() = Some(tx);
        if let Err(e) = self.send(message, &[]) {
            self.inner.waiting.lock().unwrap().take();
            return Err(e);
        }
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(reply) => reply,
            Err(_) => {
                self.inner.dead.store(true, Ordering::Release);
                self.inner.waiting.lock().unwrap().take();
                Err(failed())
            }
        }
    }
    pub fn open<F>(&self, request: messages::OpenRequest, sink: F) -> Result<SessionRecord, String>
    where
        F: FnMut(crate::sessions::Output) + Send + 'static,
    {
        let id = request.id.clone();
        self.inner
            .sinks
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(Mutex::new(Box::new(sink))));
        match self.request(Message::Open { request }) {
            Ok(Message::OpenOk { session }) if session.id == id => Ok(session),
            _ => {
                self.inner.sinks.lock().unwrap().remove(&id);
                Err(failed())
            }
        }
    }
    pub fn list(&self) -> Result<Vec<SessionRecord>, String> {
        match self.request(Message::List {})? {
            Message::ListReply { sessions } => Ok(sessions),
            _ => Err(failed()),
        }
    }
    pub fn foreground(&self, id: &str) -> Option<u32> {
        match self.request(Message::Foreground { id: id.into() }).ok()? {
            Message::ForegroundReply { id: reply, pid } if reply == id => pid,
            _ => None,
        }
    }
    pub fn close(&self, id: &str) {
        let _ = self.request(Message::Close {
            id: id.into(),
            signal: messages::CloseSignal::Hangup,
        });
        self.inner.sinks.lock().unwrap().remove(id);
    }
    /// Hang up one session at a person's press (Stop everything, a degraded helper's Restart) and leave its sink in place,
    /// so the page hears the session's own `exit` and shows the row ended. True when the daemon answered `closed`.
    pub fn hang_up(&self, id: &str) -> bool {
        matches!(
            self.request(Message::Close {
                id: id.into(),
                signal: messages::CloseSignal::Hangup,
            }),
            Ok(Message::Closed { .. })
        )
    }
    /// Ask a daemon that holds no running terminal to end. One that does refuses with `busy`, which fails this connection
    /// as every refusal does (the session stays in the daemon, and a later connection reaches it); one that is empty exits,
    /// which ends the connection. True when the connection has ended.
    pub fn shutdown(&self) -> bool {
        let _ = self.request(Message::Shutdown {});
        let until = Instant::now() + Duration::from_secs(2);
        while self.alive() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(5));
        }
        !self.alive()
    }
    pub fn detach(&self, id: &str) -> Result<(), String> {
        if self.inner.sinks.lock().unwrap().remove(id).is_some() {
            self.send(Message::Detach { id: id.into() }, &[])?;
        }
        Ok(())
    }
    /// 153f supplies a fresh terminal and handles the modes before releasing its queued replay to xterm.
    pub fn attach<F>(&self, id: &str, sink: F) -> Result<Message, String>
    where
        F: FnMut(crate::sessions::Output) + Send + 'static,
    {
        self.inner
            .sinks
            .lock()
            .unwrap()
            .insert(id.into(), Arc::new(Mutex::new(Box::new(sink))));
        self.request(Message::Attach {
            id: id.into(),
            replay: true,
        })
    }
}
fn read_loop(mut stream: UnixStream, weak: Weak<Inner>) {
    let mut input = Incoming::new();
    loop {
        let Some(inner) = weak.upgrade() else { break };
        if inner.dead.load(Ordering::Acquire) {
            break;
        }
        match input.read(&mut stream) {
            Ok(Some(bytes)) => {
                let Ok((envelope, tail)) = messages::decode(&bytes) else {
                    inner.dead.store(true, Ordering::Release);
                    break;
                };
                inner.io.fetch_add(1, Ordering::Relaxed);
                match envelope.message {
                    Message::Output { id, .. } => {
                        let sink = inner.sinks.lock().unwrap().get(&id).cloned();
                        if let Some(sink) = sink {
                            (sink.lock().unwrap())(crate::sessions::Output::Data(tail.to_vec()));
                        }
                    }
                    Message::Exit { id, code } => {
                        let sink = inner.sinks.lock().unwrap().remove(&id);
                        if let Some(sink) = sink {
                            (sink.lock().unwrap())(crate::sessions::Output::Exit(
                                code.and_then(|n| n.try_into().ok()),
                            ));
                        }
                    }
                    Message::Detach { id } => {
                        inner.sinks.lock().unwrap().remove(&id);
                    }
                    Message::Error { .. } => {
                        // Without wire request ids an asynchronous refusal cannot be attributed to a later request.
                        // Fail the connection instead of accidentally treating another command's reply as success.
                        inner.dead.store(true, Ordering::Release);
                        break;
                    }
                    reply => {
                        if let Some(tx) = inner.waiting.lock().unwrap().take() {
                            let _ = tx.send(Ok(reply));
                        }
                    }
                }
            }
            Ok(None) => {
                drop(inner);
                std::thread::sleep(Duration::from_millis(2));
            }
            Err(_) => {
                inner.dead.store(true, Ordering::Release);
                break;
            }
        }
    }
    let _ = stream.shutdown(std::net::Shutdown::Both);
    if let Some(inner) = weak.upgrade() {
        inner.dead.store(true, Ordering::Release);
        if let Some(tx) = inner.waiting.lock().unwrap().take() {
            let _ = tx.send(Err(failed()));
        }
        let sinks = std::mem::take(&mut *inner.sinks.lock().unwrap());
        for sink in sinks.into_values() {
            (sink.lock().unwrap())(crate::sessions::Output::Exit(None));
        }
    }
}

/// One app launch gets two start attempts. A refused foreign/held daemon is never replaced or signalled.
pub struct Backend {
    home: PathBuf,
    client: Option<Arc<Client>>,
    attempts: u8,
    /// An empty degraded helper has been replaced once since the last press: a fresh one that is degraded too is not
    /// replaced again, since asking again would only repeat the answer and each ask costs a start.
    replaced: bool,
}
impl Backend {
    pub fn new(home: PathBuf) -> Self {
        Self {
            home,
            client: None,
            attempts: 0,
            replaced: false,
        }
    }
    #[cfg(test)]
    pub fn connected(client: Arc<Client>) -> Self {
        Self {
            home: PathBuf::new(),
            client: Some(client),
            attempts: 2,
            replaced: false,
        }
    }
    /// The connection this launch already has, if it is still up. It never connects, starts or replaces anything, so a
    /// status read is read only.
    pub fn live(&self) -> Option<Arc<Client>> {
        self.client.as_ref().filter(|c| c.alive()).cloned()
    }
    /// After a person's Stop everything or a degraded helper's Restart: the helper is gone, so the next kept terminal may
    /// start a fresh one. The press is a new decision, so the failed-start count and the one replacement begin again.
    pub fn reset(&mut self) {
        self.client = None;
        self.attempts = 0;
        self.replaced = false;
    }
    /// The helper to attach to terminals it already keeps. A degraded helper is still this app's own and keeps what it holds,
    /// so it is reached all the same: only a new terminal is kept from it (`get`).
    pub fn get_existing(&mut self) -> Option<Arc<Client>> {
        if self.client.is_none() {
            self.client = self.reach();
        }
        self.client.clone().filter(|c| c.alive())
    }
    /// The helper for a new kept terminal, or none (the terminal then runs in the app, as it does with the switch off).
    pub fn get(&mut self) -> Option<Arc<Client>> {
        let client = self.get_existing()?;
        if client.health() == Health::Healthy {
            return Some(client);
        }
        self.degraded(client)
    }
    /// A degraded helper keeps what it holds, because nothing ends on a health result (rule S9), and is given nothing new:
    /// a terminal started in it would have the broken certificate check the person was told of. While it keeps any
    /// running terminal, new ones run in the app. When it keeps none there is nothing to protect, so it is asked to end (it
    /// refuses while a terminal runs) and one fresh start is made from this app's own context, which is the attended one.
    fn degraded(&mut self, client: Arc<Client>) -> Option<Arc<Client>> {
        if self.replaced {
            return None;
        }
        let running = client
            .list()
            .ok()?
            .iter()
            .filter(|r| matches!(r.status, SessionState::Running {}))
            .count();
        if running > 0 || !client.shutdown() {
            return None;
        }
        self.replaced = true;
        self.client = self.reach();
        let fresh = self.client.clone()?;
        (fresh.alive() && fresh.health() == Health::Healthy).then_some(fresh)
    }
    /// Connect to the daemon that is there, or start one (two tries for each launch). The new connection is the caller's
    /// to keep.
    fn reach(&mut self) -> Option<Arc<Client>> {
        if self.attempts >= 2
            || crate::app_store::APP_STORE
            || !super::settings::enabled(&self.home)
        {
            return None;
        }
        let key = match key() {
            Ok(key) => key,
            Err(_) => {
                self.attempts = 2;
                return None;
            }
        };
        let primary = self.home.join(".manut/term-daemon");
        let paths = [primary.clone(), super::os::fallback()];
        for path in &paths {
            if let Ok(client) = Client::connect(path, Zeroizing::new(*key)) {
                return Some(client);
            }
        }
        // The spawned daemon owns the lock and stale-socket decision. A failed proof never grants the app
        // replacement or signalling authority, and a valid unheld stale socket must remain recoverable.
        let exe = std::env::current_exe().ok()?;
        while self.attempts < 2 {
            self.attempts += 1;
            let Ok(pid) = door::spawn(&exe, &primary, &key) else {
                continue;
            };
            std::thread::spawn(move || super::os::reap(pid));
            let until = Instant::now() + Duration::from_secs(5);
            while Instant::now() < until {
                for path in &paths {
                    if let Ok(client) = Client::connect(path, Zeroizing::new(*key)) {
                        return Some(client);
                    }
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        None
    }
}
fn key() -> Result<Zeroizing<[u8; 32]>, String> {
    // Reuse the existing generic-password boundary; malformed existing material is never silently replaced.
    use crate::api_link::mac::{default_keychain, read_item, write_item};
    static LOCK: Mutex<()> = Mutex::new(());
    let _lock = LOCK.lock().unwrap();
    let store = default_keychain()?;
    if let Some(value) = read_item(&store, "term-daemon").map_err(String::from)? {
        if value.len() != 64 {
            return Err(failed());
        }
        let mut bytes = Zeroizing::new([0; 32]);
        for (i, pair) in value.as_bytes().chunks_exact(2).enumerate() {
            let digit = |b: u8| match b {
                b'0'..=b'9' => Some(b - b'0'),
                b'a'..=b'f' => Some(b - b'a' + 10),
                _ => None,
            };
            bytes[i] =
                digit(pair[0]).ok_or_else(failed)? * 16 + digit(pair[1]).ok_or_else(failed)?;
        }
        return Ok(bytes);
    }
    let mut bytes = Zeroizing::new([0; 32]);
    bytes[..16].copy_from_slice(&super::os::random());
    bytes[16..].copy_from_slice(&super::os::random());
    let mut text = Zeroizing::new(String::with_capacity(64));
    use std::fmt::Write as _;
    for b in bytes.iter() {
        write!(&mut *text, "{b:02x}").map_err(|_| failed())?;
    }
    write_item(&store, "term-daemon", &text).map_err(String::from)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::super::terminals::{test_client, tests::request};
    use super::*;
    #[test]
    fn same_app_can_detach_and_reattach_and_polling_closed_ids_does_not_disconnect_others() {
        let client = test_client();
        let a = client
            .open(request(1, "printf 'first\\n'; read end", true), |_| {})
            .unwrap();
        let b = client.open(request(2, "read end", true), |_| {}).unwrap();
        let output = Arc::new(Mutex::new(Vec::<u8>::new()));
        let seen = output.clone();
        let reply = client
            .attach(&a.id, move |o| {
                if let crate::sessions::Output::Data(bytes) = o {
                    seen.lock().unwrap().extend(bytes);
                }
            })
            .unwrap();
        assert!(matches!(reply, Message::ReplayEnd { .. }));
        client
            .send(Message::Input { id: a.id.clone() }, b"done\n")
            .unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        while !String::from_utf8_lossy(&output.lock().unwrap()).contains("first") {
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(5));
        }
        client.detach(&b.id).unwrap();
        client.detach(&b.id).unwrap();
        assert!(client
            .send(
                Message::Ack {
                    id: b.id.clone(),
                    bytes: 1
                },
                &[]
            )
            .is_err());
        assert!(client
            .send(Message::Input { id: b.id.clone() }, b"late\n")
            .is_err());
        assert_eq!(client.foreground(&b.id), None);
        assert!(client.alive());
        assert_eq!(client.list().unwrap().len(), 2);
        client.close("missing-0123456789abcdef");
        assert!(
            client.alive(),
            "closing an evicted tombstone disconnected another terminal"
        );
        assert_eq!(client.list().unwrap().len(), 2);
        client.close(&b.id);
    }
}
