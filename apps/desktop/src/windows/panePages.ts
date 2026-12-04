// What the pane beside a lane says, as pages of text main can publish to the lane's window (item 163h). Main words everything, in the
// person's language and with the app's one masker, the way it words an ask: the window draws the words and decides nothing about them.
// Nothing here reads a store or the disk. The reads (the lane's folder, its tests, its preview, its files) are made by the owner
// for the lane the window was given, and handed to these functions.
//
// A page is a slice of one resource's text, by UTF-8 byte, cut on a whole character and, when a line end is near, on a line. Its size is
// held to what the snapshot has room for once the text is written as JSON, where one control character costs six bytes, not one.
import { maskSecrets, revealHidden } from "../lib/secrets";
import { sha256Hex } from "../runtime/http/sha256";
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import type { LaneFolder } from "../code/laneFolder";
import type { LaneTests } from "../code/lane";
import { isLive, lastLines, NONE_WORDS, whyWords } from "../code/previewRun";
import { previewDisplayRun, type PreviewRecord } from "../code/previewStore";
import { loopbackUrl } from "../code/previewFrame";
import type { DiffFile } from "../lib/protocol";
import { byteLength, LIMITS, type PaneEntry } from "./protocol";

/** The bytes a pane page may take of one snapshot once written as JSON. The transcript gets the rest, so an ask (at most `askBytes`) always
 *  has the room it needs next to a page. */
export const SIDE_BYTES = 96 * 1024;
/** What the snapshot's other keys for the page (`kind`, `resourceId`, `entries`, the file's flags) may take of that room. */
const SIDE_FRAMING = 1024;
/** The most entries a page of the file list holds. */
export const ENTRIES_PER_PAGE = LIMITS.items;

const SURROGATE = /[\uD800-\uDFFF]/;
/** A lone surrogate cannot cross the wire (a Rust string cannot hold one), and a file or an agent's text can carry one. */
export function wellFormed(text: string): string {
  if (!SURROGATE.test(text)) return text;
  let out = "";
  for (const ch of text) {
    const point = ch.codePointAt(0)!;
    out += point >= 0xd800 && point <= 0xdfff ? "�" : ch;
  }
  return out;
}
/** Text for the wire: well formed and with every key hidden, as the pane draws it. */
export const clean = (text: string): string => maskSecrets(wellFormed(text));

const encoder = new TextEncoder();
// A page is decoded on its own, and a decoder that strips a byte order mark (its default) would take the mark off the start of a file and
// off any page that happens to begin at one, so the page would be shorter than its bytes and the text would not be the file's.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** The bytes of `text` once it is a JSON string, without its quotes. */
const escapedBytes = (text: string): number => byteLength(JSON.stringify(text)) - 2;
const isBoundary = (bytes: Uint8Array, at: number): boolean => at <= 0 || at >= bytes.length || (bytes[at] & 0xc0) !== 0x80;

/** A resource main reads for the window: its text and that text's bytes, kept together so a page is cut without encoding it again. */
export interface Resource {
  /** `diff:3fa9c2d1`: the pane, and eight hex digits of the text, so a page of another text never joins this one. */
  readonly id: string;
  readonly text: string;
  readonly bytes: Uint8Array;
}

export function resourceOf(pane: string, text: string): Resource {
  const words = clean(text);
  return Object.freeze({ id: `${pane}:${sha256Hex(words).slice(0, 8)}`, text: words, bytes: encoder.encode(words) });
}

/** One page of a resource: its text, where it ends, and whether more follows. `maxRaw` is the most bytes of text (the wire's own limit for
 *  the field) and `maxJson` what the page may take once written as JSON. Null for an offset that is not the start of a character. */
export function pageOf(bytes: Uint8Array, offset: number, maxRaw: number, maxJson: number): { text: string; end: number; hasMore: boolean } | null {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > bytes.length || !isBoundary(bytes, offset)) return null;
  let end = Math.min(bytes.length, offset + maxRaw);
  for (let round = 0; round < 40; round++) {
    // a cut at a line end reads better, when one is near the end of the page
    if (end < bytes.length) {
      for (let i = end - 1; i >= offset + Math.floor((end - offset) * 0.75); i--) {
        if (bytes[i] === 0x0a) {
          end = i + 1;
          break;
        }
      }
    }
    while (end > offset && !isBoundary(bytes, end)) end--;
    const text = decoder.decode(bytes.subarray(offset, end));
    const over = escapedBytes(text) - maxJson;
    if (over <= 0) return { text, end, hasMore: end < bytes.length };
    // control text costs up to six bytes for each one of its own: shrink by what is over, as if it were all that kind
    end -= Math.max(1, Math.ceil(over / 6));
  }
  return { text: "", end: offset, hasMore: offset < bytes.length };
}

/** A page of a pane's text for the snapshot. */
export function textPage(resource: Resource, offset: number): { text: string; offset: number; hasMore: boolean } | null {
  const page = pageOf(resource.bytes, offset, LIMITS.textBytes, SIDE_BYTES - SIDE_FRAMING);
  return page && { text: page.text, offset, hasMore: page.hasMore };
}

// ---- the panes' words ------------------------------------------------------------------------------------------------------------

const lineText = (text: string): string => maskSecrets(text) || " ";

/** The Diff: each file the lane's folder (or, where it cannot be read, the chat's events) says changed, its counts, and its lines as the
 *  pane draws them, then what the list left out. */
export function diffText(folder: Pick<LaneFolder, "files" | "moreFiles"> | null, note: "reading" | "failed" | null = null): string {
  if (!folder) return t(note === "failed" ? "lane.pane.diff.readFailed" : "lane.pane.diff.reading");
  if (folder.files.length === 0) return t("lane.pane.diff.none");
  const blocks = folder.files.map((file) => fileDiff(file));
  if (folder.moreFiles > 0) blocks.push(t("lane.pane.diff.moreFiles", { n: folder.moreFiles }));
  return blocks.join("\n\n");
}
// the words the timeline's diff uses for a file it has no lines for (chat/activity/Work.tsx)
const NOTE: Record<NonNullable<DiffFile["note"]>, Key> = { binary: "diff.binary", too_large: "diff.tooLarge", left_out: "diff.leftOut" };
function fileDiff(file: DiffFile): string {
  const head = `${file.from ? `${file.from} -> ` : ""}${file.path} (+${file.added} -${file.removed})`;
  const body = file.lines.map(lineText);
  if (file.note) body.push(t(NOTE[file.note]));
  if (file.more) body.push(t("diff.more", { n: file.more }));
  return [head, ...body].join("\n");
}

/** The Tests: what the lane keeps of its test runs (lane.ts), in the words the Tests view uses. The lines the runner said were wrong sit
 *  under each failing test's name, and the end of what the run printed is the last block, so a page that is cut cuts it. The lane already
 *  hid any key in them (`keptOutput`) and `resourceOf` hides them once more, as it does every pane's text. */
export function testsText(tests: LaneTests, time: (ms: number) => string = (ms) => hhmm(new Date(ms))): string {
  const { running, last, stale } = tests;
  if (!last && running.length === 0) return t("lane.pane.tests.none");
  const out: string[] = [];
  if (running.length > 0) out.push([t("lane.pane.tests.running"), ...running.map((c) => `$ ${c}`)].join("\n"));
  if (last) {
    const block = [`$ ${last.command}`, t(last.say.key, last.say.vars)];
    if (last.why) block.push(t(last.why));
    for (const name of last.names) {
      block.push(`  ${name}`);
      const said = last.wrong?.find((w) => w.name === name);
      if (said) for (const line of said.lines) block.push(`    ${line}`);
    }
    if (last.more > 0) block.push(`  ${t("lane.moreNames", { n: last.more })}`);
    block.push(t("lane.pane.tests.at", { time: time(last.at) }));
    out.push(block.join("\n"));
  }
  if (last && stale) out.push(t("lane.pane.tests.stale"));
  if (last?.output) out.push([t("lane.pane.tests.output"), last.output].join("\n"));
  return out.join("\n\n");
}

/** The Preview: where the lane's run is, in the words the view uses, and the address its page may be drawn at while it runs. The window
 *  cannot start or stop a preview (nothing in the protocol does), so it is told where that is done. */
export function previewPage(record: PreviewRecord, dir: string | null): { text: string; frame: string | null } {
  if (!dir) return { text: t("lane.preview.only_lane"), frame: null };
  const run = previewDisplayRun(record);
  const command = (label: string) => `$ ${revealHidden(maskSecrets(label))}`;
  const ready = record.plan && !("none" in record.plan) ? record.plan : null;
  const startRow = (): string[] => {
    if (ready) return [command(ready.label), t("second.panePreviewStart")];
    if (record.plan && "none" in record.plan) return [t(NONE_WORDS[record.plan.none])];
    if (record.readWhy) {
      const why = whyWords(record.readWhy);
      return [t(why.key, why.vars)];
    }
    return [t("lane.preview.reading")];
  };
  const lines = (): string[] => {
    const last = lastLines(run);
    return last.length ? [t("lane.preview.lines"), ...last] : [];
  };
  let out: string[];
  let frame: string | null = null;
  switch (run.phase) {
    case "idle":
      out = ready ? [t("lane.preview.where"), ...startRow()] : startRow();
      break;
    case "starting":
      out = [t("lane.preview.starting"), command(run.label)];
      break;
    case "running":
      out = [t("lane.preview.running", { url: run.url ?? "" }), command(run.label)];
      // an address that is not this computer's is no page for a frame, and the window decides again by its own rules
      if (run.url && loopbackUrl(run.url)) frame = run.url;
      break;
    case "quiet":
      out = [t("lane.preview.quiet"), command(run.label), ...lines()];
      break;
    case "stopping":
      out = [t("lane.preview.stoppingNote"), command(run.label)];
      break;
    case "stopped":
      out = [t("lane.preview.stopped"), ...startRow()];
      break;
    case "ended":
      out = [run.code === null ? t("lane.preview.endedSignal") : t("lane.preview.ended", { code: run.code }), ...lines(), ...startRow()];
      break;
    case "failed": {
      const why = run.why ? whyWords(run.why) : null;
      out = [why ? t("lane.preview.failed", { why: t(why.key, why.vars) }) : t("lane.preview.stopped"), ...startRow()];
      break;
    }
  }
  // a run that is not live has no page to draw
  if (!isLive(run)) frame = null;
  return { text: out.join("\n"), frame };
}

// ---- the file list -----------------------------------------------------------------------------------------------------------------

/** Whether a lane's path may be offered to a window: one a person can read as a label, which no control character (a newline in a name
 *  would read as two) or lone surrogate breaks, and which fits a label of the wire. */
const listable = (path: string): boolean => path.length > 0 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(path) && !SURROGATE.test(path) && byteLength(path) <= LIMITS.labelBytes;

/** The lane's files as the window may name them. */
export interface FileList {
  /** `files:3fa9c2d1`: eight hex digits of the listed paths, so an entry of an older list names nothing in this one. */
  readonly id: string;
  /** The paths offered, in the order the shell gave them; an entry's id is `e:<hash>.<index>` into this array. */
  readonly paths: readonly string[];
  /** Paths the shell had that this list does not offer (a name no label can carry). */
  readonly left: number;
}

export function fileListOf(paths: readonly string[]): FileList {
  const seen = new Set<string>();
  const shown: string[] = [];
  for (const path of paths) {
    if (!listable(path) || seen.has(path)) continue;
    seen.add(path);
    shown.push(path);
  }
  const hash = sha256Hex(shown.join("\n")).slice(0, 8);
  return Object.freeze({ id: `files:${hash}`, paths: Object.freeze(shown), left: paths.length - shown.length });
}

/** The entry id of path `index` of `list`. */
export const entryId = (list: FileList, index: number): string => `e:${list.id.slice(6)}.${index}`;

/** The path an entry id names in `list`, or null when the id is not one of this list's (another list, an index past its end, or not an id
 *  this module made). This is the only way a window's words become a path, and it can only name a path main listed. */
export function entryPath(list: FileList, id: string): string | null {
  const m = /^e:([0-9a-f]{8})\.(0|[1-9][0-9]{0,6})$/.exec(id);
  if (!m || m[1] !== list.id.slice(6)) return null;
  const index = Number(m[2]);
  return index < list.paths.length ? list.paths[index] : null;
}

/** One page of the file list: up to `ENTRIES_PER_PAGE` entries from entry `offset`. */
export function entryPage(list: FileList, offset: number): { entries: PaneEntry[]; offset: number; hasMore: boolean } | null {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > list.paths.length) return null;
  const entries = list.paths.slice(offset, offset + ENTRIES_PER_PAGE).map((label, i) => ({ id: entryId(list, offset + i), label }));
  return { entries, offset, hasMore: offset + entries.length < list.paths.length };
}

/** The most text of a file one snapshot carries as a chunk, written as JSON. */
export const FILE_CHUNK_JSON = SIDE_BYTES - SIDE_FRAMING;
