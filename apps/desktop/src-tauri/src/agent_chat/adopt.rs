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

type Out = Box<dyn FnMut(ChatOut) + Send>;

/// One chat's record and the page that listens to it, shared between the chat's sink and [`super::ChatSessions`].
#[derive(Clone)]
pub(crate) struct Page {
    inner: Arc<Mutex<Held>>,
    gate: Arc<SendGate>,
}

/// Held by one thread while it hands the chat a message and journals it, so the chat's reader threads wait to record and journal
/// the agent's events until the person's message is in the journal first. A thread that holds it passes through its own events
/// (an adapter may emit while it is being written to), so the sender never waits on itself.
#[derive(Default)]
pub(crate) struct SendGate {
    owner: Mutex<Option<std::thread::ThreadId>>,
    freed: std::sync::Condvar,
}

impl SendGate {
    /// Wait until no other thread is sending, then hold the gate until the returned guard drops.
    pub(crate) fn enter(self: &Arc<Self>) -> SendGuard {
        let me = std::thread::current().id();
        let mut owner = self.owner.lock().unwrap_or_else(|e| e.into_inner());
        while owner.is_some_and(|o| o != me) {
            owner = self.freed.wait(owner).unwrap_or_else(|e| e.into_inner());
        }
        let first = owner.is_none();
        *owner = Some(me);
        SendGuard { gate: self.clone(), first }
    }

    /// Wait while another thread is sending; take nothing.
    fn pass(&self) {
        let me = std::thread::current().id();
        let mut owner = self.owner.lock().unwrap_or_else(|e| e.into_inner());
        while owner.is_some_and(|o| o != me) {
            owner = self.freed.wait(owner).unwrap_or_else(|e| e.into_inner());
        }
    }
}

pub(crate) struct SendGuard {
    gate: Arc<SendGate>,
    first: bool,
}

impl Drop for SendGuard {
    fn drop(&mut self) {
        if self.first {
            *self.gate.owner.lock().unwrap_or_else(|e| e.into_inner()) = None;
            self.gate.freed.notify_all();
        }
    }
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
    /// What the core does at each turn's end (item 219): the Rewind point, and the page's work raised in the outbox.
    turn_end: Option<Arc<crate::session_core::turn_end::TurnEnd>>,
    /// How the chat's program ended, when it did, so a page that adopts it afterwards learns that too.
    exit: Option<(Option<i32>, String)>,
    /// The app's journal (item 217), which keeps every event of the session whether or not the chat can be adopted.
    journal: Option<Arc<crate::session_core::journal::Journal>>,
}

/// What [`Page::list`] tells a page that loads about one chat it may adopt.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Listed {
    pub id: u32,
    pub session: String,
    pub agent: String,
    pub exited: bool,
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
            turn_end: None,
            exit: None,
            journal: None,
        };
        Page { inner: Arc::new(Mutex::new(held)), gate: Arc::default() }
    }

    /// The gate a send holds while the chat takes a message and the journal gets it ([`super::ChatSessions::input`]).
    pub(crate) fn send_gate(&self) -> Arc<SendGate> {
        self.gate.clone()
    }

    /// Keep every event of this chat in the app's journal too (item 217), under its SESSIONS id. A chat with no such id keeps
    /// nothing there.
    pub(crate) fn with_journal(self, journal: Option<Arc<crate::session_core::journal::Journal>>) -> Page {
        self.held().journal = journal;
        self
    }

    /// Work each turn's end of this chat in the core (item 219): its Rewind point is kept and the page's work raised in the
    /// outbox, and the end says which effects it raised (`outbox`). Only a chat that can be adopted does this; any other's page
    /// works its turn ends as it hears them, as before.
    pub(crate) fn with_turn_end(self, turn_end: Option<Arc<crate::session_core::turn_end::TurnEnd>>) -> Page {
        self.held().turn_end = turn_end;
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
        let inner = self.inner.clone();
        let gate = self.gate.clone();
        move |o| {
            // waited for before the record's lock is taken, so a sender never waits on a reader that holds it
            gate.pass();
            inner.lock().unwrap_or_else(|e| e.into_inner()).take(o)
        }
    }

    /// Keep nothing more for this chat, and forget what was kept: it cannot be adopted.
    pub(crate) fn pass_through(&self) {
        let mut h = self.held();
        h.recording = false;
        h.events.clear();
        h.asks.clear();
        h.ends.clear();
        h.bytes = 0;
        // its page works its turn ends as it hears them, as before item 219
        h.turn_end = None;
    }

    pub(crate) fn session(&self) -> Option<String> {
        self.held().session.clone()
    }

    /// The page this chat's channel belonged to has begun loading another: nothing more goes to it. What the chat sends meanwhile
    /// is still recorded.
    pub(crate) fn detach(&self) {
        self.held().out = None;
    }

    /// Only a chat no page listens to is listed, as only such a chat can be adopted: a chat the loading page has started itself
    /// since it loaded is its own, and is never offered to it (nor closed by it as one it failed to take up).
    pub(crate) fn listed(&self, id: u32) -> Option<Listed> {
        let h = self.held();
        let session = h.session.clone().filter(|_| h.recording && h.out.is_none())?;
        Some(Listed { id, session, agent: h.agent.clone(), exited: h.exit.is_some() })
    }

    /// How many turn ends whose work the outbox still holds are recorded, for a test that waits until the recorder has the end
    /// of a turn that finished while no page listened.
    #[cfg(test)]
    pub(crate) fn held_ends(&self) -> usize {
        let h = self.held();
        h.ends.iter().filter(|(n, _)| h.holds(*n)).count()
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
    pub(crate) fn adopt(&self, id: u32, pending: &[String], out: Out) -> Result<(), String> {
        let mut h = self.held();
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
    fn take(&mut self, o: ChatOut) {
        match o {
            ChatOut::Event(mut e) => {
                if let (Some(j), Some(session)) = (&self.journal, &self.session) {
                    j.append(session, e.clone());
                }
                if self.recording {
                    self.seq += 1;
                    let n = self.seq;
                    let kind = s(&e, "event");
                    if kind == "turn.end" {
                        // the turn's ordinal in this chat, which names its effects in the outbox
                        e["chat_seq"] = json!(n);
                        if let (Some(te), Some(session)) = (&self.turn_end, &self.session) {
                            let ids = te.ended(session, n, &s(&e, "outcome"), e.get("replay").and_then(Value::as_bool) == Some(true));
                            e["outbox"] = json!(ids);
                        }
                        let held: Vec<u64> = self.ends.iter().map(|(m, _)| *m).filter(|m| self.holds(*m)).collect();
                        self.ends.retain(|(m, _)| held.contains(m));
                        self.ends.push_back((n, e.clone()));
                        while self.ends.len() > HELD_ENDS {
                            self.ends.pop_front();
                        }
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
                if let (Some(j), Some(session)) = (&self.journal, &self.session) {
                    j.append(session, json!({"event": "exit", "code": code, "error": why}));
                }
                if self.recording {
                    self.exit = Some((code, why.clone()));
                }
                if let Some(f) = self.out.as_mut() {
                    f(ChatOut::Exit(code, why));
                }
            }
        }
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
            v.extend(self.ends.iter().filter(|(n, _)| unhandled(*n)).cloned());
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

    /// An event another thread emits while a message is being sent waits for the send, so a reply can never reach the journal or
    /// the record before the message it answers; the sending thread's own events pass through.
    #[test]
    fn an_event_from_another_thread_waits_for_a_send_in_progress() {
        let (p, seen, mut sink) = page(CHAT_RECORD);
        let gate = p.send_gate();
        let sending = gate.enter();
        sink(ChatOut::Event(json!({"event": "turn.start"})));
        assert_eq!(seen.lock().unwrap().len(), 1, "the sender's own thread is never held up");
        let reader = std::thread::spawn(move || sink(ChatOut::Event(json!({"event": "message", "id": "m1", "text": "hi"}))));
        std::thread::sleep(std::time::Duration::from_millis(150));
        assert_eq!(seen.lock().unwrap().len(), 1, "the reader waits while the message is being taken");
        drop(sending);
        reader.join().unwrap();
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    fn adopt(p: &Page, pending: &[&str]) -> Vec<ChatOut> {
        let got: Arc<Mutex<Vec<ChatOut>>> = Arc::default();
        let g = got.clone();
        let pending: Vec<String> = pending.iter().map(|s| s.to_string()).collect();
        // each adoption is a reload's: the page before is let go first, as main's page load does
        p.detach();
        p.adopt(1, &pending, Box::new(move |o| g.lock().unwrap().push(o))).unwrap();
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
        assert!(p.adopt(1, &["r3".to_string()], Box::new(move |o| l.lock().unwrap().push(o))).is_err(), "a page listens already");
        p.detach();
        let l = live.clone();
        p.adopt(1, &["r3".to_string()], Box::new(move |o| l.lock().unwrap().push(o))).unwrap();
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
        let ids: Vec<String> = outbox.take("main", "s7").into_iter().map(|e| e.id).collect();
        outbox.done("main", &ids);
        let again: Vec<String> = events(&adopt(&p, &[])).iter().map(|e| s(e, "event")).collect();
        assert_eq!(again, ["session.kept", "session.live"]);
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
        c.detach_pages();
        assert_eq!(c.list(), [Listed { id, session: "s41".into(), agent: "claude".into(), exited: false }]);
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
        thread::sleep(Duration::from_millis(500));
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
        let kinds: Vec<String> = j.read("s7", None, READ_MAX).entries.iter().map(|e| s(&e.event, "event")).collect();
        assert_eq!(kinds, ["turn.start", "message", "exit"], "a delta is not kept");
        let nameless = Page::new("claude", None).with_journal(Some(j.clone()));
        let mut sink = nameless.recorder(|_| {});
        sink(line("nowhere"));
        assert_eq!(j.hello().cursor, 3);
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
        let read = || j.read("s12", None, READ_MAX).entries;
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

    #[test]
    fn asks_the_adapter_let_go_are_forgotten() {
        let (p, _seen, mut sink) = page(CHAT_RECORD);
        sink(ask("a"));
        sink(ask("b"));
        p.keep_asks(&["b".to_string()]);
        assert_eq!(p.held().asks.keys().cloned().collect::<Vec<_>>(), ["b"]);
    }
}
