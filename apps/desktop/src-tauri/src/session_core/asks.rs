//! approval-core's rules in the desktop's trusted core (item 215): the twin, rule for rule, of `packages/approval-core`'s
//! `transitions.ts`, `standing.ts`, `roles.ts` and `binding.ts`, with a store in memory like its
//! `InMemoryApprovalStore`. The package stays the reference, for the web app, the API and the page; both are held to its
//! one case file, `packages/approval-core/test/cases.json`, which the package writes from its own contract suite and
//! model check and which the tests below read at compile time, as `mask.rs` reads `secrets.cases.json` (item 205).
//!
//! Approvals settle once. A record leaves `pending` at most once, into `decided` or `withdrawn`, and never comes back;
//! every refusal leaves it as it was; and [`InMemoryApprovalStore`] holds one lock across each call's read and write, so
//! of any number of decisions on one request the first valid one settles it and every other hears who decided first.
//! There is no second way to settle a request: nothing here writes a record except through the four transitions.
//!
//! The values keep the package's wire shapes (camelCase keys, `ok` and `refused`, `state` and `reason`), so a record
//! or an answer serialises to the JSON the package gives. Times are milliseconds since the Unix epoch as JavaScript
//! numbers (`f64`), so an expiry the package can be asked to judge, `NaN` included, is judged here the same way. Kinds,
//! roles and effects are strings, not enums: a value from a newer client must reach the rules to be refused by them
//! (`not_permitted`, `invalid`), as the package refuses it, rather than fail a parse with an answer of its own.
use std::collections::HashMap;
use std::sync::Mutex;

use serde::ser::Serializer;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// What an approved action does in the world (`types.ts` `APPROVAL_KINDS`).
pub const APPROVAL_KINDS: [&str; 6] = ["message", "reply", "money", "public_post", "payment_confirmation", "command"];

/// What choosing an option does. There is deliberately no "approve always": every decision covers one request at one
/// revision (`types.ts` `OPTION_EFFECTS`).
pub const OPTION_EFFECTS: [&str; 2] = ["approve", "decline"];

/// The kinds a helper may decide, a list of what is allowed so that a kind added later is owner-only (`roles.ts`).
const HELPER_KINDS: [&str; 2] = ["message", "reply"];

/// One choice a request offers. `label` is optional on the wire only because the package copies it as it came.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ApprovalOption {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub effect: String,
}

/// The turn and attempt a request was asked in, or that run now. `null` and a missing key both read as `None`, as the
/// package treats them alike (`binding.ts` `agrees`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamp {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attempt_id: Option<String>,
}

/// What the runtime runs now, read from the runtime and never from the surface that sends a decision.
pub type Running = Stamp;

/// What an AI teammate asks, at its current revision.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub id: String,
    pub kind: String,
    pub options: Vec<ApprovalOption>,
    pub revision: i64,
    pub created_at: f64,
    #[serde(flatten)]
    pub stamp: Stamp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Value>,
}

/// What a person chose, as a surface sends it. `role` comes from the signed-in session, never from a client's body.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub request_id: String,
    pub option_id: String,
    pub seen_revision: i64,
    pub decided_by: String,
    pub role: String,
}

/// A decision the store accepted: the first and only one its request will have.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettledDecision {
    pub request_id: String,
    pub option_id: String,
    pub seen_revision: i64,
    pub decided_by: String,
    pub role: String,
    pub decided_at: f64,
}

/// Everything the store knows about one request.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ApprovalRecord {
    Pending {
        request: ApprovalRequest,
    },
    Decided {
        request: ApprovalRequest,
        decision: SettledDecision,
    },
    Withdrawn {
        request: ApprovalRequest,
        #[serde(rename = "withdrawnAt")]
        withdrawn_at: f64,
    },
}

impl ApprovalRecord {
    pub fn request(&self) -> &ApprovalRequest {
        match self {
            Self::Pending { request } | Self::Decided { request, .. } | Self::Withdrawn { request, .. } => request,
        }
    }
}

/// A new request as the runtime asks it; the store gives it revision 1 and its creation time.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewApprovalRequest {
    pub id: String,
    pub kind: String,
    pub options: Vec<ApprovalOption>,
    #[serde(flatten)]
    pub stamp: Stamp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Value>,
}

/// What a request asks once it changes. It replaces the whole of what was asked, stamps included.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestRevision {
    pub options: Vec<ApprovalOption>,
    #[serde(flatten)]
    pub stamp: Stamp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Value>,
}

/// Why a request the person saw can no longer be decided while nothing decided it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SupersededReason {
    TurnEnded,
    AttemptEnded,
    Withdrawn,
    NotFound,
}

/// Where the request a person is looking at stands, read without deciding anything.
#[derive(Clone, Debug, PartialEq)]
pub enum Standing {
    Open,
    Decided(SettledDecision),
    Changed { current_revision: i64 },
    Superseded(SupersededReason),
    Expired { expired_at: f64 },
}

/// What became of a decision. Only `Settled` settled the request; every refusal left it as it was.
#[derive(Clone, Debug, PartialEq)]
pub enum DecideResult {
    Settled(SettledDecision),
    NotFound,
    AlreadyDecided(SettledDecision),
    NotPermitted,
    /// Never `NotFound`: an unknown request is refused as `DecideResult::NotFound`.
    Superseded(SupersededReason),
    Expired { expired_at: f64 },
    Changed { current_revision: i64 },
    NotOffered,
}

#[derive(Clone, Debug, PartialEq)]
pub enum OpenResult {
    Opened(ApprovalRequest),
    /// Ids are never reused, so a second open can never reset a decided request to pending.
    AlreadyExists,
    Invalid(String),
}

#[derive(Clone, Debug, PartialEq)]
pub enum ReviseResult {
    Revised(ApprovalRequest),
    NotFound,
    AlreadyDecided(SettledDecision),
    Withdrawn,
    Invalid(String),
}

#[derive(Clone, Debug, PartialEq)]
pub enum WithdrawResult {
    Withdrawn { withdrawn_at: f64 },
    NotFound,
    AlreadyDecided(SettledDecision),
}

/// The package's `{ ok: true, ... }` and `{ ok: false, refused, ... }` answers, built as JSON so each answer has the
/// one shape the page, the API and the case file read.
fn ok(fields: Value) -> Value {
    let mut v = json!({ "ok": true });
    v.as_object_mut().expect("an object").extend(fields.as_object().cloned().unwrap_or_default());
    v
}

fn refused(code: &str, fields: Value) -> Value {
    let mut v = json!({ "ok": false, "refused": code });
    v.as_object_mut().expect("an object").extend(fields.as_object().cloned().unwrap_or_default());
    v
}

fn value_of<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).expect("plain data serialises")
}

impl Standing {
    pub fn to_json(&self) -> Value {
        match self {
            Self::Open => json!({ "state": "open", "reason": "waiting" }),
            Self::Decided(d) => json!({ "state": "decided", "reason": "decided", "decision": value_of(d) }),
            Self::Changed { current_revision } => {
                json!({ "state": "changed", "reason": "revised", "currentRevision": current_revision })
            }
            Self::Superseded(reason) => json!({ "state": "superseded", "reason": value_of(reason) }),
            Self::Expired { expired_at } => json!({ "state": "expired", "reason": "expired", "expiredAt": expired_at }),
        }
    }
}

impl DecideResult {
    pub fn to_json(&self) -> Value {
        match self {
            Self::Settled(d) => ok(json!({ "decision": value_of(d) })),
            Self::NotFound => refused("not_found", json!({})),
            Self::AlreadyDecided(d) => refused("already_decided", json!({ "decision": value_of(d) })),
            Self::NotPermitted => refused("not_permitted", json!({})),
            Self::Superseded(reason) => refused("superseded", json!({ "reason": value_of(reason) })),
            Self::Expired { expired_at } => refused("expired", json!({ "expiredAt": expired_at })),
            Self::Changed { current_revision } => refused("changed", json!({ "currentRevision": current_revision })),
            Self::NotOffered => refused("not_offered", json!({})),
        }
    }
}

impl OpenResult {
    pub fn to_json(&self) -> Value {
        match self {
            Self::Opened(r) => ok(json!({ "request": value_of(r) })),
            Self::AlreadyExists => refused("already_exists", json!({})),
            Self::Invalid(problem) => refused("invalid", json!({ "problem": problem })),
        }
    }
}

impl ReviseResult {
    pub fn to_json(&self) -> Value {
        match self {
            Self::Revised(r) => ok(json!({ "request": value_of(r) })),
            Self::NotFound => refused("not_found", json!({})),
            Self::AlreadyDecided(d) => refused("already_decided", json!({ "decision": value_of(d) })),
            Self::Withdrawn => refused("withdrawn", json!({})),
            Self::Invalid(problem) => refused("invalid", json!({ "problem": problem })),
        }
    }
}

impl WithdrawResult {
    pub fn to_json(&self) -> Value {
        match self {
            Self::Withdrawn { withdrawn_at } => ok(json!({ "withdrawnAt": withdrawn_at })),
            Self::NotFound => refused("not_found", json!({})),
            Self::AlreadyDecided(d) => refused("already_decided", json!({ "decision": value_of(d) })),
        }
    }
}

macro_rules! serialize_as_json {
    ($($t:ty),*) => {$(
        impl Serialize for $t {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                self.to_json().serialize(serializer)
            }
        }
    )*};
}
serialize_as_json!(Standing, DecideResult, OpenResult, ReviseResult, WithdrawResult);

// ---------------------------------------------------------------------------------------------------------------------
// roles.ts
// ---------------------------------------------------------------------------------------------------------------------

/// Whether someone in `role` may decide a request of `kind`, approving or declining alike. The owner decides
/// everything; a helper decides private messages and replies only, and may not decline the rest either, because a
/// refusal is a decision about the shop's money or public face too. A role or kind this build does not know is refused.
pub fn may_decide(role: &str, kind: &str) -> bool {
    if !APPROVAL_KINDS.contains(&kind) {
        return false;
    }
    match role {
        "owner" => true,
        "helper" => HELPER_KINDS.contains(&kind),
        _ => false,
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// binding.ts
// ---------------------------------------------------------------------------------------------------------------------

/// Which half of the binding no longer holds, if either: the turn first, as the plainer reason to show. Each half is
/// compared only when both sides are known, so a missing stamp never blocks.
pub fn binding_break(stamp: &Stamp, running: &Running) -> Option<SupersededReason> {
    if !agrees(&stamp.turn_id, &running.turn_id) {
        return Some(SupersededReason::TurnEnded);
    }
    if !agrees(&stamp.attempt_id, &running.attempt_id) {
        return Some(SupersededReason::AttemptEnded);
    }
    None
}

pub fn binding_holds(stamp: &Stamp, running: &Running) -> bool {
    binding_break(stamp, running).is_none()
}

/// The stamp a request is asked with: what runs now, whatever the request carried, a missing value included, so a
/// model can never pin a request to a turn of its choosing (`stampRequest`).
pub fn stamp_request(_carried: &Stamp, running: &Running) -> Stamp {
    running.clone()
}

fn agrees(stamp: &Option<String>, current: &Option<String>) -> bool {
    match (stamp, current) {
        (Some(a), Some(b)) => a == b,
        _ => true,
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// standing.ts
// ---------------------------------------------------------------------------------------------------------------------

/// Where a request stands for a surface showing `seen_revision`, in the package's order from the most final answer to
/// the least: decided, then withdrawn or a turn or attempt no longer running, then expired, then changed. It is the
/// rule [`evaluate_decision`] refuses by, so a surface never offers buttons every press would have refused.
pub fn request_standing(record: Option<&ApprovalRecord>, seen_revision: i64, running: &Running, now: f64) -> Standing {
    let request = match record {
        None => return Standing::Superseded(SupersededReason::NotFound),
        Some(ApprovalRecord::Decided { decision, .. }) => return Standing::Decided(decision.clone()),
        Some(ApprovalRecord::Withdrawn { .. }) => return Standing::Superseded(SupersededReason::Withdrawn),
        Some(ApprovalRecord::Pending { request }) => request,
    };
    if let Some(reason) = binding_break(&request.stamp, running) {
        return Standing::Superseded(reason);
    }
    if let Some(expired_at) = request.expires_at.filter(|_| is_expired(request, now)) {
        return Standing::Expired { expired_at };
    }
    if request.revision != seen_revision {
        return Standing::Changed { current_revision: request.revision };
    }
    Standing::Open
}

/// `expires_at` is the first instant the request can no longer be decided, so a decision arriving then is too late.
/// A comparison with `NaN` is false, as in JavaScript, though no stored request holds one (`request_problem`).
pub fn is_expired(request: &ApprovalRequest, now: f64) -> bool {
    request.expires_at.is_some_and(|at| now >= at)
}

// ---------------------------------------------------------------------------------------------------------------------
// transitions.ts
// ---------------------------------------------------------------------------------------------------------------------

/// A store's answer, plus the record to write when something changed. `next` is `None` when the call was refused or
/// changed nothing, so a refusal never writes.
#[derive(Clone, Debug, PartialEq)]
pub struct Transition<R> {
    pub result: R,
    pub next: Option<ApprovalRecord>,
}

/// What the runtime knows when a decision arrives.
#[derive(Clone, Debug, PartialEq)]
pub struct DecideContext {
    pub running: Running,
    pub now: f64,
}

/// Whether a decision may settle `record`. Who may decide comes before when, because it never changes; everything about
/// time and revision is [`request_standing`]'s; the option is checked last, and here and not only where buttons are
/// drawn, so a client that sends an option it was never shown settles nothing.
pub fn evaluate_decision(record: Option<&ApprovalRecord>, decision: &Decision, context: &DecideContext) -> DecideResult {
    let Some(record) = record.filter(|r| r.request().id == decision.request_id) else {
        return DecideResult::NotFound;
    };
    if let ApprovalRecord::Decided { decision: first, .. } = record {
        return DecideResult::AlreadyDecided(first.clone());
    }
    if !may_decide(&decision.role, &record.request().kind) {
        return DecideResult::NotPermitted;
    }
    match request_standing(Some(record), decision.seen_revision, &context.running, context.now) {
        Standing::Decided(first) => return DecideResult::AlreadyDecided(first),
        Standing::Superseded(SupersededReason::NotFound) => return DecideResult::NotFound,
        Standing::Superseded(reason) => return DecideResult::Superseded(reason),
        Standing::Expired { expired_at } => return DecideResult::Expired { expired_at },
        Standing::Changed { current_revision } => return DecideResult::Changed { current_revision },
        Standing::Open => {}
    }
    if !record.request().options.iter().any(|o| o.id == decision.option_id) {
        return DecideResult::NotOffered;
    }
    DecideResult::Settled(SettledDecision {
        request_id: decision.request_id.clone(),
        option_id: decision.option_id.clone(),
        seen_revision: decision.seen_revision,
        decided_by: decision.decided_by.clone(),
        role: decision.role.clone(),
        decided_at: context.now,
    })
}

/// Settles `record` with `decision` when [`evaluate_decision`] accepts it.
pub fn decide_transition(
    record: Option<&ApprovalRecord>,
    decision: &Decision,
    context: &DecideContext,
) -> Transition<DecideResult> {
    let result = evaluate_decision(record, decision, context);
    let next = match (&result, record) {
        (DecideResult::Settled(settled), Some(r)) => {
            Some(ApprovalRecord::Decided { request: r.request().clone(), decision: settled.clone() })
        }
        _ => None,
    };
    Transition { result, next }
}

/// Opens a new request at revision 1. An id already in the store is refused whatever its state.
pub fn open_transition(existing: Option<&ApprovalRecord>, input: &NewApprovalRequest, now: f64) -> Transition<OpenResult> {
    if existing.is_some() {
        return Transition { result: OpenResult::AlreadyExists, next: None };
    }
    if input.id.is_empty() {
        return Transition { result: OpenResult::Invalid("A request needs an id.".into()), next: None };
    }
    if let Some(problem) = request_problem(&input.kind, &input.options, input.expires_at) {
        return Transition { result: OpenResult::Invalid(problem), next: None };
    }
    let body = RequestRevision {
        options: input.options.clone(),
        stamp: input.stamp.clone(),
        expires_at: input.expires_at,
        detail: input.detail.clone(),
    };
    let request = build_request(&input.id, &input.kind, &body, 1, now);
    Transition { result: OpenResult::Opened(request.clone()), next: Some(ApprovalRecord::Pending { request }) }
}

/// Replaces what a pending request asks with its next revision. The id, kind and creation time stay; everything else,
/// stamps included, is what `next` says. Every revision counts as a change, even one that repeats the last.
pub fn revise_transition(existing: Option<&ApprovalRecord>, next: &RequestRevision) -> Transition<ReviseResult> {
    let current = match existing {
        None => return Transition { result: ReviseResult::NotFound, next: None },
        Some(ApprovalRecord::Decided { decision, .. }) => {
            return Transition { result: ReviseResult::AlreadyDecided(decision.clone()), next: None }
        }
        Some(ApprovalRecord::Withdrawn { .. }) => return Transition { result: ReviseResult::Withdrawn, next: None },
        Some(ApprovalRecord::Pending { request }) => request,
    };
    if let Some(problem) = request_problem(&current.kind, &next.options, next.expires_at) {
        return Transition { result: ReviseResult::Invalid(problem), next: None };
    }
    let request = build_request(&current.id, &current.kind, next, current.revision + 1, current.created_at);
    Transition { result: ReviseResult::Revised(request.clone()), next: Some(ApprovalRecord::Pending { request }) }
}

/// Takes a pending request back. Withdrawing twice changes nothing and reports the first time; a decided request
/// cannot be withdrawn, and its decision comes back.
pub fn withdraw_transition(existing: Option<&ApprovalRecord>, now: f64) -> Transition<WithdrawResult> {
    match existing {
        None => Transition { result: WithdrawResult::NotFound, next: None },
        Some(ApprovalRecord::Decided { decision, .. }) => {
            Transition { result: WithdrawResult::AlreadyDecided(decision.clone()), next: None }
        }
        Some(ApprovalRecord::Withdrawn { withdrawn_at, .. }) => {
            Transition { result: WithdrawResult::Withdrawn { withdrawn_at: *withdrawn_at }, next: None }
        }
        Some(ApprovalRecord::Pending { request }) => Transition {
            result: WithdrawResult::Withdrawn { withdrawn_at: now },
            next: Some(ApprovalRecord::Withdrawn { request: request.clone(), withdrawn_at: now }),
        },
    }
}

/// Why a request cannot be asked as given, in the package's own sentence for logs, or `None` when it can. No options
/// cannot be decided, one id twice makes "the option chosen" ambiguous, and an effect other than approve or decline,
/// such as "approve always", would let a decision cover more than its one request.
pub fn request_problem(kind: &str, options: &[ApprovalOption], expires_at: Option<f64>) -> Option<String> {
    if !APPROVAL_KINDS.contains(&kind) {
        return Some(format!("\"{kind}\" is not a kind of request."));
    }
    if options.is_empty() {
        return Some("A request needs at least one option.".into());
    }
    let mut seen = std::collections::HashSet::new();
    for option in options {
        if option.id.is_empty() {
            return Some("Every option needs an id.".into());
        }
        if !seen.insert(option.id.as_str()) {
            return Some(format!("Option \"{}\" is offered twice.", option.id));
        }
        if !OPTION_EFFECTS.contains(&option.effect.as_str()) {
            return Some(format!("Option \"{}\" neither approves nor declines.", option.id));
        }
    }
    if expires_at.is_some_and(|at| !at.is_finite()) {
        return Some("The expiry is not a time.".into());
    }
    None
}

/// The stored request, from known fields only. A `null` detail is no detail, as a `null` stamp is no stamp.
fn build_request(id: &str, kind: &str, body: &RequestRevision, revision: i64, created_at: f64) -> ApprovalRequest {
    ApprovalRequest {
        id: id.to_owned(),
        kind: kind.to_owned(),
        options: body.options.clone(),
        revision,
        created_at,
        stamp: body.stamp.clone(),
        expires_at: body.expires_at,
        detail: body.detail.clone().filter(|d| !d.is_null()),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// in-memory-store.ts
// ---------------------------------------------------------------------------------------------------------------------

/// Requests held in memory, each settled once (`store.ts`'s contract, which the case file's `contract` part replays).
///
/// Each call holds the lock across its read, its transition and its write, so no other call sees the record half way
/// and the first valid decision is the only one that settles it. Keep it so: a read under one lock and a write under
/// another would let two decisions both read `pending` and both settle. Records are never dropped, so a second decision
/// always hears who decided first rather than being taken for an unknown request. Values are cloned in and out, so a
/// caller holding one cannot change what is stored.
pub struct InMemoryApprovalStore {
    records: Mutex<HashMap<String, ApprovalRecord>>,
    now: Box<dyn Fn() -> f64 + Send + Sync>,
}

impl InMemoryApprovalStore {
    /// `now` is the clock, injectable so tests can move time.
    pub fn new(now: impl Fn() -> f64 + Send + Sync + 'static) -> Self {
        Self { records: Mutex::new(HashMap::new()), now: Box::new(now) }
    }

    /// A store on the system clock.
    pub fn with_system_clock() -> Self {
        Self::new(|| {
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
        })
    }

    pub fn open(&self, request: &NewApprovalRequest) -> OpenResult {
        self.apply(&request.id, |current, now| open_transition(current, request, now))
    }

    pub fn revise(&self, request_id: &str, next: &RequestRevision) -> ReviseResult {
        self.apply(request_id, |current, _| revise_transition(current, next))
    }

    pub fn withdraw(&self, request_id: &str) -> WithdrawResult {
        self.apply(request_id, withdraw_transition)
    }

    pub fn decide(&self, decision: &Decision, running: &Running) -> DecideResult {
        self.apply(&decision.request_id, |current, now| {
            decide_transition(current, decision, &DecideContext { running: running.clone(), now })
        })
    }

    pub fn get(&self, request_id: &str) -> Option<ApprovalRecord> {
        self.lock().get(request_id).cloned()
    }

    pub fn standing(&self, request_id: &str, seen_revision: i64, running: &Running) -> Standing {
        let records = self.lock();
        request_standing(records.get(request_id), seen_revision, running, (self.now)())
    }

    /// The one place a record is read and written, under one lock.
    fn apply<R>(&self, request_id: &str, step: impl FnOnce(Option<&ApprovalRecord>, f64) -> Transition<R>) -> R {
        let mut records = self.lock();
        let Transition { result, next } = step(records.get(request_id), (self.now)());
        if let Some(next) = next {
            records.insert(request_id.to_owned(), next);
        }
        result
    }

    /// A poisoned lock still holds whole records, since every write is one `insert` after its transition returned.
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, ApprovalRecord>> {
        self.records.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    /// The package's case file: the same text its `cases.test.ts` holds the package to.
    const CASES: &str = include_str!("../../../../../packages/approval-core/test/cases.json");

    fn cases() -> Value {
        serde_json::from_str(CASES).expect("cases.json")
    }

    /// A number as the case file writes it: plain, or `{"$number": "NaN"}` for one JSON cannot hold.
    fn js_number(v: &Value) -> Option<f64> {
        match v {
            Value::Number(n) => n.as_f64(),
            Value::Object(o) => o.get("$number").and_then(Value::as_str).map(|s| match s {
                "Infinity" => f64::INFINITY,
                "-Infinity" => f64::NEG_INFINITY,
                _ => f64::NAN,
            }),
            _ => None,
        }
    }

    /// An open's or a revision's input. Its expiry is read by hand, since a marked number is not one serde can read.
    fn input<T: for<'de> Deserialize<'de>>(v: &Value, set_expiry: impl FnOnce(&mut T, Option<f64>)) -> T {
        let mut plain = v.clone();
        let expiry = plain.as_object_mut().and_then(|o| o.remove("expiresAt"));
        let mut parsed: T = serde_json::from_value(plain).unwrap_or_else(|e| panic!("an input of cases.json: {e}: {v}"));
        set_expiry(&mut parsed, expiry.as_ref().and_then(js_number));
        parsed
    }

    fn new_request(v: &Value) -> NewApprovalRequest {
        input(v, |r: &mut NewApprovalRequest, e| r.expires_at = e)
    }

    fn revision(v: &Value) -> RequestRevision {
        input(v, |r: &mut RequestRevision, e| r.expires_at = e)
    }

    fn parse<T: for<'de> Deserialize<'de>>(v: &Value) -> T {
        serde_json::from_value(v.clone()).unwrap_or_else(|e| panic!("cases.json: {e}: {v}"))
    }

    fn running_of(v: &Value) -> Running {
        if v.is_null() {
            Running::default()
        } else {
            parse(v)
        }
    }

    /// Structural equality on JSON, numbers by value, since the package writes `1000000` where serde writes `1000000.0`.
    fn same(a: &Value, b: &Value) -> bool {
        match (a, b) {
            (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
            (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
            (Value::Object(x), Value::Object(y)) => {
                x.len() == y.len() && x.iter().all(|(k, p)| y.get(k).is_some_and(|q| same(p, q)))
            }
            _ => a == b,
        }
    }

    type OpenRule<'a> = &'a dyn Fn(Option<&ApprovalRecord>, &NewApprovalRequest, f64) -> Transition<OpenResult>;
    type ReviseRule<'a> = &'a dyn Fn(Option<&ApprovalRecord>, &RequestRevision) -> Transition<ReviseResult>;
    type WithdrawRule<'a> = &'a dyn Fn(Option<&ApprovalRecord>, f64) -> Transition<WithdrawResult>;
    type DecideRule<'a> = &'a dyn Fn(Option<&ApprovalRecord>, &Decision, &DecideContext) -> Transition<DecideResult>;

    /// The four transitions, as values, so a test can hand the replay a mutant of one and see the file catch it.
    #[derive(Clone, Copy)]
    struct Rules<'a> {
        open: OpenRule<'a>,
        revise: ReviseRule<'a>,
        withdraw: WithdrawRule<'a>,
        decide: DecideRule<'a>,
    }

    const RULES: Rules<'static> =
        Rules { open: &open_transition, revise: &revise_transition, withdraw: &withdraw_transition, decide: &decide_transition };

    fn record_json(next: &Option<ApprovalRecord>) -> Value {
        next.as_ref().map(value_of).unwrap_or(Value::Null)
    }

    /// Every model case the rules answer otherwise than the file, described.
    fn replay_model(rules: Rules<'_>) -> Vec<String> {
        let all = cases();
        let mut failures = Vec::new();
        for (index, c) in all["model"].as_array().expect("model").iter().enumerate() {
            let record: Option<ApprovalRecord> = if c["record"].is_null() { None } else { Some(parse(&c["record"])) };
            let now = js_number(&c["now"]).expect("now");
            let op = &c["op"];
            let (result, next) = match op["op"].as_str() {
                Some("open") => {
                    let t = (rules.open)(record.as_ref(), &new_request(&op["input"]), now);
                    (t.result.to_json(), record_json(&t.next))
                }
                Some("revise") => {
                    let t = (rules.revise)(record.as_ref(), &revision(&op["input"]));
                    (t.result.to_json(), record_json(&t.next))
                }
                Some("withdraw") => {
                    let t = (rules.withdraw)(record.as_ref(), now);
                    (t.result.to_json(), record_json(&t.next))
                }
                Some("decide") => {
                    let context = DecideContext { running: running_of(&op["running"]), now };
                    let t = (rules.decide)(record.as_ref(), &parse(&op["decision"]), &context);
                    (t.result.to_json(), record_json(&t.next))
                }
                other => panic!("cases.json: an operation {other:?}"),
            };
            if !same(&result, &c["result"]) || !same(&next, &c["next"]) {
                failures.push(format!(
                    "model case {}: answered {result} and wrote {next}; the file says {} and {}",
                    index + 1,
                    c["result"],
                    c["next"]
                ));
            }
        }
        failures
    }

    /// Every contract step the store answers otherwise than the file, on a fresh store per case with its clock set to
    /// each step's time.
    fn replay_contract() -> Vec<String> {
        let all = cases();
        let mut failures = Vec::new();
        for c in all["contract"].as_array().expect("contract") {
            let clock = Arc::new(Mutex::new(0.0_f64));
            let reader = clock.clone();
            let store = InMemoryApprovalStore::new(move || *reader.lock().unwrap());
            for (index, step) in c["steps"].as_array().expect("steps").iter().enumerate() {
                *clock.lock().unwrap() = js_number(&step["now"]).expect("now");
                let id = step["requestId"].as_str().unwrap_or_default();
                let answer = match step["call"].as_str() {
                    Some("open") => store.open(&new_request(&step["input"])).to_json(),
                    Some("revise") => store.revise(id, &revision(&step["input"])).to_json(),
                    Some("withdraw") => store.withdraw(id).to_json(),
                    Some("decide") => store.decide(&parse(&step["decision"]), &running_of(&step["running"])).to_json(),
                    Some("get") => record_json(&store.get(id)),
                    Some("standing") => {
                        let view = &step["view"];
                        let seen = view["seenRevision"].as_i64().expect("seenRevision");
                        store.standing(id, seen, &running_of(&view["running"])).to_json()
                    }
                    other => panic!("cases.json: a call {other:?}"),
                };
                if !same(&answer, &step["result"]) {
                    failures.push(format!(
                        "{}, step {} ({}): answered {answer}; the file says {}",
                        c["name"],
                        index + 1,
                        step["call"],
                        step["result"]
                    ));
                }
            }
        }
        failures
    }

    #[test]
    fn the_store_answers_every_contract_case_of_the_package() {
        let all = cases();
        assert!(all["contract"].as_array().expect("contract").len() >= 30, "cases.json holds the contract suite");
        let failures = replay_contract();
        assert!(failures.is_empty(), "{} contract steps differ:\n{}", failures.len(), failures.join("\n"));
    }

    #[test]
    fn the_transitions_answer_every_model_case_of_the_package() {
        let all = cases();
        assert!(all["model"].as_array().expect("model").len() >= 1_000, "cases.json holds the model check's classes");
        let failures = replay_model(RULES);
        assert!(failures.is_empty(), "{} model cases differ:\n{}", failures.len(), failures.join("\n"));
    }

    /// The same mutants as the package's `cases.test.ts`: each a mistake a port could make, each caught by the file.
    #[test]
    fn the_case_file_catches_each_mutant_of_the_rules() {
        let late = |r: Option<&ApprovalRecord>, d: &Decision, c: &DecideContext| {
            let now = if r.and_then(|r| r.request().expires_at) == Some(c.now) { c.now - 1.0 } else { c.now };
            decide_transition(r, d, &DecideContext { running: c.running.clone(), now })
        };
        let helper_money = |r: Option<&ApprovalRecord>, d: &Decision, c: &DecideContext| {
            let as_owner = Decision { role: if d.role == "helper" { "owner".into() } else { d.role.clone() }, ..d.clone() };
            let mut t = decide_transition(r, &as_owner, c);
            if let DecideResult::Settled(s) = &mut t.result {
                s.role = d.role.clone();
                let settled = s.clone();
                if let Some(ApprovalRecord::Decided { decision, .. }) = &mut t.next {
                    *decision = settled;
                }
            }
            t
        };
        let again = |r: Option<&ApprovalRecord>, d: &Decision, c: &DecideContext| match r {
            Some(ApprovalRecord::Decided { request, .. }) => {
                decide_transition(Some(&ApprovalRecord::Pending { request: request.clone() }), d, c)
            }
            _ => decide_transition(r, d, c),
        };
        let keeps_stamps = |r: Option<&ApprovalRecord>, next: &RequestRevision| {
            let mut kept = next.clone();
            if let Some(old) = r {
                kept.stamp.turn_id = kept.stamp.turn_id.or_else(|| old.request().stamp.turn_id.clone());
                kept.stamp.attempt_id = kept.stamp.attempt_id.or_else(|| old.request().stamp.attempt_id.clone());
            }
            revise_transition(r, &kept)
        };
        let withdraw_moves = |r: Option<&ApprovalRecord>, now: f64| match r {
            Some(ApprovalRecord::Withdrawn { request, .. }) => {
                withdraw_transition(Some(&ApprovalRecord::Pending { request: request.clone() }), now)
            }
            _ => withdraw_transition(r, now),
        };
        let mutants: [(&str, Rules<'_>); 5] = [
            ("an expiry one moment late", Rules { decide: &late, ..RULES }),
            ("a helper may decide money", Rules { decide: &helper_money, ..RULES }),
            ("a decided request settles again", Rules { decide: &again, ..RULES }),
            ("a revision keeps the stamps it does not name", Rules { revise: &keeps_stamps, ..RULES }),
            ("a second withdrawal moves its time", Rules { withdraw: &withdraw_moves, ..RULES }),
        ];
        for (name, rules) in mutants {
            assert!(!replay_model(rules).is_empty(), "the case file did not catch the mutant: {name}");
        }
    }

    fn owner_ask(id: &str) -> NewApprovalRequest {
        NewApprovalRequest {
            id: id.into(),
            kind: "money".into(),
            options: vec![ApprovalOption { id: "yes".into(), label: Some("Yes".into()), effect: "approve".into() }],
            stamp: Stamp::default(),
            expires_at: None,
            detail: None,
        }
    }

    /// Settle once under real threads: of many decisions racing on one request, one settles it and every other hears
    /// that first decision. The lock in `apply` is what holds this; the replay above is sequential.
    #[test]
    fn racing_decisions_settle_a_request_once() {
        let store = Arc::new(InMemoryApprovalStore::new(|| 5.0));
        assert!(matches!(store.open(&owner_ask("r")), OpenResult::Opened(_)));
        let barrier = Arc::new(Barrier::new(16));
        let handles: Vec<_> = (0..16)
            .map(|n| {
                let (store, barrier) = (store.clone(), barrier.clone());
                std::thread::spawn(move || {
                    barrier.wait();
                    let decision = Decision {
                        request_id: "r".into(),
                        option_id: "yes".into(),
                        seen_revision: 1,
                        decided_by: format!("owner@{n}"),
                        role: "owner".into(),
                    };
                    store.decide(&decision, &Running::default())
                })
            })
            .collect();
        let results: Vec<DecideResult> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        let settled: Vec<&SettledDecision> =
            results.iter().filter_map(|r| if let DecideResult::Settled(s) = r { Some(s) } else { None }).collect();
        assert_eq!(settled.len(), 1, "exactly one decision settles the request");
        for result in &results {
            match result {
                DecideResult::Settled(_) => {}
                DecideResult::AlreadyDecided(first) => assert_eq!(first, settled[0], "every other hears the first"),
                other => panic!("a racing decision was answered {other:?}"),
            }
        }
        let stored = store.get("r");
        assert!(matches!(stored, Some(ApprovalRecord::Decided { decision, .. }) if &decision == settled[0]));
    }

    #[test]
    fn a_stamp_is_what_runs_whatever_the_request_carried() {
        let claimed = Stamp { turn_id: Some("claimed".into()), attempt_id: Some("claimed".into()) };
        assert_eq!(stamp_request(&claimed, &Running::default()), Stamp::default());
        let running = Stamp { turn_id: Some("t2".into()), attempt_id: None };
        assert_eq!(stamp_request(&claimed, &running), running);
        assert!(binding_holds(&Stamp::default(), &running));
        assert_eq!(binding_break(&claimed, &running), Some(SupersededReason::TurnEnded));
    }

    #[test]
    fn a_helper_decides_messages_and_replies_only_and_nothing_unknown_decides() {
        for kind in APPROVAL_KINDS {
            assert!(may_decide("owner", kind));
            assert_eq!(may_decide("helper", kind), kind == "message" || kind == "reply", "{kind}");
            assert!(!may_decide("admin", kind));
        }
        assert!(!may_decide("owner", "refund_everything"));
    }

    /// The wire shapes are the package's, so row 216 can hand the page a record or an answer as it is.
    #[test]
    fn records_and_answers_serialise_to_the_packages_shapes() {
        let store = InMemoryApprovalStore::new(|| 7.0);
        let opened = serde_json::to_value(store.open(&owner_ask("r"))).unwrap();
        assert!(same(
            &opened,
            &json!({ "ok": true, "request": { "id": "r", "kind": "money", "revision": 1, "createdAt": 7,
                "options": [{ "id": "yes", "label": "Yes", "effect": "approve" }] } })
        ));
        let record = serde_json::to_value(store.get("r")).unwrap();
        assert_eq!(record["status"], "pending");
        let back: ApprovalRecord = serde_json::from_value(record).unwrap();
        assert_eq!(Some(back), store.get("r"));
        let standing = serde_json::to_value(store.standing("r", 1, &Running::default())).unwrap();
        assert_eq!(standing, json!({ "state": "open", "reason": "waiting" }));
        assert!(InMemoryApprovalStore::with_system_clock().get("r").is_none());
    }
}
