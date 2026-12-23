//! Adopt, do not reset (item 213). A page that loads takes up the chats the app's process still runs, where it used to stop
//! them (`chat_close_all` in the page's `reset()`).
//!
//! Each chat the page starts keeps a [`Page`]: what the chat sent, bounded as a kept lane's history is ([`CHAT_RECORD`]), each
//! ask's event kept apart from that bound, and the turn ends whose work the outbox still holds (item 219, which replaced the
//! page's acknowledgement of each turn's end, `chat_ack`). The page's `Channel` is the one part
//! that can be replaced. When main's page starts loading, every chat's channel is let go ([`Page::detach`]), since Tauri
//! delivers a channel's message by running a callback the new page does not have and still answers `Ok` (the study, "Why a
//! channel and a cursor"). The new page then adopts each chat it has a row for ([`Page::adopt`]), which replays the record
//! through item 153h's markers (`session.kept`, `replay`, an ordinal in `daemon_event`, `session.live`) so the page rebuilds
//! its state from it and runs nothing automatic, exactly as it does for a lane the terminal helper kept.
//!
//! The one promise: an ask the chat's agent still waits on is put to the adopting page as it was, once, and only a press
//! answers it. Nothing here writes to the agent. The asks replayed are exactly those the adapter still holds at the moment of
//! the adoption, read under the adapter's own lock ([`super::ChatSessions::adopt`]), so an ask answered or taken back before
//! the reload is never shown again, and one still held is shown even when the chat's later output pushed its event out of the
//! bounded record.

use super::*;
use super::live::ChatOut;
use std::collections::VecDeque;

/// How much of what a chat sent is kept for a page that comes back: the bound of a kept lane's history in the terminal helper
/// (its `LANE_HISTORY`, 16 MiB, written again here since this file never reaches the helper's types), counted as the events' JSON. Past it the oldest events go and the chat comes
/// back "Running without history".
pub(crate) const CHAT_RECORD: usize = 16 * 1024 * 1024;

/// How many turn ends whose work the outbox still holds are kept apart from the record, so a replay past the bound still ends
/// the turn the page shows. A page takes each end's work as it hears it, so more than one waits only when several turns end
/// while no page listens; the most recent are the ones worth keeping.
const HELD_ENDS: usize = 8;

/// How many turn ends' notices no page has taken are kept. More than one waits only when several turns end while no page is
/// open; the newest are the ones worth telling.
const NOTICES: usize = 8;

/// How much of a turn's last message a notice keeps. A notification shows its first line or so (`say` in `lib/notify.ts`
/// clips it to 140 characters); the rest is the page's.
const NOTICE_TEXT: usize = 2000;

type Out = Box<dyn FnMut(ChatOut) + Send>;

/// What a turn's end tells the person outside the window (item 216b): how it ended, its error, and the last message the agent
/// said in it. The core keeps one per turn end until a page takes it ([`Page::take_notice`]), and gives it once, so the
/// notification fires once whether the turn ended while a page listened, during a reload, or both. The words of the
/// notification are the page's own, in its language, and so are the rules for showing it (quiet hours, Hide details, the
/// chat the person is looking at): the core never shows one itself.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Notice {
    pub outcome: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub error: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
}

/// One chat's way into the app's journal (item 217), shared by everything that journals the chat: its recorder (the agent's
/// events and its exit, from the chat's reader) and [`super::ChatSessions::input`] (what the person sent). Its lock is held
/// only for the append itself, never while a message is sent to the agent, so the chat's own sink, which runs on the sending
/// thread and on the reader's, can never wait on it in a cycle.
///
/// While an input is being sent ([`JournalGate::hold`]) the agent's events are held back in order and journalled after the
/// person's message, since they may answer it: an agent cannot see a message before it is sent, so nothing it says after the
/// send began belongs before it, which is also the order the page draws them in. A send the chat refused releases them
/// without a message. Closing the chat ([`JournalGate::stop`]) takes the same lock, so no append, held back or not, lands
/// after it and makes a pruned row's file again.
#[derive(Default)]
pub(crate) struct JournalGate {
    state: Mutex<GateState>,
    free: std::sync::Condvar,
}

#[derive(Default)]
struct GateState {
    /// The journal and the chat's SESSIONS id; none for a chat with no such id, and none once the chat is closed.
    to: Option<(Arc<crate::session_core::journal::Journal>, String)>,
    /// An input is being sent: the agent's events wait in `held_back` until it is settled.
    holding: bool,
    held_back: Vec<Value>,
    /// The running turn's streamed words (item 221j, [`super::stream`]), kept as the agent sends them, which is before the journal
    /// keeps the events around them when an input holds those back. A lane's window reads it beside the journal.
    stream: super::stream::Stream,
    /// How many callers wait in [`JournalGate::hold`] right now. A test reads it to know a thread has reached the wait, where a
    /// sleep would only guess.
    waiting: usize,
    /// What the gate heard of the lane the terminal helper keeps for the chat (item 221k); none for any other chat.
    lane: Option<LaneMark>,
}

/// The mark a kept lane's replay puts on a question it leaves out (item 221k, `State::replay` in `agent_chat/daemon.rs`): one the
/// agent no longer waits on (answered, or asked again since), so no card of it comes back. Live, the running turn's words started
/// again at it, and its note took the words before it, so the stream must still count it, or a reloaded page's stream would hold
/// those words again and a window would draw them before the question as well as in it. Such an event goes to the chat's journal
/// gate alone ([`JournalGate::count`]), never to the journal or a page.
pub(crate) const STREAM_ONLY: &str = "stream_only";

/// The newest ordinal a chat's journal gate heard of the lane the terminal helper keeps for it (item 221k): the lane process
/// (`daemon_event` up to its last colon) and the ordinal, which only grows, live and in every replay of the lane.
struct LaneMark {
    process: String,
    heard: u64,
}

impl GateState {
    /// Whether the gate hears `event`, its stream and the journal both (item 221k). An event heard live is heard: the chat's reader
    /// gives each once. A replayed event of a kept lane is heard only past the newest ordinal the gate heard of the lane: of a
    /// reconnect's replay, only what the lane did while the connection was down, in order, so the stream never takes back words a
    /// window read. A new gate's first replay (a reloaded page's attach, or a restarted app's) is heard whole, which gives the stream
    /// the running turn's words wherever they start, and no window reads the gate before that attach is done
    /// (`ChatSessions::keep_page` lists it after). Any other replayed event is passed over, as the journal holds it from the run
    /// that lived it.
    fn admit(&mut self, event: &Value) -> bool {
        let replayed = event.get("replay") == Some(&Value::Bool(true));
        let Some((process, n)) = crate::session_core::journal::lane_ordinal(event) else { return !replayed };
        match self.lane.as_mut() {
            Some(mark) if mark.process == process => {
                let fresh = !replayed || n > mark.heard;
                mark.heard = mark.heard.max(n);
                fresh
            }
            // the first event of the lane, or of another process of it, which the gate has heard nothing of
            _ => {
                self.lane = Some(LaneMark { process: process.to_string(), heard: n });
                true
            }
        }
    }
}

/// An input being sent to the chat, from [`JournalGate::hold`]. Settled once: with the person's message when the chat took it
/// ([`Holding::taken`]), or without one when it refused it or the sender went (dropped).
pub(crate) struct Holding {
    gate: Arc<JournalGate>,
    settled: bool,
}

impl JournalGate {
    fn lock(&self) -> std::sync::MutexGuard<'_, GateState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Journal `event`, or hold it back behind the input being sent: once, as [`GateState::admit`] says (item 221k). A replayed event
    /// the gate admits goes to the journal with its `replay` mark, and the journal refuses it when it holds it already, by its ordinal
    /// (`Journal::append`), so the replay of a reloaded page or a restarted app keeps only what the lane did while no page held it.
    fn keep(&self, event: Value) {
        let mut g = self.lock();
        if g.to.is_none() || !g.admit(&event) {
            return;
        }
        // The running turn's words are kept beside the journal, masked and bounded (item 221j), for a lane's window while main's page
        // is away; the stream itself is never journalled.
        g.stream.observe(&event);
        // A streamed piece of an answer is never journalled (the `message` after it repeats it whole), so it is dropped before
        // the hold-back buffer too: a long send would otherwise keep every piece in memory outside the journal's own bounds.
        if event.get("event").and_then(Value::as_str) == Some("delta") {
            return;
        }
        if g.holding {
            g.held_back.push(event);
        } else if let Some((j, session)) = &g.to {
            j.append(session, event);
        }
    }

    /// A question a kept lane's replay left out ([`STREAM_ONLY`]): the stream counts it where it was, as it counted it live, and it is
    /// heard once, as [`GateState::admit`] says. It is never journalled: the journal holds it from the run that lived it.
    fn count(&self, event: &Value) {
        let mut g = self.lock();
        if g.to.is_some() && g.admit(event) {
            g.stream.observe(event);
        }
    }

    /// Journal an event of the core's own about the chat (item 221d: an ask it decided), in order with the agent's. It is written
    /// before this returns: it waits for an input being sent, then journals `event` with
    /// what that input held back ahead of it, so a caller that acts next (delivers an answer) never acts on a decision the journal
    /// does not hold yet. The gate is not held once this returns, so what the caller does next may record again.
    pub(crate) fn record_in_order(self: &Arc<Self>, event: Value) {
        let holding = self.hold();
        self.keep(event);
        drop(holding);
    }

    /// An input is about to be sent. Waits while another input of the chat is being sent, which holds nothing the waiter needs,
    /// so two inputs from two surfaces journal in the order they were sent.
    pub(crate) fn hold(self: &Arc<Self>) -> Holding {
        let mut g = self.lock();
        while g.holding {
            g.waiting += 1;
            g = self.free.wait(g).unwrap_or_else(|e| e.into_inner());
            g.waiting -= 1;
        }
        g.holding = true;
        Holding { gate: self.clone(), settled: false }
    }

    #[cfg(test)]
    pub(crate) fn waiting(&self) -> usize {
        self.lock().waiting
    }

    /// The chat is closed: nothing more of it is journalled, what was held back included.
    pub(crate) fn stop(&self) {
        let mut g = self.lock();
        g.to = None;
        g.held_back.clear();
        g.stream.drop_turn();
    }

    /// The running turn's words as a lane's window reads them (item 221j): taken under the lock, masked after it, so the chat's reader
    /// never waits on the masker. None for a closed chat, or while no numbered turn has words.
    pub(crate) fn streamed(&self) -> Option<super::stream::Streamed> {
        let taken = self.lock().stream.take();
        taken.and_then(super::stream::Taken::read)
    }

    fn settle(&self, message: Option<Value>) {
        let mut g = self.lock();
        let held_back = std::mem::take(&mut g.held_back);
        if let Some((j, session)) = &g.to {
            for e in message.into_iter().chain(held_back) {
                j.append(session, e);
            }
        }
        g.holding = false;
        drop(g);
        self.free.notify_one();
    }
}

impl Holding {
    /// The chat took the input: `message` (the person's, as the journal keeps it) goes first, then what the agent said meanwhile.
    pub(crate) fn taken(mut self, message: Value) {
        self.settled = true;
        self.gate.settle(Some(message));
    }
}

impl Drop for Holding {
    fn drop(&mut self) {
        if !self.settled {
            self.gate.settle(None);
        }
    }
}

/// One chat's record and the page that listens to it, shared between the chat's sink and [`super::ChatSessions`].
#[derive(Clone)]
pub(crate) struct Page {
    inner: Arc<Mutex<Held>>,
    gate: Arc<JournalGate>,
}

/// Each chat's ordinals begin in a room of their own, so two chats of one session that reach a turn end at the same count still
/// give their effects different ids, and the second turn's work is never taken for the first's.
fn next_chat_base() -> u64 {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    // 2^32 events to a chat; the page reads the ordinals as numbers, which hold up to 2^53, so 2^21 chats of one run
    (N.fetch_add(1, std::sync::atomic::Ordering::SeqCst) % (1 << 20)) << 32
}

struct Held {
    /// The agent's id and the page's SESSIONS id (`s<digits>`), which is how a page that loads finds the chat it had.
    agent: String,
    session: Option<String>,
    /// The page's channel; none while no page listens.
    out: Option<Out>,
    /// False for a chat that cannot be adopted (it runs in the terminal helper, or its adapter cannot say which asks it
    /// holds): nothing is kept for it and its events pass straight to the page.
    recording: bool,
    bound: usize,
    /// The ordinal of the last event recorded. Ordinals never repeat for one chat, nor across the chats of one run (each chat's
    /// begin past the last chat's room, [`next_chat_base`]), since a turn end's ordinal names its effects in a session's outbox.
    seq: u64,
    events: VecDeque<(u64, Event, usize)>,
    bytes: usize,
    /// Some event went past the bound: a replay is no longer the whole chat.
    dropped: bool,
    /// Each ask's last event, by its request id, apart from the bound. Only those the adapter still holds are replayed.
    asks: HashMap<String, (u64, Event)>,
    /// The newest [`HELD_ENDS`] turn ends; only those whose work the outbox still holds are replayed past the bound.
    ends: VecDeque<(u64, Event)>,
    /// How many times the page has been let go of ([`Page::detach`]): an adoption that began before the latest one is stale.
    detaches: u64,
    /// What the core does at each turn's end (item 219): the Rewind point, and the page's work raised in the outbox.
    turn_end: Option<Arc<crate::session_core::turn_end::TurnEnd>>,
    /// How the chat's program ended, when it did, so a page that adopts it afterwards learns that too.
    exit: Option<(Option<i32>, String)>,
    /// The chat's way into the app's journal (item 217), which keeps every event of the session whether or not the chat can be
    /// adopted. The same gate as [`Page`]'s, so the person's messages and the agent's events go through one order.
    gate: Arc<JournalGate>,
    /// The last message the agent said in the turn running now, for its end's notice.
    said: String,
    /// The commands of the turn running now that may have opened a pull request, for its end's link (item 218b,
    /// `session_core::turn_end::pull_candidate`), at most `PULL_COMMANDS`.
    pulls: Vec<Value>,
    /// The test-run commands of the turn running now and any file-change markers after them (item 219a,
    /// `session_core::turn_end::test_candidate`), kept for `Kind::TestLines` so test results survive past the replay bound.
    tests: Vec<Value>,
    /// Each turn end's notice no page has taken yet, by the end's ordinal, the newest [`NOTICES`].
    notices: VecDeque<(u64, Notice)>,
    /// Hook run outside `Held`'s lock after a non-replayed `turn.end` is recorded (item 219b: core steer-queue drain).
    on_turn_end: Option<Arc<dyn Fn(String, bool) + Send + Sync>>,
    /// Hook run outside `Held`'s lock after the chat exits (item 219b: clear steer queue).
    on_exit: Option<Arc<dyn Fn(String) + Send + Sync>>,
}

/// What [`Page::list`] tells a page that loads about one chat it may adopt.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Listed {
    pub id: u32,
    pub session: String,
    pub agent: String,
    pub exited: bool,
}

/// `text` cut to at most `max` bytes, at a character's edge.
fn clip(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let end = (0..=max).rev().find(|i| text.is_char_boundary(*i)).unwrap_or(0);
    text[..end].to_string()
}

fn is_ask(kind: &str) -> bool {
    matches!(kind, "approval.request" | "clarify.request")
}

/// A page's SESSIONS id, as the terminal helper's lanes take it (`daemon::valid_lane_key`), which is no path and no name.
pub(crate) fn valid_session(key: &str) -> bool {
    key.len() > 1 && key.len() <= 64 && key.starts_with('s') && key[1..].bytes().all(|b| b.is_ascii_digit())
}

impl Page {
    pub(crate) fn new(agent: &str, session: Option<&str>) -> Page {
        Page::bounded(agent, session, CHAT_RECORD)
    }

    pub(crate) fn bounded(agent: &str, session: Option<&str>, bound: usize) -> Page {
        let gate = Arc::new(JournalGate::default());
        let held = Held {
            agent: agent.to_string(),
            session: session.filter(|s| valid_session(s)).map(str::to_string),
            out: None,
            recording: true,
            bound,
            seq: next_chat_base(),
            events: VecDeque::new(),
            bytes: 0,
            dropped: false,
            asks: HashMap::new(),
            ends: VecDeque::new(),
            detaches: 0,
            turn_end: None,
            exit: None,
            gate: gate.clone(),
            said: String::new(),
            pulls: Vec::new(),
            tests: Vec::new(),
            notices: VecDeque::new(),
            on_turn_end: None,
            on_exit: None,
        };
        Page { inner: Arc::new(Mutex::new(held)), gate }
    }

    /// Keep every event of this chat in the app's journal too (item 217), under its SESSIONS id. A chat with no such id keeps
    /// nothing there.
    pub(crate) fn with_journal(self, journal: Option<Arc<crate::session_core::journal::Journal>>) -> Page {
        let session = self.held().session.clone();
        self.gate.lock().to = journal.zip(session);
        self
    }

    /// The chat's way into the journal, for what the person sends it ([`super::ChatSessions::input`]).
    pub(crate) fn journal_gate(&self) -> Arc<JournalGate> {
        self.gate.clone()
    }

    /// Work each turn's end of this chat in the core (item 219): its Rewind point is kept and the page's work raised in the
    /// outbox, and the end says which effects it raised (`outbox`). Only a chat that can be adopted does this; any other's page
    /// works its turn ends as it hears them, as before.
    pub(crate) fn with_turn_end(self, turn_end: Option<Arc<crate::session_core::turn_end::TurnEnd>>) -> Page {
        self.held().turn_end = turn_end;
        self
    }

    /// Run `on_turn_end(session, interrupted)` after each non-replayed `turn.end` and `on_exit(session)` on exit, outside
    /// `Held`'s lock (item 219b: core-owned steer queue drain and cleanup).
    pub(crate) fn with_steer_hooks(
        self,
        on_turn_end: Arc<dyn Fn(String, bool) + Send + Sync>,
        on_exit: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Page {
        {
            let mut h = self.held();
            h.on_turn_end = Some(on_turn_end);
            h.on_exit = Some(on_exit);
        }
        self
    }

    fn held(&self) -> std::sync::MutexGuard<'_, Held> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The sink a chat is started with: everything it sends is recorded and passed to the page's channel `out`, while one
    /// listens. The record's lock is held while the page's channel is called, so an adoption never sees half of an event.
    pub(crate) fn recorder<F>(&self, out: F) -> impl FnMut(ChatOut) + Send + 'static
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.held().out = Some(Box::new(out));
        self.recorder_loop()
    }

    /// Recorder for a chat started by the core before any page connects (item 218b): starts detached (`out = None`) so
    /// [`Page::listed`] offers it to the loading page for adoption, while recording startup events for replay.
    pub(crate) fn detached_recorder(&self) -> impl FnMut(ChatOut) + Send + 'static {
        self.held().out = None;
        self.recorder_loop()
    }

    fn recorder_loop(&self) -> impl FnMut(ChatOut) + Send + 'static {
        let inner = self.inner.clone();
        move |o| {
            // The Rewind scan reads the workspace, so it runs before the record's lock is taken: a page that reloads meanwhile
            // (`detach_pages` takes that lock) is not held up by git or the disk. The chat's events come from one reader, so
            // the end is still recorded and published only after its Rewind point is kept.
            let job = inner.lock().unwrap_or_else(|e| e.into_inner()).rewind_job(&o);
            if let Some((te, session, replayed)) = job {
                te.rewind(&session, replayed);
            }
            let after = {
                let mut h = inner.lock().unwrap_or_else(|e| e.into_inner());
                let post = match &o {
                    ChatOut::Event(e)
                        if h.recording
                            && e.get("event").and_then(Value::as_str) == Some("turn.end")
                            && e.get("replay").and_then(Value::as_bool) != Some(true) =>
                    {
                        let interrupted = e.get("outcome").and_then(Value::as_str) == Some("interrupted");
                        h.session.clone().zip(h.on_turn_end.clone()).map(|(s, f)| (Some((f, s, interrupted)), None))
                    }
                    ChatOut::Exit(..) => h.session.clone().zip(h.on_exit.clone()).map(|(s, f)| (None, Some((f, s)))),
                    _ => None,
                };
                h.take(o);
                post
            };
            if let Some((turn_hook, exit_hook)) = after {
                if let Some((f, session, interrupted)) = turn_hook {
                    f(session, interrupted);
                }
                if let Some((f, session)) = exit_hook {
                    f(session);
                }
            }
        }
    }

    /// Emit a core-generated chat event (`message.taken`, `message.dropped`, `message.send_failed`) to any live listener and
    /// into the replay/journal stream (item 219b).
    pub(crate) fn emit_event(&self, ev: Value) {
        self.held().take(ChatOut::Event(ev));
    }

    /// Record a core-drained `user.message` into the replay ring when no page is attached (`out.is_none()`), without writing
    /// a second journal entry (since [`crate::agent_chat::ChatSessions::input`] already journals it once).
    pub(crate) fn record_away_user_message(&self, id: &str, text: &str) {
        let mut h = self.held();
        if !h.recording || h.out.is_some() {
            return;
        }
        h.seq += 1;
        let n = h.seq;
        let e = json!({ "event": "user.message", "id": id, "text": text });
        let size = serde_json::to_vec(&e).map(|b| b.len()).unwrap_or(0);
        h.bytes += size;
        h.events.push_back((n, e, size));
        while h.bytes > h.bound {
            let Some((_, _, old_size)) = h.events.pop_front() else {
                h.bytes = 0;
                break;
            };
            h.bytes = h.bytes.saturating_sub(old_size);
            h.dropped = true;
        }
    }

    /// Keep nothing more for this chat, and forget what was kept: it cannot be adopted.
    pub(crate) fn pass_through(&self) {
        let mut h = self.held();
        h.recording = false;
        h.events.clear();
        h.asks.clear();
        h.ends.clear();
        h.notices.clear();
        h.pulls.clear();
        h.tests.clear();
        h.bytes = 0;
        // its page works its turn ends as it hears them, as before item 219
        h.turn_end = None;
    }

    /// Journal nothing more of this chat. A chat that was closed or reset can still deliver its exit a moment later, and the
    /// journal of a row the page closed must not be made again by it (`Journal::prune` keeps no record of what it removed).
    pub(crate) fn stop_journal(&self) {
        self.gate.stop();
    }

    /// The notice of the turn end numbered `seq`, to the first page that asks and never again: a page takes it before it shows the
    /// notification, so a page that reloads after showing it, or two pages that both saw the end, can never show it twice. A
    /// page that took it and went before showing it loses that one notification, which is the side to err on.
    pub(crate) fn take_notice(&self, seq: u64) -> Option<Notice> {
        let mut h = self.held();
        let at = h.notices.iter().position(|(n, _)| *n == seq)?;
        let taken = h.notices.remove(at).map(|(_, notice)| notice);
        // an end whose work the outbox no longer holds was kept only for its notice, so only the end whose notice was just taken
        // goes: another end whose notice still waits stays, or a reload past the bound could not offer that notice
        h.trim_ends();
        taken
    }

    pub(crate) fn session(&self) -> Option<String> {
        self.held().session.clone()
    }

    /// The page this chat's channel belonged to has begun loading another: nothing more goes to it. What the chat sends meanwhile
    /// is still recorded.
    pub(crate) fn detach(&self) {
        let mut h = self.held();
        h.out = None;
        h.detaches += 1;
    }

    /// How many times the page has been let go of, for an adoption to say which load it began under ([`Page::adopt`]).
    pub(crate) fn detaches(&self) -> u64 {
        self.held().detaches
    }

    /// Only a chat no page listens to is listed, as only such a chat can be adopted: a chat the loading page has started itself
    /// since it loaded is its own, and is never offered to it (nor closed by it as one it failed to take up).
    pub(crate) fn listed(&self, id: u32) -> Option<Listed> {
        let h = self.held();
        let session = h.session.clone().filter(|_| h.recording && h.out.is_none())?;
        Some(Listed { id, session, agent: h.agent.clone(), exited: h.exit.is_some() })
    }

    /// The SESSIONS id of a recorded chat, whether or not a page listens to it now (item 222): a phone's list is answered from
    /// the core while main has no page, and a chat whose old page's channel was not let go is still the person's chat.
    pub(crate) fn recorded_session(&self) -> Option<String> {
        let h = self.held();
        h.session.clone().filter(|_| h.recording)
    }

    /// How many turn ends whose work the outbox still holds are recorded, for a test that waits until the recorder has the end
    /// of a turn that finished while no page listened.
    #[cfg(test)]
    pub(crate) fn held_ends(&self) -> usize {
        let h = self.held();
        h.ends.iter().filter(|(n, _)| h.holds(*n)).count()
    }

    /// How many turn ends have a notice no page has taken, for a test that waits until the recorder has a turn's end.
    #[cfg(test)]
    pub(crate) fn waiting_notices(&self) -> usize {
        self.held().notices.len()
    }

    /// Whether some event has gone past the bound, for a test that waits until the record no longer holds the whole chat.
    #[cfg(test)]
    pub(crate) fn dropped(&self) -> bool {
        self.held().dropped
    }

    /// Forget each ask the adapter no longer holds (answered, taken back, or ended with its turn), so the asks kept apart from the
    /// bound stay as few as the asks that wait.
    pub(crate) fn keep_asks(&self, pending: &[String]) {
        self.held().asks.retain(|rid, _| pending.contains(rid));
    }

    /// The chat's events since the page let it go, for a page that adopts it with channel `out`: `session.kept`, the record (or,
    /// past the bound, only what must not be lost), `session.live`, and the exit if it came. `pending` is what the adapter still
    /// holds, read under its lock by the caller, so an ask is replayed if and only if the agent still waits on it, and only its
    /// last event. A replay is state only: the work of a turn that ended while no page listened waits in the outbox, which the
    /// page takes once it is live (item 219).
    ///
    /// Refused while a page still listens: only a page that loaded after the chat's last page was let go ([`Page::detach`]) takes
    /// it up, so a second adoption (a page that asks twice, or a stray call) cannot take the chat from the page that has it and
    /// put its asks to two pages at once.
    ///
    /// `detaches` is [`Page::detaches`] as read when the adoption began: a page load that began since has let go of the channel
    /// again, and the page that loaded after this one is the one to take the chat up, so this adoption is refused.
    pub(crate) fn adopt(&self, id: u32, pending: &[String], detaches: u64, out: Out) -> Result<(), String> {
        let mut h = self.held();
        if h.detaches != detaches {
            return Err("a newer page load began".into());
        }
        if h.out.is_some() {
            return Err("the chat is already taken up".into());
        }
        let mut out = out;
        for e in h.replay(id, pending) {
            out(ChatOut::Event(e));
        }
        if let Some((code, why)) = h.exit.clone() {
            out(ChatOut::Exit(code, why));
        }
        h.out = Some(out);
        Ok(())
    }
}

impl Held {
    /// The Rewind point a turn end needs kept before it is recorded: the core's turn-end worker, the session, and whether the end
    /// is a replay. None for any other event, or when this chat's turn ends are not worked in the core.
    fn rewind_job(&self, o: &ChatOut) -> Option<(Arc<crate::session_core::turn_end::TurnEnd>, String, bool)> {
        let ChatOut::Event(e) = o else { return None };
        if !self.recording || s(e, "event") != "turn.end" {
            return None;
        }
        let (te, session) = (self.turn_end.clone()?, self.session.clone()?);
        Some((te, session, e.get("replay").and_then(Value::as_bool) == Some(true)))
    }

    fn take(&mut self, o: ChatOut) {
        match o {
            ChatOut::Event(mut e) => {
                // A question the replay left out is for the gate's stream alone (item 221k): nothing else, the page included, hears it.
                if e.get(STREAM_ONLY) == Some(&Value::Bool(true)) {
                    self.gate.count(&e);
                    return;
                }
                // A daemon replay of a kept chat's history (marked `replay`) is mostly what the journal already holds from the run that
                // lived it, and journalling that again would store each event twice and fold doubles into the restored timeline. The
                // gate admits only what it, and the journal, have not heard of the lane by its ordinals (item 221k).
                self.gate.keep(e.clone());
                if self.recording {
                    self.seq += 1;
                    let n = self.seq;
                    let kind = s(&e, "event");
                    match kind.as_str() {
                        "turn.start" => {
                            self.said.clear();
                            self.pulls.clear();
                            self.tests.clear();
                        }
                        "tool.end" if self.turn_end.is_some() => {
                            if self.pulls.len() < crate::session_core::turn_end::PULL_COMMANDS {
                                self.pulls.extend(crate::session_core::turn_end::pull_candidate(&e));
                            }
                            if let Some(tc) = crate::session_core::turn_end::test_candidate(&e) {
                                while self.tests.iter().filter(|v| v.get("event").and_then(Value::as_str) == Some("tool.end")).count() >= crate::session_core::turn_end::TEST_COMMANDS {
                                    if let Some(pos) = self.tests.iter().position(|v| v.get("event").and_then(Value::as_str) == Some("tool.end")) {
                                        self.tests.remove(pos);
                                        while self.tests.first().and_then(|v| v.get("event")).and_then(Value::as_str) == Some("tool.diff") {
                                            self.tests.remove(0);
                                        }
                                    } else {
                                        break;
                                    }
                                }
                                self.tests.push(tc);
                            }
                        }
                        "message" => {
                            let text = s(&e, "text");
                            if !text.trim().is_empty() {
                                self.said = clip(&text, NOTICE_TEXT);
                            }
                            // Numbered, so the page knows the core holds this chat's notification for its turn's end and sends
                            // none for the message itself (item 216b).
                            e["chat_seq"] = json!(n);
                        }
                        "turn.end" => {
                            // the turn's ordinal in this chat, which names its effects in the outbox (item 219) and by which the page
                            // takes its notice (item 216b)
                            e["chat_seq"] = json!(n);
                            if let (Some(te), Some(session)) = (&self.turn_end, &self.session) {
                                let ids = te.ended(session, n, &s(&e, "outcome"), &std::mem::take(&mut self.pulls), &std::mem::take(&mut self.tests));
                                e["outbox"] = json!(ids);
                            }
                            self.ends.push_back((n, e.clone()));
                            let notice = Notice { outcome: s(&e, "outcome"), error: s(&e, "error"), text: std::mem::take(&mut self.said) };
                            self.notices.push_back((n, notice));
                            while self.notices.len() > NOTICES {
                                self.notices.pop_front();
                            }
                            self.trim_ends();
                        }
                        "tool.diff" | "tool.start" | "subagent" if self.turn_end.is_some() && !self.tests.is_empty() && crate::session_core::turn_end::is_lane_change(&e) => {
                            if self.tests.last().and_then(|v| v.get("event").and_then(Value::as_str)) != Some("tool.diff") {
                                self.tests.push(json!({ "event": "tool.diff" }));
                            }
                        }
                        _ => {}
                    }
                    let rid = s(&e, "request_id");
                    if is_ask(&kind) && !rid.is_empty() {
                        self.asks.insert(rid, (n, e.clone()));
                    } else if matches!(kind.as_str(), "prompt.expired" | "approval.resolved" | "clarify.resolved") {
                        self.asks.remove(&rid);
                    }
                    let size = serde_json::to_vec(&e).map(|b| b.len()).unwrap_or(0);
                    self.events.push_back((n, e.clone(), size));
                    self.bytes += size;
                    while self.bytes > self.bound {
                        let Some((_, _, gone)) = self.events.pop_front() else { break };
                        self.bytes -= gone;
                        self.dropped = true;
                    }
                }
                if let Some(f) = self.out.as_mut() {
                    f(ChatOut::Event(e));
                }
            }
            ChatOut::Exit(code, why) => {
                self.gate.keep(json!({"event": "exit", "code": code, "error": why}));
                if self.recording {
                    self.exit = Some((code, why.clone()));
                }
                if let Some(f) = self.out.as_mut() {
                    f(ChatOut::Exit(code, why));
                }
            }
        }
    }

    /// Keep the two kinds of turn end under their own limits: the newest [`HELD_ENDS`] whose work the outbox still holds (item
    /// 219), and every end whose notice still waits (at most [`NOTICES`], item 216b). One limit must not evict what the other
    /// keeps, or a reload past the record's bound would never learn the ordinal of a worked end whose notice no page took.
    fn trim_ends(&mut self) {
        let waiting: Vec<u64> = self.notices.iter().map(|(n, _)| *n).collect();
        let holding: Vec<u64> = self.ends.iter().map(|(n, _)| *n).filter(|n| self.holds(*n)).collect();
        self.ends.retain(|(n, _)| holding.contains(n) || waiting.contains(n));
        let mut held = holding.iter().filter(|n| self.ends.iter().any(|(m, _)| m == *n)).count();
        self.ends.retain(|(n, _)| {
            if holding.contains(n) && !waiting.contains(n) && held > HELD_ENDS {
                held -= 1;
                false
            } else {
                true
            }
        });
    }

    /// Whether the outbox still holds work of the turn that ended at ordinal `n`.
    fn holds(&self, n: u64) -> bool {
        match (&self.turn_end, &self.session) {
            (Some(te), Some(session)) => te.outbox.holds(session, n),
            _ => false,
        }
    }

    fn replay(&self, id: u32, pending: &[String]) -> Vec<Event> {
        let process = format!("chat-{id}");
        let unhandled = |n: u64| self.ends.iter().any(|(m, _)| *m == n) && self.holds(n);
        let held = |rid: &str, n: u64| pending.iter().any(|p| p == rid) && self.asks.get(rid).is_some_and(|(m, _)| *m == n);
        let mut chosen: Vec<(u64, Event)> = if self.dropped {
            // Past the bound the page cannot be given the chat, only what must not be lost: each ask still waiting, and each
            // turn end no page handled. Both are kept apart from the bound for this.
            let mut v: Vec<(u64, Event)> = self.asks.iter().filter(|(rid, (n, _))| held(rid, *n)).map(|(_, (n, e))| (*n, e.clone())).collect();
            v.extend(self.ends.iter().filter(|(n, _)| unhandled(*n) || self.notices.iter().any(|(m, _)| m == n)).cloned());
            v.sort_by_key(|(n, _)| *n);
            v
        } else {
            self.events
                .iter()
                .filter(|(n, e, _)| {
                    let kind = s(e, "event");
                    !is_ask(&kind) || held(&s(e, "request_id"), *n)
                })
                .map(|(n, e, _)| (*n, e.clone()))
                .collect()
        };
        for (n, e) in chosen.iter_mut() {
            e["replay"] = Value::Bool(true);
            e["daemon_event"] = json!(format!("{process}:{n}"));
            // a turn end whose notice no page has taken: the adopting page takes it, once (item 216b). No `unhandled` mark since
            // item 219: the end's work waits in the outbox, which the page takes once it is live, so a replay is state only.
            if s(e, "event") == "turn.end" && self.notices.iter().any(|(m, _)| m == n) {
                e["notice"] = Value::Bool(true);
            }
        }
        let mut out = vec![ev("session.kept", json!({"history_missing": self.dropped, "idle": false, "adopted": true, "local": true}))];
        out.extend(chosen.into_iter().map(|(_, e)| e));
        out.push(ev("session.live", json!({})));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(bound: usize) -> (Page, Arc<Mutex<Vec<ChatOut>>>, impl FnMut(ChatOut) + Send + 'static) {
        let p = Page::bounded("claude", Some("s7"), bound);
        let seen: Arc<Mutex<Vec<ChatOut>>> = Arc::default();
        let s2 = seen.clone();
        let sink = p.recorder(move |o| s2.lock().unwrap().push(o));
        (p, seen, sink)
    }

    fn adopt(p: &Page, pending: &[&str]) -> Vec<ChatOut> {
        let got: Arc<Mutex<Vec<ChatOut>>> = Arc::default();
        let g = got.clone();
        let pending: Vec<String> = pending.iter().map(|s| s.to_string()).collect();
        // each adoption is a reload's: the page before is let go first, as main's page load does
        p.detach();
        p.adopt(1, &pending, p.detaches(), Box::new(move |o| g.lock().unwrap().push(o))).unwrap();
        let v = got.lock().unwrap().clone();
        v
    }

    fn events(outs: &[ChatOut]) -> Vec<Event> {
        outs.iter().filter_map(|o| if let ChatOut::Event(e) = o { Some(e.clone()) } else { None }).collect()
    }

    fn ask(rid: &str) -> ChatOut {
        ChatOut::Event(ev("approval.request", json!({"request_id": rid, "title": "Allow Write?", "choices": ["deny", "once", "session"]})))
    }

    fn line(text: &str) -> ChatOut {
        ChatOut::Event(ev("message", json!({"text": text})))
    }

    /// The lane process of the kept lane the item 221k tests stand in for, shaped as `agent_chat/daemon.rs` makes one.
    const KEPT: &str = "lane-s153-0123456789abcdef";

    /// Event `n` of kept lane `process` (its `daemon_event`), heard live or replayed, as `agent_chat/daemon.rs` sends it.
    fn kept_event(process: &str, n: usize, replayed: bool, (kind, fields): &(&str, Value)) -> ChatOut {
        let mut e = ev(kind, fields.clone());
        e["daemon_event"] = json!(format!("{process}:{n}"));
        if replayed {
            e["replay"] = json!(true);
        }
        ChatOut::Event(e)
    }

    /// A kept lane's chat as `ChatSessions::start_lane_with` makes one: journalled, with its events passed straight to the page.
    fn kept_page(session: &str, j: &Arc<crate::session_core::journal::Journal>) -> (Page, impl FnMut(ChatOut) + Send + 'static) {
        let p = Page::new("claude", Some(session)).with_journal(Some(j.clone()));
        let sink = p.recorder(|_| {});
        p.pass_through();
        (p, sink)
    }

    /// The replay the terminal helper's attach gives a kept lane (`State::replay` in `agent_chat/daemon.rs`): its markers around every
    /// event of `script` from the history's start, each replayed with its ordinal.
    fn replay_into(sink: &mut impl FnMut(ChatOut), process: &str, script: &[(&str, Value)]) {
        sink(ChatOut::Event(ev("session.kept", json!({"history_missing": false, "idle": false, "adopted": true}))));
        for (i, step) in script.iter().enumerate() {
            sink(kept_event(process, i + 1, true, step));
        }
        sink(ChatOut::Event(ev("session.live", json!({}))));
    }

    /// Each journalled event of `session` but the markers, as its kind and ordinal, and that none is kept as a replay.
    fn kept_steps(j: &crate::session_core::journal::Journal, session: &str) -> Vec<(String, String)> {
        let entries = j.read(session, None, crate::session_core::journal::READ_MAX).unwrap().entries;
        assert!(entries.iter().all(|e| e.event.get("replay").is_none()), "the journal keeps what the lane lived, not a replay");
        entries.iter().filter(|e| !s(&e.event, "event").starts_with("session.")).map(|e| (s(&e.event, "event"), s(&e.event, "daemon_event"))).collect()
    }

    fn step(kind: &str, process: &str, n: usize) -> (String, String) {
        (kind.to_string(), format!("{process}:{n}"))
    }

    /// CodeRabbit on #419: a delta that arrives while an input is being sent is not buffered for the journal at all.
    #[test]
    fn a_delta_is_not_held_back_behind_a_send() {
        use crate::session_core::journal::{Journal, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let p = Page::new("claude", Some("s9")).with_journal(Some(j));
        let mut sink = p.recorder(|_| {});
        let holding = p.journal_gate().hold();
        sink(ChatOut::Event(ev("delta", json!({"text": "par"}))));
        sink(line("whole"));
        assert_eq!(p.journal_gate().lock().held_back.len(), 1, "only the message waits");
        holding.taken(json!({"event": "user.message", "text": "hi", "id": "local-1"}));
    }

    #[test]
    fn a_page_that_comes_back_gets_the_chat_once_with_markers_and_only_the_asks_still_held() {
        let (p, seen, mut sink) = page(CHAT_RECORD);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ask("r1"));
        sink(ChatOut::Event(ev("prompt.expired", json!({"request_id": "r1", "reason": "cancelled"}))));
        sink(ask("r2"));
        sink(ask("r3"));
        assert_eq!(seen.lock().unwrap().len(), 5, "the first page sees everything live");
        p.detach();
        sink(line("while reloading"));
        assert_eq!(seen.lock().unwrap().len(), 5, "nothing goes to a page that is loading another");

        // r2 was answered by the old page (the adapter no longer holds it); r3 still waits
        let got = events(&adopt(&p, &["r3"]));
        let kinds: Vec<String> = got.iter().map(|e| s(e, "event")).collect();
        assert_eq!(kinds, ["session.kept", "turn.start", "prompt.expired", "approval.request", "message", "session.live"]);
        assert_eq!(got[0]["local"], true);
        assert_eq!(got[0]["history_missing"], false);
        assert_eq!(s(&got[3], "request_id"), "r3", "only the ask the agent still waits on");
        for e in &got[1..got.len() - 1] {
            assert_eq!(e["replay"], true, "{e}");
            assert!(s(e, "daemon_event").starts_with("chat-1:"), "{e}");
        }
        let ordinals: Vec<u64> = got[1..got.len() - 1].iter().map(|e| s(e, "daemon_event").rsplit(':').next().unwrap().parse().unwrap()).collect();
        assert!(ordinals.windows(2).all(|w| w[0] < w[1]), "{ordinals:?}");

        // and from then on, the new page hears the chat live, unmarked, and the old one hears nothing
        let live: Arc<Mutex<Vec<ChatOut>>> = Arc::default();
        let l = live.clone();
        assert!(p.adopt(1, &["r3".to_string()], p.detaches(), Box::new(move |o| l.lock().unwrap().push(o))).is_err(), "a page listens already");
        p.detach();
        let l = live.clone();
        p.adopt(1, &["r3".to_string()], p.detaches(), Box::new(move |o| l.lock().unwrap().push(o))).unwrap();
        live.lock().unwrap().clear();
        sink(line("after"));
        let got = events(&live.lock().unwrap());
        assert_eq!(got.len(), 1);
        assert_eq!(s(&got[0], "text"), "after");
        assert!(got[0].get("replay").is_none() && got[0].get("daemon_event").is_none());
        assert_eq!(seen.lock().unwrap().len(), 5);
    }

    #[test]
    fn an_ask_answered_twice_by_its_replays_is_one_card_its_last_event() {
        let (p, _seen, mut sink) = page(CHAT_RECORD);
        // an agent may repeat a request (Codex resends one after a reconnect); the page shows its last event once
        sink(ask("r1"));
        sink(line("between"));
        sink(ask("r1"));
        let got = events(&adopt(&p, &["r1"]));
        assert_eq!(got.iter().filter(|e| s(e, "event") == "approval.request").count(), 1);
        let kinds: Vec<String> = got.iter().map(|e| s(e, "event")).collect();
        assert_eq!(kinds, ["session.kept", "message", "approval.request", "session.live"], "the earlier copy is not replayed");
    }

    #[test]
    fn an_ask_whose_turn_passed_the_bound_still_comes_back_and_nothing_else_of_the_history() {
        let (p, _seen, mut sink) = page(2_000);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ask("held"));
        sink(ask("answered"));
        for i in 0..100 {
            sink(line(&format!("a sub-agent's output {i}")));
        }
        let got = events(&adopt(&p, &["held"]));
        let kinds: Vec<String> = got.iter().map(|e| s(e, "event")).collect();
        assert_eq!(kinds, ["session.kept", "approval.request", "session.live"], "{got:?}");
        assert_eq!(got[0]["history_missing"], true, "the chat says Running without history");
        assert_eq!(s(&got[1], "request_id"), "held");
        assert_eq!(got[1]["replay"], true);
    }

    /// A chat whose turn ends are worked in the core (item 219), with a stand-in for the Rewind point that counts its calls.
    fn worked(bound: usize) -> (Page, Arc<Mutex<Vec<ChatOut>>>, impl FnMut(ChatOut) + Send + 'static, Arc<crate::session_core::outbox::Outbox>, Arc<Mutex<Vec<String>>>) {
        use crate::session_core::{outbox::Outbox, turn_end::TurnEnd};
        let outbox = Arc::new(Outbox::default());
        let kept: Arc<Mutex<Vec<String>>> = Arc::default();
        let k2 = kept.clone();
        let te = Arc::new(TurnEnd::new(outbox.clone(), Some(Box::new(move |s: &str| k2.lock().unwrap().push(s.to_string())))));
        let p = Page::bounded("claude", Some("s7"), bound).with_turn_end(Some(te));
        let seen: Arc<Mutex<Vec<ChatOut>>> = Arc::default();
        let s2 = seen.clone();
        let sink = p.recorder(move |o| s2.lock().unwrap().push(o));
        (p, seen, sink, outbox, kept)
    }

    #[test]
    fn two_chats_of_one_session_ending_a_turn_at_the_same_count_raise_work_of_their_own() {
        let (_p1, _s1, mut first, outbox, _k) = worked(CHAT_RECORD);
        // a second chat of the same session, into the same outbox
        let second_page = Page::bounded("claude", Some("s7"), CHAT_RECORD)
            .with_turn_end(Some(Arc::new(crate::session_core::turn_end::TurnEnd::new(outbox.clone(), None))));
        let mut second = second_page.recorder(|_| {});
        first(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        second(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        // each chat's first event is its first count, yet the work of both turns is held, the first's left unchanged
        assert_eq!(outbox.take("main", "s7").len(), 8);
    }

    #[test]
    fn each_turn_end_keeps_its_rewind_point_and_raises_its_work_once_whether_or_not_a_page_listens() {
        let (p, seen, mut sink, outbox, kept) = worked(CHAT_RECORD);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        let end = events(&seen.lock().unwrap()).into_iter().find(|e| s(e, "event") == "turn.end").unwrap();
        let ids: Vec<String> = end["outbox"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
        assert_eq!(ids.len(), 4, "{end:?}");
        assert_eq!(*kept.lock().unwrap(), ["s7"]);
        // the page heard it live: it takes the work and says it is done
        let taken = outbox.take("main", "s7");
        assert_eq!(taken.iter().map(|e| e.id.clone()).collect::<Vec<_>>(), ids);
        outbox.done("main", &ids);
        // this one ends while no page listens
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        p.detach();
        outbox.page_gone("main");
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "interrupted"}))));
        assert_eq!(kept.lock().unwrap().len(), 2, "its Rewind point is kept with no page");
        assert_eq!(p.held_ends(), 1);
        let got = events(&adopt(&p, &[]));
        let ends: Vec<&Event> = got.iter().filter(|e| s(e, "event") == "turn.end").collect();
        assert_eq!(ends.len(), 2, "both ends are replayed, as state");
        assert!(ends.iter().all(|e| e["replay"] == true && e.get("unhandled").is_none()));
        // the replay raised nothing again and kept no second Rewind point; the work of the end no page heard waits for the page
        assert_eq!(kept.lock().unwrap().len(), 2);
        let late = outbox.take("main", "s7");
        assert_eq!(late.len(), 3, "an interrupted turn runs no title");
        assert!(late.iter().all(|e| e.outcome == "interrupted"));
    }

    #[test]
    fn the_rewind_scan_runs_without_the_chat_record_locked() {
        use crate::session_core::{outbox::Outbox, turn_end::TurnEnd};
        let page_cell: Arc<Mutex<Option<Arc<Page>>>> = Arc::default();
        let c2 = page_cell.clone();
        let te = Arc::new(TurnEnd::new(
            Arc::new(Outbox::default()),
            Some(Box::new(move |_: &str| {
                // a page reloading meanwhile detaches, which needs the record's lock; it must not wait for this scan
                let p = c2.lock().unwrap().clone().unwrap();
                let (tx, rx) = std::sync::mpsc::channel();
                std::thread::spawn(move || {
                    p.detach();
                    let _ = tx.send(());
                });
                assert!(rx.recv_timeout(std::time::Duration::from_secs(5)).is_ok(), "detach waited for the scan");
            })),
        ));
        let p = Arc::new(Page::bounded("claude", Some("s7"), CHAT_RECORD).with_turn_end(Some(te)));
        *page_cell.lock().unwrap() = Some(p.clone());
        let mut sink = p.recorder(|_| {});
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        assert_eq!(p.held_ends(), 1, "the end is recorded after the scan");
    }

    #[test]
    fn past_the_bound_a_turn_end_whose_work_waits_still_comes_back_and_a_worked_one_does_not() {
        let (p, _seen, mut sink, outbox, _kept) = worked(1_000);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        for i in 0..100 {
            sink(line(&format!("later {i}")));
        }
        let got = events(&adopt(&p, &[]));
        let kinds: Vec<String> = got.iter().map(|e| s(e, "event")).collect();
        assert_eq!(kinds, ["session.kept", "turn.end", "session.live"]);
        let end = seq_of(got.iter().find(|e| s(e, "event") == "turn.end").unwrap());
        let ids: Vec<String> = outbox.take("main", "s7").into_iter().map(|e| e.id).collect();
        outbox.done("main", &ids);
        // worked, but its notice still waits (item 216b), so it still comes back, for the notice alone
        let waiting: Vec<String> = events(&adopt(&p, &[])).iter().map(|e| s(e, "event")).collect();
        assert_eq!(waiting, ["session.kept", "turn.end", "session.live"]);
        assert!(p.take_notice(end).is_some());
        let again: Vec<String> = events(&adopt(&p, &[])).iter().map(|e| s(e, "event")).collect();
        assert_eq!(again, ["session.kept", "session.live"]);
    }

    /// Item 221's review asked that a turn end the terminal helper replays on attach raise nothing again. Item 219 settled it
    /// otherwise (its decisions, 4 Dec): such an end takes no Rewind point, since the files now are not the files at that end, but
    /// still raises its work, since an end that came while the app was closed is first heard this way and must be worked once.
    #[test]
    fn a_turn_end_replayed_from_the_helper_takes_no_rewind_point_and_its_work_is_raised_for_the_page() {
        let (_p, _seen, mut sink, outbox, kept) = worked(1 << 20);
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done", "replay": true}))));
        assert!(kept.lock().unwrap().is_empty(), "no second Rewind point");
        assert_eq!(outbox.take("main", "s7").len(), 4, "the end's work waits once for the page");
    }

    /// Item 218b: a pull request the chat opened while its page reloaded is linked when the next page takes the turn's work, since
    /// a replay is state only and the page that heard the command live is gone.
    #[test]
    fn a_turn_that_opened_a_pull_request_with_no_page_listening_raises_its_link_with_the_command() {
        let (p, _seen, mut sink, outbox, _kept) = worked(CHAT_RECORD);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        p.detach();
        sink(ChatOut::Event(ev("tool.end", json!({"command": "ls", "output": "a"}))));
        sink(ChatOut::Event(ev("tool.end", json!({"command": "gh pr create --fill", "output": "https://github.com/o/r/pull/7", "ok": true}))));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        let link = outbox.take("main", "s7").into_iter().find(|e| e.id.ends_with(":pull_link")).expect("the link is raised");
        let commands = link.payload.unwrap()["commands"].as_array().unwrap().clone();
        assert_eq!(commands.len(), 1, "only the command that may open a request is carried");
        assert_eq!(s(&commands[0], "command"), "gh pr create --fill");
        // the next turn starts from nothing: its end raises no link of the last turn's
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        assert!(outbox.take("main", "s7").iter().all(|e| !e.id.ends_with(":pull_link")));
    }

    /// Item 219a: test commands run while no page listened (or past the replay bound) are carried in `test_lines` with a
    /// trailing `tool.diff` marker when files changed after the tests ran.
    #[test]
    fn a_turn_that_ran_tests_with_no_page_listening_raises_test_lines_and_trailing_change() {
        let (p, _seen, mut sink, outbox, _kept) = worked(CHAT_RECORD);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        p.detach();
        sink(ChatOut::Event(ev("tool.end", json!({"command": "ls -la", "output": "a"}))));
        sink(ChatOut::Event(ev("tool.end", json!({"command": "pnpm test", "output": "3 passed", "ok": true}))));
        sink(ChatOut::Event(ev("tool.diff", json!({"files": [{"path": "src/a.ts"}]}))));
        sink(ChatOut::Event(ev("tool.diff", json!({"files": [{"path": "src/b.ts"}]}))));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        let tl = outbox.take("main", "s7").into_iter().find(|e| e.id.ends_with(":test_lines")).expect("test_lines is raised");
        let events = tl.payload.unwrap()["events"].as_array().unwrap().clone();
        assert_eq!(events.len(), 2, "test command plus one deduplicated trailing tool.diff");
        assert_eq!(s(&events[0], "command"), "pnpm test");
        assert_eq!(s(&events[1], "event"), "tool.diff");
        // the next turn starts clean: a turn without test commands raises no test_lines
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        assert!(outbox.take("main", "s7").iter().all(|e| !e.id.ends_with(":test_lines")));
    }

    #[test]
    fn a_chat_with_no_turn_end_worker_raises_nothing() {
        let (_p, seen, mut sink) = page(CHAT_RECORD);
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        assert!(events(&seen.lock().unwrap()).iter().all(|e| e.get("outbox").is_none()));
    }

    #[test]
    fn an_exit_while_no_page_listened_is_told_to_the_page_that_adopts() {
        let (p, _seen, mut sink) = page(CHAT_RECORD);
        p.detach();
        sink(ChatOut::Exit(Some(1), "gone".into()));
        assert!(p.listed(3).unwrap().exited);
        let got = adopt(&p, &[]);
        assert_eq!(got.last(), Some(&ChatOut::Exit(Some(1), "gone".into())));
    }

    #[test]
    fn a_chat_that_cannot_be_adopted_keeps_nothing_and_is_not_listed() {
        let (p, seen, mut sink) = page(CHAT_RECORD);
        p.pass_through();
        sink(ask("r1"));
        assert_eq!(seen.lock().unwrap().len(), 1, "still delivered");
        assert!(seen.lock().unwrap().iter().all(|o| !matches!(o, ChatOut::Event(e) if e.get("chat_seq").is_some())));
        assert!(p.listed(1).is_none());
        // a session id that is no SESSIONS id is not kept either
        assert!(Page::new("claude", Some("../x")).listed(1).is_none());
        assert!(Page::new("claude", None).listed(1).is_none());
    }

    /// Item 213's reloads, with item 212's stand-in agent (`apps/desktop/scripts/standin-claude.sh`) started as Settings › Providers'
    /// path starts Claude Code and read by the app's own adapter: mid-ask, mid-turn, a turn that ends while no page listens, and a
    /// turn whose work a page took and never finished (item 219). Each page is a channel of its own; a reload is the core letting go of
    /// one (`detach_pages`) and the next taking the chat up (`adopt`). The agent is one process throughout, and nothing is ever
    /// written to it but the person's own messages and answers.
    #[cfg(unix)]
    #[test]
    fn a_chat_goes_on_through_reloads_mid_ask_mid_turn_and_as_turns_end() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-adopt-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let outbox = Arc::new(crate::session_core::outbox::Outbox::default());
        c.set_turn_end(Arc::new(crate::session_core::turn_end::TurnEnd::new(outbox.clone(), None)));
        // a page takes a turn's work and says it ran it, as `sessions.ts` does
        let work = || -> Vec<crate::session_core::outbox::Effect> {
            let got = outbox.take("main", "s41");
            outbox.done("main", &got.iter().map(|e| e.id.clone()).collect::<Vec<_>>());
            got
        };

        type Seen = Arc<Mutex<Vec<Event>>>;
        let channel = || -> (Seen, Box<dyn FnMut(ChatOut) + Send>) {
            let seen: Seen = Arc::default();
            let s2 = seen.clone();
            (seen, Box::new(move |o| if let ChatOut::Event(e) = o { s2.lock().unwrap().push(e) }))
        };
        let named = |seen: &Seen, name: &str| -> Vec<Event> { seen.lock().unwrap().iter().filter(|e| s(e, "event") == name).cloned().collect() };
        let (_starting, out) = channel();
        let id = c.start_recorded_mine("claude", &project, "s41", &mine, CHAT_RECORD, out).unwrap();
        assert!(c.list().is_empty(), "a chat its page listens to is not offered to take up");
        assert_eq!(c.phone_chats().len(), 1, "a phone's list still has it: a page's channel not let go does not hide the chat");
        c.detach_pages();
        assert_eq!(c.list(), [Listed { id, session: "s41".into(), agent: "claude".into(), exited: false }]);
        // what a phone's list is told of it from the core while no page is attached (item 222)
        let phone = c.phone_chats();
        assert_eq!(phone.iter().map(|p| (p.session.as_str(), p.working, p.open_asks.len())).collect::<Vec<_>>(), [("s41", false, 0)]);
        let (first, out) = channel();
        c.adopt(id, "s41", out).unwrap();
        let send = |text: &str, local: &str| c.input(id, Input::Send { text: text.into(), images: vec![], id: local.into() }).unwrap();
        let reload = |session: &str| -> Seen {
            c.detach_pages();
            outbox.page_gone("main");
            let (seen, out) = channel();
            c.adopt(id, session, out).unwrap();
            seen
        };

        // mid-ask: the ask is put to the new page once, as it was, and only the new page's answer moves the turn on
        send("write note.txt", "local-1");
        assert!(wait_for(|| named(&first, "approval.request").len() == 1, 10));
        let rid = s(&named(&first, "approval.request")[0], "request_id");
        let phone = c.phone_chats();
        assert_eq!(phone[0].open_asks.iter().map(|(r, _)| r.clone()).collect::<Vec<_>>(), vec![rid.clone()], "the ask the core holds open is the phone's to see");
        assert!(phone[0].working, "the turn that asked runs");
        assert!(c.adopt(id, "s42", |_| {}).is_err(), "only the page's own session takes its chat up");
        assert!(c.adopt(id, "s41", |_| {}).is_err(), "the first page still listens: nothing takes the chat from it");
        let second = reload("s41");
        assert!(c.adopt(id, "s41", |_| {}).is_err(), "a second adoption is refused, so the ask goes to one page only");
        let replayed = second.lock().unwrap().clone();
        assert_eq!(s(&replayed[0], "event"), "session.kept");
        assert_eq!(replayed[0]["local"], true);
        assert_eq!(s(replayed.last().unwrap(), "event"), "session.live");
        let asks = named(&second, "approval.request");
        assert_eq!(asks.len(), 1, "one card");
        assert_eq!(s(&asks[0], "request_id"), rid);
        assert_eq!(asks[0]["replay"], true);
        thread::sleep(Duration::from_millis(400));
        assert!(named(&second, "turn.end").is_empty(), "the adoption answered nothing: the turn still waits");
        assert!(!std::fs::read_to_string(&note).unwrap().contains(" answered "), "nothing reached the agent");
        let before = first.lock().unwrap().len();
        c.input(id, Input::Approve { request_id: rid.clone(), choice: "once".into() }).unwrap();
        assert!(wait_for(|| named(&second, "turn.end").len() == 1, 10), "{:?}", second.lock().unwrap());
        assert_eq!(first.lock().unwrap().len(), before, "the page that went hears nothing more");
        let end = named(&second, "turn.end")[0].clone();
        assert!(end.get("replay").is_none(), "heard live");
        assert_eq!(end["outbox"].as_array().map(Vec::len), Some(4), "{end:?}");
        assert_eq!(work().len(), 4);

        // a turn that ends while no page listens: its work waits in the outbox for the page that takes the chat up, once
        c.detach_pages();
        outbox.page_gone("main");
        send("please fill 30 now", "local-2");
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().contains(" filling 30 messages"), 10));
        // The note proves only that the stand-in began; the recorder must hold the turn's end before the page adopts, or a
        // slow reader would let the adoption run first and see the earlier turn alone.
        assert!(wait_for(|| c.held_ends(id) == 1, 10), "the detached turn's end was never recorded");
        let (third, out) = channel();
        c.adopt(id, "s41", out).unwrap();
        let ends = named(&third, "turn.end");
        assert_eq!(ends.len(), 2, "{ends:?}");
        assert!(ends.iter().all(|e| e["replay"] == true), "a replay is state only");
        assert!(named(&third, "approval.request").is_empty(), "an answered ask is never put again");
        let late = work();
        assert_eq!(late.len(), 4, "the work of the end no page heard, and only it");
        assert!(late.iter().all(|e| e.turn == ends[1]["chat_seq"].as_u64().unwrap()));
        // a turn whose work a page took and did not finish (the page went first): what only reads runs again on the next page
        send("please fill 5 now", "local-3");
        assert!(wait_for(|| named(&third, "turn.end").len() == 3, 10));
        assert_eq!(outbox.take("main", "s41").len(), 4, "taken, and never said done");
        let fourth = reload("s41");
        assert!(named(&fourth, "turn.end").iter().all(|e| e["replay"] == true));
        assert_eq!(work().len(), 4, "handed again to the page that loaded");
        let fifth = reload("s41");
        assert!(work().is_empty(), "worked once, then never again");

        // mid-turn: the turn goes on into the new page, every message once across the replay and what follows it
        send("please fill 400 now", "local-4");
        assert!(wait_for(|| named(&fifth, "message").len() > 36, 10));
        let sixth = reload("s41");
        assert!(wait_for(|| named(&sixth, "turn.end").len() == 4, 20), "{}", named(&sixth, "turn.end").len());
        let texts: Vec<String> = named(&sixth, "message").iter().map(|e| s(e, "text")).filter(|t| t.starts_with("filler ")).collect();
        assert_eq!(texts.len(), 30 + 5 + 400, "each message once");
        assert_eq!(texts.last().map(String::as_str), Some("filler 400"));

        // one process all along, which took each message once and each answer once
        let lines: Vec<String> = std::fs::read_to_string(&note).unwrap().lines().map(String::from).collect();
        assert_eq!(lines.iter().filter(|l| l.contains(" started in ")).count(), 1, "{lines:?}");
        assert_eq!(lines.iter().filter(|l| l.contains(" took message ")).count(), 4);
        assert_eq!(lines.iter().filter(|l| l.contains(" answered standin-ask-")).count(), 1);

        // a page that loads and keeps nothing stops it, as every page did before
        c.reset_keeping(&[]);
        assert!(c.list().is_empty());
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().contains(" input closed"), 10));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// An ask whose turn's output then passes the bound: the page that loads gets the chat without its history, and the ask, which
    /// it answers once.
    #[cfg(unix)]
    #[test]
    fn an_ask_held_past_the_bound_comes_back_and_is_answered_once() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-adopt-bound-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let seen: Arc<Mutex<Vec<Event>>> = Arc::default();
        let s2 = seen.clone();
        // a small bound, so the ask's own turn passes it
        let id = c.start_recorded_mine("claude", &project, "s9", &mine, 1_500, move |o| if let ChatOut::Event(e) = o { s2.lock().unwrap().push(e) }).unwrap();
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(wait_for(|| seen.lock().unwrap().iter().any(|e| s(e, "event") == "approval.request"), 10));
        let rid = seen.lock().unwrap().iter().find(|e| s(e, "event") == "approval.request").map(|e| s(e, "request_id")).unwrap();
        // the stand-in holds a message sent while its ask waits, and says so: enough lines to pass the small bound
        for i in 0..60 {
            c.input(id, Input::Send { text: format!("meanwhile {i}"), images: vec![], id: format!("local-m{i}") }).unwrap();
        }
        // the sends return before the stand-in has said enough to pass the bound: wait for the record to have let some go, or a
        // slow runner would adopt a whole record and see `history_missing: false`
        assert!(wait_for(|| c.history_dropped(id), 10), "the record never passed its bound");
        c.detach_pages();
        let back: Arc<Mutex<Vec<Event>>> = Arc::default();
        let b2 = back.clone();
        c.adopt(id, "s9", move |o| if let ChatOut::Event(e) = o { b2.lock().unwrap().push(e) }).unwrap();
        let got = back.lock().unwrap().clone();
        assert_eq!(got[0]["history_missing"], true, "Running without history: {got:?}");
        let asks: Vec<&Event> = got.iter().filter(|e| s(e, "event") == "approval.request").collect();
        assert_eq!(asks.len(), 1, "its open ask still shows: {got:?}");
        assert_eq!(s(asks[0], "request_id"), rid);
        c.input(id, Input::Approve { request_id: rid.clone(), choice: "once".into() }).unwrap();
        assert!(c.input(id, Input::Approve { request_id: rid, choice: "once".into() }).is_err(), "answered once");
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().lines().filter(|l| l.contains(" answered standin-ask-")).count() == 1, 10));
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 216: a real chat's ask is a record in the core before any page hears it. Across a reload mid-ask it is put to the new
    /// page once, and answered from the card, a paired phone and a second window at once it settles once: one answer reaches the
    /// agent and every other surface hears who decided. The same press sent again is given its receipt and sends nothing.
    #[cfg(unix)]
    #[test]
    fn an_ask_answered_from_three_surfaces_across_a_reload_settles_once_in_the_core() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        use crate::session_core::agent_asks::{Answer, Receipt};
        let base = std::env::temp_dir().join(format!("manut-core-asks-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = Arc::new(ChatSessions::default());
        let seen: Arc<Mutex<Vec<Event>>> = Arc::default();
        let s2 = seen.clone();
        let id = c.start_recorded_mine("claude", &project, "s16", &mine, CHAT_RECORD, move |o| if let ChatOut::Event(e) = o { s2.lock().unwrap().push(e) }).unwrap();
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(wait_for(|| seen.lock().unwrap().iter().any(|e| s(e, "event") == "approval.request"), 10));
        let rid = seen.lock().unwrap().iter().find(|e| s(e, "event") == "approval.request").map(|e| s(e, "request_id")).unwrap();
        assert_eq!(c.asks.open_ids(id), [rid.clone()], "a record before any answer");

        // a reload mid-ask: the new page is put the ask once
        c.detach_pages();
        let back: Arc<Mutex<Vec<Event>>> = Arc::default();
        let b2 = back.clone();
        c.adopt(id, "s16", move |o| if let ChatOut::Event(e) = o { b2.lock().unwrap().push(e) }).unwrap();
        assert_eq!(back.lock().unwrap().iter().filter(|e| s(e, "event") == "approval.request").count(), 1);

        let press = |cmd: &str, option: &str, by: &str| Answer { command_id: cmd.into(), request_id: rid.clone(), option: option.into(), answer: None, seen_revision: 1, ask_gen: None, by: by.into() };
        let surfaces = [press("card-1", "once", "local:owner"), press("phone-1", "deny", "phone:dev-7"), press("window-1", "once", "local:owner")];
        let handles: Vec<_> = surfaces.into_iter().map(|a| {
            let c = c.clone();
            thread::spawn(move || c.answer(id, &a).unwrap())
        }).collect();
        let receipts: Vec<Receipt> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(receipts.iter().filter(|r| **r == Receipt::Accepted).count(), 1, "{receipts:?}");
        assert!(receipts.iter().filter(|r| **r != Receipt::Accepted).all(|r| matches!(r, Receipt::Refused { code, decided_by: Some(_), .. } if code == "already_decided")), "{receipts:?}");
        // the press sent again: its receipt, and nothing more
        let again = c.answer(id, &press("card-1", "once", "local:owner")).unwrap();
        assert_eq!(again, receipts[0]);
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().lines().filter(|l| l.contains(" answered standin-ask-")).count() == 1, 10));
        thread::sleep(Duration::from_millis(300));
        assert_eq!(std::fs::read_to_string(&note).unwrap().lines().filter(|l| l.contains(" answered standin-ask-")).count(), 1, "one answer reached the agent");
        // and the page that loads next is put no card for it
        c.detach_pages();
        let after: Arc<Mutex<Vec<Event>>> = Arc::default();
        let a2 = after.clone();
        c.adopt(id, "s16", move |o| if let ChatOut::Event(e) = o { a2.lock().unwrap().push(e) }).unwrap();
        assert!(after.lock().unwrap().iter().filter(|e| s(e, "event") == "approval.request").all(|e| s(e, "request_id") != rid));
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 221c: a lane's own window answers through the one answer path, bound to the exact ask it showed. A press with no generation,
    /// one on an older generation, one after the window stopped showing the lane, and one for a session with no running chat decide
    /// nothing; the window's press is decided once however often it is sent, a card's press after it hears who decided, and one answer
    /// reaches the agent. A window's press counts as the person at this Mac's, whatever it says.
    #[cfg(unix)]
    #[test]
    fn a_lane_windows_answer_is_bound_to_its_ask_and_settles_once_in_the_core() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        use crate::session_core::agent_asks::{Answer, Receipt};
        use std::sync::atomic::{AtomicBool, Ordering};
        let base = std::env::temp_dir().join(format!("manut-lane-answer-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = Arc::new(ChatSessions::default());
        let seen: Arc<Mutex<Vec<Event>>> = Arc::default();
        let s2 = seen.clone();
        let id = c.start_recorded_mine("claude", &project, "s21", &mine, CHAT_RECORD, move |o| if let ChatOut::Event(e) = o { s2.lock().unwrap().push(e) }).unwrap();
        assert_eq!(c.lane_chat("s21"), Some(id));
        assert_eq!(c.lane_chat("s22"), None, "no chat of another row");
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(wait_for(|| seen.lock().unwrap().iter().any(|e| s(e, "event") == "approval.request"), 10));
        let ask = seen.lock().unwrap().iter().find(|e| s(e, "event") == "approval.request").cloned().unwrap();
        let rid = s(&ask, "request_id");
        let generation = ask["ask_gen"].as_u64().expect("stamped before any page hears it");
        let press = |cmd: &str, ask_gen: Option<u64>, by: &str| Answer { command_id: cmd.into(), request_id: rid.clone(), option: "once".into(), answer: None, seen_revision: 1, ask_gen, by: by.into() };
        let shown = AtomicBool::new(true);
        let shows = || shown.load(Ordering::SeqCst);
        let invalid = Receipt::Refused { code: "invalid".into(), decided_by: None, option: None };
        assert_eq!(c.lane_answer("s21", &press("w-0", None, "local:owner"), &shows).unwrap(), invalid, "no generation, no answer");
        assert_eq!(c.lane_answer("s21", &press("w-1", Some(generation + 1), "local:owner"), &shows).unwrap(), Receipt::Refused { code: "superseded".into(), decided_by: None, option: None });
        assert_eq!(c.lane_answer("s22", &press("w-2", Some(generation), "local:owner"), &shows).unwrap_err(), "no such session");
        shown.store(false, Ordering::SeqCst);
        assert_eq!(c.lane_answer("s21", &press("w-3", Some(generation), "local:owner"), &shows).unwrap(), Receipt::Refused { code: "not_shown".into(), decided_by: None, option: None });
        assert_eq!(c.asks.open_ids(id), [rid.clone()], "nothing refused above decided the ask");
        shown.store(true, Ordering::SeqCst);
        // the window's press, sent twice: one decision, and the same receipt for the second
        let first = c.lane_answer("s21", &press("w-4", Some(generation), "phone:forged"), &shows).unwrap();
        assert_eq!(first, Receipt::Accepted);
        assert_eq!(c.lane_answer("s21", &press("w-4", Some(generation), "phone:forged"), &shows).unwrap(), Receipt::Accepted);
        // the main window's card, late: refused, and told it was the person at this Mac who decided
        let late = c.answer(id, &press("card-1", Some(generation), "local:owner")).unwrap();
        assert_eq!(late, Receipt::Refused { code: "already_decided".into(), decided_by: Some("local:owner".into()), option: Some("once".into()) });
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().lines().filter(|l| l.contains(" answered standin-ask-")).count() == 1, 10));
        // CodeRabbit on #969: closing stdin is the boundary. The agent reads its input in order, so by the time it says its input
        // closed, any second answer sent before the close has been read and noted, and none can come after it.
        c.close(id);
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().lines().any(|l| l.ends_with("input closed")), 10), "the agent never saw its input close");
        let noted = std::fs::read_to_string(&note).unwrap();
        assert_eq!(noted.lines().filter(|l| l.contains(" answered standin-ask-")).count(), 1, "one answer reached the agent");
        assert_eq!(noted.lines().filter(|l| l.contains("an answer came when no ask waited")).count(), 0, "no second answer reached it: {noted}");
        assert_eq!(c.lane_chat("s21"), None, "a closed chat is no lane's to answer through");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// CodeRabbit on #1016 (rule 4): a lane window's grant is read again after the journal gate's wait, right before the answer
    /// reaches the agent. The window gives the lane back while another input is being sent; the decision stays made once, the press is
    /// undelivered as `not_shown`, and the agent hears nothing.
    #[cfg(unix)]
    #[test]
    fn a_lane_window_that_lost_its_lane_while_the_gate_waited_delivers_nothing() {
        use crate::agent_chat::tests::wait_for;
        use crate::session_core::agent_asks::{Answer, Receipt};
        use std::sync::atomic::{AtomicBool, Ordering};
        let base = std::env::temp_dir().join(format!("manut-lane-grant-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, _j, id) = journalled_standin(&dir, "s25");
        let note = || std::fs::read_to_string(dir.join("agent.note")).unwrap_or_default();
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(wait_for(|| !c.asks.open_asks(id).is_empty(), 10), "the agent never asked");
        let (rid, generation) = c.asks.open_asks(id).remove(0);
        let press = Answer { command_id: "w-1".into(), request_id: rid.clone(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: Some(generation), by: "local:owner".into() };
        let shown = AtomicBool::new(true);
        let shows = || shown.load(Ordering::SeqCst);
        let gate = c.journal_gate_of(id).expect("a journalled chat");
        // another input is being sent: the decision's journalling waits behind it
        let sending = gate.hold();
        let receipt = std::thread::scope(|scope| {
            let answering = scope.spawn(|| c.lane_answer("s25", &press, &shows).unwrap());
            // wait for the answer to be at the gate's wait itself, then take the lane away, then let the input settle
            assert!(wait_for(|| gate.waiting() == 1, 10), "the answer never reached the gate's wait");
            shown.store(false, Ordering::SeqCst);
            drop(sending);
            answering.join().unwrap()
        });
        assert_eq!(receipt, Receipt::Undelivered { why: "not_shown".into() });
        // the decision was made once, and the agent heard nothing of it
        assert!(c.asks.open_ids(id).is_empty(), "decided in the core");
        c.close(id);
        assert!(wait_for(|| note().lines().any(|l| l.contains("input closed")), 10), "the agent never saw its input close");
        assert_eq!(note().lines().filter(|l| l.contains(" answered standin-ask-")).count(), 0, "nothing reached the agent: {}", note());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 221i: the words main's page reads under a command are kept once per ask and generation, masked and bounded, only while the
    /// ask is open, and change nothing of what an answer does.
    #[cfg(unix)]
    #[test]
    fn the_pages_words_for_an_ask_are_journalled_once_masked_and_only_while_it_is_open() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::live::{SaysKept, SAYS_LINES, SAYS_LINE_UNITS};
        use crate::session_core::journal::READ_MAX;
        use crate::session_core::agent_asks::{Answer, Receipt};
        let base = std::env::temp_dir().join(format!("manut-ask-says-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, j, id) = journalled_standin(&dir, "s26");
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(wait_for(|| !c.asks.open_asks(id).is_empty(), 10), "the agent never asked");
        let (rid, generation) = c.asks.open_asks(id).remove(0);
        let lines = |ev: &str| j.read("s26", None, READ_MAX).unwrap().entries.into_iter().filter(|e| s(&e.event, "event") == ev).map(|e| e.event).collect::<Vec<Value>>();
        let key = "ghp_notreallyatokenbutlongenough0123456789";
        let says = vec![format!("Runs the build with {key}"), String::new(), "x".repeat(SAYS_LINE_UNITS + 50), "three".into(), "four".into(), "five".into()];
        assert_eq!(c.lane_says("s27", &rid, generation, &says), SaysKept::Gone, "no chat of another row");
        assert_eq!(c.lane_says("s26", &rid, generation + 1, &says), SaysKept::Gone, "not the ask of that generation");
        assert_eq!(c.lane_says("s26", &rid, generation, &[String::new()]), SaysKept::Empty);
        assert_eq!(c.lane_says("s26", &rid, generation, &says), SaysKept::Kept);
        assert_eq!(c.lane_says("s26", &rid, generation, &says), SaysKept::Already, "a second delivery keeps nothing more");
        let kept = lines("ask.says");
        assert_eq!(kept.len(), 1, "one line for the ask");
        assert_eq!(kept[0]["request_id"], json!(rid));
        assert_eq!(kept[0]["ask_gen"], json!(generation));
        let words = kept[0]["says"].as_array().unwrap();
        assert!(words.len() <= SAYS_LINES && words.len() == 4, "the empty line is dropped and the rest cut at the limit: {words:?}");
        assert!(!kept[0].to_string().contains(key), "the key is not in what the core keeps: {}", kept[0]);
        assert!(words[1].as_str().unwrap().encode_utf16().count() <= SAYS_LINE_UNITS, "a long line is cut");
        // words change nothing of an answer: it is decided and delivered once as before, and a settled ask keeps no more words
        let press = Answer { command_id: "w-1".into(), request_id: rid.clone(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: Some(generation), by: "local:owner".into() };
        assert_eq!(c.lane_answer("s26", &press, &|| true).unwrap(), Receipt::Accepted);
        assert_eq!(c.lane_says("s26", &rid, generation, &says), SaysKept::Gone, "a settled ask keeps none");
        assert_eq!(lines("ask.says").len(), 1);
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn seq_of(e: &Event) -> u64 {
        e["chat_seq"].as_u64().unwrap()
    }

    #[test]
    fn a_turn_ends_notice_is_given_once_whether_a_page_took_it_live_or_after_a_reload() {
        let (p, seen, mut sink) = page(CHAT_RECORD);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(line("looking"));
        sink(line("all done"));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        let live = events(&seen.lock().unwrap());
        assert!(live.iter().filter(|e| s(e, "event") == "message").all(|e| e.get("chat_seq").is_some()), "the page knows the core holds the note");
        let end = seq_of(live.iter().find(|e| s(e, "event") == "turn.end").unwrap());
        // the live page takes it; the page that loads next is not offered it, and asking again gets nothing
        assert_eq!(p.take_notice(end), Some(Notice { outcome: "done".into(), error: String::new(), text: "all done".into() }));
        assert_eq!(p.take_notice(end), None);
        let back = events(&adopt(&p, &[]));
        assert!(back.iter().filter(|e| s(e, "event") == "turn.end").all(|e| e.get("notice").is_none()), "{back:?}");

        // a turn that ends while no page listens: the adopting page is offered its notice, and only the first take gets it
        p.detach();
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(line("trying"));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "error", "error": "API Error: 529 overloaded"}))));
        let first = events(&adopt(&p, &[]));
        let ends: Vec<&Event> = first.iter().filter(|e| s(e, "event") == "turn.end").collect();
        assert_eq!(ends.iter().filter(|e| e["notice"] == true).count(), 1, "{ends:?}");
        let late = seq_of(ends.last().unwrap());
        assert_eq!(p.take_notice(late), Some(Notice { outcome: "error".into(), error: "API Error: 529 overloaded".into(), text: "trying".into() }));
        // the page reloads again: offered no notice, and the end comes back as state only, since its work (if any) waits in the
        // outbox rather than riding on the replay (item 219)
        let second = events(&adopt(&p, &[]));
        let again: Vec<&Event> = second.iter().filter(|e| s(e, "event") == "turn.end").collect();
        assert!(again.last().unwrap().get("unhandled").is_none());
        assert!(again.iter().all(|e| e.get("notice").is_none()), "{again:?}");
        assert_eq!(p.take_notice(late), None);
    }

    /// A page takes every effect of the chat the outbox still holds and says it finished those of turn `n` only, as `sessions.ts`
    /// does once it has worked that end (item 219). The others stay held, so the outbox still holds their turns. A page before it
    /// is let go first, so what an earlier call took is handed over again.
    fn work_turn(outbox: &crate::session_core::outbox::Outbox, n: u64) {
        outbox.page_gone("main");
        let ids: Vec<String> = outbox.take("main", "s7").into_iter().filter(|e| e.turn == n).map(|e| e.id).collect();
        assert!(!ids.is_empty(), "turn {n} raised no work");
        outbox.done("main", &ids);
    }

    #[test]
    fn past_the_bound_a_notice_no_page_took_is_still_offered_after_its_end_was_worked() {
        // a bound this small drops the record at once, so the replay is the kept turn ends alone
        let (p, _seen, mut sink, outbox, _kept) = worked(1);
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(line("finished"));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        let first = events(&adopt(&p, &[]));
        let end = seq_of(first.iter().find(|e| s(e, "event") == "turn.end").unwrap());
        // the page worked the end but reloaded before it took the notice
        work_turn(&outbox, end);
        let back = events(&adopt(&p, &[]));
        let ends: Vec<&Event> = back.iter().filter(|e| s(e, "event") == "turn.end").collect();
        assert_eq!(ends.len(), 1, "{back:?}");
        assert_eq!(ends[0]["notice"], true);
        assert!(ends[0].get("unhandled").is_none(), "the end's own work is not repeated");
        assert!(p.take_notice(end).is_some());
        assert!(events(&adopt(&p, &[])).iter().all(|e| s(e, "event") != "turn.end"), "taken and worked, so the end is let go");
    }

    #[test]
    fn past_the_bound_taking_one_notice_keeps_another_worked_end_whose_notice_waits() {
        let (p, _seen, mut sink, outbox, _kept) = worked(1);
        for said in ["first", "second"] {
            sink(ChatOut::Event(ev("turn.start", json!({}))));
            sink(line(said));
            sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        }
        let all = events(&adopt(&p, &[]));
        let ends: Vec<u64> = all.iter().filter(|e| s(e, "event") == "turn.end").map(seq_of).collect();
        assert_eq!(ends.len(), 2, "{all:?}");
        // the first end is worked and its notice taken; the second is worked and its notice still waits
        work_turn(&outbox, ends[1]);
        work_turn(&outbox, ends[0]);
        assert!(p.take_notice(ends[0]).is_some());
        let back = events(&adopt(&p, &[]));
        let left: Vec<&Event> = back.iter().filter(|e| s(e, "event") == "turn.end").collect();
        assert_eq!(left.len(), 1, "{back:?}");
        assert_eq!(seq_of(left[0]), ends[1]);
        assert_eq!(left[0]["notice"], true);
    }

    #[test]
    fn past_the_bound_newer_ends_whose_work_waits_do_not_evict_a_worked_end_whose_notice_waits() {
        let (p, _seen, mut sink, outbox, _kept) = worked(1);
        let mut end = |said: &str| {
            sink(ChatOut::Event(ev("turn.start", json!({}))));
            sink(line(said));
            sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done"}))));
        };
        end("a");
        end("b");
        let first = events(&adopt(&p, &[]));
        let ends: Vec<u64> = first.iter().filter(|e| s(e, "event") == "turn.end").map(seq_of).collect();
        // the page worked A and took B's notice without working B, then went; seven more turns end meanwhile
        work_turn(&outbox, ends[0]);
        assert!(p.take_notice(ends[1]).is_some());
        p.detach();
        outbox.page_gone("main");
        for _ in 0..HELD_ENDS - 1 {
            end("more");
        }
        let back = events(&adopt(&p, &[]));
        let offered: Vec<u64> = back.iter().filter(|e| s(e, "event") == "turn.end" && e["notice"] == true).map(seq_of).collect();
        assert!(offered.contains(&ends[0]), "A's notice was lost: {back:?}");
    }

    #[test]
    fn a_turn_with_nothing_said_has_an_empty_notice_and_only_the_newest_notices_wait() {
        let (p, seen, mut sink) = page(CHAT_RECORD);
        p.detach();
        for _ in 0..NOTICES + 2 {
            sink(ChatOut::Event(ev("turn.start", json!({}))));
            sink(ChatOut::Event(ev("turn.end", json!({"outcome": "interrupted"}))));
        }
        assert!(seen.lock().unwrap().is_empty());
        let back = events(&adopt(&p, &[]));
        let offered: Vec<u64> = back.iter().filter(|e| s(e, "event") == "turn.end" && e["notice"] == true).map(seq_of).collect();
        assert_eq!(offered.len(), NOTICES);
        assert_eq!(p.take_notice(offered[0]), Some(Notice { outcome: "interrupted".into(), error: String::new(), text: String::new() }));
        assert_eq!(serde_json::to_value(Notice { outcome: "done".into(), error: String::new(), text: String::new() }).unwrap(), json!({"outcome": "done"}));
    }

    #[test]
    fn a_long_last_message_is_cut_at_a_characters_edge() {
        let thai = "สวัสดี".repeat(400);
        let cut = clip(&thai, NOTICE_TEXT);
        assert!(cut.len() <= NOTICE_TEXT && thai.starts_with(&cut) && !cut.is_empty());
        assert_eq!(clip("short", NOTICE_TEXT), "short");
    }

    #[cfg(unix)]
    #[test]
    fn keep_awake_and_the_notice_follow_a_real_chat_with_no_page_open() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-core-turns-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let edges: Arc<Mutex<Vec<bool>>> = Arc::default();
        let e2 = edges.clone();
        c.on_busy(move |b| e2.lock().unwrap().push(b));
        let seen: Arc<Mutex<Vec<Event>>> = Arc::default();
        let s2 = seen.clone();
        let id = c.start_recorded_mine("claude", &project, "s52", &mine, CHAT_RECORD, move |o| if let ChatOut::Event(e) = o { s2.lock().unwrap().push(e) }).unwrap();
        let send = |text: &str, local: &str| c.input(id, Input::Send { text: text.into(), images: vec![], id: local.into() }).unwrap();

        // a turn the page watches: awake from its start to its end, and its notice taken once
        send("fill 3", "local-1");
        assert!(wait_for(|| *edges.lock().unwrap() == [true, false] && seen.lock().unwrap().iter().any(|e| s(e, "event") == "turn.end"), 10), "{:?}", edges.lock().unwrap());
        let end = seen.lock().unwrap().iter().find(|e| s(e, "event") == "turn.end").map(seq_of).unwrap();
        let taken = c.notice(id, end).unwrap().expect("the live page's notice");
        assert_eq!(taken.outcome, "done");
        assert!(!taken.text.is_empty());
        assert_eq!(c.notice(id, end).unwrap(), None);

        // a turn that starts and ends while no page is open: the Mac is kept awake for it all the same
        c.detach_pages();
        send("fill 2", "local-2");
        // the busy edge can come before the recorder has stored the end, so wait for the end too, or the adopt may find no notice
        assert!(wait_for(|| edges.lock().unwrap().len() == 4 && c.waiting_notices(id) == 1, 10), "{:?}", edges.lock().unwrap());
        assert_eq!(*edges.lock().unwrap(), [true, false, true, false]);
        assert_eq!(c.turns.busy(), 0);
        let back: Arc<Mutex<Vec<Event>>> = Arc::default();
        let b2 = back.clone();
        c.adopt(id, "s52", move |o| if let ChatOut::Event(e) = o { b2.lock().unwrap().push(e) }).unwrap();
        let offered: Vec<u64> = back.lock().unwrap().iter().filter(|e| s(e, "event") == "turn.end" && e["notice"] == true).map(seq_of).collect();
        assert_eq!(offered.len(), 1, "only the turn no page took the notice of");
        assert!(c.notice(id, offered[0]).unwrap().is_some());
        assert_eq!(c.notice(id, offered[0]).unwrap(), None, "it fires once");
        c.close(id);
        assert!(c.notice(id, offered[0]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 221j: the running turn's words are kept beside the journal, masked, and the journal still holds no piece of them; once the
    /// message holds them, the turn ends or the chat closes, nothing is kept. A read twice gives the same words.
    #[test]
    fn a_running_turns_words_are_kept_beside_the_journal_and_never_in_it() {
        use crate::session_core::journal::{Journal, READ_MAX, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let p = Page::new("claude", Some("s31")).with_journal(Some(j.clone()));
        let mut sink = p.recorder(|_| {});
        let gate = p.journal_gate();
        sink(ChatOut::Event(ev("turn.start", json!({"turn": 1, "turn_id": "ct-00000000000000aa-1"}))));
        let key = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl";
        sink(ChatOut::Event(ev("delta", json!({"text": format!("Working on it, key {}", &key[..18])}))));
        sink(ChatOut::Event(ev("delta", json!({"text": format!("{}\nnext", &key[18..])}))));
        let read = gate.streamed().expect("the words");
        assert_eq!((read.turn_id.as_str(), read.after), ("ct-00000000000000aa-1", 0));
        assert!(read.text.starts_with("Working on it") && !read.text.contains(&key[..18]) && !read.text.contains(&key[18..]), "masked across the pieces: {}", read.text);
        assert_eq!(gate.streamed(), Some(read), "a second read gives the same words");
        // held behind a send, the words are still kept as the agent sends them
        let holding = gate.hold();
        sink(ChatOut::Event(ev("delta", json!({"text": " more"}))));
        assert!(gate.streamed().unwrap().text.ends_with("next more"));
        holding.taken(json!({"event": "user.message", "text": "hi", "id": "local-1"}));
        sink(line("Working on it.\nnext more"));
        assert_eq!(gate.streamed(), None, "the message holds them now");
        sink(ChatOut::Event(ev("delta", json!({"text": "tail"}))));
        assert_eq!(gate.streamed().map(|r| r.after), Some(1));
        sink(ChatOut::Event(ev("turn.end", json!({"outcome": "done", "turn": 1}))));
        assert_eq!(gate.streamed(), None, "the turn's end");
        let kinds: Vec<String> = j.read("s31", None, READ_MAX).unwrap().entries.iter().map(|e| s(&e.event, "event")).collect();
        assert!(!kinds.iter().any(|k| k == "delta"), "never journalled: {kinds:?}");
        // a closed chat keeps nothing, and hears nothing more
        sink(ChatOut::Event(ev("turn.start", json!({"turn": 2, "turn_id": "ct-00000000000000aa-2"}))));
        sink(ChatOut::Event(ev("delta", json!({"text": "words"}))));
        assert!(gate.streamed().is_some());
        p.stop_journal();
        assert_eq!(gate.streamed(), None, "the chat's close");
        sink(ChatOut::Event(ev("delta", json!({"text": "late"}))));
        assert_eq!(gate.streamed(), None);
    }

    /// Item 221j through the chats: a lane's window reads its row's chat's words (`ChatSessions::streamed`), only that row's, and none
    /// once the chat is closed.
    #[cfg(unix)]
    #[test]
    fn the_chats_give_a_rows_running_words_until_the_chat_closes() {
        let base = std::env::temp_dir().join(format!("manut-stream-close-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, _j, id) = journalled_standin(&dir, "s32");
        let gate = c.journal_gate_of(id).expect("a journalled chat");
        assert_eq!(c.streamed("s32"), None);
        gate.keep(json!({"event": "turn.start", "turn": 1, "turn_id": "ct-00000000000000bb-1"}));
        gate.keep(json!({"event": "delta", "text": "Reading the files"}));
        assert_eq!(c.streamed("s32").map(|r| r.text), Some("Reading the files".into()));
        assert_eq!(c.streamed("s33"), None, "another row's words are not this one's");
        c.close(id);
        assert_eq!(c.streamed("s32"), None, "closed");
        assert_eq!(gate.streamed(), None, "and its gate keeps nothing");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Item 221k: a reconnect replays a kept lane's whole history into the same gate (item 267). The gate hears only what the lane did
    /// while the connection was down: a window reading the running turn's words while the replay runs never sees them taken back, the
    /// words go on whole afterwards, and the journal keeps each event once, the missed ones included.
    #[test]
    fn a_kept_lanes_reconnect_mid_turn_is_heard_once_by_the_stream_and_the_journal() {
        use crate::session_core::journal::{Journal, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let (p, mut sink) = kept_page("s41", &j);
        let gate = p.journal_gate();
        let (one, two) = (crate::session_core::turns::lane_row_id(KEPT, 1), crate::session_core::turns::lane_row_id(KEPT, 2));
        let script = [
            ("turn.start", json!({"turn_id": one})),
            ("message", json!({"id": "a1", "text": "one"})),
            ("turn.end", json!({"outcome": "done", "turn_id": one})),
            ("turn.start", json!({"turn_id": two})),
            ("delta", json!({"text": "Hello "})),
            // the connection is cut here, and the lane says these while no page hears it
            ("message", json!({"id": "a2", "text": "Hello"})),
            ("delta", json!({"text": "wor"})),
        ];
        let cut = 5;
        for (i, e) in script.iter().take(cut).enumerate() {
            sink(kept_event(KEPT, i + 1, false, e));
        }
        let before = gate.streamed().expect("the words");
        assert_eq!((before.turn_id.as_str(), before.text.as_str()), (two.as_str(), "Hello "));
        sink(ChatOut::Event(ev("session.kept", json!({"history_missing": false, "idle": false, "adopted": true}))));
        for (i, e) in script.iter().enumerate() {
            sink(kept_event(KEPT, i + 1, true, e));
            if i < cut {
                assert_eq!(gate.streamed().as_ref(), Some(&before), "replaying event {} takes back no word", i + 1);
            }
        }
        sink(ChatOut::Event(ev("session.live", json!({}))));
        sink(kept_event(KEPT, script.len() + 1, false, &("delta", json!({"text": "ld"}))));
        let after = gate.streamed().expect("the words");
        assert_eq!((after.turn_id.as_str(), after.after, after.text.as_str()), (two.as_str(), 1, "world"));
        assert_eq!(
            kept_steps(&j, "s41"),
            [step("turn.start", KEPT, 1), step("message", KEPT, 2), step("turn.end", KEPT, 3), step("turn.start", KEPT, 4), step("message", KEPT, 6)]
        );
    }

    /// Item 221k: a reloaded page's attach (or a restarted app's) replays a kept lane into a new gate, which hears it whole, so the
    /// running turn's words are back before any window reads the gate; and the journal keeps only what the lane did while no page held
    /// it, never a second copy of what the page before kept.
    #[test]
    fn a_new_gates_first_replay_restores_the_running_words_and_journals_only_what_was_missed() {
        use crate::session_core::journal::{Journal, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let (one, two) = (crate::session_core::turns::lane_row_id(KEPT, 1), crate::session_core::turns::lane_row_id(KEPT, 2));
        let script = [
            ("turn.start", json!({"turn_id": one})),
            ("message", json!({"id": "a1", "text": "one"})),
            // the page reloads here: the lane is let go of (`close_remotes(true)`) and goes on alone
            ("turn.end", json!({"outcome": "done", "turn_id": one})),
            ("turn.start", json!({"turn_id": two})),
            ("delta", json!({"text": "Hel"})),
        ];
        let (_before, mut sink) = kept_page("s42", &j);
        for (i, e) in script.iter().take(2).enumerate() {
            sink(kept_event(KEPT, i + 1, false, e));
        }
        let (again, mut sink) = kept_page("s42", &j);
        replay_into(&mut sink, KEPT, &script);
        let read = again.journal_gate().streamed().expect("the running turn's words");
        assert_eq!((read.turn_id.as_str(), read.after, read.text.as_str()), (two.as_str(), 0, "Hel"));
        sink(kept_event(KEPT, script.len() + 1, false, &("delta", json!({"text": "lo"}))));
        assert_eq!(again.journal_gate().streamed().map(|r| r.text), Some("Hello".into()));
        assert_eq!(kept_steps(&j, "s42"), [step("turn.start", KEPT, 1), step("message", KEPT, 2), step("turn.end", KEPT, 3), step("turn.start", KEPT, 4)]);
    }

    /// Item 221k (CodeRabbit on #1073): a question answered in the running turn, which a reloaded page's replay leaves out as a card
    /// (`State::replay` marks it [`STREAM_ONLY`]), still counts for the new gate's stream where it was, as it counted live, so the stream
    /// holds only the words after it and a window draws the ones before it once, in the question. No page hears it, the journal keeps
    /// nothing more, and a reconnect's replay of it into the same gate counts nothing twice.
    #[test]
    fn a_question_the_replay_left_out_counts_for_the_stream_alone() {
        use crate::session_core::journal::{Journal, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let one = crate::session_core::turns::lane_row_id(KEPT, 1);
        let lived = [
            ("turn.start", json!({"turn_id": one})),
            ("delta", json!({"text": "Let me ask. "})),
            ("clarify.request", json!({"request_id": "q1", "question": "Which greeting?"})),
            ("delta", json!({"text": "Going with hi."})),
        ];
        let (before, mut sink) = kept_page("s45", &j);
        for (i, e) in lived.iter().enumerate() {
            sink(kept_event(KEPT, i + 1, false, e));
        }
        let live = before.journal_gate().streamed().expect("the words");
        assert_eq!((live.after, live.text.as_str()), (1, "Going with hi."));
        // the page reloads after the person answered: the replay leaves the question out as a card, marked for the stream alone
        let mut replayed = lived.clone();
        replayed[2].1[STREAM_ONLY] = json!(true);
        let shown = Arc::new(Mutex::new(Vec::<Value>::new()));
        let again = Page::new("claude", Some("s45")).with_journal(Some(j.clone()));
        let heard = shown.clone();
        let mut sink = again.recorder(move |o| {
            if let ChatOut::Event(e) = o {
                heard.lock().unwrap().push(e);
            }
        });
        again.pass_through();
        replay_into(&mut sink, KEPT, &replayed);
        let read = again.journal_gate().streamed().expect("the running turn's words");
        assert_eq!((read.turn_id.as_str(), read.after, read.text.as_str()), (one.as_str(), live.after, live.text.as_str()));
        assert!(!shown.lock().unwrap().iter().any(|e| s(e, "event") == "clarify.request"), "no card comes back of an answered question");
        assert_eq!(kept_steps(&j, "s45"), [step("turn.start", KEPT, 1), step("clarify.request", KEPT, 3)]);
        // a reconnect replays it all into the same gate again: the question counts nothing twice
        replay_into(&mut sink, KEPT, &replayed);
        assert_eq!(again.journal_gate().streamed().map(|r| (r.after, r.text)), Some((live.after, live.text.clone())));
    }

    /// Item 221k: two kept lanes at once, each with its own gate and session, and the same ordinals: one's replay, interleaved with the
    /// other's live events, changes nothing of the other's words or journal.
    #[test]
    fn two_kept_lanes_at_once_keep_their_own_words_and_journals() {
        use crate::session_core::journal::{Journal, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let (a, b) = ("lane-s43-00000000000000aa", "lane-s44-00000000000000bb");
        let (pa, mut sa) = kept_page("s43", &j);
        let (pb, mut sb) = kept_page("s44", &j);
        let lane = |process: &str, word: &str| [("turn.start", json!({"turn_id": crate::session_core::turns::lane_row_id(process, 1)})), ("delta", json!({"text": word}))];
        let (script_a, script_b) = (lane(a, "alpha "), lane(b, "beta "));
        sa(kept_event(a, 1, false, &script_a[0]));
        sb(kept_event(b, 1, false, &script_b[0]));
        sa(kept_event(a, 2, false, &script_a[1]));
        // b's connection was cut before its first words: its reconnect replays both, while a goes on live between them
        sb(kept_event(b, 1, true, &script_b[0]));
        sa(kept_event(a, 3, false, &("delta", json!({"text": "goes on"}))));
        sb(kept_event(b, 2, true, &script_b[1]));
        sb(kept_event(b, 3, false, &("delta", json!({"text": "too"}))));
        let (wa, wb) = (pa.journal_gate().streamed().unwrap(), pb.journal_gate().streamed().unwrap());
        assert_eq!((wa.turn_id, wa.text), (crate::session_core::turns::lane_row_id(a, 1), "alpha goes on".to_string()));
        assert_eq!((wb.turn_id, wb.text), (crate::session_core::turns::lane_row_id(b, 1), "beta too".to_string()));
        assert_eq!(kept_steps(&j, "s43"), [step("turn.start", a, 1)]);
        assert_eq!(kept_steps(&j, "s44"), [step("turn.start", b, 1)]);
    }

    /// Item 221k with item 221j's limit: a kept lane's running turn restored by a new gate's first replay keeps at most `STREAM_MAX`
    /// bytes of words, and one byte more cuts the oldest line and says so.
    #[test]
    fn a_kept_lanes_restored_words_keep_their_limit() {
        use crate::agent_chat::stream::STREAM_MAX;
        use crate::session_core::journal::{Journal, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let id = crate::session_core::turns::lane_row_id(KEPT, 1);
        // lines of 64 bytes, plain words the masker leaves as they are, STREAM_MAX bytes in all
        let mut script = vec![("turn.start", json!({"turn_id": id}))];
        script.extend((0..STREAM_MAX / 64).map(|i| ("delta", json!({"text": format!("{:<63}\n", format!("plain words of line {i}"))}))));
        let (p, mut sink) = kept_page("s45", &j);
        replay_into(&mut sink, KEPT, &script);
        let whole = p.journal_gate().streamed().unwrap();
        assert_eq!((whole.turn_id.as_str(), whole.text.len(), whole.cut), (id.as_str(), STREAM_MAX, false));
        sink(kept_event(KEPT, script.len() + 1, false, &("delta", json!({"text": "y"}))));
        let over = p.journal_gate().streamed().unwrap();
        assert!(over.cut && over.text.len() <= STREAM_MAX && over.text.ends_with("y"), "{} bytes, cut {}", over.text.len(), over.cut);
        assert!(over.text.starts_with("plain words of line 1 "), "the oldest whole line went: {:?}", &over.text[..40]);
    }

    /// Item 217: every event of a SESSIONS chat goes into the journal, adopted or not, its exit included, and a chat with no
    /// SESSIONS id keeps nothing there.
    #[test]
    fn the_journal_keeps_every_event_of_a_sessions_chat_even_one_that_cannot_be_adopted() {
        use crate::session_core::journal::{Journal, READ_MAX, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let p = Page::new("claude", Some("s7")).with_journal(Some(j.clone()));
        let mut sink = p.recorder(|_| {});
        p.pass_through();
        sink(ChatOut::Event(ev("turn.start", json!({}))));
        sink(ChatOut::Event(ev("delta", json!({"text": "o"}))));
        sink(line("ok"));
        sink(ChatOut::Exit(Some(0), "done".into()));
        let kinds: Vec<String> = j.read("s7", None, READ_MAX).unwrap().entries.iter().map(|e| s(&e.event, "event")).collect();
        assert_eq!(kinds, ["turn.start", "message", "exit"], "a delta is not kept");
        // a replayed event of a reattached chat is not kept a second time, a live one after it is
        let mut replayed = ev("message", json!({"text": "old"}));
        replayed["replay"] = json!(true);
        sink(ChatOut::Event(replayed));
        assert_eq!(j.read("s7", None, READ_MAX).unwrap().entries.len(), 3);
        // a chat that was closed leaves nothing more in the journal, even if its exit arrives late
        p.stop_journal();
        sink(ChatOut::Exit(Some(0), "late".into()));
        assert_eq!(j.read("s7", None, READ_MAX).unwrap().entries.len(), 3);
        let nameless = Page::new("claude", None).with_journal(Some(j.clone()));
        let mut sink = nameless.recorder(|_| {});
        sink(line("nowhere"));
        assert_eq!(j.hello("main").cursor, 3);
    }

    /// Item 217 with item 212's stand-in agent: what the person sends joins the journal once the chat took it, before the agent's
    /// answer, so a page that reads the journal draws both sides of the chat.
    #[cfg(unix)]
    #[test]
    fn the_journal_holds_what_the_person_sent_and_what_the_agent_answered() {
        use crate::agent_chat::tests::wait_for;
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        use crate::session_core::journal::{Journal, READ_MAX};
        let base = std::env::temp_dir().join(format!("manut-journal-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let j = Arc::new(Journal::open(dir.join("journal")));
        c.set_journal(j.clone());
        let id = c.start_recorded_mine("claude", &dir.join("project"), "s12", &mine, CHAT_RECORD, |_| {}).unwrap();
        c.input(id, Input::Send { text: "please fill 2 now".into(), images: vec![], id: "local-1".into() }).unwrap();
        let read = || j.read("s12", None, READ_MAX).unwrap().entries;
        assert!(wait_for(|| read().iter().any(|e| s(&e.event, "event") == "turn.end"), 10), "{:?}", read());
        let entries = read();
        let user: Vec<&Value> = entries.iter().map(|e| &e.event).filter(|e| s(e, "event") == "user.message").collect();
        assert_eq!(user.len(), 1);
        assert_eq!(s(user[0], "text"), "please fill 2 now");
        assert_eq!(s(user[0], "id"), "local-1");
        let at = |kind: &str| entries.iter().position(|e| s(&e.event, "event") == kind).unwrap();
        assert!(at("user.message") < at("turn.end"));
        assert!(entries.windows(2).all(|w| w[0].seq + 1 == w[1].seq && w[0].cursor < w[1].cursor));
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The stand-in chat of the tests below, journalled as `s<n>` in `dir`'s journal.
    #[cfg(unix)]
    fn journalled_standin(dir: &Path, session: &str) -> (crate::agent_chat::ChatSessions, Arc<crate::session_core::journal::Journal>, u32) {
        use crate::providers::{Stored, Var};
        std::fs::create_dir_all(dir.join("tmp")).unwrap();
        std::fs::create_dir_all(dir.join("project")).unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = crate::agent_chat::ChatSessions::default();
        let j = Arc::new(crate::session_core::journal::Journal::open(dir.join("journal")));
        c.set_journal(j.clone());
        let id = c.start_recorded_mine("claude", &dir.join("project"), session, &mine, CHAT_RECORD, |_| {}).unwrap();
        (c, j, id)
    }

    /// CodeRabbit on #419: the agent can answer before the sending thread journals the person's message. Here the sender pauses
    /// until the agent's whole turn is in the chat's record; the journal still has the message first.
    #[cfg(unix)]
    #[test]
    fn the_person_s_message_is_journalled_before_an_answer_that_came_while_it_was_being_sent() {
        use crate::agent_chat::tests::wait_for;
        use crate::session_core::journal::READ_MAX;
        let base = std::env::temp_dir().join(format!("manut-journal-order-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, j, id) = journalled_standin(&dir, "s14");
        *c.after_input.lock().unwrap() = Some(Box::new(move |c| assert!(wait_for(|| c.waiting_notices(id) == 1, 10), "the agent never answered")));
        c.input(id, Input::Send { text: "please fill 2 now".into(), images: vec![], id: "local-1".into() }).unwrap();
        let entries = j.read("s14", None, READ_MAX).unwrap().entries;
        let kinds: Vec<String> = entries.iter().map(|e| s(&e.event, "event")).collect();
        let at = |kind: &str| kinds.iter().position(|k| k == kind).unwrap_or_else(|| panic!("no {kind}: {kinds:?}"));
        assert!(at("user.message") < at("message"), "{kinds:?}");
        assert!(at("user.message") < at("turn.end"), "{kinds:?}");
        assert!(entries.windows(2).all(|w| w[0].seq + 1 == w[1].seq && w[0].cursor < w[1].cursor));
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// CodeRabbit on #419: a send that pauses after the chat took it, while the chat is closed and its row's journal pruned,
    /// must not make the pruned file again.
    #[cfg(unix)]
    #[test]
    fn a_send_paused_across_a_close_and_a_prune_does_not_make_the_journal_again() {
        let base = std::env::temp_dir().join(format!("manut-journal-pruned-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, j, id) = journalled_standin(&dir, "s15");
        let file = dir.join("journal/s15.jsonl");
        let j2 = j.clone();
        *c.after_input.lock().unwrap() = Some(Box::new(move |c| {
            c.close(id);
            j2.prune(&[]).unwrap();
        }));
        c.input(id, Input::Send { text: "please fill 2 now".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(!file.exists(), "the closed row's journal was made again");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_the_agent_says_while_an_input_is_sent_follows_it_and_a_refused_input_leaves_no_message() {
        use crate::session_core::journal::{Journal, READ_MAX, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let p = Page::new("claude", Some("s8")).with_journal(Some(j.clone()));
        let mut sink = p.recorder(|_| {});
        let texts = || j.read("s8", None, READ_MAX).unwrap().entries.iter().map(|e| format!("{}:{}", s(&e.event, "event"), s(&e.event, "text"))).collect::<Vec<_>>();
        // refused: what came meanwhile is kept, in order, and no message of the person's
        let held = p.journal_gate().hold();
        sink(line("one"));
        assert!(texts().is_empty(), "held back behind the input");
        drop(held);
        assert_eq!(texts(), ["message:one"]);
        // taken: the person's message, then what came meanwhile
        let held = p.journal_gate().hold();
        sink(line("two"));
        held.taken(json!({"event": "user.message", "id": "local-1", "text": "hi"}));
        assert_eq!(texts(), ["message:one", "user.message:hi", "message:two"]);
        // a second input waits for the first, and a closed chat journals nothing, held back or not
        let held = p.journal_gate().hold();
        let gate = p.journal_gate();
        let second = std::thread::spawn(move || gate.hold().taken(json!({"event": "user.message", "id": "local-3", "text": "later"})));
        thread::sleep(Duration::from_millis(100));
        held.taken(json!({"event": "user.message", "id": "local-2", "text": "first"}));
        second.join().unwrap();
        assert_eq!(texts()[3..], ["user.message:first", "user.message:later"]);
        let held = p.journal_gate().hold();
        sink(line("after close"));
        p.stop_journal();
        held.taken(json!({"event": "user.message", "id": "local-4", "text": "gone"}));
        assert_eq!(texts().len(), 5);
    }

    /// CodeRabbit on #419: a chat closed between its spawn and its journal route being registered leaves no route open.
    #[cfg(unix)]
    #[test]
    fn a_chat_closed_while_it_starts_keeps_no_journal_route() {
        let base = std::env::temp_dir().join(format!("manut-journal-start-close-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, _j, id) = {
            // the chat is started by hand here so the close can land inside the start
            use crate::providers::{Stored, Var};
            std::fs::create_dir_all(dir.join("tmp")).unwrap();
            std::fs::create_dir_all(dir.join("project")).unwrap();
            let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
            let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
            let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
            let c = crate::agent_chat::ChatSessions::default();
            let j = Arc::new(crate::session_core::journal::Journal::open(dir.join("journal")));
            c.set_journal(j.clone());
            *c.in_start.lock().unwrap() = Some(Box::new(|c| c.close_all()));
            let id = c.start_recorded_mine("claude", &dir.join("project"), "s15", &mine, CHAT_RECORD, |_| {}).unwrap();
            (c, j, id)
        };
        assert_eq!(c.journal_routes(), 0, "chat {id} was closed, so its route is not left open");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// CodeRabbit on #419: a DeepSeek Harness chat is held in `dsh`, not `live`, and still keeps its journal route until closed.
    #[cfg(unix)]
    #[test]
    fn a_dsh_chat_keeps_its_journal_route_until_it_is_closed() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-journal-dsh-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let c = crate::agent_chat::ChatSessions::default();
        c.set_journal(Arc::new(crate::session_core::journal::Journal::open(dir.join("journal"))));
        let id = c.start_recorded_mine("dsh", &dir.join("project"), "s16", &mine, CHAT_RECORD, |_| {}).unwrap();
        assert_eq!(c.journal_routes(), 1, "chat {id} is open in `dsh`, so its route stays");
        c.close(id);
        assert_eq!(c.journal_routes(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A page that begins loading while a chat is starting is one `detach_pages` cannot see the record of yet: the chat must not
    /// keep that page's channel, or the new page could neither list nor adopt it.
    #[cfg(unix)]
    #[test]
    fn a_chat_started_while_the_page_reloads_is_offered_to_the_new_page() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-adopt-race-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        *c.in_start.lock().unwrap() = Some(Box::new(|c| c.detach_pages()));
        let id = c.start_recorded_mine("claude", &dir.join("project"), "s13", &mine, CHAT_RECORD, |_| {}).unwrap();
        assert_eq!(c.list().iter().map(|l| l.id).collect::<Vec<_>>(), [id], "no page listens to it, so the new page may take it up");
        c.close(id);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// The same race as the test above, carried through to the adoption itself (item 214's review on #399): the record is kept
    /// detached, so the page that loaded takes the chat up.
    #[cfg(unix)]
    #[test]
    fn a_chat_started_while_a_page_loads_is_kept_detached() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-adopt-load-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        *c.in_start.lock().unwrap() = Some(Box::new(|c| c.detach_pages()));
        let id = c.start_recorded_mine("claude", &dir.join("project"), "s5", &mine, CHAT_RECORD, |_| {}).unwrap();
        assert_eq!(c.list().len(), 1, "no page listens to it, so the page that loaded can take it up");
        c.adopt(id, "s5", |_| {}).unwrap();
        c.close(id);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn an_adoption_that_began_before_the_latest_page_load_is_refused() {
        let (p, _seen, _sink) = page(CHAT_RECORD);
        p.detach();
        // the adoption reads the count, then waits for the adapter's lock; a newer page load begins meanwhile
        let began = p.detaches();
        p.detach();
        let late: Arc<Mutex<Vec<ChatOut>>> = Arc::default();
        let l = late.clone();
        assert!(p.adopt(1, &[], began, Box::new(move |o| l.lock().unwrap().push(o))).is_err(), "stale");
        assert!(late.lock().unwrap().is_empty(), "nothing replayed to the stale page");
        assert!(p.listed(1).is_some(), "the page that loaded second can still take the chat up");
        p.adopt(1, &[], p.detaches(), Box::new(|_| {})).unwrap();
    }

    // ---- carried from item 218's branch (its CodeRabbit rounds on #422) ----

    /// CodeRabbit on #422: a chat whose start was still completing when its page began loading another is offered to the page that
    /// loads, not kept attached to the channel of the page that left.
    #[cfg(unix)]
    #[test]
    fn a_chat_started_across_a_page_reload_is_listed_for_the_page_that_loads() {
        use crate::agent_chat::ChatSessions;
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-reload-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("agent.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        // the page begins loading another once the chat has started and before its record is kept (alpha's in_start hook)
        *c.in_start.lock().unwrap() = Some(Box::new(|c| c.detach_pages()));
        let across = c.start_recorded_mine("claude", &dir.join("project"), "s30", &mine, CHAT_RECORD, |_| {}).unwrap();
        let same = c.start_recorded_mine("claude", &dir.join("project"), "s31", &mine, CHAT_RECORD, |_| {}).unwrap();
        let listed: Vec<u32> = c.list().iter().map(|l| l.id).collect();
        assert_eq!(listed, [across], "the chat the loading page never started is its to take; the one it started itself is not");
        c.close(across);
        c.close(same);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// CodeRabbit on #422: an ask the agent raised while another was being answered stays replayable.
    #[test]
    fn answering_one_ask_leaves_one_raised_meanwhile() {
        let (p, _seen, mut sink) = page(CHAT_RECORD);
        // alpha settles asks by what the adapter still holds ([`Page::keep_asks`]): "a" was answered, "b" was raised meanwhile
        sink(ask("a"));
        sink(ask("b"));
        p.keep_asks(&["b".to_string()]);
        assert_eq!(p.held().asks.keys().cloned().collect::<Vec<_>>(), ["b"]);
    }

    /// CodeRabbit on #422: what the terminal helper replays on a reattach is not journaled a second time.
    #[test]
    fn a_replayed_event_is_not_journaled_again() {
        use crate::session_core::journal::{Journal, READ_MAX, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let p = Page::new("claude", Some("s8")).with_journal(Some(j.clone()));
        let mut sink = p.recorder(|_| {});
        sink(line("first"));
        let mut again = ev("message", json!({"text": "first"}));
        again["replay"] = Value::Bool(true);
        sink(ChatOut::Event(again));
        sink(line("second"));
        assert_eq!(j.read("s8", None, READ_MAX).unwrap().entries.len(), 2);
    }

    /// CodeRabbit on #978: a decision the core records waits for the input being sent, and is journalled before the caller goes on
    /// to deliver the answer, after the message and what the agent said meanwhile.
    #[test]
    fn a_decision_is_journalled_after_the_input_in_flight_and_before_its_caller_goes_on() {
        use crate::session_core::journal::{Journal, READ_MAX, SESSION_FILE, SESSION_MEMORY, TOTAL_MEMORY};
        let j = Arc::new(Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE));
        let p = Page::new("claude", Some("s8")).with_journal(Some(j.clone()));
        let mut sink = p.recorder(|_| {});
        let names = || j.read("s8", None, READ_MAX).unwrap().entries.iter().map(|e| s(&e.event, "event")).collect::<Vec<_>>();
        let held = p.journal_gate().hold();
        sink(line("meanwhile"));
        let gate = p.journal_gate();
        let watcher = gate.clone();
        let (done, finished) = std::sync::mpsc::channel();
        let decider = std::thread::spawn(move || {
            gate.record_in_order(json!({"event": "ask.decided", "request_id": "r1", "ask_gen": 1, "option": "once"}));
            done.send(()).unwrap();
        });
        // Wait for the decider to be at the gate's wait itself, so a decision that did not wait could not pass by being slow to start.
        assert!(crate::agent_chat::tests::wait_for(|| watcher.waiting() == 1, 10), "the decider never reached the gate's wait");
        assert!(finished.try_recv().is_err(), "the decision waits for the input in flight");
        held.taken(json!({"event": "user.message", "id": "local-1", "text": "hi"}));
        finished.recv_timeout(Duration::from_secs(10)).expect("the decision was journalled once the input settled");
        decider.join().unwrap();
        assert_eq!(names(), ["user.message", "message", "ask.decided"]);
    }
    /// Items 221d and 221e: a lane's own window's send is bound to the lane the window still shows and held once for one command id
    /// however often it is sent; the core never sends it, and main's page takes it once and sends it through its own path. A Stop names
    /// its turn: with no turn running, or with another turn running than the one it names, it stops nothing and says which. And an ask
    /// the core decided, from any surface, leaves one `ask.decided` line in the journal naming that exact ask, before what the agent said
    /// after the answer.
    #[cfg(unix)]
    #[test]
    fn a_lane_windows_send_is_held_for_main_its_stop_names_its_turn_and_a_decision_is_journalled() {
        use crate::agent_chat::tests::wait_for;
        use crate::session_core::agent_asks::{Answer, Receipt};
        use crate::session_core::journal::READ_MAX;
        use crate::session_core::lane_commands::LaneReceipt;
        use crate::session_core::lane_held::{HeldOutcome, HeldState};
        use std::sync::atomic::{AtomicBool, Ordering};
        let base = std::env::temp_dir().join(format!("manut-lane-send-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, j, id) = journalled_standin(&dir, "s23");
        let note = || std::fs::read_to_string(dir.join("agent.note")).unwrap_or_default();
        let count = |what: &str| note().lines().filter(|l| l.contains(what)).count();
        let shown = AtomicBool::new(true);
        let shows = || shown.load(Ordering::SeqCst);
        let refused = |code: &str| LaneReceipt::refused(code);
        let kinds = || j.read("s23", None, READ_MAX).unwrap().entries.into_iter().map(|e| e.event).collect::<Vec<Value>>();
        let newest_turn = || kinds().into_iter().rfind(|e| s(e, "event") == "turn.start").and_then(|e| e["turn"].as_u64());

        assert_eq!(c.lane_stop("s23", 1, &shows), refused("not_running"), "no turn, nothing to stop");
        assert_eq!(c.lane_send("s23", "", "hello", &shows), refused("invalid"));
        assert_eq!(c.lane_send("s23", "w-0", " \n", &shows), refused("invalid"));
        assert_eq!(c.lane_send("s24", "w-0", "hello", &shows), refused("gone"), "no chat of another row");
        shown.store(false, Ordering::SeqCst);
        assert_eq!(c.lane_send("s23", "w-1", "write note.txt", &shows), refused("not_shown"));
        assert_eq!(c.lane_send("s23", "w-1", "write note.txt", &shows), refused("not_shown"), "the same id, the same receipt");
        shown.store(true, Ordering::SeqCst);
        assert!(!c.lane_any_held("s23"), "nothing refused was held");

        // the window's message, sent twice under one id: held once, and the core sends nothing of it
        assert_eq!(c.lane_send("s23", "w-2", "write note.txt", &shows), LaneReceipt::Held);
        assert_eq!(c.lane_send("s23", "w-2", "write note.txt", &shows), LaneReceipt::Held);
        assert_eq!(c.lane_held("s23", &shows).unwrap().len(), 1);
        assert_eq!(count("took message"), 0, "the core never sends a window's message itself");
        // main's page takes it once and sends it through its own path, under its own id, and says main has it
        let taken = c.lane_take("s23", "main-1");
        assert_eq!(taken.len(), 1);
        assert!(c.lane_take("s23", "main-1").is_empty(), "taken once");
        c.input(id, Input::Send { text: taken[0].text.clone(), images: vec![], id: "local-s1".into() }).unwrap();
        assert!(c.lane_settle("s23", "w-2", "main-1", HeldOutcome::WithMain));
        assert!(c.lane_held("s23", &shows).unwrap().is_empty(), "main has it: nothing more to tell the window");
        assert!(wait_for(|| count("sent standin-ask-") == 1, 10));
        assert_eq!(count("took message"), 1);

        // a turn runs: a message the window sends now is held too, and not sent
        assert_eq!(c.lane_send("s23", "w-3", "and another", &shows), LaneReceipt::Held);
        assert_eq!(c.lane_held("s23", &shows).unwrap()[0].state, HeldState::Held);
        assert!(wait_for(|| kinds().iter().any(|e| s(e, "event") == "approval.request"), 10), "the turn and its ask are journalled");
        let first = newest_turn().expect("the core numbers the turn on its start");
        assert_eq!(c.lane_stop("s23", first + 1, &shows), refused("ended"), "a Stop of another turn stops nothing");
        shown.store(false, Ordering::SeqCst);
        assert_eq!(c.lane_stop("s23", first, &shows), refused("not_shown"));
        shown.store(true, Ordering::SeqCst);
        assert_eq!(count("stopped while waiting"), 0);
        assert_eq!(c.lane_stop("s23", first, &shows), LaneReceipt::Stopped);
        assert!(wait_for(|| count("stopped while waiting") == 1, 10));
        assert!(wait_for(|| !c.turns.is_busy(id), 10));
        assert_eq!(c.lane_stop("s23", first, &shows), refused("not_running"), "a turn already stopped is not stopped again");
        assert_eq!(count("took message"), 1, "the held message never reached the agent by itself");
        // the person takes it back before main took it: it is never handed over
        assert_eq!(c.lane_unsend("s23", "w-3", &shows).unwrap().unwrap().text.as_deref(), Some("and another"));
        assert!(c.lane_take("s23", "main-1").is_empty());

        // a second turn, started by main: the Stop the window pressed for the first one stops nothing of it
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-s2".into() }).unwrap();
        // CodeRabbit on #978: the stand-in's note comes before Rust has read the turn's output, so the wait is on the journal itself,
        // for the second ask, and the ask answered is the one that wait saw.
        let asks = || kinds().into_iter().filter(|e| s(e, "event") == "approval.request").collect::<Vec<Value>>();
        assert!(wait_for(|| asks().len() == 2, 10));
        let second = newest_turn().unwrap();
        assert!(second > first);
        assert_eq!(c.lane_stop("s23", first, &shows), refused("ended"), "the Stop that came late for the first turn");
        assert_eq!(count("stopped while waiting"), 1);
        // and its ask decided on a phone: the journal says so once, for that ask's generation
        let ask = asks().pop().unwrap();
        let (rid, generation) = (s(&ask, "request_id"), ask["ask_gen"].as_u64().unwrap());
        let press = Answer { command_id: "card-1".into(), request_id: rid.clone(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: Some(generation), by: "phone:dev-7".into() };
        assert_eq!(c.answer(id, &press).unwrap(), Receipt::Accepted);
        assert_eq!(c.answer(id, &press).unwrap(), Receipt::Accepted, "the same press again decides nothing more");
        assert!(wait_for(|| kinds().iter().filter(|e| s(e, "event") == "turn.end").count() == 2, 10));
        let all = kinds();
        let decided: Vec<&Value> = all.iter().filter(|e| s(e, "event") == "ask.decided").collect();
        assert_eq!(decided.len(), 1, "{all:?}");
        assert_eq!(*decided[0], json!({"event": "ask.decided", "request_id": rid, "ask_gen": generation, "option": "once"}), "no one's name, and an approval has no words");
        let at = |pred: &dyn Fn(&Value) -> bool| all.iter().rposition(pred).unwrap();
        assert!(at(&|e| s(e, "event") == "ask.decided") < at(&|e| s(e, "event") == "turn.end"), "decided before the turn the answer let go on ended");
        let ends: Vec<u64> = all.iter().filter(|e| s(e, "event") == "turn.end").filter_map(|e| e["turn"].as_u64()).collect();
        assert_eq!(ends, [first, second], "each turn's end names the turn it ends");
        // a question's answer words are kept on its line, where the person's own messages are (item 221e)
        c.journal_decided(id, "q-1", 9, "answer", Some(&json!("the blue one")));
        let line = kinds().into_iter().rfind(|e| s(e, "request_id") == "q-1").unwrap();
        assert_eq!(line, json!({"event": "ask.decided", "request_id": "q-1", "ask_gen": 9, "option": "answer", "answer": "the blue one"}));
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 377 (CodeRabbit on #1180): a deliberate sign-out in main (`core_lane_cleared`) refuses at once every send of the lane window
    /// registered then, both at the command's own first check and at the core's check right before it holds the message, and takes what
    /// that window held for main; main's page gives the lane back only at its next look. A send that read the window just before the
    /// sign-out holds its message before the sign-out's clear, which takes it. A window registered after the sign-out sends as before.
    /// Each send asks what `core_lane_send` asks: the registry's answer first, then the core's, which reads it again.
    #[cfg(unix)]
    #[test]
    fn a_lane_window_of_the_person_who_signed_out_sends_nothing_more_and_a_window_opened_after_sends() {
        use crate::agent_chat::tests::wait_for;
        use crate::session_core::lane_commands::LaneReceipt;
        use crate::windows::{Target, Windows, SECONDARY};
        let base = std::env::temp_dir().join(format!("manut-lane-fence-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, _j, id) = journalled_standin(&dir, "s23");
        let w = &Windows::default();
        let open = || {
            w.0.lock().unwrap().register_secondary(Target::Lane { lane_id: "s23".into() }).unwrap();
            w.shown_lane(SECONDARY).expect("a window opened now shows its lane").1
        };
        let shows = |display: u64| move || w.shown_lane(SECONDARY) == Some(("s23".to_string(), display));
        let send = |display: u64, command_id: &str| -> Result<LaneReceipt, &str> {
            if !shows(display)() {
                return Err(crate::NOT_SHOWN);
            }
            Ok(c.lane_send("s23", command_id, "write note.txt", &shows(display)))
        };
        let before = open();
        assert_eq!(send(before, "w-1"), Ok(LaneReceipt::Held));

        // The race (rule 8): the send reads the window before the sign-out, which then fences it and clears what is held before the
        // send would hold its message. The send reads the window under the held messages' lock, so the clear waits for the hold and
        // takes it.
        let chats = &c;
        std::thread::scope(|scope| {
            let signing_out = std::sync::Mutex::new(None);
            let read_first = || {
                let answer = shows(before)();
                assert!(chats.lane_held_locked(), "the window is read under the held messages' lock");
                *signing_out.lock().unwrap() = Some(scope.spawn(move || crate::lane_cleared(w, chats)));
                assert!(wait_for(|| w.shown_lane(SECONDARY).is_none(), 10), "the sign-out fenced the window");
                answer
            };
            assert_eq!(chats.lane_send("s23", "w-2", "write note.txt", &read_first), LaneReceipt::Held, "it read the window before the fence");
            signing_out.lock().unwrap().take().expect("the sign-out ran").join().unwrap();
        });
        assert!(!c.lane_any_held("s23"), "the clear came after the hold and took it, with what the window held before");
        assert!(c.lane_take("s23", "main-2").is_empty(), "and no page of main takes either");

        // From the sign-out on, the window's send is refused at the command's first check, and by the core's own check right before it
        // holds for one that passed the first check before the sign-out.
        assert_eq!(send(before, "w-3"), Err(crate::NOT_SHOWN));
        assert_eq!(c.lane_send("s23", "w-4", "write note.txt", &shows(before)), LaneReceipt::refused("not_shown"));
        assert!(!c.lane_any_held("s23"));
        // main's page gives the lane back at its next look; a window opened after the sign-out holds its message for main
        w.0.lock().unwrap().revoke_secondary();
        let after = open();
        assert_ne!(after, before);
        assert_eq!(send(after, "w-5"), Ok(LaneReceipt::Held));
        assert_eq!(c.lane_take("s23", "main-2").len(), 1);
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 221f: what the agent prints, a turn it begins by itself among it (Claude Code's `begin` with `auto`, Codex's and pi's turn
    /// from their own output), waits on a Stop's gate as a person's message does. While a Stop holds the gate the chat's reader reads
    /// nothing, so no turn the agent printed can be numbered between the Stop's check and its interrupt; once the gate goes, it is read.
    /// The agent's ask stands for that output here: only the reader can deliver it. The message reaches the agent without the gate
    /// (`input_now`), so nothing but the reader waits on it.
    #[cfg(unix)]
    #[test]
    fn what_the_agent_prints_waits_while_a_stop_holds_the_gate() {
        use crate::agent_chat::tests::wait_for;
        use crate::session_core::journal::READ_MAX;
        use crate::session_core::lane_commands::LaneReceipt;
        let base = std::env::temp_dir().join(format!("manut-stop-gate-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, j, id) = journalled_standin(&dir, "s25");
        let note = || std::fs::read_to_string(dir.join("agent.note")).unwrap_or_default();
        let asked = || j.read("s25", None, READ_MAX).unwrap().entries.iter().any(|e| s(&e.event, "event") == "approval.request");
        let held = c.gate(id);
        let gate = held.lock().unwrap();
        c.input_now(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "agent-own".into() }).unwrap();
        assert!(wait_for(|| note().contains("sent standin-ask-"), 10), "the agent printed its turn to its ask");
        assert!(!wait_for(asked, 2), "nothing the agent printed is read while the gate is held");
        drop(gate);
        assert!(wait_for(asked, 10), "read once the gate went");
        // and a Stop that names a turn the core never numbered stops nothing
        assert_eq!(c.stop_turn(id, 99, &|| true), LaneReceipt::refused("ended"));
        c.close(id);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 221g: the stop gate is each chat's own. Chat A's send is held with its gate (a slow send, as a remote host's over the
    /// network is); meanwhile chat B takes a message, its reader reads what its agent printed, and a Stop of B is answered, none of
    /// them waiting on A. Within A the gate still orders: A's own reader reads nothing until A's send lets its gate go. Both gates
    /// go with their chats, and a closed chat's id keeps none.
    #[cfg(unix)]
    #[test]
    fn one_chat_s_slow_send_holds_up_no_other_chat() {
        use crate::agent_chat::tests::wait_for;
        use crate::providers::{Stored, Var};
        use crate::session_core::journal::READ_MAX;
        use crate::session_core::lane_commands::LaneReceipt;
        let base = std::env::temp_dir().join(format!("manut-gate-per-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (c, j, a) = journalled_standin(&dir, "s261");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &dir.join("b.note")), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let b = c.start_recorded_mine("claude", &dir.join("project"), "s262", &mine, CHAT_RECORD, |_| {}).unwrap();
        let asked = |session: &str| j.read(session, None, READ_MAX).unwrap().entries.iter().any(|e| s(&e.event, "event") == "approval.request");
        let note_a = || std::fs::read_to_string(dir.join("agent.note")).unwrap_or_default();
        // A's send stops inside its gate until the test lets it go
        let (release, held) = std::sync::mpsc::channel::<()>();
        let held = Mutex::new(held);
        let (entered, in_a) = std::sync::mpsc::channel::<()>();
        let entered = Mutex::new(entered);
        *c.in_send.lock().unwrap() = Some(Arc::new(move |id| {
            if id == a {
                let _ = entered.lock().unwrap().send(());
                let _ = held.lock().unwrap().recv_timeout(Duration::from_secs(30));
            }
        }));
        std::thread::scope(|scope| {
            let c = &c;
            let sending = scope.spawn(|| c.input(a, Input::Send { text: "write note.txt".into(), images: vec![], id: "a-1".into() }));
            in_a.recv_timeout(Duration::from_secs(10)).expect("A's send reached its gate");
            assert!(wait_for(|| note_a().contains("sent standin-ask-"), 10), "A's agent printed its ask");
            // B: a message goes, its agent's ask is read, and a Stop is answered, all while A's send holds A's gate
            let (done, finished) = std::sync::mpsc::channel();
            scope.spawn(move || {
                let sent = c.input(b, Input::Send { text: "write note.txt".into(), images: vec![], id: "b-1".into() });
                let _ = done.send(sent);
            });
            assert!(finished.recv_timeout(Duration::from_secs(10)).expect("B's send waited on A's gate").is_ok());
            assert!(wait_for(|| asked("s262"), 10), "B's reader read its agent while A's send was held: {:?} {:?}", std::fs::read_to_string(dir.join("b.note")), j.read("s262", None, READ_MAX).map(|r| r.entries.iter().map(|e| s(&e.event, "event")).collect::<Vec<_>>()));
            assert_eq!(c.stop_turn(b, 99, &|| true), LaneReceipt::refused("ended"), "B's Stop was answered");
            // the journal keeps the row id the core gave B's turn (item 221g), as it is, an id never masked
            let started = j.read("s262", None, READ_MAX).unwrap().entries.into_iter().find(|e| s(&e.event, "event") == "turn.start").expect("B's turn is journalled");
            let n = started.event["turn"].as_u64().expect("numbered");
            assert_eq!(s(&started.event, "turn_id"), crate::session_core::turns::row_id(n));
            // within A the gate still holds its reader
            assert!(!wait_for(|| !c.asks.open_ids(a).is_empty(), 2), "A's reader read nothing while A's own send held its gate");
            release.send(()).unwrap();
            assert!(sending.join().unwrap().is_ok());
        });
        assert!(wait_for(|| asked("s261"), 10), "A's reader read once its gate went");
        assert_eq!(c.gates_kept(), 2, "one gate each for the two open chats");
        c.close(a);
        assert_eq!(c.gates_kept(), 1, "A's gate went with it");
        let _ = c.gate(a);
        assert_eq!(c.gates_kept(), 1, "a closed chat's id keeps no gate");
        c.close(b);
        assert_eq!(c.gates_kept(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
