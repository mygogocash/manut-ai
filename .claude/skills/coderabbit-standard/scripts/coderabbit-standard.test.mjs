// Tests for cr-pull.py (against a stand-in gh that serves two pages of pull requests), cr-stats.py (on findings written
// the way CodeRabbit writes them) and cr-prepush.py (in a scratch repository, with a stand-in shellcheck).
// Run alone: node --test <this file>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "coderabbit-standard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const icon = (name) => `<picture><img src="https://storage.googleapis.com/coderabbit_public_assets/review-comment-icons-v1/${name}.svg" width="16" height="16" align="absmiddle" alt=""></picture>`;
// An inline finding as CodeRabbit heads it: severity, category and effort, then the title in bold on its own line.
const inline = (sev, cat, title) =>
  `<!-- coderabbit-ai-generated:v1 -->\n\n**${icon("amber-16")} ${sev}** · **${cat}** · **Quick win**\n\n\n\n**${title}**\n\nWhy it matters.\n\n<details><summary>Prompt</summary>\n\n**Not a title**\n\n</details>`;
// A security finding: its kind first, then Reachability, Exploitability and CWE lines, then the specific title.
const security = (kind, title) =>
  `**${icon("major-16")} Major** · **Security & Privacy** · **${icon("shield-plus")} Detected with Advanced Tier** · **Quick win**\n\n\n\n**${kind}**\n\n**Reachability:** External  \n**Exploitability:** Moderate  \n**CWE:** CWE-200\n\n**${title}**\n\nWhy.`;
const round = (n) => `<!-- coderabbit-ai-generated:v1 -->\n## Actionable comments\n<details><summary>Minor ${n}</summary></details>`;
const cr = { login: "coderabbitai" };
const me = { login: "someone" };

const pr = (number, threads, reviews, createdAt = "2026-12-06T00:00:00Z") => ({
  number, title: `PR ${number}`, state: "OPEN", createdAt,
  reviewThreads: { nodes: threads.map(([path, resolved, comments]) => ({ isResolved: resolved, isOutdated: false, path, line: 1, comments: { nodes: comments } })) },
  reviews: { nodes: reviews },
});

const page1 = { data: { repository: { pullRequests: { pageInfo: { hasNextPage: true, endCursor: "C1" }, nodes: [
  pr(10, [
    ["apps/web/src/a.ts", true, [{ author: cr, body: inline("Major", "Functional Correctness", "Drop a result an older request returns.") }, { author: me, body: "Fixed: each read carries a generation." }]],
    ["apps/web/src/b.ts", false, [{ author: me, body: "A person's own thread is not CodeRabbit's." }]],
  ], [{ author: cr, body: round(1) }, { author: cr, body: round(2) }, { author: cr, body: "No actionable comments were generated." }, { author: null, body: "a deleted account" }]),
] } } } };
const page2 = { data: { repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
  pr(11, [
    ["apps/api/src/c.ts", true, [{ author: cr, body: security("Sensitive Data Exposure", "Keep the token out of the log line.") }]],
    ["docs/plan.md", true, [{ author: cr, body: inline("Minor", "Maintainability & Code Quality", "The row says started.") }, { author: me, body: "Already handled: the row says done." }]],
  ], [{ author: cr, body: round(1) }]),
] } } } };

function standInGh(name) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "p1.json"), JSON.stringify(page1));
  writeFileSync(join(dir, "p2.json"), JSON.stringify(page2));
  // The stand-in records its arguments and serves the second page only when asked for the first page's cursor, and the
  // rest of a pull request's threads or of a thread's comments for their cursors; it fails the second page while
  // fail-p2 exists.
  writeFileSync(join(dir, "gh"), `#!/bin/bash\nprintf '%s\\n' "$@" >> "${dir}/args"
case " $* " in
  *" cursor=C1 "*) [ -f "${dir}/fail-p2" ] && { echo "gh: HTTP 502" >&2; exit 1; }; cat "${dir}/p2.json" ;;
  *" after=T1 "*) cat "${dir}/more-threads.json" ;;
  *" after=K1 "*) cat "${dir}/more-comments.json" ;;
  *) cat "${dir}/p1.json" ;;
esac\n`);
  chmodSync(join(dir, "gh"), 0o755);
  return dir;
}
const run = (args, env = process.env) => {
  const o = spawnSync("python3", args, { env, encoding: "utf8" });
  return { status: o.status, out: o.stdout, err: o.stderr };
};

describe("cr-pull.py", () => {
  it("reads every page, keeps CodeRabbit's threads and reviews only, and asks gh with the repository and base", () => {
    const dir = standInGh("pull");
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--repo", "acme/shop", "--base", "alpha"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    const rows = readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(rows.filter((x) => x.kind === "thread").map((x) => x.path), ["apps/web/src/a.ts", "apps/api/src/c.ts", "docs/plan.md"]);
    assert.equal(rows.filter((x) => x.kind === "review").length, 4);
    assert.deepEqual(rows[0].replies, ["Fixed: each read carries a generation."]);
    const args = readFileSync(join(dir, "args"), "utf8");
    assert.match(args, /^owner=acme$/m);
    assert.match(args, /^name=shop$/m);
    assert.match(args, /^base=alpha$/m);
    assert.match(args, /^cursor=C1$/m);
  });

  it("pages a pull request's threads and a thread's comments to the end", () => {
    const dir = standInGh("pull-nested");
    const p = structuredClone(page1);
    const threads = p.data.repository.pullRequests.nodes[0].reviewThreads;
    threads.pageInfo = { hasNextPage: true, endCursor: "T1" };
    threads.nodes[0].id = "TH1";
    threads.nodes[0].comments = { pageInfo: { hasNextPage: true, endCursor: "K1" }, nodes: threads.nodes[0].comments.nodes.slice(0, 1) };
    writeFileSync(join(dir, "p1.json"), JSON.stringify(p));
    writeFileSync(join(dir, "more-threads.json"), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: {
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: [{ id: "TH9", isResolved: false, isOutdated: false, path: "apps/web/src/late.ts", line: 1, comments: { nodes: [{ author: cr, body: inline("Minor", "Functional Correctness", "The 101st thread.") }] } }] } } } } }));
    writeFileSync(join(dir, "more-comments.json"), JSON.stringify({ data: { node: { comments: {
      pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ author: me, body: "Fixed on the next page." }] } } } }));
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    const rows = readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(rows.some((x) => x.path === "apps/web/src/late.ts"), "the next page of threads is read");
    assert.deepEqual(rows.find((x) => x.path === "apps/web/src/a.ts").replies, ["Fixed on the next page."]);
    const args = readFileSync(join(dir, "args"), "utf8");
    assert.match(args, /^id=TH1$/m);
    assert.match(args, /^pr=10$/m);
  });

  it("leaves the previous file whole and exits nonzero when a read fails part way", () => {
    const dir = standInGh("pull-fail");
    const out = join(dir, "all.jsonl");
    writeFileSync(out, "the previous pull\n");
    writeFileSync(join(dir, "fail-p2"), "");
    const r = run([join(here, "cr-pull.py"), out], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(out, "utf8"), "the previous pull\n");
  });

  it("refuses an output that is a link, writing through nothing", () => {
    const dir = standInGh("pull-link");
    const target = join(dir, "someone-elses.txt");
    writeFileSync(target, "keep\n");
    symlinkSync(target, join(dir, "all.jsonl"));
    const r = run([join(here, "cr-pull.py"), join(dir, "all.jsonl")], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.notEqual(r.status, 0);
    assert.match(r.err, /is a link: nothing written/);
    assert.equal(readFileSync(target, "utf8"), "keep\n");
  });

  it("refuses a page that says there is more but repeats its cursor, writing nothing", () => {
    const dir = standInGh("pull-loop");
    const p = structuredClone(page1);
    p.data.repository.pullRequests.pageInfo = { hasNextPage: true, endCursor: "C1" };
    writeFileSync(join(dir, "p1.json"), JSON.stringify(p));
    writeFileSync(join(dir, "p2.json"), JSON.stringify(p)); // the "next" page says the same: more, after C1
    const r = run([join(here, "cr-pull.py"), join(dir, "all.jsonl")], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.notEqual(r.status, 0);
    assert.match(r.err, /gave no new cursor: nothing written/);
    assert.ok(!existsSync(join(dir, "all.jsonl")));
  });

  it("reads merged pull requests only with --merged, and stops at one created before --since", () => {
    const dir = standInGh("pull-since");
    const p = structuredClone(page1);
    p.data.repository.pullRequests.pageInfo = { hasNextPage: true, endCursor: "C1" };
    p.data.repository.pullRequests.nodes.push(pr(9, [["apps/old.ts", true, [{ author: cr, body: inline("Minor", "Functional Correctness", "Before the rules.") }]]], [], "2026-12-01T00:00:00Z"));
    writeFileSync(join(dir, "p1.json"), JSON.stringify(p));
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--merged", "--since", "2026-12-05"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    const text = readFileSync(out, "utf8");
    assert.ok(text.includes('"pr": 10'));
    assert.ok(!text.includes("apps/old.ts"), "a pull request created before --since is not read");
    const args = readFileSync(join(dir, "args"), "utf8");
    assert.match(args, /states:\[MERGED\]/);
    assert.doesNotMatch(args, /^cursor=C1$/m, "no page is read after it");
  });

  it("skips pull requests created at or after --before, so a baseline stays before the rules (CodeRabbit on #727)", () => {
    const dir = standInGh("pull-before");
    const p = structuredClone(page1);
    p.data.repository.pullRequests.nodes.push(pr(9, [["apps/old.ts", true, [{ author: cr, body: inline("Minor", "Functional Correctness", "Before the rules.") }]]], [], "2026-12-01T00:00:00Z"));
    writeFileSync(join(dir, "p1.json"), JSON.stringify(p));
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--merged", "--before", "2026-12-05"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    const text = readFileSync(out, "utf8");
    assert.ok(text.includes("apps/old.ts"), "a pull request created before --before is read");
    assert.ok(!text.includes('"pr": 10'), "one created after it is not");
  });

  it("applies --before before --max, so an eligible pull request behind a skipped one is still read (CodeRabbit on #727)", () => {
    const dir = standInGh("pull-before-max");
    const p = structuredClone(page1);
    p.data.repository.pullRequests.nodes = [
      pr(12, [["apps/new.ts", true, [{ author: cr, body: inline("Minor", "Functional Correctness", "After the rules.") }]]], [], "2026-12-06T00:00:00Z"),
      pr(9, [["apps/old.ts", true, [{ author: cr, body: inline("Minor", "Functional Correctness", "Before the rules.") }]]], [], "2026-12-01T00:00:00Z"),
    ];
    writeFileSync(join(dir, "p1.json"), JSON.stringify(p));
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--merged", "--before", "2026-12-05", "--max", "1"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    assert.ok(readFileSync(out, "utf8").includes("apps/old.ts"), "the eligible pull request is read");
  });

  it("takes a UTC time for --since, leaving out one opened earlier that day, and refuses a malformed one", () => {
    const dir = standInGh("pull-since-time");
    const p = structuredClone(page1);
    p.data.repository.pullRequests.nodes.push(pr(9, [["apps/morning.ts", true, [{ author: cr, body: inline("Minor", "Functional Correctness", "Before the merge.") }]]], [], "2026-12-06T08:00:00Z"));
    writeFileSync(join(dir, "p1.json"), JSON.stringify(p));
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--merged", "--since", "2026-12-06T10:36Z"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    assert.ok(!readFileSync(out, "utf8").includes("apps/morning.ts"), "opened that morning, before the merge");
    // The same day alone would have let it in.
    const day = run([join(here, "cr-pull.py"), out, "--merged", "--since", "2026-12-06"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(day.status, 0, day.err);
    assert.ok(readFileSync(out, "utf8").includes("apps/morning.ts"));
    const bad = run([join(here, "cr-pull.py"), out, "--since", "6 Dec"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(bad.status, 2);
    assert.match(bad.err, /is not YYYY-MM-DD or YYYY-MM-DDTHH:MM\[:SS\]Z/);
    // strptime alone would take these unpadded shapes.
    for (const text of ["2026-1-6", "2026-12-06T10:3Z", "2026-12-6T10:36:00Z"]) {
      const r2 = run([join(here, "cr-pull.py"), out, "--since", text], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
      assert.equal(r2.status, 2, text);
    }
  });

  it("sends the base branch and repository name as strings, so a numeric one is not made a JSON number", () => {
    const dir = standInGh("pull-numeric");
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--base", "2026"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    const args = readFileSync(join(dir, "args"), "utf8").split("\n");
    const at = args.indexOf("base=2026");
    assert.ok(at > 0 && args[at - 1] === "-f", "base is sent with -f, which keeps it a string");
    const pr = args.indexOf("pr=1");
    if (pr > 0) assert.equal(args[pr - 1], "-F");
  });

  it("stops at --max pull requests", () => {
    const dir = standInGh("pull-max");
    const out = join(dir, "all.jsonl");
    const r = run([join(here, "cr-pull.py"), out, "--max", "1"], { ...process.env, PATH: `${dir}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.err);
    assert.ok(!readFileSync(out, "utf8").includes('"pr": 11'));
    assert.doesNotMatch(readFileSync(join(dir, "args"), "utf8"), /cursor=C1/);
  });
});

describe("cr-stats.py", () => {
  const dir = standInGh("stats");
  const jsonl = join(dir, "all.jsonl");
  run([join(here, "cr-pull.py"), jsonl], { ...process.env, PATH: `${dir}:${process.env.PATH}` });

  it("counts severity, category, area, how each was settled, security kinds and rounds", () => {
    const r = run([join(here, "cr-stats.py"), jsonl]);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^3 findings on 2 pull requests$/m);
    assert.match(r.out, /^severity: Major 2, Minor 1$/m);
    assert.match(r.out, /Functional Correctness 1/);
    assert.match(r.out, /^area: apps\/web 1, apps\/api 1, docs\/plan\.md 1$/m);
    assert.match(r.out, /^settled: .*fixed 1/m);
    assert.match(r.out, /answered without a change 1/);
    assert.match(r.out, /no reply 1/);
    assert.match(r.out, /^security: Sensitive Data Exposure 1$/m);
    // #10 had two rounds with findings and one clean; #11 had one.
    assert.match(r.out, /^rounds with findings per pull request: median 1\.5, mean 1\.5, max 2, four or more 0, none 0, of 2$/m);
  });

  it("counts a pull request CodeRabbit found clean as no round", () => {
    const rows = join(dir, "with-clean.jsonl");
    writeFileSync(rows, readFileSync(jsonl, "utf8") + JSON.stringify({ pr: 12, title: "PR 12", kind: "review", body: "No actionable comments were generated." }) + "\n");
    assert.match(run([join(here, "cr-stats.py"), rows]).out, /^rounds with findings per pull request: median 1, mean 1\.0, max 2, four or more 0, none 1, of 3$/m);
  });

  it("counts an unresolved thread as open whatever its replies say", () => {
    const rows = join(dir, "unresolved.jsonl");
    writeFileSync(rows, JSON.stringify({ pr: 1, kind: "thread", path: "a/b.ts", resolved: false, outdated: false,
      body: inline("Minor", "Functional Correctness", "A finding."), replies: ["Can you give a reproduction?"] }) + "\n");
    assert.match(run([join(here, "cr-stats.py"), rows]).out, /^settled: open 1$/m);
  });

  it("turns a tab or a line break inside a title into a space, so each line keeps five fields", () => {
    const rows = join(dir, "tabbed.jsonl"), tsv = join(dir, "tabbed.tsv");
    writeFileSync(rows, JSON.stringify({ pr: 2, kind: "thread", path: "a/b.ts", resolved: true, outdated: false,
      body: inline("Minor", "Functional Correctness", "A\ttabbed title"), replies: [] }) + "\n");
    assert.equal(run([join(here, "cr-stats.py"), rows, "--tsv", tsv]).status, 0);
    assert.deepEqual(readFileSync(tsv, "utf8").split("\n")[0].split("\t"), ["2", "Minor", "Functional Correctness", "a/b.ts", "A tabbed title"]);
  });

  it("writes one line a finding with its title, the security title after its kind, and no title from a details block", () => {
    const tsv = join(dir, "found.tsv");
    assert.equal(run([join(here, "cr-stats.py"), jsonl, "--tsv", tsv]).status, 0);
    assert.deepEqual(readFileSync(tsv, "utf8").trim().split("\n"), [
      "10\tMajor\tFunctional Correctness\tapps/web\tDrop a result an older request returns.",
      "11\tMajor\tSecurity & Privacy\tapps/api\tSensitive Data Exposure — Keep the token out of the log line.",
      "11\tMinor\tMaintainability & Code Quality\tdocs/plan.md\tThe row says started.",
    ]);
  });
});

describe("cr-prepush.py", () => {
  /** A scratch repository whose branch "base" is the base, with two rule files and a plan; `change` writes files on top. */
  function repo(name) {
    const dir = join(scratch, "prepush", name), bin = join(dir, ".bin");
    mkdirSync(join(dir, ".claude", "rules"), { recursive: true });
    mkdirSync(bin, { recursive: true });
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_CONFIG_GLOBAL: "/dev/null", PATH: `${bin}:${process.env.PATH}` };
    const git = (...a) => spawnSync("git", a, { cwd: dir, env, encoding: "utf8" });
    git("init", "-q", "-b", "base");
    writeFileSync(join(dir, ".gitignore"), ".bin/\n");
    writeFileSync(join(dir, ".claude", "rules", "general.md"), "# Everywhere\n");
    writeFileSync(join(dir, ".claude", "rules", "ui.md"), '---\npaths:\n  - "apps/web/src/**/*.{ts,tsx}"\n---\n# Screens\n');
    writeFileSync(join(dir, ".claude", "rules", "rust.md"), '---\npaths:\n  - "apps/*/src-tauri/**/*.rs"\n---\n# Rust\n');
    for (const loc of ["en", "ja"]) { mkdirSync(join(dir, "app", "i18n", loc), { recursive: true }); writeFileSync(join(dir, "app", "i18n", loc, "words.ts"), "x\n"); }
    git("add", "-A"); git("commit", "-qm", "base"); git("checkout", "-qb", "item");
    const change = (files) => { for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), body); } };
    const check = () => { const o = spawnSync("python3", [join(here, "cr-prepush.py"), "--base", "base"], { cwd: dir, env, encoding: "utf8" }); return { status: o.status, out: o.stdout + o.stderr }; };
    return { dir, bin, git, change, check };
  }

  it("names the general rules and only the area rules whose paths match, and passes a clean change", () => {
    const r = repo("rules");
    r.change({ "apps/web/src/app/Page.tsx": "export {};\n" });
    const c = r.check();
    assert.equal(c.status, 0, c.out);
    assert.match(c.out, /general\.md/);
    assert.match(c.out, /ui\.md/);
    assert.doesNotMatch(c.out, /rust\.md/);
    assert.match(c.out, /clean: push once/);
  });

  it("counts cells as GitHub does: an escaped pipe is text, an unescaped one separates even in code, an empty last cell counts", () => {
    const r = repo("tables");
    r.change({ "docs/d.md": "| a | b |\n| --- | --- |\n| x \\| y | `p\\|q` |\n| `a|b` | c |\n| left ||\n| only one |\n" });
    const c = r.check();
    assert.equal(c.status, 1);
    assert.match(c.out, /docs\/d\.md:4: 3 cells, the header has 2/);
    assert.match(c.out, /docs\/d\.md:6: 1 cells, the header has 2/);
    assert.doesNotMatch(c.out, /docs\/d\.md:3/);
    assert.doesNotMatch(c.out, /docs\/d\.md:5/);
  });

  it("skips code in backtick and tilde fences, and rows the change did not touch", () => {
    const r = repo("tables-scope");
    r.change({ "docs/old.md": "| a | b |\n| --- | --- |\n| broken before |\n\nfirst\n" });
    r.git("add", "-A"); r.git("commit", "-qm", "an old broken row"); r.git("branch", "-f", "base");
    r.change({ "docs/old.md": "| a | b |\n| --- | --- |\n| broken before |\n\nchanged\n",
      "docs/fenced.md": "~~~markdown\n| a | b |\n| one |\n~~~\n\n````\n| a | b |\n```\n| one |\n````\n" });
    const c = r.check();
    assert.equal(c.status, 0, c.out);
  });

  it("checks every row of a table whose header the change widened, and only touched rows of one it left alone", () => {
    const r = repo("tables-header");
    r.change({ "docs/t.md": "| a | b |\n| --- | --- |\n| one | two |\n\n| c | d |\n| --- | --- |\n| broken before |\n\npara\n" });
    r.git("add", "-A"); r.git("commit", "-qm", "two tables"); r.git("branch", "-f", "base");
    r.change({ "docs/t.md": "| a | b | c |\n| --- | --- | --- |\n| one | two |\n\n| c | d |\n| --- | --- |\n| broken before |\n\nchanged\n" });
    const c = r.check();
    assert.equal(c.status, 1);
    assert.match(c.out, /docs\/t\.md:3: 2 cells, the header has 3/);
    assert.doesNotMatch(c.out, /docs\/t\.md:7/, "the other table's header did not change");
  });

  it("takes a table only with a delimiter row, counts rows without boundary pipes, and leaves indented code alone", () => {
    const r = repo("tables-shapes");
    r.change({ "docs/a.md": "| a | b |\n| --- | --- |\nx | y | z\n" });
    let c = r.check();
    assert.equal(c.status, 1, "a body row with no leading pipe is still a row");
    assert.match(c.out, /docs\/a\.md:3: 3 cells, the header has 2/);
    r.change({ "docs/a.md": "| alpha | beta |\n| gamma |\n\n    | a | b |\n    | --- | --- |\n    | c |\n\n- item\n\n    | a | b |\n    | --- | --- |\n    | c | d |\n" });
    c = r.check();
    assert.equal(c.status, 0, "no delimiter row, so text; an indented block is code; a list's indented table is a table: " + c.out);
    r.change({ "docs/a.md": "- item\n\n    | a | b |\n    | --- | --- |\n    | c |\n" });
    c = r.check();
    assert.equal(c.status, 1, "an indented table inside a list is still checked");
  });

  it("treats the start of the file as a blank line before indented code, and ends a table at an unindented list item (CodeRabbit on #727)", () => {
    const r = repo("tables-edges");
    r.change({ "docs/a.md": "    a | b\n    --- | ---\n    c | d | e\n" });
    let c = r.check();
    assert.equal(c.status, 0, "a file that opens with an indented block opens with code: " + c.out);
    r.change({ "docs/a.md": "a | b\n--- | ---\nc | d\n- next item\n* another | one | here\n1. third\n" });
    c = r.check();
    assert.equal(c.status, 0, "a list item after a table is not one of its rows: " + c.out);
    r.change({ "docs/a.md": "a | b\n--- | ---\nc | d | e\n- next item\n" });
    c = r.check();
    assert.equal(c.status, 1, "a real bad row before the list is still found");
    assert.match(c.out, /docs\/a\.md:3: 3 cells/);
  });

  it("measures a list item's content from its own indent, and ends a table at a thematic break (CodeRabbit on #727)", () => {
    const r = repo("tables-lists");
    r.change({ "docs/a.md": "- item\n  continuation\n\n    | a | b |\n    | --- | --- |\n    | bad |\n" });
    let c = r.check();
    assert.equal(c.status, 1, "a continuation line keeps the list, so its table is checked: " + c.out);
    assert.match(c.out, /docs\/a\.md:6: 1 cells/);
    r.change({ "docs/a.md": "- item\n\n      a | b\n      --- | ---\n      c | d | e\n" });
    c = r.check();
    assert.equal(c.status, 0, "four spaces past the item's content is code: " + c.out);
    r.change({ "docs/a.md": "- item\n\n    ```\n    a | b\n    --- | ---\n    c | d | e\n    ```\n" });
    c = r.check();
    assert.equal(c.status, 0, "a fence under an item, indented four spaces, is code: " + c.out);
    r.change({ "docs/a.md": "| a | b |\n| --- | --- |\n| c | d |\n***\n\n| a | b |\n| --- | --- |\n| c | d |\n---\n" });
    c = r.check();
    assert.equal(c.status, 0, "a thematic break is not a row: " + c.out);
  });

  it("ends a fence under a list item when the item ends, and counts a nested item's indent once (CodeRabbit on #727)", () => {
    const r = repo("tables-fence-end");
    r.change({ "docs/a.md": "- item\n\n    ```\n    sample\n\n| a | b |\n| --- | --- |\n| bad |\n" });
    let c = r.check();
    assert.equal(c.status, 1, "the list ended, so did its unclosed fence, and the short row is found: " + c.out);
    assert.match(c.out, /docs\/a\.md:8: 1 cells/);
    r.change({ "docs/a.md": "- parent\n  - child\n\n    | a | b |\n    | --- | --- |\n    | bad |\n" });
    c = r.check();
    assert.equal(c.status, 1, "a nested item's content starts at column 4, not 6: " + c.out);
    assert.match(c.out, /docs\/a\.md:6: 1 cells/);
  });

  it("gives a parent item its column back when a nested item ends, so a fence under the parent is still code (CodeRabbit on #922)", () => {
    const r = repo("tables-fence-parent");
    const fenced = "- parent\n  - child\n\n      ```\n      child sample\n\n  parent continuation\n\n    ```\n  | a | b |\n  | --- | --- |\n  | bad |\n    ```\n";
    r.change({ "docs/a.md": fenced });
    let c = r.check();
    assert.equal(c.status, 0, "the parent's fence at column 4 holds the rows, so none is a table: " + c.out);
    // The same rows with the parent's fence taken away are a table under the parent item, and its short row is found.
    r.change({ "docs/a.md": fenced.replace("    ```\n  | a", "  | a").replace("  | bad |\n    ```\n", "  | bad |\n") });
    c = r.check();
    assert.equal(c.status, 1, "without the fence the rows are a table under the parent: " + c.out);
    assert.match(c.out, /docs\/a\.md:11: 1 cells/);
  });

  it("reads a changed file whose name has a space", () => {
    const r = repo("spaces");
    r.change({ "docs/my plan.md": "| a | b |\n| --- | --- |\n| one |\n" });
    const c = r.check();
    assert.equal(c.status, 1);
    assert.match(c.out, /docs\/my plan\.md:3: 1 cells/);
  });

  it("runs ShellCheck on changed shell scripts and fails with its words", () => {
    const r = repo("shellcheck");
    writeFileSync(join(r.bin, "shellcheck"), `#!/bin/bash\nfor f in "$@"; do grep -q unquoted "$f" && { echo "$f: SC2086 quote this"; exit 1; }; done\nexit 0\n`);
    chmodSync(join(r.bin, "shellcheck"), 0o755);
    r.change({ "s/ok.sh": "echo ok\n" });
    assert.equal(r.check().status, 0);
    r.change({ "s/bad.sh": "echo $unquoted\n" });
    const c = r.check();
    assert.equal(c.status, 1);
    assert.match(c.out, /SC2086 quote this/);
  });

  it("warns, without failing, when an English dictionary changed and another locale's copy did not", () => {
    const r = repo("locales");
    r.change({ "app/i18n/en/words.ts": "x and y\n" });
    const c = r.check();
    assert.equal(c.status, 0, c.out);
    assert.match(c.out, /warning: app\/i18n\/en\/words\.ts: changed, but not its ja copies/);
    r.change({ "app/i18n/ja/words.ts": "x と y\n" });
    assert.doesNotMatch(r.check().out, /warning/);
  });

  it("says so when nothing changed", () => {
    const c = repo("nothing").check();
    assert.equal(c.status, 0);
    assert.match(c.out, /nothing changed since base/);
  });
});
