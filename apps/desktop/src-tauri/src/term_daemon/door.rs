//! One authenticated local door. Session bytes never pass through an adapter or an approval decision here.
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use zeroize::{Zeroize, Zeroizing};

use super::{
    frame, health,
    handover::{self, Grant},
    messages::{self, Envelope, Health, Message, Role},
    os,
    proof::{MutualProof, Side, Transcript},
    records::Version,
    terminals::{Delivery, Terminals},
};
use crate::computer::hub::{system::System, Caller, Peers};

/// The daemon's limit on a peer that has not proved itself, counted from the moment the daemon accepts it.
pub const PROVE: Duration = Duration::from_secs(3);
/// How long the app waits for the daemon's answers to its own proof, counted from its connect. It is longer than
/// PROVE because the two clocks start at different moments: a loaded Mac can accept a connection well after the app
/// connected, and that lag must not use up the app's share. The daemon still closes any peer that has not proved
/// itself within PROVE of its accept, so this does not let a slow or unproven peer stay longer.
const ANSWER: Duration = Duration::from_secs(5);
pub const CONNECTIONS: usize = 2;
const IDLE: Duration = Duration::from_secs(60);
const LOG_BYTES: u64 = 256 * 1024;
/// How long a starting daemon waits for its lock (item 153l). Whatever checks that a daemon is there can only test an
/// `flock` by taking it, and lets it go at once: the app before it sends a frame and while it waits for a daemon it
/// started, Settings' status, a test's readiness poll. Between a starting daemon's creating `daemon.lock` and its locking
/// it, such a check holds the lock for that moment, and a daemon that gave up at the first refusal ended there (once in
/// nine loaded runs of the daemon's tests on 1 Dec). It waits only while the lock file names no running daemon
/// (`waitable`): one that finds a live daemon's record still exits at once (S5). A second leaves the trust probe's three
/// inside the five an app waits for the socket.
pub const LOCK_WAIT: Duration = Duration::from_secs(1);
/// A successor waits longer, because its predecessor lets go of the lock only once it has handed over (153g).
pub const SUCCESSOR_LOCK_WAIT: Duration = Duration::from_secs(5);

/// What the one trust probe found, asked once for the life of this process: a fallback bind calls `serve` again, and the
/// same answer stands (it is a fact about this process's context, not about a path).
static HEALTH: std::sync::OnceLock<Health> = std::sync::OnceLock::new();

fn invalid() -> io::Error {
    os::refused()
}
/// A refusal that names the check which made it. Its kind stays PermissionDenied, as every refusal's has, so callers
/// see no change; the name lets a failing test or a log say which check refused.
fn refusal(check: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, check)
}
fn wire<T>(r: Result<T, super::Error>) -> io::Result<T> {
    r.map_err(|_| invalid())
}
fn envelope(message: Message) -> Envelope {
    Envelope {
        protocol: Version,
        message,
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lock {
    pub pid: u32,
    pub started: u64,
    pub version: String,
    pub protocol: u16,
}

fn record(file: &mut File) -> io::Result<Lock> {
    record_for(file, false)
}
fn record_for(file: &mut File, older: bool) -> io::Result<Lock> {
    let mut bytes = Vec::new();
    file.take(4097).read_to_end(&mut bytes)?;
    let lock = parse(&bytes)?;
    if lock.protocol != 1
        || !(lock.version == super::app_version()
            || older && handover::compatible(&lock.version, super::app_version()))
        || !alive(&lock)
    {
        return Err(invalid());
    }
    Ok(lock)
}
/// A record as a daemon writes it: at most 4 KiB, with no field it does not know.
fn parse(bytes: &[u8]) -> io::Result<Lock> {
    if bytes.len() > 4096 {
        return Err(invalid());
    }
    serde_json::from_slice(bytes).map_err(|_| invalid())
}
/// Whether the process a record names still runs: its pid, with the start time it had when it wrote the record, so a
/// later process given the same pid does not count.
fn alive(lock: &Lock) -> bool {
    lock.pid != 0 && crate::running::process_start(lock.pid) == Some(lock.started)
}

/// Whether a lock found held may be waited for (item 153l): only while its file names no running process. The file is
/// empty from a starting daemon's creating it until that daemon writes its record, and names a process that has ended
/// once its daemon is gone; either way what holds the lock is a check, which lets go at once, or a daemon still starting,
/// which writes its record soon. A record of a running process is a live daemon's whatever its version: a hand-over
/// begins only when the daemon's version is not the app's (`Backend::reach`), so the predecessor's record is never of the
/// version a daemon the app starts runs, and `record` would not pass for it. A file that cannot be read as a record is left
/// alone, as every held lock was before 153l. It is read at offset 0 without moving the file's own offset, from which the
/// daemon writes its record once the lock is its own.
fn waitable(file: &File) -> bool {
    use std::os::unix::fs::FileExt;
    let mut bytes = [0u8; 4097];
    match file.read_at(&mut bytes, 0) {
        Ok(0) => true,
        Ok(n) => parse(&bytes[..n]).is_ok_and(|lock| !alive(&lock)),
        Err(_) => false,
    }
}

/// Takes the daemon's own lock (item 153l). A lock found held is tried again every 10 ms, for at most `wait`, while its
/// file names no running daemon (`waitable`). A new daemon that finds a running daemon's record exits at once, as it did
/// before 153l: that daemon may be handing its lock to a successor that already holds its terminals (153g), and a daemon
/// that took the lock in between would leave them to end (S9, S13). A successor waits for its predecessor whatever the
/// record says. A lock still held at the end is a live daemon's, which this one never replaces or signals (S5); a SIGTERM
/// ends the wait at once.
fn take(lock: &File, wait: Duration, successor: bool) -> io::Result<()> {
    let until = Instant::now() + wait;
    while !os::lock(lock)? {
        if !successor && !waitable(lock) {
            return Err(refusal("lock: its file names a running daemon"));
        }
        if Instant::now() >= until || os::stopped() {
            return Err(refusal("lock: another process held it for the whole wait"));
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    Ok(())
}

/// The fd must still name the held lock, not a replacement file. No peer is signalled on any failure.
fn held(dir: &os::Directory, file: &File) -> io::Result<()> {
    if os::lock(file)? || !dir.same_file("daemon.lock", file) {
        return Err(refusal("held: lock not held, or the lock file was replaced"));
    }
    Ok(())
}
fn socket(path: &Path) -> io::Result<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.file_type().is_socket() || !os::private(&meta, 0o600) {
        return Err(refusal("socket: not a private socket"));
    }
    Ok(meta)
}

pub fn inspect(path: &Path) -> io::Result<Lock> {
    let dir = os::Directory::open(path, false)?;
    let mut file = dir.file("daemon.lock", false, false)?;
    held(&dir, &file)?;
    let lock = record(&mut file)?;
    socket(&path.join("daemon.sock"))?;
    held(&dir, &file)?;
    Ok(lock)
}

/// Client-side identity and proof for the later app backend. It never launches, replaces, kills or writes a command.
/// The daemon must prove first, so a foreign listener never receives a client MAC or session frame.
pub fn connect(path: &Path, key: Zeroizing<[u8; 32]>) -> io::Result<UnixStream> {
    connect_with(path, key, &System, false).map(|(stream, _)| stream)
}

/// The same, with what the daemon said of its own health in `hello-ack` (item 153i). The value changes nothing here:
/// a degraded daemon is still the app's own, proven by its key, and nothing is signalled or closed because of it.
pub fn connect_health(path: &Path, key: Zeroizing<[u8; 32]>) -> io::Result<(UnixStream, Health)> {
    connect_with(path, key, &System, false)
}

/// Normal application workers use only startup-prepared sockets.
pub fn connect_app(path: &Path, key: Zeroizing<[u8; 32]>) -> io::Result<UnixStream> {
    connect_with(path, key, &System, true).map(|(stream, _)| stream)
}

/// The app's own connection, with the daemon's health as it said it (`Client` keeps it).
pub(crate) fn connect_app_health(
    path: &Path,
    key: Zeroizing<[u8; 32]>,
) -> io::Result<(UnixStream, Health)> {
    connect_with(path, key, &System, true)
}
fn connect_with(
    path: &Path,
    key: Zeroizing<[u8; 32]>,
    peers: &dyn Peers,
    prepared: bool,
) -> io::Result<(UnixStream, Health)> {
    connect_role(path, key, peers, prepared, Role::App, false)
        .map(|connection| (connection.stream, connection.health))
}

pub(crate) struct Connection {
    pub stream: UnixStream,
    pub lock: Lock,
    pub handover: bool,
    /// What the daemon said of its own context in `hello-ack` (item 153i). It changes nothing here: a degraded daemon is
    /// still the app's own, proven by its key, and nothing is signalled or closed because of it.
    pub health: Health,
}
pub(crate) fn connect_update(
    path: &Path,
    key: Zeroizing<[u8; 32]>,
    successor: bool,
    signed: bool,
) -> io::Result<Connection> {
    connect_role(
        path,
        key,
        &System,
        !successor,
        if successor {
            Role::Successor
        } else {
            Role::App
        },
        signed,
    )
}
fn connect_role(
    path: &Path,
    key: Zeroizing<[u8; 32]>,
    peers: &dyn Peers,
    prepared: bool,
    role: Role,
    older: bool,
) -> io::Result<Connection> {
    let dir = os::Directory::open(path, false)?;
    let mut file = dir.file("daemon.lock", false, false)?;
    held(&dir, &file)?;
    let lock = record_for(&mut file, older)?;
    let connect_until = Instant::now() + Duration::from_secs(5);
    let mut before;
    let mut stream = loop {
        match socket(&path.join("daemon.sock")) {
            Ok(meta) => {
                before = meta;
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound && Instant::now() < connect_until => {
                held(&dir, &file)?;
                std::thread::sleep(Duration::from_millis(20));
                continue;
            }
            Err(e) => return Err(e),
        }
        let connected = if prepared {
            os::app_connect(&path.join("daemon.sock"), connect_until)
        } else {
            os::connect(&path.join("daemon.sock"), connect_until)
        };
        match connected {
            Ok(stream) => break stream,
            Err(e)
                if [Some(libc::ENOENT), Some(libc::ECONNREFUSED)].contains(&e.raw_os_error())
                    && Instant::now() < connect_until =>
            {
                held(&dir, &file)?;
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(e),
        }
    };
    stream.set_nonblocking(true)?;
    let (caller, uid) = peers
        .socket_peer(&stream)
        .ok_or_else(|| refusal("connect: socket_peer found no peer"))?;
    if uid != os::uid() || caller.pid as u32 != lock.pid {
        return Err(refusal("connect: peer uid or pid differs from the lock"));
    }
    let after = socket(&path.join("daemon.sock"))?;
    if before.ino() != after.ino() || before.dev() != after.dev() {
        return Err(refusal("connect: socket inode changed between checks"));
    }
    held(&dir, &file)?;
    let until = Instant::now() + ANSWER;
    let mut input = Incoming::new();
    let Message::Challenge {
        side: Side::Daemon,
        nonce,
        daemon_pid,
    } = receive(&mut stream, &mut input, until)?
    else {
        return Err(refusal("connect: daemon's first message was not its challenge"));
    };
    if daemon_pid != lock.pid {
        return Err(refusal("connect: daemon's challenge names another pid"));
    }
    let client_nonce = os::random();
    send(
        &mut stream,
        Message::Challenge {
            side: Side::Client,
            nonce: client_nonce,
            daemon_pid,
        },
        until,
    )?;
    let mut proof = wire(MutualProof::new(
        key,
        Transcript {
            daemon_nonce: nonce,
            client_nonce,
            daemon_pid,
        },
        Side::Client,
    ))?;
    let Message::Proof {
        side: Side::Daemon,
        mac,
    } = receive(&mut stream, &mut input, until)?
    else {
        return Err(refusal("connect: daemon's second message was not its proof"));
    };
    proof
        .verify(&mac)
        .map_err(|_| refusal("connect: daemon's MAC does not verify"))?;
    held(&dir, &file)?;
    if peers.socket_peer(&stream) != Some((caller, uid))
        || crate::running::process_start(lock.pid) != Some(lock.started)
    {
        return Err(refusal("connect: peer or daemon identity changed after the proof"));
    }
    send(
        &mut stream,
        Message::Proof {
            side: Side::Client,
            mac: wire(proof.answer())?,
        },
        until,
    )?;
    if !proof.authenticated() {
        return Err(refusal("connect: our proof is not authenticated"));
    }
    send(
        &mut stream,
        Message::Hello {
            protocols: vec![1],
            role,
        },
        until,
    )?;
    match receive(&mut stream, &mut input, until)? {
        Message::HelloAck {
            protocol: Version,
            app_version,
            daemon_pid,
            handover,
            health,
            ..
        } if daemon_pid == lock.pid && app_version == lock.version => Ok(Connection {
            stream,
            lock,
            handover,
            health,
        }),
        _ => Err(refusal("connect: hello-ack not as expected")),
    }
}

/// The first four bytes are checked before any body allocation. Buffers are wiped on every completion and error path.
pub(crate) struct Incoming {
    bytes: Zeroizing<Vec<u8>>,
    length: usize,
}
impl Incoming {
    pub(crate) fn new() -> Self {
        Self {
            bytes: Zeroizing::new(Vec::new()),
            length: 4,
        }
    }
    /// Bytes of the frame read so far. A reader compares it across `read` to tell a call that made progress (and
    /// should be followed at once: the peer is still sending) from one that found nothing (and may wait): `read` takes
    /// one chunk at a time. Items 153h and 153f each added this under another name; one is kept.
    pub(crate) fn held(&self) -> usize {
        self.bytes.len()
    }
    pub(crate) fn read(
        &mut self,
        stream: &mut UnixStream,
    ) -> io::Result<Option<Zeroizing<Vec<u8>>>> {
        let mut chunk = Zeroizing::new([0u8; 8192]);
        // One chunk per loop gives every other connection a turn even when this peer sends continuously.
        let max = (self.length - self.bytes.len()).min(chunk.len());
        match stream.read(&mut chunk[..max]) {
            Ok(0) => return Err(refusal("read: peer closed the connection")),
            Ok(n) => self.bytes.extend_from_slice(&chunk[..n]),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(None),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => return Ok(None),
            Err(e) => return Err(e),
        }
        if self.length == 4 && self.bytes.len() == 4 {
            self.length = wire(frame::frame_length(&self.bytes))?;
            let additional = self.length - self.bytes.len();
            self.bytes.reserve_exact(additional);
        }
        if self.bytes.len() != self.length {
            return Ok(None);
        }
        self.length = 4;
        Ok(Some(std::mem::replace(
            &mut self.bytes,
            Zeroizing::new(Vec::new()),
        )))
    }
}

pub(crate) fn receive(
    stream: &mut UnixStream,
    input: &mut Incoming,
    until: Instant,
) -> io::Result<Message> {
    loop {
        if Instant::now() >= until {
            // A deadline is a timeout, not a refusal: the peer was not answered in time, which a caller may retry.
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "receive: no whole message before the deadline",
            ));
        }
        if let Some(bytes) = input.read(stream)? {
            return Ok(messages::decode(&bytes)
                .map_err(|_| refusal("receive: message did not decode"))?
                .0
                .message);
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn send(stream: &mut UnixStream, message: Message, until: Instant) -> io::Result<()> {
    let bytes = wire(messages::encode(&envelope(message), &[]))?;
    let mut offset = 0;
    while offset < bytes.len() {
        if Instant::now() >= until {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "send: the frame was not written before the deadline",
            ));
        }
        match stream.write(&bytes[offset..]) {
            Ok(0) => return Err(invalid()),
            Ok(n) => offset += n,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(2))
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

struct Events {
    file: File,
}
impl Events {
    fn open(dir: &os::Directory) -> io::Result<Self> {
        let file = dir.file("daemon.log", true, true)?;
        if file.metadata()?.len() > LOG_BYTES {
            return Err(invalid());
        }
        match dir.file("daemon.log.1", false, false) {
            Ok(rotated) if rotated.metadata()?.len() > LOG_BYTES => return Err(invalid()),
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        Ok(Self { file })
    }
    fn event(&mut self, dir: &os::Directory, event: &'static str) -> io::Result<()> {
        if self.file.metadata()?.len() + event.len() as u64 > LOG_BYTES {
            // Refuse an unsafe rotation target rather than following or replacing it.
            match dir.file("daemon.log.1", false, false) {
                Ok(_) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
            if !dir.same_file("daemon.log", &self.file) {
                return Err(invalid());
            }
            dir.rename("daemon.log", "daemon.log.1")?;
            self.file = dir.file("daemon.log", true, true)?;
        }
        self.file.seek(SeekFrom::End(0))?;
        self.file.write_all(event.as_bytes())
    }
}

struct Peer {
    id: u64,
    stream: UnixStream,
    caller: Caller,
    uid: u32,
    until: Instant,
    input: Incoming,
    output: Zeroizing<Vec<u8>>,
    sent: usize,
    stage: u8,
    nonce: [u8; 16],
    proof: Option<MutualProof>,
    deliveries: Vec<Delivery>,
    /// What this daemon found of its own context, told to each app in `hello-ack` and used for nothing else.
    health: Health,
}

#[derive(Default)]
struct Handover {
    supported: bool,
    grant: Option<Grant>,
}
impl Peer {
    fn new(stream: UnixStream, peers: &dyn Peers, health: Health) -> io::Result<Self> {
        let (caller, uid) = peers.socket_peer(&stream).ok_or_else(invalid)?;
        if uid != os::uid() {
            return Err(invalid());
        }
        stream.set_nonblocking(true)?;
        let nonce = os::random();
        let mut peer = Self {
            id: 0,
            stream,
            caller,
            uid,
            until: Instant::now() + PROVE,
            input: Incoming::new(),
            output: Zeroizing::new(Vec::new()),
            sent: 0,
            stage: 0,
            nonce,
            proof: None,
            deliveries: Vec::new(),
            health,
        };
        peer.reply(Message::Challenge {
            side: Side::Daemon,
            nonce,
            daemon_pid: std::process::id(),
        })?;
        Ok(peer)
    }
    fn reply(&mut self, message: Message) -> io::Result<()> {
        self.queue(message, &[])
    }
    fn queue(&mut self, message: Message, tail: &[u8]) -> io::Result<()> {
        let bytes = wire(messages::encode(&envelope(message), tail))?;
        let cap = (crate::sessions::FLOW_HIGH as usize + crate::sessions::COALESCE_BYTES)
            * super::records::MAX_SESSIONS
            + super::MAX_FRAME;
        if self.output.len() - self.sent + bytes.len() > cap {
            return Err(invalid());
        }
        if self.sent > 0 {
            self.output.drain(..self.sent);
            self.sent = 0;
        }
        self.output.extend_from_slice(&bytes);
        Ok(())
    }
    fn authenticated(&self) -> bool {
        self.stage >= 3 && self.proof.as_ref().is_some_and(MutualProof::authenticated)
    }
    fn tick(
        &mut self,
        key: &Zeroizing<[u8; 32]>,
        peers: &dyn Peers,
        sessions: &mut Terminals,
        handover: &mut Handover,
    ) -> io::Result<bool> {
        if ((!self.authenticated() || self.stage == 4) && Instant::now() >= self.until)
            || peers.socket_peer(&self.stream) != Some((self.caller, self.uid))
        {
            return Err(invalid());
        }
        if self.sent < self.output.len() {
            match self.stream.write(&self.output[self.sent..]) {
                Ok(0) => return Err(invalid()),
                Ok(n) => self.sent += n,
                Err(e)
                    if e.kind() == io::ErrorKind::WouldBlock
                        || e.kind() == io::ErrorKind::Interrupted => {}
                Err(e) => return Err(e),
            }
        }
        if self.sent == self.output.len() {
            self.output.zeroize();
            self.sent = 0;
        }
        let Some(bytes) = self.input.read(&mut self.stream)? else {
            return Ok(false);
        };
        // Do not deserialize launch secrets or session input before mutual proof and the app role.
        #[derive(serde::Deserialize)]
        struct Tag<'a> {
            #[serde(rename = "type", borrow)]
            kind: &'a str,
        }
        #[derive(serde::Deserialize)]
        struct Tagged<'a> {
            #[serde(borrow)]
            message: Tag<'a>,
        }
        let raw = wire(frame::decode(&bytes))?;
        let tag: Tagged<'_> = serde_json::from_slice(raw.json).map_err(|_| invalid())?;
        let allowed = match self.stage {
            0 => tag.message.kind == "challenge",
            1 => tag.message.kind == "proof",
            2 => tag.message.kind == "hello",
            3 => matches!(
                tag.message.kind,
                "list"
                    | "shutdown"
                    | "open"
                    | "input"
                    | "resize"
                    | "close"
                    | "attach"
                    | "detach"
                    | "ack"
                    | "foreground"
                    | "prepare_handover"
            ),
            4 => tag.message.kind == "takeover",
            _ => false,
        };
        if !allowed {
            return Err(invalid());
        }
        let (envelope, tail) = wire(messages::decode(&bytes))?;
        match (self.stage, envelope.message) {
            (
                0,
                Message::Challenge {
                    side: Side::Client,
                    nonce,
                    daemon_pid,
                },
            ) if daemon_pid == std::process::id() => {
                let mut proof = wire(MutualProof::new(
                    Zeroizing::new(**key),
                    Transcript {
                        daemon_nonce: self.nonce,
                        client_nonce: nonce,
                        daemon_pid,
                    },
                    Side::Daemon,
                ))?;
                self.reply(Message::Proof {
                    side: Side::Daemon,
                    mac: wire(proof.answer())?,
                })?;
                self.proof = Some(proof);
                self.stage = 1;
            }
            (
                1,
                Message::Proof {
                    side: Side::Client,
                    mac,
                },
            ) => {
                wire(self.proof.as_mut().ok_or_else(invalid)?.verify(&mac))?;
                self.stage = 2;
            }
            (2, Message::Hello { protocols, role })
                if self.proof.as_ref().is_some_and(MutualProof::authenticated) =>
            {
                wire(super::records::negotiate(&protocols))?;
                self.reply(Message::HelloAck {
                    protocol: Version,
                    app_version: super::app_version().into(),
                    daemon_pid: std::process::id(),
                    handover: handover.supported,
                    health: self.health,
                })?;
                self.stage = if role == Role::App { 3 } else { 4 };
                self.until = Instant::now() + handover::WINDOW;
                if role == Role::Successor
                    && (!handover.supported
                        || handover
                            .grant
                            .as_ref()
                            .is_none_or(|g| Instant::now() >= g.until))
                {
                    return Err(invalid());
                }
            }
            (3, Message::PrepareHandover { token })
                if self.authenticated() && handover.supported =>
            {
                if handover
                    .grant
                    .as_ref()
                    .is_some_and(|g| Instant::now() < g.until)
                    || sessions.snapshot().is_err()
                {
                    self.reply(Message::Error {
                        code: super::messages::ErrorCode::Busy,
                    })?;
                } else {
                    handover.grant = Some(Grant::new(token));
                    self.reply(Message::HelloAck {
                        protocol: Version,
                        app_version: super::app_version().into(),
                        daemon_pid: std::process::id(),
                        handover: true,
                        health: self.health,
                    })?;
                }
            }
            (4, Message::Takeover { token }) if self.authenticated() && handover.supported => {
                let until = Grant::consume(&mut handover.grant, &token)?;
                // The single loop cannot read or write any terminal while transfer is on this stack.
                handover::transfer(&mut self.stream, sessions, until)?;
                return Ok(true);
            }
            (3, Message::Shutdown {}) if self.authenticated() => {
                if sessions.is_empty() {
                    return Ok(true);
                }
                self.reply(Message::Error {
                    code: super::messages::ErrorCode::Busy,
                })?;
            }
            (3, message) if self.authenticated() => {
                // Deliveries for other apps (a stolen attachment) are handled by the outer loop.
                let deliveries = sessions.command(self.id, message, tail, Instant::now());
                self.deliveries.extend(deliveries);
            }
            _ => return Err(invalid()),
        }
        Ok(false)
    }
}

fn stale() -> io::Result<()> {
    match fs::symlink_metadata("daemon.sock") {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(_) => {
            let before = socket(Path::new("daemon.sock"))?;
            match os::connect(
                Path::new("daemon.sock"),
                Instant::now() + Duration::from_millis(200),
            ) {
                Ok(_) => Err(invalid()),
                Err(e) if e.raw_os_error() == Some(libc::ECONNREFUSED) => {
                    let after = socket(Path::new("daemon.sock"))?;
                    if before.ino() != after.ino() || before.dev() != after.dev() {
                        return Err(invalid());
                    }
                    fs::remove_file("daemon.sock")
                }
                Err(e) => Err(e),
            }
        }
    }
}

/// Whether a new connection has a place. A peer whose other end has already closed holds none, whatever it sent last that
/// the daemon has yet to read (`os::closed`): it can send nothing more, so it can never prove itself, and the ticks after
/// each accept read what it left and remove it. A connection that arrives before they run must not be refused for it
/// (item 153l: an app that let go of its two connections and opened another at once, as `s2_...` does at its end, was
/// closed without a challenge under load; an app that writes its last frame and quits leaves that frame unread for a
/// moment too). Peers that are still there keep the limit exactly as before, whatever they have sent, and each that
/// leaves unproven still counts toward the pause (S11).
fn room(clients: &[Peer]) -> bool {
    clients.len() < CONNECTIONS
        || clients.iter().filter(|p| !os::closed(&p.stream)).count() < CONNECTIONS
}

/// Remove only the socket this process bound, including startup errors after bind.
struct Bound<'a> {
    dir: &'a os::Directory,
    inode: u64,
}
impl Drop for Bound<'_> {
    fn drop(&mut self) {
        if socket(Path::new("daemon.sock")).is_ok_and(|m| m.ino() == self.inode) {
            let _ = self.dir.unlink("daemon.sock");
        }
    }
}

#[derive(Debug)]
struct BindFallback;
impl std::fmt::Display for BindFallback {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Unix bind needs the temporary folder")
    }
}
impl std::error::Error for BindFallback {}

fn serve(path: &Path, key: &Zeroizing<[u8; 32]>, initial: Option<Terminals>) -> io::Result<()> {
    let dir = os::Directory::open(path, true)?;
    let mut lock = dir.file("daemon.lock", true, true)?;
    let successor = initial.is_some();
    take(
        &lock,
        if successor {
            SUCCESSOR_LOCK_WAIT
        } else {
            LOCK_WAIT
        },
        successor,
    )?;
    if !dir.same_file("daemon.lock", &lock) {
        return Err(invalid());
    }
    // From here the folder is this daemon's, so a step that ends its startup says which in the log before it exits (item
    // 153l). Nothing above may write anything: a daemon without the lock touches nothing (S5), and a refused folder, lock
    // file or log is left as it was found.
    let mut log = Events::open(&dir)?;
    let gave_up = |log: &mut Events, event: &'static str, error: io::Error| {
        // A log that cannot take the event changes nothing: the startup ends either way, with its own error.
        let _ = log.event(&dir, event);
        error
    };
    dir.enter()
        .map_err(|e| gave_up(&mut log, "enter_failed\n", e))?;
    stale().map_err(|e| gave_up(&mut log, "socket_refused\n", e))?;
    // Asked after the lock is held (a second daemon exits before it spends time here) and before the socket exists, so
    // every `hello-ack` carries the final answer and no app can read a half-known one. It takes some 30 ms when the service
    // answers and at most three seconds when it does not, inside the five an app waits for the socket.
    let health = *HEALTH.get_or_init(health::run);
    let mut listener: UnixListener = os::bind().map_err(|e| {
        if [Some(libc::EINVAL), Some(libc::EOPNOTSUPP)].contains(&e.raw_os_error()) {
            let fallback = io::Error::new(io::ErrorKind::Unsupported, BindFallback);
            gave_up(&mut log, "bind_fallback\n", fallback)
        } else {
            gave_up(&mut log, "bind_failed\n", e)
        }
    })?;
    let mut bound = Bound {
        dir: &dir,
        inode: socket(Path::new("daemon.sock"))
            .map_err(|e| gave_up(&mut log, "bind_failed\n", e))?
            .ino(),
    };
    let identity = Lock {
        pid: std::process::id(),
        started: crate::running::process_start(std::process::id())
            .ok_or_else(|| gave_up(&mut log, "record_failed\n", invalid()))?,
        version: super::app_version().into(),
        protocol: 1,
    };
    let recorded = (|| -> io::Result<()> {
        lock.set_len(0)?;
        serde_json::to_writer(&mut lock, &identity).map_err(|_| invalid())?;
        lock.flush()
    })();
    recorded.map_err(|e| gave_up(&mut log, "record_failed\n", e))?;
    log.event(&dir, "started\n")?;
    if health == Health::Degraded {
        // An event name and nothing else: the log never holds a path, an argument or a value.
        log.event(&dir, "degraded\n")?;
    }
    let wake = os::Wake::new()?;
    let peers = System;
    let mut clients: Vec<Peer> = Vec::new();
    let mut failures = 0;
    let mut pause = Instant::now();
    let mut last_app = Instant::now();
    let mut check = Instant::now();
    let mut sessions = initial.unwrap_or_default();
    let mut handover = Handover {
        supported: os::signed_handover(),
        grant: None,
    };
    let mut next_peer = 0u64;
    let result = (|| {
        while !os::stopped() {
            let now = Instant::now();
            if now.duration_since(check) >= Duration::from_secs(5) {
                check = now;
                let checked = (|| -> io::Result<()> {
                    if !dir.same_file("daemon.lock", &lock) {
                        return Err(invalid());
                    }
                    match fs::symlink_metadata("daemon.sock") {
                        Err(e) if e.kind() == io::ErrorKind::NotFound => {
                            listener = os::bind()?;
                            bound.inode = socket(Path::new("daemon.sock"))?.ino();
                            log.event(&dir, "rebound\n")?;
                        }
                        Ok(_) if socket(Path::new("daemon.sock"))?.ino() == bound.inode => {}
                        _ => return Err(invalid()),
                    }
                    Ok(())
                })();
                // Refusing a replaced lock/socket never terminates a person's kept work. Existing peers continue.
                if sessions.is_empty() {
                    checked?;
                }
            }
            // Drain at most a bounded batch. Excess connections are closed without a challenge or frame allocation.
            for _ in 0..16 {
                match listener.accept() {
                    Ok((stream, _)) if room(&clients) && now >= pause => {
                        match Peer::new(stream, &peers, health) {
                            Ok(mut peer) => {
                                next_peer += 1;
                                peer.id = next_peer;
                                clients.push(peer);
                            }
                            Err(_) => failures += 1,
                        }
                    }
                    Ok(_) => {}
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => break,
                    Err(e) => return Err(e),
                }
            }
            let mut index = 0;
            while index < clients.len() {
                match clients[index].tick(key, &peers, &mut sessions, &mut handover) {
                    Ok(true) => return Ok(()),
                    Ok(false) => {
                        if clients[index].authenticated() {
                            last_app = now;
                        }
                        index += 1;
                    }
                    Err(_) => {
                        if !clients[index].authenticated() {
                            failures += 1;
                        }
                        sessions.disconnect(clients[index].id, now);
                        clients.swap_remove(index);
                        let logged = log.event(&dir, "peer_closed\n");
                        if sessions.is_empty() {
                            logged?;
                        }
                    }
                }
            }
            let mut deliveries = Vec::new();
            for client in &mut clients {
                deliveries.append(&mut client.deliveries);
            }
            deliveries.extend(sessions.tick(now));
            for delivery in deliveries {
                if let Some(client) = clients.iter_mut().find(|c| c.id == delivery.peer) {
                    if client.queue(delivery.message, &delivery.tail).is_err() {
                        sessions.disconnect(client.id, now);
                        let _ = client.stream.shutdown(std::net::Shutdown::Both);
                    }
                }
            }
            if failures >= 5 {
                pause = now + Duration::from_secs(60);
                failures = 0;
                let logged = log.event(&dir, "proof_pause\n");
                if sessions.is_empty() {
                    logged?;
                }
            }
            if sessions.is_empty()
                && clients.iter().all(|p| !p.authenticated())
                && now.duration_since(last_app) >= IDLE
            {
                break;
            }
            let mut descriptors = vec![(listener.as_raw_fd(), true, false)];
            descriptors.extend(
                clients
                    .iter()
                    .map(|p| (p.stream.as_raw_fd(), true, p.sent < p.output.len())),
            );
            descriptors.extend(sessions.descriptors());
            wake.wait(&descriptors, sessions.deadline())?;
        }
        Ok(())
    })();
    if os::stopped() {
        sessions.stop(Instant::now());
        let until = Instant::now() + Duration::from_millis(2200);
        while !sessions.is_empty() && Instant::now() < until {
            sessions.tick(Instant::now());
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    log.event(&dir, "stopped\n")?;
    result
}

pub fn main(args: &[std::ffi::OsString]) -> i32 {
    let run = || -> io::Result<()> {
        os::harden()?;
        let successor = args.last().is_some_and(|flag| flag == "--successor");
        let path = match args {
            [_, _, flag, path] if flag == "--dir" => PathBuf::from(path),
            [_, _, flag, path, mode] if flag == "--dir" && mode == "--successor" => {
                PathBuf::from(path)
            }
            [_, _] => crate::user_home()
                .map_err(|_| invalid())?
                .join(".manut/term-daemon"),
            _ => return Err(invalid()),
        };
        if successor && !os::signed_handover() {
            return Err(invalid());
        }
        let material = if successor {
            Some(os::bootstrap::<64>()?)
        } else {
            None
        };
        let key = match &material {
            Some(material) => Zeroizing::new(material[..32].try_into().map_err(|_| invalid())?),
            None => os::key()?,
        };
        let chosen = if os::fits(&path) {
            path
        } else {
            os::fallback()
        };
        if !os::fits(&chosen) {
            return Err(invalid());
        }
        let initial = if let Some(material) = material {
            let mut connection = connect_update(&chosen, Zeroizing::new(*key), true, true)?;
            if !connection.handover {
                return Err(invalid());
            }
            let until = Instant::now() + handover::WINDOW;
            handover::send(
                &mut connection.stream,
                Message::Takeover {
                    token: messages::Secret32(Zeroizing::new(
                        material[32..].try_into().map_err(|_| invalid())?,
                    )),
                },
                &[],
                &[],
                until,
            )?;
            let sessions = handover::collect(&connection.stream, until)?;
            handover::send(&mut connection.stream, Message::Adopted {}, &[], &[], until)?;
            Some(sessions)
        } else {
            None
        };
        match serve(&chosen, &key, initial) {
            Err(e)
                if e.get_ref().is_some_and(|e| e.is::<BindFallback>())
                    && !successor
                    && chosen != os::fallback() =>
            {
                let fallback = os::fallback();
                if !os::fits(&fallback) {
                    return Err(invalid());
                }
                serve(&fallback, &key, None)
            }
            result => result,
        }
    };
    if run().is_ok() {
        0
    } else {
        1
    }
}

/// A future native app caller can use this after its switch and keychain checks. Nothing invokes it in 153d.
pub fn spawn(exe: &Path, dir: &Path, key: &Zeroizing<[u8; 32]>) -> io::Result<u32> {
    os::spawn(exe, dir, key)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Named {
        caller: Caller,
        uid: u32,
    }
    impl Peers for Named {
        fn program(&self, _: &Caller) -> Option<PathBuf> {
            None
        }
        fn own_program(&self) -> Option<PathBuf> {
            None
        }
        fn parent(&self, _: i32) -> Option<i32> {
            None
        }
        fn socket_peer(&self, _: &UnixStream) -> Option<(Caller, u32)> {
            Some((self.caller, self.uid))
        }
    }
    fn named() -> Named {
        Named {
            caller: Caller {
                pid: 42,
                token: [0; 8],
            },
            uid: os::uid(),
        }
    }

    fn proved(stage: u8) -> (Peer, UnixStream) {
        let (stream, reader) = UnixStream::pair().unwrap();
        let mut peer = Peer::new(stream, &named(), Health::Healthy).unwrap();
        reader.set_nonblocking(true).unwrap();
        let transcript = Transcript {
            daemon_nonce: [1; 16],
            client_nonce: [2; 16],
            daemon_pid: 42,
        };
        let mut daemon =
            MutualProof::new(Zeroizing::new([7; 32]), transcript, Side::Daemon).unwrap();
        let mut client =
            MutualProof::new(Zeroizing::new([7; 32]), transcript, Side::Client).unwrap();
        daemon.answer().unwrap();
        daemon.verify(&client.answer().unwrap()).unwrap();
        peer.proof = Some(daemon);
        peer.stage = stage;
        peer.output.zeroize();
        (peer, reader)
    }

    impl Peer {
        fn test_tick(
            &mut self,
            key: &Zeroizing<[u8; 32]>,
            control: &mut Handover,
        ) -> io::Result<bool> {
            let mut sessions = Terminals::default();
            self.tick(key, &named(), &mut sessions, control)?;
            self.tick(key, &named(), &mut sessions, control)
        }
    }

    #[test]
    fn only_proved_apps_prepare_and_only_proved_successors_with_a_live_token_take_over() {
        let key = Zeroizing::new([7; 32]);
        for stage in [0, 1, 2, 4] {
            let (mut peer, mut reader) = proved(stage);
            let mut control = Handover {
                supported: true,
                grant: None,
            };
            handover::send(
                &mut reader,
                Message::PrepareHandover {
                    token: messages::Secret32(Zeroizing::new([8; 32])),
                },
                &[],
                &[],
                Instant::now() + PROVE,
            )
            .unwrap();
            assert!(peer.test_tick(&key, &mut control).is_err());
            assert!(control.grant.is_none());
        }
        let (mut peer, mut reader) = proved(3);
        let mut control = Handover {
            supported: true,
            grant: None,
        };
        handover::send(
            &mut reader,
            Message::PrepareHandover {
                token: messages::Secret32(Zeroizing::new([8; 32])),
            },
            &[],
            &[],
            Instant::now() + PROVE,
        )
        .unwrap();
        peer.test_tick(&key, &mut control).unwrap();
        assert!(control.grant.is_some());
        handover::send(
            &mut reader,
            Message::Takeover {
                token: messages::Secret32(Zeroizing::new([8; 32])),
            },
            &[],
            &[],
            Instant::now() + PROVE,
        )
        .unwrap();
        assert!(peer.test_tick(&key, &mut control).is_err());
        assert!(
            control.grant.is_some(),
            "app role consumed a successor's token"
        );
        for signed in [false, true] {
            let (mut peer, mut reader) = proved(4);
            let mut control = Handover {
                supported: signed,
                grant: Some(Grant::new(messages::Secret32(Zeroizing::new([8; 32])))),
            };
            handover::send(
                &mut reader,
                Message::Takeover {
                    token: messages::Secret32(Zeroizing::new([9; 32])),
                },
                &[],
                &[],
                Instant::now() + PROVE,
            )
            .unwrap();
            assert!(peer.test_tick(&key, &mut control).is_err());
        }
    }

    #[test]
    fn peer_uid_and_audit_identity_are_checked_before_every_exchange() {
        let (stream, mut reader) = UnixStream::pair().unwrap();
        // The read below waits for the end rather than expecting it at once (item 153l): a program another test starts
        // beside this one holds a copy of every descriptor this process has until it runs its own (a fork copies them all),
        // so the refused stream's end can come a moment after `Peer::new` drops it. One that never ends still fails.
        reader
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let foreign = Named {
            uid: os::uid().wrapping_add(1),
            ..named()
        };
        assert!(Peer::new(stream, &foreign, Health::Healthy).is_err());
        let mut byte = [0];
        assert_eq!(reader.read(&mut byte).unwrap(), 0);
        for change_uid in [false, true] {
            let (stream, mut reader) = UnixStream::pair().unwrap();
            let mut peer = Peer::new(stream, &named(), Health::Healthy).unwrap();
            let mut changed = named();
            if change_uid {
                changed.uid = changed.uid.wrapping_add(1);
            } else {
                changed.caller.token[7] += 1;
            }
            assert!(peer
                .tick(
                    &Zeroizing::new([7; 32]),
                    &changed,
                    &mut Terminals::default(),
                    &mut Handover::default()
                )
                .is_err());
            drop(peer);
            assert_eq!(reader.read(&mut byte).unwrap(), 0);
        }
    }

    #[test]
    fn incoming_capacity_is_bounded_at_the_limit_and_on_bad_prefixes() {
        for length in [super::super::MAX_FRAME, super::super::MAX_FRAME + 1] {
            let (mut writer, mut reader) = UnixStream::pair().unwrap();
            writer
                .write_all(&((length - 4) as u32).to_be_bytes())
                .unwrap();
            let mut input = Incoming::new();
            let result = input.read(&mut reader);
            if length <= super::super::MAX_FRAME {
                assert!(result.unwrap().is_none());
                assert_eq!(input.bytes.capacity(), length);
            } else {
                assert!(result.is_err());
            }
            assert!(input.bytes.capacity() <= super::super::MAX_FRAME);
        }
    }

    #[test]
    fn a_silent_authenticated_app_is_not_subject_to_the_proof_deadline() {
        let (stream, _reader) = UnixStream::pair().unwrap();
        let mut peer = Peer::new(stream, &named(), Health::Healthy).unwrap();
        let transcript = Transcript {
            daemon_nonce: [1; 16],
            client_nonce: [2; 16],
            daemon_pid: 42,
        };
        let mut proof =
            MutualProof::new(Zeroizing::new([7; 32]), transcript, Side::Daemon).unwrap();
        let mut client =
            MutualProof::new(Zeroizing::new([7; 32]), transcript, Side::Client).unwrap();
        let _ = proof.answer().unwrap();
        proof.verify(&client.answer().unwrap()).unwrap();
        peer.proof = Some(proof);
        peer.stage = 3;
        peer.until = Instant::now() - Duration::from_secs(1);
        assert!(peer
            .tick(
                &Zeroizing::new([7; 32]),
                &named(),
                &mut Terminals::default(),
                &mut Handover::default()
            )
            .is_ok());
    }

    #[test]
    fn the_app_waits_longer_than_the_daemon_gives_a_peer() {
        assert!(ANSWER > PROVE);
    }

    /// A peer that has proven itself and says hello, answered by a daemon whose probe said `health`.
    fn ack_for(health: Health) -> Message {
        let (stream, mut app) = UnixStream::pair().unwrap();
        app.set_nonblocking(true).unwrap();
        let mut peer = Peer::new(stream, &named(), health).unwrap();
        let transcript = Transcript {
            daemon_nonce: [1; 16],
            client_nonce: [2; 16],
            daemon_pid: 42,
        };
        let mut proof = MutualProof::new(Zeroizing::new([7; 32]), transcript, Side::Daemon).unwrap();
        let mut client = MutualProof::new(Zeroizing::new([7; 32]), transcript, Side::Client).unwrap();
        let _ = proof.answer().unwrap();
        proof.verify(&client.answer().unwrap()).unwrap();
        peer.proof = Some(proof);
        peer.stage = 2;
        let hello = Message::Hello { protocols: vec![1], role: Role::App };
        app.write_all(&messages::encode(&envelope(hello), &[]).unwrap()).unwrap();
        let key = Zeroizing::new([7; 32]);
        let mut sessions = Terminals::default();
        let mut bytes = Vec::new();
        let until = Instant::now() + Duration::from_secs(5);
        loop {
            peer.tick(&key, &named(), &mut sessions, &mut Handover::default()).unwrap();
            let mut chunk = [0u8; 4096];
            match app.read(&mut chunk) {
                Ok(n) if n > 0 => bytes.extend_from_slice(&chunk[..n]),
                _ => {}
            }
            // the daemon's challenge was queued first; the ack is the last frame once the hello has been answered
            let mut rest = &bytes[..];
            let mut last = None;
            while rest.len() >= 4 {
                let Ok(length) = frame::frame_length(rest) else { break };
                if rest.len() < length {
                    break;
                }
                last = Some(messages::decode(&rest[..length]).unwrap().0.message);
                rest = &rest[length..];
            }
            if let Some(Message::HelloAck { .. }) = &last {
                return last.unwrap();
            }
            assert!(Instant::now() < until, "no hello-ack");
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Takes `file`'s lock, which a handle this test has just dropped held. A program another test starts beside this one holds
    /// a copy of every descriptor this process has until it runs its own (a fork copies them all), and an `flock` lasts while
    /// any copy of its handle does, so a lock let go of can come free a moment after the drop.
    fn hold(file: &File) {
        let until = Instant::now() + Duration::from_secs(10);
        while !os::lock(file).unwrap() {
            assert!(
                Instant::now() < until,
                "a lock that was let go of stayed held"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// Item 153l. Two opens of one file are two holders to `flock`, as a starting daemon and a check in another process
    /// are: a lock the check lets go of within the wait is taken, and one held past it is left to its holder.
    #[test]
    fn a_lock_held_for_a_moment_is_waited_for_and_one_held_past_the_wait_is_left_alone() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("m153l-take-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("daemon.lock");
        let open = || {
            fs::OpenOptions::new()
                .create(true)
                .truncate(false)
                .read(true)
                .write(true)
                .open(&path)
                .unwrap()
        };
        // A free lock is taken at once, with no wait at all.
        take(&open(), Duration::ZERO, false).unwrap();

        let check = open();
        hold(&check);
        let release = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            drop(check);
        });
        let begun = Instant::now();
        let daemon = open();
        take(&daemon, LOCK_WAIT, false).unwrap();
        assert!(begun.elapsed() >= Duration::from_millis(100));
        release.join().unwrap();
        drop(daemon);

        let live = open();
        hold(&live);
        let begun = Instant::now();
        let refused = take(&open(), Duration::from_millis(200), false).unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::PermissionDenied);
        assert!(begun.elapsed() >= Duration::from_millis(200));
        // The live holder still has it.
        assert!(!os::lock(&open()).unwrap());
        drop(live);
        let _ = fs::remove_dir_all(&root);
    }

    /// Item 153l, the lead's review. A new daemon waits for a held lock only while its file names no running process, and
    /// a successor waits for its predecessor's whatever the file says. Reading the file never moves the daemon's own offset,
    /// from which it writes its record once the lock is its own.
    #[test]
    fn a_held_lock_is_waited_for_only_while_its_file_names_no_running_daemon() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("m153l-record-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("daemon.lock");
        let open = || {
            fs::OpenOptions::new()
                .create(true)
                .truncate(false)
                .read(true)
                .write(true)
                .open(&path)
                .unwrap()
        };
        let me = std::process::id();
        let started = crate::running::process_start(me).unwrap();
        let ours = super::super::app_version();
        let record = |pid: u32, started: u64, version: &str| {
            serde_json::json!({"pid": pid, "started": started, "version": version, "protocol": 1})
                .to_string()
        };
        // What a check or a daemon still starting holds: a file with nothing in it yet, or the record of a daemon that has
        // ended (its pid now another process's, or none). The lock is waited for, and the offset stays at the start.
        for contents in [String::new(), record(me, 0, ours), record(0, started, ours)] {
            fs::write(&path, &contents).unwrap();
            let check = open();
            hold(&check);
            let release = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(100));
                drop(check);
            });
            let daemon = open();
            take(&daemon, LOCK_WAIT, false).unwrap();
            assert_eq!(
                (&daemon).stream_position().unwrap(),
                0,
                "reading the record moved the offset the daemon writes its own from"
            );
            release.join().unwrap();
        }
        // A running daemon's record: of this version, of the older one a hand-over's predecessor has, or of a newer one; and
        // a file that is not a record at all. A new daemon gives up at once, long before its wait would end, and a
        // successor waits until the holder lets go, as a predecessor does once it has handed over.
        for contents in [
            record(me, started, ours),
            record(me, started, "0.0.0"),
            record(me, started, "99.0.0"),
            "not a record".into(),
        ] {
            fs::write(&path, &contents).unwrap();
            let live = open();
            hold(&live);
            let begun = Instant::now();
            let refused = take(&open(), Duration::from_secs(5), false).unwrap_err();
            assert_eq!(refused.kind(), io::ErrorKind::PermissionDenied);
            assert!(
                begun.elapsed() < Duration::from_secs(1),
                "a new daemon waited beside a running daemon's lock ({contents})"
            );
            let release = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(100));
                drop(live);
            });
            take(&open(), SUCCESSOR_LOCK_WAIT, true).unwrap();
            release.join().unwrap();
        }
        let _ = fs::remove_dir_all(&root);
    }

    /// Item 153l, the lead's review. A peer whose other end has closed holds no place, whatever it sent last that the daemon
    /// has yet to read; two that are still there hold both places, whatever they have sent (S11).
    #[test]
    fn a_closed_peer_holds_no_place_whatever_it_left_unread() {
        let peer = || {
            let (stream, app) = UnixStream::pair().unwrap();
            (Peer::new(stream, &named(), Health::Healthy).unwrap(), app)
        };
        let (first, mut first_app) = peer();
        let (second, mut second_app) = peer();
        first_app.write_all(b"its last frame").unwrap();
        second_app.write_all(b"its last frame").unwrap();
        let clients = vec![first, second];
        assert!(
            !room(&clients),
            "two that are still there, with bytes unread, gave up a place"
        );
        drop(first_app);
        drop(second_app);
        // An end is gone once nothing holds it, and a program another test starts beside this one holds a copy of every
        // descriptor this process has until it runs its own (a fork copies them all), so the ends may go a moment after the
        // drops. Nothing reads the bytes meanwhile, so a look that waited for them to be read would never find room.
        let until = Instant::now() + Duration::from_secs(10);
        while !room(&clients) {
            assert!(
                Instant::now() < until,
                "two that closed with their last frames unread still hold their places"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
        let mut unread = [0u8; 14];
        (&clients[0].stream).read_exact(&mut unread).unwrap();
        assert_eq!(&unread, b"its last frame", "looking took the bytes");
    }

    /// The wait fits the time the daemon's start is given: with the trust probe's three seconds it stays inside the five
    /// an app waits for a daemon it started (`Backend::reach`), and a daemon kept out by one still starting ends well
    /// inside the four seconds the S5 tests allow it.
    #[test]
    fn the_lock_wait_fits_the_start_an_app_waits_for() {
        assert!(LOCK_WAIT + health::DEADLINE < Duration::from_secs(5));
        assert!(LOCK_WAIT <= Duration::from_secs(1));
        assert!(SUCCESSOR_LOCK_WAIT >= LOCK_WAIT);
    }

    #[test]
    fn hello_ack_carries_the_health_the_daemons_probe_found() {
        for health in [Health::Healthy, Health::Degraded] {
            let Message::HelloAck { health: said, protocol: Version, daemon_pid, handover, .. } = ack_for(health) else {
                panic!("hello-ack")
            };
            assert_eq!(said, health);
            assert_eq!(daemon_pid, std::process::id());
            assert!(!handover);
        }
    }
}
