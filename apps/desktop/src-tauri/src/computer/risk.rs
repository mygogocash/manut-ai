//! Risk classification for computer use controls, menus and keys (item 392): the Rust twin of `@manut/step-risk`
//! (`packages/step-risk/src/index.ts`), reading the same word list (`packages/step-risk/src/words.json`) at compile
//! time and held to the same shared table (`packages/step-risk/test/names.cases.json`).
//!
//! Nothing here weakens any ask: every write still shows its card and asks the person once. This slice only attaches
//! the control's risk class (`risk`) on `tool.computer` (`Shown` in `room.rs`) for click, menu and key asks.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use serde::Deserialize;

use super::keys::Chord;
use super::nfc;
use super::room::{format_char, Node};

/// The shared word list, read at compile time from `@manut/step-risk`.
const WORDS_JSON: &str = include_str!("../../../../../packages/step-risk/src/words.json");

/// Maximum Unicode scalar values inspected in one control name or menu segment before returning conservative `unknown`.
pub const MAX_NAME_CHARS: usize = 16_384;

/// Maximum menu path depth inspected by `classify_menu` before returning conservative `unknown`.
pub const MAX_MENU_SEGMENTS: usize = 32;

fn exceeds_char_limit(s: &str, limit: usize) -> bool {
    if s.len() <= limit {
        return false;
    }
    s.chars().nth(limit).is_some()
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSpec {
    order: Vec<String>,
    languages: Vec<String>,
    unspaced: Vec<String>,
    plain_roles: Vec<String>,
    plain_subroles: Vec<String>,
    #[serde(default)]
    non_plain_roles: Vec<String>,
    #[serde(default)]
    plain_menu_parents: Vec<String>,
    words: Vec<RawWord>,
    plain: Vec<RawPlain>,
    except: Vec<RawExcept>,
}

#[derive(Clone, Debug, Deserialize)]
struct RawWord {
    word: String,
    class: String,
    lang: String,
}

#[derive(Clone, Debug, Deserialize)]
struct RawPlain {
    word: String,
    lang: String,
}

#[derive(Clone, Debug, Deserialize)]
struct RawExcept {
    phrase: String,
    lang: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RiskMatch {
    pub word: String,
    pub class: String,
    pub lang: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RiskVerdict {
    pub risk: String,
    pub matches: Vec<RiskMatch>,
}

struct CompiledWord {
    word: String,
    chars: Vec<char>,
    class: String,
    lang: String,
    unspaced: bool,
    rank: usize,
    lang_rank: usize,
}

struct CompiledExcept {
    chars: Vec<char>,
    unspaced: bool,
}

struct Compiled {
    order_rank: HashMap<String, usize>,
    plain_roles: HashSet<String>,
    plain_subroles: HashSet<String>,
    non_plain_roles: HashSet<String>,
    plain_menu_parents: HashSet<String>,
    words: Vec<CompiledWord>,
    excepts: Vec<CompiledExcept>,
    en_plain_phrases: Vec<Vec<String>>,
    unspaced_plain: Vec<Vec<char>>,
}

fn default_compiled() -> &'static Compiled {
    static SPEC: OnceLock<Compiled> = OnceLock::new();
    SPEC.get_or_init(|| {
        let raw: RawSpec = serde_json::from_str(WORDS_JSON).expect("packages/step-risk/src/words.json must be valid JSON");
        compile(&raw)
    })
}

fn compile(spec: &RawSpec) -> Compiled {
    let order_rank: HashMap<String, usize> = spec.order.iter().enumerate().map(|(i, c)| (c.clone(), i)).collect();
    let lang_rank: HashMap<String, usize> = spec.languages.iter().enumerate().map(|(i, l)| (l.clone(), i)).collect();
    let unspaced_set: HashSet<&str> = spec.unspaced.iter().map(String::as_str).collect();

    let mut words: Vec<CompiledWord> = spec
        .words
        .iter()
        .map(|entry| {
            let norm = normalize(&entry.word).to_ascii_lowercase();
            CompiledWord {
                word: entry.word.clone(),
                chars: norm.chars().collect(),
                class: entry.class.clone(),
                lang: entry.lang.clone(),
                unspaced: unspaced_set.contains(entry.lang.as_str()),
                rank: *order_rank.get(&entry.class).unwrap_or(&spec.order.len()),
                lang_rank: *lang_rank.get(&entry.lang).unwrap_or(&spec.languages.len()),
            }
        })
        .collect();
    // Longest word first, then strictest class, then language list order, then word spelling.
    words.sort_by(|a, b| {
        b.chars
            .len()
            .cmp(&a.chars.len())
            .then_with(|| a.rank.cmp(&b.rank))
            .then_with(|| a.lang_rank.cmp(&b.lang_rank))
            .then_with(|| a.word.cmp(&b.word))
    });

    let mut excepts: Vec<CompiledExcept> = spec
        .except
        .iter()
        .map(|entry| CompiledExcept {
            chars: normalize(&entry.phrase).to_ascii_lowercase().chars().collect(),
            unspaced: unspaced_set.contains(entry.lang.as_str()),
        })
        .collect();
    excepts.sort_by(|a, b| b.chars.len().cmp(&a.chars.len()));

    let mut en_plain_phrases: Vec<Vec<String>> = Vec::new();
    let mut unspaced_plain: Vec<Vec<char>> = Vec::new();
    for entry in &spec.plain {
        let norm = normalize(&entry.word).to_ascii_lowercase();
        if norm.is_empty() {
            continue;
        }
        if unspaced_set.contains(entry.lang.as_str()) {
            unspaced_plain.push(norm.chars().collect());
        } else {
            en_plain_phrases.push(norm.split(' ').map(str::to_string).collect());
        }
    }
    en_plain_phrases.sort_by(|a, b| b.len().cmp(&a.len()));
    unspaced_plain.sort_by(|a, b| b.len().cmp(&a.len()));

    Compiled {
        order_rank,
        plain_roles: spec.plain_roles.iter().map(|r| r.trim().to_ascii_lowercase()).collect(),
        plain_subroles: spec.plain_subroles.iter().map(|r| r.trim().to_ascii_lowercase()).collect(),
        non_plain_roles: spec.non_plain_roles.iter().map(|r| r.trim().to_ascii_lowercase()).collect(),
        plain_menu_parents: spec.plain_menu_parents.iter().map(|p| normalize(p).to_ascii_lowercase()).collect(),
        words,
        excepts,
        en_plain_phrases,
        unspaced_plain,
    }
}

/// Whitespace characters collapsed to one ASCII space, matching `packages/step-risk/src/index.ts`.
fn is_space(c: char) -> bool {
    matches!(
        c as u32,
        0x09 | 0x0A | 0x0B | 0x0C | 0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000
    )
}

/// Benign UI framing punctuation ignored between or around `plain` words (never digits or currency signs).
fn is_benign_punctuation(c: char) -> bool {
    matches!(c, '.' | ',' | '…' | ':' | '-' | '–' | '—' | '(' | ')' | '[' | ']' | '<' | '>' | '‹' | '›' | '«' | '»' | '→' | '←' | '↑' | '↓' | '/' | '|')
}

/// Whether `c` belongs to one of the five scripts our word list covers (after NFC).
fn is_supported_script_letter(c: char) -> bool {
    let cp = c as u32;
    matches!(
        cp,
        0x0041..=0x005A
            | 0x0061..=0x007A
            | 0x0E01..=0x0E3A
            | 0x0E40..=0x0E4E
            | 0x3041..=0x3096
            | 0x309D..=0x309F
            | 0x30A1..=0x30FA
            | 0x30FC..=0x30FF
            | 0x31F0..=0x31FF
            | 0x3005
            | 0x3007
            | 0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xFA0E..=0xFA29
            | 0x20000..=0x3FFFF
            | 0xAC00..=0xD7A3
    )
}

/// Whether `c` is a Thai combining vowel or tone mark subject to look-alike reordering/deduplication.
fn is_thai_combining_vowel(cp: u32) -> bool {
    cp == 0x0E31 || (0x0E34..=0x0E3A).contains(&cp) || cp == 0x0E47 || cp == 0x0E4D
}

fn is_thai_tone_mark(cp: u32) -> bool {
    (0x0E48..=0x0E4B).contains(&cp)
}

fn is_thai_combining_mark(cp: u32) -> bool {
    is_thai_combining_vowel(cp) || (0x0E48..=0x0E4E).contains(&cp)
}

fn is_emoji_base(cp: u32) -> bool {
    (0x25A0..=0x27BF).contains(&cp) || (0x2B00..=0x2BFF).contains(&cp) || (0x1F300..=0x1FAFF).contains(&cp)
}

fn is_allowed_non_letter(cp: u32) -> bool {
    if (0x20..=0x7E).contains(&cp) || is_emoji_base(cp) {
        return true;
    }
    matches!(
        cp,
        0x00A3
            | 0x00A5
            | 0x00A7
            | 0x00A9
            | 0x00AB
            | 0x00AE
            | 0x00B0
            | 0x00B1
            | 0x00B7
            | 0x00BB
            | 0x00D7
            | 0x00F7
            | 0x0E3F
            | 0x2010..=0x2027
            | 0x2039
            | 0x203A
            | 0x20A9
            | 0x20AC
            | 0x2122
            | 0x2190..=0x2199
            | 0x3001..=0x3003
            | 0x3008..=0x301F
            | 0x30FB
            | 0xFF01..=0xFF0F
            | 0xFF1A..=0xFF20
            | 0xFF3B..=0xFF40
            | 0xFF5B..=0xFF65
    )
}

/// Normalises a control's name before classification, step for step with `packages/step-risk/src/index.ts`:
/// 1. Strip invisible format characters (`room::format_char`) so they cannot break composition.
/// 2. Unicode 18.0 NFC (`nfc::nfc`).
/// 3. Fold Thai visual look-alikes: lakkhangyao (`ๅ` -> `า` except after `ฤ`/`ฦ`), tone-before-vowel reordering
///    (`ซ้ือ` -> `ซื้อ`), duplicate consecutive Thai combining marks (`ส่่ง` -> `ส่ง`), split Thai sara am
///    (nikhahit + optional tone mark + sara aa), and doubled Thai sara e (`เเ` -> `แ`).
/// 4. Map Thai digits (๐ to ๙) to ASCII 0-9 and curly apostrophe (’) to ASCII '.
/// 5. Collapse whitespace runs to one ASCII space and trim.
pub fn normalize(input: &str) -> String {
    let stripped: String = input.chars().filter(|c| !format_char(*c)).collect();
    let composed = nfc::nfc(&stripped);
    let mut pre: Vec<char> = Vec::with_capacity(composed.len());
    for ch in composed.chars() {
        let cp = ch as u32;
        let prev = pre.last().map_or(0, |&c| c as u32);
        if cp == 0x0E45 && prev != 0x0E24 && prev != 0x0E26 {
            pre.push('\u{0E32}');
            continue;
        }
        if is_thai_combining_mark(cp) && cp == prev {
            continue;
        }
        if is_thai_combining_vowel(cp) && is_thai_tone_mark(prev) {
            if let Some(tone) = pre.pop() {
                let before_tone = pre.last().map_or(0, |&c| c as u32);
                if before_tone != cp {
                    pre.push(ch);
                }
                pre.push(tone);
                continue;
            }
        }
        pre.push(ch);
    }
    let mut thai = Vec::with_capacity(pre.len());
    let mut i = 0;
    while i < pre.len() {
        let cur = pre[i];
        if cur == '\u{0E4D}' {
            if pre.get(i + 1) == Some(&'\u{0E32}') {
                thai.push('\u{0E33}');
                i += 2;
                continue;
            }
            if let (Some(&tone), Some(&'\u{0E32}')) = (pre.get(i + 1), pre.get(i + 2)) {
                if ('\u{0E48}'..='\u{0E4B}').contains(&tone) {
                    thai.push(tone);
                    thai.push('\u{0E33}');
                    i += 3;
                    continue;
                }
            }
        }
        if cur == '\u{0E40}' && pre.get(i + 1) == Some(&'\u{0E40}') {
            thai.push('\u{0E41}');
            i += 2;
            continue;
        }
        thai.push(cur);
        i += 1;
    }
    let mut out = String::with_capacity(thai.len());
    let mut pending_space = false;
    for c in thai {
        if is_space(c) {
            if !out.is_empty() {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            out.push(' ');
            pending_space = false;
        }
        let cp = c as u32;
        if (0x0E50..=0x0E59).contains(&cp) {
            out.push((b'0' + (cp - 0x0E50) as u8) as char);
        } else if cp == 0x2019 {
            out.push('\'');
        } else {
            out.push(c);
        }
    }
    out
}

/// Whether `normalized` contains any character outside the five supported scripts and benign UI punctuation (rejecting
/// unlisted scripts, control characters, unassigned code points, enclosing marks and stray combining marks). Emoji
/// variation selectors (FE0E/FE0F) are allowed only directly after an emoji base.
pub fn has_unlisted_script(normalized: &str) -> bool {
    let mut prev_emoji = false;
    for ch in normalized.chars() {
        let cp = ch as u32;
        if cp == 0xFE0E || cp == 0xFE0F {
            if !prev_emoji {
                return true;
            }
            prev_emoji = false;
            continue;
        }
        if !is_supported_script_letter(ch) && !is_allowed_non_letter(cp) {
            return true;
        }
        prev_emoji = is_emoji_base(cp);
    }
    false
}

fn matches_at(haystack: &[char], pos: usize, needle: &[char]) -> bool {
    haystack.get(pos..pos + needle.len()) == Some(needle)
}

/// English whole-word boundaries: digits, non-ASCII scripts, and camelCase transitions (`Pay100`, `Pay๕`, `Delete2`,
/// `PayNow`, `doPay`, `PAYNow`, `Deleteรายการ`, `กดPay`) all count as boundaries while ordinary words (`Display`,
/// `DISPLAY`, `Bookmarks`, `BOOKMARKS`) do not.
fn has_word_boundaries(orig: &[char], start: usize, end: usize) -> bool {
    if start > 0 {
        let prev = orig[start - 1];
        if prev.is_ascii_alphabetic() {
            let first = orig[start];
            let camel_start = prev.is_ascii_lowercase() && first.is_ascii_uppercase();
            if !camel_start {
                return false;
            }
        }
    }
    if end < orig.len() {
        let next = orig[end];
        if next.is_ascii_alphabetic() {
            let last = orig[end - 1];
            let camel_end = last.is_ascii_lowercase() && next.is_ascii_uppercase();
            let acronym_end = last.is_ascii_uppercase()
                && next.is_ascii_uppercase()
                && orig.get(end + 1).is_some_and(|c| c.is_ascii_lowercase());
            if !camel_end && !acronym_end {
                return false;
            }
        }
    }
    true
}

/// Thai leading vowels (เ แ โ ใ ไ) always belong to the initial consonant immediately after them, so a Thai word
/// starting with a consonant (such as ปิดบัญชี) can never begin right after one (as inside เปิดบัญชี).
fn has_thai_start_boundary(haystack: &[char], start: usize, needle: &[char]) -> bool {
    if start == 0 {
        return true;
    }
    let Some(&first) = needle.first() else { return true };
    if !(0x0E01..=0x0E2E).contains(&(first as u32)) {
        return true;
    }
    !(0x0E40..=0x0E44).contains(&(haystack[start - 1] as u32))
}

fn compact_spans(mut spans: Vec<(usize, usize)>) -> Vec<(usize, usize)> {
    if spans.len() <= 1 {
        return spans;
    }
    spans.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
    let mut out: Vec<(usize, usize)> = Vec::with_capacity(spans.len());
    let mut max_end: Option<usize> = None;
    for span in spans {
        if max_end.is_none_or(|m| span.1 > m) {
            out.push(span);
            max_end = Some(span.1);
        }
    }
    out
}

fn is_contained(spans: &[(usize, usize)], pos: usize, end: usize) -> bool {
    let idx = spans.partition_point(|&(start, _)| start <= pos);
    idx > 0 && end <= spans[idx - 1].1
}

fn find_matches(chars: &[char], orig_chars: &[char], compiled: &Compiled) -> Vec<RiskMatch> {
    let n = chars.len();
    let mut raw_except_spans: Vec<(usize, usize)> = Vec::new();
    for ex in &compiled.excepts {
        let len = ex.chars.len();
        if len == 0 || len > n {
            continue;
        }
        for pos in 0..=n - len {
            if !matches_at(chars, pos, &ex.chars) {
                continue;
            }
            if !ex.unspaced && !has_word_boundaries(orig_chars, pos, pos + len) {
                continue;
            }
            if ex.unspaced && !has_thai_start_boundary(chars, pos, &ex.chars) {
                continue;
            }
            raw_except_spans.push((pos, pos + len));
        }
    }
    let except_spans = compact_spans(raw_except_spans);

    let mut claimed = vec![false; n];
    let mut found: Vec<(RiskMatch, usize, usize)> = Vec::new();
    for entry in &compiled.words {
        let len = entry.chars.len();
        if len == 0 || len > n {
            continue;
        }
        for pos in 0..=n - len {
            if !matches_at(chars, pos, &entry.chars) {
                continue;
            }
            let end = pos + len;
            if !entry.unspaced && !has_word_boundaries(orig_chars, pos, end) {
                continue;
            }
            if entry.unspaced && !has_thai_start_boundary(chars, pos, &entry.chars) {
                continue;
            }
            if claimed[pos..end].iter().any(|&c| c) {
                continue;
            }
            if is_contained(&except_spans, pos, end) {
                continue;
            }
            for c in &mut claimed[pos..end] {
                *c = true;
            }
            found.push((RiskMatch { word: entry.word.clone(), class: entry.class.clone(), lang: entry.lang.clone() }, entry.rank, pos));
        }
    }
    found.sort_by_key(|&(_, rank, pos)| (rank, pos));
    let mut seen: HashSet<(String, String, String)> = HashSet::new();
    let mut out = Vec::new();
    for (m, _, _) in found {
        if seen.insert((m.class.clone(), m.lang.clone(), m.word.clone())) {
            out.push(m);
        }
    }
    out
}

fn is_all_plain(lower_norm: &str, compiled: &Compiled) -> bool {
    let mut tokens: Vec<(String, bool)> = Vec::new();
    let mut cur = String::new();
    let mut cur_ascii: Option<bool> = None;

    let flush = |tokens: &mut Vec<(String, bool)>, cur: &mut String, cur_ascii: &mut Option<bool>| {
        if !cur.is_empty() {
            if let Some(a) = cur_ascii.take() {
                tokens.push((std::mem::take(cur), a));
            }
        }
    };

    for ch in lower_norm.chars() {
        if ch == ' ' || is_benign_punctuation(ch) {
            flush(&mut tokens, &mut cur, &mut cur_ascii);
            continue;
        }
        if ch.is_ascii_lowercase() {
            if cur_ascii == Some(false) {
                flush(&mut tokens, &mut cur, &mut cur_ascii);
            }
            cur.push(ch);
            cur_ascii = Some(true);
            continue;
        }
        if is_supported_script_letter(ch) {
            if cur_ascii == Some(true) {
                flush(&mut tokens, &mut cur, &mut cur_ascii);
            }
            cur.push(ch);
            cur_ascii = Some(false);
            continue;
        }
        return false;
    }
    flush(&mut tokens, &mut cur, &mut cur_ascii);

    if tokens.is_empty() {
        return false;
    }

    let mut i = 0;
    while i < tokens.len() {
        let (ref text, ascii) = tokens[i];
        if ascii {
            let mut matched = 0;
            for phrase in &compiled.en_plain_phrases {
                if i + phrase.len() > tokens.len() {
                    continue;
                }
                if phrase.iter().enumerate().all(|(k, w)| tokens[i + k].1 && tokens[i + k].0 == *w) {
                    matched = phrase.len();
                    break;
                }
            }
            if matched == 0 {
                return false;
            }
            i += matched;
        } else {
            let chars: Vec<char> = text.chars().collect();
            let mut dp = vec![false; chars.len() + 1];
            dp[0] = true;
            for pos in 0..chars.len() {
                if !dp[pos] {
                    continue;
                }
                for w in &compiled.unspaced_plain {
                    if matches_at(&chars, pos, w) {
                        dp[pos + w.len()] = true;
                    }
                }
            }
            if !dp[chars.len()] {
                return false;
            }
            i += 1;
        }
    }
    true
}

fn classify_with(name: &str, role: &str, subrole: &str, compiled: &Compiled) -> RiskVerdict {
    if exceeds_char_limit(name, MAX_NAME_CHARS) {
        return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
    }
    let norm = normalize(name);
    if norm.is_empty() {
        return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
    }
    let orig_chars: Vec<char> = norm.chars().collect();
    let lower = norm.to_ascii_lowercase();
    let chars: Vec<char> = lower.chars().collect();
    let matches = find_matches(&chars, &orig_chars, compiled);
    if !matches.is_empty() {
        return RiskVerdict { risk: matches[0].class.clone(), matches };
    }
    if has_unlisted_script(&norm) {
        return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
    }
    let r = role.trim().to_ascii_lowercase();
    let sr = subrole.trim().to_ascii_lowercase();
    if (!r.is_empty() && compiled.plain_roles.contains(&r)) || (!sr.is_empty() && compiled.plain_subroles.contains(&sr)) {
        return RiskVerdict { risk: "plain".into(), matches: Vec::new() };
    }
    if !r.is_empty() && compiled.non_plain_roles.contains(&r) {
        return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
    }
    if is_all_plain(&lower, compiled) {
        return RiskVerdict { risk: "plain".into(), matches: Vec::new() };
    }
    RiskVerdict { risk: "unknown".into(), matches: Vec::new() }
}

/// Classifies a single control by its name and optional accessibility role and subrole.
pub fn classify(name: &str, role: &str, subrole: &str) -> RiskVerdict {
    classify_with(name, role, subrole, default_compiled())
}

/// Classifies a menu path (such as `["File", "Print…"]` or `["Payment", "Confirm"]`). Any risk word along the path
/// leads by strictness; an empty segment or unlisted script returns `unknown`; otherwise `plain` requires both a
/// `plain` leaf item and ordinary menu parents (so `["Account", "Close"]` and `["Subscription", "Cancel"]` stay
/// `unknown`).
pub fn classify_menu(path: &[String]) -> RiskVerdict {
    if path.is_empty() || path.len() > MAX_MENU_SEGMENTS {
        return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
    }
    let compiled = default_compiled();
    let mut all_matches: Vec<(RiskMatch, usize, usize)> = Vec::new();
    let mut unlisted = false;
    let mut has_empty = false;
    let mut oversized = false;
    let mut lowers: Vec<String> = Vec::with_capacity(path.len());

    for (seg_idx, seg) in path.iter().enumerate() {
        if exceeds_char_limit(seg, MAX_NAME_CHARS) {
            oversized = true;
            lowers.push(String::new());
            continue;
        }
        let norm = normalize(seg);
        if norm.is_empty() {
            has_empty = true;
            lowers.push(String::new());
            continue;
        }
        let orig_chars: Vec<char> = norm.chars().collect();
        let lower = norm.to_ascii_lowercase();
        let chars: Vec<char> = lower.chars().collect();
        lowers.push(lower);
        for m in find_matches(&chars, &orig_chars, compiled) {
            let rank = *compiled.order_rank.get(&m.class).unwrap_or(&usize::MAX);
            all_matches.push((m, rank, seg_idx));
        }
        if has_unlisted_script(&norm) {
            unlisted = true;
        }
    }

    if !all_matches.is_empty() {
        all_matches.sort_by_key(|&(_, rank, seg)| (rank, seg));
        let mut seen: HashSet<(String, String, String)> = HashSet::new();
        let mut out = Vec::new();
        for (m, _, _) in all_matches {
            if seen.insert((m.class.clone(), m.lang.clone(), m.word.clone())) {
                out.push(m);
            }
        }
        return RiskVerdict { risk: out[0].class.clone(), matches: out };
    }
    if has_empty || unlisted || oversized {
        return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
    }
    for parent in &lowers[..lowers.len() - 1] {
        if !compiled.plain_menu_parents.contains(parent) && !is_all_plain(parent, compiled) {
            return RiskVerdict { risk: "unknown".into(), matches: Vec::new() };
        }
    }
    classify_with(path.last().map(String::as_str).unwrap_or(""), "AXMenuItem", "", compiled)
}

/// Picks the stricter of two risk classes according to `words.json`'s `order`.
fn stricter(a: &str, b: &str) -> String {
    let compiled = default_compiled();
    let ra = compiled.order_rank.get(a).copied().unwrap_or(usize::MAX);
    let rb = compiled.order_rank.get(b).copied().unwrap_or(usize::MAX);
    if ra <= rb { a.to_string() } else { b.to_string() }
}

/// Classifies a menu path produced by converting a keyboard shortcut (`press_key` -> `choose_menu_item`), taking the
/// stricter class whenever the shortcut itself carries an explicit risk class (for example `Cmd+V` -> `overwrite`,
/// `Cmd+P` -> `print`, `Cmd+Shift+D` -> `send`) while keeping the menu's classification when the chord has none.
pub fn classify_menu_with_chord(path: &[String], chord: &Chord, focused: Option<&Node>) -> String {
    let menu_risk = classify_menu(path).risk;
    let key_risk = classify_key(chord, focused);
    let compiled = default_compiled();
    if compiled.order_rank.contains_key(&key_risk) {
        stricter(&menu_risk, &key_risk)
    } else {
        menu_risk
    }
}

/// Classifies a key ask by its chord and the control that currently has keyboard focus (if any). Conservative by
/// default: only pure non-destructive navigation/dismiss keys are `plain`; activating keys (`Return`, `Space`) take
/// any risk class matched on the focused control and otherwise stay `unknown`.
pub fn classify_key(chord: &Chord, focused: Option<&Node>) -> String {
    let focus_risk = focused.and_then(|n| {
        let v = classify(&n.label, &n.role, &n.subrole);
        (!v.matches.is_empty()).then_some(v.risk)
    });

    if !chord.cmd && !chord.ctrl && !chord.alt {
        if matches!(chord.key, "return" | "space") {
            if chord.key == "return" && chord.shift {
                return "unknown".into();
            }
            return focus_risk.unwrap_or_else(|| "unknown".into());
        }
        if matches!(chord.key, "escape" | "tab") {
            return "plain".into();
        }
        if matches!(chord.key, "left" | "right" | "up" | "down" | "home" | "end" | "pageup" | "pagedown") {
            let compiled = default_compiled();
            let value_changing = focused.is_some_and(|n| {
                let r = n.role.trim().to_ascii_lowercase();
                let sr = n.subrole.trim().to_ascii_lowercase();
                !compiled.plain_subroles.contains(&sr)
                    && (compiled.non_plain_roles.contains(&r)
                        || matches!(
                            r.as_str(),
                            "axdisclosuretriangle" | "axdatefield" | "axcolorwell" | "axsegmentedcontrol" | "axvalueindicator"
                        ))
            });
            return if value_changing { "unknown".into() } else { "plain".into() };
        }
        if chord.key == "forwarddelete" {
            return "delete".into();
        }
        return "unknown".into();
    }

    if chord.key == "return" {
        return match focus_risk {
            Some(ref r) => stricter("send", r),
            None => "send".into(),
        };
    }
    if matches!(chord.key, "backspace" | "forwarddelete") {
        return "delete".into();
    }
    if chord.cmd && !chord.ctrl && !chord.alt {
        if !chord.shift && chord.key == "p" {
            return "print".into();
        }
        if chord.shift && chord.key == "d" {
            return "send".into();
        }
        if chord.key == "v" {
            return "overwrite".into();
        }
    }
    if chord.cmd && chord.alt && !chord.ctrl && !chord.shift && chord.key == "v" {
        return "move".into();
    }
    "unknown".into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::computer::keys;
    use std::sync::Arc;

    const CASES_JSON: &str = include_str!("../../../../../packages/step-risk/test/names.cases.json");

    #[derive(Deserialize)]
    struct CasesFile {
        cases: Vec<CaseRow>,
    }

    #[derive(Deserialize)]
    struct CaseRow {
        name: String,
        #[serde(default)]
        role: String,
        #[serde(default)]
        subrole: String,
        risk: String,
        #[serde(default)]
        matches: Option<Vec<String>>,
        #[serde(default)]
        lang: Option<String>,
    }

    #[test]
    fn runs_the_shared_table_identically_to_typescript() {
        let table: CasesFile = serde_json::from_str(CASES_JSON).unwrap();
        assert!(table.cases.len() >= 200, "expected >= 200 cases, got {}", table.cases.len());
        let thai_count = table.cases.iter().filter(|c| c.lang.as_deref() == Some("th")).count();
        assert!(thai_count >= 100, "expected >= 100 Thai cases, got {thai_count}");

        for row in &table.cases {
            let verdict = classify(&row.name, &row.role, &row.subrole);
            assert_eq!(verdict.risk, row.risk, "{} ({})", row.name, row.role);
            if let Some(want) = &row.matches {
                let got: Vec<&str> = verdict.matches.iter().map(|m| m.word.as_str()).collect();
                let want_refs: Vec<&str> = want.iter().map(String::as_str).collect();
                assert_eq!(got, want_refs, "matches for {}", row.name);
            }
        }
    }

    #[test]
    fn removing_any_single_thai_word_fails_the_shared_table() {
        let raw: RawSpec = serde_json::from_str(WORDS_JSON).unwrap();
        let table: CasesFile = serde_json::from_str(CASES_JSON).unwrap();
        let thai_words: Vec<&RawWord> = raw.words.iter().filter(|w| w.lang == "th").collect();
        assert!(thai_words.len() >= 40);

        for removed in thai_words {
            let mut reduced = raw.clone();
            reduced.words.retain(|w| !(w.lang == "th" && w.word == removed.word));
            let compiled = compile(&reduced);
            let any_failed = table.cases.iter().any(|row| {
                let verdict = classify_with(&row.name, &row.role, &row.subrole, &compiled);
                if verdict.risk != row.risk {
                    return true;
                }
                if let Some(want) = &row.matches {
                    let got: Vec<&str> = verdict.matches.iter().map(|m| m.word.as_str()).collect();
                    let want_refs: Vec<&str> = want.iter().map(String::as_str).collect();
                    if got != want_refs {
                        return true;
                    }
                }
                false
            });
            assert!(any_failed, "removing Thai word {:?} ({}) did not fail any shared case", removed.word, removed.class);
        }
    }

    #[test]
    fn no_name_with_an_unlisted_word_is_ever_plain() {
        for name in ["Save", "Export", "Open account", "Next $50", "123", "✕", "บันทึก", "เปิดบัญชี", "ดูยอดเงิน", "เปิด ๕", "開くファイル", "계정 열기", "打开账单", "Открыть"] {
            assert_ne!(classify(name, "", "").risk, "plain", "{name}");
            assert_ne!(classify(name, "AXButton", "").risk, "plain", "{name}");
            assert_ne!(classify(name, "AXMenuItem", "").risk, "plain", "{name}");
        }
    }

    #[test]
    fn classifies_menus_and_keys_conservatively() {
        let m = |items: &[&str]| classify_menu(&items.iter().map(|s| (*s).to_string()).collect::<Vec<_>>());
        assert_eq!(m(&["File", "Open"]).risk, "plain");
        assert_eq!(m(&["ไฟล์", "เปิด"]).risk, "plain");
        assert_eq!(m(&["Account", "Close"]).risk, "unknown");
        assert_eq!(m(&["Subscription", "Cancel"]).risk, "unknown");
        assert_eq!(m(&["File", "Save…"]).risk, "unknown");
        assert_eq!(m(&["File", "Print…"]).risk, "print");
        assert_eq!(m(&["File", "Move to Trash"]).risk, "delete");
        assert_eq!(m(&["Payment", "Confirm"]).risk, "pay");
        assert_eq!(m(&["ไฟล์", "สั่งพิมพ์"]).risk, "print");
        assert_eq!(m(&["แก้ไข", "แทนที่…"]).risk, "overwrite");
        assert_eq!(m(&["Файл", "Open"]).risk, "unknown");
        assert_eq!(m(&["", "Delete"]).risk, "delete");

        let btn = |label: &str| Node { depth: 1, role: "AXButton".into(), subrole: String::new(), label: label.into(), value: None, enabled: true, address: None, handle: Arc::new(()) };
        let pay_btn = btn("ชำระเงิน");
        let name_field = Node { role: "AXTextField".into(), label: "Name".into(), ..btn("") };
        let stepper = Node { role: "AXIncrementor".into(), label: "Quantity".into(), ..btn("") };
        let radio = Node { role: "AXRadioGroup".into(), label: "Plan".into(), ..btn("") };
        assert_eq!(classify_key(&keys::parse("Return").unwrap(), Some(&pay_btn)), "pay");
        assert_eq!(classify_key(&keys::parse("Space").unwrap(), Some(&pay_btn)), "pay");
        assert_eq!(classify_key(&keys::parse("Return").unwrap(), Some(&name_field)), "unknown");
        assert_eq!(classify_key(&keys::parse("Return").unwrap(), None), "unknown");
        assert_eq!(classify_key(&keys::parse("Shift+Return").unwrap(), Some(&pay_btn)), "unknown");
        assert_eq!(classify_key(&keys::parse("Cmd+Return").unwrap(), None), "send");
        assert_eq!(classify_key(&keys::parse("Cmd+Return").unwrap(), Some(&pay_btn)), "pay");
        assert_eq!(classify_key(&keys::parse("Cmd+P").unwrap(), None), "print");
        assert_eq!(classify_key(&keys::parse("Cmd+Backspace").unwrap(), None), "delete");
        assert_eq!(classify_key(&keys::parse("ForwardDelete").unwrap(), None), "delete");
        assert_eq!(classify_key(&keys::parse("Cmd+Shift+D").unwrap(), None), "send");
        assert_eq!(classify_key(&keys::parse("Cmd+Option+V").unwrap(), None), "move");
        assert_eq!(classify_key(&keys::parse("Cmd+V").unwrap(), None), "overwrite");
        assert_eq!(classify_key(&keys::parse("Escape").unwrap(), Some(&pay_btn)), "plain");
        assert_eq!(classify_key(&keys::parse("Tab").unwrap(), None), "plain");
        assert_eq!(classify_key(&keys::parse("Shift+Tab").unwrap(), None), "plain");
        assert_eq!(classify_key(&keys::parse("Down").unwrap(), None), "plain");
        assert_eq!(classify_key(&keys::parse("Up").unwrap(), Some(&stepper)), "unknown");
        assert_eq!(classify_key(&keys::parse("Right").unwrap(), Some(&radio)), "unknown");
        for role in ["AXDisclosureTriangle", "AXDateField", "AXColorWell", "AXSegmentedControl", "AXValueIndicator"] {
            let ctrl = Node { role: role.into(), label: "Control".into(), ..btn("") };
            assert_eq!(classify_key(&keys::parse("Right").unwrap(), Some(&ctrl)), "unknown", "arrow key on {role}");
        }
        assert_eq!(classify_key(&keys::parse("Cmd+S").unwrap(), None), "unknown");
        // Repeated exception spans stay linear/log-linear and still catch trailing risk words.
        let repeated = "order history ".repeat(500);
        assert_eq!(classify(&repeated, "", "").risk, "unknown");
        assert_eq!(classify(&format!("{repeated}pay"), "", "").risk, "pay");
        // Oversized control names and menu paths return conservative `unknown` before scanning (never `plain`).
        let over_plain = "open ".repeat(MAX_NAME_CHARS / 5 + 2);
        assert_eq!(classify(&over_plain, "AXButton", "").risk, "unknown");
        assert_eq!(classify(&"a".repeat(MAX_NAME_CHARS + 1), "AXTab", "").risk, "unknown");
        assert_eq!(classify(&"a".repeat(MAX_NAME_CHARS), "AXTab", "").risk, "plain");
        assert_eq!(classify_menu(&["File".into(), over_plain.clone()]).risk, "unknown");
        assert_eq!(classify_menu(&["Pay".into(), over_plain]).risk, "pay");
        let deep_menu: Vec<String> = (0..=MAX_MENU_SEGMENTS).map(|_| "File".to_string()).collect();
        assert_eq!(classify_menu(&deep_menu).risk, "unknown");

        // Converted shortcut -> menu asks preserve stricter chord risks without downgrading known menu classes.
        let s = |items: &[&str]| items.iter().map(|x| (*x).to_string()).collect::<Vec<_>>();
        assert_eq!(classify_menu_with_chord(&s(&["Edit", "Paste"]), &keys::parse("Cmd+V").unwrap(), None), "overwrite");
        assert_eq!(classify_menu_with_chord(&s(&["File", "Print…"]), &keys::parse("Cmd+P").unwrap(), None), "print");
        assert_eq!(classify_menu_with_chord(&s(&["File", "Open"]), &keys::parse("Cmd+O").unwrap(), None), "plain");
        assert_eq!(classify_menu_with_chord(&s(&["File", "Save…"]), &keys::parse("Cmd+S").unwrap(), None), "unknown");
        assert_eq!(classify_menu_with_chord(&s(&["File", "Move to Trash"]), &keys::parse("Cmd+Backspace").unwrap(), None), "delete");
        assert_eq!(classify_menu_with_chord(&s(&["Payment", "Confirm"]), &keys::parse("Cmd+Return").unwrap(), None), "pay");
    }
}
