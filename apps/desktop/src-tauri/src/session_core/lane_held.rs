//! A lane's own window's messages held for main's page (item 221e, `docs/decisions/221e-window-turn-stop.md`).
//!
//! A message the window sends while main's page is not answering is held here, under the command id the window gave it, and is never
//! sent by the core. Main's page takes it once it answers again ([`LaneHeld::take`]) and sends it through its own send, the one path
//! every message of the person's takes: the lead's note, the share and reach notes, the session's title from its first words and a
//! coding session's files kept before the turn are all made there, and a message that comes while a turn runs waits in main's steer
//! queue for the turn's end, as main's own do. The core only keeps it until then, so there is one way a message reaches an agent.
//!
//! Each message goes once (rule 3): the command id is recorded before it is held ([`crate::session_core::lane_commands`]), and a take
//! hands each held message to one page and marks it handed before the page sees it. A page that took messages and went before it said
//! what became of them leaves them unknown (rule 7): a newer page's take marks them `unconfirmed`, and nobody sends them again. A held
//! message the person cancels before main takes it is never handed over, and one main does not take within [`HELD_WAIT`] expires and is
//! never handed over after (item 221f), so a page that comes back late never sends words the person wrote for a moment that has passed.
//!
//! The words are the person's private text: they are kept in this process's memory only (never the journal, a log or a file), only
//! while the window may still need them back (held, not sent, unconfirmed, expired), and are dropped once main has them or the person took them
//! back, with the session when main prunes it, and every lane's at once when the person signs out on purpose (item 377,
//! [`LaneHeld::forget_all`]).

use serde::Serialize;
use std::collections::VecDeque;
use std::time::{Duration, Instant};

/// How long a message waits for main's page to take it (item 221f). Main's page reloads in seconds, and one WebKit loads again after
/// a crash in about as long, so two minutes is many reloads. Past it the message is not handed to main any more: a page that comes back
/// later never sends words the person wrote for a moment that has passed, without them. It reads `expired`, its words stay the
/// person's to put back in the box, and nothing sends it.
pub const HELD_WAIT: Duration = Duration::from_secs(120);

/// The most messages one lane may hold for main at once. A person types them one at a time while main's page reloads, so a handful
/// is plenty; past it a send is refused `full` and its words stay in the window's box.
pub const HELD_PER_LANE: usize = 8;
/// The most records kept of every lane together, the oldest finished one dropped first. A record still held is never dropped: the
/// per-lane limit bounds those.
pub const HELD_KEPT: usize = 64;
/// The longest name of a load of main's page taken, in bytes. Main's page names itself `main-` and a UUID, 41 bytes.
pub const PAGE_MAX: usize = 64;

/// Where one held message is.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HeldState {
    /// Waiting for main's page to take it.
    Held,
    /// Main's page `page` took it and has not said what became of it.
    Going,
    /// Main's page has it: sent, or waiting in its own queue for the turn's end.
    WithMain,
    /// Main's page could not take it (no running chat, an update reserving the app): nothing was sent.
    NotSent,
    /// The page that took it went before it said: it may have been sent, and it is never sent again by itself.
    Unconfirmed,
    /// The person took it back before main took it.
    Cancelled,
    /// Main's page did not take it within [`HELD_WAIT`] (item 221f): nothing was sent, and it is never handed to main after.
    Expired,
}

/// One held message as the window that sent it is told of it: its id, where it is, and its words while the window may need them back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct HeldView {
    pub command_id: String,
    pub state: HeldState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// One held message as main's page takes it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Taken {
    pub session: String,
    pub command_id: String,
    pub text: String,
}

#[derive(Debug)]
struct Record {
    session: String,
    command_id: String,
    state: HeldState,
    /// The load of main's page that took it, while `Going`.
    page: String,
    text: Option<String>,
    /// When it was held, which [`HELD_WAIT`] counts from (item 221f).
    held_at: Instant,
}

/// What became of a held message main took, as main's page says it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HeldOutcome {
    WithMain,
    NotSent,
}

#[derive(Default)]
pub struct LaneHeld {
    records: VecDeque<Record>,
}

impl LaneHeld {
    /// Hold `text` for `session` under `command_id`, whose id the caller recorded before calling. Refused `full` at the lane's limit.
    pub fn hold(&mut self, session: &str, command_id: &str, text: &str) -> Result<(), &'static str> {
        self.hold_at(session, command_id, text, Instant::now())
    }

    /// [`LaneHeld::hold`] at `now`, which its wait counts from.
    pub fn hold_at(&mut self, session: &str, command_id: &str, text: &str, now: Instant) -> Result<(), &'static str> {
        // one that waited too long is no longer held, so it does not count against the lane's limit
        self.expire(now);
        let open = self.records.iter().filter(|r| r.session == session && matches!(r.state, HeldState::Held | HeldState::Going)).count();
        if open >= HELD_PER_LANE {
            return Err("full");
        }
        self.records.push_back(Record { session: session.into(), command_id: command_id.into(), state: HeldState::Held, page: String::new(), text: Some(text.into()), held_at: now });
        self.trim();
        Ok(())
    }

    /// Every message held longer than [`HELD_WAIT`] at `now` and not taken by main is expired (item 221f): never handed to main after,
    /// its words kept for the person to put back. Exactly `HELD_WAIT` is still held. One main took is main's, however long it took.
    pub fn expire(&mut self, now: Instant) {
        for r in self.records.iter_mut().filter(|r| r.state == HeldState::Held) {
            if now.saturating_duration_since(r.held_at) > HELD_WAIT {
                r.state = HeldState::Expired;
            }
        }
    }

    /// Drops the oldest finished records past `HELD_KEPT`. A message still held or going is kept, whatever the count.
    fn trim(&mut self) {
        while self.records.len() > HELD_KEPT {
            let Some(i) = self.records.iter().position(|r| !matches!(r.state, HeldState::Held | HeldState::Going)) else { break };
            self.records.remove(i);
        }
    }

    /// Main's page load `page` takes `session`'s held messages, oldest first, each marked going before it is returned, so no
    /// later take returns it again. A message an older page took and never settled is marked unconfirmed first.
    pub fn take(&mut self, session: &str, page: &str) -> Vec<Taken> {
        // a message that waited past its time is never handed over (item 221f), however late main's page comes back
        self.expire(Instant::now());
        let mut out = Vec::new();
        for r in self.records.iter_mut().filter(|r| r.session == session) {
            match r.state {
                HeldState::Going if r.page != page => r.state = HeldState::Unconfirmed,
                HeldState::Held => {
                    r.state = HeldState::Going;
                    r.page = page.to_string();
                    out.push(Taken { session: r.session.clone(), command_id: r.command_id.clone(), text: r.text.clone().unwrap_or_default() });
                }
                _ => {}
            }
        }
        out
    }

    /// Main's page load `page` says what became of a message it took. Only the page that took it settles it, once; anything else
    /// is ignored and answers false. Once main has it, its words are dropped here.
    pub fn settle(&mut self, session: &str, command_id: &str, page: &str, how: HeldOutcome) -> bool {
        let Some(r) = self.records.iter_mut().find(|r| r.session == session && r.command_id == command_id) else { return false };
        if r.state != HeldState::Going || r.page != page {
            return false;
        }
        match how {
            HeldOutcome::WithMain => {
                r.state = HeldState::WithMain;
                r.text = None;
            }
            HeldOutcome::NotSent => r.state = HeldState::NotSent,
        }
        true
    }

    /// The person takes back a message main has not taken (held), or one that was not sent, not confirmed or expired, from the window that sent it:
    /// it is cancelled, and its words are given back once. One main took (going, with main) or one already taken back is not, and
    /// answers where it is with no words; an id this record does not hold is None.
    pub fn cancel(&mut self, session: &str, command_id: &str) -> Option<HeldView> {
        let r = self.records.iter_mut().find(|r| r.session == session && r.command_id == command_id)?;
        if matches!(r.state, HeldState::Held | HeldState::NotSent | HeldState::Unconfirmed | HeldState::Expired) {
            r.state = HeldState::Cancelled;
            return Some(HeldView { command_id: r.command_id.clone(), state: HeldState::Cancelled, text: r.text.take() });
        }
        Some(HeldView { command_id: r.command_id.clone(), state: r.state.clone(), text: None })
    }

    /// Where each of `session`'s messages is that the window still has to be told of, oldest first: every one but those main has and
    /// those taken back. The words go with those the window may take back.
    pub fn states(&self, session: &str) -> Vec<HeldView> {
        self.records
            .iter()
            .filter(|r| r.session == session && !matches!(r.state, HeldState::WithMain | HeldState::Cancelled))
            .map(|r| HeldView { command_id: r.command_id.clone(), state: r.state.clone(), text: if r.state == HeldState::Going { None } else { r.text.clone() } })
            .collect()
    }

    /// Whether `session` has a message held for main, which main's page takes when it answers.
    #[cfg(test)]
    pub fn any_held(&self, session: &str) -> bool {
        self.records.iter().any(|r| r.session == session && r.state == HeldState::Held)
    }

    /// Forget every record of a session main no longer lists (`keep`, by id), its words with it.
    pub fn prune(&mut self, keep: &[String]) {
        self.records.retain(|r| keep.contains(&r.session));
    }

    /// A deliberate sign-out on main's page (item 377, app/signOutClear.ts): every message a lane's own window held for main goes, with its
    /// words, whatever it waited for. One still held is never handed to a page after it, so a later sign-in never sends the words of the
    /// person who signed out. One a page took and has not settled is that page's to stop (sessions/windowHeld.ts asks the sign-out count
    /// before each send), and its settle then finds no record and changes nothing. The words a window could take back (not sent,
    /// unconfirmed, expired) go too: the same sign-out gives the window's lane back to main, so no window would show them again.
    pub fn forget_all(&mut self) {
        self.records.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_held_message_is_taken_once_by_one_page_and_settled_by_that_page_only() {
        let mut h = LaneHeld::default();
        h.hold("s1", "w-1", "hello").unwrap();
        h.hold("s2", "w-1", "other lane").unwrap();
        assert_eq!(h.states("s1"), [HeldView { command_id: "w-1".into(), state: HeldState::Held, text: Some("hello".into()) }]);
        let taken = h.take("s1", "p7");
        assert_eq!(taken, [Taken { session: "s1".into(), command_id: "w-1".into(), text: "hello".into() }]);
        assert!(h.take("s1", "p7").is_empty(), "a second take, from the same page, hands nothing again");
        assert_eq!(h.states("s1")[0].state, HeldState::Going);
        assert_eq!(h.states("s1")[0].text, None, "words are not shown while main has them in hand");
        assert!(!h.settle("s1", "w-1", "p6", HeldOutcome::WithMain), "another page cannot settle it");
        assert!(h.settle("s1", "w-1", "p7", HeldOutcome::WithMain));
        assert!(!h.settle("s1", "w-1", "p7", HeldOutcome::NotSent), "settled once");
        assert!(h.states("s1").is_empty(), "main has it: the window is told nothing more of it");
        assert_eq!(h.take("s2", "p7").len(), 1, "another lane's message is its own");
    }

    #[test]
    fn a_page_that_took_a_message_and_went_leaves_it_unconfirmed_and_never_handed_again() {
        let mut h = LaneHeld::default();
        h.hold("s1", "w-1", "hello").unwrap();
        assert_eq!(h.take("s1", "p1").len(), 1);
        // main's page reloads before it said what became of it: the newer page is handed nothing, and the message reads unknown
        assert!(h.take("s1", "p2").is_empty());
        assert_eq!(h.states("s1"), [HeldView { command_id: "w-1".into(), state: HeldState::Unconfirmed, text: Some("hello".into()) }]);
        assert!(!h.settle("s1", "w-1", "p1", HeldOutcome::WithMain), "the page that went cannot settle it after");
        assert!(h.take("s1", "p3").is_empty());
    }

    #[test]
    fn a_message_taken_back_before_main_takes_it_is_never_handed_over() {
        let mut h = LaneHeld::default();
        h.hold("s1", "w-1", "hello").unwrap();
        let back = h.cancel("s1", "w-1").unwrap();
        assert_eq!(back, HeldView { command_id: "w-1".into(), state: HeldState::Cancelled, text: Some("hello".into()) });
        assert!(h.take("s1", "p1").is_empty());
        assert_eq!(h.cancel("s1", "w-1").unwrap().text, None, "the words are given back once");
        assert!(h.cancel("s1", "w-2").is_none());
        // one main has in hand is not taken back
        h.hold("s1", "w-3", "again").unwrap();
        h.take("s1", "p1");
        assert_eq!(h.cancel("s1", "w-3").unwrap(), HeldView { command_id: "w-3".into(), state: HeldState::Going, text: None });
        // one main could not take is given back
        h.settle("s1", "w-3", "p1", HeldOutcome::NotSent);
        assert_eq!(h.cancel("s1", "w-3").unwrap().text.as_deref(), Some("again"));
    }

    #[test]
    fn a_lane_holds_at_most_its_limit_and_the_record_drops_only_finished_ones() {
        let mut h = LaneHeld::default();
        for i in 0..HELD_PER_LANE {
            h.hold("s1", &format!("w-{i}"), "x").unwrap();
        }
        assert_eq!(h.hold("s1", "w-over", "x"), Err("full"), "the limit plus one is refused");
        assert!(h.hold("s2", "w-0", "x").is_ok(), "each lane has its own limit");
        // finished records past the overall limit go, oldest first; held ones stay
        for i in 0..HELD_KEPT {
            let s = format!("t{i}");
            h.hold(&s, "w", "x").unwrap();
            h.cancel(&s, "w");
        }
        assert!(h.records.len() <= HELD_KEPT);
        assert_eq!(h.states("s1").len(), HELD_PER_LANE, "every held message of s1 is still there");
    }

    /// Item 221f: a message main's page never takes has an end. At exactly `HELD_WAIT` it still waits; a millisecond past, it is expired:
    /// never handed to a page that comes back later, out of the lane's count, and its words are the person's to put back once.
    #[test]
    fn a_message_main_never_takes_expires_and_is_never_handed_over_late() {
        let mut h = LaneHeld::default();
        let t0 = Instant::now();
        h.hold_at("s1", "w-1", "hello", t0).unwrap();
        h.expire(t0 + HELD_WAIT);
        assert_eq!(h.states("s1")[0].state, HeldState::Held, "the limit itself still waits");
        h.expire(t0 + HELD_WAIT + Duration::from_millis(1));
        assert_eq!(h.states("s1"), [HeldView { command_id: "w-1".into(), state: HeldState::Expired, text: Some("hello".into()) }]);
        assert!(h.take("s1", "p9").is_empty(), "a page that comes back late is handed nothing");
        assert!(!h.any_held("s1"));
        // the lane's limit counts only what still waits
        for i in 0..HELD_PER_LANE {
            h.hold_at("s1", &format!("w-n{i}"), "x", t0 + HELD_WAIT * 2).unwrap();
        }
        assert_eq!(h.hold_at("s1", "w-over", "x", t0 + HELD_WAIT * 2), Err("full"));
        // one main took is main's however long it takes
        h.take("s1", "p9");
        h.expire(t0 + HELD_WAIT * 10);
        assert!(h.states("s1").iter().filter(|v| v.command_id.starts_with("w-n")).all(|v| v.state == HeldState::Going));
        // and the expired one's words go back once
        assert_eq!(h.cancel("s1", "w-1").unwrap().text.as_deref(), Some("hello"));
        assert_eq!(h.cancel("s1", "w-1").unwrap().text, None);
    }

    /// Item 377: a deliberate sign-out forgets every held message of every lane, and its words. None is handed to a page after it, the
    /// page that took some before it settles none of them, no window is told of one or given its words back, and a lane holds again from
    /// empty.
    #[test]
    fn a_deliberate_sign_out_forgets_every_held_message_and_its_words() {
        let mut h = LaneHeld::default();
        h.hold("s1", "w-1", "taken words").unwrap();
        h.hold("s1", "w-2", "not sent words").unwrap();
        assert_eq!(h.take("s1", "p1").len(), 2);
        assert!(h.settle("s1", "w-2", "p1", HeldOutcome::NotSent));
        h.hold("s1", "w-3", "held words").unwrap();
        h.hold("s2", "w-1", "another lane's words").unwrap();
        h.forget_all();
        assert!(h.records.is_empty(), "no record keeps a word");
        assert!(h.take("s1", "p2").is_empty() && h.take("s2", "p2").is_empty(), "nothing is handed to a page after the sign-out");
        assert!(!h.settle("s1", "w-1", "p1", HeldOutcome::WithMain), "the page that took one before it settles nothing");
        assert!(h.states("s1").is_empty() && h.states("s2").is_empty(), "no window is told of one");
        assert!(h.cancel("s1", "w-2").is_none() && h.cancel("s1", "w-3").is_none(), "no words are given back");
        for i in 0..HELD_PER_LANE {
            h.hold("s1", &format!("n-{i}"), "x").unwrap();
        }
        assert_eq!(h.take("s1", "p2").len(), HELD_PER_LANE, "the lane holds again, from empty");
    }

    #[test]
    fn a_pruned_session_forgets_its_messages_and_their_words() {
        let mut h = LaneHeld::default();
        h.hold("s1", "w-1", "private words").unwrap();
        h.hold("s2", "w-1", "kept").unwrap();
        h.prune(&["s2".into()]);
        assert!(h.states("s1").is_empty() && !h.any_held("s1"));
        assert!(h.any_held("s2"));
    }
}
