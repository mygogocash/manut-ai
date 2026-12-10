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

/// The longest row id [`row_id`] makes: `ct-`, sixteen hex digits, a dash and a `u64` of at most twenty digits. A page names a turn's
/// kept answer with two more bytes (`-a`), still well inside the window's cap on an id (`LIMITS.idBytes`).
pub const ROW_ID_MAX: usize = 3 + 16 + 1 + 20;

/// This run's own mark, sixteen hex digits drawn once from the system's random source (item 221g). Turn numbers start again at 1 in
/// each run of the app, and a restored chat's journal holds the earlier runs' turns beside this run's, so a row id made of the number
/// alone would name two turns. With no random source (never seen on a Mac), the process's start time in nanoseconds stands in.
fn run_mark() -> &'static str {
    static MARK: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    MARK.get_or_init(|| {
        use ring::rand::SecureRandom;
        let mut bytes = [0u8; 8];
        let n = match ring::rand::SystemRandom::new().fill(&mut bytes) {
            Ok(()) => u64::from_be_bytes(bytes),
            Err(_) => std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0),
        };
        format!("{n:016x}")
    })
}

/// The id of turn `n`'s row (item 221g), the same in main's store and in a lane's own window: both fold the turn's `turn.start`,
/// which carries it as `turn_id`, through the one reducer, so the window can tell which of main's rows its own fold already holds.
/// Unique in the process (turn numbers are) and across runs (the run's mark). It names no person's words, so the journal keeps it as
/// an id, unmasked (`journal::is_id`).
pub fn row_id(n: u64) -> String {
    let id = format!("ct-{}-{n}", run_mark());
    // the mark is always sixteen digits and a u64 at most twenty, so this holds for every turn
    debug_assert!(id.len() <= ROW_ID_MAX);
    id
}

/// The id of turn `n` of the lane the terminal helper keeps as `lane` (item 221k): `cl-`, the first sixteen hex digits of the SHA-256 of
/// the lane's record id, a dash, and the turn's number in the lane, which the app counts from the start of the lane's history. That
/// history is the helper's record, which keeps its prefix and never drops its oldest bytes, and every replay rebuilds the same events
/// from it, so a turn has the same id live, after any reconnect and after a restart of the app. The lane's record id is random for each
/// process the helper starts, so two lanes, or two processes of one session, never share one; `cl-` is never a `ct-` of the app's own
/// chats. The digest makes it one length whatever the lane's id, so it stays within [`ROW_ID_MAX`]. Built where the terminal helper's
/// lanes are (`agent_chat::daemon`, macOS alone) and in tests, so a build for another system holds no code it never calls.
#[cfg(any(target_os = "macos", test))]
pub fn lane_row_id(lane: &str, n: u64) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(lane.as_bytes());
    let mark: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    let id = format!("cl-{mark}-{n}");
    debug_assert!(id.len() <= ROW_ID_MAX);
    id
}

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
                event["turn_id"] = json!(row_id(n));
            }
            Some("turn.end") => {
                let n = self.inner().latest.get(&chat).copied();
                self.set(chat, false);
                if let Some(n) = n {
                    event["turn"] = json!(n);
                    event["turn_id"] = json!(row_id(n));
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
        // item 221g: each turn's row id, on its start and its end, one per turn and the same for both
        assert_eq!(s1["turn_id"].as_str(), Some(row_id(1).as_str()));
        assert_eq!(e1["turn_id"], s1["turn_id"], "the end names the row its start made");
        assert_ne!(s3["turn_id"], s1["turn_id"]);
        assert_eq!(row_id(u64::MAX).len(), ROW_ID_MAX, "the longest id is the named limit");
        assert!(row_id(7).starts_with("ct-") && row_id(7).ends_with("-7") && row_id(7)[3..19].bytes().all(|b| b.is_ascii_hexdigit()));
        // a chat whose program ended forgets its turn, and an end it never started names none
        t.ended(1);
        assert!(!t.running(1, 3));
        let mut stray = end();
        t.observe_stamp(1, &mut stray);
        assert!(stray.get("turn").is_none() && stray.get("turn_id").is_none());
        let mut other = json!({"event": "message", "text": "hi"});
        t.observe_stamp(2, &mut other);
        assert!(other.get("turn").is_none());
    }

    /// Item 221k: a kept lane's turn's id is the lane's and the turn's alone, so the same lane and number give the same id in any run;
    /// another lane or another number gives another; it is never one of the app's own chats', and the longest fits the named limit.
    #[test]
    fn a_kept_lanes_turn_id_depends_on_the_lane_and_the_number_alone() {
        let lane = "lane-s153-0123456789abcdef";
        let id = lane_row_id(lane, 3);
        assert_eq!(id, lane_row_id(lane, 3), "the same turn of the same lane, read again");
        assert!(id.starts_with("cl-") && id.ends_with("-3") && id[3..19].bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()), "{id}");
        assert_ne!(lane_row_id(lane, 4), id, "the next turn");
        assert_ne!(lane_row_id("lane-s153-fedcba9876543210", 3), id, "another process of the same session (a Resume)");
        assert_ne!(lane_row_id("lane-s154-0123456789abcdef", 3), id, "another session's lane");
        assert!(!id.starts_with("ct-") && row_id(3) != id);
        // the digest keeps a long session key from making a long id
        let long = format!("lane-s{}-0123456789abcdef", "9".repeat(63));
        assert_eq!(lane_row_id(&long, u64::MAX).len(), ROW_ID_MAX, "the longest id is the named limit");
        // a fixed lane's id, worked out apart from this code (`shasum -a 256`), so a change to how it is made fails here: every
        // journal and window that holds the old one would no longer name the same row
        assert_eq!(lane_row_id(lane, 1), "cl-f2b67f72a1d3ee5f-1");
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
