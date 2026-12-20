//! The journal (item 217, `docs/session-core-rust.md` section 2): every event of a session, kept by the app's process with
//! its sequence in that session and a cursor across sessions, so a page that loads, or the app started again, can draw the
//! whole chat rather than the resume snapshot's last 40 messages.
//!
//! - **On disk**, one file per session, `~/.manut/journal/<session>.jsonl`, made 0600: a marker line
//!   (`{"journal":1,"session":"s4","started":"..."}`) each time a process of the app first writes to it, then one entry per
//!   line. A file past [`SESSION_FILE`] is written again with its newest half, so a long session never fills the disk.
//! - **In memory**, the newest [`SESSION_MEMORY`] of each session and [`TOTAL_MEMORY`] in all, since the app's process is
//!   the one a person cannot reload (the study's risk "Memory on 8 GB Macs"). What memory let go is read from the file.
//! - **Masked** before it is kept anywhere, by item 205's masker ([`crate::mask::mask_secrets`]) on every string the event
//!   holds except its ids, so a key an agent printed is never written to the disk or sent to a page in the clear.
//! - **Read** two ways. A window subscribes after the cursor it has ([`Journal::subscribe`], `core_subscribe`): what this
//!   process journalled after it, then everything live. The cursor counts within one run of the app (`started` says which),
//!   so after a restart a page reads each session it shows from its file instead ([`Journal::read`], `journal_read`), newest
//!   first and in pages, which is what the page folds into its timeline today.
//!
//! The types a page receives ([`Entry`], [`Delivered`], [`Hello`], [`Subscribed`], [`Read`]) are written here once and their
//! TypeScript is generated from them (`src/sessions/journalProtocol.gen.ts`, by the test `the_page_types_are_current`).
//!
//! A replay of a lane the terminal helper keeps (a reconnect's, a reloaded page's or a restarted app's) is kept only past the newest
//! ordinal (`daemon_event`) the journal holds of the lane, so each of the lane's events is kept once, and what it did while no page
//! held it is kept too (item 221k); a replay of anything else is not kept. Each session's log holds the newest ordinal of its
//! [`LANE_MARKS`] most recently kept lanes, read from its file at the session's first append of a run.
//!
//! Streamed `delta` events are not journalled: each is a piece of an answer the `message` event after it repeats whole, so
//! keeping them would only multiply the file, and a piece masked alone could hold half of a key the whole message masks. A running
//! turn's words are kept beside the journal instead, in memory, masked and bounded, for a lane's own window (item 221j,
//! `agent_chat/stream.rs`).

use crate::mask::mask_secrets;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read as _, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The version of the file and of the protocol. A file holding a newer version's marker is read only up to it: what a newer
/// app wrote, this one does not guess at.
pub const VERSION: u32 = 1;
/// The newest part of each session kept in memory, counted as the entries' JSON.
pub const SESSION_MEMORY: usize = 2 * 1024 * 1024;
/// All sessions' entries in memory together. Past it the oldest entry of any session goes first.
pub const TOTAL_MEMORY: usize = 24 * 1024 * 1024;
/// A session's file past this size is written again with its newest half (`more` then says older entries are gone).
pub const SESSION_FILE: u64 = 32 * 1024 * 1024;
/// The most one [`Journal::read`] returns, counted as the entries' JSON, so one call never carries a whole long session
/// across the bridge at once.
pub const READ_MAX: usize = 4 * 1024 * 1024;
/// The most subscriptions one window's page holds at once (item 221b). A page that subscribes again past it gets its newest and loses
/// its oldest, which nothing then sends to: a page re-subscribes only to start over, and two live channels would send it each entry
/// twice.
pub const WINDOW_SUBSCRIPTIONS: usize = 2;
/// The most entries one catch-up of a second window's one session sends (item 221b), so a window that opens on a long session does
/// not take a whole journal over the bridge at once. Past it the newest are sent and the session is reported missing, as when
/// memory and file do not reach back, and the window says it shows only the latest part.
pub const WINDOW_CATCH_UP: usize = 2_000;

/// One event of one session, as it is kept.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Entry {
    /// Its place among every session's entries in this run of the app (1, 2, ...); see [`Hello::started`].
    pub cursor: u64,
    /// The page's SESSIONS id (`s<digits>`).
    pub session: String,
    /// Its place in its session (1, 2, ...), across every run of the app.
    pub seq: u64,
    /// When it was kept, in milliseconds since 1970: the time a chat drawn again from the journal shows on each message.
    #[serde(default)]
    pub at: u64,
    /// The chat event, masked, as the chat's channel carries it (`{"event": "message", ...}`).
    #[cfg_attr(test, ts(type = "JournalEvent"))]
    pub event: Value,
}

/// What a subscription sends: an entry, and whether it is a catch-up (`replay`) or heard as it happened.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Delivered {
    pub cursor: u64,
    pub session: String,
    pub seq: u64,
    pub at: u64,
    #[cfg_attr(test, ts(type = "JournalEvent"))]
    pub event: Value,
    /// Sent because the window subscribed after an older cursor, not as it happened: the page rebuilds its state from it and
    /// runs nothing automatic, as for item 153h's replays.
    pub replay: bool,
}

/// `core_hello`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Hello {
    pub protocol: u32,
    /// Different for every run of the app's process: a page that remembers another `started` has cursors that mean nothing
    /// here, and reads its sessions from their files.
    pub started: String,
    /// The newest cursor given so far (0 before the first entry).
    pub cursor: u64,
    /// The page's token for [`Journal::subscribe`]: it changes each time the window starts loading a page, so only the page that
    /// asked for this greeting can subscribe with it.
    pub page: u64,
}

/// `core_subscribe`'s answer, once the catch-up has been sent.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Subscribed {
    pub subscription: u64,
    /// The cursor the catch-up started after: the one asked for, or 0 when it was another run's.
    pub from: u64,
    /// Sessions whose entries after `from` could not all be sent, since neither memory nor their file reaches back that far:
    /// the page says "Running without history" for them, as it does for a kept lane.
    pub missing: Vec<String>,
}

/// `journal_read`'s answer: a page of one session's entries, oldest first.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Read {
    pub entries: Vec<Entry>,
    /// Older entries exist, or did: read again with `before` set to the first entry's `seq`.
    pub more: bool,
}

/// A page's SESSIONS id, the same rule as `agent_chat::adopt::valid_session` (no path and no name can pass): it names a file.
pub fn valid_session(key: &str) -> bool {
    key.len() > 1 && key.len() <= 64 && key.starts_with('s') && key[1..].bytes().all(|b| b.is_ascii_digit())
}

/// The keys whose strings are ids and are kept as they are: masking one could turn two different ids into the same mask, and
/// the page matches an ask's answer, a message and a saved row by them.
fn is_id(key: &str) -> bool {
    matches!(key, "event" | "id" | "agent_session" | "daemon_event") || key.ends_with("_id")
}

fn masked(v: Value, key: &str) -> Value {
    match v {
        Value::String(t) if !is_id(key) => Value::String(mask_secrets(&t)),
        Value::Array(a) => Value::Array(a.into_iter().map(|x| masked(x, key)).collect()),
        Value::Object(m) => Value::Object(m.into_iter().map(|(k, x)| {
            let y = masked(x, &k);
            (k, y)
        }).collect::<Map<String, Value>>()),
        other => other,
    }
}

fn size_of(e: &Entry) -> usize {
    serde_json::to_vec(e).map(|b| b.len()).unwrap_or(0)
}

type Sink = Box<dyn FnMut(&Delivered) + Send>;

/// A window's subscription. Its number is only told to the page for now: the page's load ends it ([`Journal::drop_webview`]).
struct Sub {
    webview: String,
    send: Sink,
    /// The one session a second window's subscription carries (item 221b); none for main's, which hears every session.
    scope: Option<Scope>,
}

/// What a second window may hear: one session, for as long as `shows` says the window still shows it.
pub struct Scope {
    pub session: String,
    /// Read again before every live delivery (rule 4: a window that was given another target, closed or was revoked while its
    /// subscription waited hears nothing more). False ends the subscription. It reads the window registry, which never takes the
    /// journal's lock, so calling it under that lock cannot deadlock.
    pub shows: Box<dyn Fn() -> bool + Send>,
}

/// The most lane processes whose newest ordinal one session's log keeps (item 221k). Only a session's newest lane is ever replayed (a
/// Resume or a Restart closes the one before), so at one more the least recently kept one is let go, and an event of it offered again
/// would be journalled again.
pub const LANE_MARKS: usize = 8;
/// The longest lane process a `daemon_event` may name and still be read as a lane's (item 221k): the app's own are at most `lane-`, a
/// SESSIONS id of 64 bytes, a dash and sixteen digits. A longer one is no lane's, and its event is kept as any other event is.
pub const LANE_PROCESS_MAX: usize = 128;

/// The lane process and ordinal an event of a lane the terminal helper keeps carries (`daemon_event`, `<process>:<n>`, item 221k): the
/// process before the last colon and a whole number from 1 after it, as the page reads the app's own (`daemonOrdinal` in
/// `sessions/sessions.ts`), with the process at most [`LANE_PROCESS_MAX`] bytes. None for anything else, which is kept as any event is.
/// A chat's journal gate reads it the same way (`agent_chat/adopt.rs`).
pub(crate) fn lane_ordinal(event: &Value) -> Option<(&str, u64)> {
    let mark = event.get("daemon_event")?.as_str()?;
    let (process, n) = mark.rsplit_once(':')?;
    let n: u64 = n.parse().ok()?;
    (!process.is_empty() && process.len() <= LANE_PROCESS_MAX && n >= 1).then_some((process, n))
}

/// The newest ordinal this journal holds of each lane process of one session (item 221k), the most recently kept last, at most
/// [`LANE_MARKS`]. A lane's ordinals only grow, live and in every replay of it (`agent_chat/daemon.rs`), so a replayed event at or
/// below its lane's mark is one the journal holds already: what a page, or an earlier run, journalled as it happened.
#[derive(Default, Debug, Clone, PartialEq)]
struct LaneMarks(VecDeque<(String, u64)>);

impl LaneMarks {
    fn holds(&self, process: &str, n: u64) -> bool {
        self.0.iter().any(|(p, newest)| p == process && n <= *newest)
    }

    fn note(&mut self, process: &str, n: u64) {
        let newest = match self.0.iter().position(|(p, _)| p == process) {
            Some(at) => self.0.remove(at).map_or(n, |(_, m)| m.max(n)),
            None => n,
        };
        self.0.push_back((process.to_string(), newest));
        while self.0.len() > LANE_MARKS {
            self.0.pop_front();
        }
    }
}

/// One session's part of the journal in this run.
#[derive(Default)]
struct Log {
    seq: u64,
    /// The newest ordinal held of each of the session's lanes (item 221k), from its file at the first touch of this run, then as it appends.
    lanes: LaneMarks,
    mem: VecDeque<(Entry, usize)>,
    bytes: usize,
    /// The cursor and seq of the newest entry memory let go of (0: none).
    evicted: u64,
    evicted_seq: u64,
    /// The newest cursor of this run's entries of the session that its file does not hold (0: none): one a compaction dropped,
    /// one a write failed or a newer version's file refused, or one memory let go with no file at all. A catch-up after a
    /// cursor at or past it finds every entry it needs in the file or memory; one before it cannot, and says the session is
    /// missing history. Kept per session, since another session's cursors in between say nothing about this one's.
    lost: u64,
    /// The seq of that entry, so a catch-up whose first entry from the file follows it knows nothing between is missing.
    lost_seq: u64,
    /// The first seq this run gave (0: none yet), so a catch-up knows where this run's entries of the session begin.
    first_seq: u64,
    /// This run's marker is in the file.
    marked: bool,
    /// A write to the file failed, so it may end in half a line: the next write checks the line boundary again.
    torn: bool,
    /// The file holds a marker of a newer version. This build never writes to it, since its own reader stops at that marker and
    /// could not see the entries, and a compaction would copy only the readable prefix over the newer build's history.
    sealed: bool,
}

impl Log {
    /// Memory let go of `e`. With no file (`memory_only`) it is gone for good.
    fn let_go(&mut self, e: &Entry, memory_only: bool) {
        self.evicted = e.cursor;
        self.evicted_seq = e.seq;
        if memory_only {
            self.lose(e);
        }
    }

    /// `e` is not in the file and never will be.
    fn lose(&mut self, e: &Entry) {
        if e.cursor > self.lost {
            self.lost = e.cursor;
            self.lost_seq = e.seq;
        }
    }
}

struct State {
    cursor: u64,
    logs: HashMap<String, Log>,
    bytes: usize,
    subs: Vec<Sub>,
    /// Each window's page token ([`Hello::page`]), moved on by [`Journal::drop_webview`].
    pages: HashMap<String, u64>,
    next_sub: u64,
}

/// The journal of every session in this run of the app.
pub struct Journal {
    /// None keeps memory only (tests, and a computer with no home folder).
    dir: Option<PathBuf>,
    started: String,
    session_memory: usize,
    total_memory: usize,
    session_file: u64,
    inner: Mutex<State>,
}

/// A line of a journal file.
enum Line {
    Marker { version: u64, started: String },
    Entry(Entry),
}

fn parse_line(line: &str) -> Option<Line> {
    let v: Value = serde_json::from_str(line).ok()?;
    if let Some(version) = v.get("journal").and_then(Value::as_u64) {
        let started = v.get("started").and_then(Value::as_str).unwrap_or_default().to_string();
        return Some(Line::Marker { version, started });
    }
    serde_json::from_value(v).ok().map(Line::Entry)
}

impl Journal {
    /// The app's journal, in `dir` (made 0700 if it is not there).
    pub fn open(dir: PathBuf) -> Journal {
        Journal::with_bounds(Some(dir), SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE)
    }

    pub fn with_bounds(dir: Option<PathBuf>, session_memory: usize, total_memory: usize, session_file: u64) -> Journal {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        Journal {
            dir,
            started: format!("{now}-{}", std::process::id()),
            session_memory,
            total_memory,
            session_file,
            inner: Mutex::new(State { cursor: 0, logs: HashMap::new(), bytes: 0, subs: Vec::new(), pages: HashMap::new(), next_sub: 1 }),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn file(&self, session: &str) -> Option<PathBuf> {
        self.dir.as_ref().map(|d| d.join(format!("{session}.jsonl")))
    }

    /// This run of the app (`Hello::started`).
    pub fn started(&self) -> &str {
        &self.started
    }

    /// When session `session`'s newest entry was kept (milliseconds since 1970), for a phone's list (item 222): the newest entry
    /// memory holds, else when its file last changed, else none. Cheap, since a list asks it of every chat: no file is read.
    pub fn newest_at(&self, session: &str) -> Option<u64> {
        if !valid_session(session) {
            return None;
        }
        if let Some(at) = self.state().logs.get(session).and_then(|l| l.mem.back()).map(|(e, _)| e.at) {
            return Some(at);
        }
        let changed = fs::metadata(self.file(session)?).and_then(|m| m.modified()).ok()?;
        changed.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
    }

    /// The seq of session `session`'s newest entry kept in this run, or none when this run kept none of it (item 222b): how a
    /// phone's live updates tell, without reading a page of the journal, whether a chat said anything since they last looked.
    pub fn newest_seq(&self, session: &str) -> Option<u64> {
        self.state().logs.get(session).map(|l| l.seq)
    }

    /// The greeting for window `webview`'s page, with the token it subscribes with.
    pub fn hello(&self, webview: &str) -> Hello {
        let st = self.state();
        Hello { protocol: VERSION, started: self.started.clone(), cursor: st.cursor, page: Journal::page_of(&st, webview) }
    }

    /// Keep `event` of session `session`, and send it to every subscribed window. None for what is not kept: a session id that is
    /// none of the page's, something that is not an event, a streamed `delta`, or a replayed event (`replay`) this journal holds or
    /// cannot tell that it does not (item 221k).
    pub fn append(&self, session: &str, mut event: Value) -> Option<Entry> {
        if !valid_session(session) {
            return None;
        }
        let kind = event.get("event").and_then(Value::as_str)?;
        if kind == "delta" {
            return None;
        }
        // Item 221k: a replay of a lane the terminal helper keeps (a reconnect's, a reloaded page's or a restarted app's) is kept only
        // past the newest ordinal the journal holds of the lane, so what the lane did while no page held it is kept once and what was
        // journalled as it happened is not kept again. A replay of anything else is refused, as the journal holds it from the run
        // that lived it. Looked at before the masking, so a replay of a long history masks nothing it refuses, and again below,
        // under the lock that appends. What is kept of a replay is kept as the lane lived it, without the mark.
        let replayed = event.get("replay") == Some(&Value::Bool(true));
        let lane = lane_ordinal(&event).map(|(p, n)| (p.to_string(), n));
        if replayed {
            let (process, n) = lane.as_ref()?;
            let mut st = self.state();
            if self.log_in(&mut st, session).is_some_and(|log| log.lanes.holds(process, *n)) {
                return None;
            }
        }
        if let Some(fields) = event.as_object_mut() {
            fields.remove("replay");
        }
        let event = masked(event, "");
        let mut guard = self.state();
        let st: &mut State = &mut guard;
        let Some(log) = self.log_in(st, session) else {
            // a file that cannot be read now is not a new journal (`log_in`): the event is not kept and the next one tries the scan again
            eprintln!("Manut AI: the journal of {session} could not be read, so an event of it was not kept");
            return None;
        };
        if let Some((process, n)) = &lane {
            if replayed && log.lanes.holds(process, *n) {
                return None;
            }
            log.lanes.note(process, *n);
        }
        st.cursor += 1;
        let cursor = st.cursor;
        let log = st.logs.get_mut(session)?;
        log.seq += 1;
        if log.first_seq == 0 {
            log.first_seq = log.seq;
        }
        let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let entry = Entry { cursor, session: session.to_string(), seq: log.seq, at, event };
        self.write(session, log, &entry);
        let size = size_of(&entry);
        log.mem.push_back((entry.clone(), size));
        log.bytes += size;
        st.bytes += size;
        self.evict(st, session);
        let out = Delivered { cursor, session: entry.session.clone(), seq: entry.seq, at, event: entry.event.clone(), replay: false };
        st.subs.retain_mut(|sub| match &sub.scope {
            None => {
                (sub.send)(&out);
                true
            }
            // another session's entry is not this window's, and is never sent to it
            Some(scope) if scope.session != out.session => true,
            Some(scope) if !(scope.shows)() => false,
            Some(_) => {
                (sub.send)(&out);
                true
            }
        });
        Some(entry)
    }

    /// Let go of the oldest entries in memory: first of `session` past its own bound, then of any session past the bound of all.
    fn evict(&self, st: &mut State, session: &str) {
        let mut gone = 0;
        if let Some(log) = st.logs.get_mut(session) {
            while log.bytes > self.session_memory {
                let Some((e, n)) = log.mem.pop_front() else { break };
                log.bytes -= n;
                log.let_go(&e, self.dir.is_none());
                gone += n;
            }
        }
        st.bytes -= gone;
        while st.bytes > self.total_memory {
            let oldest = st.logs.iter().filter_map(|(k, l)| l.mem.front().map(|(e, _)| (e.cursor, k.clone()))).min();
            let Some((_, key)) = oldest else { break };
            let Some(log) = st.logs.get_mut(&key) else { break };
            let Some((e, n)) = log.mem.pop_front() else { break };
            log.bytes -= n;
            log.let_go(&e, self.dir.is_none());
            st.bytes -= n;
        }
    }

    /// Append `entry` to its session's file. A file that cannot be written leaves the entry in memory only: the chat goes on,
    /// and a later read of the file has less of it.
    fn write(&self, session: &str, log: &mut Log, entry: &Entry) {
        let Some(path) = self.file(session) else { return };
        if log.sealed {
            log.lose(entry);
            return;
        }
        // One entry that alone is past the file's bound could never be shortened to fit: the compaction always keeps the newest
        // entry. It stays in memory (itself bounded) and is told as lost, so the file's bound holds and a catch-up says so.
        // An entry that fits the file but not the compaction's half is written and kept whole.
        let line = serde_json::to_string(entry).unwrap_or_default();
        if line.len() as u64 + 1 > self.session_file {
            log.lose(entry);
            eprintln!("Manut AI: an entry of the journal of {session} is bigger than the file's bound, so it was not written");
            return;
        }
        let result = (|| -> std::io::Result<u64> {
            if let Some(dir) = path.parent() {
                if !dir.exists() {
                    fs::create_dir_all(dir)?;
                    #[cfg(unix)]
                    fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
                }
            }
            let mut o = OpenOptions::new();
            o.create(true).append(true).read(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
            let mut f = o.open(&path)?;
            let mut text = String::new();
            // a line a crash or a failed write cut short gets its end, so the next line is a line of its own
            if (!log.marked || log.torn) && !ends_a_line(&mut f)? {
                text.push('\n');
            }
            if !log.marked {
                text.push_str(&json!({"journal": VERSION, "session": session, "started": self.started}).to_string());
                text.push('\n');
            }
            text.push_str(&line);
            text.push('\n');
            f.write_all(text.as_bytes())?;
            log.marked = true;
            log.torn = false;
            Ok(f.metadata()?.len())
        })();
        match result {
            Ok(len) if len > self.session_file => self.compact(session, &path, log),
            Ok(_) => {}
            Err(e) => {
                log.torn = true;
                log.lose(entry);
                eprintln!("Manut AI: the journal of {session} was not written: {e}");
            }
        }
    }

    /// Write a session's file again with its newest entries up to half its bound, each run's marker kept before its entries.
    fn compact(&self, session: &str, path: &Path, log: &mut Log) {
        // only a whole reading of a format this build knows may replace the file: a read that failed midway, or stopped at a newer
        // version's marker, would otherwise write back a prefix and delete the history after it
        let (lines, sealed, complete) = scan_lines(path);
        if sealed || !complete {
            eprintln!("Manut AI: the journal of {session} was not shortened: it could not be read whole");
            return;
        }
        let budget = (self.session_file / 2) as usize;
        let mut kept: Vec<(String, String)> = Vec::new();
        let mut used = 0;
        // the newest of this run's entries the new file leaves out, which a catch-up can no longer read ([`Log::lost`])
        let mut dropped: Option<Entry> = None;
        let mut rest = lines.into_iter().rev();
        for (started, entry) in rest.by_ref() {
            let text = serde_json::to_string(&entry).unwrap_or_default();
            // the newest entry is always kept, even one bigger than the budget: dropping it would leave an empty file
            if used + text.len() + 1 > budget && !kept.is_empty() {
                if started == self.started {
                    dropped = Some(entry);
                }
                break;
            }
            used += text.len() + 1;
            kept.push((started, text));
        }
        // read newest first, so the first of this run's entries left out is the newest of them
        let dropped = dropped.or_else(|| rest.find(|(started, _)| *started == self.started).map(|(_, e)| e));
        kept.reverse();
        let mut out = String::new();
        let mut segment: Option<&str> = None;
        for (started, text) in &kept {
            if segment != Some(started.as_str()) {
                out.push_str(&json!({"journal": VERSION, "session": session, "started": started}).to_string());
                out.push('\n');
                segment = Some(started.as_str());
            }
            out.push_str(text);
            out.push('\n');
        }
        let tmp = path.with_extension("jsonl.tmp");
        let result = (|| -> std::io::Result<()> {
            let mut o = OpenOptions::new();
            o.create(true).write(true).truncate(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
            o.open(&tmp)?.write_all(out.as_bytes())?;
            fs::rename(&tmp, path)
        })();
        match result {
            Ok(()) => {
                if let Some(e) = &dropped {
                    log.lose(e);
                }
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                eprintln!("Manut AI: the journal of {session} was not shortened: {e}");
            }
        }
    }

    /// The newest seq the file holds, whether it holds a marker of a newer version, and the newest ordinal it holds of each lane
    /// (item 221k). None when the file exists and could not be read whole.
    fn scan_disk(&self, session: &str) -> Option<(u64, bool, LaneMarks)> {
        let Some(p) = self.file(session) else { return Some((0, false, LaneMarks::default())) };
        let (last, lanes, sealed, complete) = scan_last(&p);
        // a marker of a newer version ends the reading on purpose: that file is sealed, not unreadable
        (complete || sealed).then_some((last, sealed, lanes))
    }

    /// Session `session`'s log in this run, made at its first touch from what its file holds. None while the file exists and cannot
    /// be read whole: caching zero would number the next entry 1 after the file's own 10, and a read would then skip the older ones.
    fn log_in<'a>(&self, st: &'a mut State, session: &str) -> Option<&'a mut Log> {
        if !st.logs.contains_key(session) {
            let (seq, sealed, lanes) = self.scan_disk(session)?;
            st.logs.insert(session.to_string(), Log { seq, sealed, lanes, ..Log::default() });
        }
        st.logs.get_mut(session)
    }

    /// Send every entry this run kept after cursor `after` to `send`, in cursor order, and give the sessions whose entries after
    /// it are no longer all kept.
    ///
    /// Each session is one feed: what memory let go of, read from this run's part of its file as a stream, then what memory
    /// holds. The feeds are merged by cursor holding one entry of each at a time, so a catch-up over many long sessions never
    /// holds their files in memory (CodeRabbit on #419). A session is whole when its file had every entry the catch-up needs
    /// ([`Log::lost`] is at or before `after`) and reading it gave them all, ending at the newest entry memory let go of.
    fn catch_up(&self, st: &State, after: u64, only: Option<&str>, send: &mut dyn FnMut(&Delivered)) -> Vec<String> {
        let Some(only) = only else { return self.merge(st, after, None, send) };
        // A window's one session: the newest `WINDOW_CATCH_UP` entries are held, oldest first, and sent once the merge is done, so
        // the window gets the latest part of a session too long to carry whole rather than its beginning.
        let mut held: VecDeque<Delivered> = VecDeque::new();
        let mut cut = false;
        let mut missing = self.merge(st, after, Some(only), &mut |d: &Delivered| {
            if held.len() == WINDOW_CATCH_UP {
                held.pop_front();
                cut = true;
            }
            held.push_back(d.clone());
        });
        for d in &held {
            send(d);
        }
        if cut && !missing.iter().any(|s| s == only) {
            missing.push(only.to_string());
        }
        missing
    }

    fn merge(&self, st: &State, after: u64, only: Option<&str>, send: &mut dyn FnMut(&Delivered)) -> Vec<String> {
        let mut feeds: Vec<Feed<'_>> = st
            .logs
            .iter()
            .filter(|(session, _)| only.is_none_or(|o| o == session.as_str()))
            .map(|(session, log)| Feed {
                session,
                log,
                // the file is read only when memory let go of something the catch-up needs
                disk: (log.evicted > after).then(|| self.file(session).map(|p| Tail::open(&p, &self.started, after, log.evicted_seq))).flatten(),
                mem: log.mem.iter(),
                after,
            })
            .collect();
        let mut heads: std::collections::BinaryHeap<std::cmp::Reverse<(u64, usize)>> = std::collections::BinaryHeap::new();
        let mut next: Vec<Option<Entry>> = Vec::with_capacity(feeds.len());
        for (i, feed) in feeds.iter_mut().enumerate() {
            let e = feed.next();
            if let Some(e) = &e {
                heads.push(std::cmp::Reverse((e.cursor, i)));
            }
            next.push(e);
        }
        while let Some(std::cmp::Reverse((_, i))) = heads.pop() {
            let Some(e) = next[i].take() else { continue };
            send(&Delivered { cursor: e.cursor, session: e.session, seq: e.seq, at: e.at, event: e.event, replay: true });
            next[i] = feeds[i].next();
            if let Some(e) = &next[i] {
                heads.push(std::cmp::Reverse((e.cursor, i)));
            }
        }
        let mut missing: Vec<String> = feeds.iter().filter(|f| f.log.evicted > after && !f.whole()).map(|f| f.session.clone()).collect();
        missing.sort();
        missing
    }

    /// The token window `webview`'s page subscribes with ([`Hello::page`]): it changes each time the window starts loading a page.
    fn page_of(st: &State, webview: &str) -> u64 {
        st.pages.get(webview).copied().unwrap_or(0)
    }

    /// Window `webview`'s page subscribes after cursor `after` of run `started` (a cursor of another run counts as 0): every
    /// entry this run kept after it is sent at once, marked `replay`, then each new one as it is kept, until the window starts
    /// loading another page ([`Journal::drop_webview`]). The lock is held from the catch-up to the subscription, so no entry
    /// falls between them and none comes twice.
    ///
    /// `page` is the token the page had from [`Journal::hello`]. A request of a page the window has since left is refused under
    /// the lock `drop_webview` takes, so a subscription that waited on its way here never registers the channel of a page that
    /// is gone, which nothing would remove (CodeRabbit on #419).
    // main's page reaches this through `subscribe_scoped` with no scope; the tests keep the shorter name
    #[cfg(test)]
    pub fn subscribe<F>(&self, webview: &str, page: u64, after: u64, started: Option<&str>, send: F) -> Result<Subscribed, String>
    where
        F: FnMut(&Delivered) + Send + 'static,
    {
        self.subscribe_scoped(webview, page, after, started, None, send)
    }

    /// [`Journal::subscribe`] for a second window (item 221b): only session `scope.session` is caught up and sent, at most
    /// [`WINDOW_CATCH_UP`] entries of it at once, and nothing more once `scope.shows` says the window no longer shows it. `None`
    /// is main's subscription to every session. Either way a page holds at most [`WINDOW_SUBSCRIPTIONS`]: past it its oldest ends.
    pub fn subscribe_scoped<F>(&self, webview: &str, page: u64, after: u64, started: Option<&str>, scope: Option<Scope>, send: F) -> Result<Subscribed, String>
    where
        F: FnMut(&Delivered) + Send + 'static,
    {
        let from = if started.is_some_and(|s| s != self.started) { 0 } else { after };
        let mut send: Sink = Box::new(send);
        let mut st = self.state();
        if Journal::page_of(&st, webview) != page {
            return Err("the page that asked has gone".into());
        }
        // checked under the lock the deliveries take, so a window that stopped showing the session while this request waited
        // registers nothing
        if let Some(scope) = &scope {
            if !valid_session(&scope.session) || !(scope.shows)() {
                return Err("this window does not show that session".into());
            }
        }
        // The catch-up sends under the journal's lock, but main can revoke the window's registration while it runs, so a scoped window
        // is asked again before each replayed entry, as a live one is (CodeRabbit on #959): the first "no" ends the replay, sends
        // nothing more and registers nothing.
        let mut revoked = false;
        let missing = {
            let mut guarded = |d: &Delivered| {
                if revoked {
                    return;
                }
                if scope.as_ref().is_some_and(|s| !(s.shows)()) {
                    revoked = true;
                    return;
                }
                send(d);
            };
            self.catch_up(&st, from, scope.as_ref().map(|s| s.session.as_str()), &mut guarded)
        };
        if revoked {
            return Err("this window no longer shows that session".into());
        }
        let id = st.next_sub;
        st.next_sub += 1;
        let held = st.subs.iter().filter(|s| s.webview == webview).count();
        if held >= WINDOW_SUBSCRIPTIONS {
            let mut over = held + 1 - WINDOW_SUBSCRIPTIONS;
            // `subs` is in the order they were made, so the first of this page's are its oldest
            st.subs.retain(|s| {
                if over > 0 && s.webview == webview {
                    over -= 1;
                    return false;
                }
                true
            });
        }
        st.subs.push(Sub { webview: webview.to_string(), send, scope });
        Ok(Subscribed { subscription: id, from, missing })
    }

    /// Window `webview` began loading another page: nothing more goes to its subscriptions, since Tauri delivers a channel's
    /// message by running a callback the new page does not have, and still answers `Ok` (the study, "Why a channel and a cursor").
    /// The window's page token changes with it, so a subscription the old page asked for and that has not registered yet never
    /// will.
    pub fn drop_webview(&self, webview: &str) {
        let mut st = self.state();
        st.subs.retain(|s| s.webview != webview);
        *st.pages.entry(webview.to_string()).or_insert(0) += 1;
    }

    /// One page of session `session`'s entries from its file, across every run, oldest first: the newest entries before seq
    /// `before` (all, when none), up to `max` bytes of their JSON (at least one entry). A file that exists and could not be read
    /// whole is an error, not an empty or shorter journal: the page would otherwise take what came before the failure for the
    /// newest page, or nothing for no history, and never try again (CodeRabbit on #419). A missing file is an empty journal, and a
    /// torn record is passed over.
    pub fn read(&self, session: &str, before: Option<u64>, max: usize) -> Result<Read, String> {
        if !valid_session(session) {
            return Ok(Read { entries: vec![], more: false });
        }
        let all: Vec<Entry> = match self.file(session) {
            Some(p) => {
                let (lines, _, complete) = scan_lines(&p);
                if !complete {
                    return Err(format!("the journal of {session} could not be read"));
                }
                lines.into_iter().map(|(_, e)| e).collect()
            }
            None => self.state().logs.get(session).map(|l| l.mem.iter().map(|(e, _)| e.clone()).collect()).unwrap_or_default(),
        };
        let mut picked = Vec::new();
        let mut used = 0;
        for e in all.into_iter().rev().filter(|e| before.is_none_or(|b| e.seq < b)) {
            let mut e = e;
            let mut n = size_of(&e);
            if n > READ_MAX {
                // one entry above the bridge's hard limit (a long completed message) is sent as a marker that keeps its place in
                // the session, so the page's paging moves on and the response never carries more than the limit
                e.event = json!({"event": "truncated", "bytes": n});
                n = size_of(&e);
            }
            if !picked.is_empty() && used + n > max {
                break;
            }
            used += n;
            picked.push(e);
        }
        picked.reverse();
        let more = picked.first().is_some_and(|e| e.seq > 1);
        Ok(Read { entries: picked, more })
    }

    /// Forget every session the page no longer lists: its file goes, and its part of memory. Only files named as a SESSIONS id
    /// are touched, in the journal's own folder.
    pub fn prune(&self, keep: &[String]) -> Result<(), String> {
        let mut st = self.state();
        let gone: Vec<String> = st.logs.keys().filter(|k| !keep.contains(k)).cloned().collect();
        for k in gone {
            if let Some(log) = st.logs.remove(&k) {
                st.bytes -= log.bytes;
            }
        }
        let Some(dir) = &self.dir else { return Ok(()) };
        let list = match fs::read_dir(dir) {
            Ok(l) => l,
            // no folder, nothing kept on disk; any other error means files may remain, which the caller must be told
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(format!("the journal's folder could not be read: {e}")),
        };
        let mut failed = None;
        for item in list {
            let item = match item {
                Ok(i) => i,
                Err(e) => {
                    failed = Some(format!("the journal's folder could not be listed: {e}"));
                    continue;
                }
            };
            let name = item.file_name().to_string_lossy().into_owned();
            // a compaction's temporary copy left by a stop between its write and its rename holds the same history
            let Some(session) = name.strip_suffix(".jsonl.tmp").or_else(|| name.strip_suffix(".jsonl")) else { continue };
            if valid_session(session) && !keep.iter().any(|k| k == session) {
                // a file already gone is what was wanted; any other error is told, and a later prune tries the file again
                if let Err(e) = fs::remove_file(item.path()) {
                    if e.kind() != std::io::ErrorKind::NotFound {
                        failed = Some(format!("the journal of {session} was not removed: {e}"));
                    }
                }
            }
        }
        failed.map_or(Ok(()), Err)
    }
}

/// One session's part of a catch-up ([`Journal::catch_up`]): its file's entries, then its memory's.
struct Feed<'a> {
    session: &'a String,
    log: &'a Log,
    disk: Option<Tail>,
    mem: std::collections::vec_deque::Iter<'a, (Entry, usize)>,
    after: u64,
}

impl Feed<'_> {
    fn next(&mut self) -> Option<Entry> {
        if let Some(e) = self.disk.as_mut().and_then(Tail::next) {
            return Some(e);
        }
        let after = self.after;
        self.mem.by_ref().map(|(e, _)| e).find(|e| e.cursor > after).cloned()
    }

    /// Every entry the catch-up needed from the file was there: none was lost after the cursor, the file was read without a
    /// failure, and what it gave runs without a gap from its first entry to the newest one memory let go of. The first one
    /// follows something accounted for: it is this run's first of the session, or the entry before it is in the file at or
    /// before the cursor, or that entry is the one known lost (at or before the cursor), or its cursor is the one right after
    /// the catch-up's: the cursor counts every session, so nothing of this one can lie between (item 218's review on #422). A
    /// file whose head was removed by something else is told by this, unless what is left starts right at the cursor.
    fn whole(&self) -> bool {
        let Some(t) = &self.disk else { return false };
        let log = self.log;
        let starts = t.first.is_some_and(|f| f == log.first_seq || t.before == Some(f - 1) || (log.lost > 0 && f == log.lost_seq + 1))
            || t.first_cursor == Some(self.after + 1);
        log.lost <= self.after && !t.failed && t.gapless && starts && t.last == Some(log.evicted_seq)
    }
}

/// This run's entries of one session file after cursor `after` and up to seq `upto`, read one line at a time.
struct Tail {
    lines: Option<std::io::Split<BufReader<File>>>,
    run: String,
    started: String,
    after: u64,
    upto: u64,
    /// The read failed (a missing file is no failure, only empty).
    failed: bool,
    /// The seq of the first and the last entry given, and whether each followed the one before it.
    first: Option<u64>,
    last: Option<u64>,
    gapless: bool,
    /// The cursor of the first entry given.
    first_cursor: Option<u64>,
    /// The seq of the last of this run's entries at or before the cursor, read before the first one given.
    before: Option<u64>,
}

impl Tail {
    fn open(path: &Path, run: &str, after: u64, upto: u64) -> Tail {
        let (lines, failed) = match File::open(path) {
            Ok(f) => (Some(BufReader::new(f).split(b'\n')), false),
            Err(e) => (None, e.kind() != std::io::ErrorKind::NotFound),
        };
        Tail { lines, run: run.to_string(), started: String::new(), after, upto, failed, first: None, last: None, gapless: true, first_cursor: None, before: None }
    }

    fn next(&mut self) -> Option<Entry> {
        loop {
            let raw = match self.lines.as_mut()?.next() {
                None => return self.done(),
                Some(Err(_)) => {
                    self.failed = true;
                    return self.done();
                }
                Some(Ok(raw)) => raw,
            };
            // a torn record is passed over as `scan_lines` does; a newer version's marker ends what this build reads
            let Ok(line) = String::from_utf8(raw) else { continue };
            match parse_line(&line) {
                Some(Line::Marker { version, .. }) if version > VERSION as u64 => return self.done(),
                Some(Line::Marker { started, .. }) => self.started = started,
                Some(Line::Entry(e)) if self.started == self.run => {
                    if e.seq > self.upto {
                        // the rest is in memory
                        return self.done();
                    }
                    if e.cursor > self.after {
                        self.gapless &= self.last.is_none_or(|l| l + 1 == e.seq);
                        self.first.get_or_insert(e.seq);
                        self.first_cursor.get_or_insert(e.cursor);
                        self.last = Some(e.seq);
                        return Some(e);
                    }
                    self.before = Some(e.seq);
                }
                _ => {}
            }
        }
    }

    fn done(&mut self) -> Option<Entry> {
        self.lines = None;
        None
    }
}

/// Whether the file is empty or its last byte ends a line.
fn ends_a_line(f: &mut File) -> std::io::Result<bool> {
    let len = f.metadata()?.len();
    if len == 0 {
        return Ok(true);
    }
    f.seek(SeekFrom::Start(len - 1))?;
    let mut b = [0u8; 1];
    f.read_exact(&mut b)?;
    Ok(b[0] == b'\n')
}

/// What [`scan_lines`] says of a file, with the entries counted and never kept: the newest seq, the newest ordinal of each lane the
/// terminal helper keeps (item 221k, at most [`LANE_MARKS`] of them), whether a newer version's marker ended the reading, and whether
/// the file was read whole. The first append of a restored session needs only these, and holds the journal's lock while it reads, so a
/// file near `SESSION_FILE` must not become a `Vec` of its parsed lines (CodeRabbit on #419).
fn scan_last(path: &Path) -> (u64, LaneMarks, bool, bool) {
    let mut lanes = LaneMarks::default();
    let f = match File::open(path) {
        Ok(f) => f,
        Err(e) => return (0, lanes, false, e.kind() == std::io::ErrorKind::NotFound),
    };
    let mut last = 0;
    for raw in BufReader::new(f).split(b'\n') {
        let Ok(raw) = raw else { return (last, lanes, false, false) };
        let Ok(line) = String::from_utf8(raw) else { continue };
        match parse_line(&line) {
            Some(Line::Marker { version, .. }) if version > VERSION as u64 => return (last, lanes, true, true),
            Some(Line::Entry(e)) => {
                last = e.seq;
                if let Some((process, n)) = lane_ordinal(&e.event) {
                    lanes.note(process, n);
                }
            }
            _ => {}
        }
    }
    (last, lanes, false, true)
}

/// Every entry of a file, each with the `started` of the run that wrote it, in the file's order. A line that does not parse (one
/// a crash cut short, even inside a multibyte character) is passed over; a marker of a newer version ends the reading. With them,
/// whether the reading stopped at a marker of a newer version, and whether the whole file was read (a missing
/// file is a whole, empty one; a read that failed is not, and what came before it is only a prefix).
fn scan_lines(path: &Path) -> (Vec<(String, Entry)>, bool, bool) {
    let f = match File::open(path) {
        Ok(f) => f,
        Err(e) => return (vec![], false, e.kind() == std::io::ErrorKind::NotFound),
    };
    let mut out = Vec::new();
    let mut started = String::new();
    // bytes, not `lines()`: a record cut inside a multibyte character is an error there, and the lines after it would be lost
    for raw in BufReader::new(f).split(b'\n') {
        let Ok(raw) = raw else { return (out, false, false) };
        let Ok(line) = String::from_utf8(raw) else { continue };
        match parse_line(&line) {
            Some(Line::Marker { version, .. }) if version > VERSION as u64 => return (out, true, true),
            Some(Line::Marker { started: s, .. }) => started = s,
            Some(Line::Entry(e)) => out.push((started.clone(), e)),
            None => {}
        }
    }
    (out, false, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-journal-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    fn msg(text: &str) -> Value {
        json!({"event": "message", "id": format!("m-{text}"), "text": text})
    }

    fn texts(entries: &[Entry]) -> Vec<String> {
        entries.iter().map(|e| e.event["text"].as_str().unwrap_or_default().to_string()).collect()
    }

    /// Item 222: a phone's list dates each chat by its newest entry, from memory, or after a restart from the file, never by
    /// reading it; a session with nothing, or a name that is no SESSIONS id, has no date.
    #[test]
    fn the_newest_entrys_time_is_from_memory_or_else_the_files_last_change() {
        let dir = temp("newest-at");
        let j = Journal::open(dir.join("journal"));
        assert_eq!(j.newest_at("s1"), None);
        j.append("s1", msg("a")).unwrap();
        let kept = j.append("s1", msg("b")).unwrap();
        assert_eq!(j.newest_at("s1"), Some(kept.at));
        assert_eq!(j.newest_at("s2"), None);
        assert_eq!(j.newest_at("../s1"), None);
        assert!(!j.started().is_empty());
        // The app starts again: memory holds nothing of s1, and its file's last change dates it.
        let again = Journal::open(dir.join("journal"));
        let at = again.newest_at("s1").expect("dated by the file");
        assert!(at + 60_000 >= kept.at && at <= kept.at + 60_000, "{at} is about {}", kept.at);
        let _ = fs::remove_dir_all(&dir);
    }

    /// Item 222b: a phone's live updates tell a chat that said something new by its newest seq, which moves with every kept
    /// entry and with no other; a session this run kept nothing of has none.
    #[test]
    fn the_newest_seq_moves_with_each_kept_entry() {
        let dir = temp("newest-seq");
        let j = Journal::open(dir.join("journal"));
        assert_eq!(j.newest_seq("s1"), None);
        j.append("s1", msg("a")).unwrap();
        assert_eq!(j.newest_seq("s1"), Some(1));
        let kept = j.append("s1", msg("b")).unwrap();
        assert_eq!(j.newest_seq("s1"), Some(kept.seq));
        assert_eq!(kept.seq, 2);
        // A piece of an answer is never kept, so it moves nothing.
        assert!(j.append("s1", json!({"event": "delta", "text": "x"})).is_none());
        assert_eq!(j.newest_seq("s1"), Some(2));
        assert_eq!(j.newest_seq("s2"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_streaming_scan_agrees_with_the_full_one() {
        let dir = temp("scan-last");
        let j = Journal::open(dir.join("journal"));
        for t in ["a", "b", "c"] {
            j.append("s1", msg(t)).unwrap();
        }
        let p = dir.join("journal").join("s1.jsonl");
        let (lines, sealed, complete) = scan_lines(&p);
        assert_eq!(scan_last(&p), (lines.last().map(|(_, e)| e.seq).unwrap(), LaneMarks::default(), sealed, complete));
        assert_eq!(scan_last(&dir.join("none.jsonl")), (0, LaneMarks::default(), false, true));
        let _ = fs::remove_dir_all(&dir);
    }

    /// The lane process the tests' kept lane events carry (item 221k), shaped as `agent_chat/daemon.rs` makes a lane's record id.
    const LANE: &str = "lane-s153-0123456789abcdef";

    /// An event of a kept lane with its ordinal, as `agent_chat/daemon.rs` stamps it live.
    fn lane_msg(process: &str, n: u64, text: &str) -> Value {
        json!({"event": "message", "id": format!("m-{text}"), "text": text, "daemon_event": format!("{process}:{n}")})
    }

    /// The same event in a replay of the lane.
    fn replayed(mut event: Value) -> Value {
        event["replay"] = json!(true);
        event
    }

    /// Item 221k: a kept lane's replay is kept only past the newest ordinal the journal holds of the lane. A reconnect's replay from
    /// the history's start, with the lane's live events arriving between its own, keeps only what the lane did while no page heard it,
    /// once each, in order and without the replay's mark; a refused event takes no place; and an event heard live is always kept.
    #[test]
    fn a_kept_lanes_replay_is_kept_once_by_its_ordinal_with_live_events_between() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        assert!(j.append("s1", lane_msg(LANE, 1, "a")).is_some());
        assert!(j.append("s1", lane_msg(LANE, 2, "b")).is_some());
        // the replay's 1, the live 3, the replay's 2, 3 and 4 (which the lane said while the connection was down), the live 5
        assert!(j.append("s1", replayed(lane_msg(LANE, 1, "a"))).is_none());
        assert!(j.append("s1", lane_msg(LANE, 3, "c")).is_some());
        assert!(j.append("s1", replayed(lane_msg(LANE, 2, "b"))).is_none());
        assert!(j.append("s1", replayed(lane_msg(LANE, 3, "c"))).is_none());
        let missed = j.append("s1", replayed(lane_msg(LANE, 4, "d"))).unwrap();
        assert!(missed.event.get("replay").is_none(), "kept as the lane lived it: {}", missed.event);
        let e = j.append("s1", lane_msg(LANE, 5, "e")).unwrap();
        assert_eq!((e.cursor, e.seq), (5, 5), "a refused event takes no place");
        assert!(j.append("s1", replayed(lane_msg(LANE, 4, "d"))).is_none(), "the missed one is kept once");
        assert_eq!(texts(&j.read("s1", None, READ_MAX).unwrap().entries), ["a", "b", "c", "d", "e"]);
        // the same ordinal in another session is that session's own
        assert!(j.append("s2", replayed(lane_msg(LANE, 1, "a"))).is_some());
        // an event heard live is the reader's one delivery of it, kept even at an ordinal the journal holds
        assert!(j.append("s1", lane_msg(LANE, 2, "again")).is_some());
        // an event with no ordinal is kept as any event is, each time it comes, and its replay never
        assert!(j.append("s1", msg("plain")).is_some());
        assert!(j.append("s1", msg("plain")).is_some());
        assert!(j.append("s1", replayed(msg("plain"))).is_none());
        // nor is the replay of one whose ordinal is no lane's
        let long = format!("{}:5", "p".repeat(LANE_PROCESS_MAX + 1));
        for odd in ["", ":3", "lane-x", "lane-x:0", "lane-x:-1", "lane-x:three", long.as_str()] {
            let e = json!({"event": "message", "id": "m-odd", "text": "odd", "daemon_event": odd});
            assert!(j.append("s1", e.clone()).is_some(), "{odd}");
            assert!(j.append("s1", replayed(e)).is_none(), "{odd} is no lane's");
        }
        // the longest process a lane may have is still read as one
        let longest = "p".repeat(LANE_PROCESS_MAX);
        assert!(j.append("s1", replayed(lane_msg(&longest, 1, "long"))).is_some());
        assert!(j.append("s1", replayed(lane_msg(&longest, 1, "long"))).is_none());
    }

    /// Item 221k: after the app starts again the journal knows from the file which of a kept lane's events it holds, so the replay of a
    /// restarted app's first attach keeps only what the lane did while the app was closed, numbered after the file's own.
    #[test]
    fn a_restarted_app_keeps_only_what_a_kept_lane_did_while_it_was_closed() {
        let dir = temp("lane-restart");
        let j = Journal::open(dir.join("journal"));
        j.append("s1", lane_msg(LANE, 1, "a")).unwrap();
        j.append("s1", lane_msg(LANE, 2, "b")).unwrap();
        drop(j);
        let again = Journal::open(dir.join("journal"));
        assert!(again.append("s1", replayed(lane_msg(LANE, 1, "a"))).is_none());
        assert!(again.append("s1", replayed(lane_msg(LANE, 2, "b"))).is_none());
        let c = again.append("s1", replayed(lane_msg(LANE, 3, "c"))).unwrap();
        assert_eq!(c.seq, 3);
        assert_eq!(texts(&again.read("s1", None, READ_MAX).unwrap().entries), ["a", "b", "c"]);
        // a lane the file never held is new
        assert!(again.append("s1", replayed(lane_msg("lane-s153-fedcba9876543210", 1, "x"))).is_some());
        let _ = fs::remove_dir_all(&dir);
    }

    /// Item 221k: a session's log keeps the marks of at most `LANE_MARKS` lane processes. At one more the least recently kept is let go
    /// and its replay is kept again, while the others are still held, both in this run and as a restarted app reads them from the file.
    #[test]
    fn a_sessions_log_keeps_the_marks_of_its_newest_lanes_up_to_the_limit() {
        let dir = temp("lane-marks");
        let j = Journal::open(dir.join("journal"));
        let process = |i: usize| format!("lane-s1-{i:016x}");
        for i in 0..=LANE_MARKS {
            j.append("s1", lane_msg(&process(i), 1, "first")).unwrap();
        }
        for i in 1..=LANE_MARKS {
            assert!(j.append("s1", replayed(lane_msg(&process(i), 1, "again"))).is_none(), "lane {i} is held");
        }
        assert!(j.append("s1", replayed(lane_msg(&process(0), 1, "again"))).is_some(), "the least recently kept lane was let go");
        drop(j);
        // the file holds lanes 0 to LANE_MARKS and then 0 again, so 1 is now the least recently kept
        let again = Journal::open(dir.join("journal"));
        for i in (2..=LANE_MARKS).chain([0]) {
            assert!(again.append("s1", replayed(lane_msg(&process(i), 1, "again"))).is_none(), "lane {i} is held, read from the file");
        }
        assert!(again.append("s1", replayed(lane_msg(&process(1), 1, "again"))).is_some(), "the file's least recently kept lane was let go");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_entry_above_the_read_limit_is_sent_as_a_marker_and_paging_moves_on() {
        let dir = temp("oversized");
        let j = Journal::open(dir.join("journal"));
        j.append("s1", msg("small")).unwrap();
        let big = j.append("s1", msg(&"x".repeat(READ_MAX + 1))).unwrap();
        j.append("s1", msg("last")).unwrap();
        let r = j.read("s1", None, READ_MAX).unwrap();
        assert_eq!(r.entries.len(), 3, "the oversized entry keeps its place");
        assert_eq!(r.entries[1].seq, big.seq);
        assert_eq!(r.entries[1].event["event"], "truncated");
        assert!(r.entries.iter().map(size_of).sum::<usize>() <= READ_MAX, "the response stays within the limit");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn each_event_gets_its_place_in_its_session_and_a_cursor_across_sessions_in_a_private_file() {
        let dir = temp("places");
        let j = Journal::open(dir.join("journal"));
        let a = j.append("s1", msg("one")).unwrap();
        let b = j.append("s2", msg("two")).unwrap();
        let c = j.append("s1", msg("three")).unwrap();
        assert_eq!((a.cursor, a.seq), (1, 1));
        assert_eq!((b.cursor, b.seq), (2, 1));
        assert_eq!((c.cursor, c.seq), (3, 2));
        assert_eq!(j.hello("main").cursor, 3);
        assert_eq!(j.hello("main").protocol, VERSION);
        let path = dir.join("journal/s1.jsonl");
        let text = fs::read_to_string(&path).unwrap();
        let first: Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
        assert_eq!(first["journal"], VERSION);
        assert_eq!(first["session"], "s1");
        assert_eq!(text.lines().count(), 3, "a marker and two entries");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(fs::metadata(dir.join("journal")).unwrap().permissions().mode() & 0o777, 0o700);
        }
        assert_eq!(texts(&j.read("s1", None, READ_MAX).unwrap().entries), ["one", "three"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_key_is_masked_before_it_is_kept_or_sent_and_ids_stay_as_they_are() {
        let dir = temp("mask");
        let j = Journal::open(dir.clone());
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        j.subscribe("main", 0, 0, None, move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        let key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ";
        let e = j.append("s1", json!({"event": "tool.end", "id": "toolu_01ABCDEFGHIJKLMNOPQRSTUV", "request_id": "ghp_notreallyatokenbutlongenough0123456789", "output": [format!("export ANTHROPIC_API_KEY={key}")]})).unwrap();
        let out = e.event["output"][0].as_str().unwrap();
        assert!(!out.contains(key), "{out}");
        assert!(out.contains(crate::mask::mask_mark()), "{out}");
        assert_eq!(e.event["id"], "toolu_01ABCDEFGHIJKLMNOPQRSTUV");
        assert_eq!(e.event["request_id"], "ghp_notreallyatokenbutlongenough0123456789", "an id is never masked");
        assert!(!fs::read_to_string(dir.join("s1.jsonl")).unwrap().contains(key));
        assert_eq!(seen.lock().unwrap()[0].event, e.event, "the window gets it masked too");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deltas_other_sessions_names_and_non_events_are_not_kept() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        assert!(j.append("s1", json!({"event": "delta", "text": "par"})).is_none());
        assert!(j.append("../etc", msg("x")).is_none());
        assert!(j.append("agent:s1", msg("x")).is_none());
        assert!(j.append("s1", json!({"text": "no kind"})).is_none());
        assert_eq!(j.hello("main").cursor, 0);
        // with no folder the journal still keeps memory, and reads from it
        j.append("s1", msg("kept"));
        assert_eq!(texts(&j.read("s1", None, READ_MAX).unwrap().entries), ["kept"]);
        assert!(j.read("../etc", None, READ_MAX).unwrap().entries.is_empty());
    }

    #[test]
    fn a_session_goes_on_numbering_after_the_app_starts_again_and_reads_whole_across_runs() {
        let dir = temp("restart");
        let first = Journal::open(dir.clone());
        first.append("s3", msg("before"));
        first.append("s3", msg("still before"));
        drop(first);
        let again = Journal::open(dir.clone());
        assert_ne!(again.hello("main").started, "", "each run has its own");
        let e = again.append("s3", msg("after")).unwrap();
        assert_eq!(e.seq, 3, "the session's numbering goes on");
        assert_eq!(e.cursor, 1, "the cursor is this run's");
        let r = again.read("s3", None, READ_MAX).unwrap();
        assert_eq!(texts(&r.entries), ["before", "still before", "after"]);
        assert!(!r.more);
        // a window of this run subscribing from 0 hears only this run's entries: the earlier ones are read from the file
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = again.subscribe("main", 0, 0, None, move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        assert!(sub.missing.is_empty());
        assert_eq!(seen.lock().unwrap().iter().map(|d| d.seq).collect::<Vec<_>>(), [3]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_window_catches_up_after_its_cursor_then_hears_each_entry_once_until_its_page_loads_again() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        j.append("s1", msg("a"));
        j.append("s2", msg("b"));
        j.append("s1", msg("c"));
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = j.subscribe("main", 0, 1, Some(&j.hello("main").started), move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        assert_eq!(sub.from, 1);
        j.append("s2", msg("d"));
        let got = seen.lock().unwrap().clone();
        assert_eq!(got.iter().map(|d| (d.cursor, d.replay)).collect::<Vec<_>>(), [(2, true), (3, true), (4, false)]);
        // a page that loads again lets go of its subscriptions; another window's stay
        let other: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let o2 = other.clone();
        j.subscribe("secondary", 0, 4, None, move |d| o2.lock().unwrap().push(d.clone())).unwrap();
        j.drop_webview("main");
        j.append("s1", msg("e"));
        assert_eq!(seen.lock().unwrap().len(), 3);
        assert_eq!(other.lock().unwrap().len(), 1);
        // a cursor of another run means nothing here: the catch-up starts at 0
        let fresh: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let f2 = fresh.clone();
        let sub = j.subscribe("main", j.hello("main").page, 4, Some("another-run"), move |d| f2.lock().unwrap().push(d.clone())).unwrap();
        assert_eq!(sub.from, 0);
        assert_eq!(fresh.lock().unwrap().len(), 5);
    }

    #[test]
    fn memory_is_bounded_and_a_catch_up_reads_what_memory_let_go_from_the_file() {
        let dir = temp("bound");
        let j = Journal::with_bounds(Some(dir.clone()), 600, 1_000, SESSION_FILE);
        for i in 0..40 {
            j.append(if i % 2 == 0 { "s1" } else { "s2" }, msg(&format!("line {i}")));
        }
        {
            let st = j.state();
            assert!(st.bytes <= 1_000, "{}", st.bytes);
            assert!(st.logs.values().all(|l| l.bytes <= 600));
            assert!(st.logs.values().all(|l| l.evicted > 0), "both let some go");
        }
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = j.subscribe("main", 0, 5, None, move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        assert!(sub.missing.is_empty(), "{:?}", sub.missing);
        let cursors: Vec<u64> = seen.lock().unwrap().iter().map(|d| d.cursor).collect();
        assert_eq!(cursors, (6..=40).collect::<Vec<u64>>(), "every entry after the cursor, once, in order");
        let _ = fs::remove_dir_all(&dir);
    }

    /// CodeRabbit on #419: an entry bigger than the file's whole bound is not written, so the file never passes its bound; one
    /// that fits the file whole is kept whole.
    #[test]
    fn an_entry_bigger_than_the_files_bound_is_not_written() {
        let dir = temp("huge-entry");
        let j = Journal::with_bounds(Some(dir.clone()), 100_000, 100_000, 1_000);
        j.append("s6", msg("small"));
        j.append("s6", msg(&"x".repeat(5_000)));
        assert!(fs::metadata(dir.join("s6.jsonl")).unwrap().len() <= 1_000);
        assert_eq!(j.state().logs["s6"].lost, 2, "the big entry is told as lost");
        // one past the compaction's half but inside the bound stays whole in the file
        let k = Journal::with_bounds(Some(dir.clone()), 100_000, 100_000, 1_000);
        k.append("s7", msg(&"y".repeat(320)));
        let r = k.read("s7", None, READ_MAX).unwrap();
        assert_eq!(r.entries.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_catch_up_the_file_no_longer_reaches_says_the_session_is_missing_history() {
        let dir = temp("missing");
        // a file bound so small it keeps only its newest entries
        let j = Journal::with_bounds(Some(dir.clone()), 300, 10_000, 900);
        for i in 0..40 {
            j.append("s5", msg(&format!("line {i}")));
        }
        assert!(fs::metadata(dir.join("s5.jsonl")).unwrap().len() <= 900 + 200);
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = j.subscribe("main", 0, 0, None, move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        assert_eq!(sub.missing, ["s5"]);
        let got = seen.lock().unwrap().clone();
        assert!(!got.is_empty() && got.last().unwrap().cursor == 40, "what memory holds still comes");
        let r = j.read("s5", None, READ_MAX).unwrap();
        assert!(r.more, "older entries are gone");
        assert_eq!(r.entries.last().unwrap().seq, 40);
        assert!(r.entries.windows(2).all(|w| w[0].seq + 1 == w[1].seq));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_long_session_is_read_in_pages_from_the_newest() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        for i in 1..=10 {
            j.append("s1", msg(&format!("{i}")));
        }
        let one = size_of(&j.read("s1", None, 1).unwrap().entries[0]);
        let page = j.read("s1", None, one * 3).unwrap();
        assert_eq!(texts(&page.entries), ["8", "9", "10"]);
        assert!(page.more);
        let older = j.read("s1", Some(page.entries[0].seq), one * 100).unwrap();
        assert_eq!(older.entries.len(), 7);
        assert!(!older.more, "the first entry is in it");
        assert_eq!(j.read("s1", None, 0).unwrap().entries.len(), 1, "at least one entry");
    }

    #[test]
    fn a_line_a_crash_cut_short_is_passed_over_and_a_newer_versions_lines_are_not_read() {
        let dir = temp("torn");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s2.jsonl");
        fs::write(&path, format!("{}\n{}\n{{\"cursor\":2,\"sess", json!({"journal": 1, "session": "s2", "started": "old"}), json!({"cursor": 1, "session": "s2", "seq": 1, "event": msg("kept")}))).unwrap();
        let j = Journal::open(dir.clone());
        let e = j.append("s2", msg("next")).unwrap();
        assert_eq!(e.seq, 2);
        assert_eq!(texts(&j.read("s2", None, READ_MAX).unwrap().entries), ["kept", "next"]);
        // a later app's version: this one reads up to its marker and no further
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "{}", json!({"journal": VERSION + 1, "session": "s2", "started": "new"})).unwrap();
        writeln!(f, "{}", json!({"cursor": 1, "session": "s2", "seq": 3, "event": msg("unknown")})).unwrap();
        assert_eq!(texts(&j.read("s2", None, READ_MAX).unwrap().entries), ["kept", "next"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_record_cut_inside_a_multibyte_character_does_not_hide_the_records_after_it() {
        let dir = temp("utf8");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s2.jsonl");
        let mut bytes = format!("{}\n", json!({"journal": 1, "session": "s2", "started": "old"})).into_bytes();
        bytes.extend_from_slice(b"{\"cursor\":1,\"session\":\"s2\",\"seq\":1,\"event\":{\"event\":\"message\",\"text\":\"");
        bytes.extend_from_slice(&"ก".as_bytes()[..2]);
        bytes.push(b'\n');
        bytes.extend_from_slice(format!("{}\n", json!({"cursor": 2, "session": "s2", "seq": 2, "event": msg("after the tear")})).as_bytes());
        fs::write(&path, bytes).unwrap();
        let j = Journal::open(dir.clone());
        assert_eq!(texts(&j.read("s2", None, READ_MAX).unwrap().entries), ["after the tear"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_of_a_newer_version_is_never_written_to_or_shortened() {
        let dir = temp("sealed");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s2.jsonl");
        let text = format!(
            "{}\n{}\n{}\n{}\n",
            json!({"journal": 1, "session": "s2", "started": "old"}),
            json!({"cursor": 1, "session": "s2", "seq": 1, "event": msg("kept")}),
            json!({"journal": VERSION + 1, "session": "s2", "started": "new"}),
            json!({"cursor": 1, "session": "s2", "seq": 2, "event": msg("newer")}),
        );
        fs::write(&path, &text).unwrap();
        // a file bound so small any append would compact it
        let j = Journal::with_bounds(Some(dir.clone()), SESSION_MEMORY, TOTAL_MEMORY, 10);
        for i in 0..5 {
            assert!(j.append("s2", msg(&format!("mine {i}"))).is_some(), "the chat goes on in memory");
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), text, "the newer build's history is untouched");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_entry_bigger_than_the_compaction_target_is_still_kept() {
        let dir = temp("big");
        let j = Journal::with_bounds(Some(dir.clone()), SESSION_MEMORY, TOTAL_MEMORY, 1_000);
        j.append("s1", msg("small"));
        // an entry's line is about twice its text here (the test's ids repeat it): 320 is past the compaction's half and inside the bound
        j.append("s1", msg(&"x".repeat(300)));
        j.append("s1", msg(&"y".repeat(320)));
        let r = j.read("s1", None, READ_MAX).unwrap();
        assert!(!r.entries.is_empty(), "compaction never leaves an empty file");
        assert!(r.entries.last().unwrap().event["text"].as_str().unwrap().starts_with('y'));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_write_that_failed_halfway_does_not_join_the_next_record_to_it() {
        let dir = temp("halfwrite");
        let j = Journal::open(dir.clone());
        j.append("s1", msg("one")).unwrap();
        // what a write that failed after some bytes leaves behind
        let mut f = OpenOptions::new().append(true).open(dir.join("s1.jsonl")).unwrap();
        f.write_all(b"{\"cursor\":9,\"sess").unwrap();
        j.state().logs.get_mut("s1").unwrap().torn = true;
        j.append("s1", msg("two")).unwrap();
        assert_eq!(texts(&j.read("s1", None, READ_MAX).unwrap().entries), ["one", "two"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_catch_up_starting_at_the_retained_suffix_is_whole_and_a_gap_still_sends_what_the_file_holds() {
        let dir = temp("suffix");
        let j = Journal::with_bounds(Some(dir.clone()), 300, 10_000, SESSION_FILE);
        for i in 0..20 {
            j.append("s1", msg(&format!("line {i}")));
        }
        // memory starts somewhere after 1; asking after the cursor just before the file's first entry reaches it
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = j.subscribe("main", 0, 0, None, move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        assert!(sub.missing.is_empty(), "{:?}", sub.missing);
        assert_eq!(seen.lock().unwrap().len(), 20);
        // with the file's head removed and a later cursor, the entries the file holds still come
        let text = fs::read_to_string(dir.join("s1.jsonl")).unwrap();
        let kept: Vec<&str> = text.lines().filter(|l| !l.contains("\"seq\":1,") && !l.contains("\"seq\":2,")).collect();
        fs::write(dir.join("s1.jsonl"), kept.join("\n") + "\n").unwrap();
        let seen2: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s3 = seen2.clone();
        let sub = j.subscribe("main", 0, 0, None, move |d| s3.lock().unwrap().push(d.clone())).unwrap();
        assert_eq!(sub.missing, ["s1"], "the head is gone");
        assert!(seen2.lock().unwrap().len() >= 18, "the rest still comes: {}", seen2.lock().unwrap().len());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_not_taken_for_a_new_journal() {
        let dir = temp("unreadable");
        let j = Journal::open(dir.clone());
        fs::create_dir_all(&dir).unwrap();
        // a directory where the file belongs: opening it works and reading it fails, as a file that went unreadable would
        fs::create_dir(dir.join("s1.jsonl")).unwrap();
        assert!(j.append("s1", msg("lost")).is_none(), "an event is not numbered from a file nobody could read");
        let (_, sealed, complete) = scan_lines(&dir.join("s1.jsonl"));
        assert!((sealed, complete) == (false, false), "a failed read is not a whole one, so compaction would not replace the file");
        assert!(j.read("s1", None, READ_MAX).is_err(), "an unreadable journal is an error, never an empty one");
        fs::remove_dir(dir.join("s1.jsonl")).unwrap();
        let text = (1..=3).map(|n| json!({"cursor": n, "session": "s1", "seq": n, "at": 0, "event": {"event": "message", "text": "x"}}).to_string()).collect::<Vec<_>>().join("\n");
        fs::write(dir.join("s1.jsonl"), text + "\n").unwrap();
        assert_eq!(j.append("s1", msg("next")).unwrap().seq, 4, "access is back: the numbering goes on from the file");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(unix)]
    fn a_file_that_cannot_be_removed_is_told_and_a_missing_one_is_not() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp("prune-err");
        let j = Journal::open(dir.clone());
        j.append("s1", msg("a"));
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o500)).unwrap();
        // probed while the folder is still read-only, so a runner the mode does not bind (root) is told apart from a prune that
        // wrongly answered Ok
        let bound = fs::File::create(dir.join("probe")).is_err();
        let denied = j.prune(&[]);
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        if !bound {
            // running as a user a directory's mode does not bind (root): nothing to assert about the failure
            let _ = fs::remove_dir_all(&dir);
            return;
        }
        assert!(denied.unwrap_err().contains("s1"));
        assert!(dir.join("s1.jsonl").exists(), "the file stays for a retry");
        assert!(j.prune(&[]).is_ok());
        assert!(!dir.join("s1.jsonl").exists());
        assert!(j.prune(&[]).is_ok(), "nothing left is not an error");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pruning_forgets_only_the_sessions_the_page_no_longer_lists() {
        let dir = temp("prune");
        let j = Journal::open(dir.clone());
        j.append("s1", msg("a"));
        j.append("s2", msg("b"));
        fs::write(dir.join("notes.txt"), "not the journal's").unwrap();
        fs::write(dir.join("other.jsonl"), "not a session's").unwrap();
        // what a compaction stopped between its write and its rename leaves: the same history, under the same rules
        fs::write(dir.join("s1.jsonl.tmp"), "s1's history").unwrap();
        fs::write(dir.join("s2.jsonl.tmp"), "s2's history").unwrap();
        fs::write(dir.join("other.jsonl.tmp"), "not a session's").unwrap();
        j.prune(&["s2".to_string()]).unwrap();
        assert!(!dir.join("s1.jsonl").exists());
        assert!(dir.join("s2.jsonl").exists());
        assert!(dir.join("notes.txt").exists() && dir.join("other.jsonl").exists());
        assert!(!dir.join("s1.jsonl.tmp").exists(), "a closed row's leftover copy goes too");
        assert!(dir.join("s2.jsonl.tmp").exists() && dir.join("other.jsonl.tmp").exists());
        assert!(j.read("s1", None, READ_MAX).unwrap().entries.is_empty());
        assert_eq!(j.state().logs.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    /// A journal whose session `s1` ("A") has its first entry dropped by a compaction and its memory down to its newest entry,
    /// with `s2` ("B") between, as CodeRabbit's case on #419 sets it out. `big` makes A's entry at `big` large enough that the
    /// next write compacts it out of the file and memory lets it go at once.
    fn lost_case(name: &str, order: &[(&str, usize)]) -> (Journal, PathBuf) {
        let dir = temp(name);
        let j = Journal::with_bounds(Some(dir.clone()), 400, 10_000, 1_250);
        for (session, size) in order {
            j.append(session, msg(&"x".repeat(*size)));
        }
        (j, dir)
    }

    fn catch_up_after(j: &Journal, after: u64) -> (Vec<u64>, Vec<String>) {
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = j.subscribe("main", j.hello("main").page, after, None, move |d| s2.lock().unwrap().push(d.clone())).unwrap();
        let cursors = seen.lock().unwrap().iter().map(|d| d.cursor).collect();
        (cursors, sub.missing)
    }

    #[test]
    fn an_entry_lost_before_the_cursor_does_not_make_the_session_missing() {
        // A1 (big, compacted away by A4's write), B2, B3, A4 (let go by memory when A5 came), A5
        let (j, dir) = lost_case("lost-before", &[("s1", 1_000), ("s2", 1), ("s2", 1), ("s1", 1), ("s1", 100)]);
        {
            let st = j.state();
            let a = &st.logs["s1"];
            assert_eq!((a.lost, a.evicted), (1, 4), "the case: A1 is gone from the file, A4 only in it");
        }
        let (cursors, missing) = catch_up_after(&j, 2);
        assert_eq!(cursors, [3, 4, 5], "every entry after the cursor, A4 from the file");
        assert!(missing.is_empty(), "A1 was before the cursor: {missing:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_entry_lost_after_the_cursor_makes_the_session_missing() {
        // A1, B2, A3 (big, compacted away and let go by memory), A4
        let (j, dir) = lost_case("lost-after", &[("s1", 1), ("s2", 1), ("s1", 1_000), ("s1", 1)]);
        assert_eq!(j.state().logs["s1"].lost, 3);
        let (cursors, missing) = catch_up_after(&j, 2);
        assert_eq!(cursors, [4], "what is kept still comes");
        assert_eq!(missing, ["s1"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_catch_up_over_many_sessions_merges_their_files_and_memory_in_cursor_order() {
        let dir = temp("merge");
        let j = Journal::with_bounds(Some(dir.clone()), 500, 1_200, SESSION_FILE);
        let sessions = ["s1", "s2", "s3", "s4"];
        for i in 0..80 {
            j.append(sessions[(i * 7 + i / 3) % 4], msg(&format!("line {i}")));
        }
        assert!(j.state().logs.values().all(|l| l.evicted > 0), "every session's head is only in its file");
        for after in [0, 13, 41, 79, 80] {
            let (cursors, missing) = catch_up_after(&j, after);
            assert_eq!(cursors, ((after + 1)..=80).collect::<Vec<u64>>(), "after {after}");
            assert!(missing.is_empty(), "after {after}: {missing:?}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_subscription_of_a_page_the_window_has_left_is_refused() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        let token = j.hello("main").page;
        // the page begins loading another before its subscription has run
        j.drop_webview("main");
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        assert!(j.subscribe("main", token, 0, None, move |d| s2.lock().unwrap().push(d.clone())).is_err());
        j.append("s1", msg("after"));
        assert!(seen.lock().unwrap().is_empty(), "the gone page's channel was never registered");
        // the new page's own greeting works, and another window's token is its own
        let s3 = seen.clone();
        assert!(j.subscribe("main", j.hello("main").page, 0, None, move |d| s3.lock().unwrap().push(d.clone())).is_ok());
        assert_eq!(seen.lock().unwrap().len(), 1, "it catches up");
        assert_eq!(j.hello("secondary").page, 0);
    }

    type Seen = Arc<Mutex<Vec<Delivered>>>;

    fn window_sub(j: &Journal, webview: &str, session: &str, after: u64, shows: Arc<std::sync::atomic::AtomicBool>) -> (Seen, Result<Subscribed, String>) {
        let seen: Seen = Arc::default();
        let s2 = seen.clone();
        let scope = Scope { session: session.into(), shows: Box::new(move || shows.load(std::sync::atomic::Ordering::SeqCst)) };
        let r = j.subscribe_scoped(webview, j.hello(webview).page, after, None, Some(scope), move |d| s2.lock().unwrap().push(d.clone()));
        (seen, r)
    }

    fn sessions_of(seen: &Seen) -> Vec<(String, u64, bool)> {
        seen.lock().unwrap().iter().map(|d| (d.session.clone(), d.cursor, d.replay)).collect()
    }

    #[test]
    fn a_second_windows_subscription_hears_only_the_session_it_shows() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        j.append("s1", msg("one"));
        j.append("s2", msg("other"));
        let shows = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let (seen, r) = window_sub(&j, "secondary", "s1", 0, shows);
        assert!(r.unwrap().missing.is_empty());
        j.append("s2", msg("other again"));
        j.append("s1", msg("two"));
        assert_eq!(sessions_of(&seen), [("s1".into(), 1, true), ("s1".into(), 4, false)], "s2's entries never reach it, caught up or live");
        // main's page reloads: its own subscriptions go, and the window's goes on hearing, once each
        j.drop_webview("main");
        j.append("s1", msg("during main's reload"));
        assert_eq!(sessions_of(&seen).last(), Some(&("s1".into(), 5, false)));
        assert_eq!(seen.lock().unwrap().len(), 3);
        // and the window's own reload ends it
        j.drop_webview("secondary");
        j.append("s1", msg("after the window's reload"));
        assert_eq!(seen.lock().unwrap().len(), 3);
    }

    /// CodeRabbit on #959: a registration revoked while the catch-up runs stops the replay at the next entry and registers nothing.
    #[test]
    fn a_window_revoked_during_its_catch_up_hears_no_more_of_it_and_registers_nothing() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        for words in ["one", "two", "three"] {
            j.append("s1", msg(words));
        }
        let seen: Seen = Arc::default();
        let s2 = seen.clone();
        // asked once at admission and once before each replayed entry: it answers yes twice, then no
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let a2 = asked.clone();
        let scope = Scope { session: "s1".into(), shows: Box::new(move || a2.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 2) };
        let r = j.subscribe_scoped("secondary", j.hello("secondary").page, 0, None, Some(scope), move |d| s2.lock().unwrap().push(d.clone()));
        assert!(r.is_err());
        assert_eq!(sessions_of(&seen), [("s1".into(), 1, true)], "only the entry sent before the revocation");
        assert!(j.state().subs.is_empty(), "nothing registered");
    }

    #[test]
    fn a_window_that_no_longer_shows_the_session_hears_nothing_more_and_cannot_subscribe() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        let shows = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let (seen, r) = window_sub(&j, "secondary", "s1", 0, shows.clone());
        r.unwrap();
        j.append("s1", msg("shown"));
        // the window was given back, closed or given another lane while the subscription stood
        shows.store(false, std::sync::atomic::Ordering::SeqCst);
        j.append("s1", msg("after"));
        assert_eq!(sessions_of(&seen), [("s1".into(), 1, false)]);
        assert!(j.state().subs.is_empty(), "the subscription ended at the first entry it could not send");
        // and one asked for after that is refused under the lock, with nothing sent
        let (late, r) = window_sub(&j, "secondary", "s1", 0, shows);
        assert!(r.is_err());
        assert!(late.lock().unwrap().is_empty());
        // a name that is not a session's is refused even while the window shows it
        let (_, r) = window_sub(&j, "secondary", "../s1", 0, Arc::new(std::sync::atomic::AtomicBool::new(true)));
        assert!(r.is_err());
    }

    #[test]
    fn a_window_catch_up_sends_at_most_its_limit_the_newest_and_says_the_session_is_cut() {
        let j = Journal::with_bounds(None, SESSION_MEMORY * 4, TOTAL_MEMORY, SESSION_FILE);
        for i in 0..WINDOW_CATCH_UP {
            j.append("s1", msg(&format!("{i}")));
        }
        let shows = Arc::new(std::sync::atomic::AtomicBool::new(true));
        // exactly the limit: everything, and nothing is missing
        let (seen, r) = window_sub(&j, "secondary", "s1", 0, shows.clone());
        assert!(r.unwrap().missing.is_empty());
        assert_eq!(seen.lock().unwrap().len(), WINDOW_CATCH_UP);
        // one past it: the newest `WINDOW_CATCH_UP`, oldest first, and the session is reported cut
        j.append("s1", msg("one past"));
        let (seen, r) = window_sub(&j, "other", "s1", 0, shows);
        assert_eq!(r.unwrap().missing, ["s1"]);
        let cursors: Vec<u64> = seen.lock().unwrap().iter().map(|d| d.cursor).collect();
        assert_eq!(cursors, (2..=(WINDOW_CATCH_UP as u64 + 1)).collect::<Vec<u64>>());
    }

    #[test]
    fn a_page_holds_at_most_its_limit_of_subscriptions_and_its_oldest_goes() {
        let j = Journal::with_bounds(None, SESSION_MEMORY, TOTAL_MEMORY, SESSION_FILE);
        let shows = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let subs: Vec<Seen> = (0..=WINDOW_SUBSCRIPTIONS).map(|_| window_sub(&j, "secondary", "s1", 0, shows.clone()).0).collect();
        // main's own subscriptions are another page's and are not counted against this one's
        let (main_seen, _) = {
            let seen: Seen = Arc::default();
            let s2 = seen.clone();
            (seen, j.subscribe("main", j.hello("main").page, 0, None, move |d| s2.lock().unwrap().push(d.clone())))
        };
        j.append("s1", msg("live"));
        let heard: Vec<usize> = subs.iter().map(|s| s.lock().unwrap().len()).collect();
        let mut want = vec![1; WINDOW_SUBSCRIPTIONS + 1];
        want[0] = 0;
        assert_eq!(heard, want, "one past the limit: the oldest hears nothing more");
        assert_eq!(main_seen.lock().unwrap().len(), 1);
    }

    /// The page's types are generated from the ones above (item 217: "written once in Rust and generated for the page"). This
    /// test fails when `src/sessions/journalProtocol.gen.ts` differs from what they generate; `UPDATE_JOURNAL_TYPES=1` writes it.
    #[test]
    fn the_page_types_are_current() {
        use ts_rs::{Config, TS};
        let cfg = Config::new().with_large_int("number");
        let mut text = String::from(
            "// Generated by `the_page_types_are_current` in apps/desktop/src-tauri/src/session_core/journal.rs from the journal's Rust\n\
             // types (item 217). Do not edit: change the Rust and run that test with UPDATE_JOURNAL_TYPES=1.\n\
             \n\
             /** A chat event as the journal keeps it: masked, with its kind in `event`. */\n\
             export type JournalEvent = { event: string; [key: string]: unknown };\n",
        );
        for decl in [Entry::decl(&cfg), Delivered::decl(&cfg), Hello::decl(&cfg), Subscribed::decl(&cfg), Read::decl(&cfg)] {
            text.push_str(&format!("\nexport {decl}\n"));
        }
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/sessions/journalProtocol.gen.ts");
        if std::env::var("UPDATE_JOURNAL_TYPES").as_deref() == Ok("1") {
            fs::write(&path, &text).unwrap();
        }
        assert_eq!(fs::read_to_string(&path).unwrap_or_default(), text, "run this test with UPDATE_JOURNAL_TYPES=1 to write the page's types again");
    }

    // ---- carried from item 218's branch (its CodeRabbit rounds on #422), beside the 217 tests above that cover the same cases ----

    #[test]
    fn a_read_that_fails_is_not_taken_for_the_whole_file_and_a_folder_that_cannot_be_listed_is_told() {
        let dir = temp("unreadable-218");
        fs::create_dir_all(&dir).unwrap();
        // A directory opens but cannot be read, which is a read that fails at its first line.
        let (lines, _sealed, complete) = scan_lines(&dir);
        assert!(lines.is_empty() && !complete);
        // A folder that is really a file cannot be listed: that is told, not taken for "nothing to remove".
        let file = dir.join("not-a-folder");
        fs::write(&file, "x").unwrap();
        let j = Journal::open(file);
        assert!(j.prune(&[]).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_newer_versions_file_is_neither_appended_to_nor_compacted() {
        let dir = temp("foreign");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s4.jsonl");
        let old = format!("{}\n{}\n{}\n{}\n", json!({"journal": 1, "session": "s4", "started": "old"}), json!({"cursor": 1, "session": "s4", "seq": 1, "event": msg("kept")}), json!({"journal": VERSION + 1, "session": "s4", "started": "new"}), json!({"cursor": 1, "session": "s4", "seq": 2, "event": msg("newer")}));
        fs::write(&path, &old).unwrap();
        let j = Journal::with_bounds(Some(dir.clone()), SESSION_MEMORY, TOTAL_MEMORY, 400);
        for i in 0..10 {
            j.append("s4", msg(&format!("line {i}")));
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), old, "the newer file is left as it was");
        assert_eq!(j.state().logs["s4"].mem.len(), 10, "new entries stay in memory");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn one_entry_too_big_to_survive_a_compaction_leaves_the_history_on_disk() {
        let dir = temp("oversize");
        let j = Journal::with_bounds(Some(dir.clone()), SESSION_MEMORY, TOTAL_MEMORY, 2_000);
        j.append("s1", msg("early"));
        j.append("s1", msg(&"x".repeat(3_000)));
        assert_eq!(texts(&j.read("s1", None, READ_MAX).unwrap().entries), ["early"]);
        assert_eq!(j.state().logs["s1"].mem.len(), 2, "the big one is still in memory");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_catch_up_whose_acknowledged_predecessor_was_compacted_away_is_still_whole() {
        let dir = temp("pred");
        let j = Journal::with_bounds(Some(dir.clone()), 300, 10_000, SESSION_FILE);
        for i in 0..10 {
            j.append("s1", msg(&format!("line {i}")));
        }
        // the file loses its first entries, as a compaction would take them
        let path = dir.join("s1.jsonl");
        let text = fs::read_to_string(&path).unwrap();
        let mut lines = text.lines();
        let marker = lines.next().unwrap().to_string();
        let rest: Vec<&str> = lines.skip(4).collect();
        fs::write(&path, format!("{marker}\n{}\n", rest.join("\n"))).unwrap();
        let sub = j.subscribe("main", 0, 4, None, |_| {}).unwrap();
        assert!(sub.missing.is_empty(), "{:?}", sub.missing);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_prune_that_cannot_remove_a_file_says_so() {
        let dir = temp("prunefail");
        fs::create_dir_all(dir.join("s9.jsonl")).unwrap(); // a directory by a session's file name: remove_file fails on it
        let j = Journal::open(dir.clone());
        assert!(j.prune(&[]).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_line_cut_inside_a_multi_byte_character_is_passed_over_and_the_lines_after_it_still_read() {
        let dir = temp("utf8-218");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s3.jsonl");
        let mut bytes = format!("{}\n{}\n", json!({"journal": 1, "session": "s3", "started": "old"}), json!({"cursor": 1, "session": "s3", "seq": 1, "event": msg("kept")})).into_bytes();
        // the first byte of a three-byte Thai letter, then the line ends: invalid UTF-8
        bytes.extend_from_slice(b"{\"cursor\":2,\"text\":\"\xE0");
        bytes.push(b'\n');
        bytes.extend_from_slice(format!("{}\n", json!({"cursor": 3, "session": "s3", "seq": 2, "event": msg("after")})).as_bytes());
        fs::write(&path, bytes).unwrap();
        let j = Journal::open(dir.clone());
        assert_eq!(texts(&j.read("s3", None, READ_MAX).unwrap().entries), ["kept", "after"]);
        let _ = fs::remove_dir_all(&dir);
    }
}
