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

use serde_json::Value;
use std::collections::HashSet;
use std::sync::Mutex;

type Edge = Box<dyn Fn(bool) + Send>;

#[derive(Default)]
struct Inner {
    busy: HashSet<u32>,
    edge: Option<Edge>,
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
    pub fn observe(&self, chat: u32, event: &Value) {
        match event.get("event").and_then(Value::as_str) {
            Some("turn.start") => self.set(chat, true),
            Some("turn.end") => self.set(chat, false),
            _ => {}
        }
    }

    /// Chat `chat`'s program ended: whatever its adapter said last, it works no more.
    pub fn ended(&self, chat: u32) {
        self.set(chat, false);
    }

    /// Whether chat `chat` is mid-turn now, for a phone's list (item 222).
    pub fn is_busy(&self, chat: u32) -> bool {
        self.inner().busy.contains(&chat)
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
