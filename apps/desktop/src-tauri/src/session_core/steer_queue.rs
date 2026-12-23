//! The steer queue in the core (item 219b, `docs/session-core-rust.md` section 2): messages held while an agent chat's turn
//! runs, owned by the app's process instead of page JS memory so a reload never drops waiting messages and a turn that ends
//! while no page listens still sends the next held message once, in order.
//!
//! Safety invariants preserved identically to `apps/desktop/src/sessions/steerQueue.ts`:
//! - **#1122 (mid-click turn-end safety):** `prepare_pick` checks `turn_running` atomically under the chat's stop gate. When a
//!   running turn ended mid-click before `now` or `steer` takes effect, the core never silently auto-sends or interrupts; it
//!   removes the item and returns [`QueuePickOutcome::TurnEnded`] with its text so the page restores it into the composer draft.
//! - **#1180 (deliberate sign-out safety):** `clear_all` bumps `gen`, forgets every waiting message and any pending `Send now`
//!   interrupt mark, so a signed-out person's queued messages never reach an agent or a later sign-in.
//! - **Bounded:** per-session and process-wide caps prevent unbounded growth.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

/// Maximum held messages per session.
pub const QUEUE_MAX_PER_SESSION: usize = 64;
/// Maximum held messages across all sessions in the process.
pub const QUEUE_MAX_TOTAL: usize = 1024;
/// Maximum length of a queued message's text, in bytes.
pub const TEXT_MAX: usize = 256 * 1024;
/// Maximum attached image paths on one queued message.
pub const IMAGES_MAX: usize = 16;
/// Maximum length of a message bubble id.
pub const ID_MAX: usize = 64;

/// One held message as the page sees it (`core_queue_list`, item 219b).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SteerItem {
    pub id: String,
    pub text: String,
    pub images: Vec<String>,
}

/// The action a person picked on a held message's menu (`core_queue_pick`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum QueueChoice {
    Now,
    Steer,
    Edit,
    Delete,
}

/// What `core_queue_hold` answered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum QueueHoldResult {
    Held { id: String },
    Refused { code: String },
}

/// What `core_queue_pick` answered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum QueuePickOutcome {
    /// Deleted or returned for edit (`text` is what was held).
    Removed { text: String },
    /// Turn ended mid-click before `now` or `steer` ran (#1122): item removed without sending or interrupting; page puts `text`
    /// back in the composer draft.
    TurnEnded { text: String },
    /// `now`: item moved to front and an interrupt is being handed to the running turn.
    Interrupt,
    /// `steer` with attached images (kept queued at front) or duplicate `now` while already interrupting.
    Front,
    /// `steer`: text handed straight to the running turn.
    Steered,
    NotFound,
    StaleGen,
    Unsupported,
}

/// Internal entry stored in the queue, stamped with the sign-out generation it was held under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub id: String,
    pub text: String,
    pub images: Vec<String>,
    pub gen: u64,
}

impl Entry {
    fn view(&self) -> SteerItem {
        SteerItem { id: self.id.clone(), text: self.text.clone(), images: self.images.clone() }
    }
}

/// What the caller (`ChatSessions`) should do outside the queue's lock after [`SteerQueue::prepare_pick`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PickPlan {
    Outcome(QueuePickOutcome),
    Interrupt { gen: u64 },
    DeliverSteer { entry: Entry },
}

/// What the caller (`ChatSessions`) should do when a chat's turn ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TurnEndAction {
    None,
    /// Real Stop (not `Send now`): drop every waiting message by id.
    Drop(Vec<String>),
    /// Normal end or `Send now` end: send the popped head message.
    Send(Entry),
}

#[derive(Default)]
struct Inner {
    /// Deliberate sign-out generation (#1180); bumped by [`SteerQueue::clear_all`].
    gen: u64,
    by_session: HashMap<String, VecDeque<Entry>>,
    /// Sessions whose running turn `Send now` stopped, keyed to the sign-out generation that pressed it.
    sending_now: HashMap<String, u64>,
}

/// Process-wide steer queue shared by [`crate::agent_chat::ChatSessions`] and the main window's `core_queue_*` commands.
#[derive(Default)]
pub struct SteerQueue {
    inner: Mutex<Inner>,
}

impl SteerQueue {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Hold a message for `session` behind its running turn. Refuses malformed ids, empty/oversized payloads, duplicates, or
    /// queues at their bound without modifying existing entries.
    pub fn hold(&self, session: &str, id: &str, text: String, images: Vec<String>) -> QueueHoldResult {
        if !super::journal::valid_session(session) {
            return QueueHoldResult::Refused { code: "bad_session".into() };
        }
        if id.is_empty() || id.len() > ID_MAX || id.chars().any(|c| c.is_control()) {
            return QueueHoldResult::Refused { code: "bad_id".into() };
        }
        if text.len() > TEXT_MAX || images.len() > IMAGES_MAX {
            return QueueHoldResult::Refused { code: "too_large".into() };
        }
        let mut g = self.lock();
        let total: usize = g.by_session.values().map(VecDeque::len).sum();
        if total >= QUEUE_MAX_TOTAL {
            return QueueHoldResult::Refused { code: "too_many".into() };
        }
        let gen = g.gen;
        let q = g.by_session.entry(session.to_string()).or_default();
        if q.len() >= QUEUE_MAX_PER_SESSION {
            return QueueHoldResult::Refused { code: "too_many".into() };
        }
        if q.iter().any(|e| e.id == id) {
            return QueueHoldResult::Refused { code: "duplicate".into() };
        }
        q.push_back(Entry { id: id.to_string(), text, images, gen });
        QueueHoldResult::Held { id: id.to_string() }
    }

    /// Currently waiting messages for `session`, oldest first.
    pub fn list(&self, session: &str) -> Vec<SteerItem> {
        let g = self.lock();
        g.by_session.get(session).map(|q| q.iter().map(Entry::view).collect()).unwrap_or_default()
    }

    /// Whether `gen` still matches the current sign-out generation (#1180).
    pub fn is_gen_current(&self, gen: u64) -> bool {
        self.lock().gen == gen
    }

    /// Deliberate sign-out (#1180): advance generation, drop all held messages and pending `Send now` marks, returning the
    /// dropped `(session, ids)` pairs so live chats can notify their UI.
    pub fn clear_all(&self) -> Vec<(String, Vec<String>)> {
        let mut g = self.lock();
        g.gen = g.gen.wrapping_add(1);
        g.sending_now.clear();
        let mut dropped = Vec::new();
        for (session, q) in g.by_session.drain() {
            let ids: Vec<String> = q.into_iter().map(|e| e.id).collect();
            if !ids.is_empty() {
                dropped.push((session, ids));
            }
        }
        dropped
    }

    /// Drop all waiting messages for one closed/exited session.
    pub fn clear_session(&self, session: &str) {
        let mut g = self.lock();
        g.by_session.remove(session);
        g.sending_now.remove(session);
    }

    /// Forget every session not in `keep` (called alongside `journal_prune`).
    pub fn prune(&self, keep: &[String]) {
        let mut g = self.lock();
        g.by_session.retain(|s, _| keep.iter().any(|k| k == s));
        g.sending_now.retain(|s, _| keep.iter().any(|k| k == s));
    }

    /// Decide and apply the queue state change for a menu pick on `id` of `session`. Must be called under the chat's stop gate
    /// with `turn_running` read from [`super::turns::Turns::is_busy`] so #1122 is atomic with `turn.end`.
    pub fn prepare_pick(&self, session: &str, id: &str, choice: QueueChoice, turn_running: bool, steers: bool) -> PickPlan {
        let mut g = self.lock();
        let gen = g.gen;
        let already_now = g.sending_now.get(session) == Some(&gen);
        let Some(q) = g.by_session.get_mut(session) else {
            return PickPlan::Outcome(QueuePickOutcome::NotFound);
        };
        let Some(pos) = q.iter().position(|e| e.id == id) else {
            return PickPlan::Outcome(QueuePickOutcome::NotFound);
        };
        match choice {
            QueueChoice::Delete | QueueChoice::Edit => {
                let entry = q.remove(pos).unwrap();
                if q.is_empty() {
                    g.by_session.remove(session);
                }
                PickPlan::Outcome(QueuePickOutcome::Removed { text: entry.text })
            }
            QueueChoice::Now | QueueChoice::Steer => {
                if q[pos].gen != gen {
                    return PickPlan::Outcome(QueuePickOutcome::StaleGen);
                }
                if choice == QueueChoice::Now && already_now {
                    return PickPlan::Outcome(QueuePickOutcome::Front);
                }
                // UX E08 (#1122): if the running turn already ended mid-click, never silently auto-send or interrupt.
                if !turn_running {
                    let entry = q.remove(pos).unwrap();
                    if q.is_empty() {
                        g.by_session.remove(session);
                    }
                    return PickPlan::Outcome(QueuePickOutcome::TurnEnded { text: entry.text });
                }
                if choice == QueueChoice::Now {
                    if let Some(entry) = q.remove(pos) {
                        q.push_front(entry);
                    }
                    g.sending_now.insert(session.to_string(), gen);
                    return PickPlan::Interrupt { gen };
                }
                // Steer
                if !steers {
                    return PickPlan::Outcome(QueuePickOutcome::Unsupported);
                }
                if !q[pos].images.is_empty() {
                    if let Some(entry) = q.remove(pos) {
                        q.push_front(entry);
                    }
                    return PickPlan::Outcome(QueuePickOutcome::Front);
                }
                let entry = q.remove(pos).unwrap();
                if q.is_empty() {
                    g.by_session.remove(session);
                }
                PickPlan::DeliverSteer { entry }
            }
        }
    }

    /// Roll back a `Send now` mark if sending `Input::Interrupt` failed, only if it still belongs to `gen` (#1180).
    pub fn cancel_sending_now(&self, session: &str, gen: u64) {
        let mut g = self.lock();
        if g.sending_now.get(session) == Some(&gen) {
            g.sending_now.remove(session);
        }
    }

    /// Put a steer entry back at the front of `session`'s queue if `Input::Steer` failed and `gen` is still current.
    pub fn put_front(&self, session: &str, entry: Entry) {
        let mut g = self.lock();
        if entry.gen != g.gen {
            return;
        }
        g.by_session.entry(session.to_string()).or_default().push_front(entry);
    }

    /// Turn ended on `session`: a real Stop (not `Send now`) drops all waiting items; otherwise pop the head to send.
    pub fn on_turn_end(&self, session: &str, interrupted: bool) -> TurnEndAction {
        let mut g = self.lock();
        let gen = g.gen;
        let was_sending_now = g.sending_now.remove(session).is_some_and(|m| m == gen);
        let Some(q) = g.by_session.get_mut(session) else {
            return TurnEndAction::None;
        };
        if q.is_empty() {
            g.by_session.remove(session);
            return TurnEndAction::None;
        }
        if interrupted && !was_sending_now {
            let ids: Vec<String> = q.drain(..).map(|e| e.id).collect();
            g.by_session.remove(session);
            return TurnEndAction::Drop(ids);
        }
        let head = q.pop_front().unwrap();
        if q.is_empty() {
            g.by_session.remove(session);
        }
        if head.gen != gen {
            return TurnEndAction::Drop(vec![head.id]);
        }
        TurnEndAction::Send(head)
    }

    /// Pop the next waiting message for `session` after an auto-drained send failed, so the queue does not stall.
    pub fn pop_next_after_failure(&self, session: &str) -> Option<Entry> {
        let mut g = self.lock();
        let gen = g.gen;
        let q = g.by_session.get_mut(session)?;
        while let Some(head) = q.pop_front() {
            if head.gen == gen {
                if q.is_empty() {
                    g.by_session.remove(session);
                }
                return Some(head);
            }
        }
        g.by_session.remove(session);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    #[test]
    fn hold_fifo_and_bounds() {
        let q = SteerQueue::default();
        assert_eq!(q.hold("../bad", "l1", "hi".into(), vec![]), QueueHoldResult::Refused { code: "bad_session".into() });
        assert_eq!(q.hold("s1", "", "hi".into(), vec![]), QueueHoldResult::Refused { code: "bad_id".into() });
        assert_eq!(q.hold("s1", "l1", "first".into(), vec![]), QueueHoldResult::Held { id: "l1".into() });
        assert_eq!(q.hold("s1", "l1", "dup".into(), vec![]), QueueHoldResult::Refused { code: "duplicate".into() });
        assert_eq!(q.hold("s1", "l2", "second".into(), vec![]), QueueHoldResult::Held { id: "l2".into() });
        assert_eq!(q.list("s1").iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["l1", "l2"]);

        for i in 3..=QUEUE_MAX_PER_SESSION {
            assert_eq!(q.hold("s1", &format!("l{i}"), "x".into(), vec![]), QueueHoldResult::Held { id: format!("l{i}") });
        }
        assert_eq!(q.hold("s1", "over", "x".into(), vec![]), QueueHoldResult::Refused { code: "too_many".into() });
    }

    #[test]
    fn turn_ended_mid_click_returns_text_without_sending_or_interrupting() {
        let q = SteerQueue::default();
        q.hold("s1", "l1", "follow up".into(), vec![]);
        assert_eq!(q.prepare_pick("s1", "l1", QueueChoice::Now, false, true), PickPlan::Outcome(QueuePickOutcome::TurnEnded { text: "follow up".into() }));
        assert!(q.list("s1").is_empty());

        q.hold("s1", "l2", "steer me".into(), vec![]);
        assert_eq!(q.prepare_pick("s1", "l2", QueueChoice::Steer, false, true), PickPlan::Outcome(QueuePickOutcome::TurnEnded { text: "steer me".into() }));
        assert!(q.list("s1").is_empty());
    }

    #[test]
    fn send_now_moves_to_front_preserves_queue_on_interrupted_end_and_real_stop_drops_all() {
        let q = SteerQueue::default();
        q.hold("s1", "l1", "one".into(), vec![]);
        q.hold("s1", "l2", "two".into(), vec![]);
        assert_eq!(q.prepare_pick("s1", "l2", QueueChoice::Now, true, true), PickPlan::Interrupt { gen: 0 });
        // Duplicate Send now is a safe no-op
        assert_eq!(q.prepare_pick("s1", "l1", QueueChoice::Now, true, true), PickPlan::Outcome(QueuePickOutcome::Front));
        // Interrupted turn end after Send now sends l2 first instead of dropping
        match q.on_turn_end("s1", true) {
            TurnEndAction::Send(e) => assert_eq!((e.id.as_str(), e.text.as_str()), ("l2", "two")),
            other => panic!("expected Send(l2), got {other:?}"),
        }
        // Subsequent real Stop drops remaining waiting items
        assert_eq!(q.on_turn_end("s1", true), TurnEndAction::Drop(vec!["l1".into()]));
        assert!(q.list("s1").is_empty());
    }

    #[test]
    fn steer_delivers_text_or_moves_images_to_front_and_sign_out_clears_everything() {
        let q = SteerQueue::default();
        q.hold("s1", "l1", "with img".into(), vec!["/p/a.png".into()]);
        q.hold("s1", "l2", "text only".into(), vec![]);
        assert_eq!(q.prepare_pick("s1", "l2", QueueChoice::Steer, true, false), PickPlan::Outcome(QueuePickOutcome::Unsupported));
        assert_eq!(q.prepare_pick("s1", "l1", QueueChoice::Steer, true, true), PickPlan::Outcome(QueuePickOutcome::Front));
        match q.prepare_pick("s1", "l2", QueueChoice::Steer, true, true) {
            PickPlan::DeliverSteer { entry } => {
                assert_eq!(entry.id, "l2");
                // Failed steer rolls back to front
                q.put_front("s1", entry);
            }
            other => panic!("expected DeliverSteer, got {other:?}"),
        }
        assert_eq!(q.list("s1")[0].id, "l2");

        // Deliberate sign-out clears all sessions, bumps gen, and drops Send now mark
        assert_eq!(q.prepare_pick("s1", "l2", QueueChoice::Now, true, true), PickPlan::Interrupt { gen: 0 });
        let dropped = q.clear_all();
        assert_eq!(dropped, vec![("s1".into(), vec!["l2".into(), "l1".into()])]);
        assert!(!q.is_gen_current(0));
        assert!(q.is_gen_current(1));
        assert!(q.list("s1").is_empty());
        // New user queues after sign-out; old Send now interrupt landing late acts as a real Stop
        q.hold("s1", "l3", "next user".into(), vec![]);
        assert_eq!(q.on_turn_end("s1", true), TurnEndAction::Drop(vec!["l3".into()]));
    }

    #[test]
    fn the_page_types_are_current() {
        use ts_rs::{Config, TS};
        let cfg = Config::new().with_large_int("number");
        let mut text = String::from(
            "// Generated by `the_page_types_are_current` in apps/desktop/src-tauri/src/session_core/steer_queue.rs from the\n\
             // steer queue's Rust types (item 219b). Do not edit: change the Rust and run that test with UPDATE_JOURNAL_TYPES=1.\n",
        );
        for decl in [SteerItem::decl(&cfg), QueueChoice::decl(&cfg), QueueHoldResult::decl(&cfg), QueuePickOutcome::decl(&cfg)] {
            text.push_str(&format!("\nexport {decl}\n"));
        }
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/sessions/steerQueue.gen.ts");
        if std::env::var("UPDATE_JOURNAL_TYPES").as_deref() == Ok("1") {
            fs::write(&path, &text).unwrap();
        }
        assert_eq!(
            fs::read_to_string(&path).unwrap_or_default(),
            text,
            "run this test with UPDATE_JOURNAL_TYPES=1 to write the page's types again"
        );
    }
}
