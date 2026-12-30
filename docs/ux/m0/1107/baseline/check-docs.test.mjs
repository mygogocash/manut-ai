// Tests of check-docs.mjs, with a stand-in for the base so they need no particular commit:
//   node --test docs/ux/m0/1107/baseline/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkCitation, findCitations, parseLink, pathToken, readLocalFileBounded, readerAtBase, tableProblems } from "./check-docs.mjs";
import { BASE_REVISION } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..");
const BASE_FILES = { "apps/desktop/src/i18n/index.ts": "a\nb\nc\n", "apps/desktop/src": "" };
const readBase = (p) => (p.replace(/\/$/, "") in BASE_FILES ? BASE_FILES[p.replace(/\/$/, "")] : null);
const check = (target, kind = "code", extra = {}) => checkCitation({ kind, target, line: 1 }, { root, mdDir: "docs/ux/m0/1107", readBase, ...extra });

test("pathToken takes paths and path:line, and leaves words, globs and commands alone", () => {
  assert.deepEqual(pathToken("apps/desktop/src/i18n/index.ts:12"), { path: "apps/desktop/src/i18n/index.ts", from: 12, to: 12 });
  assert.deepEqual(pathToken("apps/desktop/src/code/lane.ts:221-231"), { path: "apps/desktop/src/code/lane.ts", from: 221, to: 231 });
  assert.deepEqual(pathToken("fixtures/"), { path: "fixtures/", from: null, to: null });
  assert.deepEqual(pathToken("seed.ts:83"), { path: "seed.ts", from: 83, to: 83, bare: true });
  assert.deepEqual(pathToken("apps/desktop"), { path: "apps/desktop", from: null, to: null });
  for (const t of ["manut.code.view", "/approve", "node --test x.mjs", "*.test.mjs", "<folder>/runs.csv", "https://x.y/z", "Save and send", "a|b", "n/a", "and/or", "127.0.0.1:5391", "localhost:5373"]) {
    assert.equal(pathToken(t), null, t);
  }
});

test("findCitations reads links and code spans, and skips code fences and images", () => {
  const md = [
    "See [the plan](../../../plan.md) and `apps/desktop/src/i18n/index.ts:12`.",
    "![a picture](shot.png)",
    "```",
    "node docs/ux/m0/1107/baseline/run.mjs --out `apps/x/y.ts:3` [x](nope.md)",
    "```",
    "A word `manut.code.view` and [#1107](https://github.com/mygogocash/manut-ai/issues/1107).",
  ].join("\n");
  assert.deepEqual(findCitations(md), [
    { kind: "link", target: "../../../plan.md", line: 1 },
    { kind: "code", target: "apps/desktop/src/i18n/index.ts:12", line: 1 },
    { kind: "link", target: "https://github.com/mygogocash/manut-ai/issues/1107", line: 6 },
  ]);
});

test("parseLink tells a commit link, an issue, another site, an anchor and a path apart", () => {
  assert.deepEqual(parseLink(`https://github.com/mygogocash/manut-ai/blob/${BASE_REVISION}/apps/a.ts#L3-L5`), { kind: "commit", sha: BASE_REVISION, path: "apps/a.ts", from: 3, to: 5 });
  assert.deepEqual(parseLink("https://github.com/mygogocash/manut-ai/pull/12"), { kind: "issue", number: 12 });
  assert.deepEqual(parseLink("https://claude.ai/artifact/x"), { kind: "external" });
  assert.deepEqual(parseLink("#method"), { kind: "anchor" });
  assert.deepEqual(parseLink("script.md#L4"), { kind: "path", path: "script.md", from: 4, to: 4 });
});

test("a citation resolves at the base with its lines inside the file, or fails saying why", () => {
  assert.equal(check("apps/desktop/src/i18n/index.ts:3").ok, true);
  assert.equal(check("apps/desktop/src/i18n/index.ts:1-3").ok, true);
  assert.match(check("apps/desktop/src/i18n/index.ts:4").why, /has 3 lines/);
  assert.match(check("apps/desktop/src/i18n/index.ts:3-2").why, /has 3 lines/);
  assert.match(check("apps/desktop/src/nope.ts").why, /not at the base/);
  assert.equal(check("apps/desktop/src/").ok, true);
  assert.match(check("index.ts:3").why, /without the file's folder/);
});

test("a commit link must point at the base, and this folder's own files are read on disk", () => {
  assert.equal(check(`https://github.com/mygogocash/manut-ai/blob/${BASE_REVISION}/apps/desktop/src/i18n/index.ts#L2`, "link").ok, true);
  assert.equal(check(`https://github.com/mygogocash/manut-ai/commit/${BASE_REVISION}`, "link").note, "the base commit");
  assert.match(check("https://github.com/mygogocash/manut-ai/commit/c80825305bf04794ac43446df72f8d60d1933f1f", "link").why, /not the M0 base/);
  assert.match(check("https://github.com/mygogocash/manut-ai/blob/c80825305/apps/desktop/src/i18n/index.ts", "link").why, /not the M0 base/);
  assert.equal(check("baseline/lib.mjs", "link").ok, true);
  assert.equal(check("baseline/lib.mjs:1").ok, true);
  assert.match(check("baseline/lib.mjs:99999").why, /lines/);
  assert.match(check("baseline/missing.mjs", "link").why, /does not exist/);
  assert.match(check("../../../../../../outside.md", "link").why, /outside the repository/);
});

test("a link into this repository with a query is still checked, and one the check cannot read fails", () => {
  assert.deepEqual(parseLink("https://github.com/mygogocash/manut-ai/blob/c80825305/apps/missing.ts?plain=1"), { kind: "commit", sha: "c80825305", path: "apps/missing.ts", from: null, to: null });
  assert.match(check("https://github.com/mygogocash/manut-ai/blob/c80825305/apps/missing.ts?plain=1", "link").why, /not the M0 base/);
  assert.equal(check(`https://github.com/mygogocash/manut-ai/blob/${BASE_REVISION}/apps/desktop/src/i18n/index.ts?plain=1#L3`, "link").ok, true);
  // the repository itself, in each way of writing it, is a link into it that names no file or revision
  for (const link of ["https://github.com/mygogocash/manut-ai/pulls", "https://github.com/mygogocash/manut-ai/blob/alpha/apps/a.ts", "https://github.com/mygogocash/manut-ai", "https://github.com/mygogocash/manut-ai/", "https://www.github.com/MyGoGoCash/Manut-AI.git"]) {
    assert.equal(parseLink(link).kind, "unsupported", link);
  }
  assert.deepEqual(parseLink("https://github.com/mygogocash/manut-ai-other/blob/abc1234/x.ts"), { kind: "external" });
  assert.match(check("https://github.com/mygogocash/manut-ai/pulls", "link").why, /cannot read/);
  assert.deepEqual(parseLink("https://github.com/someone/else/blob/abc1234/x.ts"), { kind: "external" });
});

test("a path is made one form before it decides anything, so a climb out of this folder is read at the base", () => {
  // read on disk before, with the unmade path as its note; now the root's file, read through the base
  assert.equal(check("docs/ux/m0/1107/../../../../apps/desktop/src/i18n/index.ts:2").note, "apps/desktop/src/i18n/index.ts");
  assert.match(check("docs/ux/m0/1107/../../../../../outside.md").why, /outside the repository/);
  assert.equal(check("docs/ux/m0/1107/baseline/../script.md").note, "docs/ux/m0/1107/script.md");
});

test("a file over the byte limit is a FAIL and is not read, here and at the base", () => {
  const size = statSync(resolve(root, "docs/ux/m0/1107/fixtures/bakery-menu.html")).size;
  assert.equal(check("fixtures/bakery-menu.html", "link", { maxBytes: size }).ok, true);
  assert.match(check("fixtures/bakery-menu.html", "link", { maxBytes: size - 1 }).why, new RegExp(`is ${size} bytes, over the check's limit of ${size - 1}`));
  const big = check("apps/desktop/src/i18n/index.ts", "code", { readBase: () => ({ tooLarge: 99 }) });
  assert.equal(big.ok, false);
  assert.match(big.why, /99 bytes at the base, over the check's limit/);
  // the reader itself, on this checkout's own commit, which every clone has; the size is git's, whatever the working tree holds
  const file = "docs/ux/m0/1107/baseline/lib.mjs";
  const bytes = Number(execFileSync("git", ["-C", root, "cat-file", "-s", `HEAD:${file}`], { encoding: "utf8" }).trim());
  assert.deepEqual(readerAtBase(root, "HEAD", bytes - 1)(file), { tooLarge: bytes });
  assert.equal(typeof readerAtBase(root, "HEAD", bytes)(file), "string");
});

test("issue links are form only offline, and asked about online", () => {
  const link = "https://github.com/mygogocash/manut-ai/issues/1107";
  assert.equal(check(link, "link").note, "issue or pull request, form only");
  assert.equal(check(link, "link", { online: true, issueExists: () => true }).ok, true);
  assert.match(check(link, "link", { online: true, issueExists: () => false }).why, /#1107 does not exist/);
});

test("tableProblems finds a short row, a long row and a missing delimiter row, and ignores escaped pipes", () => {
  assert.deepEqual(tableProblems("| a | b |\n| --- | --- |\n| 1 | 2 |"), []);
  assert.deepEqual(tableProblems("| a | b |\n| :--- | ---: |\n| x \\| y | 2 |"), []);
  assert.deepEqual(tableProblems("| a | b |\n| --- | --- |\n| 1 |"), [{ line: 3, problem: "1 cells where the header has 2" }]);
  assert.deepEqual(tableProblems("| a | b |\n| --- | --- |\n| 1 | 2 | 3 |"), [{ line: 3, problem: "3 cells where the header has 2" }]);
  assert.deepEqual(tableProblems("| a | b |\n| 1 | 2 |"), [{ line: 1, problem: "a table needs a delimiter row under its header" }]);
  assert.deepEqual(tableProblems("```\n| not | a table\n```"), []);
});

test("a fence closes only at a fence of its own character and at least its length, with nothing after it", () => {
  const md = ["````md", "```", "`apps/inside.ts:1`", "````", "`apps/after.ts:2`", "~~~", "`apps/tilde.ts:3`", "```", "`apps/still.ts:4`", "~~~", "```", "``` js", "`apps/open.ts:5`", "```", "`apps/out.ts:6`"].join("\n");
  assert.deepEqual(findCitations(md).map((c) => c.target), ["apps/after.ts:2", "apps/out.ts:6"]);
  // three backticks with a backtick after them on the same line are a code span, not a fence (CommonMark), so nothing is hidden
  assert.deepEqual(findCitations(["```apps/inline.ts:7```", "`apps/next.ts:8`"].join("\n")).map((c) => c.target), ["apps/inline.ts:7", "apps/next.ts:8"]);
  // a table inside a long fence is not checked, and one after it is
  assert.deepEqual(tableProblems(["````", "```", "| a | b |", "````", "| a |", "| --- |", "| 1 | 2 |"].join("\n")), [{ line: 7, problem: "2 cells where the header has 1" }]);
});

test("readLocalFileBounded reads through one descriptor, refuses symlinks and oversize files, and handles missing/dirs", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-docs-fd-"));
  try {
    const file = join(dir, "sample.md");
    const sub = join(dir, "sub");
    const link = join(dir, "link.md");
    writeFileSync(file, "hello");
    mkdirSync(sub);
    symlinkSync(file, link);

    assert.deepEqual(readLocalFileBounded(file, 5), { kind: "ok", text: "hello" });
    assert.deepEqual(readLocalFileBounded(file, 4), { kind: "too_large", size: 5 });
    assert.deepEqual(readLocalFileBounded(join(dir, "missing.md"), 10), { kind: "missing" });
    assert.deepEqual(readLocalFileBounded(join(file, "child"), 10), { kind: "missing" });
    assert.deepEqual(readLocalFileBounded(link, 10), { kind: "symlink" });
    assert.deepEqual(readLocalFileBounded(sub, 10, { allowDir: true }), { kind: "dir", text: "" });
    assert.deepEqual(readLocalFileBounded(sub, 10), { kind: "dir" });

    // Windows fallback paths: no O_NOFOLLOW (symlinks and dirs classified via parent) and EISDIR from openSync on a dir.
    const failOpen = () => {
      throw new Error("open must not be called when parent dir classification already resolved the entry");
    };
    assert.deepEqual(readLocalFileBounded(link, 10, { noFollow: null }), { kind: "symlink" });
    assert.deepEqual(readLocalFileBounded(link, 10, { noFollow: null, open: failOpen }), { kind: "symlink" });
    assert.deepEqual(readLocalFileBounded(sub, 10, { noFollow: null, allowDir: true, open: failOpen }), { kind: "dir", text: "" });
    assert.deepEqual(readLocalFileBounded(sub, 10, { noFollow: null, open: failOpen }), { kind: "dir" });
    assert.deepEqual(readLocalFileBounded(file, 10, { noFollow: null }), { kind: "ok", text: "hello" });
    assert.deepEqual(readLocalFileBounded(file, 4, { noFollow: null }), { kind: "too_large", size: 5 });
    assert.deepEqual(readLocalFileBounded(join(dir, "missing.md"), 10, { noFollow: null, open: failOpen }), { kind: "missing" });
    const eisdirOpen = () => {
      throw Object.assign(new Error("EISDIR"), { code: "EISDIR" });
    };
    assert.deepEqual(readLocalFileBounded(sub, 10, { allowDir: true, open: eisdirOpen }), { kind: "dir", text: "" });
    assert.deepEqual(readLocalFileBounded(sub, 10, { open: eisdirOpen }), { kind: "dir" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
