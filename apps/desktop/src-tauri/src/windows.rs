//! The shell's bounded transport, never a second application or approval owner.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, VecDeque};
use std::sync::{Mutex, MutexGuard};
use tauri::{Runtime, State, Webview};

pub const SECONDARY: &str = "secondary";
const VERSION: u64 = 1;
const SAFE_INTEGER: u64 = 9_007_199_254_740_991;

// A source parity test below checks every value against item 163b's types.ts.
const LIMITS: &[(&str, usize)] = &[
    ("snapshotBytes", 256 * 1024),
    ("intentBytes", 128 * 1024),
    ("receiptBytes", 2048),
    ("idBytes", 128),
    ("labelBytes", 1024),
    ("textBytes", 32 * 1024),
    ("draftBytes", 64 * 1024),
    ("askBytes", 64 * 1024),
    ("fileChunkBytes", 64 * 1024),
    ("terminalBatchBytes", 32 * 1024),
    ("viewBytes", 16 * 1024 * 1024),
    ("items", 100),
    ("options", 16),
    ("dimension", 1000),
    ("depth", 12),
    ("fields", 16),
    ("arrayItems", 128),
    ("nodes", 4096),
    ("queuedIntents", 32),
    ("queuedBytes", 512 * 1024),
    ("retainedReceipts", 128),
    ("retainedBytes", 1024 * 1024),
    ("startWindowMs", 30_000),
];
fn limit(name: &str) -> usize {
    LIMITS
        .iter()
        .find(|(n, _)| *n == name)
        .expect("known protocol limit")
        .1
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    Malformed,
    UnsupportedVersion,
    TooLarge,
    StaleOwner,
    StaleScope,
    WrongTarget,
    StaleDisplay,
    StaleSequence,
    SequenceGap,
    SnapshotRequired,
    Expired,
    DeadlineTooFar,
    OperationConflict,
    QueueFull,
    NotAvailable,
}
type Result<T> = std::result::Result<T, Refusal>;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Target {
    Lane {
        #[serde(rename = "laneId")]
        lane_id: String,
    },
    SessionTerminal {
        #[serde(rename = "sessionId")]
        session_id: String,
    },
    PanelPane {
        #[serde(rename = "tabId")]
        tab_id: u64,
        #[serde(rename = "paneId")]
        pane_id: u64,
    },
}
impl Target {
    fn validate(&self) -> Result<()> {
        match self {
            Self::Lane { lane_id } => text(&Value::String(lane_id.clone()), "idBytes", true),
            Self::SessionTerminal { session_id } => {
                text(&Value::String(session_id.clone()), "idBytes", true)
            }
            Self::PanelPane { tab_id, pane_id }
                if (1..=SAFE_INTEGER).contains(tab_id) && (1..=SAFE_INTEGER).contains(pane_id) =>
            {
                Ok(())
            }
            _ => Err(Refusal::Malformed),
        }
    }
    fn is_lane(&self) -> bool {
        matches!(self, Self::Lane { .. })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Identity {
    version: u64,
    owner_epoch: u64,
    scope_generation: u64,
    target: Target,
    display_generation: u64,
    sequence: u64,
}
impl Identity {
    fn validate(&self) -> Result<()> {
        if self.version != VERSION {
            return Err(Refusal::UnsupportedVersion);
        }
        if [
            self.owner_epoch,
            self.scope_generation,
            self.display_generation,
            self.sequence,
        ]
        .iter()
        .any(|v| !(1..=SAFE_INTEGER).contains(v))
        {
            return Err(Refusal::Malformed);
        }
        self.target.validate()
    }
    fn generation(&self, current: &Self) -> Result<()> {
        if self.version != current.version {
            Err(Refusal::UnsupportedVersion)
        } else if self.owner_epoch != current.owner_epoch {
            Err(Refusal::StaleOwner)
        } else if self.scope_generation != current.scope_generation {
            Err(Refusal::StaleScope)
        } else if self.target != current.target {
            Err(Refusal::WrongTarget)
        } else if self.display_generation != current.display_generation {
            Err(Refusal::StaleDisplay)
        } else {
            Ok(())
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Intent {
    kind: String,
    operation_id: u64,
    start_deadline: u64,
    seen: Identity,
    action: Value,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    kind: String,
    identity: Identity,
    view: Value,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Receipt {
    kind: String,
    operation_id: u64,
    identity: Identity,
    state: String,
    reason: String,
}
impl Receipt {
    fn new(intent: &Intent, identity: &Identity, state: &str, reason: &str) -> Self {
        Self {
            kind: "receipt".into(),
            operation_id: intent.operation_id,
            identity: identity.clone(),
            state: state.into(),
            reason: reason.into(),
        }
    }
}

fn object<'a>(v: &'a Value, keys: &[&str]) -> Result<&'a Map<String, Value>> {
    let o = v.as_object().ok_or(Refusal::Malformed)?;
    if o.len() != keys.len() || keys.iter().any(|k| !o.contains_key(*k)) {
        return Err(Refusal::Malformed);
    }
    Ok(o)
}
fn integer(v: &Value, min: u64, max: u64) -> Result<u64> {
    v.as_u64()
        .filter(|v| (min..=max).contains(v))
        .ok_or(Refusal::Malformed)
}
fn text(v: &Value, max: &str, nonempty: bool) -> Result<()> {
    let s = v.as_str().ok_or(Refusal::Malformed)?;
    if nonempty && s.is_empty() {
        return Err(Refusal::Malformed);
    }
    if s.len() > limit(max) {
        return Err(Refusal::TooLarge);
    }
    Ok(())
}
fn choice(v: &Value, choices: &[&str]) -> Result<()> {
    if choices.iter().any(|s| v.as_str() == Some(s)) {
        Ok(())
    } else {
        Err(Refusal::Malformed)
    }
}
fn array<'a>(v: &'a Value, max: &str) -> Result<&'a Vec<Value>> {
    let a = v.as_array().ok_or(Refusal::Malformed)?;
    if a.len() > limit(max) {
        return Err(Refusal::TooLarge);
    }
    Ok(a)
}
fn wire(v: &Value, max: &str) -> Result<usize> {
    fn walk(
        v: &Value,
        depth: usize,
        nodes: &mut usize,
        strings: &mut usize,
        max: usize,
    ) -> Result<()> {
        if *nodes == 0 || depth > limit("depth") {
            return Err(Refusal::TooLarge);
        }
        *nodes -= 1;
        match v {
            Value::Object(o) => {
                if o.len() > limit("fields") || o.keys().any(|k| k.len() > limit("idBytes")) {
                    return Err(Refusal::TooLarge);
                }
                for (key, child) in o {
                    *strings += key.len();
                    if *strings > max {
                        return Err(Refusal::TooLarge);
                    }
                    walk(child, depth + 1, nodes, strings, max)?;
                }
            }
            Value::Array(_) => {
                for child in array(v, "arrayItems")? {
                    walk(child, depth + 1, nodes, strings, max)?;
                }
            }
            Value::String(s) => {
                *strings += s.len();
                if *strings > max {
                    return Err(Refusal::TooLarge);
                }
            }
            _ => (),
        }
        Ok(())
    }
    walk(v, 0, &mut limit("nodes"), &mut 0, limit(max))?;
    let bytes = serde_json::to_vec(v).map_err(|_| Refusal::Malformed)?.len();
    if bytes > limit(max) {
        Err(Refusal::TooLarge)
    } else {
        Ok(bytes)
    }
}
fn identity(v: &Value) -> Result<Identity> {
    let i: Identity = serde_json::from_value(v.clone()).map_err(|_| Refusal::Malformed)?;
    i.validate()?;
    Ok(i)
}
fn dimensions(o: &Map<String, Value>) -> Result<()> {
    integer(&o["columns"], 1, limit("dimension") as u64)?;
    integer(&o["rows"], 1, limit("dimension") as u64)?;
    Ok(())
}
fn chunk(o: &Map<String, Value>, field: &str, max: &str) -> Result<()> {
    text(&o[field], max, false)?;
    let offset = integer(&o["offset"], 0, limit("viewBytes") as u64)?;
    let total = integer(&o["totalBytes"], 0, limit("viewBytes") as u64)?;
    if offset + o[field].as_str().unwrap().len() as u64 > total {
        return Err(Refusal::Malformed);
    }
    Ok(())
}
fn ask_reference(o: &Map<String, Value>) -> Result<()> {
    for k in ["itemId", "requestId", "renderReceipt"] {
        text(&o[k], "idBytes", true)?;
    }
    integer(&o["presentationVersion"], 1, SAFE_INTEGER)?;
    Ok(())
}
fn validate_action(v: &Value, target: &Target) -> Result<()> {
    let kind = v["kind"].as_str().ok_or(Refusal::Malformed)?;
    if kind == "focus" || kind == "return" {
        object(v, &["kind"])?;
        return Ok(());
    }
    if kind == "terminal-input" || kind == "terminal-resize" {
        if target.is_lane() {
            return Err(Refusal::WrongTarget);
        }
        return if kind == "terminal-input" {
            text(
                &object(v, &["kind", "data"])?["data"],
                "terminalBatchBytes",
                true,
            )
        } else {
            dimensions(object(v, &["kind", "columns", "rows"])?)
        };
    }
    if !target.is_lane() {
        return Err(Refusal::WrongTarget);
    }
    match kind {
        "draft" | "send" => text(
            &object(v, &["kind", "text"])?["text"],
            "draftBytes",
            kind == "send",
        ),
        "interrupt" => object(v, &["kind"]).map(|_| ()),
        "pane-read" => {
            let o = object(v, &["kind", "pane", "resourceId", "offset"])?;
            choice(&o["pane"], &["diff", "preview", "tests", "files"])?;
            text(&o["resourceId"], "idBytes", true)?;
            integer(&o["offset"], 0, limit("viewBytes") as u64)?;
            Ok(())
        }
        "file-edit" => {
            let o = object(
                v,
                &[
                    "kind",
                    "bufferId",
                    "bufferVersion",
                    "offset",
                    "totalBytes",
                    "text",
                ],
            )?;
            text(&o["bufferId"], "idBytes", true)?;
            integer(&o["bufferVersion"], 1, SAFE_INTEGER)?;
            chunk(o, "text", "fileChunkBytes")
        }
        "file-save" | "file-reload" => {
            let fields = if kind == "file-save" {
                &["kind", "bufferId", "bufferVersion", "conflict"][..]
            } else {
                &["kind", "bufferId", "bufferVersion"][..]
            };
            let o = object(v, fields)?;
            text(&o["bufferId"], "idBytes", true)?;
            integer(&o["bufferVersion"], 1, SAFE_INTEGER)?;
            if kind == "file-save" {
                choice(&o["conflict"], &["check", "overwrite"])?;
            }
            Ok(())
        }
        "preview-reload" => text(
            &object(v, &["kind", "resourceId"])?["resourceId"],
            "idBytes",
            true,
        ),
        "approval-response" | "clarification-response" => {
            let fields = if kind == "approval-response" {
                &[
                    "kind",
                    "itemId",
                    "requestId",
                    "renderReceipt",
                    "presentationVersion",
                    "choiceId",
                ][..]
            } else {
                &[
                    "kind",
                    "itemId",
                    "requestId",
                    "renderReceipt",
                    "presentationVersion",
                    "choiceId",
                    "text",
                ][..]
            };
            let o = object(v, fields)?;
            ask_reference(o)?;
            text(&o["choiceId"], "idBytes", true)?;
            if kind == "clarification-response" {
                text(&o["text"], "draftBytes", false)?;
            }
            Ok(())
        }
        _ => Err(Refusal::Malformed),
    }
}
fn validate_view(v: &Value, target: &Target) -> Result<()> {
    let kind = v["kind"].as_str().ok_or(Refusal::Malformed)?;
    if (kind == "terminal") == target.is_lane() {
        return Err(Refusal::WrongTarget);
    }
    match kind {
        "lane" => {
            let o = object(v, &["kind", "title", "draft", "offset", "hasMore", "items"])?;
            text(&o["title"], "labelBytes", false)?;
            text(&o["draft"], "draftBytes", false)?;
            integer(&o["offset"], 0, limit("viewBytes") as u64)?;
            if !o["hasMore"].is_boolean() {
                return Err(Refusal::Malformed);
            }
            let mut ids = std::collections::HashSet::new();
            for item in array(&o["items"], "items")? {
                let p = if item["kind"] == "text" {
                    let p = object(item, &["kind", "itemId", "text"])?;
                    text(&p["text"], "textBytes", false)?;
                    p
                } else {
                    let p = object(
                        item,
                        &[
                            "kind",
                            "askKind",
                            "itemId",
                            "requestId",
                            "renderReceipt",
                            "presentationVersion",
                            "title",
                            "exactAction",
                            "options",
                            "state",
                        ],
                    )?;
                    choice(&p["kind"], &["ask"])?;
                    choice(&p["askKind"], &["approval", "clarification"])?;
                    ask_reference(p)?;
                    text(&p["title"], "labelBytes", false)?;
                    text(&p["exactAction"], "askBytes", false)?;
                    choice(&p["state"], &["open", "pending", "settled"])?;
                    let options = array(&p["options"], "options")?;
                    if options.is_empty() {
                        return Err(Refusal::Malformed);
                    }
                    let mut choices = std::collections::HashSet::new();
                    for option in options {
                        let q = object(option, &["id", "label"])?;
                        text(&q["id"], "idBytes", true)?;
                        text(&q["label"], "labelBytes", true)?;
                        if !choices.insert(q["id"].as_str().unwrap()) {
                            return Err(Refusal::Malformed);
                        }
                    }
                    p
                };
                text(&p["itemId"], "idBytes", true)?;
                if !ids.insert(p["itemId"].as_str().unwrap()) {
                    return Err(Refusal::Malformed);
                }
            }
            Ok(())
        }
        "pane" => {
            let o = object(
                v,
                &["kind", "pane", "resourceId", "offset", "hasMore", "text"],
            )?;
            choice(&o["pane"], &["diff", "preview", "tests", "files"])?;
            text(&o["resourceId"], "idBytes", true)?;
            integer(&o["offset"], 0, limit("viewBytes") as u64)?;
            if !o["hasMore"].is_boolean() {
                return Err(Refusal::Malformed);
            }
            text(&o["text"], "textBytes", false)
        }
        "file" => {
            let o = object(
                v,
                &[
                    "kind",
                    "bufferId",
                    "bufferVersion",
                    "offset",
                    "totalBytes",
                    "text",
                ],
            )?;
            text(&o["bufferId"], "idBytes", true)?;
            integer(&o["bufferVersion"], 1, SAFE_INTEGER)?;
            chunk(o, "text", "fileChunkBytes")
        }
        "terminal" => {
            let o = object(
                v,
                &["kind", "offset", "totalBytes", "data", "columns", "rows"],
            )?;
            chunk(o, "data", "terminalBatchBytes")?;
            dimensions(o)
        }
        _ => Err(Refusal::Malformed),
    }
}
fn decode_intent(v: Value) -> Result<Intent> {
    wire(&v, "intentBytes")?;
    let o = object(
        &v,
        &["kind", "operationId", "startDeadline", "seen", "action"],
    )?;
    choice(&o["kind"], &["intent"])?;
    integer(&o["operationId"], 1, SAFE_INTEGER)?;
    integer(&o["startDeadline"], 1, SAFE_INTEGER)?;
    let seen = identity(&o["seen"])?;
    validate_action(&o["action"], &seen.target)?;
    serde_json::from_value(v).map_err(|_| Refusal::Malformed)
}
fn decode_snapshot(v: Value) -> Result<Snapshot> {
    wire(&v, "snapshotBytes")?;
    let o = object(&v, &["kind", "identity", "view"])?;
    choice(&o["kind"], &["snapshot"])?;
    let i = identity(&o["identity"])?;
    validate_view(&o["view"], &i.target)?;
    serde_json::from_value(v).map_err(|_| Refusal::Malformed)
}
fn decode_receipt(v: Value) -> Result<Receipt> {
    wire(&v, "receiptBytes")?;
    let o = object(&v, &["kind", "operationId", "identity", "state", "reason"])?;
    choice(&o["kind"], &["receipt"])?;
    integer(&o["operationId"], 1, SAFE_INTEGER)?;
    identity(&o["identity"])?;
    match o["state"].as_str() {
        Some("pending") => choice(&o["reason"], &["queued", "started"]),
        Some("accepted") => choice(&o["reason"], &["completed"]),
        Some("unknown") => choice(
            &o["reason"],
            &["evicted", "owner_timeout", "outcome_unknown"],
        ),
        Some("refused") => serde_json::from_value::<Refusal>(o["reason"].clone())
            .map(|_| ())
            .map_err(|_| Refusal::Malformed),
        _ => Err(Refusal::Malformed),
    }?;
    serde_json::from_value(v).map_err(|_| Refusal::Malformed)
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Lifecycle {
    Ready,
    Revoked,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Registration {
    label: &'static str,
    role: &'static str,
    target: Option<Target>,
    lifecycle: Lifecycle,
    owner_epoch: u64,
    scope_generation: u64,
    display_generation: u64,
}
#[derive(Clone, Debug, Serialize)]
pub struct Delivery {
    sender: &'static str,
    target: Target,
    intent: Intent,
    receipt: Receipt,
}
struct Entry {
    delivery: Delivery,
    body: Vec<u8>,
    reserved: usize,
    finished: bool,
}
struct Slot {
    registration: Registration,
    snapshot: Option<Snapshot>,
    entries: BTreeMap<u64, Entry>,
    queue: VecDeque<u64>,
    active: Option<u64>,
    high_water: u64,
    retained_bytes: usize,
    queued_bytes: usize,
}
pub struct Registry {
    main: Registration,
    secondary: Option<Slot>,
    display_generation: u64,
}
impl Default for Registry {
    fn default() -> Self {
        Self {
            main: Registration {
                label: crate::MAIN,
                role: "main",
                target: None,
                lifecycle: Lifecycle::Ready,
                owner_epoch: 1,
                scope_generation: 1,
                display_generation: 1,
            },
            secondary: None,
            display_generation: 1,
        }
    }
}
impl Registry {
    fn owner(&self, caller: &str) -> Result<()> {
        if caller == crate::MAIN && self.main.lifecycle == Lifecycle::Ready {
            Ok(())
        } else {
            Err(Refusal::NotAvailable)
        }
    }
    pub fn is_secondary(&self, caller: &str) -> bool {
        caller == SECONDARY
            && self
                .secondary
                .as_ref()
                .is_some_and(|s| s.registration.lifecycle == Lifecycle::Ready)
    }
    fn child(&self, caller: &str) -> Result<&Slot> {
        if !self.is_secondary(caller) {
            return Err(Refusal::NotAvailable);
        }
        self.secondary.as_ref().ok_or(Refusal::NotAvailable)
    }
    fn bootstrap(&self, caller: &str) -> Result<Registration> {
        if caller == crate::MAIN {
            self.owner(caller)?;
            Ok(self.main.clone())
        } else {
            Ok(self.child(caller)?.registration.clone())
        }
    }
    // This is a native registration seam for 163f, not a page command or a window constructor.
    pub(crate) fn register_secondary(&mut self, target: Target) -> Result<Registration> {
        target.validate()?;
        if self
            .secondary
            .as_ref()
            .is_some_and(|s| s.registration.lifecycle == Lifecycle::Ready || s.active.is_some())
        {
            return Err(Refusal::NotAvailable);
        }
        self.display_generation = self
            .display_generation
            .checked_add(1)
            .filter(|n| *n <= SAFE_INTEGER)
            .ok_or(Refusal::NotAvailable)?;
        let registration = Registration {
            label: SECONDARY,
            role: "secondary",
            target: Some(target),
            lifecycle: Lifecycle::Ready,
            owner_epoch: self.main.owner_epoch,
            scope_generation: self.main.scope_generation,
            display_generation: self.display_generation,
        };
        self.secondary = Some(Slot {
            registration: registration.clone(),
            snapshot: None,
            entries: BTreeMap::new(),
            queue: VecDeque::new(),
            active: None,
            high_water: 0,
            retained_bytes: 0,
            queued_bytes: 0,
        });
        Ok(registration)
    }
    pub(crate) fn revoke_secondary(&mut self) {
        if let Some(s) = &mut self.secondary {
            s.registration.lifecycle = Lifecycle::Revoked;
            s.snapshot = None;
            for id in s.queue.drain(..) {
                let e = s.entries.get_mut(&id).expect("queued entry");
                e.delivery.receipt = Receipt::new(
                    &e.delivery.intent,
                    &e.delivery.intent.seen,
                    "refused",
                    "stale_display",
                );
                e.finished = true;
            }
            s.queued_bytes = 0;
        }
    }
    fn publish(&mut self, caller: &str, input: Value) -> Result<()> {
        self.owner(caller)?;
        let snapshot = decode_snapshot(input)?;
        let s = self.secondary.as_mut().ok_or(Refusal::NotAvailable)?;
        if s.registration.lifecycle != Lifecycle::Ready {
            return Err(Refusal::NotAvailable);
        }
        snapshot.identity.generation(&s.assigned())?;
        if s.snapshot
            .as_ref()
            .is_some_and(|p| snapshot.identity.sequence <= p.identity.sequence)
        {
            return Err(Refusal::StaleSequence);
        }
        s.snapshot = Some(snapshot);
        Ok(())
    }
    fn snapshot(&self, caller: &str, seen: &Identity) -> Result<Snapshot> {
        let s = self.child(caller)?;
        seen.validate()?;
        seen.generation(&s.assigned())?;
        s.snapshot.clone().ok_or(Refusal::SnapshotRequired)
    }
    fn enqueue(&mut self, caller: &str, input: Value, now: u64) -> Result<Receipt> {
        self.child(caller)?;
        let intent = decode_intent(input)?;
        let s = self.secondary.as_mut().ok_or(Refusal::NotAvailable)?;
        intent.seen.generation(&s.assigned())?;
        let current = s
            .snapshot
            .as_ref()
            .ok_or(Refusal::SnapshotRequired)?
            .identity
            .clone();
        let body = serde_json::to_vec(&intent).map_err(|_| Refusal::Malformed)?;
        if let Some(e) = s.entries.get(&intent.operation_id) {
            return if e.body == body {
                Ok(e.delivery.receipt.clone())
            } else {
                Err(Refusal::OperationConflict)
            };
        }
        if intent.operation_id <= s.high_water {
            return Ok(Receipt::new(&intent, &current, "unknown", "evicted"));
        }
        // Even refused ids are consumed, so a retry cannot become an execution after capacity changes.
        s.high_water = intent.operation_id;
        intent.start(&current, now)?;
        let reserved = body.len() + limit("receiptBytes");
        if s.queue.len() >= limit("queuedIntents")
            || s.queued_bytes + body.len() > limit("queuedBytes")
            || s.entries.len() >= limit("retainedReceipts")
            || s.retained_bytes + reserved > limit("retainedBytes")
        {
            return Err(Refusal::QueueFull);
        }
        let receipt = Receipt::new(&intent, &current, "pending", "queued");
        let delivery = Delivery {
            sender: SECONDARY,
            target: s.registration.target.clone().expect("assigned target"),
            intent,
            receipt: receipt.clone(),
        };
        s.queue.push_back(delivery.intent.operation_id);
        s.queued_bytes += body.len();
        s.retained_bytes += reserved;
        s.entries.insert(
            delivery.intent.operation_id,
            Entry {
                delivery,
                body,
                reserved,
                finished: false,
            },
        );
        Ok(receipt)
    }
    fn drain(&mut self, caller: &str, now: u64) -> Result<Option<Delivery>> {
        self.owner(caller)?;
        let Some(s) = &mut self.secondary else {
            return Ok(None);
        };
        if s.active.is_some() || s.registration.lifecycle != Lifecycle::Ready {
            return Ok(None);
        }
        let current = s
            .snapshot
            .as_ref()
            .ok_or(Refusal::SnapshotRequired)?
            .identity
            .clone();
        while let Some(id) = s.queue.pop_front() {
            let e = s.entries.get_mut(&id).expect("queued entry");
            s.queued_bytes -= e.body.len();
            if let Err(reason) = e.delivery.intent.start(&current, now) {
                e.delivery.receipt =
                    Receipt::new(&e.delivery.intent, &current, "refused", reason.name());
                e.finished = true;
                continue;
            }
            e.delivery.receipt = Receipt::new(&e.delivery.intent, &current, "pending", "started");
            s.active = Some(id);
            return Ok(Some(e.delivery.clone()));
        }
        Ok(None)
    }
    fn complete(&mut self, caller: &str, input: Value) -> Result<Receipt> {
        self.owner(caller)?;
        let receipt = decode_receipt(input)?;
        let s = self.secondary.as_mut().ok_or(Refusal::NotAvailable)?;
        receipt.identity.generation(&s.assigned())?;
        if s.active != Some(receipt.operation_id)
            || receipt.state == "pending"
            || receipt.reason == "evicted"
        {
            return Err(Refusal::NotAvailable);
        }
        let e = s
            .entries
            .get_mut(&receipt.operation_id)
            .ok_or(Refusal::NotAvailable)?;
        if receipt.identity.sequence < e.delivery.receipt.identity.sequence {
            return Err(Refusal::StaleSequence);
        }
        // Unknown is not cancellation. Keep the active reservation until main reconciles it.
        if receipt.state != "unknown" {
            e.finished = true;
            s.active = None;
        }
        e.delivery.receipt = receipt.clone();
        Ok(receipt)
    }
    fn receipt(&self, caller: &str, seen: &Identity, operation_id: u64) -> Result<Receipt> {
        let s = self.child(caller)?;
        seen.validate()?;
        seen.generation(&s.assigned())?;
        if !(1..=SAFE_INTEGER).contains(&operation_id) {
            return Err(Refusal::Malformed);
        }
        if let Some(e) = s.entries.get(&operation_id) {
            return Ok(e.delivery.receipt.clone());
        }
        if operation_id > s.high_water {
            return Err(Refusal::NotAvailable);
        }
        Ok(Receipt {
            kind: "receipt".into(),
            operation_id,
            identity: seen.clone(),
            state: "unknown".into(),
            reason: "evicted".into(),
        })
    }
    fn forget(&mut self, caller: &str, seen: &Identity, through: u64) -> Result<()> {
        self.owner(caller)?;
        seen.validate()?;
        if !(1..=SAFE_INTEGER).contains(&through) {
            return Err(Refusal::Malformed);
        }
        let s = self.secondary.as_mut().ok_or(Refusal::NotAvailable)?;
        seen.generation(&s.assigned())?;
        s.entries.retain(|id, e| {
            if *id <= through && e.finished {
                s.retained_bytes -= e.reserved;
                false
            } else {
                true
            }
        });
        Ok(())
    }
}
impl Slot {
    fn assigned(&self) -> Identity {
        Identity {
            version: VERSION,
            owner_epoch: self.registration.owner_epoch,
            scope_generation: self.registration.scope_generation,
            display_generation: self.registration.display_generation,
            target: self.registration.target.clone().expect("assigned target"),
            sequence: 1,
        }
    }
}
impl Intent {
    fn start(&self, current: &Identity, now: u64) -> Result<()> {
        self.seen.generation(current)?;
        if self.seen.sequence < current.sequence {
            return Err(Refusal::StaleSequence);
        }
        if self.seen.sequence > current.sequence {
            return Err(Refusal::SequenceGap);
        }
        if now > SAFE_INTEGER {
            return Err(Refusal::Malformed);
        }
        if self.start_deadline <= now {
            return Err(Refusal::Expired);
        }
        if self.start_deadline - now > limit("startWindowMs") as u64 {
            return Err(Refusal::DeadlineTooFar);
        }
        Ok(())
    }
}
impl Refusal {
    fn name(self) -> &'static str {
        match self {
            Self::Malformed => "malformed",
            Self::UnsupportedVersion => "unsupported_version",
            Self::TooLarge => "too_large",
            Self::StaleOwner => "stale_owner",
            Self::StaleScope => "stale_scope",
            Self::WrongTarget => "wrong_target",
            Self::StaleDisplay => "stale_display",
            Self::StaleSequence => "stale_sequence",
            Self::SequenceGap => "sequence_gap",
            Self::SnapshotRequired => "snapshot_required",
            Self::Expired => "expired",
            Self::DeadlineTooFar => "deadline_too_far",
            Self::OperationConflict => "operation_conflict",
            Self::QueueFull => "queue_full",
            Self::NotAvailable => "not_available",
        }
    }
}

#[derive(Default)]
pub struct Windows(pub(crate) Mutex<Registry>);
impl Windows {
    fn lock(&self) -> Result<MutexGuard<'_, Registry>> {
        self.0.lock().map_err(|_| Refusal::NotAvailable)
    }
    pub fn allows(&self, label: &str, command: &str) -> bool {
        label == crate::MAIN
            || (self.lock().is_ok_and(|r| r.is_secondary(label))
                && BRIDGE_COMMANDS.contains(&command))
    }
}
// Adding any application command elsewhere never adds secondary authority.
pub const BRIDGE_COMMANDS: &[&str] = &[
    "windows_bootstrap",
    "windows_snapshot",
    "windows_enqueue",
    "windows_receipt",
    "windows_focus",
    "windows_publish",
    "windows_drain",
    "windows_complete",
    "windows_forget",
];
fn now() -> Result<u64> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| Refusal::NotAvailable)
        .and_then(|d| u64::try_from(d.as_millis()).map_err(|_| Refusal::NotAvailable))
}

// Locked Tauri 2.12.7 src/webview/mod.rs:2604 injects this actual message webview, ignoring payload labels.
#[tauri::command]
pub fn windows_bootstrap<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
) -> Result<Registration> {
    state.lock()?.bootstrap(webview.label())
}
#[tauri::command]
pub fn windows_publish<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    input: Value,
) -> Result<()> {
    state.lock()?.publish(webview.label(), input)
}
#[tauri::command]
pub fn windows_snapshot<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    seen: Identity,
) -> Result<Snapshot> {
    state.lock()?.snapshot(webview.label(), &seen)
}
#[tauri::command]
pub fn windows_enqueue<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    input: Value,
) -> Result<Receipt> {
    state.lock()?.enqueue(webview.label(), input, now()?)
}
#[tauri::command]
pub fn windows_drain<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
) -> Result<Option<Delivery>> {
    state.lock()?.drain(webview.label(), now()?)
}
#[tauri::command]
pub fn windows_complete<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    input: Value,
) -> Result<Receipt> {
    state.lock()?.complete(webview.label(), input)
}
#[tauri::command]
pub fn windows_receipt<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    seen: Identity,
    operation_id: u64,
) -> Result<Receipt> {
    state.lock()?.receipt(webview.label(), &seen, operation_id)
}
#[tauri::command]
pub fn windows_forget<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    seen: Identity,
    through: u64,
) -> Result<()> {
    state.lock()?.forget(webview.label(), &seen, through)
}
#[tauri::command]
pub fn windows_focus<R: Runtime>(webview: Webview<R>, state: State<'_, Windows>) -> Result<()> {
    state.lock()?.bootstrap(webview.label())?;
    let window = webview.window();
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|_| Refusal::NotAvailable)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::Manager;

    fn target() -> Target {
        Target::Lane {
            lane_id: "lane-a".into(),
        }
    }
    fn registry() -> (Registry, Identity) {
        let mut r = Registry::default();
        r.register_secondary(target()).unwrap();
        let i = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&i)).unwrap();
        (r, i)
    }
    fn snapshot(i: &Identity) -> Value {
        json!({"kind":"snapshot", "identity":i, "view":{"kind":"lane", "title":"Lane", "draft":"", "offset":0, "hasMore":false, "items":[]}})
    }
    fn intent(i: &Identity, id: u64) -> Value {
        json!({"kind":"intent", "operationId":id, "startDeadline":2000, "seen":i, "action":{"kind":"send", "text":"hello"}})
    }
    fn completed(i: &Identity, id: u64) -> Value {
        json!({"kind":"receipt", "operationId":id, "identity":i, "state":"accepted", "reason":"completed"})
    }

    #[test]
    fn protocol_limits_and_version_match_typescript() {
        let source = include_str!("../../src/windows/types.ts");
        assert!(source.contains(&format!("export const PROTOCOL_VERSION = {VERSION};")));
        let section = source
            .split("export const LIMITS = Object.freeze({")
            .nth(1)
            .unwrap()
            .split("});")
            .next()
            .unwrap();
        let actual: BTreeMap<_, _> = section
            .lines()
            .filter_map(|line| {
                let (key, expr) = line.trim().trim_end_matches(',').split_once(':')?;
                let value = expr
                    .split('*')
                    .map(|n| n.trim().replace('_', "").parse::<usize>().unwrap())
                    .product::<usize>();
                Some((key, value))
            })
            .collect();
        assert_eq!(actual, LIMITS.iter().copied().collect());
    }

    #[test]
    fn registration_is_exact_native_only_and_has_one_secondary_slot() {
        let mut r = Registry::default();
        assert_eq!(r.bootstrap(crate::MAIN).unwrap().role, "main");
        assert!(r.bootstrap(SECONDARY).is_err());
        let assigned = r.register_secondary(target()).unwrap();
        assert_eq!(assigned.target, Some(target()));
        assert_eq!(assigned.lifecycle, Lifecycle::Ready);
        for label in ["outpost", "unknown", "secondary-2", "main-forged"] {
            assert!(r.bootstrap(label).is_err());
        }
        assert_eq!(
            r.register_secondary(target()).unwrap_err(),
            Refusal::NotAvailable
        );
        r.revoke_secondary();
        assert!(!r.is_secondary(SECONDARY));
        let next = r.register_secondary(target()).unwrap();
        assert!(next.display_generation > assigned.display_generation);
    }

    #[test]
    fn only_owner_publishes_drains_completes_or_releases_receipts() {
        let (mut r, i) = registry();
        r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        for caller in [SECONDARY, "outpost", "unknown", "main-forged"] {
            assert_eq!(r.publish(caller, snapshot(&i)), Err(Refusal::NotAvailable));
            assert_eq!(r.drain(caller, 1000).unwrap_err(), Refusal::NotAvailable);
            assert_eq!(
                r.complete(caller, completed(&i, 1)),
                Err(Refusal::NotAvailable)
            );
            assert_eq!(r.forget(caller, &i, 1), Err(Refusal::NotAvailable));
        }
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());
        assert_eq!(
            r.complete(crate::MAIN, completed(&i, 1)).unwrap().state,
            "accepted"
        );
        let mut losing = completed(&i, 1);
        losing["state"] = json!("refused");
        losing["reason"] = json!("expired");
        assert_eq!(r.complete(crate::MAIN, losing), Err(Refusal::NotAvailable));
        assert_eq!(r.receipt(SECONDARY, &i, 1).unwrap().state, "accepted");
        r.forget(crate::MAIN, &i, 1).unwrap();
        assert_eq!(r.receipt(SECONDARY, &i, 1).unwrap().reason, "evicted");
    }

    #[test]
    fn wrong_target_or_generation_cannot_read_queue_publish_or_complete() {
        let (mut r, i) = registry();
        r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        r.drain(crate::MAIN, 1000).unwrap();
        let cases = [
            ("version", json!(2), Refusal::UnsupportedVersion),
            ("ownerEpoch", json!(2), Refusal::StaleOwner),
            ("scopeGeneration", json!(2), Refusal::StaleScope),
            (
                "target",
                json!({"kind":"lane","laneId":"other"}),
                Refusal::WrongTarget,
            ),
            ("displayGeneration", json!(9), Refusal::StaleDisplay),
        ];
        for (field, value, reason) in cases {
            let mut wrong = serde_json::to_value(&i).unwrap();
            wrong[field] = value;
            let wrong: Identity = serde_json::from_value(wrong).unwrap();
            assert_eq!(
                r.snapshot(SECONDARY, &wrong).unwrap_err(),
                reason,
                "{field}"
            );
            assert_eq!(
                r.receipt(SECONDARY, &wrong, 1).unwrap_err(),
                reason,
                "{field}"
            );
            assert_eq!(
                r.enqueue(SECONDARY, intent(&wrong, 2), 1000).unwrap_err(),
                reason,
                "{field}"
            );
            assert_eq!(
                r.publish(crate::MAIN, snapshot(&wrong)),
                Err(reason),
                "{field}"
            );
            assert_eq!(
                r.complete(crate::MAIN, completed(&wrong, 1)),
                Err(reason),
                "{field}"
            );
        }
    }

    #[test]
    fn replay_conflicts_eviction_and_serial_drain_never_execute_twice() {
        let (mut r, i) = registry();
        let first = r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        assert_eq!(r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap(), first);
        let mut changed = intent(&i, 1);
        changed["action"]["text"] = json!("other");
        assert_eq!(
            r.enqueue(SECONDARY, changed, 1000),
            Err(Refusal::OperationConflict)
        );
        r.enqueue(SECONDARY, intent(&i, 2), 1000).unwrap();
        let delivery = r.drain(crate::MAIN, 1000).unwrap().unwrap();
        assert_eq!(delivery.sender, SECONDARY);
        assert_eq!(delivery.target, target());
        assert_eq!(delivery.receipt.reason, "started");
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_none());
        assert_eq!(
            r.complete(crate::MAIN, completed(&i, 2)),
            Err(Refusal::NotAvailable)
        );
        r.complete(crate::MAIN, completed(&i, 1)).unwrap();
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap().state,
            "accepted"
        );
        r.forget(crate::MAIN, &i, 2).unwrap();
        assert_eq!(
            r.secondary.as_ref().unwrap().entries.len(),
            1,
            "unfinished records cannot be evicted"
        );
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap().reason,
            "evicted"
        );
        assert_eq!(
            r.drain(crate::MAIN, 1000)
                .unwrap()
                .unwrap()
                .intent
                .operation_id,
            2
        );
    }

    #[test]
    fn queued_deadlines_and_sequences_are_rechecked_before_starting() {
        let (mut r, i) = registry();
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 1), 2000),
            Err(Refusal::Expired)
        );
        let mut far = intent(&i, 2);
        far["startDeadline"] = json!(31_001);
        assert_eq!(
            r.enqueue(SECONDARY, far, 1000),
            Err(Refusal::DeadlineTooFar)
        );
        r.enqueue(SECONDARY, intent(&i, 3), 1000).unwrap();
        assert!(r.drain(crate::MAIN, 2000).unwrap().is_none());
        assert_eq!(r.receipt(SECONDARY, &i, 3).unwrap().reason, "expired");
        r.enqueue(SECONDARY, intent(&i, 4), 1000).unwrap();
        let mut next = i.clone();
        next.sequence += 1;
        r.publish(crate::MAIN, snapshot(&next)).unwrap();
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_none());
        assert_eq!(
            r.receipt(SECONDARY, &i, 4).unwrap().reason,
            "stale_sequence"
        );
        assert_eq!(
            r.publish(crate::MAIN, snapshot(&i)),
            Err(Refusal::StaleSequence)
        );
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 5), 1000),
            Err(Refusal::StaleSequence)
        );
        next.sequence += 1;
        assert_eq!(
            r.enqueue(SECONDARY, intent(&next, 6), 1000),
            Err(Refusal::SequenceGap)
        );
    }

    #[test]
    fn unknown_outcome_holds_serialization_and_revocation_does_not_cancel_started_work() {
        let (mut r, i) = registry();
        r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        r.enqueue(SECONDARY, intent(&i, 2), 1000).unwrap();
        r.drain(crate::MAIN, 1000).unwrap();
        let mut unknown = completed(&i, 1);
        unknown["state"] = json!("unknown");
        unknown["reason"] = json!("owner_timeout");
        r.complete(crate::MAIN, unknown).unwrap();
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_none());
        r.forget(crate::MAIN, &i, 2).unwrap();
        assert_eq!(r.secondary.as_ref().unwrap().entries.len(), 2);
        r.revoke_secondary();
        assert!(r.snapshot(SECONDARY, &i).is_err());
        assert!(r.register_secondary(target()).is_err());
        r.complete(crate::MAIN, completed(&i, 1)).unwrap();
        r.register_secondary(target()).unwrap();
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 1), 1000),
            Err(Refusal::StaleDisplay)
        );
    }

    #[test]
    fn mailbox_count_and_byte_limits_refuse_without_growing() {
        let (mut r, i) = registry();
        for id in 1..=limit("queuedIntents") {
            r.enqueue(SECONDARY, intent(&i, id as u64), 1000).unwrap();
        }
        let before = r.secondary.as_ref().unwrap().retained_bytes;
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 33), 1000),
            Err(Refusal::QueueFull)
        );
        let s = r.secondary.as_ref().unwrap();
        assert_eq!(s.queue.len(), limit("queuedIntents"));
        assert_eq!(s.retained_bytes, before);
        let (mut r, i) = registry();
        let mut id = 0;
        loop {
            id += 1;
            let mut input = intent(&i, id);
            input["action"]["text"] = json!("x".repeat(limit("draftBytes")));
            if r.enqueue(SECONDARY, input, 1000) == Err(Refusal::QueueFull) {
                break;
            }
            assert!(id < limit("queuedIntents") as u64);
        }
        let s = r.secondary.as_ref().unwrap();
        assert!(s.queue.len() < limit("queuedIntents"));
        assert!(s.queued_bytes <= limit("queuedBytes"));
        assert!(s.retained_bytes <= limit("retainedBytes"));
    }

    #[test]
    fn retained_receipt_count_and_byte_limits_require_owner_release() {
        let (mut r, i) = registry();
        for id in 1..=limit("retainedReceipts") as u64 {
            r.enqueue(SECONDARY, intent(&i, id), 1000).unwrap();
            r.drain(crate::MAIN, 1000).unwrap();
            r.complete(crate::MAIN, completed(&i, id)).unwrap();
        }
        let before = r.secondary.as_ref().unwrap().retained_bytes;
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 129), 1000),
            Err(Refusal::QueueFull)
        );
        assert_eq!(
            r.secondary.as_ref().unwrap().entries.len(),
            limit("retainedReceipts")
        );
        assert_eq!(r.secondary.as_ref().unwrap().retained_bytes, before);
        r.forget(crate::MAIN, &i, 128).unwrap();
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 129), 1000).unwrap().state,
            "unknown"
        );
        r.enqueue(SECONDARY, intent(&i, 130), 1000).unwrap();
        let (mut r, i) = registry();
        for id in 1..100 {
            let mut input = intent(&i, id);
            input["action"]["text"] = json!("x".repeat(limit("draftBytes")));
            if r.enqueue(SECONDARY, input, 1000) == Err(Refusal::QueueFull) {
                let s = r.secondary.as_ref().unwrap();
                assert!(s.entries.len() < limit("retainedReceipts"));
                assert!(s.retained_bytes <= limit("retainedBytes"));
                assert!(s.queue.is_empty());
                return;
            }
            r.drain(crate::MAIN, 1000).unwrap();
            r.complete(crate::MAIN, completed(&i, id)).unwrap();
        }
        panic!("receipt byte limit did not refuse");
    }

    #[test]
    fn closed_protocol_rejects_raw_calls_extra_fields_and_oversize_exact_actions() {
        let (_, i) = registry();
        for action in [
            json!({"kind":"invoke","method":"chat_input"}),
            json!({"kind":"dispatch","path":"/tmp/x"}),
            json!({"kind":"send","text":"x","sender":"main"}),
            json!({"kind":"terminal-input","data":"x"}),
        ] {
            let mut input = intent(&i, 1);
            input["action"] = action;
            assert!(decode_intent(input).is_err());
        }
        let mut input = intent(&i, 1);
        input["sender"] = json!("main");
        assert_eq!(decode_intent(input), Err(Refusal::Malformed));
        let mut p = snapshot(&i);
        p["view"]["items"] = json!([{"kind":"ask","askKind":"approval","itemId":"a","requestId":"b","renderReceipt":"c",
            "presentationVersion":1,"title":"Send","exactAction":"x".repeat(limit("askBytes")),"options":[{"id":"allow","label":"Allow"}],"state":"open"}]);
        assert!(decode_snapshot(p.clone()).is_ok());
        p["view"]["items"][0]["exactAction"] = json!("x".repeat(limit("askBytes") + 1));
        assert_eq!(decode_snapshot(p), Err(Refusal::TooLarge));
        let mut deep = json!(null);
        for _ in 0..14 {
            deep = json!([deep]);
        }
        assert_eq!(wire(&deep, "snapshotBytes"), Err(Refusal::TooLarge));
    }

    #[test]
    fn every_protocol_action_and_view_is_closed_and_target_specific() {
        let (_, i) = registry();
        let actions = [
            json!({"kind":"draft","text":""}),
            json!({"kind":"send","text":"hello"}),
            json!({"kind":"interrupt"}),
            json!({"kind":"pane-read","pane":"diff","resourceId":"r","offset":0}),
            json!({"kind":"file-edit","bufferId":"b","bufferVersion":1,"offset":0,"totalBytes":3,"text":"猫"}),
            json!({"kind":"file-save","bufferId":"b","bufferVersion":1,"conflict":"check"}),
            json!({"kind":"file-reload","bufferId":"b","bufferVersion":1}),
            json!({"kind":"preview-reload","resourceId":"r"}),
            json!({"kind":"approval-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceId":"yes"}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceId":"yes","text":""}),
            json!({"kind":"focus"}),
            json!({"kind":"return"}),
        ];
        for action in actions {
            let mut input = intent(&i, 1);
            input["action"] = action;
            assert!(decode_intent(input.clone()).is_ok(), "{input}");
            input["action"]["rawCommand"] = json!("arbitrary");
            assert_eq!(decode_intent(input), Err(Refusal::Malformed));
        }
        for target in [
            Target::SessionTerminal {
                session_id: "s".into(),
            },
            Target::PanelPane {
                tab_id: 1,
                pane_id: 2,
            },
        ] {
            let mut terminal = i.clone();
            terminal.target = target;
            for action in [
                json!({"kind":"terminal-input","data":"a"}),
                json!({"kind":"terminal-resize","columns":80,"rows":24}),
                json!({"kind":"focus"}),
                json!({"kind":"return"}),
            ] {
                let mut input = intent(&terminal, 1);
                input["action"] = action;
                assert!(decode_intent(input).is_ok());
            }
            assert_eq!(
                decode_intent(intent(&terminal, 1)),
                Err(Refusal::WrongTarget)
            );
            let mut p = snapshot(&terminal);
            p["view"] = json!({"kind":"terminal","offset":0,"totalBytes":3,"data":"猫","columns":80,"rows":24});
            assert!(decode_snapshot(p.clone()).is_ok());
            p["view"]["rows"] = json!(1001);
            assert_eq!(decode_snapshot(p), Err(Refusal::Malformed));
        }
        for view in [
            json!({"kind":"pane","pane":"tests","resourceId":"r","offset":0,"hasMore":true,"text":"hi"}),
            json!({"kind":"file","bufferId":"b","bufferVersion":1,"offset":0,"totalBytes":3,"text":"猫"}),
        ] {
            let mut p = snapshot(&i);
            p["view"] = view;
            assert!(decode_snapshot(p.clone()).is_ok());
            p["view"]["privateState"] = json!(true);
            assert_eq!(decode_snapshot(p), Err(Refusal::Malformed));
        }
    }

    #[test]
    fn wire_bounds_include_utf8_escaping_structure_and_safe_integers() {
        let (_, i) = registry();
        let mut input = intent(&i, 1);
        input["startDeadline"] = json!(0);
        assert_eq!(decode_intent(input), Err(Refusal::Malformed));
        for field in ["operationId", "startDeadline"] {
            let mut input = intent(&i, 1);
            input[field] = json!(SAFE_INTEGER + 1);
            assert_eq!(decode_intent(input), Err(Refusal::Malformed));
        }
        let mut input = intent(&i, 1);
        input["action"]["text"] = json!("猫".repeat(limit("draftBytes") / 3 + 1));
        assert_eq!(decode_intent(input), Err(Refusal::TooLarge));
        let mut input = intent(&i, 1);
        input["action"]["text"] = json!("\0".repeat(limit("draftBytes")));
        assert_eq!(
            decode_intent(input),
            Err(Refusal::TooLarge),
            "escaped wire bytes count too"
        );
        assert_eq!(
            wire(
                &json!("x".repeat(limit("snapshotBytes") + 1)),
                "snapshotBytes"
            ),
            Err(Refusal::TooLarge)
        );
        assert_eq!(
            wire(
                &json!(vec![Value::Null; limit("arrayItems") + 1]),
                "snapshotBytes"
            ),
            Err(Refusal::TooLarge)
        );
        let fields: Map<_, _> = (0..=limit("fields"))
            .map(|n| (n.to_string(), Value::Null))
            .collect();
        assert_eq!(
            wire(&Value::Object(fields), "snapshotBytes"),
            Err(Refusal::TooLarge)
        );
        let nodes = json!(vec![json!(vec![Value::Null; 128]); 32]);
        assert_eq!(wire(&nodes, "snapshotBytes"), Err(Refusal::TooLarge));
        let mut receipt = completed(&i, 1);
        receipt["identity"]["target"]["laneId"] = json!("\0".repeat(129));
        assert_eq!(decode_receipt(receipt), Err(Refusal::TooLarge));
        assert!(
            serde_json::from_str::<Value>(r#""\ud800""#).is_err(),
            "Rust refuses isolated surrogates before the bridge"
        );
    }

    type Mock = tauri::test::MockRuntime;
    fn call(
        view: &tauri::WebviewWindow<Mock>,
        command: &str,
        body: Value,
    ) -> std::result::Result<Value, Value> {
        use tauri::ipc::{CallbackFn, InvokeBody};
        tauri::test::get_ipc_response(
            view,
            tauri::webview::InvokeRequest {
                cmd: command.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .map(|v| v.deserialize().unwrap())
    }

    #[test]
    fn tauri_injects_actual_caller_ignoring_forged_body_labels_and_owner_flags() {
        let app = tauri::test::mock_builder()
            .manage(Windows::default())
            .invoke_handler(|invoke| {
                crate::app_invoke(
                    invoke,
                    tauri::generate_handler![
                        windows_bootstrap,
                        windows_publish,
                        windows_snapshot,
                        windows_enqueue,
                        windows_drain,
                        windows_complete,
                        windows_receipt,
                        windows_forget,
                    ],
                )
            })
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let child = tauri::WebviewWindowBuilder::new(&app, SECONDARY, Default::default())
            .build()
            .unwrap();
        let state = app.state::<Windows>();
        state.lock().unwrap().register_secondary(target()).unwrap();
        let i = state.lock().unwrap().secondary.as_ref().unwrap().assigned();
        let forged =
            json!({"label":"main", "sender":"main", "owner":true, "webview":{"label":"main"}});
        assert_eq!(
            call(&child, "windows_bootstrap", forged.clone()).unwrap()["role"],
            "secondary"
        );
        let mut body = forged.clone();
        body["input"] = snapshot(&i);
        assert_eq!(
            call(&child, "windows_publish", body.clone()),
            Err(json!("not_available"))
        );
        call(&main, "windows_publish", body).unwrap();
        let mut input = intent(&i, 1);
        input["startDeadline"] = json!(now().unwrap() + 20_000);
        let mut body = forged.clone();
        body["input"] = input;
        assert_eq!(
            call(&child, "windows_enqueue", body).unwrap()["reason"],
            "queued"
        );
        assert_eq!(
            call(&child, "windows_drain", forged.clone()),
            Err(json!("not_available"))
        );
        let delivery = call(&main, "windows_drain", forged.clone()).unwrap();
        assert_eq!(delivery["sender"], SECONDARY);
        assert_eq!(delivery["target"], json!({"kind":"lane","laneId":"lane-a"}));
        let mut body = forged.clone();
        body["input"] = completed(&i, 1);
        assert_eq!(
            call(&child, "windows_complete", body.clone()),
            Err(json!("not_available"))
        );
        call(&main, "windows_complete", body).unwrap();
        let mut wrong = i.clone();
        wrong.target = Target::Lane {
            lane_id: "other".into(),
        };
        for cmd in ["windows_snapshot", "windows_receipt"] {
            assert_eq!(
                call(&child, cmd, json!({"seen":wrong,"operationId":1})),
                Err(json!("wrong_target"))
            );
        }
        assert_eq!(
            call(&child, "windows_receipt", json!({"seen":i,"operationId":1})).unwrap()["state"],
            "accepted"
        );
        assert_eq!(
            call(&child, "windows_snapshot", json!({"seen":i})).unwrap()["kind"],
            "snapshot"
        );
        // Renderer events never enter a registry method. Even an emitted command name supplies no data.
        use tauri::Emitter;
        child
            .emit("windows_publish", json!({"input":snapshot(&wrong)}))
            .unwrap();
        child
            .emit("windows_complete", json!({"input":completed(&i, 2)}))
            .unwrap();
        child
            .emit("windows_enqueue", json!({"input":intent(&i, 2)}))
            .unwrap();
        assert_eq!(
            state
                .lock()
                .unwrap()
                .secondary
                .as_ref()
                .unwrap()
                .entries
                .len(),
            1
        );
        assert_eq!(
            call(&child, "windows_receipt", json!({"seen":i,"operationId":2})),
            Err(json!("not_available"))
        );
        assert_eq!(
            call(&child, "windows_snapshot", json!({"seen":i})).unwrap()["identity"]["target"],
            json!({"kind":"lane","laneId":"lane-a"})
        );
    }
}
