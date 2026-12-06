//! What the core does itself when a chat's turn ends (item 219): it keeps the turn's Rewind point (`turn_files.rs`'s `end`,
//! which the page used to ask for as it heard the end) and raises the page's work in the outbox ([`super::outbox`]). Both
//! happen on the chat's reader, before the end reaches any page, so they happen whether or not a page listens, and once.

use super::outbox::{Kind, Outbox};
use std::sync::Arc;

/// Keeps a session's files as its turn left them (`turn_files::Book::end`), given the page's SESSIONS id.
pub type Rewind = Box<dyn Fn(&str) + Send + Sync>;

pub struct TurnEnd {
    pub outbox: Arc<Outbox>,
    rewind: Option<Rewind>,
}

impl TurnEnd {
    pub fn new(outbox: Arc<Outbox>, rewind: Option<Rewind>) -> TurnEnd {
        TurnEnd { outbox, rewind }
    }

    /// Session `session`'s turn ended at ordinal `turn` with `outcome`. The Rewind point is kept first, so a page that sends the
    /// next message after hearing this end always snapshots after it, as the page's own queue of those calls did. Then the
    /// effects only the page can run are raised: the finished mark, the agent's title and the branch read again, and a title
    /// run for an answer that finished (as the page ran them, `sessions.ts`). Returns their ids, which the end carries to the page.
    ///
    /// `replayed`: the end comes from a history the daemon replays to a page that attaches, not from the agent now. The session's
    /// files then are not the files at that end, so no Rewind point is taken (it would replace the real one). Its work is still
    /// raised: raising is idempotent by session, turn and kind, and an end that came while the app was closed is heard here
    /// first and must still be worked once.
    pub fn ended(&self, session: &str, turn: u64, outcome: &str, replayed: bool) -> Vec<String> {
        if let Some(keep) = self.rewind.as_ref().filter(|_| !replayed) {
            keep(session);
        }
        let mut kinds = vec![Kind::Finished, Kind::AgentTitle, Kind::Branch];
        if outcome == "done" {
            kinds.push(Kind::TitleRun);
        }
        self.outbox.raise(session, turn, outcome, &kinds)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn a_turns_end_keeps_its_rewind_point_before_it_raises_the_pages_work() {
        let outbox = Arc::new(Outbox::default());
        let order: Arc<Mutex<Vec<String>>> = Arc::default();
        let (o2, b2) = (order.clone(), outbox.clone());
        let te = TurnEnd::new(outbox.clone(), Some(Box::new(move |s: &str| {
            // when the Rewind point is kept, nothing of the turn is in the outbox yet
            o2.lock().unwrap().push(format!("rewind {s} {}", b2.holds(s, 3)));
        })));
        let ids = te.ended("s1", 3, "done", false);
        assert_eq!(*order.lock().unwrap(), ["rewind s1 false"]);
        assert_eq!(ids.len(), 4);
        let kinds: Vec<Kind> = outbox.take("main", "s1").iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Finished, Kind::AgentTitle, Kind::Branch, Kind::TitleRun]);
    }

    #[test]
    fn an_end_replayed_from_history_takes_no_rewind_point_but_still_raises_its_work_once() {
        let outbox = Arc::new(Outbox::default());
        let kept: Arc<Mutex<u32>> = Arc::default();
        let k2 = kept.clone();
        let te = TurnEnd::new(outbox.clone(), Some(Box::new(move |_: &str| *k2.lock().unwrap() += 1)));
        let first = te.ended("s1", 3, "done", true);
        assert_eq!(*kept.lock().unwrap(), 0, "the files now are not the files at that end");
        // the same end heard again changes nothing
        assert_eq!(te.ended("s1", 3, "done", true), first);
        assert_eq!(outbox.take("main", "s1").len(), 4, "the work is raised once");
    }

    #[test]
    fn a_turn_that_did_not_finish_runs_no_title() {
        let te = TurnEnd::new(Arc::new(Outbox::default()), None);
        te.ended("s1", 3, "interrupted", false);
        let kinds: Vec<Kind> = te.outbox.take("main", "s1").iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Finished, Kind::AgentTitle, Kind::Branch]);
    }
}
