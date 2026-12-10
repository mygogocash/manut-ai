//! What a lane's own window sent and stopped through the core (item 221d), and the receipts it was given. A window's send names a
//! command id of its own, recorded here before the message is held for main (item 221e, `lane_held.rs`), so the same id sent again (a
//! retry of a call whose answer was lost, a double press that reached the shell twice) is answered with the first one's receipt and
//! never holds a second message.
//! A press whose first call is still going is told so, and sends nothing either.
//!
//! The record is the shell's memory of this run only: a send is never sent again from it, by the shell or the window, and a window
//! that lost a receipt says it could not confirm the send, and lets the person press Send again knowingly, under a new id.

use serde::Serialize;
use std::collections::{HashMap, VecDeque};

/// The most receipts kept, oldest dropped first. A window sends one message at a time, and keeps a command id for one press, so
/// this is far more than any window can still be asking about; past it, a forgotten id is a new send, which the window never makes
/// by itself.
pub const LANE_COMMANDS: usize = 256;
/// The longest command id taken, in bytes. The window's ids are `window-` and a UUID, 43 bytes.
pub const COMMAND_ID_MAX: usize = 128;
/// The most a window's message may hold, in UTF-8 bytes. The window's box holds 20,000 UTF-16 units (`MAX_DRAFT_CHARS` in
/// `windows/laneActions.ts`), and one unit is at most three bytes, so every message the box can hold fits.
pub const LANE_SEND_BYTES: usize = 60_000;

/// What the core said of a window's send or stop. `held` (item 221e): the message waits for main's page, which sends it through its own
/// send ([`crate::session_core::lane_held`]). `refused` changed nothing; its `code` says why: `invalid` (no id, an id too long, no
/// words, too many), `full` (the lane holds as many messages as it may), `not_running` (a stop with no turn to stop), `ended` (a stop
/// naming a turn that has ended, while another runs), `in_progress` (the same id's first call is still going), `not_shown` (the window
/// no longer shows the lane), `gone` (the lane has no running chat) and `not_taken` (the chat refused the input, so the agent never
/// got it).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum LaneReceipt {

    Held,
    Stopped,
    Refused { code: String },
}

impl LaneReceipt {
    pub fn refused(code: &str) -> LaneReceipt {
        LaneReceipt::Refused { code: code.into() }
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Entry {
    Going,
    Done(LaneReceipt),
}

/// The record, keyed by the session and the command id, so two lanes' ids never meet.
#[derive(Default)]
pub struct LaneCommands {
    by_id: HashMap<(String, String), Entry>,
    order: VecDeque<(String, String)>,
}

/// Where a command id stands when a call names it.
#[derive(Debug, PartialEq)]
pub enum Begun {
    /// New: recorded as going, and the caller sends it and then says how it ended ([`LaneCommands::finish`]).
    New,
    /// Seen before: this is the answer, and nothing is sent.
    Seen(LaneReceipt),
}

impl LaneCommands {
    /// Records `command_id` of `session` as going, before anything is sent, or gives what it was answered. An id whose first call
    /// is still going is answered `in_progress`.
    pub fn begin(&mut self, session: &str, command_id: &str) -> Begun {
        let key = (session.to_string(), command_id.to_string());
        match self.by_id.get(&key) {
            Some(Entry::Done(r)) => return Begun::Seen(r.clone()),
            Some(Entry::Going) => return Begun::Seen(LaneReceipt::refused("in_progress")),
            None => {}
        }
        self.by_id.insert(key.clone(), Entry::Going);
        self.order.push_back(key);
        while self.order.len() > LANE_COMMANDS {
            if let Some(old) = self.order.pop_front() {
                self.by_id.remove(&old);
            }
        }
        Begun::New
    }

    /// How `command_id`'s send ended. An id dropped meanwhile by the limit is not recorded again.
    pub fn finish(&mut self, session: &str, command_id: &str, receipt: LaneReceipt) {
        if let Some(e) = self.by_id.get_mut(&(session.to_string(), command_id.to_string())) {
            *e = Entry::Done(receipt);
        }
    }

    /// Whether a call is refused before it is recorded: an id the record cannot keep, or words the window could not have sent.
    pub fn invalid(command_id: &str, text: &str) -> bool {
        command_id.is_empty() || command_id.len() > COMMAND_ID_MAX || text.trim().is_empty() || text.len() > LANE_SEND_BYTES
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_id_is_recorded_before_it_is_sent_and_answered_once() {
        let mut r = LaneCommands::default();
        assert_eq!(r.begin("s1", "w-1"), Begun::New);
        assert_eq!(r.begin("s1", "w-1"), Begun::Seen(LaneReceipt::refused("in_progress")), "a second call while the first goes sends nothing");
        r.finish("s1", "w-1", LaneReceipt::Held);
        assert_eq!(r.begin("s1", "w-1"), Begun::Seen(LaneReceipt::Held));
        assert_eq!(r.begin("s2", "w-1"), Begun::New, "another lane's id is its own");
    }

    #[test]
    fn the_record_keeps_at_most_its_limit_dropping_the_oldest() {
        let mut r = LaneCommands::default();
        for i in 0..=LANE_COMMANDS {
            assert_eq!(r.begin("s1", &format!("w-{i}")), Begun::New);
            r.finish("s1", &format!("w-{i}"), LaneReceipt::Held);
        }
        assert_eq!(r.by_id.len(), LANE_COMMANDS);
        assert_eq!(r.begin("s1", &format!("w-{LANE_COMMANDS}")), Begun::Seen(LaneReceipt::Held), "the newest is kept");
        // the oldest went: its finish records nothing, and its id is new again (never sent again by anyone by itself)
        r.finish("s1", "w-0", LaneReceipt::Held);
        assert!(!r.by_id.contains_key(&("s1".into(), "w-0".into())));
    }

    #[test]
    fn ids_and_words_past_their_limits_are_refused() {
        assert!(LaneCommands::invalid("", "hi"));
        assert!(LaneCommands::invalid(&"x".repeat(COMMAND_ID_MAX + 1), "hi"));
        assert!(!LaneCommands::invalid(&"x".repeat(COMMAND_ID_MAX), "hi"));
        assert!(LaneCommands::invalid("w-1", "  \n"));
        assert!(!LaneCommands::invalid("w-1", &"a".repeat(LANE_SEND_BYTES)));
        assert!(LaneCommands::invalid("w-1", &"a".repeat(LANE_SEND_BYTES + 1)));
        // measured in bytes: 20,000 three-byte characters are the most the box holds, and fit
        assert!(!LaneCommands::invalid("w-1", &"\u{0E01}".repeat(20_000)));
    }
}
