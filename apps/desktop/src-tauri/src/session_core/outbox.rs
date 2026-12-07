//! The outbox of a turn's end (item 219, the study `docs/session-core-rust.md`, sections 2 and 4).
//!
//! When a chat's turn ends, the page has work to do that only it can do: mark the row finished and say so, read the agent's
//! title and the branch, run a title, and later the cards a turn raises (Start helpers, a reach) and a workflow's next step.
//! Until now that work ran in the page as it heard the turn end, so a turn that ended while the page was reloading ran none of
//! it, and row 213 could only say so. The core now raises each piece of that work as an effect here when the turn ends, and a
//! page takes it from here, each once, by one page, never on a replay.
//!
//! The rules, by what an effect does ([`Class`]):
//!
//! - The core marks an effect taken, with the page that took it, before handing it over, and forgets it when that page says it
//!   is done. An effect no page took is taken by the next page that asks.
//! - An effect taken and not done when its page went is uncertain. One that only reads or records what is already so
//!   ([`Class::Reads`]: the finished mark, the agent's title, the branch, a title run, a lane's test lines, a pull request's
//!   link) waits to be taken again, since running it twice changes nothing. One that acts ([`Class::Acts`]: a workflow's next
//!   step) is never run again by itself: it is handed to the next page as [`State::Uncertain`], which offers it to the person,
//!   the rule `DaemonLaneAsks` keeps for an uncertain delivery.
//! - A card the person presses ([`Class::Card`]: Start helpers, a reach) is done only when the person settles it, so every page
//!   that loads is handed it again, under the same id, until then. Its answer is decided here once ([`Outbox::settle`]), with a
//!   receipt per command id as row 216's asks have, and only then carried out by the page that settled it; a carrying-out that
//!   page did not finish is handed on as uncertain, said on the card, and never repeated by itself.
//!
//! Effects live in memory for one run of the app's process: the chats they belong to do too, and a restart starts them again.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::Mutex;

/// The most effects one session holds. A page takes a turn's effects as the turn ends, so more wait only when many turns end
/// while no page listens; past it the oldest that only read go first, since a newer read of the same thing replaces them.
pub const SESSION_EFFECTS: usize = 64;
/// The most effects held in all.
pub const TOTAL_EFFECTS: usize = 4096;
/// How many settled cards' receipts are kept, as row 216 keeps its answers' (a press asked again within moments).
const RECEIPTS: usize = 512;
/// The longest command id kept for a receipt; a longer one is refused before it reaches the cache.
const COMMAND_ID_MAX: usize = 128;
/// How many completed effects' ids are remembered, so a turn end heard again (a daemon replay after the effects were done) does
/// not raise them a second time.
const COMPLETED: usize = 4096;

/// One piece of a turn's end work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// The row's finished mark, and the notification for a turn no page heard end.
    Finished,
    /// Read the agent's own title of the conversation.
    AgentTitle,
    /// Read the branch of the chat's folder again.
    Branch,
    /// Run a title for a chat with none (`wantsTitle` skips it once there is one).
    TitleRun,
    /// A lane's test lines, read from the turn's output.
    TestLines,
    /// A pull request the chat opened, linked again (`link` records the same request again).
    PullLink,
    /// A workflow's next step.
    WorkflowStep,
    /// The Start helpers card under a lead lane's answer.
    StartHelpers,
    /// Kit's reach card.
    Reach,
}

/// What an effect does, which decides what happens to it when its page goes before it is done.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Class {
    Reads,
    Acts,
    Card,
}

impl Kind {
    pub fn class(self) -> Class {
        match self {
            Kind::Finished | Kind::AgentTitle | Kind::Branch | Kind::TitleRun | Kind::TestLines | Kind::PullLink => Class::Reads,
            Kind::WorkflowStep => Class::Acts,
            Kind::StartHelpers | Kind::Reach => Class::Card,
        }
    }
}

/// Where an effect stands, as the page that takes it is told.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Handed to this page now: run it (or, for a card, show it) and say when it is done.
    Taken,
    /// A page took it and went before saying it was done, and it acts (or a card's carrying-out was cut short): offer it to the
    /// person, never run it by itself.
    Uncertain,
}

/// An effect as `core_outbox_take` hands it to a page.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Effect {
    /// `<session>:<turn>:<kind>`, the same on every page that is handed it, so a second showing replaces the first.
    pub id: String,
    /// The page's SESSIONS id.
    pub session: String,
    /// The ordinal of the turn's end in its chat (`chat_seq`).
    pub turn: u64,
    pub kind: Kind,
    pub class: Class,
    /// How the turn ended (`done`, `interrupted`, `error`).
    pub outcome: String,
    pub state: State,
    /// What a card needs to be drawn again, as the page posted it.
    #[cfg_attr(test, ts(type = "unknown"))]
    pub payload: Option<Value>,
    /// A card's answer, once settled.
    pub answer: Option<String>,
}

/// `core_outbox_settle`'s answer for a card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Receipt {
    /// This press decided the card: carry out `answer`.
    Accepted { answer: String },
    /// Not decided by this press: `already_decided` (with the answer that was), `not_found` or `not_a_card`.
    Refused { code: String, answer: Option<String> },
}

#[derive(Debug, Clone, PartialEq)]
enum Held {
    Waiting,
    Taken(String),
    Uncertain,
    /// A card handed to page `.0`, which has not settled it.
    Shown(String),
    /// A card settled with `.0`, carried out by page `.1` (none once that page went: then uncertain, never run again).
    Decided(String, Option<String>),
}

#[derive(Debug, Clone)]
struct Item {
    session: String,
    turn: u64,
    kind: Kind,
    outcome: String,
    payload: Option<Value>,
    held: Held,
    /// When it was raised among every effect, so a session's effects come out in the order their turns ended and were raised.
    order: u64,
}

#[derive(Default)]
struct Inner {
    items: BTreeMap<String, Item>,
    next: u64,
    receipts: HashMap<String, Receipt>,
    receipt_order: VecDeque<String>,
    /// The ids of effects a page finished, oldest first. `done` removes an effect, so without this a replayed end would find
    /// nothing held and raise its work again.
    completed: HashSet<String>,
    completed_order: VecDeque<String>,
}

/// The outbox. One per app, shared by every chat's recorder and the page's commands.
#[derive(Default)]
pub struct Outbox {
    inner: Mutex<Inner>,
}

fn effect_id(session: &str, turn: u64, kind: Kind) -> String {
    let kind = serde_json::to_value(kind).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
    format!("{session}:{turn}:{kind}")
}

impl Outbox {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Session `session`'s turn ending at ordinal `turn` with `outcome` raises `kinds`. Raising the same effect again changes
    /// nothing, so an end the core sees twice is still worked once. Returns the ids, in the order given.
    pub fn raise(&self, session: &str, turn: u64, outcome: &str, kinds: &[Kind]) -> Vec<String> {
        let mut g = self.lock();
        let ids = kinds.iter().map(|k| Self::put(&mut g, session, turn, *k, outcome, None)).collect();
        Self::bound(&mut g, session);
        ids
    }

    /// A page puts what only it can work out of a turn into the outbox: a card with what it needs to be drawn again (Start helpers,
    /// a reach), or an effect that acts (a workflow's next step). It is held to the same rules as the core's own, so a reload shows
    /// the card again and never runs the step twice. A second post of the same effect keeps the first.
    pub fn post(&self, session: &str, turn: u64, kind: Kind, outcome: &str, payload: Option<Value>) -> String {
        let mut g = self.lock();
        let id = Self::put(&mut g, session, turn, kind, outcome, payload);
        Self::bound(&mut g, session);
        id
    }

    fn put(g: &mut Inner, session: &str, turn: u64, kind: Kind, outcome: &str, payload: Option<Value>) -> String {
        let id = effect_id(session, turn, kind);
        if !g.items.contains_key(&id) && !g.completed.contains(&id) {
            g.next += 1;
            let order = g.next;
            g.items.insert(id.clone(), Item { session: session.to_string(), turn, kind, outcome: outcome.to_string(), payload, held: Held::Waiting, order });
        }
        id
    }

    /// Past a bound, the oldest effects that only read go first (a newer read replaces them), then the oldest of any class but a
    /// card the person has not settled, which is never dropped while the session's other effects can make room.
    fn bound(g: &mut Inner, session: &str) {
        loop {
            // over the session's own bound, only its effects go; over the bound in all, any session's
            let own = g.items.values().filter(|i| i.session == session).count() > SESSION_EFFECTS;
            if !own && g.items.len() <= TOTAL_EFFECTS {
                break;
            }
            let pick = |want: &dyn Fn(&Item) -> bool| g.items.iter().filter(|(_, i)| (!own || i.session == session) && want(i)).min_by_key(|(_, i)| i.order).map(|(id, _)| id.clone());
            let gone = pick(&|i| i.kind.class() == Class::Reads).or_else(|| pick(&|i| i.kind.class() != Class::Card)).or_else(|| pick(&|_| true));
            let Some(id) = gone else { break };
            g.items.remove(&id);
        }
    }

    /// Page `page` takes session `session`'s effects: each that waits is marked taken by it and handed over; each that is
    /// uncertain is handed over to be offered; each card the person has not settled is handed over to be shown, once to each page;
    /// a card settled and not carried out by a page that went is handed over as uncertain. An effect this page already holds is
    /// not handed over again, so a page that asks twice runs nothing twice.
    pub fn take(&self, page: &str, session: &str) -> Vec<Effect> {
        self.take_with(page, session, false)
    }

    /// `take` for a page whose last take got no answer: it cannot know whether the core marked effects taken before the reply was
    /// lost, so what only reads and this page already holds is handed over again. Such work is safe to run twice (it reads or
    /// records what is already so); what acts is never handed over again here, since a second run could act twice.
    pub fn retake(&self, page: &str, session: &str) -> Vec<Effect> {
        self.take_with(page, session, true)
    }

    fn take_with(&self, page: &str, session: &str, again: bool) -> Vec<Effect> {
        let mut g = self.lock();
        let mut out = Vec::new();
        for (id, item) in g.items.iter_mut().filter(|(_, i)| i.session == session) {
            let card = item.kind.class() == Class::Card;
            let state = match &item.held {
                Held::Waiting if card => {
                    item.held = Held::Shown(page.to_string());
                    State::Taken
                }
                Held::Waiting => {
                    item.held = Held::Taken(page.to_string());
                    State::Taken
                }
                Held::Uncertain => State::Uncertain,
                Held::Decided(_, None) => State::Uncertain,
                Held::Taken(p) if again && p == page && !card && item.kind.class() == Class::Reads => State::Taken,
                Held::Taken(_) | Held::Shown(_) | Held::Decided(_, Some(_)) => continue,
            };
            let answer = match &item.held {
                Held::Decided(a, _) => Some(a.clone()),
                _ => None,
            };
            out.push((item.turn, item.order, Effect { id: id.clone(), session: item.session.clone(), turn: item.turn, kind: item.kind, class: item.kind.class(), outcome: item.outcome.clone(), state, payload: item.payload.clone(), answer }));
        }
        out.sort_by_key(|(turn, order, _)| (*turn, *order));
        out.into_iter().map(|(_, _, e)| e).collect()
    }

    /// Page `page` has run (or carried out, or the person dismissed) the effects `ids`. Only an effect this page holds, an
    /// uncertain one, or a settled card this page carries out can be done; a card the person has not settled stays, since it is
    /// done only when settled. Returns how many went.
    pub fn done(&self, page: &str, ids: &[String]) -> usize {
        let mut g = self.lock();
        let mut n = 0;
        for id in ids {
            let finished = match g.items.get(id).map(|i| &i.held) {
                Some(Held::Taken(p)) => p == page,
                Some(Held::Uncertain) | Some(Held::Decided(_, None)) => true,
                Some(Held::Decided(_, Some(p))) => p == page,
                _ => false,
            };
            if finished {
                g.items.remove(id);
                if g.completed.insert(id.clone()) {
                    g.completed_order.push_back(id.clone());
                    while g.completed_order.len() > COMPLETED {
                        if let Some(old) = g.completed_order.pop_front() {
                            g.completed.remove(&old);
                        }
                    }
                }
                n += 1;
            }
        }
        n
    }

    /// Page `page` has gone (main's page began loading another, `PageLoadEvent::Started`) before saying it finished what it
    /// held. What only reads waits for the next page; what acts becomes uncertain; a card goes back to wait for the next page
    /// to show it; a settled card's carrying-out that page had not finished becomes uncertain.
    pub fn page_gone(&self, page: &str) {
        let mut g = self.lock();
        for item in g.items.values_mut() {
            item.held = match std::mem::replace(&mut item.held, Held::Waiting) {
                Held::Taken(p) if p == page => if item.kind.class() == Class::Reads { Held::Waiting } else { Held::Uncertain },
                Held::Shown(p) if p == page => Held::Waiting,
                Held::Decided(a, Some(p)) if p == page => Held::Decided(a, None),
                other => other,
            };
        }
    }

    /// The person answered card `id` with `answer`, by press `command_id`, on page `page`. Decided here once: the first press is
    /// accepted and its page carries the answer out; every other is refused with the answer that was decided. The same command id
    /// gets the same receipt and changes nothing.
    pub fn settle(&self, page: &str, id: &str, command_id: &str, answer: &str) -> Receipt {
        let mut g = self.lock();
        let known = !command_id.is_empty() && command_id.len() <= COMMAND_ID_MAX;
        if known {
            if let Some(r) = g.receipts.get(command_id) {
                return r.clone();
            }
        }
        let receipt = match g.items.get_mut(id) {
            None => Receipt::Refused { code: "not_found".into(), answer: None },
            Some(item) if item.kind.class() != Class::Card => Receipt::Refused { code: "not_a_card".into(), answer: None },
            Some(item) => match &item.held {
                Held::Decided(a, _) => Receipt::Refused { code: "already_decided".into(), answer: Some(a.clone()) },
                _ => {
                    item.held = Held::Decided(answer.to_string(), Some(page.to_string()));
                    Receipt::Accepted { answer: answer.to_string() }
                }
            },
        };
        if known {
            g.receipts.insert(command_id.to_string(), receipt.clone());
            g.receipt_order.push_back(command_id.to_string());
            while g.receipt_order.len() > RECEIPTS {
                if let Some(old) = g.receipt_order.pop_front() {
                    g.receipts.remove(&old);
                }
            }
        }
        receipt
    }

    /// Whether any effect of session `session`'s turn `turn` is still held: a turn end the page has not finished working, which a
    /// replay past the bound must still bring (`agent_chat/adopt.rs`).
    pub fn holds(&self, session: &str, turn: u64) -> bool {
        self.lock().items.values().any(|i| i.session == session && i.turn == turn)
    }

    /// Forget the effects of every session but those in `keep`: the page no longer lists their rows (with `journal_prune`).
    pub fn prune(&self, keep: &[String]) {
        let mut g = self.lock();
        g.items.retain(|_, i| keep.contains(&i.session));
        // an id is `<session>:<turn>:<kind>` and a session id has no colon, so the session is what precedes the first one
        let kept = |id: &String| id.split(':').next().is_some_and(|s| keep.iter().any(|k| k == s));
        g.completed.retain(|id| kept(id));
        g.completed_order.retain(|id| kept(id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const BASE: [Kind; 4] = [Kind::Finished, Kind::AgentTitle, Kind::Branch, Kind::TitleRun];

    fn kinds(v: &[Effect]) -> Vec<Kind> {
        v.iter().map(|e| e.kind).collect()
    }

    #[test]
    fn a_page_whose_take_was_lost_gets_its_reading_work_again_and_never_acting_work() {
        let o = Outbox::default();
        o.raise("s1", 4, "done", &BASE);
        let first = o.take("main", "s1");
        assert!(!first.is_empty());
        assert!(o.take("main", "s1").is_empty(), "a plain second take still hands nothing over");
        let again = o.retake("main", "s1");
        let reads: Vec<Kind> = first.iter().filter(|e| e.class == Class::Reads).map(|e| e.kind).collect();
        assert_eq!(kinds(&again), reads, "what only reads comes back for the page that held it");
        assert!(o.retake("second", "s1").is_empty(), "another page is handed nothing");
    }

    #[test]
    fn a_turns_effects_are_taken_once_by_one_page() {
        let o = Outbox::default();
        let ids = o.raise("s1", 4, "done", &BASE);
        assert_eq!(ids.len(), 4);
        let got = o.take("main", "s1");
        assert_eq!(kinds(&got), BASE);
        assert!(got.iter().all(|e| e.state == State::Taken && e.turn == 4 && e.outcome == "done"));
        assert!(o.take("main", "s1").is_empty(), "the same page asking again is handed nothing");
        assert!(o.take("second", "s1").is_empty(), "nor is another page while it is taken");
        assert_eq!(o.done("main", &ids), 4);
        assert!(o.take("main", "s1").is_empty());
        assert!(!o.holds("s1", 4));
    }

    #[test]
    fn raising_the_same_end_again_changes_nothing() {
        let o = Outbox::default();
        o.raise("s1", 4, "done", &BASE);
        o.take("main", "s1");
        o.raise("s1", 4, "done", &BASE);
        assert!(o.take("main", "s1").is_empty(), "a taken effect is not raised again as waiting");
    }

    #[test]
    fn an_end_heard_again_after_its_effects_were_done_raises_nothing() {
        let o = Outbox::default();
        let ids = o.raise("s1", 3, "done", &BASE);
        o.take("main", "s1");
        assert_eq!(o.done("main", &ids), 4);
        // the same turn end replayed once the entries are gone
        assert_eq!(o.raise("s1", 3, "done", &BASE), ids, "the ids still come back for the end to carry");
        assert!(o.take("main", "s1").is_empty(), "work the page finished is not handed over again");
        // a turn end the core has not seen is still raised
        o.raise("s1", 2, "done", &BASE);
        assert_eq!(o.take("main", "s1").len(), 4);
    }

    #[test]
    fn effects_no_page_took_go_to_the_next_page_in_the_order_their_turns_ended() {
        let o = Outbox::default();
        o.raise("s1", 10, "done", &[Kind::Finished]);
        o.raise("s1", 9, "error", &[Kind::Finished]);
        o.raise("s2", 3, "done", &[Kind::Finished]);
        let got = o.take("main", "s1");
        assert_eq!(got.iter().map(|e| e.turn).collect::<Vec<_>>(), [9, 10]);
        assert_eq!(got[0].outcome, "error");
    }

    #[test]
    fn a_page_that_goes_before_done_leaves_reads_to_run_again_and_acts_to_be_offered() {
        let o = Outbox::default();
        o.raise("s1", 4, "done", &BASE);
        o.post("s1", 4, Kind::WorkflowStep, "done", Some(json!({"step": 2})));
        let first = o.take("main", "s1");
        assert_eq!(first.len(), 5);
        // the page did the finished mark only, then went
        o.done("main", &[first[0].id.clone()]);
        o.page_gone("main");
        let again = o.take("main", "s1");
        let reads: Vec<&Effect> = again.iter().filter(|e| e.class == Class::Reads).collect();
        assert_eq!(reads.iter().map(|e| e.kind).collect::<Vec<_>>(), [Kind::AgentTitle, Kind::Branch, Kind::TitleRun]);
        assert!(reads.iter().all(|e| e.state == State::Taken), "what only reads runs again");
        let step = again.iter().find(|e| e.kind == Kind::WorkflowStep).unwrap();
        assert_eq!(step.state, State::Uncertain, "what acts is offered, never run again");
        assert_eq!(step.payload, Some(json!({"step": 2})));
        // an uncertain step is offered to every page until the person settles it either way
        o.page_gone("main");
        assert_eq!(o.take("main", "s1").iter().filter(|e| e.kind == Kind::WorkflowStep).count(), 1);
        assert_eq!(o.done("main", &[step.id.clone()]), 1);
        assert!(o.take("main", "s1").iter().all(|e| e.kind != Kind::WorkflowStep));
    }

    #[test]
    fn another_page_going_leaves_this_pages_effects_alone() {
        let o = Outbox::default();
        o.raise("s1", 4, "done", &[Kind::Finished]);
        o.take("main", "s1");
        o.page_gone("second");
        assert!(o.take("main", "s1").is_empty());
        assert_eq!(o.done("second", &[effect_id("s1", 4, Kind::Finished)]), 0, "only the page that took it says it is done");
    }

    #[test]
    fn a_card_is_shown_on_every_page_until_the_person_settles_it_and_decided_once() {
        let o = Outbox::default();
        let id = o.post("s1", 4, Kind::StartHelpers, "done", Some(json!({"helpers": ["a", "b"]})));
        let shown = o.take("main", "s1");
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].state, State::Taken);
        // drawing it is not settling it: a done before the press is refused
        assert_eq!(o.done("main", &[id.clone()]), 0);
        assert!(o.take("main", "s1").is_empty(), "shown once to a page");
        o.page_gone("main");
        let again = o.take("main", "s1");
        assert_eq!(again.len(), 1, "every page that loads shows it again");
        assert_eq!(again[0].id, id, "under the same id");
        assert_eq!(again[0].payload, Some(json!({"helpers": ["a", "b"]})));
        // two presses at once (the card and a second surface): one decides, the other hears what was decided
        let a = o.settle("main", &id, "press-1", "start");
        let b = o.settle("main", &id, "press-2", "dismiss");
        assert_eq!(a, Receipt::Accepted { answer: "start".into() });
        assert_eq!(b, Receipt::Refused { code: "already_decided".into(), answer: Some("start".into()) });
        // the same press sent again gets its receipt and changes nothing
        assert_eq!(o.settle("main", &id, "press-1", "start"), a);
        assert_eq!(o.done("main", &[id.clone()]), 1, "carried out by the page that settled it");
        assert!(o.take("main", "s1").is_empty());
    }

    #[test]
    fn a_settled_card_whose_carrying_out_was_cut_short_is_said_and_never_repeated() {
        let o = Outbox::default();
        let id = o.post("s1", 4, Kind::Reach, "done", None);
        o.take("main", "s1");
        o.settle("main", &id, "press-1", "send");
        o.page_gone("main");
        let got = o.take("main", "s1");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].state, State::Uncertain);
        assert_eq!(got[0].answer.as_deref(), Some("send"));
        // it is never decided a second time
        assert_eq!(o.settle("main", &id, "press-2", "send"), Receipt::Refused { code: "already_decided".into(), answer: Some("send".into()) });
        assert_eq!(o.done("main", &[id]), 1);
    }

    #[test]
    fn only_a_card_is_settled() {
        let o = Outbox::default();
        let ids = o.raise("s1", 4, "done", &[Kind::Finished]);
        assert_eq!(o.settle("main", &ids[0], "p", "yes"), Receipt::Refused { code: "not_a_card".into(), answer: None });
        assert_eq!(o.settle("main", "s1:9:reach", "q", "yes"), Receipt::Refused { code: "not_found".into(), answer: None });
        // an oversized command id is answered but never cached
        let card = o.post("s1", 5, Kind::Reach, "done", None);
        let long = "x".repeat(COMMAND_ID_MAX + 1);
        assert!(matches!(o.settle("main", &card, &long, "send"), Receipt::Accepted { .. }));
        assert!(!o.lock().receipts.contains_key(&long));
    }

    #[test]
    fn past_the_bound_the_oldest_reads_go_and_an_unsettled_card_stays() {
        let o = Outbox::default();
        let card = o.post("s1", 1, Kind::StartHelpers, "done", None);
        for turn in 2..(2 + SESSION_EFFECTS as u64) {
            o.raise("s1", turn, "done", &[Kind::Branch]);
        }
        let all = o.take("main", "s1");
        assert_eq!(all.len(), SESSION_EFFECTS);
        assert!(all.iter().any(|e| e.id == card), "the card the person has not settled is kept");
        assert!(!all.iter().any(|e| e.turn == 2), "the oldest read went");
    }

    #[test]
    fn pruning_drops_only_the_sessions_the_page_no_longer_lists() {
        let o = Outbox::default();
        o.raise("s1", 1, "done", &[Kind::Finished]);
        o.raise("s2", 1, "done", &[Kind::Finished]);
        o.prune(&["s2".to_string()]);
        assert!(o.take("main", "s1").is_empty());
        assert_eq!(o.take("main", "s2").len(), 1);
    }

    #[test]
    fn the_page_types_are_current() {
        use ts_rs::{Config, TS};
        let cfg = Config::new().with_large_int("number");
        let mut text = String::from(
            "// Generated by `the_page_types_are_current` in apps/desktop/src-tauri/src/session_core/outbox.rs from the outbox's Rust\n\
             // types (item 219). Do not edit: change the Rust and run that test with UPDATE_JOURNAL_TYPES=1.\n",
        );
        for decl in [Kind::decl(&cfg), Class::decl(&cfg), State::decl(&cfg), Effect::decl(&cfg), Receipt::decl(&cfg)] {
            text.push_str(&format!("\nexport {decl}\n"));
        }
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/sessions/outbox.gen.ts");
        if std::env::var("UPDATE_JOURNAL_TYPES").as_deref() == Ok("1") {
            std::fs::write(&path, &text).unwrap();
        }
        assert_eq!(std::fs::read_to_string(&path).unwrap_or_default(), text, "run this test with UPDATE_JOURNAL_TYPES=1 to write the page's types again");
    }
}
