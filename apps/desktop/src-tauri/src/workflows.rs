//! Workflows (item 77b): the files in `~/.manut/workflows/`, read for Settings › Workflows. A workflow is a JSON file the
//! person keeps there (its name, the project, the coding agent, the steps and an optional time); the page reads and checks
//! each one (`src/workflows/file.ts`) and runs it as a lane of its own, through the same chat start a person's own lane uses.
//!
//! The shell reads here, makes the folder when the page's Show folder asks for it, writes one NEW file when the form's
//! Save asks ([`write_new`], item 271), and replaces one file when the form's Save is an edit ([`replace`], item 271b), only
//! while that file is still the very text the form opened. It never renames or deletes a file in the folder, so a file it
//! cannot read stays exactly as the person left it, listed with the reason:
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

use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use sha2::Digest;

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
    let tmp = stage(&dir, name, text).map_err(|_| "unwritable")?;
    if std::fs::rename(&tmp, &dst).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err("unwritable");
    }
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
