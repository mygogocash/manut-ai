//! A paired phone's reads answered from the core while no page is attached (item 222, first slice; docs/remote-access.md,
//! "The phone's reads in the core"). Until it, a phone's `list`, `open` and `catchup` reached only the page's server
//! (`src/remote/serve.ts`), which answers them from the store. While main's page reloads, or while main has no page at all,
//! those messages waited in the stream table's bounded reload queue (`remote_streams.rs`) and the phone's 20-second deadline
//! ran out. Now the stream table hands each of the three here instead while no page is attached, on every road, and this
//! answers it from what the app's process keeps whatever the page does:
//!
//! - The chats are the ones the core records (`ChatSessions::phone_chats`: the Claude Code and Codex chats this process runs
//!   with a SESSIONS id), named as the page names them to a phone (`agent:<SESSIONS id>`), titled by the core's session list
//!   (`session_core/table.rs`), working while the core counts a turn running (`session_core/turns.rs`), and needing the person
//!   while the core holds an ask of theirs open (`session_core/agent_asks.rs`). A chat the core does not record (a kept lane,
//!   another agent) is the page's alone and is not listed until a page is back.
//! - A chat's messages are folded from its journal (`session_core/journal.rs`), already masked there, and its asks are the
//!   journal's ask events the core still holds open. The fold is deliberately narrower than the store's: an answer of a turn
//!   whose blocks the app reads itself (helpers, reach, share) is left out rather than shown with its blocks, and a turn's
//!   current step is not said. What the page shows again once it is back is the page's own.
//! - No ask is answerable from this view (`offers` is empty), since an Allow or an answer goes through the page's passkey
//!   check and `core_answer`, which this slice does not move (row 222b). A phone's `allow` or `reply` meanwhile waits for the
//!   page as before, and the page refuses it as `changed` unless its own view was shown.
//! - A `catchup` is answered with the whole chat, which every client takes. The cursor names this run's journal
//!   (`core:<run>`), never the page's, so a page's catch-up from it also sends the whole chat: nothing is lost or doubled.
//! - The switch, the phone's level (the gate, from its keychain record), and the session still open on its stream are read
//!   when the request is taken, and again after the read, right before the answer is sent. A phone the gate does not keep
//!   (unpaired, pending, or before the shell read the record) is refused `unknown_device`.
//!
//! What crosses to the phone is a fixed word, a list of rows or one chat's view. Nothing here is logged, the page is told
//! nothing of these requests, and no refusal names a chat's text.

use std::sync::{Arc, Mutex};

use serde_json::{json, Map, Value};

use crate::lock::LockOrRecover;
use crate::mask::{mask_secrets, reveal_hidden};
use crate::remote_gate::{Form, Gate, Passkey};
use crate::remote_sim_acts::Reply;
use crate::session_core::journal::Entry;

pub const LIST: &str = "list";
pub const OPEN: &str = "open";
pub const CATCHUP: &str = "catchup";

/// The most rows one `list` answer holds, the newest first. The page's list had no cap, but a person keeps far fewer chats
/// than this running in one process; past it the oldest rows are left out.
pub const CHATS_MAX: usize = 200;
/// The newest messages a chat's view carries (project.ts `MAX_MESSAGES`); older ones stay on the Mac.
pub const MESSAGES_MAX: usize = 100;
/// The most open asks a chat's view carries, the newest kept. An agent waits on one or two at a time.
pub const ASKS_MAX: usize = 20;
/// The most of a chat's journal one view reads, counted as the entries' JSON: the journal's own page (`READ_MAX`).
pub const VIEW_READ_MAX: usize = crate::session_core::journal::READ_MAX;
/// The most one answer may be, as JSON. Past it the oldest messages are left out, then the oldest asks, so the answer always
/// fits a message on every road (the channel's `MAX_MESSAGE_BYTES` is 4 MiB) with room to spare.
pub const ANSWER_BYTES_MAX: usize = 1024 * 1024;
/// The longest command a phone is sent (project.ts `PHONE_COMMAND_CHARS`), in UTF-16 units as the phone counts: a longer one
/// arrives as its start, marked `long`.
pub const PHONE_COMMAND_CHARS: usize = 20_000;
/// The longest chat id a request may name (serve.ts `MAX_ID_CHARS`).
pub const CHAT_ID_MAX: usize = 1_024;
/// Reads the whole shell may have under way at once, each on a thread of its own: eight phones, each on a road or two, as
/// the simulator acts count theirs. Past it the request is refused `busy`.
pub const READS_AT_ONCE: usize = 16;

/// The name a phone knows a recorded chat by: the page's store key for it (sessions.ts `agent:${id}`).
const KEY_PREFIX: &str = "agent:";

/// One chat the core records, as it stands now.
#[derive(Clone, Debug, Default)]
pub struct CoreChat {
    /// Its SESSIONS id (`s<digits>`).
    pub session: String,
    /// The core's session list's title for it, or empty when it has none.
    pub title: String,
    /// A turn of it is running now.
    pub working: bool,
    /// The request ids of its asks the core holds open.
    pub open_asks: Vec<String>,
}

/// What the reads take from the rest of the shell, at the moment of use. The real one reads the switch, the app's gate and
/// its core; a test's hands in its own.
pub trait Core: Send + Sync + 'static {
    fn switch_on(&self) -> bool;
    fn gate(&self) -> &Mutex<Option<Gate>>;
    /// The core is there to read (the app made it): until then nothing is claimed, and every message waits for the page.
    fn ready(&self) -> bool;
    fn chats(&self) -> Vec<CoreChat>;
    /// When the session's newest entry was kept (milliseconds since 1970), or none when it has none.
    fn newest_at(&self, session: &str) -> Option<u64>;
    /// The session's newest entries, oldest first, up to `max` bytes of their JSON. An error when the journal could not be
    /// read, which is told apart from an empty one.
    fn entries(&self, session: &str, max: usize) -> Result<Vec<Entry>, String>;
    /// This run of the app's journal (`Hello::started`).
    fn run(&self) -> String;
}

/// The app's core, given once it is made (lib.rs `setup`).
struct Installed {
    chats: Arc<crate::agent_chat::ChatSessions>,
    journal: Arc<crate::session_core::journal::Journal>,
    table: Arc<crate::session_core::table::Table>,
}

static INSTALLED: std::sync::OnceLock<Installed> = std::sync::OnceLock::new();

pub fn install(chats: Arc<crate::agent_chat::ChatSessions>, journal: Arc<crate::session_core::journal::Journal>, table: Arc<crate::session_core::table::Table>) {
    let _ = INSTALLED.set(Installed { chats, journal, table });
}

pub struct ShellCore;

impl Core for ShellCore {
    fn switch_on(&self) -> bool {
        crate::remote_keys::gate().is_on()
    }

    fn gate(&self) -> &Mutex<Option<Gate>> {
        crate::remote_gate::gate_lock()
    }

    fn ready(&self) -> bool {
        INSTALLED.get().is_some()
    }

    fn chats(&self) -> Vec<CoreChat> {
        let Some(core) = INSTALLED.get() else { return Vec::new() };
        let titles = core.table.read().list;
        core.chats
            .phone_chats()
            .into_iter()
            .map(|chat| {
                let title = titles
                    .iter()
                    .find(|r| r.get("id").and_then(Value::as_str) == Some(chat.session.as_str()))
                    .and_then(|r| r.get("title"))
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                CoreChat { session: chat.session, title, working: chat.working, open_asks: chat.open_asks }
            })
            .collect()
    }

    fn newest_at(&self, session: &str) -> Option<u64> {
        INSTALLED.get()?.journal.newest_at(session)
    }

    fn entries(&self, session: &str, max: usize) -> Result<Vec<Entry>, String> {
        let core = INSTALLED.get().ok_or_else(|| "no core".to_string())?;
        core.journal.read(session, None, max).map(|r| r.entries)
    }

    fn run(&self) -> String {
        INSTALLED.get().map(|c| c.journal.started().to_owned()).unwrap_or_default()
    }
}

/// The app's one set of reads, which every road hands its phones' reads to while no page is attached.
pub static READS: std::sync::LazyLock<Arc<Reads>> = std::sync::LazyLock::new(|| Reads::new(Arc::new(ShellCore)));

/// One read, taken whole before any thread is spent on it.
#[derive(Debug, Clone, PartialEq)]
enum Read {
    List,
    /// `open` or `catchup` of one chat, by its SESSIONS id; both are answered with the whole chat.
    Chat { name: &'static str, session: Option<String> },
}

impl Read {
    fn name(&self) -> &'static str {
        match self {
            Read::List => LIST,
            Read::Chat { name, .. } => name,
        }
    }
}

pub struct Reads {
    core: Arc<dyn Core>,
    running: Mutex<usize>,
}

/// Reads the name of a message a road opened, and whether it is a read this module answers: an object whose `t` is `list`,
/// `open` or `catchup`. Anything else goes to the page, or waits for it, as before.
pub fn claim(message: &[u8]) -> Option<Value> {
    // Cheap first: a message naming none of the three is never parsed here. A backslash can spell a name another way
    // (`\u006cist` decodes to `list`), so such a message is parsed too.
    let named = |word: &[u8]| message.windows(word.len()).any(|w| w == word);
    if !(message.contains(&b'\\') || named(b"list") || named(b"open") || named(b"catchup")) {
        return None;
    }
    let value: Value = serde_json::from_slice(message).ok()?;
    matches!(value.get("t").and_then(Value::as_str), Some(LIST | OPEN | CATCHUP)).then_some(value)
}

/// The refusal a phone reads, as serve.ts writes one.
fn refused(id: Option<u64>, name: &str, reason: &str) -> Value {
    json!({"t": "refused", "id": id, "request": name, "reason": reason})
}

fn bytes(value: &Value) -> Vec<u8> {
    serde_json::to_vec(value).unwrap_or_default()
}

/// The SESSIONS id a phone's chat id names, when it names one the core could record: `agent:` and a SESSIONS id.
fn session_of(chat: &str) -> Option<String> {
    let session = chat.strip_prefix(KEY_PREFIX)?;
    crate::session_core::journal::valid_session(session).then(|| session.to_owned())
}

/// Reads a request whole: its id, its name and, for `open` and `catchup`, the chat. Fields past these are passed over, as the
/// page's server passes them over (a `catchup`'s `cursor` and `compact`, since the whole chat is always sent). A chat id that is
/// not one the core could record is read as no chat, which the answer refuses `no_chat` once the phone's level is known.
fn read(request: &Value) -> Result<(u64, Read), Value> {
    let name = match request.get("t").and_then(Value::as_str) {
        Some(LIST) => LIST,
        Some(OPEN) => OPEN,
        Some(CATCHUP) => CATCHUP,
        _ => return Err(json!({"t": "refused", "id": null, "request": null, "reason": "malformed"})),
    };
    let id = request.get("id").and_then(Value::as_u64).filter(|id| *id <= 9_007_199_254_740_991);
    let Some(id) = id else { return Err(refused(None, name, "malformed")) };
    if name == LIST {
        return Ok((id, Read::List));
    }
    let chat = request.get("chat").and_then(Value::as_str).filter(|c| !c.is_empty() && c.encode_utf16().count() <= CHAT_ID_MAX);
    Ok((id, Read::Chat { name, session: chat.and_then(session_of) }))
}

/// Gives back a place when a read ends, however it ends.
struct Place<'a>(&'a Reads);

impl Drop for Place<'_> {
    fn drop(&mut self) {
        let mut running = self.0.running.lock_or_recover();
        *running = running.saturating_sub(1);
    }
}

impl Reads {
    pub fn new(core: Arc<dyn Core>) -> Arc<Reads> {
        Arc::new(Reads { core, running: Mutex::new(0) })
    }

    /// Whether the reads are there to answer: the app made its core. A road asks before it claims a message.
    pub fn ready(&self) -> bool {
        self.core.ready()
    }

    /// Takes one read that arrived from `device` on a session, while no page is attached. Called by the stream table under its
    /// own lock, so it never sends through `reply` itself: what can be answered at once (a malformed request, no place for
    /// another read) is handed back for the table to send, and anything else runs on a thread of its own, which answers
    /// through `reply` once done.
    pub fn take(self: &Arc<Self>, device: &str, request: &Value, reply: Arc<dyn Reply>) -> Option<Vec<u8>> {
        let (id, read) = match read(request) {
            Ok(read) => read,
            Err(refusal) => return Some(bytes(&refusal)),
        };
        {
            let mut running = self.running.lock_or_recover();
            if *running >= READS_AT_ONCE {
                return Some(bytes(&refused(Some(id), read.name(), "busy")));
            }
            *running += 1;
        }
        let reads = self.clone();
        let device = device.to_owned();
        let call = read.clone();
        let spawned = std::thread::Builder::new().name("remote-read".into()).spawn(move || {
            let _place = Place(&reads);
            let answer = reads.answer(&device, id, &call, reply.as_ref());
            // A session that closed meanwhile is sent nothing; `send` checks it again under the road's lock.
            if let Some(answer) = answer {
                if reply.alive() {
                    reply.send(&bytes(&answer));
                }
            }
        });
        if spawned.is_err() {
            drop(Place(self));
            return Some(bytes(&refused(Some(id), read.name(), "busy")));
        }
        None
    }

    /// Whether `device` may still have `name` read: the switch on, the session still the stream's, and the phone's record
    /// covering it with no passkey. Read before the read and again after it, since any of the three can change meanwhile.
    fn may(&self, device: &str, name: &str, reply: &dyn Reply) -> Result<(), &'static str> {
        if !self.core.switch_on() {
            return Err("not_offered");
        }
        if !reply.alive() {
            return Err("unknown_device");
        }
        let mut gate = self.core.gate().lock_or_recover();
        let gate = gate.get_or_insert_with(Gate::new);
        match gate.admit(device, name, Form::Full)? {
            Passkey::None => Ok(()),
            // A read the table ever asks a passkey for is not this module's to answer: it has no challenge to give.
            Passkey::Session | Passkey::Each => Err("passkey_required"),
        }
    }

    /// The answer to one read, or none for a session that closed meanwhile.
    fn answer(&self, device: &str, id: u64, read: &Read, reply: &dyn Reply) -> Option<Value> {
        let name = read.name();
        if let Err(reason) = self.may(device, name, reply) {
            return (reason != "unknown_device" || reply.alive()).then(|| refused(Some(id), name, reason));
        }
        let answer = match read {
            Read::List => Ok(json!({"t": "chats", "id": id, "chats": self.rows()})),
            Read::Chat { session, .. } => self.chat(id, session.as_deref()),
        };
        // Checked again after the read, right before the answer goes: the switch may have gone off, the phone been unpaired or
        // narrowed, or its session closed while the journal was read.
        if let Err(reason) = self.may(device, name, reply) {
            return (reason != "unknown_device" || reply.alive()).then(|| refused(Some(id), name, reason));
        }
        Some(answer.unwrap_or_else(|reason| refused(Some(id), name, reason)))
    }

    /// The chats as a phone's list shows them: each recorded chat that has said anything, the newest first.
    fn rows(&self) -> Vec<Value> {
        let mut rows: Vec<(u64, Value)> = self
            .core
            .chats()
            .into_iter()
            .filter_map(|chat| {
                let at = self.core.newest_at(&chat.session)?;
                let row = json!({
                    "chat": format!("{KEY_PREFIX}{}", chat.session),
                    "title": mask_secrets(&chat.title),
                    "state": state(&chat),
                    "updatedAt": seconds(at),
                });
                Some((at, row))
            })
            .collect();
        rows.sort_by(|a, b| b.0.cmp(&a.0));
        rows.truncate(CHATS_MAX);
        rows.into_iter().map(|(_, row)| row).collect()
    }

    /// One chat's whole view and its cursor, or why not.
    fn chat(&self, id: u64, session: Option<&str>) -> Result<Value, &'static str> {
        let session = session.ok_or("no_chat")?;
        let chat = self.core.chats().into_iter().find(|c| c.session == session).ok_or("no_chat")?;
        // A journal that could not be read is not a chat with nothing in it: the phone is told it was not taken, and keeps
        // what it shows.
        let entries = self.core.entries(session, VIEW_READ_MAX).map_err(|_| "not_taken")?;
        let key = format!("{KEY_PREFIX}{session}");
        let mut view = View { messages: fold(&entries), asks: asks(&entries, &chat.open_asks) };
        let seq = entries.last().map_or(0, |e| e.seq);
        let cursor = json!({"journal": format!("core:{}", self.core.run()).chars().take(64).collect::<String>(), "seq": seq});
        let whole = |view: &View| {
            json!({
                "t": "chat",
                "id": id,
                "view": {
                    "chat": key,
                    "title": mask_secrets(&chat.title),
                    "state": state(&chat),
                    "step": null,
                    "messages": view.messages,
                    "asks": view.asks,
                },
                "cursor": cursor,
            })
        };
        let mut answer = whole(&view);
        // The oldest messages go first, then the oldest asks, until the answer fits.
        while bytes(&answer).len() > ANSWER_BYTES_MAX && !(view.messages.is_empty() && view.asks.is_empty()) {
            if view.messages.is_empty() {
                view.asks.remove(0);
            } else {
                view.messages.remove(0);
            }
            answer = whole(&view);
        }
        Ok(answer)
    }
}

struct View {
    messages: Vec<Value>,
    asks: Vec<Value>,
}

fn seconds(ms: u64) -> f64 {
    ms as f64 / 1000.0
}

/// A chat's state as its row shows it (project.ts `chatState`): an open ask needs the person, else it works or is done.
fn state(chat: &CoreChat) -> &'static str {
    if !chat.open_asks.is_empty() {
        "needs_you"
    } else if chat.working {
        "working"
    } else {
        "done"
    }
}

fn text<'a>(event: &'a Value, key: &str) -> Option<&'a str> {
    event.get(key).and_then(Value::as_str)
}

/// One message as the fold keeps it.
struct Message {
    id: String,
    role: &'static str,
    text: String,
    ts: f64,
    /// The turn it was said in, counted by the turn ends before it: an id heard again after one is a new answer.
    turn: u64,
    queued: bool,
}

/// The positions of the `user.message` entries a later `message.dropped` of the same id threw away (journalFold.ts
/// `refusedSends`): each drop takes the nearest message before it with its id that no drop took yet.
fn refused_sends(entries: &[Entry]) -> std::collections::HashSet<usize> {
    let mut refused = std::collections::HashSet::new();
    let mut sent: std::collections::HashMap<&str, Vec<usize>> = std::collections::HashMap::new();
    for (at, e) in entries.iter().enumerate() {
        let Some(id) = text(&e.event, "id") else { continue };
        match text(&e.event, "event") {
            Some("user.message") => sent.entry(id).or_default().push(at),
            Some("message.dropped") => {
                if let Some(taken) = sent.get_mut(id).and_then(Vec::pop) {
                    refused.insert(taken);
                }
            }
            _ => {}
        }
    }
    refused
}

/// The messages a session's entries (oldest first) come to, as a phone's view carries them, the newest `MESSAGES_MAX`.
fn fold(entries: &[Entry]) -> Vec<Value> {
    let refused = refused_sends(entries);
    let mut messages: Vec<Message> = Vec::new();
    let mut turn = 0u64;
    // A turn whose answers may hold blocks the app reads itself (helpers, reach, share; reducer.ts `onMessage`): its answers are
    // left out, since only the store knows which part of them shows.
    let mut blocks = false;
    for (at, e) in entries.iter().enumerate() {
        let ev = &e.event;
        let ts = seconds(e.at);
        match text(ev, "event") {
            Some("turn.start") => blocks = ["helpers", "reach", "share"].iter().any(|k| ev.get(*k).and_then(Value::as_bool) == Some(true)),
            Some("turn.end" | "exit") => {
                turn += 1;
                blocks = false;
            }
            Some("user.message") if !refused.contains(&at) => {
                if let (Some(id), Some(said)) = (text(ev, "id").filter(|i| !i.is_empty()), text(ev, "text")) {
                    messages.push(Message { id: id.into(), role: "user", text: said.into(), ts, turn, queued: false });
                }
            }
            Some("message") if !blocks => {
                let (Some(id), Some(said)) = (text(ev, "id").filter(|i| !i.is_empty()), text(ev, "text")) else { continue };
                // Within a turn an id is one answer, a stream of updates to it.
                if let Some(m) = messages.iter_mut().rev().find(|m| m.role == "assistant" && m.id == id && m.turn == turn) {
                    m.text = said.into();
                } else {
                    messages.push(Message { id: id.into(), role: "assistant", text: said.into(), ts, turn, queued: false });
                }
            }
            // A rewind takes back the message it names and everything after it; one naming none takes back the last message the
            // person sent (helpers.ts `rewind`).
            Some("rewound") => {
                let named = text(ev, "id").and_then(|id| messages.iter().position(|m| m.role == "user" && m.id == id));
                if let Some(cut) = named.or_else(|| messages.iter().rposition(|m| m.role == "user")) {
                    messages.truncate(cut);
                }
            }
            Some(kind @ ("message.queued" | "message.taken")) => {
                if let Some(m) = text(ev, "id").and_then(|id| messages.iter_mut().rev().find(|m| m.role == "user" && m.id == id)) {
                    m.queued = kind == "message.queued";
                }
            }
            _ => {}
        }
    }
    // An answer is one bubble; one with nothing to show leaves none.
    messages.retain(|m| !m.text.is_empty());
    // An adapter numbers its answers per process, so one id may name an answer in each of two runs: every earlier one takes its
    // turn's number, and the newest keeps the id, so no two rows of the view share one.
    let mut last: std::collections::HashMap<(String, &'static str), usize> = std::collections::HashMap::new();
    for (at, m) in messages.iter().enumerate() {
        last.insert((m.id.clone(), m.role), at);
    }
    let start = messages.len().saturating_sub(MESSAGES_MAX);
    messages
        .iter()
        .enumerate()
        .skip(start)
        .map(|(at, m)| {
            let id = if last.get(&(m.id.clone(), m.role)) == Some(&at) { m.id.clone() } else { format!("{}#{}", m.id, m.turn) };
            let mut v = json!({"id": id, "role": m.role, "text": m.text, "ts": m.ts});
            if m.queued {
                v["queued"] = json!(true);
            }
            v
        })
        .collect()
}

/// `text`'s first `n` UTF-16 units, never ending inside a pair (project.ts `start`).
fn start_utf16(text: &str, n: usize) -> &str {
    let mut used = 0;
    for (at, c) in text.char_indices() {
        used += c.len_utf16();
        if used > n {
            return &text[..at];
        }
    }
    text
}

/// A text of an ask as a phone may be shown it: masked (the journal masked it already; once more costs nothing) and with each
/// character that does not show, or that reorders what does, as a visible mark.
fn shown(text: &str) -> String {
    reveal_hidden(&mask_secrets(text))
}

fn strings(value: Option<&Value>) -> Option<Vec<String>> {
    let list: Vec<String> = value?.as_array()?.iter().filter_map(Value::as_str).map(shown).collect();
    (!list.is_empty()).then_some(list)
}

/// The asks of a session's entries the core still holds open, as a phone's view carries them, the newest `ASKS_MAX`. None
/// offers anything here: Allow and answers stay with the page's passkey check (row 222b).
fn asks(entries: &[Entry], open: &[String]) -> Vec<Value> {
    let mut last: Vec<(&str, &Entry)> = Vec::new();
    for e in entries {
        if !matches!(text(&e.event, "event"), Some("approval.request" | "clarify.request")) {
            continue;
        }
        let Some(rid) = text(&e.event, "request_id").filter(|r| open.iter().any(|o| o == r)) else { continue };
        last.retain(|(r, _)| *r != rid);
        last.push((rid, e));
    }
    let start = last.len().saturating_sub(ASKS_MAX);
    last[start..].iter().map(|(rid, e)| ask(rid, e)).collect()
}

fn ask(rid: &str, e: &Entry) -> Value {
    let ev = &e.event;
    let from = ev.get("subagent").or_else(|| ev.get("shop")).and_then(|f| f.get("name")).and_then(Value::as_str);
    let mut view = Map::new();
    view.insert("id".into(), json!(rid));
    view.insert("revision".into(), json!(1));
    view.insert("open".into(), json!(true));
    view.insert("ts".into(), json!(seconds(e.at)));
    if let Some(from) = from {
        view.insert("from".into(), json!(shown(from)));
    }
    if text(ev, "event") == Some("approval.request") {
        view.insert("kind".into(), json!("approval"));
        view.insert("title".into(), json!(shown(text(ev, "title").unwrap_or_default())));
        let plain = mask_secrets(text(ev, "command").unwrap_or_default());
        let command = reveal_hidden(&plain);
        if command != plain {
            view.insert("hidden".into(), json!(true));
        }
        let cut = start_utf16(&command, PHONE_COMMAND_CHARS);
        if cut.len() < command.len() {
            view.insert("long".into(), json!(true));
        }
        view.insert("command".into(), json!(cut));
        for key in ["cwd", "plan"] {
            if let Some(v) = text(ev, key).filter(|v| !v.is_empty()) {
                view.insert(key.into(), json!(shown(v)));
            }
        }
        view.insert("offers".into(), json!([]));
    } else {
        view.insert("kind".into(), json!("question"));
        view.insert("question".into(), json!(shown(text(ev, "question").unwrap_or_default())));
        if let Some(choices) = strings(ev.get("choices")) {
            view.insert("choices".into(), json!(choices));
        }
        if ev.get("multi").and_then(Value::as_bool) == Some(true) {
            view.insert("multi".into(), json!(true));
        }
        let questions: Vec<Value> = ev
            .get("questions")
            .and_then(Value::as_array)
            .map(|qs| {
                qs.iter()
                    .filter_map(|q| {
                        let id = text(q, "qid")?;
                        let mut one = json!({"id": id, "question": shown(text(q, "question").unwrap_or_default())});
                        if let Some(choices) = strings(q.get("choices")) {
                            one["choices"] = json!(choices);
                        }
                        if q.get("multi_select").and_then(Value::as_bool) == Some(true) {
                            one["multi"] = json!(true);
                        }
                        Some(one)
                    })
                    .collect()
            })
            .unwrap_or_default();
        if !questions.is_empty() {
            view.insert("questions".into(), json!(questions));
        }
    }
    Value::Object(view)
}

#[cfg(test)]
pub(crate) mod tests;
