//! Native client only. Page output credit is forwarded explicitly; receipt on this socket grants no credit.
use super::door::{self, Incoming};
use super::messages::{self, Envelope, Health, Message};
use super::records::*;
use std::collections::{HashMap, HashSet};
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
    /// The connection ended under the lane.
    Unavailable,
    /// The helper let this lane go to another attach (a `detach` frame). Said apart from [`LaneOut::Unavailable`] because a
    /// connection that happens to end while this is delivered must still not make the lane one to reconnect (item 267).
    Released,
}
type LaneSink = Arc<Mutex<Box<dyn FnMut(LaneOut) + Send>>>;
type Reply = mpsc::SyncSender<Result<Message, String>>;

/// What the reader thread has filed for a session the page is attaching. The replay is whatever `output` frames come
/// before that session's `replay_end`, so the thread, which sees the frames in the order the helper wrote them, is the one
/// place that can cut between replay and live output without a race.
enum Replay {
    /// Before `replay_end`: each frame is replay, and none reaches the session's sink.
    Collecting(Vec<Vec<u8>>),
    /// After it: later frames are live output and go to the sink, while the frames already filed wait for the attach.
    Done(Vec<Vec<u8>>),
}

struct Inner {
    write: Mutex<UnixStream>,
    serial: Mutex<()>,
    waiting: Mutex<Option<Reply>>,
    sinks: Mutex<HashMap<String, Sink>>,
    lanes: Mutex<HashMap<String, LaneSink>>,
    replay: Mutex<HashMap<String, Replay>>,
    /// Programs this connection closed that the helper may still list while it hangs them up. The helper refuses to attach one of
    /// those (`busy`), and a refusal fails the whole connection, so none of them is ever attached again (item 153f).
    closing: Mutex<HashSet<String>>,
    dead: AtomicBool,
    io: AtomicU64,
    /// What runs once the connection has ended, after every sink heard it (item 267): the lanes' reconnect. `None` once the end
    /// has been told, so a hook given later runs at once instead of waiting for an end that already came.
    on_end: Mutex<Option<Vec<EndHook>>>,
    /// Whether a hook was given already: the lanes' reconnect is asked for once a connection, however many lanes share it.
    watched: AtomicBool,
    /// What runs when the helper reports that a program ended, by the helper's id for it (the release of an MCP file the program
    /// reads, item 214). Only the helper's own `exit` runs one: the synthetic ends a sink hears (the connection's, a page that
    /// reloads and is told its terminal went on elsewhere) say nothing about the program, which keeps running then.
    process_ends: Mutex<HashMap<String, EndHook>>,
}
type EndHook = Box<dyn FnOnce() + Send>;

/// What attaching a kept terminal for the page gives back: its record, the screen's replay in the order the helper sent
/// it, the modes at the moment of attach and how many bytes the helper's ring had already dropped. Nothing here is a
/// frame, a path of the helper or a descriptor.
pub struct Attached {
    pub record: SessionRecord,
    pub replay: Vec<Vec<u8>>,
    pub modes: super::modes::TerminalModesSnapshot,
    pub dropped: u64,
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
            lanes: Mutex::new(HashMap::new()),
            replay: Mutex::new(HashMap::new()),
            closing: Mutex::new(HashSet::new()),
            dead: AtomicBool::new(false),
            io: AtomicU64::new(0),
            on_end: Mutex::new(Some(Vec::new())),
            watched: AtomicBool::new(false),
            process_ends: Mutex::new(HashMap::new()),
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
    /// Runs `hook` once this connection has ended and every lane and terminal on it has heard so, on the thread that read it,
    /// or at once when it has ended already. Only the first hook given to a connection is kept (true when this one was): the
    /// lanes' reconnect (item 267) is asked for once, whichever lane on the connection asked first. A connection this app let go
    /// of on purpose (it dropped every handle) ends without telling anyone, so a quit never reconnects.
    pub fn on_end_once(&self, hook: impl FnOnce() + Send + 'static) -> bool {
        if self.inner.watched.swap(true, Ordering::AcqRel) {
            return false;
        }
        let mut hooks = self.inner.on_end.lock().unwrap();
        match hooks.as_mut() {
            Some(waiting) => waiting.push(Box::new(hook)),
            None => {
                drop(hooks);
                hook();
            }
        }
        true
    }
    /// Whether a hook waits for this connection's end ([`Client::on_end_once`]): a lane told of that end then waits for its
    /// reconnect instead of saying at once that it runs without history.
    pub fn watched(&self) -> bool {
        self.inner.watched.load(Ordering::Acquire)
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
        self.inner.closing.lock().unwrap().insert(id.into());
        self.inner.sinks.lock().unwrap().remove(id);
        self.inner.lanes.lock().unwrap().remove(id);
        Ok(())
    }
    /// Run `ended` once when the helper reports that the program of session `id` ended. A hang-up the helper answered runs it
    /// too (the program was signalled). A lost connection or a page's detach does not: the program runs on.
    pub fn on_process_end(&self, id: &str, ended: impl FnOnce() + Send + 'static) {
        self.inner.process_ends.lock().unwrap().insert(id.into(), Box::new(ended));
    }

    /// Hang up one session at a person's press (Stop everything, a degraded helper's Restart). When the helper answers
    /// `closed`, the page's terminal or lane for it hears that it ended, and its sink goes: the helper lets the app go of a
    /// session before it signals it, so no `exit` of its own would ever come, and the app's count of what runs would stay where
    /// it was (153i review). A lane would otherwise hear only the connection's end after the empty helper exits, and show
    /// "Running without history" for an agent that was stopped (train 18 review). True when the helper answered `closed`.
    pub fn hang_up(&self, id: &str) -> bool {
        self.inner.closing.lock().unwrap().insert(id.into());
        let closed = matches!(
            self.request(Message::Close {
                id: id.into(),
                signal: messages::CloseSignal::Hangup,
            }),
            Ok(Message::Closed { .. })
        );
        if closed {
            let ended = self.inner.process_ends.lock().unwrap().remove(id);
            if let Some(ended) = ended {
                ended();
            }
            let sink = self.inner.sinks.lock().unwrap().remove(id);
            if let Some(sink) = sink {
                (sink.lock().unwrap())(crate::sessions::Output::Exit(None));
            }
            let lane = self.inner.lanes.lock().unwrap().remove(id);
            if let Some(lane) = lane {
                (lane.lock().unwrap())(LaneOut::Exit(None));
            }
        }
        closed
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
    /// Attach session `id` for a page that has a fresh terminal: the replay and the modes come back to the caller, and
    /// only the output that follows `replay_end` reaches `sink`, so the page can apply the modes and draw the replay
    /// before any live byte (153c's `attachFromDaemon`). The reader thread makes that cut, so there is no moment when
    /// live bytes can overtake it.
    ///
    /// The helper refuses an `attach` it cannot find, and a refusal fails this whole connection (an unanswered error
    /// cannot be told from the reply to a later request), so the id is looked up first: a session that is gone is
    /// `Err("gone")` and the connection is untouched.
    pub fn attach_page<F>(&self, id: &str, sink: F) -> Result<Attached, String>
    where
        F: FnMut(crate::sessions::Output) + Send + 'static,
    {
        // A page that reloaded still holds the old attachment here. Let go of it before asking for the list: the list's
        // reply cannot pass a frame the helper wrote for this session before it saw the detach, so none of those old
        // live bytes can be taken for the start of the replay. (They are in the ring as well, so the replay holds them
        // once.)
        let taken = self.inner.sinks.lock().unwrap().get(id).cloned();
        if let Some(old) = taken {
            self.detach(id)?;
            // The terminal that held it (a page that reloaded, or the bottom panel's tab) is told that it ended, so it never freezes
            // in silence: the program is the new terminal's now (item 153f).
            (old.lock().unwrap())(crate::sessions::Output::Exit(None));
        }
        let listed = self.list()?;
        // what is no longer listed has ended: nothing to keep refusing
        self.inner
            .closing
            .lock()
            .unwrap()
            .retain(|closed| listed.iter().any(|r| &r.id == closed));
        let record = listed
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| "gone".to_string())?;
        // A program this app closed may still be in its hang-up, when the helper answers an `attach` with `busy`, and an answer it
        // cannot attribute fails the connection and every terminal on it. It is refused here instead, before anything is sent.
        if self.inner.closing.lock().unwrap().contains(id) {
            return Err("closing".into());
        }
        // A lane (item 153h) is an agent on pipes whose every input goes through its adapter and approval-core. It is never a page's
        // terminal, whose bytes would reach the agent's standard input raw, so it is refused here, before anything is sent.
        if record.kind != SessionKind::Terminal {
            return Err("not a kept terminal".into());
        }
        self.inner
            .replay
            .lock()
            .unwrap()
            .insert(id.into(), Replay::Collecting(Vec::new()));
        let reply = self.attach(id, sink);
        let filed = self.inner.replay.lock().unwrap().remove(id);
        match reply {
            Ok(Message::ReplayEnd { dropped, modes, .. }) => {
                let replay = match filed {
                    Some(Replay::Done(chunks)) => chunks,
                    _ => Vec::new(),
                };
                let modes = match modes {
                    Some(record) => super::modes::TerminalModesSnapshot::decode(&record)
                        .map_err(|_| failed())?,
                    None => super::modes::TerminalModesSnapshot::default(),
                };
                Ok(Attached {
                    record,
                    replay,
                    modes,
                    dropped,
                })
            }
            _ => {
                self.inner.sinks.lock().unwrap().remove(id);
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
    /// The lower step of an attach: registers `sink`, asks, and returns the helper's `replay_end`. The caller must
    /// know the session exists (see [`Client::attach_page`]). The replay's own `output` frames reach `sink`.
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
                        // Before an attach's `replay_end` the frame is replay: it is filed for the attach, never sunk.
                        let filed = match inner.replay.lock().unwrap().get_mut(&id) {
                            Some(Replay::Collecting(chunks)) => {
                                chunks.push(tail.to_vec());
                                true
                            }
                            _ => false,
                        };
                        if filed {
                            continue;
                        }
                        let sink = inner.sinks.lock().unwrap().get(&id).cloned();
                        if let Some(sink) = sink {
                            (sink.lock().unwrap())(crate::sessions::Output::Data(tail.to_vec()));
                        }
                    }
                    Message::Exit { id, code } => {
                        let ended = inner.process_ends.lock().unwrap().remove(&id);
                        if let Some(ended) = ended {
                            ended();
                        }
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
                        {
                            // A page's terminal: from here the session's frames are live output. The cut is made here, on
                            // the one thread that reads the socket, before the next frame is looked at and before the
                            // attach hears its reply (item 153f).
                            let mut replays = inner.replay.lock().unwrap();
                            if let Some(Replay::Collecting(chunks)) = replays.remove(&id) {
                                replays.insert(id.clone(), Replay::Done(chunks));
                            }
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
                        if let Some(sink) = lane { (sink.lock().unwrap())(LaneOut::Released); }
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
            // wait only when a call found nothing, or a 64 KiB frame would cost sixteen sleeps. `read` takes one 8 KiB
            // chunk and answers None until the frame is whole; a wait of two milliseconds per chunk held a flood to 4 MB/s
            // on an idle Mac and to a crawl on a busy one (CI's, where a frame of 64 KiB took longer than the helper's
            // 30 second rule).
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
        // Only after every sink heard the end, so a reconnect never races a lane still being told its connection went.
        let hooks = inner.on_end.lock().unwrap().take().unwrap_or_default();
        drop(inner);
        for hook in hooks {
            hook();
        }
    }
}

/// One app launch gets two start attempts. A refused foreign/held daemon is never replaced or signalled.
pub struct Backend {
    home: PathBuf,
    client: Option<Arc<Client>>,
    attempts: u8,
    /// When a look for a running helper last failed (see [`Backend::existing`]).
    refused: Option<Instant>,
    /// An empty degraded helper has been replaced once since the last press: a fresh one that is degraded too is not
    /// replaced again, since asking again would only repeat the answer and each ask costs a start.
    replaced: bool,
    /// tests: how a redial reaches the helper, in place of its socket and the keychain's key
    #[cfg(test)]
    dialer: Option<Box<dyn FnMut() -> Option<Arc<Client>> + Send>>,
}
/// How long a refused look for a running helper is remembered.
const REFUSED_FOR: Duration = Duration::from_secs(30);
/// How long the lanes' reconnect (item 267) keeps trying to reach the helper after their connection ended: the ten seconds an
/// app gives a helper's socket to come back during a hand-over (`docs/terminal-daemon.md`, step 6).
pub const REDIAL_FOR: Duration = Duration::from_secs(10);
impl Backend {
    pub fn new(home: PathBuf) -> Self {
        Self {
            home,
            client: None,
            attempts: 0,
            refused: None,
            replaced: false,
            #[cfg(test)]
            dialer: None,
        }
    }
    #[cfg(test)]
    pub fn connected(client: Arc<Client>) -> Self {
        Self {
            home: PathBuf::new(),
            client: Some(client),
            attempts: 2,
            refused: None,
            replaced: false,
            dialer: None,
        }
    }
    /// tests: connected to `client`, and reaching the helper again through `dial` when a redial asks.
    #[cfg(test)]
    pub fn redialing(client: Arc<Client>, dial: impl FnMut() -> Option<Arc<Client>> + Send + 'static) -> Self {
        Self { dialer: Some(Box::new(dial)), ..Self::connected(client) }
    }
    /// One try at reaching again the helper whose connection `dead` was, for the lanes' reconnect (item 267). It never starts a
    /// helper and never hands one over: a helper that is not running any more took its lanes' history with it, and one started
    /// now would keep none of them, so only a helper already running, with the saved switch on, is connected to. A connection
    /// another reconnect has made since is used as it is while it serves; one that has ended too is dialed past, as `dead` would
    /// be (267b review: a second outage before the first one's lanes were all taken up left them waiting on it until the window
    /// closed). None when this backend was reset meanwhile (Stop everything, a degraded helper's Restart: the person ended what
    /// ran), when the switch is off, or when no helper answers this time.
    pub fn redial(&mut self, dead: &Arc<Client>) -> Option<Arc<Client>> {
        let current = self.client.clone()?;
        if !Arc::ptr_eq(&current, dead) && current.alive() {
            return Some(current);
        }
        #[cfg(test)]
        if let Some(dial) = self.dialer.as_mut() {
            let client = dial()?;
            self.client = Some(client.clone());
            return Some(client);
        }
        if crate::app_store::APP_STORE || !super::settings::enabled(&self.home) {
            return None;
        }
        let paths = [self.home.join(".manut/term-daemon"), super::os::fallback()];
        if !paths.iter().any(|p| super::door::inspect(p).is_ok()) {
            return None;
        }
        let key = key().ok()?;
        let client = paths.iter().find_map(|path| Client::connect(path, Zeroizing::new(*key)).ok())?;
        self.client = Some(client.clone());
        Some(client)
    }
    /// The helper this app is already connected to, or one that is already running and that the saved switch allows.
    /// Never starts one: reading what is kept (the page's adoption, Settings, the quit card) must not make a helper
    /// where there is none. A refused connection is not tried again for [`REFUSED_FOR`], so a page that polls cannot
    /// make the app read the keychain over and over.
    pub fn existing(&mut self) -> Option<Arc<Client>> {
        if let Some(client) = &self.client {
            return client.alive().then(|| client.clone());
        }
        if crate::app_store::APP_STORE || !super::settings::enabled(&self.home) {
            return None;
        }
        if self.refused.is_some_and(|at| at.elapsed() < REFUSED_FOR) {
            return None;
        }
        let paths = [self.home.join(".manut/term-daemon"), super::os::fallback()];
        if !paths.iter().any(|p| super::door::inspect(p).is_ok()) {
            return None;
        }
        let connected = key().ok().and_then(|key| {
            paths
                .iter()
                .find_map(|path| Client::connect(path, Zeroizing::new(*key)).ok())
        });
        match connected {
            Some(client) => {
                self.client = Some(client.clone());
                Some(client)
            }
            None => {
                self.refused = Some(Instant::now());
                None
            }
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
        let signed = super::os::signed_handover();
        for path in &paths {
            if let Ok(connection) = door::connect_update(path, Zeroizing::new(*key), false, signed)
            {
                let (stream, health) = if connection.lock.version == super::app_version() {
                    (connection.stream, connection.health)
                } else {
                    // A failed update is retried only by a new app launch. It never grants kill authority.
                    self.attempts = 2;
                    super::settings::HANDOVER_PENDING.store(true, Ordering::Release);
                    if !signed || !connection.handover {
                        return None;
                    }
                    let exe = std::env::current_exe().ok()?;
                    // The successor runs its own trust probe (item 153i): its health is what it says to the connection
                    // made after it owns the lock, not what the old daemon said.
                    let mut health = Health::Healthy;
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
                            let (stream, said) = door::connect_app_health(path, Zeroizing::new(*key))?;
                            health = said;
                            Ok(stream)
                        },
                    )
                    .ok()?;
                    super::settings::HANDOVER_PENDING.store(false, Ordering::Release);
                    (stream, health)
                };
                let client = Client::from_stream_with(stream, health).ok()?;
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
// Decode a 64-character lowercase hex secret into 32 bytes so the parsing path can be tested without touching the OS keychain.
fn decode_key_hex(value: &str) -> Result<Zeroizing<[u8; 32]>, String> {
    if value.len() != 64 {
        return Err(failed());
    }
    let mut bytes = Zeroizing::new([0; 32]);
    let (pairs, _) = value.as_bytes().as_chunks::<2>();
    for (i, pair) in pairs.iter().enumerate() {
        let digit = |b: u8| match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            _ => None,
        };
        bytes[i] = digit(pair[0]).ok_or_else(failed)? * 16 + digit(pair[1]).ok_or_else(failed)?;
    }
    Ok(bytes)
}

fn key() -> Result<Zeroizing<[u8; 32]>, String> {
    // Reuse the existing generic-password boundary; malformed existing material is never silently replaced.
    use crate::api_link::mac::{default_keychain, read_item, write_item};
    static LOCK: Mutex<()> = Mutex::new(());
    let _lock = LOCK.lock().unwrap();
    let store = default_keychain()?;
    if let Some(value) = read_item(&store, "term-daemon").map_err(String::from)? {
        return decode_key_hex(&value);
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

    fn numbers(bytes: &[u8]) -> Vec<u64> {
        String::from_utf8_lossy(bytes)
            .split(['\r', '\n'])
            // the replay starts with the helper's attribute reset
            .filter_map(|line| {
                line.trim_start_matches("\u{1b}[0m")
                    .strip_prefix('n')?
                    .parse()
                    .ok()
            })
            .collect()
    }
    fn consecutive(numbers: &[u64], what: &str) {
        assert!(numbers.len() >= 20, "{what}: only {} lines", numbers.len());
        assert_eq!(numbers[0], 0, "{what}: the replay starts at the first line");
        for pair in numbers.windows(2) {
            assert_eq!(
                pair[1],
                pair[0] + 1,
                "{what}: a line was doubled or lost at {pair:?}"
            );
        }
    }
    /// How much a loaded machine prints in a moment varies, so the tests wait for the lines they need instead of guessing a time.
    fn until_lines(live: &Arc<Mutex<Vec<u8>>>, at_least: usize) {
        let until = Instant::now() + Duration::from_secs(60);
        while numbers(&live.lock().unwrap()).len() < at_least {
            assert!(Instant::now() < until, "the program printed too little");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn the_replay_and_the_live_output_meet_exactly_once_even_while_the_program_prints() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let a = client
            .open(
                request(
                    1,
                    "i=0; while :; do echo n$i; i=$((i+1)); sleep 0.01; done",
                    true,
                ),
                |_| {},
            )
            .unwrap();
        // nobody is attached while it prints, so the helper's ring holds the screen
        client.detach(&a.id).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let first = Arc::new(Mutex::new(Vec::<u8>::new()));
        let seen = first.clone();
        let attached = client
            .attach_page(&a.id, move |o| {
                if let crate::sessions::Output::Data(bytes) = o {
                    seen.lock().unwrap().extend(bytes);
                }
            })
            .unwrap();
        assert_eq!(attached.record.id, a.id);
        assert_eq!(attached.dropped, 0);
        assert!(!numbers(&attached.replay.concat()).is_empty());
        until_lines(&first, 20);
        // the replay then the live bytes are one unbroken screen: nothing lost at the cut and nothing shown twice
        let all = [attached.replay.concat(), first.lock().unwrap().clone()].concat();
        consecutive(&numbers(&all), "first attach");
        // a page that reloads attaches again on the same connection: the old attachment is let go of first, and the
        // old live frames still on the socket are never taken for the start of the new replay
        let second = Arc::new(Mutex::new(Vec::<u8>::new()));
        let seen = second.clone();
        let again = client
            .attach_page(&a.id, move |o| {
                if let crate::sessions::Output::Data(bytes) = o {
                    seen.lock().unwrap().extend(bytes);
                }
            })
            .unwrap();
        until_lines(&second, 20);
        let before = first.lock().unwrap().len();
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(
            before,
            first.lock().unwrap().len(),
            "the old sink heard nothing after it was let go of"
        );
        let all = [again.replay.concat(), second.lock().unwrap().clone()].concat();
        consecutive(&numbers(&all), "second attach");
        assert!(client.alive());
        client.close(&a.id);
    }

    #[test]
    fn a_hang_up_the_helper_answers_tells_the_terminal_it_ended_at_once() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let ends = Arc::new(Mutex::new(Vec::new()));
        let heard = ends.clone();
        // it ignores the hang-up, so the helper is still ending it when its answer comes
        let a = client
            .open(request(1, "trap '' HUP; sleep 30", true), move |o| {
                if let crate::sessions::Output::Exit(code) = o {
                    heard.lock().unwrap().push(code);
                }
            })
            .unwrap();
        assert!(client.hang_up(&a.id));
        assert_eq!(*ends.lock().unwrap(), vec![None], "the terminal hears one end, with no code, when the helper answers");
        // and no more: its sink is gone
        assert!(client.send(Message::Ack { id: a.id.clone(), bytes: 1 }, &[]).is_err());
        assert!(client.alive());
    }

    /// Train 18 review: Stop everything hangs up the helper's lanes too, and a lane hears it as a terminal does, so its row says it
    /// ended rather than that it runs without history once the empty helper's end closes the connection.
    #[test]
    fn a_hang_up_the_helper_answers_tells_a_lane_it_ended_at_once() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let heard = Arc::new(Mutex::new(Vec::<String>::new()));
        let into = heard.clone();
        let mut lane = request(1, "trap '' HUP; sleep 30", true);
        lane.kind = SessionKind::Lane;
        lane.label = "stand-in".into();
        lane.reconstruction = b"seed".to_vec();
        let lane = client
            .open_lane(lane, move |out| match out {
                LaneOut::Exit(code) => into.lock().unwrap().push(format!("exit {code:?}")),
                LaneOut::Unavailable => into.lock().unwrap().push("unavailable".into()),
                _ => {}
            })
            .unwrap();
        assert!(client.hang_up(&lane.id));
        assert_eq!(*heard.lock().unwrap(), ["exit None"], "the lane hears one end, with no code, when the helper answers");
        // and no more: its sink is gone, so the connection's end later tells it nothing
        assert!(client.send(Message::Input { id: lane.id.clone(), tape: 0 }, b"x\n").is_err());
        assert!(client.alive());
    }

    #[test]
    fn a_terminal_whose_program_another_attach_takes_hears_that_it_ended() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let ends = Arc::new(Mutex::new(Vec::new()));
        let heard = ends.clone();
        let a = client
            .open(request(1, "read end", true), move |o| {
                if let crate::sessions::Output::Exit(code) = o {
                    heard.lock().unwrap().push(code);
                }
            })
            .unwrap();
        let taken = client.attach_page(&a.id, |_| {}).unwrap();
        assert_eq!(taken.record.id, a.id);
        assert_eq!(*ends.lock().unwrap(), vec![None], "the old terminal hears one end, with no code");
        assert!(client.alive());
        client.close(&a.id);
    }

    #[test]
    fn a_program_this_app_closed_is_never_attached_again_and_the_connection_stays() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        // it ignores the hang-up, so the helper holds it closing for its grace
        let a = client.open(request(1, "trap '' HUP; sleep 30", true), |_| {}).unwrap();
        let b = client.open(request(2, "read end", true), |_| {}).unwrap();
        client.close(&a.id);
        assert_eq!(client.attach_page(&a.id, |_| {}).err().as_deref(), Some("closing"));
        assert!(client.alive(), "no refusal was sent that would fail the connection");
        assert!(client
            .list()
            .unwrap()
            .iter()
            .any(|r| r.id == b.id && matches!(r.status, SessionState::Running {})));
        client.close(&b.id);
    }

    #[test]
    fn a_lane_is_never_attached_as_a_pages_terminal_and_the_connection_stays() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let mut lane = request(1, "read line; echo got:$line; read end", true);
        lane.kind = SessionKind::Lane;
        lane.label = "claude".into();
        lane.reconstruction = b"seed".to_vec();
        let lane = client.open_lane(lane, |_| {}).unwrap();
        client.detach(&lane.id).unwrap();
        let heard = Arc::new(Mutex::new(Vec::<u8>::new()));
        let into = heard.clone();
        assert_eq!(
            client
                .attach_page(&lane.id, move |o| {
                    if let crate::sessions::Output::Data(bytes) = o {
                        into.lock().unwrap().extend(bytes);
                    }
                })
                .err()
                .as_deref(),
            Some("not a kept terminal")
        );
        assert!(client.alive(), "the refusal was the app's own, before any frame");
        assert!(heard.lock().unwrap().is_empty(), "no byte of the agent's reached a page's terminal");
        // and nothing was attached: an input for it is refused before it is sent
        assert!(client.send(Message::Input { id: lane.id.clone(), tape: 0 }, b"x\n").is_err());
        client.close(&lane.id);
    }

    /// Train 18 review, end to end through the real read loop: a lane whose queue cannot take an input is let go of alone, and the
    /// connection and every other lane on it stay; the list after the inputs comes back (an error would come before it and end the
    /// connection). Whether the input's later frames reach the helper before the app hears the detach is a race here, so the
    /// helper's own tests pin those frames: `lanes_tests::the_frames_of_an_input_after_its_lane_was_let_go_of_are_dropped_for_that_lane_alone`.
    #[test]
    fn one_lanes_full_queue_in_the_middle_of_an_input_never_ends_the_connection() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let lane = |n: usize, script: &str| {
            let mut lane = request(n, script, true);
            lane.kind = SessionKind::Lane;
            lane.label = "stand-in".into();
            lane.reconstruction = b"seed".to_vec();
            lane
        };
        // an agent that reads nothing, and one that answers each line
        let full = client.open_lane(lane(1, "exec sleep 30"), |_| {}).unwrap();
        let heard = Arc::new(Mutex::new(Vec::<u8>::new()));
        let into = heard.clone();
        let other = client
            .open_lane(lane(2, "while IFS= read -r line; do printf 'got:%s\\n' \"$line\"; done"), move |out| {
                if let LaneOut::Data(Stream::Output, bytes) = out {
                    into.lock().unwrap().extend(bytes);
                }
            })
            .unwrap();
        // the stalled agent's pipe fills and the rest of that input waits in the helper's queue, behind which every later input
        // waits too, until the queue holds as many as it takes
        client.lane_input(&full.id, &vec![b'x'; LANE_PART], b"").unwrap();
        for _ in 1..crate::sessions::INPUT_QUEUE {
            client.lane_input(&full.id, b"x\n", b"").unwrap();
        }
        // an input of several frames that the queue cannot take: the app may hear the detach before it sends them all
        let _ = client.lane_input(&full.id, &vec![b'y'; 3 * LANE_PART], b"entry");
        let listed = client.list().expect("one lane's full queue ended the connection");
        assert!(client.alive());
        assert!(listed.iter().any(|r| r.id == full.id && !r.attached), "the stalled lane's queue never filled");
        client.lane_input(&other.id, b"hello\n", b"").unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        while !String::from_utf8_lossy(&heard.lock().unwrap()).contains("got:hello") {
            assert!(Instant::now() < until, "the other lane no longer answered");
            std::thread::sleep(Duration::from_millis(5));
        }
        client.close(&full.id);
        client.close(&other.id);
    }

    /// Item 267: the hook runs once, after the end, on its connection's own end only; one given after the end runs at once; a
    /// second is refused, so the lanes' reconnect is asked for once a connection.
    #[test]
    fn the_end_hook_runs_once_after_the_end_and_at_once_when_the_end_came_first() {
        let (stream, other) = UnixStream::pair().unwrap();
        let client = Client::from_stream(stream).unwrap();
        let ran = Arc::new(AtomicU64::new(0));
        let count = ran.clone();
        assert!(!client.watched());
        assert!(client.on_end_once(move || {
            count.fetch_add(1, Ordering::SeqCst);
        }));
        assert!(client.watched());
        let again = ran.clone();
        assert!(!client.on_end_once(move || {
            again.fetch_add(100, Ordering::SeqCst);
        }), "a second hook is refused");
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(ran.load(Ordering::SeqCst), 0, "nothing runs while the connection serves");
        drop(other);
        let until = Instant::now() + Duration::from_secs(10);
        while ran.load(Ordering::SeqCst) == 0 {
            assert!(Instant::now() < until, "the hook never ran");
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(ran.load(Ordering::SeqCst), 1);
        // given after the end: at once, on the caller's thread
        let (stream, other) = UnixStream::pair().unwrap();
        let late = Client::from_stream(stream).unwrap();
        drop(other);
        while late.alive() {
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(20));
        let now = Arc::new(AtomicBool::new(false));
        let set = now.clone();
        assert!(late.on_end_once(move || set.store(true, Ordering::SeqCst)));
        assert!(now.load(Ordering::SeqCst));
    }

    /// Item 267: a redial uses a connection another reconnect has made since, reaches the helper only for the very connection that
    /// ended, and never after a reset (Stop everything): the person ended what ran, and nothing is reached for it.
    #[test]
    fn a_redial_reaches_the_helper_only_for_the_connection_that_ended_and_never_after_a_reset() {
        let _turn = crate::term_daemon::serial();
        let helper = Arc::new(super::super::terminals::TestHelper::new());
        let dead = helper.connect();
        let dials = Arc::new(AtomicU64::new(0));
        let (counted, dial) = (dials.clone(), helper.clone());
        let mut backend = Backend::redialing(dead.clone(), move || {
            counted.fetch_add(1, Ordering::SeqCst);
            Some(dial.connect())
        });
        helper.cut();
        let until = Instant::now() + Duration::from_secs(10);
        while dead.alive() {
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(5));
        }
        let fresh = backend.redial(&dead).unwrap();
        assert!(fresh.alive() && !Arc::ptr_eq(&fresh, &dead));
        assert_eq!(dials.load(Ordering::SeqCst), 1);
        // a second lane's reconnect for the same end takes the connection the first made
        assert!(Arc::ptr_eq(&backend.redial(&dead).unwrap(), &fresh));
        assert_eq!(dials.load(Ordering::SeqCst), 1);
        assert!(fresh.list().is_ok(), "the new connection serves");
        backend.reset();
        assert!(backend.redial(&dead).is_none());
        assert!(backend.redial(&fresh).is_none());
        assert_eq!(dials.load(Ordering::SeqCst), 1, "nothing was reached after the reset");
    }

    /// 267b review: when the connection a first reconnect made ends too, a lane still waiting from the first end reaches the
    /// helper again instead of being handed the dead one (or nothing) until its window closes.
    #[test]
    fn a_redial_dials_past_a_replacement_that_has_ended_too() {
        let _turn = crate::term_daemon::serial();
        let helper = Arc::new(super::super::terminals::TestHelper::new());
        let first = helper.connect();
        let dials = Arc::new(AtomicU64::new(0));
        let (counted, dial) = (dials.clone(), helper.clone());
        let mut backend = Backend::redialing(first.clone(), move || {
            counted.fetch_add(1, Ordering::SeqCst);
            Some(dial.connect())
        });
        let gone = |client: &Arc<Client>| {
            let until = Instant::now() + Duration::from_secs(10);
            while client.alive() {
                assert!(Instant::now() < until);
                std::thread::sleep(Duration::from_millis(5));
            }
        };
        helper.cut();
        gone(&first);
        let second = backend.redial(&first).unwrap();
        helper.cut();
        gone(&second);
        let third = backend.redial(&first).expect("a lane from the first end reaches the helper again");
        assert!(third.alive() && !Arc::ptr_eq(&third, &second));
        assert_eq!(dials.load(Ordering::SeqCst), 2);
        assert!(third.list().is_ok());
        backend.reset();
        assert!(backend.redial(&first).is_none(), "still nothing after a reset");
    }

    #[test]
    fn attaching_a_program_the_helper_does_not_have_is_gone_and_does_not_fail_the_connection() {
        let _turn = crate::term_daemon::serial();
        let client = test_client();
        let a = client.open(request(1, "read end", true), |_| {}).unwrap();
        assert_eq!(
            client
                .attach_page("s9-0123456789abcdef", |_| {})
                .err()
                .as_deref(),
            Some("gone")
        );
        assert!(
            client.alive(),
            "a refusal that would have failed the connection was never sent"
        );
        assert_eq!(client.list().unwrap().len(), 1);
        client.close(&a.id);
    }

    #[test]
    fn decode_key_hex_decodes_distinct_byte_pairs_and_refuses_malformed_input() {
        use std::fmt::Write as _;
        let expected: [u8; 32] =
            std::array::from_fn(|i| ((i as u8).wrapping_mul(7)).wrapping_add(0x0a));
        let mut hex = String::with_capacity(64);
        for b in expected {
            write!(&mut hex, "{b:02x}").unwrap();
        }
        assert_eq!(*decode_key_hex(&hex).unwrap(), expected);

        let too_long = format!("{hex}00");
        let bad_high = format!("g{}", &hex[1..]);
        let bad_low = format!("{}z", &hex[..63]);
        let uppercase = hex.to_uppercase();
        let non_ascii_64_bytes = "é".repeat(32);
        for malformed in [
            "",
            &hex[..62],
            &hex[..63],
            &too_long,
            &bad_high,
            &bad_low,
            &uppercase,
            &non_ascii_64_bytes,
        ] {
            assert_eq!(decode_key_hex(malformed).unwrap_err(), failed());
        }
    }
}
