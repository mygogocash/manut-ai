//! Move it out: a key found in Kit's code taken out of the file and into this Mac's keychain (item 293b; `docs/code-editor.md`,
//! "Kit needing a secret, and a key moved out of the code").
//!
//! The owner decided on 6 Dec 2026 that a developer's secrets live in the macOS keychain, never a file. A key Kit wrote into a
//! file is found on the page by the masker; moving it is done here, in the shell, and not by Kit: Kit would have to read the key
//! to move it, and what Kit reads goes to the model. The page never holds the key either. It learns the file, the line's
//! number, the line with the key masked, the line as it will be, and the variable's name.
//!
//! The ask settles once. [`Moves::ask`] writes down the exact move (the file, its hash, the line, the name), opens it as a
//! request in approval-core's rules in the shell (`session_core::asks`, the Rust twin of `packages/approval-core`), and answers
//! it with that request's id. The page opens the same id as its own approval-core request, for the card. [`Moves::settle`]
//! decides the shell's request under approval-core's rules first, and only a decision that settled it makes the [`Settled`]
//! proof the one function that writes ([`apply`]) cannot run without. So code in the page that calls the ask and then the
//! settlement with a Yes still goes through approval-core: an expired, withdrawn or already decided request is refused there and
//! nothing is moved. Nothing the page sends at settlement can change what is moved or where. The value is read again from the
//! file at settlement, held in `Zeroizing` buffers, written to the keychain through `preview_secrets::save` and never logged or
//! handed back.

use crate::session_core::asks::{ApprovalOption, DecideResult, Decision, InMemoryApprovalStore, NewApprovalRequest, OpenResult, SettledDecision, Stamp};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

/// The largest file a move reads: a source file with a key in it, not a bundle or a data file.
const FILE_MAX: u64 = 1024 * 1024;

/// How long an ask waits for its answer: a move asked about and left on screen is asked again rather than settled late.
const ASK_LIFE: Duration = Duration::from_secs(30 * 60);

/// The name a key gets when nothing before it names it.
const FALLBACK_NAME: &str = "SECRET_KEY";

/// How a file of one kind reads a variable from the environment.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Lang {
    Js,
    Python,
    Ruby,
}

impl Lang {
    fn of(path: &Path) -> Option<Lang> {
        match path.extension()?.to_str()? {
            "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "mts" | "cts" => Some(Lang::Js),
            "py" => Some(Lang::Python),
            "rb" => Some(Lang::Ruby),
            _ => None,
        }
    }

    /// What stands where the quoted key stood. Each gives an empty string when the variable is not set, so the code keeps the
    /// type it had (a string) and a run without the secret behaves as one with a blank value, never as one with the old key.
    fn read(self, name: &str, braced: bool) -> String {
        match self {
            // a JSX attribute's value is an expression only inside braces: `apiKey={...}`, not `apiKey=(...)`
            Lang::Js if braced => format!("{{process.env.{name} ?? \"\"}}"),
            Lang::Js => format!("(process.env.{name} ?? \"\")"),
            Lang::Python => format!("os.environ.get(\"{name}\", \"\")"),
            Lang::Ruby => format!("ENV.fetch(\"{name}\", \"\")"),
        }
    }
}

/// Where the key is in a file's text and what takes its place, found by [`find`].
#[derive(Debug, PartialEq, Eq)]
pub struct Found {
    /// The line's number, from 1.
    pub line: usize,
    /// The bytes of the quoted string in the whole text, the quotes included.
    quoted: std::ops::Range<usize>,
    /// The name the variable before it suggests, upper snake case.
    pub suggested: String,
    lang: Lang,
    /// The string is the value of a JSX attribute, so its replacement needs braces.
    braced: bool,
}

/// The first key the masker hides in `text`, a file of the kind `path` names, as one quoted string a move can replace.
/// Err `unsupported` for a file of another kind (or Python without `import os`), `no_key` when the masker hides nothing,
/// `not_quoted` when the key is not inside one plain quoted string on its line.
pub fn find(path: &Path, text: &str) -> Result<Found, String> {
    let lang = Lang::of(path).ok_or("unsupported")?;
    let span = crate::mask::mask_spans(text).into_iter().next().ok_or("no_key")?;
    if lang == Lang::Python && !imports_os_before(&text[..span.start]) {
        return Err("unsupported".into());
    }
    let line_start = text[..span.start].rfind('\n').map_or(0, |i| i + 1);
    let line_end = text[span.start..].find('\n').map_or(text.len(), |i| span.start + i);
    if span.end > line_end {
        return Err("not_quoted".into());
    }
    let line = &text[line_start..line_end];
    let (s, e) = (span.start - line_start, span.end - line_start);
    let quoted = quoted_around(line, s, e).ok_or("not_quoted")?;
    let inner = &line[quoted.start + 1..quoted.end - 1];
    if inner.contains('\\') || inner.contains("${") || inner.trim().is_empty() {
        return Err("not_quoted".into());
    }
    // Ruby evaluates `#{...}` in a double-quoted string, so the bytes saved would not be the value the code had.
    if lang == Lang::Ruby && inner.contains("#{") {
        return Err("not_quoted".into());
    }
    let before = &line[..quoted.start];
    let after = &line[quoted.end..];
    // A triple-quoted string (`"""KEY"""`) keeps two quotes on each side of the replacement, which is not code.
    let q = line.as_bytes()[quoted.start];
    if before.as_bytes().last() == Some(&q) || after.as_bytes().first() == Some(&q) {
        return Err("not_quoted".into());
    }
    // A quoted object key in JS (`{ "KEY": 1 }`) cannot be an expression there; a ternary's branch is refused too, since the
    // two cannot be told apart from one line.
    if lang == Lang::Js && after.trim_start().starts_with(':') {
        return Err("not_quoted".into());
    }
    // A letter or digit right before the quote is a prefix (`f"..."`, `b'...'`, `r"..."`) that would stay in front of the
    // replacement and turn it into another word (`fos.environ.get`), so a prefixed string is refused.
    if before.chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
        return Err("not_quoted".into());
    }
    let mut braced = false;
    if matches!(path.extension().and_then(|e| e.to_str()), Some("jsx" | "tsx")) {
        let t = before.trim_end();
        if t.ends_with('=') && !t.ends_with("==") {
            let in_tag = t.rfind('<').is_some_and(|i| t[i..].find('>').is_none());
            let bare = t.trim_start().trim_end_matches('=').trim_end().chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
            // `<Client key="..."`: braces. A line of only `name=` is a JSX attribute that began on an earlier line or a plain
            // assignment, and which one cannot be told from here, so it is refused rather than guessed.
            if in_tag {
                braced = true;
            } else if bare {
                return Err("not_quoted".into());
            }
        }
    }
    let suggested = name_before(&line[..quoted.start]).unwrap_or_else(|| FALLBACK_NAME.to_string());
    let number = text[..line_start].matches('\n').count() + 1;
    Ok(Found { line: number, quoted: line_start + quoted.start..line_start + quoted.end, suggested, lang, braced })
}

/// Whether `head`, the Python text before the key, has a real module-level `import os`: a line that is exactly that and is not
/// inside a triple-quoted string (a docstring can hold the same line without running it, and the edit would then raise
/// `NameError`). Each line is read left to right: a `#` outside a string starts a comment, whose quotes open nothing; a
/// one-line string (`"..."`, `'...'`) is skipped whole, so a triple quote inside it opens nothing either; and a triple quote
/// opens or closes a string only as its own kind, so a different kind inside one is text.
fn imports_os_before(head: &str) -> bool {
    let mut open: Option<u8> = None;
    // The quote of a one-line string whose line ended in a backslash: Python continues it onto the next line, so that line's
    // start is still inside it and a quote there is text.
    let mut continued: Option<u8> = None;
    for line in head.lines() {
        if open.is_none() && continued.is_none() && line.trim_end() == "import os" {
            return true;
        }
        let b = line.as_bytes();
        let mut i = 0;
        if let Some(c) = continued.take() {
            let (end, again) = skip_one_line_string(b, 0, c);
            i = end;
            if again {
                continued = Some(c);
            }
        }
        while i < b.len() {
            match open {
                Some(q) => {
                    if b[i] == b'\\' {
                        i += 2;
                    } else if b[i..].starts_with(&[q, q, q]) {
                        open = None;
                        i += 3;
                    } else {
                        i += 1;
                    }
                }
                None => {
                    let c = b[i];
                    if c == b'#' {
                        break;
                    } else if c == b'"' || c == b'\'' {
                        if b[i..].starts_with(&[c, c, c]) {
                            open = Some(c);
                            i += 3;
                        } else {
                            // a one-line string: to its closing quote, or to the line's end when it has none
                            let (end, again) = skip_one_line_string(b, i + 1, c);
                            i = end;
                            if again {
                                continued = Some(c);
                            }
                        }
                    } else {
                        i += 1;
                    }
                }
            }
        }
    }
    false
}

/// Skips a one-line string's body from `i` to just past its closing `c`, or to the line's end. The flag is true when the line
/// ended on a backslash, which continues the string onto the next line.
fn skip_one_line_string(b: &[u8], mut i: usize, c: u8) -> (usize, bool) {
    while i < b.len() && b[i] != c {
        if b[i] == b'\\' && i + 1 == b.len() {
            return (b.len(), true);
        }
        i += if b[i] == b'\\' { 2 } else { 1 };
    }
    (i + 1, false)
}

/// The quoted string of `line` (by `"` or `'`, quotes included) that holds the bytes `s..e`, read from the line's start so a
/// quote inside another string is not taken for one that opens.
fn quoted_around(line: &str, s: usize, e: usize) -> Option<std::ops::Range<usize>> {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let q = bytes[i];
        if q == b'"' || q == b'\'' {
            let close = line[i + 1..].find(q as char).map(|j| i + 1 + j)?;
            if i < s && e <= close {
                return Some(i..close + 1);
            }
            i = close + 1;
        } else {
            i += 1;
        }
    }
    None
}

/// The variable's or the field's name just before a string, as `NAME` (`stripeKey = `, `"api_key": `, `API_KEY=`): upper
/// snake case, and only one a preview may set.
fn name_before(before: &str) -> Option<String> {
    // an argument (`call("...")`) names no variable: the function's name is no name for a key
    let t = before.trim_end();
    if t.ends_with('(') || t.ends_with('[') {
        return None;
    }
    let t = t.strip_suffix([':', '=']).unwrap_or(t);
    let t = t.trim_end().trim_end_matches(['"', '\'']).trim_end_matches([':', '?', '!']);
    let word: String = t.chars().rev().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect::<Vec<_>>().into_iter().rev().collect();
    let mut out = String::new();
    let mut prev_lower = false;
    for c in word.chars() {
        if c.is_ascii_uppercase() && prev_lower {
            out.push('_');
        }
        prev_lower = c.is_ascii_lowercase() || c.is_ascii_digit();
        out.push(c.to_ascii_uppercase());
    }
    let out = out.trim_matches('_').to_string();
    (!out.is_empty() && crate::preview_secrets::check_name(&out).is_ok()).then_some(out)
}

/// `text` with the key's quoted string replaced by the read of `name`, and the value that was there. The new text is zeroized
/// too, since another key on the same line or elsewhere in the file stays in it.
fn moved(text: &str, found: &Found, name: &str) -> (Zeroizing<String>, Zeroizing<String>) {
    let value = Zeroizing::new(text[found.quoted.start + 1..found.quoted.end - 1].to_string());
    let mut out = Zeroizing::new(String::with_capacity(text.len()));
    out.push_str(&text[..found.quoted.start]);
    out.push_str(&found.lang.read(name, found.braced));
    out.push_str(&text[found.quoted.end..]);
    (out, value)
}

/// The text of line `n` (from 1).
fn line_of(text: &str, n: usize) -> &str {
    text.split('\n').nth(n - 1).unwrap_or("").trim_end_matches('\r')
}

/// What the page is shown about a move before it is asked: nothing of the key but its mask.
#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct MoveAsk {
    pub id: String,
    /// The file as the page named it.
    pub file: String,
    pub line: usize,
    pub name: String,
    /// The line as it is, the key masked.
    pub before: String,
    /// The line as it will be, masked as `before` is: a second key on the line stays in the file and must not reach the page.
    pub after: String,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct MoveDone {
    pub file: String,
    pub name: String,
}

struct Pending {
    made: Instant,
    /// The folder as a real path, resolved by the shell at the ask: what the keychain's entry is kept under.
    root: PathBuf,
    path: PathBuf,
    file: String,
    name: String,
    hash: [u8; 32],
}

/// The proof that approval-core's rules in the shell settled a move's request with a Yes: only [`Moves::settle`] makes one,
/// from the store's own `Settled` answer, and [`apply`] cannot run without it.
struct Settled(SettledDecision);

/// The moves asked in this run of the app, by id, each with its approval-core request in `store`.
pub struct Moves {
    asks: Mutex<HashMap<String, Pending>>,
    store: InMemoryApprovalStore,
    life: Duration,
    /// Held across a settled Yes's whole run (the kept check, the save and the file write), so two approvals that settle close
    /// together cannot both pass the check for one name and then save over each other.
    settling: Mutex<()>,
}

impl Default for Moves {
    fn default() -> Moves {
        Moves { asks: Mutex::new(HashMap::new()), store: InMemoryApprovalStore::with_system_clock(), life: ASK_LIFE, settling: Mutex::new(()) }
    }
}

/// The options of a move's request: one Yes, one No, and no "always".
fn options() -> Vec<ApprovalOption> {
    vec![
        ApprovalOption { id: "yes".into(), label: Some("yes".into()), effect: "approve".into() },
        ApprovalOption { id: "no".into(), label: Some("no".into()), effect: "decline".into() },
    ]
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// The folder a move works in, from a record the shell keeps when one names `root`: a lane's own worktree (its record,
/// `lane.rs`), rather than the string the page sent. A folder no lane's record names (the project's own Code page) is the
/// page's folder as a real path, and [`resolve`] still holds the file inside it.
pub fn folder_of(home: &Path, root: &str) -> String {
    let given = Path::new(root);
    let Ok(real) = given.canonicalize() else { return root.to_string() };
    crate::lane::records(home)
        .into_iter()
        .map(|(_, r)| crate::lane::real(Path::new(&r.worktree)))
        .find(|w| real.starts_with(w))
        .unwrap_or(real)
        .to_string_lossy()
        .into_owned()
}

fn hash(bytes: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).into()
}

/// The file `file` names inside the folder `root`, as a real path: a regular file within the folder, no link leading out.
/// Err `bad_root`, `bad_file` (outside, missing, not a file) or `too_large`.
fn resolve(root: &str, file: &str) -> Result<(PathBuf, PathBuf), String> {
    let root = Path::new(root);
    if !root.is_absolute() {
        return Err("bad_root".into());
    }
    let root = root.canonicalize().map_err(|_| "bad_root")?;
    let given = Path::new(file);
    let joined = if given.is_absolute() { given.to_path_buf() } else { root.join(given) };
    let real = joined.canonicalize().map_err(|_| "bad_file")?;
    if !real.starts_with(&root) {
        return Err("bad_file".into());
    }
    let meta = std::fs::metadata(&real).map_err(|_| "bad_file")?;
    if !meta.is_file() {
        return Err("bad_file".into());
    }
    if meta.len() > FILE_MAX {
        return Err("too_large".into());
    }
    Ok((root, real))
}

/// The file's bytes and its text, both zeroized when dropped since they hold the key. The text is made from a borrow of the
/// bytes, so a file that is not UTF-8 leaves no unzeroized copy in the error.
fn read(path: &Path) -> Result<(Zeroizing<Vec<u8>>, Zeroizing<String>), String> {
    use std::io::Read;
    // At most FILE_MAX + 1 bytes are taken, so a file that grew since the ask is refused before it is held, decoded or hashed.
    let mut bytes = Zeroizing::new(Vec::new());
    std::fs::File::open(path).map_err(|_| "bad_file")?.take(FILE_MAX + 1).read_to_end(&mut bytes).map_err(|_| "bad_file")?;
    if bytes.len() as u64 > FILE_MAX {
        return Err("too_large".into());
    }
    let text = Zeroizing::new(std::str::from_utf8(&bytes).map_err(|_| "unsupported")?.to_string());
    Ok((bytes, text))
}

impl Moves {
    #[cfg(test)]
    fn with_life(life: Duration) -> Moves {
        Moves { life, ..Moves::default() }
    }

    /// Asks to move the first key in `file` of the folder `root` into the keychain as `name` (or the name the code suggests).
    /// Writes nothing. Err as [`resolve`] and [`find`], or `bad_name`.
    #[cfg(test)]
    pub fn ask(&self, root: &str, file: &str, name: Option<&str>) -> Result<MoveAsk, String> {
        self.ask_in(root, root, file, name)
    }

    /// [`Moves::ask`] for a file of the working folder `dir`, whose key is kept under the project folder `project` (a lane that
    /// works in `<worktree>/apps/web` keeps under the worktree). A relative `file` is the working folder's, never the project's,
    /// so a same-named file at the project's root is not the one read, and `dir` must lie inside `project`.
    pub fn ask_in(&self, dir: &str, project: &str, file: &str, name: Option<&str>) -> Result<MoveAsk, String> {
        let (dir, path) = resolve(dir, file)?;
        let root = Path::new(project).canonicalize().map_err(|_| "bad_root")?;
        if !dir.starts_with(&root) {
            return Err("bad_root".into());
        }
        let (bytes, text) = read(&path)?;
        let found = find(&path, &text)?;
        let name = name.map(str::to_string).unwrap_or_else(|| found.suggested.clone());
        crate::preview_secrets::check_name(&name)?;
        let (after_text, value) = moved(&text, &found, &name);
        // The moved value is hidden wherever it stands on the line, not only where the masker's patterns see it (`log('...')`).
        let shown = |line: &str| crate::mask::mask_secrets(&line.replace(value.as_str(), "••••"));
        let before = shown(line_of(&text, found.line));
        let after = shown(line_of(&after_text, found.line));
        let id = crate::skill_links::new_id();
        let ask = MoveAsk { id: id.clone(), file: file.to_string(), line: found.line, name: name.clone(), before, after };
        // The request approval-core's rules will settle, waiting at most the ask's life. Its detail is what the page is shown.
        let request = NewApprovalRequest {
            id: id.clone(),
            kind: "command".into(),
            options: options(),
            stamp: Stamp::default(),
            expires_at: Some(now_ms() + self.life.as_millis() as f64),
            detail: serde_json::to_value(&ask).ok(),
        };
        if !matches!(self.store.open(&request), OpenResult::Opened(_)) {
            return Err("invalid".into());
        }
        let mut m = self.asks.lock().unwrap_or_else(|e| e.into_inner());
        let life = self.life;
        m.retain(|_, p| p.made.elapsed() <= life);
        m.insert(id, Pending { made: Instant::now(), root, path, file: file.to_string(), name, hash: hash(&bytes) });
        Ok(ask)
    }

    /// The person's answer to move `id`. approval-core's rules decide the shell's request first; a refusal there (`not_found`,
    /// `expired`, `already_decided`, `superseded`) moves nothing and leaves the ask as it was. A decision that settled it uses
    /// the ask up. A No moves nothing. A Yes, with the proof the decision made, reads the file again (`changed` if it is not
    /// the file asked about), keeps the value through `keep` first, then writes the file with the one string replaced.
    pub fn settle(&self, id: &str, yes: bool, keep: impl FnOnce(&str, &str, &str) -> Result<(), String>, undo: impl FnOnce(&str, &str)) -> Result<Option<MoveDone>, String> {
        let decision = Decision { request_id: id.to_string(), option_id: if yes { "yes" } else { "no" }.into(), seen_revision: 1, decided_by: "this-mac".into(), role: "owner".into() };
        let proof = match self.store.decide(&decision, &Stamp::default()) {
            DecideResult::Settled(d) => Settled(d),
            refused => return Err(refused.to_json().get("refused").and_then(serde_json::Value::as_str).unwrap_or("not_found").to_string()),
        };
        let p = self.asks.lock().unwrap_or_else(|e| e.into_inner()).remove(id).ok_or("not_found")?;
        if !yes {
            return Ok(None);
        }
        let _one_at_a_time = self.settling.lock().unwrap_or_else(|e| e.into_inner());
        apply(proof, id, p, keep, undo)
    }

    /// Takes a waiting move back in approval-core and here, so a later answer to it moves nothing.
    pub fn withdraw(&self, id: &str) {
        let _ = self.store.withdraw(id);
        self.asks.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }
}

/// Runs a settled Yes: the one place a move writes. It needs the proof approval-core settled exactly this request with a Yes
/// (`not_settled` otherwise, with nothing read, kept or written).
fn apply(proof: Settled, id: &str, p: Pending, keep: impl FnOnce(&str, &str, &str) -> Result<(), String>, undo: impl FnOnce(&str, &str)) -> Result<Option<MoveDone>, String> {
    if proof.0.request_id != id || proof.0.option_id != "yes" {
        return Err("not_settled".into());
    }
    // The path was a real path inside the project's folder at the ask. If a folder on the way was redirected since, it is no longer
    // the file the person approved, and nothing is kept.
    if !path_still_real(&p.path, &p.root) {
        return Err("bad_file".into());
    }
    let (bytes, text) = read(&p.path)?;
    if hash(&bytes) != p.hash {
        return Err("changed".into());
    }
    let found = find(&p.path, &text)?;
    let (out, value) = moved(&text, &found, &p.name);
    let root = p.root.to_string_lossy();
    keep(&root, &p.name, &value)?;
    if let Err(e) = write_over(&p.path, out.as_bytes(), p.hash) {
        // The key was not kept before this move (the keep step refuses a name already kept, under the same lock), and the file is
        // unchanged, so the one just saved is taken back: a failure leaves things as they were and a fresh ask can start over.
        undo(&root, &p.name);
        return Err(if e.to_string() == CHANGED { "changed" } else { "write" }.into());
    }
    Ok(Some(MoveDone { file: p.file, name: p.name }))
}

/// Whether `path` is still its own real path and lies inside `root`: no folder or link on the way leads elsewhere now.
fn path_still_real(path: &Path, root: &Path) -> bool {
    path.canonicalize().is_ok_and(|real| real == path && real.starts_with(root))
}

/// How many fresh names a write tries beside the file before it gives up: each is 128 random bits, so a second is needed only
/// when something planted the first, which a name nobody can guess makes all but impossible.
const TMP_TRIES: usize = 8;

/// Writes `bytes` over `path` through a new file beside it renamed over it, keeping the file's permissions, so a failure part
/// way leaves the old file whole.
fn write_over(path: &Path, bytes: &[u8], expect: [u8; 32]) -> std::io::Result<()> {
    let name = path.file_name().ok_or(std::io::ErrorKind::NotFound)?.to_string_lossy().into_owned();
    write_over_named(path, bytes, std::iter::repeat_with(|| format!(".{name}.{}.manut-move", crate::skill_links::new_id())).take(TMP_TRIES), Some(expect))
}

/// The text of the error a write gives when the file is no longer the one the move was asked about.
const CHANGED: &str = "changed";

/// [`write_over`] through the first of `names` (file names in `path`'s folder) that nothing is at. Each is made new
/// (`create_new`, O_EXCL), which refuses anything already there, a link included, so a link planted at the name can never send
/// the file elsewhere; the permissions are set on the open file, not through its name, and it is flushed to disk before the
/// rename puts it in the file's place.
fn write_over_named(path: &Path, bytes: &[u8], names: impl IntoIterator<Item = String>, expect: Option<[u8; 32]>) -> std::io::Result<()> {
    let dir = path.parent().ok_or(std::io::ErrorKind::NotFound)?;
    let perms = std::fs::metadata(path)?.permissions();
    for n in names {
        let tmp = dir.join(n);
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            // only this account reads it until its own permissions are set
            options.mode(0o600);
        }
        let mut f = match options.open(&tmp) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        let done = f.write_all(bytes).and_then(|()| f.set_permissions(perms.clone())).and_then(|()| f.sync_all());
        drop(f);
        // The keychain save ran after the first digest check and its length is not ours, so the file is read once more right
        // before it is replaced: an edit saved in that time is kept, not written over. A rename cannot compare, so what is left
        // is the moment between this read and the rename.
        let done = done.and_then(|()| match expect {
            Some(h) if read(path).map(|(b, _)| hash(&b)).ok() != Some(h) => Err(std::io::Error::other(CHANGED)),
            _ => Ok(()),
        });
        // and the folder is checked once more, so a folder swapped for a link since the ask gets no replacement written into it
        let done = done.and_then(|()| if dir.canonicalize().is_ok_and(|d| d == dir) { Ok(()) } else { Err(std::io::Error::other("moved")) });
        let done = done.and_then(|()| std::fs::rename(&tmp, path));
        if done.is_err() {
            let _ = std::fs::remove_file(&tmp);
        } else if let Ok(d) = std::fs::File::open(dir) {
            // the rename itself on disk too, so a crash just after leaves the new file rather than the old one or none
            let _ = d.sync_all();
        }
        return done;
    }
    Err(std::io::ErrorKind::AlreadyExists.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    // A made-up key the masker hides (shaped as a GitHub token), never a real one.
    const KEY: &str = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-secret-move-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("src")).unwrap();
        d.canonicalize().unwrap()
    }

    #[test]
    fn a_key_in_a_quoted_string_is_found_with_the_name_before_it() {
        let text = format!("import x from \"y\";\nconst stripeKey = \"{KEY}\";\nexport default stripeKey;\n");
        let f = find(Path::new("src/pay.ts"), &text).unwrap();
        assert_eq!((f.line, f.suggested.as_str()), (2, "STRIPE_KEY"));
        let (out, value) = moved(&text, &f, "STRIPE_KEY");
        // Avoid passing secret-bearing buffers to Debug/Display panic formatting (CodeQL rust/cleartext-logging).
        assert!(value.as_str() == KEY, "extracted secret value did not match expected fixture key");
        assert_eq!(line_of(&out, 2), "const stripeKey = (process.env.STRIPE_KEY ?? \"\");");
        assert!(!out.contains(KEY));
        // the rest of the file is as it was
        assert_eq!(line_of(&out, 1), "import x from \"y\";");
        assert!(out.ends_with("export default stripeKey;\n"));
    }

    #[test]
    fn each_kind_of_file_reads_the_name_its_own_way() {
        let py = format!("import os\n\nAPI_KEY = '{KEY}'\n");
        let f = find(Path::new("app.py"), &py).unwrap();
        assert_eq!(line_of(&moved(&py, &f, &f.suggested).0, 3), "API_KEY = os.environ.get(\"API_KEY\", \"\")");
        let rb = format!("client = Stripe.new(api_key: \"{KEY}\")\n");
        let f = find(Path::new("pay.rb"), &rb).unwrap();
        assert_eq!(f.suggested, "API_KEY");
        assert_eq!(line_of(&moved(&rb, &f, "STRIPE_KEY").0, 1), "client = Stripe.new(api_key: ENV.fetch(\"STRIPE_KEY\", \"\"))");
        // a field in an object
        let js = format!("const c = {{ \"secretKey\": \"{KEY}\" }};\n");
        assert_eq!(find(Path::new("c.js"), &js).unwrap().suggested, "SECRET_KEY");
    }

    #[test]
    fn what_a_move_cannot_place_is_refused_with_why() {
        let line = format!("const k = \"{KEY}\";\n");
        assert_eq!(find(Path::new("main.go"), &line), Err("unsupported".into()));
        assert_eq!(find(Path::new(".env"), &format!("K={KEY}\n")), Err("unsupported".into()));
        // Python without its own `import os` line
        assert_eq!(find(Path::new("a.py"), &format!("K = '{KEY}'\n")), Err("unsupported".into()));
        assert_eq!(find(Path::new("a.ts"), "const k = \"hello\";\n"), Err("no_key".into()));
        // not in a quoted string, in a template with a part, or with an escape
        assert_eq!(find(Path::new("a.ts"), &format!("// {KEY}\n")), Err("not_quoted".into()));
        assert_eq!(find(Path::new("a.ts"), &format!("const k = `{KEY}`;\n")), Err("not_quoted".into()));
        assert_eq!(find(Path::new("a.ts"), &format!("const k = \"${{x}}{KEY}\";\n")), Err("not_quoted".into()));
        assert_eq!(find(Path::new("a.ts"), &format!("const k = \"\\t {KEY}\";\n")), Err("not_quoted".into()));
    }

    #[test]
    fn a_name_nothing_suggests_falls_back_and_a_bad_one_is_never_suggested() {
        let text = format!("call(\"{KEY}\");\n");
        assert_eq!(find(Path::new("a.ts"), &text).unwrap().suggested, FALLBACK_NAME);
        let text = format!("[\"{KEY}\"];\n");
        assert_eq!(find(Path::new("a.ts"), &text).unwrap().suggested, FALLBACK_NAME);
        // a name a preview may not set (`PATH`) is never offered
        let text = format!("const path = \"{KEY}\";\n");
        assert_eq!(find(Path::new("a.ts"), &text).unwrap().suggested, FALLBACK_NAME);
    }

    #[test]
    fn an_ask_shows_only_the_mask_and_a_yes_keeps_then_writes_once() {
        let d = dir("yes");
        let file = d.join("src/pay.ts");
        std::fs::write(&file, format!("const stripeKey = \"{KEY}\";\n")).unwrap();
        let moves = Moves::default();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        assert_eq!((ask.file.as_str(), ask.line, ask.name.as_str()), ("src/pay.ts", 1, "STRIPE_KEY"));
        assert!(
            ask.after == "const stripeKey = (process.env.STRIPE_KEY ?? \"\");",
            "masked after-line did not match expected env read for {}",
            ask.name
        );
        // nothing the page is shown holds the key
        let shown = serde_json::to_string(&ask).unwrap();
        assert!(
            !shown.contains(KEY) && !shown.contains("A1b2C3d4"),
            "serialized MoveAsk leaked moved key material"
        );
        // a No moves nothing and uses the ask up
        let kept = std::cell::RefCell::new(Vec::<(String, String)>::new());
        let ask2 = moves.ask(d.to_str().unwrap(), "src/pay.ts", Some("PAY_KEY")).unwrap();
        assert_eq!(moves.settle(&ask2.id, false, |_, _, _| unreachable!(), |_, _| ()), Ok(None));
        assert_eq!(moves.settle(&ask2.id, true, |_, _, _| unreachable!(), |_, _| ()), Err("already_decided".into()));
        // a Yes keeps the value first, for the folder asked about, then writes the file
        let done = moves.settle(&ask.id, true, |root, name, value| {
            kept.borrow_mut().push((format!("{root}|{name}"), value.to_string()));
            Ok(())
        }, |_, _| ());
        assert_eq!(done, Ok(Some(MoveDone { file: "src/pay.ts".into(), name: "STRIPE_KEY".into() })));
        let expected_target = format!("{}|STRIPE_KEY", d.to_str().unwrap());
        let entries = kept.borrow();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].0, expected_target);
        assert!(entries[0].1 == KEY, "keychain callback did not receive the expected fixture key");
        drop(entries);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "const stripeKey = (process.env.STRIPE_KEY ?? \"\");\n");
        // settled once: the same id again moves nothing
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| unreachable!(), |_, _| ()), Err("already_decided".into()));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_settlement_without_approval_core_s_proof_is_refused_and_changes_nothing() {
        let d = dir("proof");
        let file = d.join("src/pay.ts");
        let first = format!("const stripeKey = \"{KEY}\";\n");
        std::fs::write(&file, &first).unwrap();
        let moves = Moves::default();
        let pending = || {
            let (root, path) = resolve(d.to_str().unwrap(), "src/pay.ts").unwrap();
            let bytes = std::fs::read(&path).unwrap();
            Pending { made: Instant::now(), root, path, file: "src/pay.ts".into(), name: "STRIPE_KEY".into(), hash: hash(&bytes) }
        };
        // A move written down with no approval-core request behind it (as a page skipping the ask would want): the Yes is
        // refused by approval-core's rules, and nothing is kept or written.
        moves.asks.lock().unwrap().insert("forged".into(), pending());
        assert_eq!(moves.settle("forged", true, |_, _, _| unreachable!(), |_, _| ()), Err("not_found".into()));
        // A request withdrawn in approval-core: a Yes after it is refused there.
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        moves.store.withdraw(&ask.id);
        moves.asks.lock().unwrap().insert(ask.id.clone(), pending());
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| unreachable!(), |_, _| ()), Err("superseded".into()));
        // The one function that writes runs only on a proof for exactly this request with a Yes.
        let other = SettledDecision { request_id: "another".into(), option_id: "yes".into(), seen_revision: 1, decided_by: "this-mac".into(), role: "owner".into(), decided_at: 0.0 };
        assert_eq!(apply(Settled(other.clone()), "forged", pending(), |_, _, _| unreachable!(), |_, _| ()), Err("not_settled".into()));
        let no = SettledDecision { request_id: "forged".into(), option_id: "no".into(), ..other };
        assert_eq!(apply(Settled(no), "forged", pending(), |_, _, _| unreachable!(), |_, _| ()), Err("not_settled".into()));
        assert!(std::fs::read_to_string(&file).unwrap() == first, "file contents changed after refused settlement");
        assert_eq!(std::fs::read_dir(d.join("src")).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_planted_at_a_guessed_name_is_passed_over_and_written_through_never() {
        let d = dir("guessed");
        let outside = dir("guessed-outside");
        let victim = outside.join("src/victim.txt");
        std::fs::write(&victim, "outside, as it was\n").unwrap();
        let file = d.join("src/pay.ts");
        std::fs::write(&file, "old\n").unwrap();
        std::os::unix::fs::symlink(&victim, d.join("src/.guessed")).unwrap();
        // every name planted: nothing is written anywhere
        assert!(write_over_named(&file, b"new\n", [".guessed".to_string()], None).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "old\n");
        // the planted name is passed over for the next one
        write_over_named(&file, b"new\n", [".guessed".to_string(), ".free".to_string()], None).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new\n");
        assert_eq!(std::fs::read_to_string(&victim).unwrap(), "outside, as it was\n");
        assert!(!std::fs::symlink_metadata(&file).unwrap().file_type().is_symlink());
        assert!(!d.join("src/.free").exists());
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_folder_no_lane_names_is_held_as_its_real_path() {
        let d = dir("folder-of");
        let home = d.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let src = d.join("src");
        let dotted = format!("{}/../src", src.to_str().unwrap());
        assert_eq!(folder_of(&home, &dotted), src.to_str().unwrap());
        assert_eq!(folder_of(&home, "/no/such/folder"), "/no/such/folder");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_changed_since_the_ask_or_a_keychain_refusal_leaves_the_file_as_it_was() {
        let d = dir("changed");
        let file = d.join("src/pay.ts");
        let first = format!("const stripeKey = \"{KEY}\";\n");
        std::fs::write(&file, &first).unwrap();
        let moves = Moves::default();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        std::fs::write(&file, format!("// edited\n{first}")).unwrap();
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| unreachable!(), |_, _| ()), Err("changed".into()));
        std::fs::write(&file, &first).unwrap();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| Err("keychain".into()), |_, _| ()), Err("keychain".into()));
        assert!(std::fs::read_to_string(&file).unwrap() == first, "file contents changed after keychain refusal");
        // no file beside it is left behind
        assert_eq!(std::fs::read_dir(d.join("src")).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn two_keys_on_one_line_reach_the_page_masked_before_and_after() {
        const KEY2: &str = "ghp_Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";
        let d = dir("two-keys");
        std::fs::write(d.join("src/pay.ts"), format!("const a = \"{KEY}\", b = \"{KEY2}\";\n")).unwrap();
        let moves = Moves::default();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        let shown = serde_json::to_string(&ask).unwrap();
        for (label, needle) in [
            ("first key", KEY),
            ("second key", KEY2),
            ("first key fragment", "A1b2C3d4"),
            ("second key fragment", "Z9y8X7w6"),
        ] {
            assert!(!shown.contains(needle), "{label} leaked into serialized MoveAsk");
        }
        // the first key is the one moved; the second stays in the file, masked on the page
        let expected_prefix = format!("const a = (process.env.{} ?? \"\"), b = \"", ask.name);
        assert!(
            ask.after.starts_with(&expected_prefix),
            "masked after-line did not start with expected env read for {}",
            ask.name
        );
        assert!(
            ask.after.ends_with("\";") && ask.after.len() > expected_prefix.len() + 2,
            "masked after-line did not retain a masked second assignment for {}",
            ask.name
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_planted_where_the_old_file_beside_it_was_writes_nothing_outside() {
        let d = dir("planted");
        let outside = dir("planted-outside");
        let victim = outside.join("src/victim.txt");
        std::fs::write(&victim, "outside, as it was\n").unwrap();
        let file = d.join("src/pay.ts");
        std::fs::write(&file, format!("const stripeKey = \"{KEY}\";\n")).unwrap();
        // the old fixed name, linked to a file outside the project
        let planted = d.join("src/.pay.ts.manut-move");
        std::os::unix::fs::symlink(&victim, &planted).unwrap();
        let moves = Moves::default();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        moves.settle(&ask.id, true, |_, _, _| Ok(()), |_, _| ()).unwrap();
        assert_eq!(std::fs::read_to_string(&victim).unwrap(), "outside, as it was\n");
        // the file is a file of its own again, holding the move, and the planted link is left as it was
        assert!(!std::fs::symlink_metadata(&file).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "const stripeKey = (process.env.STRIPE_KEY ?? \"\");\n");
        assert!(std::fs::symlink_metadata(&planted).unwrap().file_type().is_symlink());
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_file_outside_the_folder_a_bad_name_or_an_old_ask_is_refused() {
        let d = dir("outside");
        std::fs::write(d.join("src/pay.ts"), format!("const k = \"{KEY}\";\n")).unwrap();
        let moves = Moves::default();
        let root = d.join("src");
        assert_eq!(moves.ask(root.to_str().unwrap(), "../src/../../etc/hosts", None).map(|_| ()), Err("bad_file".into()));
        assert_eq!(moves.ask(root.to_str().unwrap(), "missing.ts", None).map(|_| ()), Err("bad_file".into()));
        assert_eq!(moves.ask("relative", "pay.ts", None).map(|_| ()), Err("bad_root".into()));
        assert_eq!(moves.ask(root.to_str().unwrap(), "pay.ts", Some("PATH")).map(|_| ()), Err("bad_name".into()));
        #[cfg(unix)]
        {
            let outside = dir("outside-target");
            std::fs::write(outside.join("src/k.ts"), format!("const k = \"{KEY}\";\n")).unwrap();
            std::os::unix::fs::symlink(outside.join("src/k.ts"), root.join("link.ts")).unwrap();
            assert_eq!(moves.ask(root.to_str().unwrap(), "link.ts", None).map(|_| ()), Err("bad_file".into()));
            let _ = std::fs::remove_dir_all(&outside);
        }
        let old = Moves::with_life(Duration::ZERO);
        let ask = old.ask(root.to_str().unwrap(), "pay.ts", None).unwrap();
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(old.settle(&ask.id, true, |_, _, _| unreachable!(), |_, _| ()), Err("expired".into()));
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn another_copy_of_the_moved_value_on_the_line_does_not_reach_the_page() {
        // a value the masker hides only after a name like `password`, so its second copy is hidden by the move itself
        let d = dir("copy");
        std::fs::write(d.join("src/pay.ts"), "const dbPassword = 'xK9mQ2vL7nR4tY8w'; console.log('xK9mQ2vL7nR4tY8w');\n").unwrap();
        let ask = Moves::default().ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        let shown = serde_json::to_string(&ask).unwrap();
        assert!(!shown.contains("xK9mQ2vL"), "serialized MoveAsk leaked repeated password value");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_jsx_attribute_gets_braces_and_a_prefixed_string_is_refused() {
        let attr = format!("const a = <Client apiKey=\"{KEY}\" />;\n");
        let f = find(Path::new("App.tsx"), &attr).unwrap();
        assert_eq!(line_of(&moved(&attr, &f, "API_KEY").0, 1), "const a = <Client apiKey={process.env.API_KEY ?? \"\"} />;");
        // an ordinary assignment in the same kind of file keeps its parentheses
        let plain = format!("const apiKey = \"{KEY}\";\n");
        let f = find(Path::new("App.tsx"), &plain).unwrap();
        assert_eq!(line_of(&moved(&plain, &f, "API_KEY").0, 1), "const apiKey = (process.env.API_KEY ?? \"\");");
        // an attribute that began on an earlier line cannot be told from a bare assignment: refused, not guessed
        let multi = format!("<Client\n  apiKey=\"{KEY}\"\n/>\n");
        assert_eq!(find(Path::new("App.tsx"), &multi), Err("not_quoted".into()));
        // a Python f-string or a bytes string keeps its prefix in front of the replacement, so it is refused
        for prefix in ["f", "b", "r"] {
            let py = format!("import os\nK = {prefix}\"{KEY}\"\n");
            assert_eq!(find(Path::new("a.py"), &py), Err("not_quoted".into()), "{prefix}");
        }
    }

    #[test]
    fn a_lane_in_a_subfolder_resolves_its_file_there_and_keeps_under_the_project() {
        let d = dir("nested");
        let sub = d.join("apps/web");
        std::fs::create_dir_all(sub.join("src")).unwrap();
        // the same relative path at the project's root holds another key, which must not be the one read
        std::fs::write(d.join("src/pay.ts"), "const other = \"nothing\";\n").unwrap();
        std::fs::write(sub.join("src/pay.ts"), format!("const stripeKey = \"{KEY}\";\n")).unwrap();
        let moves = Moves::default();
        let ask = moves.ask_in(sub.to_str().unwrap(), d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        let kept = std::cell::RefCell::new(String::new());
        moves.settle(&ask.id, true, |root, _, _| { *kept.borrow_mut() = root.to_string(); Ok(()) }, |_, _| ()).unwrap();
        assert_eq!(kept.borrow().as_str(), d.to_str().unwrap());
        assert!(std::fs::read_to_string(sub.join("src/pay.ts")).unwrap().contains("process.env.STRIPE_KEY"));
        assert_eq!(std::fs::read_to_string(d.join("src/pay.ts")).unwrap(), "const other = \"nothing\";\n");
        // a working folder outside the project is refused
        let other = dir("nested-other");
        assert_eq!(moves.ask_in(other.to_str().unwrap(), d.to_str().unwrap(), "src/pay.ts", None).map(|_| ()), Err("bad_file".into()));
        std::fs::write(other.join("src/pay.ts"), format!("const k = \"{KEY}\";\n")).unwrap();
        assert_eq!(moves.ask_in(other.to_str().unwrap(), d.to_str().unwrap(), "src/pay.ts", None).map(|_| ()), Err("bad_root".into()));
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_file_edited_while_the_keychain_saves_is_not_written_over() {
        let d = dir("late-edit");
        let file = d.join("src/pay.ts");
        let first = format!("const stripeKey = \"{KEY}\";\n");
        std::fs::write(&file, &first).unwrap();
        let moves = Moves::default();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        let edited = format!("// edited in the editor\n{first}");
        let undone = std::cell::RefCell::new(Vec::<String>::new());
        let result = moves.settle(&ask.id, true, |_, _, _| {
            // the editor saves while the keychain is being written
            std::fs::write(&file, &edited).unwrap();
            Ok(())
        }, |_, name| undone.borrow_mut().push(name.to_string()));
        assert_eq!(result, Err("changed".into()));
        // the file was not written, so the value this move kept is taken back and a fresh ask can start over
        assert_eq!(undone.borrow().as_slice(), ["STRIPE_KEY".to_string()]);
        assert!(std::fs::read_to_string(&file).unwrap() == edited, "edited file was overwritten after concurrent edit");
        assert_eq!(std::fs::read_dir(d.join("src")).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn python_needs_a_real_import_before_the_key() {
        let real = format!("import os\nAPI_KEY = '{KEY}'\n");
        assert!(find(Path::new("a.py"), &real).is_ok());
        let docstring = format!("\"\"\"\nimport os\n\"\"\"\nAPI_KEY = '{KEY}'\n");
        assert_eq!(find(Path::new("a.py"), &docstring).unwrap_err(), "unsupported");
        // a `#` comment holding a triple quote opens no string: the real import after it is seen
        let comment = format!("# Recognize \"\"\" delimiters.\nimport os\nAPI_KEY = '{KEY}'\n");
        assert!(find(Path::new("a.py"), &comment).is_ok());
        // ...and does not pair with a docstring's opening quotes, so the docstring's import is still refused
        let paired = format!("# Note: \"\"\"\n\"\"\"\nimport os\n\"\"\"\nAPI_KEY = '{KEY}'\n");
        assert_eq!(find(Path::new("a.py"), &paired).unwrap_err(), "unsupported");
        // a trailing comment, and a one-line string holding a triple quote, are the same
        let trailing = format!("x = 1  # \"\"\"\nimport os\ny = '\"\"\"'\nAPI_KEY = '{KEY}'\n");
        assert!(find(Path::new("a.py"), &trailing).is_ok());
        let after = format!("API_KEY = '{KEY}'\nimport os\n");
        assert_eq!(find(Path::new("a.py"), &after).unwrap_err(), "unsupported");
        // a backslash at a line's end continues its one-line string, so the next line's quote closes it and the `"""` after it
        // opens a docstring that holds the `import os`
        let continued = format!("x = 'a\\\nb'; s = \"\"\"\nimport os\n\"\"\"\nAPI_KEY = '{KEY}'\n");
        assert_eq!(find(Path::new("a.py"), &continued).unwrap_err(), "unsupported");
        // an escaped backslash at the end does not continue the string
        let escaped = format!("x = 'a\\\\'\nimport os\nAPI_KEY = '{KEY}'\n");
        assert!(find(Path::new("a.py"), &escaped).is_ok());
        let both = format!("\"\"\"doc\"\"\"\nimport os\nAPI_KEY = '{KEY}'\n");
        assert!(find(Path::new("a.py"), &both).is_ok());
    }

    #[test]
    fn a_position_that_cannot_hold_the_replacement_is_refused() {
        // a quoted JS object key, a triple-quoted Python string and a Ruby interpolation
        assert_eq!(find(Path::new("a.ts"), &format!("const o = {{ \"{KEY}\": 1 }};\n")).unwrap_err(), "not_quoted");
        assert_eq!(find(Path::new("a.py"), &format!("import os\nx = \"\"\"{KEY}\"\"\"\n")).unwrap_err(), "not_quoted");
        assert_eq!(find(Path::new("a.rb"), &format!("k = \"{KEY}#{{suffix}}\"\n")).unwrap_err(), "not_quoted");
        assert!(find(Path::new("a.rb"), &format!("k = \"{KEY}\"\n")).is_ok());
        assert!(find(Path::new("a.ts"), &format!("const o = {{ key: \"{KEY}\" }};\n")).is_ok());
    }

    #[test]
    fn a_file_that_grew_past_the_limit_is_refused_while_read() {
        let d = dir("grew");
        let f = d.join("src/big.ts");
        std::fs::write(&f, vec![b'a'; FILE_MAX as usize + 1]).unwrap();
        assert_eq!(read(&f).unwrap_err(), "too_large");
        std::fs::write(&f, vec![b'a'; FILE_MAX as usize]).unwrap();
        assert!(read(&f).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_redirected_after_the_ask_gets_nothing_kept() {
        let d = dir("redirect");
        let outside = dir("redirect-out");
        std::fs::write(d.join("src/pay.ts"), format!("const stripeKey = \"{KEY}\";\n")).unwrap();
        let moves = Moves::default();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        // the lane's writer swaps the folder for a link to a folder outside holding the same bytes
        std::fs::write(outside.join("src/pay.ts"), format!("const stripeKey = \"{KEY}\";\n")).unwrap();
        std::fs::remove_dir_all(d.join("src")).unwrap();
        std::os::unix::fs::symlink(outside.join("src"), d.join("src")).unwrap();
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| unreachable!(), |_, _| ()), Err("bad_file".into()));
        assert!(std::fs::read_to_string(outside.join("src/pay.ts")).unwrap().contains(KEY));
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn two_approvals_for_one_name_cannot_both_pass_the_kept_check() {
        let d = dir("lock");
        std::fs::write(d.join("src/a.ts"), format!("const a = \"{KEY}\";\n")).unwrap();
        std::fs::write(d.join("src/b.ts"), format!("const b = \"{KEY}\";\n")).unwrap();
        let moves = std::sync::Arc::new(Moves::default());
        let a = moves.ask(d.to_str().unwrap(), "src/a.ts", Some("SAME_KEY")).unwrap();
        let b = moves.ask(d.to_str().unwrap(), "src/b.ts", Some("SAME_KEY")).unwrap();
        // the store stands in for the keychain: a check that sees the name refuses, so a second save never runs
        let kept = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
        let saves = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let run = |id: String| {
            let (m, kept, saves) = (moves.clone(), kept.clone(), saves.clone());
            std::thread::spawn(move || {
                m.settle(&id, true, |_, name, _| {
                    if kept.lock().unwrap().iter().any(|k| k == name) {
                        return Err("already_kept".into());
                    }
                    // a pause between the check and the save, where an unserialised second approval would slip in
                    std::thread::sleep(Duration::from_millis(50));
                    saves.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    kept.lock().unwrap().push(name.to_string());
                    Ok(())
                }, |_, _| ())
            })
        };
        let (x, y) = (run(a.id), run(b.id));
        let results = [x.join().unwrap(), y.join().unwrap()];
        assert_eq!(saves.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(results.iter().filter(|r| **r == Err("already_kept".to_string())).count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }
}
