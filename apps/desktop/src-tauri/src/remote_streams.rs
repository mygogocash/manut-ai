//! The phones' streams on one road the shell holds, and the page that reads them (item 206g; docs/remote-access.md, "The
//! doors' streams in the core"). Item 206d wrote this inside the relay's socket (`remote_relay.rs`); item 206g lifted it out so the
//! tailnet's door and the local network's door (`remote_door.rs`, `local_door.rs`) end their streams in the shell the same
//! way, with one copy of the rules:
//!
//! - A stream a road opens for a phone the record keeps is answered here, through `remote_channel.rs`: the hello, the
//!   welcome, the finish and every record. The page is handed the session once it is open (`session`, with its id) and
//!   each whole message (`message`), and hands back each whole message to send (`page_message`). It never sees a frame of
//!   a phone's session, its K or the session's keys.
//! - A stream for any other device is the pairing door's, whose raw frames the page still reads and answers
//!   (`page_frame`), because pairing makes a new phone's K in the page until row 206h.
//! - While no page is attached (main's page began loading another), events wait here, at most `PAGE_QUEUE_MAX` of them
//!   and `PAGE_QUEUE_BYTES` bytes. A phone's message that does not fit is dropped and its stream ended, so the phone
//!   redials rather than wait for an answer that cannot come. The page that attaches next is handed the sessions still
//!   open and only the queued messages whose session is still the stream's; the pairing door's streams end at the attach,
//!   since the page that read them is gone.
//!
//! What a road does with a frame or a close is behind `Road`: the relay queues it on its socket's outbox, a door hands it
//! to the phone's own thread. Nothing here is logged, and no error names a key, a token, a frame or a message.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::Instant;

use serde_json::{json, Value};

use crate::lock::LockOrRecover;
use crate::remote_channel::{word, Sessions, MAX_FRAME_BYTES};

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

/// One stream. A kept phone's goes from its hello to its finish to open; any other is the pairing door's.
#[derive(Debug)]
enum Stream {
    Door,
    Hello { device: String },
    Finish { id: u64, device: String },
    Open { id: u64, device: String },
}

impl Stream {
    /// Whether the page was told of this stream, and so must be told when it ends.
    fn page_knows(&self) -> bool {
        matches!(self, Stream::Door | Stream::Open { .. })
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
    /// The field a pairing frame's bytes go in: `payload` on the relay's channel, `data` on the doors' (as each has said
    /// since it was made, so the page reads each road as before).
    frame_key: &'static str,
}

fn b64(bytes: &[u8]) -> String {
    data_encoding::BASE64.encode(bytes)
}

impl Streams {
    pub fn new(frame_key: &'static str) -> Self {
        Streams { streams: HashMap::new(), page: None, queue: VecDeque::new(), queue_bytes: 0, stopped: false, frame_key }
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
        self.queue.push_back(Queued { event, session });
        true
    }

    /// Tells an attached page `event` and nothing else: a page that attaches later is handed what is true then instead.
    pub fn tell_attached(&mut self, event: &Value) {
        if let Some(page) = &self.page {
            if !page(event) {
                self.page = None;
            }
        }
    }

    /// Ends one stream on the Mac's side: its session ends, and the road closes it. The page is not told; the caller says
    /// whether it must be.
    fn end_stream(&mut self, stream: u32, road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Option<Stream> {
        let gone = self.streams.remove(&stream)?;
        if let Some(id) = gone.session() {
            sessions.lock_or_recover().close(id);
        }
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
            }
            if gone.page_knows() {
                self.emit(json!({"t": "close", "stream": stream, "reason": reason}), None);
            }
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
    /// `STREAMS_MAX`. A phone the record keeps is answered here; any other device's stream is the pairing door's.
    pub fn on_open(&mut self, stream: u32, device: String, allow: bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        // A number already open is a stream the road replaced: the old one is gone, as a replaced socket's is.
        self.end_and_tell(stream, "closed", road, sessions);
        if !allow || self.streams.len() >= STREAMS_MAX {
            road.close(stream);
            return;
        }
        if sessions.lock_or_recover().knows(&device) {
            self.streams.insert(stream, Stream::Hello { device });
        } else {
            self.emit(json!({"t": "open", "stream": stream, "device": device}), None);
            self.streams.insert(stream, Stream::Door);
        }
    }

    /// One frame from the road on `stream`. `switch_on` is read inside the sessions' lock, as the page's hello reads it, so
    /// no reset falls between the check and the insert.
    pub fn on_frame(&mut self, stream: u32, payload: &[u8], switch_on: &dyn Fn() -> bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) {
        let Some(state) = self.streams.remove(&stream) else { return };
        match state {
            Stream::Door => {
                self.streams.insert(stream, Stream::Door);
                self.emit(json!({"t": "frame", "stream": stream, self.frame_key: b64(payload)}), None);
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
                self.streams.insert(stream, Stream::Open { id, device });
                match opened {
                    Ok(Some(message)) => {
                        let message = zeroize::Zeroizing::new(message);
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

    /// One frame of the pairing door's stream, which the page still answers. Refused (`closed`) for a phone's session and
    /// for a stream this road did not open; `too_large` past one frame.
    pub fn page_frame(&mut self, stream: u32, payload: &[u8], road: &mut dyn Road) -> Result<bool, &'static str> {
        if payload.len() > MAX_FRAME_BYTES {
            return Err(word::TOO_LARGE);
        }
        if !matches!(self.streams.get(&stream), Some(Stream::Door)) {
            return Err(word::CLOSED);
        }
        Ok(road.up() && road.frame(stream, payload))
    }

    /// The page ends a stream; nothing comes back for it. A number this road does not hold is left alone, so the page can
    /// never close a stream it was not handed.
    pub fn page_close(&mut self, stream: u32, road: &mut dyn Road, sessions: &Mutex<Sessions>) -> bool {
        self.end_stream(stream, road, sessions).is_some()
    }

    /// A page attaches: the pairing door's streams end (the page that read them is gone), and it is handed the phones'
    /// sessions still open and what was queued for those sessions. `keep` says which queued events not of a session are
    /// handed again (the relay's own messages); what the snapshot already says (the streams open and closed) is not.
    pub fn attach(&mut self, page: Sink, keep: &dyn Fn(&Value) -> bool, road: &mut dyn Road, sessions: &Mutex<Sessions>) -> Snapshot {
        let doors: Vec<u32> = self.streams.iter().filter(|(_, s)| matches!(s, Stream::Door)).map(|(k, _)| *k).collect();
        for stream in doors {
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
        for (_, s) in self.streams.drain() {
            if let Some(id) = s.session() {
                table.close(id);
            }
        }
    }

    pub fn has_streams(&self) -> bool {
        !self.streams.is_empty()
    }

    /// The session open on `stream`, for the tests.
    #[cfg(test)]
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
