/// What a member's job that makes something for the Library turns the model's answer into (item 237q3;
/// docs/decisions/237q3-made-by-members.md): Pim's page, kept as Markdown, and Ton's price list, kept as a sheet. Pure
/// functions, so each limit is tested one past without a model or a store. The worker (workers.ts) keeps what these answer
/// through its port's `keepMade` (job-flow.ts), once per attempt.
///
/// The person's words and the member's text are private: nothing here logs, and a refusal is a code, never the text.

import type { MadeBody } from "./made-store";
import { MAX_SHEET_COLS, MAX_SHEET_ROWS } from "./made-store";

/// The most a page's text may be, in UTF-8 bytes, the unit the store counts. A page past it is cut at a character and ends
/// with `PAGE_CUT_NOTICE`, so the person sees it was cut rather than reading half a page as whole. Half the store's 128 KiB
/// (`MAX_MADE_BYTES`), which leaves the other half for JSON's escaping of quotes and line breaks; a page that still passes
/// the store's cap is refused `too_large` there, and the job fails with that code.
export const MAX_PAGE_BYTES = 64 * 1024;
/// The line a cut page ends with: a page cut by the limit above, or one the model stopped at its most output.
export const PAGE_CUT_NOTICE = "\n\n*(The page was cut here: it ran longer than one page may be.)*";
/// The most characters one cell of a price list may hold (UTF-16 units, the unit a table cell is shown and edited in). A
/// price list past it, or past the store's rows (`MAX_SHEET_ROWS`) or columns (`MAX_SHEET_COLS`), is refused
/// `sheet_too_large` rather than cut: a price list missing rows or with a price cut in half would be wrong, not short.
export const MAX_SHEET_CELL_CHARS = 1000;
/// The most an item's name may be, the store's name rule (`isMadeName`, the artifact links' title rule).
export const MAX_MADE_NAME = 120;

const encoder = new TextEncoder();

/// A page from the model's text: Markdown, cut to `MAX_PAGE_BYTES` with the notice, or with the notice added when the model
/// stopped at its output limit (`cut`). Null for a blank answer, which keeps nothing.
export function pageFromAnswer(text: string, cut: boolean): MadeBody | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const notice = encoder.encode(PAGE_CUT_NOTICE).length;
  // A page the model stopped short still takes the notice, so the notice is counted against the limit too (CodeRabbit on #929).
  if (encoder.encode(trimmed).length + (cut ? notice : 0) <= MAX_PAGE_BYTES) {
    return { format: "markdown", text: cut ? `${trimmed}${PAGE_CUT_NOTICE}` : trimmed };
  }
  return { format: "markdown", text: `${cutToBytes(trimmed, MAX_PAGE_BYTES - notice).trimEnd()}${PAGE_CUT_NOTICE}` };
}

/// How much of a page's first line is read for its title, in UTF-16 units: well past the longest name with its marks.
const MAX_TITLE_LINE = 4 * MAX_MADE_NAME;

/// A page's own title as an item's name: its first line when that is a Markdown heading, as Pim is asked to start a page with one
/// (@manut/agent-prompts), without the marks. Null for any other first line, or a heading with nothing in it, which one that holds
/// only its closing marks has not either (`# ###`): the space before those may be the one after the opening marks, so it is read too.
export function titleOfPage(text: string): string | null {
  const heading = /^#{1,6}([ \t].*)$/.exec(text.slice(0, MAX_TITLE_LINE).split(/\r?\n/, 1)[0]!);
  return heading ? madeNameOf(heading[1]!.replace(/[ \t]#+[ \t]*$/, "")) : null;
}

/// The longest start of `text` whose UTF-8 is at most `max` bytes, never splitting a character.
export function cutToBytes(text: string, max: number): string {
  let bytes = 0;
  let end = 0;
  for (const character of text) {
    const size = encoder.encode(character).length;
    if (bytes + size > max) break;
    bytes += size;
    end += character.length;
  }
  return text.slice(0, end);
}

export type SheetAnswer = { ok: true; body: MadeBody } | { ok: false; reason: "not_a_sheet" | "sheet_too_large" };

/// A price list from the model's answer, read by JSON's own parser: a JSON array of rows, each an array of cells, the first
/// row the column names. The whole answer may sit inside one Markdown code fence, which models often add; anything else
/// around the array is refused, since a gate that finds no sheet keeps nothing. A cell is text, or a finite number or null,
/// which become text (a price stays as the model wrote it: nothing here counts money). Every other shape is `not_a_sheet`.
export function sheetFromAnswer(text: string): SheetAnswer {
  const parsed = parseJson(unfenced(text.trim()));
  if (!Array.isArray(parsed) || parsed.length === 0) return { ok: false, reason: "not_a_sheet" };
  if (parsed.length > MAX_SHEET_ROWS) return { ok: false, reason: "sheet_too_large" };
  const rows: string[][] = [];
  for (const row of parsed as unknown[]) {
    if (!Array.isArray(row) || row.length === 0) return { ok: false, reason: "not_a_sheet" };
    if (row.length > MAX_SHEET_COLS) return { ok: false, reason: "sheet_too_large" };
    const cells: string[] = [];
    for (const cell of row as unknown[]) {
      const said = typeof cell === "string" ? cell
        : typeof cell === "number" && Number.isFinite(cell) ? String(cell)
          : cell === null ? "" : undefined;
      if (said === undefined) return { ok: false, reason: "not_a_sheet" };
      if (said.length > MAX_SHEET_CELL_CHARS) return { ok: false, reason: "sheet_too_large" };
      cells.push(said);
    }
    rows.push(cells);
  }
  // A header with no row under it is no price list.
  if (rows.length < 2) return { ok: false, reason: "not_a_sheet" };
  return { ok: true, body: { format: "rows", rows } };
}

/// The text inside one code fence that wraps the whole answer (```json … ``` or ``` … ```), or the answer as it is.
function unfenced(text: string): string {
  const fenced = /^```[A-Za-z]*\n([\s\S]*)\n```$/.exec(text);
  return fenced ? fenced[1]!.trim() : text;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/// An item's name from the words the person gave the job: on one line (every control character and run of spaces becomes
/// one space), and at most `MAX_MADE_NAME` characters, ending with an ellipsis when cut and never splitting a character.
/// Null when nothing is left, which the store would refuse.
export function madeNameOf(words: string): string | null {
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what a name may not hold.
  const line = words.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\s]+/g, " ").trim();
  if (line.length === 0) return null;
  if (line.length <= MAX_MADE_NAME) return line;
  let kept = "";
  for (const character of line) {
    if (kept.length + character.length > MAX_MADE_NAME - 1) break;
    kept += character;
  }
  return `${kept.trimEnd()}…`;
}
