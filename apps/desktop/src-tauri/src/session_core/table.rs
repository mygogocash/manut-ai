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
use serde::Serialize;
#[cfg(test)]
use serde_json::Map;
use serde_json::{json, Value};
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

/// The fields of a record the core reads itself (row 218's second slice starts the chats that continue from them; row 219's
/// outbox names a row by `id`). Everything else stays the page's.
#[derive(Debug, Clone, PartialEq, Default)]
#[cfg(test)]
pub struct SessionRecord {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    /// "chat" or "terminal".
    pub view: String,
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
    /// A lane's own working folder, when it has one.
    pub lane_dir: Option<String>,
    /// A helper lane (item 102h), which never starts again by itself.
    pub helper: bool,
}

struct State {
    saved: bool,
    at: u64,
    list: Vec<Value>,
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
fn parse_file(text: &str) -> Option<(u64, Vec<Value>)> {
    let v: Value = serde_json::from_str(text).ok()?;
    if v.get("sessions").and_then(Value::as_u64) != Some(u64::from(VERSION)) {
        return None;
    }
    let at = v.get("at").and_then(Value::as_u64)?;
    let list = v.get("list")?.as_array()?.clone();
    Some((at, list))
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
        let (saved, at, list) = match read {
            Some((at, list)) => (true, at, list),
            None => (false, 0, Vec::new()),
        };
        Table { path: Some(path), volatile: false, inner: Mutex::new(State { saved, at, list, last: None, durable: saved }) }
    }

    /// A list kept in memory only.
    pub fn memory() -> Table {
        Table { path: None, volatile: false, inner: Mutex::new(State { saved: false, at: 0, list: Vec::new(), last: None, durable: false }) }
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
            let ok = r.is_object() && valid_id(r.get("id")) && short_text(r.get("agent"), 64) && short_text(r.get("cwd"), 4096);
            if !ok {
                return Err("bad_record".into());
            }
            if !ids.insert(r["id"].as_str().unwrap_or_default().to_string()) {
                return Err("same_id".into());
            }
        }
        let list: Vec<Value> = list.into_iter().map(mask_record).collect();
        let text = serde_json::to_string(&json!({ "sessions": VERSION, "at": at, "list": list })).map_err(|e| e.to_string())?;
        if text.len() > TABLE_MAX {
            return Err("too_large".into());
        }
        let mut s = self.state();
        if s.saved && at < s.at {
            // Saves run on separate threads and can arrive out of order; an older list must not replace the newer one. The
            // page orders its saves past every `at` it has seen (`resumeBoot.ts`), so this is a save that really is older. It
            // is acknowledged only when the core holds the newer list durably: a table with no home, or a file whose write
            // failed, says so instead, as the newer list's own save did, and a failed write is tried again with the list kept.
            if self.volatile {
                return Err("memory_only".into());
            }
            if !s.durable {
                let kept = serde_json::to_string(&json!({ "sessions": VERSION, "at": s.at, "list": s.list })).map_err(|e| e.to_string())?;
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

#[cfg(test)]
fn record(o: &Map<String, Value>) -> SessionRecord {
    let s = |k: &str| o.get(k).and_then(Value::as_str).map(str::to_string);
    let b = |k: &str| o.get(k).and_then(Value::as_bool).unwrap_or(false);
    SessionRecord {
        id: s("id").unwrap_or_default(),
        agent: s("agent").unwrap_or_default(),
        cwd: s("cwd").unwrap_or_default(),
        view: s("view").unwrap_or_else(|| "chat".into()),
        running: b("running"),
        daemon_kept: b("daemonKept"),
        draft: b("draft"),
        account: s("account"),
        mode: s("mode"),
        model: s("model"),
        effort: s("effort"),
        agent_session: s("agentSession"),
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
    fn the_page_types_are_current() {
        use ts_rs::{Config, TS};
        let cfg = Config::new().with_large_int("number");
        let mut text = String::from(
            "// Generated by `the_page_types_are_current` in apps/desktop/src-tauri/src/session_core/table.rs from the session list's\n\
             // Rust types (item 218). Do not edit: change the Rust and run that test with UPDATE_JOURNAL_TYPES=1.\n",
        );
        text.push_str(&format!("\nexport {}\n", CoreSessions::decl(&cfg)));
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/sessions/sessionTable.gen.ts");
        if std::env::var("UPDATE_JOURNAL_TYPES").as_deref() == Ok("1") {
            fs::write(&path, &text).unwrap();
        }
        assert_eq!(fs::read_to_string(&path).unwrap_or_default(), text, "run this test with UPDATE_JOURNAL_TYPES=1 to write the page's types again");
    }
}
