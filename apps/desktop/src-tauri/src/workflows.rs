//! Workflows (item 77b): the files in `~/.manut/workflows/`, read for Settings › Workflows. A workflow is a JSON file the
//! person keeps there (its name, the project, the coding agent, the steps and an optional time); the page reads and checks
//! each one (`src/workflows/file.ts`) and runs it as a lane of its own, through the same chat start a person's own lane uses.
//!
//! The shell reads here, makes the folder when the page's Show folder asks for it, writes one NEW file when the form's
//! Save asks ([`write_new`], item 271), and replaces one file when the form's Save is an edit ([`replace`], item 271b), only
//! while that file is still the very text the form opened. Item 271c adds the page's Delete ([`remove`]) and Rename
//! ([`rename`]), each only while the file is still the text the card showed and never through a link. Nothing else deletes or
//! renames a file in the folder, so a file it cannot read stays exactly as the person left it, listed with the reason:
//!
//! - only the folder's own files are read: dot-files and subfolders are left alone, and so is a file whose name does not
//!   end in `.json` (a note or a README beside the workflows is not a workflow);
//! - a `.json` file is listed with a reason instead of its text when its name is not a plain one (`name`), when it is a link
//!   (`link`: never read through one, as the shell's own files are never written through one), when it is over 64 KB
//!   (`too_big`), when it cannot be read (`unreadable`) or when it is not UTF-8 text (`not_text`);
//! - at most 100 files are listed, in name order, and the rest are counted (`more`);
//! - a folder that is a link is not read at all (`state: link`).
//!
//! Item 91: a workflow's `project` is checked here when the person allows the workflow and again before every run
//! ([`project`]). A run starts only in the top folder of a git repository, written as its real path, that is not the home
//! folder, a disk's top, a folder that holds the home folder or the app's own folder, or anything inside the app's own folder.
//! The lane a run starts in is made from that repository (lane.rs), and what counts as inside the project for Kit's dial is
//! that folder, so a folder this check would let through could never be wider than one repository.
//!
//! Item 235: what the person allowed is kept here, in the shell's own file under the app's data folder
//! (`~/.manut/workflow-allow.json`), beside the workflows folder and never in it, as item 145 keeps lane scripts' allowances
//! (`lane_scripts.rs`). The page kept it in its web storage before, which any script in the page writes as easily as the page
//! does. Only the shell writes this file, and only what it checked itself ([`allow`]): the digest of a file's exact text as the
//! shell reads that file now, and the project's real path from its own check. And since item 235 a workflow's lane is made only
//! from the folder its run checked, looked at again once git has made the lane's folder (lane.rs `Start::checked`).

use std::io::Read;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::lane;

/// A workflow file is read only up to this size: a few steps of plain text are a few kilobytes.
pub const FILE_MAX: u64 = 64 * 1024;
/// At most this many files are listed.
pub const FILES_MAX: usize = 100;
/// A file name's length cap, in bytes.
const NAME_MAX: usize = 100;

/// What the folder is, as the page says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Read: its files are listed.
    Ok,
    /// Not made yet: no workflow exists.
    Missing,
    /// A link: not read, so nothing outside the app's own folder is taken for a workflow.
    Link,
    /// There, but the shell could not list it.
    Unreadable,
}

/// One `.json` file of the folder: its text, or why it was not read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct File {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<&'static str>,
}

/// The folder as the page is told it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Folder {
    pub path: String,
    pub state: State,
    pub files: Vec<File>,
    /// Files past [`FILES_MAX`], not listed.
    pub more: usize,
}

/// Where the workflows live: `~/.manut/workflows`.
pub fn folder(home: &Path) -> PathBuf {
    home.join(".manut").join("workflows")
}

/// A plain file name: a letter or digit first, then letters, digits, `.`, `_` and `-`, ending in `.json`.
fn plain_name(name: &str) -> bool {
    name.len() <= NAME_MAX
        && name.len() > ".json".len()
        && name.ends_with(".json")
        && name.bytes().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'_' || c == b'-')
}

/// One file's text, or why it is not read. Its metadata is read without following a link.
fn read_one(path: &Path, name: &str) -> Option<File> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    let why = |w: &'static str| Some(File { name: name.to_string(), text: None, why: Some(w) });
    if meta.file_type().is_symlink() {
        return why("link");
    }
    // a subfolder named `x.json`, a pipe or a device is not a file: left alone, as a subfolder is
    if !meta.is_file() {
        return None;
    }
    if !plain_name(name) {
        return why("name");
    }
    if meta.len() > FILE_MAX {
        return why("too_big");
    }
    let Ok(bytes) = std::fs::read(path) else {
        return why("unreadable");
    };
    // read again after the length check: a file that grew meanwhile is still held to the cap
    if bytes.len() as u64 > FILE_MAX {
        return why("too_big");
    }
    match String::from_utf8(bytes) {
        Ok(text) => Some(File { name: name.to_string(), text: Some(text), why: None }),
        Err(_) => why("not_text"),
    }
}

/// The folder's workflow files, read now. Reads only; nothing in the folder changes.
pub fn read(home: &Path) -> Folder {
    let dir = folder(home);
    let path = dir.to_string_lossy().into_owned();
    let out = |state: State| Folder { path: path.clone(), state, files: Vec::new(), more: 0 };
    match std::fs::symlink_metadata(&dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return out(State::Missing),
        Err(_) => return out(State::Unreadable),
        Ok(m) if m.file_type().is_symlink() => return out(State::Link),
        Ok(m) if !m.is_dir() => return out(State::Unreadable),
        Ok(_) => {}
    }
    // the app's own folder is read only when no part of it is a link either
    if std::fs::symlink_metadata(home.join(".manut")).is_ok_and(|m| m.file_type().is_symlink()) {
        return out(State::Link);
    }
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return out(State::Unreadable);
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.') && n.to_ascii_lowercase().ends_with(".json"))
        .collect();
    names.sort();
    let mut folder = out(State::Ok);
    for name in names {
        let Some(file) = read_one(&dir.join(&name), &name) else { continue };
        if folder.files.len() >= FILES_MAX {
            folder.more += 1;
        } else {
            folder.files.push(file);
        }
    }
    folder
}

/// The page's Show folder: the folder made when it is not there yet (never through a link), and its path.
pub fn make(home: &Path) -> Result<PathBuf, String> {
    let manut = home.join(".manut");
    let dir = folder(home);
    for p in [&manut, &dir] {
        if std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err("link".to_string());
        }
    }
    std::fs::create_dir_all(&dir).map_err(|_| "unwritable".to_string())?;
    Ok(dir)
}

/// Writes `text` to a temporary dot-file in `dir` and answers its path. A dot-file name is never listed, so a leftover of a
/// crash is never read as a workflow. The name is unique to this call (process id and a counter), so two saves of the same
/// workflow at once never share a file, and `create_new` then fails only on a leftover that is not ours: a failure to make the
/// file removes nothing, and a failure after it was made removes only the file this call made.
fn stage(dir: &Path, name: &str, text: &str) -> std::io::Result<PathBuf> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = dir.join(format!(".{name}.{}.{n}.tmp", std::process::id()));
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(&tmp)?;
    if let Err(e) = std::io::Write::write_all(&mut f, text.as_bytes()) {
        drop(f);
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(tmp)
}

/// The form's Save (item 271): writes a NEW workflow file `name` holding `text`, and answers its path. It never replaces,
/// renames or deletes a file: the text goes to a temporary file first and is then hard-linked to its name, which fails when
/// the name is taken, so a person's own file is never overwritten, not even by a race, and the folder never holds a
/// half-written workflow. Nothing here allows the workflow to run: the file is read and checked like any other, and the person
/// still reads its steps and allows it (item 91). Codes: `name`, `too_big`, `link`, `exists`, `unwritable`.
pub fn write_new(home: &Path, name: &str, text: &str) -> Result<PathBuf, &'static str> {
    if !plain_name(name) {
        return Err("name");
    }
    if text.len() as u64 > FILE_MAX {
        return Err("too_big");
    }
    let dir = make(home).map_err(|e| if e == "link" { "link" } else { "unwritable" })?;
    let dst = dir.join(name);
    if std::fs::symlink_metadata(&dst).is_ok() {
        return Err("exists");
    }
    let linked = stage(&dir, name, text).and_then(|tmp| {
        let r = std::fs::hard_link(&tmp, &dst);
        let _ = std::fs::remove_file(&tmp);
        r
    });
    match linked {
        Ok(()) => Ok(dst),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err("exists"),
        Err(_) => Err("unwritable"),
    }
}

/// The form's Save when it edits a workflow (item 271b): replaces the file `name` with `text`, and answers its path, but only
/// while the file on disk is still the text whose SHA-256 (lowercase hex) is `was`, the digest the page drew the card from.
/// So an edit never overwrites a change made by the person's editor or another program since the card was read, and a file
/// that is not there, a link or not a plain file is never made or followed here. The text goes to a temporary dot-file and is
/// renamed over the name, so a reader sees the old file or the new one, never half of one. Codes: `name`, `too_big`, `link`,
/// `missing`, `changed`, `unwritable`. Nothing here allows the new text to run: its digest is not the one the person allowed.
pub fn replace(home: &Path, name: &str, text: &str, was: &str) -> Result<PathBuf, &'static str> {
    if !plain_name(name) {
        return Err("name");
    }
    if text.len() as u64 > FILE_MAX {
        return Err("too_big");
    }
    let (dir, dst) = unchanged(home, name, was)?;
    let tmp = stage(&dir, name, text).map_err(|_| "unwritable")?;
    if std::fs::rename(&tmp, &dst).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err("unwritable");
    }
    Ok(dst)
}

/// The folder and the path of the file `name`, once it is found to be a plain file, never reached through a link, whose text
/// still has the SHA-256 `was`. The one check [`replace`], [`remove`] and [`rename`] share, so none of them can act on a file
/// the person has not looked at in its present text. Codes: `link`, `missing`, `changed`, `unwritable`.
fn unchanged(home: &Path, name: &str, was: &str) -> Result<(PathBuf, PathBuf), &'static str> {
    let dir = folder(home);
    for p in [home.join(".manut"), dir.clone()] {
        if std::fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err("link");
        }
    }
    let dst = dir.join(name);
    let meta = std::fs::symlink_metadata(&dst).map_err(|_| "missing")?;
    if meta.file_type().is_symlink() {
        return Err("link");
    }
    if !meta.is_file() {
        return Err("missing");
    }
    // Read at most one byte past the cap: a file swapped for a huge one after the card was drawn must not be loaded whole
    // just to be refused as changed.
    let mut now = Vec::new();
    std::fs::File::open(&dst)
        .and_then(|f| f.take(FILE_MAX + 1).read_to_end(&mut now))
        .map_err(|_| "unwritable")?;
    if now.len() as u64 > FILE_MAX || sha2::Sha256::digest(&now).iter().map(|b| format!("{b:02x}")).collect::<String>() != was {
        return Err("changed");
    }
    Ok((dir, dst))
}

/// The page's Delete (item 271c): removes the workflow file `name`, only while it is still the text whose SHA-256 is `was`, the
/// digest the card was drawn from, so a file the person's editor or an agent changed since is never deleted unread. Then the
/// file's allowance goes too, so a file written under that name again is never allowed by it (an allowance is bound to a digest
/// as well, so this is a second guard). When the allowance record cannot be changed the file is still gone and the answer is
/// still Ok: the allowance of a file that is not there runs nothing. Codes: `name`, `link`, `missing`, `changed`, `unwritable`.
pub fn remove(home: &Path, name: &str, was: &str) -> Result<(), &'static str> {
    if !plain_name(name) {
        return Err("name");
    }
    let (_, dst) = unchanged(home, name, was)?;
    std::fs::remove_file(&dst).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { "missing" } else { "unwritable" })?;
    let _ = disallow(home, name);
    Ok(())
}

/// The page's Rename (item 271c): moves the workflow file `from` to the name `to`, only while `from` is still the text whose
/// SHA-256 is `was`, and answers the new path. The new name is hard-linked to the file first, which fails when the name is taken
/// (`exists`), so a person's own file is never overwritten, not even by a race, and the old name is removed only after the new
/// one stands: a failure leaves the file under its old name, or under both for a moment, never under none. The text is not
/// changed, so its digest is the same, but an allowance is kept by file name: the old name's goes and the new name has none, so
/// the person allows it again under its new name. Codes: `name`, `exists`, `link`, `missing`, `changed`, `unwritable`.
pub fn rename(home: &Path, from: &str, to: &str, was: &str) -> Result<PathBuf, &'static str> {
    if !plain_name(from) || !plain_name(to) || from == to {
        return Err("name");
    }
    let (dir, src) = unchanged(home, from, was)?;
    let dst = dir.join(to);
    if std::fs::symlink_metadata(&dst).is_ok() {
        return Err("exists");
    }
    match std::fs::hard_link(&src, &dst) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err("exists"),
        Err(_) => return Err("unwritable"),
    }
    if std::fs::remove_file(&src).is_err() {
        // only the link this call made is taken back, so the file stays under the name the person knows
        let _ = std::fs::remove_file(&dst);
        return Err("unwritable");
    }
    let _ = disallow(home, from);
    Ok(dst)
}

/// The longest project path read.
const PROJECT_MAX: usize = 1024;

/// `p` without Windows' verbatim prefix (`\\?\C:\...`), which `canonicalize` adds there, so it compares with a path as written.
fn plain(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            if rest.as_bytes().get(1) == Some(&b':') {
                return PathBuf::from(rest.to_string());
            }
        }
    }
    p
}

/// Whether `p` is the top of a disk: no folder above it, or one on another disk (a volume's own top folder, where a disk is
/// mounted). A folder that cannot be read is taken as one.
fn disk_top(p: &Path) -> bool {
    let Some(parent) = p.parent() else { return true };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (std::fs::metadata(p), std::fs::metadata(parent)) {
            (Ok(a), Ok(b)) => a.dev() != b.dev(),
            _ => true,
        }
    }
    // elsewhere only a drive's own top is known for one (no folder above it, above)
    #[cfg(not(unix))]
    {
        let _ = parent;
        false
    }
}

/// Whether the workflow's project `written` is a folder a run may start in, checked as it is now: its real path, or a short
/// code the page says in words (`src/workflows/words.ts`):
///
/// - `missing`: not an absolute path written plainly, not there, or not a folder.
/// - `link`: a link on the way to it, or letters the disk writes differently: the path written must be its real path, so the
///   folder allowed is the folder that runs, and it cannot be pointed somewhere else later.
/// - `too_broad`: the disk's top or another disk's top, the home folder, or a folder that holds the home folder or the app's
///   own folder (`~/.manut`, wherever it really is).
/// - `app_folder`: inside the app's own folder, or a lane's working folder made under a folder the person chose.
/// - `not_repo`: not the top folder of a git repository (no `.git` in it, or git says its top is another folder).
/// - `no_git`: git is not installed, so no lane can be made.
///
/// git is asked only `rev-parse --show-toplevel`, as the app's own automatic work runs it (no hook, no file monitor, no
/// `ext::` remote): a program the repository names never runs.
pub fn project(home: &Path, written: &str) -> Result<String, &'static str> {
    let path = Path::new(written);
    // a `.` or `..` part is refused as written (Rust's own reading of a path drops a `.` in the middle)
    let dotted = written.split(['/', '\\']).any(|x| x == "." || x == "..");
    if written.is_empty() || written.len() > PROJECT_MAX || written.chars().any(char::is_control) || dotted || !path.is_absolute() || path.components().any(|c| !matches!(c, Component::RootDir | Component::Prefix(_) | Component::Normal(_))) {
        return Err("missing");
    }
    let real = plain(std::fs::canonicalize(path).map_err(|_| "missing")?);
    if !real.is_dir() {
        return Err("missing");
    }
    // compared part by part: a written path that only ends in a separator is the same folder
    if real != path {
        return Err("link");
    }
    let home_real = plain(std::fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf()));
    let own = home_real.join(".manut");
    let own_real = plain(std::fs::canonicalize(&own).unwrap_or_else(|_| own.clone()));
    if disk_top(&real) || home_real.starts_with(&real) || own_real.starts_with(&real) {
        return Err("too_broad");
    }
    if real.starts_with(&own) || real.starts_with(&own_real) || lane::in_a_lane(home, &real) || lane::in_a_lane(&home_real, &real) {
        return Err("app_folder");
    }
    // git's own folder or file (a linked worktree's) right in it: anything deeper inside a repository is not its top
    if std::fs::symlink_metadata(real.join(".git")).is_err() {
        return Err("not_repo");
    }
    let git = lane::Git::automatic(home).map_err(|_| "no_git")?;
    let ran = git.run(&real, &["rev-parse", "--show-toplevel"]).map_err(|_| "not_repo")?;
    let top = ran.out.lines().next().unwrap_or("").trim();
    if ran.code != Some(0) || top.is_empty() || std::fs::canonicalize(top).map(plain).ok().as_deref() != Some(real.as_path()) {
        return Err("not_repo");
    }
    Ok(real.to_string_lossy().into_owned())
}

/// The allowances' file, in the app's own folder: never in the workflows folder, so nothing that writes a workflow file can
/// write its allowance too.
pub const ALLOW_FILE: &str = "workflow-allow.json";
/// At most this many files keep an allowance; the oldest goes first. The folder lists at most [`FILES_MAX`] files.
const ALLOWED_MAX: usize = 200;
/// The largest record read: [`ALLOWED_MAX`] allowances of the longest project path are about a quarter of it.
const ALLOW_BYTES: u64 = 1024 * 1024;
/// One change to the record at a time, so two presses never lose each other's allowance.
static ALLOW_WRITING: Mutex<()> = Mutex::new(());
/// The lock file beside the record, which every change to the record holds too ([`allow_turn`]). Two of the app's processes on
/// one home (a second copy started other than from its icon, or two builds of the app) each read the record, change it and
/// write it whole, so without it one could write back an allowance the other had just stopped (CodeRabbit on #280). Reading
/// needs no lock: the record is always replaced whole, never written in place.
const ALLOW_LOCK: &str = "workflow-allow.lock";
/// How long a change waits while another process changes the record, which takes it a moment.
const ALLOW_WAIT: Duration = Duration::from_secs(5);

/// What the person allowed for one file (the page's `src/workflows/allow.ts` reads the same shape).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Allowance {
    /// SHA-256 of the file's exact text when the person allowed it, lowercase hex.
    pub digest: String,
    /// The project folder's real path then, as [`project`] answered it.
    pub project: String,
    /// When, in ms since 1970.
    pub at: u64,
}

/// Where the record is: `~/.manut/workflow-allow.json`.
pub fn allow_path(home: &Path) -> PathBuf {
    home.join(".manut").join(ALLOW_FILE)
}

/// SHA-256 of `text`'s UTF-8 bytes as lowercase hex, as the page's `file.ts` `digest` is.
fn digest_of(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn digest_ok(d: &str) -> bool {
    d.len() == 64 && d.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Whether `a` is exactly an allowance for `file`: a name the folder lists, a digest, and a project written as an absolute path.
fn allowance_ok(file: &str, a: &Allowance) -> bool {
    plain_name(file) && digest_ok(&a.digest) && !a.project.is_empty() && a.project.len() <= PROJECT_MAX && !a.project.chars().any(char::is_control) && Path::new(&a.project).is_absolute()
}

/// The allowances as kept. No record is none. A damaged one (not a map of allowances, or too big) allows nothing, and the next
/// Allow writes a new one, as the keychain items' readers treat a damaged item; an entry that is not exactly an allowance is
/// left out. Err(`allow_store`) when the record or the app's folder is a link or not what it should be, or cannot be read: a
/// record is never read or written through a link, and a record that cannot be read allows nothing.
pub fn allowances(home: &Path) -> Result<BTreeMap<String, Allowance>, &'static str> {
    if fs::symlink_metadata(home.join(".manut")).is_ok_and(|m| !m.is_dir()) {
        return Err("allow_store");
    }
    let p = allow_path(home);
    let md = match fs::symlink_metadata(&p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(_) => return Err("allow_store"),
        Ok(m) => m,
    };
    if !md.is_file() {
        return Err("allow_store");
    }
    if md.len() > ALLOW_BYTES {
        return Ok(BTreeMap::new());
    }
    let bytes = fs::read(&p).map_err(|_| "allow_store")?;
    let Ok(all) = serde_json::from_slice::<BTreeMap<String, serde_json::Value>>(&bytes) else { return Ok(BTreeMap::new()) };
    Ok(all.into_iter().filter_map(|(file, v)| serde_json::from_value::<Allowance>(v).ok().filter(|a| allowance_ok(&file, a)).map(|a| (file, a))).collect())
}

/// Writes `all`, its newest [`ALLOWED_MAX`] kept, for this account only and whole (beside the record first, then moved over it),
/// never through a link: the app's folder is made as the lanes' folders are, and refused when it is a link or a file.
fn save(home: &Path, all: BTreeMap<String, Allowance>) -> Result<(), &'static str> {
    lane::own_dir(&home.join(".manut")).map_err(|_| "allow_store")?;
    let p = allow_path(home);
    if fs::symlink_metadata(&p).is_ok_and(|m| !m.is_file()) {
        return Err("allow_store");
    }
    let mut list: Vec<(String, Allowance)> = all.into_iter().collect();
    if list.len() > ALLOWED_MAX {
        list.sort_by(|a, b| b.1.at.cmp(&a.1.at).then_with(|| a.0.cmp(&b.0)));
        list.truncate(ALLOWED_MAX);
    }
    let kept: BTreeMap<String, Allowance> = list.into_iter().collect();
    let bytes = serde_json::to_vec(&kept).map_err(|_| "allow_store")?;
    crate::lane_land::write_private(&p, &bytes).map_err(|_| "allow_store")
}

/// The record's lock file ([`ALLOW_LOCK`]), locked until the answer is dropped, after waiting at most `wait` for another process
/// to let go of it. The lock is the system's on the open file (`flock`, or `LockFileEx` on Windows), so it goes with the process
/// however that ends. The file is made in the app's folder as [`save`] makes the record, and never opened through a link.
/// Err(`allow_store`) when it cannot be had in time: the record is then not changed.
fn allow_turn(home: &Path, wait: Duration) -> Result<fs::File, &'static str> {
    lane::own_dir(&home.join(".manut")).map_err(|_| "allow_store")?;
    let p = home.join(".manut").join(ALLOW_LOCK);
    if fs::symlink_metadata(&p).is_ok_and(|m| !m.is_file()) {
        return Err("allow_store");
    }
    let mut open = fs::OpenOptions::new();
    open.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let file = open.open(&p).map_err(|_| "allow_store")?;
    let until = Instant::now() + wait;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(fs::TryLockError::WouldBlock) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            Err(_) => return Err("allow_store"),
        }
    }
}

/// One workflow file's text, as [`read`] would list it now; None when it would list the file with a reason, or not at all.
fn read_text(home: &Path, name: &str) -> Option<String> {
    let real_dir = |p: &Path| fs::symlink_metadata(p).is_ok_and(|m| m.is_dir());
    if !real_dir(&home.join(".manut")) || !real_dir(&folder(home)) {
        return None;
    }
    read_one(&folder(home).join(name), name)?.text
}

/// "Allow this workflow to run": the person allowed `file` as the text whose digest is `digest` (the text the card drew), in the
/// project `written` (the card's, as the page read it from that text). The shell reads the file again and hashes it itself, so
/// what is kept is the digest of text the folder holds now, and checks the project itself ([`project`]) and keeps its real path,
/// so a page can ask for an allowance but cannot record one of its own making. Err: `changed` (the file is not that text now, or
/// not a file the folder lists), the project's own code, or `allow_store`.
pub fn allow(home: &Path, file: &str, digest: &str, written: &str, at: u64) -> Result<Allowance, &'static str> {
    if !plain_name(file) || !digest_ok(digest) {
        return Err("changed");
    }
    let text = read_text(home, file).ok_or("changed")?;
    if digest_of(&text) != digest {
        return Err("changed");
    }
    let real = project(home, written)?;
    let a = Allowance { digest: digest.to_string(), project: real, at };
    let _turn = ALLOW_WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let _held = allow_turn(home, ALLOW_WAIT)?;
    let mut all = allowances(home)?;
    all.insert(file.to_string(), a.clone());
    save(home, all)?;
    Ok(a)
}

/// "Stop allowing": `file` is not allowed again until the person allows it again. A file with no allowance changes nothing.
pub fn disallow(home: &Path, file: &str) -> Result<(), &'static str> {
    let _turn = ALLOW_WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let _held = allow_turn(home, ALLOW_WAIT)?;
    let mut all = allowances(home)?;
    if all.remove(file).is_none() {
        return Ok(());
    }
    save(home, all)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Home(PathBuf);
    impl Home {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!("manut-workflows-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            Home(p)
        }
        fn dir(&self) -> PathBuf {
            let d = folder(&self.0);
            std::fs::create_dir_all(&d).unwrap();
            d
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn names(f: &Folder) -> Vec<(&str, Option<&str>)> {
        f.files.iter().map(|x| (x.name.as_str(), x.why)).collect()
    }

    #[test]
    fn a_folder_that_is_not_there_is_missing_and_nothing_is_made_by_reading_it() {
        let h = Home::new("missing");
        let f = read(&h.0);
        assert_eq!(f.state, State::Missing);
        assert!(f.files.is_empty());
        assert!(!folder(&h.0).exists());
        assert_eq!(f.path, folder(&h.0).to_string_lossy());
    }

    #[test]
    fn reads_the_json_files_in_name_order_and_leaves_everything_else_alone() {
        let h = Home::new("order");
        let d = h.dir();
        std::fs::write(d.join("b-nightly.json"), "{\"name\":\"B\"}").unwrap();
        std::fs::write(d.join("a.json"), "{}").unwrap();
        std::fs::write(d.join("README.md"), "notes").unwrap();
        std::fs::write(d.join(".hidden.json"), "{}").unwrap();
        std::fs::create_dir_all(d.join("helpers.json")).unwrap();
        std::fs::create_dir_all(d.join("sub")).unwrap();
        std::fs::write(d.join("sub").join("c.json"), "{}").unwrap();
        let f = read(&h.0);
        assert_eq!(f.state, State::Ok);
        assert_eq!(names(&f), vec![("a.json", None), ("b-nightly.json", None)]);
        assert_eq!(f.files[1].text.as_deref(), Some("{\"name\":\"B\"}"));
        assert_eq!(f.more, 0);
    }

    #[test]
    fn says_why_a_file_is_not_read_and_never_changes_it() {
        let h = Home::new("why");
        let d = h.dir();
        std::fs::write(d.join("my flow.json"), "{}").unwrap();
        std::fs::write(d.join("big.json"), vec![b' '; FILE_MAX as usize + 1]).unwrap();
        std::fs::write(d.join("latin.json"), [0xff, 0xfe, 0x00]).unwrap();
        std::fs::write(d.join("ok.json"), "{}").unwrap();
        let f = read(&h.0);
        assert_eq!(names(&f), vec![("big.json", Some("too_big")), ("latin.json", Some("not_text")), ("my flow.json", Some("name")), ("ok.json", None)]);
        assert!(f.files.iter().filter(|x| x.why.is_some()).all(|x| x.text.is_none()));
        // every file is as it was
        assert_eq!(std::fs::read(d.join("latin.json")).unwrap(), vec![0xff, 0xfe, 0x00]);
        assert_eq!(std::fs::metadata(d.join("big.json")).unwrap().len(), FILE_MAX + 1);
        assert!(d.join("my flow.json").exists());
    }

    #[cfg(unix)]
    #[test]
    fn never_reads_through_a_link() {
        let h = Home::new("link");
        let d = h.dir();
        let elsewhere = h.0.join("elsewhere.json");
        std::fs::write(&elsewhere, "{\"secret\":1}").unwrap();
        std::os::unix::fs::symlink(&elsewhere, d.join("linked.json")).unwrap();
        let f = read(&h.0);
        assert_eq!(names(&f), vec![("linked.json", Some("link"))]);
        assert!(f.files[0].text.is_none());

        // a folder that is a link is not read at all
        let h2 = Home::new("linkdir");
        let real = h2.0.join("real");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("a.json"), "{}").unwrap();
        std::fs::create_dir_all(h2.0.join(".manut")).unwrap();
        std::os::unix::fs::symlink(&real, folder(&h2.0)).unwrap();
        let f2 = read(&h2.0);
        assert_eq!(f2.state, State::Link);
        assert!(f2.files.is_empty());
        assert_eq!(make(&h2.0), Err("link".to_string()));
    }

    #[test]
    fn lists_at_most_a_hundred_files_and_counts_the_rest() {
        let h = Home::new("many");
        let d = h.dir();
        for i in 0..(FILES_MAX + 3) {
            std::fs::write(d.join(format!("w{i:03}.json")), "{}").unwrap();
        }
        let f = read(&h.0);
        assert_eq!(f.files.len(), FILES_MAX);
        assert_eq!(f.more, 3);
        assert_eq!(f.files[0].name, "w000.json");
    }

    #[test]
    fn show_folder_makes_the_folder_once() {
        let h = Home::new("make");
        let made = make(&h.0).unwrap();
        assert_eq!(made, folder(&h.0));
        assert!(made.is_dir());
        // again: the same folder, nothing else
        assert_eq!(make(&h.0).unwrap(), made);
        assert_eq!(read(&h.0).state, State::Ok);
    }

    #[test]
    fn two_saves_of_one_name_at_once_leave_one_file_and_one_refusal() {
        for round in 0..20 {
            let h = Home::new(&format!("race{round}"));
            let home = h.0.clone();
            let go = |text: &'static str| {
                let home = home.clone();
                std::thread::spawn(move || write_new(&home, "a.json", text))
            };
            let (a, b) = (go("{\"name\":\"A\"}"), go("{\"name\":\"B\"}"));
            let mut got = [a.join().unwrap().is_ok(), b.join().unwrap().is_ok()];
            got.sort();
            // exactly one wins, the other is told the name is taken (never "unwritable"), and no temporary file is left
            assert_eq!(got, [false, true], "round {round}");
            assert_eq!(std::fs::read_dir(folder(&h.0)).unwrap().count(), 1);
        }
    }

    #[test]
    fn save_writes_a_new_file_and_never_replaces_one() {
        let h = Home::new("write");
        let text = "{\"name\":\"A\"}\n";
        let path = write_new(&h.0, "a.json", text).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), text);
        // the folder was made, and holds the file only: no temporary leftover
        assert_eq!(names(&read(&h.0)), vec![("a.json", None)]);
        assert_eq!(std::fs::read_dir(folder(&h.0)).unwrap().count(), 1);
        // a second save under the same name is refused and the first text stays
        assert_eq!(write_new(&h.0, "a.json", "other"), Err("exists"));
        assert_eq!(std::fs::read_to_string(folder(&h.0).join("a.json")).unwrap(), text);
    }

    #[test]
    fn save_refuses_a_bad_name_and_a_file_over_the_cap() {
        let h = Home::new("write-bad");
        for bad in ["a.txt", ".a.json", "../a.json", "a/b.json", "a b.json", ".json", ""] {
            assert_eq!(write_new(&h.0, bad, "{}"), Err("name"), "{bad}");
        }
        assert_eq!(write_new(&h.0, "big.json", &"x".repeat(FILE_MAX as usize + 1)), Err("too_big"));
        assert!(!folder(&h.0).exists(), "a refused save makes nothing");
    }

    #[cfg(unix)]
    #[test]
    fn save_never_writes_through_a_link() {
        let h = Home::new("write-link");
        let real = h.0.join("elsewhere");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::create_dir_all(h.0.join(".manut")).unwrap();
        std::os::unix::fs::symlink(&real, folder(&h.0)).unwrap();
        assert_eq!(write_new(&h.0, "a.json", "{}"), Err("link"));
        assert_eq!(std::fs::read_dir(&real).unwrap().count(), 0);
        // a link where the file would go is a name that is taken
        std::fs::remove_file(folder(&h.0)).unwrap();
        let dir = h.dir();
        std::os::unix::fs::symlink(h.0.join("nowhere"), dir.join("b.json")).unwrap();
        assert_eq!(write_new(&h.0, "b.json", "{}"), Err("exists"));
    }

    #[test]
    fn an_edit_replaces_a_file_only_while_it_is_the_text_the_card_was_read_from() {
        use sha2::Digest;
        let hex = |t: &str| sha2::Sha256::digest(t.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>();
        let h = Home::new("replace");
        write_new(&h.0, "a.json", "old\n").unwrap();
        let path = replace(&h.0, "a.json", "new\n", &hex("old\n")).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), "new\n");
        // no temporary leftover
        assert_eq!(std::fs::read_dir(folder(&h.0)).unwrap().count(), 1);
        // the file was changed elsewhere since the card was read: refused, and that text stays
        assert_eq!(replace(&h.0, "a.json", "third\n", &hex("old\n")), Err("changed"));
        assert_eq!(std::fs::read_to_string(folder(&h.0).join("a.json")).unwrap(), "new\n");
        // a file that is not there is never made by an edit
        assert_eq!(replace(&h.0, "b.json", "x", &hex("")), Err("missing"));
        assert!(!folder(&h.0).join("b.json").exists());
    }

    #[test]
    fn a_save_never_removes_a_staging_file_it_did_not_make() {
        use sha2::Digest;
        let h = Home::new("staging");
        let dir = h.dir();
        // what a save of the same name in this process, still in flight, would hold under the old shared name
        let other = dir.join(format!(".a.json.{}.tmp", std::process::id()));
        std::fs::write(&other, "in flight").unwrap();
        let path = write_new(&h.0, "a.json", "one").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "one");
        let was = sha2::Sha256::digest(b"one").iter().map(|b| format!("{b:02x}")).collect::<String>();
        replace(&h.0, "a.json", "two", &was).unwrap();
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "in flight");
    }

    #[test]
    fn an_edit_refuses_a_bad_name_and_a_file_over_the_cap() {
        let h = Home::new("replace-bad");
        write_new(&h.0, "a.json", "old").unwrap();
        for bad in ["a.txt", ".a.json", "../a.json", "a/b.json", ""] {
            assert_eq!(replace(&h.0, bad, "{}", "0"), Err("name"), "{bad}");
        }
        assert_eq!(replace(&h.0, "a.json", &"x".repeat(FILE_MAX as usize + 1), "0"), Err("too_big"));
        assert_eq!(std::fs::read_to_string(folder(&h.0).join("a.json")).unwrap(), "old");
    }

    #[test]
    fn an_edit_refuses_a_file_swapped_for_one_over_the_cap_as_changed() {
        let h = Home::new("replace-swapped-big");
        write_new(&h.0, "a.json", "old").unwrap();
        std::fs::write(folder(&h.0).join("a.json"), "x".repeat(FILE_MAX as usize + 10)).unwrap();
        assert_eq!(replace(&h.0, "a.json", "new", "0"), Err("changed"));
    }

    #[cfg(unix)]
    #[test]
    fn an_edit_never_follows_a_link() {
        use sha2::Digest;
        let h = Home::new("replace-link");
        let dir = h.dir();
        let real = h.0.join("elsewhere.json");
        std::fs::write(&real, "keep").unwrap();
        std::os::unix::fs::symlink(&real, dir.join("l.json")).unwrap();
        let was: String = sha2::Sha256::digest(b"keep").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(replace(&h.0, "l.json", "x", &was), Err("link"));
        assert_eq!(std::fs::read_to_string(&real).unwrap(), "keep");
        // a folder that is a link is not written in
        std::fs::remove_dir_all(&dir).unwrap();
        std::os::unix::fs::symlink(h.0.join("nowhere"), &dir).unwrap();
        assert_eq!(replace(&h.0, "l.json", "x", &was), Err("link"));
    }

    fn hex_of(t: &str) -> String {
        digest_of(t)
    }

    /// An allowance the shell kept for `file`, as `allow` would have written it, without needing a repository to check.
    fn keep_allowance(h: &Home, file: &str, text: &str) {
        let mut all = allowances(&h.0).unwrap();
        all.insert(file.to_string(), Allowance { digest: hex_of(text), project: "/p/q".to_string(), at: 1 });
        save(&h.0, all).unwrap();
    }

    #[test]
    fn a_delete_removes_a_file_only_while_it_is_the_text_the_card_was_read_from_and_drops_its_allowance() {
        let h = Home::new("remove");
        write_new(&h.0, "a.json", "old\n").unwrap();
        write_new(&h.0, "b.json", "other\n").unwrap();
        keep_allowance(&h, "a.json", "old\n");
        keep_allowance(&h, "b.json", "other\n");
        // changed elsewhere since the card was read: refused, and the file stays
        assert_eq!(remove(&h.0, "a.json", &hex_of("older\n")), Err("changed"));
        assert!(folder(&h.0).join("a.json").exists());
        assert!(allowances(&h.0).unwrap().contains_key("a.json"));
        // the text the card showed: gone, with its allowance and no other file's
        assert_eq!(remove(&h.0, "a.json", &hex_of("old\n")), Ok(()));
        assert!(!folder(&h.0).join("a.json").exists());
        assert_eq!(allowances(&h.0).unwrap().keys().collect::<Vec<_>>(), vec!["b.json"]);
        // a second delete of the same file is told it is not there, and nothing else changes
        assert_eq!(remove(&h.0, "a.json", &hex_of("old\n")), Err("missing"));
        assert_eq!(std::fs::read_to_string(folder(&h.0).join("b.json")).unwrap(), "other\n");
        // no temporary leftover
        assert_eq!(std::fs::read_dir(folder(&h.0)).unwrap().count(), 1);
    }

    #[test]
    fn a_delete_refuses_a_bad_name_and_a_folder_that_is_not_a_file() {
        let h = Home::new("remove-bad");
        let dir = h.dir();
        std::fs::create_dir_all(dir.join("d.json")).unwrap();
        for bad in ["a.txt", ".a.json", "../a.json", "a/b.json", ""] {
            assert_eq!(remove(&h.0, bad, "0"), Err("name"), "{bad}");
        }
        assert_eq!(remove(&h.0, "d.json", "0"), Err("missing"));
        assert!(dir.join("d.json").is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn a_delete_and_a_rename_never_follow_a_link() {
        let h = Home::new("remove-link");
        let dir = h.dir();
        let real = h.0.join("elsewhere.json");
        std::fs::write(&real, "keep").unwrap();
        std::os::unix::fs::symlink(&real, dir.join("l.json")).unwrap();
        assert_eq!(remove(&h.0, "l.json", &hex_of("keep")), Err("link"));
        assert_eq!(rename(&h.0, "l.json", "m.json", &hex_of("keep")), Err("link"));
        assert_eq!(std::fs::read_to_string(&real).unwrap(), "keep");
        assert!(std::fs::symlink_metadata(dir.join("l.json")).is_ok());
        assert!(!dir.join("m.json").exists());
        // a folder that is a link is not touched
        std::fs::remove_dir_all(&dir).unwrap();
        std::os::unix::fs::symlink(h.0.join("nowhere"), &dir).unwrap();
        assert_eq!(remove(&h.0, "l.json", &hex_of("keep")), Err("link"));
        assert_eq!(rename(&h.0, "l.json", "m.json", &hex_of("keep")), Err("link"));
    }

    #[test]
    fn a_rename_moves_the_file_unchanged_and_never_onto_a_name_that_is_taken() {
        let h = Home::new("rename");
        write_new(&h.0, "a.json", "one\n").unwrap();
        write_new(&h.0, "b.json", "two\n").unwrap();
        keep_allowance(&h, "a.json", "one\n");
        // a name that is taken: refused, both files stay as they were
        assert_eq!(rename(&h.0, "a.json", "b.json", &hex_of("one\n")), Err("exists"));
        assert_eq!(std::fs::read_to_string(folder(&h.0).join("a.json")).unwrap(), "one\n");
        assert_eq!(std::fs::read_to_string(folder(&h.0).join("b.json")).unwrap(), "two\n");
        // the file changed elsewhere since the card was read: refused
        assert_eq!(rename(&h.0, "a.json", "c.json", &hex_of("older\n")), Err("changed"));
        assert!(!folder(&h.0).join("c.json").exists());
        // a file that is not there is never made
        assert_eq!(rename(&h.0, "z.json", "c.json", &hex_of("")), Err("missing"));
        // the move: the same text under the new name, nothing under the old, no leftover, and no allowance under either name
        let path = rename(&h.0, "a.json", "c.json", &hex_of("one\n")).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), "one\n");
        assert!(!folder(&h.0).join("a.json").exists());
        assert_eq!(names(&read(&h.0)), vec![("b.json", None), ("c.json", None)]);
        assert!(allowances(&h.0).unwrap().is_empty());
        assert_eq!(std::fs::read_dir(folder(&h.0)).unwrap().count(), 2);
    }

    #[test]
    fn a_rename_refuses_a_bad_name_on_either_side_and_the_same_name() {
        let h = Home::new("rename-bad");
        write_new(&h.0, "a.json", "one").unwrap();
        for bad in ["a.txt", ".b.json", "../b.json", "b/c.json", "b c.json", ""] {
            assert_eq!(rename(&h.0, "a.json", bad, &hex_of("one")), Err("name"), "to {bad}");
            assert_eq!(rename(&h.0, bad, "b.json", &hex_of("one")), Err("name"), "from {bad}");
        }
        assert_eq!(rename(&h.0, "a.json", "a.json", &hex_of("one")), Err("name"));
        assert_eq!(names(&read(&h.0)), vec![("a.json", None)]);
    }

    #[test]
    fn two_renames_of_one_file_to_one_name_at_once_leave_one_file_and_one_refusal() {
        for round in 0..20 {
            let h = Home::new(&format!("rename-race{round}"));
            write_new(&h.0, "a.json", "one").unwrap();
            write_new(&h.0, "b.json", "two").unwrap();
            let home = h.0.clone();
            let go = |from: &'static str, was: &'static str| {
                let home = home.clone();
                std::thread::spawn(move || rename(&home, from, "c.json", &digest_of(was)))
            };
            let (x, y) = (go("a.json", "one"), go("b.json", "two"));
            let mut got = [x.join().unwrap().is_ok(), y.join().unwrap().is_ok()];
            got.sort();
            assert_eq!(got, [false, true], "round {round}");
            // the loser kept its own file, the winner's is under the new name, and nothing is lost
            assert_eq!(read(&h.0).files.len(), 2, "round {round}");
        }
    }

    /// Item 91: every folder a workflow's `project` may name, as the disk has it, and what the check says of each. Only a
    /// repository's own top folder, written as its real path and narrower than the home folder and the app's own, passes.
    #[cfg(unix)]
    #[test]
    fn a_project_is_only_a_repositorys_top_folder_written_as_its_real_path() {
        use crate::lane::tests::{repo, sh};
        use std::os::unix::fs::symlink;
        let Some((home, web)) = repo("wf-project") else {
            eprintln!("git is not installed: the project check's table is not run");
            return;
        };
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let check = |p: &str| project(&home, p);

        // a repository's top folder, written as its real path (a final separator is the same folder)
        assert_eq!(check(&s(&web)), Ok(s(&web)));
        assert_eq!(check(&format!("{}/", s(&web))), Ok(s(&web)));
        // a linked worktree's top folder is a repository's top folder too
        let wt = home.join("code").join("web-app-wt");
        sh(&web, &["worktree", "add", "-q", "-b", "side", &s(&wt)]);
        assert_eq!(check(&s(&wt)), Ok(s(&wt)));

        // the hostile folders, each with why
        std::fs::create_dir_all(home.join("notes")).unwrap();
        symlink(&web, home.join("code").join("web-link")).unwrap();
        symlink(home.join("code"), home.join("code-link")).unwrap();
        std::fs::create_dir_all(home.join("fake").join(".git")).unwrap();
        std::fs::create_dir_all(home.join("stray")).unwrap();
        std::fs::write(home.join("stray").join(".git"), "gitdir: /nowhere/at/all\n").unwrap();
        // the app's own folder, and a repository made inside it
        let inside = home.join(".manut").join("lanes").join("web-app").join("try");
        std::fs::create_dir_all(&inside).unwrap();
        sh(&inside, &["init", "-q"]);
        let up = home.parent().unwrap().to_path_buf();
        let table: Vec<(String, &str)> = vec![
            (s(&home), "too_broad"),
            (s(&up), "too_broad"),
            ("/".into(), "too_broad"),
            (s(&home.join(".manut")), "too_broad"),
            (s(&inside), "app_folder"),
            (s(&home.join("notes")), "not_repo"),
            (s(&web.join("apps")), "not_repo"),
            (s(&web.join("apps").join("web")), "not_repo"),
            (s(&home.join("fake")), "not_repo"),
            (s(&home.join("stray")), "not_repo"),
            (s(&home.join("code").join("web-link")), "link"),
            (s(&home.join("code-link").join("web-app")), "link"),
            (s(&web.join("a.txt")), "missing"),
            (s(&home.join("gone")), "missing"),
            (format!("{}/../web-app", s(&web)), "missing"),
            (format!("{}/./apps", s(&web)), "missing"),
            ("code/web-app".into(), "missing"),
            (format!("{}\n", s(&web)), "missing"),
            (String::new(), "missing"),
            (format!("/{}", "a".repeat(PROJECT_MAX)), "missing"),
        ];
        for (p, why) in &table {
            assert_eq!(check(p), Err(*why), "{p:?}");
        }
        // the same letters in another case are never the folder allowed: not there, or not the repository's own top
        assert!(check(&s(&web).replace("web-app", "WEB-APP")).is_err());

        // the home folder stays refused when it is a repository itself (a dotfiles checkout)
        sh(&home, &["init", "-q"]);
        assert_eq!(check(&s(&home)), Err("too_broad"));
    }

    /// The app's own folder kept somewhere else through a link: a repository that holds where it really is, is as broad as the
    /// home folder for this check; and a lane's working folder under a folder the person chose is the app's own.
    #[cfg(unix)]
    #[test]
    fn a_project_never_holds_the_apps_own_folder_nor_is_a_lanes_folder() {
        use crate::lane::tests::{names, repo, sh};
        let Some((home, web)) = repo("wf-own") else {
            eprintln!("git is not installed: not run");
            return;
        };
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let data = home.parent().unwrap().join(format!("manut-wf-data-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        std::fs::create_dir_all(data.join("kept")).unwrap();
        sh(&data, &["init", "-q"]);
        std::os::unix::fs::symlink(data.join("kept"), home.join(".manut")).unwrap();
        assert_eq!(project(&home, &s(&data)), Err("too_broad"));
        assert_eq!(project(&home, &s(&web)), Ok(s(&web)));
        std::fs::remove_file(home.join(".manut")).unwrap();
        let _ = std::fs::remove_dir_all(&data);

        // a lane made under a folder the person chose (Settings › Worktrees) is a repository's top, and the app's own
        let root = home.join("lanes-root");
        let made = lane::make_with(&home, &web, &names(&["kit/try-it"]), &lane::Start { root: s(&root), ..lane::Start::default() }).unwrap();
        assert!(Path::new(&made.worktree).starts_with(root.canonicalize().unwrap()));
        assert_eq!(project(&home, &made.worktree), Err("app_folder"));
        // and one made in the default place, inside the app's own folder
        let made = lane::make(&home, &web, &names(&["kit/try-again"])).unwrap();
        assert_eq!(project(&home, &made.worktree), Err("app_folder"));
        assert_eq!(project(&home, &s(&web)), Ok(s(&web)));
    }

    /// A workflow file `name` in `home`'s workflows folder holding `text`, and the digest of that exact text.
    fn put(home: &Path, name: &str, text: &str) -> String {
        let d = folder(home);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join(name), text).unwrap();
        digest_of(text)
    }

    /// Item 235: Allow keeps, in the shell's own file and never in the workflows folder, the digest of the text the shell reads
    /// now and the project's real path from its own check. A digest of any other text, a file the folder would not list as
    /// text, or a project the check refuses keeps nothing, and leaves an allowance already kept as it was. Stop allowing takes
    /// it back.
    #[cfg(unix)]
    #[test]
    fn allow_keeps_only_what_the_shell_checked_itself_in_its_own_file() {
        use crate::lane::tests::repo;
        use std::os::unix::fs::{symlink, PermissionsExt};
        let Some((home, web)) = repo("wf-allow") else {
            eprintln!("git is not installed: not run");
            return;
        };
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let text = serde_json::json!({ "name": "Nightly", "project": s(&web), "agent": "claude", "steps": ["Run the tests."] }).to_string();
        let d = put(&home, "nightly.json", &text);
        // the same digest the page makes of the same text (file.ts `digest`; sha256.test.ts checks this vector too)
        assert_eq!(digest_of("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(allowances(&home), Ok(BTreeMap::new()));

        let a = allow(&home, "nightly.json", &d, &s(&web), 7).unwrap();
        assert_eq!(a, Allowance { digest: d.clone(), project: s(&web), at: 7 });
        assert_eq!(allowances(&home).unwrap().get("nightly.json"), Some(&a));
        // kept in the app's own folder, for this account only; the workflows folder holds what it held
        assert_eq!(std::fs::metadata(allow_path(&home)).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(names(&read(&home)), vec![("nightly.json", None)]);

        // what the card did not draw keeps nothing, and the allowance kept stays as it was
        let kept = || allowances(&home).unwrap();
        let elsewhere = home.join("elsewhere.json");
        std::fs::write(&elsewhere, &text).unwrap();
        symlink(&elsewhere, folder(&home).join("linked.json")).unwrap();
        put(&home, "my flow.json", &text);
        put(&home, "changed.json", &format!("{text}\n"));
        for (file, digest, why) in [
            ("nightly.json", digest_of("{}"), "another text's digest"),
            ("nightly.json", d.to_uppercase(), "a digest not written as the page writes it"),
            ("changed.json", d.clone(), "a file whose text is not the one drawn"),
            ("linked.json", d.clone(), "a link, never read through"),
            ("my flow.json", d.clone(), "a name the folder does not list as plain"),
            ("gone.json", d.clone(), "a file that is not there"),
        ] {
            assert_eq!(allow(&home, file, &digest, &s(&web), 8), Err("changed"), "{why}");
        }
        // a project the check refuses
        assert_eq!(allow(&home, "nightly.json", &d, &s(&home), 8), Err("too_broad"));
        assert_eq!(allow(&home, "nightly.json", &d, &s(&web.join("apps")), 8), Err("not_repo"));
        assert_eq!(kept().into_iter().collect::<Vec<_>>(), vec![("nightly.json".to_string(), a.clone())]);

        // the file changed after it was allowed: the old digest allows it no more, as the page reads it, and Allow keeps nothing
        std::fs::write(folder(&home).join("nightly.json"), format!("{text} ")).unwrap();
        assert_eq!(allow(&home, "nightly.json", &d, &s(&web), 9), Err("changed"));
        std::fs::write(folder(&home).join("nightly.json"), &text).unwrap();

        // Stop allowing, twice
        assert_eq!(disallow(&home, "nightly.json"), Ok(()));
        assert_eq!(kept(), BTreeMap::new());
        assert_eq!(disallow(&home, "nightly.json"), Ok(()));
        let _ = std::fs::remove_dir_all(&home);
    }

    /// Item 235: the record is never read or written through a link (one in its place, or the app's own folder a link), and a
    /// damaged one allows nothing until the next Allow writes it anew. An entry that is not exactly an allowance allows nothing,
    /// and at most the newest [`ALLOWED_MAX`] are kept.
    #[cfg(unix)]
    #[test]
    fn the_record_is_never_read_or_written_through_a_link_and_a_damaged_one_allows_nothing() {
        use crate::lane::tests::repo;
        use std::os::unix::fs::symlink;
        let Some((home, web)) = repo("wf-allow-store") else {
            eprintln!("git is not installed: not run");
            return;
        };
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let text = serde_json::json!({ "name": "Nightly", "project": s(&web), "agent": "claude", "steps": ["Run the tests."] }).to_string();
        let d = put(&home, "nightly.json", &text);
        let one = |at: u64| serde_json::json!({ "nightly.json": { "digest": d, "project": s(&web), "at": at } }).to_string();

        // a link where the record goes: not read, not written through, and what it leads to stays as it was
        let elsewhere = home.join("planted.json");
        std::fs::write(&elsewhere, one(1)).unwrap();
        symlink(&elsewhere, allow_path(&home)).unwrap();
        assert_eq!(allowances(&home), Err("allow_store"));
        assert_eq!(allow(&home, "nightly.json", &d, &s(&web), 2), Err("allow_store"));
        assert_eq!(disallow(&home, "nightly.json"), Err("allow_store"));
        assert_eq!(std::fs::read_to_string(&elsewhere).unwrap(), one(1));
        std::fs::remove_file(allow_path(&home)).unwrap();
        // a folder in its place is not a record either
        std::fs::create_dir(allow_path(&home)).unwrap();
        assert_eq!(allowances(&home), Err("allow_store"));
        assert_eq!(allow(&home, "nightly.json", &d, &s(&web), 2), Err("allow_store"));
        std::fs::remove_dir(allow_path(&home)).unwrap();

        // damaged, or too big to be one: nothing is allowed, and the next Allow writes it anew
        for damaged in ["{".to_string(), "[]".to_string(), " ".repeat(ALLOW_BYTES as usize + 1)] {
            std::fs::write(allow_path(&home), &damaged).unwrap();
            assert_eq!(allowances(&home), Ok(BTreeMap::new()));
        }
        allow(&home, "nightly.json", &d, &s(&web), 3).unwrap();
        assert_eq!(allowances(&home).unwrap().len(), 1);

        // only what is exactly an allowance allows anything
        let good = serde_json::json!({ "digest": d, "project": s(&web), "at": 4 });
        std::fs::write(
            allow_path(&home),
            serde_json::json!({
                "nightly.json": good,
                "upper.json": { "digest": d.to_uppercase(), "project": s(&web), "at": 4 },
                "short.json": { "digest": "abc", "project": s(&web), "at": 4 },
                "relative.json": { "digest": d, "project": "code/web-app", "at": 4 },
                "empty.json": { "digest": d, "project": "", "at": 4 },
                "control.json": { "digest": d, "project": format!("{}\n", s(&web)), "at": 4 },
                "no-at.json": { "digest": d, "project": s(&web) },
                "negative.json": { "digest": d, "project": s(&web), "at": -1 },
                "my flow.json": good,
                ".hidden.json": good,
                "notes.txt": good,
            })
            .to_string(),
        )
        .unwrap();
        assert_eq!(allowances(&home).unwrap().keys().collect::<Vec<_>>(), vec!["nightly.json"]);

        // at most the newest ALLOWED_MAX
        let many: BTreeMap<String, Allowance> = (0..ALLOWED_MAX as u64 + 5).map(|i| (format!("w{i:03}.json"), Allowance { digest: d.clone(), project: s(&web), at: i })).collect();
        save(&home, many).unwrap();
        let kept = allowances(&home).unwrap();
        assert_eq!(kept.len(), ALLOWED_MAX);
        assert!(!kept.contains_key("w000.json") && kept.contains_key("w204.json"));

        // the app's own folder a link: nothing is read or written through it
        let h2 = Home::new("allow-linked");
        let real = h2.0.join("real-manut");
        std::fs::create_dir_all(real.join("workflows")).unwrap();
        std::fs::write(real.join(ALLOW_FILE), one(5)).unwrap();
        symlink(&real, h2.0.join(".manut")).unwrap();
        assert_eq!(allowances(&h2.0), Err("allow_store"));
        assert_eq!(save(&h2.0, BTreeMap::new()), Err("allow_store"));
        assert_eq!(std::fs::read_to_string(real.join(ALLOW_FILE)).unwrap(), one(5));
        let _ = std::fs::remove_dir_all(&home);
    }

    /// What the record held while `other` held its lock and `change` ran beside it, and what `change` answered once the lock
    /// was let go of.
    fn while_held(other: &fs::File, home: &Path, change: impl FnOnce() -> Result<(), &'static str> + Send + 'static) -> (BTreeMap<String, Allowance>, Result<(), &'static str>) {
        other.lock().unwrap();
        let changing = std::thread::spawn(change);
        std::thread::sleep(Duration::from_millis(300));
        let meanwhile = allowances(home).unwrap();
        other.unlock().unwrap();
        (meanwhile, changing.join().unwrap())
    }

    /// Item 235 (CodeRabbit on #280): every change to the record holds the lock file beside it, as another of the app's
    /// processes on the same home does while it changes the record, so neither writes back what the other has just changed.
    /// While another holds the lock (here a second open of the file, which `flock` and `LockFileEx` count as another holder),
    /// Allow and Stop allowing change nothing, and once it is let go of each makes its change. One that cannot have the lock
    /// within its wait changes nothing, and the lock file is never opened through a link.
    #[test]
    fn a_change_to_the_record_waits_while_another_process_holds_its_lock() {
        use crate::lane::tests::repo;
        let Some((home, web)) = repo("wf-allow-lock") else {
            eprintln!("git is not installed: not run");
            return;
        };
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let text = serde_json::json!({ "name": "Nightly", "project": s(&web), "agent": "claude", "steps": ["Run the tests."] }).to_string();
        let d = put(&home, "nightly.json", &text);
        lane::own_dir(&home.join(".manut")).unwrap();
        let lock = home.join(".manut").join(ALLOW_LOCK);
        let other = fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&lock).unwrap();

        let (h, w) = (home.clone(), s(&web));
        let (meanwhile, allowed) = while_held(&other, &home, move || allow(&h, "nightly.json", &d, &w, 7).map(|_| ()));
        assert_eq!(meanwhile, BTreeMap::new(), "Allow wrote while another process held the lock");
        assert_eq!(allowed, Ok(()));
        assert!(allowances(&home).unwrap().contains_key("nightly.json"));
        let h = home.clone();
        let (meanwhile, stopped) = while_held(&other, &home, move || disallow(&h, "nightly.json"));
        assert!(meanwhile.contains_key("nightly.json"), "Stop allowing wrote while another process held the lock");
        assert_eq!(stopped, Ok(()));
        assert_eq!(allowances(&home), Ok(BTreeMap::new()));

        // a lock held past the wait: given up, so nothing is changed
        other.lock().unwrap();
        assert_eq!(allow_turn(&home, Duration::from_millis(50)).err(), Some("allow_store"));
        other.unlock().unwrap();
        drop(other);

        // a link in the lock file's place: not opened, and nothing is made where it leads
        #[cfg(unix)]
        {
            let planted = home.join("planted.lock");
            fs::remove_file(&lock).unwrap();
            std::os::unix::fs::symlink(&planted, &lock).unwrap();
            assert_eq!(allow_turn(&home, ALLOW_WAIT).err(), Some("allow_store"));
            assert_eq!(disallow(&home, "nightly.json"), Err("allow_store"));
            assert!(fs::symlink_metadata(&planted).is_err(), "a file was made through the link");
        }
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn a_plain_name_is_letters_digits_dots_underscores_and_hyphens() {
        for ok in ["a.json", "nightly-tests.json", "v2_flow.json", "A1.b.json"] {
            assert!(plain_name(ok), "{ok}");
        }
        for bad in [".json", "-a.json", "a b.json", "a.JSON", "ทดสอบ.json", "a.json.txt", &format!("{}.json", "a".repeat(NAME_MAX))] {
            assert!(!plain_name(bad), "{bad}");
        }
    }
}
