#!/usr/bin/env node
// Checks item uxr02's decision table and notes against the commit they were read from (README.md, "Checks"). Every path and
// line the files cite must exist at that commit, every row's symbol must sit inside the range its row cites, every test a
// fixture names must be declared once by that title, in a form the checker reads, every quoted string must be where its
// row says, and every Markdown table must parse as a table, with as many cells in each row as in its header, as
// GitHub-flavoured Markdown reads it. It reads git through `git cat-file` only, so it changes nothing, and it is not part
// of `pnpm test`: the table describes one commit, and later commits move the lines it cites. Markdown is parsed by the
// remark-gfm the desktop already depends on, with the remark-parse and unified that remark-gfm depends on, and test files
// by rolldown's parser, which the desktop's vite depends on, so the check needs `pnpm install` and adds no package.
//
// Usage, from anywhere in the repository: node docs/ux/m0/1108/check.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The commit the table was read from: alpha's head when the item started, whose CI passed. */
export const BASE = "7b3b0ee71f3c14c26f3da0b813add099923a7df3";
export const OWN_DIR = "docs/ux/m0/1108";
/** What this item adds. These are read from the working tree; everything else is read at BASE. */
export const OWN = [OWN_DIR, "docs/decisions/uxr02-states.md"];
/** The largest file the checker reads from git. The largest file cited is under 1 MiB; anything over this is refused. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
/**
 * The test files whose tests the checker can find, by extension: the language rolldown's parser reads each as, or Rust,
 * which is read by its `#[test]` attribute.
 */
export const TEST_LANGS = { ".ts": "ts", ".tsx": "tsx", ".mts": "ts", ".cts": "ts", ".js": "js", ".jsx": "jsx", ".mjs": "js", ".cjs": "js", ".rs": "rust" };
/** The declarations the cited tests use. A title declared any other way (it.skip, it.todo, describe.each) is refused. */
const DECLARE = new Set(["it", "test", "describe", "test.describe"]);
/** The names a test runner's calls start with, so a declaration inside describe.skip( or xdescribe( is not taken as one. */
const RUNNER = new Set(["it", "test", "describe", "xit", "xtest", "xdescribe"]);
const READS_ONLY = "; the checker reads only it(, test(, describe( and test.describe(";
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

/**
 * A function that parses a JavaScript or TypeScript file into a syntax tree, so a fixture's test is found as a
 * declaration and not as words anywhere in the file. It is rolldown's `parseAst`, which the desktop's vite already
 * depends on, so the check adds no package. A parser that cannot be loaded throws, and a file that does not parse
 * throws, so the check fails with the reason rather than pass on no evidence.
 */
export async function jsParser(root) {
  const vitePath = createRequire(join(root, "apps/desktop/package.json")).resolve("vite/package.json");
  const { parseAst } = await import(pathToFileURL(createRequire(vitePath).resolve("rolldown/parseAst")).href);
  return (text, lang, path) => parseAst(text, { lang }, path);
}

/** A callee as written, `it` or `describe.skip`, with `()` for a call inside it (`describe.skipIf()`); null for any other shape. */
function calleeName(node) {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
    const object = calleeName(node.object);
    return object === null ? null : `${object}.${node.property.name}`;
  }
  if (node.type === "CallExpression") {
    const inner = calleeName(node.callee);
    return inner === null ? null : `${inner}()`;
  }
  return null;
}

/** A first argument's text when it is a string written out whole: a quoted string, or a template with nothing in it. */
function literalTitle(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

/**
 * Each test a parsed JavaScript or TypeScript file declares, by its title as the string's value (escapes read, so
 * `'the person\'s name'` is "the person's name"), with why it does not count when it was declared some other way than
 * it(, test(, describe( or test.describe(, or inside a call of the runner's that is not one of those. A title in a
 * comment, in another call or inside a longer string is not a declaration.
 */
export function jsTests(program) {
  const found = [];
  const walk = (node, inside) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, inside);
      return;
    }
    if (!node || typeof node.type !== "string") return;
    let within = inside;
    if (node.type === "CallExpression") {
      const name = calleeName(node.callee);
      if (name !== null && RUNNER.has(name.split(/[.(]/)[0])) {
        const plain = DECLARE.has(name);
        const title = literalTitle(node.arguments[0]);
        if (title !== null) {
          const not = inside !== null ? `is inside ${inside}(${READS_ONLY}` : plain ? null : `is declared with ${name}(${READS_ONLY}`;
          found.push({ title, not });
        }
        if (!plain && inside === null) within = name;
      }
    }
    for (const [key, value] of Object.entries(node)) if (key !== "parent" && value && typeof value === "object") walk(value, within);
  };
  walk(program, null);
  return found;
}

/**
 * Each test a Rust file declares: a function whose own attribute lines, just above it, include `#[test]`, noted when
 * `#[ignore]` keeps it from running. A commented-out line does not start with `#`, so it is not read; a block comment
 * holding those lines would be (README.md, "Limits of the checks").
 */
export function rustTests(text) {
  const found = [];
  const declaration = /^((?:[ \t]*#\[[^\n]*\][ \t]*\r?\n)+)[ \t]*(?:pub(?:\([^)\n]*\))?[ \t]+)?(?:async[ \t]+)?fn[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*[<(]/gm;
  for (const m of text.matchAll(declaration)) {
    const attributes = m[1].split("\n").map((line) => line.trim());
    if (!attributes.includes("#[test]")) continue;
    found.push({ title: m[2], not: attributes.some((a) => /^#\[ignore\b/.test(a)) ? "is marked #[ignore], so it does not run" : null });
  }
  return found;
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

const HTML_ENTITIES = {
  "&nbsp;": " ",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&amp;": "&",
};

function isAsciiAlpha(code) {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isTagLeadByte(code) {
  return isAsciiAlpha(code) || code === 0x21 /* ! */ || code === 0x3f /* ? */;
}

/** Removes HTML comments and tags in a single linear pass, ignoring `<` and `>` inside quoted attribute
 *  values, handling `>` inside HTML comments, and re-checking buffered `<` and `</` prefixes so nested
 *  payloads like `<<script>script>`, `<scr<b>ipt>`, or unclosed `<<script` cannot reassemble into a tag. */
function stripHtmlTags(input) {
  const out = [];
  let i = 0;
  const len = input.length;

  const skipComment = (start) => {
    const close = input.indexOf("-->", start);
    return close === -1 ? len : close + 3;
  };

  const skipTag = (start) => {
    let depth = 1;
    let quote = "";
    let j = start;
    while (j < len) {
      const ch = input[j];
      if (quote !== "") {
        if (ch === quote) quote = "";
        j += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        j += 1;
      } else if (input.startsWith("<!--", j)) {
        j = skipComment(j + 4);
      } else if (ch === "<") {
        depth += 1;
        j += 1;
      } else if (ch === ">") {
        depth -= 1;
        j += 1;
        if (depth === 0) return j;
      } else {
        j += 1;
      }
    }
    return len;
  };

  while (i < len) {
    if (input.startsWith("<!--", i)) {
      i = skipComment(i + 4);
    } else if (input.charCodeAt(i) === 0x3c /* < */ && i + 1 < len) {
      const next = input.charCodeAt(i + 1);
      if (isTagLeadByte(next)) {
        i = skipTag(i + 2);
      } else if (next === 0x2f /* / */ && i + 2 < len && isTagLeadByte(input.charCodeAt(i + 2))) {
        i = skipTag(i + 3);
      } else {
        out.push("<");
        i += 1;
        continue;
      }
    } else {
      out.push(input[i]);
      i += 1;
      continue;
    }

    // If an unclosed tag or comment reached EOF, also drop any immediately preceding buffered `<` or `</`.
    if (i === len) {
      while (out.length > 0 && out[out.length - 1] === "<") out.pop();
      if (out.length >= 2 && out[out.length - 1] === "/" && out[out.length - 2] === "<") {
        out.pop();
        out.pop();
        while (out.length > 0 && out[out.length - 1] === "<") out.pop();
      }
      break;
    }

    while (i < len && out.length > 0) {
      const last = out[out.length - 1];
      if (last === "<") {
        if (input.startsWith("!--", i)) {
          out.pop();
          i = skipComment(i + 3);
        } else if (isTagLeadByte(input.charCodeAt(i))) {
          out.pop();
          i = skipTag(i + 1);
        } else if (input.charCodeAt(i) === 0x2f /* / */ && i + 1 < len && isTagLeadByte(input.charCodeAt(i + 1))) {
          out.pop();
          i = skipTag(i + 2);
        } else {
          break;
        }
      } else if (last === "/" && out.length >= 2 && out[out.length - 2] === "<" && isTagLeadByte(input.charCodeAt(i))) {
        out.pop();
        out.pop();
        i = skipTag(i + 1);
      } else {
        break;
      }
      if (i === len) {
        while (out.length > 0 && out[out.length - 1] === "<") out.pop();
        break;
      }
    }
  }

  return out.join("");
}

/** The text of every cell of words.html, the term list of record, without its markup. */
export function wordCells(html) {
  const cells = new Set();
  for (const m of html.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)) {
    const text = stripHtmlTags(m[1])
      .replace(/&(?:nbsp|lt|gt|quot|#39|amp);/g, (entity) => HTML_ENTITIES[entity])
      .trim();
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
 * tree. The commit and the limit can be given, so a test can hold both to a repository of its own. A path that is not
 * there reads as null. A directory has no lines to cite, so reading one as a file is refused with that reason, at the
 * commit and in this item alike, rather than read as git's listing of it.
 */
export function gitIo(root, { base = BASE, maxBytes = MAX_FILE_BYTES } = {}) {
  const cache = new Map();
  const git = (args, options = {}) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], ...options });
  const show = (path) => {
    if (cache.has(path)) return cache.get(path);
    let type;
    try {
      type = git(["cat-file", "-t", `${base}:${path}`]).trim();
    } catch {
      // A path the commit does not have, as assertBase has already found the commit.
      cache.set(path, null);
      return null;
    }
    if (type !== "blob") throw new Error(`${path} at ${base.slice(0, 9)} is a ${type === "tree" ? "directory" : type}, not a file`);
    let text;
    try {
      text = git(["cat-file", "blob", `${base}:${path}`], { maxBuffer: maxBytes });
    } catch (error) {
      // A file past the limit is refused with that reason, so it is never reported as missing; any other failure to read
      // a file the commit has is not a missing file either, so it stops the check as it came.
      if (error.code === "ENOBUFS") {
        throw new Error(`${path} at ${base.slice(0, 9)} is over ${maxBytes} bytes, the most the checker reads`, { cause: error });
      }
      throw error;
    }
    cache.set(path, text);
    return text;
  };
  const own = (path) => {
    const at = join(root, path);
    try {
      return readFileSync(at, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
      if (error?.code === "EISDIR") throw new Error(`${path} in this item is a directory, not a file`, { cause: error });
      throw error;
    }
  };
  return {
    text: (path) => (isOwn(path) ? own(path) : show(path)),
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

/**
 * Every rule a row must keep; each failure names the row and the column. `parseJs` is jsParser's function: a fixture's
 * test is found as a declaration in its parsed file, so a title in a comment, inside a longer title or in a test the
 * checker does not read as one does not count, and a title declared twice in one file names no one test.
 */
export function checkRows(rows, io, words, parseJs) {
  const fail = [];
  const seen = new Set();
  const counts = { rows: rows.length, sources: 0, tests: 0, synthetic: 0, copy: 0 };
  const exts = Object.keys(TEST_LANGS);
  const declared = new Map();
  // Each test file is read once, however many rows cite it: its tests, or why they cannot be found.
  const testsIn = (path, text) => {
    if (!declared.has(path)) {
      const lang = TEST_LANGS[extname(path)];
      let found;
      if (lang === undefined) found = `${path} is not a test file the checker reads (${exts.slice(0, -1).join(", ")} or ${exts.at(-1)})`;
      else if (lang === "rust") found = rustTests(text);
      else {
        try {
          found = jsTests(parseJs(text, lang, path));
        } catch {
          found = `${path} does not parse as ${lang}, so its tests cannot be found`;
        }
      }
      declared.set(path, found);
    }
    return declared.get(path);
  };
  for (const r of rows) {
    const at = (col, why) => fail.push(`states.csv ${r.id || "?"} ${col}: ${why}`);
    for (const c of COLUMNS) if (!r[c] || !r[c].trim()) at(c, "empty");
    if (!/^[A-Z]+-\d{2}$/.test(r.id)) at("id", `not an id: ${r.id}`);
    if (seen.has(r.id)) at("id", "not unique");
    seen.add(r.id);
    if (!STATUSES.has(r.status)) at("status", `not one of ${[...STATUSES].join(", ")}`);
    // A missing signal never backs a positive claim (README.md): a row with no signal at the inspected revision says so
    // first in its signal, and is then never merged. A signal that names "none at base" further on has one of its own.
    else if (r.status === "merged" && (r.signal ?? "").startsWith("none at base")) {
      at("status", "merged, though its signal is none at base: a state with no signal cannot be merged");
    }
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
      if (!f.path) {
        at("fixture", "an entry names no file");
        continue;
      }
      const text = io.text(f.path);
      if (text === null) {
        at("fixture", `${f.path} does not exist`);
        continue;
      }
      if (f.title !== null) {
        // An empty title is found in every file, so it would prove nothing; it is refused, as is a title of only spaces.
        if (f.title === "") {
          at("fixture", `an entry for ${f.path} names no test title`);
          continue;
        }
        const found = testsIn(f.path, text);
        if (typeof found === "string") {
          at("fixture", found);
          continue;
        }
        const same = found.filter((t) => t.title === f.title);
        if (same.length === 0) at("fixture", `no test titled "${f.title}" in ${f.path}`);
        else if (same.length > 1) at("fixture", `"${f.title}" is declared ${same.length} times in ${f.path}, so it does not name one test`);
        else if (same[0].not !== null) at("fixture", `"${f.title}" in ${f.path} ${same[0].not}`);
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

/**
 * The first and last line a parsed Markdown node holds. A node that ends at the start of a line, as a code block that
 * runs to the end of its file or list item does, holds nothing of that line.
 */
function nodeLines(node) {
  const { start, end } = node.position;
  return [start.line, end.column === 1 && end.line > start.line ? end.line - 1 : end.line];
}

/**
 * Where a Markdown file's code blocks are, as the parser reads them (fenced by backticks or tildes, of any length and
 * indented up to three spaces, or indented code): the lines they cover, and the line of each fence that never closes.
 * A fence closes on its block's last line when that line is its own character, at least as long, with only spaces
 * after it, and is not part of the code; one that does not close runs to the end of its file or list item, so
 * everything after it shows as code.
 */
export function codeBlocks(text, parse) {
  const lines = new Set();
  const unclosed = [];
  const walk = (node) => {
    if (node.type === "code") {
      const [first, last] = nodeLines(node);
      for (let line = first; line <= last; line += 1) lines.add(line);
      const raw = text.slice(node.position.start.offset, node.position.end.offset).split("\n");
      const open = /^(`{3,}|~{3,})/.exec(raw[0]);
      if (open) {
        const close = raw.length > 1 ? /^[ \t>]*(`{3,}|~{3,})[ \t]*\r?$/.exec(raw[raw.length - 1]) : null;
        // A closed block's code is the lines between its fences; a last line that looks like a fence but is code makes
        // one line more (or, in a two-line block, code that is not empty).
        const between = raw.length === 2 ? node.value === "" : node.value.split("\n").length === raw.length - 2;
        if (!(close && close[1][0] === open[1][0] && close[1].length >= open[1].length && between)) unclosed.push(first);
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(parse(text));
  return { lines, unclosed };
}

/**
 * Every path a file cites exists, at BASE or in this item, and every line it names is inside that file, counted from 1
 * and running forwards. Given the Markdown parser, a code block's lines are blanked first, so a command in one is not
 * read as a citation and the lines after it keep their numbers, and a fence that never closes fails, as it hides every
 * citation after it. A file that is not Markdown has no code blocks, so it is given no parser and all of it is read.
 */
export function checkPaths(name, text, io, parse = null) {
  const fail = [];
  let count = 0;
  let scanned = text;
  if (parse !== null) {
    const blocks = codeBlocks(text, parse);
    for (const line of blocks.unclosed) {
      fail.push(`${name}:${line} opens a code block that never closes, so what follows it shows as code and its citations are not read`);
    }
    scanned = text.split("\n").map((line, i) => (blocks.lines.has(i + 1) ? "" : line)).join("\n");
  }
  for (const t of pathTokens(scanned)) {
    const line = scanned.slice(0, t.at).split("\n").length;
    if (t.start === null) {
      if (!io.exists(t.path)) fail.push(`${name}:${line} ${t.path} does not exist`);
      else count += 1;
      continue;
    }
    const cited = `${t.path}:${t.start}${t.end === null ? "" : `-${t.end}`}`;
    if (t.start < 1) {
      fail.push(`${name}:${line} ${cited} names line 0, and lines are counted from 1`);
      continue;
    }
    if (t.end !== null && t.end < t.start) {
      fail.push(`${name}:${line} ${cited} runs backwards`);
      continue;
    }
    const body = io.text(t.path);
    if (body === null) {
      fail.push(`${name}:${line} ${t.path} does not exist`);
      continue;
    }
    const total = linesOf(body).length;
    if ((t.end ?? t.start) > total) fail.push(`${name}:${line} ${cited} is past its ${total} lines`);
    else count += 1;
  }
  return { fail, count };
}

/**
 * A GitHub link names BASE (or this item's branch, for its own files) and a path that exists there. Given the Markdown
 * parser, a relative link, as a link, an image or a reference's definition, must name a file or folder that exists: in
 * this item, or at BASE for anything else. A link to a heading of the same file (`#...`) or to another site is not read,
 * and an empty one, one that leaves the repository or one that cannot be decoded is refused.
 */
export function checkLinks(name, text, io, branch, parse = null) {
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
  if (parse === null) return { fail, count };
  const walk = (node) => {
    if ((node.type === "link" || node.type === "image" || node.type === "definition") && !/^([a-z][a-z0-9+.-]*:|#)/i.test(node.url)) {
      const at = `${name}:${node.position.start.line} links`;
      let target = null;
      try {
        target = decodeURI(node.url.replace(/[?#].*$/, ""));
      } catch {
        fail.push(`${at} ${node.url}, which cannot be decoded`);
      }
      if (target === "") fail.push(`${at} nothing`);
      else if (target !== null) {
        const path = posix.normalize(posix.join(posix.dirname(name), target)).replace(/\/$/, "");
        if (target.startsWith("/") || path === ".." || path.startsWith("../")) fail.push(`${at} ${node.url}, which is outside the repository`);
        else if (!io.exists(path)) fail.push(`${at} ${node.url}, and ${path} does not exist`);
        else count += 1;
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(parse(text));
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
      const [first, last] = nodeLines(node);
      for (let line = first; line <= last; line += 1) covered.add(line);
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

/** The README summary's columns, by their header, and the column of states.csv each one shows. */
export const SUMMARY_COLUMNS = {
  ID: "id", State: "state", Clients: "clients", Owner: "owner", Proved: "fixture_proves", Label: "label", Issue: "issue",
  Status: "status",
};

/**
 * The README's summary table lists every row of states.csv once, and each column it shows says what the row says. A table
 * row counts when its first cell is a row id; its cells are read by their table's header, which must have a Status, and a
 * header this does not know is shown as it is, unchecked.
 */
export function checkSummary(readme, rows, parse) {
  const fail = [];
  const listed = new Map();
  for (const table of tableNodes(parse(readme))) {
    const header = table.children[0].children.map((cell) => textOf(cell).trim());
    let statusless = !header.includes("Status");
    for (const row of table.children.slice(1)) {
      const cells = row.children.map((cell) => textOf(cell).trim());
      if (!/^[A-Z]+-\d{2}$/.test(cells[0] ?? "")) continue;
      if (statusless) {
        fail.push(`README.md:${table.position.start.line} lists rows in a table with no Status column`);
        statusless = false;
      }
      const line = row.position.start.line;
      if (listed.has(cells[0])) fail.push(`README.md:${line} lists ${cells[0]} twice`);
      listed.set(cells[0], { line, shown: header.map((name, i) => [name, cells[i] ?? ""]) });
    }
  }
  for (const r of rows) {
    const s = listed.get(r.id);
    if (!s) {
      fail.push(`README.md does not list ${r.id}`);
      continue;
    }
    for (const [name, value] of s.shown) {
      const column = SUMMARY_COLUMNS[name];
      // The id is how the row was found; a column the caller's row does not carry has nothing to be held to.
      if (column === undefined || column === "id" || r[column] === undefined) continue;
      if (value !== r[column]) fail.push(`README.md:${s.line} says ${r.id}'s ${name.toLowerCase()} is ${value}, states.csv ${r[column]}`);
    }
  }
  for (const id of listed.keys()) if (!rows.some((r) => r.id === id)) fail.push(`README.md lists ${id}, which states.csv does not have`);
  return { fail, count: listed.size };
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  assertBase(root);
  const io = gitIo(root);
  const parse = await gfmParser(root);
  const js = await jsParser(root);
  const branch = "ux/m0-1108-states";
  const rows = readRows(io.text(`${OWN_DIR}/states.csv`));
  const words = wordCells(io.text(WORDS) ?? "");
  const results = [];
  const r = checkRows(rows, io, words, js);
  results.push(["rows", r.fail, `${r.counts.rows} rows: ${r.counts.sources} sources with their symbol in range, ${r.counts.tests} tests found by their declaration, ${r.counts.synthetic} synthetic fixtures, ${r.counts.copy} strings found where cited`]);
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
    for (const [acc, res] of [[paths, checkPaths(f, text, io, f.endsWith(".md") ? parse : null)], [links, checkLinks(f, text, io, branch, f.endsWith(".md") ? parse : null)]]) {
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
  results.push(["links", links.fail, `${links.count} links resolve: GitHub links at ${BASE.slice(0, 9)} or this item's branch, and relative links to files that exist`]);
  results.push(["tables", tablesOk.fail, `${tablesOk.count} Markdown table rows parse, each with its header's cell count`]);
  const s = checkSummary(io.text(`${OWN_DIR}/README.md`) ?? "", rows, parse);
  results.push(["summary", s.fail, `README's summary lists ${s.count} rows, each column as states.csv has it`]);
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
