//! Asks in the core (item 216, the study `docs/session-core-rust.md` section 2, "How asks settle once"). Each ask a chat's
//! agent makes (`approval.request`, `clarify.request`) is opened as an approval-core record here, in the app's own process,
//! the moment its adapter emits it and before any page hears of it. An answer from any surface (the card, Home, a
//! notification, the phone, a second window, Kit's dial) reaches the agent only through [`AgentAsks::answer`], which decides
//! the record first under approval-core's rules ([`super::asks`]) and only then delivers the answer.
//!
//! Decide, then deliver. A delivery that fails after the decision stays decided and is never sent again, the rule of the
//! page's `DaemonLaneAsks.settle` ("an uncertain reply must never be automatically retried"): the receipt says
//! `undelivered`, and every later answer hears that it was already decided.
//!
//! Every answer carries a command id the page makes. The same id sent again is given the same receipt and changes nothing,
//! so a press repeated by a slow surface, or asked again after a reload, can never decide twice (the receipts of item 163 and
//! of T3 Code's `CommandReceiptStore`, the study section 3).
//!
//! An ask is withdrawn when its agent takes it back or answers it otherwise (`prompt.expired`, `approval.resolved`,
//! `clarify.resolved`), when its chat ends, and when a page adopts the chat and the adapter no longer holds it.

use super::asks::{ApprovalOption, ApprovalRecord, DecideResult, Decision, InMemoryApprovalStore, NewApprovalRequest, OpenResult, Stamp, WithdrawResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

/// How many receipts are kept for a command id sent again. A press is asked again within moments (a surface that retries, a
/// page that reloads mid-press), so the newest few hundred are plenty and the memory stays small.
const RECEIPTS: usize = 512;

/// The longest `by` the core keeps: a device id or `local:owner`, never a sentence.
const BY_MAX: usize = 128;

/// Who decided, for a press made on this Mac (the card, Home, a notification, a lane's own window): its owner.
pub const LOCAL_OWNER: &str = "local:owner";

/// One answer from a page (`core_answer`): which ask, which option, the revision the surface saw, and who decided.
#[derive(Clone, Debug, Deserialize)]
pub struct Answer {
    /// Made by the page for this press. The same id always gets the same receipt.
    pub command_id: String,
    pub request_id: String,
    /// `deny`, `once`, `session` (or `always`, which an adapter refuses) for an approval; `answer` for a question.
    pub option: String,
    /// A question's answer: a string, or per-question answers (`Input::Clarify`'s `answer`).
    #[serde(default)]
    pub answer: Option<Value>,
    /// What the surface saw. An agent's ask is never revised, so every surface that saw it saw revision 1.
    #[serde(default = "first_revision")]
    pub seen_revision: i64,
    /// The generation the core stamped on the ask the surface showed (`ask_gen` on the event). An adapter may reuse a request id
    /// for a later ask, and both records start at revision 1, so only this tells a press on the old ask from one on the new. A
    /// press that carries one is refused as `superseded` when it no longer names the current ask; one with none (a surface that
    /// was never shown the stamp) is read as before.
    #[serde(default)]
    pub ask_gen: Option<u64>,
    /// Who decided: `local:owner` for a press on this Mac, a paired phone's device id once its passkey answer checked out.
    pub by: String,
}

fn first_revision() -> i64 {
    1
}

/// What became of one answer. Serialised for the page as `{ status, ... }`.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Receipt {
    /// Decided by this answer, and delivered to the agent.
    Accepted,
    /// Nothing was decided or sent. `code` is approval-core's word (`already_decided`, `not_found`, `superseded`, `expired`,
    /// `changed`, `not_offered`, `not_permitted`), or `invalid` for an answer the core cannot read. Someone else's decision
    /// comes with who made it and what they chose.
    Refused {
        code: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        decided_by: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        option: Option<String>,
    },
    /// Decided by this answer, and the delivery failed: the ask stays decided and nothing is sent again.
    Undelivered { why: String },
}

impl Receipt {
    fn refused(code: &str) -> Receipt {
        Receipt::Refused { code: code.into(), decided_by: None, option: None }
    }
}

/// One ask's record key, and what the agent asked: an approval or a question.
#[derive(Clone, Debug)]
struct Open {
    key: String,
    /// Which ask this is among all the core has opened; the stamp a surface sends back with its press.
    generation: u64,
    /// Whether the page's words for this ask (Kit's line under a command, item 221i) were already kept, so a second delivery of them
    /// (a reload, a retry) keeps nothing more.
    said: bool,
}

/// What became of the page's words for an ask ([`AgentAsks::take_says`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SaysTake {
    /// The ask is open at that generation and had none yet: these are the ones to keep.
    Fresh,
    /// The ask already has its words: a second delivery changes nothing.
    Already,
    /// No ask is open under that request id and generation (it is settled, withdrawn, or a newer ask reused the id).
    Gone,
}

#[derive(Default)]
struct Index {
    /// The record each chat's request id names now. A request id an adapter used again after its first ask was over opens a
    /// record of its own (a new generation), so an old decision can never stand for a new ask, nor a new ask reset an old one.
    current: HashMap<(u32, String), Open>,
    generation: u64,
}

/// A receipt with the press it was made for, so a command id sent again is told apart from another press that reuses it.
struct Cached {
    receipt: Receipt,
    request_id: String,
    option: String,
    answer: Option<Value>,
    seen_revision: i64,
}

impl Cached {
    fn is_the_press_of(&self, a: &Answer) -> bool {
        self.request_id == a.request_id && self.option == a.option && self.answer == a.answer && self.seen_revision == a.seen_revision
    }
}

/// Kept per chat, so one chat's command id can never stand for another chat's press.
#[derive(Default)]
struct Receipts {
    by_id: HashMap<(u32, String), Cached>,
    order: VecDeque<(u32, String)>,
}

/// Every agent ask of the app's own chats, each one approval-core record settled once.
pub struct AgentAsks {
    store: InMemoryApprovalStore,
    index: Mutex<Index>,
    /// Held across one whole answer (its receipt, decision and delivery), so the same command id sent twice at once is acted
    /// on once. Never held while an agent's event is observed, so a delivery's own events cannot wait on it.
    answering: Mutex<Receipts>,
}

impl Default for AgentAsks {
    fn default() -> Self {
        AgentAsks::new(InMemoryApprovalStore::with_system_clock())
    }
}

fn s(e: &Value, k: &str) -> String {
    e.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

impl AgentAsks {
    pub fn new(store: InMemoryApprovalStore) -> AgentAsks {
        AgentAsks { store, index: Mutex::new(Index::default()), answering: Mutex::new(Receipts::default()) }
    }

    fn index(&self) -> std::sync::MutexGuard<'_, Index> {
        self.index.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// One event chat `chat`'s adapter emitted, seen before any page is given it: an ask is opened, and an ask the agent took
    /// back or answered some other way is withdrawn.
    pub fn observe(&self, chat: u32, event: &Value) {
        let rid = s(event, "request_id");
        if rid.is_empty() {
            return;
        }
        match s(event, "event").as_str() {
            "approval.request" => {
                let choices: Vec<String> = event.get("choices").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default();
                let options = choices.iter().map(|c| ApprovalOption { id: c.clone(), label: Some(c.clone()), effect: if c == "deny" { "decline" } else { "approve" }.into() }).collect();
                self.open(chat, &rid, options, json!({ "request_id": rid, "title": s(event, "title"), "command": s(event, "command") }));
            }
            "clarify.request" => {
                let options = vec![ApprovalOption { id: "answer".into(), label: Some("answer".into()), effect: "approve".into() }];
                self.open(chat, &rid, options, json!({ "request_id": rid, "question": s(event, "question") }));
            }
            // The shell's own word that a press was decided and not delivered (`undelivered`): that record is already decided, so
            // there is nothing to withdraw, and the request id may by now name a newer ask that this old press must not close.
            "prompt.expired" if event.get("undelivered").and_then(Value::as_bool) == Some(true) => {}
            "prompt.expired" | "approval.resolved" | "clarify.resolved" => self.withdraw(chat, &rid),
            _ => {}
        }
    }

    fn open(&self, chat: u32, rid: &str, options: Vec<ApprovalOption>, detail: Value) {
        let mut ix = self.index();
        // the same ask emitted again while it waits (an adapter that repeats itself) stays the one record
        if let Some(open) = ix.current.get(&(chat, rid.to_string())) {
            if matches!(self.store.get(&open.key), Some(ApprovalRecord::Pending { .. })) {
                return;
            }
        }
        ix.generation += 1;
        let key = serde_json::to_string(&(chat, rid, ix.generation)).expect("plain data serialises");
        let request = NewApprovalRequest { id: key.clone(), kind: "command".into(), options, stamp: Stamp::default(), expires_at: None, detail: Some(detail) };
        // An ask approval-core cannot hold (one with no option it can read) is never registered, so it has no record: every
        // answer to it is refused as `not_found`, and the person stops the turn. It is never answered past the rules.
        if let OpenResult::Opened(_) = self.store.open(&request) {
            let generation = ix.generation;
            ix.current.insert((chat, rid.to_string()), Open { key, generation, said: false });
        }
    }

    /// Writes onto an ask event the generation of the record it opened (or still names), so every surface shown the ask can send
    /// it back with a press. Called right after [`AgentAsks::observe`], before any page is given the event.
    pub fn stamp(&self, chat: u32, event: &mut Value) {
        if !matches!(s(event, "event").as_str(), "approval.request" | "clarify.request") {
            return;
        }
        let rid = s(event, "request_id");
        if let Some(open) = self.index().current.get(&(chat, rid)) {
            event["ask_gen"] = json!(open.generation);
        }
    }

    /// Claims the one keeping of the page's words for chat `chat`'s ask `rid` of generation `ask_gen`: `Fresh` only while that exact
    /// ask is still open in the core and has none yet (rules 1, 3 and 4: a settled ask, an older generation and a second delivery are
    /// all dropped here, checked at the moment of the keeping and not before). It changes no decision and offers no way to answer.
    pub fn take_says(&self, chat: u32, rid: &str, ask_gen: u64) -> SaysTake {
        let mut ix = self.index();
        let Some(open) = ix.current.get_mut(&(chat, rid.to_string())) else { return SaysTake::Gone };
        if open.generation != ask_gen || !matches!(self.store.get(&open.key), Some(ApprovalRecord::Pending { .. })) {
            return SaysTake::Gone;
        }
        if open.said {
            return SaysTake::Already;
        }
        open.said = true;
        SaysTake::Fresh
    }

    fn withdraw(&self, chat: u32, rid: &str) {
        let key = self.index().current.get(&(chat, rid.to_string())).map(|o| o.key.clone());
        if let Some(key) = key {
            // a decided ask stays decided: the store refuses to withdraw it, and a second answer hears who decided
            let _: WithdrawResult = self.store.withdraw(&key);
        }
    }

    /// Chat `chat` ended: every ask it still had open is withdrawn, and the chat's index goes, since no answer can reach it.
    pub fn ended(&self, chat: u32) {
        let gone: Vec<String> = {
            let mut ix = self.index();
            let keys: Vec<(u32, String)> = ix.current.keys().filter(|(c, _)| *c == chat).cloned().collect();
            keys.into_iter().filter_map(|k| ix.current.remove(&k)).map(|o| o.key).collect()
        };
        for key in gone {
            let _ = self.store.withdraw(&key);
        }
    }

    /// The request ids of chat `chat`'s asks still open in the core.
    pub fn open_ids(&self, chat: u32) -> Vec<String> {
        let ix = self.index();
        let mut v: Vec<String> = ix.current.iter().filter(|((c, _), o)| *c == chat && matches!(self.store.get(&o.key), Some(ApprovalRecord::Pending { .. }))).map(|((_, rid), _)| rid.clone()).collect();
        v.sort();
        v
    }

    /// Chat `chat`'s asks still open in the core, each with the generation of its record (the `ask_gen` stamped on its event),
    /// sorted by request id (item 222b). A phone answering with no page binds its press to this exact generation, so a later
    /// ask that reused the request id is never settled by a press on the earlier one.
    pub fn open_asks(&self, chat: u32) -> Vec<(String, u64)> {
        let ix = self.index();
        let mut v: Vec<(String, u64)> = ix
            .current
            .iter()
            .filter(|((c, _), o)| *c == chat && matches!(self.store.get(&o.key), Some(ApprovalRecord::Pending { .. })))
            .map(|((_, rid), o)| (rid.clone(), o.generation))
            .collect();
        v.sort();
        v
    }

    /// What the adapter of chat `chat` still holds, read under its lock (an adoption): an open ask it no longer holds is
    /// withdrawn, and the asks both hold are returned, the ones a page that takes the chat up is put. An ask the core decided
    /// whose delivery failed is not among them: it is decided, and no page may answer it again.
    pub fn reconcile(&self, chat: u32, held: &[String]) -> Vec<String> {
        let open = self.open_ids(chat);
        for rid in open.iter().filter(|r| !held.contains(r)) {
            self.withdraw(chat, rid);
        }
        open.into_iter().filter(|r| held.contains(r)).collect()
    }

    /// One answer to an ask of chat `chat`: refused with nothing sent, or decided in the store and only then handed to
    /// `deliver`. The same command id gets the same receipt and nothing more.
    #[cfg(test)]
    pub fn answer(&self, chat: u32, a: &Answer, deliver: impl FnOnce() -> Result<(), String>) -> Receipt {
        self.answer_once(chat, a, |_| deliver()).0
    }

    /// [`AgentAsks::answer`], and whether the receipt is one saved for the same press sent again (so the caller announces an
    /// undelivered ask once, for the press that failed, and never again for its retries). `deliver` is given the generation of the
    /// ask the answer decided, so what it records of the decision (item 221d, `ask.decided`) names that exact ask.
    pub fn answer_once(&self, chat: u32, a: &Answer, deliver: impl FnOnce(u64) -> Result<(), String>) -> (Receipt, bool) {
        let mut receipts = self.answering.lock().unwrap_or_else(|e| e.into_inner());
        // An id the core would refuse is answered before the cache is touched, so a refused press never costs it a byte.
        if a.command_id.is_empty() || a.command_id.len() > BY_MAX {
            return (Receipt::refused("invalid"), false);
        }
        let key = (chat, a.command_id.clone());
        if let Some(c) = receipts.by_id.get(&key) {
            // the same id for another press is a mistake of the page's, refused and never decided
            return if c.is_the_press_of(a) { (c.receipt.clone(), true) } else { (Receipt::refused("invalid"), true) };
        }
        let receipt = self.decide_then_deliver(chat, a, deliver);
        receipts.by_id.insert(key.clone(), Cached { receipt: receipt.clone(), request_id: a.request_id.clone(), option: a.option.clone(), answer: a.answer.clone(), seen_revision: a.seen_revision });
        receipts.order.push_back(key);
        while receipts.order.len() > RECEIPTS {
            if let Some(old) = receipts.order.pop_front() {
                receipts.by_id.remove(&old);
            }
        }
        (receipt, false)
    }

    /// The receipt saved for exactly this press of chat `chat`, if one is still kept, so it can be read after the chat closed.
    pub fn replay(&self, chat: u32, a: &Answer) -> Option<Receipt> {
        let receipts = self.answering.lock().unwrap_or_else(|e| e.into_inner());
        receipts.by_id.get(&(chat, a.command_id.clone())).filter(|c| c.is_the_press_of(a)).map(|c| c.receipt.clone())
    }

    fn decide_then_deliver(&self, chat: u32, a: &Answer, deliver: impl FnOnce(u64) -> Result<(), String>) -> Receipt {
        if a.by.is_empty() || a.by.len() > BY_MAX || a.request_id.is_empty() {
            return Receipt::refused("invalid");
        }
        let Some((key, generation)) = self.index().current.get(&(chat, a.request_id.clone())).map(|o| (o.key.clone(), o.generation)) else {
            return Receipt::refused("not_found");
        };
        // The surface was shown an earlier ask under this request id: its press must settle nothing of the new one, whether it is
        // a first press on a second surface or a retry whose receipt was evicted.
        if a.ask_gen.is_some_and(|g| g != generation) {
            return Receipt::refused("superseded");
        }
        // A question is answered with its text and an approval with a choice, never one for the other: the option says
        // which, and the record offers only its own.
        if (a.option == "answer") != a.answer.is_some() {
            return Receipt::refused("invalid");
        }
        // Every decider on this Mac is its owner: the person at it, Kit's dial acting for them, and a paired phone whose
        // passkey answer checked out. A helper's role is the connected runtime's, which never reaches these asks.
        let decision = Decision { request_id: key, option_id: a.option.clone(), seen_revision: a.seen_revision, decided_by: a.by.clone(), role: "owner".into() };
        match self.store.decide(&decision, &Stamp::default()) {
            DecideResult::Settled(_) => match deliver(generation) {
                Ok(()) => Receipt::Accepted,
                Err(why) => Receipt::Undelivered { why },
            },
            DecideResult::AlreadyDecided(d) => Receipt::Refused { code: "already_decided".into(), decided_by: Some(d.decided_by), option: Some(d.option_id) },
            other => {
                let code = other.to_json().get("refused").and_then(Value::as_str).unwrap_or("not_found").to_string();
                Receipt::refused(&code)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    fn approval(rid: &str) -> Value {
        json!({"event": "approval.request", "request_id": rid, "title": "Allow Write?", "command": "touch a", "choices": ["deny", "once", "session"]})
    }

    fn question(rid: &str) -> Value {
        json!({"event": "clarify.request", "request_id": rid, "question": "Which file?", "choices": ["a", "b"]})
    }

    fn press(cmd: &str, rid: &str, option: &str) -> Answer {
        Answer { command_id: cmd.into(), request_id: rid.into(), option: option.into(), answer: None, seen_revision: 1, ask_gen: None, by: "local:owner".into() }
    }

    fn ok() -> Result<(), String> {
        Ok(())
    }

    #[test]
    fn an_ask_is_decided_once_and_delivered_once_whoever_answers() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        let sent = AtomicUsize::new(0);
        let deliver = || {
            sent.fetch_add(1, Ordering::SeqCst);
            Ok(())
        };
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), deliver), Receipt::Accepted);
        // the phone's Allow, a second window's, Kit's dial: each a press of its own, each told who decided first
        let phone = Answer { by: "phone:dev-1".into(), ..press("c2", "r1", "deny") };
        assert_eq!(asks.answer(1, &phone, || { sent.fetch_add(1, Ordering::SeqCst); Ok(()) }), Receipt::Refused { code: "already_decided".into(), decided_by: Some("local:owner".into()), option: Some("once".into()) });
        assert_eq!(sent.load(Ordering::SeqCst), 1, "one answer reached the agent");
        assert!(asks.open_ids(1).is_empty());
    }

    /// Item 222b: a phone with no page binds its press to the generation `open_asks` names, which is the one stamped on the ask's
    /// event, and a request id used again opens a new one; a decided ask is no longer listed.
    #[test]
    fn open_asks_name_each_open_ask_with_the_generation_stamped_on_its_event() {
        let asks = AgentAsks::default();
        let mut first = approval("r1");
        asks.observe(1, &first);
        asks.stamp(1, &mut first);
        let mut other = question("q1");
        asks.observe(2, &other);
        asks.stamp(2, &mut other);
        assert_eq!(asks.open_asks(1), vec![("r1".to_string(), first["ask_gen"].as_u64().unwrap())]);
        asks.observe(1, &json!({"event": "approval.resolved", "request_id": "r1"}));
        assert!(asks.open_asks(1).is_empty());
        let mut again = approval("r1");
        asks.observe(1, &again);
        asks.stamp(1, &mut again);
        let open = asks.open_asks(1);
        assert_eq!(open, vec![("r1".to_string(), again["ask_gen"].as_u64().unwrap())]);
        assert_ne!(again["ask_gen"], first["ask_gen"], "a new generation for the reused id");
        assert_eq!(asks.answer(1, &press("c1", "r1", "deny"), ok), Receipt::Accepted);
        assert!(asks.open_asks(1).is_empty(), "a decided ask is not open");
        assert_eq!(asks.open_asks(2).len(), 1, "another chat's ask is its own");
    }

    #[test]
    fn an_undelivered_expiry_does_not_withdraw_a_newer_ask_that_reused_the_request_id() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), || Err("pipe closed".into())), Receipt::Undelivered { why: "pipe closed".into() });
        // the adapter opens a new ask under the same id before the failed press's expiry is observed
        asks.observe(1, &approval("r1"));
        asks.observe(1, &json!({"event": "prompt.expired", "request_id": "r1", "reason": "cancelled", "undelivered": true}));
        assert_eq!(asks.open_ids(1), ["r1"], "the new ask is still open");
        assert_eq!(asks.answer(1, &press("c2", "r1", "once"), ok), Receipt::Accepted);
        // an expiry the agent itself sent still withdraws
        asks.observe(1, &approval("r2"));
        asks.observe(1, &json!({"event": "prompt.expired", "request_id": "r2", "reason": "cancelled"}));
        assert!(asks.open_ids(1).is_empty());
    }

    #[test]
    fn the_same_command_id_gets_the_same_receipt_and_sends_nothing_more() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        let sent = AtomicUsize::new(0);
        let go = || {
            sent.fetch_add(1, Ordering::SeqCst);
            Ok(())
        };
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), go), Receipt::Accepted);
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), || { sent.fetch_add(1, Ordering::SeqCst); Ok(()) }), Receipt::Accepted, "the receipt it had");
        assert_eq!(sent.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_receipt_belongs_to_its_chat_and_its_press_and_a_refused_id_is_never_kept() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        asks.observe(2, &approval("r9"));
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), ok), Receipt::Accepted);
        // chat 2 presses the same command id for its own ask: decided and delivered, not given chat 1's receipt
        assert_eq!(asks.answer(2, &press("c1", "r9", "deny"), ok), Receipt::Accepted);
        assert!(asks.open_ids(2).is_empty());
        // the same id for a different press of the same chat is refused, and decides nothing
        asks.observe(1, &approval("r2"));
        assert_eq!(asks.answer(1, &press("c1", "r2", "once"), || panic!("nothing is sent")), Receipt::refused("invalid"));
        assert_eq!(asks.open_ids(1), ["r2"]);
        // the original press still reads its receipt, and one that closed with its chat can be replayed
        assert_eq!(asks.replay(1, &press("c1", "r1", "once")), Some(Receipt::Accepted));
        assert_eq!(asks.replay(1, &press("c1", "r2", "once")), None);
        assert_eq!(asks.answer_once(1, &press("c1", "r1", "once"), |_| panic!("nothing is sent")), (Receipt::Accepted, true));
        asks.ended(1);
        assert_eq!(asks.replay(1, &press("c1", "r1", "once")), Some(Receipt::Accepted));
        // an oversized id is refused before the cache sees it
        let long = "x".repeat(BY_MAX + 1);
        assert_eq!(asks.answer(2, &press(&long, "r9", "once"), || panic!("nothing is sent")), Receipt::refused("invalid"));
        assert_eq!(asks.answering.lock().unwrap().by_id.len(), 2);
    }

    #[test]
    fn a_failed_delivery_stays_decided_and_is_never_sent_again() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), || Err("the agent is not reading its input".into())), Receipt::Undelivered { why: "the agent is not reading its input".into() });
        let again = asks.answer(1, &press("c2", "r1", "once"), || panic!("a decided ask is never delivered again"));
        assert!(matches!(again, Receipt::Refused { ref code, .. } if code == "already_decided"), "{again:?}");
        // and a page that adopts the chat is not put it again, though its adapter still waits on it
        assert!(asks.reconcile(1, &["r1".into()]).is_empty());
    }

    #[test]
    fn an_answer_that_is_not_offered_or_not_known_is_refused_with_nothing_sent() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        asks.observe(1, &question("q1"));
        let never = || -> Result<(), String> { panic!("nothing is sent for a refusal") };
        assert_eq!(asks.answer(1, &press("c1", "r1", "always"), never), Receipt::refused("not_offered"));
        assert_eq!(asks.answer(1, &press("c2", "nope", "once"), never), Receipt::refused("not_found"));
        assert_eq!(asks.answer(2, &press("c3", "r1", "once"), never), Receipt::refused("not_found"), "another chat's ask");
        assert_eq!(asks.answer(1, &press("c4", "q1", "once"), never), Receipt::refused("not_offered"), "a question offers no choice");
        assert_eq!(asks.answer(1, &press("c4b", "q1", "answer"), never), Receipt::refused("invalid"), "a question takes its text");
        assert_eq!(asks.answer(1, &Answer { answer: Some(json!("a")), ..press("c5", "r1", "answer") }, never), Receipt::refused("not_offered"), "an approval takes a choice");
        assert_eq!(asks.answer(1, &Answer { by: String::new(), ..press("c6", "r1", "once") }, never), Receipt::refused("invalid"), "who decided is named");
        assert_eq!(asks.answer(1, &Answer { seen_revision: 2, ..press("c7", "r1", "once") }, never), Receipt::refused("changed"));
        // every one of those left both asks waiting
        assert_eq!(asks.open_ids(1), ["q1", "r1"]);
        assert_eq!(asks.answer(1, &Answer { answer: Some(json!("a")), ..press("c8", "q1", "answer") }, ok), Receipt::Accepted);
    }

    #[test]
    fn a_command_id_sent_again_with_another_seen_revision_is_refused_and_sends_nothing() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), ok), Receipt::Accepted);
        let never = || -> Result<(), String> { panic!("nothing is sent for a reused command id") };
        assert_eq!(asks.answer(1, &Answer { seen_revision: 2, ..press("c1", "r1", "once") }, never), Receipt::refused("invalid"));
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), never), Receipt::Accepted, "an exact retry still replays");
    }

    #[test]
    fn an_ask_the_agent_took_back_or_whose_chat_ended_cannot_be_answered() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        asks.observe(1, &approval("r2"));
        asks.observe(1, &json!({"event": "prompt.expired", "request_id": "r1", "reason": "cancelled"}));
        let never = || -> Result<(), String> { panic!("nothing is sent for a refusal") };
        assert!(matches!(asks.answer(1, &press("c1", "r1", "once"), never), Receipt::Refused { ref code, .. } if code == "superseded"));
        asks.ended(1);
        assert_eq!(asks.answer(1, &press("c2", "r2", "once"), never), Receipt::refused("not_found"));
        assert!(asks.open_ids(1).is_empty());
    }

    #[test]
    fn an_ask_emitted_again_while_it_waits_is_one_record_and_a_reused_id_after_it_is_a_new_ask() {
        let asks = AgentAsks::default();
        asks.observe(1, &approval("r1"));
        asks.observe(1, &approval("r1"));
        assert_eq!(asks.answer(1, &press("c1", "r1", "deny"), ok), Receipt::Accepted);
        // the old decision stands for the old ask only: a new ask under the same id waits for its own answer
        asks.observe(1, &approval("r1"));
        assert_eq!(asks.open_ids(1), ["r1"]);
        assert_eq!(asks.answer(1, &press("c2", "r1", "once"), ok), Receipt::Accepted);
    }

    fn stamped(asks: &AgentAsks, rid: &str) -> u64 {
        let mut e = approval(rid);
        asks.observe(1, &e);
        asks.stamp(1, &mut e);
        e["ask_gen"].as_u64().expect("an ask is stamped")
    }

    #[test]
    fn the_pages_words_for_an_ask_are_taken_once_for_the_open_ask_of_that_generation_only() {
        let asks = AgentAsks::default();
        let gen = stamped(&asks, "r1");
        assert_eq!(asks.take_says(1, "r1", gen + 1), SaysTake::Gone, "an older or newer generation is not this ask");
        assert_eq!(asks.take_says(1, "nope", gen), SaysTake::Gone);
        assert_eq!(asks.take_says(2, "r1", gen), SaysTake::Gone, "another chat's ask is not this one");
        assert_eq!(asks.take_says(1, "r1", gen), SaysTake::Fresh);
        assert_eq!(asks.take_says(1, "r1", gen), SaysTake::Already, "a second delivery keeps nothing more");
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), ok), Receipt::Accepted, "words change nothing of what an answer does");
        assert_eq!(asks.take_says(1, "r1", gen), SaysTake::Gone, "a settled ask keeps none");
        // a later ask that reuses the id is a new ask with its own words
        let next = stamped(&asks, "r1");
        assert_ne!(next, gen);
        assert_eq!(asks.take_says(1, "r1", gen), SaysTake::Gone);
        assert_eq!(asks.take_says(1, "r1", next), SaysTake::Fresh);
    }

    #[test]
    fn a_press_on_an_ask_that_a_reused_request_id_replaced_settles_nothing_of_the_new_one() {
        let asks = AgentAsks::default();
        let old = stamped(&asks, "r1");
        assert_eq!(stamped(&asks, "r1"), old, "the same ask emitted again keeps its stamp");
        let first = Answer { ask_gen: Some(old), ..press("c1", "r1", "once") };
        assert_eq!(asks.answer(1, &first, ok), Receipt::Accepted);
        // the adapter reuses r1 for a new ask; a second surface still showing the old one presses its first press
        let new = stamped(&asks, "r1");
        assert_ne!(new, old);
        let never = || -> Result<(), String> { panic!("nothing is sent for the old ask's press") };
        assert_eq!(asks.answer(1, &Answer { ask_gen: Some(old), ..press("c2", "r1", "once") }, never), Receipt::refused("superseded"));
        assert_eq!(asks.open_ids(1), ["r1"], "the new ask still waits");
        // a fresh press on the new ask succeeds, and an exact retry of the first press still reads its receipt
        assert_eq!(asks.answer(1, &first, never), Receipt::Accepted, "the receipt it had");
        assert_eq!(asks.answer(1, &Answer { ask_gen: Some(new), ..press("c3", "r1", "once") }, ok), Receipt::Accepted);
    }

    #[test]
    fn a_retry_whose_receipt_was_evicted_does_not_settle_a_later_ask_with_the_same_request_id() {
        let asks = AgentAsks::default();
        let old = stamped(&asks, "r1");
        let first = Answer { ask_gen: Some(old), ..press("c1", "r1", "once") };
        assert_eq!(asks.answer(1, &first, ok), Receipt::Accepted);
        for n in 0..RECEIPTS {
            asks.observe(1, &approval(&format!("f{n}")));
            assert_eq!(asks.answer(1, &press(&format!("fill{n}"), &format!("f{n}"), "once"), ok), Receipt::Accepted);
        }
        assert!(asks.replay(1, &first).is_none(), "its receipt is gone");
        stamped(&asks, "r1");
        assert_eq!(asks.answer(1, &first, || panic!("the new ask receives no delivery from the retry")), Receipt::refused("superseded"));
        assert_eq!(asks.open_ids(1), ["r1"]);
    }

    #[test]
    fn an_adoption_puts_only_asks_both_the_core_and_the_adapter_hold() {
        let asks = AgentAsks::default();
        for r in ["r1", "r2", "r3"] {
            asks.observe(1, &approval(r));
        }
        assert_eq!(asks.answer(1, &press("c1", "r1", "once"), ok), Receipt::Accepted);
        // r2 the adapter no longer holds (answered some way the core did not see): withdrawn; r3 still waits
        assert_eq!(asks.reconcile(1, &["r1".into(), "r3".into()]), ["r3"]);
        assert_eq!(asks.open_ids(1), ["r3"]);
    }

    #[test]
    fn two_surfaces_pressing_at_once_settle_one_and_deliver_one() {
        let asks = Arc::new(AgentAsks::default());
        asks.observe(1, &approval("r1"));
        let sent = Arc::new(AtomicUsize::new(0));
        let handles: Vec<_> = (0..8)
            .map(|n| {
                let (asks, sent) = (asks.clone(), sent.clone());
                std::thread::spawn(move || {
                    asks.answer(1, &press(&format!("c{n}"), "r1", if n % 2 == 0 { "once" } else { "deny" }), || {
                        sent.fetch_add(1, Ordering::SeqCst);
                        Ok(())
                    })
                })
            })
            .collect();
        let receipts: Vec<Receipt> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(receipts.iter().filter(|r| **r == Receipt::Accepted).count(), 1, "{receipts:?}");
        assert_eq!(sent.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn receipts_serialise_in_the_shape_the_page_reads() {
        assert_eq!(serde_json::to_value(Receipt::Accepted).unwrap(), json!({"status": "accepted"}));
        assert_eq!(serde_json::to_value(Receipt::refused("not_found")).unwrap(), json!({"status": "refused", "code": "not_found"}));
        assert_eq!(serde_json::to_value(Receipt::Undelivered { why: "x".into() }).unwrap(), json!({"status": "undelivered", "why": "x"}));
        let a: Answer = serde_json::from_value(json!({"command_id": "c", "request_id": "r", "option": "once", "by": "local:owner"})).unwrap();
        assert_eq!(a.seen_revision, 1);
    }
}
