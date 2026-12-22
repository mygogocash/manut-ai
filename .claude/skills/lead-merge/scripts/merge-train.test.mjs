// Tests for the merge train (merge-train.sh, item mtrain, 7 Dec 2026), against local repositories (a bare "origin", the
// main clone, the lead's worktree on alpha and one worktree per item) with stand-in-gh.mjs, as merge-queue.test.mjs tests
// the queue. Nothing reaches GitHub. A wrapper in front of the stand-in answers `gh workflow run ci.yml --ref train/...`
// with a finished run of the train's commit: red when the train holds a pull request named in bad-prs, green otherwise,
// so a bisection is driven by which entries are bad, as CI would drive it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ghCalls, pullState, setPull, standInGh } from "./stand-in-gh.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const train = join(here, "merge-train.sh");
const scratch = mkdtempSync(join(tmpdir(), "merge-train-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Git with a fixed author and none of the machine's config (signing, hooks), as the scripts see it under a test HOME. */
const gitEnvOf = (home) => ({
  ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GH_TOKEN: "made-up",
});
const git = (env, cwd, ...args) => execFileSync("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env, encoding: "utf8" }).trim();

/** The train's stand-in for `gh workflow run` on a train/ branch: a finished run of the branch's commit, newest first in
 *  runs.json, red when one of the merges since alpha names a pull request listed in bad-prs. on-dispatch, when it exists,
 *  runs once first: a test's own commands for what happens while CI runs, such as a push to alpha. Every other call goes to
 *  stand-in-gh.mjs, which records it. */
const wrapper = (bin, origin) => `#!/bin/bash
if [ "$1 $2" = "workflow run" ]; then
  ref=""; prev=""; for a in "$@"; do [ "$prev" = --ref ] && ref=$a; prev=$a; done
  case "$ref" in
    train/*)
      r=$(cat "${bin}/refuse-dispatch" 2>/dev/null || echo 0)
      if [ "$r" -gt 0 ]; then echo $((r - 1)) > "${bin}/refuse-dispatch"; echo "HTTP 422: No ref found for: $ref" >&2; exit 1; fi
      [ -f "${bin}/on-dispatch" ] && { bash "${bin}/on-dispatch"; rm -f "${bin}/on-dispatch"; }
      sha=$(git --git-dir "${origin}" rev-parse "refs/heads/$ref")
      prs=$(git --git-dir "${origin}" log --first-parent --format=%s "refs/heads/alpha..$sha" | sed -n 's/^Merge #\\([0-9]*\\).*/\\1/p')
      verdict=success
      for p in $prs; do grep -qxF "$p" "${bin}/bad-prs" 2>/dev/null && verdict=failure; done
      n=$(cat "${bin}/train-runs" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "${bin}/train-runs"
      [ -f "${bin}/runs.json" ] || printf '[]' > "${bin}/runs.json"
      jq --arg b "$ref" --arg s "$sha" --arg c "$verdict" --argjson id "$((9000 + n))" \\
        '[{databaseId: $id, attempt: 1, event: "workflow_dispatch", status: "completed", conclusion: $c, headBranch: $b, headSha: $s}] + .' \\
        "${bin}/runs.json" > "${bin}/runs.tmp" && mv "${bin}/runs.tmp" "${bin}/runs.json" ;;
  esac
fi
exec "${bin}/gh" "$@"
`;

/** A queue with real repositories, as merge-queue.test.mjs's lane(): item k is a worktree cc-item-<k> on feat/<k>, whose
 *  pull request is #(40 + k), green on its head unless a test says otherwise. */
function lane(name) {
  const home = join(scratch, name);
  mkdirSync(home, { recursive: true });
  const bin = standInGh(join(home, "bin"));
  const origin = join(home, "origin.git");
  const wrap = join(home, "wrap");
  mkdirSync(wrap);
  writeFileSync(join(wrap, "gh"), wrapper(bin, origin));
  chmodSync(join(wrap, "gh"), 0o755);
  const clone = join(home, "Developer", "manut-ai");
  const T = join(home, ".t3", "worktrees", "manut-ai");
  const lead = join(T, "lead");
  const base = gitEnvOf(home);
  const env = {
    ...base, PATH: `${wrap}:${bin}:${process.env.PATH}`, MERGE_QUEUE_DIR: join(home, "q"), CR_ASKED_DIR: join(home, "q"),
    LEAD_WORKTREE: lead, TRAIN_POLL: "0", TRAIN_DISPATCH_WAIT: "0", TMPDIR: home,
  };
  git(base, home, "init", "-q", "--bare", origin);
  const seed = join(home, "seed");
  mkdirSync(seed);
  git(base, seed, "init", "-q");
  writeFileSync(join(seed, "a.txt"), "a\n");
  git(base, seed, "add", ".");
  git(base, seed, "commit", "-q", "-m", "seed");
  git(base, seed, "push", "-q", origin, "HEAD:main", "HEAD:alpha");
  mkdirSync(dirname(clone), { recursive: true });
  git(base, home, "clone", "-q", origin, clone);
  mkdirSync(T, { recursive: true });
  git(base, clone, "worktree", "add", "-q", "-b", "alpha", lead, "origin/alpha");
  mkdirSync(join(home, "q"), { recursive: true });
  writeFileSync(join(bin, "runs.json"), "[]");

  const wt = (k) => join(T, `cc-item-${k}`);
  const green = [];
  /** Item k from alpha as it is now, with `files` committed and pushed, its pull request open and its own run green. */
  const item = (k, files = { [`item-${k}.txt`]: `${k}\n` }) => {
    git(base, clone, "fetch", "-q", "origin");
    git(base, clone, "worktree", "add", "-q", "-b", `feat/${k}`, wt(k), "origin/alpha");
    for (const [file, text] of Object.entries(files)) writeFileSync(join(wt(k), file), text);
    git(base, wt(k), "add", ".");
    git(base, wt(k), "commit", "-q", "-m", `item ${k}`);
    git(base, wt(k), "push", "-q", "origin", `HEAD:feat/${k}`);
    const head = git(base, wt(k), "rev-parse", "HEAD");
    setPull(bin, 40 + k, pullState({ merged: false, open: true, branch: `feat/${k}`, sha: head }));
    green.push({ databaseId: 100 + k, attempt: 1, event: "workflow_dispatch", status: "completed", conclusion: "success", headBranch: `feat/${k}`, headSha: head });
    writeFileSync(join(bin, "runs.json"), JSON.stringify(green));
    return head;
  };
  const queue = (...ks) => writeFileSync(join(home, "q", "merge-queue.txt"), ks.map((k) => `cc-item-${k}:${40 + k}:299z:Item ${k}\n`).join(""));
  const bad = (...prs) => writeFileSync(join(bin, "bad-prs"), prs.map((p) => `${p}\n`).join(""));
  /** One call of merge-train.sh with `extra` in its environment: its exit status and what it logged. */
  const run = (extra = {}) => {
    const out = spawnSync("bash", [train], { env: { ...env, ...extra }, encoding: "utf8" });
    return { status: out.status, log: out.stdout, err: out.stderr };
  };
  const remote = (ref) => git(base, home, "--git-dir", origin, "rev-parse", ref);
  const refs = () => git(base, home, "--git-dir", origin, "for-each-ref", "--format=%(refname)");
  const dispatched = () => ghCalls(bin).filter((c) => c[0] === "workflow" && c[1] === "run").map((c) => c[c.indexOf("--ref") + 1]);
  const file = (n) => (existsSync(join(home, "q", n)) ? readFileSync(join(home, "q", n), "utf8") : "");
  const message = (ref) => git(base, home, "--git-dir", origin, "cat-file", "commit", ref).split("\n\n").slice(1).join("\n\n");
  return { home, bin, lead, origin, wt, item, queue, bad, run, remote, refs, dispatched, file, message, git: (...a) => git(base, lead, ...a) };
}

describe("the merge train (item mtrain)", () => {
  it("merges a green train of three in order, each through its own merge commit, on one run", () => {
    const l = lane("green");
    const before = l.remote("alpha");
    const heads = [1, 2, 3].map((k) => l.item(k));
    l.queue(1, 2, 3);
    // The lead wrote #41's message: the train uses it, cleaned exactly as git merge -F cleans one.
    const lead41 = "Merge #41 (item 299z): Item 1  \n\n\nThe lead's words.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n\n";
    mkdirSync(join(l.home, "q", "merge-msgs"), { recursive: true });
    writeFileSync(join(l.home, "q", "merge-msgs", "41.txt"), lead41);
    const r = l.run();
    assert.equal(r.status, 0, r.log + r.err);
    const name = `train/${before.slice(0, 8)}-3`;
    assert.deepEqual(l.dispatched(), [name], "one run, on the train");
    assert.match(r.log, new RegExp(`train ${name}: #41 #42 #43 on alpha ${before.slice(0, 8)}`));
    assert.match(r.log, /alpha now [0-9a-f]{8}: 3 merged on one run/);
    // alpha = before -> merge #41 -> merge #42 -> merge #43, each merging its own head
    assert.equal(l.remote("alpha^2"), heads[2]);
    assert.equal(l.remote("alpha~1^2"), heads[1]);
    assert.equal(l.remote("alpha~2^2"), heads[0]);
    assert.equal(l.remote("alpha~3"), before);
    // The same commit finish-item.sh makes: `git merge --no-ff <head> -F <message>` on the same alpha, compared raw (its
    // parents, tree and message; only the dates may differ).
    const today = join(l.home, "today");
    git(gitEnvOf(l.home), l.home, "clone", "-q", l.origin, today);
    git(gitEnvOf(l.home), today, "checkout", "-q", "--detach", before);
    git(gitEnvOf(l.home), today, "merge", "-q", "--no-ff", heads[0], "-F", join(l.home, "q", "merge-msgs", "41.txt"));
    const raw = (dir, ref) => execFileSync("git", ["cat-file", "commit", ref], { cwd: dir, env: gitEnvOf(l.home), encoding: "utf8" })
      .replace(/^(author|committer) .*$/gm, "$1");
    assert.equal(raw(l.origin, "alpha~2"), raw(today, "HEAD"));
    assert.match(l.message("alpha~1"), /^Merge #42 \(item 299z\): Item 2\n\n[\s\S]*merge train[\s\S]*\nCo-Authored-By: Claude /);
    assert.match(l.message("alpha"), /^Merge #43 \(item 299z\): Item 3\n/);
    assert.equal(l.file("merge-queue.txt"), "");
    assert.equal(l.file("merge-merged.txt"), [l.remote("alpha~2"), l.remote("alpha~1"), l.remote("alpha")].map((s, i) => `${s} ${41 + i} train\n`).join(""));
    assert.doesNotMatch(l.refs(), /refs\/heads\/train\//, "the train branch is deleted");
    for (const k of [1, 2, 3]) assert.ok(!existsSync(l.wt(k)), `item ${k}'s worktree is removed, as finish-item.sh removes it`);
    assert.ok(!existsSync(join(l.home, "q", "merge-msgs", "42.txt")), "a train's own message is not kept");
  });

  it("with CR_GATE=off, writes merge messages that say CodeRabbit's review was not waited for (CodeRabbit on #1063)", () => {
    const l = lane("gate-off");
    [1, 2].map((k) => l.item(k));
    l.queue(1, 2);
    const r = l.run({ CR_GATE: "off" });
    assert.equal(r.status, 0, r.log + r.err);
    for (const ref of ["alpha~1", "alpha"]) {
      const m = l.message(ref);
      assert.match(m, /merge train[\s\S]*CodeRabbit's review not waited for \(CR_GATE=off\), its findings fixed in\nfollow-up pull requests\./);
      assert.doesNotMatch(m, /answered/);
    }
  });

  it("tries the dispatch again while GitHub has not yet seen the train branch, then runs the train", () => {
    const l = lane("refused");
    [1, 2, 3].map((k) => l.item(k));
    l.queue(1, 2, 3);
    // GitHub answered the first train of 7 Dec 2026 with 422 "No ref found": the branch was pushed a moment before.
    writeFileSync(join(l.bin, "refuse-dispatch"), "2");
    const r = l.run();
    assert.equal(r.status, 0, r.log + r.err);
    assert.doesNotMatch(r.log, /would not start a run/);
    assert.match(r.log, /3 merged on one run/);
    assert.equal(l.file("merge-queue.txt"), "");
  });

  it("bisects a red train, merges the good half, and holds nobody", () => {
    const l = lane("red-tail");
    const before = l.remote("alpha");
    const heads = [1, 2, 3].map((k) => l.item(k));
    l.queue(1, 2, 3);
    l.bad(43);
    const r = l.run();
    assert.equal(r.status, 0, r.log + r.err);
    const short = before.slice(0, 8);
    assert.deepEqual(l.dispatched(), [`train/${short}-3`, `train/${short}-2`]);
    assert.match(r.log, new RegExp(`train/${short}-3: red \\(run \\d+\\); trying the first 2`));
    assert.equal(l.remote("alpha^2"), heads[1]);
    assert.equal(l.remote("alpha~1^2"), heads[0]);
    assert.equal(l.remote("alpha~2"), before);
    assert.equal(l.file("merge-queue.txt"), "cc-item-3:43:299z:Item 3\n", "#43 stays queued for its own path");
    assert.equal(l.file("merge-held.txt"), "", "nobody is held for a train's red run");
    assert.doesNotMatch(l.refs(), /refs\/heads\/train\//);
    // Alone in the queue now: no train, so the queue's own path takes it.
    const again = l.run();
    assert.equal(again.status, 1);
    assert.equal(l.dispatched().length, 2);
  });

  it("sends the front alone by the queue's own path when it is the bad one, merging nothing and holding nobody", () => {
    const l = lane("red-front");
    const before = l.remote("alpha");
    [1, 2, 3].forEach((k) => l.item(k));
    l.queue(1, 2, 3);
    l.bad(41);
    const r = l.run();
    assert.equal(r.status, 1, r.log + r.err);
    const short = before.slice(0, 8);
    assert.deepEqual(l.dispatched(), [`train/${short}-3`, `train/${short}-2`]);
    assert.match(r.log, /#41 goes alone, by the queue's own path/);
    assert.equal(l.remote("alpha"), before);
    assert.equal(l.file("merge-train-single.txt"), "41\n");
    assert.equal(l.file("merge-held.txt"), "");
    assert.equal(l.file("merge-queue.txt"), "cc-item-1:41:299z:Item 1\ncc-item-2:42:299z:Item 2\ncc-item-3:43:299z:Item 3\n");
    // While #41 is the front and marked, no train starts.
    assert.equal(l.run().status, 1);
    assert.equal(l.dispatched().length, 2);
    // Once it has left the queue, its mark goes, and the rest go by train.
    l.queue(2, 3);
    l.bad();
    const rest = l.run();
    assert.equal(rest.status, 0, rest.log + rest.err);
    assert.equal(l.file("merge-train-single.txt"), "");
    assert.equal(l.file("merge-queue.txt"), "");
  });

  it("leaves an entry that conflicts with one before it for a later train", () => {
    const l = lane("conflict");
    const before = l.remote("alpha");
    const h1 = l.item(1);
    const h2 = l.item(2, { "shared.txt": "two\n" });
    l.item(3, { "shared.txt": "three\n" });
    const h4 = l.item(4);
    l.queue(1, 2, 3, 4);
    const r = l.run();
    assert.equal(r.status, 0, r.log + r.err);
    assert.match(r.log, /#43 conflicts with the train's entries before it: left for a later train/);
    assert.match(r.log, /: #41 #42 #44 on alpha/);
    assert.equal(l.remote("alpha^2"), h4);
    assert.equal(l.remote("alpha~1^2"), h2);
    assert.equal(l.remote("alpha~2^2"), h1);
    assert.equal(l.remote("alpha~3"), before);
    assert.equal(l.file("merge-queue.txt"), "cc-item-3:43:299z:Item 3\n");
    assert.equal(l.file("merge-held.txt"), "");
  });

  it("takes two entries that meet only in docs/plan.md, settling the plan row by row", () => {
    const l = lane("plan-rows");
    const plan = (rows) => `# Plan\n\n| Status | Item |\n| --- | --- |\n${rows.join("\n")}\n`;
    mkdirSync(join(l.lead, "docs"), { recursive: true });
    writeFileSync(join(l.lead, "docs", "plan.md"), plan(["| next | 1. one |", "| next | 2. two |"]));
    l.git("add", "docs/plan.md");
    l.git("commit", "-q", "-m", "plan");
    l.git("push", "-q", "origin", "HEAD:alpha");
    l.item(1, { "docs/plan.md": plan(["| next | 1. one |", "| done | 2. two |", "| next | 3. three |"]) });
    l.item(2, { "docs/plan.md": plan(["| next | 1. one |", "| next | 2. two |", "| next | 4. four |"]) });
    l.queue(1, 2);
    const r = l.run();
    assert.equal(r.status, 0, r.log + r.err);
    assert.match(r.log, /: #41 #42 on alpha/);
    l.git("fetch", "-q", "origin");
    assert.equal(l.git("show", "origin/alpha:docs/plan.md") + "\n",
      plan(["| next | 1. one |", "| done | 2. two |", "| next | 3. three |", "| next | 4. four |"]));
    assert.equal(l.file("merge-held.txt"), "");
  });

  it("drops the train and builds it again on the new alpha when alpha moves during its run", () => {
    const l = lane("moved");
    const before = l.remote("alpha");
    const heads = [1, 2, 3].map((k) => l.item(k));
    l.queue(1, 2, 3);
    // While the first train's run goes, the lead pushes to alpha.
    writeFileSync(join(l.bin, "on-dispatch"), `set -e
cd "${l.lead}" && echo moved > moved.txt && git add moved.txt && git commit -qm moved && git push -q origin HEAD:alpha
`);
    const r = l.run();
    assert.equal(r.status, 0, r.log + r.err);
    const moved = l.git("rev-parse", "HEAD");
    assert.notEqual(moved, before);
    assert.match(r.log, /alpha moved from [0-9a-f]{8} during the train: building it again/);
    assert.deepEqual(l.dispatched(), [`train/${before.slice(0, 8)}-3`, `train/${moved.slice(0, 8)}-3`]);
    assert.equal(l.remote("alpha~3"), moved, "the second train is built on the moved alpha");
    assert.equal(l.remote("alpha^2"), heads[2]);
    assert.equal(l.remote("alpha~2^2"), heads[0]);
    assert.doesNotMatch(l.refs(), /refs\/heads\/train\//, "both train branches are deleted");
  });

  it("does nothing new with TRAIN=1: no read of GitHub, no run, no merge", () => {
    const l = lane("off");
    const before = l.remote("alpha");
    [1, 2, 3].forEach((k) => l.item(k));
    l.queue(1, 2, 3);
    const r = l.run({ TRAIN: "1" });
    assert.equal(r.status, 1);
    assert.equal(r.log, "");
    assert.deepEqual(ghCalls(l.bin), []);
    assert.equal(l.remote("alpha"), before);
    assert.equal(l.file("merge-queue.txt"), "cc-item-1:41:299z:Item 1\ncc-item-2:42:299z:Item 2\ncc-item-3:43:299z:Item 3\n");
  });

  it("starts no train when the front is not green on its head, or only one entry qualifies", () => {
    const l = lane("not-ready");
    const before = l.remote("alpha");
    [1, 2, 3].forEach((k) => l.item(k));
    l.queue(1, 2, 3);
    // #41's run is red: the front does not qualify, so the queue's own path takes it.
    const runs = JSON.parse(readFileSync(join(l.bin, "runs.json"), "utf8"));
    runs[0].conclusion = "failure";
    writeFileSync(join(l.bin, "runs.json"), JSON.stringify(runs));
    assert.equal(l.run().status, 1);
    assert.deepEqual(l.dispatched(), []);
    l.queue(2);
    assert.equal(l.run().status, 1, "one entry is no train");
    assert.deepEqual(l.dispatched(), []);
    assert.equal(l.remote("alpha"), before);
  });

  it("refuses a TRAIN that is not a whole number from 1 to 8", () => {
    const l = lane("bad-train");
    for (const t of ["0", "x", "9"]) {
      const r = l.run({ TRAIN: t });
      assert.equal(r.status, 2, t);
      assert.match(r.log, /TRAIN must be/);
    }
  });

  it("skips individual head CI checks when TRAIN_SKIP_HEAD_CI=1, still runs train CI, and stays opt-in", () => {
    const l = lane("skip-head-ci");
    const before = l.remote("alpha");
    const heads = [1, 2].map((k) => l.item(k));
    l.queue(1, 2);
    // Neither entry has an individual head CI run on GitHub, as happens when OPEN_PR_SKIP_CI=1 is used.
    writeFileSync(join(l.bin, "runs.json"), "[]");
    // Default and TRAIN_SKIP_HEAD_CI=0 still refuse to start a train when the front is not green on its head.
    assert.equal(l.run().status, 1);
    assert.equal(l.run({ TRAIN_SKIP_HEAD_CI: "0" }).status, 1);
    assert.deepEqual(l.dispatched(), []);
    assert.equal(l.remote("alpha"), before);
    // With TRAIN_SKIP_HEAD_CI=1, the entries share the train's full CI run and merge once that train is green.
    const r = l.run({ TRAIN_SKIP_HEAD_CI: "1" });
    assert.equal(r.status, 0, r.log + r.err);
    assert.deepEqual(l.dispatched(), [`train/${before.slice(0, 8)}-2`]);
    assert.equal(l.remote("alpha^2"), heads[1]);
    assert.equal(l.remote("alpha~1^2"), heads[0]);
    assert.equal(l.remote("alpha~2"), before);
    for (const ref of ["alpha~1", "alpha"]) {
      assert.match(l.message(ref), /individual head CI skipped via TRAIN_SKIP_HEAD_CI=1/);
    }
    assert.equal(l.file("merge-queue.txt"), "");
  });

  it("still requires green train CI and bisects on red when TRAIN_SKIP_HEAD_CI=1", () => {
    const l = lane("skip-head-ci-red");
    const before = l.remote("alpha");
    const heads = [1, 2, 3].map((k) => l.item(k));
    l.queue(1, 2, 3);
    // Remove all per-head CI runs and mark #43 as failing on the train run.
    writeFileSync(join(l.bin, "runs.json"), "[]");
    l.bad(43);
    const r = l.run({ TRAIN_SKIP_HEAD_CI: "1" });
    assert.equal(r.status, 0, r.log + r.err);
    const short = before.slice(0, 8);
    assert.deepEqual(l.dispatched(), [`train/${short}-3`, `train/${short}-2`]);
    assert.equal(l.remote("alpha^2"), heads[1]);
    assert.equal(l.remote("alpha~1^2"), heads[0]);
    assert.equal(l.remote("alpha~2"), before);
    assert.equal(l.file("merge-queue.txt"), "cc-item-3:43:299z:Item 3\n");
  });
});
