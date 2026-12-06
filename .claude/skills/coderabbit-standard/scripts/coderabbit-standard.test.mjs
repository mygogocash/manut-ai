// Tests for cr-pull.py (against a stand-in gh that serves two pages of pull requests) and cr-stats.py (on findings
// written the way CodeRabbit writes them). Run alone: node --test <this file>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const pr = (number, threads, reviews) => ({
  number, title: `PR ${number}`, state: "OPEN",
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
  // The stand-in records its arguments and serves the second page only when asked for the first page's cursor.
  writeFileSync(join(dir, "gh"), `#!/bin/bash\nprintf '%s\\n' "$@" >> "${dir}/args"\ncase " $* " in *" cursor=C1 "*) cat "${dir}/p2.json" ;; *) cat "${dir}/p1.json" ;; esac\n`);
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
    assert.match(r.out, /^rounds with findings per pull request: median 1\.5, mean 1\.5, max 2, four or more 0 of 2$/m);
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
