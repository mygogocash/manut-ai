// manut's one masker for token-like text (`ghp_…`, `glpat-…`, `sk-…`, `xoxb-…`, `AKIA…`, `token=…`, and since item 113 private key
// blocks, provider-prefixed keys, JSON web tokens, credentials in HTTP headers, `password:` in YAML and JSON, the password of
// `scheme://user:pass@host`, quoted `KEY="…"` and `--password value`). The patterns live in secrets.json beside this file, which
// the desktop shell (mask.rs mask_secrets, mask_command) reads too, so every surface masks the same strings the same way: what a
// phone is shown, a skill bundle before it is published, the keys counted in Kit's changes, and on the API what Buddy's chat
// sends a model and keeps (apps/api/src/chat.ts). It is a package (item 102l-1) so the desktop and the API's Worker share this
// one file, and neither reaches into the other's source.
//
// Two forms (item 117). `maskSecrets` is for text that never runs. `maskCommand` is for what an approval shows: a person decides
// on it, so it never hides anything the shell would act on (secrets.json's `about` says how).
import spec from "./secrets.json";

/** A pattern of secrets.json with `{names}` and `{prefixes}` filled in, global, with its own flags. */
const compile = (pattern: string, flags = ""): RegExp => new RegExp(pattern.replaceAll("{names}", spec.names).replaceAll("{prefixes}", spec.prefixes), `g${flags}`);

/** The text a masked secret becomes (`••••`, secrets.json `mask`), so a caller can tell what the masker hid. */
export const MASK: string = spec.mask;

// secrets.json's rows are arrays of mixed strings and numbers to TypeScript, so the casts below say which field is which, as the
// file's `about` documents; the shared table's tests (test/secrets.test.ts, and the shell's) run every row.

/** Each `whole` pattern, and its kind: `word` (its match must stand alone as a word), `block` (a private key block, which a
 *  command masks through `BLOCKS` instead), or none. */
const WHOLE = spec.whole.map((e) => [compile(e[0] as string, e[1] as string), (e[2]) ?? ""] as const);
/** A command's private key blocks: [pattern with (BEGIN)(body)(END) groups, whether it is the form with no END]. */
const BLOCKS = spec.blocks.map((e) => [compile(e[0] as string, (e[2]) ?? ""), e[1] === "unended"] as const);
/** The line break a block's body starts with, which goes before its mask line, so a block whose lines end in `\r\n` keeps
 *  its shape (item 205a). Every `blocks` body starts with one; `\n` stands in should one not. */
const BLOCK_BREAK = new RegExp(spec.blockBreak);
const blockBreak = (body: string): string => BLOCK_BREAK.exec(body)?.[0] ?? "\n";
const BLOCK_BEGIN = new RegExp(spec.blockBegin);
const BLOCK_END = new RegExp(spec.blockEnd);
/** The same markers read from a place on (`lastIndex`, set before each use) and found all along a line, for `keyBlockBegin`. */
const BLOCK_BEGIN_FROM = new RegExp(spec.blockBegin, "g");
const BLOCK_END_ALL = new RegExp(spec.blockEnd, "g");

/** A word of a command as the shell splits it, and where it is in the command (`from` up to `to`). */
interface Word {
  text: string;
  from: number;
  to: number;
}

/** A command read as the shell reads it (item 121): its words, and for each character whether a key block there is data
 *  that is only written out, so it may be masked. */
interface Reading {
  words: Word[];
  data: boolean[];
}

/** The terminator a heredoc's word names, and whether it was quoted (then nothing in the body runs): a plain word, a word
 *  in one pair of single or double quotes, or a word after one backslash, each with the carriage return a line ending in
 *  `\r\n` leaves on it. The shell reads that `\r` as part of the word, and finds it again at the end of the terminator's
 *  line, so a command written with `\r\n` line ends is read as it runs (item 205a). Any other form is not read (null). */
function heredocWord(w: string): { word: string; quoted: boolean } | null {
  if (/^[A-Za-z0-9_.-]+\r?$/.test(w)) return { word: w, quoted: false };
  const m = /^(?:'([^']*)'|"([^"\\$`]*)"|\\([A-Za-z0-9_.-]+))(\r?)$/.exec(w);
  const word = m?.[1] ?? m?.[2] ?? m?.[3];
  return word === undefined ? null : { word: word + (m?.[4] ?? ""), quoted: true };
}

/** A command read as the shell reads it (item 121). Words part at a blank; `;`, `&`, `|`, `(`, `)`, `<`, `>` and a line break
 *  are words of their own; a quote (`'…'`, `"…"`, `$'…'`) or a backslash keeps what it covers in its word; a `#` that starts
 *  a word starts a comment, one word to its line's end; `<<` (not a here-string's `<<<`) takes the next word as a heredoc's
 *  terminator, and after its line the body is one word up to the terminator line, which is another.
 *
 *  `data` marks what a key block may be masked in: the inside of a quoted string or a heredoc's body that belongs to the
 *  command's first simple command, when that command's first word is one that only writes its input out (secrets.json
 *  `sinks`) and nothing in the command could run what it writes (no `|`, `(` or `)` anywhere). Nothing is data from the first
 *  thing this reading cannot follow on: a substitution (`` ` ``, `$(`, `${`), arithmetic (`$[`, `((`), a heredoc word it
 *  cannot read; nor in an unquoted heredoc's body from its first `$(`, `${`, backtick or backslash, which the shell acts on. */
function lex(text: string): Reading {
  const n = text.length;
  const words: Word[] = [];
  const commands: (string | null)[] = [null];
  const regions: { from: number; to: number; command: number }[] = [];
  let until = n;
  let piped = false;
  let start = -1;
  let quote: string | null = null;
  let opened = 0;
  let plain = -1;
  let wanted: boolean | null = null;
  let heredocs: { word: string; quoted: boolean; dash: boolean; command: number }[] = [];
  const command = () => commands.length - 1;
  const stop = (at: number) => {
    until = Math.min(until, at);
  };
  const push = (from: number, to: number) => words.push({ text: text.slice(from, to), from, to });
  const end = (to: number) => {
    if (start < 0) return;
    const w = text.slice(start, to);
    push(start, to);
    if (wanted !== null) {
      const h = heredocWord(w);
      if (h) heredocs.push({ ...h, dash: wanted, command: command() });
      else stop(start);
      wanted = null;
    } else if (commands[command()] === null) commands[command()] = w;
    start = -1;
  };
  const close = (at: number) => {
    regions.push({ from: opened, to: at, command: command() });
    quote = null;
  };
  // the heredocs begun on the line that ended at `from`, in order: each body one word, its terminator line another
  const bodies = (from: number): number => {
    let at = from;
    for (const h of heredocs) {
      const body = at;
      let term = -1;
      let termEnd = n;
      while (at < n) {
        const nl = text.indexOf("\n", at);
        const lineEnd = nl < 0 ? n : nl;
        const line = text.slice(at, lineEnd);
        if ((h.dash ? line.replace(/^\t+/, "") : line) === h.word) {
          term = at;
          termEnd = lineEnd;
          break;
        }
        at = lineEnd + 1;
      }
      const bodyEnd = term < 0 ? n : term;
      push(body, bodyEnd);
      const acts = h.quoted ? -1 : text.slice(body, bodyEnd).search(/[`\\]|\$[({[]/);
      regions.push({ from: body, to: acts < 0 ? bodyEnd : body + acts, command: h.command });
      if (term < 0) return n;
      push(term, termEnd);
      at = termEnd + 1;
    }
    return Math.min(at, n);
  };
  for (let i = 0; i < n; i++) {
    const c = text.charAt(i);
    if (quote === "'") {
      if (c === "'") close(i);
      continue;
    }
    if (quote) {
      if (c === "\\") i++;
      else if (quote === "$'" ? c === "'" : c === '"') close(i);
      else if (quote === '"' && (c === "`" || (c === "$" && (text[i + 1] === "(" || text[i + 1] === "{")))) stop(i);
      continue;
    }
    if (c === "\\") {
      if (start < 0) start = i;
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      if (start < 0) start = i;
      quote = c === "'" && plain === i - 1 && text[i - 1] === "$" ? "$'" : c;
      opened = i + 1;
      continue;
    }
    if (c === "`" || (c === "$" && "({[".includes(text[i + 1] ?? "x")) || (c === "(" && text[i + 1] === "(")) stop(i);
    if (c === " " || c === "\t") {
      end(i);
    } else if (c === "#" && start < 0) {
      const nl = text.indexOf("\n", i);
      push(i, nl < 0 ? n : nl);
      i = (nl < 0 ? n : nl) - 1;
    } else if (c === "<" || c === ">") {
      end(i);
      if (wanted !== null) stop(i);
      if (c === "<" && text[i + 1] === "<" && text[i - 1] !== "<" && text[i + 2] !== "<") {
        const dash = text[i + 2] === "-";
        push(i, i + (dash ? 3 : 2));
        wanted = dash;
        i += dash ? 2 : 1;
      } else push(i, i + 1);
    } else if (";&|()\n".includes(c)) {
      end(i);
      if (wanted !== null) stop(i);
      wanted = null;
      push(i, i + 1);
      if (c === "|" || c === "(" || c === ")") piped = true;
      commands.push(null);
      if (c === "\n" && heredocs.length) {
        i = bodies(i + 1) - 1;
        heredocs = [];
      }
    } else {
      if (start < 0) start = i;
      plain = i;
    }
  }
  end(n);
  const data: boolean[] = Array.from({ length: n }, () => false);
  const first = commands.findIndex((w) => w !== null);
  const firstWord = commands[first];
  if (!piped && typeof firstWord === "string" && spec.sinks.includes(firstWord)) {
    for (const r of regions) if (r.command === first) for (let k = r.from; k < Math.min(r.to, until); k++) data[k] = true;
  }
  return { words, data };
}

/** The words of a command as the shell splits it (`lex`). */
export function shellWords(text: string): string[] {
  return lex(text).words.map((w) => w.text);
}

/** Whether `after` is the word `before` (which starts at `from` in its command) with each mask standing for a run of one or
 *  more of its characters, every one of which `free` allows, and everything else equal. */
function aligned(before: string, from: number, after: string, free: (at: number) => boolean): boolean {
  if (before === after) return true;
  const pieces = after.split(spec.mask);
  const head = pieces[0];
  if (head === undefined || pieces.length === 1 || pieces.length > 64 || !before.startsWith(head)) return false;
  const failed = new Set<number>();
  const rest = (i: number, at: number): boolean => {
    const key = i * (before.length + 1) + at;
    if (failed.has(key)) return false;
    const next = pieces[i];
    if (next === undefined) return false;
    const last = i === pieces.length - 1;
    for (let end = at + 1; end <= before.length && free(from + end - 1); end++) {
      if (before.startsWith(next, end) && (last ? end + next.length === before.length : rest(i + 1, end + next.length))) return true;
    }
    failed.add(key);
    return false;
  };
  return rest(1, head.length);
}

/** Whether `after` splits into the same shell words as `before`, as many and each the same, or with masks standing for
 *  characters `free` allows in `before` (given `before`'s reading). */
function shaped(before: string, after: string, free: (reading: Reading) => (at: number) => boolean): boolean {
  const a = lex(before);
  const b = lex(after);
  const ok = free(a);
  return a.words.length === b.words.length && a.words.every((w, i) => {
    const twin = b.words[i];
    return twin !== undefined && aligned(w.text, w.from, twin.text, ok);
  });
}

/** The structural check of what an approval shows (item 121): `after` splits into exactly `before`'s shell words, each the
 *  same or with only a key's part masked, a run that holds no character the command form stops at (secrets.json `shell`). */
export function sameShape(before: string, after: string): boolean {
  return shaped(before, after, () => (k) => !stops(before, k));
}

/** Where a marker of a private key block is in a text: from its first character up to the one after its last. */
export interface MarkerAt {
  from: number;
  to: number;
}

/** Where in `line` the BEGIN marker of the private key block it opens is (secrets.json `blockBegin`): the first one after the
 *  line's last END marker (`blockEnd`), so the lines after it are its body. A line may hold whole blocks, their line ends
 *  escaped as in a JSON value, and then begin another, whose body follows on the next lines; reading only its first BEGIN
 *  marker, which the END after it refused, left that block's body to show as it streamed. The twin of the shell's
 *  `mask::key_block_begin`: a running turn's words find their key blocks by it, in the shell and in the desktop's stand-in
 *  core (crpm9a). */
export function keyBlockBegin(line: string): MarkerAt | null {
  let from = 0;
  for (const end of line.matchAll(BLOCK_END_ALL)) from = (end.index ?? 0) + end[0].length;
  // read from there with the whole line around it, as the shell's `find_at` does, so a pattern that looks behind still sees it
  BLOCK_BEGIN_FROM.lastIndex = from;
  const m = BLOCK_BEGIN_FROM.exec(line);
  return m ? { from: m.index, to: m.index + m[0].length } : null;
}

/** Where in `text` the first END marker of a private key block is (secrets.json `blockEnd`): the twin of `mask::key_block_end`. */
export function keyBlockEnd(text: string): MarkerAt | null {
  const m = BLOCK_END.exec(text);
  return m ? { from: m.index, to: m.index + m[0].length } : null;
}

/** Whether the block that ends its base64 lines at `from` in `text` has no END of its own: none before the next BEGIN. */
function unended(text: string, from: number): boolean {
  const rest = text.slice(from);
  const next = rest.search(BLOCK_BEGIN);
  return !BLOCK_END.test(next < 0 ? rest : rest.slice(0, next));
}
const SPLIT = spec.split.map(([p, n]) => [new RegExp(p as string, "g"), n as number] as const);
const TOKENS = compile(spec.tokens);
const WORD = compile(spec.word);
const NAMES_RE = new RegExp(spec.names, "i");
const KEPT = spec.kept.map(([p, f]) => {
  const pattern = p ?? "";
  const rx = compile(pattern, f);
  // Pre-check required literals / `{names}` to avoid quadratic regex backtracking on long non-matching text.
  const required: readonly string[] = pattern.includes("://") && pattern.includes("(@)") ? ["://", "@"] : [];
  const needsNames = pattern.includes("{names}");
  return [rx, required, needsNames] as const;
});
const ASSIGNED = compile(spec.assigned, "i");
const EDGE = new RegExp(spec.edge);
const NEEDS = new RegExp(spec.needs);
const EXACT = new RegExp(spec.exact);
const WORDLIKE = new RegExp(spec.wordlike);
const NAMED = new RegExp(spec.named);
const RUN = new RegExp(spec.run, "g");
const PREFIX = new RegExp(`^${spec.prefixes}`);
const SHELL = new RegExp(spec.shell);
/** The characters that do not show, or that reorder what does (secrets.json `hidden`, item 121). */
const HIDDEN_CLASS = `[${spec.hidden.map(([a, b]) => `\\u{${a}}-\\u{${b}}`).join("")}]`;
const HIDDEN = new RegExp(HIDDEN_CLASS, "u");
const HIDDEN_ALL = new RegExp(HIDDEN_CLASS, "gu");

/** `text` with every character that does not show, or that reorders what does, replaced by a visible mark (`⟨U+202E⟩`),
 *  so a direction override or a zero-width character can neither hide nor reorder what an ask shows (item 121). Every
 *  surface that shows an ask's command or text runs it: the card, the phone, Home, Needs you, a notification. */
export function revealHidden(text: string): string {
  // A match of HIDDEN_ALL is one code point, never empty, so `codePointAt(0)` always has one to give.
  return text.replace(HIDDEN_ALL, (c) => spec.hiddenMark.replace("{hex}", c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")));
}

/** Whether the character at `k` of `text` (a UTF-16 index) is one a masked value in a command stops at: the command form's
 *  `shell` characters, or one that does not show. */
const stops = (text: string, k: number): boolean => SHELL.test(text.charAt(k)) || HIDDEN.test(String.fromCodePoint(text.codePointAt(k) ?? 0));
const REF = new RegExp(spec.ref);
const PLAIN = new RegExp(spec.plain, "i");

/** Whether a named value is a key at all: not a reference (`${DB_PASSWORD}`, `` `Bearer ${token}` ``) and not a word that says
 *  there is none (`Token: none`), which are ordinary text and stay as they are (item 117). */
const aKey = (value: string): boolean => !REF.test(value) && !PLAIN.test(value);

/** A replacer's last two arguments: where the match is, and the text it was found in. */
type At = [offset: number, text: string];
const at = (args: unknown[]): At => [args[args.length - 2] as number, args[args.length - 1] as string];

/** Whether `m`, found at `offset` in `text`, stands alone: no letter, digit, `_` or `-` glued to either side, so a token
 *  inside a longer name (`build-sk-…`) is the name's and stays. */
const alone = (m: string, [offset, text]: At): boolean => !EDGE.test(text.charAt(offset - 1)) && !EDGE.test(text.charAt(offset + m.length));

/** Whether a `tokens` match has a key's shape: a provider's exact shape and length, or a capital or a digit after its
 *  prefix, and for `sk-`, which CSS classes and names start with too, one of the named forms or a long run of letters and
 *  digits holding one. */
function keyShaped(m: string): boolean {
  if (EXACT.test(m)) return true;
  if (WORDLIKE.test(m)) return NAMED.test(m) || (m.match(RUN) ?? []).some((r) => NEEDS.test(r));
  return NEEDS.test(m.replace(PREFIX, ""));
}

/** How much of a value may be masked in a command: up to the first character it stops at (`stops`), 0 when it starts with
 *  one. */
const upTo = (value: string): number => {
  for (let i = 0; i < value.length; i++) if (stops(value, i)) return i;
  return value.length;
};

/** Whether `m`, found at `offset` in `text`, is part of a path: it holds a `/` or touches one. In a command such a word
 *  names a program or a file (`./whsec_…/deploy.sh`, `rm -rf ./npm_…`), so it is shown (item 121). */
const inPath = (m: string, [offset, text]: At): boolean => m.includes("/") || text.charAt(offset - 1) === "/" || text.charAt(offset + m.length) === "/";

/** A stretch of a text: from its first UTF-16 unit up to the one after its last. */
export interface MaskSpan {
  from: number;
  to: number;
}

/** One replacement a pass makes: the units `from` up to `to` of the text it read, what stands there after it, and where in that the
 *  mask the pass wrote starts. */
type Edit = readonly [from: number, to: number, put: string, own: number];

/** What a pass makes of one match: the mask, with what it keeps of the match before it and after it; or, as `null`, the match as it
 *  is. Every pass writes at most one mask in a match, so where it stands is known exactly and never read back from the text. */
type Put = readonly [before: string, after: string] | null;

/** A stretch of a text being masked, as `maskSpans` follows it through the passes (the shell's `Seg`, mask.rs): where it is in the
 *  text as it stands (`cur`) and the units of the text first handed in that it stands for (`orig`). The stretches cover the text end
 *  to end, and a `masked` one is a mask some pass wrote. */
interface Seg {
  cur: readonly [number, number];
  orig: readonly [number, number];
  masked: boolean;
}

/** The character that ends at `end` in `s`: a surrogate pair's code point, or the one unit there. */
function pointBefore(s: string, end: number): number {
  const low = s.charCodeAt(end - 1);
  if (low >= 0xdc00 && low <= 0xdfff && end >= 2) {
    const high = s.charCodeAt(end - 2);
    if (high >= 0xd800 && high <= 0xdbff) return (high - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000;
  }
  return low;
}

/** How many leading units `a` and `b` share, in whole characters (the shell's `common_prefix`). */
function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length) {
    const c = a.codePointAt(i)!;
    if (c !== b.codePointAt(i)) break;
    i += c > 0xffff ? 2 : 1;
  }
  return i;
}

/** How many trailing units `a` and `b` share, in whole characters (the shell's `common_suffix`). */
function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length) {
    const c = pointBefore(a, a.length - n);
    if (c !== pointBefore(b, b.length - n)) break;
    n += c > 0xffff ? 2 : 1;
  }
  return n;
}

/** The first index of `segs` (in order) that `before` does not hold for: Rust's `partition_point`. */
function firstNot(segs: readonly Seg[], before: (s: Seg) => boolean): number {
  let lo = 0;
  let hi = segs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (before(segs[mid]!)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** `segs` after a pass made `edits` in `t` (the shell's `follow`, step for step). A replacement keeps what it framed (`token=` before
 *  a masked value, a quote after it), so each is narrowed to the part it changed: the units before and after that it left as they
 *  were, but never into the mask it wrote, whose place the pass gave (`own`). The part it changed becomes one masked stretch standing
 *  for every original unit under it. Where that part starts or ends inside an earlier mask, it takes the whole of what that mask stood
 *  for, so a span only ever grows. */
function follow(segs: readonly Seg[], t: string, edits: readonly Edit[], mask: string): Seg[] {
  // where a place in `t` is in the original: inside a mask, its start for a change's start and its end for a change's end
  const origAt = (pos: number, start: boolean): number => {
    const s = segs[Math.min(firstNot(segs, (x) => x.cur[1] < pos), segs.length - 1)]!;
    if (!s.masked) return s.orig[0] + Math.min(pos - s.cur[0], s.orig[1] - s.orig[0]);
    return pos === s.cur[0] || (start && pos < s.cur[1]) ? s.orig[0] : s.orig[1];
  };
  const out: Seg[] = [];
  // the stretches of `t` from `from` up to `to` as they were, placed `shift` units on
  const copy = (from: number, to: number, shift: number): void => {
    for (let k = firstNot(segs, (x) => x.cur[1] <= from); k < segs.length && segs[k]!.cur[0] < to; k++) {
      const s = segs[k]!;
      const lo = Math.max(s.cur[0], from);
      const hi = Math.min(s.cur[1], to);
      // a mask a change took part of: what it stood for went with the change
      const part: readonly [number, number] = lo > s.cur[0] ? [s.orig[1], s.orig[1]] : [s.orig[0], s.orig[0]];
      const orig = !s.masked ? ([s.orig[0] + (lo - s.cur[0]), s.orig[0] + (hi - s.cur[0])] as const) : lo === s.cur[0] && hi === s.cur[1] ? s.orig : part;
      out.push({ cur: [lo + shift, hi + shift], orig, masked: s.masked });
    }
  };
  let shift = 0;
  let pos = 0;
  for (const [from, to, put, own] of edits) {
    const was = t.slice(from, to);
    if (was === put) continue;
    // The units the pass kept before and after its own mask that are as they were stay out of the change, and its mask never does. The
    // mask's place is the one the pass wrote it at: read from the text, a mask that was there already looked the same, whether an
    // earlier pass wrote it or the words held the bullets (`curl •••• -u user:demo` masked from its first bullets on, CodeRabbit on
    // #1092).
    const p = Math.min(commonPrefix(was, put), own);
    const q = Math.min(commonSuffix(was.slice(p), put.slice(p)), Math.max(0, put.length - own - mask.length));
    const a = from + p;
    const b = to - q;
    const n = put.length - p - q;
    copy(pos, a, shift);
    out.push({ cur: [a + shift, a + shift + n], orig: [origAt(a, true), origAt(b, false)], masked: true });
    shift += n - (b - a);
    pos = b;
  }
  copy(pos, t.length, shift);
  return out;
}

/** A text through `maskSecrets`' passes, with, when asked for, where each part of it came from (the shell's `Track`). */
class Track {
  text: string;
  segs: Seg[] | null;

  constructor(text: string, spans: boolean) {
    this.text = text;
    this.segs = spans ? [{ cur: [0, text.length], orig: [0, text.length], masked: false }] : null;
  }

  /** One pass: each match of `rx` replaced by what `f` makes of it, given its groups and then where it is and the text, as
   *  `replace` gives them (`f` reads the text as it stood before the pass). */
  pass(rx: RegExp, f: (m: string, args: unknown[]) => Put): void {
    const t = this.text;
    const edits: Edit[] = [];
    this.text = t.replace(rx, (m: string, ...args: unknown[]) => {
      const kept = f(m, args);
      if (!kept) return m;
      const put = `${kept[0]}${spec.mask}${kept[1]}`;
      const offset = args[args.length - 2] as number;
      if (this.segs) edits.push([offset, offset + m.length, put, kept[0].length]);
      return put;
    });
    if (this.segs) this.segs = follow(this.segs, t, edits, spec.mask);
  }
}

/** `text`'s `whole` matches masked; in a command (`command`), not a key block, which `BLOCKS` masked first, nor a word that
 *  is part of a path. */
function maskWhole(tr: Track, command = false): void {
  for (const [rx, kind] of WHOLE) {
    if (command && kind === "block") continue;
    tr.pass(rx, (m, args) => (kind === "word" && (!alone(m, at(args)) || (command && inPath(m, at(args)))) ? null : ["", ""]));
  }
}

/** A `split` match: the prefix and the body's pieces up to exactly `n` token characters become `••••` (the pieces
 *  after stay); left as it is (`null`) when the pieces do not make exactly `n` at the end of one. */
function splitToken(body: string, n: number): Put {
  let k = 0;
  for (let i = 0; i < body.length; i++) {
    if (/\s/.test(body.charAt(i))) continue;
    if (++k === n) return i + 1 === body.length || /\s/.test(body.charAt(i + 1)) ? ["", body.slice(i + 1)] : null;
  }
  return null;
}

/** `text` with every token-like string replaced by `••••`. A secret with a name keeps its name and what frames it
 *  (`token=••••`, `"password": "••••"`, `Authorization: Bearer ••••`, `scheme://user:••••@host`); a `ghp_…` or
 *  `glpat-…` broken over lines is taken by its known length, in any letter case. For text that never runs: what an
 *  approval shows goes through `maskCommand`. */
export function maskSecrets(text: string): string {
  return masked(text, false).text;
}

/** The ranges of `text`, in UTF-16 units, that `maskSecrets` replaces, in order and never overlapping: replacing each with the mask
 *  gives `maskSecrets`' text exactly (the shell's `mask::mask_spans`, step for step). A masker that joins them to ranges of its own
 *  reads them, so it masks everything this masks, each part with all of the text around it in reach: the stand-in core's running
 *  turn joins them to a key block's body (crpm9a). */
export function maskSpans(text: string): MaskSpan[] {
  return masked(text, true).spans;
}

/** `maskSecrets`' text and, with `spans`, `maskSpans`' ranges, from the one run of the passes, so the two cannot drift. */
function masked(text: string, spans: boolean): { text: string; spans: MaskSpan[] } {
  const tr = new Track(text, spans);
  maskWhole(tr);
  for (const [rx, n] of SPLIT) tr.pass(rx, (_, [body]) => splitToken(body as string, n));
  tr.pass(TOKENS, (m, args) => (alone(m, at(args)) && keyShaped(m) ? ["", ""] : null));
  let hasNames: boolean | null = null;
  const textHasNames = () => (hasNames ??= NAMES_RE.test(tr.text));
  for (const [rx, required, needsNames] of KEPT) {
    if (needsNames && !textHasNames()) continue;
    if (required.some((lit) => !tr.text.includes(lit))) continue;
    tr.pass(rx, (_, [before, secret, after]) => (aKey(secret as string) ? [before as string, after as string] : null));
  }
  if (textHasNames()) {
    tr.pass(ASSIGNED, (m, [name]) => (aKey(m.slice((name as string).length + 1)) ? [`${name as string}=`, ""] : null));
  }
  return { text: tr.text, spans: (tr.segs ?? []).filter((s) => s.masked).map((s) => ({ from: s.orig[0], to: s.orig[1] })) };
}

/** One line of a command, masked as `maskCommand` says. A value that already holds the mask (a key block's) is left as it is. */
function commandLine(line: string): string {
  const whole = new Track(line, false);
  maskWhole(whole, true);
  line = whole.text;
  line = line.replace(WORD, (m: string, ...args: unknown[]) => (alone(m, at(args)) && !inPath(m, at(args)) && keyShaped(m) ? spec.mask : m));
  const hasNames = NAMES_RE.test(line);
  for (const [rx, required, needsNames] of KEPT) {
    if (needsNames && !hasNames) continue;
    if (required.some((lit) => !line.includes(lit))) continue;
    line = line.replace(rx, (m: string, before: string, secret: string, after: string) => {
      const n = aKey(secret) && !secret.includes(spec.mask) ? upTo(secret) : 0;
      return n ? `${before}${spec.mask}${secret.slice(n)}${after}` : m;
    });
  }
  if (!hasNames) return line;
  return line.replace(ASSIGNED, (m: string, name: string) => {
    const value = m.slice(name.length + 1);
    const n = aKey(value) && !value.includes(spec.mask) ? upTo(value) : 0;
    return n ? `${name}=${spec.mask}${value.slice(n)}` : m;
  });
}

/** `text`'s private key blocks whose body holds only key lines (base64, or a PEM header such as `Proc-Type: 4,ENCRYPTED`),
 *  where the whole block is data a writer only writes out (`lex`): its BEGIN and END lines stay, its body is one mask line. */
function maskBlocks(text: string): string {
  if (!text.includes("PRIVATE KEY")) return text;
  for (const [rx, open] of BLOCKS) {
    const { data } = lex(text);
    text = text.replace(rx, (m: string, begin: string, body: string, end: string, offset: number, whole: string) => {
      const inData = data.slice(offset, offset + m.length).every(Boolean);
      return (open && !unended(whole, offset + m.length)) || !inData ? m : `${begin}${blockBreak(body)}${spec.mask}${end}`;
    });
  }
  return text;
}

/** What an approval shows of a command (item 121). */
export interface ShownCommand {
  /** The command with its keys masked; or the command as it is, when masking it could change what it seems to do. */
  text: string;
  /** The masked line would not split into the command's own shell words, or the command already holds the mask's
   *  character, so a mask could not be told from it: it is shown as it is, and the person is told it may hold a key. */
  unmasked: boolean;
  /** It holds characters that do not show or that reorder what does, each replaced in `text` by a visible mark
   *  (`revealHidden`): the person is told it holds hidden characters. */
  hidden: boolean;
}

/** A command, or anything else an approval shows, with its keys masked and nothing else: a private key block whose body holds
 *  only key lines keeps its BEGIN and END lines and shows its body as one mask line, only where it is data a writer only
 *  writes out; then read line by line, so no other masked value spans a line; never joined across a blank, so a command's
 *  next word stays; and a masked value stops at the first blank, quote, `#`, glob character or character the shell acts on,
 *  which is shown with what follows it (item 117, item 121). Then the structural check: the masked command must split into
 *  exactly the command's shell words, each the same or with only a key's part masked, or the command is shown as it is
 *  (`unmasked`). What a person approves is then what runs, less the keys in it (the table's `command` rows, which the shell's
 *  twin runs too). */
export function showCommand(command: string): ShownCommand {
  const blocks = maskBlocks(command);
  const masked = blocks.split("\n").map(commandLine).join("\n");
  const sure =
    masked === command ||
    (!command.includes(spec.mask.charAt(0)) && shaped(command, blocks, (r) => (k) => r.data[k] === true) && sameShape(blocks, masked));
  const plain = sure ? masked : command;
  const text = revealHidden(plain);
  return { text, unmasked: !sure, hidden: text !== plain };
}

/** `showCommand`'s text: what an approval shows of a command. */
export function maskCommand(text: string): string {
  return showCommand(text).text;
}

export {
  auditStreamMaskerSpec,
  createStreamMasker,
  STREAM_MASK_HOLD_MAX,
  type StreamMasker,
  type StreamMaskerSpec,
} from "./stream";
