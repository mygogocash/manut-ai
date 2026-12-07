//! Move it out: a key found in Kit's code taken out of the file and into this Mac's keychain (item 293b; `docs/code-editor.md`,
//! "Kit needing a secret, and a key moved out of the code").
//!
//! The owner decided on 6 Dec 2026 that a developer's secrets live in the macOS keychain, never a file. A key Kit wrote into a
//! file is found on the page by the masker; moving it is done here, in the shell, and not by Kit: Kit would have to read the key
//! to move it, and what Kit reads goes to the model. The page never holds the key either. It learns the file, the line's
//! number, the line with the key masked, the line as it will be, and the variable's name.
//!
//! The ask settles once. [`Moves::ask`] writes down the exact move (the file, its hash, the line, the name) and answers it
//! with an id; the page opens that as an approval-core request whose words name the file and the variable, and only a request
//! approval-core settled reaches [`Moves::settle`], which acts on the id alone, once. Nothing the page sends at settlement can
//! change what is moved or where. The value is read again from the file at settlement, held in a `Zeroizing` string, written to
//! the keychain through `preview_secrets::save` and never logged or handed back.

use std::collections::HashMap;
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
    fn read(self, name: &str) -> String {
        match self {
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
}

/// The first key the masker hides in `text`, a file of the kind `path` names, as one quoted string a move can replace.
/// Err `unsupported` for a file of another kind (or Python without `import os`), `no_key` when the masker hides nothing,
/// `not_quoted` when the key is not inside one plain quoted string on its line.
pub fn find(path: &Path, text: &str) -> Result<Found, String> {
    let lang = Lang::of(path).ok_or("unsupported")?;
    if lang == Lang::Python && !text.lines().any(|l| l.trim_end() == "import os") {
        return Err("unsupported".into());
    }
    let span = crate::mask::mask_spans(text).into_iter().next().ok_or("no_key")?;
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
    let suggested = name_before(&line[..quoted.start]).unwrap_or_else(|| FALLBACK_NAME.to_string());
    let number = text[..line_start].matches('\n').count() + 1;
    Ok(Found { line: number, quoted: line_start + quoted.start..line_start + quoted.end, suggested, lang })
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

/// `text` with the key's quoted string replaced by the read of `name`, and the value that was there.
fn moved(text: &str, found: &Found, name: &str) -> (String, Zeroizing<String>) {
    let value = Zeroizing::new(text[found.quoted.start + 1..found.quoted.end - 1].to_string());
    let mut out = String::with_capacity(text.len());
    out.push_str(&text[..found.quoted.start]);
    out.push_str(&found.lang.read(name));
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
    /// The line as it will be.
    pub after: String,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct MoveDone {
    pub file: String,
    pub name: String,
}

struct Pending {
    made: Instant,
    root: String,
    path: PathBuf,
    file: String,
    name: String,
    hash: [u8; 32],
}

/// The moves asked in this run of the app, by id.
pub struct Moves {
    asks: Mutex<HashMap<String, Pending>>,
    life: Duration,
}

impl Default for Moves {
    fn default() -> Moves {
        Moves { asks: Mutex::new(HashMap::new()), life: ASK_LIFE }
    }
}

fn hash(bytes: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).into()
}

/// The file `file` names inside the folder `root`, as a real path: a regular file within the folder, no link leading out.
/// Err `bad_root`, `bad_file` (outside, missing, not a file) or `too_large`.
fn resolve(root: &str, file: &str) -> Result<PathBuf, String> {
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
    Ok(real)
}

fn read(path: &Path) -> Result<(Vec<u8>, String), String> {
    let bytes = std::fs::read(path).map_err(|_| "bad_file")?;
    let text = String::from_utf8(bytes.clone()).map_err(|_| "unsupported")?;
    Ok((bytes, text))
}

impl Moves {
    #[cfg(test)]
    fn with_life(life: Duration) -> Moves {
        Moves { life, ..Moves::default() }
    }

    /// Asks to move the first key in `file` of the folder `root` into the keychain as `name` (or the name the code suggests).
    /// Writes nothing. Err as [`resolve`] and [`find`], or `bad_name`.
    pub fn ask(&self, root: &str, file: &str, name: Option<&str>) -> Result<MoveAsk, String> {
        let path = resolve(root, file)?;
        let (bytes, text) = read(&path)?;
        let found = find(&path, &text)?;
        let name = name.map(str::to_string).unwrap_or_else(|| found.suggested.clone());
        crate::preview_secrets::check_name(&name)?;
        let (after_text, _value) = moved(&text, &found, &name);
        let before = crate::mask::mask_secrets(line_of(&text, found.line));
        let after = line_of(&after_text, found.line).to_string();
        let id = crate::skill_links::new_id();
        let mut m = self.asks.lock().unwrap_or_else(|e| e.into_inner());
        let life = self.life;
        m.retain(|_, p| p.made.elapsed() <= life);
        m.insert(id.clone(), Pending { made: Instant::now(), root: root.to_string(), path, file: file.to_string(), name: name.clone(), hash: hash(&bytes) });
        Ok(MoveAsk { id, file: file.to_string(), line: found.line, name, before, after })
    }

    /// The person's answer to move `id`, once approval-core settled it on the page. The ask is used up either way. A No moves
    /// nothing. A Yes reads the file again (`changed` if it is not the file asked about), keeps the value through `keep`
    /// first, then writes the file with the one string replaced. Err `not_found`, `expired`, `changed`, or `keep`'s refusal.
    pub fn settle(&self, id: &str, yes: bool, keep: impl FnOnce(&str, &str, &str) -> Result<(), String>) -> Result<Option<MoveDone>, String> {
        let p = self.asks.lock().unwrap_or_else(|e| e.into_inner()).remove(id).ok_or("not_found")?;
        if p.made.elapsed() > self.life {
            return Err("expired".into());
        }
        if !yes {
            return Ok(None);
        }
        let (bytes, text) = read(&p.path)?;
        if hash(&bytes) != p.hash {
            return Err("changed".into());
        }
        let found = find(&p.path, &text)?;
        let (out, value) = moved(&text, &found, &p.name);
        keep(&p.root, &p.name, &value)?;
        write_over(&p.path, out.as_bytes()).map_err(|_| "write")?;
        Ok(Some(MoveDone { file: p.file, name: p.name }))
    }

    /// Takes a waiting move back, so a later answer to it moves nothing.
    pub fn withdraw(&self, id: &str) {
        self.asks.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }
}

/// Writes `bytes` over `path` through a file beside it renamed over it, keeping the file's permissions, so a failure part way
/// leaves the old file whole.
fn write_over(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().ok_or(std::io::ErrorKind::NotFound)?;
    let name = path.file_name().ok_or(std::io::ErrorKind::NotFound)?.to_string_lossy();
    let tmp = dir.join(format!(".{name}.manut-move"));
    let perms = std::fs::metadata(path)?.permissions();
    std::fs::write(&tmp, bytes)?;
    std::fs::set_permissions(&tmp, perms)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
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
        assert_eq!(value.as_str(), KEY);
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
        assert_eq!(ask.after, "const stripeKey = (process.env.STRIPE_KEY ?? \"\");");
        // nothing the page is shown holds the key
        let shown = serde_json::to_string(&ask).unwrap();
        assert!(!shown.contains(KEY) && !shown.contains("A1b2C3d4"), "{shown}");
        // a No moves nothing and uses the ask up
        let kept = std::cell::RefCell::new(Vec::<(String, String)>::new());
        let ask2 = moves.ask(d.to_str().unwrap(), "src/pay.ts", Some("PAY_KEY")).unwrap();
        assert_eq!(moves.settle(&ask2.id, false, |_, _, _| unreachable!()), Ok(None));
        assert_eq!(moves.settle(&ask2.id, true, |_, _, _| unreachable!()), Err("not_found".into()));
        // a Yes keeps the value first, for the folder asked about, then writes the file
        let done = moves.settle(&ask.id, true, |root, name, value| {
            kept.borrow_mut().push((format!("{root}|{name}"), value.to_string()));
            Ok(())
        });
        assert_eq!(done, Ok(Some(MoveDone { file: "src/pay.ts".into(), name: "STRIPE_KEY".into() })));
        assert_eq!(kept.borrow().as_slice(), [(format!("{}|STRIPE_KEY", d.to_str().unwrap()), KEY.to_string())]);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "const stripeKey = (process.env.STRIPE_KEY ?? \"\");\n");
        // settled once: the same id again moves nothing
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| unreachable!()), Err("not_found".into()));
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
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| unreachable!()), Err("changed".into()));
        std::fs::write(&file, &first).unwrap();
        let ask = moves.ask(d.to_str().unwrap(), "src/pay.ts", None).unwrap();
        assert_eq!(moves.settle(&ask.id, true, |_, _, _| Err("keychain".into())), Err("keychain".into()));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), first);
        // no file beside it is left behind
        assert_eq!(std::fs::read_dir(d.join("src")).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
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
        assert_eq!(old.settle(&ask.id, true, |_, _, _| unreachable!()), Err("expired".into()));
        let _ = std::fs::remove_dir_all(&d);
    }
}
