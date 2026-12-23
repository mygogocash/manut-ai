//! The shell's bounded transport, never a second application or approval owner.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, VecDeque};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Manager, Runtime, State, Webview, WindowEvent};

// Which window has the keyboard, the menu's requests for it and the commands that bring a window forward (item 163l).
pub mod focus;

pub const SECONDARY: &str = "secondary";
const VERSION: u64 = 1;
const OWN_WORDS: &str = "other";
const SAFE_INTEGER: u64 = 9_007_199_254_740_991;
/// How many carries a finished operation's receipt record outlives (`Registry::carry_secondary`). The records are small and the
/// shell's `retainedReceipts` cap still bounds them, so this covers the window's pending receipt poll across several reloads.
const RECEIPT_CARRIES: u8 = 8;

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
    ("questions", 16),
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
fn validate_options(v: &Value) -> Result<()> {
    let options = array(v, "options")?;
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
    Ok(())
}
/// Whether `c` is white space as JavaScript's `String.prototype.trim` reads it: WhiteSpace (tab, vertical tab, form feed, U+FEFF and
/// every Zs character) and LineTerminator (LF, CR, U+2028, U+2029). Rust's `char::is_whitespace` differs on two characters: it counts
/// U+0085 and not U+FEFF. The window refuses own words that are blank with `text.trim() === ""` (`protocol.ts`), so this side reads
/// blank the same way, or one side would take as words what the other refuses (item 265b).
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'
            | '\u{000A}'
            | '\u{000B}'
            | '\u{000C}'
            | '\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}
/// Whether `words` are empty or only white space, as `words.trim() === ""` reads them in JavaScript.
fn js_blank(words: &str) -> bool {
    words.chars().all(js_space)
}
fn validate_choice_ids(v: &Value, min: usize) -> Result<bool> {
    let list = array(v, "options")?;
    if list.len() < min {
        return Err(Refusal::Malformed);
    }
    let mut seen = std::collections::HashSet::new();
    let mut has_other = false;
    for entry in list {
        text(entry, "idBytes", true)?;
        let s = entry.as_str().unwrap();
        if !seen.insert(s) {
            return Err(Refusal::Malformed);
        }
        if s == OWN_WORDS {
            has_other = true;
        }
    }
    Ok(has_other)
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
    if kind == "terminal-input" || kind == "terminal-resize" || kind == "terminal-delivered" {
        if target.is_lane() {
            return Err(Refusal::WrongTarget);
        }
        return match kind {
            "terminal-input" => {
                let o = object(v, &["kind", "generation", "data"])?;
                integer(&o["generation"], 1, SAFE_INTEGER)?;
                text(&o["data"], "terminalBatchBytes", true)
            }
            "terminal-resize" => {
                let o = object(v, &["kind", "generation", "columns", "rows"])?;
                integer(&o["generation"], 1, SAFE_INTEGER)?;
                dimensions(o)
            }
            _ => object(v, &["kind"]).map(|_| ()),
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
        // A Stop names the turn the window was shown running (item 221f), which main stops and no other; one with no number is a Stop of
        // a lane whose runtime numbers no turns, carried out as before.
        "interrupt" => {
            if v.as_object().is_some_and(|o| o.contains_key("turn")) {
                integer(&object(v, &["kind", "turn"])?["turn"], 1, SAFE_INTEGER).map(|_| ())
            } else {
                object(v, &["kind"]).map(|_| ())
            }
        }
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
        "file-save" | "file-reload" | "file-close" | "file-discard" => {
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
        "approval-response" => {
            let o = object(
                v,
                &[
                    "kind",
                    "itemId",
                    "requestId",
                    "renderReceipt",
                    "presentationVersion",
                    "choiceId",
                ],
            )?;
            ask_reference(o)?;
            text(&o["choiceId"], "idBytes", true)
        }
        "clarification-response" => {
            let map = v.as_object().ok_or(Refusal::Malformed)?;
            let has_choice = map.contains_key("choiceId");
            let has_choices = map.contains_key("choiceIds");
            let has_answers = map.contains_key("answers");
            if usize::from(has_choice) + usize::from(has_choices) + usize::from(has_answers) != 1 {
                return Err(Refusal::Malformed);
            }
            if has_choice {
                let o = object(
                    v,
                    &[
                        "kind",
                        "itemId",
                        "requestId",
                        "renderReceipt",
                        "presentationVersion",
                        "choiceId",
                        "text",
                    ],
                )?;
                ask_reference(o)?;
                text(&o["choiceId"], "idBytes", true)?;
                text(&o["text"], "draftBytes", false)
            } else if has_choices {
                let o = object(
                    v,
                    &[
                        "kind",
                        "itemId",
                        "requestId",
                        "renderReceipt",
                        "presentationVersion",
                        "choiceIds",
                        "text",
                    ],
                )?;
                ask_reference(o)?;
                let has_other = validate_choice_ids(&o["choiceIds"], 1)?;
                text(&o["text"], "draftBytes", false)?;
                let words = o["text"].as_str().unwrap();
                if !has_other && !words.is_empty() {
                    return Err(Refusal::Malformed);
                }
                if has_other && js_blank(words) {
                    return Err(Refusal::Malformed);
                }
                Ok(())
            } else {
                let o = object(
                    v,
                    &[
                        "kind",
                        "itemId",
                        "requestId",
                        "renderReceipt",
                        "presentationVersion",
                        "answers",
                    ],
                )?;
                ask_reference(o)?;
                let answers = array(&o["answers"], "questions")?;
                if answers.is_empty() {
                    return Err(Refusal::Malformed);
                }
                let mut qids = std::collections::HashSet::new();
                for entry in answers {
                    let e = object(entry, &["questionId", "choiceIds", "text"])?;
                    text(&e["questionId"], "idBytes", true)?;
                    if !qids.insert(e["questionId"].as_str().unwrap()) {
                        return Err(Refusal::Malformed);
                    }
                    let has_other = validate_choice_ids(&e["choiceIds"], 0)?;
                    text(&e["text"], "draftBytes", false)?;
                    let words = e["text"].as_str().unwrap();
                    if !has_other && !words.is_empty() {
                        return Err(Refusal::Malformed);
                    }
                    if has_other && js_blank(words) {
                        return Err(Refusal::Malformed);
                    }
                }
                Ok(())
            }
        }
        _ => Err(Refusal::Malformed),
    }
}
/// One page of a pane (item 163h): text for the Diff, Tests and Preview, entries for the file list, and for the Preview the address its
/// page may be drawn at. The shapes are `types.ts`'s `PaneView`.
fn validate_pane(v: &Value) -> Result<()> {
    let o = object(
        v,
        &[
            "kind",
            "pane",
            "resourceId",
            "offset",
            "hasMore",
            "text",
            "frame",
            "entries",
        ],
    )?;
    choice(&o["pane"], &["diff", "preview", "tests", "files"])?;
    text(&o["resourceId"], "idBytes", true)?;
    integer(&o["offset"], 0, limit("viewBytes") as u64)?;
    if !o["hasMore"].is_boolean() {
        return Err(Refusal::Malformed);
    }
    text(&o["text"], "textBytes", false)?;
    if !o["frame"].is_null() {
        text(&o["frame"], "labelBytes", true)?;
    }
    let mut ids = std::collections::HashSet::new();
    for entry in array(&o["entries"], "items")? {
        let p = object(entry, &["id", "label"])?;
        text(&p["id"], "idBytes", true)?;
        text(&p["label"], "labelBytes", true)?;
        if !ids.insert(p["id"].as_str().unwrap()) {
            return Err(Refusal::Malformed);
        }
    }
    Ok(())
}
/// A text file of the lane and the edit buffer main holds for it (item 163h): `types.ts`'s `FileView`.
fn validate_file(v: &Value) -> Result<()> {
    let o = object(
        v,
        &[
            "kind",
            "bufferId",
            "bufferVersion",
            "offset",
            "totalBytes",
            "text",
            "path",
            "editable",
            "cut",
            "state",
            "conflict",
            "error",
        ],
    )?;
    text(&o["bufferId"], "idBytes", true)?;
    integer(&o["bufferVersion"], 1, SAFE_INTEGER)?;
    chunk(o, "text", "fileChunkBytes")?;
    text(&o["path"], "labelBytes", true)?;
    if !o["editable"].is_boolean() || !o["cut"].is_boolean() {
        return Err(Refusal::Malformed);
    }
    choice(&o["state"], &["clean", "dirty", "busy", "saved"])?;
    if !o["conflict"].is_null() {
        text(&o["conflict"], "idBytes", true)?;
    }
    if !o["error"].is_null() {
        choice(
            &o["error"],
            &[
                "too_large",
                "path_refused",
                "not_a_lane",
                "already_exists",
                "untracked",
                "not_editable",
                "write_unsupported",
                "unwritten",
            ],
        )?;
    }
    Ok(())
}
fn validate_view(v: &Value, target: &Target) -> Result<()> {
    let kind = v["kind"].as_str().ok_or(Refusal::Malformed)?;
    if (kind == "terminal") == target.is_lane() {
        return Err(Refusal::WrongTarget);
    }
    match kind {
        "lane" => {
            // `side` is the pane beside the lane (item 163h): absent when main publishes none, and when there it is a pane page or a
            // file, never another lane view and never null, so a view has one way to say it has no pane
            let has_side = v.as_object().is_some_and(|o| o.contains_key("side"));
            // `turn` is the core's number of the turn the lane runs now (item 221f): absent when none runs or main knows no number, and
            // never null, so the window's Stop through main names exactly the turn it was shown, as its Stop through the core does
            let has_turn = v.as_object().is_some_and(|o| o.contains_key("turn"));
            let mut keys = vec!["kind", "title", "draft", "offset", "hasMore", "items"];
            if has_side {
                keys.push("side");
            }
            if has_turn {
                keys.push("turn");
            }
            let o = object(v, &keys)?;
            if has_turn {
                integer(&o["turn"], 1, SAFE_INTEGER)?;
            }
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
                    let has_multi = item.as_object().is_some_and(|m| m.contains_key("multi"));
                    let has_questions = item.as_object().is_some_and(|m| m.contains_key("questions"));
                    if has_multi && has_questions {
                        return Err(Refusal::Malformed);
                    }
                    let mut ask_keys = vec![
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
                    ];
                    if has_multi {
                        ask_keys.push("multi");
                    }
                    if has_questions {
                        ask_keys.push("questions");
                    }
                    let p = object(item, &ask_keys)?;
                    choice(&p["kind"], &["ask"])?;
                    choice(&p["askKind"], &["approval", "clarification"])?;
                    ask_reference(p)?;
                    text(&p["title"], "labelBytes", false)?;
                    text(&p["exactAction"], "askBytes", false)?;
                    choice(&p["state"], &["open", "pending", "settled"])?;
                    validate_options(&p["options"])?;
                    if has_multi
                        && (p["askKind"].as_str() != Some("clarification")
                            || p["state"].as_str() == Some("settled")
                            || p["multi"].as_bool() != Some(true))
                    {
                        return Err(Refusal::Malformed);
                    }
                    if has_questions {
                        if p["askKind"].as_str() != Some("clarification")
                            || p["state"].as_str() == Some("settled")
                        {
                            return Err(Refusal::Malformed);
                        }
                        let questions = array(&p["questions"], "questions")?;
                        if questions.len() < 2 {
                            return Err(Refusal::Malformed);
                        }
                        let mut qids = std::collections::HashSet::new();
                        for q in questions {
                            let pq = object(q, &["id", "question", "multi", "options"])?;
                            text(&pq["id"], "idBytes", true)?;
                            if !qids.insert(pq["id"].as_str().unwrap()) {
                                return Err(Refusal::Malformed);
                            }
                            text(&pq["question"], "textBytes", false)?;
                            if !pq["multi"].is_boolean() {
                                return Err(Refusal::Malformed);
                            }
                            validate_options(&pq["options"])?;
                        }
                    }
                    p
                };
                text(&p["itemId"], "idBytes", true)?;
                if !ids.insert(p["itemId"].as_str().unwrap()) {
                    return Err(Refusal::Malformed);
                }
            }
            if has_side {
                match o["side"]["kind"].as_str() {
                    Some("pane") => validate_pane(&o["side"])?,
                    Some("file") => validate_file(&o["side"])?,
                    _ => return Err(Refusal::Malformed),
                }
            }
            Ok(())
        }
        "pane" => validate_pane(v),
        "file" => validate_file(v),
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
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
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
    /// How many carries (`Registry::carry_secondary`) this finished receipt has outlived: it goes at the `RECEIPT_CARRIES`th, so a window that is
    /// carried again and again keeps only the receipts of the last few pages and never fills the shell's caps, while a page that reloads twice before the window's next poll still reads its receipt.
    carries: u8,
}
/// What main may read of the secondary it made (item 163g): which target the shell gave it, whether the shell still holds it as a
/// ready window, and whether its page has been given a snapshot yet. Main alone can ask. It is a fact about the window and nothing
/// to decide with: the display's state machine reads it to learn that the window came up, or is gone.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    target: Target,
    lifecycle: Lifecycle,
    display_generation: u64,
    viewed: bool,
    /// The window has the keyboard now, by its own focus events (item 163l): main's notifications stay quiet for a lane the person is
    /// looking at in it. A revoked window never has it.
    focused: bool,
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
    /// The window's own page was given a snapshot: the readiness main waits for before the window holds the lane.
    viewed: bool,
    /// A page of main that started again kept this window for the page after it, which has not taken it up yet (item 221,
    /// `Registry::carry_secondary`). Taken once, by `take_carried`.
    carried: bool,
    /// `take_carried` has handed the carried window to the page that is up. Kept apart from `carried`, which is the window's
    /// eligibility to be carried again: a window the new page took up but whose own page has not read the new snapshot yet is still
    /// the one the person sees, so a second reload must keep it, while a second take in one epoch still finds nothing.
    claimed: bool,
    /// A deliberate sign-out in main came while this window was registered (item 377, `Registry::fence_lane`): it was opened under the
    /// person who signed out, so the core path takes nothing more from it, and `Windows::shown_lane` names no lane for it. A window
    /// registered after the sign-out is a new slot, never fenced. Carried over a reload of main's page with the rest of the slot.
    lane_fenced: bool,
}

/// What a page of main's start did to the window the page before it made (items 163m and 221).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OwnerStart {
    /// The app's first page of main: there was no page before it.
    First,
    /// A page of main after another, which ended the window that page made (or found none): the caller closes it.
    Ended,
    /// A page of main after another, which kept the lane window that page made for this one to take up (`take_carried`).
    Carried,
}
pub struct Registry {
    main: Registration,
    secondary: Option<Slot>,
    display_generation: u64,
    focus: focus::Focus,
    /// A page of main has asked who it is (item 163m). The first page of the app claims the owner epoch the registry began with; every
    /// page of main after it is a new owner (`owner_start`).
    started: bool,
    /// The channel the second window's page gave `windows_hear` (item 266): the shell's hints for that window go down it, as words
    /// (`HINT_CHANGED`, `HINT_MENU`), and never as an app event, so the window needs no grant to listen to events at all. A new window, or
    /// a page of it loaded again, replaces it; a revoked window has none.
    hear: Option<tauri::ipc::Channel<String>>,
    /// Main's page has begun loading another and has not asked who it is yet (item 221f, `main_page_loading`). Until its
    /// `windows_bootstrap`, what main published last is a page that is going, so the second window is answered `not_available` for a
    /// snapshot and for an intent: it reads main as away, sends and stops through the core, and nothing it asks reaches main's queue,
    /// where a page that is going could never carry it out.
    main_loading: bool,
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
            focus: focus::Focus::default(),
            started: false,
            hear: None,
            main_loading: false,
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
    /// The registered secondary's page gives the channel its hints go down. Main's call, or any other label's, is refused: main hears the
    /// hint as an event, which it may.
    fn set_hear(&mut self, caller: &str, channel: tauri::ipc::Channel<String>) -> Result<()> {
        self.child(caller)?;
        self.hear = Some(channel);
        Ok(())
    }
    /// The channel the second window hears its hints on, cloned so that no lock is held while a hint goes (the page may call back at once).
    pub(super) fn hearing(&self) -> Option<tauri::ipc::Channel<String>> {
        self.hear.clone()
    }
    fn bootstrap(&self, caller: &str) -> Result<Registration> {
        if caller == crate::MAIN {
            self.owner(caller)?;
            Ok(self.main.clone())
        } else {
            Ok(self.child(caller)?.registration.clone())
        }
    }
    /// A page of main has started: its `windows_bootstrap`, which `bootstrap.ts` asks once per page load (item 163m). The first page of
    /// the app claims the epoch the registry began with. A page of main that starts after another (a reload, a crashed view WebKit loaded
    /// again, a change of runtime, which reloads the page) is a new owner: everything the page before it held in memory went with it,
    /// the display that moved a lane or a terminal and the operation it was running included. So the owner epoch moves on, which every
    /// old identity is refused by (`stale_owner`). The second window that page made is kept for the new page when it shows a lane whose
    /// page was given its view, or that a page before kept and nobody has taken up since (item 221, `carry_secondary`): the lane's chat
    /// lives in the app's process since rows 213 and 218, so the new page can show it there again, and a reload no longer closes the
    /// window the person was working in. Any other window (a
    /// terminal, whose screen main's page carried, or a lane window that had not come up) is ended (`end_secondary`) and the caller
    /// closes it. Main's own call alone: a secondary's page that loads again finds its registration as it was (items 163g and 163j), and
    /// never moves the epoch.
    fn owner_start(&mut self, caller: &str) -> Result<(Registration, OwnerStart)> {
        self.owner(caller)?;
        // the page that was loading answers now (item 221f): what it publishes from here is its own, under the epoch set below
        self.main_loading = false;
        if !std::mem::replace(&mut self.started, true) {
            return Ok((self.main.clone(), OwnerStart::First));
        }
        // never reached in practice (one more than a safe integer of reloads); a capped epoch still ends or carries the old window below
        self.main.owner_epoch = self.main.owner_epoch.saturating_add(1).min(SAFE_INTEGER);
        let keep = self.secondary.as_ref().is_some_and(|s| {
            s.registration.lifecycle == Lifecycle::Ready
                && (s.viewed || s.carried)
                && s.registration.target.as_ref().is_some_and(Target::is_lane)
        });
        if keep {
            self.carry_secondary();
            Ok((self.main.clone(), OwnerStart::Carried))
        } else {
            self.end_secondary(Refusal::StaleOwner);
            Ok((self.main.clone(), OwnerStart::Ended))
        }
    }
    /// Keeps the lane window of an owner whose page started again for the new owner (item 221). Everything the old page held for it is
    /// settled as `end_secondary` settles it: what waited is refused as the old owner's (`stale_owner`) and never runs, and the operation
    /// the old page had started is unknown (`owner_timeout`), never accepted or refused, and its id is never run again (the high-water
    /// mark stays). What the old page published is dropped, so the window shows nothing of an owner that is gone as current and the new
    /// owner's first snapshot starts its sequences again. The registration stays ready, with its display generation, under the new epoch:
    /// the window's page reads its registration again when it is refused as the old owner's, and the new page takes the window up
    /// (`take_carried`) or gives it back (`close_secondary`).
    fn carry_secondary(&mut self) {
        let epoch = self.main.owner_epoch;
        let Some(s) = &mut self.secondary else {
            return;
        };
        for id in s.queue.drain(..) {
            let e = s.entries.get_mut(&id).expect("queued entry");
            e.delivery.receipt = Receipt::new(
                &e.delivery.intent,
                &e.delivery.intent.seen,
                "refused",
                Refusal::StaleOwner.name(),
            );
            e.finished = true;
        }
        s.queued_bytes = 0;
        if let Some(id) = s.active.take() {
            if let Some(e) = s.entries.get_mut(&id) {
                if e.delivery.receipt.state == "pending" {
                    let seen = e.delivery.receipt.identity.clone();
                    e.delivery.receipt =
                        Receipt::new(&e.delivery.intent, &seen, "unknown", "owner_timeout");
                }
                e.finished = true;
            }
        }
        // Reservations of finished operations are released here, not by the new binding's own completions (which would free them
        // only after five of its operations): each finished entry gives back its reserved bytes, and loses its body, which only a
        // retry under the old identity compared and that identity is refused now. The receipt record stays for one carry, so the
        // window's page can still read the final receipt of the operation it was waiting for (`receipt`), and goes at the next.
        let mut freed = 0;
        s.entries.retain(|_, e| {
            if !e.finished {
                return true;
            }
            freed += e.reserved;
            e.reserved = 0;
            e.body = Vec::new();
            e.carries += 1;
            // The payload and the reservation always go at the first carry; only the small receipt record stays, for a bounded number
            // of reloads, so a page that reloads twice before the window's next poll still reads what became of its Send.
            e.carries < RECEIPT_CARRIES
        });
        s.retained_bytes -= freed;
        s.snapshot = None;
        s.viewed = false;
        s.carried = true;
        s.claimed = false;
        s.registration.owner_epoch = epoch;
    }
    /// The lane window the page before this one kept for it (item 221), once: the registration the new page binds to, or nothing when
    /// no window was kept, or it was already taken, given back or gone. Main's own call alone.
    fn take_carried(&mut self, caller: &str) -> Result<Option<Registration>> {
        self.owner(caller)?;
        Ok(self.secondary.as_mut().and_then(|s| {
            let ready = s.registration.lifecycle == Lifecycle::Ready;
            (s.carried && ready && !std::mem::replace(&mut s.claimed, true)).then(|| s.registration.clone())
        }))
    }
    /// Main's window is gone for good (item 163m): its close set to quit, or a system with no tray to hide it in. Nothing may act as the
    /// owner from here, and the second window it made has no one to give anything back to, so it is ended as for an owner whose page
    /// started again. The caller destroys that window (`main_gone`), so it does not keep the app alive with no owner.
    fn main_gone(&mut self) {
        self.main.lifecycle = Lifecycle::Revoked;
        self.end_secondary(Refusal::StaleOwner);
    }
    /// The second window of an owner that is gone (a page of main that started again, or main's window destroyed), item 163m. Its
    /// registration is revoked, what waited is refused with `reason`, and the operation main had started for it is let go: the page that
    /// ran it is gone and nothing can complete it now, and held it would keep the one slot, so no later window could be made. Its
    /// receipt is unknown (`owner_timeout`) where main had not completed it, and is never made accepted or refused: whether it took effect
    /// is not known, and its id is never run again (the high-water mark stays). Main's own give-back (`close_secondary`) differs: there
    /// the owner lives on and its own completion of an operation it still runs is what frees the slot.
    fn end_secondary(&mut self, reason: Refusal) {
        self.revoke_with(reason);
        if let Some(s) = &mut self.secondary {
            if let Some(id) = s.active.take() {
                if let Some(e) = s.entries.get_mut(&id) {
                    if e.delivery.receipt.state == "pending" {
                        let seen = e.delivery.receipt.identity.clone();
                        e.delivery.receipt =
                            Receipt::new(&e.delivery.intent, &seen, "unknown", "owner_timeout");
                    }
                    e.finished = true;
                }
            }
        }
    }
    /// Whether the registration `made` is still the secondary's own, as a ready window, under the owner that runs now (item 163n): not
    /// revoked, not replaced by a later one, and not made by a page of main that has since started again. An open asks this once its
    /// window exists, since a page of main that starts again while the window is being made ends the registration and, finding no
    /// window yet, closes none.
    fn still_made(&self, made: &Registration) -> Result<()> {
        if self.main.owner_epoch != made.owner_epoch {
            return Err(Refusal::StaleOwner);
        }
        match &self.secondary {
            Some(s)
                if s.registration.lifecycle == Lifecycle::Ready
                    && s.registration.display_generation == made.display_generation =>
            {
                Ok(())
            }
            _ => Err(Refusal::StaleDisplay),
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
            viewed: false,
            carried: false,
            claimed: false,
            lane_fenced: false,
        });
        // a new window has neither the keyboard nor a request or a title of its predecessor's
        self.focus.forget_secondary();
        Ok(registration)
    }
    /// The secondary as main may read it: nothing before one was registered, and a revoked one is still there, saying so, until the
    /// next registration replaces it.
    fn display(&self, caller: &str) -> Result<Option<Display>> {
        self.owner(caller)?;
        Ok(self.secondary.as_ref().map(|s| Display {
            target: s.registration.target.clone().expect("assigned target"),
            lifecycle: s.registration.lifecycle,
            display_generation: s.registration.display_generation,
            viewed: s.viewed,
            focused: self.secondary_focused(),
        }))
    }
    /// The display goes back to main for good, by main's own act: everything `revoke_secondary` does, and a started operation whose
    /// outcome main could not know (it completed it as unknown) is let go. Nothing can reconcile that operation once its window is
    /// gone, and held for ever it would keep the one slot, so the next window could never be made. Its receipt stays unknown, never
    /// accepted or refused. An operation main is still running is kept: its own completion frees the slot.
    fn close_secondary(&mut self, caller: &str) -> Result<()> {
        self.owner(caller)?;
        self.revoke_secondary();
        if let Some(s) = &mut self.secondary {
            if let Some(id) = s.active {
                if let Some(e) = s.entries.get_mut(&id) {
                    if e.delivery.receipt.state == "unknown" {
                        e.finished = true;
                        s.active = None;
                    }
                }
            }
        }
        Ok(())
    }
    pub(crate) fn revoke_secondary(&mut self) {
        self.revoke_with(Refusal::StaleDisplay);
    }
    /// A deliberate sign-out in main (item 377, `core_lane_cleared`): the window registered now, if any, was opened under the person who
    /// signed out, so from here the core path takes nothing from it (`Windows::shown_lane` names no lane for it). Main's page gives its
    /// lane back at its next look (windows/display.ts), and until then the window can still ask main, whose own check refuses what it asks
    /// as of the ended session (windows/owner.ts, `stale_scope`); only the core path, which a window takes while main is not answering,
    /// skips that check. A window registered after this is a new slot, and is not fenced.
    pub(crate) fn fence_lane(&mut self) {
        if let Some(s) = &mut self.secondary {
            s.lane_fenced = true;
        }
    }
    /// Revokes the secondary, refusing what waited with `reason`: the display's end (`stale_display`), or the owner's (`stale_owner`,
    /// item 163m).
    fn revoke_with(&mut self, reason: Refusal) {
        // a window that is going has neither the keyboard nor a request waiting for it (item 163l)
        self.focus.forget_secondary();
        self.hear = None;
        if let Some(s) = &mut self.secondary {
            s.registration.lifecycle = Lifecycle::Revoked;
            s.snapshot = None;
            for id in s.queue.drain(..) {
                let e = s.entries.get_mut(&id).expect("queued entry");
                e.delivery.receipt = Receipt::new(
                    &e.delivery.intent,
                    &e.delivery.intent.seen,
                    "refused",
                    reason.name(),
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
    /// Main's page has begun loading another (item 221f, `chat_pages` in lib.rs, on main's `PageLoadEvent::Started`): from now until its
    /// `windows_bootstrap` the second window is told main is away, never handed the going page's last snapshot as main being up.
    pub(crate) fn main_page_loading(&mut self) {
        self.main_loading = true;
    }
    fn snapshot(&mut self, caller: &str, seen: &Identity) -> Result<Snapshot> {
        self.child(caller)?;
        seen.validate()?;
        // a page of main that is going is not main answering (item 221f): what it published last is not handed over as if it were
        if self.main_loading {
            return Err(Refusal::NotAvailable);
        }
        let s = self.secondary.as_mut().ok_or(Refusal::NotAvailable)?;
        seen.generation(&s.assigned())?;
        let snapshot = s.snapshot.clone().ok_or(Refusal::SnapshotRequired)?;
        // The page was given the view: this is all main learns of the window being up, and it learns it from the shell, not from a
        // page that could say so whether or not it drew anything.
        s.viewed = true;
        Ok(snapshot)
    }
    fn enqueue(&mut self, caller: &str, input: Value, now: u64) -> Result<Receipt> {
        self.child(caller)?;
        let intent = decode_intent(input)?;
        // Item 221f: an intent made while main's page is going is refused before anything of it is recorded, so the window knows it
        // reached nobody and may take the core's path for that press instead. Queued here, the new page would refuse it as the old
        // owner's, and the window could not tell in the meantime whether main or the core should carry it.
        if self.main_loading {
            return Err(Refusal::NotAvailable);
        }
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
                carries: 0,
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
        // A carry moves the owner epoch on, which refuses every old identity for enqueue and completion. Reading is different: the
        // window's page may still be waiting for the final receipt of an operation it sent under the epoch before, and the receipt of
        // that exact operation, on that exact display, is a fact the carry did not change (an operation still running at the carry
        // is unknown there, never accepted). So an older epoch alone does not refuse a read; every other part of the identity must
        // still match, and an epoch from the future is refused as before.
        let current = s.assigned();
        let older_owner = seen.owner_epoch < current.owner_epoch;
        if older_owner {
            Identity { owner_epoch: current.owner_epoch, ..seen.clone() }.generation(&current)?;
        } else {
            seen.generation(&current)?;
        }
        if !(1..=SAFE_INTEGER).contains(&operation_id) {
            return Err(Refusal::Malformed);
        }
        if let Some(e) = s.entries.get(&operation_id) {
            if older_owner && e.delivery.receipt.identity.owner_epoch != seen.owner_epoch {
                // an operation the old owner did not send under this identity is not one it may read
                return Err(Refusal::StaleOwner);
            }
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
        // A lane is acted on as the screen the person saw, so an older sequence is stale. A terminal's screen moves with its
        // program, not with the person, and its intents name their own stream (`generation` in the action), so only a
        // sequence from the future is refused for one (item 163j; src/windows/protocol.ts `startRefusal` says the same).
        if self.seen.sequence > current.sequence {
            return Err(Refusal::SequenceGap);
        }
        if self.seen.sequence < current.sequence && self.seen.target.is_lane() {
            return Err(Refusal::StaleSequence);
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
    /// `Registry::fence_lane`, for `core_lane_cleared`. A lock a panic left poisoned fences nothing here, and `shown_lane` then names no
    /// lane for any window, so the core path is closed either way.
    pub fn fence_lane(&self) {
        if let Ok(mut r) = self.lock() {
            r.fence_lane();
        }
    }
    pub fn allows(&self, label: &str, command: &str) -> bool {
        label == crate::MAIN
            || (self.lock().is_ok_and(|r| r.is_secondary(label))
                && (BRIDGE_COMMANDS.contains(&command) || CORE_WINDOW_COMMANDS.contains(&command)))
    }
    /// The lane the registered secondary `label` shows, as its SESSIONS id, with the display generation it shows it under (item 221b).
    /// None for any other caller, a window still coming up, a terminal's or a pane's window, and a window registered before a deliberate
    /// sign-out in main (item 377, `Registry::fence_lane`), so no core command of a lane window acts for it from then on. A subscription
    /// made under one answer ends when the answer changes, so a window given the same lane again after a give-back starts a new one.
    pub fn shown_lane(&self, label: &str) -> Option<(String, u64)> {
        let r = self.lock().ok()?;
        if !r.is_secondary(label) {
            return None;
        }
        let slot = r.secondary.as_ref()?;
        if slot.lane_fenced {
            return None;
        }
        let reg = &slot.registration;
        match &reg.target {
            Some(Target::Lane { lane_id }) => Some((lane_id.clone(), reg.display_generation)),
            _ => None,
        }
    }
}
/// What a second window may ask of the session core. Item 221b: the journal's greeting and a subscription to the one session it shows,
/// which `core_subscribe` narrows by `Windows::shown_lane`. Item 221c: the older pages of that session's journal (`journal_read`, refused
/// for any other session) and an answer to one of its asks (`core_lane_answer`), which checks the lane and its display before and
/// right before the answer, and goes through the core's one answer path. Item 221d: a message to that lane and a Stop of its turn
/// (`core_lane_send`, `core_lane_stop`), each checked as the answer is. Item 221e: a send is held for main's page, which sends it through its own
/// send, a Stop names the turn it was shown (or a kept lane's `cl-` `turn_id` since item 221l), and the window reads where its held messages are and takes one back before main took it
/// (`core_lane_held`, `core_lane_unsend`), each narrowed to that lane and its display. Taking held messages and settling them
/// (`core_lane_take`, `core_lane_settle`) is main's alone. Item 221j: the running turn's streamed words of that lane, which the journal
/// never keeps (`core_lane_stream`), checked as `core_lane_held` is. Nothing else of the
/// core: no other write, send or act, and no mode, model or picture.
pub const CORE_WINDOW_COMMANDS: &[&str] = &["core_hello", "core_subscribe", "journal_read", "core_lane_answer", "core_lane_send", "core_lane_stop", "core_lane_held", "core_lane_unsend", "core_lane_stream"];
// Adding any application command elsewhere never adds secondary authority.
pub const BRIDGE_COMMANDS: &[&str] = &[
    "windows_bootstrap",
    "windows_snapshot",
    "windows_enqueue",
    "windows_receipt",
    "windows_focus",
    "windows_hint",
    // the page's channel for the shell's hints (item 266), in place of listening for events
    "windows_hear",
    "windows_publish",
    "windows_drain",
    "windows_complete",
    "windows_forget",
    // the secondary's own menu request, and the close of its own window (item 163l); each answers for the caller alone
    "windows_menu_take",
    "windows_close_self",
];
fn now() -> Result<u64> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| Refusal::NotAvailable)
        .and_then(|d| u64::try_from(d.as_millis()).map_err(|_| Refusal::NotAvailable))
}

// Locked Tauri 2.12.7 src/webview/mod.rs:2604 injects this actual message webview, ignoring payload labels.
// Main's call is the start of an owner (item 163m, `Registry::owner_start`): a page of main that starts after another ends the second
// window the page before it made, and that window is closed here, with no lock held. Async for the reason `windows_close_secondary` is:
// a window is not touched from a synchronous command. A secondary's call only reads its registration.
#[tauri::command]
pub async fn windows_bootstrap<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
) -> Result<Registration> {
    if webview.label() != crate::MAIN {
        return state.lock()?.bootstrap(webview.label());
    }
    let (registration, start) = state.lock()?.owner_start(webview.label())?;
    if start != OwnerStart::First {
        // a lane window kept for this page (item 221) stays open: the page takes it up with `windows_take_carried`
        if start == OwnerStart::Ended {
            close_window(&app);
        }
        // Item 163n: the channels the page before it gave are gone with it, though the webview still holds a page, and a message sent
        // on one now would go into the new page, which never made it. A program's call handed over on one is answered as not shown
        // at once (not after the program's ten minutes), and a snapshot pressed before the new page listens is kept for it.
        crate::threads_mcp::page_restarted();
        if let Some(snap) = app.try_state::<crate::computer::snap::Snap>() {
            snap.page_gone();
        }
    }
    Ok(registration)
}

/// Closes the second window, if one is there: the ordinary close, which raises its close request, and a destroy for one that will not
/// close, which no page can stop. Never with the registry's lock held, since a window's last events run on the main thread and reach it.
fn close_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(SECONDARY) {
        let _ = window.close().or_else(|_| window.destroy());
    }
}
#[tauri::command]
pub fn windows_publish<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
    input: Value,
) -> Result<()> {
    // A lane's title is the secondary's native title (item 163l), set once and with no lock held.
    let title = state.lock()?.publish_titled(webview.label(), input)?;
    if let (Some(title), Some(window)) = (title, app.get_webview_window(SECONDARY)) {
        let _ = window.set_title(&title);
    }
    Ok(())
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

/// Tells the other window to read again (item 163o), by command and not by an event the page emits itself. The secondary's capability
/// (`capabilities/secondary.json`) grants no `emit`, so a script bug in that window cannot put any event of the app on the wire (an event
/// does not say who sent it; the door's calls and the snapshot are carried by channels since item 163p, so none is an event at all).
/// Here the shell names both the event and
/// the recipient: a page chooses neither, and no data goes with it, so a hint is only a reason to read sooner than the timer would. The
/// caller must be main or the registered secondary (as for every bridge command), and `to` must be the other one: a window cannot hint
/// itself, and nothing can hint a label that is no window of the pair.
#[tauri::command]
pub fn windows_hint<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
    to: String,
) -> Result<()> {
    let role = state.lock()?.bootstrap(webview.label())?.role;
    let other = if role == "main" { SECONDARY } else { crate::MAIN };
    if to != other {
        return Err(Refusal::WrongTarget);
    }
    if other == SECONDARY {
        // by the channel the window gave `windows_hear`: a window that gave none (not yet, or never) hears nothing, and reads on its timer
        let channel = state.lock()?.hearing();
        return channel
            .map_or(Ok(()), |c| c.send(HINT_CHANGED.to_string()))
            .map_err(|_| Refusal::NotAvailable);
    }
    use tauri::Emitter;
    app.emit_to(other, "windows-changed", ())
        .map_err(|_| Refusal::NotAvailable)
}

/// Main's page has begun loading another (item 221f): the registry answers the second window as main being away until the new page's
/// `windows_bootstrap`, and the window is told to read again now, over its own hint channel, so it learns in the moment and not at its
/// next timed read. Called from main's `PageLoadEvent::Started` alone (`chat_pages` in lib.rs). No lock is held while the hint goes.
pub fn main_page_loading(windows: &Windows) {
    let channel = windows.lock().ok().and_then(|mut r| {
        r.main_page_loading();
        r.hearing()
    });
    if let Some(c) = channel {
        let _ = c.send(HINT_CHANGED.to_string());
    }
}

/// What the second window's hint channel carries: the other window's hint to read again, and the menu's hint that a request waits. Only
/// these two words ever go down it, with no data, as the events did.
pub const HINT_CHANGED: &str = "changed";
pub const HINT_MENU: &str = "menu";

/// The second window's page gives the shell the channel its hints go down (item 266). Before this the page listened for two app events,
/// which Tauri lets any listener with target `Any` hear whoever aimed them, so its capability had to grant `listen`; a channel is the
/// page's own and nothing else writes to it, so the grant is gone (`capabilities/secondary.json`). Only the registered secondary may
/// give one; main's call is refused and main goes on hearing the event.
#[tauri::command]
pub fn windows_hear<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
    on_hint: tauri::ipc::Channel<String>,
) -> Result<()> {
    state.lock()?.set_hear(webview.label(), on_hint)
}

/// Whether `label` is one of the app's own two windows, which the navigation guard (lib.rs `app_window_guard`) holds to the app's
/// pages and this computer's addresses. By label alone, never by the registry: a secondary the registry has revoked, or one it
/// never registered, is still the app's page and still held to them. The outpost's window shows the shop's sites under its own
/// guard, so it is not one.
pub fn is_app_window(label: &str) -> bool {
    label == crate::MAIN || label == SECONDARY
}

/// Makes the fixed second window for `target`, for main alone. The page supplies a target and nothing else, so no address, label,
/// size or script of a page's choosing ever makes a window. The registration comes first, so the new page's own
/// `windows_bootstrap` finds its role and target; a window that could not be made revokes it, so nothing stays assigned to a
/// window that is not there. No lock is held while the window is made, since the first events of a window run on the main thread
/// and may reach the registry. Main's display (163g) and its terminal mover (163j) reach it through `windows_open_secondary`.
pub(crate) fn open_secondary<R: Runtime>(
    app: &AppHandle<R>,
    windows: &Windows,
    caller: &str,
    target: Target,
) -> Result<Registration> {
    open_secondary_with(app, windows, caller, target, || {
        crate::design_mode::secondary_window(app, true).map(drop)
    })
}

/// `open_secondary`, with what makes the window passed in, so a test can start a page of main again while the window is being made.
fn open_secondary_with<R: Runtime>(
    app: &AppHandle<R>,
    windows: &Windows,
    caller: &str,
    target: Target,
    make: impl FnOnce() -> tauri::Result<()>,
) -> Result<Registration> {
    let registration = {
        let mut registry = windows.lock()?;
        registry.owner(caller)?;
        registry.register_secondary(target)?
    };
    if make().is_err() {
        // only the registration made here: a later one, a new page of main's own, is not this open's to take back
        let mut registry = windows.lock()?;
        if registry.still_made(&registration).is_ok() {
            registry.revoke_secondary();
        }
        return Err(Refusal::NotAvailable);
    }
    // Item 163n: an open the page of main sent just before it reloaded. The new page's bootstrap ended this registration while the
    // window was being made, and found no window to close yet, so the window would come up blank, revoked and answering nothing, and
    // stay until the person closed it. It is closed here, after the check and with no lock held (the guard is the statement's own),
    // and the open is refused; the page that asked is gone, and the new page makes its own window.
    let current = windows.lock()?.still_made(&registration);
    if let Err(why) = current {
        close_window(app);
        return Err(why);
    }
    Ok(registration)
}

// Async, as Tauri's own documentation asks of a command that makes a window (locked 2.12.7, src/webview/webview_window.rs:150):
// on Windows a synchronous one deadlocks. The caller is the webview Tauri injects, and `app_invoke` has already refused every
// label but main; `open_secondary` checks the owner again, so listing this command elsewhere would grant nothing.
#[tauri::command]
pub async fn windows_open_secondary<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
    target: Target,
) -> Result<Registration> {
    open_secondary(&app, &state, webview.label(), target)
}

/// Main reads whether the shell still holds the secondary it made, and whether its page has been given its view (item 163g). Main's
/// own page alone: `app_invoke` refuses every other label, and the registry checks the owner again.
#[tauri::command]
pub fn windows_display<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
) -> Result<Option<Display>> {
    state.lock()?.display(webview.label())
}

/// The lane window a page of main before this one kept for it (item 221), once, for main alone: `app_invoke` refuses every other label,
/// and the registry checks the owner again. Nothing when no window was kept for this page.
#[tauri::command]
pub fn windows_take_carried<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
) -> Result<Option<Registration>> {
    state.lock()?.take_carried(webview.label())
}

/// Gives the secondary's display back to main (item 163g), for main alone: the registration is revoked first, so the window can ask
/// for nothing more, and then its window is closed. Closing is the normal way, the one that raises the close request; a window that
/// will not close is destroyed, which a page cannot stop. It does nothing for a window that is already gone, so returning twice is
/// one return. No lock is held while the window closes, since its last events run on the main thread and reach the registry.
pub(crate) fn close_secondary_window<R: Runtime>(
    app: &AppHandle<R>,
    windows: &Windows,
    caller: &str,
) -> Result<()> {
    windows.lock()?.close_secondary(caller)?;
    if let Some(window) = app.get_webview_window(SECONDARY) {
        window
            .close()
            .or_else(|_| window.destroy())
            .map_err(|_| Refusal::NotAvailable)?;
    }
    Ok(())
}

// Async for the reason `windows_open_secondary` is: a window's own commands are asked not to touch it from a synchronous handler.
#[tauri::command]
pub async fn windows_close_secondary<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
) -> Result<()> {
    close_secondary_window(&app, &state, webview.label())
}

/// A secondary that is gone, closed or crashed, loses its registration, so a later open is not refused for a window that no
/// longer exists. Work it had started keeps its slot until main settles it (`revoke_secondary`). Main is told with a hint, which
/// carries no data and no authority, so that it reads the display at once and not at its next timer. Main's own end is `main_gone`
/// (item 163m); main hidden to the tray is not its end, and changes nothing here.
pub fn window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    // which window has the keyboard, for the menu's Close Window and for main's notifications (item 163l)
    focus::window_focus(window, event);
    if !matches!(event, WindowEvent::Destroyed) {
        return;
    }
    if window.label() == SECONDARY {
        if let Some(state) = window.try_state::<Windows>() {
            if let Ok(mut registry) = state.0.lock() {
                registry.revoke_secondary();
            }
        }
        use tauri::Emitter;
        let _ = window
            .app_handle()
            .emit_to(crate::MAIN, "windows-changed", ());
    } else if window.label() == crate::MAIN {
        main_gone(window.app_handle());
    }
}

/// Main's window is gone for good (item 163m): its close set to quit, or a system with no tray to hide it in. The second window has no
/// owner from here, so it is ended (`Registry::main_gone`) and destroyed, as the outpost's and the previews' windows are closed when
/// main is gone (outpost/mod.rs, preview_view.rs). A second window left open would keep the app running with no owner, since the
/// runtime asks to exit only when its last window is gone; with it destroyed, the app ends as it did with one window, through
/// `ExitRequested` and `RunEvent::Exit`, where the doors, the outpost and every program are cleaned up once (lib.rs). Destroyed rather
/// than closed: no page may hold it open now, and there is nothing left to give back to. No lock is held while it goes.
pub(crate) fn main_gone<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<Windows>() {
        if let Ok(mut registry) = state.0.lock() {
            registry.main_gone();
        }
    }
    if let Some(window) = app.get_webview_window(SECONDARY) {
        let _ = window.destroy();
    }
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
    #[test]
    fn the_lane_a_window_shows_is_told_only_to_the_registered_secondary_and_changes_with_its_display() {
        let w = Windows::default();
        assert_eq!(w.shown_lane(SECONDARY), None, "no window yet");
        let first = w.0.lock().unwrap().register_secondary(Target::Lane { lane_id: "s7".into() }).unwrap().display_generation;
        assert_eq!(w.shown_lane(SECONDARY), Some(("s7".into(), first)));
        // main is told nothing here (it reads every session by its own rule), nor is any other label
        assert_eq!(w.shown_lane(crate::MAIN), None);
        assert_eq!(w.shown_lane("outpost"), None);
        assert!(w.allows(SECONDARY, "core_subscribe") && w.allows(SECONDARY, "core_hello"));
        assert!(w.allows(SECONDARY, "journal_read") && w.allows(SECONDARY, "core_lane_answer"));
        assert!(w.allows(SECONDARY, "core_lane_send") && w.allows(SECONDARY, "core_lane_stop"));
        assert!(w.allows(SECONDARY, "core_lane_held") && w.allows(SECONDARY, "core_lane_unsend"));
        // main's answer path, which names any chat, and every other of the core's commands stay main's
        for other in ["core_answer", "core_ask_says", "core_outbox_take", "core_outbox_settle", "chat_input", "chat_adopt", "core_sessions_save", "core_session_command", "core_queue_hold", "core_queue_pick", "core_queue_list", "core_queue_clear", "journal_prune", "core_lane_take", "core_lane_settle", "chat_stop_turn"] {
            assert!(!w.allows(SECONDARY, other), "{other}");
        }
        w.0.lock().unwrap().revoke_secondary();
        assert_eq!(w.shown_lane(SECONDARY), None, "given back");
        assert!(!w.allows(SECONDARY, "core_subscribe"));
        // the same lane again is another display, so a subscription bound to the first ends
        let again = w.0.lock().unwrap().register_secondary(Target::Lane { lane_id: "s7".into() }).unwrap().display_generation;
        assert_ne!(again, first);
        assert_eq!(w.shown_lane(SECONDARY), Some(("s7".into(), again)));
        w.0.lock().unwrap().revoke_secondary();
        // a terminal's window shows no lane
        w.0.lock().unwrap().register_secondary(Target::SessionTerminal { session_id: "s7".into() }).unwrap();
        assert_eq!(w.shown_lane(SECONDARY), None);
    }

    /// Item 377 (CodeRabbit on #1180): a deliberate sign-out in main fences the lane window registered then, so the core path names no
    /// lane for it, from the moment of the sign-out and over a reload of main's page that keeps it, while the window can still ask main
    /// through its bridge, whose own check refuses what is of the ended session. A window registered after the sign-out is not fenced.
    #[test]
    fn a_deliberate_sign_out_fences_the_lane_window_registered_then_and_no_window_registered_after() {
        let w = Windows::default();
        let lane = |gen: u64| Some(("lane-a".to_string(), gen));
        let before = {
            let mut r = w.0.lock().unwrap();
            r.owner_start(crate::MAIN).unwrap();
            let made = r.register_secondary(target()).unwrap();
            // the window's page was given its view, so a reload of main's page keeps the window (item 221)
            let i = r.secondary.as_ref().unwrap().assigned();
            r.publish(crate::MAIN, snapshot(&i)).unwrap();
            r.snapshot(SECONDARY, &i).unwrap();
            made.display_generation
        };
        assert_eq!(w.shown_lane(SECONDARY), lane(before));
        w.fence_lane();
        assert_eq!(w.shown_lane(SECONDARY), None, "fenced at once, before main's page gives the lane back");
        assert!(w.allows(SECONDARY, "windows_snapshot") && w.allows(SECONDARY, "windows_enqueue"), "its bridge to main stays");
        // main's page loads again and keeps the window for the page after it: still fenced
        assert_eq!(w.0.lock().unwrap().owner_start(crate::MAIN).unwrap().1, OwnerStart::Carried);
        assert_eq!(w.shown_lane(SECONDARY), None, "a reload of main's page does not lift the fence");
        // the new page gives the lane back, and a window registered after the sign-out shows its lane as before
        w.0.lock().unwrap().close_secondary(crate::MAIN).unwrap();
        let after = w.0.lock().unwrap().register_secondary(target()).unwrap().display_generation;
        assert_ne!(after, before);
        assert_eq!(w.shown_lane(SECONDARY), lane(after));
        // a fence with no window registered reaches none registered later
        let empty = Windows::default();
        empty.fence_lane();
        let fresh = empty.0.lock().unwrap().register_secondary(target()).unwrap().display_generation;
        assert_eq!(empty.shown_lane(SECONDARY), lane(fresh));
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
    fn terminal_snapshot(i: &Identity) -> Value {
        json!({"kind":"snapshot", "identity":i, "view":{"kind":"terminal", "offset":0, "totalBytes":3, "data":"abc", "columns":80, "rows":24}})
    }
    fn terminal_registry() -> (Registry, Identity) {
        let mut r = Registry::default();
        r.register_secondary(Target::SessionTerminal {
            session_id: "session-a".into(),
        })
        .unwrap();
        let i = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, terminal_snapshot(&i)).unwrap();
        (r, i)
    }

    #[test]
    fn protocol_limits_and_version_match_typescript() {
        let source = include_str!("../../src/windows/types.ts");
        assert!(source.contains(&format!("export const PROTOCOL_VERSION = {VERSION};")));
        assert!(source.contains(&format!("export const OWN_WORDS = \"{OWN_WORDS}\";")));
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
    fn a_terminals_intents_name_their_stream_so_an_older_screen_sequence_is_not_stale() {
        let (mut r, i) = terminal_registry();
        let mut next = i.clone();
        next.sequence += 1;
        r.publish(crate::MAIN, terminal_snapshot(&next)).unwrap();
        // typed against the screen of sequence 1 while the program's echo made sequence 2: taken, started, and handed to main
        let key = json!({"kind":"terminal-input","generation":3,"data":"k"});
        let mut queued = intent(&i, 1);
        queued["action"] = key;
        assert_eq!(r.enqueue(SECONDARY, queued, 1000).unwrap().reason, "queued");
        let started = r.drain(crate::MAIN, 1000).unwrap().expect("started");
        assert_eq!(started.receipt.reason, "started");
        r.complete(crate::MAIN, completed(&next, 1)).unwrap();
        // queued while sequence 2 was current and started after sequence 3 came: still not stale
        let mut again = intent(&i, 2);
        again
            .as_object_mut()
            .unwrap()
            .insert("action".into(), json!({"kind":"terminal-delivered"}));
        r.enqueue(SECONDARY, again, 1000).unwrap();
        let mut third = next.clone();
        third.sequence += 1;
        r.publish(crate::MAIN, terminal_snapshot(&third)).unwrap();
        assert_eq!(
            r.drain(crate::MAIN, 1000)
                .unwrap()
                .expect("started")
                .receipt
                .reason,
            "started"
        );
        // a sequence from the future is a gap for a terminal as for a lane, and the generations still decide who may act
        let mut ahead = third.clone();
        ahead.sequence += 1;
        let mut future = intent(&ahead, 3);
        future["action"] = json!({"kind":"terminal-delivered"});
        assert_eq!(
            r.enqueue(SECONDARY, future, 1000),
            Err(Refusal::SequenceGap)
        );
        let mut other = i.clone();
        other.display_generation += 1;
        let mut wrong = intent(&other, 3);
        wrong["action"] = json!({"kind":"terminal-delivered"});
        assert_eq!(
            r.enqueue(SECONDARY, wrong, 1000),
            Err(Refusal::StaleDisplay)
        );
    }

    // A bottom-panel pane is a terminal's target (item 163k), told apart from a session's by its kind: pane 1 of tab 1 and the session "1" read
    // alike, and so do two tabs' pane 3, and the shell holds each to its own registration, view and intents.
    #[test]
    fn a_panel_pane_is_a_terminals_target_and_never_a_session_or_another_tabs_pane_of_the_same_number() {
        let mut r = Registry::default();
        r.register_secondary(Target::PanelPane {
            tab_id: 1,
            pane_id: 1,
        })
        .unwrap();
        let i = r.secondary.as_ref().unwrap().assigned();
        // the view it takes is a terminal's, and a lane's is another kind of target's
        assert_eq!(
            r.publish(crate::MAIN, snapshot(&i)),
            Err(Refusal::WrongTarget)
        );
        r.publish(crate::MAIN, terminal_snapshot(&i)).unwrap();
        // an identity that names another target is refused, however its numbers read
        for other in [
            Target::SessionTerminal {
                session_id: "1".into(),
            },
            Target::PanelPane {
                tab_id: 2,
                pane_id: 1,
            },
            Target::PanelPane {
                tab_id: 1,
                pane_id: 2,
            },
            Target::PanelPane {
                tab_id: 2,
                pane_id: 2,
            },
        ] {
            let mut stray = i.clone();
            stray.target = other.clone();
            stray.sequence += 1;
            assert_eq!(
                r.publish(crate::MAIN, terminal_snapshot(&stray)),
                Err(Refusal::WrongTarget),
                "{other:?}"
            );
            let mut keys = intent(&stray, 1);
            keys["action"] = json!({"kind":"terminal-input","generation":1,"data":"k"});
            assert_eq!(
                r.enqueue(SECONDARY, keys, 1000),
                Err(Refusal::WrongTarget),
                "{other:?}"
            );
        }
        // its own keys are taken and handed to main, as a session terminal's are, and a lane's actions are not a terminal's
        let mut keys = intent(&i, 1);
        keys["action"] = json!({"kind":"terminal-input","generation":1,"data":"k"});
        assert_eq!(r.enqueue(SECONDARY, keys, 1000).unwrap().reason, "queued");
        assert_eq!(
            r.drain(crate::MAIN, 1000)
                .unwrap()
                .expect("started")
                .receipt
                .reason,
            "started"
        );
        assert_eq!(
            r.enqueue(SECONDARY, intent(&i, 2), 1000),
            Err(Refusal::WrongTarget)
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
            json!({"kind":"terminal-input","generation":1,"data":"x"}),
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
    fn multipick_and_interview_clarifications_enforce_limits_and_fail_closed() {
        let (_, i) = registry();
        let make_intent = |action: Value| {
            let mut input = intent(&i, 1);
            input["action"] = action;
            input
        };
        let make_snap = |ask_item: Value| {
            let mut p = snapshot(&i);
            p["view"]["items"] = json!([ask_item]);
            p
        };

        // Multi-pick clarification-response: exact options limit passes, limit + 1 is TooLarge.
        let max_ids: Vec<String> = (0..limit("options")).map(|n| format!("c{n}")).collect();
        assert!(decode_intent(make_intent(json!({
            "kind": "clarification-response", "itemId": "i", "requestId": "r",
            "renderReceipt": "t", "presentationVersion": 1, "choiceIds": max_ids, "text": ""
        })))
        .is_ok());
        let mut over_ids = max_ids.clone();
        over_ids.push("extra".into());
        assert_eq!(
            decode_intent(make_intent(json!({
                "kind": "clarification-response", "itemId": "i", "requestId": "r",
                "renderReceipt": "t", "presentationVersion": 1, "choiceIds": over_ids, "text": ""
            }))),
            Err(Refusal::TooLarge)
        );
        // Multi-pick with "other" carries bounded draftBytes text; limit + 1 is TooLarge.
        assert!(decode_intent(make_intent(json!({
            "kind": "clarification-response", "itemId": "i", "requestId": "r",
            "renderReceipt": "t", "presentationVersion": 1,
            "choiceIds": ["c0", OWN_WORDS], "text": "a".repeat(limit("draftBytes"))
        })))
        .is_ok());
        assert_eq!(
            decode_intent(make_intent(json!({
                "kind": "clarification-response", "itemId": "i", "requestId": "r",
                "renderReceipt": "t", "presentationVersion": 1,
                "choiceIds": ["c0", OWN_WORDS], "text": "a".repeat(limit("draftBytes") + 1)
            }))),
            Err(Refusal::TooLarge)
        );
        // Fail-closed malformed cases: empty choiceIds, duplicates, smuggled text without "other", blank "other", mixed variants, extra fields.
        for bad in [
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":[],"text":""}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":["c0","c0"],"text":""}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":["c0"],"text":"smuggled"}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":[OWN_WORDS],"text":""}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":[OWN_WORDS],"text":"   "}),
            // blank as JavaScript's trim reads it, which counts U+FEFF and Rust's `trim` does not (item 265b)
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":[OWN_WORDS],"text":"\u{FEFF}"}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceId":"c0","choiceIds":["c0"],"text":""}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":["c0"],"text":"","extra":1}),
        ] {
            assert_eq!(decode_intent(make_intent(bad.clone())), Err(Refusal::Malformed), "{bad}");
        }
        // Oversized choiceId in multi-pick fails TooLarge at idBytes + 1.
        assert!(decode_intent(make_intent(json!({
            "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,
            "choiceIds":["x".repeat(limit("idBytes"))],"text":""
        }))).is_ok());
        assert_eq!(
            decode_intent(make_intent(json!({
                "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,
                "choiceIds":["x".repeat(limit("idBytes") + 1)],"text":""
            }))),
            Err(Refusal::TooLarge)
        );

        // Multi-question interview clarification-response: exact questions limit passes, limit + 1 is TooLarge.
        let max_answers: Vec<Value> = (0..limit("questions"))
            .map(|n| json!({"questionId": format!("q{n}"), "choiceIds": if n == 0 { json!([]) } else { json!(["c0"]) }, "text": ""}))
            .collect();
        assert!(decode_intent(make_intent(json!({
            "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":max_answers
        })))
        .is_ok());
        let mut over_answers = max_answers.clone();
        over_answers.push(json!({"questionId": "q_over", "choiceIds": ["c0"], "text": ""}));
        assert_eq!(
            decode_intent(make_intent(json!({
                "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":over_answers
            }))),
            Err(Refusal::TooLarge)
        );
        // Sub-question choiceIds at options limit vs limit + 1, and text at draftBytes vs draftBytes + 1.
        assert!(decode_intent(make_intent(json!({
            "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,
            "answers":[{"questionId":"q0","choiceIds":max_ids,"text":""}]
        }))).is_ok());
        assert_eq!(
            decode_intent(make_intent(json!({
                "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,
                "answers":[{"questionId":"q0","choiceIds":over_ids,"text":""}]
            }))),
            Err(Refusal::TooLarge)
        );
        assert!(decode_intent(make_intent(json!({
            "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,
            "answers":[{"questionId":"q0","choiceIds":[OWN_WORDS],"text":"z".repeat(limit("draftBytes"))}]
        }))).is_ok());
        assert_eq!(
            decode_intent(make_intent(json!({
                "kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,
                "answers":[{"questionId":"q0","choiceIds":[OWN_WORDS],"text":"z".repeat(limit("draftBytes") + 1)}]
            }))),
            Err(Refusal::TooLarge)
        );
        // Fail-closed malformed interview responses.
        for bad in [
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":["c0"],"text":""},{"questionId":"q0","choiceIds":["c1"],"text":""}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":[],"text":"smuggled"}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":["c0"],"text":"smuggled"}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":[OWN_WORDS],"text":"  "}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":[OWN_WORDS],"text":"\u{FEFF}"}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":["c0","c0"],"text":""}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":["c0"],"text":"","extra":true}]}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":["c0"],"text":""}],"text":""}),
        ] {
            assert_eq!(decode_intent(make_intent(bad.clone())), Err(Refusal::Malformed), "{bad}");
        }
        // U+0085 is white space to Rust's `trim` and not to JavaScript's, so own words of it are words on both sides (item 265b).
        for ok in [
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"choiceIds":[OWN_WORDS],"text":"\u{0085}"}),
            json!({"kind":"clarification-response","itemId":"i","requestId":"r","renderReceipt":"t","presentationVersion":1,"answers":[{"questionId":"q0","choiceIds":[OWN_WORDS],"text":"\u{0085}"}]}),
        ] {
            assert!(decode_intent(make_intent(ok.clone())).is_ok(), "{ok}");
        }

        // Snapshot ask validation for multi and questions at exact limits and limit + 1.
        let sub_q = |n: usize| json!({"id": format!("q{n}"), "question": format!("Question {n}?"), "multi": n % 2 == 1, "options": [{"id": "c0", "label": "Yes"}, {"id": OWN_WORDS, "label": "Other"}]});
        let multi_ask = json!({
            "kind": "ask", "askKind": "clarification", "itemId": "q1", "requestId": "r1",
            "renderReceipt": "t1", "presentationVersion": 1, "title": "Pick any", "exactAction": "",
            "options": [{"id": "c0", "label": "A"}, {"id": OWN_WORDS, "label": "Other"}],
            "state": "open", "multi": true
        });
        assert!(decode_snapshot(make_snap(multi_ask.clone())).is_ok());

        let max_qs: Vec<Value> = (0..limit("questions")).map(sub_q).collect();
        let iv_ask = json!({
            "kind": "ask", "askKind": "clarification", "itemId": "q2", "requestId": "r2",
            "renderReceipt": "t2", "presentationVersion": 1, "title": "16 questions", "exactAction": "",
            "options": [{"id": "submit", "label": "Submit"}],
            "state": "open", "questions": max_qs
        });
        assert!(decode_snapshot(make_snap(iv_ask.clone())).is_ok());

        let mut over_qs = max_qs.clone();
        over_qs.push(sub_q(limit("questions")));
        let mut over_iv = iv_ask.clone();
        over_iv["questions"] = json!(over_qs);
        assert_eq!(decode_snapshot(make_snap(over_iv)), Err(Refusal::TooLarge));

        // Sub-question prompt textBytes exact limit vs limit + 1.
        let mut long_q = iv_ask.clone();
        long_q["questions"] = json!([
            {"id": "q0", "question": "a".repeat(limit("textBytes")), "multi": false, "options": [{"id": OWN_WORDS, "label": "Answer"}]},
            sub_q(1)
        ]);
        assert!(decode_snapshot(make_snap(long_q.clone())).is_ok());
        long_q["questions"][0]["question"] = json!("a".repeat(limit("textBytes") + 1));
        assert_eq!(decode_snapshot(make_snap(long_q)), Err(Refusal::TooLarge));

        // Fail-closed malformed snapshot asks: multi:false, multi on approval/settled, questions on approval/settled, <2 questions, multi+questions, duplicate qid.
        for bad in [
            { let mut a = multi_ask.clone(); a["multi"] = json!(false); a },
            { let mut a = multi_ask.clone(); a["askKind"] = json!("approval"); a },
            { let mut a = multi_ask.clone(); a["state"] = json!("settled"); a },
            { let mut a = multi_ask.clone(); a["questions"] = json!([sub_q(0), sub_q(1)]); a },
            { let mut a = iv_ask.clone(); a["askKind"] = json!("approval"); a },
            { let mut a = iv_ask.clone(); a["state"] = json!("settled"); a },
            { let mut a = iv_ask.clone(); a["questions"] = json!([sub_q(0)]); a },
            { let mut a = iv_ask.clone(); a["questions"] = json!([sub_q(0), sub_q(0)]); a },
        ] {
            assert_eq!(decode_snapshot(make_snap(bad.clone())), Err(Refusal::Malformed), "{bad}");
        }
    }

    #[test]
    fn blank_own_words_are_read_as_javascript_trim_reads_them() {
        // Every code point JavaScript's `trim` takes away (ECMAScript WhiteSpace and LineTerminator), as read from a JavaScript engine by
        // trimming each code point alone, so the list does not come from `js_space` itself.
        const JS_TRIMS: [u32; 25] = [
            0x9, 0xA, 0xB, 0xC, 0xD, 0x20, 0xA0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009,
            0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
        ];
        for c in (0..=0x10FFFF_u32).filter_map(char::from_u32) {
            assert_eq!(js_space(c), JS_TRIMS.contains(&(c as u32)), "U+{:04X}", c as u32);
        }
        assert!(js_blank(""));
        assert!(js_blank(&JS_TRIMS.iter().filter_map(|&c| char::from_u32(c)).collect::<String>()));
        // where Rust's own `trim` reads blank otherwise: U+0085 is words here, U+FEFF is blank here
        assert!(!js_blank("\u{0085}") && "\u{0085}".trim().is_empty());
        assert!(js_blank("\u{FEFF}") && !"\u{FEFF}".trim().is_empty());
        assert!(!js_blank(" a "));
    }

    #[test]
    fn every_protocol_action_and_view_is_closed_and_target_specific() {
        let (_, i) = registry();
        let actions = [
            json!({"kind":"draft","text":""}),
            json!({"kind":"send","text":"hello"}),
            json!({"kind":"interrupt"}),
            json!({"kind":"interrupt","turn":7}),
            json!({"kind":"pane-read","pane":"diff","resourceId":"r","offset":0}),
            json!({"kind":"file-edit","bufferId":"b","bufferVersion":1,"offset":0,"totalBytes":3,"text":"猫"}),
            json!({"kind":"file-save","bufferId":"b","bufferVersion":1,"conflict":"check"}),
            json!({"kind":"file-reload","bufferId":"b","bufferVersion":1}),
            json!({"kind":"file-close","bufferId":"b","bufferVersion":1}),
            json!({"kind":"file-discard","bufferId":"b","bufferVersion":1}),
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
        // a Stop names a turn by a whole number from one, or names none (item 221f); never null, zero, a word or a fraction
        for turn in [json!(null), json!(0), json!("7"), json!(1.5), json!(SAFE_INTEGER + 1)] {
            let mut input = intent(&i, 1);
            input["action"] = json!({"kind":"interrupt","turn":turn});
            assert_eq!(decode_intent(input), Err(Refusal::Malformed), "{turn}");
        }
        // and the lane's view says which turn runs the same way, or says nothing
        let mut lane = snapshot(&i);
        lane["view"]["turn"] = json!(3);
        assert!(decode_snapshot(lane.clone()).is_ok());
        for turn in [json!(null), json!(0), json!("3")] {
            lane["view"]["turn"] = turn.clone();
            assert_eq!(decode_snapshot(lane.clone()), Err(Refusal::Malformed), "{turn}");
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
                json!({"kind":"terminal-input","generation":1,"data":"a"}),
                json!({"kind":"terminal-resize","generation":1,"columns":80,"rows":24}),
                json!({"kind":"terminal-delivered"}),
                json!({"kind":"focus"}),
                json!({"kind":"return"}),
            ] {
                let mut input = intent(&terminal, 1);
                input["action"] = action;
                assert!(decode_intent(input).is_ok());
            }
            // a terminal's key and size name the stream they were made against, and a delivery receipt names nothing
            for action in [
                json!({"kind":"terminal-input","data":"a"}),
                json!({"kind":"terminal-input","generation":0,"data":"a"}),
                json!({"kind":"terminal-input","generation":1,"data":""}),
                json!({"kind":"terminal-resize","columns":80,"rows":24}),
                json!({"kind":"terminal-resize","generation":SAFE_INTEGER + 1,"columns":80,"rows":24}),
                json!({"kind":"terminal-delivered","generation":1}),
            ] {
                let mut input = intent(&terminal, 1);
                input["action"] = action.clone();
                assert_eq!(decode_intent(input), Err(Refusal::Malformed), "{action}");
            }
            let mut lane_delivery = intent(&i, 1);
            lane_delivery["action"] = json!({"kind":"terminal-delivered"});
            assert_eq!(decode_intent(lane_delivery), Err(Refusal::WrongTarget));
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
        for view in [pane_view(), file_view()] {
            let mut p = snapshot(&i);
            p["view"] = view;
            assert!(decode_snapshot(p.clone()).is_ok());
            p["view"]["privateState"] = json!(true);
            assert_eq!(decode_snapshot(p), Err(Refusal::Malformed));
        }
    }

    fn pane_view() -> Value {
        json!({"kind":"pane","pane":"tests","resourceId":"r","offset":0,"hasMore":true,"text":"hi","frame":null,"entries":[]})
    }
    fn file_view() -> Value {
        json!({"kind":"file","bufferId":"b","bufferVersion":1,"offset":0,"totalBytes":3,"text":"猫","path":"src/a.ts",
            "editable":true,"cut":false,"state":"clean","conflict":null,"error":null})
    }
    fn with_side(i: &Identity, side: Value) -> Value {
        let mut p = snapshot(i);
        p["view"]["side"] = side;
        p
    }

    // `types.ts`'s decoders say the same of each case, in `protocol.test.ts` ("the pane beside a lane (item 163h)").
    #[test]
    fn the_pane_beside_a_lane_is_optional_and_when_there_is_a_pane_page_or_a_file_and_nothing_else() {
        let (_, i) = registry();
        assert!(decode_snapshot(snapshot(&i)).is_ok());
        for side in [pane_view(), file_view()] {
            assert!(decode_snapshot(with_side(&i, side)).is_ok());
        }
        // no second way to say there is none, no lane inside a lane, no terminal beside a lane, and nothing that is not a view
        let lane = snapshot(&i)["view"].clone();
        let terminal = json!({"kind":"terminal","offset":0,"totalBytes":0,"data":"","columns":80,"rows":24});
        for side in [json!(null), json!("pane"), json!(1), json!([]), json!({}), lane, terminal] {
            assert_eq!(
                decode_snapshot(with_side(&i, side.clone())),
                Err(Refusal::Malformed),
                "{side}"
            );
        }
        for mut side in [pane_view(), file_view()] {
            side["privateState"] = json!(true);
            assert_eq!(
                decode_snapshot(with_side(&i, side)),
                Err(Refusal::Malformed)
            );
        }
    }

    #[test]
    fn a_pane_page_carries_bounded_text_an_address_or_nothing_and_entries_with_their_own_ids() {
        let (_, i) = registry();
        let page = |change: &dyn Fn(&mut Value)| {
            let mut side = pane_view();
            change(&mut side);
            decode_snapshot(with_side(&i, side))
        };
        assert!(page(&|s| s["frame"] = json!("http://localhost:5173/")).is_ok());
        for frame in [json!(""), json!(1), json!(false)] {
            assert_eq!(page(&|s| s["frame"] = frame.clone()), Err(Refusal::Malformed));
        }
        assert_eq!(
            page(&|s| s["frame"] = json!("x".repeat(limit("labelBytes") + 1))),
            Err(Refusal::TooLarge)
        );
        // a key that is missing is as refused as one that is not known
        assert_eq!(page(&|s| { s.as_object_mut().unwrap().remove("frame"); }), Err(Refusal::Malformed));
        assert_eq!(page(&|s| { s.as_object_mut().unwrap().remove("entries"); }), Err(Refusal::Malformed));
        assert_eq!(
            page(&|s| s["text"] = json!("x".repeat(limit("textBytes") + 1))),
            Err(Refusal::TooLarge)
        );
        let entries = |n: usize| -> Vec<Value> {
            (0..n).map(|k| json!({"id": format!("e:a1.{k}"), "label": format!("src/f{k}.ts")})).collect()
        };
        assert!(page(&|s| s["entries"] = json!(entries(limit("items")))).is_ok());
        assert_eq!(
            page(&|s| s["entries"] = json!(entries(limit("items") + 1))),
            Err(Refusal::TooLarge)
        );
        let one = entries(1);
        assert_eq!(
            page(&|s| s["entries"] = json!([one[0].clone(), one[0].clone()])),
            Err(Refusal::Malformed)
        );
        for bad in [
            json!({"id":"","label":"x"}),
            json!({"id":"a","label":""}),
            json!({"id":"a"}),
            json!({"id":"a","label":"x","path":"/etc/passwd"}),
            json!({"id":1,"label":"x"}),
            json!(null),
        ] {
            assert_eq!(page(&|s| s["entries"] = json!([bad.clone()])), Err(Refusal::Malformed), "{bad}");
        }
        for pane in ["diff", "preview", "tests", "files"] {
            assert!(page(&|s| s["pane"] = json!(pane)).is_ok());
        }
        for pane in [json!(""), json!("Diff"), json!(1), json!(null)] {
            assert_eq!(page(&|s| s["pane"] = pane.clone()), Err(Refusal::Malformed));
        }
    }

    #[test]
    fn a_file_carries_a_closed_state_a_conflict_token_and_an_error_from_the_editors_own_list() {
        let (_, i) = registry();
        let file = |change: &dyn Fn(&mut Value)| {
            let mut side = file_view();
            change(&mut side);
            decode_snapshot(with_side(&i, side))
        };
        for state in ["clean", "dirty", "busy", "saved"] {
            assert!(file(&|s| s["state"] = json!(state)).is_ok());
        }
        for state in [json!(""), json!("conflict"), json!("Saved"), json!(null), json!(1)] {
            assert_eq!(file(&|s| s["state"] = state.clone()), Err(Refusal::Malformed));
        }
        for error in [
            "too_large",
            "path_refused",
            "not_a_lane",
            "already_exists",
            "untracked",
            "not_editable",
            "write_unsupported",
            "unwritten",
        ] {
            assert!(file(&|s| s["error"] = json!(error)).is_ok());
        }
        for error in [json!("EACCES: /Users/x/.ssh"), json!(""), json!(1)] {
            assert_eq!(file(&|s| s["error"] = error.clone()), Err(Refusal::Malformed));
        }
        assert!(file(&|s| s["conflict"] = json!("a".repeat(64))).is_ok());
        assert_eq!(file(&|s| s["conflict"] = json!("")), Err(Refusal::Malformed));
        assert_eq!(
            file(&|s| s["conflict"] = json!("a".repeat(limit("idBytes") + 1))),
            Err(Refusal::TooLarge)
        );
        for field in ["editable", "cut"] {
            for bad in [json!("yes"), json!(1), json!(null)] {
                assert_eq!(file(&|s| s[field] = bad.clone()), Err(Refusal::Malformed));
            }
        }
        assert_eq!(file(&|s| s["path"] = json!("")), Err(Refusal::Malformed));
        assert_eq!(
            file(&|s| s["path"] = json!("x".repeat(limit("labelBytes") + 1))),
            Err(Refusal::TooLarge)
        );
        assert_eq!(file(&|s| s["bufferVersion"] = json!(0)), Err(Refusal::Malformed));
        // a chunk stays inside its total
        assert!(file(&|s| { s["offset"] = json!(3); s["totalBytes"] = json!(6); }).is_ok());
        assert_eq!(file(&|s| { s["offset"] = json!(4); s["totalBytes"] = json!(6); }), Err(Refusal::Malformed));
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

    // ---- item 163f: making the fixed second window ----

    /// An app with the bridge and the command that makes the secondary, behind the same caller guard as the real one, and a probe
    /// that notes, for each webview made, whether the registry already held the secondary then (a plugin's `on_webview_ready` runs
    /// while the window is made, since the mock runtime is not running).
    fn app_with_the_command() -> (tauri::App<Mock>, std::sync::Arc<Mutex<Vec<(String, bool)>>>) {
        let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
        let noted = seen.clone();
        let probe = tauri::plugin::Builder::<Mock>::new("probe")
            .on_webview_ready(move |webview| {
                let held = webview
                    .state::<Windows>()
                    .0
                    .lock()
                    .unwrap()
                    .is_secondary(SECONDARY);
                noted
                    .lock()
                    .unwrap()
                    .push((webview.label().to_string(), held));
            })
            .build();
        let app = tauri::test::mock_builder()
            .manage(Windows::default())
            .plugin(probe)
            .invoke_handler(|invoke| {
                crate::app_invoke(
                    invoke,
                    tauri::generate_handler![
                        windows_bootstrap,
                        windows_publish,
                        windows_snapshot,
                        windows_open_secondary,
                        windows_close_secondary,
                        windows_display,
                        windows_take_carried,
                        windows_hint
                    ],
                )
            })
            .build(tauri::generate_context!(test = true))
            .unwrap();
        (app, seen)
    }

    #[test]
    fn main_makes_the_secondary_with_its_registration_in_place_and_no_other_label_can() {
        let (app, seen) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        // A page's body carries a target and nothing else is read: a label, an address, a size, a flag and an owner claim decide nothing.
        let body = json!({
            "target": {"kind": "lane", "laneId": "lane-a"},
            "label": "evil", "url": "https://example.com/", "width": 1, "visible": false, "owner": true, "sender": "secondary",
        });
        let made = call(&main, "windows_open_secondary", body.clone()).unwrap();
        assert_eq!(
            made,
            json!({"label": "secondary", "role": "secondary", "target": {"kind": "lane", "laneId": "lane-a"}, "lifecycle": "ready",
                "ownerEpoch": 1, "scopeGeneration": 1, "displayGeneration": 2})
        );
        let secondary = app
            .get_webview_window(SECONDARY)
            .expect("the secondary was made");
        // Its entry is main's, whatever address the body named: the page chose a target and nothing else.
        assert_eq!(secondary.url().unwrap(), main.url().unwrap());
        assert_ne!(secondary.url().unwrap().host_str(), Some("example.com"));
        // Registered before the window existed: the registry already held it when the secondary's webview was made, and not before.
        assert_eq!(
            *seen.lock().unwrap(),
            [("main".to_string(), false), ("secondary".to_string(), true)]
        );
        // so its page's first question is answered at once, by the shell's own record of the caller
        let role = call(&secondary, "windows_bootstrap", json!({"label": "main"})).unwrap();
        assert_eq!(
            (role["role"].as_str(), role["target"].clone()),
            (
                Some("secondary"),
                json!({"kind": "lane", "laneId": "lane-a"})
            )
        );
        // The window is main's to make, once. The secondary is refused by the caller guard, the repeat by the registry (the one slot is
        // taken), and neither makes a window.
        assert_eq!(
            call(&secondary, "windows_open_secondary", body.clone()),
            Err(json!("not allowed"))
        );
        assert_eq!(
            call(&main, "windows_open_secondary", body.clone()),
            Err(json!("not_available"))
        );
        // an outpost, an unregistered label and a forged one are refused before the command is reached
        for label in ["outpost", "unknown", "main-forged"] {
            let other = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
            assert_eq!(
                call(&other, "windows_open_secondary", body.clone()),
                Err(json!("not allowed")),
                "{label}"
            );
        }
        let mut labels: Vec<String> = app.webview_windows().keys().cloned().collect();
        labels.sort();
        assert_eq!(
            labels,
            ["main", "main-forged", "outpost", "secondary", "unknown"]
        );
        // what main's own page cannot do through the bridge is still refused to the secondary it made: raw commands and owner calls
        for raw in [
            "chat_input",
            "shell_start",
            "session_file_read",
            "pull_action_settle",
            "api_request",
            "api_stream",
            "api_stream_stop",
            "future_raw_command",
        ] {
            assert_eq!(
                call(&secondary, raw, json!({})),
                Err(json!("not allowed")),
                "{raw}"
            );
        }
        assert_eq!(
            call(
                &secondary,
                "windows_publish",
                json!({"input": snapshot(&app.state::<Windows>().lock().unwrap().secondary.as_ref().unwrap().assigned())})
            ),
            Err(json!("not_available"))
        );
    }

    #[test]
    fn a_target_the_registry_refuses_or_a_label_already_taken_makes_no_window_and_leaves_nothing_assigned(
    ) {
        let (app, seen) = app_with_the_command();
        tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        let handle = app.handle();
        // not main: refused before the registry or the builder is touched
        for caller in [SECONDARY, "outpost", "unknown", "main-forged", ""] {
            assert_eq!(
                open_secondary(handle, &windows, caller, target()).unwrap_err(),
                Refusal::NotAvailable,
                "{caller:?}"
            );
        }
        // a target the protocol would refuse: nothing registered, nothing made
        for (bad, why) in [
            (
                Target::Lane {
                    lane_id: String::new(),
                },
                Refusal::Malformed,
            ),
            (
                Target::Lane {
                    lane_id: "x".repeat(129),
                },
                Refusal::TooLarge,
            ),
            (
                Target::PanelPane {
                    tab_id: 0,
                    pane_id: 1,
                },
                Refusal::Malformed,
            ),
        ] {
            assert_eq!(
                open_secondary(handle, &windows, crate::MAIN, bad).unwrap_err(),
                why
            );
        }
        assert!(
            app.get_webview_window(SECONDARY).is_none()
                && !windows.lock().unwrap().is_secondary(SECONDARY)
        );
        assert_eq!(*seen.lock().unwrap(), [("main".to_string(), false)]);
        // A window that cannot be made (here, its label is held by a window that is not the registry's) takes its registration with it,
        // and the slot is free for the next try: nothing is left assigned to a window that is not there.
        let squatter = tauri::WebviewWindowBuilder::new(&app, SECONDARY, Default::default())
            .build()
            .unwrap();
        assert_eq!(
            open_secondary(handle, &windows, crate::MAIN, target()).unwrap_err(),
            Refusal::NotAvailable
        );
        assert!(!windows.lock().unwrap().is_secondary(SECONDARY));
        // and the window that holds the label is no secondary of the registry's: even its first question is refused by the guard
        assert_eq!(
            call(&squatter, "windows_bootstrap", json!({})),
            Err(json!("not allowed"))
        );
        assert!(windows.lock().unwrap().register_secondary(target()).is_ok());
    }

    #[test]
    fn a_secondary_that_is_destroyed_loses_its_registration_and_no_other_event_or_window_does() {
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        open_secondary(app.handle(), &windows, crate::MAIN, target()).unwrap();
        let secondary = app.get_webview_window(SECONDARY).unwrap();
        let held = || windows.lock().unwrap().is_secondary(SECONDARY);
        let window_of = |view: &tauri::WebviewWindow<Mock>| {
            let webview: &tauri::Webview<Mock> = view.as_ref();
            webview.window()
        };
        assert!(held());
        // other kinds of event of the secondary, and main losing the keyboard (as it does when it is hidden to the tray), change nothing
        // here; main's own end is item 163m's, below
        window_event(&window_of(&secondary), &WindowEvent::Focused(false));
        window_event(&window_of(&secondary), &WindowEvent::Focused(true));
        window_event(&window_of(&main), &WindowEvent::Focused(false));
        assert!(held());
        window_event(&window_of(&secondary), &WindowEvent::Destroyed);
        assert!(!held());
        assert_eq!(
            windows.lock().unwrap().bootstrap(SECONDARY).unwrap_err(),
            Refusal::NotAvailable
        );
        // revoked, not stuck: the next registration is a new display generation
        let next = windows
            .lock()
            .unwrap()
            .register_secondary(target())
            .unwrap();
        assert!(next.display_generation >= 3);
    }

    // ---- item 163g: reading the display and giving it back ----

    #[test]
    fn main_reads_the_display_and_learns_the_window_is_up_only_from_the_shell_giving_it_a_snapshot()
    {
        let mut r = Registry::default();
        // nothing made yet, so nothing to read
        assert!(r.display(crate::MAIN).unwrap().is_none());
        let assigned = r.register_secondary(target()).unwrap();
        let shown = r.display(crate::MAIN).unwrap().unwrap();
        assert_eq!(shown.target, target());
        assert_eq!(
            (shown.lifecycle, shown.viewed, shown.display_generation),
            (Lifecycle::Ready, false, assigned.display_generation)
        );
        // a snapshot main published is not a window that has it
        let i = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&i)).unwrap();
        assert!(!r.display(crate::MAIN).unwrap().unwrap().viewed);
        // and neither is a read the shell refuses: another caller's, or one that carries the wrong display
        let mut wrong = i.clone();
        wrong.display_generation += 1;
        assert_eq!(
            r.snapshot(SECONDARY, &wrong).unwrap_err(),
            Refusal::StaleDisplay
        );
        for caller in [crate::MAIN, "outpost", "unknown", "main-forged"] {
            assert_eq!(
                r.snapshot(caller, &i).unwrap_err(),
                Refusal::NotAvailable,
                "{caller:?}"
            );
        }
        assert!(!r.display(crate::MAIN).unwrap().unwrap().viewed);
        r.snapshot(SECONDARY, &i).unwrap();
        assert!(r.display(crate::MAIN).unwrap().unwrap().viewed);
        // main alone may ask
        for caller in [SECONDARY, "outpost", "unknown", "main-forged"] {
            assert_eq!(
                r.display(caller).unwrap_err(),
                Refusal::NotAvailable,
                "{caller:?}"
            );
        }
        // a revoked one is still there, and says so, until the next registration replaces it, which has not been viewed
        r.revoke_secondary();
        assert_eq!(
            r.display(crate::MAIN).unwrap().unwrap().lifecycle,
            Lifecycle::Revoked
        );
        r.register_secondary(target()).unwrap();
        let again = r.display(crate::MAIN).unwrap().unwrap();
        assert_eq!((again.lifecycle, again.viewed), (Lifecycle::Ready, false));
    }

    #[test]
    fn giving_the_display_back_refuses_what_waits_lets_go_of_what_nobody_can_settle_and_keeps_what_main_runs(
    ) {
        let (mut r, i) = registry();
        r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        r.enqueue(SECONDARY, intent(&i, 2), 1000).unwrap();
        r.drain(crate::MAIN, 1000).unwrap();
        // main could not know how the first ended: it is held as unknown, and would hold the one slot for ever
        let mut unknown = completed(&i, 1);
        unknown["state"] = json!("unknown");
        unknown["reason"] = json!("outcome_unknown");
        r.complete(crate::MAIN, unknown).unwrap();
        // only main gives it back
        for caller in [SECONDARY, "outpost", "unknown", "main-forged"] {
            assert_eq!(
                r.close_secondary(caller).unwrap_err(),
                Refusal::NotAvailable,
                "{caller:?}"
            );
        }
        assert!(r.is_secondary(SECONDARY));
        assert!(r.register_secondary(target()).is_err());
        r.close_secondary(crate::MAIN).unwrap();
        assert!(!r.is_secondary(SECONDARY));
        let s = r.secondary.as_ref().unwrap();
        // the one that waited was refused, and the unknown one stayed unknown: never read as taken or as not taken
        assert_eq!(s.entries[&2].delivery.receipt.state, "refused");
        assert_eq!(s.entries[&1].delivery.receipt.state, "unknown");
        assert!(s.active.is_none());
        // so the next window can be made, and giving back again, or with nothing there, is the same one
        r.close_secondary(crate::MAIN).unwrap();
        let next = r.register_secondary(target()).unwrap();
        assert!(next.display_generation >= 3);
        assert!(Registry::default().close_secondary(crate::MAIN).is_ok());

        // an operation main is still running is not let go: its own completion is what frees the slot
        let (mut r, i) = registry();
        r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        r.drain(crate::MAIN, 1000).unwrap();
        r.close_secondary(crate::MAIN).unwrap();
        assert_eq!(
            r.register_secondary(target()).unwrap_err(),
            Refusal::NotAvailable
        );
        r.complete(crate::MAIN, completed(&i, 1)).unwrap();
        r.register_secondary(target()).unwrap();
    }

    #[test]
    fn main_gives_the_display_back_through_its_command_which_closes_the_window_and_no_other_label_can(
    ) {
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let body = json!({"target": {"kind": "lane", "laneId": "lane-a"}});
        call(&main, "windows_open_secondary", body).unwrap();
        let secondary = app.get_webview_window(SECONDARY).unwrap();
        let windows = app.state::<Windows>();
        let i = windows
            .lock()
            .unwrap()
            .secondary
            .as_ref()
            .unwrap()
            .assigned();
        call(&main, "windows_publish", json!({"input": snapshot(&i)})).unwrap();
        assert_eq!(
            call(&main, "windows_display", json!({})).unwrap()["viewed"],
            false
        );
        // the window's page reads its view, and the shell, not the page, tells main so
        call(&secondary, "windows_snapshot", json!({"seen": i})).unwrap();
        let shown = call(&main, "windows_display", json!({})).unwrap();
        assert_eq!(
            shown,
            json!({"target": {"kind": "lane", "laneId": "lane-a"}, "lifecycle": "ready", "displayGeneration": 2, "viewed": true, "focused": false})
        );
        // the secondary, an outpost, an unregistered and a forged label are refused before either command runs
        let strangers: Vec<_> = ["outpost", "unknown", "main-forged"]
            .iter()
            .map(|label| {
                tauri::WebviewWindowBuilder::new(&app, *label, Default::default())
                    .build()
                    .unwrap()
            })
            .collect();
        for view in std::iter::once(&secondary).chain(strangers.iter()) {
            for command in ["windows_display", "windows_close_secondary"] {
                assert_eq!(
                    call(view, command, json!({})),
                    Err(json!("not allowed")),
                    "{} {command}",
                    view.label()
                );
            }
        }
        assert!(windows.lock().unwrap().is_secondary(SECONDARY));
        // main gives it back: the registration is revoked, so the window asks for nothing more, and the window closes
        call(&main, "windows_close_secondary", json!({})).unwrap();
        assert!(!windows.lock().unwrap().is_secondary(SECONDARY));
        assert_eq!(
            call(&main, "windows_display", json!({})).unwrap()["lifecycle"],
            "revoked"
        );
        // A mock runtime has no event loop, so it never carries out a close and the window stays listed: that the command asks the
        // window to close, after the registration is revoked and with no lock held, is read from its source. The real close is 163n's
        // to see in a built app.
        let source = include_str!("windows.rs");
        let body = &source[source.find("pub(crate) fn close_secondary_window").unwrap()
            ..source.find("pub async fn windows_close_secondary").unwrap()];
        assert!(body.find("close_secondary(caller)?").unwrap() < body.find(".close()").unwrap());
        assert!(body.contains(".or_else(|_| window.destroy())"));
        assert!(!body.contains("let mut registry") && !body.contains("let registry"));
        // once more is the same return and not an error, and the slot is free for the next window (whose native window a mock runtime
        // would still list, so the registry is asked)
        call(&main, "windows_close_secondary", json!({})).unwrap();
        assert!(windows
            .lock()
            .unwrap()
            .register_secondary(Target::Lane {
                lane_id: "lane-b".into()
            })
            .is_ok());
    }

    #[test]
    fn a_destroyed_secondary_tells_main_with_a_hint_and_nothing_else_does() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tauri::Listener;
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        open_secondary(app.handle(), &windows, crate::MAIN, target()).unwrap();
        let secondary = app.get_webview_window(SECONDARY).unwrap();
        let heard = std::sync::Arc::new(AtomicUsize::new(0));
        let counted = heard.clone();
        main.listen("windows-changed", move |_| {
            counted.fetch_add(1, Ordering::SeqCst);
        });
        let window_of = |view: &tauri::WebviewWindow<Mock>| {
            let webview: &tauri::Webview<Mock> = view.as_ref();
            webview.window()
        };
        // the end of another window tells main nothing (a focus change of the secondary does, once: windows/focus.rs, item 163l; main's
        // own end is item 163m's, below)
        let outpost = tauri::WebviewWindowBuilder::new(&app, "outpost", Default::default())
            .build()
            .unwrap();
        window_event(&window_of(&outpost), &WindowEvent::Destroyed);
        assert_eq!(heard.load(Ordering::SeqCst), 0);
        assert!(windows.lock().unwrap().is_secondary(SECONDARY));
        window_event(&window_of(&secondary), &WindowEvent::Destroyed);
        assert_eq!(heard.load(Ordering::SeqCst), 1);
        assert!(!windows.lock().unwrap().is_secondary(SECONDARY));
    }

    // ---- item 163o: a window's hint to the other goes by command, so the secondary needs no event emit ----

    #[test]
    fn a_window_that_is_revoked_or_made_again_hears_on_no_channel_of_an_earlier_one() {
        let (app, _) = app_with_the_command();
        let _main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        open_secondary(app.handle(), &windows, crate::MAIN, target()).unwrap();
        let channel = tauri::ipc::Channel::<String>::new(|_| Ok(()));
        windows.lock().unwrap().set_hear(SECONDARY, channel).unwrap();
        assert!(windows.lock().unwrap().hearing().is_some());
        // a window the shell has let go has no channel, so a hint is sent to nobody and the next window starts with none (item 266)
        windows.lock().unwrap().revoke_secondary();
        assert!(windows.lock().unwrap().hearing().is_none());
        assert!(windows
            .lock()
            .unwrap()
            .set_hear(SECONDARY, tauri::ipc::Channel::<String>::new(|_| Ok(())))
            .is_err());
    }

    #[test]
    fn a_window_hints_the_other_by_command_and_the_shell_names_the_event_and_the_recipient() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tauri::Listener;
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        open_secondary(app.handle(), &windows, crate::MAIN, target()).unwrap();
        let secondary = app.get_webview_window(SECONDARY).unwrap();
        let heard_by = |view: &tauri::WebviewWindow<Mock>| {
            let heard = std::sync::Arc::new(AtomicUsize::new(0));
            let counted = heard.clone();
            view.listen("windows-changed", move |event| {
                // a hint carries no data: whatever a page might have wanted to send is nowhere in it
                assert_eq!(event.payload(), "null");
                counted.fetch_add(1, Ordering::SeqCst);
            });
            heard
        };
        // the second window hears on the channel it gave `windows_hear` and listens for no event (item 266): the words that come down it are
        // all it is ever told, as JSON strings
        let secondary_heard = std::sync::Arc::new(AtomicUsize::new(0));
        let counted = secondary_heard.clone();
        let channel = tauri::ipc::Channel::<String>::new(move |body| {
            assert!(matches!(&body, tauri::ipc::InvokeResponseBody::Json(json) if json == "\"changed\""));
            counted.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
        // main's call is refused it, as is every label but the registered secondary's
        assert!(windows.lock().unwrap().set_hear(crate::MAIN, channel.clone()).is_err());
        assert!(windows.lock().unwrap().set_hear("outpost", channel.clone()).is_err());
        windows.lock().unwrap().set_hear(SECONDARY, channel).unwrap();
        let main_heard = heard_by(&main);
        let heard = || {
            (
                main_heard.load(Ordering::SeqCst),
                secondary_heard.load(Ordering::SeqCst),
            )
        };
        // the secondary tells main, and only main; main tells the secondary, and only the secondary
        call(&secondary, "windows_hint", json!({"to": "main"})).unwrap();
        assert_eq!(heard(), (1, 0));
        call(&main, "windows_hint", json!({"to": "secondary"})).unwrap();
        assert_eq!(heard(), (1, 1));
        // A window hints the other and no one else: not itself, not a label that is no window of the pair, not an event's name. Whatever
        // the page says besides `to` decides nothing.
        for (view, to) in [(&secondary, "secondary"), (&secondary, "outpost"), (&secondary, "windows-changed"), (&main, "main"), (&main, "outpost"), (&main, "")] {
            assert_eq!(
                call(view, "windows_hint", json!({"to": to})),
                Err(json!("wrong_target")),
                "{} to {to:?}",
                view.label()
            );
        }
        let forged = json!({"to": "main", "event": "threads-mcp-call", "label": "main", "payload": {"id": "x"}});
        call(&secondary, "windows_hint", forged).unwrap();
        assert_eq!(heard(), (2, 1));
        // the page's own labels are not a way in: an outpost, an unregistered and a forged label are refused before the command runs
        for label in ["outpost", "unknown", "main-forged"] {
            let stranger = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
            for to in ["main", "secondary"] {
                assert_eq!(
                    call(&stranger, "windows_hint", json!({"to": to})),
                    Err(json!("not allowed")),
                    "{label} to {to}"
                );
            }
        }
        // a secondary the registry has revoked is no longer let in
        windows.lock().unwrap().revoke_secondary();
        assert_eq!(
            call(&secondary, "windows_hint", json!({"to": "main"})),
            Err(json!("not allowed"))
        );
        assert_eq!(heard(), (2, 1));
        // and the secondary may call it at all only because it is on the bridge (lib.rs holds the list and the handler equal)
        assert!(BRIDGE_COMMANDS.contains(&"windows_hint"));
    }

    // ---- item 163m: a page of main that starts again, and main's own end ----

    fn receipt_of(r: &Registry, id: u64) -> (String, String) {
        let e = &r.secondary.as_ref().unwrap().entries[&id];
        (
            e.delivery.receipt.state.clone(),
            e.delivery.receipt.reason.clone(),
        )
    }
    fn pair(state: &str, reason: &str) -> (String, String) {
        (state.into(), reason.into())
    }

    #[test]
    fn a_page_of_main_that_starts_again_is_a_new_owner_and_ends_the_window_the_page_before_it_made()
    {
        let mut r = Registry::default();
        // the app's first page claims the epoch the registry began with, and ends nothing
        let (first, restarted) = r.owner_start(crate::MAIN).unwrap();
        assert_eq!((first.owner_epoch, restarted), (1, OwnerStart::First));
        // that page moved a lane to the window, which asked for three things: main started the first, and two wait
        r.register_secondary(target()).unwrap();
        let old = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&old)).unwrap();
        for id in [1, 2, 3] {
            r.enqueue(SECONDARY, intent(&old, id), 1000).unwrap();
        }
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());
        // a secondary, an outpost, an unregistered and a forged label start no owner, and move nothing
        for caller in [SECONDARY, "outpost", "unknown", "main-forged"] {
            assert_eq!(
                r.owner_start(caller).unwrap_err(),
                Refusal::NotAvailable,
                "{caller:?}"
            );
        }
        assert!(r.is_secondary(SECONDARY));
        // main's page loads again (a reload, a crashed view loaded again, a change of runtime): a new owner
        let (next, restarted) = r.owner_start(crate::MAIN).unwrap();
        assert_eq!((next.owner_epoch, restarted), (2, OwnerStart::Ended));
        // the window the page before it made is over: it reads, asks and is told nothing
        assert!(!r.is_secondary(SECONDARY));
        assert_eq!(
            r.snapshot(SECONDARY, &old).unwrap_err(),
            Refusal::NotAvailable
        );
        assert_eq!(
            r.enqueue(SECONDARY, intent(&old, 4), 1000).unwrap_err(),
            Refusal::NotAvailable
        );
        assert_eq!(
            r.receipt(SECONDARY, &old, 1).unwrap_err(),
            Refusal::NotAvailable
        );
        // What waited is refused as an old owner's and never runs. The one main had started is unknown, never accepted or refused: the
        // page that ran it is gone, so nobody knows whether it took effect. And the one slot is free.
        assert_eq!(receipt_of(&r, 2), pair("refused", "stale_owner"));
        assert_eq!(receipt_of(&r, 3), pair("refused", "stale_owner"));
        assert_eq!(receipt_of(&r, 1), pair("unknown", "owner_timeout"));
        let s = r.secondary.as_ref().unwrap();
        assert!(s.active.is_none() && s.queue.is_empty());
        // what the old page still sends in its last moment changes nothing: its operation cannot be completed, nothing is drained for it,
        // and nothing is published to its window
        assert_eq!(
            r.complete(crate::MAIN, completed(&old, 1)).unwrap_err(),
            Refusal::NotAvailable
        );
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_none());
        assert_eq!(
            r.publish(crate::MAIN, snapshot(&old)),
            Err(Refusal::NotAvailable)
        );
        // The new owner makes its own window, under the new epoch. An identity of the old owner is refused there as the old owner's,
        // even one that names the new window's display.
        let made = r.register_secondary(target()).unwrap();
        assert_eq!(made.owner_epoch, 2);
        assert!(made.display_generation > old.display_generation);
        let new = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&new)).unwrap();
        let mut forged = old.clone();
        forged.display_generation = new.display_generation;
        assert_eq!(
            r.enqueue(SECONDARY, intent(&forged, 10), 1000).unwrap_err(),
            Refusal::StaleOwner
        );
        assert_eq!(
            r.snapshot(SECONDARY, &forged).unwrap_err(),
            Refusal::StaleOwner
        );

        // An operation main had already completed as unknown keeps that word (only main's own reconciling ever changes it), and one it
        // completed keeps its outcome; either way the next start frees the slot.
        r.enqueue(SECONDARY, intent(&new, 11), 1000).unwrap();
        r.drain(crate::MAIN, 1000).unwrap();
        let mut unknown = completed(&new, 11);
        unknown["state"] = json!("unknown");
        unknown["reason"] = json!("outcome_unknown");
        r.complete(crate::MAIN, unknown).unwrap();
        let (third, restarted) = r.owner_start(crate::MAIN).unwrap();
        assert_eq!((third.owner_epoch, restarted), (3, OwnerStart::Ended));
        assert_eq!(receipt_of(&r, 11), pair("unknown", "outcome_unknown"));
        assert!(r.secondary.as_ref().unwrap().active.is_none());
        assert!(r.register_secondary(target()).is_ok());
    }

    /// Item 221f: from main's page beginning to load another until the new page asks who it is, the window is answered as main being
    /// away. The going page's last snapshot is not handed over as main being up, and an intent is refused before anything of it is
    /// recorded, so the window may take the core's path for that press and nothing reaches both. The new page's bootstrap ends it.
    #[test]
    fn while_mains_page_loads_the_window_reads_main_as_away_and_nothing_it_asks_is_queued() {
        let mut r = Registry::default();
        r.owner_start(crate::MAIN).unwrap();
        r.register_secondary(target()).unwrap();
        let i = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&i)).unwrap();
        r.snapshot(SECONDARY, &i).unwrap();
        r.main_page_loading();
        assert_eq!(r.snapshot(SECONDARY, &i).unwrap_err(), Refusal::NotAvailable);
        assert_eq!(r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap_err(), Refusal::NotAvailable);
        // nothing was recorded: no entry, no queue, and the id is not spent
        let s = r.secondary.as_ref().unwrap();
        assert!(s.entries.is_empty() && s.queue.is_empty() && s.high_water == 0);
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_none());
        // the new page asks who it is: the window is carried under the new epoch, and reads again once that page publishes
        let (next, start) = r.owner_start(crate::MAIN).unwrap();
        assert_eq!(start, OwnerStart::Carried);
        let now = Identity { owner_epoch: next.owner_epoch, ..i.clone() };
        assert_eq!(r.snapshot(SECONDARY, &now).unwrap_err(), Refusal::SnapshotRequired);
        r.publish(crate::MAIN, snapshot(&now)).unwrap();
        assert!(r.snapshot(SECONDARY, &now).is_ok());
        assert!(r.enqueue(SECONDARY, intent(&now, 1), 1000).is_ok());
    }

    /// Item 221: a lane window whose page was given its view outlives a page of main that starts again. What the old page held for it
    /// is settled as for an ended window, the window's old identity is refused as the old owner's, and the window is ready under the
    /// new epoch, with its display generation, for the new page to take up once.
    #[test]
    fn a_lane_window_that_came_up_is_kept_for_the_next_page_of_main_and_taken_up_once() {
        let mut r = Registry::default();
        r.owner_start(crate::MAIN).unwrap();
        r.register_secondary(target()).unwrap();
        let old = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&old)).unwrap();
        // the window's page was given its view, so it shows the lane
        r.snapshot(SECONDARY, &old).unwrap();
        for id in [1, 2, 3] {
            r.enqueue(SECONDARY, intent(&old, id), 1000).unwrap();
        }
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());
        // nothing was kept for the first page, and the secondary takes nothing up
        assert_eq!(r.take_carried(crate::MAIN), Ok(None));

        let (next, start) = r.owner_start(crate::MAIN).unwrap();
        assert_eq!((next.owner_epoch, start), (2, OwnerStart::Carried));
        // the window is still the shell's ready secondary, under the new epoch, with its display generation and target
        assert!(r.is_secondary(SECONDARY));
        let role = r.bootstrap(SECONDARY).unwrap();
        assert_eq!(role.owner_epoch, 2);
        assert_eq!(role.display_generation, old.display_generation);
        // what the old page held for it is settled once, as for an ended window, and the slot is free
        assert_eq!(receipt_of(&r, 2), pair("refused", "stale_owner"));
        assert_eq!(receipt_of(&r, 3), pair("refused", "stale_owner"));
        assert_eq!(receipt_of(&r, 1), pair("unknown", "owner_timeout"));
        let s = r.secondary.as_ref().unwrap();
        assert!(s.active.is_none() && s.queue.is_empty() && s.queued_bytes == 0);
        // the window's old identity is the old owner's: it reads, asks and is told nothing under it
        assert_eq!(r.snapshot(SECONDARY, &old).unwrap_err(), Refusal::StaleOwner);
        assert_eq!(
            r.enqueue(SECONDARY, intent(&old, 4), 1000).unwrap_err(),
            Refusal::StaleOwner
        );
        // reading is not asking: the window's page may still read the final receipt of what it sent under the old epoch
        let read = r.receipt(SECONDARY, &old, 1).unwrap();
        assert_eq!((read.state.as_str(), read.reason.as_str()), ("unknown", "owner_timeout"));
        // the old page's last calls change nothing
        assert_eq!(
            r.complete(crate::MAIN, completed(&old, 1)).unwrap_err(),
            Refusal::StaleOwner
        );
        assert_eq!(r.publish(crate::MAIN, snapshot(&old)), Err(Refusal::StaleOwner));
        // what the old page published is gone: under the new identity the window waits for the new owner's first snapshot, and main
        // reads that the window has not been given one yet
        let new = r.secondary.as_ref().unwrap().assigned();
        assert_eq!(new.owner_epoch, 2);
        assert_eq!(
            r.snapshot(SECONDARY, &new).unwrap_err(),
            Refusal::SnapshotRequired
        );
        let shown = r.display(crate::MAIN).unwrap().unwrap();
        assert_eq!((shown.lifecycle, shown.viewed), (Lifecycle::Ready, false));
        // only main takes it up, once, and a second ask finds nothing
        assert_eq!(r.take_carried(SECONDARY).unwrap_err(), Refusal::NotAvailable);
        let taken = r.take_carried(crate::MAIN).unwrap().unwrap();
        assert_eq!(
            (taken.owner_epoch, taken.display_generation, taken.target.clone()),
            (2, old.display_generation, Some(target()))
        );
        assert_eq!(r.take_carried(crate::MAIN), Ok(None));
        // the new owner's sequences start again, and the window's page reads the new view
        r.publish(crate::MAIN, snapshot(&new)).unwrap();
        r.snapshot(SECONDARY, &new).unwrap();
        // an id the old page passed is never run again, even under the new owner
        assert_eq!(
            r.enqueue(SECONDARY, intent(&new, 3), 1000).unwrap_err(),
            Refusal::OperationConflict
        );
        r.enqueue(SECONDARY, intent(&new, 5), 1000).unwrap();
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());

        // a page of main that starts again before it took the window up keeps it once more, under the next epoch
        let mut r2 = Registry::default();
        r2.owner_start(crate::MAIN).unwrap();
        r2.register_secondary(target()).unwrap();
        let i = r2.secondary.as_ref().unwrap().assigned();
        r2.publish(crate::MAIN, snapshot(&i)).unwrap();
        r2.snapshot(SECONDARY, &i).unwrap();
        assert_eq!(r2.owner_start(crate::MAIN).unwrap().1, OwnerStart::Carried);
        // the page that started in between never took it up, so it is still the one the person sees, and is kept again
        let (third, start) = r2.owner_start(crate::MAIN).unwrap();
        assert_eq!((third.owner_epoch, start), (3, OwnerStart::Carried));
        assert_eq!(r2.take_carried(crate::MAIN).unwrap().unwrap().owner_epoch, 3);

        // a kept window the new page gives back is not taken up after
        let mut r3 = Registry::default();
        r3.owner_start(crate::MAIN).unwrap();
        r3.register_secondary(target()).unwrap();
        let i = r3.secondary.as_ref().unwrap().assigned();
        r3.publish(crate::MAIN, snapshot(&i)).unwrap();
        r3.snapshot(SECONDARY, &i).unwrap();
        r3.owner_start(crate::MAIN).unwrap();
        r3.close_secondary(crate::MAIN).unwrap();
        assert_eq!(r3.take_carried(crate::MAIN), Ok(None));
        assert!(r3.register_secondary(target()).is_ok());
    }

    /// A window that came up, with `n` operations sent under epoch 1 and finished as accepted, and one more still active.
    fn carried_after(n: u64, text: &str) -> (Registry, Identity) {
        let mut r = Registry::default();
        r.owner_start(crate::MAIN).unwrap();
        r.register_secondary(target()).unwrap();
        let old = r.secondary.as_ref().unwrap().assigned();
        r.publish(crate::MAIN, snapshot(&old)).unwrap();
        r.snapshot(SECONDARY, &old).unwrap();
        for id in 1..=n {
            let mut i = intent(&old, id);
            i["action"]["text"] = json!(text);
            r.enqueue(SECONDARY, i, 1000).unwrap();
            assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());
            r.complete(crate::MAIN, completed(&old, id)).unwrap();
        }
        (r, old)
    }

    /// Thread: carried windows kept draft reservations. Each carry gives back what finished operations reserved at once, so repeated
    /// reloads never fill `retainedBytes` or `retainedReceipts`.
    #[test]
    fn a_carry_releases_the_reservations_of_finished_operations_so_repeated_reloads_never_fill_the_caps() {
        let text = "x".repeat(20_000);
        let (mut r, _) = carried_after(4, &text);
        assert!(r.secondary.as_ref().unwrap().retained_bytes > 80_000);
        r.owner_start(crate::MAIN).unwrap();
        assert_eq!(r.secondary.as_ref().unwrap().retained_bytes, 0);
        // many more reloads, each after more finished work, stay bounded
        for _ in 0..40 {
            let id = r.secondary.as_ref().unwrap().high_water + 1;
            let now = r.secondary.as_ref().unwrap().assigned();
            r.take_carried(crate::MAIN).unwrap();
            r.publish(crate::MAIN, snapshot(&now)).unwrap();
            let mut i = intent(&now, id);
            i["action"]["text"] = json!(text);
            r.enqueue(SECONDARY, i, 1000).unwrap();
            assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());
            r.complete(crate::MAIN, completed(&now, id)).unwrap();
            r.owner_start(crate::MAIN).unwrap();
            let s = r.secondary.as_ref().unwrap();
            assert_eq!(s.retained_bytes, 0);
            assert!(s.entries.len() <= RECEIPT_CARRIES as usize + 4, "a receipt lives for a bounded number of carries (the four of the first round included)");
        }
    }

    /// Thread (CodeRabbit, PR 428): main accepts a Send and reloads twice before the window's next receipt poll. The second carry must
    /// not delete the accepted receipt, or the composer would call a sent message unconfirmed; the payload and reservation still go
    /// at the first carry, and the receipt goes only after a bounded number of reloads.
    #[test]
    fn a_receipt_survives_two_reloads_before_the_windows_poll_and_goes_after_a_bounded_number() {
        let (mut r, old) = carried_after(1, "hi");
        r.owner_start(crate::MAIN).unwrap();
        assert!(r.secondary.as_ref().unwrap().entries[&1].body.is_empty());
        r.owner_start(crate::MAIN).unwrap();
        let done = r.receipt(SECONDARY, &old, 1).unwrap();
        assert_eq!((done.state.as_str(), done.reason.as_str()), ("accepted", "completed"));
        for _ in 0..RECEIPT_CARRIES {
            r.owner_start(crate::MAIN).unwrap();
        }
        assert!(!r.secondary.as_ref().unwrap().entries.contains_key(&1));
    }

    /// Thread: the window's page polls with the identity it sent under. After a carry it still reads the final receipt of that exact
    /// operation, an operation running at the reload is unknown, and enqueue and completion keep refusing the old epoch.
    #[test]
    fn after_a_carry_the_window_reads_the_final_receipt_of_its_own_operation_and_nothing_is_retryable() {
        let (mut r, old) = carried_after(1, "hi");
        r.enqueue(SECONDARY, intent(&old, 2), 1000).unwrap();
        assert!(r.drain(crate::MAIN, 1000).unwrap().is_some());
        r.owner_start(crate::MAIN).unwrap();
        let done = r.receipt(SECONDARY, &old, 1).unwrap();
        assert_eq!((done.state.as_str(), done.reason.as_str()), ("accepted", "completed"));
        let running = r.receipt(SECONDARY, &old, 2).unwrap();
        assert_eq!((running.state.as_str(), running.reason.as_str()), ("unknown", "owner_timeout"));
        // another display or scope is still refused, and so are enqueue and completion under the old epoch
        let mut other = old.clone();
        other.display_generation += 1;
        assert_eq!(r.receipt(SECONDARY, &other, 1).unwrap_err(), Refusal::StaleDisplay);
        assert_eq!(r.enqueue(SECONDARY, intent(&old, 9), 1000).unwrap_err(), Refusal::StaleOwner);
        assert_eq!(r.complete(crate::MAIN, completed(&old, 2)).unwrap_err(), Refusal::StaleOwner);
        // an epoch from the future is no identity of this window
        let mut future = old.clone();
        future.owner_epoch = 9;
        assert_eq!(r.receipt(SECONDARY, &future, 1).unwrap_err(), Refusal::StaleOwner);
    }

    /// Thread: a window the new page took up, whose page has not read the new snapshot, is carried again by a second reload; a second
    /// take in one epoch still finds nothing.
    #[test]
    fn a_window_taken_up_but_not_yet_read_survives_a_second_reload_and_is_taken_once_per_epoch() {
        let (mut r, _) = carried_after(0, "");
        r.owner_start(crate::MAIN).unwrap();
        assert!(r.take_carried(crate::MAIN).unwrap().is_some());
        assert_eq!(r.take_carried(crate::MAIN), Ok(None));
        let (third, start) = r.owner_start(crate::MAIN).unwrap();
        assert_eq!((third.owner_epoch, start), (3, OwnerStart::Carried));
        assert_eq!(r.take_carried(crate::MAIN).unwrap().unwrap().owner_epoch, 3);
        assert_eq!(r.take_carried(crate::MAIN), Ok(None));
    }

    /// Item 221 keeps lane windows only: a terminal's screen was carried by main's page, so its window is ended as before (row 214
    /// keeps terminals through a reload), and so is a lane window whose page had not been given its view.
    #[test]
    fn a_terminal_window_or_a_lane_window_that_had_not_come_up_is_ended_by_the_next_page_of_main() {
        let (mut r, i) = terminal_registry();
        r.started = true;
        r.snapshot(SECONDARY, &i).unwrap();
        assert_eq!(r.owner_start(crate::MAIN).unwrap().1, OwnerStart::Ended);
        assert!(!r.is_secondary(SECONDARY));
        assert_eq!(r.take_carried(crate::MAIN), Ok(None));

        let (mut r, _) = registry();
        r.started = true;
        assert_eq!(r.owner_start(crate::MAIN).unwrap().1, OwnerStart::Ended);
        assert!(!r.is_secondary(SECONDARY));
        assert_eq!(r.take_carried(crate::MAIN), Ok(None));
    }

    /// Item 221 through the commands: main's page loads again with a lane window that came up, the window stays (its page reads its
    /// registration under the new epoch), and only main's page takes it up.
    #[test]
    fn mains_bootstrap_keeps_a_lane_window_that_came_up_and_main_alone_takes_it_up() {
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        call(&main, "windows_bootstrap", json!({})).unwrap();
        call(
            &main,
            "windows_open_secondary",
            json!({"target": {"kind": "lane", "laneId": "lane-a"}}),
        )
        .unwrap();
        let secondary = app.get_webview_window(SECONDARY).unwrap();
        let role = call(&secondary, "windows_bootstrap", json!({})).unwrap();
        let seen = json!({"version": 1, "ownerEpoch": 1, "scopeGeneration": role["scopeGeneration"], "displayGeneration": role["displayGeneration"], "target": {"kind": "lane", "laneId": "lane-a"}, "sequence": 1});
        call(
            &main,
            "windows_publish",
            json!({"input": {"kind":"snapshot", "identity": seen, "view":{"kind":"lane", "title":"Lane", "draft":"", "offset":0, "hasMore":false, "items":[]}}}),
        )
        .unwrap();
        call(&secondary, "windows_snapshot", json!({"seen": seen})).unwrap();
        // the secondary cannot take anything up
        assert_eq!(
            call(&secondary, "windows_take_carried", json!({})),
            Err(json!("not allowed"))
        );
        // main's page loads again: the window stays the secondary, under the new epoch
        assert_eq!(call(&main, "windows_bootstrap", json!({})).unwrap()["ownerEpoch"], 2);
        let again = call(&secondary, "windows_bootstrap", json!({})).unwrap();
        assert_eq!(
            (again["ownerEpoch"].clone(), again["displayGeneration"].clone()),
            (json!(2), role["displayGeneration"].clone())
        );
        assert_eq!(
            call(&main, "windows_display", json!({})).unwrap()["lifecycle"],
            "ready"
        );
        let taken = call(&main, "windows_take_carried", json!({})).unwrap();
        assert_eq!(
            (taken["ownerEpoch"].clone(), taken["target"]["laneId"].clone()),
            (json!(2), json!("lane-a"))
        );
        assert_eq!(call(&main, "windows_take_carried", json!({})).unwrap(), Value::Null);
        // The close is skipped only for a kept window: read from the source, since a mock runtime carries out no close.
        let source = include_str!("windows.rs");
        let body = &source[source.find("pub async fn windows_bootstrap").unwrap()
            ..source.find("fn close_window").unwrap()];
        assert!(body.contains("if start == OwnerStart::Ended {\n            close_window(&app);"));
    }

    #[test]
    fn mains_bootstrap_starts_an_owner_and_closes_the_window_an_earlier_page_left_and_a_secondarys_moves_nothing(
    ) {
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        // the app's first page of main
        let first = call(&main, "windows_bootstrap", json!({})).unwrap();
        assert_eq!(
            (first["role"].clone(), first["ownerEpoch"].clone()),
            (json!("main"), json!(1))
        );
        call(
            &main,
            "windows_open_secondary",
            json!({"target": {"kind": "lane", "laneId": "lane-a"}}),
        )
        .unwrap();
        let secondary = app.get_webview_window(SECONDARY).unwrap();
        // The window's own page asks who it is as often as it loads (a reload, a crash WebKit loads again): it is the same window each
        // time, and no epoch moves. A body that claims to be main, an owner or a restart decides nothing.
        let claim = json!({"label": "main", "owner": true, "restart": true, "ownerEpoch": 9});
        for _ in 0..2 {
            let role = call(&secondary, "windows_bootstrap", claim.clone()).unwrap();
            assert_eq!(
                (
                    role["role"].clone(),
                    role["ownerEpoch"].clone(),
                    role["lifecycle"].clone()
                ),
                (json!("secondary"), json!(1), json!("ready"))
            );
        }
        assert!(windows.lock().unwrap().is_secondary(SECONDARY));
        // main's page loads again: it is a new owner, and the window of the page before it is let in no more
        let again = call(&main, "windows_bootstrap", json!({})).unwrap();
        assert_eq!(again["ownerEpoch"], 2);
        assert_eq!(
            call(&secondary, "windows_bootstrap", json!({})),
            Err(json!("not allowed"))
        );
        assert_eq!(
            call(&main, "windows_display", json!({})).unwrap()["lifecycle"],
            "revoked"
        );
        // A mock runtime never carries out a close, so that the command closes the window, after the registry has ended it and with no
        // lock held, is read from its source (as for main's give-back, item 163g). The real close is 163n's to see in a built app.
        let source = include_str!("windows.rs");
        let body = &source[source.find("pub async fn windows_bootstrap").unwrap()
            ..source.find("fn close_window").unwrap()];
        assert!(
            body.find(".owner_start(webview.label())?").unwrap()
                < body.find("close_window(&app)").unwrap()
        );
        assert!(!body.contains("let mut registry") && !body.contains("let registry"));
        let close = &source[source.find("fn close_window").unwrap()..];
        let close = &close[..close.find("\n}\n").unwrap()];
        assert!(close.contains("window.close().or_else(|_| window.destroy())"));
    }

    #[test]
    fn main_that_is_gone_leaves_no_owner_and_ends_the_window_it_made_so_the_app_ends_with_it() {
        let (mut r, i) = registry();
        r.enqueue(SECONDARY, intent(&i, 1), 1000).unwrap();
        r.enqueue(SECONDARY, intent(&i, 2), 1000).unwrap();
        r.drain(crate::MAIN, 1000).unwrap();
        r.main_gone();
        // no owner any more: nothing is published, drained, completed, released, read, given back or made
        assert_eq!(r.bootstrap(crate::MAIN).unwrap_err(), Refusal::NotAvailable);
        assert_eq!(
            r.owner_start(crate::MAIN).unwrap_err(),
            Refusal::NotAvailable
        );
        assert_eq!(
            r.publish(crate::MAIN, snapshot(&i)),
            Err(Refusal::NotAvailable)
        );
        assert_eq!(
            r.drain(crate::MAIN, 1000).unwrap_err(),
            Refusal::NotAvailable
        );
        assert_eq!(
            r.complete(crate::MAIN, completed(&i, 1)).unwrap_err(),
            Refusal::NotAvailable
        );
        assert_eq!(r.forget(crate::MAIN, &i, 1), Err(Refusal::NotAvailable));
        assert_eq!(r.display(crate::MAIN).unwrap_err(), Refusal::NotAvailable);
        assert_eq!(
            r.close_secondary(crate::MAIN).unwrap_err(),
            Refusal::NotAvailable
        );
        // and no window is elected in its place: the one main made can neither publish nor drain, nor even read its own view
        assert!(!r.is_secondary(SECONDARY));
        assert_eq!(
            r.publish(SECONDARY, snapshot(&i)),
            Err(Refusal::NotAvailable)
        );
        assert_eq!(r.drain(SECONDARY, 1000).unwrap_err(), Refusal::NotAvailable);
        assert_eq!(
            r.snapshot(SECONDARY, &i).unwrap_err(),
            Refusal::NotAvailable
        );
        // what waited was refused, and what main had started is unknown, never accepted or refused
        assert_eq!(receipt_of(&r, 2), pair("refused", "stale_owner"));
        assert_eq!(receipt_of(&r, 1), pair("unknown", "owner_timeout"));

        // In the app: main hidden to the tray only loses the keyboard, which changes nothing; main's window being destroyed (its close set to
        // quit) is what ends the window it made.
        let (app, _) = app_with_the_command();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        open_secondary(app.handle(), &windows, crate::MAIN, target()).unwrap();
        let main_window = {
            let webview: &tauri::Webview<Mock> = main.as_ref();
            webview.window()
        };
        window_event(&main_window, &WindowEvent::Focused(false));
        assert!(windows.lock().unwrap().is_secondary(SECONDARY));
        assert!(windows.lock().unwrap().display(crate::MAIN).is_ok());
        window_event(&main_window, &WindowEvent::Destroyed);
        assert!(!windows.lock().unwrap().is_secondary(SECONDARY));
        assert_eq!(
            windows.lock().unwrap().display(crate::MAIN).unwrap_err(),
            Refusal::NotAvailable
        );
        // The window is destroyed after the registry has ended it, and with no lock held, which a mock runtime does not carry out: read
        // from the source. Every app window's event reaches `window_event` exactly once (lib.rs pins it).
        let source = include_str!("windows.rs");
        let body = &source[source.find("pub(crate) fn main_gone").unwrap()..];
        let body = &body[..body.find("\n}\n").unwrap()];
        let ended = body.find("registry.main_gone();").unwrap();
        let destroyed = body.find("window.destroy()").unwrap();
        assert!(ended < destroyed);
        // the lock is the `if let` block's, which closes before the window is looked up
        assert!(body[ended..destroyed].contains("}\n    }\n    if let Some(window)"));
        let events = &source[source.find("pub fn window_event").unwrap()..];
        let events = &events[..events.find("\n}\n").unwrap()];
        assert!(events.contains(
            "} else if window.label() == crate::MAIN {\n        main_gone(window.app_handle());"
        ));
    }

    // ---- item 163n: the second window's final pass ----

    /// An open the page of main sent just before it reloaded (the lead's review of 163m). The new page's bootstrap ends the registration
    /// while the window is still being made and finds no window to close; the open then finds, once its window exists, that its
    /// registration is over, closes that window and is refused, so no blank, revoked window is left for the person to close. A make
    /// that fails takes back only its own registration, never a later one of the new page's.
    #[test]
    fn an_open_overtaken_by_a_new_page_of_main_while_its_window_is_made_closes_that_window_and_is_refused(
    ) {
        // the registry's own check: what an open made is its own until it is revoked, replaced, or its owner's page starts again
        let mut r = Registry::default();
        r.owner_start(crate::MAIN).unwrap();
        let made = r.register_secondary(target()).unwrap();
        assert_eq!(r.still_made(&made), Ok(()));
        r.revoke_secondary();
        assert_eq!(r.still_made(&made), Err(Refusal::StaleDisplay));
        let next = r.register_secondary(target()).unwrap();
        assert_eq!(
            r.still_made(&made),
            Err(Refusal::StaleDisplay),
            "a later registration is not the one made"
        );
        assert_eq!(r.still_made(&next), Ok(()));
        r.owner_start(crate::MAIN).unwrap();
        assert_eq!(r.still_made(&next), Err(Refusal::StaleOwner));

        // the race itself, in the app: while the window is made the page of main loads again, and its bootstrap closes no window, since
        // none exists yet
        let (app, _) = app_with_the_command();
        tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default())
            .build()
            .unwrap();
        let windows = app.state::<Windows>();
        let handle = app.handle();
        windows.lock().unwrap().owner_start(crate::MAIN).unwrap();
        let overtaken = open_secondary_with(handle, &windows, crate::MAIN, target(), || {
            let (_, restarted) = windows.lock().unwrap().owner_start(crate::MAIN).unwrap();
            assert_eq!(restarted, OwnerStart::Ended);
            assert!(handle.get_webview_window(SECONDARY).is_none());
            crate::design_mode::secondary_window(handle, true).map(drop)
        });
        assert_eq!(overtaken.unwrap_err(), Refusal::StaleOwner);
        assert!(!windows.lock().unwrap().is_secondary(SECONDARY));
        // A make that fails after the new page has registered a window of its own leaves that registration alone.
        let failed = open_secondary_with(handle, &windows, crate::MAIN, target(), || {
            windows.lock().unwrap().owner_start(crate::MAIN).unwrap();
            windows.lock().unwrap().register_secondary(target()).unwrap();
            Err(tauri::Error::WebviewNotFound)
        });
        assert_eq!(failed.unwrap_err(), Refusal::NotAvailable);
        assert!(
            windows.lock().unwrap().is_secondary(SECONDARY),
            "the new page's registration stays"
        );
        // A mock runtime carries out no close, so the wiring is read from the source: the window is closed after the check, which
        // follows its making, with no lock held (the guard is a temporary of the statement that checks), and the real builder is
        // what `open_secondary` passes. The real close is for a built app (docs/second-window-checks.md).
        let source = include_str!("windows.rs");
        let body = &source[source.find("fn open_secondary_with").unwrap()..];
        let body = &body[..body.find("\n}\n").unwrap()];
        let make = body.find("if make().is_err()").unwrap();
        let check = body
            .find("let current = windows.lock()?.still_made(&registration);")
            .unwrap();
        let close = body.find("close_window(app);").unwrap();
        assert!(make < check && check < close);
        let open = &source[source.find("pub(crate) fn open_secondary<").unwrap()..];
        let open = &open[..open.find("\n}\n").unwrap()];
        assert!(open.contains("crate::design_mode::secondary_window(app, true)"));
    }

    /// The shell's side of a busy terminal while main is hidden (item 163n's bounds): main publishes page after page and the window's
    /// page reads none of them, as a stalled page would. The shell keeps one snapshot, the newest, and never a queue of them; each is held
    /// to the snapshot's byte limit; the mailbox and the receipts do not grow; and when the window reads at last it is given the newest
    /// page and no backlog. What a window that does not read costs the shell is one page, however much main publishes.
    #[test]
    fn a_window_that_never_reads_costs_the_shell_one_page_however_much_main_publishes() {
        let (mut r, i) = terminal_registry();
        let page = "x".repeat(limit("terminalBatchBytes"));
        let published = |n: u64, data: &str| {
            let mut seen = i.clone();
            seen.sequence = n;
            json!({"kind":"snapshot", "identity":seen, "view":{"kind":"terminal", "offset":0, "totalBytes":data.len(), "data":data, "columns":80, "rows":24}})
        };
        // 1,000 pages of 32 KiB: 32 MiB through the shell
        for n in 2..=1_001u64 {
            r.publish(crate::MAIN, published(n, &page)).unwrap();
            let s = r.secondary.as_ref().unwrap();
            assert_eq!(s.snapshot.as_ref().unwrap().identity.sequence, n);
            assert!(
                serde_json::to_vec(s.snapshot.as_ref().unwrap()).unwrap().len()
                    <= limit("snapshotBytes")
            );
        }
        let s = r.secondary.as_ref().unwrap();
        assert!(s.queue.is_empty() && s.entries.is_empty() && s.active.is_none());
        assert_eq!((s.queued_bytes, s.retained_bytes), (0, 0));
        assert!(!s.viewed, "the window never read");
        // a page over the limit is refused, and an older or repeated one too, and neither replaces the page held
        let over = "x".repeat(limit("terminalBatchBytes") + 1);
        assert_eq!(
            r.publish(crate::MAIN, published(1_002, &over)),
            Err(Refusal::TooLarge)
        );
        assert_eq!(
            r.publish(crate::MAIN, published(1_001, &page)),
            Err(Refusal::StaleSequence)
        );
        assert_eq!(
            r.publish(crate::MAIN, published(500, &page)),
            Err(Refusal::StaleSequence)
        );
        // the window reads at last: the newest page, once, and nothing older is left to give it
        let mut seen = i.clone();
        seen.sequence = 1_001;
        let read = r.snapshot(SECONDARY, &seen).unwrap();
        assert_eq!(read.identity.sequence, 1_001);
        assert_eq!(
            r.secondary.as_ref().unwrap().snapshot.as_ref().unwrap().identity.sequence,
            1_001
        );
    }

    /// The new owner's start drops the channels main's page before it gave (item 163n): the door's and the snapshot's, after the window
    /// the page before it made is closed. A mock runtime cannot load a page again, so the wiring is read from the source; what each
    /// module does with it is tested there (`threads_mcp`, `computer::snap`).
    #[test]
    fn a_page_of_main_that_starts_again_lets_go_of_the_channels_the_page_before_it_gave() {
        let source = include_str!("windows.rs");
        let body = &source[source.find("pub async fn windows_bootstrap").unwrap()
            ..source.find("fn close_window").unwrap()];
        let restarted = body.find("if start != OwnerStart::First {").unwrap();
        let closed = body.find("close_window(&app);").unwrap();
        let door = body.find("crate::threads_mcp::page_restarted();").unwrap();
        let snap = body.find("snap.page_gone();").unwrap();
        assert!(restarted < closed && closed < door && door < snap);
        // only a page that starts after another: the app's first page gave no channel before it asked who it is
        assert_eq!(body.matches("page_restarted()").count(), 1);
        assert_eq!(body.matches("page_gone()").count(), 1);
    }

    /// The event of each emit in `code`: the first argument of `emit`, `emit_str`, `emit_filter` and `emit_str_filter`, the second of
    /// `emit_to` and `emit_str_to`. What the two pins below read a source with.
    fn events(code: &str) -> Vec<String> {
        let mut out = Vec::new();
        for (needle, index) in [(".emit(", 0), (".emit_str(", 0), (".emit_filter(", 0), (".emit_str_filter(", 0), (".emit_to(", 1), (".emit_str_to(", 1)] {
            let mut from = 0;
            while let Some(at) = code[from..].find(needle) {
                let start = from + at + needle.len();
                out.push(argument(&code[start..], index));
                from = start;
            }
        }
        out
    }

    fn argument(args: &str, index: usize) -> String {
        let (mut depth, mut n, mut begin, mut quoted, mut escaped) = (0usize, 0usize, 0usize, false, false);
        for (i, c) in args.char_indices() {
            if quoted {
                (quoted, escaped) = (escaped || c != '"', !escaped && c == '\\');
                continue;
            }
            match c {
                '"' => quoted = true,
                '(' | '[' | '{' => depth += 1,
                ')' | ']' | '}' if depth > 0 => depth -= 1,
                ',' | ')' if depth == 0 => {
                    if n == index {
                        return args[begin..i].trim().to_string();
                    }
                    n += 1;
                    begin = i + 1;
                }
                _ => {}
            }
        }
        panic!("an emit's arguments could not be read: {}", &args[..args.len().min(80)]);
    }

    /// Every Rust file under `dir`.
    fn walk(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }

    /// Item 163n: every app event the shell emits, by file and by the event as the source names it, and what it carries. A page's listener
    /// whose target is Any hears every emit, `emit_to` another window included (locked tauri 2.12.7, src/event/listener.rs:360,
    /// `match_any_or_filter`), and the ACL cannot narrow `listen` by name: so the second window's page, which may listen for the shell's two
    /// hints, could hear any of these if a script there asked for it by name (its own source asks for two, `secondary.test.ts`). None is
    /// read anywhere as a command, an answer or an approval, and no page can emit one. A new emit fails here until it is classed: one that
    /// carries a person's words, a program's call or another window's content goes on a channel main's page makes instead, as the door's
    /// calls and the snapshot have since item 163p, and dictation's words since the lead's review of 163n (`voice.rs`, which emits nothing
    /// now). Tauri's own window events are not the shell's source and are not here (main's `dragDropEnabled` is false, so no dropped path
    /// is one of them); the plugins' emits are the next pin's.
    #[test]
    fn every_app_event_the_shell_emits_is_known_and_classed() {
        // (file, the event as its emit names it, what it carries)
        let classed: [(&str, &str, &str); 12] = [
            ("chat_link.rs", "\"chat-link\"", "data: the workspace and chat ids a `manut://chat/` link named, sent to main"),
            ("disk.rs", "EVENT", "data: the home volume's free bytes, where it is mounted and a level (`disk-level`)"),
            ("lib.rs", "\"session-fg\"", "data: a terminal session's number and the agent program in front in it, such as `claude`"),
            ("lib.rs", "LANE_HELD_EVENT", "data: the SESSIONS id of a lane whose own window held a message for main (`lane-held`, item 221e), never its words"),
            ("remote_sim_acts.rs", "HOLDS_EVENT", "nothing (`remote-sim-holds`): main's hint to read which simulators a phone holds"),
            ("term_daemon/page.rs", "\"daemon-quit-ask\"", "data: how many terminals and agents the helper keeps running"),
            ("term_link.rs", "\"term-link\"", "data: the terminal id a `manut://` link named, sent to main"),
            ("tray.rs", "HIDDEN_EVENT", "nothing (`window-hidden`)"),
            ("windows.rs", "\"windows-changed\"", "nothing: the other window's hint to read again"),
            ("windows.rs", "\"windows-changed\"", "nothing: main's hint that its second window was destroyed"),
            ("windows/focus.rs", "MENU_HINT", "nothing (`menu-close`): the request itself is taken once by command"),
            ("windows/focus.rs", "CHANGED_HINT", "nothing (`windows-changed`): the second window's focus changed"),
        ];
        assert_eq!(crate::disk::EVENT, "disk-level");
        assert_eq!(crate::tray::HIDDEN_EVENT, "window-hidden");
        assert_eq!(crate::remote_sim_acts::HOLDS_EVENT, "remote-sim-holds");
        assert_eq!(focus::MENU_HINT, "menu-close");
        assert_eq!(crate::LANE_HELD_EVENT, "lane-held");
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = Vec::new();
        walk(&root, &mut files);
        let (mut found, mut emitting) = (Vec::new(), Vec::new());
        for path in files {
            let file = path.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/");
            // a file of tests alone (`#[cfg(test)] mod tests;`) emits nothing the app does
            if file.ends_with("tests.rs") {
                continue;
            }
            let source = std::fs::read_to_string(&path).unwrap();
            let code = source.split("#[cfg(test)]\nmod ").next().unwrap();
            // a glob import of tauri would bring its emitter in without naming it
            assert!(!code.contains("tauri::*") && !code.contains("tauri::{*"), "{file}");
            // emitting on the app, a window or a webview needs Tauri's `Emitter` in scope, by name; agent_chat's `st.emit` is its own
            // `Step::emit`, which only collects a chat's events for its channel
            if !code.contains("Emitter") {
                continue;
            }
            emitting.push(file.clone());
            for event in events(code) {
                found.push((file.clone(), event));
            }
        }
        emitting.sort();
        assert_eq!(emitting, ["chat_link.rs", "disk.rs", "lib.rs", "remote_sim_acts.rs", "term_daemon/page.rs", "term_link.rs", "tray.rs", "windows.rs", "windows/focus.rs"]);
        found.sort();
        let mut expected: Vec<(String, String)> = classed.iter().map(|(file, event, _)| (file.to_string(), event.to_string())).collect();
        expected.sort();
        assert_eq!(found, expected);
    }

    /// Item 163n, the lead's review of it: the pin above reads the shell's own source, and a plugin's emits are not there. Every Tauri plugin
    /// the app is built with (`Cargo.toml`) is listed here with the version `Cargo.lock` holds and the app events its source emits at that
    /// version, so a new plugin or a new version of one fails here until its source is read again. Wherever Cargo has a plugin's source
    /// (it unpacks every crate it builds into its registry, so on any computer that built this test, every plugin built for its system),
    /// the events are read from it as well, with the same reader as the shell's. One plugin emits: the deep-link plugin broadcasts every
    /// URL opened with the app's scheme, whole, as `deep-link://new-url`, before the app reads it (an `app.emit` in its `on_event` on macOS,
    /// and in `handle_cli_arguments`, which the single-instance plugin calls, on Windows and Linux; neither takes a target or an option), so
    /// the second window's page could hear it by name. It cannot be aimed at main, and is a condition on turning the second window's switch
    /// on (`docs/decisions/163n-window-final.md`).
    #[test]
    fn every_plugin_the_app_is_built_with_is_known_with_the_app_events_it_emits() {
        // (crate, the version Cargo.lock holds, the events its source emits as each emit names them)
        let known: [(&str, &str, &[&str]); 8] = [
            ("tauri-plugin-deep-link", "2.6.3", &["\"deep-link://new-url\""]),
            // 2.9.0 (30 Nov) has the very same `src/` as 2.8.4, byte for byte: only its manifest moved, to tauri 2.13 and rfd 0.18
            ("tauri-plugin-dialog", "2.9.0", &[]),
            ("tauri-plugin-global-shortcut", "2.4.1", &[]),
            ("tauri-plugin-notification", "2.8.1", &[]),
            ("tauri-plugin-opener", "2.7.3", &[]),
            ("tauri-plugin-process", "2.4.0", &[]),
            // emits nothing itself: on Windows and Linux it hands a second launch's link to the deep-link plugin, which broadcasts it
            ("tauri-plugin-single-instance", "2.5.5", &[]),
            ("tauri-plugin-updater", "2.14.1", &[]),
        ];
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let manifest = std::fs::read_to_string(root.join("Cargo.toml")).unwrap();
        let mut built: Vec<&str> = manifest
            .lines()
            .filter_map(|l| l.split_once(" = ").map(|(name, _)| name.trim()))
            .filter(|name| name.starts_with("tauri-plugin-"))
            .collect();
        built.sort();
        built.dedup();
        assert_eq!(built, known.iter().map(|k| k.0).collect::<Vec<_>>(), "a plugin was added or taken away: read its source for app events");
        let lock = std::fs::read_to_string(root.join("Cargo.lock")).unwrap();
        let locked = |name: &str| {
            let head = format!("name = \"{name}\"\nversion = \"");
            let rest = &lock[lock.find(&head).unwrap_or_else(|| panic!("{name} is not in Cargo.lock")) + head.len()..];
            rest[..rest.find('"').unwrap()].to_string()
        };
        let cargo_home = std::env::var_os("CARGO_HOME")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from(std::env::var_os("HOME").expect("HOME")).join(".cargo"));
        let registries: Vec<std::path::PathBuf> =
            std::fs::read_dir(cargo_home.join("registry").join("src")).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        let mut read = Vec::new();
        for (name, version, emits) in known {
            assert_eq!(locked(name), version, "{name} is at another version now: read its source for app events again, then change this list");
            let Some(source) = registries.iter().map(|r| r.join(format!("{name}-{version}")).join("src")).find(|p| p.is_dir()) else { continue };
            let mut files = Vec::new();
            walk(&source, &mut files);
            let mut found: Vec<String> = files
                .iter()
                .flat_map(|file| {
                    // what runs, without the comments that describe an event by name
                    let code: String = std::fs::read_to_string(file).unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
                    events(&code)
                })
                .collect();
            found.sort();
            found.dedup();
            assert_eq!(found, emits.iter().map(|e| e.to_string()).collect::<Vec<_>>(), "{name} {version}");
            read.push(name);
        }
        // the deep-link plugin is built on every system, so its source is always there to read; were it not found, nothing was read
        assert!(read.contains(&"tauri-plugin-deep-link"), "no plugin's source was found under {}: set CARGO_HOME", cargo_home.display());
    }
}
