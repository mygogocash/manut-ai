//! The phones' streams on one road the shell holds, and the page that reads them (item 206g; docs/remote-access.md, "The
//! doors' streams in the core"). Item 206d wrote this inside the relay's socket (`remote_relay.rs`); item 206g lifted it out so the
//! tailnet's door and the local network's door (`remote_door.rs`, `local_door.rs`) end their streams in the shell the same
//! way, with one copy of the rules:
//!
//! - A stream a road opens for a phone the record keeps is answered here, through `remote_channel.rs`: the hello, the
//!   welcome, the finish and every record. The page is handed the session once it is open (`session`, with its id) and
//!   each whole message (`message`), and hands back each whole message to send (`page_message`). It never sees a frame of
//!   a phone's session, its K or the session's keys.
//! - A stream for the door of the pairing open now is that pairing's (item 206h, `remote_pairing.rs`): its frames are
//!   answered in the shell, under this table's lock, and the page never sees one. A stream for any other device is
//!   closed at once.
//! - While no page is attached (main's page began loading another), events wait here, at most `PAGE_QUEUE_MAX` of them
//!   and `PAGE_QUEUE_BYTES` bytes. A phone's message that does not fit is dropped and its stream ended, so the phone
//!   redials rather than wait for an answer that cannot come. The page that attaches next is handed the sessions still
//!   open and only the queued messages whose session is still the stream's.
//!
//! What a road does with a frame or a close is behind `Road`: the relay queues it on its socket's outbox, a door hands it
//! to the phone's own thread. Nothing here is logged, and no error names a key, a token, a frame or a message.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde_json::{json, Value};

use crate::lock::LockOrRecover;
use crate::remote_channel::{word, Sessions};
use crate::remote_pairing::{PairWire, Pairing};
use crate::remote_sim_acts::{Acts, Reply};

/// What waits for a page that is reloading: at most this many events, and this many bytes of them. An event that does not
/// fit is dropped; if it was a phone's message its stream ends, so the phone redials rather than wait for an answer that
/// cannot come. A relay message that does not fit (a webhook delivery) is dropped; the relay hands a delivery again after
/// the next `ready` until it is taken. Each road keeps its own queue of this size.
pub const PAGE_QUEUE_MAX: usize = 512;
pub const PAGE_QUEUE_BYTES: usize = 8 * 1024 * 1024;
/// Streams one road may hold open at once. The relay holds eight devices a Mac and gives each one stream at a time, with room
/// for redials whose old stream has not closed; a door holds eight phones (`remote_door::PHONES_MAX`). Past it a new stream
/// is closed at once.
pub const STREAMS_MAX: usize = 64;
/// Why `core_message` sent nothing: a page is attached and answers the phone's chat itself. Never sent to a phone.
pub const PAGE: &str = "page";

/// Where the page's events go: the page's channel, or a test's list. False when the page cannot be reached.
pub type Sink = Box<dyn Fn(&Value) -> bool + Send>;

/// What a road does with what the streams send it.
pub trait Road {
    /// Takes one frame for `stream`; false when it cannot take it now (nothing was taken).
    fn frame(&mut self, stream: u32, payload: &[u8]) -> bool;
    /// Whether all of `frames` for one stream would be taken now, checked before any is, so a message is sent whole or not
    /// at all.
    fn room(&self, frames: &[Vec<u8>]) -> bool;
    /// The Mac's side ended `stream`: the road closes it at the far end.
    fn close(&mut self, stream: u32);
    /// Whether the road can carry anything now (the relay's socket past its `ready`; a door always).
    fn up(&self) -> bool;
}

/// One stream. A kept phone's goes from its hello to its finish to open; the pairing door's is bound to the pairing open
/// now by the token the pairing gave it.
#[derive(Debug)]
enum Stream {
    Pairing { token: u64 },
    Hello { device: String },
    Finish { id: u64, device: String },
    Open { id: u64, device: String },
}

impl Stream {
    /// Whether the page was told of this stream, and so must be told when it ends.
    fn page_knows(&self) -> bool {
        matches!(self, Stream::Open { .. })
    }

    fn session(&self) -> Option<u64> {
        match self {
            Stream::Finish { id, .. } | Stream::Open { id, .. } => Some(*id),
            _ => None,
        }
    }
}

struct Queued {
    event: Value,
    /// The stream and session a phone's message belongs to, so the attaching page is handed it only if that session is
    /// still the stream's.
    session: Option<(u32, u64)>,
    /// What it counts against `PAGE_QUEUE_BYTES`, given back when it leaves the queue.
    bytes: usize,
}

/// What the attaching page is handed: the phones' sessions still open, and what was queued.
#[derive(Debug, Default)]
pub struct Snapshot {
    pub sessions: Vec<Value>,
    pub queued: Vec<Value>,
}

pub struct Streams {
    streams: HashMap<u32, Stream>,
    page: Option<Sink>,
    queue: VecDeque<Queued>,
    queue_bytes: usize,
    stopped: bool,
    /// The pairing a stream for an unknown device may belong to, and how the pairing reaches this road outside a frame.
    /// With none (a road made before its owner set it), every such stream is closed.
    pairing: Option<PairingHook>,
    /// Where a phone's simulator requests go (item 206i), and how their answers reach this road. With none (a road made
    /// before its owner set it, and the tests of the table alone), they reach the page as every other message does.
    acts: Option<ActsHook>,
}

/// What a road hands its streams so a phone's simulator requests are answered in the shell (item 206i): the acts, and a
/// maker of the reply bound to stream `stream` and session `session` on this road.
pub struct ActsHook {
    pub acts: Arc<Acts>,
    /// Where a phone's `list`, `open` and `catchup` go while no page is attached (item 222): the core's reads, or none (a
    /// test's road), when they wait for the page as before.
    pub reads: Option<Arc<crate::remote_reads::Reads>>,
    pub reply: Box<dyn Fn(u32, u64) -> Arc<dyn Reply> + Send>,
}

/// What a road hands its streams so a pairing's stream can be bound (item 206h): the pairing, and a maker of the wire that
/// reaches stream `stream` (bound as `token`) on this road.
pub struct PairingHook {
    pub pairing: Arc<Pairing>,
    pub wire: Box<dyn Fn(u32, u64) -> Arc<dyn PairWire> + Send>,
}

fn b64(bytes: &[u8]) -> String {
    data_encoding::BASE64.encode(bytes)
}

impl Default for Streams {
    fn default() -> Self {
        Streams::new()
    }
}

impl Streams {
    pub fn new() -> Self {
        Streams { streams: HashMap::new(), page: None, queue: VecDeque::new(), queue_bytes: 0, stopped: false, pairing: None, acts: None }
    }

    /// Lets this road answer its phones' simulator requests in the shell.
    pub fn set_acts(&mut self, hook: ActsHook) {
        self.acts = Some(hook);
    }

    /// Lets this road carry the pairing's door.
    pub fn set_pairing(&mut self, hook: PairingHook) {
        self.pairing = Some(hook);
    }

    /// A session ended on `stream`: the simulator views it had open end with it (item 206j), so no frame goes on.
    fn views_gone(&self, stream: u32, session: u64) {
        if let Some(hook) = &self.acts {
            hook.acts.session_ended(stream, session);
        }
    }

    /// Tells the pairing its stream ended, when `gone` was one.
    fn pairing_gone(&self, gone: &Stream) {
        if let (Stream::Pairing { token }, Some(hook)) = (gone, &self.pairing) {
            hook.pairing.stream_closed(*token);
        }
    }

    /// Hands `event` to the page, or queues it while no page is attached. False when it was dropped: the queue is full,
    /// and the caller ends a phone's stream whose message it was.
    pub fn emit(&mut self, event: Value, session: Option<(u32, u64)>) -> bool {
        if self.stopped {
            return true;
        }
        if let Some(page) = &self.page {
            if page(&event) {
                return true;
            }
            // The page cannot be reached: it is reloading, so what follows waits for the next one.
            self.page = None;
        }
        let bytes = event.to_string().len();
        if self.queue.len() >= PAGE_QUEUE_MAX || self.queue_bytes + bytes > PAGE_QUEUE_BYTES {
            return false;
        }
        self.queue_bytes += bytes;
        self.queue.push_back(Queued { event, session, bytes });
        true
    }

    /// Hands `event` to an attached page, and nothing else: false when none is attached or it cannot be reached, which lets
    /// go of it as `emit` does. Nothing is queued.
    fn offer_page(&mut self, event: &Value) -> bool {
        let Some(page) = &self.page else { return false };
        if page(event) {
            return true;
        }
        self.page = None;
        false
    }

    /// Tells an attached page `event` and nothing else: a page that attaches later is handed what is true then instead.
    pub fn tell_attached(&mut self, event: &Value) {
        if let Some(page) = &self.page {
            if !page(event) {
                self.page = None;
            }
        }
    }

    /// Drops what waits for a page of the session `id` on `stream`, which has ended, and gives its bytes back to the queue:
    /// it can never be handed to a page (`attach` hands only a session still open), and kept it would refuse another
    /// phone's message room it has.
    fn forget_queued(&mut self, stream: u32, id: u64) {
        let mut freed = 0;
        self.queue.retain(|q| {
            let keep = q.session != Some((stream, id));
            if !keep {
                freed += q.bytes;
            }
            keep
        });
        self.queue_bytes -= freed;
    }

    /// Ends one stream on the Mac's side: its session ends, and the road closes it. The page is not told; the caller says
    /// whether it must be.
    fn end_stream(&mut self, stream: u32, road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Option<Stream> {
        let gone = self.streams.remove(&stream)?;
        if let Some(id) = gone.session() {
            sessions.lock_or_recover().close(id);
            self.forget_queued(stream, id);
            self.views_gone(stream, id);
        }
        self.pairing_gone(&gone);
        road.close(stream);
        Some(gone)
    }

    /// A stream ended that the page may know of: told when it does.
    fn end_and_tell(&mut self, stream: u32, reason: &str, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        if let Some(gone) = self.end_stream(stream, road, sessions) {
            if gone.page_knows() {
                self.emit(json!({"t": "close", "stream": stream, "reason": reason}), None);
            }
        }
    }

    /// The road closed `stream` itself (the phone left, its socket dropped, the road replaced it): its session ends, and
    /// the page hears of it if it knew it. Nothing is asked of the road.
    pub fn closed_by_road(&mut self, stream: u32, reason: &str, sessions: &Mutex<Sessions>) {
        if let Some(gone) = self.streams.remove(&stream) {
            if let Some(id) = gone.session() {
                sessions.lock_or_recover().close(id);
                self.forget_queued(stream, id);
                self.views_gone(stream, id);
            }
            self.pairing_gone(&gone);
            if gone.page_knows() {
                self.emit(json!({"t": "close", "stream": stream, "reason": reason}), None);
            }
        }
    }

    /// The road refused a frame it was handed for `stream` once the lock was let go (a door hands its frames on after it):
    /// part of a message or a handshake's answer may have gone, so the stream ends on the Mac's side and the road closes it.
    /// The page hears of it when `tell` and it knew the stream; a caller handed the refusal itself says no.
    pub fn refused_by_road(&mut self, stream: u32, tell: bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        if tell {
            self.end_and_tell(stream, "closed", road, sessions);
        } else {
            self.end_stream(stream, road, sessions);
        }
    }

    /// The road is gone: every stream on it ends, and the page hears of those it knew.
    pub fn road_down(&mut self, reason: &str, sessions: &Mutex<Sessions>) {
        let streams: Vec<u32> = self.streams.keys().copied().collect();
        for stream in streams {
            self.closed_by_road(stream, reason, sessions);
        }
    }

    /// A road opened `stream` for `device`. Closed at once when `allow` is false (a mode that serves no phone) or past
    /// `STREAMS_MAX`. A phone the record keeps is answered here; a stream for the open pairing's door is bound to that
    /// pairing (item 206h); any other device's is closed, and the page is told of neither.
    pub fn on_open(&mut self, stream: u32, device: String, allow: bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        // A number already open is a stream the road replaced: the old one is gone, as a replaced socket's is.
        self.end_and_tell(stream, "closed", road, sessions);
        if !allow || self.streams.len() >= STREAMS_MAX {
            road.close(stream);
            return;
        }
        if sessions.lock_or_recover().knows(&device) {
            self.streams.insert(stream, Stream::Hello { device });
            return;
        }
        let bound = self.pairing.as_ref().and_then(|hook| hook.pairing.bind(&device, |token| (hook.wire)(stream, token)));
        match bound {
            Some(token) => {
                self.streams.insert(stream, Stream::Pairing { token });
            }
            None => road.close(stream),
        }
    }

    /// Frames the pairing bound as `token` sends on `stream` from outside a frame (its `PairWire`); false when that stream
    /// is no longer the pairing's or the road cannot take them, in which case the stream ends.
    pub fn pairing_send(&mut self, stream: u32, token: u64, frames: &[Vec<u8>], road: &mut dyn Road, sessions: &Mutex<Sessions>) -> bool {
        if !matches!(self.streams.get(&stream), Some(Stream::Pairing { token: t }) if *t == token) {
            return false;
        }
        if road.up() && road.room(frames) && frames.iter().all(|f| road.frame(stream, f)) {
            return true;
        }
        self.end_stream(stream, road, sessions);
        false
    }

    /// The pairing bound as `token` ends its stream; a stream it no longer holds is left alone.
    pub fn pairing_close(&mut self, stream: u32, token: u64, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        if matches!(self.streams.get(&stream), Some(Stream::Pairing { token: t }) if *t == token) {
            self.end_stream(stream, road, sessions);
        }
    }

    /// One frame from the road on `stream`. `switch_on` is read inside the sessions' lock, as the page's hello reads it, so
    /// no reset falls between the check and the insert.
    pub fn on_frame(&mut self, stream: u32, payload: &[u8], switch_on: &dyn Fn() -> bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        let Some(state) = self.streams.remove(&stream) else { return };
        match state {
            Stream::Pairing { token } => {
                self.streams.insert(stream, Stream::Pairing { token });
                let out = match &self.pairing {
                    Some(hook) => hook.pairing.on_frame(token, payload, Instant::now()),
                    None => crate::remote_pairing::Out { frames: Vec::new(), close: true },
                };
                let sent = out.frames.iter().all(|f| road.frame(stream, f));
                if out.close || !sent {
                    self.end_stream(stream, road, sessions);
                }
            }
            Stream::Hello { device } => {
                let answered = {
                    let mut table = sessions.lock_or_recover();
                    let on = switch_on();
                    table.hello_for_shell(on, payload, &device, Instant::now())
                };
                match answered {
                    Ok((id, welcome)) => {
                        self.streams.insert(stream, Stream::Finish { id, device });
                        if !road.frame(stream, &welcome) {
                            self.end_stream(stream, road, sessions);
                        }
                    }
                    // Refused: the phone's stream ends, and the page never knew it.
                    Err(_) => {
                        self.streams.insert(stream, Stream::Hello { device });
                        self.end_stream(stream, road, sessions);
                    }
                }
            }
            Stream::Finish { id, device } => {
                let finished = sessions.lock_or_recover().finish(id, payload, Instant::now());
                match finished {
                    Ok(proved) if proved == device => {
                        self.streams.insert(stream, Stream::Open { id, device: proved.clone() });
                        // The session's id is not a secret (the page's own commands refuse it), but naming it in every
                        // message the page sends binds that message to this session exactly, not to a later one on the
                        // same stream number.
                        self.emit(json!({"t": "session", "stream": stream, "device": proved, "session": id}), None);
                    }
                    _ => {
                        self.streams.insert(stream, Stream::Finish { id, device });
                        self.end_stream(stream, road, sessions);
                    }
                }
            }
            Stream::Open { id, device } => {
                let opened = sessions.lock_or_recover().open(id, payload);
                let proved = device.clone();
                self.streams.insert(stream, Stream::Open { id, device });
                match opened {
                    Ok(Some(message)) => {
                        let message = zeroize::Zeroizing::new(message);
                        // A simulator request, and a simulator's view (item 206j), is the shell's to answer (item 206i), and
                        // the page never sees it. What the acts
                        // answer at once is sent here; anything else they answer later through the reply, which takes this
                        // lock again, so they never send from inside it.
                        if let Some(hook) = &self.acts {
                            // A chat request while no page is attached (a read, or since item 222b an Allow, a reply or a
                            // Stop) is the core's to answer (item 222), rather than wait in the reload queue past the
                            // phone's deadline. With a page attached the page answers it, as before. A page whose sink
                            // went stale while the door could not reach this hub (a reload during `ROAD.door`'s lock, which
                            // `detach_page` skips) is still held here until a send to it fails: the request is offered to
                            // it first, and one it cannot take goes to the core here rather than to the reload queue.
                            let chat = hook.reads.as_ref().filter(|r| r.ready()).cloned().zip(crate::remote_reads::claim(&message));
                            if let Some((reads, request)) = chat {
                                let event = json!({"t": "message", "stream": stream, "message": b64(&message)});
                                if !self.stopped && self.offer_page(&event) {
                                    return;
                                }
                                let Some(hook) = &self.acts else { return };
                                let reply = (hook.reply)(stream, id);
                                if let Some(answer) = reads.take(&proved, id, &request, reply) {
                                    let _ = self.reply_message(stream, id, &answer, road, sessions);
                                }
                                return;
                            }
                            let Some(hook) = &self.acts else { return };
                            if let Some(request) = crate::remote_sim_acts::claim(&message) {
                                let reply = (hook.reply)(stream, id);
                                if let Some(answer) = hook.acts.take(&proved, stream, id, &request, reply) {
                                    let _ = self.reply_message(stream, id, &answer, road, sessions);
                                }
                                return;
                            }
                        }
                        if !self.emit(json!({"t": "message", "stream": stream, "message": b64(&message)}), Some((stream, id))) {
                            self.end_stream(stream, road, sessions);
                        }
                    }
                    Ok(None) => {}
                    Err(_) => self.end_and_tell(stream, "closed", road, sessions),
                }
            }
        }
    }

    /// One whole message for the phone on `stream`, sealed in its session and handed to the road as frames. Refused
    /// (`closed`) unless `session` is the session open on that stream now, so a message meant for a stream that closed never
    /// reaches the phone, or the redial, that took its number next; `busy` when the road has no room for it whole, which
    /// ends the stream, since its records were sealed and cannot be sent in their place.
    pub fn page_message(&mut self, stream: u32, session: u64, message: &[u8], road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Result<(), &'static str> {
        let id = match self.streams.get(&stream) {
            Some(Stream::Open { id, .. }) if *id == session => *id,
            _ => return Err(word::CLOSED),
        };
        if !road.up() {
            return Err(word::CLOSED);
        }
        let frames = sessions.lock_or_recover().seal(id, message);
        let frames = match frames {
            Ok(frames) => frames,
            Err(refusal) => {
                if refusal == word::CLOSED {
                    self.end_stream(stream, road, sessions);
                }
                return Err(refusal);
            }
        };
        if !road.room(&frames) {
            self.end_stream(stream, road, sessions);
            return Err(word::BUSY);
        }
        for f in &frames {
            if !road.frame(stream, f) {
                // A road that said it had room and then refused: the phone would read a broken message, so it ends.
                self.end_stream(stream, road, sessions);
                return Err(word::BUSY);
            }
        }
        Ok(())
    }

    /// A message the shell itself answered a phone with (a simulator act, a read the core answers): as `page_message`, but a
    /// stream that this send ended is told to the page, which holds a channel and a server session for it that nothing else
    /// would clear. Not done inside `end_stream`: a send that the page made ends its own stream and needs no notice. Only a
    /// stream still held by `session` is told, so a number another session reuses is left alone (CodeRabbit on #926).
    pub fn reply_message(&mut self, stream: u32, session: u64, message: &[u8], road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Result<(), &'static str> {
        let told = self.streams.get(&stream).is_some_and(|s| s.session() == Some(session) && s.page_knows());
        let result = self.page_message(stream, session, message, road, sessions);
        if result.is_err() && told && !self.streams.contains_key(&stream) {
            self.emit(json!({"t": "close", "stream": stream, "reason": "closed"}), None);
        }
        result
    }

    /// A chat answer or change the shell made from the core (item 222b): as `reply_message`, but refused `PAGE` without
    /// sending anything while a page is attached, checked under the road's lock with the send, so the core never answers
    /// beside a page that took the road over a moment before (CodeRabbit on #949).
    pub fn core_message(&mut self, stream: u32, session: u64, message: &[u8], road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Result<(), &'static str> {
        if self.page.is_some() {
            return Err(PAGE);
        }
        self.reply_message(stream, session, message, road, sessions)
    }

    /// The page ends a stream it was handed; nothing comes back for it. A number this road does not hold, or the pairing's
    /// stream, which the page was never handed, is left alone.
    pub fn page_close(&mut self, stream: u32, road: &mut dyn Road, sessions: &Mutex<Sessions>) -> bool {
        if !self.streams.get(&stream).is_some_and(Stream::page_knows) {
            return false;
        }
        self.end_stream(stream, road, sessions).is_some()
    }

    /// A page attaches, and it is handed the phones' sessions still open and what was queued for those sessions. `keep`
    /// says which queued events not of a session are handed again (the relay's own messages); what the snapshot already says
    /// (the streams open and closed) is not. A pairing's stream is the shell's and goes on; the pairing itself ended when
    /// the page that showed its code went (`remote_pairing::end_now`).
    pub fn attach(&mut self, page: Sink, keep: &dyn Fn(&Value) -> bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Snapshot {
        // A session the table no longer holds (a keychain read that failed clears it) is not handed to the page as open:
        // its first reply would be refused. Its stream ends here instead, and the phone redials.
        let dead: Vec<u32> = {
            let table = sessions.lock_or_recover();
            self.streams.iter().filter_map(|(k, s)| match s {
                Stream::Open { id, .. } if !table.holds(*id) => Some(*k),
                _ => None,
            }).collect()
        };
        for stream in dead {
            self.end_stream(stream, road, sessions);
        }
        let mut open: Vec<(u32, String, u64)> =
            self.streams.iter().filter_map(|(k, s)| if let Stream::Open { device, id } = s { Some((*k, device.clone(), *id)) } else { None }).collect();
        open.sort();
        let live = |stream: u32, id: u64, streams: &HashMap<u32, Stream>| matches!(streams.get(&stream), Some(Stream::Open { id: i, .. }) if *i == id);
        let queued: Vec<Value> = self
            .queue
            .drain(..)
            .filter(|q| match q.session {
                Some((stream, id)) => live(stream, id, &self.streams),
                None => keep(&q.event),
            })
            .map(|q| q.event)
            .collect();
        self.queue_bytes = 0;
        self.page = Some(page);
        Snapshot {
            sessions: open.into_iter().map(|(stream, device, session)| json!({"stream": stream, "device": device, "session": session})).collect(),
            queued,
        }
    }

    /// The page is going: what arrives now waits for the next.
    pub fn detach(&mut self) {
        self.page = None;
    }

    /// Every stream ends on the Mac's side (the switch went off, or a new origin was kept), and the road closes each. The
    /// page hears each one it knew; the streams stay usable for new phones.
    pub fn end_all(&mut self, reason: &str, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        let streams: Vec<u32> = self.streams.keys().copied().collect();
        for stream in streams {
            self.end_and_tell(stream, reason, road, sessions);
        }
    }

    /// The streams end for good: every session they held ends, and nothing more reaches any page.
    pub fn stop(&mut self, sessions: &Mutex<Sessions>) {
        self.stopped = true;
        self.page = None;
        self.queue.clear();
        self.queue_bytes = 0;
        let mut table = sessions.lock_or_recover();
        let gone: Vec<(u32, Stream)> = self.streams.drain().collect();
        for (_, s) in &gone {
            if let Some(id) = s.session() {
                table.close(id);
            }
        }
        drop(table);
        for (stream, s) in &gone {
            self.pairing_gone(s);
            if let Some(id) = s.session() {
                self.views_gone(*stream, id);
            }
        }
    }

    /// Whether `stream` is bound to a pairing, for the tests.
    #[cfg(test)]
    pub fn is_pairing(&self, stream: u32) -> bool {
        matches!(self.streams.get(&stream), Some(Stream::Pairing { .. }))
    }

    /// Whether a page is attached to this road now: the one moment the page, not the shell, answers a phone's chat requests
    /// (items 222 and 222b).
    pub fn page_attached(&self) -> bool {
        self.page.is_some()
    }

    pub fn has_streams(&self) -> bool {
        !self.streams.is_empty()
    }

    /// The session open on `stream`: what a simulator act's reply checks before it answers.
    pub fn session_of(&self, stream: u32) -> Option<u64> {
        match self.streams.get(&stream) {
            Some(Stream::Open { id, .. }) => Some(*id),
            _ => None,
        }
    }

    #[cfg(test)]
    pub fn queued(&self) -> usize {
        self.queue.len()
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.streams.len()
    }
}

#[cfg(test)]
mod tests;
