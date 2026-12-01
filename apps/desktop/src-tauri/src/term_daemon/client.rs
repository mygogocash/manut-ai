//! Native client only. Page output credit is forwarded explicitly; receipt on this socket grants no credit.
use super::door::{self, Incoming};
use super::messages::{self, Envelope, Message};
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
/// Input frames stay well under the 1 MiB frame cap. A refused frame ends the whole connection (the error has no
/// request id), so the app checks every limit before it sends rather than learning it from the daemon.
const LANE_PART: usize = 512 * 1024;
/// A reconstruction entry is never split: it travels as one frame's last bytes.
pub const LANE_TAPE_MAX: usize = super::MAX_FRAME - 4096;
/// Half the daemon's lane queue, so one earlier input the agent has not read yet still leaves room.
pub const LANE_INPUT_MAX: usize = super::terminals::LANE_INPUT_BYTES / 2;
const LANE_ATTACH_WAIT: Duration = Duration::from_secs(60);
fn failed() -> String {
    "terminal helper unavailable".into()
}
type Sink = Arc<Mutex<Box<dyn FnMut(crate::sessions::Output) + Send>>>;
#[derive(Debug)]
pub enum LaneOut {
    Data(Stream, Vec<u8>),
    ReplayEnd { complete: bool },
    Exit(Option<i32>),
    Unavailable,
}
type LaneSink = Arc<Mutex<Box<dyn FnMut(LaneOut) + Send>>>;
type Reply = mpsc::SyncSender<Result<Message, String>>;
struct Inner {
    write: Mutex<UnixStream>,
    serial: Mutex<()>,
    waiting: Mutex<Option<Reply>>,
    sinks: Mutex<HashMap<String, Sink>>,
    lanes: Mutex<HashMap<String, LaneSink>>,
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
}
impl Client {
    pub fn connect(path: &Path, key: Zeroizing<[u8; 32]>) -> Result<Arc<Self>, String> {
        Self::from_stream(door::connect_app(path, key).map_err(|_| failed())?)
    }
    pub(crate) fn from_stream(stream: UnixStream) -> Result<Arc<Self>, String> {
        stream.set_nonblocking(true).map_err(|_| failed())?;
        let read = stream.try_clone().map_err(|_| failed())?;
        let inner = Arc::new(Inner {
            write: Mutex::new(stream),
            serial: Mutex::new(()),
            waiting: Mutex::new(None),
            sinks: Mutex::new(HashMap::new()),
            lanes: Mutex::new(HashMap::new()),
            dead: AtomicBool::new(false),
            io: AtomicU64::new(0),
        });
        let weak = Arc::downgrade(&inner);
        std::thread::Builder::new()
            .name("manut-daemon-output".into())
            .spawn(move || read_loop(read, weak))
            .map_err(|_| failed())?;
        Ok(Arc::new(Self { inner }))
    }
    pub fn alive(&self) -> bool {
        !self.inner.dead.load(Ordering::Acquire)
    }
    pub fn io(&self) -> u64 {
        self.inner.io.load(Ordering::Relaxed)
    }
    pub fn send(&self, message: Message, tail: &[u8]) -> Result<(), String> {
        // A page can finish drawing old bytes after timeout/takeover. Do not send that terminal's late credit,
        // resize or input after its sink has been detached, or turn it into a refusal for unrelated sessions.
        if let Message::Input { id, .. } | Message::Ack { id, .. } | Message::Resize { id, .. } =
            &message
        {
            if !self.inner.sinks.lock().unwrap().contains_key(id)
                && !self.inner.lanes.lock().unwrap().contains_key(id)
            {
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
        self.request_within(message, Duration::from_secs(5))
    }
    fn request_within(&self, message: Message, wait: Duration) -> Result<Message, String> {
        let _serial = self.inner.serial.lock().map_err(|_| failed())?;
        let (tx, rx) = mpsc::sync_channel(1);
        *self.inner.waiting.lock().unwrap() = Some(tx);
        if let Err(e) = self.send(message, &[]) {
            self.inner.waiting.lock().unwrap().take();
            return Err(e);
        }
        match rx.recv_timeout(wait) {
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
        let _ = self.close_checked(id);
    }
    pub fn close_checked(&self, id: &str) -> Result<(), String> {
        match self.request(Message::Close {
            id: id.into(),
            signal: messages::CloseSignal::Hangup,
        })? {
            Message::Closed { id: reply } if reply == id => {},
            _ => return Err(failed()),
        }
        self.inner.sinks.lock().unwrap().remove(id);
        self.inner.lanes.lock().unwrap().remove(id);
        Ok(())
    }
    pub fn detach(&self, id: &str) -> Result<(), String> {
        let terminal = self.inner.sinks.lock().unwrap().remove(id).is_some();
        let lane = self.inner.lanes.lock().unwrap().remove(id).is_some();
        if terminal || lane {
            self.send(Message::Detach { id: id.into() }, &[])?;
        }
        Ok(())
    }
    pub fn open_lane<F>(
        &self,
        request: messages::OpenRequest,
        sink: F,
    ) -> Result<SessionRecord, String>
    where
        F: FnMut(LaneOut) + Send + 'static,
    {
        let id = request.id.clone();
        self.inner
            .lanes
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(Mutex::new(Box::new(sink))));
        match self.request(Message::Open { request }) {
            Ok(Message::OpenOk { session }) if session.id == id => Ok(session),
            _ => {
                self.inner.lanes.lock().unwrap().remove(&id);
                Err(failed())
            }
        }
    }
    pub fn attach_lane<F>(&self, id: &str, sink: F) -> Result<Message, String>
    where
        F: FnMut(LaneOut) + Send + 'static,
    {
        self.inner
            .lanes
            .lock()
            .unwrap()
            .insert(id.into(), Arc::new(Mutex::new(Box::new(sink))));
        // The reply comes after the replay has run through a fresh adapter on the reading thread. Up to 16 MiB of a
        // lane's output can take longer than a plain request's five seconds, and a timeout would end the connection.
        let result = self.request_within(
            Message::Attach {
                id: id.into(),
                replay: true,
            },
            LANE_ATTACH_WAIT,
        );
        if result.is_err() {
            self.inner.lanes.lock().unwrap().remove(id);
        }
        result
    }
    /// One logical lane input: its bytes in bounded frames, then its reconstruction entry as the last frame's last
    /// bytes. The daemon keeps the entry only after every byte before it reached the agent, so an input dropped by
    /// a detach never appears in a later replay.
    pub fn lane_input(&self, id: &str, bytes: &[u8], tape: &[u8]) -> Result<(), String> {
        if bytes.len().saturating_add(tape.len()) > LANE_INPUT_MAX || tape.len() > LANE_TAPE_MAX {
            return Err("lane input is too large for the terminal helper".into());
        }
        if bytes.is_empty() && tape.is_empty() {
            return Ok(());
        }
        let mut frames: Vec<(&[u8], &[u8])> = bytes.chunks(LANE_PART).map(|part| (part, &[][..])).collect();
        match frames.last_mut() {
            Some(last) if last.0.len() + tape.len() <= LANE_PART => last.1 = tape,
            _ => frames.push((&[], tape)),
        }
        for (part, entry) in frames {
            let mut tail = Zeroizing::new(Vec::with_capacity(part.len() + entry.len()));
            tail.extend_from_slice(part);
            tail.extend_from_slice(entry);
            self.send(
                Message::Input {
                    id: id.into(),
                    tape: entry.len() as u32,
                },
                &tail,
            )?;
        }
        Ok(())
    }
    pub fn ack(&self, id: &str, bytes: u64) {
        let _ = self.send(
            Message::Ack {
                id: id.into(),
                bytes,
            },
            &[],
        );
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
        let held = input.held();
        match input.read(&mut stream) {
            Ok(Some(bytes)) => {
                let Ok((envelope, tail)) = messages::decode(&bytes) else {
                    inner.dead.store(true, Ordering::Release);
                    break;
                };
                inner.io.fetch_add(1, Ordering::Relaxed);
                match envelope.message {
                    Message::Output { id, stream } => {
                        let lane = inner.lanes.lock().unwrap().get(&id).cloned();
                        if let Some(sink) = lane {
                            (sink.lock().unwrap())(LaneOut::Data(stream, tail.to_vec()));
                            continue;
                        }

                        let sink = inner.sinks.lock().unwrap().get(&id).cloned();
                        if let Some(sink) = sink {
                            (sink.lock().unwrap())(crate::sessions::Output::Data(tail.to_vec()));
                        }
                    }
                    Message::Exit { id, code } => {
                        let lane = inner.lanes.lock().unwrap().remove(&id);
                        if let Some(sink) = lane {
                            (sink.lock().unwrap())(LaneOut::Exit(code));
                            continue;
                        }

                        let sink = inner.sinks.lock().unwrap().remove(&id);
                        if let Some(sink) = sink {
                            (sink.lock().unwrap())(crate::sessions::Output::Exit(
                                code.and_then(|n| n.try_into().ok()),
                            ));
                        }
                    }
                    Message::ReplayEnd {
                        id,
                        dropped,
                        complete,
                        modes,
                    } => {
                        let lane = inner.lanes.lock().unwrap().get(&id).cloned();
                        if let Some(sink) = lane {
                            (sink.lock().unwrap())(LaneOut::ReplayEnd { complete });
                        }
                        if let Some(tx) = inner.waiting.lock().unwrap().take() {
                            let _ = tx.send(Ok(Message::ReplayEnd {
                                id,
                                dropped,
                                complete,
                                modes,
                            }));
                        }
                    }
                    Message::Detach { id } => {
                        let lane = inner.lanes.lock().unwrap().remove(&id);
                        if let Some(sink) = lane { (sink.lock().unwrap())(LaneOut::Unavailable); }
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
            // A frame larger than one read's chunk (most output, and a lane's whole replay) arrives over many calls:
            // wait only when a call found nothing, or a 64 KiB frame would cost sixteen sleeps.
            Ok(None) if input.held() != held => {}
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
        let lanes = std::mem::take(&mut *inner.lanes.lock().unwrap());
        for sink in lanes.into_values() {
            (sink.lock().unwrap())(LaneOut::Unavailable);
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
}
impl Backend {
    pub fn new(home: PathBuf) -> Self {
        Self {
            home,
            client: None,
            attempts: 0,
        }
    }
    #[cfg(test)]
    pub fn connected(client: Arc<Client>) -> Self {
        Self {
            home: PathBuf::new(),
            client: Some(client),
            attempts: 2,
        }
    }
    pub fn get(&mut self) -> Option<Arc<Client>> {
        if let Some(client) = &self.client {
            return client.alive().then(|| client.clone());
        }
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
        let signed = super::os::signed_handover();
        for path in &paths {
            if let Ok(connection) = door::connect_update(path, Zeroizing::new(*key), false, signed)
            {
                let stream = if connection.lock.version == super::app_version() {
                    connection.stream
                } else {
                    // A failed update is retried only by a new app launch. It never grants kill authority.
                    self.attempts = 2;
                    super::settings::HANDOVER_PENDING.store(true, Ordering::Release);
                    if !signed || !connection.handover {
                        return None;
                    }
                    let exe = std::env::current_exe().ok()?;
                    let stream = super::handover::upgrade(
                        connection.stream,
                        &key,
                        |material| {
                            let pid = super::os::spawn_successor(&exe, path, material)?;
                            std::thread::spawn(move || super::os::reap(pid));
                            Ok(())
                        },
                        || {
                            // Metadata polling consumes no prepared socket. Connect only after S owns the lock.
                            door::inspect(path)?;
                            door::connect_app(path, Zeroizing::new(*key))
                        },
                    )
                    .ok()?;
                    super::settings::HANDOVER_PENDING.store(false, Ordering::Release);
                    stream
                };
                let client = Client::from_stream(stream).ok()?;
                self.client = Some(client.clone());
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
                        self.client = Some(client.clone());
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
            .send(
                Message::Input { id: a.id.clone(), tape: 0 },
                b"done\n",
            )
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
            .send(
                Message::Input { id: b.id.clone(), tape: 0 },
                b"late\n"
            )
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
