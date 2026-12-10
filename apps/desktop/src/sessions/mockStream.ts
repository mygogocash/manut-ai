// The stand-in core's twin of the shell's running-turn masker (`src-tauri/src/agent_chat/stream.rs`, item 221j; its settle and its
// limits, crpm9a), so the browser specs see a lane's window read a running turn's words as the app does. The newest words stay
// unsettled, the masker's state, at most MOCK_STREAM_HOLD_MAX of them; older whole lines are settled as masked text only at a clean
// line end, and with none in reach the hold expires: what it holds becomes one mask line and the stretch keeps nothing more until the
// answer starts again. Its limits are UTF-16 units, as the page measures text; the shell's are the same numbers of UTF-8 bytes.
import { keyBlockBegin, keyBlockEnd, MASK, maskSecrets } from "../lib/secrets";

/** The most masked words kept for one running turn, in UTF-16 units (the shell's `STREAM_MAX` is 64 KiB of UTF-8): past it the
 *  oldest whole lines go and the read says it was cut. */
export const MOCK_STREAM_MAX = 64 * 1024;
/** The fewest newest words a settle leaves unsettled (the shell's `STREAM_HOLD`): every line settled is masked with at least this
 *  much of what follows it. */
export const MOCK_STREAM_HOLD = 8 * 1024;
/** The most unsettled words (the shell's `STREAM_HOLD_MAX`): one past it the oldest are settled, or the hold expires. */
export const MOCK_STREAM_HOLD_MAX = 32 * 1024;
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

/** A private key block's body line, as the terminal reads one (`term_daemon/mask_stream.rs` `block_body`): base64, a PEM header or
 *  blank. */
const BODY = /^[ \t]*(?:[A-Za-z0-9+/=]*|[A-Za-z][A-Za-z-]*: [A-Za-z0-9,-]+)\r?\n?$/;

/** The lines of `text`, each with its line end, the last without one when the words have not ended it yet. */
function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** The private key blocks in `text`, oldest first: a line that is not part of a body ends one, and may open the next. */
function keyBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  if (!text.includes("PRIVATE KEY")) return blocks;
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
        const end = keyBlockEnd(text.slice(next));
        blocks.push({ from: at + marker.from, markerEnd: at + marker.to, body: next, end: end ? next + end.to : text.length });
        inBody = true;
      }
    }
    at = next;
  }
  return blocks;
}

/** `text` as a read shows it: masked, after the body of each key block in it is masked a line at a time (the shell's `shown`). */
function shown(text: string): string {
  const blocks = keyBlocks(text);
  if (blocks.length === 0) return maskSecrets(text);
  let copy = "";
  let at = 0;
  for (const block of blocks) {
    copy += text.slice(at, block.markerEnd);
    for (const line of linesOf(text.slice(block.markerEnd, block.body))) {
      const words = line.replace(/[\r\n]+$/, "");
      copy += (words.trim() ? MASK : "") + line.slice(words.length);
    }
    at = block.body;
  }
  return maskSecrets(copy + text.slice(at));
}

/** Up to `tries` line ends of `text` from `from` to `to`, newest first, but those inside a key block. */
function lineEnds(text: string, from: number, to: number, blocks: readonly Block[], tries: number): number[] {
  const out: number[] = [];
  let i = to > 0 ? text.lastIndexOf("\n", to - 1) : -1;
  while (i >= 0 && i + 1 >= from && out.length < tries) {
    const p = i + 1;
    if (!blocks.some((b) => b.from < p && p < b.end)) out.push(p);
    i = i > 0 ? text.lastIndexOf("\n", i - 1) : -1;
  }
  return out;
}

/** Settle at the newest clean line end that leaves between MOCK_STREAM_HOLD and MOCK_STREAM_HOLD_MAX held: outside every key block,
 *  and where masking the lines before it and the words after it apart gives exactly what masking them together does. With none
 *  in reach the hold expires (`expire`). */
function settle(s: MockStream): MockStream {
  const text = s.raw;
  const hi = text.length - MOCK_STREAM_HOLD;
  const blocks = keyBlocks(text);
  const whole = shown(text);
  for (const p of lineEnds(text, text.length - MOCK_STREAM_HOLD_MAX, hi, blocks, SETTLE_TRIES)) {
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
 *  character, and whether anything went. */
export function newest(text: string, max: number): [string, boolean] {
  if (text.length <= max) return [text, false];
  let from = text.length - max;
  const unit = text.charCodeAt(from);
  if (unit >= 0xdc00 && unit <= 0xdfff) from += 1;
  const rest = text.slice(from);
  const nl = rest.indexOf("\n");
  return [nl >= 0 && nl + 1 < rest.length ? rest.slice(nl + 1) : rest, true];
}
