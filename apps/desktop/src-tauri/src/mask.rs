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
    whole: Vec<(Pattern, String)>,
    /// a command's private key blocks: (pattern with (BEGIN)(body)(END) groups, no END)
    #[cfg(test)]
    blocks: Vec<(Pattern, bool)>,
    /// the line break a block's body starts with, which goes before its mask line (item 205a)
    #[cfg(test)]
    block_break: Regex,
    block_begin: Regex,
    block_end: Regex,
    /// a fixed-length family broken over lines: (pattern, body length)
    split: Vec<(Pattern, usize)>,
    tokens: Pattern,
    /// `tokens` as one word, for a command
    #[cfg(test)]
    word: Pattern,
    /// three groups each: the first and third kept, the second masked
    kept: Vec<Pattern>,
    assigned: Pattern,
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
    #[cfg(test)]
    shell: Regex,
    /// a value that is a reference (`${DB_PASSWORD}`), and a word that says there is none (`none`): no key
    reference: Regex,
    plain: Regex,
    /// commands that only write their input out: a key block is masked only in the data of one of these
    #[cfg(test)]
    sinks: Vec<String>,
    /// a character that does not show, or that reorders what does, and the mark that shows it instead (`{hex}`)
    hidden: Regex,
    hidden_mark: String,
}

/// JavaScript's `\s` (ECMAScript's WhiteSpace and LineTerminator) as a class's members. Rust's own `\s` is Unicode's
/// White_Space, which also holds U+0085 and leaves out U+FEFF, so a value broken by either was cut where the package's was
/// not, and the rest of a password after a U+0085 was shown (item 205).
const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// What one stands for in JavaScript's `.`: anything but a line terminator. Rust's `.` refuses only `\n`.
const JS_DOT: &str = r"[^\n\r\x{2028}\x{2029}]";

/// What each UTF-16 unit of a character outside the BMP is written as when [`Pattern::wide`] has the text read as
/// JavaScript reads it: a character every pattern treats as it treats such a unit (no letter, digit, blank, line end or
/// punctuation, and in no class but a negated one, as a lone surrogate is in none).
const UNIT: char = '\u{E000}';

/// One match of a [`Pattern`] as [`Pattern::replace_all`] hands it on: its groups' places in the stretch of text it was
/// found in. It stands in for `regex::Captures` because a match found in the UTF-16 view of a text ([`Pattern::wide`])
/// has its places mapped back to the text itself.
struct Caps<'t> {
    text: &'t str,
    groups: Vec<Option<(usize, usize)>>,
}

impl<'t> Caps<'t> {
    fn of(text: &'t str, c: &regex::Captures) -> Self {
        Caps { text, groups: c.iter().map(|g| g.map(|m| (m.start(), m.end()))).collect() }
    }

    /// Where the whole match is in its stretch.
    fn span(&self) -> (usize, usize) {
        self.groups[0].expect("a match has its group 0")
    }
}

impl std::ops::Index<usize> for Caps<'_> {
    type Output = str;

    /// A group's text, empty when the group took no part in the match.
    fn index(&self, i: usize) -> &str {
        self.groups.get(i).copied().flatten().map_or("", |(a, b)| &self.text[a..b])
    }
}

/// A pattern of secrets.json, compiled so it matches what JavaScript's RegExp matches with the same source and flags (and
/// no `u` flag), which is how the package compiles it. The difference was not academic once the page stopped masking
/// what the core already had (item 205): where this matched less than the package, a key reached the page.
struct Pattern {
    rx: Regex,
    /// The `m` flag. JavaScript's `^` and `$` stand at `\n`, `\r`, U+2028 and U+2029. Rust's multi-line modes stand them at
    /// `\n` and `\r` only, so the text is matched one stretch between U+2028 and U+2029 at a time ([`Pattern::replace_all`]).
    /// That finds what JavaScript finds only because no such pattern can match either character, which [`js`] checks. `$`
    /// is written as either of Rust's two kinds of line end, which together stand where JavaScript's does ([`js`]).
    lines: bool,
    /// Whether such a pattern has a `^`. JavaScript's `^` also stands between a `\r` and the `\n` after it, where Rust's
    /// CRLF mode never stands one and its LF mode stands none after a `\r`. Such a pattern can match no `\n` ([`js`] checks),
    /// so the text is cut at each `\n` after a `\r` as well, which makes that place the end of a stretch, where Rust's
    /// CRLF `^` stands.
    starts: bool,
    /// Whether something in the pattern can match a character outside the BMP (a negated class, `.`, `\S`, `\D`, `\W`).
    /// JavaScript, with no `u` flag, reads such a character as its two UTF-16 units: a count counts it as two, a `?` or a
    /// single set takes one half of it, and a match may start or end between the halves. Rust reads it as one. So a text
    /// that holds one is matched in its UTF-16 view, each unit written as [`UNIT`], where Rust reads what JavaScript reads
    /// unit for unit, and each match is mapped back ([`Pattern::replace_in`]). Item 205 halved such a count instead and
    /// judged each match found, which was exact only while every match at one place counted the same characters; this is
    /// exact for any pattern (item 205a).
    wide: bool,
}

/// One replacement a pass makes: the bytes `from..to` of the text it read, what stands there after it, and where in that the
/// mask the pass wrote starts (0 when it wrote none, which [`follow`] never reads: it skips a replacement that changed nothing).
type Edit = (usize, usize, String, usize);

/// What a pass makes of one match: the mask, with what it keeps of the match before it and after it; or, with `None`, the
/// match as it is. Every pass writes at most one mask in a match, so where it stands is known exactly and never read back
/// from the text.
type Put = Option<(String, String)>;

/// `t` with each of `edits` (in order, none overlapping) made.
fn splice(t: &str, edits: &[Edit]) -> String {
    let mut out = String::with_capacity(t.len());
    let mut last = 0;
    for (from, to, with, _) in edits {
        out += &t[last..*from];
        out += with;
        last = *to;
    }
    out + &t[last..]
}

impl Pattern {
    /// `t` with each match replaced by what `f` makes of it, the matches found as JavaScript's `replace` with a global
    /// RegExp finds them. `f` is also given where in `t` the stretch the match was found in starts, so the match's own
    /// offsets plus that are its place in `t`.
    #[cfg(test)]
    fn replace_all(&self, t: &str, mut f: impl FnMut(&Caps, usize) -> String) -> String {
        splice(t, &self.edits(t, |c, base| (f(c, base), 0)))
    }

    /// The replacements [`Pattern::replace_all`] makes in `t`, each with its place in `t`, in order, and where `f` says the
    /// mask it wrote starts in it. [`mask_spans`] reads them to follow each byte of a text through the passes; every other
    /// caller splices them at once.
    fn edits(&self, t: &str, mut f: impl FnMut(&Caps, usize) -> (String, usize)) -> Vec<Edit> {
        let mut out = Vec::new();
        if !self.lines || !(t.contains(['\u{2028}', '\u{2029}']) || (self.starts && t.contains("\r\n"))) {
            self.replace_in(t, 0, &mut f, &mut out);
            return out;
        }
        let b = t.as_bytes();
        let cut = |&(at, ch): &(usize, char)| matches!(ch, '\u{2028}' | '\u{2029}') || (self.starts && ch == '\n' && at > 0 && b[at - 1] == b'\r');
        let mut from = 0;
        for (at, ch) in t.char_indices().filter(cut) {
            self.replace_in(&t[from..at], from, &mut f, &mut out);
            from = at + ch.len_utf8();
        }
        self.replace_in(&t[from..], from, &mut f, &mut out);
        out
    }

    /// Whether [`Pattern::edits`] could find any match in `t`: the same stretches, read by `is_match` alone, which builds
    /// no captures and no edits. A stretch read in its UTF-16 view is answered yes without reading it, so a no is always
    /// exact and a yes only means the passes must run. [`masked`] reads it to skip a text no pattern finds anything in.
    fn finds(&self, t: &str) -> bool {
        let stretch = |t: &str| (self.wide && t.chars().any(|ch| u32::from(ch) > 0xFFFF)) || self.rx.is_match(t);
        if !self.lines || !(t.contains(['\u{2028}', '\u{2029}']) || (self.starts && t.contains("\r\n"))) {
            return stretch(t);
        }
        // cut where `edits` cuts, so `^` and `$` stand where they stand there
        let b = t.as_bytes();
        let cut = |&(at, ch): &(usize, char)| matches!(ch, '\u{2028}' | '\u{2029}') || (self.starts && ch == '\n' && at > 0 && b[at - 1] == b'\r');
        let mut from = 0;
        for (at, ch) in t.char_indices().filter(cut) {
            if stretch(&t[from..at]) {
                return true;
            }
            from = at + ch.len_utf8();
        }
        stretch(&t[from..])
    }

    /// One stretch of [`Pattern::edits`], which starts at `base` in the whole text: its replacements, placed in the whole
    /// text, added to `out`.
    fn replace_in(&self, t: &str, base: usize, f: &mut impl FnMut(&Caps, usize) -> (String, usize), out: &mut Vec<Edit>) {
        if !(self.wide && t.chars().any(|ch| u32::from(ch) > 0xFFFF)) {
            // as regex's own `replace_all` walks its matches, so the text it made is what these splice to
            for c in self.rx.captures_iter(t) {
                let caps = Caps::of(t, &c);
                let (from, to) = caps.span();
                let (with, own) = f(&caps, base);
                out.push((base + from, base + to, with, own));
            }
            return;
        }
        // The UTF-16 view: each character outside the BMP as two UNITs. `back` holds, for each character of the view, where
        // it starts there, where the character it stands for starts in `t`, and whether it is the second half of one.
        let mut w = String::with_capacity(t.len() + t.len() / 2);
        let mut back: Vec<(usize, usize, bool)> = Vec::with_capacity(t.len() + 1);
        for (at, ch) in t.char_indices() {
            back.push((w.len(), at, false));
            if u32::from(ch) > 0xFFFF {
                w.push(UNIT);
                back.push((w.len(), at, true));
                w.push(UNIT);
            } else {
                w.push(ch);
            }
        }
        back.push((w.len(), t.len(), false));
        let place = |k: usize| back[back.partition_point(|x| x.0 < k)];
        // A place between two halves, as the start of a stretch (the whole character on) or its end (the whole character in).
        let down = |k: usize| place(k).1;
        let up = |k: usize| match place(k) {
            (_, at, true) => at + t[at..].chars().next().map_or(0, char::len_utf8),
            (_, at, false) => at,
        };
        let mut last = 0;
        for c in self.rx.captures_iter(&w) {
            let m = c.get(0).expect("match");
            let split = c.iter().flatten().any(|g| place(g.start()).2 || place(g.end()).2);
            let (from, to) = (down(m.start()).max(last), up(m.end()));
            let (with, own) = if split {
                // JavaScript would cut a character in two here, which no text can show. The whole match, widened to whole
                // characters, is masked, so this only ever hides more than the package.
                (mask_mark().to_string(), 0)
            } else {
                let groups = c.iter().map(|g| g.map(|g| (down(g.start()), up(g.end())))).collect();
                f(&Caps { text: t, groups }, base)
            };
            last = to.max(from);
            out.push((base + from, base + last, with, own));
        }
    }
}

/// A stretch of a text being masked, as [`mask_spans`] follows it through the passes: where it is in the text as it stands
/// (`cur`) and the bytes of the text first handed in that it stands for (`orig`). The stretches cover the text end to end,
/// and a `masked` one is a mask some pass wrote.
struct Seg {
    cur: (usize, usize),
    orig: (usize, usize),
    masked: bool,
}

/// A text through [`mask_secrets`]' passes, with, when asked for, where each part of it came from.
struct Track {
    t: String,
    segs: Option<Vec<Seg>>,
}

impl Track {
    fn new(t: &str, follow: bool) -> Self {
        let segs = follow.then(|| vec![Seg { cur: (0, t.len()), orig: (0, t.len()), masked: false }]);
        Track { t: t.to_string(), segs }
    }

    /// One pass: each match of `rx` replaced by what `f` makes of it (`f` reads the text as it stood before the pass).
    fn pass(&mut self, rx: &Pattern, mut f: impl FnMut(&Caps, usize, &str) -> Put) {
        let t = std::mem::take(&mut self.t);
        let mask = &secrets().mask;
        let edits = rx.edits(&t, |c, base| match f(c, base, &t) {
            Some((before, after)) => (format!("{before}{mask}{after}"), before.len()),
            None => (c[0].to_string(), 0),
        });
        if let Some(segs) = self.segs.take() {
            self.segs = Some(follow(&segs, &t, &edits, &secrets().mask));
        }
        self.t = splice(&t, &edits);
    }
}

/// How many leading bytes `a` and `b` share, in whole characters.
fn common_prefix(a: &str, b: &str) -> usize {
    a.chars().zip(b.chars()).take_while(|(x, y)| x == y).map(|(x, _)| x.len_utf8()).sum()
}

/// How many trailing bytes `a` and `b` share, in whole characters.
fn common_suffix(a: &str, b: &str) -> usize {
    a.chars().rev().zip(b.chars().rev()).take_while(|(x, y)| x == y).map(|(x, _)| x.len_utf8()).sum()
}

/// `segs` after a pass made `edits` in `t`. A replacement keeps what it framed (`token=` before a masked value, a quote
/// after it), so each is narrowed to the part it changed: the bytes before and after that it left as they were, but never
/// into the mask it wrote, whose place the pass gave. The part it changed becomes one masked stretch standing for every
/// original byte under it. Where that part starts or ends inside an earlier mask, it takes the whole of what that mask
/// stood for, so a span only ever grows.
fn follow(segs: &[Seg], t: &str, edits: &[Edit], mask: &str) -> Vec<Seg> {
    // where a place in `t` is in the original: inside a mask, its start for a change's start and its end for a change's end
    let orig_at = |pos: usize, start: bool| -> usize {
        let k = segs.partition_point(|s| s.cur.1 < pos).min(segs.len() - 1);
        let s = &segs[k];
        if !s.masked {
            s.orig.0 + (pos - s.cur.0).min(s.orig.1 - s.orig.0)
        } else if pos == s.cur.0 || (start && pos < s.cur.1) {
            s.orig.0
        } else {
            s.orig.1
        }
    };
    let mut out = Vec::with_capacity(segs.len() + 2 * edits.len());
    // the stretches of `t[from..to]` as they were, placed `shift` bytes on
    let copy = |out: &mut Vec<Seg>, from: usize, to: usize, shift: isize| {
        // `segs` is in order, so the first one in range is found by search rather than by reading every one before it
        let first = segs.partition_point(|s| s.cur.1 <= from);
        for s in segs[first..].iter().take_while(|s| s.cur.0 < to) {
            let (lo, hi) = (s.cur.0.max(from), s.cur.1.min(to));
            let orig = if s.masked {
                // a mask a change took part of: what it stood for went with the change
                if (lo, hi) == s.cur { s.orig } else if lo > s.cur.0 { (s.orig.1, s.orig.1) } else { (s.orig.0, s.orig.0) }
            } else {
                (s.orig.0 + (lo - s.cur.0), s.orig.0 + (hi - s.cur.0))
            };
            let at = |x: usize| x.saturating_add_signed(shift);
            out.push(Seg { cur: (at(lo), at(hi)), orig, masked: s.masked });
        }
    };
    let mut shift: isize = 0;
    let mut pos = 0;
    for (from, to, with, own) in edits {
        let was = &t[*from..*to];
        if was == with {
            continue;
        }
        // The bytes the pass kept before and after its own mask that are as they were stay out of the change, and its mask
        // never does. The mask's place is the one the pass wrote it at: read from the text, a mask that was there already
        // looked the same, whether an earlier pass wrote it or the words held the bullets (`curl •••• -u user:demo` masked
        // from its first bullets on, CodeRabbit on #1092).
        let p = common_prefix(was, with).min(*own);
        let q = common_suffix(&was[p..], &with[p..]).min(with.len().saturating_sub(own + mask.len()));
        let (a, b, n) = (from + p, to - q, with.len() - p - q);
        copy(&mut out, pos, a, shift);
        let at = a.saturating_add_signed(shift);
        out.push(Seg { cur: (at, at + n), orig: (orig_at(a, true), orig_at(b, false)), masked: true });
        shift += n as isize - (b - a) as isize;
        pos = b;
    }
    copy(&mut out, pos, t.len(), shift);
    out
}

/// The byte ranges of `t` that [`mask_secrets`] replaces, in order: replacing each with the mask gives [`mask_secrets`]'
/// text exactly (the test below holds it on the shared table and on generated texts). The terminal's stream masker
/// (`term_daemon/mask_stream.rs`, item 205b) reads them, so it masks what every other surface masks, writing each as
/// cells rather than as the mask.
pub fn mask_spans(t: &str) -> Vec<std::ops::Range<usize>> {
    masked(t, true).1
}

/// Each pattern [`mask_secrets`]' passes run, as the regex crate reads it, and whether it is a private key block's: a running turn's
/// settle counts the line ends one match of each can hold (`agent_chat/stream.rs` `SETTLE_LINES`, crpm9a).
#[cfg(test)]
pub(crate) fn pass_sources() -> Vec<(String, bool)> {
    let s = secrets();
    let named = |rx: &Pattern| (rx.rx.as_str().to_string(), false);
    s.whole
        .iter()
        .map(|(rx, kind)| (rx.rx.as_str().to_string(), kind == "block"))
        .chain(s.split.iter().map(|(rx, _)| named(rx)))
        .chain([&s.tokens].into_iter().chain(&s.kept).chain([&s.assigned]).map(named))
        .collect()
}

/// A pattern of secrets.json as the package compiles it: `{names}` and `{prefixes}` filled in, its flags (`i`, `m`), and
/// its source read as JavaScript reads it ([`js`]).
fn pattern(p: &str, flags: &str, names: &str, prefixes: &str) -> Pattern {
    let p = p.replace("{names}", names).replace("{prefixes}", prefixes);
    let (fold, lines) = (flags.contains('i'), flags.contains('m'));
    let build = |p: &str| RegexBuilder::new(p).multi_line(lines).crlf(lines).build().expect("secrets.json pattern");
    let read = js(&p, fold, lines);
    Pattern { rx: build(&read.source), lines, starts: read.starts, wide: read.wide }
}

/// A pattern of secrets.json that is only tested or searched, never used to replace: one with no `m` flag and no count or
/// `?` on what a character outside the BMP can match, where Rust's one character and JavaScript's two units would differ.
fn regex(p: &str, flags: &str, names: &str, prefixes: &str) -> Regex {
    // Built as every other pattern is ([`pattern`]), so a pattern only tested reads its flags the same way.
    let read = js(&p.replace("{names}", names).replace("{prefixes}", prefixes), flags.contains('i'), false);
    assert!(!flags.contains('m') && !read.counted, "secrets.json: a pattern only tested needs no line or count handling");
    pattern(p, flags, names, prefixes).rx
}

/// A pattern's source as [`js`] reads it, and what it found in it.
struct Read {
    /// the source as Rust's regex is to read it
    source: String,
    /// whether something in it can match a character outside the BMP ([`Pattern::wide`])
    wide: bool,
    /// whether a count of two or more, a bounded count or a `?` stands on such a thing
    counted: bool,
    /// whether a `^` stands in it with `lines` ([`Pattern::starts`])
    starts: bool,
}

/// `p` rewritten so Rust's regex matches what JavaScript's RegExp matches with the same source and no `u` flag (item 205):
/// `\s`, `\S`, `\d`, `\D`, `\w` and `\W` as JavaScript's own sets; `\b` and `\B` as ASCII word boundaries, so a token right
/// after Thai text, which JavaScript sees as no word, is masked by both; `.` as anything but a line terminator; with `lines`
/// (the `m` flag), `$` as either of Rust's line ends, LF and CRLF, so it stands before every `\r` and `\n`; with `fold`
/// (the `i` flag) each ASCII letter as its two cases and nothing more, where Rust's own folding also lets `k` match the
/// Kelvin sign and `s` the long s; and a `{` that starts no count, or a `}` or `]` outside a class, as itself. What can
/// match a character outside the BMP is noted ([`Read::wide`]), and such a pattern is matched on a text's UTF-16 view
/// ([`Pattern::wide`]), so its counts and `?` need no rewriting. A form the package's patterns do not use and this does
/// not read (a back reference, a group other than `(` and `(?:`, such a character itself) panics, so a new pattern fails
/// the tests rather than matching otherwise than the package. So does a set or a
/// character that can match U+2028 or U+2029 in a pattern with `lines` (the `m` flag): [`Pattern::replace_all`] matches
/// such a pattern a line at a time, so it would miss a match JavaScript makes across one; and so does one with `lines` and a
/// `^` that can match `\n`, which is matched a line at a time where a line ends in `\r\n`.
fn js(p: &str, fold: bool, lines: bool) -> Read {
    let c: Vec<char> = p.chars().collect();
    let mut out = String::new();
    // whether anything can match a character outside the BMP, and whether a count or a `?` stands on such a thing
    let (mut any_wide, mut counted) = (false, false);
    // whether the pattern has a `^`, and whether anything in it can match `\n` (both read only with `lines`)
    let (mut starts, mut newline) = (false, false);
    // whether the last atom, or the group just closed, can match a character outside the BMP, and whether it was a group
    let (mut wide, mut group) = (false, false);
    // whether a quantifier was the last thing read, so a `?` after it makes it lazy and is no quantifier of its own
    let mut quantified = false;
    // for each open group, whether anything in it so far can
    let mut open: Vec<bool> = Vec::new();
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        i += 1;
        if ch == '?' && quantified {
            out.push('?');
            quantified = false;
            continue;
        }
        quantified = matches!(ch, '*' | '+' | '?' | '{');
        let (atom, w) = match ch {
            '\\' => {
                let e = *c.get(i).expect("secrets.json: a pattern ends in a backslash");
                i += 1;
                match e {
                    's' => (format!("[{JS_SPACE}]"), false),
                    'S' => (format!("[^{JS_SPACE}]"), true),
                    'd' => ("[0-9]".into(), false),
                    'D' => ("[^0-9]".into(), true),
                    'w' => ("[A-Za-z0-9_]".into(), false),
                    'W' => ("[^A-Za-z0-9_]".into(), true),
                    'b' => (r"(?-u:\b)".into(), false),
                    'B' => (r"(?-u:\B)".into(), false),
                    '1'..='9' => panic!("secrets.json: a back reference, which Rust's regex has no form of"),
                    'u' | 'x' => {
                        let n = if e == 'u' { 4 } else { 2 };
                        let hex: String = c.get(i..i + n).expect("secrets.json: a short hex escape").iter().collect();
                        i += n;
                        (format!(r"\x{{{hex}}}"), false)
                    }
                    'n' | 'r' | 't' | 'v' | 'f' => (format!("\\{e}"), false),
                    e if e.is_ascii_alphanumeric() => panic!("secrets.json: an escape this does not read: \\{e}"),
                    e => (regex::escape(&e.to_string()), false),
                }
            }
            '[' => {
                let (class, end, w) = js_class(&c, i, fold);
                i = end;
                (class, w)
            }
            '.' => (JS_DOT.to_string(), true),
            '(' => {
                if c.get(i) == Some(&'?') {
                    assert!(c.get(i + 1) == Some(&':'), "secrets.json: a group other than ( and (?:");
                    i += 2;
                    out += "(?:";
                } else {
                    out.push('(');
                }
                open.push(false);
                continue;
            }
            ')' => {
                let inner = open.pop().expect("secrets.json: a ) with no (");
                if let Some(outer) = open.last_mut() {
                    *outer |= inner;
                }
                out.push(')');
                (wide, group) = (inner, true);
                continue;
            }
            '{' => match count(&c, i) {
                Some((end, min, max)) => {
                    let text: String = c[i - 1..end].iter().collect();
                    i = end;
                    counted |= wide && (min >= 2 || max.is_some());
                    out += &text;
                    continue;
                }
                None => {
                    quantified = false;
                    (regex::escape("{"), false)
                }
            },
            '?' => {
                // JavaScript's `?` on one character's worth takes one UTF-16 unit, half of a character outside the BMP,
                // which the UTF-16 view ([`Pattern::wide`]) reads as JavaScript does.
                counted |= wide && !group;
                out.push('?');
                continue;
            }
            '$' if lines => {
                // Rust's CRLF mode, the builder's, refuses the place between a `\r` and its `\n`, which JavaScript's `$`
                // takes, so `blocks`' unended block kept its last line's `\r` out of the mask (item 205). Its LF mode takes
                // that place and none before a `\r`, so the two together are JavaScript's `$`.
                out += r"(?:$|(?-R:$))";
                continue;
            }
            '^' => {
                starts |= lines;
                out.push('^');
                continue;
            }
            '*' | '+' | '|' | '$' => {
                out.push(ch);
                continue;
            }
            '}' | ']' => (regex::escape(&ch.to_string()), false),
            ch if fold && ch.is_ascii_alphabetic() => (format!("[{}{}]", ch.to_ascii_lowercase(), ch.to_ascii_uppercase()), false),
            ch => {
                // JavaScript reads such a character in a pattern as its two UTF-16 units, so a quantifier after it would
                // repeat its second half alone.
                assert!(u32::from(ch) <= 0xFFFF, "secrets.json: a character outside the BMP in a pattern");
                (regex::escape(&ch.to_string()), false)
            }
        };
        if lines && matches!(ch, '\\' | '[' | '.' | '\n' | '\u{2028}' | '\u{2029}') {
            let one = Regex::new(&format!(r"\A(?:{atom})\z")).expect("an atom");
            assert!(
                !one.is_match("\u{2028}") && !one.is_match("\u{2029}"),
                "secrets.json: a pattern with the m flag can match U+2028 or U+2029, which mask.rs matches a line at a time"
            );
            newline |= one.is_match("\n");
        }
        out += &atom;
        any_wide |= w;
        (wide, group) = (w, false);
        if let Some(g) = open.last_mut() {
            *g |= w;
        }
    }
    assert!(open.is_empty(), "secrets.json: a ( with no )");
    assert!(
        !(starts && newline),
        "secrets.json: a pattern with the m flag and a ^ can match a line feed, which mask.rs matches a line at a time where lines end in CRLF"
    );
    Read { source: out, wide: any_wide, counted, starts }
}

/// A count at `c[i..]`, just after its `{`: `{n}`, `{n,}` or `{n,m}`, as where it ends (after its `}`), its least and its
/// most. JavaScript reads any other `{` as itself.
fn count(c: &[char], i: usize) -> Option<(usize, u32, Option<u32>)> {
    let close = i + c[i..].iter().position(|&x| x == '}')?;
    let body: String = c[i..close].iter().collect();
    let (min, max) = match body.split_once(',') {
        None => (body.parse().ok()?, Some(body.parse().ok()?)),
        Some((a, "")) => (a.parse().ok()?, None),
        Some((a, b)) => (a.parse().ok()?, Some(b.parse().ok()?)),
    };
    Some((close + 1, min, max))
}

/// A class at `c[i..]`, just after its `[`, rewritten as [`js`] says: where it ends (after its `]`), and whether it can
/// match a character outside the BMP (a negated class can, and so can one holding `\S`, `\D` or `\W`). Every member that is
/// not a letter or a digit is written as its code point, so nothing JavaScript reads as itself is read by Rust as part of
/// a nested class or a set operation (`[`, `&&`, `--`, `~~`).
fn js_class(c: &[char], mut i: usize, fold: bool) -> (String, usize, bool) {
    let negated = c.get(i) == Some(&'^');
    if negated {
        i += 1;
    }
    assert!(c.get(i) != Some(&']'), "secrets.json: a class JavaScript and Rust read differently ([] or [^])");
    let mut body = String::new();
    let mut wide = negated;
    // One member: a character (as its code point), or a set an escape names (as Rust class text).
    let member = |i: &mut usize| -> Result<u32, (String, bool)> {
        let ch = c[*i];
        *i += 1;
        if ch != '\\' {
            return Ok(u32::from(ch));
        }
        let e = *c.get(*i).expect("secrets.json: a class ends in a backslash");
        *i += 1;
        match e {
            's' => Err((JS_SPACE.to_string(), false)),
            'S' => Err((format!("[^{JS_SPACE}]"), true)),
            'd' => Err(("0-9".into(), false)),
            'D' => Err(("[^0-9]".into(), true)),
            'w' => Err(("A-Za-z0-9_".into(), false)),
            'W' => Err(("[^A-Za-z0-9_]".into(), true)),
            'b' => Ok(8),
            'n' => Ok(10),
            'r' => Ok(13),
            't' => Ok(9),
            'v' => Ok(11),
            'f' => Ok(12),
            'u' | 'x' => {
                let n = if e == 'u' { 4 } else { 2 };
                let hex: String = c.get(*i..*i + n).expect("secrets.json: a short hex escape").iter().collect();
                *i += n;
                Ok(u32::from_str_radix(&hex, 16).expect("secrets.json: a hex escape"))
            }
            e if e.is_ascii_alphanumeric() => panic!("secrets.json: an escape this does not read in a class: \\{e}"),
            e => Ok(u32::from(e)),
        }
    };
    let put = |body: &mut String, from: u32, to: u32| {
        let one = |x: u32| match char::from_u32(x) {
            Some(ch) if ch.is_ascii_alphanumeric() => ch.to_string(),
            _ => format!(r"\x{{{x:X}}}"),
        };
        *body += &if from == to { one(from) } else { format!("{}-{}", one(from), one(to)) };
        if fold {
            for (a, z, shift) in [(u32::from(b'a'), u32::from(b'z'), -32i64), (u32::from(b'A'), u32::from(b'Z'), 32)] {
                let (lo, hi) = (from.max(a), to.min(z));
                if lo <= hi {
                    let other = |x: u32| u32::try_from(i64::from(x) + shift).expect("a letter's other case");
                    *body += &format!("{}-{}", one(other(lo)), one(other(hi)));
                }
            }
        }
    };
    loop {
        match c.get(i) {
            None => panic!("secrets.json: a class with no ]"),
            Some(']') => {
                i += 1;
                break;
            }
            Some(_) => {}
        }
        match member(&mut i) {
            Err((set, w)) => {
                body += &set;
                wide |= w;
            }
            Ok(from) => {
                // A range: a `-` between two members, the second not the class's end.
                if c.get(i) == Some(&'-') && c.get(i + 1).is_some_and(|&n| n != ']') {
                    i += 1;
                    let to = member(&mut i).expect("secrets.json: a range that ends in a set");
                    assert!(from <= to, "secrets.json: a range out of order");
                    put(&mut body, from, to);
                    wide |= to > 0xFFFF;
                } else {
                    put(&mut body, from, from);
                    wide |= from > 0xFFFF;
                }
            }
        }
    }
    (format!("[{}{body}]", if negated { "^" } else { "" }), i, wide)
}

/// Whether `line` opens a private key block (secrets.json `blockBegin`) that it does not also close (`blockEnd`): a BEGIN marker
/// after its last END marker ([`key_block_begin`]), so the lines after it are its body. The terminal's stream masker masks such a
/// body a line at a time as it streams (item 205b), as do its alternate screen and the file preview.
pub fn opens_key_block(line: &str) -> bool {
    key_block_begin(line).is_some()
}

/// Where in `line` the BEGIN marker of the private key block it opens is, when it opens one ([`opens_key_block`]): the first
/// BEGIN marker after the line's last END marker. A line may hold whole blocks, their line ends escaped as in a JSON value, and
/// then begin another, whose body follows on the next lines; reading only its first BEGIN marker, which the END after it
/// refused, left that block's body to show as it streamed (crpm9a). A running turn's words are never settled between a block's
/// marker and its END marker (`agent_chat/stream.rs`), as the shared `whole` pattern masks everything between the two, however
/// far apart.
pub fn key_block_begin(line: &str) -> Option<std::ops::Range<usize>> {
    let s = secrets();
    let from = s.block_end.find_iter(line).last().map_or(0, |m| m.end());
    // `find_at` reads from there with the whole line around it, so a pattern that looks behind still sees what came before
    s.block_begin.find_at(line, from).map(|m| m.range())
}

/// Where in `text` the first END marker of a private key block is (secrets.json `blockEnd`), so a running turn's words know
/// where the block a BEGIN marker opened ends ([`key_block_begin`]).
pub fn key_block_end(text: &str) -> Option<std::ops::Range<usize>> {
    secrets().block_end.find(text).map(|m| m.range())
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
        let only = |k: &str| regex(&get(k), "", &names, &prefixes);
        let entries = |k: &str| v[k].as_array().expect("secrets.json list").clone();
        let compiled = |e: &Value| pattern(e[0].as_str().expect("pattern"), e[1].as_str().expect("flags"), &names, &prefixes);
        let split = entries("split").iter()
            .map(|e| (pattern(e[0].as_str().expect("split pattern"), "", &names, &prefixes), e[1].as_u64().expect("split length") as usize))
            .collect();
        Secrets {
            whole: entries("whole").iter().map(|e| (compiled(e), e.get(2).and_then(Value::as_str).unwrap_or("").to_string())).collect(),
            #[cfg(test)]
            blocks: entries("blocks")
                .iter()
                .map(|e| (pattern(e[0].as_str().expect("block pattern"), e.get(2).and_then(Value::as_str).unwrap_or(""), &names, &prefixes), e.get(1).and_then(Value::as_str) == Some("unended")))
                .collect(),
            #[cfg(test)]
            block_break: only("blockBreak"),
            block_begin: only("blockBegin"),
            block_end: only("blockEnd"),
            split,
            tokens: one("tokens"),
            #[cfg(test)]
            word: one("word"),
            kept: entries("kept").iter().map(compiled).collect(),
            assigned: pattern(&get("assigned"), "i", &names, &prefixes),
            mask: get("mask"),
            edge: only("edge"),
            needs: only("needs"),
            exact: only("exact"),
            wordlike: only("wordlike"),
            named: only("named"),
            run: only("run"),
            prefix: regex(&format!("^{prefixes}"), "", &names, &prefixes),
            #[cfg(test)]
            shell: only("shell"),
            reference: only("ref"),
            plain: regex(&get("plain"), "i", &names, &prefixes),
            #[cfg(test)]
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

/// Whether the match at `t[from..to]` stands alone: no letter, digit, `_` or `-` glued to either side, so a token inside a
/// longer name (`build-sk-…`) is the name's and stays (packages/mask-secrets `alone`).
fn alone(s: &Secrets, t: &str, (from, to): (usize, usize)) -> bool {
    let touches = |c: Option<char>| c.is_some_and(|c| s.edge.is_match(c.encode_utf8(&mut [0; 4])));
    !touches(t[..from].chars().next_back()) && !touches(t[to..].chars().next())
}

/// Where a match found by [`Pattern::replace_all`] is in the whole text, given where its stretch starts there.
fn placed(c: &Caps, base: usize) -> (usize, usize) {
    let (from, to) = c.span();
    (base + from, base + to)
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
#[cfg(test)]
fn stops(s: &Secrets, c: char) -> bool {
    let b = &mut [0; 4];
    let c = c.encode_utf8(b);
    s.shell.is_match(c) || s.hidden.is_match(c)
}

/// How much of a value may be masked in a command: up to the first character it stops at.
#[cfg(test)]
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

/// Whether the match at `t[from..to]` is part of a path: it holds a `/` or touches one (packages/mask-secrets `inPath`). In
/// a command such a word names a program or a file, so it is shown (item 121).
fn in_path(t: &str, (from, to): (usize, usize)) -> bool {
    t[from..to].contains('/') || t[..from].ends_with('/') || t[to..].starts_with('/')
}

/// `t`'s `whole` matches masked; in a command (`command`), not a key block, which [`mask_blocks`] masked first, nor a word
/// that is part of a path.
fn mask_whole(s: &Secrets, tr: &mut Track, command: bool) {
    for (rx, kind) in &s.whole {
        if command && kind == "block" {
            continue;
        }
        tr.pass(rx, |c, base, t| {
            let at = placed(c, base);
            if kind == "word" && (!alone(s, t, at) || (command && in_path(t, at))) { None } else { Some((String::new(), String::new())) }
        });
    }
}

/// A command read as the shell reads it (packages/mask-secrets `lex`, step for step): its words as byte ranges, and for each byte
/// whether a key block there is data that is only written out, so it may be masked.
#[cfg(test)]
struct Reading {
    words: Vec<(usize, usize)>,
    data: Vec<bool>,
}

/// The terminator a heredoc's word names, and whether it was quoted (packages/mask-secrets `heredocWord`): a plain word, a word in
/// one pair of single or double quotes, or a word after one backslash, each with the carriage return a line ending in
/// `\r\n` leaves on it, which the shell keeps in the word and finds again on the terminator's line (item 205a). Any other
/// form is not read.
#[cfg(test)]
fn heredoc_word(w: &str) -> Option<(String, bool)> {
    static PLAIN: OnceLock<Regex> = OnceLock::new();
    static QUOTED: OnceLock<Regex> = OnceLock::new();
    if PLAIN.get_or_init(|| Regex::new(r"^[A-Za-z0-9_.-]+\r?$").expect("plain heredoc word")).is_match(w) {
        return Some((w.to_string(), false));
    }
    let m = QUOTED.get_or_init(|| Regex::new(r#"^(?:'([^']*)'|"([^"\\$`]*)"|\\([A-Za-z0-9_.-]+))(\r?)$"#).expect("quoted heredoc word")).captures(w)?;
    let word = m.get(1).or_else(|| m.get(2)).or_else(|| m.get(3)).map_or("", |x| x.as_str());
    Some((format!("{word}{}", &m[4]), true))
}

/// A quote being read: `'…'`, `"…"` or `$'…'`.
#[derive(Clone, Copy, PartialEq)]
#[cfg(test)]
enum Quote {
    Single,
    Double,
    Dollar,
}

/// The reader's state (packages/mask-secrets `lex`): byte offsets throughout.
#[cfg(test)]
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

#[cfg(test)]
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
            // Past the terminator's line feed, or at the end when the terminator is the text's last line. The package goes
            // one past the end there, where JavaScript's slices are empty and Rust's panic, so a second heredoc on the
            // line read past the text (CodeRabbit on #197); from the end, its body and region are as empty as the package's.
            at = (t_end + 1).min(n);
        }
        at.min(n)
    }
}

/// A command read as the shell reads it (packages/mask-secrets `lex`, which says how).
#[cfg(test)]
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
#[cfg(test)]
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
#[cfg(test)]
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
#[cfg(test)]
fn shaped(before: &str, after: &str, free: &dyn Fn(&Reading, usize) -> bool) -> bool {
    let s = secrets();
    let a = lex(before);
    let b = lex(after);
    a.words.len() == b.words.len() && a.words.iter().zip(&b.words).all(|(&(f, t), &(g, u))| aligned(&before[f..t], f, &after[g..u], &s.mask, &|k| free(&a, k)))
}

/// The structural check of what an approval shows (packages/mask-secrets `sameShape`): `after` splits into exactly `before`'s
/// shell words, each the same or with only a key's part masked, a run that holds no character the command form stops at.
#[cfg(test)]
fn same_shape(before: &str, after: &str) -> bool {
    let s = secrets();
    shaped(before, after, &|_, k| before[k..].chars().next().is_some_and(|c| !stops(s, c)))
}

/// A command's private key blocks whose body holds only key lines, where the whole block is data a writer only writes out
/// ([`lex`]): the BEGIN and END lines stay, the body is one mask line (packages/mask-secrets `maskBlocks`). A block with no END
/// of its own is masked only when none comes before the next BEGIN.
#[cfg(test)]
fn mask_blocks(s: &Secrets, mut t: String) -> String {
    if !t.contains("PRIVATE KEY") {
        return t;
    }
    for (rx, open) in &s.blocks {
        let data = lex(&t).data;
        t = rx.replace_all(&t, |c, base| {
            let (from, to) = placed(c, base);
            if *open {
                let rest = &t[to..];
                let scope = s.block_begin.find(rest).map_or(rest, |b| &rest[..b.start()]);
                if s.block_end.is_match(scope) {
                    return c[0].to_string();
                }
            }
            if !data[from..to].iter().all(|&d| d) {
                return c[0].to_string();
            }
            // the body's own line break, `\n` or `\r\n` (or either written out), so the block keeps its shape (item 205a)
            let sep = s.block_break.find(&c[2]).map_or("\n", |m| m.as_str());
            format!("{}{}{}{}", &c[1], sep, s.mask, &c[3])
        });
    }
    t
}

/// `t`'s token matches of `rx` masked, when they stand alone and have a key's shape; in a command (`command`), not one that
/// is part of a path.
fn mask_tokens(s: &Secrets, rx: &Pattern, tr: &mut Track, command: bool) {
    tr.pass(rx, |c, base, t| {
        let at = placed(c, base);
        if alone(s, t, at) && !(command && in_path(t, at)) && key_shaped(s, &c[0]) { Some((String::new(), String::new())) } else { None }
    });
}

/// A `split` match: the prefix and the body's pieces up to exactly `n` token characters become the mask (the pieces
/// after stay); left as it is (`None`) when the pieces do not make exactly `n` at the end of one.
fn split_token(c: &Caps, n: usize) -> Put {
    let body = &c[1];
    let mut k = 0;
    for (i, ch) in body.char_indices() {
        if ch.is_whitespace() {
            continue;
        }
        k += 1;
        if k == n {
            let rest = &body[i + ch.len_utf8()..];
            return if rest.is_empty() || rest.starts_with(char::is_whitespace) { Some((String::new(), rest.to_string())) } else { None };
        }
    }
    None
}

/// `t` with every token-like string replaced by `••••` (packages/mask-secrets `maskSecrets`, step for step). A secret with a name
/// keeps its name and what frames it (`token=••••`, `"password": "••••"`, `Authorization: Bearer ••••`). For text that never
/// runs: what an approval shows goes through [`mask_command`].
pub fn mask_secrets(t: &str) -> String {
    masked(t, false).0
}

/// [`mask_secrets`]' text and, with `follow`, [`mask_spans`]' ranges, from the one run of the passes, so the two cannot
/// drift.
fn masked(t: &str, follow: bool) -> (String, Vec<std::ops::Range<usize>>) {
    // Each pass below changes the text only where its pattern matches, so when no pattern matches the text as it is, no
    // pass changes it and every later pass reads it unchanged too: the result is the text itself with no spans, exactly.
    // The terminal masks every line a program writes through here (item 205b), and a line no pattern touches is nearly
    // every line; the passes cost a copy of the text and of its spans each even when they find nothing, which made
    // `yes` take seven seconds per 2 MiB in a debug build and the credit test miss its deadline on CI (item 205e).
    let s = secrets();
    let passes = s.whole.iter().map(|(rx, _)| rx).chain(s.split.iter().map(|(rx, _)| rx)).chain([&s.tokens]).chain(&s.kept).chain([&s.assigned]);
    if !passes.into_iter().any(|rx| rx.finds(t)) {
        return (t.to_string(), Vec::new());
    }
    masked_passes(t, follow)
}

/// [`masked`] without its shortcut: every pass, always.
fn masked_passes(t: &str, follow: bool) -> (String, Vec<std::ops::Range<usize>>) {
    let s = secrets();
    let mut tr = Track::new(t, follow);
    mask_whole(s, &mut tr, false);
    for (rx, n) in &s.split {
        tr.pass(rx, |c, _, _| split_token(c, *n));
    }
    mask_tokens(s, &s.tokens, &mut tr, false);
    for rx in &s.kept {
        tr.pass(rx, |c, _, _| if a_key(s, &c[2]) { Some((c[1].to_string(), c[3].to_string())) } else { None });
    }
    tr.pass(&s.assigned, |c, _, _| if a_key(s, &c[0][c[1].len() + 1..]) { Some((format!("{}=", &c[1]), String::new())) } else { None });
    let spans = tr.segs.unwrap_or_default().into_iter().filter(|g| g.masked).map(|g| g.orig.0..g.orig.1).collect();
    (tr.t, spans)
}

/// One line of a command, masked as [`mask_command`] says. A value that already holds the mask (a key block's) is left as it is.
#[cfg(test)]
fn command_line(s: &Secrets, line: &str) -> String {
    let mut tr = Track::new(line, false);
    mask_whole(s, &mut tr, true);
    mask_tokens(s, &s.word, &mut tr, true);
    let mut t = tr.t;
    for rx in &s.kept {
        t = rx.replace_all(&t, |c, _| {
            let v = &c[2];
            match if a_key(s, v) && !v.contains(s.mask.as_str()) { up_to(s, v) } else { 0 } {
                0 => c[0].to_string(),
                n => format!("{}{}{}{}", &c[1], s.mask, &v[n..], &c[3]),
            }
        });
    }
    s.assigned.replace_all(&t, |c, _| {
        let v = &c[0][c[1].len() + 1..];
        match if a_key(s, v) && !v.contains(s.mask.as_str()) { up_to(s, v) } else { 0 } {
            0 => c[0].to_string(),
            n => format!("{}={}{}", &c[1], s.mask, &v[n..]),
        }
    })
}

/// What an approval shows of a command (packages/mask-secrets `ShownCommand`).
#[cfg(test)]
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
#[cfg(test)]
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
#[cfg(test)]
pub fn mask_command(t: &str) -> String {
    show_command(t).text
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The differential check against the package (item 205). `MASK_DIFF_DIR` names a folder holding `corpus.json`, a list
    /// of texts; this writes `rust.json` beside it, each text's [`mask_secrets`] and [`show_command`]'s text and two notes,
    /// in the order the package's outputs are written, so the two can be compared text for text. Ignored by default, and
    /// a no-op without the variable.
    #[test]
    #[ignore]
    fn differential_with_the_package() {
        let Ok(dir) = std::env::var("MASK_DIFF_DIR") else { return };
        let dir = std::path::Path::new(&dir);
        let corpus: Vec<String> = serde_json::from_str(&std::fs::read_to_string(dir.join("corpus.json")).unwrap()).unwrap();
        let out: Vec<Value> = corpus
            .iter()
            .map(|t| {
                let c = show_command(t);
                serde_json::json!([mask_secrets(t), c.text, c.unmasked, c.hidden])
            })
            .collect();
        std::fs::write(dir.join("rust.json"), serde_json::to_string(&out).unwrap()).unwrap();
    }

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

    /// `t` with each of `spans` replaced by the mask: what [`mask_spans`] says [`mask_secrets`] does.
    fn spliced(t: &str, spans: &[std::ops::Range<usize>]) -> String {
        let edits: Vec<Edit> = spans.iter().map(|r| (r.start, r.end, mask_mark().to_string(), 0)).collect();
        splice(t, &edits)
    }

    /// [`mask_spans`] is [`mask_secrets`] exactly (item 205b): replacing each span with the mask gives the masked text, on
    /// every text of the shared table and on generated texts of every family, frame and block with the characters
    /// JavaScript and Rust read differently around them. The spans are in order and never overlap, so the terminal can
    /// write each as cells.
    #[test]
    fn mask_spans_are_mask_secrets_exactly() {
        let v: Value = serde_json::from_str(include_str!("../../../../packages/mask-secrets/test/secrets.cases.json")).unwrap();
        let mut texts: Vec<String> = ["cases", "command", "reveal"]
            .iter()
            .flat_map(|k| v[k].as_array().unwrap().iter().map(|c| c[0].as_str().unwrap().to_string()))
            .collect();
        let mut g = Gen(205);
        let x = |n: usize| "X".repeat(n);
        for _ in 0..400 {
            let (body, before, after) = (g.body(), g.context(), g.context());
            let key = match g.below(8) {
                0 => format!("ghp_{}", &body[..36]),
                1 => format!("ghp_{}\n{}", &body[..12], &body[12..36]),
                2 => format!("eyJ{body}.eyJ{body}.{body}"),
                3 => format!("token={body}"),
                4 => format!("\"password\": \"{body}\""),
                5 => format!("-----{} RSA PRIVATE KEY-----\r\n{body}\r\n-----END RSA PRIVATE KEY-----", "BEGIN"),
                6 => format!("AKIA{} sk-ant-{body}", x(16)),
                _ => format!("Authorization: Bearer {body}"),
            };
            texts.push(format!("{before}{key}{after}"));
            texts.push(format!("{before}{key} {key}\n{after}"));
        }
        // Texts the shortcut answers alone: nothing in them for any pattern, with the line ends and characters its cutting
        // and its UTF-16 view read differently.
        for plain in ["x\r\n", "", "\r\n\r\n", "Compiling serde_json v1.0.128\r\n", "a\u{2028}b\u{2029}c", "emoji \u{1F600} here\r\n"] {
            texts.push(plain.to_string());
        }
        for t in &texts {
            let spans = mask_spans(t);
            assert!(spans.windows(2).all(|w| w[0].end <= w[1].start), "{t:?}");
            assert_eq!(spliced(t, &spans), mask_secrets(t), "{t:?}");
            // the shortcut is exact: the same text and spans as every pass (item 205e)
            assert_eq!(masked(t, true), masked_passes(t, true), "{t:?}");
            assert_eq!(masked(t, false), masked_passes(t, false), "{t:?}");
        }
    }

    /// The shortcut is taken only when no pattern finds anything (item 205e): a line with no key is answered by it, and
    /// a key on any family's pattern still goes through the passes and is masked.
    #[test]
    fn a_text_no_pattern_finds_skips_the_passes_and_a_key_never_does() {
        let s = secrets();
        let all: Vec<&Pattern> = s.whole.iter().map(|(rx, _)| rx).chain(s.split.iter().map(|(rx, _)| rx)).chain([&s.tokens]).chain(&s.kept).chain([&s.assigned]).collect();
        for plain in ["x\r\n", "Compiling serde_json v1.0.128 (registry+https://github.com/rust-lang/crates.io-index)\r\n"] {
            assert!(!all.iter().any(|rx| rx.finds(plain)), "{plain:?}");
        }
        let x = |n: usize| "X".repeat(n);
        for key in [format!("ghp_{}\r\n", x(36)), "token=abc123def\r\n".to_string(), "PASSWORD=hunter2 make\r\n".to_string()] {
            assert!(all.iter().any(|rx| rx.finds(&key)), "{key:?}");
            assert!(!mask_spans(&key).is_empty(), "{key:?}");
        }
    }

    /// A pass that frames a value between two masks keeps the framing out of both spans (CodeRabbit on #584): the curl
    /// pass copies the mask `--password` wrote and writes its own after `-u user:`, and the text between them is no key.
    #[test]
    fn a_span_never_covers_the_framing_between_two_masks() {
        let t = "curl --password alpha -u user:beta";
        let spans = mask_spans(t);
        assert_eq!(spliced(t, &spans), mask_secrets(t));
        assert_eq!(spans.iter().map(|s| &t[s.clone()]).collect::<Vec<_>>(), ["alpha", "beta"]);
    }

    /// Bullets the words held before a masked value are no mask a pass wrote (CodeRabbit on #1092): the curl pass keeps
    /// `curl •••• -u user:` and masks only `demo`. Read from the text, the first bullets looked like its mask, and the span ran
    /// from them to the end, so splicing it gave `curl ••••`. The package's test of the same texts holds its twin to it.
    #[test]
    fn bullets_the_words_held_stay_out_of_a_span() {
        let m = mask_mark();
        for (idx, (t, secret)) in [
            (format!("curl {m} -u user:demo"), "demo".to_string()),
            (format!("curl {m} -u user:demo {m}"), "demo".to_string()),
            (format!("curl {m}{m} -u user:{m}demo"), format!("{m}demo")),
        ]
        .into_iter()
        .enumerate()
        {
            let masked = mask_secrets(&t);
            let expected = t.replacen(&secret, m, 1);
            assert!(masked == expected, "case {idx}: masked text mismatch");
            let spans = mask_spans(&t);
            assert!(spliced(&t, &spans) == masked, "case {idx}: spliced spans mismatch");
            let captured: Vec<&str> = spans.iter().map(|s| &t[s.clone()]).collect();
            assert!(captured == [secret.as_str()], "case {idx}: captured spans mismatch");
        }
    }

    /// Where a private key block's markers are (crpm9a), the cases the package's `keyBlockBegin` and `keyBlockEnd` run, so the
    /// shell and the desktop's stand-in core find the same blocks in a running turn's words.
    #[test]
    fn a_key_blocks_markers_are_found_as_the_package_finds_them() {
        let begin_owned = format!("-----{} RSA PRIVATE KEY-----", "BEGIN");
        let begin = begin_owned.as_str();
        assert_eq!(key_block_begin(begin), Some(0..begin.len()));
        assert_eq!(key_block_begin(&format!("The key: {begin}\n")), Some(9..9 + begin.len()));
        assert_eq!(key_block_begin(&format!("{begin} MIIEvQ -----END RSA PRIVATE KEY-----")), None);
        assert_eq!(key_block_begin("-----BEGIN PUBLIC KEY-----"), None);
        assert_eq!(key_block_begin("a private key begins with BEGIN"), None);
        // A line may hold a whole block, its line ends escaped as in a JSON value, and then begin another, whose body follows on
        // the next lines: the line opens that one. Only the first BEGIN marker was read before, and the END after it refused it.
        let whole = format!("{begin}\\nMIIEvQ\\n-----END RSA PRIVATE KEY-----");
        let at = whole.len() + 1;
        assert_eq!(key_block_begin(&format!("{whole} {begin}\n")), Some(at..at + begin.len()));
        assert!(opens_key_block(&format!("{{\"key\": \"{whole}\"}} {begin}")));
        assert_eq!(key_block_begin(&format!("-----END RSA PRIVATE KEY----- {begin}")), Some(30..30 + begin.len()));
        assert_eq!(key_block_begin(&format!("{whole} {whole}")), None);
        assert_eq!(key_block_begin(&format!("{begin} {begin} -----END RSA PRIVATE KEY-----")), None);
        let end = "-----END PRIVATE KEY-----";
        assert_eq!(key_block_end(&format!("MIIEvQ\n{end}\nafter\n{end}")), Some(7..7 + end.len()));
        assert_eq!(key_block_end("MIIEvQ\n-----END PUBLIC KEY-----"), None);
    }

    /// The package's own cases that are not in the shared table (packages/mask-secrets/test/secrets.test.ts), so the core
    /// runs every case the package runs (item 205). Keys are built here, so no scanner reads the source as holding one.
    #[test]
    fn the_package_s_own_cases() {
        let x = |n: usize| "X".repeat(n);
        let whole = [("ghp_", 36), ("gho_", 36), ("ghu_", 36), ("ghs_", 36), ("ghr_", 36), ("github_pat_", 40), ("glpat-", 20), ("sk-ant-", 30), ("xoxb-", 20), ("xoxp-", 20), ("AKIA", 16)];
        for (prefix, n) in whole {
            assert!(mask_secrets(&format!("before {prefix}{} after", x(n))) == "before •••• after", "{prefix}");
        }
        assert_eq!(mask_secrets(&format!("failure credential=ghp_{}", x(36))), "failure credential=••••");
        assert_eq!(mask_secrets("see [the docs](https://example.com/a?token=abc123&x=1) now"), "see [the docs](https://example.com/a?token=••••&x=1) now");
        assert_eq!(mask_secrets("```sh\nexport GH_TOKEN=abc123def\nPASSWORD=hunter2 make\n```"), "```sh\nexport GH_TOKEN=••••\nPASSWORD=•••• make\n```");
        assert_eq!(mask_secrets("x-api-key=k1 api_key=k2 secret=s"), "x-api-key=•••• api_key=•••• secret=••••");
        let refresh = ["xoxe", "1", x(20).as_str()].join("-");
        assert!(mask_secrets(&format!("refresh {refresh} done")) == "refresh •••• done");
        assert!(mask_command(&format!("SLACK_REFRESH={refresh} node sync.js")) == "SLACK_REFRESH=•••• node sync.js");
        assert_eq!(mask_secrets(&format!("before ghp_XXXX\n{} after", x(32))), "before •••• after");
        assert_eq!(mask_secrets(&format!("ghp_{}\nThe next line", x(36))), "••••\nThe next line");
        for s in ["task-management works", "a risk-assessment", "ghp_ short", "the token is in the vault", "password: see wiki", "desk-lamp-shopping-list"] {
            assert_eq!(mask_secrets(s), s);
        }
    }

    /// Each place where Rust's regex, handed a pattern as it is, reads it otherwise than JavaScript does (item 205). The
    /// table holds the ones a real pattern meets today; these hold the translator to JavaScript for every pattern.
    #[test]
    fn a_pattern_means_what_it_means_in_javascript() {
        let marked = |p: &str, flags: &str, t: &str| pattern(p, flags, "", "").replace_all(t, |_, _| "#".to_string());
        // `\s` takes U+FEFF and not U+0085, and `\S` the reverse
        assert_eq!(marked(r"\s", "", "a\u{FEFF}b\u{85}c"), "a#b\u{85}c");
        assert_eq!(marked(r"[^\s]+", "", "a\u{85}b\u{FEFF}c"), "#\u{FEFF}#");
        // `.` takes no line end: not a carriage return, U+2028 or U+2029, though U+0085
        assert_eq!(marked("a.b", "", "a\rb a\u{2028}b a\u{2029}b a\u{85}b"), "a\rb a\u{2028}b a\u{2029}b #");
        // with `m`, `^` and `$` stand at a carriage return, U+2028 and U+2029 as at a line feed
        assert_eq!(marked("^x$", "m", "x\rx\u{2028}x\u{2029}x\nx"), "#\r#\u{2028}#\u{2029}#\n#");
        assert_eq!(marked("^x$", "", "x\u{2028}x"), "x\u{2028}x");
        // and both stand between a carriage return and its line feed: `\r?$` takes the `\r` of a `\r\n`, and `^` stands
        // after it, where Rust's CRLF mode stands neither
        assert_eq!(marked(r"x\r?$", "m", "x\r\nx\rx\n"), "#\n#\r#\n");
        assert_eq!(marked(r"\r^", "m", "a\r\nb\rc"), "a#\nb#c");
        // `i` folds ASCII letters only: the Kelvin sign is no `k` and the long s no `s`
        assert_eq!(marked("ks", "i", "KS kS \u{212A}s k\u{17F}"), "# # \u{212A}s k\u{17F}");
        assert_eq!(marked("[a-z]+", "i", "AbC\u{212A}"), "#\u{212A}");
        // `\d`, `\w` and `\b` are ASCII: a Thai digit is no digit and a Thai letter no word, so a token right after Thai
        // text starts at a word boundary
        assert_eq!(marked(r"\d", "", "1\u{E51}"), "#\u{E51}");
        assert_eq!(marked(r"\w+", "", "a\u{E01}_"), "#\u{E01}#");
        assert_eq!(marked(r"\bab", "", "\u{E01}ab"), "\u{E01}#");
        // a count on what a character outside the BMP can match counts it as two, as JavaScript's UTF-16 units
        assert_eq!(marked("[^ ]{4,}", "", "\u{1F600}\u{1F600} \u{1F600} \u{1F600}a abcd"), "# \u{1F600} \u{1F600}a #");
        // exact for any count (item 205a): where the matches at one place count different characters, as with a bounded
        // count or an alternation, JavaScript's first one in its order is taken, as on its own UTF-16 units
        // (each answer here is what JavaScript's `replace` gives, run on the same pattern and text)
        assert_eq!(marked("[^ ]{2,4}", "", "\u{1F600}a \u{1F600}\u{1F600} xyzw\u{1F600}"), "# # ##");
        assert_eq!(marked("(?:[^ ]{4}|ab)c", "", "abc \u{1F600}\u{1F600}c \u{1F600}abc"), "# # #");
        assert_eq!(marked("x[^ ]{3,}?y", "", "x\u{1F600}y x\u{1F600}ay xaby"), "x\u{1F600}y # xaby");
        // a `?` takes one unit: half a character outside the BMP is no match for a pattern that needs a whole one more
        assert_eq!(marked("a[^ ]?b", "", "a\u{1F600}b ab acb"), "a\u{1F600}b # #");
        // where JavaScript's match would start or end between a character's two halves, the whole match is masked, widened
        // to whole characters, so the core only ever hides more there (JavaScript would leave half a character)
        let mask = mask_mark();
        assert_eq!(marked("x[^ ]", "", "x\u{1F600}y"), format!("{mask}y"));
        assert_eq!(marked("[^ x]y", "", "x\u{1F600}y"), format!("x{mask}"));
        // the groups a replacer reads are the text's own, whole characters, wherever the match is
        let groups = pattern("(=)([^ ]{4,})( #.*)?", "", "", "").replace_all("\u{1F600} =\u{1F600}\u{1F600} #\u{1F600}", |c, base| {
            format!("[{}|{}|{}|{base}]", &c[1], &c[2], &c[3])
        });
        assert_eq!(groups, "\u{1F600} [=|\u{1F600}\u{1F600}| #\u{1F600}|0]");
        // a `{` that starts no count, and a `}` or `]` outside a class, are themselves
        assert_eq!(marked("a{b}]", "", "a{b}]"), "#");
    }

    /// A form the translator cannot keep exact fails here, at build, rather than matching otherwise than the package
    /// (item 205): a back reference, a lookaround, a bounded count or a `?` on what a character outside the BMP can match,
    /// such a character itself, an escape JavaScript reads otherwise; and, in a pattern with `m`, anything that can match
    /// U+2028 or U+2029, since such a pattern is matched a line at a time, and a `^` in one that can match a line feed,
    /// since that is matched a line at a time where lines end in `\r\n`.
    #[test]
    fn a_form_the_translator_cannot_keep_exact_is_refused() {
        let refused = |p: &str, lines: bool| std::panic::catch_unwind(|| js(p, false, lines)).is_err();
        for p in [r"(a)\1", "a(?=b)", "a(?!b)", "(?<n>a)", "\u{1F600}", r"\p{L}", "[]"] {
            assert!(refused(p, false), "{p}");
        }
        // a bounded count, a `?` or a count on a group, on what a character outside the BMP can match, is read on the
        // text's UTF-16 view since item 205a, so it is no longer refused
        for p in ["[^a]{2,5}", "[^a]?", "(?:a|[^b]){3,}"] {
            assert!(!refused(p, false), "{p}");
        }
        // but a pattern that is only tested, never matched through the view, still may not hold one
        assert!(std::panic::catch_unwind(|| regex("[^a]{2,5}", "", "", "")).is_err());
        assert!(std::panic::catch_unwind(|| regex("[^a]+", "", "", "")).is_ok());
        for p in [r"a\sb", "a[^b]c", r"a\Wb", r"a[\s]b", r"a\u2028b", "a\u{2029}b"] {
            assert!(refused(p, true), "{p}");
            assert!(!refused(p, false), "{p}");
        }
        for p in [r"a\Sb", r"a[^\s]b", "a.b", r"#[^\r\n\u2028\u2029]*"] {
            assert!(!refused(p, true), "{p}");
        }
        for p in [r"^a\nb", r"(?:^|x)[\r\n]", r"a\u000a^"] {
            assert!(refused(p, true), "{p}");
            assert!(!refused(p, false), "{p}");
        }
        // a line feed with no `^` (`blocks`' unended block), and a `^` with no line feed (`kept`'s YAML line)
        for p in [r"a\r?\nb\r?$", r"^a\r?$"] {
            assert!(!refused(p, true), "{p}");
        }
    }

    /// A seeded generator (xorshift, as acp_chat.rs's tests have one): the same texts on every run.
    struct Gen(u64);

    impl Gen {
        fn below(&mut self, n: usize) -> usize {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 % n as u64) as usize
        }

        /// 64 to 96 of the package's `body` characters.
        fn body(&mut self) -> String {
            let a: Vec<char> = "abcdefABCDEF0123456789".chars().collect();
            (0..64 + self.below(33)).map(|_| a[self.below(a.len())]).collect()
        }

        /// Up to 120 characters of any kind, as the package's `context`, with those JavaScript and Rust read differently often.
        fn context(&mut self) -> String {
            let odd = ['\n', '\r', '\u{2028}', '\u{2029}', '\u{85}', '\u{FEFF}', '\u{17F}', '\u{212A}', '\u{E01}', '\u{1F600}', '"', '\'', '=', ':', '#', '\\', ' ', '\t'];
            (0..self.below(121))
                .map(|_| match self.below(4) {
                    0 => odd[self.below(odd.len())],
                    1 => char::from_u32(self.below(0x11_0000) as u32).unwrap_or('?'),
                    _ => char::from(0x20 + self.below(95) as u8),
                })
                .collect()
        }
    }

    /// The package's properties (packages/mask-secrets/test/secrets.property.test.ts, from the security reads of items 113
    /// and 117) on the same grammars, so the core is held to them as the package is (item 205). A failure names the case,
    /// never the made-up key.
    #[test]
    fn the_package_s_properties() {
        // as many runs as the package's own `propertyOptions` (test/property-options.ts)
        const RUNS: usize = 200;
        let mut g = Gen(178);
        let mut families: Vec<Box<dyn Fn(&str) -> String>> = Vec::new();
        for p in ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"] {
            families.push(Box::new(move |s: &str| format!("{p}{}", &s[..36])));
        }
        let ant_prefix = ["sk", "ant", "api03", ""].join("-");
        for p in ["github_pat_", "glpat-", ant_prefix.as_str(), "xoxb-", "xoxp-", "sk_live_", "rk_test_", "whsec_", "AIza", "xapp-1-", "npm_", "hf_", "pypi-AgEIcHlwaS5vcmc", "glrt-", "gsk_", "lin_api_", "ntn_", "skey_test_", "r8_", "pplx-", "xai-", "dckr_pat_", "GOCSPX-", "ATATT3", "nfp_"] {
            let p = p.to_string();
            families.push(Box::new(move |s: &str| format!("{p}{s}")));
        }
        for p in ["shpat_", "shpss_", "shpca_", "shppa_", "dop_v1_", "doo_v1_", "dor_v1_", "sbp_"] {
            families.push(Box::new(move |s: &str| format!("{p}{}", s.to_lowercase())));
        }
        families.push(Box::new(|s: &str| format!("AKIA{}", s[..16].to_uppercase())));
        families.push(Box::new(|s: &str| format!("ASIA{}", s[..16].to_uppercase())));
        families.push(Box::new(|s: &str| format!("eyJ{s}.eyJ{s}.{s}")));
        families.push(Box::new(|s: &str| format!("SG.{s}.{s}")));
        families.push(Box::new(|s: &str| format!("123456789:AA{s}")));
        families.push(Box::new(|s: &str| format!("re_{}_{s}", &s[..8])));
        families.push(Box::new(|s: &str| format!("AGE-SECRET-KEY-1{}", s.to_uppercase())));
        families.push(Box::new(|s: &str| format!("PMAK-{s}-{s}")));
        families.push(Box::new(|s: &str| format!("sk.eyJ{s}.{s}")));
        for (k, token) in families.iter().enumerate() {
            for run in 0..RUNS {
                let (secret, before, after) = (token(&g.body()), g.context(), g.context());
                assert!(mask_secrets(&secret) == "••••", "family {k}, run {run}");
                assert!(!mask_secrets(&format!("{before}\n{secret}\n{after}")).contains(&secret), "family {k}, run {run}");
            }
        }
        let frames = [
            ("token=", ""), ("DB_PASS = ", ""), ("MYSQL_PWD=", ""), ("APP_KEY=", ""), ("\"password\": \"", "\""), ("password: '", "'"),
            ("Authorization: Bearer ", ""), ("X-Api-Key: ", ""), ("Cookie: session=", "; secure"), ("postgres://user:", "@example.test/db"),
            ("curl -u user:", " https://example.test"), ("mysql -p", " db"), ("login example.test password ", ""), ("cli --password ", ""),
            ("{\"key\":\"", "\"}"), ("https://hooks.slack.com/services/", ""), ("https://discord.com/api/webhooks/123456789/", ""),
        ];
        let blocks = ["", "RSA ", "EC ", "OPENSSH ", "PGP "];
        let ends = ["\n", "\r\n", "\\n"];
        for run in 0..RUNS {
            // a fixed-length GitHub or GitLab key split anywhere by a blank or a line break
            let (value, at, gap) = (g.body(), 1 + g.below(19), [" ", "\n", "\r\n", "\n "][g.below(4)]);
            for (prefix, length) in [("ghp_", 36), ("glpat-", 20)] {
                let split = format!("before {prefix}{}{gap}{}\nafter", &value[..at], &value[at..length]);
                assert!(mask_secrets(&split) == "before ••••\nafter", "{prefix} split at {at}, run {run}");
            }
            // a named key hidden and its framing kept
            let secret = g.body();
            for (k, (before, after)) in frames.iter().enumerate() {
                assert!(!mask_secrets(&format!("{before}{secret}{after}")).contains(&secret), "frame {k}, run {run}");
            }
            // a private key block, whatever its kind and line ends
            let (kind, end) = (blocks[g.below(blocks.len())], ends[g.below(ends.len())]);
            let block = format!("-----BEGIN {kind}PRIVATE KEY-----{end}{secret}{end}-----END {kind}PRIVATE KEY-----");
            assert!(mask_secrets(&block) == "••••", "block {kind:?} {end:?}, run {run}");
            // and in a command, a block a writer is handed, whatever its line ends, keeps its shape and is masked (205a)
            let (nl, ended) = (["\n", "\r\n"][g.below(2)], g.below(2) == 0);
            let lines = [&secret[..40], &secret[40..]];
            let rsa_begin = format!("-----{} RSA PRIVATE KEY-----", "BEGIN");
            let mut parts = vec![rsa_begin.as_str(), lines[0], lines[1]];
            if ended {
                parts.push("-----END RSA PRIVATE KEY-----");
            }
            let block = parts.join(nl);
            let mut commands = vec![format!("echo \"{block}{}\" > k.pem", if ended { "" } else { nl })];
            if ended {
                commands.push(format!("cat > k.pem <<'EOF'{nl}{block}{nl}EOF{nl}"));
                commands.push(format!("cat > k.pem <<EOF{nl}{block}{nl}EOF"));
            }
            for command in commands {
                let shown = show_command(&command);
                assert!(!shown.unmasked && !lines.iter().any(|l| shown.text.contains(l)), "a command's block, {nl:?}, run {run}");
                assert!(shown.text.contains(&format!("{rsa_begin}{nl}••••")), "a command's block, {nl:?}, run {run}");
            }
            // references and prose stay as they are, whatever the name
            let name: String = (0..1 + g.below(30)).map(|_| char::from(b'a' + g.below(26) as u8)).collect();
            let prose = format!("the token is in the vault\npassword: see {name}\nTOKEN=${{{}_TOKEN}}\nsk-css-{name}-styles", name.to_uppercase());
            assert_eq!(mask_secrets(&prose), prose);
            // a command's masked value never hides the next operand, option or shell action (items 117 and 121)
            let stop = [" ", "\t", "\n", ";", "|", "&&", "#", "*", "?", "[0-9]", "$()", "`true`"][g.below(12)];
            let shown = show_command(&format!("git push -o cookie:s={secret}{stop}--force origin main"));
            assert!(shown.text.contains(&format!("{stop}--force origin main")) && shown.text.contains("git push -o cookie:"), "{stop:?}, run {run}");
            assert!(shown.text.contains(&secret) == shown.unmasked, "{stop:?}, run {run}");
            // a token-shaped program or file path is shown whole (item 121)
            for token in [format!("ghp_{}", &value[..36]), format!("npm_{value}"), format!("whsec_{value}")] {
                for command in [format!("./{token}/deploy.sh"), format!("rm -rf ./{token}"), format!("cat {token}/notes.txt")] {
                    assert!(mask_command(&command) == command, "a path, run {run}");
                }
            }
            // a command that already holds the mask is shown as it is, and says so
            let held = format!("echo •••• && API_KEY={secret} pnpm test");
            let shown = show_command(&held);
            assert!(shown.text == held && shown.unmasked && !shown.hidden, "a held mask, run {run}");
        }
    }
}
