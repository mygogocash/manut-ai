//! The shell's end of a door's streams (item 206g; docs/remote-access.md, "The doors' streams in the core"). Until it, the tailnet's
//! door (`remote_door.rs`) and the local network's door (`local_door.rs`) handed the page every stream's `open`, each raw
//! frame and its `close` over a Tauri channel, and the page passed each frame to the shell's session table and back. So
//! every frame of a phone's session crossed the page twice, and a reload of the page, which made the door again, ended
//! every phone on it. Now a door's events come here, and are handled exactly as the relay's socket handles its own
//! (`remote_streams.rs`, shared with `remote_relay.rs`):
//!
//! - A stream for a phone the record keeps is answered here: its hello (admitted only while the switch is on, read inside
//!   the session table's lock, and only while the server now running serves phones), its finish, and every record. The
//!   page is handed the open session and each whole message, and hands back each whole message to send.
//! - A stream for the open pairing's door is answered by the pairing in the shell (item 206h, `remote_pairing.rs`), and a
//!   stream for any other device is closed; the page sees no frame of either.
//! - The door outlives a reload of the page. Main's page beginning to load another lets go of its channel (`detach_page`),
//!   events queue meanwhile within the same limits as the relay's, and the next page's `tailscale_door_on` or
//!   `local_door_on` for the same host attaches to the running door instead of making a new one, and is handed the
//!   sessions still open and what waited.
//!
//! A door's events come from its phones' threads, one of them while that door holds its own table of phones (a newer
//! socket replacing an older one). So this never calls into the door while it holds its own lock: what it sends is
//! gathered first (`Pending`) and handed to the door after the lock is let go, and a stream the door closed asks nothing of
//! the door. Nothing here is logged, and no error names a key, a token, a frame or a message.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

use serde_json::Value;

use crate::lock::LockOrRecover;
use crate::remote_channel::Sessions;
use crate::remote_door::{DoorEvents, DoorWire};
use crate::remote_pairing::{PairWire, Pairing};
use crate::remote_sim_acts::{Acts, Reply};
use crate::remote_streams::{ActsHook, PairingHook, Road, Sink, Snapshot, Streams};

/// What the hub reads from the shell at the moment of use. The real one reads the switch and the process's session table;
/// a test's hands in its own.
pub trait Env: Send + Sync + 'static {
    fn switch_on(&self) -> bool;
    fn sessions(&self) -> &Mutex<Sessions>;
    /// The pairing a door's unknown device may belong to (item 206h): the app's one, or a test's.
    fn pairing(&self) -> Arc<Pairing> {
        crate::remote_pairing::PAIRING.clone()
    }
    /// Where a phone's simulator requests are answered (item 206i): the app's acts, or a test's.
    fn acts(&self) -> Arc<Acts> {
        crate::remote_sim_acts::ACTS.clone()
    }
    /// Where a phone's reads go while no page is attached (item 222): the app's core, or none for a test's road.
    fn reads(&self) -> Option<Arc<crate::remote_reads::Reads>> {
        Some(crate::remote_reads::READS.clone())
    }
    /// Main's page as counted now (`page_now`): the app's count, or a test's.
    fn page(&self) -> u64 {
        page_now()
    }
}

pub struct ShellEnv;

impl Env for ShellEnv {
    fn switch_on(&self) -> bool {
        crate::remote_keys::gate().is_on()
    }

    fn sessions(&self) -> &Mutex<Sessions> {
        &crate::remote_channel::SESSIONS
    }
}

/// One thing for the door to do, gathered while the hub holds its lock.
enum Wire {
    Frame(u32, Vec<u8>),
    Close(u32),
}

/// The door's side of the streams' `Road`, gathered and handed to the door once the hub's lock is let go. It holds what one
/// event or one command sends, at most one whole message's frames (`remote_channel::MAX_MESSAGE_BYTES`) and a close. A door
/// is always up, and bounds what waits for each phone itself (`remote_door::OUT_BYTES_MAX`, four of the largest messages): past it the
/// door shuts that phone's socket, and the hub hears the stream close.
#[derive(Default)]
struct Pending(Vec<Wire>);

impl Road for Pending {
    fn frame(&mut self, stream: u32, payload: &[u8]) -> bool {
        self.0.push(Wire::Frame(stream, payload.to_vec()));
        true
    }

    fn room(&self, _frames: &[Vec<u8>]) -> bool {
        true
    }

    fn close(&mut self, stream: u32) {
        self.0.push(Wire::Close(stream));
    }

    fn up(&self) -> bool {
        true
    }
}

/// Where the hub hands what it gathered: the door (`DoorWire`), or a test's stand-in. Each says whether the door took it.
pub trait DoorOut: Send + Sync {
    fn send(&self, stream: u32, payload: Vec<u8>) -> bool;
    fn close(&self, stream: u32) -> bool;
}

impl DoorOut for DoorWire {
    fn send(&self, stream: u32, payload: Vec<u8>) -> bool {
        DoorWire::send(self, stream, payload)
    }

    fn close(&self, stream: u32) -> bool {
        DoorWire::close(self, stream)
    }
}

pub struct Hub {
    /// Held from the moment a caller takes the streams' lock until the door has what it gathered, so records sealed in one
    /// order reach the door in that order: two callers on one session (an old page's last reply and the next page's first,
    /// a simulator act's answer beside the page's) cannot pass each other between the seal and the send, which the phone
    /// would read as a broken channel. The door's own thread that closes a replaced socket while it holds its table of
    /// phones never takes it (`DoorEvents::close`), so the door's sends here cannot wait on that thread.
    order: Mutex<()>,
    streams: Mutex<Streams>,
    wire: Mutex<Option<Arc<dyn DoorOut>>>,
    env: Arc<dyn Env>,
}

impl Hub {
    pub fn new(env: Arc<dyn Env>) -> Arc<Hub> {
        Arc::new_cyclic(|me: &Weak<Hub>| {
            let mut streams = Streams::new();
            let wire_to = me.clone();
            streams.set_pairing(PairingHook {
                pairing: env.pairing(),
                wire: Box::new(move |stream, token| Arc::new(HubWire { hub: wire_to.clone(), stream, token })),
            });
            let reply_to = me.clone();
            streams.set_acts(ActsHook {
                acts: env.acts(),
                reads: env.reads(),
                reply: Box::new(move |stream, session| Arc::new(HubReply { hub: reply_to.clone(), stream, session })),
            });
            Hub { order: Mutex::new(()), streams: Mutex::new(streams), wire: Mutex::new(None), env }
        })
    }

    /// The door this hub sends through, given once the door is made (`Door::with_hub`).
    pub fn set_wire(&self, wire: DoorWire) {
        self.set_out(Arc::new(wire));
    }

    /// Where the hub sends, for a test's stand-in.
    pub(crate) fn set_out(&self, out: Arc<dyn DoorOut>) {
        *self.wire.lock_or_recover() = Some(out);
    }

    /// Hands what was gathered to the door, with the streams' lock let go, and returns the streams for which the door
    /// refused a frame (the phone left, or it has `remote_door::OUT_BYTES_MAX` waiting). Nothing more of such a stream is
    /// sent: its later records would carry counters the phone never reaches. A door that is gone takes no frame.
    fn flush(&self, out: Pending) -> Vec<u32> {
        let mut refused: Vec<u32> = Vec::new();
        if out.0.is_empty() {
            return refused;
        }
        let wire = self.wire.lock_or_recover().clone();
        for w in out.0 {
            match w {
                Wire::Frame(stream, payload) => {
                    if refused.contains(&stream) {
                        continue;
                    }
                    if !wire.as_ref().is_some_and(|wire| wire.send(stream, payload)) {
                        refused.push(stream);
                    }
                }
                Wire::Close(stream) => {
                    if let Some(wire) = &wire {
                        wire.close(stream);
                    }
                }
            }
        }
        refused
    }

    /// Runs `f` on the streams under their lock with a fresh `Pending`, then hands the door what it gathered, in the order
    /// it was sealed (`order`). A stream whose frame the door refused ends on the Mac's side, since part of a message, or a
    /// handshake's answer, may have gone; `tell` says whether the page hears of it, which a caller that is handed the
    /// refusal itself does not need. Returns `f`'s result and whether the door took every frame.
    fn run<T>(&self, tell: bool, f: impl FnOnce(&mut Streams, &mut Pending, &Mutex<Sessions>) -> T) -> (T, bool) {
        let _order = self.order.lock_or_recover();
        let mut out = Pending::default();
        let result = {
            let mut streams = self.streams.lock_or_recover();
            f(&mut streams, &mut out, self.env.sessions())
        };
        let refused = self.flush(out);
        if refused.is_empty() {
            return (result, true);
        }
        let mut out = Pending::default();
        {
            let mut streams = self.streams.lock_or_recover();
            for stream in &refused {
                streams.refused_by_road(*stream, tell, &mut out, self.env.sessions());
            }
        }
        self.flush(out);
        (result, false)
    }

    fn with<T>(&self, f: impl FnOnce(&mut Streams, &mut Pending, &Mutex<Sessions>) -> T) -> T {
        self.run(true, f).0
    }

    /// A page attaches: the pairing door's streams end, and it is handed the phones' sessions still open on this door and
    /// the messages queued for them. Nothing else queued is handed again: the opens and closes are what the snapshot says.
    #[cfg(test)]
    pub fn attach(&self, page: Sink) -> Snapshot {
        self.with(|s, out, sessions| s.attach(page, &|_| false, out, sessions))
    }

    /// `attach` for the page counted `page` (`page_now`), checked inside the streams' lock: None, and nothing drained or
    /// replaced, once main has begun loading another page since. A door command the old page sent before it went can
    /// finish after the reload (Tailscale is asked first, for seconds at most), and what it took would go to a page that is
    /// gone instead of the one that replaced it.
    pub fn attach_from(&self, page: u64, sink: Sink) -> Option<Snapshot> {
        let env = self.env.clone();
        self.with(|s, out, sessions| (env.page() == page).then(|| s.attach(sink, &|_| false, out, sessions)))
    }

    /// The page is going: what arrives now waits for the next.
    pub fn detach(&self) {
        self.streams.lock_or_recover().detach();
    }

    /// One whole message for the phone whose session `session` is open on `stream` (`Streams::page_message`). `Ok` means
    /// the door took every frame of it, not that the phone read it. When the door refused one, the stream has ended and the
    /// answer is `closed`, so the caller tears down the session as for any other refusal.
    pub fn page_message(&self, stream: u32, session: u64, message: &[u8]) -> Result<(), &'static str> {
        match self.run(false, |s, out, sessions| s.page_message(stream, session, message, out, sessions)) {
            (Ok(()), false) => Err(crate::remote_channel::word::CLOSED),
            (result, _) => result,
        }
    }

    /// A message the shell answered a phone with: as `page_message`, and the page is told when this ends the stream
    /// (`Streams::reply_message`), also when the door refused a frame of it.
    pub fn reply_message(&self, stream: u32, session: u64, message: &[u8]) -> Result<(), &'static str> {
        match self.run(true, |s, out, sessions| s.reply_message(stream, session, message, out, sessions)) {
            (Ok(()), false) => Err(crate::remote_channel::word::CLOSED),
            (result, _) => result,
        }
    }

    /// A chat answer or change the shell made from the core: as `reply_message`, and nothing is sent while a page is
    /// attached, checked under the hub's lock with the send (`Streams::core_message`).
    pub fn core_message(&self, stream: u32, session: u64, message: &[u8]) -> Result<(), &'static str> {
        match self.run(true, |s, out, sessions| s.core_message(stream, session, message, out, sessions)) {
            (Ok(()), false) => Err(crate::remote_channel::word::CLOSED),
            (result, _) => result,
        }
    }

    /// The page ends a stream it was handed; false for any other number, which is left alone.
    pub fn page_close(&self, stream: u32) -> bool {
        self.with(|s, out, sessions| s.page_close(stream, out, sessions))
    }

    /// Every stream ends on the Mac's side (the switch went off, or a different origin was kept); the door stays, and a
    /// phone's next hello meets the switch as it then is.
    pub fn end_all(&self) {
        self.with(|s, out, sessions| s.end_all("closed", out, sessions));
    }

    /// How many events wait for a page, for the tests.
    #[cfg(test)]
    pub fn queued(&self) -> usize {
        self.streams.lock_or_recover().queued()
    }

    /// The door stopped: every session ends, and nothing more reaches any page.
    pub fn stop(&self) {
        self.streams.lock_or_recover().stop(self.env.sessions());
    }
}

impl DoorEvents for Hub {
    fn open(&self, stream: u32, device: &str) {
        // Read at the moment the stream opens, inside the streams' lock: a webhook-only server, or one reset by the switch,
        // serves no phone. Read before taking that lock, a switch-off's `end_all` could pass between the read and the insert,
        // and a stream (the pairing's door's included) would outlive the sweep that was meant to end every one.
        let env = self.env.clone();
        self.with(|s, out, sessions| {
            let allow = env.switch_on() && sessions.lock_or_recover().serves_phones();
            s.on_open(stream, device.to_owned(), allow, out, sessions)
        });
    }

    fn frame(&self, stream: u32, payload: &[u8]) {
        let env = self.env.clone();
        let switch_on = move || env.switch_on();
        self.with(|s, out, sessions| s.on_frame(stream, payload, &switch_on, out, sessions));
    }

    fn close(&self, stream: u32, reason: &str) {
        // The door may hold its table of phones here, so nothing is asked of it: `closed_by_road` gathers nothing.
        self.streams.lock_or_recover().closed_by_road(stream, reason, self.env.sessions());
    }
}

/// How the pairing reaches its stream on this door outside a frame (item 206h): through the hub, so what it sends is
/// gathered under the hub's lock and handed to the door after, as everything else is. A hub that is gone takes nothing.
struct HubWire {
    hub: Weak<Hub>,
    stream: u32,
    token: u64,
}

impl PairWire for HubWire {
    fn send(&self, frames: Vec<Vec<u8>>) -> bool {
        // True only when the door took every frame: a refusal ends the stream, which the pairing hears as its close.
        self.hub.upgrade().is_some_and(|hub| matches!(hub.run(false, |s, out, sessions| s.pairing_send(self.stream, self.token, &frames, out, sessions)), (true, true)))
    }

    fn close(&self) {
        if let Some(hub) = self.hub.upgrade() {
            hub.with(|s, out, sessions| s.pairing_close(self.stream, self.token, out, sessions));
        }
    }
}

/// How a simulator act's answer reaches the session it came on over this door (item 206i): sealed under the hub's lock and
/// handed to the door after, as the page's messages are. A hub that is gone, or a stream that now holds another session,
/// takes nothing.
struct HubReply {
    hub: Weak<Hub>,
    stream: u32,
    session: u64,
}

impl Reply for HubReply {
    fn send(&self, message: &[u8]) -> bool {
        self.hub.upgrade().is_some_and(|hub| hub.reply_message(self.stream, self.session, message).is_ok())
    }

    fn alive(&self) -> bool {
        self.hub.upgrade().is_some_and(|hub| hub.streams.lock_or_recover().session_of(self.stream) == Some(self.session))
    }

    fn page_attached(&self) -> bool {
        // A hub that is gone carries nothing either way; it says yes, so nothing is answered beside a page it cannot see.
        self.hub.upgrade().is_none_or(|hub| hub.streams.lock_or_recover().page_attached())
    }

    fn send_unpaged(&self, message: &[u8]) -> bool {
        self.hub.upgrade().is_some_and(|hub| hub.core_message(self.stream, self.session, message).is_ok())
    }
}

/// Main's page, counted: one more each time it begins loading another (`page_loading`). A door command captures it when
/// it starts, and what it attaches is the page's only while the count is still that.
static PAGE: AtomicU64 = AtomicU64::new(0);

/// The start of the answer to `tailscale_door_on` when Tailscale refused to serve a door a reload left running. The door and
/// its sessions are still there then, so the page must not stop them as it does a door whose fresh start failed
/// (`DOOR_KEPT` in `src/remote/door.ts` is the same text).
pub const DOOR_KEPT: &str = "door_kept: ";

/// The page that is main's now.
pub fn page_now() -> u64 {
    PAGE.load(Ordering::SeqCst)
}

/// Main's page began loading another: every page counted before it is gone, whatever its door commands still hold.
pub fn page_loading() {
    PAGE.fetch_add(1, Ordering::SeqCst);
}

/// `send` as the sink of the page counted `page` on `count`: false, so the streams let go of it and queue for the next
/// page, from the moment main begins loading another. The doors' own `detach_page` cannot always reach a hub (it does not
/// wait on a road change), so the sink does not rely on it.
pub fn fenced(count: &'static AtomicU64, page: u64, send: impl Fn(&Value) -> bool + Send + 'static) -> Sink {
    Box::new(move |event| count.load(Ordering::SeqCst) == page && send(event))
}

/// The channel of the page counted `page` as a sink: false once it cannot be reached, or once it is not main's page.
pub fn page_sink(events: tauri::ipc::Channel<Value>, page: u64) -> Sink {
    fenced(&PAGE, page, move |event| events.send(event.clone()).is_ok())
}

/// What a page that opened or attached to a door is handed with the door's own answer.
#[derive(serde::Serialize, Debug)]
pub struct Attached {
    pub sessions: Vec<Value>,
    pub queued: Vec<Value>,
}

impl From<Snapshot> for Attached {
    fn from(s: Snapshot) -> Self {
        Attached { sessions: s.sessions, queued: s.queued }
    }
}

#[cfg(test)]
mod tests;
