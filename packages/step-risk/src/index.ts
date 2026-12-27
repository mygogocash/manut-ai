// The one list of risk words for computer use controls, shared by TypeScript and the desktop shell
// (apps/desktop/src-tauri/src/computer/risk.rs, item 392). Both languages read src/words.json and run the same shared
// table of cases (test/names.cases.json).
//
// Everything stays fail-closed: an unlisted word is never `plain`, an empty name or an unlisted script is `unknown`,
// and when several risk words match in one control name, all are kept and the strictest class leads.
import rawSpec from "./words.json";

export type RiskClass =
  | "pay"
  | "delete"
  | "run"
  | "install"
  | "send"
  | "publish"
  | "agree"
  | "overwrite"
  | "move"
  | "record"
  | "print"
  | "vague";

export type StepRisk = RiskClass | "plain" | "unknown";

export type Lang = "th" | "en" | "ja" | "ko" | "zh";

export interface WordEntry {
  readonly word: string;
  readonly class: RiskClass;
  readonly lang: Lang;
}

export interface PlainEntry {
  readonly word: string;
  readonly lang: Lang;
}

export interface ExceptEntry {
  readonly phrase: string;
  readonly lang: Lang;
}

export interface RiskSpec {
  readonly about?: string;
  readonly order: readonly RiskClass[];
  readonly languages: readonly Lang[];
  readonly unspaced: readonly Lang[];
  readonly plainRoles: readonly string[];
  readonly plainSubroles: readonly string[];
  readonly words: readonly WordEntry[];
  readonly plain: readonly PlainEntry[];
  readonly except: readonly ExceptEntry[];
}

export interface RiskMatch {
  readonly word: string;
  readonly class: RiskClass;
  readonly lang: Lang;
}

export interface RiskVerdict {
  readonly risk: StepRisk;
  readonly matches: readonly RiskMatch[];
}

/** The compiled default list from words.json. */
export const DEFAULT_SPEC: RiskSpec = rawSpec as unknown as RiskSpec;

/** Unicode 18.0 general category Cf (format characters), matching room.rs `FORMAT` range for range. */
export const FORMAT_RANGES: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad],
  [0x0600, 0x0605],
  [0x061c, 0x061c],
  [0x06dd, 0x06dd],
  [0x070f, 0x070f],
  [0x0890, 0x0891],
  [0x08e2, 0x08e2],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
  [0x110bd, 0x110bd],
  [0x110cd, 0x110cd],
  [0x13430, 0x1343f],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0001, 0xe0001],
  [0xe0020, 0xe007f],
];

/** Whether `cp` is an invisible format character in room.rs `FORMAT`. */
export function isFormatCodePoint(cp: number): boolean {
  for (const [lo, hi] of FORMAT_RANGES) {
    if (cp >= lo && cp <= hi) return true;
  }
  return false;
}

/** Whitespace characters collapsed to one ASCII space, shared verbatim with computer/risk.rs. */
function isSpaceCodePoint(cp: number): boolean {
  return (
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0b ||
    cp === 0x0c ||
    cp === 0x0d ||
    cp === 0x20 ||
    cp === 0xa0 ||
    cp === 0x1680 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

/** Benign UI framing punctuation ignored between or around `plain` words (never digits or currency signs). */
function isBenignPunctuation(ch: string): boolean {
  return ".,…:-–—()[]<>‹›«»→←↑↓/|".includes(ch);
}

const ALPHABETIC_RE = /\p{Alphabetic}/u;
const WORD_CHAR_RE = /[\p{Alphabetic}\p{Number}]/u;
const COMBINING_DIACRITIC_RE = /\p{Mn}/u;

/** Whether `ch` belongs to one of the five scripts our word list covers (after NFC). */
function isSupportedScriptLetter(cp: number): boolean {
  // ASCII Latin (en)
  if ((cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a)) return true;
  // Thai letters and vowel/tone marks (th); U+0E3F is currency sign ฿, U+0E50..0E59 already mapped to ASCII digits.
  if ((cp >= 0x0e01 && cp <= 0x0e3a) || (cp >= 0x0e40 && cp <= 0x0e4e)) return true;
  // Hiragana (ja)
  if ((cp >= 0x3041 && cp <= 0x3096) || (cp >= 0x309d && cp <= 0x309f)) return true;
  // Katakana (ja)
  if ((cp >= 0x30a1 && cp <= 0x30fa) || (cp >= 0x30fc && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff)) return true;
  // CJK Unified Ideographs and Japanese iteration/zero marks (ja, zh); NFC already folds compatibility ideographs
  // except the twelve unified ideographs in U+FA0E..U+FA29.
  if (
    cp === 0x3005 ||
    cp === 0x3007 ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xfa0e && cp <= 0xfa29) ||
    (cp >= 0x20000 && cp <= 0x3ffff)
  ) {
    return true;
  }
  // Hangul Syllables (ko); NFC already composes canonical Hangul Jamo L+V(+T) into syllables.
  if (cp >= 0xac00 && cp <= 0xd7a3) return true;
  return false;
}

/** Normalises a control's name before classification, step for step with computer/risk.rs:
 *  1. Strip Unicode Cf format characters (room.rs `FORMAT`) first so invisible chars cannot break composition.
 *  2. Unicode NFC (composes Hangul Jamo, voiced kana, Latin diacritics, CJK compatibility ideographs, Thai marks).
 *  3. Compose split Thai sara am (nikhahit + optional tone mark + sara aa -> optional tone mark + sara am) and
 *     doubled Thai sara e (เเ -> แ, visually identical look-alike).
 *  4. Map Thai digits (๐-๙) to ASCII 0-9 and curly apostrophe (’) to ASCII '.
 *  5. Collapse runs of whitespace to one ASCII space and trim. */
export function normalize(input: string): string {
  // Step 1: strip FORMAT chars.
  let stripped = "";
  for (const ch of input) {
    const cp = ch.codePointAt(0)!;
    if (!isFormatCodePoint(cp)) stripped += ch;
  }
  // Step 2: Unicode NFC.
  const nfc = stripped.normalize("NFC");
  // Step 3: Thai split sara am (nikhahit [tone] sara aa) and doubled sara e (เเ -> แ).
  const cps = Array.from(nfc);
  const thaiComposed: string[] = [];
  for (let i = 0; i < cps.length; i++) {
    const cur = cps[i]!;
    if (cur === "\u0E4D") {
      const next = cps[i + 1];
      const after = cps[i + 2];
      if (next === "\u0E32") {
        thaiComposed.push("\u0E33");
        i += 1;
        continue;
      }
      if (next !== undefined && next >= "\u0E48" && next <= "\u0E4B" && after === "\u0E32") {
        thaiComposed.push(next, "\u0E33");
        i += 2;
        continue;
      }
    }
    if (cur === "\u0E40" && cps[i + 1] === "\u0E40") {
      thaiComposed.push("\u0E41");
      i += 1;
      continue;
    }
    thaiComposed.push(cur);
  }
  // Step 4 & 5: Thai digits -> ASCII digits, curly apostrophe -> ASCII ', collapse spaces and trim.
  let out = "";
  let pendingSpace = false;
  for (const ch of thaiComposed) {
    const cp = ch.codePointAt(0)!;
    if (isSpaceCodePoint(cp)) {
      if (out.length > 0) pendingSpace = true;
      continue;
    }
    if (pendingSpace) {
      out += " ";
      pendingSpace = false;
    }
    if (cp >= 0x0e50 && cp <= 0x0e59) {
      out += String.fromCharCode(0x30 + (cp - 0x0e50));
    } else if (cp === 0x2019) {
      out += "'";
    } else {
      out += ch;
    }
  }
  return out;
}

/** Whether `normalized` contains any letter of a script our list has no words for, or a stray non-Thai combining mark
 *  left uncomposed after NFC (which cannot be valid en/ja/ko/zh and could be used to disguise a word). Emoji variation
 *  selectors (FE0E/FE0F) are allowed only when they do not follow a letter, so "Home ⭐️" stays plain on a tab while
 *  "P\uFE0Fay" fails closed to `unknown`. */
export function hasUnlistedScript(normalized: string): boolean {
  let prevLetter = false;
  for (const ch of normalized) {
    const cp = ch.codePointAt(0)!;
    const isAlpha = ALPHABETIC_RE.test(ch);
    if (isAlpha && !isSupportedScriptLetter(cp)) return true;
    if (COMBINING_DIACRITIC_RE.test(ch) && !(cp >= 0x0e00 && cp <= 0x0e7f)) {
      if ((cp !== 0xfe0e && cp !== 0xfe0f) || prevLetter) return true;
    }
    prevLetter = isAlpha;
  }
  return false;
}

/** ASCII lowercase so matching does not depend on locale rules while keeping non-ASCII scripts intact. */
function asciiLower(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out += code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 32) : s.charAt(i);
  }
  return out;
}

interface CompiledWord {
  readonly word: string;
  readonly chars: readonly string[];
  readonly class: RiskClass;
  readonly lang: Lang;
  readonly unspaced: boolean;
  readonly rank: number;
  readonly langRank: number;
}

interface CompiledExcept {
  readonly chars: readonly string[];
  readonly unspaced: boolean;
}

interface Compiled {
  readonly orderRank: ReadonlyMap<RiskClass, number>;
  readonly plainRoles: ReadonlySet<string>;
  readonly plainSubroles: ReadonlySet<string>;
  readonly words: readonly CompiledWord[];
  readonly excepts: readonly CompiledExcept[];
  readonly enPlainPhrases: readonly (readonly string[])[];
  readonly unspacedPlain: readonly (readonly string[])[];
}

const cache = new WeakMap<RiskSpec, Compiled>();

function compile(spec: RiskSpec): Compiled {
  const cached = cache.get(spec);
  if (cached) return cached;

  const orderRank = new Map<RiskClass, number>();
  spec.order.forEach((cls, i) => orderRank.set(cls, i));
  const langRank = new Map<Lang, number>();
  spec.languages.forEach((lang, i) => langRank.set(lang, i));
  const unspacedSet = new Set<Lang>(spec.unspaced);

  const words: CompiledWord[] = spec.words.map((entry) => {
    const norm = asciiLower(normalize(entry.word));
    return {
      word: entry.word,
      chars: Array.from(norm),
      class: entry.class,
      lang: entry.lang,
      unspaced: unspacedSet.has(entry.lang),
      rank: orderRank.get(entry.class) ?? spec.order.length,
      langRank: langRank.get(entry.lang) ?? spec.languages.length,
    };
  });
  // Longest word first, then strictest class, then language list order, then word spelling.
  words.sort((a, b) => {
    if (b.chars.length !== a.chars.length) return b.chars.length - a.chars.length;
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.langRank !== b.langRank) return a.langRank - b.langRank;
    return a.word < b.word ? -1 : a.word > b.word ? 1 : 0;
  });

  const excepts: CompiledExcept[] = spec.except.map((entry) => ({
    chars: Array.from(asciiLower(normalize(entry.phrase))),
    unspaced: unspacedSet.has(entry.lang),
  }));
  excepts.sort((a, b) => b.chars.length - a.chars.length);

  const enPlainPhrases: string[][] = [];
  const unspacedPlain: string[][] = [];
  for (const entry of spec.plain) {
    const norm = asciiLower(normalize(entry.word));
    if (!norm) continue;
    if (unspacedSet.has(entry.lang)) {
      unspacedPlain.push(Array.from(norm));
    } else {
      enPlainPhrases.push(norm.split(" "));
    }
  }
  enPlainPhrases.sort((a, b) => b.length - a.length);
  unspacedPlain.sort((a, b) => b.length - a.length);

  const compiled: Compiled = {
    orderRank,
    plainRoles: new Set(spec.plainRoles.map((r) => asciiLower(r.trim()))),
    plainSubroles: new Set(spec.plainSubroles.map((r) => asciiLower(r.trim()))),
    words,
    excepts,
    enPlainPhrases,
    unspacedPlain,
  };
  cache.set(spec, compiled);
  return compiled;
}

function matchesAt(haystack: readonly string[], pos: number, needle: readonly string[]): boolean {
  if (pos + needle.length > haystack.length) return false;
  for (let i = 0; i < needle.length; i++) {
    if (haystack[pos + i] !== needle[i]) return false;
  }
  return true;
}

function hasWordBoundaries(haystack: readonly string[], start: number, end: number): boolean {
  if (start > 0 && WORD_CHAR_RE.test(haystack[start - 1]!)) return false;
  if (end < haystack.length && WORD_CHAR_RE.test(haystack[end]!)) return false;
  return true;
}

/** Thai leading vowels (เ แ โ ใ ไ) always belong to the initial consonant immediately after them, so a Thai word
 *  starting with a consonant (such as ปิดบัญชี) can never begin right after one (as inside เปิดบัญชี). */
function isThaiLeadingVowel(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  return cp >= 0x0e40 && cp <= 0x0e44;
}

function isThaiConsonant(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  return cp >= 0x0e01 && cp <= 0x0e2e;
}

function hasThaiStartBoundary(haystack: readonly string[], start: number, needle: readonly string[]): boolean {
  if (start === 0) return true;
  const first = needle[0];
  if (first === undefined || !isThaiConsonant(first)) return true;
  return !isThaiLeadingVowel(haystack[start - 1]!);
}

function findMatches(chars: readonly string[], compiled: Compiled): RiskMatch[] {
  const n = chars.length;
  // First collect every `except` span [start, end): a risk word wholly inside one is canceled, while any risk word
  // outside it (or extending beyond it) still counts.
  const exceptSpans: [number, number][] = [];
  for (const ex of compiled.excepts) {
    const len = ex.chars.length;
    if (len === 0 || len > n) continue;
    for (let pos = 0; pos <= n - len; pos++) {
      if (!matchesAt(chars, pos, ex.chars)) continue;
      if (!ex.unspaced && !hasWordBoundaries(chars, pos, pos + len)) continue;
      if (ex.unspaced && !hasThaiStartBoundary(chars, pos, ex.chars)) continue;
      exceptSpans.push([pos, pos + len]);
    }
  }

  // Match risk words longest first so a longer compound (such as ถอนการติดตั้ง or ยกเลิกคำสั่งซื้อ) claims its span
  // and keeps shorter substrings inside it (ถอน, สั่งซื้อ, ซื้อ) from matching separately.
  const claimed = new Uint8Array(n);
  const found: { match: RiskMatch; rank: number; pos: number }[] = [];
  for (const entry of compiled.words) {
    const len = entry.chars.length;
    if (len === 0 || len > n) continue;
    for (let pos = 0; pos <= n - len; pos++) {
      if (!matchesAt(chars, pos, entry.chars)) continue;
      const end = pos + len;
      if (!entry.unspaced && !hasWordBoundaries(chars, pos, end)) continue;
      if (entry.unspaced && !hasThaiStartBoundary(chars, pos, entry.chars)) continue;
      let overlap = false;
      for (let k = pos; k < end; k++) {
        if (claimed[k]) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;
      const canceled = exceptSpans.some(([ea, eb]) => ea <= pos && end <= eb);
      if (canceled) continue;
      for (let k = pos; k < end; k++) claimed[k] = 1;
      found.push({
        match: { word: entry.word, class: entry.class, lang: entry.lang },
        rank: entry.rank,
        pos,
      });
    }
  }
  found.sort((a, b) => a.rank - b.rank || a.pos - b.pos);
  const seen = new Set<string>();
  const out: RiskMatch[] = [];
  for (const f of found) {
    const key = `${f.match.class}\0${f.match.lang}\0${f.match.word}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(f.match);
    }
  }
  return out;
}

/** Whether every word of `lowerNorm` is on the `plain` list, with no unlisted word, digit or currency symbol. */
function isAllPlain(lowerNorm: string, compiled: Compiled): boolean {
  const tokens: { text: string; ascii: boolean }[] = [];
  let cur = "";
  let curAscii: boolean | null = null;

  const flush = () => {
    if (cur.length > 0 && curAscii !== null) {
      tokens.push({ text: cur, ascii: curAscii });
      cur = "";
      curAscii = null;
    }
  };

  for (const ch of lowerNorm) {
    const cp = ch.codePointAt(0)!;
    if (ch === " " || isBenignPunctuation(ch)) {
      flush();
      continue;
    }
    const isAsciiLower = cp >= 0x61 && cp <= 0x7a;
    if (isAsciiLower) {
      if (curAscii === false) flush();
      cur += ch;
      curAscii = true;
      continue;
    }
    // Unspaced supported scripts (Thai, Hiragana, Katakana, CJK, Hangul), with no digits or currency symbols.
    if (isSupportedScriptLetter(cp)) {
      if (curAscii === true) flush();
      cur += ch;
      curAscii = false;
      continue;
    }
    // Any digit, currency symbol, or unexpected character refuses `plain`.
    return false;
  }
  flush();

  if (tokens.length === 0) return false;

  // Verify every token: English tokens by exact phrase/word match, unspaced tokens by complete character partition.
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (tok.ascii) {
      let matched = 0;
      for (const phrase of compiled.enPlainPhrases) {
        if (i + phrase.length > tokens.length) continue;
        let ok = true;
        for (let k = 0; k < phrase.length; k++) {
          const t = tokens[i + k]!;
          if (!t.ascii || t.text !== phrase[k]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          matched = phrase.length;
          break;
        }
      }
      if (matched === 0) return false;
      i += matched;
    } else {
      const chars = Array.from(tok.text);
      const dp = new Uint8Array(chars.length + 1);
      dp[0] = 1;
      for (let pos = 0; pos < chars.length; pos++) {
        if (!dp[pos]) continue;
        for (const w of compiled.unspacedPlain) {
          if (matchesAt(chars, pos, w)) dp[pos + w.length] = 1;
        }
      }
      if (!dp[chars.length]) return false;
      i += 1;
    }
  }
  return true;
}

/** Classifies a single control by its name and optional accessibility role and subrole.
 *
 *  Order:
 *  1. Empty name -> `unknown`.
 *  2. Any risk word matched (after `except` phrases cancel their own spans, longest word first) -> strictest class
 *     leads, and all matches are kept. Checked before the unlisted-script check so appending a foreign character cannot
 *     downgrade a matched risk class to `unknown`.
 *  3. Letters of an unlisted script or stray uncomposed combining marks -> `unknown` (never `plain`, even on a tab).
 *  4. Structural plain role (tab, menu opening a menu, scroll bar, row, disclosure triangle) -> `plain`.
 *  5. Every word of the name is on the `plain` list -> `plain`.
 *  6. Anything else -> `unknown`. */
export function classify(
  name: string,
  role = "",
  subrole = "",
  spec: RiskSpec = DEFAULT_SPEC,
): RiskVerdict {
  const norm = normalize(name);
  if (norm.length === 0) return { risk: "unknown", matches: [] };

  const compiled = compile(spec);
  const lower = asciiLower(norm);
  const chars = Array.from(lower);

  const matches = findMatches(chars, compiled);
  if (matches.length > 0) {
    return { risk: matches[0]!.class, matches };
  }

  if (hasUnlistedScript(norm)) {
    return { risk: "unknown", matches: [] };
  }

  const r = asciiLower(role.trim());
  const sr = asciiLower(subrole.trim());
  if ((r.length > 0 && compiled.plainRoles.has(r)) || (sr.length > 0 && compiled.plainSubroles.has(sr))) {
    return { risk: "plain", matches: [] };
  }

  if (isAllPlain(lower, compiled)) {
    return { risk: "plain", matches: [] };
  }

  return { risk: "unknown", matches: [] };
}

/** Classifies a menu path (such as ["File", "Print…"] or ["Payment", "Confirm"]). Any risk word anywhere along the
 *  path leads by strictness; an unlisted script anywhere returns `unknown`; otherwise the leaf item is judged as a
 *  leaf menu item (`AXMenuItem`). */
export function classifyMenu(path: readonly string[], spec: RiskSpec = DEFAULT_SPEC): RiskVerdict {
  if (path.length === 0) return { risk: "unknown", matches: [] };
  const compiled = compile(spec);
  const allMatches: { match: RiskMatch; rank: number; seg: number }[] = [];
  let unlisted = false;
  let hasEmpty = false;

  for (let s = 0; s < path.length; s++) {
    const norm = normalize(path[s]!);
    if (norm.length === 0) {
      hasEmpty = true;
      continue;
    }
    const lower = asciiLower(norm);
    const segMatches = findMatches(Array.from(lower), compiled);
    for (const m of segMatches) {
      allMatches.push({ match: m, rank: compiled.orderRank.get(m.class) ?? spec.order.length, seg: s });
    }
    if (hasUnlistedScript(norm)) unlisted = true;
  }

  if (allMatches.length > 0) {
    allMatches.sort((a, b) => a.rank - b.rank || a.seg - b.seg);
    const seen = new Set<string>();
    const out: RiskMatch[] = [];
    for (const x of allMatches) {
      const key = `${x.match.class}\0${x.match.lang}\0${x.match.word}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(x.match);
      }
    }
    return { risk: out[0]!.class, matches: out };
  }
  if (hasEmpty || unlisted) return { risk: "unknown", matches: [] };

  return classify(path[path.length - 1]!, "AXMenuItem", "", spec);
}
