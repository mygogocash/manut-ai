// Tests of check.mjs's readers and rules, on made-up files, so they hold at any commit. Run with
// `node --test docs/ux/m0/1108/check.test.mjs`; they are kept out of `pnpm test` for the reason check.mjs gives.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BASE, COLUMNS, PROPOSED, assertBase, checkLinks, checkPaths, checkRows, checkSummary, checkTables, gfmParser, gitIo,
  githubLinks, jsParser, parseCsv, parseFixtures, parseOrigin, parseRange, pathTokens, readRows, wordCells,
} from "./check.mjs";

// The real parsers the checker uses, GitHub-flavoured Markdown and rolldown's JavaScript and TypeScript, so these tests
// hold the checker to those grammars.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const parse = await gfmParser(root);
const js = await jsParser(root);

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
  assert.deepEqual(
    [...wordCells("<tr><td><<script>script>Hello</</script>script></td><td><scr<b>ipt>Hi</scr<b>ipt></td><td>&amp;lt;b&amp;gt;&nbsp;&lt;x&gt;</td></tr>")],
    ["Hello", "Hi", "&lt;b&gt; <x>"],
  );
  assert.deepEqual([...wordCells("<tr><td>Safe <<script</td></tr>")], ["Safe"]);
  assert.deepEqual(
    [...wordCells('<tr><td><!-- a > b --><script>x</script>Hello</td><td><!--a>b<!--c>d-->hello</td><td><!-- a > alert(1)</td></tr>')],
    ["xHello", "hello", ""],
  );
  assert.deepEqual(
    [...wordCells('<tr><td><a title="1 < 2">ok</a></td><td><span title="a < b">keep</span></td><td><a title=\'1 < 2\' data-x=">">ok2</a></td><td>Price < 50</td></tr>')],
    ["ok", "keep", "ok2", "Price < 50"],
  );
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
  const { fail, counts } = checkRows([good()], io, words, js);
  assert.deepEqual(fail, []);
  assert.deepEqual(counts, { rows: 1, sources: 1, tests: 1, synthetic: 0, copy: 2 });
});

test("checkRows fails a symbol outside its range, a test it cannot find and a string not where cited", () => {
  const row = { ...good(), source: "apps/x/host.ts:3-4", fixture: "apps/x/host.test.ts::decides twice", copy_en: "Delivered" };
  assert.deepEqual(checkRows([row], io, words, js).fail, [
    'states.csv T-01 symbol: "export function decide" is not in apps/x/host.ts:3-4',
    'states.csv T-01 fixture: no test titled "decides twice" in apps/x/host.test.ts',
    "states.csv T-01 fixture_proves: yes with no existing test named",
    'states.csv T-01 copy_en: "Delivered" is not on apps/x/en.ts:1',
  ]);
});

test("checkRows fails a range past the end of its file, and a line that does not exist", () => {
  assert.deepEqual(checkRows([{ ...good(), source: "apps/x/host.ts:2-40" }], io, words, js).fail, ["states.csv T-01 source: apps/x/host.ts has 4 lines, not 40"]);
  assert.deepEqual(checkRows([{ ...good(), source: "apps/x/gone.ts:1" }], io, words, js).fail, ["states.csv T-01 source: apps/x/gone.ts does not exist"]);
});

test("checkRows holds a synthetic fixture to its row, and never lets it prove a merged state", () => {
  const row = { ...good(), fixture: "docs/ux/m0/1108/fixtures/T-01.json", fixture_proves: "no" };
  assert.deepEqual(checkRows([row], io, words, js).fail, ["states.csv T-01 fixture_proves: a merged state needs a test that proves it"]);
  assert.deepEqual(checkRows([{ ...row, status: "new" }], io, words, js).fail, []);
  assert.deepEqual(checkRows([{ ...row, id: "T-02", status: "new" }], io, words, js).fail, ["states.csv T-02 fixture: docs/ux/m0/1108/fixtures/T-01.json is for T-01, not T-02"]);
});

test("checkRows refuses an unknown status, a second id, two owners and a word that is not a cell of words.html", () => {
  const fail = checkRows([good(), { ...good(), status: "done", owner: "apps/x/host.ts; apps/x/en.ts", copy_th: "ส่ง" }], io, words, js).fail;
  assert.deepEqual(fail, [
    "states.csv T-01 id: not unique",
    "states.csv T-01 status: not one of merged, in progress, blocked, new, unknown",
    "states.csv T-01 owner: must be one path",
    'states.csv T-01 copy_th: "ส่ง" is not a cell of docs/design/redesign/flows/words.html',
  ]);
});

test("an automated check must name the test that ran", () => {
  assert.deepEqual(checkRows([{ ...good(), label: "automated check" }], io, words, js).fail, []);
  const synthetic = { ...good(), label: "automated check", fixture: "docs/ux/m0/1108/fixtures/T-01.json", fixture_proves: "no", status: "new" };
  assert.deepEqual(checkRows([synthetic], io, words, js).fail, ["states.csv T-01 label: an automated check names the test that ran"]);
});

test("checkRows refuses a merged row whose signal is none at base, and takes every other status", () => {
  const none = { signal: "none at base: nothing records it" };
  assert.deepEqual(checkRows([{ ...good(), ...none }], io, words, js).fail,
    ["states.csv T-01 status: merged, though its signal is none at base: a state with no signal cannot be merged"]);
  for (const status of ["in progress", "blocked", "new", "unknown"]) {
    assert.deepEqual(checkRows([{ ...good(), ...none, status }], io, words, js).fail, [], status);
  }
  // Only a signal that is none as a whole counts: a cell that names the words further on has a signal of its own.
  assert.deepEqual(checkRows([{ ...good(), signal: "LINE's 2xx; none at base for delivery" }], io, words, js).fail, []);
});

test("checkRows refuses a fixture entry that names no test title, or a title of only spaces, or no file", () => {
  for (const fixture of ["apps/x/host.test.ts::", "apps/x/host.test.ts::   "]) {
    assert.deepEqual(checkRows([{ ...good(), fixture }], io, words, js).fail, [
      "states.csv T-01 fixture: an entry for apps/x/host.test.ts names no test title",
      "states.csv T-01 fixture_proves: yes with no existing test named",
    ], fixture);
  }
  assert.deepEqual(checkRows([{ ...good(), fixture: "::decides once" }], io, words, js).fail, [
    "states.csv T-01 fixture: an entry names no file",
    "states.csv T-01 fixture_proves: yes with no existing test named",
  ]);
});

/** Test files that declare their tests in the forms the cited tests use, and in forms that must not count. */
const declared = {
  "apps/x/forms.test.ts": "it('the person\\'s name', () => {});\ntest(\"decides once\", () => {});\n"
    + "test.describe(`opens the window`, () => {});\ndescribe(\"the list\", () => {\n  it(\n    \"keeps its order\",\n    () => {},\n  );\n});\n",
  "apps/x/review.rs": "#[cfg(test)]\nmod tests {\n    #[test]\n    fn decides_once() {}\n\n    #[ignore]\n    #[test]\n    fn ignored_one() {}\n\n"
    + "    // #[test]\n    // fn commented_out() {}\n}\n",
  "apps/x/comment.test.ts": '// it("decides once", () => {});\nit("decides", () => {});\n',
  "apps/x/longer.test.ts": 'it("decides once more", () => {});\n',
  "apps/x/skipped.test.ts": 'describe.skip("old", () => {\n  it("decides once", () => {});\n});\nit.todo("decides twice");\n',
  "apps/x/twice.test.ts": 'describe("a", () => { it("decides once", () => {}); });\ndescribe("b", () => { it("decides once", () => {}); });\n',
  "apps/x/broken.test.ts": 'it("decides once", () => {\n',
  "apps/x/notes.md": "decides once\n",
};
const ioDeclared = { text: (p) => declared[p] ?? files[p] ?? null, exists: (p) => p in declared || p in files };

test("checkRows finds a fixture's test as a declaration: it, test, describe and test.describe, and a Rust #[test]", () => {
  const entries = ["the person's name", "decides once", "opens the window", "the list", "keeps its order"]
    .map((title) => `apps/x/forms.test.ts::${title}`).concat("apps/x/review.rs::decides_once");
  const { fail, counts } = checkRows([{ ...good(), fixture: entries.join(" ;; ") }], ioDeclared, words, js);
  assert.deepEqual(fail, []);
  assert.equal(counts.tests, 6);
});

test("checkRows takes no title from a comment, a longer title, a skipped or doubled test, or a file it cannot read", () => {
  const only = "; the checker reads only it(, test(, describe( and test.describe(";
  const cases = [
    ["apps/x/comment.test.ts::decides once", 'no test titled "decides once" in apps/x/comment.test.ts'],
    ["apps/x/longer.test.ts::decides once", 'no test titled "decides once" in apps/x/longer.test.ts'],
    ["apps/x/skipped.test.ts::decides once", `"decides once" in apps/x/skipped.test.ts is inside describe.skip(${only}`],
    ["apps/x/skipped.test.ts::decides twice", `"decides twice" in apps/x/skipped.test.ts is declared with it.todo(${only}`],
    ["apps/x/twice.test.ts::decides once", '"decides once" is declared 2 times in apps/x/twice.test.ts, so it does not name one test'],
    ["apps/x/broken.test.ts::decides once", "apps/x/broken.test.ts does not parse as ts, so its tests cannot be found"],
    ["apps/x/notes.md::decides once", "apps/x/notes.md is not a test file the checker reads (.ts, .tsx, .mts, .cts, .js, .jsx, .mjs, .cjs or .rs)"],
    ["apps/x/review.rs::ignored_one", '"ignored_one" in apps/x/review.rs is marked #[ignore], so it does not run'],
    ["apps/x/review.rs::commented_out", 'no test titled "commented_out" in apps/x/review.rs'],
  ];
  for (const [fixture, why] of cases) {
    assert.deepEqual(checkRows([{ ...good(), fixture }], ioDeclared, words, js).fail,
      [`states.csv T-01 fixture: ${why}`, "states.csv T-01 fixture_proves: yes with no existing test named"], fixture);
  }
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

test("checkLinks follows a relative link to a file that exists, and refuses one that is not there or leaves the repository", () => {
  const text = "[a](host.ts) [b](missing.md#top) [c](#heading) [d](https://example.com/x.md) [e](../x/en.ts) [f](../../../../out) [g]()\n\n[ref]: gone.md\n";
  assert.deepEqual(checkLinks("apps/x/n.md", text, io, "branch", parse), {
    fail: [
      "apps/x/n.md:1 links missing.md#top, and apps/x/missing.md does not exist",
      "apps/x/n.md:1 links ../../../../out, which is outside the repository",
      "apps/x/n.md:1 links nothing",
      "apps/x/n.md:3 links gone.md, and apps/x/gone.md does not exist",
    ],
    count: 2,
  });
});

test("checkPaths refuses line 0 and a range that runs backwards, each in its own words", () => {
  const text = "apps/x/host.ts:0 apps/x/host.ts:0-0 apps/x/host.ts:0-2 apps/x/host.ts:3-2 apps/x/host.ts:1-4\n";
  assert.deepEqual(checkPaths("n.md", text, io), {
    fail: [
      "n.md:1 apps/x/host.ts:0 names line 0, and lines are counted from 1",
      "n.md:1 apps/x/host.ts:0-0 names line 0, and lines are counted from 1",
      "n.md:1 apps/x/host.ts:0-2 names line 0, and lines are counted from 1",
      "n.md:1 apps/x/host.ts:3-2 runs backwards",
    ],
    count: 1,
  });
});

test("checkPaths reads no citation inside a fenced block, and keeps the lines after it numbered", () => {
  const text = "```sh\napps/x/nope.ts --run\n```\napps/x/gone.ts\n";
  assert.deepEqual(checkPaths("n.md", text, io, parse).fail, ["n.md:4 apps/x/gone.ts does not exist"]);
});

test("checkPaths takes its code blocks from the Markdown parser: tildes, longer fences, indented fences and code", () => {
  const blocks = {
    tildes: "~~~sh\napps/x/nope.ts\n~~~\napps/x/gone.ts\n",
    "four backticks holding three": "````md\n```\napps/x/nope.ts\n```\n````\napps/x/gone.ts\n",
    "a fence indented three spaces": "   ```sh\n   apps/x/nope.ts\n   ```\napps/x/gone.ts\n",
    "a fence in a block quote": "> ```sh\n> apps/x/nope.ts\n> ```\napps/x/gone.ts\n",
    "a longer closing fence": "```sh\napps/x/nope.ts\n`````\napps/x/gone.ts\n",
    "a fence-like line indented four spaces inside": "```\n    ```\n```\napps/x/gone.ts\n",
  };
  for (const [name, text] of Object.entries(blocks)) {
    const last = text.split("\n").length - 1;
    assert.deepEqual(checkPaths("n.md", text, io, parse).fail, [`n.md:${last} apps/x/gone.ts does not exist`], name);
  }
  // Four spaces make indented code, not a fence, so the line after it is text and is read.
  assert.deepEqual(checkPaths("n.md", "text\n\n    ```sh\napps/x/gone.ts\n", io, parse).fail, ["n.md:4 apps/x/gone.ts does not exist"]);
  // A code span is text on the page, so a citation in one is read.
  assert.deepEqual(checkPaths("n.md", "See `apps/x/gone.ts:2` here.\n", io, parse).fail, ["n.md:1 apps/x/gone.ts does not exist"]);
});

test("checkPaths fails a fence that never closes, which would show the rest of its file or list item as code", () => {
  const never = "Text apps/x/host.ts:1\n\n```sh\napps/x/gone.ts\n";
  assert.deepEqual(checkPaths("n.md", never, io, parse), {
    fail: ["n.md:3 opens a code block that never closes, so what follows it shows as code and its citations are not read"],
    count: 1,
  });
  const inItem = "- a\n  ```sh\n  apps/x/nope.ts\n- b apps/x/gone.ts\n";
  assert.deepEqual(checkPaths("n.md", inItem, io, parse).fail, [
    "n.md:2 opens a code block that never closes, so what follows it shows as code and its citations are not read",
    "n.md:4 apps/x/gone.ts does not exist",
  ]);
  // Four spaces make a fence-like last line code, so the block still never closes, even with no newline after it.
  assert.deepEqual(checkPaths("n.md", "```sh\napps/x/nope.ts\n    ```", io, parse).fail, [
    "n.md:1 opens a code block that never closes, so what follows it shows as code and its citations are not read",
  ]);
  // A file that is not Markdown has no code blocks, so every line of it is read.
  assert.deepEqual(checkPaths("n.csv", "```\napps/x/gone.ts\n```\n", io).fail, ["n.csv:2 apps/x/gone.ts does not exist"]);
});

test("checkSummary needs every row once, with the table's status", () => {
  const rows = [{ id: "T-01", status: "merged" }, { id: "T-02", status: "new" }];
  const readme = "| ID | State | Status |\n| --- | --- | --- |\n| `T-01` | a | merged |\n| T-03 | c | new |\n";
  assert.deepEqual(checkSummary(readme, rows, parse).fail, ["README.md does not list T-02", "README.md lists T-03, which states.csv does not have"]);
  assert.deepEqual(checkSummary(readme.replace("| `T-01` | a | merged |", "| T-01 | a \\| b | new |"), rows.slice(0, 1), parse).fail, ["README.md:3 says T-01's status is new, states.csv merged", "README.md lists T-03, which states.csv does not have"]);
  assert.deepEqual(checkSummary(`${readme}| T-01 | again | merged |\n`, rows.slice(0, 1), parse).fail, ["README.md:5 lists T-01 twice", "README.md lists T-03, which states.csv does not have"]);
});

test("checkSummary holds every column it shows to states.csv, and needs a status column", () => {
  const row = { id: "T-01", state: "Sent", clients: "desktop", owner: "apps/x/host.ts", fixture_proves: "yes", label: "automated check",
    issue: "#1 (words), #2", status: "merged" };
  const head = "| ID | State | Clients | Owner | Proved | Label | Issue | Status |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n";
  const same = "| T-01 | Sent | desktop | `apps/x/host.ts` | yes | automated check | #1 (words), #2 | merged |\n";
  assert.deepEqual(checkSummary(head + same, [row], parse), { fail: [], count: 1 });
  const drift = "| T-01 | Sent | desktop, phone | `apps/x/host.ts` | partial | read from source | #1 (words) | merged |\n";
  assert.deepEqual(checkSummary(head + drift, [row], parse).fail, [
    "README.md:3 says T-01's clients is desktop, phone, states.csv desktop",
    "README.md:3 says T-01's proved is partial, states.csv yes",
    "README.md:3 says T-01's label is read from source, states.csv automated check",
    "README.md:3 says T-01's issue is #1 (words), states.csv #1 (words), #2",
  ]);
  // A table that lists rows but names no status cannot be held to the table's status, so it fails.
  assert.deepEqual(checkSummary("| ID | State |\n| --- | --- |\n| T-01 | Sent |\n", [row], parse).fail,
    ["README.md:1 lists rows in a table with no Status column"]);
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
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "a.txt"), "a\nb\nc\n");
    mkdirSync(join(dir, "docs/ux/m0/1108"), { recursive: true });
    writeFileSync(join(dir, "docs/ux/m0/1108", "own.md"), "own\n");
    git("add", "ten.txt", "eleven.txt", "sub/a.txt");
    git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "files");
    const head = git("rev-parse", "HEAD");
    const io = gitIo(dir, { base: head, maxBytes: 10 });
    assert.equal(io.text("ten.txt"), "x".repeat(10));
    assert.throws(() => io.text("eleven.txt"), { message: `eleven.txt at ${head.slice(0, 9)} is over 10 bytes, the most the checker reads` });
    assert.equal(io.text("missing.txt"), null);
    assert.equal(io.exists("ten.txt"), true);
    assert.equal(io.exists("missing.txt"), false);
    // A directory has no lines to cite, so reading one as a file is refused with that reason, at the commit and in this
    // item alike, and it still exists for a citation without a line.
    assert.throws(() => io.text("sub"), { message: `sub at ${head.slice(0, 9)} is a directory, not a file` });
    assert.equal(io.exists("sub"), true);
    assert.equal(io.text("docs/ux/m0/1108/own.md"), "own\n");
    assert.equal(io.text("docs/ux/m0/1108/missing.md"), null);
    assert.equal(io.text("docs/ux/m0/1108/own.md/nested"), null);
    assert.throws(() => io.text("docs/ux/m0/1108"), { message: "docs/ux/m0/1108 in this item is a directory, not a file" });
    assert.doesNotThrow(() => assertBase(dir, head));
    assert.throws(() => assertBase(dir), { message: `the inspected revision ${BASE} is not in this clone; fetch it first` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
