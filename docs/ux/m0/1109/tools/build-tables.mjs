// Draws the two generated blocks of README.md, so the page cannot drift from the files it summarises:
//
//   matrix  the four Markdown tables drawn from matrix.csv, split by column group (the whole row would be too wide to
//           read). The CSV is the one place the rows are written.
//   census  the output of tools/census.py, the counts of which kit controls product code imports and where look-alike
//           controls are drawn by hand. Its first line names the revision it ran at; here it is replaced by the pinned
//           revision (revision.mjs), because the branch adds no product source and so the counts are the same at its head.
//
//   node docs/ux/m0/1109/tools/build-tables.mjs --write   rewrites both blocks in README.md
//   node docs/ux/m0/1109/tools/build-tables.mjs --check   exits 1 if README.md is not what the sources give (the default)
//   node docs/ux/m0/1109/tools/build-tables.mjs --print   writes both blocks to the terminal
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readMatrix } from "./csv.mjs";
import { BASE } from "./revision.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const REPO = resolve(DIR, "../../../..");
const README = join(DIR, "README.md");

export const MATRIX_BEGIN = "<!-- matrix:begin (drawn from matrix.csv by tools/build-tables.mjs; edit the CSV, not this block) -->";
export const MATRIX_END = "<!-- matrix:end -->";
export const CENSUS_BEGIN = "<!-- census:begin (drawn from tools/census.py by tools/build-tables.mjs; edit neither this block nor its numbers by hand) -->";
export const CENSUS_END = "<!-- census:end -->";

// Each table repeats the id and the surface so a row can be followed across the four.
const TABLES = [
  ["Table A: what each surface uses, where it is used, and the decision", [
    ["id", "ID"], ["group", "Group"], ["surface", "Surface in the design"], ["component", "Existing component"], ["source", "Source path"],
    ["used_today", "Used today"], ["decision", "Decision"], ["decision_detail", "What to add, or why not"]]],
  ["Table B: states covered and lacking", [
    ["id", "ID"], ["surface", "Surface in the design"], ["states_covered", "Covered (loading, empty, disabled, error, offline, fallback, reduced motion)"], ["states_lacking", "Lacking"]]],
  ["Table C: focus, Thai input, screen reader and touch", [
    ["id", "ID"], ["surface", "Surface in the design"], ["focus_keyboard", "Focus and keyboard"], ["thai_input", "Thai input"], ["screen_reader", "Screen reader"], ["touch", "Touch"]]],
  ["Table D: test owner, existing plan owner and evidence", [
    ["id", "ID"], ["surface", "Surface in the design"], ["test_owner", "Test that owns it"], ["existing_owner", "Existing owner of overlapping work"], ["evidence", "Evidence used"]]],
];
// Path-like words sit in code spans so a reader can see where one ends; list cells put one item on each line.
const LISTED = new Set(["source", "test_owner"]);
const PATH = /(^|[\s(;,])((?:apps|packages|docs)\/[\w./-]*\w)/g;

/** Escapes backslashes and pipes so a backslash before a pipe can never leave an unescaped pipe in a Markdown cell. */
export function escapeCell(value) {
  return value.replace(/\r?\n/g, " ").replace(/[\\|]/g, "\\$&").trim();
}

/** True when a rendered Markdown table cell holds a pipe that is not escaped by an odd number of backslashes. */
export function hasUnescapedPipe(text) {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === "|") return true;
  }
  return false;
}

function cell(value, name) {
  const text = escapeCell(value);
  const marked = text.replace(PATH, (_all, lead, path) => `${lead}\`${path}\``);
  return LISTED.has(name) ? marked.split("; ").join("<br>") : marked;
}

function table(title, columns, rows) {
  const line = (cells) => `| ${cells.join(" | ")} |`;
  const out = [`### ${title}`, "", line(columns.map(([, label]) => label)), line(columns.map(() => "---"))];
  for (const row of rows) {
    const cells = columns.map(([name]) => cell(row[name], name));
    // A bare pipe inside a cell would split it in two and shift every cell after it, so it is refused before it is written.
    for (const text of cells) if (hasUnescapedPipe(text)) throw new Error(`table '${title}', row ${row.id}: a cell holds an unescaped pipe`);
    out.push(line(cells));
  }
  return out.join("\n");
}

export function matrixBlock() {
  const rows = readMatrix(join(DIR, "matrix.csv"));
  return [MATRIX_BEGIN, "", ...TABLES.map(([title, columns]) => `${table(title, columns, rows)}\n`), MATRIX_END].join("\n");
}

/** The census output with its first line pinned to the inspected revision, inside a text fence. */
export function censusBlock(output = runCensus()) {
  const lines = output.replace(/\s+$/, "").split("\n");
  lines[0] = lines[0].replace(/^revision [0-9a-f]{40};/, `revision ${BASE};`);
  return [CENSUS_BEGIN, "", "```text", ...lines, "```", "", CENSUS_END].join("\n");
}

function runCensus() {
  // -I keeps the interpreter out of user site folders and the working directory, so only the named script runs.
  return execFileSync("python3", ["-I", join(HERE, "census.py")], { cwd: REPO, encoding: "utf8" });
}

/** Replaces what lies between two markers (markers included) and says which marker was missing, if one was. */
export function replaceBlock(text, begin, end, block) {
  const from = text.indexOf(begin);
  const to = text.indexOf(end);
  if (from === -1 || to === -1 || to < from) throw new Error(`README.md needs the markers ${begin.slice(0, 20)}... and ${end}, in that order`);
  return text.slice(0, from) + block + text.slice(to + end.length);
}

/** What README.md would be if both generated blocks were drawn again from their sources. */
export function drawn(text, census = censusBlock()) {
  return replaceBlock(replaceBlock(text, MATRIX_BEGIN, MATRIX_END, matrixBlock()), CENSUS_BEGIN, CENSUS_END, census);
}

/**
 * True when node was started on the file whose URL is given. argv[1] keeps a symlinked folder as the caller wrote it, while the
 * module URL is a real path, so both are resolved before they are compared; without that a run through a link would do nothing
 * and exit 0, which reads as a pass. A path that cannot be resolved is not an entry point.
 */
export function isEntry(argv1, moduleUrl) {
  try { return typeof argv1 === "string" && realpathSync(argv1) === realpathSync(fileURLToPath(moduleUrl)); } catch { return false; }
}

function main() {
  const mode = process.argv.includes("--write") ? "write" : process.argv.includes("--print") ? "print" : "check";
  if (mode === "print") { console.log(`${matrixBlock()}\n\n${censusBlock()}`); return; }
  const text = readFileSync(README, "utf8");
  const next = drawn(text);
  if (mode === "write") { writeFileSync(README, next); console.log("README.md matrix and census blocks written"); return; }
  if (next !== text) { console.error("README.md matrix or census block is not what its source gives; run with --write"); process.exitCode = 1; return; }
  console.log("README.md matrix and census blocks match their sources");
}

if (isEntry(process.argv[1], import.meta.url)) main();
