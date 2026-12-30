#!/usr/bin/env node
// Checks the Markdown of docs/ux/m0/1107 before a commit: every source path it cites (`path:line` in code, a relative link, a
// GitHub link at a commit) resolves at the M0 base, or in this folder for the files this item adds, with its lines inside the
// file; every GitHub link at a commit points at the base; and every table row has its header's number of cells.
//
//   node docs/ux/m0/1107/baseline/check-docs.mjs            # offline: issue links are checked for their form only
//   node docs/ux/m0/1107/baseline/check-docs.mjs --online   # also asks GitHub, through gh, that each issue or PR exists
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readSync, readdirSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE_REVISION } from "./lib.mjs";

const REPO = "mygogocash/manut-ai";
/** The folder this item owns; a path inside it is checked on disk, since the base does not have it. */
const OWN = "docs/ux/m0/1107";
/** Top-level folders whose paths are read from the repository's root rather than from the Markdown file's own folder. */
const ROOTED = /^(apps|packages|docs|\.github|\.claude|scripts|patches)\//;
/** The most Markdown files one check reads, so a mistaken folder cannot make it walk a whole disk. */
const MAX_FILES = 200;
/** The largest file one check reads, in bytes: about ten times the largest this folder cites (docs/plan.md, 432 KB at the base).
 *  A larger file is a FAIL, named and not read, so one mistaken citation cannot make the check load anything that size. */
export const MAX_FILE_BYTES = 4 * 2 ** 20;
/** A table's second line, as GitHub reads it: cells of three or more dashes, each with an optional colon at either end. */
const DELIMITER_ROW = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;

/** Which lines of a Markdown file are in a fenced code block, its fences included, as CommonMark reads fences: three or more
 *  backticks or tildes open one (a backtick fence's info string has no backtick), and only a fence of the same character, at
 *  least as long, with nothing after it but spaces, closes it. */
export function fencedLines(lines) {
  let open = null;
  return lines.map((text) => {
    if (open) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(text);
      if (close && close[1][0] === open[0] && close[1].length >= open.length) open = null;
      return true;
    }
    const start = /^\s*(`{3,}|~{3,})(.*)$/.exec(text);
    if (start && !(start[1][0] === "`" && start[2].includes("`"))) {
      open = start[1];
      return true;
    }
    return false;
  });
}

/** Every place a Markdown file cites a path or a link, with the line it is on. Code fences are skipped: a command in one is an
 *  example, not a citation. */
export function findCitations(markdown) {
  const out = [];
  const lines = markdown.split("\n");
  const fenced = fencedLines(lines);
  lines.forEach((text, i) => {
    if (fenced[i]) return;
    for (const m of text.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g)) out.push({ kind: "link", target: m[1], line: i + 1 });
    // code spans outside links: a path with a slash, or anything with a :line, is a citation
    for (const m of text.replace(/\[[^\]]*\]\([^)]*\)/g, "").matchAll(/`([^`\n]+)`/g)) {
      const token = m[1].trim();
      if (pathToken(token)) out.push({ kind: "code", target: token, line: i + 1 });
    }
  });
  return out;
}

/** A code span that names a file: `dir/file.ext`, `dir/`, or either with `:12` or `:12-34`. Globs, placeholders, URLs and
 *  commands (anything with a space) are not citations. */
export function pathToken(token) {
  if (/[\s*<>{}$|]/.test(token) || /^[a-z]+:\/\//i.test(token)) return null;
  const m = /^((?:\.\.?\/)?[\w.@-]+(?:\/[\w.@-]+)*\/?)(?::(\d+)(?:-(\d+))?)?$/.exec(token);
  if (!m) return null;
  const [, path, a, b] = m;
  if (!path.includes("/") && a === undefined) return null;
  // a path has a file's extension, ends in a folder's slash, or starts at a top-level folder; `n/a` and `and/or` do none
  if (a === undefined && !/\.[A-Za-z0-9]+$/.test(path) && !path.endsWith("/") && !ROOTED.test(path)) return null;
  // a file named without its folder, `seed.ts:83`, has a letter in its extension; `127.0.0.1:5391` and `localhost:5373` do not
  if (!path.includes("/") && a !== undefined) return /\.[A-Za-z][A-Za-z0-9]*$/.test(path) ? { path, from: Number(a), to: Number(b ?? a), bare: true } : null;
  return { path, from: a === undefined ? null : Number(a), to: a === undefined ? null : Number(b ?? a) };
}

/** What a link points at: a file at a commit on GitHub, an issue or pull request, another site, or a path in the repository. A
 *  link into this repository in any other form is `unsupported`, a FAIL, never another site: the check could not read it. */
export function parseLink(target) {
  if (/^https?:\/\//i.test(target)) {
    let u;
    try {
      u = new URL(target);
    } catch {
      return { kind: "unsupported", why: "a link that does not parse" };
    }
    // the repository itself is a link into it too, with or without a trailing slash or `.git`, and GitHub reads its name in any
    // case; a repository whose name only starts with this one's, such as manut-ai-other, is another site
    const into = new RegExp(`^/${REPO.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")}(?:\\.git)?(?:/|$)`, "i").exec(u.pathname);
    if (u.hostname.toLowerCase().replace(/^www\./, "") !== "github.com" || !into) return { kind: "external" };
    // the parts are read apart, so a query such as ?plain=1 cannot hide a file link from the revision and path checks
    const rest = u.pathname.slice(into[0].length);
    const lines = /^#L(\d+)(?:-L(\d+))?$/.exec(u.hash);
    const at = /^(?:blob|tree)\/([0-9a-f]{7,40})\/(.+)$/.exec(rest);
    if (at) return { kind: "commit", sha: at[1], path: decodeURIComponent(at[2]), from: lines ? Number(lines[1]) : null, to: lines ? Number(lines[2] ?? lines[1]) : null };
    const commit = /^commit\/([0-9a-f]{7,40})\/?$/.exec(rest);
    if (commit) return { kind: "commit", sha: commit[1], path: null, from: null, to: null };
    const issue = /^(?:issues|pull)\/(\d+)\/?$/.exec(rest);
    if (issue) return { kind: "issue", number: Number(issue[1]) };
    return { kind: "unsupported", why: "a link into this repository that the check cannot read; link a file at the base, the base commit, an issue or a pull request" };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return { kind: "external" };
  if (target.startsWith("#")) return { kind: "anchor" };
  const [path, frag] = target.split("#");
  const lines = /^L(\d+)(?:-L(\d+))?$/.exec(frag ?? "");
  return { kind: "path", path: decodeURIComponent(path), from: lines ? Number(lines[1]) : null, to: lines ? Number(lines[2] ?? lines[1]) : null };
}

/** Rows of a table whose cell count is not the header's, and tables with no delimiter row. Escaped pipes are not cell edges. */
export function tableProblems(markdown) {
  const problems = [];
  const lines = markdown.split("\n");
  const fenced = fencedLines(lines);
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i] || !lines[i].trimStart().startsWith("|")) continue;
    const start = i;
    while (i + 1 < lines.length && lines[i + 1].trimStart().startsWith("|")) i++;
    const block = lines.slice(start, i + 1);
    const cells = (l) => l.trim().replaceAll("\\|", "").replace(/^\|/, "").replace(/\|$/, "").split("|").length;
    if (block.length < 2 || !DELIMITER_ROW.test(block[1].trim())) {
      problems.push({ line: start + 1, problem: "a table needs a delimiter row under its header" });
      continue;
    }
    const want = cells(block[0]);
    block.forEach((l, k) => {
      if (cells(l) !== want) problems.push({ line: start + k + 1, problem: `${cells(l)} cells where the header has ${want}` });
    });
  }
  return problems;
}

/** Reads a file's text at the base, or null when the base has no such file. Folders read as an empty string, and a file over
 *  `maxBytes` as `{ tooLarge: <its size> }`, unread. */
export function readerAtBase(root, sha = BASE_REVISION, maxBytes = MAX_FILE_BYTES) {
  const cache = new Map();
  return (path) => {
    const clean = path.replace(/\/$/, "");
    if (cache.has(clean)) return cache.get(clean);
    const type = spawnSync("git", ["-C", root, "cat-file", "-t", `${sha}:${clean}`], { encoding: "utf8" });
    let text = null;
    if (type.status === 0 && type.stdout.trim() === "tree") text = "";
    else if (type.status === 0) {
      // its size first, from git's own record, so a file over the limit is named without being loaded
      const size = Number(execFileSync("git", ["-C", root, "cat-file", "-s", `${sha}:${clean}`], { encoding: "utf8" }).trim());
      text = size > maxBytes ? { tooLarge: size } : execFileSync("git", ["-C", root, "show", `${sha}:${clean}`], { encoding: "utf8", maxBuffer: maxBytes });
    }
    cache.set(clean, text);
    return text;
  };
}

/** Classifies `abs` through its parent directory's Dirent list on platforms without `O_NOFOLLOW` (Windows),
 *  avoiding direct `lstatSync`/`statSync` calls on `abs` while still refusing symlinks/junctions and identifying directories. */
function classifyViaParentDir(abs) {
  const parent = dirname(abs);
  const name = basename(abs);
  if (!name || parent === abs) return "dir";
  let entries;
  try {
    entries = readdirSync(parent, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return "missing";
    throw error;
  }
  const entry = entries.find((e) => e.name === name)
    ?? (process.platform === "win32" ? entries.find((e) => e.name.toLowerCase() === name.toLowerCase()) : undefined);
  if (!entry) return "missing";
  if (entry.isSymbolicLink()) return "symlink";
  if (entry.isDirectory()) return "dir";
  return "other";
}

/** Opens `abs` once without following symlinks, checks size on the open descriptor, and reads at most `maxBytes` UTF-8 bytes
 *  directly from that descriptor so there is no check-then-read filesystem race. On platforms without `O_NOFOLLOW` (Windows),
 *  classifies the entry via its parent directory first and also handles `EISDIR` cleanly when opening a directory. */
export function readLocalFileBounded(abs, maxBytes, { allowDir = false, noFollow = constants.O_NOFOLLOW ?? null, open = openSync } = {}) {
  const dirResult = allowDir ? { kind: "dir", text: "" } : { kind: "dir" };
  if (noFollow == null) {
    const parentKind = classifyViaParentDir(abs);
    if (parentKind === "missing") return { kind: "missing" };
    if (parentKind === "symlink") return { kind: "symlink" };
    if (parentKind === "dir") return dirResult;
  }
  const flags = constants.O_RDONLY | (noFollow ?? 0);
  let fd;
  try {
    fd = open(abs, flags);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return { kind: "missing" };
    if (error?.code === "ELOOP" || error?.code === "EMLINK") return { kind: "symlink" };
    if (error?.code === "EISDIR") return dirResult;
    throw error;
  }
  try {
    const st = fstatSync(fd);
    if (st.isDirectory()) return dirResult;
    if (!st.isFile()) return { kind: "unsupported" };
    if (st.size > maxBytes) return { kind: "too_large", size: st.size };
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.max(1, Math.min(64 * 1024, maxBytes + 1)));
    for (;;) {
      const n = readSync(fd, buf, 0, Math.min(buf.length, maxBytes + 1 - total), null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) return { kind: "too_large", size: total };
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return { kind: "ok", text: Buffer.concat(chunks, total).toString("utf8") };
  } finally {
    closeSync(fd);
  }
}

function lineCount(text) {
  return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
}

/** Checks one citation. `mdDir` is the Markdown file's folder relative to the root; `readBase` reads a file at the base. */
export function checkCitation(cit, { root, mdDir, readBase, online = false, issueExists = null, maxBytes = MAX_FILE_BYTES }) {
  const spot = cit.kind === "link" ? parseLink(cit.target) : { kind: "path", ...pathToken(cit.target) };
  if (spot.kind === "unsupported") return { ok: false, why: spot.why };
  if (spot.kind === "external") return { ok: true, note: "another site, not checked" };
  if (spot.kind === "anchor") return { ok: true, note: "an anchor in the same file" };
  if (spot.kind === "issue") {
    if (!online) return { ok: true, note: "issue or pull request, form only" };
    return issueExists(spot.number) ? { ok: true, note: "issue or pull request exists" } : { ok: false, why: `#${spot.number} does not exist on GitHub` };
  }
  if (spot.bare) return { ok: false, why: `${cit.target} cites a line without the file's folder; give the path from the repository's root` };
  let repoPath;
  let text;
  if (spot.kind === "commit") {
    if (spot.sha !== BASE_REVISION) return { ok: false, why: `links to ${spot.sha}, not the M0 base ${BASE_REVISION}` };
    if (spot.path === null) return { ok: true, note: "the base commit" };
    repoPath = spot.path;
    text = readBase(repoPath);
    if (text === null) return { ok: false, why: `${repoPath} is not at the base` };
  } else {
    // one form for both ways of writing a path, before anything is decided by it: `docs/ux/m0/1107/../../../../CLAUDE.md` is the
    // root's CLAUDE.md, which is read at the base like any other file outside this folder
    repoPath = posix.normalize(ROOTED.test(spot.path) ? spot.path : posix.join(mdDir.split(sep).join("/"), spot.path));
    if (repoPath === ".." || repoPath.startsWith("../") || posix.isAbsolute(repoPath)) return { ok: false, why: `${spot.path} is outside the repository` };
    const mine = repoPath === OWN || repoPath.startsWith(`${OWN}/`);
    if (mine) {
      const abs = join(root, repoPath);
      const local = readLocalFileBounded(abs, maxBytes, { allowDir: true });
      if (local.kind === "missing") return { ok: false, why: `${repoPath} does not exist in this folder` };
      if (local.kind === "symlink") return { ok: false, why: `${repoPath} is a symlink` };
      if (local.kind === "too_large") return { ok: false, why: `${repoPath} is ${local.size} bytes, over the check's limit of ${maxBytes}; not read` };
      if (local.kind !== "ok" && local.kind !== "dir") return { ok: false, why: `${repoPath} is not a regular file or directory` };
      text = local.text;
    } else {
      text = readBase(repoPath);
      if (text === null) return { ok: false, why: `${repoPath} is not at the base ${BASE_REVISION.slice(0, 9)}` };
    }
  }
  if (text !== null && typeof text === "object") return { ok: false, why: `${repoPath} is ${text.tooLarge} bytes at the base, over the check's limit of ${maxBytes}; not read` };
  if (spot.from !== null && spot.from !== undefined) {
    const n = lineCount(text);
    if (spot.from < 1 || spot.to < spot.from || spot.to > n) return { ok: false, why: `${repoPath} has ${n} lines; lines ${spot.from}-${spot.to} are not all in it` };
  }
  return { ok: true, note: repoPath };
}

function markdownFiles(dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) markdownFiles(abs, out);
    else if (entry.name.endsWith(".md")) out.push(abs);
    if (out.length > MAX_FILES) throw new Error(`more than ${MAX_FILES} Markdown files under ${dir}`);
  }
  return out;
}

function main(argv) {
  const unknown = argv.filter((a) => a !== "--online");
  if (unknown.length) {
    console.error(`unknown option: ${unknown[0]}\nUsage: node docs/ux/m0/1107/baseline/check-docs.mjs [--online]`);
    return 2;
  }
  const online = argv.includes("--online");
  const here = dirname(fileURLToPath(import.meta.url));
  const root = execFileSync("git", ["-C", here, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  if (spawnSync("git", ["-C", root, "cat-file", "-e", `${BASE_REVISION}^{commit}`]).status !== 0) {
    console.error(`The base ${BASE_REVISION} is not in this clone; fetch it first.`);
    return 2;
  }
  const readBase = readerAtBase(root);
  const known = new Map();
  const issueExists = (n) => {
    if (!known.has(n)) {
      const r = spawnSync("gh", ["api", `repos/${REPO}/issues/${n}`, "--jq", ".number"], { encoding: "utf8" });
      if (r.status !== 0 && !/Not Found|404/.test(r.stderr)) throw new Error(`gh could not read #${n}: ${r.stderr.trim()}`);
      known.set(n, r.status === 0 && r.stdout.trim() === String(n));
    }
    return known.get(n);
  };
  const files = markdownFiles(join(root, OWN));
  let cited = 0;
  let failed = 0;
  const notes = new Map();
  for (const abs of files) {
    const rel = relative(root, abs).split(sep).join("/");
    const local = readLocalFileBounded(abs, MAX_FILE_BYTES);
    if (local.kind === "too_large") {
      failed++;
      console.log(`FAIL ${rel}: ${local.size} bytes, over the check's limit of ${MAX_FILE_BYTES}; not read`);
      continue;
    }
    if (local.kind !== "ok") {
      failed++;
      console.log(`FAIL ${rel}: could not read Markdown file (${local.kind})`);
      continue;
    }
    const md = local.text;
    for (const p of tableProblems(md)) {
      failed++;
      console.log(`FAIL ${rel}:${p.line}: ${p.problem}`);
    }
    for (const cit of findCitations(md)) {
      cited++;
      const r = checkCitation(cit, { root, mdDir: dirname(rel), readBase, online, issueExists });
      if (!r.ok) {
        failed++;
        console.log(`FAIL ${rel}:${cit.line}: ${cit.target}: ${r.why}`);
      } else if (r.note) {
        const kind = r.note.includes("not checked") || r.note.includes("form only") || r.note.includes("exists") || r.note.includes("anchor") ? r.note : "resolves";
        notes.set(kind, (notes.get(kind) ?? 0) + 1);
      }
    }
  }
  console.log(`Checked ${files.length} Markdown files in ${OWN} against the base ${BASE_REVISION.slice(0, 9)}: ${cited} citations, ${failed} problems.`);
  for (const [kind, n] of notes) console.log(`  ${n} ${kind}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
