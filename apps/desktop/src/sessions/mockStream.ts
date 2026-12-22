// The stand-in core's twin of the shell's running-turn masker (`src-tauri/src/agent_chat/stream.rs`, item 221j; its settle and its
// limits, crpm9a), so the browser specs see a lane's window read a running turn's words as the app does. A read shows what the shared
// masker masks of the words as they are (`maskSpans`) and besides it the body of each private key block. The newest words stay
// unsettled, the masker's state, at most MOCK_STREAM_HOLD_MAX of them; older whole lines are settled as masked text only at a clean
// line end with MOCK_SETTLE_LINES whole lines after it, and with none in reach the hold expires: what it holds becomes one mask line
// and the stretch keeps nothing more until the answer starts again. Its limits are UTF-16 units, as the page measures text; the
// shell's are the same numbers of UTF-8 bytes.
import { keyBlockBegin, keyBlockEnd, MASK, maskSecrets, type MaskSpan, maskSpans } from "../lib/secrets";

/** The most masked words kept for one running turn, in UTF-16 units (the shell's `STREAM_MAX` is 64 KiB of UTF-8): past it the
 *  oldest whole lines go and the read says it was cut. */
export const MOCK_STREAM_MAX = 64 * 1024;
/** The fewest newest words a settle leaves unsettled (the shell's `STREAM_HOLD`): every line settled is masked with at least this
 *  much of what follows it. */
export const MOCK_STREAM_HOLD = 8 * 1024;
/** The most unsettled words (the shell's `STREAM_HOLD_MAX`): one past it the oldest are settled, or the hold expires. */
export const MOCK_STREAM_HOLD_MAX = 32 * 1024;
/** The fewest whole lines a settle leaves after the line end it settles at (the shell's `SETTLE_LINES`, whose test holds it on every
 *  shared pattern): no pattern but a key block's reads across more line ends, so nothing still to come can finish a masking across
 *  a settle with its first part settled out of reach (a `login` line, a line of spaces, then its `password`). */
export const MOCK_SETTLE_LINES = 4;
/** How many line ends a settle tries, newest first, before the hold expires. */
const SETTLE_TRIES = 32;

/** One running turn's words as the stand-in core keeps them in its process state. */
export interface MockStream {
  /** The turn's row id, and how many points of the turn started its answer again before these words. */
  turn_id: string;
  after: number;
  /** Masked words, settled: whole lines, and the mark of an expired hold. */
  settled: string;
  /** Newer words, not masked yet: the masker's state, read only through `shown`. */
  raw: string;
  /** Older words of the stretch went past MOCK_STREAM_MAX. */
  cut: boolean;
  /** The hold expired: the rest of the stretch is not kept. */
  closed: boolean;
}

/** The words of a running turn as `core_lane_stream` gives them, or null when it has said nothing since its answer last started. */
export interface MockStreamRead {
  text: string;
  cut: boolean;
}

/** A turn's words before it has said any, or after a message, a tool call or a question started its answer again (`after`). */
export function emptyStream(turnId: string, after: number): MockStream {
  return { turn_id: turnId, after, settled: "", raw: "", cut: false, closed: false };
}

/** Add a delta's words: nothing once the hold has expired, and past the hold's most a settle. */
export function pushStream(s: MockStream, text: string): MockStream {
  if (s.closed) return s;
  const next = { ...s, raw: s.raw + text };
  return next.raw.length > MOCK_STREAM_HOLD_MAX ? settle(next) : next;
}

/** The words as a window reads them: the settled lines and the held words masked whole, the newest MOCK_STREAM_MAX. */
export function readStream(s: MockStream): MockStreamRead | null {
  const text = s.settled + shown(s.raw);
  if (!text) return null;
  const [kept, cut] = newest(text, MOCK_STREAM_MAX);
  return { text: kept, cut: s.cut || cut };
}

/** A private key block in the words, from a line that opens one (`keyBlockBegin`): where its BEGIN marker is, where the lines of
 *  its body end, and where it ends (its END marker's end, or the end of the words while none has come). */
interface Block {
  from: number;
  markerEnd: number;
  body: number;
  end: number;
}

/** A private key block's body line, as the terminal reads one (`term_daemon/mask_stream.rs` `block_body`, the same pattern): base64,
 *  a PEM header or blank, with spaces or tabs before and after it, as most PEM readers ignore blanks at a line's end (CodeRabbit on
 *  #1092). The blanks after are read only after words of at least one character, so no two runs of blanks meet: they did around
 *  words that could be empty, and a line of 32 Ki blanks and a stray character was tried at every way to split it between them. */
const BODY = /^[ \t]*(?:(?:[A-Za-z0-9+/=]+|[A-Za-z][A-Za-z-]*: [A-Za-z0-9,-]+)[ \t]*)?\r?\n?$/;
/** Words that are all white space as the shell's `trim` reads it (Unicode's White_Space), which differs from JavaScript's `trim` at
 *  U+0085 and U+FEFF: such a line of a body is left as it is, any other is masked. */
const BLANK = /^[\t\n\v\f\r \u{85}\u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}]*$/u;

/** The lines of `text`, each with its line end, the last without one when the words have not ended it yet. */
function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** How many units of `line` come before the CRs and LFs that end it, found by walking back over them as the shell's
 *  `trim_end_matches` does. A pattern anchored at the end (`/[\r\n]+$/`) is tried again at each CR of a run inside the line, so a held
 *  line of 32 Ki units of such CRs took about 340 ms before its read was written; the walk costs the length of the line's end
 *  (CodeRabbit on #1092). Exported for its test. */
export function beforeLineEnd(line: string): number {
  let n = line.length;
  while (n > 0 && (line.charCodeAt(n - 1) === 0x0a || line.charCodeAt(n - 1) === 0x0d)) n -= 1;
  return n;
}

/** `spans` in order, with those that overlap or touch made one (the terminal's `merged`). */
function merged(spans: readonly MaskSpan[]): MaskSpan[] {
  const out: MaskSpan[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}

/** The private key blocks in `text`, oldest first: a line that is not part of a body ends one, and may open the next. */
function keyBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  if (!text.includes("PRIVATE KEY")) return blocks;
  // Every END marker, found in one walk of the words, so each block finds the first one after its marker's line by a search rather
  // than by reading the rest of the words again (CodeRabbit on #1092). A marker never holds a line end, so the first found from a
  // line on is the first `keyBlockEnd` finds there.
  const ends: MaskSpan[] = [];
  for (let from = 0; ; ) {
    const m = keyBlockEnd(text.slice(from));
    if (!m) break;
    ends.push({ from: from + m.from, to: from + m.to });
    from += m.to;
  }
  let at = 0;
  let inBody = false;
  for (const line of linesOf(text)) {
    const next = at + line.length;
    const last = blocks.at(-1);
    if (inBody && last && BODY.test(line)) {
      last.body = next;
    } else {
      inBody = false;
      const marker = keyBlockBegin(line);
      if (marker) {
        // the marker's own line has no END marker after it, so the end is looked for from the next line on
        const end = ends[firstFrom(ends, next)];
        blocks.push({ from: at + marker.from, markerEnd: at + marker.to, body: next, end: end ? end.to : text.length });
        inBody = true;
      }
    }
    at = next;
  }
  return blocks;
}

/** The first of `ends` (in order) that starts at `at` or later. */
function firstFrom(ends: readonly MaskSpan[], at: number): number {
  let lo = 0;
  let hi = ends.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ends[mid]!.from < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** `text` as a read shows it (the shell's `shown`): what the shared masker masks of it, read from the words as they are, and besides
 *  that the body of each key block in it, a line at a time. Joined, not done one after the other: masking the body first took from
 *  the masker what it reads beside it (a `login` on the BEGIN marker's line before a `password` on the next), and the password
 *  showed (CodeRabbit on #1092). */
function shown(text: string): string {
  const blocks = keyBlocks(text);
  if (blocks.length === 0) return maskSecrets(text);
  const spans = maskSpans(text);
  for (const block of blocks) {
    let at = block.markerEnd;
    for (const line of linesOf(text.slice(block.markerEnd, block.body))) {
      const words = beforeLineEnd(line);
      if (!BLANK.test(line.slice(0, words))) spans.push({ from: at, to: at + words });
      at += line.length;
    }
  }
  let out = "";
  let last = 0;
  for (const { from, to } of merged(spans)) {
    out += text.slice(last, from) + MASK;
    last = to;
  }
  return out + text.slice(last);
}

/** Up to `tries` line ends of `text` from `from` to `to`, newest first, but those inside a key block. The blocks' places, made one
 *  where they overlap, are walked newest first beside the line ends, so each line end is checked against one place (CodeRabbit on
 *  #1092): `k` counts the places that start before it. */
function lineEnds(text: string, from: number, to: number, blocks: readonly Block[], tries: number): number[] {
  const inside = merged(blocks.map((b) => ({ from: b.from, to: b.end })));
  let k = inside.length;
  const out: number[] = [];
  let i = to > 0 ? text.lastIndexOf("\n", to - 1) : -1;
  while (i >= 0 && i + 1 >= from && out.length < tries) {
    const p = i + 1;
    while (k > 0 && inside[k - 1]!.from >= p) k -= 1;
    if (!(k > 0 && p < inside[k - 1]!.to)) out.push(p);
    i = i > 0 ? text.lastIndexOf("\n", i - 1) : -1;
  }
  return out;
}

/** The newest line end of `text` with MOCK_SETTLE_LINES whole lines after it, or 0 while fewer have ended. */
function decidedEnd(text: string): number {
  let i = text.length;
  for (let n = 0; n <= MOCK_SETTLE_LINES; n++) {
    i = i > 0 ? text.lastIndexOf("\n", i - 1) : -1;
    if (i < 0) return 0;
  }
  return i + 1;
}

/** Settle at the newest clean line end that leaves between MOCK_STREAM_HOLD and MOCK_STREAM_HOLD_MAX held: outside every key block,
 *  with MOCK_SETTLE_LINES whole lines after it, and where masking the lines before it and the words after it apart gives exactly
 *  what masking them together does. With none in reach the hold expires (`expire`). */
function settle(s: MockStream): MockStream {
  const text = s.raw;
  const hi = text.length - MOCK_STREAM_HOLD;
  const blocks = keyBlocks(text);
  const whole = shown(text);
  for (const p of lineEnds(text, text.length - MOCK_STREAM_HOLD_MAX, Math.min(hi, decidedEnd(text)), blocks, SETTLE_TRIES)) {
    const tail = shown(text.slice(p));
    if (!whole.endsWith(tail)) continue;
    const head = shown(text.slice(0, p));
    if (head.length + tail.length === whole.length && whole.startsWith(head)) return trim({ ...s, settled: s.settled + head, raw: text.slice(p) });
  }
  return expire(s, whole, hi, blocks);
}

/** The hold expired: what it holds becomes one mark on its own line, never let out as it is, after only the whole lines before the
 *  newest line end at least MOCK_STREAM_HOLD before its end that masking them alone shows as masking everything does. */
function expire(s: MockStream, whole: string, hi: number, blocks: readonly Block[]): MockStream {
  let head = "";
  for (const p of lineEnds(s.raw, 0, hi, blocks, SETTLE_TRIES)) {
    const shownHead = shown(s.raw.slice(0, p));
    if (whole.startsWith(shownHead)) {
      head = shownHead;
      break;
    }
  }
  let settled = s.settled + head;
  if (settled && !settled.endsWith("\n")) settled += "\n";
  return trim({ ...s, settled: `${settled}${MASK}\n`, raw: "", closed: true });
}

/** Keep the newest MOCK_STREAM_MAX of the settled words, whole lines, and remember that older ones went. */
function trim(s: MockStream): MockStream {
  const [kept, cut] = newest(s.settled, MOCK_STREAM_MAX);
  return cut ? { ...s, settled: kept, cut: true } : s;
}

/** The newest at most `max` units of `text`, starting at a whole line when one starts within them and never at the second half of a
 *  character, and whether anything went. A cut where a line starts keeps that line (CodeRabbit on #1092). */
export function newest(text: string, max: number): [string, boolean] {
  if (text.length <= max) return [text, false];
  let from = text.length - max;
  const unit = text.charCodeAt(from);
  if (unit >= 0xdc00 && unit <= 0xdfff) from += 1;
  const rest = text.slice(from);
  if (text.charCodeAt(from - 1) === 10) return [rest, true];
  const nl = rest.indexOf("\n");
  return [nl >= 0 && nl + 1 < rest.length ? rest.slice(nl + 1) : rest, true];
}
