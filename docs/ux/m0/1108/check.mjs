#!/usr/bin/env node
// Checks item uxr02's decision table and notes against the commit they were read from (README.md, "Checks"). Every path and
// line the files cite must exist at that commit, every row's symbol must sit inside the range its row cites, every test a
// fixture names must be found by its title, every quoted string must be where its row says, and every Markdown table must
// parse as a table, with as many cells in each row as in its header, as GitHub-flavoured Markdown reads it. It reads git
// through `git show` and `git cat-file` only, so it changes nothing, and it is not part of `pnpm test`: the table describes
// one commit, and later commits move the lines it cites. Markdown is parsed by the remark-gfm the desktop already depends
// on, with the remark-parse and unified that remark-gfm depends on, so the check needs `pnpm install` and adds no package.
//
// Usage, from anywhere in the repository: node docs/ux/m0/1108/check.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The commit the table was read from: alpha's head when the item started, whose CI passed. */
export const BASE = "7b3b0ee71f3c14c26f3da0b813add099923a7df3";
export const OWN_DIR = "docs/ux/m0/1108";
/** What this item adds. These are read from the working tree; everything else is read at BASE. */
export const OWN = [OWN_DIR, "docs/decisions/uxr02-states.md"];
/** The largest file `git show` may hand back. The largest file cited is under 1 MiB; anything over this is refused. */
export const MAX_SHOW_BYTES = 32 * 1024 * 1024;
export const COLUMNS = ["id", "group", "state", "clients", "owner", "source", "symbol", "signal", "preconditions", "permitted",
  "blocked", "copy_en", "copy_th", "copy_origin", "fallback", "fixture", "fixture_proves", "label", "evidence", "issue", "status"];
export const STATUSES = new Set(["merged", "in progress", "blocked", "new", "unknown"]);
export const PROVES = new Set(["yes", "partial", "no"]);
export const LABELS = new Set(["read from source", "automated check", "not measured"]);
export const PROPOSED = "proposed for #1009";
export const WORDS = "docs/design/redesign/flows/words.html";
/** The keys a synthetic fixture must have, so each says the rule, the case and what the base commit does instead. */
export const FIXTURE_KEYS = ["row", "kind", "label", "rule", "given", "when", "expect", "at_base", "existing_test"];
const FIXTURE_SEP = " ;; ";
const ROOTS = "(?:apps|packages|docs|\\.claude|\\.github)";

/** RFC 4180: fields split by commas, a quoted field may hold commas, newlines and doubled quotes. A quote that opens
 *  mid-field or never closes is an error, not a guess. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let i = 0;
  let quoted = false;
  let started = false;
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        if (i < text.length && !",\r\n".includes(text[i])) throw new Error(`text after a closing quote at offset ${i}`);
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      if (field !== "") throw new Error(`a quote inside an unquoted field at offset ${i}`);
      quoted = true;
      started = true;
      i += 1;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      started = true;
      i += 1;
      continue;
    }
    if (c === "\r" || c === "\n") {
      if (started || field !== "" || row.length) {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      started = false;
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c;
    started = true;
    i += 1;
  }
  if (quoted) throw new Error("a quoted field never closes");
  if (started || field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** `path:12` or `path:12-30`, lines counted from 1. Anything else, a line 0 or a range that runs backwards, is null. */
export function parseRange(spec) {
  const m = /^([^:\s]+):(\d+)(?:-(\d+))?$/.exec(spec);
  if (!m) return null;
  const start = Number(m[2]);
  const end = m[3] === undefined ? start : Number(m[3]);
  if (start < 1 || end < start) return null;
  return { path: m[1], start, end };
}

/** A fixture cell's entries: `path::test title` for an existing test, or a bare path for a synthetic fixture. */
export function parseFixtures(cell) {
  return cell.split(FIXTURE_SEP).map((entry) => {
    const at = entry.indexOf("::");
    return at < 0 ? { path: entry.trim(), title: null } : { path: entry.slice(0, at).trim(), title: entry.slice(at + 2).trim() };
  });
}

/** `en=<where>; th=<where>`, where a place is `words.html`, `path:line` or the proposal marker. Missing either half is null. */
export function parseOrigin(cell) {
  const out = {};
  for (const part of cell.split("; ")) {
    const m = /^(en|th)=(.+)$/.exec(part.trim());
    if (!m || out[m[1]] !== undefined) return null;
    out[m[1]] = m[2];
  }
  return out.en !== undefined && out.th !== undefined ? out : null;
}

/**
 * A function that parses Markdown into a syntax tree as GitHub-flavoured Markdown, using the remark-gfm the desktop
 * already depends on and the remark-parse and unified that remark-gfm depends on, so a table is judged by a parser of
 * that grammar and not by a pattern. A parser that cannot be loaded throws, so the check fails rather than pass on no
 * evidence.
 */
export async function gfmParser(root) {
  const gfmPath = createRequire(join(root, "apps/desktop/package.json")).resolve("remark-gfm");
  const fromGfm = createRequire(gfmPath);
  const load = (path) => import(pathToFileURL(path).href);
  const [{ unified }, { default: remarkParse }, { default: remarkGfm }] = await Promise.all([
    load(fromGfm.resolve("unified")), load(fromGfm.resolve("remark-parse")), load(gfmPath),
  ]);
  return (markdown) => unified().use(remarkParse).use(remarkGfm).parse(markdown);
}

/** The text a parsed Markdown node shows: its own value, or its children's, joined. */
const textOf = (node) => node.value ?? (node.children ?? []).map(textOf).join("");

/** Every table in a parsed Markdown tree, nested ones included, in document order. */
function tableNodes(tree) {
  const found = [];
  const walk = (node) => {
    if (node.type === "table") found.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  return found;
}

/** Repository paths a text cites, with a line or a range when it gives one. A path inside a URL is the URL's, not one. */
export function pathTokens(text) {
  const re = new RegExp(`(?<![\\w/.:-])(${ROOTS}/[A-Za-z0-9_@./-]*[A-Za-z0-9_])(?::(\\d+)(?:-(\\d+))?)?`, "g");
  const out = [];
  for (const m of text.matchAll(re)) {
    out.push({ path: m[1], start: m[2] === undefined ? null : Number(m[2]), end: m[3] === undefined ? null : Number(m[3]), at: m.index });
  }
  return out;
}

/** Links into this repository's files on GitHub, with the revision each names and its path, null for the tree's root. */
export function githubLinks(text) {
  const re = /https:\/\/github\.com\/mygogocash\/manut-ai\/(?:blob|tree)\/([^/\s)]+)(?:\/([^\s)#?]+))?/g;
  return [...text.matchAll(re)].map((m) => ({ rev: m[1], path: m[2] ?? null, at: m.index }));
}

/** The text of every cell of words.html, the term list of record, without its markup. */
export function wordCells(html) {
  const cells = new Set();
  for (const m of html.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)) {
    const text = m[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
    cells.add(text);
  }
  return cells;
}

const isOwn = (path) => OWN.some((own) => path === own || path.startsWith(`${own}/`));

/** A file's lines, counted as an editor numbers them: a final newline ends the last line rather than starting another. */
export function linesOf(text) {
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/**
 * The commit must be in this clone, or every path it should hold would read as missing; refuse with that reason instead.
 * A shallow clone may not hold it.
 */
export function assertBase(root, base = BASE) {
  try {
    execFileSync("git", ["cat-file", "-e", `${base}^{commit}`], { cwd: root, stdio: "ignore" });
  } catch {
    throw new Error(`the inspected revision ${base} is not in this clone; fetch it first`);
  }
}

/**
 * What the checks read: the base commit through git, at most `maxBytes` a file, and this item's files from the working
 * tree. The commit and the limit can be given, so a test can hold both to a repository of its own.
 */
export function gitIo(root, { base = BASE, maxBytes = MAX_SHOW_BYTES } = {}) {
  const cache = new Map();
  const show = (path) => {
    if (cache.has(path)) return cache.get(path);
    let text = null;
    try {
      text = execFileSync("git", ["show", `${base}:${path}`], { cwd: root, encoding: "utf8", maxBuffer: maxBytes, stdio: ["ignore", "pipe", "ignore"] });
    } catch (error) {
      // A file past the limit is refused with that reason, so it is never reported as missing. Any other failure is a
      // path the commit does not have, as assertBase has already found the commit.
      if (error.code === "ENOBUFS") {
        throw new Error(`${path} at ${base.slice(0, 9)} is over ${maxBytes} bytes, the most the checker reads`, { cause: error });
      }
      text = null;
    }
    cache.set(path, text);
    return text;
  };
  return {
    text: (path) => (isOwn(path) ? (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null) : show(path)),
    exists: (path) => {
      if (isOwn(path)) return existsSync(join(root, path));
      try {
        execFileSync("git", ["cat-file", "-e", `${base}:${path}`], { cwd: root, stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The rows of the table, each as an object by column; the header must be exactly COLUMNS. */
export function readRows(csvText) {
  const [header, ...body] = parseCsv(csvText);
  if (!header || header.join(",") !== COLUMNS.join(",")) throw new Error(`states.csv's header is not ${COLUMNS.join(",")}`);
  return body.map((cells, i) => {
    if (cells.length !== COLUMNS.length) throw new Error(`states.csv row ${i + 2} has ${cells.length} cells, not ${COLUMNS.length}`);
    return Object.fromEntries(COLUMNS.map((c, k) => [c, cells[k]]));
  });
}

/** Every rule a row must keep; each failure names the row and the column. */
export function checkRows(rows, io, words) {
  const fail = [];
  const seen = new Set();
  const counts = { rows: rows.length, sources: 0, tests: 0, synthetic: 0, copy: 0 };
  for (const r of rows) {
    const at = (col, why) => fail.push(`states.csv ${r.id || "?"} ${col}: ${why}`);
    for (const c of COLUMNS) if (!r[c] || !r[c].trim()) at(c, "empty");
    if (!/^[A-Z]+-\d{2}$/.test(r.id)) at("id", `not an id: ${r.id}`);
    if (seen.has(r.id)) at("id", "not unique");
    seen.add(r.id);
    if (!STATUSES.has(r.status)) at("status", `not one of ${[...STATUSES].join(", ")}`);
    if (!PROVES.has(r.fixture_proves)) at("fixture_proves", `not one of ${[...PROVES].join(", ")}`);
    if (!LABELS.has(r.label)) at("label", `not one of ${[...LABELS].join(", ")}`);
    if (/[\s;,]/.test(r.owner)) at("owner", "must be one path");
    else if (!io.exists(r.owner)) at("owner", `${r.owner} does not exist`);

    const range = parseRange(r.source);
    if (!range) at("source", `not path:line or path:start-end: ${r.source}`);
    else {
      const text = io.text(range.path);
      if (text === null) at("source", `${range.path} does not exist`);
      else {
        const lines = linesOf(text);
        if (range.end > lines.length) at("source", `${range.path} has ${lines.length} lines, not ${range.end}`);
        else if (!lines.slice(range.start - 1, range.end).join("\n").includes(r.symbol)) at("symbol", `"${r.symbol}" is not in ${r.source}`);
        else counts.sources += 1;
      }
    }

    const fixtures = parseFixtures(r.fixture);
    let tests = 0;
    for (const f of fixtures) {
      const text = io.text(f.path);
      if (text === null) {
        at("fixture", `${f.path} does not exist`);
        continue;
      }
      if (f.title !== null) {
        if (!text.includes(f.title)) at("fixture", `no test titled "${f.title}" in ${f.path}`);
        else {
          tests += 1;
          counts.tests += 1;
        }
        continue;
      }
      let doc;
      try {
        doc = JSON.parse(text);
      } catch {
        at("fixture", `${f.path} is not JSON`);
        continue;
      }
      const missing = FIXTURE_KEYS.filter((k) => doc[k] === undefined);
      if (missing.length) at("fixture", `${f.path} lacks ${missing.join(", ")}`);
      if (doc.row !== r.id) at("fixture", `${f.path} is for ${doc.row}, not ${r.id}`);
      if (doc.kind !== "synthetic" || doc.label !== "not measured") at("fixture", `${f.path} must be synthetic and not measured`);
      counts.synthetic += 1;
    }
    // A row is proved only by a test that runs; a synthetic fixture describes the rule, it proves nothing.
    if (r.fixture_proves !== "no" && tests === 0) at("fixture_proves", `${r.fixture_proves} with no existing test named`);
    if (r.status === "merged" && r.fixture_proves === "no") at("fixture_proves", "a merged state needs a test that proves it");
    // An automated check is a test that ran; README.md's Checks gives each run's command, commit and result.
    if (r.label === "automated check" && tests === 0) at("label", "an automated check names the test that ran");

    const origin = parseOrigin(r.copy_origin);
    if (!origin) at("copy_origin", `not en=...; th=...: ${r.copy_origin}`);
    else {
      for (const [lang, copy] of [["en", r.copy_en], ["th", r.copy_th]]) {
        const where = origin[lang];
        if (where === PROPOSED) continue;
        if (where === "words.html") {
          if (!words.has(copy)) at(`copy_${lang}`, `"${copy}" is not a cell of ${WORDS}`);
          else counts.copy += 1;
          continue;
        }
        const place = parseRange(where);
        if (!place || place.start !== place.end) {
          at("copy_origin", `${lang} is not words.html, path:line or "${PROPOSED}"`);
          continue;
        }
        const text = io.text(place.path);
        const line = text === null ? undefined : linesOf(text)[place.start - 1];
        if (line === undefined || !line.includes(copy)) at(`copy_${lang}`, `"${copy}" is not on ${where}`);
        else counts.copy += 1;
      }
    }
  }
  return { fail, counts };
}

/** The text with each fenced block's lines blanked, so line numbers hold and a command in a block is not read as a citation. */
export function withoutFences(text) {
  let fenced = false;
  return text.split("\n").map((line) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      return "";
    }
    return fenced ? "" : line;
  }).join("\n");
}

/** Every path a file cites exists, at BASE or in this item, and every line it names is inside that file. */
export function checkPaths(name, text, io) {
  const fail = [];
  let count = 0;
  const scanned = withoutFences(text);
  for (const t of pathTokens(scanned)) {
    const line = scanned.slice(0, t.at).split("\n").length;
    if (t.start === null) {
      if (!io.exists(t.path)) fail.push(`${name}:${line} ${t.path} does not exist`);
      else count += 1;
      continue;
    }
    const body = io.text(t.path);
    if (body === null) {
      fail.push(`${name}:${line} ${t.path} does not exist`);
      continue;
    }
    const total = linesOf(body).length;
    const end = t.end ?? t.start;
    if (end < t.start || end > total) fail.push(`${name}:${line} ${t.path}:${t.start}${t.end ? `-${t.end}` : ""} is past its ${total} lines`);
    else count += 1;
  }
  return { fail, count };
}

/** A GitHub link names BASE (or this item's branch, for its own files) and a path that exists there. */
export function checkLinks(name, text, io, branch) {
  const fail = [];
  let count = 0;
  for (const l of githubLinks(text)) {
    const line = text.slice(0, l.at).split("\n").length;
    if (l.rev === BASE) {
      if (l.path !== null && (!io.exists(l.path) || isOwn(l.path))) fail.push(`${name}:${line} ${l.path} is not at ${BASE}`);
      else count += 1;
    } else if (l.rev === branch && l.path !== null && isOwn(l.path)) {
      if (!io.exists(l.path)) fail.push(`${name}:${line} ${l.path} is not in this item`);
      else count += 1;
    } else fail.push(`${name}:${line} links ${l.rev}, not ${BASE}`);
  }
  return { fail, count };
}

/**
 * Every Markdown table parses as one, and each body row has its header's cell count, as GitHub-flavoured Markdown reads
 * it: a pipe splits a cell even inside a code span unless it is escaped, and a row with a cell too many or too few still
 * parses, so the count is compared here. A line that starts with a pipe but sits in no table and no code block shows as
 * plain text, which is a table that did not parse (a broken delimiter row, a blank line inside it), and fails.
 */
export function checkTables(name, text, parse) {
  const fail = [];
  let count = 0;
  const tree = parse(text);
  const covered = new Set();
  const cover = (node) => {
    if (node.type === "table" || node.type === "code" || node.type === "html") {
      for (let line = node.position.start.line; line <= node.position.end.line; line += 1) covered.add(line);
    }
    for (const child of node.children ?? []) cover(child);
  };
  cover(tree);
  for (const table of tableNodes(tree)) {
    const [header, ...body] = table.children;
    for (const row of body) {
      if (row.children.length === header.children.length) count += 1;
      else fail.push(`${name}:${row.position.start.line} has ${row.children.length} cells, its header ${header.children.length}`);
    }
  }
  text.split("\n").forEach((line, i) => {
    if (line.trimStart().startsWith("|") && !covered.has(i + 1)) fail.push(`${name}:${i + 1} starts with a pipe but is in no table, so it shows as text`);
  });
  return { fail, count };
}

/**
 * The README's summary table lists every row of states.csv once, with the same status. A table row counts when its first
 * cell is a row id, and its last cell is the status.
 */
export function checkSummary(readme, rows, parse) {
  const fail = [];
  const listed = new Map();
  for (const table of tableNodes(parse(readme))) {
    for (const row of table.children.slice(1)) {
      const cells = row.children.map((cell) => textOf(cell).trim());
      if (!/^[A-Z]+-\d{2}$/.test(cells[0] ?? "")) continue;
      const line = row.position.start.line;
      if (listed.has(cells[0])) fail.push(`README.md:${line} lists ${cells[0]} twice`);
      listed.set(cells[0], { status: cells[cells.length - 1], line });
    }
  }
  for (const r of rows) {
    const s = listed.get(r.id);
    if (!s) fail.push(`README.md does not list ${r.id}`);
    else if (s.status !== r.status) fail.push(`README.md:${s.line} says ${r.id} is ${s.status}, states.csv ${r.status}`);
  }
  for (const id of listed.keys()) if (!rows.some((r) => r.id === id)) fail.push(`README.md lists ${id}, which states.csv does not have`);
  return { fail, count: listed.size };
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  assertBase(root);
  const io = gitIo(root);
  const parse = await gfmParser(root);
  const branch = "ux/m0-1108-states";
  const rows = readRows(io.text(`${OWN_DIR}/states.csv`));
  const words = wordCells(io.text(WORDS) ?? "");
  const results = [];
  const r = checkRows(rows, io, words);
  results.push(["rows", r.fail, `${r.counts.rows} rows: ${r.counts.sources} sources with their symbol in range, ${r.counts.tests} tests found by title, ${r.counts.synthetic} synthetic fixtures, ${r.counts.copy} strings found where cited`]);
  const files = [`${OWN_DIR}/README.md`, `${OWN_DIR}/gaps.md`, `${OWN_DIR}/states.csv`, "docs/decisions/uxr02-states.md",
    ...readdirSync(join(root, OWN_DIR, "fixtures")).map((f) => `${OWN_DIR}/fixtures/${f}`)];
  const paths = { fail: [], count: 0 };
  const links = { fail: [], count: 0 };
  const tablesOk = { fail: [], count: 0 };
  for (const f of files) {
    const text = io.text(f);
    if (text === null) {
      paths.fail.push(`${f} does not exist`);
      continue;
    }
    for (const [acc, res] of [[paths, checkPaths(f, text, io)], [links, checkLinks(f, text, io, branch)]]) {
      acc.fail.push(...res.fail);
      acc.count += res.count;
    }
    if (f.endsWith(".md")) {
      const t = checkTables(f, text, parse);
      tablesOk.fail.push(...t.fail);
      tablesOk.count += t.count;
    }
  }
  results.push(["paths", paths.fail, `${paths.count} cited paths and lines resolve at ${BASE.slice(0, 9)} or in this item`]);
  results.push(["links", links.fail, `${links.count} GitHub links name ${BASE.slice(0, 9)} or this item's branch`]);
  results.push(["tables", tablesOk.fail, `${tablesOk.count} Markdown table rows parse, each with its header's cell count`]);
  const s = checkSummary(io.text(`${OWN_DIR}/README.md`) ?? "", rows, parse);
  results.push(["summary", s.fail, `README's summary lists ${s.count} rows with states.csv's status`]);
  let failed = 0;
  for (const [name, fails, ok] of results) {
    if (fails.length) {
      failed += fails.length;
      for (const f of fails) console.log(`FAIL ${name}: ${f}`);
    } else console.log(`PASS ${name}: ${ok}`);
  }
  console.log(failed ? `${failed} failures` : `all checks passed against ${BASE}`);
  process.exitCode = failed ? 1 : 0;
}

// A checker that cannot run (git missing, the parser not installed) fails with its reason rather than print no result.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.log(`FAIL checker: ${error.message}`);
    process.exitCode = 1;
  });
}
