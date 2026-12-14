// Tests of check.mjs's readers and rules, on made-up files, so they hold at any commit. Run with
// `node --test docs/ux/m0/1108/check.test.mjs`; they are kept out of `pnpm test` for the reason check.mjs gives.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BASE, COLUMNS, PROPOSED, assertBase, checkLinks, checkPaths, checkRows, checkSummary, checkTables, gfmParser, gitIo,
  githubLinks, parseCsv, parseFixtures, parseOrigin, parseRange, pathTokens, readRows, wordCells,
} from "./check.mjs";

// The real GitHub-flavoured Markdown parser the checker uses, so these tests hold the checker to that grammar.
const parse = await gfmParser(resolve(dirname(fileURLToPath(import.meta.url)), "../../../.."));

test("parseCsv reads quoted commas, doubled quotes, newlines inside quotes and CRLF", () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\r\n"x\ny",,z\n'), [["a", "b, c", 'say "hi"'], ["x\ny", "", "z"]]);
});

test("parseCsv refuses a quote that never closes and one that opens mid-field", () => {
  assert.throws(() => parseCsv('a,"b\n'), /never closes/);
  assert.throws(() => parseCsv('a,b"c"\n'), /inside an unquoted field/);
  assert.throws(() => parseCsv('a,"b"c\n'), /after a closing quote/);
});

test("parseRange takes a line or a forward range, and nothing else", () => {
  assert.deepEqual(parseRange("apps/x.ts:12"), { path: "apps/x.ts", start: 12, end: 12 });
  assert.deepEqual(parseRange("apps/x.ts:12-30"), { path: "apps/x.ts", start: 12, end: 30 });
  for (const bad of ["apps/x.ts", "apps/x.ts:0", "apps/x.ts:30-12", "apps/x.ts:a", "apps/x.ts:1-"]) assert.equal(parseRange(bad), null, bad);
});

test("parseFixtures splits entries and tells a test from a synthetic file", () => {
  assert.deepEqual(parseFixtures("a.test.ts::says hi ;; docs/f.json"), [{ path: "a.test.ts", title: "says hi" }, { path: "docs/f.json", title: null }]);
});

test("parseOrigin needs exactly one en and one th", () => {
  assert.deepEqual(parseOrigin(`en=words.html; th=${PROPOSED}`), { en: "words.html", th: PROPOSED });
  assert.equal(parseOrigin("en=words.html"), null);
  assert.equal(parseOrigin("en=words.html; en=words.html"), null);
});

test("checkTables counts cells as GitHub-flavoured Markdown does: an escaped pipe joins, a pipe in code still splits", () => {
  const md = "x\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| `a\\|b` | c |\n| `a|b` | c |\n| 3 |\n";
  assert.deepEqual(checkTables("t.md", md, parse), {
    fail: ["t.md:7 has 3 cells, its header 2", "t.md:8 has 1 cells, its header 2"],
    count: 2,
  });
});

test("checkTables fails a table that does not parse, and reads nothing inside a fence", () => {
  const md = "| A | B |\n| -- | x |\n| 1 | 2 |\n\n```md\n| C | D |\n| E |\n```\n\n| F |\n| --- |\n| 4 |\n";
  assert.deepEqual(checkTables("t.md", md, parse), {
    fail: [1, 2, 3].map((n) => `t.md:${n} starts with a pipe but is in no table, so it shows as text`),
    count: 1,
  });
});

test("pathTokens finds cited paths and lines, and leaves URLs and a sentence's full stop alone", () => {
  const text = "See apps/a/b.ts:3-4 and packages/c/d.ts. Link https://github.com/mygogocash/manut-ai/blob/x/docs/e.md here.";
  assert.deepEqual(pathTokens(text).map((t) => [t.path, t.start, t.end]), [["apps/a/b.ts", 3, 4], ["packages/c/d.ts", null, null]]);
  assert.deepEqual(githubLinks(text).map((l) => [l.rev, l.path]), [["x", "docs/e.md"]]);
});

test("wordCells reads each cell's text without markup", () => {
  assert.deepEqual([...wordCells("<tr><td>Sent · 14:02</td><td><b>ส่งแล้ว</b> · 14:02</td></tr>")], ["Sent · 14:02", "ส่งแล้ว · 14:02"]);
});

/** A row that passes every rule, and files for it to cite. */
const files = {
  "apps/x/host.ts": "line one\nexport function decide() {\n  return 1;\n}\n",
  "apps/x/host.test.ts": 'it("decides once", () => {});\n',
  "apps/x/en.ts": '  "k": "Sent",\n',
  "docs/ux/m0/1108/fixtures/T-01.json": JSON.stringify({ row: "T-01", kind: "synthetic", label: "not measured", rule: "r", given: {}, when: "w", expect: "e", at_base: "a", existing_test: "none" }),
};
const io = { text: (p) => files[p] ?? null, exists: (p) => p in files };
const words = new Set(["Sent", "ส่งแล้ว"]);
const good = () => Object.fromEntries(COLUMNS.map((c) => [c, "x"]).concat([
  ["id", "T-01"], ["owner", "apps/x/host.ts"], ["source", "apps/x/host.ts:2-3"], ["symbol", "export function decide"],
  ["fixture", "apps/x/host.test.ts::decides once"], ["fixture_proves", "yes"], ["label", "read from source"], ["status", "merged"],
  ["copy_en", "Sent"], ["copy_th", "ส่งแล้ว"], ["copy_origin", "en=apps/x/en.ts:1; th=words.html"],
]));

test("checkRows passes a row whose every citation holds", () => {
  const { fail, counts } = checkRows([good()], io, words);
  assert.deepEqual(fail, []);
  assert.deepEqual(counts, { rows: 1, sources: 1, tests: 1, synthetic: 0, copy: 2 });
});

test("checkRows fails a symbol outside its range, a test it cannot find and a string not where cited", () => {
  const row = { ...good(), source: "apps/x/host.ts:3-4", fixture: "apps/x/host.test.ts::decides twice", copy_en: "Delivered" };
  assert.deepEqual(checkRows([row], io, words).fail, [
    'states.csv T-01 symbol: "export function decide" is not in apps/x/host.ts:3-4',
    'states.csv T-01 fixture: no test titled "decides twice" in apps/x/host.test.ts',
    "states.csv T-01 fixture_proves: yes with no existing test named",
    'states.csv T-01 copy_en: "Delivered" is not on apps/x/en.ts:1',
  ]);
});

test("checkRows fails a range past the end of its file, and a line that does not exist", () => {
  assert.deepEqual(checkRows([{ ...good(), source: "apps/x/host.ts:2-40" }], io, words).fail, ["states.csv T-01 source: apps/x/host.ts has 4 lines, not 40"]);
  assert.deepEqual(checkRows([{ ...good(), source: "apps/x/gone.ts:1" }], io, words).fail, ["states.csv T-01 source: apps/x/gone.ts does not exist"]);
});

test("checkRows holds a synthetic fixture to its row, and never lets it prove a merged state", () => {
  const row = { ...good(), fixture: "docs/ux/m0/1108/fixtures/T-01.json", fixture_proves: "no" };
  assert.deepEqual(checkRows([row], io, words).fail, ["states.csv T-01 fixture_proves: a merged state needs a test that proves it"]);
  assert.deepEqual(checkRows([{ ...row, status: "new" }], io, words).fail, []);
  assert.deepEqual(checkRows([{ ...row, id: "T-02", status: "new" }], io, words).fail, ["states.csv T-02 fixture: docs/ux/m0/1108/fixtures/T-01.json is for T-01, not T-02"]);
});

test("checkRows refuses an unknown status, a second id, two owners and a word that is not a cell of words.html", () => {
  const fail = checkRows([good(), { ...good(), status: "done", owner: "apps/x/host.ts; apps/x/en.ts", copy_th: "ส่ง" }], io, words).fail;
  assert.deepEqual(fail, [
    "states.csv T-01 id: not unique",
    "states.csv T-01 status: not one of merged, in progress, blocked, new, unknown",
    "states.csv T-01 owner: must be one path",
    'states.csv T-01 copy_th: "ส่ง" is not a cell of docs/design/redesign/flows/words.html',
  ]);
});

test("an automated check must name the test that ran", () => {
  assert.deepEqual(checkRows([{ ...good(), label: "automated check" }], io, words).fail, []);
  const synthetic = { ...good(), label: "automated check", fixture: "docs/ux/m0/1108/fixtures/T-01.json", fixture_proves: "no", status: "new" };
  assert.deepEqual(checkRows([synthetic], io, words).fail, ["states.csv T-01 label: an automated check names the test that ran"]);
});

test("readRows refuses a header that is not the table's, and a row with a cell missing", () => {
  assert.throws(() => readRows("id,state\nA-01,x\n"), /header/);
  assert.throws(() => readRows(`${COLUMNS.join(",")}\nA-01\n`), /row 2 has 1 cells/);
});

test("checkPaths and checkLinks hold citations to the base commit", () => {
  const text = `apps/x/host.ts:4 apps/x/host.ts:5 apps/x/nope.ts\nhttps://github.com/mygogocash/manut-ai/blob/${BASE}/apps/x/host.ts https://github.com/mygogocash/manut-ai/blob/main/apps/x/host.ts`;
  assert.deepEqual(checkPaths("n.md", text, io).fail, ["n.md:1 apps/x/host.ts:5 is past its 4 lines", "n.md:1 apps/x/nope.ts does not exist"]);
  assert.deepEqual(checkLinks("n.md", text, io, "branch").fail, [`n.md:2 links main, not ${BASE}`]);
  const roots = `https://github.com/mygogocash/manut-ai/tree/${BASE} https://github.com/mygogocash/manut-ai/tree/c80825305bf04794ac43446df72f8d60d1933f1f`;
  assert.deepEqual(checkLinks("r.md", roots, io, "branch"), { fail: ["r.md:1 links c80825305bf04794ac43446df72f8d60d1933f1f, not " + BASE], count: 1 });
});

test("checkPaths reads no citation inside a fenced block, and keeps the lines after it numbered", () => {
  const text = "```sh\napps/x/nope.ts --run\n```\napps/x/gone.ts\n";
  assert.deepEqual(checkPaths("n.md", text, io).fail, ["n.md:4 apps/x/gone.ts does not exist"]);
});

test("checkSummary needs every row once, with the table's status", () => {
  const rows = [{ id: "T-01", status: "merged" }, { id: "T-02", status: "new" }];
  const readme = "| ID | State | Status |\n| --- | --- | --- |\n| `T-01` | a | merged |\n| T-03 | c | new |\n";
  assert.deepEqual(checkSummary(readme, rows, parse).fail, ["README.md does not list T-02", "README.md lists T-03, which states.csv does not have"]);
  assert.deepEqual(checkSummary(readme.replace("| `T-01` | a | merged |", "| T-01 | a \\| b | new |"), rows.slice(0, 1), parse).fail, ["README.md:3 says T-01 is new, states.csv merged", "README.md lists T-03, which states.csv does not have"]);
  assert.deepEqual(checkSummary(`${readme}| T-01 | again | merged |\n`, rows.slice(0, 1), parse).fail, ["README.md:5 lists T-01 twice", "README.md lists T-03, which states.csv does not have"]);
});

test("gitIo reads a file of its limit, refuses one byte more with the reason, and a missing commit is not a missing file", () => {
  const dir = mkdtempSync(join(tmpdir(), "uxr02-git-"));
  try {
    // No signing and no hooks: the person's own git settings must not change what this test does.
    const git = (...args) => execFileSync("git", ["-c", "commit.gpgsign=false", "-c", `core.hooksPath=${join(dir, "no-hooks")}`, ...args],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    git("init", "-q");
    writeFileSync(join(dir, "ten.txt"), "x".repeat(10));
    writeFileSync(join(dir, "eleven.txt"), "x".repeat(11));
    git("add", "ten.txt", "eleven.txt");
    git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "files");
    const head = git("rev-parse", "HEAD");
    const io = gitIo(dir, { base: head, maxBytes: 10 });
    assert.equal(io.text("ten.txt"), "x".repeat(10));
    assert.throws(() => io.text("eleven.txt"), { message: `eleven.txt at ${head.slice(0, 9)} is over 10 bytes, the most the checker reads` });
    assert.equal(io.text("missing.txt"), null);
    assert.equal(io.exists("ten.txt"), true);
    assert.equal(io.exists("missing.txt"), false);
    assert.doesNotThrow(() => assertBase(dir, head));
    assert.throws(() => assertBase(dir), { message: `the inspected revision ${BASE} is not in this clone; fetch it first` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
