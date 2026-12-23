//! The session list in the core (item 218, `docs/session-core-rust.md` section 2, `session_core::table`): the records the page
//! keeps for each SESSIONS row (its agent, folder, account, mode, model, the agent's conversation id, lane, status, the kept
//! flag and the rest the page saves) held by the app's process and saved by it, so that the list no longer lives in the page's
//! storage. `manut.resume` keeps only the view (the chat shown, the panel, drafts).
//!
//! - **On disk**, one file, `~/.manut/sessions.json`, made 0600 and written whole through a temporary file and a rename, so a
//!   crash mid-write leaves the last list and never half of one. It holds `{"sessions": 1, "at": <ms>, "list": [...]}`.
//! - **Read at start.** The app reads the file when it starts ([`Table::open`]), before any page asks, and answers the page's
//!   first `core_sessions` from memory. A missing, unreadable or newer file is no list (`saved: false`), and the page then
//!   restores from the snapshot it kept before item 218, which is also how the list first comes to the core.
//! - **Masked.** Each record's chat text (`messages[].text`), its error line and its names are masked by item 205's masker
//!   before they are kept, so a key an agent printed is not written to this file in the clear. Ids, folders and the message a
//!   waiting issue lane will send (masked by the page before it was queued, item 259) are kept as they are.
//! - **Bounded.** A list past [`TABLE_MAX`] is refused whole, as the page's storage refused a snapshot too large, and the page
//!   then keeps the list in its snapshot as before.
//!
//! The page writes the records (`core_sessions_save`) as it wrote its snapshot; the core checks each one's shape, not its
//! meaning, since the page reads them back through the same `parseSession` it always used. [`Table::records`] is the typed
//! reading of the fields the core will act on (rows 218's second slice and 219: starting the chats that continue before the
//! page draws, and the outbox).

use crate::mask::mask_secrets;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The version of the file. A file of another version is no list to this app: what a newer app wrote, this one does not guess at.
pub const VERSION: u32 = 1;
/// The most the whole list may be, as JSON. The page's storage refused a snapshot past about 5 MiB; the core keeps a little more
/// room, since its records carry nothing the snapshot did not.
pub const TABLE_MAX: usize = 8 * 1024 * 1024;
/// The most rows the list may hold. The page numbers its rows `s1`, `s2`, ... and keeps every one; a list past this is a bug.
pub const ROWS_MAX: usize = 10_000;
/// Maximum continuing chats the core pre-starts automatically at boot (item 218b).
pub const MAX_BOOT_CONTINUING: usize = 16;

/// `core_sessions`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CoreSessions {
    /// The file's version this app writes.
    pub v: u32,
    /// The core holds a list (read from its file, or saved by a page in this run). When false, the page restores from its own
    /// snapshot, which is how the list first moves to the core.
    pub saved: bool,
    /// When the list was saved, in milliseconds since 1970 (0 when none): a page whose snapshot still holds a newer list (the
    /// core's save failed after it) restores from the newer of the two.
    pub at: u64,
    /// The records, each as the page saved it, masked.
    #[cfg_attr(test, ts(type = "unknown[]"))]
    pub list: Vec<Value>,
}

/// One targeted session mutation sent immediately to the core (`core_session_command`, item 218b), persisted atomically to
/// `~/.manut/sessions.json` (0600, masked) without waiting for the 400 ms snapshot debounce.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SessionCommand {
    /// Insert a new session record (at the front of the list) or replace the existing record with the same `id` in place.
    Upsert {
        #[cfg_attr(test, ts(type = "Record<string, unknown>"))]
        record: Value,
    },
    /// Merge `patch` keys into existing session `id` (a `null` value removes that optional key).
    Patch {
        id: String,
        #[cfg_attr(test, ts(type = "Record<string, unknown>"))]
        patch: Value,
    },
    /// Remove session `id` from the list (idempotent when already absent).
    Remove { id: String },
    /// Reorder session `id` immediately before (`after: false`) or after (`after: true`) session `to`.
    Move { id: String, to: String, after: bool },
    /// Replace the entire list (initial migration or bulk reconciliation).
    Replace {
        #[cfg_attr(test, ts(type = "unknown[]"))]
        list: Vec<Value>,
    },
    /// Set or clear the durable remote-update hold flag so the next boot starts no continuing chats automatically.
    SetHold { hold: bool },
}

/// The fields of a record the core reads itself (item 218b starts the chats that continue from them; item 219's
/// outbox names a row by `id`). Everything else stays the page's.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SessionRecord {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    /// "chat" or "terminal".
    pub view: String,
    /// Explicit open mode ("chat" or "terminal"), when set.
    pub open: Option<String>,
    /// Its program ran, or was starting, or was paused waiting for Resume, when the list was saved.
    pub running: bool,
    /// The terminal helper kept it (item 153).
    pub daemon_kept: bool,
    pub draft: bool,
    pub account: Option<String>,
    pub mode: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    /// The agent's own conversation id (a Claude Code session, a Codex thread).
    pub agent_session: Option<String>,
    /// Pending conversation copy (never auto-resumed without fork).
    pub fork_from: Option<String>,
    /// A lane's own working folder, when it has one.
    pub lane_dir: Option<String>,
    /// A helper lane (item 102h), which never starts again by itself.
    pub helper: bool,
}

struct State {
    saved: bool,
    at: u64,
    list: Vec<Value>,
    /// Durable remote-update no-continuation hold: while true, the core pre-starts zero chats at boot.
    manual_hold: bool,
    /// The JSON last written, so a save that changes nothing writes nothing (the page saves on every change of the store).
    last: Option<String>,
    /// The kept list is the one in the file. A failed write leaves the list kept in memory and this false, so a later save that
    /// is older than it cannot say the core holds the list durably.
    durable: bool,
}

/// The session list of this run of the app.
pub struct Table {
    /// None keeps memory only (tests, and a computer with no home folder).
    path: Option<PathBuf>,
    /// A list with no file because the computer has no home folder. It is kept in memory, but a save says it is not durable,
    /// so the page keeps the list in its own snapshot too and a restart does not lose it.
    volatile: bool,
    inner: Mutex<State>,
}

/// A page's SESSIONS id, the journal's rule.
fn valid_id(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|id| id.len() <= 12 && super::journal::valid_session(id))
}

fn short_text(v: Option<&Value>, max: usize) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| !s.is_empty() && s.len() <= max)
}

/// The keys of a record whose text a person or an agent wrote, masked before the record is kept.
const MASKED: [&str; 5] = ["error", "title", "agentTitle", "modelTitle", "promptTitle"];

fn mask_record(mut v: Value) -> Value {
    let Some(o) = v.as_object_mut() else { return v };
    for k in MASKED {
        if let Some(Value::String(t)) = o.get_mut(k) {
            *t = mask_secrets(t);
        }
    }
    if let Some(Value::Array(msgs)) = o.get_mut("messages") {
        for m in msgs {
            if let Some(Value::String(t)) = m.get_mut("text") {
                *t = mask_secrets(t);
            }
        }
    }
    v
}

/// The list in a file's text, or None when it is not this version's list.
fn parse_file(text: &str) -> Option<(u64, Vec<Value>, bool)> {
    let v: Value = serde_json::from_str(text).ok()?;
    if v.get("sessions").and_then(Value::as_u64) != Some(u64::from(VERSION)) {
        return None;
    }
    let at = v.get("at").and_then(Value::as_u64)?;
    let list = v.get("list")?.as_array()?.clone();
    let hold = v.get("manualHold").and_then(Value::as_bool).unwrap_or(false);
    Some((at, list, hold))
}

fn serialize_table(at: u64, list: &[Value], manual_hold: bool) -> Result<String, String> {
    let body = if manual_hold {
        json!({ "sessions": VERSION, "at": at, "manualHold": true, "list": list })
    } else {
        json!({ "sessions": VERSION, "at": at, "list": list })
    };
    let text = serde_json::to_string(&body).map_err(|e| e.to_string())?;
    if text.len() > TABLE_MAX {
        return Err("too_large".into());
    }
    Ok(text)
}

fn valid_record(r: &Value) -> bool {
    r.is_object() && valid_id(r.get("id")) && short_text(r.get("agent"), 64) && short_text(r.get("cwd"), 4096)
}

/// Write `bytes` to `dest` through `tmp`, readable by this account only from the moment it exists. A `tmp` a crash left is
/// removed first, never written through (it may be a link someone else put there).
fn write_private(tmp: &Path, dest: &Path, bytes: &[u8]) -> Result<(), String> {
    let _ = fs::remove_file(tmp);
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(tmp).and_then(|mut f| f.write_all(bytes).and_then(|_| f.sync_all())).and_then(|_| fs::rename(tmp, dest)).map_err(|e| {
        let _ = fs::remove_file(tmp);
        e.to_string()
    })
}

impl Table {
    /// The app's list, read from `path` now, at start.
    pub fn open(path: PathBuf) -> Table {
        let read = fs::read_to_string(&path).ok().and_then(|t| parse_file(&t));
        let (saved, at, list, manual_hold) = match read {
            Some((at, list, hold)) => (true, at, list, hold),
            None => (false, 0, Vec::new(), false),
        };
        Table { path: Some(path), volatile: false, inner: Mutex::new(State { saved, at, list, manual_hold, last: None, durable: saved }) }
    }

    /// A list kept in memory only.
    pub fn memory() -> Table {
        Table { path: None, volatile: false, inner: Mutex::new(State { saved: false, at: 0, list: Vec::new(), manual_hold: false, last: None, durable: false }) }
    }

    /// The list of a computer with no home folder: in memory, and every save says it was not written.
    pub fn without_home() -> Table {
        Table { volatile: true, ..Table::memory() }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        // a thread that panicked holding the lock left a list that is still whole: every change below is made in one step
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// What `core_sessions` answers.
    pub fn read(&self) -> CoreSessions {
        let s = self.state();
        CoreSessions { v: VERSION, saved: s.saved, at: s.at, list: s.list.clone() }
    }

    /// Keep `list` as the session list saved at `at`, and write it to the file. A record that is not an object with an id,
    /// an agent and a folder, two records with one id, or a list past the bounds is refused whole, and nothing changes. A
    /// write to the file that fails leaves the list kept in memory and says so, so the page keeps it in its snapshot too.
    pub fn save(&self, at: u64, list: Vec<Value>) -> Result<(), String> {
        if list.len() > ROWS_MAX {
            return Err("too_many".into());
        }
        let mut ids = std::collections::HashSet::new();
        for r in &list {
            if !valid_record(r) {
                return Err("bad_record".into());
            }
            if !ids.insert(r["id"].as_str().unwrap_or_default().to_string()) {
                return Err("same_id".into());
            }
        }
        let list: Vec<Value> = list.into_iter().map(mask_record).collect();
        let mut s = self.state();
        let text = serialize_table(at, &list, s.manual_hold)?;
        if s.saved && at < s.at {
            // Saves run on separate threads and can arrive out of order; an older list must not replace the newer one. The
            // page orders its saves past every `at` it has seen (`resumeBoot.ts`), so this is a save that really is older. It
            // is acknowledged only when the core holds the newer list durably: a table with no home, or a file whose write
            // failed, says so instead, as the newer list's own save did, and a failed write is tried again with the list kept.
            if self.volatile {
                return Err("memory_only".into());
            }
            if !s.durable {
                let kept = serialize_table(s.at, &s.list, s.manual_hold)?;
                self.write(&kept)?;
                s.last = Some(kept);
                s.durable = true;
            }
            return Ok(());
        }
        s.saved = true;
        s.at = at;
        s.list = list;
        if s.last.as_deref() == Some(text.as_str()) {
            // A table with no home still has nowhere to keep the list, so an identical retry says so again.
            return if self.volatile { Err("memory_only".into()) } else { Ok(()) };
        }
        s.durable = false;
        self.write(&text)?;
        s.last = Some(text);
        s.durable = self.path.is_some();
        if self.volatile {
            return Err("memory_only".into());
        }
        Ok(())
    }

    /// Apply one targeted mutation immediately and persist atomically to `~/.manut/sessions.json` (item 218b), closing the
    /// 400 ms snapshot debounce loss window. Returns the updated table snapshot and the journal event name + target session
    /// id (if any) for `session.*` journalling.
    pub fn apply(&self, at: u64, cmd: SessionCommand) -> Result<(CoreSessions, Option<(String, &'static str)>), String> {
        if let SessionCommand::Replace { list } = cmd {
            self.save(at, list)?;
            return Ok((self.read(), None));
        }
        let mut s = self.state();
        let mut next = s.list.clone();
        let mut next_hold = s.manual_hold;
        let event: Option<(String, &'static str)> = match cmd {
            SessionCommand::Upsert { record } => {
                if !valid_record(&record) {
                    return Err("bad_record".into());
                }
                let masked = mask_record(record);
                let id = masked["id"].as_str().unwrap_or_default().to_string();
                if let Some(pos) = next.iter().position(|r| r.get("id").and_then(Value::as_str) == Some(id.as_str())) {
                    next[pos] = masked;
                    Some((id, "session.updated"))
                } else {
                    if next.len() >= ROWS_MAX {
                        return Err("too_many".into());
                    }
                    next.insert(0, masked);
                    Some((id, "session.created"))
                }
            }
            SessionCommand::Patch { id, patch } => {
                if !super::journal::valid_session(&id) || !patch.is_object() {
                    return Err("bad_record".into());
                }
                let Some(pos) = next.iter().position(|r| r.get("id").and_then(Value::as_str) == Some(id.as_str())) else {
                    return Err("not_found".into());
                };
                let mut merged = next[pos].clone();
                let Some(dst) = merged.as_object_mut() else {
                    return Err("bad_record".into());
                };
                for (k, v) in patch.as_object().unwrap() {
                    if k == "id" && v.as_str() != Some(id.as_str()) {
                        return Err("bad_record".into());
                    }
                    if v.is_null() {
                        dst.remove(k);
                    } else {
                        dst.insert(k.clone(), v.clone());
                    }
                }
                if !valid_record(&merged) {
                    return Err("bad_record".into());
                }
                next[pos] = mask_record(merged);
                Some((id, "session.updated"))
            }
            SessionCommand::Remove { id } => {
                if !super::journal::valid_session(&id) {
                    return Err("bad_record".into());
                }
                let before = next.len();
                next.retain(|r| r.get("id").and_then(Value::as_str) != Some(id.as_str()));
                (next.len() != before).then_some((id, "session.removed"))
            }
            SessionCommand::Move { id, to, after } => {
                if id == to || !super::journal::valid_session(&id) || !super::journal::valid_session(&to) {
                    return Ok((CoreSessions { v: VERSION, saved: s.saved, at: s.at, list: s.list.clone() }, None));
                }
                let Some(from) = next.iter().position(|r| r.get("id").and_then(Value::as_str) == Some(id.as_str())) else {
                    return Err("not_found".into());
                };
                let item = next.remove(from);
                let Some(target) = next.iter().position(|r| r.get("id").and_then(Value::as_str) == Some(to.as_str())) else {
                    return Err("not_found".into());
                };
                let insert_at = if after { target + 1 } else { target };
                next.insert(insert_at, item);
                Some((id, "session.moved"))
            }
            SessionCommand::SetHold { hold } => {
                next_hold = hold;
                None
            }
            SessionCommand::Replace { .. } => unreachable!(),
        };
        // Advance `at` monotonically past any saved timestamp so rapid consecutive commands never lose ordering.
        let next_at = if s.saved { at.max(s.at.saturating_add(1)) } else { at };
        let text = serialize_table(next_at, &next, next_hold)?;
        s.saved = true;
        s.at = next_at;
        s.list = next;
        s.manual_hold = next_hold;
        s.durable = false;
        self.write(&text)?;
        s.last = Some(text);
        s.durable = self.path.is_some();
        if self.volatile {
            return Err("memory_only".into());
        }
        Ok((CoreSessions { v: VERSION, saved: s.saved, at: s.at, list: s.list.clone() }, event))
    }

    /// Whether the durable remote-update hold flag is set (no automatic chat continuation on boot).
    #[cfg(test)]
    pub fn is_held(&self) -> bool {
        self.state().manual_hold
    }

    /// The adoptable chats saved as running that the core may start automatically at boot before the page draws (item 218b).
    /// Excludes drafts, helper lanes, daemon-kept lanes, pending forks, terminal views, sessions without a conversation id,
    /// and returns empty while `manual_hold` is set. Strips any mode that skips every ask (item 355).
    pub fn continuing_chats(&self) -> Vec<SessionRecord> {
        let s = self.state();
        if s.manual_hold {
            return Vec::new();
        }
        s.list
            .iter()
            .filter_map(|v| v.as_object().map(record))
            .filter(|r| {
                r.running
                    && !r.draft
                    && !r.helper
                    && !r.daemon_kept
                    && r.fork_from.is_none()
                    && r.view == "chat"
                    && r.open.as_deref() != Some("terminal")
                    && matches!(r.agent.as_str(), "claude" | "codex")
                    && r.agent_session.as_deref().is_some_and(|id| !id.is_empty())
            })
            .map(|mut r| {
                if r.mode.as_deref().is_some_and(|m| crate::agent_chat::skips_every_ask(&r.agent, m)) {
                    r.mode = None;
                }
                r
            })
            .take(MAX_BOOT_CONTINUING)
            .collect()
    }

    /// Write `text` to the file, if there is one.
    fn write(&self, text: &str) -> Result<(), String> {
        if let Some(path) = &self.path {
            if let Some(dir) = path.parent() {
                fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            }
            write_private(&path.with_extension("json.tmp"), path, text.as_bytes())?;
        }
        Ok(())
    }

    /// The typed reading of each record, for the core's own use.
    #[cfg(test)]
    pub fn records(&self) -> Vec<SessionRecord> {
        self.state().list.iter().filter_map(|v| v.as_object().map(record)).collect()
    }
}

fn record(o: &Map<String, Value>) -> SessionRecord {
    let s = |k: &str| o.get(k).and_then(Value::as_str).map(str::to_string);
    let b = |k: &str| o.get(k).and_then(Value::as_bool).unwrap_or(false);
    SessionRecord {
        id: s("id").unwrap_or_default(),
        agent: s("agent").unwrap_or_default(),
        cwd: s("cwd").unwrap_or_default(),
        view: s("view").unwrap_or_else(|| "chat".into()),
        open: s("open"),
        running: b("running"),
        daemon_kept: b("daemonKept"),
        draft: b("draft"),
        account: s("account"),
        mode: s("mode"),
        model: s("model"),
        effort: s("effort"),
        agent_session: s("agentSession"),
        fork_from: s("forkFrom"),
        lane_dir: o.get("lane").and_then(|l| l.get("dir")).and_then(Value::as_str).map(str::to_string),
        helper: o.get("helperOf").is_some_and(Value::is_object),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-table-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    fn row(id: &str) -> Value {
        json!({ "id": id, "agent": "claude", "cwd": "/w/till", "startedAt": 1, "view": "chat", "running": true,
                "agentSession": "11111111-2222-4333-8444-555555555555", "account": "work", "mode": "default", "model": "opus",
                "lane": { "name": "kit/a", "base": "main", "dir": "/w/lanes/a", "worktree": "/w/lanes" } })
    }

    #[test]
    fn a_saved_list_is_read_back_by_the_next_run_from_a_private_file() {
        let dir = temp("back");
        let path = dir.join("sessions.json");
        let t = Table::open(path.clone());
        assert_eq!(t.read(), CoreSessions { v: VERSION, saved: false, at: 0, list: vec![] });
        t.save(42, vec![row("s1"), row("s2")]).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(!dir.join("sessions.json.tmp").exists());
        let again = Table::open(path);
        let got = again.read();
        assert!(got.saved);
        assert_eq!(got.at, 42);
        assert_eq!(got.list, vec![row("s1"), row("s2")]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_core_reads_the_fields_it_will_act_on() {
        let t = Table::memory();
        let mut helper = row("s3");
        helper["helperOf"] = json!({ "lead": "s1", "job": "j", "round": "r", "index": 0 });
        helper["daemonKept"] = json!(true);
        t.save(1, vec![row("s1"), helper]).unwrap();
        let r = t.records();
        assert_eq!(r[0].agent_session.as_deref(), Some("11111111-2222-4333-8444-555555555555"));
        assert_eq!(r[0].lane_dir.as_deref(), Some("/w/lanes/a"));
        assert_eq!((r[0].account.as_deref(), r[0].mode.as_deref(), r[0].model.as_deref()), (Some("work"), Some("default"), Some("opus")));
        assert!(r[0].running && !r[0].helper && !r[0].daemon_kept);
        assert!(r[1].helper && r[1].daemon_kept);
    }

    #[test]
    fn chat_text_errors_and_names_are_masked_and_ids_folders_and_a_queued_message_are_not() {
        let key = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwx";
        assert_ne!(mask_secrets(key), key, "the masker knows this key");
        let mut r = row("s1");
        r["messages"] = json!([{ "id": "m1", "role": "assistant", "text": format!("the key is {key}"), "ts": 1 }]);
        r["error"] = json!(format!("failed with {key}"));
        r["title"] = json!(format!("use {key}"));
        r["queued"] = json!({ "first": "Work on this issue.", "title": "#1 Issue", "place": 0 });
        let t = Table::memory();
        t.save(1, vec![r]).unwrap();
        let kept = &t.read().list[0];
        for text in [&kept["messages"][0]["text"], &kept["error"], &kept["title"]] {
            assert!(!text.as_str().unwrap().contains(key), "{text}");
        }
        assert_eq!(kept["id"], "s1");
        assert_eq!(kept["cwd"], "/w/till");
        assert_eq!(kept["agentSession"], "11111111-2222-4333-8444-555555555555");
        assert_eq!(kept["queued"]["first"], "Work on this issue.");
        assert_eq!(kept["messages"][0]["id"], "m1");
    }

    #[test]
    fn a_list_with_a_bad_record_or_past_the_bound_is_refused_whole_and_changes_nothing() {
        let t = Table::memory();
        t.save(1, vec![row("s1")]).unwrap();
        let mut no_cwd = row("s2");
        no_cwd.as_object_mut().unwrap().remove("cwd");
        let mut path_id = row("s2");
        path_id["id"] = json!("../s2");
        for bad in [vec![no_cwd], vec![path_id], vec![json!("s2")], vec![row("s2"), row("s2")]] {
            assert!(t.save(2, bad).is_err());
        }
        let mut big = row("s2");
        big["messages"] = json!([{ "id": "m", "role": "user", "text": "x".repeat(TABLE_MAX), "ts": 1 }]);
        assert_eq!(t.save(2, vec![big]), Err("too_large".into()));
        assert_eq!(t.read().at, 1);
        assert_eq!(t.read().list, vec![row("s1")]);
    }

    #[test]
    fn a_file_of_another_version_or_not_json_is_no_list() {
        let dir = temp("other");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sessions.json");
        for text in ["{", r#"{"sessions":2,"at":1,"list":[]}"#, r#"{"at":1,"list":[]}"#] {
            fs::write(&path, text).unwrap();
            assert!(!Table::open(path.clone()).read().saved, "{text}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_save_that_changes_nothing_writes_nothing_and_a_leftover_temporary_file_is_not_written_through() {
        let dir = temp("same");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sessions.json");
        // what a crash mid-write left
        fs::write(dir.join("sessions.json.tmp"), "half").unwrap();
        let t = Table::open(path.clone());
        t.save(1, vec![row("s1")]).unwrap();
        assert!(!dir.join("sessions.json.tmp").exists());
        // a change made behind the core's back stays while the page saves the same list again
        fs::write(&path, "changed").unwrap();
        t.save(1, vec![row("s1")]).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "changed");
        t.save(2, vec![row("s1")]).unwrap();
        assert!(Table::open(path).read().saved);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_list_with_no_home_folder_says_its_save_is_not_durable() {
        let t = Table::without_home();
        assert_eq!(t.save(3, vec![row("s1")]), Err("memory_only".to_string()));
        assert_eq!(t.save(3, vec![row("s1")]), Err("memory_only".to_string()), "an identical retry is still not kept");
        assert_eq!(t.read().at, 3, "it is still kept for this run");
    }

    #[test]
    fn an_older_save_arriving_late_does_not_replace_a_newer_list() {
        let t = Table::memory();
        t.save(20, vec![row("s2")]).unwrap();
        t.save(10, vec![row("s1")]).unwrap();
        let got = t.read();
        assert_eq!(got.at, 20);
        assert_eq!(got.list[0]["id"], "s2");
    }

    #[test]
    fn an_older_save_on_a_table_with_no_home_still_says_it_is_not_durable() {
        let t = Table::without_home();
        assert_eq!(t.save(20, vec![row("s2")]), Err("memory_only".to_string()));
        assert_eq!(t.save(10, vec![row("s1")]), Err("memory_only".to_string()));
        assert_eq!(t.read().list[0]["id"], "s2");
    }

    #[test]
    fn an_older_save_after_a_failed_write_does_not_say_the_newer_list_is_kept_until_it_is() {
        let dir = temp("stale-fail");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sessions.json");
        // a folder where the file should be: the write of the newer list fails
        fs::create_dir_all(path.join("x")).unwrap();
        let t = Table::open(path.clone());
        assert!(t.save(20, vec![row("s2")]).is_err());
        assert!(t.save(10, vec![row("s1")]).is_err(), "nothing is on disk, so the older save cannot be acknowledged");
        // the folder goes; the older save now writes the retained newer list, and only then says Ok
        fs::remove_dir_all(&path).unwrap();
        assert_eq!(t.save(10, vec![row("s1")]), Ok(()));
        let again = Table::open(path).read();
        assert_eq!((again.at, again.list[0]["id"].clone()), (20, json!("s2")), "the file holds the newer list");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_write_says_so_and_keeps_the_list_in_memory() {
        let dir = temp("fail");
        fs::create_dir_all(&dir).unwrap();
        // a folder where the file should be: the rename fails
        let path = dir.join("sessions.json");
        fs::create_dir_all(path.join("x")).unwrap();
        let t = Table::open(path);
        assert!(t.save(5, vec![row("s1")]).is_err());
        assert_eq!(t.read().at, 5);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn targeted_commands_persist_immediately_masked_and_ordered_and_continuing_filters_safely() {
        let dir = temp("commands");
        let path = dir.join("sessions.json");
        let t = Table::open(path.clone());
        let key = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwx";

        // Upsert creates new row at front, masked, written 0600 immediately
        let mut s1 = row("s1");
        s1["title"] = json!(format!("secret {key}"));
        let (snap, ev) = t.apply(100, SessionCommand::Upsert { record: s1 }).unwrap();
        assert_eq!(ev, Some(("s1".into(), "session.created")));
        assert_eq!(snap.list.len(), 1);
        assert!(!snap.list[0]["title"].as_str().unwrap().contains(key));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }

        // Upsert second row prepends; Patch merges fields and drops nulls; monotonic `at` advances even on same ms
        let (snap2, ev2) = t.apply(100, SessionCommand::Upsert { record: row("s2") }).unwrap();
        assert_eq!(ev2, Some(("s2".into(), "session.created")));
        assert_eq!(snap2.at, 101);
        assert_eq!(snap2.list.iter().map(|r| r["id"].as_str().unwrap()).collect::<Vec<_>>(), ["s2", "s1"]);

        let (snap3, ev3) = t.apply(100, SessionCommand::Patch { id: "s1".into(), patch: json!({ "model": "sonnet", "account": null }) }).unwrap();
        assert_eq!(ev3, Some(("s1".into(), "session.updated")));
        assert_eq!(snap3.at, 102);
        let r1 = snap3.list.iter().find(|r| r["id"] == "s1").unwrap();
        assert_eq!(r1["model"], "sonnet");
        assert!(r1.get("account").is_none());

        // Move reorders in place
        let (snap4, ev4) = t.apply(100, SessionCommand::Move { id: "s1".into(), to: "s2".into(), after: false }).unwrap();
        assert_eq!(ev4, Some(("s1".into(), "session.moved")));
        assert_eq!(snap4.list.iter().map(|r| r["id"].as_str().unwrap()).collect::<Vec<_>>(), ["s1", "s2"]);

        // Continuing chats: filters out draft, helper, daemonKept, forkFrom, terminal, non-claude/codex; strips skip-all-asks mode
        let mut bypass = row("s3");
        bypass["mode"] = json!("bypassPermissions");
        t.apply(200, SessionCommand::Upsert { record: bypass }).unwrap();
        let mut helper = row("s4");
        helper["helperOf"] = json!({ "lead": "s1", "job": "j", "round": "r", "index": 0 });
        t.apply(200, SessionCommand::Upsert { record: helper }).unwrap();
        let mut kept = row("s5");
        kept["daemonKept"] = json!(true);
        t.apply(200, SessionCommand::Upsert { record: kept }).unwrap();
        let mut fork = row("s6");
        fork["forkFrom"] = json!("11111111-2222-4333-8444-555555555555");
        t.apply(200, SessionCommand::Upsert { record: fork }).unwrap();
        let mut term = row("s7");
        term["open"] = json!("terminal");
        t.apply(200, SessionCommand::Upsert { record: term }).unwrap();

        let cont = t.continuing_chats();
        assert_eq!(cont.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["s3", "s1", "s2"]);
        assert_eq!(cont[0].mode, None, "bypassPermissions is stripped on continuing boot");

        // Durable remote-update hold blocks all automatic continuation across restarts
        t.apply(250, SessionCommand::SetHold { hold: true }).unwrap();
        assert!(t.is_held());
        assert!(t.continuing_chats().is_empty());
        let reopened = Table::open(path.clone());
        assert!(reopened.is_held());
        assert!(reopened.continuing_chats().is_empty());
        reopened.apply(251, SessionCommand::SetHold { hold: false }).unwrap();
        assert!(!reopened.is_held());
        assert_eq!(reopened.continuing_chats().len(), 3);

        // Remove drops row cleanly and persists
        let (snap5, ev5) = reopened.apply(260, SessionCommand::Remove { id: "s2".into() }).unwrap();
        assert_eq!(ev5, Some(("s2".into(), "session.removed")));
        assert!(snap5.list.iter().all(|r| r["id"] != "s2"));
        assert!(Table::open(path).read().list.iter().all(|r| r["id"] != "s2"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_page_types_are_current() {
        use ts_rs::{Config, TS};
        let cfg = Config::new().with_large_int("number");
        let mut text = String::from(
            "// Generated by `the_page_types_are_current` in apps/desktop/src-tauri/src/session_core/table.rs from the session list's\n\
             // Rust types (item 218). Do not edit: change the Rust and run that test with UPDATE_JOURNAL_TYPES=1.\n",
        );
        for decl in [CoreSessions::decl(&cfg), SessionCommand::decl(&cfg)] {
            text.push_str(&format!("\nexport {decl}\n"));
        }
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/sessions/sessionTable.gen.ts");
        if std::env::var("UPDATE_JOURNAL_TYPES").as_deref() == Ok("1") {
            fs::write(&path, &text).unwrap();
        }
        assert_eq!(fs::read_to_string(&path).unwrap_or_default(), text, "run this test with UPDATE_JOURNAL_TYPES=1 to write the page's types again");
    }
}
