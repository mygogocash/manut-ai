// Tests of check-docs.mjs, with a stand-in for the base so they need no particular commit:
//   node --test docs/ux/m0/1107/baseline/*.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkCitation, findCitations, parseLink, pathToken, tableProblems } from "./check-docs.mjs";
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
