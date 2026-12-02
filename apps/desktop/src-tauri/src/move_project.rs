//! Moving a project to another machine (item 108i; docs/multi-machine.md, part 10 and rule R12). A move copies, asks first and
//! carries no secret. The asking is serve.ts's (two passkeys, each bound to a digest of the list shown); this module is the
//! part that touches files and git, on both sides, and keeps every rule of the move that a file or a git object could break.
//!
//! The source side (`scan`, `pack`, `read`) lists what would go before anything moves, and then reads it:
//!
//! - Each branch the person picked (the current one, and its base by default) as a git bundle made from those `refs/heads`
//!   names alone, so no other ref goes: not the app's own (`refs/manut/...`: Rewind's snapshots, helper lanes' snapshots, the
//!   landings' keeps), not a remote-tracking branch, not a tag, and nothing of `.git/config` or `.git/hooks`, which a bundle
//!   has no place for.
//! - What is not committed yet in files git tracks, as one patch (`git diff HEAD --binary`), and the files git has not seen
//!   and does not ignore, one by one. A file git ignores (`.env`, build output, installed dependencies) is never listed, so it
//!   is never read, and the target checks it again (it refuses a file its own copy of `.gitignore` ignores).
//! - A lane's folder never goes (a project that is itself a lane's folder is refused, and a lane's working folder inside the
//!   project is a nested repository, which is named and left out). A link, a nested repository and anything that is not a plain
//!   file is named and left out too, never followed.
//! - The remote's address goes with its user, password, query and fragment taken off (`clean_address`).
//! - The shared masker (`tasks::mask_secrets`, the twin of `packages/mask-secrets`) reads the patch's added lines, one file at a
//!   time, and every file. A file that holds a key is held back and named, and its changes are left out of the patch; so is one
//!   that could not be read whole (too large, or changed while it was read). Nothing with a key moves silently. Committed
//!   history is the repository itself, which the person's remote holds already, and is not read.
//!
//! Every git call goes through item 114's runner (`lane::Git::automatic`): no hook, no file monitor, no prompt, no `ext::`
//! remote, no submodule, no housekeeping, no LFS download, and a repository whose own config names a program git would run is
//! not read at all (`config_risk`).
//!
//! The target side (`begin`, `plan`, `write`, `finish`) builds the project in a staging folder of the app's own and moves it into
//! place at the end, so a move that stops half way leaves no half-made project behind:
//!
//! 1. The plan the person saw is checked whole, path by path: nothing absolute, nothing with `..`, nothing named `.git` (in any
//!    spelling the Mac's file system treats as the same), nothing the two ends could read differently.
//! 2. The parts arrive in order, each at the offset the part holds, none longer than it declared, and each is checked against
//!    its sha256 before anything is built from it.
//! 3. `git init --template=` (so no sample hook), HEAD named for the current branch, one `git fetch` from the bundle of exactly
//!    the picked branches (so no remote-tracking branch says a commit is pushed when it is not), each tip compared with the
//!    plan's, and the files checked out. `git apply --binary` puts the patch on the working tree (git itself refuses a path
//!    inside `.git`, and one beyond a link). The new files are written last, each only where nothing is yet, through no link.
//! 4. The remote is set with the cleaned address. The folder is made once, exclusively, and the finished project replaces it.
//!
//! Nothing is deleted on either side. The source is only read. The target's folder must not exist yet, so nothing there is
//! replaced. The one thing this module removes is its own staging folder, `~/.manut/moves/m<32 hex>`, which only this module
//! makes: `forget` refuses any other name, any link, and anything outside that folder.
use std::collections::HashSet;
use std::fs;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::lane::{self, real, Git};
use crate::lane_source::branch_name;
use crate::tasks::mask_secrets;

/// The most bytes of one part a chunk carries. As base64url it is 2,796,203 characters, which with the message around it is
/// well inside the channel's 4 MiB (`DEFAULT_MAX_MESSAGE_BYTES`); the client's `MOVE_CHUNK` is the same number.
pub const CHUNK: u64 = 2 * 1024 * 1024;
/// The most new files, and the most changed tracked files, a move lists. A person with more commits first, or adds them to
/// `.gitignore`; a list of thousands could not be read by the person who is asked to approve it.
pub const FILES_MAX: usize = 2000;
/// The most branches a move lists and the most it carries.
pub const BRANCHES_MAX: usize = 200;
/// The most bytes of a file, or of a file's added lines in the patch, the masker reads whole. A bigger one is held as unread:
/// a file the masker could not read is not one it found clean (as Kit's own reads of a diff say).
pub const KEY_READ_MAX: u64 = 4 * 1024 * 1024;
/// The longest a listed path may be.
const PATH_MAX: usize = 1024;
/// The most bytes a plan may declare in all, on any road: the relay's own limit (256 MB) is the client's and the machine's
/// and is checked there; this is the one no road lifts.
pub const ABSOLUTE_MAX: u64 = 4 * 1024 * 1024 * 1024;
/// How long a git call that reads or writes a whole project may take.
const SLOW: Duration = Duration::from_secs(900);
const QUICK: Duration = Duration::from_secs(60);
/// A staging folder this old was left by a move that never finished (the app quit); the next move takes it away.
const STALE: Duration = Duration::from_secs(24 * 3600);
/// Set for every git call: a path from a list is a path, never a pathspec; nothing pages.
const ENV: &[(&str, &str)] = &[("GIT_LITERAL_PATHSPECS", "1"), ("GIT_PAGER", "cat")];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Branch {
    pub name: String,
    pub tip: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct PatchFile {
    pub path: String,
    pub bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub bytes: u64,
    pub sha256: String,
    pub files: Vec<PatchFile>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NewFile {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
    pub exec: bool,
}

/// A file or a change held back: `key` (the masker found what looks like a key) or `unread` (too large, or changed while it
/// was read), and where it was: `patch` (a tracked file's changes) or `file` (a new file).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Held {
    pub path: String,
    pub why: String,
    #[serde(rename = "in")]
    pub place: String,
}

/// Something named and left out that is not a key: `repository` (a nested repository, which includes a lane's folder),
/// `lane`, `link`, `special` (not a plain file) or `name` (a name the two ends could read differently).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LeftOut {
    pub path: String,
    pub why: String,
}

/// What would go, exactly. The client computes a digest of this and both passkeys are bound to it, so every field a person
/// reads is in it and a field that is not shown is not.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Plan {
    pub v: u32,
    pub name: String,
    pub current: String,
    pub branches: Vec<Branch>,
    pub remote: Option<String>,
    pub patch: Patch,
    pub files: Vec<NewFile>,
    pub held: Vec<Held>,
    pub left_out: Vec<LeftOut>,
    pub submodules: bool,
}

/// A local branch the person may pick: its tip, whether it is the one checked out, and whether it is the base the default
/// pick adds to it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Row {
    pub name: String,
    pub tip: String,
    pub current: bool,
    pub base: bool,
}

/// What the person is shown: the plan, every branch they could pick, and an estimate of the bytes the move would carry (the
/// bundle's is git's own count of the objects the picked branches hold, the rest is exact).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Scan {
    pub plan: Plan,
    pub available: Vec<Row>,
    pub estimate: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BundleInfo {
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Serialize, Debug)]
pub struct Packed {
    pub staging: String,
    pub scan: Scan,
    pub bundle: BundleInfo,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Chunk {
    pub data: String,
    pub total: u64,
    pub offset: u64,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Moved {
    pub folder: String,
    pub name: String,
}

// ---- small rules ------------------------------------------------------------------------------------------------------

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn is_hex(s: &str, lengths: &[usize]) -> bool {
    lengths.contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Whether `text` holds what the masker hides: the same test Kit's own reads of a diff make (`holdsKey`, src/code/secrets.ts).
fn holds_key(text: &str) -> bool {
    mask_secrets(text) != text
}

/// The characters HFS+ ignores in a name, so `.g\u{200c}it` is `.git` there (git's own `ignore_hfs_ignorable`).
fn hfs_ignorable(c: char) -> bool {
    matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}')
}

/// Whether `path` is a path under a project that both ends read as that path alone: relative, short, every part a plain name,
/// no control character, no backslash, and no part that is `.git` on this Mac's file system (any case, any trailing dot or
/// space, any ignorable character). Used on the source for what it lists and on the target for what it is told, so the target
/// never refuses what the source listed, and never writes what the source should not have.
pub fn safe_rel(path: &str) -> bool {
    if path.is_empty() || path.len() > PATH_MAX || path.starts_with('/') || path.contains('\\') || path.chars().any(|c| c.is_control() || hfs_ignorable(c)) {
        return false;
    }
    path.split('/').all(|part| {
        !part.is_empty() && part != "." && part != ".." && part.trim_end_matches(['.', ' ']).to_lowercase() != ".git" && !part.to_lowercase().starts_with(".git ") && part.len() <= 255
    })
}

/// A remote's address with its user, password, query and fragment taken off, or None when it is not an address a person's own
/// `git remote add` would be given from a hosting site: `https`, `http`, `ssh` or `git` URLs, or the `host:path` form. A local
/// path, `file://`, `ext::` and any other transport are None, and so is one the masker changes (a token in the path). The
/// result is its own cleaning: `clean_address(clean_address(x)) == clean_address(x)`. An ssh address loses its user too, as
/// the brief says; the person's own login applies on the target.
pub fn clean_address(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 512 || raw.starts_with('-') || raw.chars().any(|c| c.is_control() || c.is_whitespace() || c == '\\') {
        return None;
    }
    let out = if raw.contains("://") {
        let url = tauri::Url::parse(raw).ok()?;
        if !["https", "http", "ssh", "git"].contains(&url.scheme()) {
            return None;
        }
        let host = url.host_str()?;
        let path = url.path();
        if path.trim_matches('/').is_empty() || path.split('/').any(|p| p == "..") {
            return None;
        }
        let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
        format!("{}://{host}{port}{path}", url.scheme())
    } else {
        let (left, path) = raw.split_once(':')?;
        let host = left.rsplit_once('@').map_or(left, |(_, h)| h);
        if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')) || path.is_empty() || path.starts_with(':') || path.contains(['?', '#']) || path.split('/').any(|p| p == "..") {
            return None;
        }
        format!("{host}:{path}")
    };
    (mask_secrets(&out) == out).then_some(out)
}

fn plain_name(name: &str) -> bool {
    name.chars().count() <= 100 && !name.chars().any(char::is_control)
}

// ---- the app's own folder for a move ------------------------------------------------------------------------------------

fn moves_dir(home: &Path) -> Result<PathBuf, String> {
    let manut = home.join(".manut");
    lane::own_dir(&manut)?;
    let moves = manut.join("moves");
    lane::own_dir(&moves)?;
    Ok(moves)
}

fn staging_name(id: &str) -> bool {
    id.len() == 33 && id.starts_with('m') && is_hex(&id[1..], &[32])
}

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn fresh_id() -> String {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mut h = Sha256::new();
    h.update(nanos.to_le_bytes());
    h.update(std::process::id().to_le_bytes());
    h.update(COUNTER.fetch_add(1, Ordering::Relaxed).to_le_bytes());
    format!("m{}", &hex(&h.finalize())[..32])
}

/// A staging folder this module made and still holds: a real folder (never a link) named as `fresh_id` names them, directly
/// under the moves folder.
fn staging_path(home: &Path, id: &str) -> Result<PathBuf, String> {
    if !staging_name(id) {
        return Err("no_move".into());
    }
    let path = moves_dir(home)?.join(id);
    match fs::symlink_metadata(&path) {
        Ok(m) if m.is_dir() && !m.file_type().is_symlink() => Ok(path),
        _ => Err("no_move".into()),
    }
}

/// Removes the staging folders a move that never finished left (older than a day). Only a name `fresh_id` makes, only a real
/// folder, only directly under the moves folder.
fn sweep(moves: &Path) {
    let Ok(entries) = fs::read_dir(moves) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(meta) = fs::symlink_metadata(e.path()) else { continue };
        if !staging_name(&name) || !meta.is_dir() || meta.file_type().is_symlink() {
            continue;
        }
        let old = meta.modified().ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age > STALE);
        if old {
            let _ = fs::remove_dir_all(e.path());
        }
    }
}

fn new_staging(home: &Path) -> Result<(String, PathBuf), String> {
    let moves = moves_dir(home)?;
    sweep(&moves);
    for _ in 0..8 {
        let id = fresh_id();
        let path = moves.join(&id);
        #[cfg(unix)]
        let made = {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new().mode(0o700).create(&path)
        };
        #[cfg(not(unix))]
        let made = fs::create_dir(&path);
        match made {
            Ok(()) => return Ok((id, path)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("no_staging".into()),
        }
    }
    Err("no_staging".into())
}

/// Takes away one staging folder of this module's own: nothing else, whatever name it is given. A name this module does not make
/// is refused, a link named like one is refused, and a folder already gone is gone.
pub fn forget(home: &Path, staging: &str) -> Result<(), String> {
    if !staging_name(staging) {
        return Err("no_move".into());
    }
    let path = moves_dir(home)?.join(staging);
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Ok(m) if m.is_dir() && !m.file_type().is_symlink() => fs::remove_dir_all(path).map_err(|_| "not_taken".to_string()),
        _ => Err("no_move".into()),
    }
}

// ---- git, through item 114's runner ---------------------------------------------------------------------------------

fn run(git: &Git, cwd: &Path, args: &[&str], limit: Duration, why: &str) -> Result<String, String> {
    let ran = git.run_with(cwd, args, limit, ENV).map_err(|_| why.to_string())?;
    if ran.code == Some(0) {
        Ok(ran.out)
    } else {
        Err(why.to_string())
    }
}

// ---- the source: what would go -------------------------------------------------------------------------------------------

/// What a listing found. The patch as it will travel (held files' changes left out) is `patch` in the staging folder.
struct Scanned {
    scan: Scan,
}

/// One file's part of `git diff`: where it starts in the patch, how long it is, its path, and what the masker said.
struct Piece {
    path: String,
    from: u64,
    len: u64,
    held: Option<&'static str>,
}

fn header_path(line: &[u8]) -> Option<String> {
    let rest = line.strip_prefix(b"diff --git a/")?;
    let rest = rest.strip_suffix(b"\n").unwrap_or(rest);
    // `<p> b/<p>`: with no rename (`--no-renames`) the two halves are one path. A quoted name does not start so.
    if rest.len() < 5 || (rest.len() - 3) % 2 != 0 {
        return None;
    }
    let n = (rest.len() - 3) / 2;
    if &rest[n..n + 3] != b" b/" || rest[..n] != rest[n + 3..] {
        return None;
    }
    let path = std::str::from_utf8(&rest[..n]).ok()?;
    safe_rel(path).then(|| path.to_string())
}

/// Reads git's whole patch in order, once, and says for each file where its part is and whether the masker holds it. Only
/// the file's added lines are read (a key that was there already is in the history the move carries anyway), and never more
/// than `KEY_READ_MAX` of them.
fn pieces(full: &Path) -> Result<Vec<Piece>, String> {
    let mut reader = BufReader::new(fs::File::open(full).map_err(|_| "unread".to_string())?);
    let mut out: Vec<Piece> = Vec::new();
    let mut at = 0u64;
    let mut line = Vec::new();
    let mut added = String::new();
    let mut too_big = false;
    // The lines between `diff --git` and the first `@@` are git's own (`+++ b/path` among them); after it, a line that starts
    // with `+` is the file's, even one whose text begins `++ `.
    let mut header = false;
    let mut current: Option<(String, u64)> = None;
    let close = |out: &mut Vec<Piece>, current: &mut Option<(String, u64)>, end: u64, added: &str, too_big: bool| {
        if let Some((path, from)) = current.take() {
            let held = if too_big { Some("unread") } else if holds_key(added) || holds_key(&path) { Some("key") } else { None };
            out.push(Piece { path, from, len: end - from, held });
        }
    };
    loop {
        line.clear();
        let n = reader.read_until(b'\n', &mut line).map_err(|_| "unread".to_string())? as u64;
        if n == 0 {
            break;
        }
        if line.starts_with(b"diff --git ") {
            close(&mut out, &mut current, at, &added, too_big);
            added.clear();
            too_big = false;
            header = true;
            let path = header_path(&line).ok_or("odd_name")?;
            if out.iter().any(|p| p.path == path) {
                // A file turned into a link, or the reverse, is two parts of one path; carrying half of it is worse than none.
                return Err("typechange".into());
            }
            if out.len() >= FILES_MAX {
                return Err("too_many".into());
            }
            current = Some((path, at));
        } else if current.is_none() {
            return Err("unread".into());
        } else if header {
            if line.starts_with(b"@@") {
                header = false;
            }
        } else if line.starts_with(b"+") && !too_big {
            if added.len() as u64 + n > KEY_READ_MAX {
                too_big = true;
            } else {
                added.push_str(&String::from_utf8_lossy(&line[1..]));
            }
        }
        at += n;
    }
    close(&mut out, &mut current, at, &added, too_big);
    Ok(out)
}

/// The kept parts of `full`, in order, copied into `to` while their sha256 is counted. Returns the bytes and the hash.
fn keep(full: &Path, to: &Path, pieces: &[Piece]) -> Result<(u64, String), String> {
    let mut src = fs::File::open(full).map_err(|_| "unread".to_string())?;
    let mut dst = fs::File::create(to).map_err(|_| "unread".to_string())?;
    let mut hash = Sha256::new();
    let mut total = 0u64;
    let mut buf = vec![0u8; 1 << 20];
    for piece in pieces.iter().filter(|p| p.held.is_none()) {
        src.seek(SeekFrom::Start(piece.from)).map_err(|_| "unread".to_string())?;
        let mut left = piece.len;
        while left > 0 {
            let want = left.min(buf.len() as u64) as usize;
            src.read_exact(&mut buf[..want]).map_err(|_| "unread".to_string())?;
            hash.update(&buf[..want]);
            dst.write_all(&buf[..want]).map_err(|_| "unread".to_string())?;
            left -= want as u64;
            total += want as u64;
        }
    }
    Ok((total, hex(&hash.finalize())))
}

/// A file read whole and never through a link: its bytes, or None when it is not a plain file, has changed size, or is over `max`.
fn read_plain(path: &Path, expect: u64, max: u64) -> Option<Vec<u8>> {
    if expect > max {
        return None;
    }
    let mut open = fs::OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut open, libc::O_NOFOLLOW);
    let mut file = open.open(path).ok()?;
    let md = file.metadata().ok()?;
    if !md.is_file() || md.len() != expect {
        return None;
    }
    let mut bytes = Vec::with_capacity(expect as usize);
    (&mut file).take(max + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == expect).then_some(bytes)
}

fn exec_bit(md: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::PermissionsExt::mode(&md.permissions()) & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = md;
        false
    }
}

/// The branch a default pick adds to the current one: the one the remote's HEAD names, else `main`, else `master`.
fn base_of(git: &Git, cwd: &Path, current: &str, names: &HashSet<&str>, remote: Option<&str>) -> Option<String> {
    if let Some(r) = remote {
        if let Some(head) = git.line(cwd, &["symbolic-ref", "--short", "-q", &format!("refs/remotes/{r}/HEAD")]) {
            if let Some(b) = head.strip_prefix(&format!("{r}/")) {
                if b != current && names.contains(b) {
                    return Some(b.to_string());
                }
            }
        }
    }
    ["main", "master"].into_iter().find(|b| *b != current && names.contains(b)).map(str::to_string)
}

fn scan_in(home: &Path, cwd: &Path, picked: &[String], stage: &Path) -> Result<Scanned, String> {
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err("no_folder".into());
    }
    let top = real(cwd);
    // A lane's working folder is the app's own, made for one lane's work; it is never a project to move.
    if lane::in_a_lane(home, &top) {
        return Err("lane".into());
    }
    let git = Git::automatic(home)?;
    let toplevel = git.line(cwd, &["rev-parse", "--show-toplevel"]).filter(|l| !l.is_empty()).ok_or("not_git")?;
    if real(Path::new(&toplevel)) != top {
        return Err("not_root".into());
    }
    // The app's own rule for work it starts by itself: a repository whose config names a program git would run, or another
    // place to fetch from, is not read.
    if git.config_risk(cwd).is_some() {
        return Err("config_risk".into());
    }
    if git.busy(cwd) {
        return Err("busy".into());
    }
    let current = git.line(cwd, &["symbolic-ref", "--short", "-q", "HEAD"]).filter(|b| branch_name(b)).ok_or("detached")?;
    if git.line(cwd, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).is_none() {
        return Err("no_commits".into());
    }
    // Every local branch, by name and tip. `for-each-ref` over `refs/heads/` alone: no app ref, no tag, no remote branch.
    let listed = run(&git, cwd, &["for-each-ref", "--format=%(refname)%00%(objectname)", "--", "refs/heads/"], QUICK, "unread")?;
    let mut rows: Vec<(String, String)> = Vec::new();
    for l in listed.lines() {
        let Some((name, tip)) = l.split_once('\0') else { continue };
        let Some(name) = name.strip_prefix("refs/heads/") else { continue };
        if branch_name(name) && is_hex(tip, &[40, 64]) {
            rows.push((name.to_string(), tip.to_string()));
        }
    }
    rows.sort();
    rows.truncate(BRANCHES_MAX);
    let names: HashSet<&str> = rows.iter().map(|(n, _)| n.as_str()).collect();
    if !names.contains(current.as_str()) {
        return Err("no_branch".into());
    }
    let remote_name = crate::lane_clean::remote_name(&git, cwd);
    let remote = remote_name.as_deref().and_then(|r| git.line(cwd, &["config", "--get", &format!("remote.{r}.url")])).and_then(|u| clean_address(&u));
    let base = base_of(&git, cwd, &current, &names, remote_name.as_deref());
    let mut pick: Vec<String> = if picked.is_empty() { base.iter().cloned().collect() } else { picked.to_vec() };
    pick.push(current.clone());
    pick.sort();
    pick.dedup();
    if pick.iter().any(|p| !names.contains(p.as_str())) {
        return Err("no_branch".into());
    }
    let branches: Vec<Branch> = rows.iter().filter(|(n, _)| pick.contains(n)).map(|(n, t)| Branch { name: n.clone(), tip: t.clone() }).collect();
    let available: Vec<Row> = rows.iter().map(|(n, t)| Row { name: n.clone(), tip: t.clone(), current: *n == current, base: base.as_deref() == Some(n.as_str()) }).collect();
    let refs: Vec<String> = branches.iter().map(|b| format!("refs/heads/{}", b.name)).collect();
    let usage = {
        let mut args: Vec<&str> = vec!["rev-list", "--objects", "--disk-usage"];
        args.extend(refs.iter().map(String::as_str));
        run(&git, cwd, &args, SLOW, "unread").ok().and_then(|o| o.trim().parse::<u64>().ok())
    };
    // An older git has no `--disk-usage`: the whole repository's packs are an upper bound for any part of it.
    let bundle_estimate = usage.or_else(|| {
        let out = run(&git, cwd, &["count-objects", "-v"], QUICK, "unread").ok()?;
        let kib = |key: &str| out.lines().find_map(|l| l.strip_prefix(key)?.trim().parse::<u64>().ok());
        Some((kib("size:")? + kib("size-pack:")?) * 1024)
    });

    // What is not committed, in files git tracks: one patch, then cut into one part for each file.
    let full = stage.join("full.patch");
    let full_arg = format!("--output={}", full.display());
    run(
        &git,
        cwd,
        &["-c", "core.quotePath=false", "diff", "HEAD", "--binary", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/", &full_arg],
        SLOW,
        "unread",
    )?;
    let parts = pieces(&full)?;
    let mut held: Vec<Held> = parts.iter().filter_map(|p| p.held.map(|why| Held { path: p.path.clone(), why: why.into(), place: "patch".into() })).collect();
    let (patch_bytes, patch_hash) = keep(&full, &stage.join("patch"), &parts)?;
    let mut patch_files: Vec<PatchFile> = parts.iter().filter(|p| p.held.is_none()).map(|p| PatchFile { path: p.path.clone(), bytes: p.len }).collect();
    patch_files.sort_by(|a, b| a.path.cmp(&b.path));
    let _ = fs::remove_file(&full);

    // The files git has not seen and does not ignore (`--exclude-standard`: `.gitignore`, `.git/info/exclude` and the person's
    // own global ignore file). A nested repository is listed as `dir/`.
    let others = run(&git, cwd, &["ls-files", "--others", "--exclude-standard", "-z"], QUICK, "unread")?;
    let mut files: Vec<NewFile> = Vec::new();
    let mut left_out: Vec<LeftOut> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let entries: Vec<&str> = others.split('\0').filter(|s| !s.is_empty()).collect();
    if entries.len() > FILES_MAX {
        return Err("too_many".into());
    }
    for entry in entries {
        if let Some(dir) = entry.strip_suffix('/') {
            if safe_rel(dir) {
                left_out.push(LeftOut { path: dir.to_string(), why: if lane::in_a_lane(home, &real(&cwd.join(dir))) { "lane" } else { "repository" }.into() });
            }
            continue;
        }
        if !safe_rel(entry) || !seen.insert(entry.to_lowercase()) {
            left_out.push(LeftOut { path: entry.chars().filter(|c| !c.is_control()).take(200).collect(), why: "name".into() });
            continue;
        }
        let file = cwd.join(entry);
        let Ok(md) = fs::symlink_metadata(&file) else { continue };
        if md.file_type().is_symlink() {
            left_out.push(LeftOut { path: entry.into(), why: "link".into() });
        } else if !md.is_file() {
            left_out.push(LeftOut { path: entry.into(), why: "special".into() });
        } else if lane::in_a_lane(home, &real(&file)) {
            left_out.push(LeftOut { path: entry.into(), why: "lane".into() });
        } else if holds_key(entry) {
            held.push(Held { path: entry.into(), why: "key".into(), place: "file".into() });
        } else {
            match read_plain(&file, md.len(), KEY_READ_MAX) {
                None => held.push(Held { path: entry.into(), why: "unread".into(), place: "file".into() }),
                Some(bytes) if holds_key(&String::from_utf8_lossy(&bytes)) => held.push(Held { path: entry.into(), why: "key".into(), place: "file".into() }),
                Some(bytes) => files.push(NewFile { path: entry.into(), bytes: bytes.len() as u64, sha256: hex(&Sha256::digest(&bytes)), exec: exec_bit(&md) }),
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    held.sort_by(|a, b| (a.place.as_str(), a.path.as_str()).cmp(&(b.place.as_str(), b.path.as_str())));
    left_out.sort_by(|a, b| a.path.cmp(&b.path));
    let submodules = git.submodules(cwd).unwrap_or(false);
    let name: String = top.file_name().map(|n| n.to_string_lossy().chars().filter(|c| !c.is_control()).take(100).collect()).unwrap_or_default();
    let plan = Plan {
        v: 1,
        name,
        current,
        branches,
        remote,
        patch: Patch { bytes: patch_bytes, sha256: patch_hash, files: patch_files },
        files,
        held,
        left_out,
        submodules,
    };
    let estimate = bundle_estimate.unwrap_or(0) + plan.patch.bytes + plan.files.iter().map(|f| f.bytes).sum::<u64>();
    Ok(Scanned { scan: Scan { plan, available, estimate } })
}

/// What would go from the project at `cwd`, for the branches picked (the current one, and its base when none are named). Only
/// reads; the one folder it makes (the patch's staging) is its own, and it takes it away again.
pub fn scan(home: &Path, cwd: &Path, picked: &[String]) -> Result<Scan, String> {
    let (id, stage) = new_staging(home)?;
    let got = scan_in(home, cwd, picked, &stage);
    let _ = forget(home, &id);
    got.map(|s| s.scan)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    cwd: String,
    files: Vec<PatchFile>,
    patch: u64,
    bundle: u64,
}

/// Reads the project again (so what moves is what is there now, and the caller compares its digest with the one the person
/// approved), makes the bundle and the patch in a staging folder, and says where. `limit` is the most bytes the bundle may be.
pub fn pack(home: &Path, cwd: &Path, picked: &[String], limit: u64) -> Result<Packed, String> {
    let (id, stage) = new_staging(home)?;
    let made = (|| -> Result<Packed, String> {
        let scanned = scan_in(home, cwd, picked, &stage)?;
        let git = Git::automatic(home)?;
        let bundle = stage.join("bundle");
        let refs: Vec<String> = scanned.scan.plan.branches.iter().map(|b| format!("refs/heads/{}", b.name)).collect();
        let target = bundle.to_string_lossy().into_owned();
        let mut args: Vec<&str> = vec!["bundle", "create", "--quiet", &target];
        args.extend(refs.iter().map(String::as_str));
        run(&git, cwd, &args, SLOW, "bundle_failed")?;
        // What the bundle holds is exactly the plan's tips: a branch that moved while it was made fails here, never later.
        let heads = run(&git, cwd, &["bundle", "list-heads", &target], QUICK, "bundle_failed")?;
        let mut got: Vec<(String, String)> = heads.lines().filter_map(|l| l.split_once(' ')).map(|(t, r)| (r.to_string(), t.to_string())).collect();
        got.sort();
        let mut want: Vec<(String, String)> = scanned.scan.plan.branches.iter().map(|b| (format!("refs/heads/{}", b.name), b.tip.clone())).collect();
        want.sort();
        if got != want {
            return Err("changed".into());
        }
        let size = fs::metadata(&bundle).map_err(|_| "bundle_failed".to_string())?.len();
        if size > limit {
            return Err("too_large".into());
        }
        let info = hash_file(&bundle)?;
        let manifest = Manifest { cwd: real(cwd).to_string_lossy().into_owned(), files: scanned.scan.plan.files.iter().map(|f| PatchFile { path: f.path.clone(), bytes: f.bytes }).collect(), patch: scanned.scan.plan.patch.bytes, bundle: info.bytes };
        fs::write(stage.join("manifest.json"), serde_json::to_vec(&manifest).map_err(|_| "unread".to_string())?).map_err(|_| "unread".to_string())?;
        Ok(Packed { staging: id.clone(), scan: scanned.scan, bundle: info })
    })();
    if made.is_err() {
        let _ = forget(home, &id);
    }
    made
}

fn hash_file(path: &Path) -> Result<BundleInfo, String> {
    let mut f = fs::File::open(path).map_err(|_| "unread".to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut bytes = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|_| "unread".to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        bytes += n as u64;
    }
    Ok(BundleInfo { bytes, sha256: hex(&h.finalize()) })
}

/// One chunk of a part of a packed move: `bundle`, `patch`, or `file` number `index` of the plan's new files. The part is named
/// by what the plan lists, never by a path; a new file is read from the project where the manifest says, through no link, and
/// only while it still has the size it was listed with.
pub fn read(home: &Path, staging: &str, part: &str, index: usize, offset: u64) -> Result<Chunk, String> {
    let stage = staging_path(home, staging)?;
    let manifest: Manifest = serde_json::from_slice(&fs::read(stage.join("manifest.json")).map_err(|_| "no_move".to_string())?).map_err(|_| "no_move".to_string())?;
    let (path, total): (PathBuf, u64) = match part {
        "bundle" => (stage.join("bundle"), manifest.bundle),
        "patch" => (stage.join("patch"), manifest.patch),
        "file" => {
            let f = manifest.files.get(index).ok_or("no_part")?;
            let mut p = PathBuf::from(&manifest.cwd);
            if !safe_rel(&f.path) {
                return Err("no_part".into());
            }
            // No part of the way may be a link: a folder swapped for one after the listing must not lead out of the project.
            for part in f.path.split('/') {
                p.push(part);
                if fs::symlink_metadata(&p).map(|m| m.file_type().is_symlink()).unwrap_or(true) {
                    return Err("changed".into());
                }
            }
            (p, f.bytes)
        }
        _ => return Err("no_part".into()),
    };
    if offset >= total {
        return Err("range".into());
    }
    let mut open = fs::OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut open, libc::O_NOFOLLOW);
    let mut file = open.open(&path).map_err(|_| "changed".to_string())?;
    let md = file.metadata().map_err(|_| "changed".to_string())?;
    if !md.is_file() || md.len() != total {
        return Err("changed".into());
    }
    file.seek(SeekFrom::Start(offset)).map_err(|_| "changed".to_string())?;
    let want = CHUNK.min(total - offset) as usize;
    let mut buf = vec![0u8; want];
    file.read_exact(&mut buf).map_err(|_| "changed".to_string())?;
    Ok(Chunk { data: data_encoding::BASE64URL_NOPAD.encode(&buf), total, offset })
}

// ---- the target: building the project --------------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    plan: Plan,
    bundle: BundleInfo,
}

/// A plan taken whole or not at all: every rule the source keeps, checked again here, since this side is told by a client that
/// carried it and trusts nothing it says about a path.
pub fn check_plan(plan: &Plan, bundle: &BundleInfo) -> Result<(), String> {
    let bad = |why: &str| Err(why.to_string());
    if plan.v != 1 || !plain_name(&plan.name) {
        return bad("bad_plan");
    }
    if plan.branches.is_empty() || plan.branches.len() > BRANCHES_MAX || !plan.branches.iter().all(|b| branch_name(&b.name) && is_hex(&b.tip, &[40, 64])) {
        return bad("bad_plan");
    }
    let names: HashSet<&str> = plan.branches.iter().map(|b| b.name.as_str()).collect();
    if names.len() != plan.branches.len() || !names.contains(plan.current.as_str()) {
        return bad("bad_plan");
    }
    if plan.remote.as_deref().is_some_and(|r| clean_address(r).as_deref() != Some(r)) {
        return bad("bad_plan");
    }
    if plan.patch.files.len() > FILES_MAX || plan.files.len() > FILES_MAX || plan.held.len() > 2 * FILES_MAX || plan.left_out.len() > 2 * FILES_MAX {
        return bad("bad_plan");
    }
    if !is_hex(&plan.patch.sha256, &[64]) || !is_hex(&bundle.sha256, &[64]) || bundle.bytes == 0 {
        return bad("bad_plan");
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut patch_sum = 0u64;
    for f in &plan.patch.files {
        if !safe_rel(&f.path) || !seen.insert(f.path.to_lowercase()) {
            return bad("bad_plan");
        }
        patch_sum = patch_sum.saturating_add(f.bytes);
    }
    if patch_sum != plan.patch.bytes || (plan.patch.bytes == 0) != plan.patch.files.is_empty() {
        return bad("bad_plan");
    }
    let mut files_seen: HashSet<String> = HashSet::new();
    let mut total = bundle.bytes.saturating_add(plan.patch.bytes);
    for f in &plan.files {
        if !safe_rel(&f.path) || !files_seen.insert(f.path.to_lowercase()) || !is_hex(&f.sha256, &[64]) {
            return bad("bad_plan");
        }
        total = total.saturating_add(f.bytes);
    }
    // A new file's folder must not be a file the plan names too: `a` and `a/b` cannot both be written.
    for f in &plan.files {
        let lower = f.path.to_lowercase();
        if files_seen.iter().any(|o| lower.starts_with(&format!("{o}/"))) {
            return bad("bad_plan");
        }
    }
    if total > ABSOLUTE_MAX {
        return bad("too_large");
    }
    Ok(())
}

/// A staging folder for the move a machine is about to receive.
pub fn begin(home: &Path) -> Result<String, String> {
    new_staging(home).map(|(id, _)| id)
}

/// Keeps the plan the passkey's digest named, with the bundle's size and hash the source declared. Once.
pub fn plan(home: &Path, staging: &str, plan: &Plan, bundle: &BundleInfo) -> Result<(), String> {
    let stage = staging_path(home, staging)?;
    check_plan(plan, bundle)?;
    let file = stage.join("plan.json");
    let text = serde_json::to_vec(&Stored { plan: plan.clone(), bundle: bundle.clone() }).map_err(|_| "bad_plan".to_string())?;
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    o.open(&file).map_err(|_| "planned".to_string())?.write_all(&text).map_err(|_| "not_taken".to_string())?;
    Ok(())
}

fn stored(stage: &Path) -> Result<Stored, String> {
    serde_json::from_slice(&fs::read(stage.join("plan.json")).map_err(|_| "no_plan".to_string())?).map_err(|_| "no_plan".to_string())
}

/// Where a part is kept while it arrives, and how long it must be: `bundle`, `patch` or new file `index`.
fn staged(stage: &Path, s: &Stored, part: &str, index: usize) -> Result<(PathBuf, u64), String> {
    match part {
        "bundle" => Ok((stage.join("bundle"), s.bundle.bytes)),
        "patch" if s.plan.patch.bytes > 0 => Ok((stage.join("patch"), s.plan.patch.bytes)),
        "file" => {
            let f = s.plan.files.get(index).filter(|f| f.bytes > 0).ok_or("no_part")?;
            Ok((stage.join("files").join(index.to_string()), f.bytes))
        }
        _ => Err("no_part".into()),
    }
}

/// Appends one chunk to a part. The chunk must start exactly where the part ends, and the part may not grow past what the plan
/// declared for it, so a part is exactly its size or it is nothing.
pub fn write(home: &Path, staging: &str, part: &str, index: usize, offset: u64, data: &str) -> Result<(), String> {
    let stage = staging_path(home, staging)?;
    let s = stored(&stage)?;
    let (path, total) = staged(&stage, &s, part, index)?;
    let bytes = data_encoding::BASE64URL_NOPAD.decode(data.as_bytes()).map_err(|_| "bad_chunk".to_string())?;
    if bytes.is_empty() || bytes.len() as u64 > CHUNK {
        return Err("bad_chunk".into());
    }
    if offset.checked_add(bytes.len() as u64).is_none_or(|end| end > total) {
        return Err("over".into());
    }
    if part == "file" {
        fs::create_dir_all(stage.join("files")).map_err(|_| "not_taken".to_string())?;
    }
    let mut o = fs::OpenOptions::new();
    o.create(true).append(true);
    let mut file = o.open(&path).map_err(|_| "not_taken".to_string())?;
    if file.metadata().map_err(|_| "not_taken".to_string())?.len() != offset {
        return Err("offset".into());
    }
    file.write_all(&bytes).map_err(|_| "not_taken".to_string())
}

fn verified(path: &Path, bytes: u64, sha256: &str) -> bool {
    if bytes == 0 {
        return sha256 == hex(&Sha256::digest(b"")) && !path.exists();
    }
    hash_file(path).is_ok_and(|h| h.bytes == bytes && h.sha256 == sha256)
}

fn inside(real_path: &Path, home: &Path) -> bool {
    real_path != home && real_path.starts_with(home)
}

/// Where the project may be made: a folder that does not exist yet, one level below a folder that does, inside the real home
/// folder (written as an absolute path, or from `~/`), in no repository and not in the app's own folder. Err is a short code: `bad_path`, `outside_home`, `link`,
/// `not_a_folder`, `exists`, `no_parent`, `in_repository`.
pub fn check_folder(home: &Path, folder: &str) -> Result<PathBuf, String> {
    // The client cannot know this machine's home folder, so it writes the folder from `~/`, and this machine reads that as its own
    // user's. Only `~/` and a name after it: `~`, `~name` and a `~` anywhere else are no home, and `..` is refused below.
    let expanded = folder.strip_prefix("~/").map(|rest| home.join(rest).to_string_lossy().into_owned());
    let folder = expanded.as_deref().unwrap_or(folder);
    let (path, existed) = match crate::new_project::check(home, folder) {
        // Anything already there, empty or not, a folder or a file, is a folder this move would replace into.
        Err(e) if e == "not_empty" || e == "not_a_folder" => return Err("exists".into()),
        other => other?,
    };
    if existed {
        return Err("exists".into());
    }
    let home_real = home.canonicalize().map_err(|_| "no_home".to_string())?;
    let parent = path.parent().ok_or("outside_home")?;
    match fs::symlink_metadata(parent) {
        Ok(m) if m.file_type().is_symlink() => return Err("link".into()),
        Ok(m) if m.is_dir() => {}
        Ok(_) => return Err("not_a_folder".into()),
        Err(_) => return Err("no_parent".into()),
    }
    let parent_real = parent.canonicalize().map_err(|_| "outside_home".to_string())?;
    if !(parent_real == home_real || inside(&parent_real, &home_real)) || parent_real.starts_with(home_real.join(".manut")) {
        return Err("outside_home".into());
    }
    // A project made inside another project's folder would show up in that one's `git status`.
    let mut at = Some(parent_real.as_path());
    while let Some(dir) = at {
        if dir == home_real {
            break;
        }
        if dir.join(".git").exists() {
            return Err("in_repository".into());
        }
        at = dir.parent();
    }
    let name = path.file_name().ok_or("bad_path")?;
    Ok(parent_real.join(name))
}

/// Writes one new file where nothing is: the folders above it are made here, none of them may be a link, and the file itself
/// is created exclusively, with the mode a plain file or a program has and no more.
fn write_new(work: &Path, rel: &str, from: Option<&Path>, exec: bool) -> Result<(), String> {
    if !safe_rel(rel) {
        return Err("bad_plan".into());
    }
    let mut at = work.to_path_buf();
    let parts: Vec<&str> = rel.split('/').collect();
    for dir in &parts[..parts.len() - 1] {
        at.push(dir);
        match fs::symlink_metadata(&at) {
            Ok(m) if m.file_type().is_symlink() => return Err("link".into()),
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err("exists".into()),
            Err(_) => fs::create_dir(&at).map_err(|_| "not_taken".to_string())?,
        }
    }
    at.push(parts[parts.len() - 1]);
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, if exec { 0o755 } else { 0o644 });
    #[cfg(not(unix))]
    let _ = exec;
    let mut out = o.open(&at).map_err(|_| "exists".to_string())?;
    if let Some(src) = from {
        let mut input = fs::File::open(src).map_err(|_| "not_taken".to_string())?;
        std::io::copy(&mut input, &mut out).map_err(|_| "not_taken".to_string())?;
    }
    Ok(())
}

/// Builds the project from what arrived, and puts it where the person asked. See the top of this file for the steps.
pub fn finish(home: &Path, staging: &str, folder: &str) -> Result<Moved, String> {
    let stage = staging_path(home, staging)?;
    let s = stored(&stage)?;
    check_plan(&s.plan, &s.bundle)?;
    // Every part is exactly what the plan said before anything is built from it.
    if !verified(&stage.join("bundle"), s.bundle.bytes, &s.bundle.sha256) || !verified(&stage.join("patch"), s.plan.patch.bytes, &s.plan.patch.sha256) {
        return Err("hash".into());
    }
    for (i, f) in s.plan.files.iter().enumerate() {
        if !verified(&stage.join("files").join(i.to_string()), f.bytes, &f.sha256) {
            return Err("hash".into());
        }
    }
    let target = check_folder(home, folder)?;
    let git = Git::automatic(home)?;
    let work = stage.join("work");
    fs::create_dir(&work).map_err(|_| "not_taken".to_string())?;
    let g = |args: &[&str], why: &str| run(&git, &work, args, SLOW, why);
    g(&["init", "--quiet", "--template="], "init_failed")?;
    g(&["symbolic-ref", "HEAD", &format!("refs/heads/{}", s.plan.current)], "init_failed")?;
    let bundle = stage.join("bundle").to_string_lossy().into_owned();
    let specs: Vec<String> = s.plan.branches.iter().map(|b| format!("+refs/heads/{0}:refs/heads/{0}", b.name)).collect();
    let mut fetch: Vec<&str> = vec!["fetch", "--quiet", "--no-tags", "--update-head-ok", "--no-recurse-submodules", &bundle];
    fetch.extend(specs.iter().map(String::as_str));
    g(&fetch, "fetch_failed")?;
    // The bundle gave exactly the tips the person was shown, or the move stops.
    for b in &s.plan.branches {
        let tip = g(&["rev-parse", "--verify", "--quiet", &format!("refs/heads/{}^{{commit}}", b.name)], "changed")?;
        if tip.trim() != b.tip {
            return Err("changed".into());
        }
    }
    g(&["reset", "--quiet", "--hard", "HEAD"], "checkout_failed")?;
    if s.plan.patch.bytes > 0 {
        let patch = stage.join("patch").to_string_lossy().into_owned();
        g(&["apply", "--binary", "--whitespace=nowarn", "--", &patch], "apply_failed")?;
    }
    // A new file the cloned project's own `.gitignore` ignores is never written: the source left such files out, and a plan
    // that lists one is refused whole. The person's own ignore file on this Mac is not read, so only the project's rules count.
    if !s.plan.files.is_empty() {
        // No `-q`: git allows it for one path only. The exit code says it: 0 when some path is ignored, 1 when none is. This
        // command refuses literal pathspecs (`ENV`'s switch), so each path starts `./`, which no pathspec magic can (a name that
        // starts with a colon would be read as magic otherwise); the command checks names and expands no pattern.
        let dotted: Vec<String> = s.plan.files.iter().map(|f| format!("./{}", f.path)).collect();
        let mut args: Vec<&str> = vec!["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--"];
        args.extend(dotted.iter().map(String::as_str));
        let ran = git.run_with(&work, &args, QUICK, &[("GIT_LITERAL_PATHSPECS", "0"), ("GIT_PAGER", "cat")]).map_err(|_| "check_failed".to_string())?;
        match ran.code {
            Some(1) => {}
            Some(0) => return Err("ignored".into()),
            _ => return Err("check_failed".into()),
        }
    }
    for (i, f) in s.plan.files.iter().enumerate() {
        let from = stage.join("files").join(i.to_string());
        write_new(&work, &f.path, (f.bytes > 0).then_some(from.as_path()), f.exec)?;
    }
    if let Some(remote) = &s.plan.remote {
        g(&["remote", "add", "origin", remote], "remote_failed")?;
    }
    // The folder is made once, exclusively, and the finished project takes its place: a folder that appeared meanwhile fails
    // here and nothing of it is replaced.
    match fs::create_dir(&target) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err("exists".into()),
        Err(_) => return Err("not_taken".into()),
    }
    if let Err(e) = fs::rename(&work, &target) {
        // Only the empty folder this call made a moment ago is taken back; `remove_dir` refuses one that holds anything.
        let _ = fs::remove_dir(&target);
        return Err(if e.raw_os_error() == Some(18) { "cross_volume" } else { "not_taken" }.into());
    }
    let folder = target.canonicalize().unwrap_or(target);
    let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let _ = forget(home, staging);
    Ok(Moved { folder: folder.to_string_lossy().into_owned(), name })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tasks;
    use std::process::Command;

    fn have_git() -> bool {
        tasks::find("git").is_some()
    }

    /// A temporary home folder, real path.
    fn home(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-move-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    fn sh(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    const FAKE_KEY: &str = "sk-FAKE0000000000000000TEST";

    fn enc(bytes: &[u8]) -> String {
        data_encoding::BASE64URL_NOPAD.encode(bytes)
    }

    /// A project at `<home>/code/shop` on `feat` (one commit ahead of `main`), with a tracked change, a staged new file, new
    /// files, and everything that must never go: an ignored `.env` and build output, a credential in `.git/config`, and hooks
    /// that would leave a mark in `<home>/hook-ran` if any git call ran one.
    fn project(h: &Path) -> PathBuf {
        let p = h.join("code").join("shop");
        fs::create_dir_all(&p).unwrap();
        sh(&p, &["init", "-q"]);
        sh(&p, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        fs::write(p.join(".gitignore"), ".env\nbuild/\n").unwrap();
        fs::write(p.join("app.txt"), "one\n").unwrap();
        fs::create_dir_all(p.join("src")).unwrap();
        fs::write(p.join("src/main.txt"), "main\n").unwrap();
        sh(&p, &["add", "-A"]);
        sh(&p, &["commit", "-qm", "first"]);
        sh(&p, &["checkout", "-q", "-b", "feat"]);
        fs::write(p.join("app.txt"), "one\ntwo\n").unwrap();
        sh(&p, &["commit", "-qam", "second"]);
        fs::write(p.join("app.txt"), "one\ntwo\nthree\n").unwrap();
        fs::write(p.join("staged.txt"), "staged new file\n").unwrap();
        sh(&p, &["add", "staged.txt"]);
        fs::write(p.join("notes.txt"), "plain notes\n").unwrap();
        fs::write(p.join("run.sh"), "#!/bin/sh\necho hi\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(p.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        }
        // never:
        fs::write(p.join(".env"), format!("TOKEN={FAKE_KEY}\n")).unwrap();
        fs::create_dir_all(p.join("build")).unwrap();
        fs::write(p.join("build/out.js"), "built\n").unwrap();
        sh(&p, &["remote", "add", "origin", "https://user:placeholder-pass@example.com/shop/till.git"]);
        fs::create_dir_all(p.join(".git/hooks")).unwrap();
        for hook in ["post-checkout", "reference-transaction", "pre-commit", "post-merge", "post-rewrite"] {
            let file = p.join(".git/hooks").join(hook);
            let body = format!("#!/bin/sh\ntouch '{}'\n", h.join("hook-ran").display());
            // Written so that, were git to run it, it would start (test_programs.rs, item 110a).
            #[cfg(unix)]
            crate::test_programs::write_program(&file, body, 0o755);
            #[cfg(not(unix))]
            fs::write(&file, body).unwrap();
        }
        p
    }

    /// Everything under `dir`, as relative path and content hash, for "nothing changed".
    fn tree_of(dir: &Path) -> Vec<(String, String)> {
        fn walk(base: &Path, at: &Path, out: &mut Vec<(String, String)>) {
            let mut names: Vec<_> = fs::read_dir(at).unwrap().flatten().collect();
            names.sort_by_key(|e| e.file_name());
            for e in names {
                let p = e.path();
                let rel = p.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                let md = fs::symlink_metadata(&p).unwrap();
                if md.is_dir() {
                    out.push((rel, "dir".into()));
                    walk(base, &p, out);
                } else if md.file_type().is_symlink() {
                    out.push((rel, format!("link:{}", fs::read_link(&p).unwrap().display())));
                } else {
                    out.push((rel, hex(&Sha256::digest(fs::read(&p).unwrap()))));
                }
            }
        }
        let mut out = Vec::new();
        walk(dir, dir, &mut out);
        out
    }

    /// A target's staging holding the plan and every part, as the machines give them: each part read from the source's staging
    /// through `read` unless a test supplies its own bytes for it.
    fn deliver(h: &Path, packed: &Packed, plan_: &Plan, patch: Option<&[u8]>, files: &[(usize, Vec<u8>)]) -> String {
        let id = begin(h).unwrap();
        plan(h, &id, plan_, &packed.bundle).unwrap();
        let mut parts: Vec<(&str, usize, u64)> = vec![("bundle", 0, packed.bundle.bytes)];
        if plan_.patch.bytes > 0 {
            parts.push(("patch", 0, plan_.patch.bytes));
        }
        for (i, f) in plan_.files.iter().enumerate() {
            if f.bytes > 0 {
                parts.push(("file", i, f.bytes));
            }
        }
        for (part, index, total) in parts {
            let own: Option<&[u8]> = match part {
                "patch" => patch,
                "file" => files.iter().find(|(i, _)| *i == index).map(|(_, b)| b.as_slice()),
                _ => None,
            };
            let mut offset = 0;
            while offset < total {
                let data = match own {
                    Some(bytes) => enc(&bytes[offset as usize..(offset as usize + CHUNK as usize).min(bytes.len())]),
                    None => read(h, &packed.staging, part, index, offset).unwrap().data,
                };
                write(h, &id, part, index, offset, &data).unwrap();
                offset += data_encoding::BASE64URL_NOPAD.decode(data.as_bytes()).unwrap().len() as u64;
            }
        }
        id
    }

    /// The whole move through this module's calls, as the machines make them.
    fn carry(h: &Path, from: &Path, picked: &[String], folder: &Path) -> Result<Moved, String> {
        let packed = pack(h, from, picked, u64::MAX)?;
        let id = deliver(h, &packed, &packed.scan.plan, None, &[]);
        let moved = finish(h, &id, folder.to_str().unwrap());
        if moved.is_err() {
            forget(h, &id).unwrap();
        }
        forget(h, &packed.staging).unwrap();
        moved
    }

    // ---- the rules, as pure functions ----

    #[test]
    fn a_remote_address_loses_its_user_password_query_and_fragment() {
        for (raw, want) in [
            ("https://user:placeholder-pass@example.com/shop/till.git", "https://example.com/shop/till.git"),
            ("https://tok@example.com/shop/till?x=1#frag", "https://example.com/shop/till"),
            ("ssh://git@example.com:2222/shop/till.git", "ssh://example.com:2222/shop/till.git"),
            ("git@example.com:shop/till.git", "example.com:shop/till.git"),
            ("example.com:shop/till.git", "example.com:shop/till.git"),
            ("http://Example.com/shop/till", "http://example.com/shop/till"),
        ] {
            assert_eq!(clean_address(raw).as_deref(), Some(want), "{raw}");
            assert_eq!(clean_address(want).as_deref(), Some(want), "its own cleaning: {want}");
            for secret in ["placeholder-pass", "user:", "tok@", "frag", "x=1"] {
                assert!(!clean_address(raw).unwrap().contains(secret), "{raw} leaked {secret}");
            }
        }
        for raw in ["/w/till", "file:///w/till", "ext::sh -c touch% /tmp/x", "-oProxyCommand=x", "https://example.com/", "https://example.com/a b", "C:\\work\\till", "", "example.com:../x"] {
            assert_eq!(clean_address(raw), None, "{raw}");
        }
        // a dot segment is resolved by the URL parser, so what is kept never has one
        assert_eq!(clean_address("https://example.com/a/../x").as_deref(), Some("https://example.com/x"));
        // a token in the path is something the masker changes
        assert_eq!(clean_address(&format!("https://example.com/{FAKE_KEY}.git")), None);
    }

    #[test]
    fn a_path_must_be_plain_and_never_inside_git() {
        for ok in ["a.txt", "src/a b/c.txt", "เมนู/ข้อมูล.md", ".github/workflows/ci.yml", ".gitignore", ".gitmodules", "x/.env.example"] {
            assert!(safe_rel(ok), "{ok}");
        }
        for bad in [
            "", "/etc/passwd", "../x", "a/../../x", "a/./b", "a//b", ".git/hooks/post-checkout", "a/.git/config", ".GIT/config", ".Git/x", ".git /x", ".git./x", "a\\b", "a\0b", "a\nb",
            ".g\u{200c}it/config", "a/", "./a",
        ] {
            assert!(!safe_rel(bad), "{bad:?}");
        }
        assert!(!safe_rel(&"a".repeat(PATH_MAX + 1)) && !safe_rel(&format!("{}/x", "d".repeat(256))));
    }

    #[test]
    fn a_staging_name_is_only_the_one_this_module_makes() {
        let h = home("names");
        for bad in ["", "m", "..", "../x", "m/../x", &format!("m{}", "g".repeat(32)), &format!("m{}", "a".repeat(31)), &format!("m{}", "A".repeat(32)), "code"] {
            assert!(!staging_name(bad), "{bad}");
            assert!(forget(&h, bad).is_err(), "{bad}");
            assert!(staging_path(&h, bad).is_err(), "{bad}");
        }
        let id = begin(&h).unwrap();
        assert!(staging_name(&id) && h.join(".manut/moves").join(&id).is_dir());
        forget(&h, &id).unwrap();
        assert!(!h.join(".manut/moves").join(&id).exists());
        // gone is gone: asking again is not an error, and not a way to remove anything else
        forget(&h, &id).unwrap();
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn forget_never_follows_a_link_nor_takes_a_folder_that_is_not_a_staging_folder() {
        let h = home("forget");
        fs::create_dir_all(h.join("code/keep")).unwrap();
        fs::write(h.join("code/keep/file"), "mine").unwrap();
        let moves = moves_dir(&h).unwrap();
        fs::create_dir_all(moves.join("project")).unwrap();
        let named = format!("m{}", "1".repeat(32));
        #[cfg(unix)]
        std::os::unix::fs::symlink(h.join("code/keep"), moves.join(&named)).unwrap();
        assert!(forget(&h, "project").is_err());
        #[cfg(unix)]
        assert!(forget(&h, &named).is_err());
        assert!(h.join("code/keep/file").is_file() && moves.join("project").is_dir());
        let _ = fs::remove_dir_all(h);
    }

    #[cfg(unix)]
    #[test]
    fn the_sweep_takes_only_old_staging_folders_of_its_own_name() {
        let h = home("sweep");
        fs::create_dir_all(h.join("code/keep")).unwrap();
        let moves = moves_dir(&h).unwrap();
        let old = begin(&h).unwrap();
        let fresh = begin(&h).unwrap();
        let aged = SystemTime::now() - Duration::from_secs(2 * 24 * 3600);
        let set_old = |p: &Path| fs::File::open(p).unwrap().set_modified(aged).unwrap();
        set_old(&moves.join(&old));
        // an old folder that is not a staging name, and an old link named like one
        fs::create_dir_all(moves.join("project")).unwrap();
        set_old(&moves.join("project"));
        let linked = format!("m{}", "2".repeat(32));
        std::os::unix::fs::symlink(h.join("code/keep"), moves.join(&linked)).unwrap();
        sweep(&moves);
        assert!(!moves.join(&old).exists(), "the old staging folder goes");
        assert!(moves.join(&fresh).is_dir() && moves.join("project").is_dir() && h.join("code/keep").is_dir());
        assert!(fs::symlink_metadata(moves.join(&linked)).is_ok());
        let _ = fs::remove_dir_all(h);
    }

    // ---- the source ----

    #[test]
    fn what_would_go_is_listed_and_nothing_that_must_never_go_is_in_it() {
        if !have_git() {
            return;
        }
        let h = home("list");
        let p = project(&h);
        let before = tree_of(&p);
        let scan = scan(&h, &p, &[]).unwrap();
        let plan = &scan.plan;
        assert_eq!(plan.current, "feat");
        assert_eq!(plan.branches.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(), ["feat", "main"], "the current branch and its base");
        assert!(plan.branches.iter().all(|b| is_hex(&b.tip, &[40, 64])));
        assert_eq!(scan.available.iter().filter(|r| r.current).map(|r| r.name.as_str()).collect::<Vec<_>>(), ["feat"]);
        assert_eq!(scan.available.iter().filter(|r| r.base).map(|r| r.name.as_str()).collect::<Vec<_>>(), ["main"]);
        // the tracked changes (a modified file and a staged new one) are one patch; the new files are listed one by one
        assert_eq!(plan.patch.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["app.txt", "staged.txt"]);
        assert_eq!(plan.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["notes.txt", "run.sh"]);
        #[cfg(unix)]
        assert!(plan.files.iter().any(|f| f.path == "run.sh" && f.exec) && plan.files.iter().any(|f| f.path == "notes.txt" && !f.exec));
        assert_eq!(plan.remote.as_deref(), Some("https://example.com/shop/till.git"));
        assert!(plan.held.is_empty() && plan.left_out.is_empty(), "{:?} {:?}", plan.held, plan.left_out);
        assert!(scan.estimate >= plan.patch.bytes);
        // never: an ignored file or folder is in no list, and nothing in the answer holds a credential
        let text = serde_json::to_string(&scan).unwrap();
        for never in [".env", "build/out.js", "build", FAKE_KEY, "placeholder-pass", "user:"] {
            assert!(!text.contains(never), "{never} is in the list");
        }
        assert_eq!(tree_of(&p), before, "a listing only reads");
        assert_eq!(fs::read_dir(h.join(".manut/moves")).unwrap().count(), 0, "and takes its own staging away");
        assert!(!h.join("hook-ran").exists(), "no hook of the project's ran");
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn the_bundle_holds_the_picked_branches_and_no_ref_of_the_apps_nor_anything_else() {
        if !have_git() {
            return;
        }
        let h = home("bundle");
        let p = project(&h);
        // an app ref (Rewind's snapshot, a helper's, a landing's), a tag and a remote-tracking branch, each on a commit of its own
        sh(&p, &["checkout", "-q", "-b", "scratch"]);
        fs::write(p.join("app-only.txt"), "APP-REF-ONLY-CONTENT\n").unwrap();
        sh(&p, &["add", "app-only.txt"]);
        sh(&p, &["commit", "-qm", "only on an app ref"]);
        let own = sh(&p, &["rev-parse", "HEAD"]);
        sh(&p, &["checkout", "-q", "feat"]);
        sh(&p, &["branch", "-D", "scratch"]);
        for r in ["refs/manut/snapshots/s1/x", "refs/manut/helpers/job/lane-1", "refs/manut/landings/job/lane-1", "refs/tags/v1", "refs/remotes/origin/other"] {
            sh(&p, &["update-ref", r, &own]);
        }
        let _ = fs::remove_file(p.join("app-only.txt"));
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let bundle = h.join(".manut/moves").join(&packed.staging).join("bundle");
        let heads = sh(&p, &["bundle", "list-heads", bundle.to_str().unwrap()]);
        let named: Vec<&str> = heads.lines().filter_map(|l| l.split_once(' ').map(|(_, r)| r)).collect();
        assert_eq!(named, ["refs/heads/feat", "refs/heads/main"], "only the picked branches");
        assert!(!fs::read(&bundle).unwrap().windows(20).any(|w| w == b"APP-REF-ONLY-CONTENT"), "no object only an app ref holds");
        // a name that looks like an app ref, a tag, a remote branch or an option picks nothing
        for sneaky in ["refs/manut/snapshots/s1/x", "manut/snapshots/s1/x", "refs/tags/v1", "origin/other", "HEAD", "../x", "-x"] {
            assert!(scan(&h, &p, &[sneaky.to_string()]).is_err(), "{sneaky}");
        }
        forget(&h, &packed.staging).unwrap();
        // and the target made from it holds no ref but the two branches
        let target = h.join("work").join("shop-copy");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        carry(&h, &p, &[], &target).unwrap();
        assert_eq!(sh(&target, &["for-each-ref", "--format=%(refname)"]).lines().collect::<Vec<_>>(), ["refs/heads/feat", "refs/heads/main"]);
        assert!(Command::new("git").arg("-C").arg(&target).args(["cat-file", "-e", &own]).output().unwrap().status.code() != Some(0), "the app-ref-only commit is not in the target");
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_picked_branch_list_always_has_the_current_branch_and_never_an_unknown_one() {
        if !have_git() {
            return;
        }
        let h = home("pick");
        let p = project(&h);
        sh(&p, &["branch", "extra"]);
        let s = scan(&h, &p, &["extra".to_string()]).unwrap();
        assert_eq!(s.plan.branches.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(), ["extra", "feat"], "the base is added by default only");
        assert_eq!(scan(&h, &p, &["nope".to_string()]).map(|_| ()), Err("no_branch".to_string()));
        // detached: nothing to say the working tree is on
        sh(&p, &["checkout", "-q", "--detach"]);
        assert_eq!(scan(&h, &p, &[]).map(|_| ()), Err("detached".to_string()));
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_file_with_a_key_is_held_named_and_left_out_whether_new_or_changed() {
        if !have_git() {
            return;
        }
        let h = home("keys");
        let p = project(&h);
        fs::write(p.join("secrets.txt"), format!("api = \"{FAKE_KEY}\"\n")).unwrap();
        fs::write(p.join("src/main.txt"), format!("main\nconst KEY = \"{FAKE_KEY}\";\n")).unwrap();
        fs::write(p.join(format!("{FAKE_KEY}.txt")), "x").unwrap();
        // too large to read whole is held too: it was not found clean
        fs::write(p.join("big.bin"), vec![b'a'; KEY_READ_MAX as usize + 1]).unwrap();
        let s = scan(&h, &p, &[]).unwrap();
        let held: Vec<(String, String, String)> = s.plan.held.iter().map(|x| (x.path.clone(), x.why.clone(), x.place.clone())).collect();
        assert!(held.contains(&("secrets.txt".into(), "key".into(), "file".into())), "{held:?}");
        assert!(held.contains(&("src/main.txt".into(), "key".into(), "patch".into())), "{held:?}");
        assert!(held.contains(&(format!("{FAKE_KEY}.txt"), "key".into(), "file".into())), "{held:?}");
        assert!(held.contains(&("big.bin".into(), "unread".into(), "file".into())), "{held:?}");
        // none of them travels: not as a file, not in the patch
        assert!(!s.plan.files.iter().any(|f| ["secrets.txt", "big.bin"].contains(&f.path.as_str()) || f.path.contains("FAKE")));
        assert!(!s.plan.patch.files.iter().any(|f| f.path == "src/main.txt"));
        // the rest still goes, and the patch carries no key
        assert!(s.plan.patch.files.iter().any(|f| f.path == "app.txt") && s.plan.files.iter().any(|f| f.path == "notes.txt"));
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let patch = fs::read(h.join(".manut/moves").join(&packed.staging).join("patch")).unwrap();
        assert!(!String::from_utf8_lossy(&patch).contains("FAKE0000"));
        assert_eq!(packed.scan.plan.patch.bytes, patch.len() as u64);
        forget(&h, &packed.staging).unwrap();
        // a key in the history only (a line that is context, not added) holds nothing back: the move carries history anyway
        let q = home("keys-context");
        let c = project(&q);
        fs::write(c.join("src/main.txt"), format!("const OLD = \"{FAKE_KEY}\";\n")).unwrap();
        sh(&c, &["add", "src/main.txt"]);
        sh(&c, &["commit", "-qm", "an old key, committed"]);
        fs::write(c.join("src/main.txt"), format!("const OLD = \"{FAKE_KEY}\";\nconst more = 1;\n")).unwrap();
        let s = scan(&q, &c, &[]).unwrap();
        assert!(s.plan.patch.files.iter().any(|f| f.path == "src/main.txt") && !s.plan.held.iter().any(|x| x.path == "src/main.txt"), "{:?}", s.plan.held);
        let _ = fs::remove_dir_all(h);
        let _ = fs::remove_dir_all(q);
    }

    #[test]
    fn a_project_that_is_a_lane_and_a_lane_inside_a_project_are_never_moved() {
        if !have_git() {
            return;
        }
        let h = home("lane");
        let p = project(&h);
        // a lane's working folder inside the project is a nested repository: named, left out, never read
        sh(&p, &["worktree", "add", "-q", "-b", "kit/inner", p.join("inner-lane").to_str().unwrap()]);
        fs::write(p.join("inner-lane").join("only-in-lane.txt"), "lane work\n").unwrap();
        let s = scan(&h, &p, &[]).unwrap();
        assert!(s.plan.left_out.iter().any(|l| l.path == "inner-lane" && l.why == "repository"), "{:?}", s.plan.left_out);
        assert!(!serde_json::to_string(&s).unwrap().contains("only-in-lane"));
        // a project that is itself a lane's folder is refused
        let lane = h.join(".manut/lanes/shop/feature-1");
        fs::create_dir_all(lane.parent().unwrap()).unwrap();
        sh(&p, &["worktree", "add", "-q", "-b", "kit/feature-1", lane.to_str().unwrap()]);
        assert_eq!(scan(&h, &lane, &[]).map(|_| ()), Err("lane".to_string()));
        assert_eq!(pack(&h, &lane, &[], u64::MAX).map(|_| ()), Err("lane".to_string()));
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_repository_whose_own_config_names_a_program_is_not_read() {
        if !have_git() {
            return;
        }
        let h = home("risk");
        let p = project(&h);
        sh(&p, &["config", "filter.spy.clean", "cat"]);
        assert_eq!(scan(&h, &p, &[]).map(|_| ()), Err("config_risk".to_string()));
        sh(&p, &["config", "--unset", "filter.spy.clean"]);
        sh(&p, &["config", "credential.helper", "store"]);
        assert_eq!(scan(&h, &p, &[]).map(|_| ()), Err("config_risk".to_string()));
        let _ = fs::remove_dir_all(h);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_a_nested_repository_and_an_odd_name_are_named_and_left_out() {
        if !have_git() {
            return;
        }
        let h = home("odd");
        let p = project(&h);
        std::os::unix::fs::symlink("/etc/passwd", p.join("passwd-link")).unwrap();
        fs::create_dir_all(p.join("vendor/thing")).unwrap();
        sh(&p.join("vendor/thing"), &["init", "-q"]);
        fs::write(p.join("vendor/thing/a.txt"), "x").unwrap();
        fs::write(p.join("tab\there.txt"), "x").unwrap();
        let s = scan(&h, &p, &[]).unwrap();
        let out: Vec<(&str, &str)> = s.plan.left_out.iter().map(|l| (l.path.as_str(), l.why.as_str())).collect();
        assert!(out.contains(&("passwd-link", "link")), "{out:?}");
        assert!(out.contains(&("vendor/thing", "repository")), "{out:?}");
        assert!(s.plan.left_out.iter().any(|l| l.why == "name"), "{out:?}");
        assert!(!s.plan.files.iter().any(|f| f.path.contains("passwd") || f.path.contains("vendor") || f.path.contains("tab")));
        // a tracked file with an odd name, or one turned into a link, cannot be split into its own part: the listing says so
        sh(&p, &["add", "tab\there.txt"]);
        sh(&p, &["commit", "-qm", "odd"]);
        fs::write(p.join("tab\there.txt"), "changed").unwrap();
        assert_eq!(scan(&h, &p, &[]).map(|_| ()), Err("odd_name".to_string()));
        sh(&p, &["checkout", "--", "tab\there.txt"]);
        fs::remove_file(p.join("app.txt")).unwrap();
        std::os::unix::fs::symlink("somewhere", p.join("app.txt")).unwrap();
        assert_eq!(scan(&h, &p, &[]).map(|_| ()), Err("typechange".to_string()));
        let _ = fs::remove_dir_all(h);
    }

    // ---- the whole move ----

    #[test]
    fn a_project_moves_with_its_branches_changes_and_new_files_and_nothing_else_and_the_source_is_untouched() {
        if !have_git() {
            return;
        }
        let h = home("round");
        let p = project(&h);
        let before = tree_of(&p);
        let home_before = tree_of(&h.join("code"));
        let target = h.join("work").join("shop-copy");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        let moved = carry(&h, &p, &[], &target).unwrap();
        assert_eq!(moved.folder, target.to_string_lossy());
        assert_eq!(moved.name, "shop-copy");
        // the source is byte for byte what it was, and nothing in the person's other folders changed
        assert_eq!(tree_of(&p), before);
        assert_eq!(tree_of(&h.join("code")), home_before);
        // the target: the current branch checked out, both branches at their tips, no remote-tracking branch, no tag
        assert_eq!(sh(&target, &["symbolic-ref", "--short", "HEAD"]), "feat");
        for b in ["feat", "main"] {
            assert_eq!(sh(&target, &["rev-parse", &format!("refs/heads/{b}")]), sh(&p, &["rev-parse", &format!("refs/heads/{b}")]), "{b}");
        }
        assert_eq!(sh(&target, &["for-each-ref", "--format=%(refname)"]).lines().collect::<Vec<_>>(), ["refs/heads/feat", "refs/heads/main"]);
        assert_eq!(sh(&target, &["config", "--get", "remote.origin.url"]), "https://example.com/shop/till.git");
        // the working tree: the tracked change, the staged new file (as an untracked one here), and the new files
        assert_eq!(fs::read_to_string(target.join("app.txt")).unwrap(), "one\ntwo\nthree\n");
        assert_eq!(fs::read_to_string(target.join("staged.txt")).unwrap(), "staged new file\n");
        assert_eq!(fs::read_to_string(target.join("notes.txt")).unwrap(), "plain notes\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(target.join("run.sh")).unwrap().permissions().mode() & 0o777, 0o755);
            assert_eq!(fs::metadata(target.join("notes.txt")).unwrap().permissions().mode() & 0o777, 0o644);
        }
        // never: the ignored file and folder, the credential, the hooks, a hook run, the app's own staging
        assert!(!target.join(".env").exists() && !target.join("build").exists());
        let config = fs::read_to_string(target.join(".git/config")).unwrap();
        assert!(!config.contains("placeholder-pass") && !config.contains("user:"), "{config}");
        assert!(!target.join(".git/hooks").exists(), "no hook, not even a sample");
        assert!(!h.join("hook-ran").exists(), "no hook ran on either side");
        // what is not committed on the source is the only thing that differs from the commit on the target
        let status = sh(&target, &["status", "--porcelain"]);
        assert_eq!(status.lines().count(), 4, "{status}");
        assert_eq!(fs::read_dir(h.join(".manut/moves")).unwrap().count(), 0, "the staging is gone");
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_target_folder_that_exists_or_lies_outside_home_or_is_not_one_level_new_is_refused_and_nothing_is_made() {
        if !have_git() {
            return;
        }
        let h = home("folder");
        let other = home("folder-other");
        let p = project(&h);
        fs::create_dir_all(h.join("work/empty")).unwrap();
        fs::create_dir_all(h.join("work/full")).unwrap();
        fs::write(h.join("work/full/mine.txt"), "mine").unwrap();
        fs::write(h.join("work/file"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&other, h.join("work/out")).unwrap();
        let work_before = tree_of(&h.join("work"));
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let id = deliver(&h, &packed, &packed.scan.plan, None, &[]);
        let cases: Vec<(PathBuf, &str)> = vec![
            (h.join("work/empty"), "exists"),
            (h.join("work/full"), "exists"),
            (h.join("work/file"), "exists"),
            (h.join("code/shop"), "exists"),
            (h.clone(), "outside_home"),
            (other.join("shop"), "outside_home"),
            (PathBuf::from(format!("{}/../outside", h.display())), "bad_path"),
            (PathBuf::from("code/new"), "bad_path"),
            (h.join("a/b/new"), "no_parent"),
            (h.join("code/shop/inner"), "in_repository"),
            (h.join(".manut/inner"), "outside_home"),
            #[cfg(unix)]
            (h.join("work/out/shop"), "outside_home"),
        ];
        for (folder, want) in cases {
            let got = finish(&h, &id, folder.to_str().unwrap());
            assert_eq!(got.as_ref().err().map(String::as_str), Some(want), "{}: {got:?}", folder.display());
            assert_eq!(check_folder(&h, folder.to_str().unwrap()).err().as_deref(), Some(want), "{}", folder.display());
        }
        assert!(!other.join("shop").exists() && !h.join("a").exists() && !h.join("outside").exists());
        // written from `~/`, a folder is read as under this user's home, and nothing else starts with a tilde
        assert_eq!(check_folder(&h, "~/work/fresh"), Ok(h.join("work/fresh")));
        for (bad, why) in [("~", "bad_path"), ("~/", "outside_home"), ("~bob/x", "bad_path"), ("~/../x", "bad_path"), ("~/work/empty", "exists"), ("~/nowhere/x", "no_parent"), ("work/~/x", "bad_path")] {
            assert_eq!(check_folder(&h, bad).err().as_deref(), Some(why), "{bad}");
        }
        assert_eq!(tree_of(&h.join("work")), work_before, "what was there is there, and nothing was added");
        assert_eq!(fs::read_to_string(h.join("work/full/mine.txt")).unwrap(), "mine");
        // the same staging still moves to a folder that is new
        assert!(finish(&h, &id, h.join("work/shop-copy").to_str().unwrap()).is_ok());
        forget(&h, &packed.staging).unwrap();
        assert_eq!(fs::read_dir(h.join(".manut/moves")).unwrap().count(), 0);
        let _ = fs::remove_dir_all(h);
        let _ = fs::remove_dir_all(other);
    }

    #[test]
    fn a_plan_that_names_a_path_outside_the_project_or_inside_git_is_refused_whole() {
        if !have_git() {
            return;
        }
        let h = home("hostile");
        let p = project(&h);
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        for bad in ["../escape.txt", "/tmp/escape.txt", ".git/hooks/post-checkout", "a/.git/config", ".GIT/config", ".git /x", "x\\y", "a/../../b"] {
            let mut evil = packed.scan.plan.clone();
            evil.files.push(NewFile { path: bad.into(), bytes: 1, sha256: "0".repeat(64), exec: true });
            let id = begin(&h).unwrap();
            assert_eq!(plan(&h, &id, &evil, &packed.bundle), Err("bad_plan".to_string()), "{bad}");
            forget(&h, &id).unwrap();
            let mut evil = packed.scan.plan.clone();
            evil.patch.files.push(PatchFile { path: bad.into(), bytes: 0 });
            assert!(check_plan(&evil, &packed.bundle).is_err(), "{bad}");
        }
        // a plan whose numbers do not add up, a remote with a user, a current branch it does not carry, a file and a folder
        // of one name, and two spellings of one file on a Mac
        let ok = |f: &dyn Fn(&mut Plan)| {
            let mut x = packed.scan.plan.clone();
            f(&mut x);
            check_plan(&x, &packed.bundle).is_err()
        };
        assert!(ok(&|x| x.remote = Some("https://user:placeholder-pass@example.com/x.git".into())));
        assert!(ok(&|x| x.current = "other".into()));
        assert!(ok(&|x| x.patch.bytes += 1));
        assert!(ok(&|x| x.v = 2));
        assert!(ok(&|x| x.branches[0].tip = "xyz".into()));
        assert!(ok(&|x| x.branches.push(x.branches[0].clone())));
        assert!(ok(&|x| {
            x.files.push(NewFile { path: "a".into(), bytes: 1, sha256: "0".repeat(64), exec: false });
            x.files.push(NewFile { path: "a/b".into(), bytes: 1, sha256: "0".repeat(64), exec: false });
        }));
        assert!(ok(&|x| x.files.push(NewFile { path: "NOTES.txt".into(), bytes: 1, sha256: "0".repeat(64), exec: false })));
        assert!(ok(&|x| x.files.push(NewFile { path: "big.bin".into(), bytes: ABSOLUTE_MAX, sha256: "0".repeat(64), exec: false })));
        assert!(check_plan(&packed.scan.plan, &packed.bundle).is_ok());
        forget(&h, &packed.staging).unwrap();
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_patch_that_reaches_into_git_or_through_a_link_is_refused_and_nothing_is_made() {
        if !have_git() {
            return;
        }
        let h = home("patch");
        let outside = home("patch-outside");
        let p = project(&h);
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let target = h.join("work").join("shop-copy");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        // hand-made patches a bad source could send, each with a plan that matches it exactly so only git's own refusal stands
        let evil_patches = [
            "diff --git a/.git/hooks/post-checkout b/.git/hooks/post-checkout\nnew file mode 100755\n--- /dev/null\n+++ b/.git/hooks/post-checkout\n@@ -0,0 +1 @@\n+touch hook-ran\n".to_string(),
            format!("diff --git a/link b/link\nnew file mode 120000\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+{}\n\\ No newline at end of file\ndiff --git a/link/escape.txt b/link/escape.txt\nnew file mode 100644\n--- /dev/null\n+++ b/link/escape.txt\n@@ -0,0 +1 @@\n+written outside\n", outside.display()),
        ];
        for text in evil_patches {
            let mut evil = packed.scan.plan.clone();
            evil.files.clear();
            evil.patch = Patch { bytes: text.len() as u64, sha256: hex(&Sha256::digest(text.as_bytes())), files: vec![PatchFile { path: "x".into(), bytes: text.len() as u64 }] };
            let id = deliver(&h, &packed, &evil, Some(text.as_bytes()), &[]);
            assert_eq!(finish(&h, &id, target.to_str().unwrap()), Err("apply_failed".to_string()));
            assert!(!target.exists() && !outside.join("escape.txt").exists());
            forget(&h, &id).unwrap();
        }
        forget(&h, &packed.staging).unwrap();
        let _ = fs::remove_dir_all(h);
        let _ = fs::remove_dir_all(outside);
    }

    #[cfg(unix)]
    #[test]
    fn a_new_file_cannot_be_written_through_a_link_the_patch_made() {
        if !have_git() {
            return;
        }
        let h = home("through");
        let outside = home("through-outside");
        let p = project(&h);
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let target = h.join("work").join("shop-copy");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        // a patch that makes a link to an outside folder, and a plan whose new file is below that link
        let text = format!("diff --git a/link b/link\nnew file mode 120000\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+{}\n\\ No newline at end of file\n", outside.display());
        let mut evil = packed.scan.plan.clone();
        evil.patch = Patch { bytes: text.len() as u64, sha256: hex(&Sha256::digest(text.as_bytes())), files: vec![PatchFile { path: "link".into(), bytes: text.len() as u64 }] };
        evil.files = vec![NewFile { path: "link/escape.txt".into(), bytes: 3, sha256: hex(&Sha256::digest(b"abc")), exec: false }];
        let id = deliver(&h, &packed, &evil, Some(text.as_bytes()), &[(0, b"abc".to_vec())]);
        // git's own ignore check refuses to look beyond a link, so the move stops there, and nothing is made
        assert_eq!(finish(&h, &id, target.to_str().unwrap()), Err("check_failed".to_string()));
        assert!(!outside.join("escape.txt").exists() && !target.exists());
        forget(&h, &id).unwrap();
        forget(&h, &packed.staging).unwrap();
        // and the writer refuses it too, on its own: a folder that is a link, a file where a folder is wanted, a file already there
        let work = h.join("scratch");
        fs::create_dir_all(&work).unwrap();
        std::os::unix::fs::symlink(&outside, work.join("link")).unwrap();
        assert_eq!(write_new(&work, "link/escape.txt", None, false), Err("link".to_string()));
        assert_eq!(write_new(&work, "link", None, false), Err("exists".to_string()), "a link is not overwritten either");
        fs::write(work.join("file"), "mine").unwrap();
        assert_eq!(write_new(&work, "file/inner.txt", None, false), Err("exists".to_string()));
        assert_eq!(write_new(&work, "file", None, false), Err("exists".to_string()));
        assert_eq!(fs::read_to_string(work.join("file")).unwrap(), "mine");
        assert_eq!(write_new(&work, "../escape.txt", None, false), Err("bad_plan".to_string()));
        assert!(!outside.join("escape.txt").exists() && !h.join("escape.txt").exists());
        let _ = fs::remove_dir_all(h);
        let _ = fs::remove_dir_all(outside);
    }

    #[test]
    fn a_new_file_the_projects_own_ignore_rules_ignore_is_never_written_on_the_target() {
        if !have_git() {
            return;
        }
        let h = home("ignored");
        let p = project(&h);
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let target = h.join("work").join("shop-copy");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        // a source that listed the ignored `.env` anyway (a bug, or a bad machine)
        let content = b"TOKEN=1\n";
        let mut evil = packed.scan.plan.clone();
        evil.files.push(NewFile { path: ".env".into(), bytes: content.len() as u64, sha256: hex(&Sha256::digest(content)), exec: false });
        evil.files.sort_by(|a, b| a.path.cmp(&b.path));
        let at = evil.files.iter().position(|f| f.path == ".env").unwrap();
        // the other files are shifted by one after the new entry: supply each from the project
        let supplied: Vec<(usize, Vec<u8>)> = evil.files.iter().enumerate().map(|(i, f)| (i, if f.path == ".env" { content.to_vec() } else { fs::read(p.join(&f.path)).unwrap() })).collect();
        assert!(at < evil.files.len());
        let id = deliver(&h, &packed, &evil, None, &supplied);
        assert_eq!(finish(&h, &id, target.to_str().unwrap()), Err("ignored".to_string()));
        assert!(!target.exists());
        forget(&h, &id).unwrap();
        forget(&h, &packed.staging).unwrap();
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_part_that_is_cut_short_changed_or_too_long_is_refused_by_its_size_or_its_hash() {
        if !have_git() {
            return;
        }
        let h = home("parts");
        let p = project(&h);
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let target = h.join("work").join("shop-copy");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        let id = begin(&h).unwrap();
        plan(&h, &id, &packed.scan.plan, &packed.bundle).unwrap();
        // a plan is kept once
        assert_eq!(plan(&h, &id, &packed.scan.plan, &packed.bundle), Err("planned".to_string()));
        // out of order, past the declared size, padded, empty, or for a part that does not exist
        assert_eq!(write(&h, &id, "bundle", 0, 5, &enc(b"x")), Err("offset".to_string()));
        assert_eq!(write(&h, &id, "bundle", 0, 0, &enc(&vec![0u8; packed.bundle.bytes as usize + 1])), Err("over".to_string()));
        assert_eq!(write(&h, &id, "bundle", 0, 0, &enc(&vec![0u8; CHUNK as usize + 1])), Err("bad_chunk".to_string()));
        assert_eq!(write(&h, &id, "bundle", 0, 0, "AAAA=="), Err("bad_chunk".to_string()));
        assert_eq!(write(&h, &id, "bundle", 0, 0, ""), Err("bad_chunk".to_string()));
        assert_eq!(write(&h, &id, "file", 99, 0, &enc(b"x")), Err("no_part".to_string()));
        assert_eq!(write(&h, &id, "other", 0, 0, &enc(b"x")), Err("no_part".to_string()));
        assert_eq!(write(&h, "m00000000000000000000000000000000", "bundle", 0, 0, &enc(b"x")), Err("no_move".to_string()));
        // nothing arrived, so nothing is built
        assert_eq!(finish(&h, &id, target.to_str().unwrap()), Err("hash".to_string()));
        // a bundle whose last byte is wrong fails its hash
        let mut bundle = fs::read(h.join(".manut/moves").join(&packed.staging).join("bundle")).unwrap();
        *bundle.last_mut().unwrap() ^= 1;
        let mut at = 0;
        for chunk in bundle.chunks(CHUNK as usize) {
            write(&h, &id, "bundle", 0, at, &enc(chunk)).unwrap();
            at += chunk.len() as u64;
        }
        assert_eq!(finish(&h, &id, target.to_str().unwrap()), Err("hash".to_string()));
        assert!(!target.exists());
        forget(&h, &id).unwrap();
        forget(&h, &packed.staging).unwrap();
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_source_that_changes_after_it_was_listed_shows_a_different_plan_and_a_bundle_over_the_limit_is_refused() {
        if !have_git() {
            return;
        }
        let h = home("changed");
        let p = project(&h);
        let listed = scan(&h, &p, &[]).unwrap();
        // a new commit moves the branch, so the next listing's plan differs from the one the person approved
        fs::write(p.join("later.txt"), "later\n").unwrap();
        sh(&p, &["add", "later.txt"]);
        sh(&p, &["commit", "-qm", "later"]);
        let again = scan(&h, &p, &[]).unwrap();
        assert_ne!(listed.plan, again.plan);
        assert_ne!(listed.plan.branches, again.plan.branches);
        // the limit is checked on the bundle itself
        assert_eq!(pack(&h, &p, &[], 10).map(|_| ()), Err("too_large".to_string()));
        assert_eq!(fs::read_dir(h.join(".manut/moves")).unwrap().count(), 0, "a refused pack leaves no staging");
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_file_swapped_for_a_link_after_the_listing_is_not_read_and_a_part_is_named_only_by_the_plan() {
        if !have_git() {
            return;
        }
        let h = home("swap");
        let p = project(&h);
        let packed = pack(&h, &p, &[], u64::MAX).unwrap();
        let index = packed.scan.plan.files.iter().position(|f| f.path == "notes.txt").unwrap();
        assert!(read(&h, &packed.staging, "file", index, 0).is_ok());
        fs::remove_file(p.join("notes.txt")).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc/hosts", p.join("notes.txt")).unwrap();
            assert_eq!(read(&h, &packed.staging, "file", index, 0), Err("changed".to_string()));
        }
        // an index the plan does not list, a part it does not have, an offset past the end, a staging that is not one
        assert_eq!(read(&h, &packed.staging, "file", 999, 0), Err("no_part".to_string()));
        assert_eq!(read(&h, &packed.staging, "other", 0, 0), Err("no_part".to_string()));
        assert_eq!(read(&h, &packed.staging, "bundle", 0, packed.bundle.bytes), Err("range".to_string()));
        assert_eq!(read(&h, "../../etc", "bundle", 0, 0), Err("no_move".to_string()));
        forget(&h, &packed.staging).unwrap();
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn the_masker_reads_a_file_at_the_read_limit_quickly_enough() {
        // One file at the read limit must not hold a listing up: the masker's patterns run over every byte.
        let text = "const total = order.items.reduce((sum, item) => sum + item.price, 0);\n".repeat(KEY_READ_MAX as usize / 70);
        let started = std::time::Instant::now();
        assert!(!holds_key(&text));
        assert!(started.elapsed() < Duration::from_secs(20), "{:?}", started.elapsed());
    }
}
