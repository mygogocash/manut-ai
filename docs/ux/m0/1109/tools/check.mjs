// Checks this folder before it is committed or pushed, so a reviewer does not have to find these by eye: that every path,
// file name and revision link the pages cite exists at the inspected revision, that every Markdown table has the same
// number of cells on each row, that the generated blocks of README.md match their sources, that the numbers README.md
// states about the matrix are the matrix's own, that nothing private is in the text, that the change stays inside this
// folder, and that the pictures are few and small. Each check prints PASS or FAIL, and the exit status is 1 if any failed.
//
//   node docs/ux/m0/1109/tools/check.mjs              run every check on this checkout
//   node docs/ux/m0/1109/tools/check.mjs --all        the same, printing every problem and not only the first few
//   node docs/ux/m0/1109/tools/check.mjs --self-test  run each check against a fixture it must refuse and one it must accept
//
// It needs git and Python 3 (census.py runs through build-tables.mjs) and no network. A check that cannot read what it
// needs fails, and the five that count what they read (tables, links, cited paths, links into the repository and test-count
// claims) also fail when they find none; the others read files that the files check requires to exist.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drawn, escapeCell, hasUnescapedPipe, isEntry } from "./build-tables.mjs";
import { DECISIONS, parseCsv, readMatrix } from "./csv.mjs";
import { BASE, REPOSITORY } from "./revision.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const REPO = resolve(DIR, "../../../..");
const FOLDER = "docs/ux/m0/1109/";
// The brief asks for few and small pictures, so each is held to this many bytes; the self-test tries the limit plus one.
const MAX_PICTURE_BYTES = 100 * 1024;
// The tree listing is a few hundred KiB; this only stops a runaway command from filling memory.
const MAX_GIT_OUTPUT = 256 * 1024 * 1024;
// Problems printed per check. The rest are counted, so a long list does not bury the other checks' lines.
const MAX_SHOWN = 8;

const REQUIRED = [
  "README.md", "matrix.csv", "demo.md", "references.md",
  "evidence/kit-controls-light.png", "evidence/kit-controls-dark.png", "evidence/editor-light.png", "evidence/editor-dark.png",
  "demo/capture-editor.mjs",
  "tools/csv.mjs", "tools/revision.mjs", "tools/build-tables.mjs", "tools/census.py", "tools/measure-bundles.mjs", "tools/check.mjs",
];

const git = (args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8", maxBuffer: MAX_GIT_OUTPUT });

/** The files and folders of the inspected revision, from git and not from the working tree, which may hold anything. */
function loadTree() {
  const list = git(["ls-tree", "-r", "--name-only", "-z", BASE]).split("\0").filter(Boolean);
  const dirs = new Set();
  for (const file of list) {
    let at = file.lastIndexOf("/");
    while (at > 0) { dirs.add(file.slice(0, at)); at = file.lastIndexOf("/", at - 1); }
  }
  return { list, files: new Set(list), dirs };
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue; // A link could point outside this folder, so it is never followed.
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full)); else out.push(full);
  }
  return out;
}

// ---- paths and file names -------------------------------------------------------------------------------------------

const ROOT_DIRS = ["apps", "packages", "docs", "patches", ".claude", ".github", "scripts"];
const EXTENSIONS = "tsx?|mjs|css|html|json|md|py|sh|yaml|yml|csv|rs";
// A path counts only where a word starts: not after a slash, a dot, an at sign, an equals sign or a hyphen. That leaves
// out the middle of a URL, a query such as path=packages/react, and a folder of another repository written as
// repository/packages/react.
export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const LEAD = "(?:^|[^\\w/.@=-])";
const ROOTED = new RegExp(`${LEAD}((?:${ROOT_DIRS.map(escapeRegExp).join("|")})/[\\w@.\\-/\\[\\]]*[\\w\\]])`, "g");
const PARTIAL = new RegExp(`${LEAD}((?:[\\w.-]+/)+[\\w.-]+\\.(?:${EXTENSIONS}))(?![\\w-])`, "g");
const BARE = new RegExp(`${LEAD}([A-Za-z][\\w.-]*\\.(?:${EXTENSIONS}))(?![\\w-])`, "g");

/** Every path, partial path and bare file name in the text, once each, with their kind. */
export function pathTokens(text) {
  const found = new Map();
  for (const m of text.matchAll(ROOTED)) found.set(m[1], "rooted");
  for (const m of text.matchAll(PARTIAL)) {
    if (!ROOT_DIRS.some((d) => m[1].startsWith(`${d}/`))) found.set(m[1], "partial");
  }
  for (const m of text.matchAll(BARE)) found.set(m[1], "bare");
  return found;
}

/**
 * A rooted path must exist exactly. A partial path or a bare name must be a file of this folder (named from the citing file's
 * own folder, so a script can say ./csv.mjs), a name the demo's pretend client defines, or the end of some path in the tree.
 */
function resolves(token, tree, existsHere, from, known) {
  if (token === FOLDER.slice(0, -1) || token.startsWith(FOLDER)) return existsHere(token.slice(FOLDER.length));
  // The folders above this one (docs/ux and docs/ux/m0) come with this item too, so they are not at the inspected revision.
  if (FOLDER.startsWith(`${token}/`)) return true;
  if (tree.files.has(token) || tree.dirs.has(token)) return true;
  if (ROOT_DIRS.some((d) => token.startsWith(`${d}/`))) return false;
  if (existsHere(token) || existsHere(posix.normalize(posix.join(from, token)))) return true;
  if (known.has(token)) return true;
  return tree.list.some((file) => file === token || file.endsWith(`/${token}`));
}

/** `known` holds file names that only the demo's pretend client defines (src/cart.ts): they are not files of this repository. */
export function pathProblems(name, text, tree, existsHere, known = new Set()) {
  const problems = [];
  const from = posix.dirname(name);
  for (const [token] of pathTokens(text)) {
    if (!resolves(token, tree, existsHere, from, known)) problems.push(`${name}: '${token}' is not a path or file name at the inspected revision`);
  }
  return problems;
}

const REPO_URL = new RegExp(`${escapeRegExp(REPOSITORY)}/(blob|tree)/([0-9a-f]{7,40})(?:/([^\\s)\`'"<>#]*))?`, "g");

/** A link into this repository must name the inspected revision and a path that exists at it; other hosts are not checked (no network). */
export function urlProblems(name, text, tree) {
  const problems = [];
  for (const m of text.matchAll(REPO_URL)) {
    const [whole, , sha, path] = m;
    if (sha !== BASE) problems.push(`${name}: ${whole} names revision ${sha}, not the inspected one`);
    else if (path && !tree.files.has(path) && !tree.dirs.has(path)) problems.push(`${name}: ${whole} names a path that does not exist at the revision`);
  }
  return problems;
}

// ---- Markdown shape ---------------------------------------------------------------------------------------------------

/** The cells of one table row. A pipe written \| stays inside its cell; any other pipe, even in a code span, starts a new one. */
function splitRow(line) {
  const cells = [];
  let cell = "";
  for (let at = 0; at < line.length; at += 1) {
    const ch = line[at];
    if (ch === "\\" && (line[at + 1] === "\\" || line[at + 1] === "|")) { cell += ch + line[at + 1]; at += 1; }
    else if (ch === "|") { cells.push(cell); cell = ""; }
    else cell += ch;
  }
  cells.push(cell);
  if (cells[0].trim() === "") cells.shift();
  if (cells.length > 0 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells;
}

const SEPARATOR = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** The lines outside fenced code, with their numbers. */
function proseLines(text) {
  const out = [];
  let fenced = false;
  text.split("\n").forEach((line, at) => {
    if (line.trim().startsWith("```")) { fenced = !fenced; return; }
    if (!fenced) out.push([at + 1, line]);
  });
  return out;
}

export function tableProblems(name, text) {
  const problems = [];
  const lines = proseLines(text);
  for (let at = 0; at < lines.length; at += 1) {
    if (!lines[at][1].trim().startsWith("|")) continue;
    const start = at;
    while (at + 1 < lines.length && lines[at + 1][1].trim().startsWith("|")) at += 1;
    const block = lines.slice(start, at + 1);
    const where = `${name}:${block[0][0]}`;
    if (block.length < 2 || !SEPARATOR.test(block[1][1].trim())) { problems.push(`${where}: a table needs a header row and a separator row`); continue; }
    const width = splitRow(block[0][1].trim()).length;
    if (splitRow(block[1][1].trim()).length !== width) problems.push(`${where}: the separator has ${splitRow(block[1][1].trim()).length} cells, the header ${width}`);
    for (const [number, row] of block.slice(2)) {
      const cells = splitRow(row.trim()).length;
      if (cells !== width) problems.push(`${name}:${number}: row has ${cells} cells, the header has ${width} (an unescaped pipe splits a cell)`);
    }
  }
  return problems;
}

/** The number of tables: a separator row directly under a row that starts with a pipe. */
export function tableCount(text) {
  const lines = proseLines(text);
  return lines.filter(([, line], at) => at > 0 && SEPARATOR.test(line.trim()) && line.includes("|") && lines[at - 1][1].trim().startsWith("|")).length;
}

export function fenceProblems(name, text) {
  const fences = text.split("\n").filter((line) => line.trim().startsWith("```")).length;
  return fences % 2 === 0 ? [] : [`${name}: ${fences} code fences, so one is never closed`];
}

export function whitespaceProblems(name, text) {
  const problems = [];
  text.split("\n").forEach((line, at) => { if (/[ \t]+$/.test(line)) problems.push(`${name}:${at + 1}: trailing whitespace`); });
  if (!text.endsWith("\n") || text.endsWith("\n\n")) problems.push(`${name}: must end with exactly one newline`);
  return problems;
}

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens, a repeated heading numbered. */
function anchorsOf(text) {
  const seen = new Map();
  const out = new Set();
  for (const [, line] of proseLines(text)) {
    const m = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (!m) continue;
    const base = m[1].toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    out.add(count === 0 ? base : `${base}-${count}`);
  }
  return out;
}

const LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/** Relative links and images must resolve inside this folder, and a #fragment must be a heading of the page it names. */
export function linkProblems(name, text, pages, existsHere) {
  const problems = [];
  for (const m of text.matchAll(LINK)) {
    const target = m[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const [file, fragment] = target.split("#");
    const page = file === "" ? name : file;
    if (file !== "" && !existsHere(file)) { problems.push(`${name}: link '${target}' does not resolve in this folder`); continue; }
    if (fragment !== undefined && pages.has(page) && !anchorsOf(pages.get(page)).has(fragment)) problems.push(`${name}: link '${target}' names a heading that does not exist`);
  }
  return problems;
}

// ---- the matrix and what the README says about it ------------------------------------------------------------------

/** "R01 to R03, R05": a run of three or more becomes a range, anything shorter is listed. The README uses the same rule. */
export function compress(ids) {
  const numbers = ids.map((id) => Number(id.slice(1)));
  const label = (n) => `R${String(n).padStart(2, "0")}`;
  const out = [];
  for (let from = 0; from < numbers.length;) {
    let to = from;
    while (to + 1 < numbers.length && numbers[to + 1] === numbers[to] + 1) to += 1;
    if (to - from >= 2) out.push(`${label(numbers[from])} to ${label(numbers[to])}`);
    else for (let k = from; k <= to; k += 1) out.push(label(numbers[k]));
    from = to + 1;
  }
  return out.join(", ");
}

export function claimProblems(readme, rows) {
  const ids = (decision) => rows.filter((row) => row.decision === decision).map((row) => row.id);
  const [reuse, extend, gap] = DECISIONS.map(ids);
  const cells = (row) => Object.values(row);
  const marks = rows.reduce((sum, row) => sum + cells(row).reduce((n, cell) => n + cell.split("[N").length - 1, 0), 0);
  const marked = rows.filter((row) => cells(row).some((cell) => cell.includes("[N"))).length;
  const notRead = rows.reduce((sum, row) => sum + cells(row).filter((cell) => cell.includes("Not read")).length, 0);
  const wanted = [
    `**${rows.length} rows, three outcomes.** ${reuse.length} surfaces are covered`,
    `${extend.length} need an extension of a shared component`,
    `${gap.length} are named gaps`,
    `Reuse as is (${reuse.length}): ${compress(reuse)}.`,
    `Extend the shared component (${extend.length}): ${compress(extend)}.`,
    `Named gap (${gap.length}): ${compress(gap)}.`,
    `\`[N]\` marks ${marks} gaps in ${marked} of the ${rows.length} rows`,
    `${notRead} cells say "Not read"`,
  ];
  const flat = readme.replace(/\s+/g, " ");
  return wanted.filter((sentence) => !flat.includes(sentence)).map((sentence) => `README.md does not say '${sentence}', which is what matrix.csv gives`);
}

const COUNT_CLAIM = /((?:apps|packages)\/[\w./-]+\.test\.tsx?) \((\d+) tests?\b/g;

/** "path.test.tsx (13 tests" must match the number of it() and test() calls the file has; a parametrised file is skipped, as its count is not in its text. */
export function testCountProblems(name, text, readAtBase) {
  const problems = [];
  for (const [, path, claimed] of text.matchAll(COUNT_CLAIM)) {
    let source;
    try { source = readAtBase(path); } catch { problems.push(`${name}: ${path} cannot be read at the revision`); continue; }
    if (/\b(?:it|test)\.each\b/.test(source)) continue;
    const found = (source.match(/^\s*(?:it|test)(?:\.(?:skip|only|concurrent))?\s*\(/gm) ?? []).length;
    if (found !== Number(claimed)) problems.push(`${name}: ${path} is said to have ${claimed} tests; a text search finds ${found}`);
  }
  return problems;
}

// ---- scope, pictures and private text ------------------------------------------------------------------------------

export function scopeProblems(files) {
  return files.filter((file) => !file.startsWith(FOLDER)).map((file) => `${file} is outside ${FOLDER}`);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function pictureProblems(name, bytes) {
  const problems = [];
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) problems.push(`${name} is not a PNG file`);
  if (bytes.length > MAX_PICTURE_BYTES) problems.push(`${name} is ${bytes.length} bytes, over the ${MAX_PICTURE_BYTES} limit`);
  return problems;
}

// Built from parts so that this file, which is scanned like the others, does not hold the text it forbids.
const EM_DASH = String.fromCharCode(0x2014);
const EMOJI = /\p{Extended_Pictographic}/u;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[A-Za-z][\w-]*)+/;

/** What must not appear: this machine's home folder and the git author's name and address (read at run time, never written down here), and the fixed shapes below. */
function forbiddenEntries() {
  const entries = [];
  const add = (value) => { if (typeof value === "string" && value.trim().length >= 5) entries.push(value.trim()); };
  add(homedir());
  for (const key of ["user.name", "user.email"]) {
    try {
      const value = git(["config", key]).trim();
      add(value);
      for (const part of value.split(/[\s@]+/)) add(part);
    } catch { /* No value is set: there is nothing to forbid from it. */ }
  }
  const slash = "/";
  entries.push([slash, "Users", slash].join(""), [slash, "private", slash].join(""), ["~", slash, "."].join(""), [".", "codex"].join(""));
  return entries;
}

export function forbiddenProblems(name, text, entries) {
  const problems = [];
  text.split("\n").forEach((line, at) => {
    const lower = line.toLowerCase();
    // The matched text is not printed, so a failing run does not copy the private text into a log.
    entries.forEach((entry, index) => { if (lower.includes(entry.toLowerCase())) problems.push(`${name}:${at + 1}: holds text from the forbidden list (entry ${index + 1} of ${entries.length})`); });
    if (EMAIL.test(line)) problems.push(`${name}:${at + 1}: holds something shaped like an email address`);
    if (line.includes(EM_DASH)) problems.push(`${name}:${at + 1}: holds an em dash`);
    if (EMOJI.test(line)) problems.push(`${name}:${at + 1}: holds an emoji`);
  });
  return problems;
}

// ---- running them ------------------------------------------------------------------------------------------------------

// The web fixture the editor demo drives defines its own file name; the pages say it, and it is a name there, not a path here.
const FIXTURE = "apps/web/e2e/machine-files.tsx";
// This file's own self-test holds paths, counts and links that are wrong on purpose, so the checks that read cited paths skip it.
const SELF = "tools/check.mjs";

function fixtureNames(readAtBase) {
  return new Set([...readAtBase(FIXTURE).matchAll(/"([\w./-]+\.\w+)"/g)].map((m) => m[1]));
}

// Every file that differs from the inspected revision. When a newer alpha is merged into the branch, the files that came with
// that merge differ too, so the scope check then names them: run it before such a merge, or read its list against the merge.
function changedFiles() {
  const tracked = git(["diff", "--name-only", "-z", BASE]).split("\0").filter(Boolean);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
  return [...new Set([...tracked, ...untracked])];
}

function collect() {
  const here = (path) => existsSync(join(DIR, path));
  const files = walk(DIR);
  const texts = new Map();
  for (const file of files) {
    if (/\.(md|csv|mjs|py)$/.test(file)) texts.set(relative(DIR, file).split("\\").join("/"), readFileSync(file, "utf8"));
  }
  return { here, files, texts };
}

function runAll() {
  const results = [];
  const record = (name, problems, detail) => results.push({ name, problems, detail });
  // The revision comes first: every other check reads the tree at it, so without the commit none of them can say anything and the
  // run stops here with this message and not with a git error from the first read.
  let revision = [];
  try { git(["cat-file", "-e", `${BASE}^{commit}`]); } catch { revision = [`commit ${BASE} is not in this clone; fetch it first`]; }
  record("revision", revision, `commit ${BASE.slice(0, 12)} exists`);
  if (revision.length > 0) return results;
  const tree = loadTree();
  const { here, files, texts } = collect();
  const pages = new Map([...texts].filter(([name]) => name.endsWith(".md")));

  record("files", REQUIRED.filter((path) => !here(path)).map((path) => `${path} is missing`), `${REQUIRED.length} required files`);
  record("scope", scopeProblems(changedFiles()), `every changed or new file is under ${FOLDER}, which covers every manifest and lockfile`);

  const rows = readMatrix(join(DIR, "matrix.csv"));
  record("matrix", [], `${rows.length} rows, 17 cells each, ids unique, no empty cell, decisions from the allowed three`);
  const readme = texts.get("README.md") ?? "";
  let blockProblems = [];
  try { blockProblems = drawn(readme) === readme ? [] : ["README.md matrix or census block is not what its source gives; run tools/build-tables.mjs --write"]; } catch (error) { blockProblems = [`generated blocks could not be drawn: ${error.message}`]; }
  record("blocks", blockProblems, "the matrix tables equal matrix.csv and the census block equals a fresh run of tools/census.py");
  record("claims", claimProblems(readme, rows), "the counts and id lists README.md states are the matrix's own");

  const everyText = [...texts];
  const per = (check) => everyText.flatMap(([name, text]) => check(name, text));
  const perCited = (check) => everyText.filter(([name]) => name !== SELF).flatMap(([name, text]) => check(name, text));
  const readAtBase = (path) => git(["show", `${BASE}:${path}`]);
  const known = fixtureNames(readAtBase);
  const markdown = [...texts].filter(([name]) => name.endsWith(".md"));
  const cited = everyText.filter(([name]) => name !== SELF);
  // A check that looked at nothing proves nothing, so each one that reads a kind of thing says how many it read and fails on none.
  const seen = (regex, list) => list.reduce((n, [, text]) => n + [...text.matchAll(regex)].length, 0);
  const vacuous = (examined, what) => (examined === 0 ? [`no ${what} were found, so this check proved nothing`] : []);
  const tables = markdown.reduce((n, [, text]) => n + tableCount(text), 0);
  record("tables", [...vacuous(tables, "tables"), ...markdown.flatMap(([name, text]) => tableProblems(name, text))], `${tables} tables, every row with as many cells as its header`);
  record("fences", markdown.flatMap(([name, text]) => fenceProblems(name, text)), "every code fence is closed");
  record("whitespace", per(whitespaceProblems), "no trailing whitespace, one final newline");
  const links = seen(LINK, markdown);
  record("links", [...vacuous(links, "links"), ...markdown.flatMap(([name, text]) => linkProblems(name, text, pages, here))], `${links} relative links, images and #fragments resolve`);
  const tokens = new Set(cited.flatMap(([, text]) => [...pathTokens(text).keys()])).size;
  record("paths", [...vacuous(tokens, "cited paths"), ...perCited((name, text) => pathProblems(name, text, tree, here, known))], `${tokens} cited paths and file names exist at the revision or in this folder`);
  const urls = seen(REPO_URL, cited);
  record("revision links", [...vacuous(urls, "links into the repository"), ...perCited((name, text) => urlProblems(name, text, tree))], `${urls} links into ${REPOSITORY} name the revision and a path that exists at it`);
  const claims = seen(COUNT_CLAIM, cited);
  record("test counts", [...vacuous(claims, "test-count claims"), ...perCited((name, text) => testCountProblems(name, text, readAtBase))], `${claims} claims of 'file.test.tsx (N tests' match a text search of that file`);
  const entries = forbiddenEntries();
  record("private text", per((name, text) => forbiddenProblems(name, text, entries)), "no home folder, git author, email address, em dash or emoji");
  const pictures = files.filter((file) => file.endsWith(".png"));
  record("pictures", pictures.flatMap((file) => pictureProblems(relative(DIR, file), readFileSync(file))), `${pictures.length} PNG files, each at most ${MAX_PICTURE_BYTES} bytes`);
  return results;
}

// ---- the checker's own test: each check must refuse a fault and accept the right thing ----------------------------

function selfTest() {
  const tree = loadTree();
  const none = () => false;
  const forbidden = ["Secret Person"];
  const good = "| a | b |\n| --- | --- |\n| 1 | 2 |\n";
  const rows = [
    { id: "R01", decision: "reuse as is", a: "x [N]" }, { id: "R02", decision: "reuse as is", a: "y" }, { id: "R03", decision: "reuse as is", a: "Not read" },
    { id: "R04", decision: "extend the shared component", a: "z [N] [N]" }, { id: "R05", decision: "extend the shared component", a: "z" },
    { id: "R07", decision: "named gap", a: "w" },
  ];
  const readme = "**6 rows, three outcomes.** 3 surfaces are covered; 2 need an extension of a shared component; 1 are named gaps. Reuse as is (3): R01 to R03. Extend the shared component (2): R04, R05. Named gap (1): R07. `[N]` marks 3 gaps in 2 of the 6 rows; 1 cells say \"Not read\".";
  // The reader is shared by both tools, so each shape of field it may meet is tried here (rule 9 of the repository's review
  // standard): a comma, a doubled quote and a line break inside quotes, both line endings, no final line break, an empty
  // field in the middle and at the end, a blank line, and a quote that is never closed.
  const same = (text, want) => JSON.stringify(parseCsv(text)) === JSON.stringify(want);
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  const cases = [
    ["a comma inside quotes stays in its field", () => same('"a,b",c\n', [["a,b", "c"]])],
    ["a doubled quote is one quote", () => same('"say ""hi""",c\n', [['say "hi"', "c"]])],
    ["a line break inside quotes stays in its field", () => same('"a\nb",c\n', [["a\nb", "c"]])],
    ["a carriage return and line feed end a row once", () => same("a,b\r\nc,d\r\n", [["a", "b"], ["c", "d"]])],
    ["a last row with no final line break is kept", () => same("a,b\nc,d", [["a", "b"], ["c", "d"]])],
    ["an empty field is kept in the middle and at the end", () => same("a,,c\nd,\n", [["a", "", "c"], ["d", ""]])],
    ["a blank line is not a row", () => same("a,b\n\nc,d\n", [["a", "b"], ["c", "d"]])],
    ["a quote that is never closed is refused", () => throws(() => parseCsv('"a,b\n'))],
    ["a table row with too few cells is refused", () => tableProblems("t", "| a | b |\n| --- | --- |\n| 1 |\n").length > 0],
    ["an unescaped pipe that adds a cell is refused", () => tableProblems("t", "| a | b |\n| --- | --- |\n| 1 | x | y |\n").length > 0],
    ["an escaped pipe stays in its cell and is accepted", () => tableProblems("t", "| a | b |\n| --- | --- |\n| 1 | x \\| y |\n").length === 0],
    ["a backslash before a pipe is escaped by escapeCell and an escaped backslash before a bare pipe is refused", () => {
      const escaped = escapeCell("x\\|y");
      return escaped === "x\\\\\\|y"
        && !hasUnescapedPipe(escaped)
        && hasUnescapedPipe("x\\\\|y")
        && tableProblems("t", `| a | b |\n| --- | --- |\n| 1 | ${escaped} |\n`).length === 0
        && tableProblems("t", "| a | b |\n| --- | --- |\n| 1 | x\\\\|y |\n").length > 0;
    }],
    ["escapeRegExp escapes backslashes and all regex metacharacters", () => {
      const raw = "https://example.com/a\\b+(c)?[d]^$";
      const re = new RegExp(`^${escapeRegExp(raw)}$`);
      return re.test(raw) && !re.test("https://exampleXcom/ab");
    }],
    ["a table without a separator row is refused", () => tableProblems("t", "| a | b |\n| 1 | 2 |\n").length > 0],
    ["a table inside a code fence is not read as a table", () => tableProblems("t", "```\n| a | b |\n| 1 |\n```\n").length === 0],
    ["a good table is accepted", () => tableProblems("t", good).length === 0],
    ["an unclosed fence is refused", () => fenceProblems("t", "```\ncode\n").length > 0],
    ["a closed fence is accepted", () => fenceProblems("t", "```\ncode\n```\n").length === 0],
    ["trailing whitespace is refused", () => whitespaceProblems("t", "a \n").length > 0],
    ["a missing final newline is refused", () => whitespaceProblems("t", "a").length > 0],
    ["clean text is accepted", () => whitespaceProblems("t", "a\n").length === 0],
    ["a path that does not exist is refused", () => pathProblems("t", "see `packages/ui-kit/src/Nope.tsx`", tree, none).length > 0],
    ["a path that exists is accepted, with a line suffix", () => pathProblems("t", "see `packages/ui-kit/src/Switch.tsx:12`", tree, none).length === 0],
    ["a bare name that matches no file is refused", () => pathProblems("t", "see Nope.tsx", tree, none).length > 0],
    ["a bare name that is the end of a real path is accepted", () => pathProblems("t", "see Switch.tsx", tree, none).length === 0],
    ["a partial path is matched by its end", () => pathProblems("t", "see pages/TeamPeople.tsx", tree, none).length === 0],
    ["a folder of another repository written with its repository name is not read as ours", () => pathProblems("t", "159 on `assistant-ui/packages/react`", tree, none).length === 0],
    ["a sibling named from the citing file's folder is accepted", () => pathProblems("tools/x.mjs", "import './csv.mjs'", tree, (path) => path === "tools/csv.mjs").length === 0],
    ["a name the pretend client defines is accepted only when it is listed", () => pathProblems("t", "src/cart.ts", tree, none, new Set(["src/cart.ts"])).length === 0 && pathProblems("t", "src/cart.ts", tree, none).length > 0],
    ["this folder's own name is accepted", () => pathProblems("t", `see ${FOLDER.slice(0, -1)}`, tree, () => true).length === 0],
    ["the folders above this one are accepted, and a lookalike or another item's folder is not", () => pathProblems("t", "see `docs/ux` and `docs/ux/m0`", tree, none).length === 0
      && pathProblems("t", "see `docs/uxx`", tree, none).length > 0 && pathProblems("t", "see `docs/ux/m0/1108`", tree, none).length > 0],
    ["a rooted folder that does not exist is refused", () => pathProblems("t", "see `packages/not-a-package`", tree, none).length > 0],
    ["a link naming another revision is refused", () => urlProblems("t", `${REPOSITORY}/blob/${"0".repeat(40)}/README.md`, tree).length > 0],
    ["a link at the revision to a missing path is refused", () => urlProblems("t", `${REPOSITORY}/blob/${BASE}/packages/ui-kit/src/Nope.tsx`, tree).length > 0],
    ["a link at the revision to a real path is accepted", () => urlProblems("t", `${REPOSITORY}/blob/${BASE}/packages/ui-kit/README.md`, tree).length === 0],
    ["a link with a placeholder path is accepted", () => urlProblems("t", `${REPOSITORY}/blob/${BASE}/<path>`, tree).length === 0],
    ["a relative link to a missing file is refused", () => linkProblems("a.md", "[x](gone.md)", new Map(), none).length > 0],
    ["a link to a heading that does not exist is refused", () => linkProblems("a.md", "[x](#nope)", new Map([["a.md", "# Here\n"]]), none).length > 0],
    ["a link to a heading with punctuation is accepted", () => linkProblems("a.md", "[x](#the-1109-inventory)", new Map([["a.md", "## The #1109 inventory\n"]]), none).length === 0],
    ["README counts that differ from the matrix are refused", () => claimProblems(readme.replace("3 surfaces", "4 surfaces"), rows).length > 0],
    ["README counts that equal the matrix are accepted", () => claimProblems(readme, rows).length === 0],
    ["a run through a symlinked folder is still this file, and another file or no path is not", () => {
      // Without resolving both paths a run through a link did nothing and exited 0, so this case is what keeps the scripts from passing unrun.
      const scratch = mkdtempSync(join(tmpdir(), "manut-1109-entry-"));
      try {
        const link = join(scratch, "folder");
        symlinkSync(DIR, link);
        return isEntry(join(link, "tools", "check.mjs"), import.meta.url) && isEntry(fileURLToPath(import.meta.url), import.meta.url)
          && !isEntry(join(link, "tools", "csv.mjs"), import.meta.url) && !isEntry(join(link, "tools", "missing.mjs"), import.meta.url) && !isEntry(undefined, import.meta.url);
      } finally { rmSync(scratch, { recursive: true, force: true }); }
    }],
    ["a file outside the folder is refused", () => scopeProblems([`${FOLDER}README.md`, "package.json"]).length === 1],
    ["files inside the folder are accepted", () => scopeProblems([`${FOLDER}README.md`, `${FOLDER}tools/check.mjs`]).length === 0],
    ["a picture one byte over the limit is refused", () => pictureProblems("p.png", Buffer.concat([PNG_SIGNATURE, Buffer.alloc(MAX_PICTURE_BYTES - PNG_SIGNATURE.length + 1)])).length > 0],
    ["a picture at the limit is accepted", () => pictureProblems("p.png", Buffer.concat([PNG_SIGNATURE, Buffer.alloc(MAX_PICTURE_BYTES - PNG_SIGNATURE.length)])).length === 0],
    ["a file that is not a PNG is refused", () => pictureProblems("p.png", Buffer.from("not a picture")).length > 0],
    ["a forbidden entry is refused without being printed", () => { const p = forbiddenProblems("t", "met Secret Person today", forbidden); return p.length === 1 && !p[0].includes("Secret"); }],
    ["something shaped like an email address is refused", () => forbiddenProblems("t", `write to someone${"@"}example.com`, forbidden).length > 0],
    ["a package version is not mistaken for an email address", () => forbiddenProblems("t", "react@1.9.0 and streamdown@2.8.3", forbidden).length === 0],
    ["an em dash is refused", () => forbiddenProblems("t", `a ${EM_DASH} b`, forbidden).length > 0],
    ["an emoji is refused", () => forbiddenProblems("t", `done ${String.fromCodePoint(0x1f600)}`, forbidden).length > 0],
    ["Thai text is accepted", () => forbiddenProblems("t", "// นัดคุณเมย์ 17.30 น.", forbidden).length === 0],
    ["a wrong test count is refused", () => testCountProblems("t", `packages/ui-kit/test/Button.test.tsx (${"9".repeat(2)} tests)`, (path) => git(["show", `${BASE}:${path}`])).length > 0],
    ["the right test count is accepted", () => {
      const source = git(["show", `${BASE}:packages/ui-kit/test/Button.test.tsx`]);
      const count = (source.match(/^\s*(?:it|test)(?:\.(?:skip|only|concurrent))?\s*\(/gm) ?? []).length;
      return testCountProblems("t", `packages/ui-kit/test/Button.test.tsx (${count} tests)`, () => source).length === 0;
    }],
  ];
  let failed = 0;
  for (const [name, run] of cases) {
    let ok = false;
    try { ok = run(); } catch (error) { console.log(`     threw: ${error.message}`); }
    if (!ok) failed += 1;
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  }
  console.log(failed === 0 ? `SELF-TEST PASS (${cases.length} cases)` : `SELF-TEST FAIL (${failed} of ${cases.length})`);
  return failed === 0;
}

function main() {
  if (process.argv.includes("--self-test")) { process.exitCode = selfTest() ? 0 : 1; return; }
  let failed = 0;
  for (const { name, problems, detail } of runAll()) {
    if (problems.length === 0) console.log(`PASS ${name} :: ${detail}`);
    else {
      failed += 1;
      console.log(`FAIL ${name} :: ${problems.length} problem${problems.length === 1 ? "" : "s"}`);
      const shown = process.argv.includes("--all") ? problems.length : MAX_SHOWN;
      for (const problem of problems.slice(0, shown)) console.log(`       ${problem}`);
      if (problems.length > shown) console.log(`       ... and ${problems.length - shown} more (--all prints them)`);
    }
  }
  console.log(failed === 0 ? "RESULT PASS" : `RESULT FAIL (${failed} check${failed === 1 ? "" : "s"})`);
  process.exitCode = failed === 0 ? 0 : 1;
}

if (isEntry(process.argv[1], import.meta.url)) main();
