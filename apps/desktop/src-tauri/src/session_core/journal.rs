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
//! Streamed `delta` events are not journalled: each is a piece of an answer the `message` event after it repeats whole, so
//! keeping them would only multiply the file, and a piece masked alone could hold half of a key the whole message masks.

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
}

/// One session's part of the journal in this run.
#[derive(Default)]
struct Log {
    seq: u64,
    /// The first seq this run gave (0: none yet), so a catch-up knows where this run's entries of the session begin.
    first_seq: u64,
    mem: VecDeque<(Entry, usize)>,
    bytes: usize,
    /// The cursor and seq of the newest entry memory let go of (0: none).
    evicted: u64,
    evicted_seq: u64,
    /// This run's marker is in the file.
    marked: bool,
    /// A write to the file failed, so it may end in half a line: the next write checks the line boundary again.
    torn: bool,
    /// The file holds a marker of a newer version. This build never writes to it, since its own reader stops at that marker and
    /// could not see the entries, and a compaction would copy only the readable prefix over the newer build's history.
    sealed: bool,
}

struct State {
    cursor: u64,
    logs: HashMap<String, Log>,
    bytes: usize,
    subs: Vec<Sub>,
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
            inner: Mutex::new(State { cursor: 0, logs: HashMap::new(), bytes: 0, subs: Vec::new(), next_sub: 1 }),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn file(&self, session: &str) -> Option<PathBuf> {
        self.dir.as_ref().map(|d| d.join(format!("{session}.jsonl")))
    }

    pub fn hello(&self) -> Hello {
        Hello { protocol: VERSION, started: self.started.clone(), cursor: self.state().cursor }
    }

    /// Keep `event` of session `session`, and send it to every subscribed window. None for what is not kept: a session id that is
    /// none of the page's, something that is not an event, or a streamed `delta`.
    pub fn append(&self, session: &str, event: Value) -> Option<Entry> {
        if !valid_session(session) {
            return None;
        }
        let kind = event.get("event").and_then(Value::as_str)?;
        if kind == "delta" {
            return None;
        }
        let event = masked(event, "");
        let mut guard = self.state();
        let st: &mut State = &mut guard;
        if !st.logs.contains_key(session) {
            // a file that cannot be read now is not a new journal: caching zero would number the next entry 1 after the file's
            // own 10, and a read would then skip the older ones. The event is not kept and the next one tries the scan again.
            let Some((seq, sealed)) = self.scan_disk(session) else {
                eprintln!("Manut AI: the journal of {session} could not be read, so an event of it was not kept");
                return None;
            };
            st.logs.insert(session.to_string(), Log { seq, sealed, ..Log::default() });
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
        for sub in st.subs.iter_mut() {
            (sub.send)(&out);
        }
        Some(entry)
    }

    /// Let go of the oldest entries in memory: first of `session` past its own bound, then of any session past the bound of all.
    fn evict(&self, st: &mut State, session: &str) {
        let mut gone = 0;
        if let Some(log) = st.logs.get_mut(session) {
            while log.bytes > self.session_memory {
                let Some((e, n)) = log.mem.pop_front() else { break };
                log.bytes -= n;
                log.evicted = e.cursor;
                log.evicted_seq = e.seq;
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
            log.evicted = e.cursor;
            log.evicted_seq = e.seq;
            st.bytes -= n;
        }
    }

    /// Append `entry` to its session's file. A file that cannot be written leaves the entry in memory only: the chat goes on,
    /// and a later read of the file has less of it.
    fn write(&self, session: &str, log: &mut Log, entry: &Entry) {
        let Some(path) = self.file(session) else { return };
        if log.sealed {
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
            text.push_str(&serde_json::to_string(entry).map_err(std::io::Error::other)?);
            text.push('\n');
            f.write_all(text.as_bytes())?;
            log.marked = true;
            log.torn = false;
            Ok(f.metadata()?.len())
        })();
        match result {
            Ok(len) if len > self.session_file => self.compact(session, &path),
            Ok(_) => {}
            Err(e) => {
                log.torn = true;
                eprintln!("Manut AI: the journal of {session} was not written: {e}");
            }
        }
    }

    /// Write a session's file again with its newest entries up to half its bound, each run's marker kept before its entries.
    fn compact(&self, session: &str, path: &Path) {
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
        for (started, entry) in lines.into_iter().rev() {
            let text = serde_json::to_string(&entry).unwrap_or_default();
            // the newest entry is always kept, even one bigger than the budget: dropping it would leave an empty file
            if used + text.len() + 1 > budget && !kept.is_empty() {
                break;
            }
            used += text.len() + 1;
            kept.push((started, text));
        }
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
        if let Err(e) = result {
            let _ = fs::remove_file(&tmp);
            eprintln!("Manut AI: the journal of {session} was not shortened: {e}");
        }
    }

    /// The newest seq the file holds, and whether it holds a marker of a newer version.
    /// None when the file exists and could not be read whole.
    fn scan_disk(&self, session: &str) -> Option<(u64, bool)> {
        let Some(p) = self.file(session) else { return Some((0, false)) };
        let (lines, sealed, complete) = scan_lines(&p);
        // a marker of a newer version ends the reading on purpose: that file is sealed, not unreadable
        (complete || sealed).then(|| (lines.last().map(|(_, e)| e.seq).unwrap_or(0), sealed))
    }

    /// Every entry after `after` in this run, in cursor order, and the sessions whose entries after it are no longer all kept.
    fn after(&self, st: &State, after: u64) -> (Vec<Entry>, Vec<String>) {
        let mut out = Vec::new();
        let mut missing = Vec::new();
        for (session, log) in &st.logs {
            if log.evicted > after {
                // memory let go of some of what is asked: the rest comes from this run's part of the file, when it reaches back
                let disk: Vec<Entry> = self
                    .file(session)
                    .map(|p| read_lines(&p))
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|(started, e)| *started == self.started && e.seq <= log.evicted_seq)
                    .map(|(_, e)| e)
                    .collect();
                let need: Vec<&Entry> = disk.iter().filter(|e| e.cursor > after).collect();
                let reaches = match need.first() {
                    None => false,
                    // the first entry after the cursor is the cursor's very next one, or follows an entry at or before it
                    Some(first) => first.seq == log.first_seq || first.cursor.checked_sub(1) == Some(after) || disk.iter().any(|e| e.seq + 1 == first.seq && e.cursor <= after),
                };
                let whole = reaches && need.last().map(|e| e.seq) == Some(log.evicted_seq) && need.windows(2).all(|w| w[0].seq + 1 == w[1].seq);
                // what the file still holds is sent either way (it does not overlap memory); a gap only adds the session to `missing`
                if !whole {
                    missing.push(session.clone());
                }
                out.extend(need.into_iter().cloned());
            }
            out.extend(log.mem.iter().filter(|(e, _)| e.cursor > after).map(|(e, _)| e.clone()));
        }
        out.sort_by_key(|e| e.cursor);
        missing.sort();
        (out, missing)
    }

    /// Window `webview` subscribes after cursor `after` of run `started` (a cursor of another run counts as 0): every entry this
    /// run kept after it is sent at once, marked `replay`, then each new one as it is kept, until the window's page starts loading
    /// another ([`Journal::drop_webview`]). The lock is held from the catch-up to the subscription, so no entry falls between them.
    pub fn subscribe<F>(&self, webview: &str, after: u64, started: Option<&str>, send: F) -> Subscribed
    where
        F: FnMut(&Delivered) + Send + 'static,
    {
        let from = if started.is_some_and(|s| s != self.started) { 0 } else { after };
        let mut send: Sink = Box::new(send);
        let mut st = self.state();
        let (entries, missing) = self.after(&st, from);
        for e in entries {
            send(&Delivered { cursor: e.cursor, session: e.session, seq: e.seq, at: e.at, event: e.event, replay: true });
        }
        let id = st.next_sub;
        st.next_sub += 1;
        st.subs.push(Sub { webview: webview.to_string(), send });
        Subscribed { subscription: id, from, missing }
    }

    /// Window `webview`'s page began loading another: nothing more goes to its subscriptions, since Tauri delivers a channel's
    /// message by running a callback the new page does not have, and still answers `Ok` (the study, "Why a channel and a cursor").
    pub fn drop_webview(&self, webview: &str) {
        self.state().subs.retain(|s| s.webview != webview);
    }

    /// One page of session `session`'s entries from its file, across every run, oldest first: the newest entries before seq
    /// `before` (all, when none), up to `max` bytes of their JSON (at least one entry).
    pub fn read(&self, session: &str, before: Option<u64>, max: usize) -> Read {
        if !valid_session(session) {
            return Read { entries: vec![], more: false };
        }
        let all: Vec<Entry> = match self.file(session) {
            Some(p) => read_lines(&p).into_iter().map(|(_, e)| e).collect(),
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
        Read { entries: picked, more }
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
            let Some(session) = name.strip_suffix(".jsonl") else { continue };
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

/// Every entry of a file, each with the `started` of the run that wrote it, in the file's order. A line that does not parse (one
/// a crash cut short, even inside a multibyte character) is passed over; a marker of a newer version ends the reading.
fn read_lines(path: &Path) -> Vec<(String, Entry)> {
    scan_lines(path).0
}

/// [`read_lines`], whether the reading stopped at a marker of a newer version, and whether the whole file was read (a missing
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

    #[test]
    fn an_entry_above_the_read_limit_is_sent_as_a_marker_and_paging_moves_on() {
        let dir = temp("oversized");
        let j = Journal::open(dir.join("journal"));
        j.append("s1", msg("small")).unwrap();
        let big = j.append("s1", msg(&"x".repeat(READ_MAX + 1))).unwrap();
        j.append("s1", msg("last")).unwrap();
        let r = j.read("s1", None, READ_MAX);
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
        assert_eq!(j.hello().cursor, 3);
        assert_eq!(j.hello().protocol, VERSION);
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
        assert_eq!(texts(&j.read("s1", None, READ_MAX).entries), ["one", "three"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_key_is_masked_before_it_is_kept_or_sent_and_ids_stay_as_they_are() {
        let dir = temp("mask");
        let j = Journal::open(dir.clone());
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        j.subscribe("main", 0, None, move |d| s2.lock().unwrap().push(d.clone()));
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
        assert_eq!(j.hello().cursor, 0);
        // with no folder the journal still keeps memory, and reads from it
        j.append("s1", msg("kept"));
        assert_eq!(texts(&j.read("s1", None, READ_MAX).entries), ["kept"]);
        assert!(j.read("../etc", None, READ_MAX).entries.is_empty());
    }

    #[test]
    fn a_session_goes_on_numbering_after_the_app_starts_again_and_reads_whole_across_runs() {
        let dir = temp("restart");
        let first = Journal::open(dir.clone());
        first.append("s3", msg("before"));
        first.append("s3", msg("still before"));
        drop(first);
        let again = Journal::open(dir.clone());
        assert_ne!(again.hello().started, "", "each run has its own");
        let e = again.append("s3", msg("after")).unwrap();
        assert_eq!(e.seq, 3, "the session's numbering goes on");
        assert_eq!(e.cursor, 1, "the cursor is this run's");
        let r = again.read("s3", None, READ_MAX);
        assert_eq!(texts(&r.entries), ["before", "still before", "after"]);
        assert!(!r.more);
        // a window of this run subscribing from 0 hears only this run's entries: the earlier ones are read from the file
        let seen: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s2 = seen.clone();
        let sub = again.subscribe("main", 0, None, move |d| s2.lock().unwrap().push(d.clone()));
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
        let sub = j.subscribe("main", 1, Some(&j.hello().started), move |d| s2.lock().unwrap().push(d.clone()));
        assert_eq!(sub.from, 1);
        j.append("s2", msg("d"));
        let got = seen.lock().unwrap().clone();
        assert_eq!(got.iter().map(|d| (d.cursor, d.replay)).collect::<Vec<_>>(), [(2, true), (3, true), (4, false)]);
        // a page that loads again lets go of its subscriptions; another window's stay
        let other: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let o2 = other.clone();
        j.subscribe("secondary", 4, None, move |d| o2.lock().unwrap().push(d.clone()));
        j.drop_webview("main");
        j.append("s1", msg("e"));
        assert_eq!(seen.lock().unwrap().len(), 3);
        assert_eq!(other.lock().unwrap().len(), 1);
        // a cursor of another run means nothing here: the catch-up starts at 0
        let fresh: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let f2 = fresh.clone();
        let sub = j.subscribe("main", 4, Some("another-run"), move |d| f2.lock().unwrap().push(d.clone()));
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
        let sub = j.subscribe("main", 5, None, move |d| s2.lock().unwrap().push(d.clone()));
        assert!(sub.missing.is_empty(), "{:?}", sub.missing);
        let cursors: Vec<u64> = seen.lock().unwrap().iter().map(|d| d.cursor).collect();
        assert_eq!(cursors, (6..=40).collect::<Vec<u64>>(), "every entry after the cursor, once, in order");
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
        let sub = j.subscribe("main", 0, None, move |d| s2.lock().unwrap().push(d.clone()));
        assert_eq!(sub.missing, ["s5"]);
        let got = seen.lock().unwrap().clone();
        assert!(!got.is_empty() && got.last().unwrap().cursor == 40, "what memory holds still comes");
        let r = j.read("s5", None, READ_MAX);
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
        let one = size_of(&j.read("s1", None, 1).entries[0]);
        let page = j.read("s1", None, one * 3);
        assert_eq!(texts(&page.entries), ["8", "9", "10"]);
        assert!(page.more);
        let older = j.read("s1", Some(page.entries[0].seq), one * 100);
        assert_eq!(older.entries.len(), 7);
        assert!(!older.more, "the first entry is in it");
        assert_eq!(j.read("s1", None, 0).entries.len(), 1, "at least one entry");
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
        assert_eq!(texts(&j.read("s2", None, READ_MAX).entries), ["kept", "next"]);
        // a later app's version: this one reads up to its marker and no further
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "{}", json!({"journal": VERSION + 1, "session": "s2", "started": "new"})).unwrap();
        writeln!(f, "{}", json!({"cursor": 1, "session": "s2", "seq": 3, "event": msg("unknown")})).unwrap();
        assert_eq!(texts(&j.read("s2", None, READ_MAX).entries), ["kept", "next"]);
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
        assert_eq!(texts(&j.read("s2", None, READ_MAX).entries), ["after the tear"]);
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
        j.append("s1", msg(&"x".repeat(900)));
        j.append("s1", msg(&"y".repeat(700)));
        let r = j.read("s1", None, READ_MAX);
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
        assert_eq!(texts(&j.read("s1", None, READ_MAX).entries), ["one", "two"]);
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
        let sub = j.subscribe("main", 0, None, move |d| s2.lock().unwrap().push(d.clone()));
        assert!(sub.missing.is_empty(), "{:?}", sub.missing);
        assert_eq!(seen.lock().unwrap().len(), 20);
        // with the file's head removed and a later cursor, the entries the file holds still come
        let text = fs::read_to_string(dir.join("s1.jsonl")).unwrap();
        let kept: Vec<&str> = text.lines().filter(|l| !l.contains("\"seq\":1,") && !l.contains("\"seq\":2,")).collect();
        fs::write(dir.join("s1.jsonl"), kept.join("\n") + "\n").unwrap();
        let seen2: Arc<Mutex<Vec<Delivered>>> = Arc::default();
        let s3 = seen2.clone();
        let sub = j.subscribe("main", 0, None, move |d| s3.lock().unwrap().push(d.clone()));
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
        j.prune(&["s2".to_string()]).unwrap();
        assert!(!dir.join("s1.jsonl").exists());
        assert!(dir.join("s2.jsonl").exists());
        assert!(dir.join("notes.txt").exists() && dir.join("other.jsonl").exists());
        assert!(j.read("s1", None, READ_MAX).entries.is_empty());
        assert_eq!(j.state().logs.len(), 1);
        let _ = fs::remove_dir_all(&dir);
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
}
