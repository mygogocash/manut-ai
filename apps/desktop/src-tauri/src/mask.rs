//! manut's one masker in the desktop's trusted core (item 205): the twin, step for step, of `packages/mask-secrets`
//! (`src/index.ts`), built from the same patterns (`packages/mask-secrets/src/secrets.json`, read at compile time) and held
//! to the same table (`packages/mask-secrets/test/secrets.cases.json`, which the tests below and the package's own run).
//! Every text the core hands the page that may hold a key passes [`mask_secrets`] first: a lane's file views and find in
//! files (`lane_files.rs`), whose answers the page now shows as they arrive, a task's issue text (`tasks.rs`), a diff, a
//! title run's material and the rest. The API's Worker keeps the TypeScript package, and the page keeps it for what it
//! masks itself.
//!
//! It lived in `tasks.rs`, the first module that needed it, from item 102l-1 to item 205. `tasks.rs` re-exports the two
//! names other modules use, so their paths stay as they were.
use std::sync::OnceLock;

use regex::{Regex, RegexBuilder};
use serde_json::Value;

/// The patterns, read at compile time from the package the page and the API's Worker use too.
const SECRETS: &str = include_str!("../../../../packages/mask-secrets/src/secrets.json");

struct Secrets {
    /// replaced whole, first: private key blocks, provider-prefixed keys, JSON web tokens; with its kind: `word` (the match
    /// must stand alone as a word), `block` (a private key block, which a command masks through `blocks` instead), or ""
    whole: Vec<(Regex, String)>,
    /// a command's private key blocks: (pattern with (BEGIN)(body)(END) groups, the line break before the mask, no END)
    blocks: Vec<(Regex, String, bool)>,
    block_begin: Regex,
    block_end: Regex,
    /// a fixed-length family broken over lines: (pattern, body length)
    split: Vec<(Regex, usize)>,
    tokens: Regex,
    /// `tokens` as one word, for a command
    word: Regex,
    /// three groups each: the first and third kept, the second masked
    kept: Vec<Regex>,
    assigned: Regex,
    mask: String,
    /// a character that, glued to a token, makes it part of a longer name
    edge: Regex,
    /// what a token's body holds: a capital or a digit; or the token has a provider's exact shape and length
    needs: Regex,
    exact: Regex,
    /// a prefix that ordinary names start with too (`sk-`), its named forms, and the run of letters and digits it needs
    wordlike: Regex,
    named: Regex,
    run: Regex,
    /// a token's prefix, at the start
    prefix: Regex,
    /// a character the shell acts on: in a command, a masked value stops at it
    shell: Regex,
    /// a value that is a reference (`${DB_PASSWORD}`), and a word that says there is none (`none`): no key
    reference: Regex,
    plain: Regex,
    /// commands that only write their input out: a key block is masked only in the data of one of these
    sinks: Vec<String>,
    /// a character that does not show, or that reorders what does, and the mark that shows it instead (`{hex}`)
    hidden: Regex,
    hidden_mark: String,
}

/// A pattern of secrets.json as the page's JavaScript reads it: `{names}` and `{prefixes}` filled in, its flags (`i`, `m`),
/// and `\b` an ASCII word boundary, so a token right after Thai text, which JavaScript sees as no word, is masked here too.
fn pattern(p: &str, flags: &str, names: &str, prefixes: &str) -> Regex {
    RegexBuilder::new(&p.replace("{names}", names).replace("{prefixes}", prefixes).replace(r"\b", r"(?-u:\b)"))
        .case_insensitive(flags.contains('i'))
        .multi_line(flags.contains('m'))
        .build()
        .expect("secrets.json pattern")
}

/// The mask a masked secret becomes (`••••`, secrets.json `mask`), so a caller can count what [`mask_secrets`] hid.
pub fn mask_mark() -> &'static str {
    &secrets().mask
}

fn secrets() -> &'static Secrets {
    static R: OnceLock<Secrets> = OnceLock::new();
    R.get_or_init(|| {
        let v: Value = serde_json::from_str(SECRETS).expect("secrets.json");
        let get = |k: &str| v[k].as_str().expect("secrets.json key").to_string();
        let names = get("names");
        let prefixes = get("prefixes");
        let one = |k: &str| pattern(&get(k), "", &names, &prefixes);
        let entries = |k: &str| v[k].as_array().expect("secrets.json list").clone();
        let compiled = |e: &Value| pattern(e[0].as_str().expect("pattern"), e[1].as_str().expect("flags"), &names, &prefixes);
        let split = entries("split").iter()
            .map(|e| (pattern(e[0].as_str().expect("split pattern"), "", &names, &prefixes), e[1].as_u64().expect("split length") as usize))
            .collect();
        Secrets {
            whole: entries("whole").iter().map(|e| (compiled(e), e.get(2).and_then(Value::as_str).unwrap_or("").to_string())).collect(),
            blocks: entries("blocks")
                .iter()
                .map(|e| (pattern(e[0].as_str().expect("block pattern"), e.get(3).and_then(Value::as_str).unwrap_or(""), &names, &prefixes), e[1].as_str().expect("block break").to_string(), e.get(2).and_then(Value::as_str) == Some("unended")))
                .collect(),
            block_begin: one("blockBegin"),
            block_end: one("blockEnd"),
            split,
            tokens: one("tokens"),
            word: one("word"),
            kept: entries("kept").iter().map(compiled).collect(),
            assigned: pattern(&get("assigned"), "i", &names, &prefixes),
            mask: get("mask"),
            edge: one("edge"),
            needs: one("needs"),
            exact: one("exact"),
            wordlike: one("wordlike"),
            named: one("named"),
            run: one("run"),
            prefix: pattern(&format!("^{prefixes}"), "", &names, &prefixes),
            shell: one("shell"),
            reference: one("ref"),
            plain: pattern(&get("plain"), "i", &names, &prefixes),
            sinks: entries("sinks").iter().map(|e| e.as_str().expect("secrets.json sink").to_string()).collect(),
            hidden: Regex::new(&format!(
                "[{}]",
                entries("hidden").iter().map(|r| format!(r"\x{{{}}}-\x{{{}}}", r[0].as_str().expect("hidden from"), r[1].as_str().expect("hidden to"))).collect::<String>()
            ))
            .expect("secrets.json hidden"),
            hidden_mark: get("hiddenMark"),
        }
    })
}

/// Whether the match `m` in `t` stands alone: no letter, digit, `_` or `-` glued to either side, so a token inside a
/// longer name (`build-sk-…`) is the name's and stays (packages/mask-secrets `alone`).
fn alone(s: &Secrets, t: &str, m: regex::Match) -> bool {
    let touches = |c: Option<char>| c.is_some_and(|c| s.edge.is_match(c.encode_utf8(&mut [0; 4])));
    !touches(t[..m.start()].chars().next_back()) && !touches(t[m.end()..].chars().next())
}

/// Whether a `tokens` match has a key's shape (packages/mask-secrets `keyShaped`).
fn key_shaped(s: &Secrets, m: &str) -> bool {
    if s.exact.is_match(m) {
        return true;
    }
    if s.wordlike.is_match(m) {
        return s.named.is_match(m) || s.run.find_iter(m).any(|r| s.needs.is_match(r.as_str()));
    }
    s.needs.is_match(&s.prefix.replace(m, ""))
}

/// Whether a named value is a key at all: not a reference and not a word that says there is none (packages/mask-secrets `aKey`).
fn a_key(s: &Secrets, v: &str) -> bool {
    !s.reference.is_match(v) && !s.plain.is_match(v)
}

/// Whether `c` is one a masked value in a command stops at (packages/mask-secrets `stops`): a `shell` character, or one that does
/// not show.
fn stops(s: &Secrets, c: char) -> bool {
    let b = &mut [0; 4];
    let c = c.encode_utf8(b);
    s.shell.is_match(c) || s.hidden.is_match(c)
}

/// How much of a value may be masked in a command: up to the first character it stops at.
fn up_to(s: &Secrets, v: &str) -> usize {
    v.char_indices().find(|&(_, c)| stops(s, c)).map_or(v.len(), |(i, _)| i)
}

/// `t` with every character that does not show, or that reorders what does, replaced by a visible mark (`⟨U+202E⟩`)
/// (packages/mask-secrets `revealHidden`, item 121).
pub fn reveal_hidden(t: &str) -> String {
    let s = secrets();
    s.hidden.replace_all(t, |c: &regex::Captures| {
        let cp = c[0].chars().next().map_or(0, u32::from);
        s.hidden_mark.replace("{hex}", &format!("{cp:04X}"))
    }).into_owned()
}

/// Whether the match `m` in `t` is part of a path: it holds a `/` or touches one (packages/mask-secrets `inPath`). In a command
/// such a word names a program or a file, so it is shown (item 121).
fn in_path(t: &str, m: regex::Match) -> bool {
    m.as_str().contains('/') || t[..m.start()].ends_with('/') || t[m.end()..].starts_with('/')
}

/// `t`'s `whole` matches masked; in a command (`command`), not a key block, which [`mask_blocks`] masked first, nor a word
/// that is part of a path.
fn mask_whole(s: &Secrets, mut t: String, command: bool) -> String {
    for (rx, kind) in &s.whole {
        if command && kind == "block" {
            continue;
        }
        t = rx.replace_all(&t, |c: &regex::Captures| {
            let m = c.get(0).expect("match");
            if kind == "word" && (!alone(s, &t, m) || (command && in_path(&t, m))) { m.as_str().to_string() } else { s.mask.clone() }
        }).into_owned();
    }
    t
}

/// A command read as the shell reads it (packages/mask-secrets `lex`, step for step): its words as byte ranges, and for each byte
/// whether a key block there is data that is only written out, so it may be masked.
struct Reading {
    words: Vec<(usize, usize)>,
    data: Vec<bool>,
}

/// The terminator a heredoc's word names, and whether it was quoted (packages/mask-secrets `heredocWord`): a plain word, a word in
/// one pair of single or double quotes, or a word after one backslash. Any other form is not read.
fn heredoc_word(w: &str) -> Option<(String, bool)> {
    static PLAIN: OnceLock<Regex> = OnceLock::new();
    static QUOTED: OnceLock<Regex> = OnceLock::new();
    if PLAIN.get_or_init(|| Regex::new(r"^[A-Za-z0-9_.-]+$").expect("plain heredoc word")).is_match(w) {
        return Some((w.to_string(), false));
    }
    let m = QUOTED.get_or_init(|| Regex::new(r#"^(?:'([^']*)'|"([^"\\$`]*)"|\\([A-Za-z0-9_.-]+))$"#).expect("quoted heredoc word")).captures(w)?;
    Some((m.get(1).or_else(|| m.get(2)).or_else(|| m.get(3)).map_or("", |x| x.as_str()).to_string(), true))
}

/// A quote being read: `'…'`, `"…"` or `$'…'`.
#[derive(Clone, Copy, PartialEq)]
enum Quote {
    Single,
    Double,
    Dollar,
}

/// The reader's state (packages/mask-secrets `lex`): byte offsets throughout.
struct Lexer<'a> {
    text: &'a str,
    words: Vec<(usize, usize)>,
    /// each simple command's first word, once it has one
    commands: Vec<Option<String>>,
    /// quoted strings and heredoc bodies: from, to, and the simple command each belongs to
    regions: Vec<(usize, usize, usize)>,
    /// nothing from here on can be followed
    until: usize,
    start: Option<usize>,
    /// a `<<` waits for its word (whether it was `<<-`)
    wanted: Option<bool>,
    /// heredocs begun on this line: terminator, quoted, `<<-`, simple command
    heredocs: Vec<(String, bool, bool, usize)>,
}

impl Lexer<'_> {
    fn stop(&mut self, at: usize) {
        self.until = self.until.min(at);
    }

    fn end(&mut self, to: usize) {
        let Some(from) = self.start.take() else { return };
        let w = &self.text[from..to];
        self.words.push((from, to));
        let command = self.commands.len() - 1;
        if let Some(dash) = self.wanted.take() {
            match heredoc_word(w) {
                Some((word, quoted)) => self.heredocs.push((word, quoted, dash, command)),
                None => self.stop(from),
            }
        } else if self.commands[command].is_none() {
            self.commands[command] = Some(w.to_string());
        }
    }

    /// The heredocs begun on the line that ended at byte `from`, in order: each body one word, its terminator line another.
    fn bodies(&mut self, from: usize) -> usize {
        static ACTS: OnceLock<Regex> = OnceLock::new();
        let acts = ACTS.get_or_init(|| Regex::new(r"[`\\]|\$[({\[]").expect("heredoc acts"));
        let n = self.text.len();
        let mut at = from;
        for (word, quoted, dash, command) in std::mem::take(&mut self.heredocs) {
            let body = at;
            let mut term = None;
            while at < n {
                let line_end = self.text[at..].find('\n').map_or(n, |k| at + k);
                let line = &self.text[at..line_end];
                if (if dash { line.trim_start_matches('\t') } else { line }) == word {
                    term = Some((at, line_end));
                    break;
                }
                at = line_end + 1;
            }
            let body_end = term.map_or(n, |t| t.0);
            self.words.push((body, body_end));
            let readable = if quoted { body_end } else { acts.find(&self.text[body..body_end]).map_or(body_end, |m| body + m.start()) };
            self.regions.push((body, readable, command));
            let Some((t, t_end)) = term else { return n };
            self.words.push((t, t_end));
            at = t_end + 1;
        }
        at.min(n)
    }
}

/// A command read as the shell reads it (packages/mask-secrets `lex`, which says how).
fn lex(text: &str) -> Reading {
    let s = secrets();
    let b: Vec<(usize, char)> = text.char_indices().collect();
    let n = text.len();
    let index = |byte: usize| b.partition_point(|x| x.0 < byte);
    let mut lx = Lexer { text, words: Vec::new(), commands: vec![None], regions: Vec::new(), until: n, start: None, wanted: None, heredocs: Vec::new() };
    let mut piped = false;
    let mut quote: Option<Quote> = None;
    let mut opened = 0;
    let mut plain: Option<usize> = None;
    let mut i = 0;
    while i < b.len() {
        let (here, c) = b[i];
        let next = b.get(i + 1).map(|x| x.1);
        let after = |k: usize| b.get(k).map_or(n, |x| x.0);
        if let Some(q) = quote {
            if q != Quote::Single && c == '\\' {
                i += 2;
                continue;
            }
            if (q == Quote::Single && c == '\'') || (q == Quote::Dollar && c == '\'') || (q == Quote::Double && c == '"') {
                lx.regions.push((opened, here, lx.commands.len() - 1));
                quote = None;
            } else if q == Quote::Double && (c == '`' || (c == '$' && matches!(next, Some('(' | '{')))) {
                lx.stop(here);
            }
            i += 1;
            continue;
        }
        if c == '\\' {
            lx.start.get_or_insert(here);
            i += 2;
            continue;
        }
        if c == '\'' || c == '"' {
            lx.start.get_or_insert(here);
            quote = Some(if c == '"' {
                Quote::Double
            } else if i > 0 && plain == Some(i - 1) && b[i - 1].1 == '$' {
                Quote::Dollar
            } else {
                Quote::Single
            });
            opened = after(i + 1);
            i += 1;
            continue;
        }
        if c == '`' || (c == '$' && matches!(next, Some('(' | '{' | '['))) || (c == '(' && next == Some('(')) {
            lx.stop(here);
        }
        if c == ' ' || c == '\t' {
            lx.end(here);
        } else if c == '#' && lx.start.is_none() {
            let nl = text[here..].find('\n').map_or(n, |k| here + k);
            lx.words.push((here, nl));
            i = index(nl);
            continue;
        } else if c == '<' || c == '>' {
            lx.end(here);
            if lx.wanted.is_some() {
                lx.stop(here);
            }
            let prev = if i > 0 { Some(b[i - 1].1) } else { None };
            let third = b.get(i + 2).map(|x| x.1);
            if c == '<' && next == Some('<') && prev != Some('<') && third != Some('<') {
                let dash = third == Some('-');
                let len = if dash { 3 } else { 2 };
                lx.words.push((here, here + len));
                lx.wanted = Some(dash);
                i += len;
                continue;
            }
            lx.words.push((here, here + 1));
        } else if ";&|()\n".contains(c) {
            lx.end(here);
            if lx.wanted.take().is_some() {
                lx.stop(here);
            }
            lx.words.push((here, here + 1));
            if matches!(c, '|' | '(' | ')') {
                piped = true;
            }
            lx.commands.push(None);
            if c == '\n' && !lx.heredocs.is_empty() {
                let to = lx.bodies(here + 1);
                i = index(to);
                continue;
            }
        } else {
            lx.start.get_or_insert(here);
            plain = Some(i);
        }
        i += 1;
    }
    lx.end(n);
    let mut data = vec![false; n];
    let first = lx.commands.iter().position(Option::is_some);
    if let Some(f) = first.filter(|&f| !piped && lx.commands[f].as_ref().is_some_and(|w| s.sinks.iter().any(|k| k == w))) {
        for &(from, to, command) in &lx.regions {
            if command == f {
                for d in &mut data[from..to.min(lx.until).max(from)] {
                    *d = true;
                }
            }
        }
    }
    Reading { words: lx.words, data }
}

/// The words of a command as the shell splits it ([`lex`]).
#[cfg(test)]
fn shell_words(t: &str) -> Vec<String> {
    lex(t).words.iter().map(|&(a, z)| t[a..z].to_string()).collect()
}

/// Whether pieces `i..` of a masked word follow at byte `at` of `before`, the mask before piece `i` standing for a run of one or
/// more characters `free` allows (packages/mask-secrets `aligned`).
fn rest(before: &str, from: usize, pieces: &[&str], i: usize, at: usize, free: &dyn Fn(usize) -> bool, failed: &mut std::collections::HashSet<(usize, usize)>) -> bool {
    if failed.contains(&(i, at)) {
        return false;
    }
    let next = pieces[i];
    let last = i == pieces.len() - 1;
    for (k, ch) in before[at..].char_indices() {
        let pos = at + k;
        if !free(from + pos) {
            break;
        }
        let end = pos + ch.len_utf8();
        if before[end..].starts_with(next) && (if last { end + next.len() == before.len() } else { rest(before, from, pieces, i + 1, end + next.len(), free, failed) }) {
            return true;
        }
    }
    failed.insert((i, at));
    false
}

/// Whether `after` is the word `before` (which starts at byte `from` in its command) with each mask standing for a run of one or
/// more of its characters, every one of which `free` allows, and everything else equal.
fn aligned(before: &str, from: usize, after: &str, mask: &str, free: &dyn Fn(usize) -> bool) -> bool {
    if before == after {
        return true;
    }
    let pieces: Vec<&str> = after.split(mask).collect();
    if pieces.len() == 1 || pieces.len() > 64 || !before.starts_with(pieces[0]) {
        return false;
    }
    rest(before, from, &pieces, 1, pieces[0].len(), free, &mut std::collections::HashSet::new())
}

/// Whether `after` splits into the same shell words as `before`, each the same or with masks standing for characters `free`
/// allows (given `before`'s reading and a byte offset).
fn shaped(before: &str, after: &str, free: &dyn Fn(&Reading, usize) -> bool) -> bool {
    let s = secrets();
    let a = lex(before);
    let b = lex(after);
    a.words.len() == b.words.len() && a.words.iter().zip(&b.words).all(|(&(f, t), &(g, u))| aligned(&before[f..t], f, &after[g..u], &s.mask, &|k| free(&a, k)))
}

/// The structural check of what an approval shows (packages/mask-secrets `sameShape`): `after` splits into exactly `before`'s
/// shell words, each the same or with only a key's part masked, a run that holds no character the command form stops at.
fn same_shape(before: &str, after: &str) -> bool {
    let s = secrets();
    shaped(before, after, &|_, k| before[k..].chars().next().is_some_and(|c| !stops(s, c)))
}

/// A command's private key blocks whose body holds only key lines, where the whole block is data a writer only writes out
/// ([`lex`]): the BEGIN and END lines stay, the body is one mask line (packages/mask-secrets `maskBlocks`). A block with no END
/// of its own is masked only when none comes before the next BEGIN.
fn mask_blocks(s: &Secrets, mut t: String) -> String {
    if !t.contains("PRIVATE KEY") {
        return t;
    }
    for (rx, sep, open) in &s.blocks {
        let data = lex(&t).data;
        t = rx.replace_all(&t, |c: &regex::Captures| {
            let m = c.get(0).expect("match");
            if *open {
                let rest = &t[m.end()..];
                let scope = s.block_begin.find(rest).map_or(rest, |b| &rest[..b.start()]);
                if s.block_end.is_match(scope) {
                    return m.as_str().to_string();
                }
            }
            if !data[m.start()..m.end()].iter().all(|&d| d) {
                return m.as_str().to_string();
            }
            format!("{}{}{}{}", &c[1], sep, s.mask, &c[3])
        }).into_owned();
    }
    t
}

/// `t`'s token matches of `rx` masked, when they stand alone and have a key's shape; in a command (`command`), not one that
/// is part of a path.
fn mask_tokens(s: &Secrets, rx: &Regex, t: String, command: bool) -> String {
    rx.replace_all(&t, |c: &regex::Captures| {
        let m = c.get(0).expect("match");
        if alone(s, &t, m) && !(command && in_path(&t, m)) && key_shaped(s, m.as_str()) { s.mask.clone() } else { m.as_str().to_string() }
    }).into_owned()
}

/// A `split` match: the prefix and the body's pieces up to exactly `n` token characters become `mask` (the pieces
/// after stay); left as it is when the pieces do not make exactly `n` at the end of one.
fn split_token(c: &regex::Captures, n: usize, mask: &str) -> String {
    let body = &c[1];
    let mut k = 0;
    for (i, ch) in body.char_indices() {
        if ch.is_whitespace() {
            continue;
        }
        k += 1;
        if k == n {
            let rest = &body[i + ch.len_utf8()..];
            return if rest.is_empty() || rest.starts_with(char::is_whitespace) { format!("{mask}{rest}") } else { c[0].to_string() };
        }
    }
    c[0].to_string()
}

/// `t` with every token-like string replaced by `••••` (packages/mask-secrets `maskSecrets`, step for step). A secret with a name
/// keeps its name and what frames it (`token=••••`, `"password": "••••"`, `Authorization: Bearer ••••`). For text that never
/// runs: what an approval shows goes through [`mask_command`].
pub fn mask_secrets(t: &str) -> String {
    let s = secrets();
    let mut t = mask_whole(s, t.to_string(), false);
    for (rx, n) in &s.split {
        t = rx.replace_all(&t, |c: &regex::Captures| split_token(c, *n, &s.mask)).into_owned();
    }
    t = mask_tokens(s, &s.tokens, t, false);
    for rx in &s.kept {
        t = rx.replace_all(&t, |c: &regex::Captures| if a_key(s, &c[2]) { format!("{}{}{}", &c[1], s.mask, &c[3]) } else { c[0].to_string() }).into_owned();
    }
    s.assigned.replace_all(&t, |c: &regex::Captures| if a_key(s, &c[0][c[1].len() + 1..]) { format!("{}={}", &c[1], s.mask) } else { c[0].to_string() }).into_owned()
}

/// One line of a command, masked as [`mask_command`] says. A value that already holds the mask (a key block's) is left as it is.
fn command_line(s: &Secrets, line: &str) -> String {
    let mut t = mask_tokens(s, &s.word, mask_whole(s, line.to_string(), true), true);
    for rx in &s.kept {
        t = rx.replace_all(&t, |c: &regex::Captures| {
            let v = &c[2];
            match if a_key(s, v) && !v.contains(s.mask.as_str()) { up_to(s, v) } else { 0 } {
                0 => c[0].to_string(),
                n => format!("{}{}{}{}", &c[1], s.mask, &v[n..], &c[3]),
            }
        }).into_owned();
    }
    s.assigned.replace_all(&t, |c: &regex::Captures| {
        let v = &c[0][c[1].len() + 1..];
        match if a_key(s, v) && !v.contains(s.mask.as_str()) { up_to(s, v) } else { 0 } {
            0 => c[0].to_string(),
            n => format!("{}={}{}", &c[1], s.mask, &v[n..]),
        }
    }).into_owned()
}

/// What an approval shows of a command (packages/mask-secrets `ShownCommand`).
pub struct Shown {
    /// the command with its keys masked; or as it is, when masking it could change what it seems to do
    pub text: String,
    /// shown as it is: the masked line would not split into the command's own shell words, or the command already holds
    /// the mask's character, and the person is told it may hold a key
    pub unmasked: bool,
    /// it holds characters that do not show or that reorder what does, each replaced in `text` by a visible mark
    pub hidden: bool,
}

/// A command, or anything else an approval shows, with its keys masked and nothing else (packages/mask-secrets `showCommand`,
/// step for step): line by line, never joined across a blank, and a masked value stops at the first blank, quote, `#`, glob
/// character or character the shell acts on, which is shown with what follows it; then the structural check, or the command
/// is shown as it is.
pub fn show_command(t: &str) -> Shown {
    let s = secrets();
    let blocks = mask_blocks(s, t.to_string());
    let masked = blocks.split('\n').map(|l| command_line(s, l)).collect::<Vec<_>>().join("\n");
    let dot = s.mask.chars().next().unwrap_or('•');
    let sure = masked == t || (!t.contains(dot) && shaped(t, &blocks, &|r, k| r.data[k]) && same_shape(&blocks, &masked));
    let plain = if sure { masked } else { t.to_string() };
    let text = reveal_hidden(&plain);
    Shown { hidden: text != plain, text, unmasked: !sure }
}

/// [`show_command`]'s text: what an approval shows of a command.
pub fn mask_command(t: &str) -> String {
    show_command(t).text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shared_masker_table() {
        // packages/mask-secrets/test/secrets.cases.json: the same table the page's (the package's secrets.test.ts) and the
        // bridge (OneMasker) run
        let v: Value = serde_json::from_str(include_str!("../../../../packages/mask-secrets/test/secrets.cases.json")).unwrap();
        let cases = v["cases"].as_array().unwrap();
        assert!(cases.len() > 120);
        for c in cases {
            assert_eq!(mask_secrets(c[0].as_str().unwrap()), c[1].as_str().unwrap(), "{c}");
        }
        // what an approval shows (item 117): the command form, the same rows the page runs
        let command = v["command"].as_array().unwrap();
        assert!(command.len() > 25);
        // a value also stops at a backslash; a key block on one line keeps its own, which escape only its masked characters;
        // a key block's body becomes one line, so only its line breaks may go
        let shell = |s: &str| s.chars().filter(|c| "`$()|;&<>{}\n".contains(*c)).collect::<String>();
        let block = Regex::new(r"-{4,5} ?BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY").unwrap();
        for c in command {
            let (text, want) = (c[0].as_str().unwrap(), c[1].as_str().unwrap());
            let shown = show_command(text);
            assert_eq!(shown.text, want, "{c}");
            // a row's third field names the notes the card adds: `unmasked` when the line is shown as it is (item 121)
            let notes = c.get(2).and_then(Value::as_str).unwrap_or("");
            assert_eq!(shown.unmasked, notes.split(' ').any(|n| n == "unmasked"), "{c}");
            assert_eq!(shown.hidden, notes.split(' ').any(|n| n == "hidden"), "{c}");
        }
        // every direction and format character in an ask's text becomes a visible mark (item 121)
        for c in v["reveal"].as_array().unwrap() {
            assert_eq!(reveal_hidden(c[0].as_str().unwrap()), c[1].as_str().unwrap(), "{c}");
        }
        // a mask stands for part of one word, so the line a person reads splits where the line that runs does (item 121)
        for c in command.iter().chain(cases) {
            let text = c[0].as_str().unwrap();
            assert_eq!(shell_words(&mask_command(text)).len(), shell_words(text).len(), "{c}");
        }
        // the structural check itself, on lines a masker must never be let show
        let shape = v["shape"].as_array().unwrap();
        assert!(shape.len() > 8);
        for c in shape {
            assert_eq!(same_shape(c[0].as_str().unwrap(), c[1].as_str().unwrap()), c[2].as_bool().unwrap(), "{c}");
        }
        for c in command.iter().chain(cases) {
            let text = c[0].as_str().unwrap();
            let lines = |x: String| if block.is_match(text) { x.replace('\n', "") } else { x };
            assert_eq!(lines(shell(&mask_command(text))), lines(shell(text)), "{c}");
        }
        // an sk- key of 32 lowercase hex, built here so no scanner reads the table as a live key
        let key = format!("sk-{}", "0a1b2c3d".repeat(4));
        assert_eq!(mask_secrets(&format!("deepseek {key} done")), "deepseek •••• done");
        assert_eq!(mask_command(&format!("DEEPSEEK={key} pnpm test")), "DEEPSEEK=•••• pnpm test");
    }
}
