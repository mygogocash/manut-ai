//! Which chats of the app's own process are mid-turn, and the keep-awake edges that follow from it (item 216b, the study
//! `docs/session-core-rust.md` section 1, "Keeping the Mac awake while agents work").
//!
//! The page used to be the only one to send `power_busy` edges, so an edge lost in a reload either left the assertion until it
//! lingered out or let the Mac sleep through a turn. The chats this process runs are now counted here, from the events their
//! adapters emit, before any page hears them: the first chat that starts a turn sends one busy edge, the last one whose turn ends
//! (or whose program ends) sends one idle edge, and nothing in between. Whether a page is open does not matter.
//!
//! The edge goes to [`crate::power::Power`] as a source of its own, beside the page's (a TERMINALS agent printing, a bot's turn),
//! so neither can end the other's hold.
//!
//! Each turn also gets a number here (item 221e), one count for every chat of the process, so no two turns of this run share one, a
//! chat started again for the same session included. It is stamped on the turn's `turn.start` and `turn.end` events before any page
//! or the journal hears them, and a lane's own window names the number it was shown when it presses Stop: the core stops only that
//! turn ([`Turns::running`]), so a Stop that arrives after it ended never stops the next one.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

type Edge = Box<dyn Fn(bool) + Send>;

#[derive(Default)]
struct Inner {
    busy: HashSet<u32>,
    edge: Option<Edge>,
    /// The number of each chat's latest turn, kept after it ends so its `turn.end` names it too. Taken from `counted`.
    latest: HashMap<u32, u64>,
    /// How many turns of every chat have started in this run: the next turn is numbered one past it.
    counted: u64,
}

/// The chats mid-turn, and where their edges go.
#[derive(Default)]
pub struct Turns {
    inner: Mutex<Inner>,
}

impl Turns {
    fn inner(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Where the edges go from now on. A turn already running is said at once, so a listener set late misses nothing.
    pub fn on_edge(&self, f: impl Fn(bool) + Send + 'static) {
        let mut i = self.inner();
        if !i.busy.is_empty() {
            f(true);
        }
        i.edge = Some(Box::new(f));
    }

    /// One event chat `chat`'s adapter emitted: a turn's start marks it busy, a turn's end idle.
    #[cfg(test)]
    pub fn observe(&self, chat: u32, event: &Value) {
        match event.get("event").and_then(Value::as_str) {
            Some("turn.start") => self.set(chat, true),
            Some("turn.end") => self.set(chat, false),
            _ => {}
        }
    }

    /// [`Turns::observe`], and the turn's number stamped on its `turn.start` and `turn.end` (item 221e), as `turn`. Every `turn.start`
    /// is a new turn with the next number, since a page reads it as one; a `turn.end` names the chat's latest turn, and one of a chat
    /// that never started a turn names none.
    pub fn observe_stamp(&self, chat: u32, event: &mut Value) {
        let kind = event.get("event").and_then(Value::as_str).map(str::to_string);
        match kind.as_deref() {
            Some("turn.start") => {
                let n = {
                    let mut i = self.inner();
                    i.counted += 1;
                    let n = i.counted;
                    i.latest.insert(chat, n);
                    n
                };
                self.set(chat, true);
                event["turn"] = json!(n);
            }
            Some("turn.end") => {
                let n = self.inner().latest.get(&chat).copied();
                self.set(chat, false);
                if let Some(n) = n {
                    event["turn"] = json!(n);
                }
            }
            _ => {}
        }
    }

    /// Chat `chat`'s program ended: whatever its adapter said last, it works no more.
    pub fn ended(&self, chat: u32) {
        self.set(chat, false);
        self.inner().latest.remove(&chat);
    }

    /// Whether chat `chat` is mid-turn now, for a phone's list (item 222).
    pub fn is_busy(&self, chat: u32) -> bool {
        self.inner().busy.contains(&chat)
    }

    /// Whether turn `turn` of chat `chat` is the one it runs now (item 221e): false once it ended, and false for any other turn.
    pub fn running(&self, chat: u32, turn: u64) -> bool {
        let i = self.inner();
        i.busy.contains(&chat) && i.latest.get(&chat) == Some(&turn)
    }

    /// How many chats are mid-turn now.
    #[cfg(test)]
    pub fn busy(&self) -> usize {
        self.inner().busy.len()
    }

    fn set(&self, chat: u32, busy: bool) {
        let mut i = self.inner();
        let was = !i.busy.is_empty();
        if busy {
            i.busy.insert(chat);
        } else {
            i.busy.remove(&chat);
        }
        let now = !i.busy.is_empty();
        // Said under the lock, so two chats' edges can never reach the power worker in the other order. The worker's side is a
        // channel send, which never waits.
        if was != now {
            if let Some(f) = i.edge.as_ref() {
                f(now);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;

    fn edges() -> (Turns, Arc<Mutex<Vec<bool>>>) {
        let t = Turns::default();
        let seen: Arc<Mutex<Vec<bool>>> = Arc::default();
        let s2 = seen.clone();
        t.on_edge(move |b| s2.lock().unwrap().push(b));
        (t, seen)
    }

    fn start() -> Value {
        json!({"event": "turn.start"})
    }

    fn end() -> Value {
        json!({"event": "turn.end", "outcome": "done"})
    }

    #[test]
    fn keep_awake_ends_when_the_last_busy_chat_ends_and_not_before() {
        let (t, seen) = edges();
        t.observe(1, &start());
        t.observe(2, &start());
        t.observe(1, &json!({"event": "message", "text": "working"}));
        assert_eq!(*seen.lock().unwrap(), [true], "one busy edge for the first turn, none for the second");
        t.observe(1, &end());
        assert_eq!(*seen.lock().unwrap(), [true], "chat 2 still works");
        assert!(!t.is_busy(1) && t.is_busy(2) && !t.is_busy(3), "each chat's own turn, as a phone's list reads it");
        t.ended(2);
        assert_eq!(*seen.lock().unwrap(), [true, false], "the last busy chat ended: one idle edge");
        assert_eq!(t.busy(), 0);
    }

    #[test]
    fn a_repeated_end_or_a_chat_that_never_started_sends_nothing() {
        let (t, seen) = edges();
        t.observe(1, &end());
        t.ended(3);
        t.observe(1, &start());
        t.observe(1, &start());
        t.observe(1, &end());
        t.observe(1, &end());
        t.ended(1);
        assert_eq!(*seen.lock().unwrap(), [true, false]);
    }

    #[test]
    fn each_turn_is_numbered_once_for_the_process_and_only_the_running_one_is_running() {
        let t = Turns::default();
        let mut s1 = start();
        t.observe_stamp(1, &mut s1);
        let mut s2 = start();
        t.observe_stamp(2, &mut s2);
        assert_eq!((s1["turn"].as_u64(), s2["turn"].as_u64()), (Some(1), Some(2)), "two chats' turns never share a number");
        assert!(t.running(1, 1) && !t.running(1, 2), "only chat 1's own turn");
        let mut e1 = end();
        t.observe_stamp(1, &mut e1);
        assert_eq!(e1["turn"].as_u64(), Some(1), "the end names the turn it ends");
        assert!(!t.running(1, 1), "a turn that ended is not running");
        let mut s3 = start();
        t.observe_stamp(1, &mut s3);
        assert_eq!(s3["turn"].as_u64(), Some(3));
        assert!(!t.running(1, 1) && t.running(1, 3), "a Stop of the turn that ended does not reach the next one");
        // a chat whose program ended forgets its turn, and an end it never started names none
        t.ended(1);
        assert!(!t.running(1, 3));
        let mut stray = end();
        t.observe_stamp(1, &mut stray);
        assert!(stray.get("turn").is_none());
        let mut other = json!({"event": "message", "text": "hi"});
        t.observe_stamp(2, &mut other);
        assert!(other.get("turn").is_none());
    }

    #[test]
    fn a_listener_set_while_a_turn_runs_hears_it_at_once() {
        let t = Turns::default();
        t.observe(4, &start());
        let seen: Arc<Mutex<Vec<bool>>> = Arc::default();
        let s2 = seen.clone();
        t.on_edge(move |b| s2.lock().unwrap().push(b));
        t.observe(4, &end());
        assert_eq!(*seen.lock().unwrap(), [true, false]);
    }
}
