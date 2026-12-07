//! The file that hands MCP servers to one Claude Code session (item 261), through Claude Code's own `--mcp-config <file>`
//! (`claude --help`, 2.1.335: "Load MCP servers from JSON files or strings (space-separated)").
//!
//! It exists so a session the app starts as an added account (`accounts.rs`, "What an added account shares") gets the servers
//! the person added to their own Claude Code with `claude mcp add`. Those live in the person's `.claude.json`, which Claude
//! Code rewrites while it runs and which holds the account's own identity beside them, so no part of it is shared with an
//! account. The app's own server list (`mcp_servers.rs`, slice b) hands its servers to every Claude Code session through this
//! same module: it takes a set of entries and the folder the session works in, and knows nothing of where the entries came from.
//!
//! What it keeps to:
//! - One file per session, this user's alone: `~/.manut/mcp-config/<mark>.json`, mode 0600, in a folder made 0700 that is a
//!   real folder (not a link) and not inside the session's own project. Never the project, never a shared `/tmp`.
//! - The servers never go on the command line: an argument shows in `ps`, and these entries hold tokens. Only the file's
//!   path does.
//! - The app's own servers' secrets are in the file as values, not as `${NAME}` for Claude Code to fill in from its own
//!   environment: Claude Code passes that environment to every program it starts, so a value there would reach every server
//!   and every command its agent runs (`docs/decisions/2026-12-03-mcp-servers.md`). This file is read by Claude Code alone.
//! - The file goes when the session ends ([`McpFile::remove`], and on drop), or at once when the start is refused. One a
//!   crashed app left behind, or that a session the terminal helper kept past the app had, is cleared by the next write
//!   once it is a day old and no session of this app holds it.
//! - The values are never read here, logged or sent to the page: [`Entries`] says how many it holds and nothing else, and
//!   wipes them from memory when it goes, as the file's text is wiped once written.
//! - Neither the person's `.claude.json` nor an account's is ever written, and `--strict-mcp-config` is never passed, so
//!   the session keeps every other server it would load (its own account's, its plugins').
//! - Unix only. Elsewhere a file cannot be made this user's alone the same way, so a session there starts as it always did.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde_json::{Map, Value};

use crate::project_notes::{make_private_dir, mark, new_private_file, private_dir};

/// The most servers one file holds: a person's own Claude Code has a handful, and a longer list is not a person's.
pub const MAX_SERVERS: usize = 100;
/// The longest a server's name is.
const MAX_NAME: usize = 128;
/// The largest file written.
const MAX_BYTES: usize = 1 << 20;
/// A file nobody holds that is older than this is what a session left that ended without its app.
const STALE: Duration = Duration::from_secs(24 * 60 * 60);
/// The app's folder for these files, under `~/.manut`.
pub const FOLDER: &str = "mcp-config";

/// Server entries by name, each whole as Claude Code keeps it in `mcpServers` (a command with its arguments and environment,
/// or an address with its headers). The values are written as they are and never read, so a `${VAR}` in a person's own
/// server stays for Claude Code to fill in. `Debug` says how many and nothing else, so a value can never reach a log, and every
/// string is wiped when the entries go.
#[derive(Clone, Default, PartialEq)]
pub struct Entries(Map<String, Value>);

impl std::fmt::Debug for Entries {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Entries({} servers)", self.0.len())
    }
}

impl Drop for Entries {
    fn drop(&mut self) {
        self.0.values_mut().for_each(crate::mcp_servers::wipe);
    }
}

/// The file's whole text, `{"mcpServers": {...}}`, written from the entries where they are, with no copy of them made.
#[derive(serde::Serialize)]
struct Doc<'a> {
    #[serde(rename = "mcpServers")]
    servers: &'a Map<String, Value>,
}

/// Counts what is written to it, so the file's text can be made in a buffer of exactly its size: a buffer that grew would
/// leave each smaller copy of the text, values and all, behind in memory it gave back.
struct Count(usize);

impl std::io::Write for Count {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0 += b.len();
        Ok(b.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// The bytes `v` is written as in the file, counted with nothing of it kept. What cannot be written is taken for too big.
fn size_of(v: &impl serde::Serialize) -> usize {
    let mut n = Count(0);
    match serde_json::to_writer(&mut n, v) {
        Ok(()) => n.0,
        Err(_) => usize::MAX,
    }
}

impl Entries {
    pub fn new() -> Entries {
        Entries::default()
    }

    /// Adds server `name` with its whole `entry`, replacing one of that name (the later source wins, as Claude Code lets a
    /// folder's own server win over the person's everywhere). `false`, and nothing added, for an entry that is not an
    /// object, a name that is empty, long or not one line, and a full set.
    pub fn insert(&mut self, name: &str, entry: &Value) -> bool {
        if !self.takes(name, entry) {
            return false;
        }
        self.0.insert(name.to_string(), entry.clone());
        true
    }

    /// Whether [`Entries::insert`] would add `entry` under `name`.
    fn takes(&self, name: &str, entry: &Value) -> bool {
        let usable = !name.is_empty() && name.chars().count() <= MAX_NAME && !name.chars().any(char::is_control) && entry.is_object();
        usable && (self.0.len() < MAX_SERVERS || self.0.contains_key(name))
    }

    /// Adds the entries of `more` in the order given, each whole or not at all, while the file [`McpFile::write`] would make
    /// of them stays within its mebibyte and its [`MAX_SERVERS`], and gives back the names of those it left out, in that
    /// order. Nothing here already is pushed out or replaced to make room, so a name this holds is left out too: a session as
    /// an added account keeps its own servers whole, and the app's own go in what is left (`accounts::session_mcp`), where
    /// before one entry too many refused the whole file and the session had none of either. Each entry is taken, not copied,
    /// and one left out is wiped where it is.
    pub fn add_what_fits(&mut self, more: Vec<(String, Value)>) -> Vec<String> {
        // The file's text is `{"mcpServers":{...}}`, the entries joined by commas, each `"name":entry`: what one entry adds is
        // its name and its value as they are written, the colon between them, and a comma when another entry is already there.
        // Counted entry by entry, so the whole file is counted once and not again for each entry.
        let mut size = size_of(&Doc { servers: &self.0 });
        let mut left = Vec::new();
        for (name, mut entry) in more {
            let grows = size_of(&name).saturating_add(1).saturating_add(size_of(&entry)).saturating_add(usize::from(!self.0.is_empty()));
            if self.0.contains_key(&name) || !self.takes(&name, &entry) || size.saturating_add(grows) > MAX_BYTES {
                crate::mcp_servers::wipe(&mut entry);
                left.push(name);
                continue;
            }
            size += grows;
            self.0.insert(name, entry);
        }
        left
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.0.len()
    }

    #[cfg(test)]
    pub fn contains(&self, name: &str) -> bool {
        self.0.contains_key(name)
    }

    /// The servers' names in name order, never their entries.
    pub fn names(&self) -> Vec<&str> {
        let mut n: Vec<&str> = self.0.keys().map(String::as_str).collect();
        n.sort_unstable();
        n
    }

    /// One entry, for a test of where it came from. Nothing else reads a value back: they are only written.
    #[cfg(test)]
    pub(crate) fn entry(&self, name: &str) -> Option<&Value> {
        self.0.get(name)
    }
}

/// The files of the sessions of this app that are running, so a write's clean-up never takes one of them whatever its age.
static HELD: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// `~/.manut/mcp-config`.
pub fn folder(home: &Path) -> PathBuf {
    home.join(".manut").join(FOLDER)
}

/// One session's file: written by [`McpFile::write`], named on the command line by [`McpFile::join`], gone at
/// [`McpFile::remove`] (the session ended) or when dropped (the start was refused).
pub struct McpFile {
    path: Option<PathBuf>,
}

impl std::fmt::Debug for McpFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "McpFile({})", if self.path.is_some() { "kept" } else { "gone" })
    }
}

impl McpFile {
    /// Writes `entries` as `{"mcpServers": {...}}` for a session working in `project`, under `home`'s [`folder`]. `Ok(None)`
    /// when there is nothing to hand over (no entries, or a platform where the file cannot be made this user's alone).
    /// Refused when `~/.manut` or the folder is a link, when the folder would be inside the project (a home folder opened as
    /// a project), when it cannot be made this user's alone, and when the file would be over a mebibyte. A refusal is the
    /// caller's to take lightly: the session then starts without the servers, as before.
    pub fn write(home: &Path, project: &Path, entries: &Entries) -> Result<Option<McpFile>, String> {
        if entries.is_empty() || !cfg!(unix) {
            return Ok(None);
        }
        let manut = home.join(".manut");
        let dir = folder(home);
        for d in [&manut, &dir] {
            if d.is_symlink() {
                return Err(format!("{} is a link", d.display()));
            }
        }
        let real_home = home.canonicalize().map_err(|e| e.to_string())?;
        let project = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
        if real_home.join(".manut").join(FOLDER).starts_with(&project) {
            return Err("the app's own folder is inside the project".into());
        }
        let doc = Doc { servers: &entries.0 };
        let mut size = Count(0);
        serde_json::to_writer(&mut size, &doc).map_err(|e| e.to_string())?;
        if size.0 > MAX_BYTES {
            return Err("too many servers to hand over".into());
        }
        let mut body = zeroize::Zeroizing::new(Vec::with_capacity(size.0));
        serde_json::to_writer(&mut *body, &doc).map_err(|e| e.to_string())?;
        if !manut.is_dir() {
            fs::create_dir_all(&manut).map_err(|e| e.to_string())?;
        }
        if !dir.is_dir() {
            make_private_dir(&dir)?;
        }
        private_dir(&dir)?;
        sweep(&dir);
        let path = dir.join(format!("{}.json", mark()));
        let mut f = new_private_file(&path)?;
        use std::io::Write;
        if let Err(e) = f.write_all(&body) {
            let _ = fs::remove_file(&path);
            return Err(e.to_string());
        }
        if let Ok(mut held) = HELD.lock() {
            held.push(path.clone());
        }
        Ok(Some(McpFile { path: Some(path) }))
    }

    /// The file, while it is kept.
    #[cfg(test)]
    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Names this file on `argv`, Claude Code's command line, and says whether it did. `--mcp-config` takes several values
    /// separated by spaces (its help says so) and nothing says it may be given twice, so a flag already there (computer use's,
    /// `computer/hub.rs`) gets the path as one more of its values, after its own, and without one the flag is added at the
    /// end. Either way the next argument must be an option, as every one the app adds after it is, or Claude Code would take
    /// it for another config. Through a Windows `.cmd` shim (`through_cmd`) the path goes as [`crate::sessions::cmd_path_arg`]
    /// allows; one it refuses takes the file away and adds nothing.
    pub fn join(&mut self, argv: &mut Vec<OsString>, through_cmd: bool) -> bool {
        let Some(path) = self.path.clone() else { return false };
        let arg: OsString = if through_cmd {
            match crate::sessions::cmd_path_arg(&path.to_string_lossy()) {
                Ok(a) => a.into(),
                Err(_) => {
                    self.remove();
                    return false;
                }
            }
        } else {
            path.into_os_string()
        };
        match argv.iter().rposition(|a| a == "--mcp-config") {
            Some(flag) => {
                let mut end = flag + 1;
                while end < argv.len() && !argv[end].to_string_lossy().starts_with('-') {
                    end += 1;
                }
                argv.insert(end, arg);
            }
            None => {
                argv.push("--mcp-config".into());
                argv.push(arg);
            }
        }
        true
    }

    /// The session ended: the file goes. Again, it does nothing.
    pub fn remove(&mut self) {
        if let Some(p) = self.path.take() {
            let _ = fs::remove_file(&p);
            if let Ok(mut held) = HELD.lock() {
                held.retain(|h| *h != p);
            }
        }
    }
}

impl Drop for McpFile {
    fn drop(&mut self) {
        self.remove();
    }
}

/// Removes the `.json` files in `dir` that are over a day old and that no session of this app holds.
fn sweep(dir: &Path) {
    let held = HELD.lock().map(|h| h.clone()).unwrap_or_default();
    let Ok(list) = fs::read_dir(dir) else { return };
    for f in list.flatten() {
        let path = f.path();
        let old = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age > STALE);
        if old && f.file_type().is_ok_and(|t| t.is_file()) && path.extension().is_some_and(|x| x == "json") && !held.contains(&path) {
            let _ = fs::remove_file(path);
        }
    }
}

/// What the tests of the start paths (a chat, Buddy, a terminal) share: a made-up person's home, with an added Claude Code
/// account in it.
#[cfg(test)]
pub(crate) mod testing {
    use serde_json::json;
    use std::path::PathBuf;

    /// Planted in every server's entry: it must never reach a command line, a log or the page.
    pub(crate) const SECRET: &str = "ghp_PLANTED_secret_of_a_server_entry";

    /// A person's home (`<tmp>/<name>`), the folder `<home>/code/web-app`, and an added account `work` whose own
    /// `.claude.json` has `github`. The person's own Claude Code state is in a folder set for Claude Code on Settings ›
    /// Providers, so what a test reads never depends on the machine's own environment (a `CLAUDE_CONFIG_DIR` the test runner
    /// has). It holds `github` and `db` in the user scope and `local-only` in the local scope of the folder, so an added
    /// account's session there is handed `db` and `local-only`, and `github` stays the account's own. Returns the home, the
    /// folder, the account's folder and the environment a session of that account starts with.
    pub(crate) fn account_home(name: &str) -> (PathBuf, PathBuf, PathBuf, Vec<(String, String)>) {
        let home = std::env::temp_dir().join(format!("manut-own-servers-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let project = home.join("code/web-app");
        let acct = home.join(".manut/accounts/claude/work");
        let mine = home.join("own-claude");
        for d in [&project, &acct, &mine] {
            std::fs::create_dir_all(d).unwrap();
        }
        let (home, project, acct, mine) = (home.canonicalize().unwrap(), project.canonicalize().unwrap(), acct.canonicalize().unwrap(), mine.canonicalize().unwrap());
        let state = json!({
            "mcpServers": {
                "github": {"type": "http", "url": "https://x.example/mcp", "headers": {"Authorization": format!("Bearer {SECRET}")}},
                "db": {"command": "psql-mcp", "env": {"PGPASSWORD": SECRET}}
            },
            "projects": {project.to_string_lossy(): {"mcpServers": {"local-only": {"type": "sse", "url": format!("https://l.example/sse?key={SECRET}")}}}}
        });
        std::fs::write(mine.join(".claude.json"), state.to_string()).unwrap();
        std::fs::write(crate::providers::store_path(&home), json!({"version": 1, "agents": {"claude": {"home": mine}}}).to_string()).unwrap();
        std::fs::write(acct.join(".claude.json"), json!({"mcpServers": {"github": {"command": "the-accounts-own"}}}).to_string()).unwrap();
        let env = vec![("CLAUDE_CONFIG_DIR".to_string(), acct.to_string_lossy().into_owned())];
        (home, project, acct, env)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SECRET: &str = "ghp_SECRET_never_in_a_log_or_on_the_page";

    /// A fresh real folder under the temporary folder, as a person's home.
    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-mcpfile-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    fn entries() -> Entries {
        let mut e = Entries::new();
        assert!(e.insert("github", &json!({"type": "http", "url": "https://x.example/mcp", "headers": {"Authorization": format!("Bearer {SECRET}")}})));
        assert!(e.insert("db", &json!({"command": "psql-mcp", "args": ["--ro"], "env": {"PGPASSWORD": SECRET, "HOME_DIR": "${HOME}"}})));
        e
    }

    #[test]
    fn entries_hold_whole_objects_by_name_and_say_how_many_and_never_what() {
        let mut e = entries();
        assert_eq!((e.len(), e.names()), (2, vec!["db", "github"]));
        assert!(e.contains("db") && !e.contains("nope"));
        // the same name again replaces it: the later source wins
        assert!(e.insert("db", &json!({"command": "other"})));
        assert_eq!(e.len(), 2);
        // not an object, not a name, not one line
        for (name, entry) in [("a", json!("text")), ("a", json!(null)), ("a", json!(["x"])), ("", json!({})), ("a\nb", json!({})), (&"x".repeat(MAX_NAME + 1)[..], json!({}))] {
            assert!(!e.insert(name, &entry), "{name:?} {entry}");
        }
        assert_eq!(e.len(), 2);
        // a full set takes no new name, but a name it has can still be replaced
        let mut full = Entries::new();
        for i in 0..MAX_SERVERS {
            assert!(full.insert(&format!("s{i}"), &json!({})));
        }
        assert!(!full.insert("one-more", &json!({})) && full.insert("s0", &json!({"command": "x"})));
        assert_eq!(full.len(), MAX_SERVERS);
        // nothing of a value in what a log would print
        let said = format!("{:?}", entries());
        assert_eq!(said, "Entries(2 servers)");
        assert!(!said.contains(SECRET) && !said.contains("psql"));
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_this_users_alone_holds_the_entries_whole_and_goes_when_the_session_ends() {
        use std::os::unix::fs::PermissionsExt;
        let home = tmp("write");
        let project = tmp("write-project");
        let mut f = McpFile::write(&home, &project, &entries()).unwrap().expect("a file");
        let path = f.path().unwrap().to_path_buf();
        assert!(path.starts_with(folder(&home)) && path.extension().is_some_and(|x| x == "json"), "{path:?}");
        assert!(!path.starts_with(&project));
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(folder(&home)).unwrap().permissions().mode() & 0o777, 0o700);
        // Claude Code's own shape for a file of servers, each entry exactly as it was given
        let doc: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(doc["mcpServers"]["db"]["env"]["PGPASSWORD"], SECRET);
        assert_eq!(doc["mcpServers"]["db"]["env"]["HOME_DIR"], "${HOME}", "a variable is left for Claude Code to fill in");
        assert_eq!(doc["mcpServers"]["github"]["headers"]["Authorization"], format!("Bearer {SECRET}"));
        assert_eq!(doc.as_object().unwrap().len(), 1);
        // nothing of a value in what this prints
        assert_eq!(format!("{f:?}"), "McpFile(kept)");
        // the session ends: the file goes, once, and removing it again does nothing
        f.remove();
        assert!(!path.exists() && f.path().is_none());
        f.remove();
        assert_eq!(format!("{f:?}"), "McpFile(gone)");
        // a refused start drops it: the file goes with it
        let g = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        let kept = g.path().unwrap().to_path_buf();
        assert!(kept.exists());
        drop(g);
        assert!(!kept.exists());
        assert_eq!(fs::read_dir(folder(&home)).unwrap().count(), 0);
        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&project);
    }

    #[cfg(unix)]
    #[test]
    fn each_session_has_a_file_of_its_own_and_nothing_with_no_servers_makes_one() {
        let home = tmp("each");
        let project = tmp("each-project");
        let a = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        let b = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        assert_ne!(a.path(), b.path());
        assert_eq!(fs::read_dir(folder(&home)).unwrap().count(), 2);
        let empty = tmp("each-empty");
        assert!(McpFile::write(&empty, &project, &Entries::new()).unwrap().is_none());
        assert!(!empty.join(".manut").exists(), "no servers: no folder either");
        for d in [home, project, empty] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[cfg(unix)]
    #[test]
    fn it_never_writes_through_a_link_or_into_the_project_or_a_file_over_a_mebibyte() {
        let project = tmp("refuse-project");
        let elsewhere = tmp("refuse-elsewhere");
        // `~/.manut` is a link
        let home = tmp("refuse-link");
        std::os::unix::fs::symlink(&elsewhere, home.join(".manut")).unwrap();
        assert!(McpFile::write(&home, &project, &entries()).unwrap_err().contains("is a link"));
        assert_eq!(fs::read_dir(&elsewhere).unwrap().count(), 0);
        // the folder is a link
        let home2 = tmp("refuse-link2");
        fs::create_dir_all(home2.join(".manut")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, folder(&home2)).unwrap();
        assert!(McpFile::write(&home2, &project, &entries()).unwrap_err().contains("is a link"));
        assert_eq!(fs::read_dir(&elsewhere).unwrap().count(), 0);
        // a home folder opened as the project: the folder would be inside it
        let home3 = tmp("refuse-inside");
        assert!(McpFile::write(&home3, &home3, &entries()).unwrap_err().contains("inside the project"));
        assert!(!home3.join(".manut").exists());
        // a folder that is another user's or open to others is closed to them, not trusted as it is
        let home4 = tmp("refuse-open");
        fs::create_dir_all(folder(&home4)).unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(folder(&home4), fs::Permissions::from_mode(0o755)).unwrap();
            let f = McpFile::write(&home4, &project, &entries()).unwrap().unwrap();
            assert_eq!(fs::metadata(folder(&home4)).unwrap().permissions().mode() & 0o777, 0o700);
            drop(f);
        }
        // far too many bytes
        let home5 = tmp("refuse-big");
        let mut big = Entries::new();
        for i in 0..MAX_SERVERS {
            assert!(big.insert(&format!("s{i}"), &json!({"command": "x".repeat(MAX_BYTES / 50)})));
        }
        assert!(McpFile::write(&home5, &project, &big).unwrap_err().contains("too many"));
        assert!(!folder(&home5).exists(), "nothing was made for a file that was refused");
        for d in [project, elsewhere, home, home2, home3, home4, home5] {
            let _ = fs::remove_dir_all(d);
        }
    }

    /// What is here stays whole, and what is added goes in while the file still fits, to the very byte: an entry that makes the
    /// file exactly a mebibyte goes in and is written, one a byte longer is left out and named, and one after it that fits still
    /// goes in. A name already here, an entry that is not an object, and a new name past a full set are left out too.
    #[cfg(unix)]
    #[test]
    fn entries_added_while_they_fit_keep_what_is_there_and_name_what_is_left_out() {
        let home = tmp("fits");
        let project = tmp("fits-project");
        let filled = |pad: usize| {
            let mut e = entries();
            let base = size_of(&Doc { servers: &e.0 });
            // what `"b":{"command":"..."}` and its comma add, with `pad` bytes of command
            let room = MAX_BYTES - base - size_of(&"b") - 1 - 1 - size_of(&json!({"command": ""}));
            let left = e.add_what_fits(vec![("b".into(), json!({"command": "x".repeat(room + pad)})), ("small".into(), json!({"command": "s"}))]);
            (e, left)
        };
        // exactly a mebibyte with `b`: it goes in, and the file is written at that size
        let (exact, left) = filled(0);
        assert_eq!((left, exact.names()), (vec!["small".to_string()], vec!["b", "db", "github"]), "the small one after it no longer fits");
        let f = McpFile::write(&home, &project, &exact).unwrap().expect("a file of exactly a mebibyte");
        assert_eq!(fs::metadata(f.path().unwrap()).unwrap().len(), MAX_BYTES as u64);
        drop(f);
        // a byte longer: `b` is left out and named, what was there stays whole, and the small one after it goes in
        let (over, left) = filled(1);
        assert_eq!(left, ["b"]);
        assert_eq!(over.names(), ["db", "github", "small"]);
        assert_eq!(over.entry("github").unwrap()["headers"]["Authorization"], format!("Bearer {SECRET}"));
        assert!(McpFile::write(&home, &project, &over).unwrap().is_some());
        // a name already here is not replaced, and an entry that is not an object is not taken
        let mut e = entries();
        assert_eq!(e.add_what_fits(vec![("db".into(), json!({"command": "another"})), ("list".into(), json!(["x"])), ("ok".into(), json!({}))]), ["db", "list"]);
        assert_eq!((e.entry("db").unwrap()["command"].as_str(), e.names()), (Some("psql-mcp"), vec!["db", "github", "ok"]));
        // a full set takes no new name
        let mut full = Entries::new();
        for i in 0..MAX_SERVERS {
            assert!(full.insert(&format!("s{i}"), &json!({})));
        }
        assert_eq!(full.add_what_fits(vec![("one-more".into(), json!({}))]), ["one-more"]);
        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&project);
    }

    #[cfg(unix)]
    #[test]
    fn a_leftover_a_day_old_goes_with_the_next_write_but_a_file_a_session_holds_stays() {
        let home = tmp("sweep");
        let project = tmp("sweep-project");
        let dir = folder(&home);
        let live = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        let old = SystemTime::now() - 2 * STALE;
        let age = |p: &Path| fs::File::options().write(true).open(p).unwrap().set_modified(old).unwrap();
        // the session's own file is old too, and held: it stays
        age(live.path().unwrap());
        let (left, fresh, other) = (dir.join("left-by-a-crash.json"), dir.join("fresh.json"), dir.join("notes.txt"));
        for p in [&left, &fresh, &other] {
            fs::write(p, "{}").unwrap();
        }
        age(&left);
        age(&other);
        let next = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        assert!(!left.exists(), "a day-old leftover goes");
        assert!(fresh.exists() && other.exists(), "a new file and a file that is not a config stay");
        assert!(live.path().unwrap().exists(), "a file a session holds stays whatever its age");
        // once its session ends it is not held, and it is just a file
        let ended = live.path().unwrap().to_path_buf();
        drop(live);
        assert!(!ended.exists());
        drop(next);
        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&project);
    }

    fn args(a: &[&str]) -> Vec<OsString> {
        a.iter().map(OsString::from).collect()
    }

    #[cfg(unix)]
    #[test]
    fn the_file_goes_in_the_one_mcp_config_flag_and_the_next_argument_stays_an_option() {
        let home = tmp("join");
        let project = tmp("join-project");
        let mut f = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        let path = f.path().unwrap().to_string_lossy().into_owned();

        // no flag yet: it is added at the end
        let mut argv = args(&["claude", "-p", "--permission-mode", "default"]);
        assert!(f.join(&mut argv, false));
        assert_eq!(argv, args(&["claude", "-p", "--permission-mode", "default", "--mcp-config", &path]));

        // computer use's flag is there: the path is one more value of that flag, never a second flag
        let mut argv = args(&["claude", "--mcp-config", "{\"mcpServers\":{}}", "--plugin-dir", "/p", "--model=opus"]);
        assert!(f.join(&mut argv, false));
        assert_eq!(argv, args(&["claude", "--mcp-config", "{\"mcpServers\":{}}", &path, "--plugin-dir", "/p", "--model=opus"]));
        assert_eq!(argv.iter().filter(|a| *a == "--mcp-config").count(), 1);

        // a flag that is the last argument
        let mut argv = args(&["claude", "--mcp-config", "{}"]);
        assert!(f.join(&mut argv, false));
        assert_eq!(argv, args(&["claude", "--mcp-config", "{}", &path]));

        // nothing of a server's entry is on the command line, only the file's path
        let line = argv.iter().map(|a| a.to_string_lossy()).collect::<Vec<_>>().join(" ");
        assert!(!line.contains(SECRET) && !line.contains("psql"), "{line}");
        f.remove();
        // a file that is gone is not named
        let mut argv = args(&["claude"]);
        assert!(!f.join(&mut argv, false));
        assert_eq!(argv, args(&["claude"]));
        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&project);
    }

    #[cfg(unix)]
    #[test]
    fn through_a_cmd_shim_the_path_is_escaped_or_the_file_is_taken_away() {
        let project = tmp("cmd-project");
        // an `&` in the folder name is escaped as every path through cmd.exe is
        let home = tmp("cmd&home");
        let mut f = McpFile::write(&home, &project, &entries()).unwrap().unwrap();
        let mut argv = args(&["cmd.exe", "/c", "claude.cmd"]);
        assert!(f.join(&mut argv, true));
        assert!(argv.last().unwrap().to_string_lossy().contains("cmd^&home"), "{argv:?}");
        f.remove();
        // a `%` in it cannot be carried: nothing is added and the file goes
        let home2 = tmp("cmd%home");
        let mut g = McpFile::write(&home2, &project, &entries()).unwrap().unwrap();
        let kept = g.path().unwrap().to_path_buf();
        let mut argv = args(&["cmd.exe", "/c", "claude.cmd"]);
        assert!(!g.join(&mut argv, true));
        assert_eq!(argv, args(&["cmd.exe", "/c", "claude.cmd"]));
        assert!(!kept.exists());
        for d in [project, home, home2] {
            let _ = fs::remove_dir_all(d);
        }
    }
}
