//! Session state belongs to the one serving loop. It never interprets an agent's output or synthesizes input.
use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use super::messages::{CloseSignal, ErrorCode, Message, OpenRequest};
use super::records::*;
use super::{history::History, mask_screen::ScreenMasker, mask_stream::StreamMasker, os};

pub const ACK_WAIT: Duration = Duration::from_secs(30);
const INPUT_BYTES: usize = 256 * 1024;
/// One logical lane input can be a pasted picture or Claude Code's echo of a large tool input in an approval. The app
/// splits it into bounded frames, so a lane's queue holds more than a terminal's keystrokes; it is still bounded, and
/// a full queue refuses rather than growing.
pub const LANE_INPUT_BYTES: usize = 16 * 1024 * 1024;

pub struct Delivery {
    pub peer: u64,
    pub message: Message,
    pub tail: Vec<u8>,
}
impl Delivery {
    fn new(peer: u64, message: Message) -> Self {
        Self {
            peer,
            message,
            tail: vec![],
        }
    }
}

struct PendingInput {
    bytes: Vec<u8>,
    /// A lane's opaque reconstruction entry. It is kept only once every byte of `bytes` reached the program.
    tape: Vec<u8>,
}

struct Terminal {
    record: SessionRecord,
    pty: Option<os::Program>,
    ring: History,
    owner: u64,
    attached: Option<u64>,
    input: VecDeque<PendingInput>,
    offset: usize,
    queued: usize,
    /// Some bytes of a lane's logical input reached the program, and the frame carrying its tape entry has not
    /// finished. A logical input may span several frames, so a zero `offset` alone does not prove a whole line.
    uncommitted: bool,
    unacked: u64,
    blocked: bool,
    progress: Instant,
    closing: Option<Instant>,
    /// Masks a terminal's output on both screens (items 205c and 205d); none for a lane, whose stdout the core parses (see
    /// [`Terminal::output`]).
    masker: Option<ScreenMasker>,
    /// Masks a pipe lane's stderr; idle for a terminal, which has no second stream.
    stderr_masker: StreamMasker,
}
impl Terminal {
    fn masker_for(kind: SessionKind, size: Size) -> Option<ScreenMasker> {
        (kind == SessionKind::Terminal).then(|| ScreenMasker::new(size))
    }
    fn detach(&mut self) {
        self.attached = None;
        self.record.attached = false;
        // Bytes an app queued but the program has not read are not authority to answer after detach. A lane that
        // already received part of a line can no longer be rebuilt from its tape, so its history says so.
        if self.offset != 0 || self.uncommitted {
            self.ring.invalidate();
        }
        self.input.clear();
        self.offset = 0;
        self.queued = 0;
        self.uncommitted = false;
        self.unacked = 0;
        self.blocked = false;
    }
    fn signal(&mut self, signal: CloseSignal) {
        if let Some(pty) = &mut self.pty {
            pty.signal(self.record.process, signal);
        }
    }
    fn close(&mut self, now: Instant, signal: CloseSignal) {
        self.detach();
        self.signal(signal);
        self.closing = Some(now + Duration::from_secs(2));
    }
    /// A terminal's output as the program wrote it. It is masked here (item 205c, `docs/terminal-masking.md`) before it
    /// reaches the ring, the flow-control count or the page, so only masked bytes are ever kept, replayed, counted or
    /// handed over. A lane's stdout is not masked here: the core parses it, and masks what it shows.
    fn output(&mut self, bytes: Vec<u8>, now: Instant, deliveries: &mut Vec<Delivery>) {
        let bytes = match &mut self.masker {
            Some(masker) => masker.feed(&bytes, now),
            None => bytes,
        };
        self.emit(bytes, now, deliveries);
    }
    /// A pipe lane's stderr, masked by a masker of its own: it is a second stream, so a key cut across the two streams'
    /// reads is never one text.
    fn error_output(&mut self, bytes: Vec<u8>, now: Instant, deliveries: &mut Vec<Delivery>) {
        let bytes = self.stderr_masker.feed(&bytes, now);
        self.emit_error(bytes, now, deliveries);
    }
    /// Hands on what the maskers held back once their time is up, or at once when `all` (the program ended, or a
    /// handover is about to freeze the loop). A flush hides more, never less.
    fn release_held(&mut self, now: Instant, all: bool, deliveries: &mut Vec<Delivery>) {
        let (out, error) = if all {
            (
                self.masker.as_mut().map(|m| m.flush()),
                Some(self.stderr_masker.flush()),
            )
        } else {
            (
                self.masker.as_mut().map(|m| m.poll(now)),
                Some(self.stderr_masker.poll(now)),
            )
        };
        if let Some(bytes) = out {
            self.emit(bytes, now, deliveries);
        }
        if let Some(bytes) = error {
            self.emit_error(bytes, now, deliveries);
        }
    }
    fn emit_error(&mut self, bytes: Vec<u8>, now: Instant, deliveries: &mut Vec<Delivery>) {
        if bytes.is_empty() {
            return;
        }
        self.ring.stderr(&bytes);
        self.deliver(bytes, Stream::Stderr, now, deliveries);
    }
    fn emit(&mut self, bytes: Vec<u8>, now: Instant, deliveries: &mut Vec<Delivery>) {
        if bytes.is_empty() {
            return;
        }
        self.ring.push(&bytes);
        self.deliver(bytes, Stream::Output, now, deliveries);
    }
    /// Queues `bytes` for the attached peer as frames no larger than a replay's. A masked redraw of a big alternate screen
    /// can be far past one frame (a read is bounded, the screen it completes is not), and a frame the encoder refuses
    /// would close the shared connection. The bytes are counted once, in order.
    fn deliver(&mut self, bytes: Vec<u8>, stream: Stream, now: Instant, deliveries: &mut Vec<Delivery>) {
        let Some(peer) = self.attached else { return };
        if self.unacked == 0 {
            self.progress = now;
        }
        self.unacked = self.unacked.saturating_add(bytes.len() as u64);
        self.blocked |= self.unacked >= crate::sessions::FLOW_HIGH;
        let id = &self.record.id;
        // A read is at most one frame, so the common case hands the bytes on without a copy.
        if bytes.len() <= crate::sessions::COALESCE_BYTES {
            deliveries.push(Delivery { peer, message: Message::Output { id: id.clone(), stream }, tail: bytes });
            return;
        }
        for chunk in bytes.chunks(crate::sessions::COALESCE_BYTES) {
            deliveries.push(Delivery {
                peer,
                message: Message::Output { id: id.clone(), stream },
                tail: chunk.to_vec(),
            });
        }
    }
}

#[derive(Default)]
pub struct Terminals {
    live: HashMap<String, Terminal>,
    ended: VecDeque<String>,
    /// Masked text a handover's flush put in the rings, for the next tick to deliver if the handover fails and this loop
    /// goes on; a handover that succeeds drops it, and the page replays the ring from the successor.
    pending: Vec<Delivery>,
    /// Why the newest open was refused, for a test to print (item 153m): the step that failed and the system's error
    /// number, never a request's words.
    #[cfg(test)]
    refusal: Option<String>,
}
impl Terminals {
    /// Borrow descriptors while the old loop is frozen. Failure leaves ownership and attachments untouched.
    pub fn snapshot(&self) -> io::Result<super::handover::Snapshot> {
        let mut entries: Vec<_> = self.live.values().collect();
        entries.sort_by(|a, b| a.record.id.cmp(&b.record.id));
        if entries
            .iter()
            .any(|t| !t.record.keep || t.closing.is_some())
        {
            return Err(os::refused());
        }
        let mut manifest = Manifest {
            version: Version,
            sessions: vec![],
        };
        let mut output = vec![];
        let mut descriptors = vec![];
        let mut stderr = vec![];
        let mut reconstruction = vec![];
        for t in entries {
            let bytes = t.ring.bytes();
            manifest.sessions.push(ManifestSession {
                session: t.record.clone(),
                modes: t.ring.modes(),
                retained: Retention {
                    output_bytes: bytes.len() as u32,
                    stderr_bytes: t.ring.error_bytes().len() as u32,
                    reconstruction_bytes: t.ring.reconstruction().len() as u32,
                    dropped: t.ring.dropped(),
                    // Queued input is not transferred, so part of a line already written cannot be rebuilt.
                    complete: t.ring.complete() && t.offset == 0 && !t.uncommitted,
                },
                drawing: t.masker.as_ref().and_then(|m| m.drawing()),
                // Every terminal's ring here holds only bytes the masker handed on, an exited one's included.
                masked: t.record.kind == SessionKind::Terminal,
                // Every session's stderr ring here holds only bytes its stream masker handed on.
                stderr_masked: true,
                // Where a terminal's output or a lane's stderr stood inside a control sequence, with no text (items 205f
                // and 205g). An exited session reads nothing more, so its scanner place is not carried.
                scanning: match t.record.kind {
                    SessionKind::Terminal => t.masker.as_ref().and_then(|m| m.scanning()),
                    SessionKind::Lane if matches!(t.record.status, SessionState::Running {}) => {
                        t.stderr_masker.scanning()
                    }
                    SessionKind::Lane => None,
                },
            });
            output.push(bytes);
            stderr.push(t.ring.error_bytes());
            reconstruction.push(t.ring.reconstruction());
            if let Some(pty) = &t.pty {
                descriptors.extend(pty.fds());
            }
        }
        Ok(super::handover::Snapshot {
            manifest,
            output,
            stderr,
            reconstruction,
            descriptors,
        })
    }

    pub fn adopt(
        manifest: Manifest,
        output: Vec<Vec<u8>>,
        stderr: Vec<Vec<u8>>,
        reconstruction: Vec<Vec<u8>>,
        fds: Vec<std::os::fd::OwnedFd>,
    ) -> io::Result<Self> {
        manifest.validate().map_err(|_| os::refused())?;
        let refs = super::handover::descriptor_refs(&manifest)?;
        if output.len() != manifest.sessions.len()
            || stderr.len() != output.len()
            || reconstruction.len() != output.len()
            || fds.len() != refs.len()
            || manifest.sessions.iter().zip(&output).any(|(entry, bytes)| {
                !entry.session.keep || bytes.len() != entry.retained.output_bytes as usize
            })
        {
            return Err(os::refused());
        }
        // The shadows' cells are the daemon's memory, so a manifest past the budget is refused as an open past it is.
        let shadows: u32 = manifest
            .sessions
            .iter()
            .filter(|e| e.session.kind == SessionKind::Terminal)
            // An exited terminal released its shadow when it ended, so it holds no cells here either.
            .filter(|e| matches!(e.session.status, SessionState::Running {}))
            .map(|e| e.session.size.cells())
            .fold(0, u32::saturating_add);
        if shadows > MAX_TOTAL_CELLS {
            return Err(os::refused());
        }
        let mut adopted = Self::default();
        let mut fds = fds.into_iter();
        for (((mut entry, mut bytes), error), tape) in manifest
            .sessions
            .into_iter()
            .zip(output)
            .zip(stderr)
            .zip(reconstruction)
        {
            if error.len() != entry.retained.stderr_bytes as usize
                || tape.len() != entry.retained.reconstruction_bytes as usize
            {
                return Err(os::refused());
            }
            // A predecessor from before the masker kept a terminal's output as the program wrote it, so its ring may hold
            // a credential and the successor's masker, which only guards what comes next, would replay it as if masked.
            // That history is dropped and counted as dropped (the replay says it is incomplete); the program goes on.
            if entry.session.kind == SessionKind::Terminal && !entry.masked && !bytes.is_empty() {
                entry.retained.dropped = entry.retained.dropped.saturating_add(bytes.len() as u64);
                entry.retained.complete = false;
                bytes.clear();
            }
            // The same for a lane's stderr: the predecessor's stderr masker only guards what comes next, so retained
            // stderr that was never masked is dropped and counted as dropped, and the lane's replay says it is incomplete.
            let mut error = error;
            if entry.session.kind == SessionKind::Lane && !entry.stderr_masked && !error.is_empty() {
                entry.retained.dropped = entry.retained.dropped.saturating_add(error.len() as u64);
                entry.retained.complete = false;
                error.clear();
            }
            let ring =
                History::restore(&entry, &bytes, &error, &tape).map_err(|_| os::refused())?;
            let stderr_tail = error;
            let mut record = entry.session;
            record.attached = false;
            // The successor's masker starts from the ring, which holds only masked bytes: on the alternate screen its
            // shadow is the screen the page shows, so its diffs go on from there and nothing unmasked crossed (item 205d).
            // The scanners start where the predecessor's stood inside a control sequence, for both a terminal's output
            // (item 205f) and a lane's stderr (item 205g), so the rest of one cut at the handover is read as the reader
            // reads it (a predecessor from before these items carried none, and the masker then starts in text).
            // An exited terminal keeps no masker, as on the live path: it has nothing more to mask and holds no shadow.
            let running = matches!(record.status, SessionState::Running {});
            let mut scanning = entry.scanning;
            let masker = (record.kind == SessionKind::Terminal && running).then(|| {
                let mut m = ScreenMasker::resumed(record.size, &ring.replay(), ring.alternate(), entry.drawing);
                if let Some(s) = scanning.take() {
                    m.resume_scanning(s);
                }
                m
            });
            let mut stderr_masker = StreamMasker::resumed(&stderr_tail);
            if record.kind == SessionKind::Lane && running {
                if let Some(s) = scanning.take() {
                    stderr_masker.resume_scanning(s);
                }
            }
            let pty = if running {
                Some(match record.kind {
                    SessionKind::Terminal => os::Program::Terminal(os::Terminal::adopt(
                        fds.next().ok_or_else(os::refused)?,
                        record.process,
                    )?),
                    SessionKind::Lane => os::Program::Pipes(os::Pipes::adopt(
                        [
                            fds.next().ok_or_else(os::refused)?,
                            fds.next().ok_or_else(os::refused)?,
                            fds.next().ok_or_else(os::refused)?,
                        ],
                        record.process,
                    )?),
                })
            } else {
                adopted.ended.push_back(record.id.clone());
                None
            };
            adopted.live.insert(
                record.id.clone(),
                Terminal {
                    record,
                    pty,
                    ring,
                    owner: 0,
                    attached: None,
                    input: VecDeque::new(),
                    offset: 0,
                    queued: 0,
                    uncommitted: false,
                    unacked: 0,
                    blocked: false,
                    progress: Instant::now(),
                    closing: None,
                    masker,
                    stderr_masker,
                },
            );
        }
        if fds.next().is_some() {
            return Err(os::refused());
        }
        Ok(adopted)
    }

    /// There is deliberately no close/stop/disconnect call on the successful hand-over path.
    pub fn release(&mut self) {
        *self = Self::default();
    }

    pub fn is_empty(&self) -> bool {
        self.live.values().all(|t| t.pty.is_none())
    }
    pub fn list(&self) -> Vec<SessionRecord> {
        self.live.values().map(|t| t.record.clone()).collect()
    }
    /// Each descriptor is watched only when the next tick would read or write it: the registrations are one-shot,
    /// so a ready descriptor that is never read would wake the loop at once on every pass.
    pub fn descriptors(&self) -> Vec<(i32, bool, bool)> {
        self.live
            .values()
            .flat_map(|t| {
                let reading = t.attached.is_some() || t.closing.is_some();
                t.pty
                    .as_ref()
                    .map(|p| {
                        p.watches(
                            !t.blocked && t.ring.read_limit(reading) > 0,
                            !t.blocked || t.attached.is_none(),
                            !t.input.is_empty(),
                        )
                    })
                    .unwrap_or_default()
            })
            .collect()
    }

    /// The cells the live terminals' shadow screens hold together, against [`MAX_TOTAL_CELLS`].
    fn shadow_cells(&self) -> u32 {
        self.live
            .values()
            .filter(|t| t.masker.is_some())
            .map(|t| t.record.size.cells())
            .fold(0, u32::saturating_add)
    }

    fn prune(&mut self) {
        while self.ended.len() > MAX_TOMBSTONES
            || self.live.len() >= MAX_SESSIONS && !self.ended.is_empty()
        {
            if let Some(id) = self.ended.pop_front() {
                self.live.remove(&id);
            }
        }
    }
    pub fn disconnect(&mut self, peer: u64, now: Instant) {
        for t in self.live.values_mut() {
            if t.attached == Some(peer) {
                t.detach();
            }
            if t.owner == peer && !t.record.keep && t.pty.is_some() {
                t.close(now, CloseSignal::Hangup);
            }
        }
    }
    pub fn stop(&mut self, now: Instant) {
        for t in self.live.values_mut().filter(|t| t.pty.is_some()) {
            t.close(now, CloseSignal::Hangup);
        }
    }
    pub fn command(
        &mut self,
        peer: u64,
        message: Message,
        tail: &[u8],
        now: Instant,
    ) -> Vec<Delivery> {
        let mut out = Vec::new();
        let result = self.apply(peer, message, tail, now, &mut out);
        if let Err(code) = result {
            out.push(Delivery::new(peer, Message::Error { code }));
        }
        out
    }
    fn apply(
        &mut self,
        peer: u64,
        message: Message,
        tail: &[u8],
        now: Instant,
        out: &mut Vec<Delivery>,
    ) -> Result<(), ErrorCode> {
        match message {
            Message::List {} => out.push(Delivery::new(
                peer,
                Message::ListReply {
                    sessions: self.list(),
                },
            )),
            Message::Open { request } => {
                self.prune();
                if self.live.len() >= MAX_SESSIONS {
                    return Err(ErrorCode::Busy);
                }
                if self.live.contains_key(&request.id) {
                    return Err(ErrorCode::Busy);
                }
                if request.kind == SessionKind::Terminal && self.shadow_cells().saturating_add(request.size.cells()) > MAX_TOTAL_CELLS {
                    return Err(ErrorCode::Busy);
                }

                // The app builds the complete launch plan from its allow-list. Only a proved app reaches here.
                let pty = os::Program::spawn(&request).map_err(|_why| {
                    #[cfg(test)]
                    {
                        self.refusal = Some(_why.to_string());
                    }
                    ErrorCode::Refused
                })?;
                let process = pty.identity();
                let ring = History::new(request.kind, &request.reconstruction);
                let OpenRequest {
                    id,
                    kind,
                    label,
                    folder,
                    size,
                    keep,
                    meta,
                    ..
                } = request;
                let record = SessionRecord {
                    version: Version,
                    id: id.clone(),
                    kind,
                    label,
                    folder,
                    size,
                    process,
                    started_at_ms: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as u64,
                    attached: true,
                    keep,
                    meta,
                    status: SessionState::Running {},
                };
                out.push(Delivery::new(
                    peer,
                    Message::OpenOk {
                        session: record.clone(),
                    },
                ));
                self.live.insert(
                    id,
                    Terminal {
                        record,
                        pty: Some(pty),
                        ring,
                        owner: peer,
                        attached: Some(peer),
                        input: VecDeque::new(),
                        offset: 0,
                        queued: 0,
                        uncommitted: false,
                        unacked: 0,
                        blocked: false,
                        progress: now,
                        closing: None,
                        masker: Terminal::masker_for(kind, size),
                        stderr_masker: StreamMasker::new(),
                    },
                );
            }
            Message::Attach { id, replay } => {
                let t = self.live.get_mut(&id).ok_or(ErrorCode::NotFound)?;
                if t.closing.is_some() {
                    return Err(ErrorCode::Busy);
                }
                if let Some(previous) = t.attached.filter(|previous| *previous != peer) {
                    out.push(Delivery::new(previous, Message::Detach { id: id.clone() }));
                }
                t.detach();
                t.attached = Some(peer);
                t.record.attached = true;
                // Ownership of an ephemeral session follows its attachment.
                if !t.record.keep {
                    t.owner = peer;
                }
                // Masked bytes a failed handover's flush left for the next tick are already in the ring. A replay carries
                // them (and counts their credit afresh), so sending them again would be acknowledged twice and overrun
                // `unacked`. Without a replay the same peer still gets them, and `detach` having cleared their credit, they
                // are counted again here; another peer never asked for them.
                let mut kept = Vec::new();
                for d in std::mem::take(&mut self.pending) {
                    let ours = matches!(&d.message, Message::Output { id: i, .. } if *i == id);
                    if !ours {
                        kept.push(d);
                    } else if !replay && d.peer == peer {
                        t.unacked = t.unacked.saturating_add(d.tail.len() as u64);
                        t.progress = now;
                        kept.push(d);
                    }
                }
                self.pending = kept;
                if replay {
                    for (stream, bytes) in [
                        (Stream::Reconstruction, t.ring.reconstruction()),
                        (Stream::Output, t.ring.replay()),
                        (Stream::Stderr, t.ring.error_bytes()),
                    ] {
                        for chunk in bytes.chunks(crate::sessions::COALESCE_BYTES) {
                            t.unacked += chunk.len() as u64;
                            t.progress = now;
                            out.push(Delivery {
                                peer,
                                message: Message::Output {
                                    id: id.clone(),
                                    stream,
                                },
                                tail: chunk.to_vec(),
                            });
                        }
                    }
                }
                t.blocked = t.unacked >= crate::sessions::FLOW_HIGH;
                let dropped = t.ring.dropped();
                out.push(Delivery::new(
                    peer,
                    Message::ReplayEnd {
                        id: id.clone(),
                        dropped,
                        complete: t.ring.complete(),
                        modes: t.ring.modes(),
                    },
                ));
                if let SessionState::Exited { code } = t.record.status {
                    out.push(Delivery::new(peer, Message::Exit { id, code }));
                }
            }
            Message::Input { id, tape } => {
                // An input for a program this app does not hold (the helper let it go: a lane's full queue, its 30 s wait, another
                // app's attach), for one that is gone, or that races the program's exit or its close, is dropped for that program
                // alone: nothing is queued or written (S1, S2), and the app hears, or has heard, the detach, exit or close that
                // explains it. A refusal would end the whole connection, every kept terminal and lane on it included, since an error
                // names no request; and one input is several frames sent without waiting, so the rest of an input whose first frame
                // let its lane go arrive here too (153h review; train 18 review).
                let Some(t) = self.held(&id, peer) else {
                    return Ok(());
                };
                if t.pty.is_none() || t.closing.is_some() {
                    return Ok(());
                }
                let lane = t.record.kind == SessionKind::Lane;
                let tape = tape as usize;
                // Only a lane has a reconstruction tape, and its entry can only be the frame's own last bytes.
                if tape > tail.len() || (tape > 0 && !lane) {
                    return Err(ErrorCode::InvalidRequest);
                }
                let cap = if lane { LANE_INPUT_BYTES } else { INPUT_BYTES };
                if t.queued.saturating_add(tail.len()) > cap
                    || t.input.len() >= crate::sessions::INPUT_QUEUE
                {
                    if lane {
                        // A lane whose agent has stopped reading cannot take this input. That lane alone is let go of: its queue
                        // is emptied and nothing more of it is written (S2), and its app is told, so it shows the lane without
                        // its history, with Stop and Resume. The connection and every other lane stay (153h review).
                        t.detach();
                        out.push(Delivery::new(peer, Message::Detach { id }));
                        return Ok(());
                    }
                    // A terminal whose program has stopped reading drops this input, as a terminal in the app refuses a write to its
                    // full queue (`Sessions::write`); it stays attached and takes the next input once the program reads again. It was
                    // a `busy` refusal, which ended the connection and every kept terminal and lane on it (train 18 review).
                    return Ok(());
                }
                if !tail.is_empty() {
                    let (bytes, entry) = tail.split_at(tail.len() - tape);
                    t.queued += tail.len();
                    t.input.push_back(PendingInput {
                        bytes: bytes.to_vec(),
                        tape: entry.to_vec(),
                    });
                }
            }
            Message::Ack { id, bytes } => {
                // A late ack, for a session the helper has let this app go of (its 30 s wait, a takeover), is credit that no
                // longer counts: it is dropped, never a refusal that would end the connection (153h review).
                let Some(t) = self.live.get_mut(&id).filter(|t| t.attached == Some(peer)) else {
                    return Ok(());
                };
                if bytes > t.unacked {
                    return Err(ErrorCode::InvalidRequest);
                }
                if bytes > 0 {
                    t.unacked -= bytes;
                    t.progress = now;
                }
                if t.unacked <= crate::sessions::FLOW_LOW {
                    t.blocked = false;
                }
            }
            Message::Resize { id, size } => {
                // As an input: a resize that races a detach, the program's exit or its end changes nothing, for that program
                // alone, and never ends the connection (train 18 review). A terminal that will not take a size keeps its own.
                if size.validate().is_err() {
                    return Ok(());
                }
                let others = self.shadow_cells();
                let Some(t) = self.held(&id, peer) else {
                    return Ok(());
                };
                // A resize that would push the shadows past the budget is not taken, as one the pty refuses is not.
                let grown = t.masker.is_some()
                    && others.saturating_sub(t.record.size.cells()).saturating_add(size.cells()) > MAX_TOTAL_CELLS;
                if !grown && t.pty.as_ref().is_some_and(|pty| pty.resize(size).is_ok()) {
                    t.record.size = size;
                    if let Some(masker) = &mut t.masker {
                        masker.resize(size, std::time::Instant::now());
                    }
                }
            }
            Message::Foreground { id } => {
                // Polling can race a detach or close. A missing foreground never invalidates unrelated sessions.
                let pid = self
                    .live
                    .get(&id)
                    .filter(|t| t.attached == Some(peer) && t.closing.is_none())
                    .and_then(|t| t.pty.as_ref())
                    .and_then(os::Program::foreground);
                out.push(Delivery::new(peer, Message::ForegroundReply { id, pid }));
            }
            Message::Detach { id } => {
                // A program the helper already let this app go of (its 30 s wait, a lane's full queue, another app's attach), or
                // one that is gone, is let go of already: the app's detach crossed the helper's, and nothing is refused for it.
                if let Some(t) = self.held(&id, peer) {
                    t.detach();
                }
            }
            Message::Close { id, signal } => {
                let Some(t) = self.live.get_mut(&id) else {
                    // A bounded tombstone may have been evicted before the page closes its ended row.
                    out.push(Delivery::new(peer, Message::Closed { id }));
                    return Ok(());
                };
                // Closing is an explicit app action, including an unclaimed session in What keeps running.
                t.close(now, signal);
                out.push(Delivery::new(peer, Message::Closed { id: id.clone() }));
                if t.pty.is_none() {
                    self.live.remove(&id);
                    self.ended.retain(|s| s != &id);
                }
            }
            _ => return Err(ErrorCode::Refused),
        }
        Ok(())
    }
    /// The program `id` while app `peer` holds it, the only one whose frames may reach it (S1). None for one it does not hold or
    /// that is gone: a frame for it concerns that program alone, and is dropped rather than refused, since a refusal names no request
    /// and so ends the connection and everything on it (train 18 review).
    fn held(&mut self, id: &str, peer: u64) -> Option<&mut Terminal> {
        self.live.get_mut(id).filter(|t| t.attached == Some(peer))
    }
    /// Before a handover freezes this loop: everything the maskers hold goes into the rings, masked as a time out masks
    /// it, so the successor's rings lack nothing and none of it crosses unmasked (item 205c).
    pub fn flush_held(&mut self, now: Instant) {
        let mut out = Vec::new();
        for t in self.live.values_mut() {
            t.release_held(now, true, &mut out);
        }
        self.pending.extend(out);
    }
    /// The soonest a masker's held output is due, so the loop wakes for it rather than at its next 25 ms wait: the
    /// alternate screen's drawing waits for its hold (item 205d), and should wait no longer.
    pub fn deadline(&self) -> Option<Instant> {
        self.live
            .values()
            .flat_map(|t| [t.masker.as_ref().and_then(|m| m.deadline()), t.stderr_masker.deadline()])
            .flatten()
            .min()
    }
    pub fn tick(&mut self, now: Instant) -> Vec<Delivery> {
        // Output a failed handover left is sent only to the peer still attached to its terminal: after a detach the peer
        // has no credit for it. It waits, for a same-peer attach without a replay to count and send (`attach`), and goes
        // when its terminal does.
        let mut out = Vec::new();
        for d in std::mem::take(&mut self.pending) {
            let owner = match &d.message {
                Message::Output { id, .. } => Some(id),
                _ => None,
            };
            match owner.map(|id| self.live.get(id)) {
                None => out.push(d),
                Some(Some(t)) if t.attached == Some(d.peer) => out.push(d),
                Some(Some(_)) => self.pending.push(d),
                Some(None) => {}
            }
        }
        let mut ended = Vec::new();
        for (id, t) in &mut self.live {
            if t.unacked > 0 && now.saturating_duration_since(t.progress) >= ACK_WAIT {
                if let Some(peer) = t.attached {
                    out.push(Delivery::new(peer, Message::Detach { id: id.clone() }));
                }
                t.detach();
            }
            if t.closing.is_some_and(|deadline| now >= deadline) {
                t.signal(CloseSignal::Kill);
                t.closing = None;
            }
            let Some(pty) = t.pty.as_mut() else { continue };
            // Rule S2: the queue is written only while the app that filled it is attached; detach empties it.
            if t.attached.is_some() {
                if let Some(pending) = t.input.front() {
                    let written = if pending.bytes.len() == t.offset {
                        Ok(0)
                    } else {
                        pty.write(&pending.bytes[t.offset..])
                    };
                    match written {
                        Ok(n) => {
                            t.offset += n;
                            t.queued -= n;
                            if n > 0 && t.record.kind == SessionKind::Lane {
                                t.uncommitted = true;
                            }
                            if t.offset == pending.bytes.len() {
                                // The entry describes an input the program has now received whole, never one queued.
                                if !pending.tape.is_empty() {
                                    t.ring.journal(&pending.tape);
                                    t.uncommitted = false;
                                }
                                t.queued -= pending.tape.len();
                                t.input.pop_front();
                                t.offset = 0;
                            }
                        }
                        Err(e)
                            if e.kind() == io::ErrorKind::WouldBlock
                                || e.kind() == io::ErrorKind::Interrupted => {}
                        Err(_) => {
                            t.ring.invalidate();
                            t.input.clear();
                            t.offset = 0;
                            t.queued = 0;
                            t.uncommitted = false;
                        }
                    }
                }
            }
            if !t.blocked || t.attached.is_none() {
                if let os::Program::Pipes(pipes) = t.pty.as_mut().unwrap() {
                    let mut error = vec![0; STDERR_HISTORY];
                    if let Ok(n) = pipes.read_error(&mut error) {
                        if n > 0 {
                            error.truncate(n);
                            t.error_output(error, now, &mut out);
                        }
                    }
                }
            }
            let limit = t
                .ring
                .read_limit(t.attached.is_some() || t.closing.is_some())
                .min(crate::sessions::COALESCE_BYTES);
            if !t.blocked && limit > 0 {
                let mut bytes = vec![0; limit];
                let mut used = 0;
                let until = Instant::now() + crate::sessions::COALESCE_WINDOW;
                while used < bytes.len() {
                    match t.pty.as_mut().unwrap().read(&mut bytes[used..]) {
                        Ok(0) => break,
                        Ok(n) => used += n,
                        Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                    if Instant::now() >= until {
                        break;
                    }
                }
                if used > 0 {
                    bytes.truncate(used);
                    t.output(bytes, now, &mut out);
                }
            }
            // Text held back in case a key was still arriving goes out once its time is up, even when the program has
            // said nothing more and even while the page's credit is spent: it is a few hundred bytes at most.
            t.release_held(now, false, &mut out);
            // Reap only after EOF, so all final output precedes exit. A detached lane that is not read (its history is
            // full, or no longer reaches back) never sees EOF, so its exit alone ends it: nothing would read that
            // output anyway. No signal follows a reaped identity.
            let unread = t.record.kind == SessionKind::Lane
                && t.attached.is_none()
                && t.closing.is_none()
                && t.ring.read_limit(false) == 0;
            if t.pty.as_ref().is_some_and(|p| p.eof() || unread) {
                // Nothing more is coming to finish a key, so what is held goes out masked before the exit.
                t.release_held(now, true, &mut out);
                if let Some(code) = t.pty.as_mut().and_then(|p| p.exit()) {
                    t.pty = None;
                    t.closing = None;
                    t.record.status = SessionState::Exited { code };
                    t.ring.shrink(TOMBSTONE_HISTORY);
                    // Its final output was flushed above, so the shadow screen is no longer needed: dropping it frees
                    // its cells for the budget. The ring stays for a replay.
                    t.masker = None;
                    if let Some(peer) = t.attached {
                        out.push(Delivery::new(
                            peer,
                            Message::Exit {
                                id: id.clone(),
                                code,
                            },
                        ));
                    }
                    ended.push(id.clone());
                }
            }
        }
        self.ended.extend(ended);
        self.prune();
        out
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::super::messages::LaunchPlan;
    use super::*;
    pub fn request(key: usize, script: &str, keep: bool) -> OpenRequest {
        OpenRequest {
            id: format!("s{key}-0123456789abcdef"),
            kind: SessionKind::Terminal,
            label: "shell".into(),
            folder: "/private/tmp".into(),
            size: Size { rows: 24, cols: 80 },
            keep,
            meta: Metadata::default(),
            reconstruction: vec![],
            launch: LaunchPlan {
                argv: vec!["/bin/sh".into(), "-c".into(), script.into()],
                env: Environment::from([
                    ("PATH".into(), "/usr/bin:/bin".into()),
                    ("TERM".into(), "xterm-256color".into()),
                ]),
            },
        }
    }
    fn open(t: &mut Terminals, n: usize, script: &str, keep: bool) -> String {
        let request = request(n, script, keep);
        let id = request.id.clone();
        let out = t.command(1, Message::Open { request }, &[], Instant::now());
        // Names, an error's code, the step that refused and the system's own words for it only: a message may hold what a
        // person typed (item 153m).
        assert!(
            matches!(out[0].message, Message::OpenOk { .. }),
            "open {n} answered {:?}, refused at {:?}; this process holds {} descriptors",
            out.iter()
                .map(|d| match &d.message {
                    Message::Error { code } => format!("error {code:?}"),
                    message => message.name().to_owned(),
                })
                .collect::<Vec<_>>(),
            t.refusal,
            crate::term_daemon::os::descriptors_held()
        );
        id
    }
    fn until(t: &mut Terminals, mut f: impl FnMut(&[Delivery]) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let out = t.tick(Instant::now());
            if f(&out) {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "PTY did not reach expected state"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
    }
    /// A terminal that has exited keeps its ring for a replay but not its shadow screen, so two exited terminals of the
    /// biggest size do not leave the budget full for the next open.
    #[test]
    fn an_exited_terminal_gives_its_shadow_cells_back() {
        let mut t = Terminals::default();
        let id = open(&mut t, 1, "exit 0", true);
        assert!(t.shadow_cells() > 0);
        let deadline = Instant::now() + Duration::from_secs(5);
        while matches!(t.list()[0].status, SessionState::Running {}) {
            t.tick(Instant::now());
            assert!(Instant::now() < deadline, "the program did not exit");
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(matches!(t.list()[0].status, SessionState::Exited { .. }));
        assert_eq!(t.shadow_cells(), 0);
        assert!(t.live[&id].masker.is_none());
    }
    #[test]
    fn s2_detach_wait_and_replay_never_answers_a_waiting_agent() {
        let mut t = Terminals::default();
        let id = open(
            &mut t,
            1,
            "stty -echo; printf 'ask-once\\n'; read answer; printf 'answered:%s\\n' \"$answer\"",
            true,
        );
        let mut bytes = Vec::new();
        until(&mut t, |out| {
            for d in out {
                bytes.extend_from_slice(&d.tail);
            }
            bytes.windows(8).any(|b| b == b"ask-once")
        });
        t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
        // Input from the app that let go of it (its own detach crossed it): dropped for this terminal alone, never queued or
        // written, and never a refusal, which would end the connection (train 18 review). The ticks and the replay below show
        // that nothing reached the program.
        assert!(t
            .command(
                1,
                Message::Input { id: id.clone(), tape: 0 },
                b"unauthorized\n",
                Instant::now()
            )
            .is_empty());
        assert_eq!(t.live[&id].queued, 0);
        assert!(t.live[&id].input.is_empty());
        let deadline = Instant::now() + Duration::from_millis(150);
        while Instant::now() < deadline {
            assert!(t.tick(Instant::now()).is_empty());
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(matches!(t.list()[0].status, SessionState::Running {}));
        let replay = t.command(
            2,
            Message::Attach {
                id: id.clone(),
                replay: true,
            },
            &[],
            Instant::now(),
        );
        let bytes: Vec<_> = replay.iter().flat_map(|d| d.tail.clone()).collect();
        assert_eq!(
            String::from_utf8_lossy(&bytes).matches("ask-once").count(),
            1
        );
        assert!(!bytes.windows(9).any(|b| b == b"answered:"));
        assert!(t
            .command(
                2,
                Message::Input { id: id.clone(), tape: 0 },
                b"yes\n",
                Instant::now()
            )
            .is_empty());
        let mut bytes = Vec::new();
        until(&mut t, |out| {
            let mut exited = false;
            for d in out {
                bytes.extend_from_slice(&d.tail);
                if matches!(d.message, Message::Exit { .. }) {
                    assert!(
                        bytes.windows(12).any(|b| b == b"answered:yes"),
                        "exit preceded final output"
                    );
                    exited = true;
                }
            }
            exited
        });
    }

    #[test]
    fn end_to_end_credit_pauses_until_ack_and_thirty_seconds_detaches_without_killing() {
        let mut t = Terminals::default();
        // Use a wider space-separated line so pushing FLOW_HIGH bytes does not trigger hundreds of
        // thousands of per-newline secret-masking scans, and yield when tick() returns no output
        // so the test does not starve `/usr/bin/yes` on shared 3-vCPU macOS CI runners.
        let id = open(
            &mut t,
            2,
            "exec /usr/bin/yes 'x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x'",
            true,
        );
        let deadline = Instant::now() + Duration::from_secs(20);
        while !t.live[&id].blocked {
            let out = t.tick(Instant::now());
            assert!(
                Instant::now() < deadline,
                "terminal did not reach FLOW_HIGH ({} bytes) within 20s (unacked: {} bytes)",
                crate::sessions::FLOW_HIGH,
                t.live[&id].unacked,
            );
            if out.is_empty() {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        // Drain any trailing bytes held by the stream masker from the final read before FLOW_HIGH;
        // release_held intentionally delivers held bytes once HOLD_TIME elapses even while blocked.
        for _ in 0..4 {
            let Some(due) = t.deadline() else {
                break;
            };
            let _ = t.tick(due.max(Instant::now()));
        }
        assert!(t.deadline().is_none());
        let before = t.live[&id].unacked;
        assert!(before >= crate::sessions::FLOW_HIGH);
        assert!(t.tick(Instant::now()).is_empty());
        let credit = before - crate::sessions::FLOW_LOW;
        t.command(
            1,
            Message::Ack {
                id: id.clone(),
                bytes: credit,
            },
            &[],
            Instant::now(),
        );
        until(&mut t, |out| out.iter().any(|d| !d.tail.is_empty()));
        let progress = t.live[&id].progress;
        let out = t.tick(progress + ACK_WAIT);
        assert!(out
            .iter()
            .any(|d| matches!(d.message, Message::Detach { .. })));
        assert!(t.live[&id].attached.is_none());
        assert!(t.live[&id].pty.is_some());
        assert!(!t.live[&id].blocked);
        t.stop(Instant::now());
        until(&mut t, |_| true);
    }

    #[test]
    fn keep_survives_disconnect_nonkeep_closes_and_attach_takes_input_authority() {
        let mut t = Terminals::default();
        let kept = open(&mut t, 3, "read answer", true);
        let ephemeral = open(&mut t, 4, "read answer", false);
        let moved = t.command(
            2,
            Message::Attach {
                id: kept.clone(),
                replay: false,
            },
            &[],
            Instant::now(),
        );
        assert!(moved
            .iter()
            .any(|d| d.peer == 1 && matches!(d.message, Message::Detach { .. })));
        // the earlier app's input is no authority: dropped for that terminal alone, never queued (S1), never a refusal
        assert!(t
            .command(
                1,
                Message::Input { id: kept.clone(), tape: 0 },
                b"bad\n",
                Instant::now()
            )
            .is_empty());
        assert_eq!(t.live[&kept].queued, 0);
        assert_eq!(t.live[&kept].attached, Some(2));
        t.disconnect(1, Instant::now());
        assert!(t.live[&kept].closing.is_none());
        assert!(t.live[&ephemeral].closing.is_some());
        t.disconnect(2, Instant::now());
        assert!(t.live[&kept].closing.is_none());
        t.stop(Instant::now());
        let deadline = Instant::now() + Duration::from_secs(4);
        while !t.is_empty() {
            t.tick(Instant::now());
            assert!(Instant::now() < deadline);
        }
    }

    #[test]
    fn session_and_input_limits_refuse_without_launching_or_writing_more() {
        let mut t = Terminals::default();
        for n in 0..MAX_SESSIONS {
            open(&mut t, n, "read end", true);
        }
        let out = t.command(
            1,
            Message::Open {
                request: request(999, "read end", true),
            },
            &[],
            Instant::now(),
        );
        assert!(matches!(
            out[0].message,
            Message::Error {
                code: ErrorCode::Busy
            }
        ));
        assert_eq!(t.list().len(), MAX_SESSIONS);
        let id = "s0-0123456789abcdef".to_string();
        let out = t.command(
            1,
            Message::Input { id: id.clone(), tape: 0 },
            &vec![b'x'; INPUT_BYTES + 1],
            Instant::now(),
        );
        // more than the queue holds is dropped for that terminal alone, nothing of it queued, and no refusal ends the connection
        // (train 18 review)
        assert!(out.is_empty());
        assert_eq!(t.live[&id].queued, 0);
        t.stop(Instant::now());
        let until = Instant::now() + Duration::from_secs(5);
        while !t.is_empty() {
            t.tick(Instant::now());
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Train 18 review: a frame the app sends without waiting for an answer (an input, a resize, a detach) that concerns one terminal
    /// it no longer holds, one that is gone, or one whose program has stopped reading, changes nothing for that terminal and is never
    /// refused. A refusal names no request, so it ended the app's whole connection, and every kept terminal and lane on it.
    #[test]
    fn a_frame_for_a_terminal_this_app_no_longer_holds_or_cannot_take_is_dropped_never_refused() {
        let mut t = Terminals::default();
        let id = open(&mut t, 5, "read answer", true);
        let other = open(&mut t, 6, "read answer", true);
        // its program reads nothing yet and nothing has been ticked: the queue cannot take this, which it drops, staying attached
        let full = t.command(1, Message::Input { id: id.clone(), tape: 0 }, &vec![b'x'; INPUT_BYTES + 1], Instant::now());
        assert!(full.is_empty(), "a terminal's full queue was refused");
        assert_eq!((t.live[&id].queued, t.live[&id].attached), (0, Some(1)));
        // and takes the next input that fits
        assert!(t.command(1, Message::Input { id: id.clone(), tape: 0 }, b"ok", Instant::now()).is_empty());
        assert_eq!(t.live[&id].queued, 2);
        // another app takes it: what the first app sent before it heard so changes nothing and is never refused
        t.command(2, Message::Attach { id: id.clone(), replay: false }, &[], Instant::now());
        let size = Size { rows: 30, cols: 100 };
        for (message, tail) in [
            (Message::Input { id: id.clone(), tape: 0 }, &b"late\n"[..]),
            (Message::Resize { id: id.clone(), size }, &[][..]),
            (Message::Detach { id: id.clone() }, &[][..]),
        ] {
            let name = message.name();
            assert!(t.command(1, message, tail, Instant::now()).is_empty(), "{name} from an app that no longer holds it was refused");
        }
        assert_eq!(t.live[&id].attached, Some(2), "the first app's detach let the second go");
        assert_eq!(t.live[&id].queued, 0, "the first app's input was queued");
        assert_ne!(t.live[&id].record.size, size, "the first app's resize changed it");
        // and a program that is gone
        let gone = "s99-0123456789abcdef".to_string();
        for (message, tail) in [
            (Message::Input { id: gone.clone(), tape: 0 }, &b"x"[..]),
            (Message::Resize { id: gone.clone(), size }, &[][..]),
            (Message::Detach { id: gone.clone() }, &[][..]),
        ] {
            assert!(t.command(1, message, tail, Instant::now()).is_empty());
        }
        // the app's other terminal is still its own
        assert!(t.command(1, Message::Input { id: other.clone(), tape: 0 }, b"yes\n", Instant::now()).is_empty());
        assert_eq!(t.live[&other].attached, Some(1));
        t.stop(Instant::now());
        let until = Instant::now() + Duration::from_secs(5);
        while !t.is_empty() {
            t.tick(Instant::now());
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    #[test]
    fn tombstones_are_bounded_replay_modes_and_never_signal_an_exited_process() {
        let mut t = Terminals::default();
        for n in 0..MAX_TOMBSTONES + 2 {
            open(&mut t, n, "printf '\\033[?2004hfinished\\n'", true);
            until(&mut t, |out| {
                out.iter()
                    .any(|d| matches!(d.message, Message::Exit { .. }))
            });
        }
        assert_eq!(t.list().len(), MAX_TOMBSTONES);
        assert!(!t.live.contains_key("s0-0123456789abcdef"));
        let id = format!("s{}-0123456789abcdef", MAX_TOMBSTONES + 1);
        let replay = t.command(
            2,
            Message::Attach {
                id: id.clone(),
                replay: true,
            },
            &[],
            Instant::now(),
        );
        assert!(replay
            .iter()
            .any(|d| matches!(d.message, Message::Exit { code: Some(0), .. })));
        assert!(t.live[&id].ring.mode_snapshot().is_enabled(2004));
        assert!(t.live[&id].pty.is_none());
        t.command(
            2,
            Message::Close {
                id: id.clone(),
                signal: CloseSignal::Kill,
            },
            &[],
            Instant::now(),
        );
        assert!(!t.live.contains_key(&id));
    }
}

/// A real PTY behind the same framed client as production, without starting an app or touching a keychain.
#[cfg(test)]
pub(crate) fn test_client() -> std::sync::Arc<super::client::Client> {
    test_client_with(super::messages::Health::Healthy)
}

/// A stand-in helper that, unlike [`test_client`]'s, serves more than one connection over the one set of terminals, as the real
/// helper does, so a test can end one connection under its lanes and reach the same helper again (item 267). Each connection is
/// a peer of its own, and ending them all is what the real helper does when a connection's socket fails: it detaches what that
/// peer had attached and keeps every kept program running.
#[cfg(test)]
pub(crate) struct TestHelper {
    join: std::sync::mpsc::Sender<std::os::unix::net::UnixStream>,
    cut: std::sync::Arc<std::sync::atomic::AtomicBool>,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
}
#[cfg(test)]
impl TestHelper {
    pub(crate) fn new() -> Self {
        use std::os::unix::net::UnixStream;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        struct Peer {
            id: u64,
            stream: UnixStream,
            input: super::door::Incoming,
            output: VecDeque<zeroize::Zeroizing<Vec<u8>>>,
            offset: usize,
        }
        let (join, joined) = std::sync::mpsc::channel::<UnixStream>();
        let cut = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let (cutting, stopping) = (cut.clone(), stop.clone());
        std::thread::spawn(move || {
            let mut terminals = Terminals::default();
            let mut peers: Vec<Peer> = Vec::new();
            let mut next = 0;
            while !stopping.load(Ordering::Acquire) {
                while let Ok(stream) = joined.try_recv() {
                    stream.set_nonblocking(true).unwrap();
                    next += 1;
                    peers.push(Peer { id: next, stream, input: super::door::Incoming::new(), output: VecDeque::new(), offset: 0 });
                }
                if cutting.swap(false, Ordering::AcqRel) {
                    for peer in peers.drain(..) {
                        terminals.disconnect(peer.id, Instant::now());
                        let _ = peer.stream.shutdown(std::net::Shutdown::Both);
                    }
                }
                let mut moved = false;
                let mut deliveries = Vec::new();
                let mut gone = Vec::new();
                for peer in peers.iter_mut() {
                    loop {
                        let held = peer.input.held();
                        match peer.input.read(&mut peer.stream) {
                            Ok(Some(bytes)) => {
                                moved = true;
                                let (envelope, tail) = super::messages::decode(&bytes).unwrap();
                                deliveries.extend(terminals.command(peer.id, envelope.message, tail, Instant::now()));
                            }
                            Ok(None) if peer.input.held() != held => moved = true,
                            Ok(None) => break,
                            Err(_) => {
                                gone.push(peer.id);
                                break;
                            }
                        }
                    }
                }
                deliveries.extend(terminals.tick(Instant::now()));
                moved |= !deliveries.is_empty();
                for d in deliveries {
                    if let Some(peer) = peers.iter_mut().find(|p| p.id == d.peer) {
                        let envelope = super::messages::Envelope { protocol: Version, message: d.message };
                        peer.output.push_back(super::messages::encode(&envelope, &d.tail).unwrap());
                    }
                }
                for peer in peers.iter_mut() {
                    while let Some(bytes) = peer.output.front() {
                        match peer.stream.write(&bytes[peer.offset..]) {
                            Ok(n) => {
                                moved = true;
                                peer.offset += n;
                                if peer.offset == bytes.len() {
                                    peer.output.pop_front();
                                    peer.offset = 0;
                                }
                            }
                            Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                            Err(_) => {
                                gone.push(peer.id);
                                break;
                            }
                        }
                    }
                }
                for id in gone {
                    terminals.disconnect(id, Instant::now());
                    peers.retain(|p| p.id != id);
                }
                if !moved {
                    std::thread::sleep(Duration::from_millis(1));
                }
            }
            terminals.stop(Instant::now());
            let deadline = Instant::now() + Duration::from_millis(2300);
            while !terminals.is_empty() && Instant::now() < deadline {
                terminals.tick(Instant::now());
                std::thread::sleep(Duration::from_millis(2));
            }
        });
        Self { join, cut, stop }
    }
    /// A new connection to this helper, as an app that reached it again.
    pub(crate) fn connect(&self) -> std::sync::Arc<super::client::Client> {
        let (client, server) = std::os::unix::net::UnixStream::pair().unwrap();
        self.join.send(server).unwrap();
        super::client::Client::from_stream_with(client, super::messages::Health::Healthy).unwrap()
    }
    /// Ends every connection the helper serves now, from the helper's side, and keeps every program running.
    pub(crate) fn cut(&self) {
        self.cut.store(true, std::sync::atomic::Ordering::Release);
    }
}
#[cfg(test)]
impl Drop for TestHelper {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Release);
    }
}

/// The same, for a helper that said `health` in its `hello-ack`. It answers `shutdown` as `door.rs` does: an empty one
/// ends (the connection ends with it) and one that runs a terminal refuses with `busy`.
#[cfg(test)]
pub(crate) fn test_client_with(health: super::messages::Health) -> std::sync::Arc<super::client::Client> {
    use std::os::unix::net::UnixStream;
    let (client, mut server) = UnixStream::pair().unwrap();
    server.set_nonblocking(true).unwrap();
    std::thread::spawn(move || {
        let mut terminals = Terminals::default();
        let mut input = super::door::Incoming::new();
        let mut output = VecDeque::<zeroize::Zeroizing<Vec<u8>>>::new();
        let mut offset = 0;
        // Each pass takes every whole frame that arrived, ticks, and writes until the socket is full; it sleeps only
        // when nothing moved. One chunk and one write a pass, then a sleep, starved a busy CI runner (153e's
        // credit test missed its ten seconds there) while measuring nothing about the daemon.
        'serve: loop {
            let mut deliveries = Vec::new();
            let mut moved = false;
            loop {
                let held = input.held();
                match input.read(&mut server) {
                    Ok(Some(bytes)) => {
                        moved = true;
                        let (envelope, tail) = super::messages::decode(&bytes).unwrap();
                        match envelope.message {
                            // as `door.rs` answers it (item 153i): an empty helper ends, one that runs anything is busy
                            Message::Shutdown {} if terminals.is_empty() => break 'serve,
                            Message::Shutdown {} => deliveries.push(Delivery::new(
                                1,
                                Message::Error {
                                    code: ErrorCode::Busy,
                                },
                            )),
                            message => {
                                deliveries.extend(terminals.command(1, message, tail, Instant::now()))
                            }
                        }
                    }
                    Ok(None) if input.held() != held => moved = true,
                    Ok(None) => break,
                    Err(_) => break 'serve,
                }
            }
            deliveries.extend(terminals.tick(Instant::now()));
            moved |= !deliveries.is_empty();
            for d in deliveries {
                output.push_back(
                    super::messages::encode(
                        &super::messages::Envelope {
                            protocol: Version,
                            message: d.message,
                        },
                        &d.tail,
                    )
                    .unwrap(),
                );
            }
            while let Some(bytes) = output.front() {
                match server.write(&bytes[offset..]) {
                    Ok(n) => {
                        moved = true;
                        offset += n;
                        if offset == bytes.len() {
                            output.pop_front();
                            offset = 0;
                        }
                    }
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                    Err(_) => break 'serve,
                }
            }
            if !moved {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        terminals.stop(Instant::now());
        let deadline = Instant::now() + Duration::from_millis(2300);
        while !terminals.is_empty() && Instant::now() < deadline {
            terminals.tick(Instant::now());
            std::thread::sleep(Duration::from_millis(2));
        }
    });
    super::client::Client::from_stream_with(client, health).unwrap()
}

#[cfg(test)]
#[path = "terminals_mask_tests.rs"]
mod mask_tests;
