//! A paired phone's chat requests answered from the core while no page is attached (items 222 and 222b; docs/remote-access.md,
//! "The phone's chats in the core"). Until item 222, a phone's `list`, `open`, `catchup`, `allow`, `reply` and `stop` reached
//! only the page's server (`src/remote/serve.ts`), which answers them from the store. While main's page reloads, or while main
//! has no page at all, those messages waited in the stream table's bounded reload queue (`remote_streams.rs`) and the phone's
//! 20-second deadline ran out. Now the stream table hands each of them here instead while no page is attached, on every road,
//! and this answers it from what the app's process keeps whatever the page does:
//!
//! - The chats are the ones the core records (`ChatSessions::phone_chats`: the Claude Code and Codex chats this process runs
//!   with a SESSIONS id), named as the page names them to a phone (`agent:<SESSIONS id>`), titled by the core's session list
//!   (`session_core/table.rs`), working while the core counts a turn running (`session_core/turns.rs`), and needing the person
//!   while the core holds an ask of theirs open (`session_core/agent_asks.rs`). A chat the core does not record (a kept lane,
//!   another agent) is the page's alone and is not listed until a page is back; the list says so (`partial`).
//! - A chat's messages are folded from its journal (`session_core/journal.rs`), already masked there, and its asks are the
//!   journal's ask events the core still holds open, each at the generation of its record (the revision a phone sends back).
//!   The fold is deliberately narrower than the store's: an answer that opens a block the app reads itself (helpers,
//!   reach, share; `holds_app_block`) is left out rather than shown with its blocks, and a turn's current step is not said.
//! - An Allow, a No, an answer and a Stop are this shell's to take as well (item 222b, `remote_chat_acts.rs`): the passkey
//!   checked by the gate as the page checks it, and only then the core's one answer path, `ChatSessions::answer`.
//! - A `catchup` is answered with the whole chat, which every client takes, and while the phone keeps the chat in front its
//!   changes are pushed to it as they happen (item 222b, `remote_live.rs`), numbered under a cursor of the core's own.
//! - The switch, the phone's level (the gate, from its keychain record), and the session still open on its stream are read
//!   when the request is taken, and again after the read, right before the answer is sent. A phone the gate does not keep
//!   (unpaired, pending, or before the shell read the record) is refused `unknown_device`.
//!
//! What crosses to the phone is a fixed word, a list of rows, one chat's view, a challenge or a change. Nothing here is logged,
//! the page is told nothing of these requests, and no refusal names a chat's text.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Map, Value};

use crate::lock::LockOrRecover;
use crate::mask::{mask_mark, mask_secrets, reveal_hidden};
use crate::remote_chat_acts::Act;
use crate::remote_gate::{Form, Gate, Passkey};
use crate::remote_sim_acts::Reply;
use crate::session_core::agent_asks::{Answer, Receipt};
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
/// fits a message on every road (the channel's `MAX_MESSAGE_BYTES` is 4 MiB) with room to spare. A pushed change past it is
/// not sent (`remote_live.rs`).
pub const ANSWER_BYTES_MAX: usize = 1024 * 1024;
/// The longest command a phone is sent (project.ts `PHONE_COMMAND_CHARS`), in UTF-16 units as the phone counts: a longer one
/// arrives as its start, marked `long`, and offers only No.
pub const PHONE_COMMAND_CHARS: usize = 20_000;
/// The longest chat id, or ask id, a request may name (serve.ts `MAX_ID_CHARS`).
pub const CHAT_ID_MAX: usize = 1_024;
/// Requests the whole shell may have under way at once, reads and acts, each on a thread of its own: eight phones, each on a
/// road or two, as the simulator acts count theirs. Past it the request is refused `busy`.
pub const READS_AT_ONCE: usize = 16;
/// The asks the shell remembers having shown, across every phone (serve.ts's Projector `sent`): an Allow, a No or an answer
/// is taken only for an ask at the very generation this phone was shown. Past it the oldest is forgotten, which only makes a
/// late press on it refused `changed`, never taken.
pub const SHOWN_MAX: usize = 1_024;

/// The name a phone knows a recorded chat by: the page's store key for it (sessions.ts `agent:${id}`).
pub(crate) const KEY_PREFIX: &str = "agent:";

/// One chat the core records, as it stands now.
#[derive(Clone, Debug, Default)]
pub struct CoreChat {
    /// Its SESSIONS id (`s<digits>`).
    pub session: String,
    /// Its id in this process, which an answer or a Stop names.
    pub id: u32,
    /// The core's session list's title for it, or empty when it has none.
    pub title: String,
    /// A turn of it is running now.
    pub working: bool,
    /// Its asks the core holds open: each request id with its record's generation.
    pub open_asks: Vec<(String, u64)>,
}

impl CoreChat {
    /// The generation of the open ask `rid`, or none when the core holds no ask of that id open.
    pub(crate) fn open_ask(&self, rid: &str) -> Option<u64> {
        self.open_asks.iter().find(|(r, _)| r == rid).map(|(_, g)| *g)
    }
}

/// What the reads and acts take from the rest of the shell, at the moment of use. The real one reads the switch, the app's
/// gate and its core; a test's hands in its own.
pub trait Core: Send + Sync + 'static {
    fn switch_on(&self) -> bool;
    fn gate(&self) -> &Mutex<Option<Gate>>;
    /// The core is there to read (the app made it): until then nothing is claimed, and every message waits for the page.
    fn ready(&self) -> bool;
    fn chats(&self) -> Vec<CoreChat>;
    /// When the session's newest entry was kept (milliseconds since 1970), or none when it has none.
    fn newest_at(&self, session: &str) -> Option<u64>;
    /// The seq of the session's newest entry kept in this run, or none: what tells a change without reading the journal.
    fn newest_seq(&self, session: &str) -> Option<u64>;
    /// The session's newest entries, oldest first, up to `max` bytes of their JSON. An error when the journal could not be
    /// read, which is told apart from an empty one.
    fn entries(&self, session: &str, max: usize) -> Result<Vec<Entry>, String>;
    /// This run of the app's journal (`Hello::started`).
    fn run(&self) -> String;
    /// One answer to an ask of chat `chat`, through the core's one answer path (`ChatSessions::answer`, which is
    /// `core_answer`): decided once under approval-core's rules, then delivered.
    fn answer(&self, chat: u32, answer: &Answer) -> Result<Receipt, String>;
    /// Stops chat `chat`'s running turn, as the page's Stop does (`chat_input` with an interrupt).
    fn stop(&self, chat: u32) -> Result<(), String>;
    /// Stores a passkey's counter that moved on, in the phone's keychain record (`remote_keys::store_answer_count`).
    fn store_count(&self, device: &str, count: u32) -> Result<(), String>;
    fn nonce(&self) -> Option<[u8; 32]> {
        crate::remote_door::random32()
    }
    fn wall_ms(&self) -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }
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
                CoreChat { session: chat.session, id: chat.id, title, working: chat.working, open_asks: chat.open_asks }
            })
            .collect()
    }

    fn newest_at(&self, session: &str) -> Option<u64> {
        INSTALLED.get()?.journal.newest_at(session)
    }

    fn newest_seq(&self, session: &str) -> Option<u64> {
        INSTALLED.get()?.journal.newest_seq(session)
    }

    fn entries(&self, session: &str, max: usize) -> Result<Vec<Entry>, String> {
        let core = INSTALLED.get().ok_or_else(|| "no core".to_string())?;
        core.journal.read(session, None, max).map(|r| r.entries)
    }

    fn run(&self) -> String {
        INSTALLED.get().map(|c| c.journal.started().to_owned()).unwrap_or_default()
    }

    fn answer(&self, chat: u32, answer: &Answer) -> Result<Receipt, String> {
        INSTALLED.get().ok_or_else(|| "no core".to_string())?.chats.answer(chat, answer)
    }

    fn stop(&self, chat: u32) -> Result<(), String> {
        INSTALLED.get().ok_or_else(|| "no core".to_string())?.chats.input(chat, crate::agent_chat::Input::Interrupt)
    }

    fn store_count(&self, device: &str, count: u32) -> Result<(), String> {
        crate::remote_keys::store_answer_count(device, self.wall_ms(), count)
    }
}

/// The app's one set of reads, which every road hands its phones' chat requests to while no page is attached.
pub static READS: std::sync::LazyLock<Arc<Reads>> = std::sync::LazyLock::new(|| Reads::new(Arc::new(ShellCore)));

/// One request, taken whole before any thread is spent on it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Request {
    List,
    /// `open` or `catchup` of one chat, by its SESSIONS id; both are answered with the whole chat.
    Chat { name: &'static str, session: Option<String> },
    /// `allow`, `reply` or `stop` (item 222b).
    Act(Act),
}

impl Request {
    fn name(&self) -> &'static str {
        match self {
            Request::List => LIST,
            Request::Chat { name, .. } => name,
            Request::Act(act) => act.name(),
        }
    }
}

/// One channel: the device its handshake proved and the session open on its stream. Session ids are the shell's one
/// table's (`remote_channel::Sessions`), so no two roads share one.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub(crate) struct Channel {
    pub device: String,
    pub session: u64,
}

pub struct Reads {
    pub(crate) core: Arc<dyn Core>,
    running: Mutex<usize>,
    /// What each phone was shown of each ask: (device, SESSIONS id, request id) and the generation, the oldest first.
    shown: Mutex<VecDeque<((String, String, String), u64)>>,
    /// The chats pushed to phones as they change (`remote_live.rs`).
    pub(crate) live: Mutex<crate::remote_live::Live>,
    /// Numbers each read of a chat's journal, so a read that began earlier never moves a chat's projection back.
    pub(crate) tickets: AtomicU64,
    /// Whether a thread of its own pushes the changes; the tests push them by hand (`tick`).
    pub(crate) ticker: bool,
    /// Held while a chat's changes are numbered and sent, and while a view is sent and its watch begins to be sent changes, so
    /// a phone hears a chat's view and changes in the order they were numbered (`remote_live.rs`). Taken before `live`.
    pub(crate) sending: Mutex<()>,
}

/// Reads the name of a message a road opened, and whether it is a request this module answers: an object whose `t` is
/// `list`, `open`, `catchup`, `allow`, `reply` or `stop`. Anything else goes to the page, or waits for it, as before.
pub fn claim(message: &[u8]) -> Option<Value> {
    // Cheap first: a message naming none of the six is never parsed here. A backslash can spell a name another way
    // (`\u006cist` decodes to `list`), so such a message is parsed too.
    let named = |word: &[u8]| message.windows(word.len()).any(|w| w == word);
    if !(message.contains(&b'\\') || named(b"list") || named(b"open") || named(b"catchup") || named(b"allow") || named(b"reply") || named(b"stop")) {
        return None;
    }
    let value: Value = serde_json::from_slice(message).ok()?;
    let name = value.get("t").and_then(Value::as_str)?;
    (matches!(name, LIST | OPEN | CATCHUP) || crate::remote_chat_acts::is_act(name)).then_some(value)
}

/// The refusal a phone reads, as serve.ts writes one.
pub(crate) fn refused(id: Option<u64>, name: &str, reason: &str) -> Value {
    json!({"t": "refused", "id": id, "request": name, "reason": reason})
}

pub(crate) fn bytes(value: &Value) -> Vec<u8> {
    serde_json::to_vec(value).unwrap_or_default()
}

/// The SESSIONS id a phone's chat id names, when it names one the core could record: `agent:` and a SESSIONS id.
pub(crate) fn session_of(chat: &str) -> Option<String> {
    let session = chat.strip_prefix(KEY_PREFIX)?;
    crate::session_core::journal::valid_session(session).then(|| session.to_owned())
}

/// A request's text field as serve.ts's `text` reads one: a string, not empty, of at most `CHAT_ID_MAX` UTF-16 units.
pub(crate) fn id_text<'a>(request: &'a Value, key: &str) -> Option<&'a str> {
    request.get(key).and_then(Value::as_str).filter(|c| !c.is_empty() && c.encode_utf16().count() <= CHAT_ID_MAX)
}

/// Reads a request whole: its id, its name and what its name takes. Fields past these are passed over, as the page's server
/// passes them over (a `catchup`'s `cursor` and `compact`, since the whole chat is always sent). A chat id that is not one the
/// core could record is read as no chat, which the answer refuses `no_chat` once the phone's level is known.
fn read(request: &Value) -> Result<(u64, Request), Value> {
    let name = match request.get("t").and_then(Value::as_str) {
        Some(LIST) => LIST,
        Some(OPEN) => OPEN,
        Some(CATCHUP) => CATCHUP,
        Some(act) if crate::remote_chat_acts::is_act(act) => {
            let name = crate::remote_chat_acts::name_of(act);
            let id = request.get("id").and_then(Value::as_u64).filter(|id| *id <= 9_007_199_254_740_991);
            let Some(id) = id else { return Err(refused(None, name, "malformed")) };
            return crate::remote_chat_acts::read(id, name, request).map(|act| (id, Request::Act(act)));
        }
        _ => return Err(json!({"t": "refused", "id": null, "request": null, "reason": "malformed"})),
    };
    let id = request.get("id").and_then(Value::as_u64).filter(|id| *id <= 9_007_199_254_740_991);
    let Some(id) = id else { return Err(refused(None, name, "malformed")) };
    if name == LIST {
        return Ok((id, Request::List));
    }
    Ok((id, Request::Chat { name, session: id_text(request, "chat").and_then(session_of) }))
}

/// Gives back a place when a request ends, however it ends.
struct Place<'a>(&'a Reads);

impl Drop for Place<'_> {
    fn drop(&mut self) {
        let mut running = self.0.running.lock_or_recover();
        *running = running.saturating_sub(1);
    }
}

/// An answer, and what sending it means: the asks of a chat view or a change the phone is shown, and whether the channel
/// now keeps that chat in front.
pub(crate) struct Said {
    pub message: Value,
    pub front: Option<String>,
    pub asks: Vec<(String, u64)>,
    /// The rows a list answer carried, so the channel is sent their changes once it has them (item 222c).
    pub listed: Option<crate::remote_rows::Listed>,
    /// The number of the watch a chat's view was answered under (`Reads::project`), which its send starts or lets go.
    pub watch: Option<u64>,
}

impl Said {
    pub(crate) fn plain(message: Value) -> Said {
        Said { message, front: None, asks: Vec::new(), listed: None, watch: None }
    }
}

impl Reads {
    pub fn new(core: Arc<dyn Core>) -> Arc<Reads> {
        Reads::made(core, true)
    }

    pub(crate) fn made(core: Arc<dyn Core>, ticker: bool) -> Arc<Reads> {
        Arc::new(Reads {
            core,
            running: Mutex::new(0),
            shown: Mutex::new(VecDeque::new()),
            live: Mutex::new(crate::remote_live::Live::default()),
            tickets: AtomicU64::new(1),
            ticker,
            sending: Mutex::new(()),
        })
    }

    /// Whether the reads are there to answer: the app made its core. A road asks before it claims a message.
    pub fn ready(&self) -> bool {
        self.core.ready()
    }

    /// Takes one request that arrived from `device` on its session `session`, while no page is attached. Called by the stream
    /// table under its own lock, so it never sends through `reply` itself: what can be answered at once (a malformed request,
    /// no place for another) is handed back for the table to send, and anything else runs on a thread of its own, which
    /// answers through `reply` once done.
    pub fn take(self: &Arc<Self>, device: &str, session: u64, request: &Value, reply: Arc<dyn Reply>) -> Option<Vec<u8>> {
        // A request refused here spends the challenge its passkey answer names, as one refused later does.
        let refuse_now = |refusal: Value| {
            crate::remote_chat_acts::spend_unchecked(self.core.as_ref(), device, request);
            Some(bytes(&refusal))
        };
        let (id, call) = match read(request) {
            Ok(read) => read,
            Err(refusal) => return refuse_now(refusal),
        };
        {
            let mut running = self.running.lock_or_recover();
            if *running >= READS_AT_ONCE {
                drop(running);
                return refuse_now(refused(Some(id), call.name(), "busy"));
            }
            *running += 1;
        }
        let reads = self.clone();
        let channel = Channel { device: device.to_owned(), session };
        let name = call.name();
        let raw = request.clone();
        let spawned = std::thread::Builder::new().name("remote-read".into()).spawn(move || {
            let _place = Place(&reads);
            let said = match &call {
                Request::Act(act) => {
                    let answer = reads.act(&channel.device, id, act, reply.as_ref());
                    if answer.get("t").and_then(Value::as_str) == Some("refused") {
                        crate::remote_chat_acts::spend_unchecked(reads.core.as_ref(), &channel.device, &raw);
                    }
                    Some(Said::plain(answer))
                }
                read => reads.answer(&channel, id, read, &reply),
            };
            // A session that closed meanwhile is sent nothing; `send` checks it again under the road's lock.
            let Some(said) = said else { return };
            if !reply.alive() {
                if let Some(order) = said.watch {
                    reads.unwatch(&channel, order);
                }
                return;
            }
            // A chat's view, and the changes held for it meanwhile, go out under `sending`, so no change of the chat reaches the
            // phone before the view it follows.
            let sending = said.watch.map(|_| reads.sending.lock_or_recover());
            // Recorded before the send, as the page's server records what it returns: the phone may press Allow the moment the
            // view lands.
            reads.shown_now(&channel.device, said.front.as_deref(), &said.asks);
            // A list or a view is the core's to send only while no page is attached, checked under the road's lock with the send:
            // a page that attached while it was read answers from then on, and a view read before would replace the page's
            // newer one on the phone. A refusal is sent either way.
            let core_view = said.watch.is_some() || said.listed.is_some();
            let message = bytes(&said.message);
            let sent = if core_view { reply.send_unpaged(&message) } else { reply.send(&message) };
            if let Some(order) = said.watch {
                reads.sent_view(&channel, order, sent);
            }
            drop(sending);
            // The rows' changes are sent from what the phone was sent, so the channel lists only once its list went: a row
            // that moves before then is compared with the rows the answer carried at the next tick. A refusal carries none.
            if let (true, Some(listed)) = (sent, said.listed) {
                reads.list_sent(&channel, listed, reply.clone());
            }
            // Not sent while the session is still open: a page took the road over. The phone is told this request was not
            // taken, so it is not left waiting out its deadline, and what it holds stays as it is; its next request reaches the
            // page.
            if core_view && !sent && reply.alive() && reply.page_attached() {
                let _ = reply.send(&bytes(&refused(Some(id), name, "not_taken")));
            }
        });
        if spawned.is_err() {
            drop(Place(self));
            return refuse_now(refused(Some(id), name, "busy"));
        }
        None
    }

    /// Whether `device` may still have `name` (in `form`) done: the switch on, the session still the stream's, and the phone's
    /// record covering it. Read before the work and again after it, since any of the three can change meanwhile. On success,
    /// the passkey the request needs.
    pub(crate) fn may(&self, device: &str, name: &str, form: Form, reply: &dyn Reply) -> Result<Passkey, &'static str> {
        if !self.core.switch_on() {
            return Err("not_offered");
        }
        if !reply.alive() {
            return Err("unknown_device");
        }
        let mut gate = self.core.gate().lock_or_recover();
        gate.get_or_insert_with(Gate::new).admit(device, name, form)
    }

    /// `may` for a read, which never asks a passkey: a read the table ever asks one of is not this module's to answer.
    fn may_read(&self, device: &str, name: &str, reply: &dyn Reply) -> Result<(), &'static str> {
        match self.may(device, name, Form::Full, reply)? {
            Passkey::None => Ok(()),
            Passkey::Session | Passkey::Each => Err("passkey_required"),
        }
    }

    /// The answer to one read, or none for a session that closed meanwhile.
    fn answer(&self, channel: &Channel, id: u64, read: &Request, reply: &Arc<dyn Reply>) -> Option<Said> {
        let name = read.name();
        let device = channel.device.as_str();
        let refuse = |reason: &'static str| (reason != "unknown_device" || reply.alive()).then(|| Said::plain(refused(Some(id), name, reason)));
        if let Err(reason) = self.may_read(device, name, reply.as_ref()) {
            return refuse(reason);
        }
        let answer = match read {
            Request::List => {
                let listed = self.listed();
                let chats: Vec<Value> = listed.rows.iter().map(crate::remote_rows::Row::json).collect();
                Ok(Said { listed: Some(listed), ..Said::plain(json!({"t": "chats", "id": id, "chats": chats, "partial": true})) })
            }
            Request::Chat { session, .. } => self.chat(id, session.as_deref(), channel, reply.clone()),
            Request::Act(_) => Err("unknown_request"),
        };
        // Checked again after the read, right before the answer goes: the switch may have gone off, the phone been unpaired or
        // narrowed, or its session closed while the journal was read. A view refused here lets go of the watch it was
        // answered under.
        if let Err(reason) = self.may_read(device, name, reply.as_ref()) {
            if let Some(order) = answer.as_ref().ok().and_then(|said| said.watch) {
                self.unwatch(channel, order);
            }
            return refuse(reason);
        }
        Some(answer.unwrap_or_else(|reason| Said::plain(refused(Some(id), name, reason))))
    }

    /// The chats as a phone's list shows them: each recorded chat that has said anything, the newest first, at most
    /// `CHATS_MAX`. Each row's changes are pushed from these too (`remote_rows.rs`), so a phone is sent nothing the list
    /// would not show it.
    pub(crate) fn row_list(&self) -> Vec<crate::remote_rows::Row> {
        let mut rows: Vec<crate::remote_rows::Row> = self
            .core
            .chats()
            .into_iter()
            .filter_map(|chat| {
                let at = self.core.newest_at(&chat.session)?;
                Some(crate::remote_rows::Row { title: mask_secrets(&chat.title), state: state(&chat), at, session: chat.session })
            })
            .collect();
        rows.sort_by(|a, b| b.at.cmp(&a.at));
        rows.truncate(CHATS_MAX);
        rows
    }

    /// A recorded chat as it stands now, by its SESSIONS id.
    pub(crate) fn find(&self, session: &str) -> Option<CoreChat> {
        self.core.chats().into_iter().find(|c| c.session == session)
    }

    /// One chat's view as the core can tell it now, read from its journal, and the ticket of that read.
    pub(crate) fn view_of(&self, chat: &CoreChat) -> Result<(ChatView, u64), &'static str> {
        let ticket = self.tickets.fetch_add(1, Ordering::SeqCst);
        // A journal that could not be read is not a chat with nothing in it: the phone is told it was not taken, and keeps
        // what it shows.
        let entries = self.core.entries(&chat.session, VIEW_READ_MAX).map_err(|_| "not_taken")?;
        let title = mask_secrets(&chat.title);
        Ok((ChatView { title, state: state(chat), messages: fold(&entries), asks: asks(&entries, &chat.open_asks) }, ticket))
    }

    /// One chat's whole view and its cursor, or why not. The channel keeps the chat in front from here on, held until the view
    /// is sent (`sent_view`).
    fn chat(&self, id: u64, session: Option<&str>, channel: &Channel, reply: Arc<dyn Reply>) -> Result<Said, &'static str> {
        let session = session.ok_or("no_chat")?;
        let chat = self.find(session).ok_or("no_chat")?;
        // The key before the read, as a tick takes it: an entry kept during the read then still differs from the key at the
        // next tick, which reads it. Taken after, it could name an entry the view does not hold, and no tick would read it.
        let key = change_key(self.core.as_ref(), &chat);
        let (view, ticket) = self.view_of(&chat)?;
        // The view numbered under the chat's projection: what the phone holds from here on, and the changes pushed after it.
        let (view, cursor, order) = self.project(session, view, key, ticket, Some((channel, reply)));
        let mut shown = view.clone();
        let whole = |view: &ChatView| json!({"t": "chat", "id": id, "view": view.json(&format!("{KEY_PREFIX}{session}")), "cursor": cursor});
        let mut answer = whole(&shown);
        // The oldest messages go first, then the oldest asks, until the answer fits.
        while bytes(&answer).len() > ANSWER_BYTES_MAX && !(shown.messages.is_empty() && shown.asks.is_empty()) {
            if shown.messages.is_empty() {
                shown.asks.remove(0);
            } else {
                shown.messages.remove(0);
            }
            answer = whole(&shown);
        }
        Ok(Said { message: answer, front: Some(session.to_owned()), asks: shown.asks.iter().filter_map(ask_shown).collect(), listed: None, watch: order })
    }

    /// Notes that `device` was sent the asks `asks` of the chat `session` (each request id with the generation it was shown
    /// at), so an Allow, a No or an answer may be taken for exactly those.
    pub(crate) fn shown_now(&self, device: &str, session: Option<&str>, asks: &[(String, u64)]) {
        let Some(session) = session else { return };
        let mut shown = self.shown.lock_or_recover();
        for (rid, generation) in asks {
            let key = (device.to_owned(), session.to_owned(), rid.clone());
            shown.retain(|(k, _)| *k != key);
            shown.push_back((key, *generation));
            while shown.len() > SHOWN_MAX {
                shown.pop_front();
            }
        }
    }

    /// Whether `device` was shown the ask `rid` of `session` at `generation`, as the newest it holds.
    pub(crate) fn was_shown(&self, device: &str, session: &str, rid: &str, generation: u64) -> bool {
        self.shown.lock_or_recover().iter().any(|((d, s, r), g)| d == device && s == session && r == rid && *g == generation)
    }
}

/// What tells that a chat changed without reading its journal: its newest seq, its title, its turn and its open asks.
pub(crate) type ChangeKey = (Option<u64>, String, bool, Vec<(String, u64)>);

pub(crate) fn change_key(core: &dyn Core, chat: &CoreChat) -> ChangeKey {
    (core.newest_seq(&chat.session), chat.title.clone(), chat.working, chat.open_asks.clone())
}

/// One chat as a phone is shown it, before it is written as JSON.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ChatView {
    pub title: String,
    pub state: &'static str,
    pub messages: Vec<Value>,
    pub asks: Vec<Value>,
}

impl ChatView {
    pub(crate) fn json(&self, key: &str) -> Value {
        json!({"chat": key, "title": self.title, "state": self.state, "step": null, "messages": self.messages, "asks": self.asks})
    }
}

/// An ask view's request id and revision (its generation), as recorded when a phone is sent it.
pub(crate) fn ask_shown(ask: &Value) -> Option<(String, u64)> {
    Some((ask.get("id")?.as_str()?.to_owned(), ask.get("revision")?.as_u64()?))
}

pub(crate) fn seconds(ms: u64) -> f64 {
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

pub(crate) fn text<'a>(event: &'a Value, key: &str) -> Option<&'a str> {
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

/// The words that open a block of the app's own, which the chat hides and turns into a card: Helpers'
/// (`HELPER_FENCES`, jobs/helperBlocks.ts), reach's (`REACH_FENCES`, jobs/reachBlocks.ts) and share's (`SHARE_FENCES`,
/// jobs/shareBlocks.ts). A word added there is added here, or a phone reading the core shows that block raw.
const APP_BLOCK_WORDS: [&str; 6] = ["manut-helpers", "helpers", "manut-read", "manut-send", "manut-open", "manut-share"];

/// Whether an answer opens a block of the app's own: a line whose fence (three or more backticks or tildes) is followed by
/// one of `APP_BLOCK_WORDS` and then nothing, a space, or the block's JSON. Deliberately wider than the page's walk
/// (helperBlocks.ts `fencedBlocks`), which skips a fence inside a quote or inside another fence: an answer that only quotes
/// such a block as an example is left out too, which costs the phone one bubble the app still shows, where the narrower
/// walk could show a real block's JSON raw.
fn holds_app_block(said: &str) -> bool {
    said.lines().any(|line| {
        let line = line.trim_start_matches(|c: char| c.is_whitespace() || c == '>');
        let Some(mark) = line.chars().next().filter(|c| *c == '`' || *c == '~') else { return false };
        let rest = line.trim_start_matches(mark);
        if line.len() - rest.len() < 3 {
            return false;
        }
        let rest = rest.trim_start_matches([' ', '\t']);
        APP_BLOCK_WORDS.iter().any(|w| {
            rest.strip_prefix(w).is_some_and(|after| after.is_empty() || after.starts_with([' ', '\t', '\r', '{', '[', '`']))
        })
    })
}

/// The messages a session's entries (oldest first) come to, as a phone's view carries them, the newest `MESSAGES_MAX`.
fn fold(entries: &[Entry]) -> Vec<Value> {
    let refused = refused_sends(entries);
    let mut messages: Vec<Message> = Vec::new();
    let mut turn = 0u64;
    // A turn whose answers may hold blocks the app reads itself (helpers, reach, share; reducer.ts `onMessage`): its answers are
    // left out, since only the store knows which part of them shows. The page adds those marks to `turn.start` after the
    // core has journalled it (sessions.ts, `leads.before`), so a journal rarely holds them; an answer is therefore also
    // left out when its own text opens such a block (`holds_app_block`), whatever its turn's marks.
    let mut blocks = false;
    // The answers left out so far, by id and turn: a stream's later update stays out even if it no longer holds the block.
    let mut hidden: std::collections::HashSet<(&str, u64)> = std::collections::HashSet::new();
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
            Some("message") => {
                let (Some(id), Some(said)) = (text(ev, "id").filter(|i| !i.is_empty()), text(ev, "text")) else { continue };
                // An answer of a marked turn, or one that opens a block of the app's own, is kept as an empty bubble, which
                // the retain below leaves out, so a later update of the same id cannot bring an earlier part of it back.
                let hide = blocks || holds_app_block(said) || hidden.contains(&(id, turn));
                if hide {
                    hidden.insert((id, turn));
                }
                let said = if hide { "" } else { said };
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

/// The newest ask event of request id `rid` among a session's entries, when it is the one the core's record `generation`
/// was opened for (its `ask_gen`). An event of an earlier ask that reused the id, or one the core never stamped, is none: a
/// phone is never shown, and never answers, an ask other than the one the core holds open.
pub(crate) fn ask_event<'a>(entries: &'a [Entry], rid: &str, generation: u64) -> Option<&'a Entry> {
    let e = entries
        .iter()
        .rev()
        .find(|e| matches!(text(&e.event, "event"), Some("approval.request" | "clarify.request")) && text(&e.event, "request_id") == Some(rid))?;
    (e.event.get("ask_gen").and_then(Value::as_u64) == Some(generation)).then_some(e)
}

/// The asks of a session's entries the core still holds open, as a phone's view carries them, the newest `ASKS_MAX`. Each is
/// at revision its record's generation, which must fit the passkey binding's 32 bits; an ask past it is not shown.
fn asks(entries: &[Entry], open: &[(String, u64)]) -> Vec<Value> {
    let mut found: Vec<(&Entry, &str, u64)> = open
        .iter()
        .filter(|(_, g)| *g >= 1 && *g <= u64::from(u32::MAX))
        .filter_map(|(rid, g)| ask_event(entries, rid, *g).map(|e| (e, rid.as_str(), *g)))
        .collect();
    found.sort_by_key(|(e, _, _)| e.seq);
    let start = found.len().saturating_sub(ASKS_MAX);
    found[start..].iter().map(|(e, rid, g)| ask(rid, *g, e)).collect()
}

/// An approval's command and folder as a phone may be shown them, and whether it may be allowed from there (project.ts
/// `approvalView`). The journal masked them already, so what it holds is what runs only when masking changed nothing: one that
/// holds the mask's mark, or that masking would change again, is `keyed`, is not sent at all, and offers only No (item 121).
pub(crate) struct Approval {
    pub command: String,
    pub cwd: Option<String>,
    pub keyed: bool,
    pub long: bool,
    pub hidden: bool,
    pub offers: Vec<&'static str>,
}

pub(crate) fn approval(ev: &Value) -> Approval {
    let mark = mask_mark();
    let raw_command = text(ev, "command").unwrap_or_default();
    let raw_cwd = text(ev, "cwd").filter(|v| !v.is_empty());
    let changed = |t: &str| t.contains(mark) || mask_secrets(t) != t;
    let keyed = changed(raw_command) || raw_cwd.is_some_and(changed);
    let whole = if keyed { String::new() } else { reveal_hidden(raw_command) };
    let hidden = !keyed && whole != raw_command;
    let long = whole.encode_utf16().count() > PHONE_COMMAND_CHARS;
    let choices: Vec<&str> = ev.get("choices").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let offers = ["once", "deny"].into_iter().filter(|o| choices.contains(o) && !((long || keyed) && *o == "once")).collect();
    let command = start_utf16(&whole, PHONE_COMMAND_CHARS).to_owned();
    let cwd = if keyed { None } else { raw_cwd.map(reveal_hidden) };
    Approval { command, cwd, keyed, long, hidden, offers }
}

fn ask(rid: &str, generation: u64, e: &Entry) -> Value {
    let ev = &e.event;
    let from = ev.get("subagent").or_else(|| ev.get("shop")).and_then(|f| f.get("name")).and_then(Value::as_str);
    let mut view = Map::new();
    view.insert("id".into(), json!(rid));
    view.insert("revision".into(), json!(generation));
    view.insert("open".into(), json!(true));
    view.insert("ts".into(), json!(seconds(e.at)));
    if let Some(from) = from {
        view.insert("from".into(), json!(shown(from)));
    }
    if text(ev, "event") == Some("approval.request") {
        let a = approval(ev);
        view.insert("kind".into(), json!("approval"));
        view.insert("title".into(), json!(shown(text(ev, "title").unwrap_or_default())));
        view.insert("command".into(), json!(a.command));
        if a.long {
            view.insert("long".into(), json!(true));
        }
        if a.keyed {
            view.insert("keyed".into(), json!(true));
        }
        if a.hidden {
            view.insert("hidden".into(), json!(true));
        }
        if let Some(cwd) = a.cwd {
            view.insert("cwd".into(), json!(cwd));
        }
        if let Some(plan) = text(ev, "plan").filter(|v| !v.is_empty()) {
            view.insert("plan".into(), json!(shown(plan)));
        }
        view.insert("offers".into(), json!(a.offers));
    } else {
        view.insert("kind".into(), json!("question"));
        view.insert("question".into(), json!(shown(text(ev, "question").unwrap_or_default())));
        if let Some(choices) = strings(ev.get("choices")) {
            view.insert("choices".into(), json!(choices));
        }
        if ev.get("multi").and_then(Value::as_bool) == Some(true) {
            view.insert("multi".into(), json!(true));
        }
        let questions: Vec<Value> = question_ids(ev)
            .into_iter()
            .zip(ev.get("questions").and_then(Value::as_array).into_iter().flatten().filter(|q| text(q, "qid").is_some()))
            .map(|(id, q)| {
                let mut one = json!({"id": id, "question": shown(text(q, "question").unwrap_or_default())});
                if let Some(choices) = strings(q.get("choices")) {
                    one["choices"] = json!(choices);
                }
                if q.get("multi_select").and_then(Value::as_bool) == Some(true) {
                    one["multi"] = json!(true);
                }
                one
            })
            .collect();
        if !questions.is_empty() {
            view.insert("questions".into(), json!(questions));
        }
    }
    Value::Object(view)
}

/// The ids of a question's several questions, in the order the ask lists them (an interview), or none for one question.
pub(crate) fn question_ids(ev: &Value) -> Vec<String> {
    ev.get("questions").and_then(Value::as_array).into_iter().flatten().filter_map(|q| text(q, "qid")).map(str::to_owned).collect()
}

#[cfg(test)]
pub(crate) mod tests;
