// Tests for the merge queue's CI step (pipeline-q.sh's entry_ci, item 299b), run by `node --test` through
// .github/scripts/lead-merge.test.mjs, which imports this file so the root `pnpm test` and CI's Desktop tests job run it
// with no change to their lists. Since item 299b a helper's push starts no CI run, so the queue starts the runs it merges
// on, and the rules that keep that cheap are pinned: a run for the front entry only, once per head; a cancelled run
// answered with a fresh one, never with the one re-run a red run gets. The script is sourced with a stand-in gh first on
// PATH and its files in a test folder; nothing reaches GitHub.
//
// Item 299c's queue looks ahead and merges with no new run when alpha's changes are disjoint; its whole pass is tested
// below that, against local repositories (a bare "origin", the lead's worktree on alpha, the items' worktrees) with
// stand-in-gh.mjs and a stand-in pnpm whose type check passes unless a test says it fails.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ghCalls, pullState, setBased, setPull, setReview, standInGh } from "./stand-in-gh.mjs";

const queue = join(dirname(fileURLToPath(import.meta.url)), "pipeline-q.sh");
const scratch = mkdtempSync(join(tmpdir(), "merge-queue-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const HEAD = "a".repeat(40);
const ENTRY = "item-wt:41:299b:CI that spends";

/** A test folder with a stand-in gh that answers `run list` from runs.json and `run view <id>` from run-<id>.json (with
 *  --jq applied by jq, as gh does), records every call in `calls`, and starts a run unless dispatch.fail exists. */
function world(name) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "gh"), `#!/bin/bash
printf '%s\\n' "$*" >> "${dir}/calls"
q=""; prev=""; for a in "$@"; do [ "$prev" = "--jq" ] && q=$a; prev=$a; done
case "$1 $2" in
  "run list") f="${dir}/runs.json" ;;
  "run view") f="${dir}/run-$3.json"; [ -f "$f" ] || exit 1 ;;
  "workflow run") [ -f "${dir}/dispatch.fail" ] && exit 1; exit 0 ;;
  "run rerun") exit 0 ;;
  "api -X") exit 0 ;;
  *) echo "unexpected gh $*" >&2; exit 3 ;;
esac
if [ -n "$q" ]; then jq -r "$q" < "$f"; else cat "$f"; fi
`);
  chmodSync(join(dir, "gh"), 0o755);
  writeFileSync(join(dir, "runs.json"), "[]");
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, MERGE_QUEUE_DIR: join(dir, "q"), MERGE_QUEUE_SOURCED: "1", HOME: dir };
  mkdirSync(join(dir, "q"), { recursive: true });
  /** One call of entry_ci for the entry at HEAD, `front` 1 or 0: what it set, and what it logged. */
  const step = (front) => {
    const out = spawnSync("bash", ["-c", `. "$0"; ready=""; inflight=""; entry_ci "$1" 41 feat/x "$2" "$3"; echo "ready=$ready inflight=$inflight"`, queue, ENTRY, HEAD, String(front)], { env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    const last = out.stdout.trim().split("\n").at(-1);
    const [, ready, inflight] = /^ready=(.*) inflight=(\S*)$/.exec(last);
    return { ready, inflight, log: out.stdout };
  };
  const runs = (list) => writeFileSync(join(dir, "runs.json"), JSON.stringify(list));
  const jobs = (id, list) => writeFileSync(join(dir, `run-${id}.json`), JSON.stringify({ jobs: list.map((conclusion) => ({ conclusion })) }));
  const calls = () => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n") : []);
  const file = (name) => (existsSync(join(dir, "q", name)) ? readFileSync(join(dir, "q", name), "utf8") : "");
  return { dir, step, runs, jobs, calls, file };
}
const run = (id, event, status, conclusion, attempt = 1) => ({ databaseId: id, attempt, event, status, conclusion });
const dispatches = (w) => w.calls().filter((c) => c.startsWith("workflow run ci.yml")).length;

describe("the merge queue's CI step (item 299b)", () => {
  it("starts a run for its front entry when that has none, once per head, and waits for it", () => {
    const w = world("front-none");
    const first = w.step(1);
    assert.deepEqual([first.ready, first.inflight], ["", "#41"]);
    assert.match(first.log, /#41: no run on aaaaaaaa; started a run on aaaaaaaa/);
    // GitHub does not list the run yet: the next pass waits for it, starting no other
    const second = w.step(1);
    assert.deepEqual([second.ready, second.inflight], ["", "#41"]);
    assert.equal(dispatches(w), 1);
    assert.equal(w.calls().find((c) => c.startsWith("workflow run")), "workflow run ci.yml --repo mygogocash/manut-ai --ref feat/x");
    assert.equal(w.file("merge-dispatched.txt"), `${HEAD}\n`);
  });

  it("never starts a run for an entry behind the lookahead, and does not wait on it", () => {
    const w = world("behind-none");
    const behind = w.step(0);
    assert.deepEqual([behind.ready, behind.inflight], ["", ""]);
    assert.equal(dispatches(w), 0);
    w.runs([run(7, "workflow_dispatch", "completed", "cancelled")]);
    assert.equal(w.step(0).inflight, "");
    assert.equal(dispatches(w), 0);
  });

  it("merges on a green run of the head, the helper's own included, and waits on one that is going", () => {
    const w = world("green");
    w.runs([run(5, "pull_request", "completed", "success"), run(6, "workflow_dispatch", "completed", "success")]);
    assert.equal(w.step(0).ready, ENTRY);
    w.runs([run(8, "workflow_dispatch", "in_progress", null)]);
    assert.deepEqual([w.step(1).ready, w.step(1).inflight], ["", "#41"]);
    assert.equal(dispatches(w), 0);
  });

  it("force-cancels a going run whose job has waited for a runner over STUCK_MIN minutes, and leaves a fresh one alone", () => {
    const w = world("stuck");
    w.runs([run(21, "workflow_dispatch", "in_progress", null)]);
    const long = new Date(Date.now() - 45 * 60 * 1000).toISOString().replace(/\.\d+Z$/, "Z");
    const fresh = new Date(Date.now() - 5 * 60 * 1000).toISOString().replace(/\.\d+Z$/, "Z");
    writeFileSync(join(w.dir, "run-21.json"), JSON.stringify({ jobs: [
      { status: "completed", conclusion: "success", startedAt: long },
      { status: "queued", conclusion: null, startedAt: fresh },
    ] }));
    assert.equal(w.step(1).inflight, "#41");
    assert.ok(!w.calls().some((c) => c.includes("force-cancel")));
    writeFileSync(join(w.dir, "run-21.json"), JSON.stringify({ jobs: [
      { status: "completed", conclusion: "success", startedAt: long },
      { status: "queued", conclusion: null, startedAt: long },
    ] }));
    const stuck = w.step(1);
    assert.equal(stuck.inflight, "#41");
    assert.match(stuck.log, /#41: run 21 had a job waiting for a runner over 30 minutes; force-cancelled it/);
    assert.ok(w.calls().includes("api -X POST repos/mygogocash/manut-ai/actions/runs/21/force-cancel"));
  });

  it("answers a cancelled run with a fresh one on the head, once for that run, keeping its one re-run", () => {
    const w = world("cancelled");
    w.runs([run(47293651935, "push", "completed", "cancelled")]);
    const first = w.step(1);
    assert.equal(first.inflight, "#41");
    assert.match(first.log, /run 47293651935 was cancelled, not failed; started a run on aaaaaaaa/);
    w.step(1);
    assert.equal(dispatches(w), 1);
    assert.ok(!w.calls().some((c) => c.startsWith("run rerun")));
    assert.equal(w.file("merge-rerun.txt"), "");
    // the fresh run is cancelled too: one more, for that run
    w.runs([run(9, "workflow_dispatch", "completed", "cancelled")]);
    w.step(1);
    assert.equal(dispatches(w), 2);
    assert.equal(w.file("merge-dispatched.txt"), `${HEAD} after 47293651935\n${HEAD} after 9\n`);
  });

  it("takes a run that failed only through cancelled jobs as cancelled, and one with a real failure as red", () => {
    const w = world("failed-by-cancel");
    w.runs([run(11, "workflow_dispatch", "completed", "failure")]);
    w.jobs(11, ["success", "cancelled", "skipped", "cancelled"]);
    w.step(1);
    assert.equal(dispatches(w), 1);
    assert.ok(!w.calls().some((c) => c.startsWith("run rerun")));

    const r = world("failed-for-real");
    r.runs([run(12, "workflow_dispatch", "completed", "failure")]);
    r.jobs(12, ["success", "failure", "cancelled"]);
    assert.equal(r.step(1).inflight, "#41");
    assert.deepEqual(r.calls().filter((c) => c.startsWith("run rerun")), ["run rerun 12 --repo mygogocash/manut-ai --failed"]);
    assert.equal(r.file("merge-rerun.txt"), "12\n");
    assert.equal(dispatches(r), 0);
    // red again after its re-run: held, not run a third time
    r.runs([run(12, "workflow_dispatch", "completed", "failure", 2)]);
    writeFileSync(join(r.dir, "q", "merge-queue.txt"), `${ENTRY}\n`);
    r.step(1);
    assert.match(r.file("merge-held.txt"), /^item-wt:41:299b:CI that spends\tCI red on aaaaaaaa \(run 12, attempt 2\)/);
    assert.equal(r.file("merge-queue.txt"), "");

    // jobs that cannot be read: red, as before
    const u = world("failed-unread");
    u.runs([run(13, "workflow_dispatch", "completed", "failure")]);
    u.step(1);
    assert.equal(u.file("merge-rerun.txt"), "13\n");
  });

  it("tries again next pass when GitHub would not start a run, recording nothing", () => {
    const w = world("refused");
    writeFileSync(join(w.dir, "dispatch.fail"), "");
    assert.match(w.step(1).log, /GitHub would not start a run; trying again next pass/);
    assert.equal(w.file("merge-dispatched.txt"), "");
    rmSync(join(w.dir, "dispatch.fail"));
    w.step(1);
    assert.equal(w.file("merge-dispatched.txt"), `${HEAD}\n`);
  });
});

/** Git with a fixed author and none of the machine's config (signing, hooks), as the scripts see it under a test HOME. */
const gitEnvOf = (home) => ({
  ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GH_TOKEN: "made-up",
});
const git = (env, cwd, ...args) => execFileSync("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env, encoding: "utf8" }).trim();
const TEN_LINES = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";

/** A queue with real repositories: a bare origin with main and alpha, the main clone at ~/Developer/manut-ai, the
 *  lead's worktree on alpha, and one worktree per item at ~/.t3/worktrees/manut-ai/cc-item-<k> on feat/<k>, whose pull
 *  request is #(40 + k). gh is stand-in-gh.mjs; pnpm is a stand-in whose type check fails while typecheck.fail exists. */
function lane(name, { lookahead = 3 } = {}) {
  const home = join(scratch, name);
  mkdirSync(home, { recursive: true });
  const bin = standInGh(join(home, "bin"));
  writeFileSync(join(bin, "pnpm"), `#!/bin/bash\nprintf '%s\\n' "$*" >> "${bin}/pnpm-calls"\n[ -f "${bin}/typecheck.fail" ] && exit 1\nexit 0\n`);
  chmodSync(join(bin, "pnpm"), 0o755);
  const origin = join(home, "origin.git");
  const clone = join(home, "Developer", "manut-ai");
  const T = join(home, ".t3", "worktrees", "manut-ai");
  const lead = join(T, "lead");
  const base = gitEnvOf(home);
  const env = {
    ...base, PATH: `${bin}:${process.env.PATH}`, MERGE_QUEUE_DIR: join(home, "q"), MERGE_QUEUE_SOURCED: "1",
    LEAD_WORKTREE: lead, CI_WAIT_REMOTE: origin, CI_WAIT_TRIES: "1", CI_WAIT_POLL: "0", LOOKAHEAD: String(lookahead),
    BACKLOG_FAIL: join(bin, "backlog.fail"), BACKLOG_FAIL_AFTER: join(bin, "backlog.fail-after"),
  };
  git(base, home, "init", "-q", "--bare", origin);
  const seed = join(home, "seed");
  mkdirSync(seed);
  git(base, seed, "init", "-q");
  writeFileSync(join(seed, "a.txt"), TEN_LINES);
  writeFileSync(join(seed, "b.txt"), "b\n");
  // The plan and the backlog written from it (item 299d), with a stand-in backlog.py where the real one lives: it writes the
  // backlog from the plan, and fails while the lane's backlog.fail exists (before writing) or backlog.fail-after (after).
  mkdirSync(join(seed, "docs"));
  writeFileSync(join(seed, "docs", "plan.md"), "plan\n");
  writeFileSync(join(seed, "docs", "backlog.md"), "backlog of: plan\n");
  mkdirSync(join(seed, ".claude", "skills", "lead-merge", "scripts"), { recursive: true });
  writeFileSync(join(seed, ".claude", "skills", "lead-merge", "scripts", "backlog.py"), [
    "import os, pathlib, sys",
    "if os.path.exists(os.environ.get('BACKLOG_FAIL', '')): sys.exit(1)",
    "root = pathlib.Path(__file__).resolve().parents[4]",
    "(root / 'docs' / 'backlog.md').write_text('backlog of: ' + (root / 'docs' / 'plan.md').read_text())",
    "if os.path.exists(os.environ.get('BACKLOG_FAIL_AFTER', '')): sys.exit(1)",
    "",
  ].join("\n"));
  git(base, seed, "add", ".");
  git(base, seed, "commit", "-q", "-m", "seed");
  git(base, seed, "push", "-q", origin, "HEAD:main", "HEAD:alpha");
  mkdirSync(dirname(clone), { recursive: true });
  git(base, home, "clone", "-q", origin, clone);
  mkdirSync(T, { recursive: true });
  git(base, clone, "worktree", "add", "-q", "-b", "alpha", lead, "origin/alpha");

  const write = (dir, files) => {
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    git(base, dir, "add", ".");
    git(base, dir, "commit", "-q", "-m", `change ${Object.keys(files).join(" ")}`);
    return git(base, dir, "rev-parse", "HEAD");
  };
  const wt = (k) => join(T, `cc-item-${k}`);
  /** Item k branched from alpha as it is now (or from the branch `from`, a stacked item's parent), with `files`
   *  committed and pushed; its head. */
  const item = (k, files = { [`item-${k}.txt`]: `${k}\n` }, from = "alpha") => {
    git(base, clone, "fetch", "-q", "origin");
    git(base, clone, "worktree", "add", "-q", "-b", `feat/${k}`, wt(k), `origin/${from}`);
    return push(k, files);
  };
  /** Another commit on item k, pushed; its head. */
  const push = (k, files) => {
    const head = write(wt(k), files);
    git(base, wt(k), "push", "-q", "origin", `HEAD:feat/${k}`);
    setPull(bin, 40 + k, pullState({ merged: false, open: true, branch: `feat/${k}`, sha: head }));
    return head;
  };
  /** A commit straight onto alpha, pushed from the lead's worktree; alpha's new head. */
  const alpha = (files) => {
    const head = write(lead, files);
    git(base, lead, "push", "-q", "origin", "HEAD:alpha");
    return head;
  };
  const enqueue = (...ks) => {
    mkdirSync(join(home, "q"), { recursive: true });
    writeFileSync(join(home, "q", "merge-queue.txt"), ks.map((k) => `cc-item-${k}:${40 + k}:299z:Item ${k}\n`).join(""));
  };
  const runs = (list) => writeFileSync(join(bin, "runs.json"), JSON.stringify(list));
  /** One pass of the queue: its return code and what it logged. */
  const pass = () => {
    const out = spawnSync("bash", ["-c", '. "$0"; pass; echo "rc=$?"', queue], { env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return { rc: Number(/rc=(\d+)\s*$/.exec(out.stdout)[1]), log: out.stdout, err: out.stderr };
  };
  const remote = (ref) => git(base, home, "--git-dir", origin, "rev-parse", ref);
  const holds = (ancestor, ref) => spawnSync("git", ["--git-dir", origin, "merge-base", "--is-ancestor", ancestor, ref], { env: base }).status === 0;
  const calls = () => ghCalls(bin);
  const dispatchedRefs = () => calls().filter((c) => c[0] === "workflow" && c[1] === "run").map((c) => c[c.indexOf("--ref") + 1]);
  const cancelled = () => calls().filter((c) => c[0] === "run" && c[1] === "cancel").map((c) => c[2]);
  const typeChecks = () => (existsSync(join(bin, "pnpm-calls")) ? readFileSync(join(bin, "pnpm-calls"), "utf8").trim().split("\n") : []);
  const file = (name) => (existsSync(join(home, "q", name)) ? readFileSync(join(home, "q", name), "utf8") : "");
  return { home, bin, lead, wt, item, push, alpha, queue: enqueue, runs, pass, remote, holds, calls, dispatchedRefs, cancelled, typeChecks, file, git: (...a) => git(base, lead, ...a) };
}
/** A run as `gh run list` lists it, with the fields the queue reads. */
const ghRun = ({ id, branch, sha, status = "completed", conclusion = "success", event = "workflow_dispatch", attempt = 1 }) =>
  ({ databaseId: id, attempt, event, status, conclusion: status === "completed" ? conclusion : null, headBranch: branch, headSha: sha });

describe("the merge queue's lookahead and disjoint merges (item 299c)", () => {
  it("starts runs for the front and the next LOOKAHEAD-1 entries, and cancels none of them when alpha moves", () => {
    const l = lane("lookahead");
    const heads = [1, 2, 3, 4].map((k) => l.item(k));
    l.queue(1, 2, 3, 4);
    // the fourth entry's own run (a helper's) is going: behind the lookahead it is neither cancelled nor matched by one
    l.runs([ghRun({ id: 4, branch: "feat/4", sha: heads[3], status: "in_progress" })]);
    const first = l.pass();
    assert.equal(first.rc, 0, first.err);
    assert.deepEqual(l.dispatchedRefs(), ["feat/1", "feat/2", "feat/3"]);
    assert.match(first.log, /#41: no run on [0-9a-f]{8}; started a run on/);
    assert.match(first.log, /#43: no run on [0-9a-f]{8}; started a run on/);
    assert.deepEqual(l.cancelled(), []);

    // alpha moves under them; the runs of the first two are going, the third's GitHub has not listed yet
    const moved = l.alpha({ "c.txt": "c\n" });
    l.runs([
      ghRun({ id: 1, branch: "feat/1", sha: heads[0], status: "in_progress" }),
      ghRun({ id: 2, branch: "feat/2", sha: heads[1], status: "queued" }),
      ghRun({ id: 4, branch: "feat/4", sha: heads[3], status: "in_progress" }),
    ]);
    const second = l.pass();
    assert.equal(second.rc, 0, second.err);
    assert.deepEqual(l.cancelled(), [], "a run on an entry's current head is never cancelled because alpha moved");
    assert.equal(l.remote("feat/1"), heads[0]);
    assert.equal(l.remote("feat/2"), heads[1]);
    // the one with no run takes alpha in, and gets its run on the next pass
    assert.ok(l.holds(moved, "feat/3"));
    assert.match(second.log, /#43 took alpha [0-9a-f]{8}/);
    l.pass();
    assert.deepEqual(l.dispatchedRefs(), ["feat/1", "feat/2", "feat/3", "feat/3"]);
  });

  it("cancels a run only when its entry has a newer head", () => {
    const l = lane("newer-head");
    const old = l.item(1);
    const now = l.push(1, { "item-1.txt": "again\n" });
    l.queue(1);
    l.runs([
      ghRun({ id: 8, branch: "feat/1", sha: now, status: "in_progress" }),
      ghRun({ id: 7, branch: "feat/1", sha: old, status: "in_progress" }),
    ]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.deepEqual(l.cancelled(), ["7"]);
    assert.match(p.log, new RegExp(`#41: cancelled run 7 on ${old.slice(0, 8)}, an older head than its ${now.slice(0, 8)}`));
    assert.deepEqual(l.dispatchedRefs(), [], "its run on the current head is going");
    // seen once, the head is not listed again
    const lists = l.calls().filter((c) => c[0] === "run" && c[1] === "list" && !c.includes("--commit") && c.includes("feat/1")).length;
    l.pass();
    assert.equal(l.calls().filter((c) => c[0] === "run" && c[1] === "list" && !c.includes("--commit") && c.includes("feat/1")).length, lists);
  });

  it("merges the front with no new run when it is green on its head and alpha's changes since are disjoint", () => {
    const l = lane("disjoint");
    const head = l.item(1);
    const before = l.alpha({ "b.txt": "b changed on alpha\n" });
    l.queue(1);
    l.runs([ghRun({ id: 11, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, new RegExp(`merging #41 \\(299z\\): green on its head ${head.slice(0, 8)}, alpha's changes since are disjoint`));
    assert.deepEqual(l.dispatchedRefs(), []);
    const merged = l.remote("alpha");
    assert.equal(l.remote("alpha^1"), before);
    assert.equal(l.remote("alpha^2"), head);
    assert.match(l.git("log", "-1", "--format=%B", merged), /^Merge #41 \(item 299z\): Item 1\n[\s\S]*\nCo-Authored-By: Claude /);
    assert.deepEqual(l.typeChecks(), ["--config.verify-deps-before-run=false typecheck"]);
    assert.equal(l.file("merge-queue.txt"), "");
    assert.equal(l.file("merge-merged.txt"), `${merged} 41 disjoint\n`);
    assert.ok(!existsSync(l.wt(1)), "the item's worktree is removed, as finish-item.sh removes it");
  });

  it("takes alpha in and runs CI when alpha changed a file the entry changed too", () => {
    const l = lane("overlap");
    const head = l.item(1, { "a.txt": TEN_LINES.replace("line 1\n", "line one\n") });
    const before = l.alpha({ "a.txt": TEN_LINES.replace("line 10\n", "line ten\n") });
    l.queue(1);
    l.runs([ghRun({ id: 12, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41: green on its head [0-9a-f]{8} but not merged without a run \(alpha and the item both changed these .* a\.txt\); taking alpha in/);
    assert.match(p.log, /#41 took alpha/);
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.ok(l.holds(before, "feat/1"));
    assert.deepEqual(l.typeChecks(), [], "the files met, so there was nothing to type-check");
    // the next pass starts its run on the current alpha
    l.pass();
    assert.deepEqual(l.dispatchedRefs(), ["feat/1"]);
  });

  it("takes alpha in when the merged tree fails the type check, leaving the lead's worktree clean on alpha", () => {
    const l = lane("typecheck");
    const head = l.item(1);
    const before = l.alpha({ "b.txt": "b changed on alpha\n" });
    writeFileSync(join(l.bin, "typecheck.fail"), "");
    l.queue(1);
    l.runs([ghRun({ id: 13, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41: green on its head [0-9a-f]{8} but not merged without a run \(the merged tree fails the type check .*\); taking alpha in/);
    assert.equal(l.remote("alpha"), before);
    assert.equal(l.git("rev-parse", "HEAD"), before);
    assert.equal(l.git("status", "--porcelain"), "");
    assert.ok(l.holds(before, "feat/1"));
  });

  it("stops merging while alpha is red, waits on alpha's own run after a merge with none, and goes on when it is green", () => {
    const l = lane("alpha-red");
    const head = l.item(1);
    const unchecked = l.alpha({ "b.txt": "b merged with no run of its own\n" });
    mkdirSync(join(l.home, "q"), { recursive: true });
    writeFileSync(join(l.home, "q", "merge-merged.txt"), `${unchecked} 40 disjoint\n`);
    l.queue(1);
    const entryRun = ghRun({ id: 14, branch: "feat/1", sha: head });

    // alpha's run of that merge is going: the front, green and disjoint, waits for it rather than pile a second on top
    l.runs([ghRun({ id: 90, branch: "alpha", sha: unchecked, event: "push", status: "in_progress" }), entryRun]);
    const waiting = l.pass();
    assert.match(waiting.log, /#41: green on its head [0-9a-f]{8}; waiting for alpha's own run on [0-9a-f]{8}/);
    assert.equal(l.remote("alpha"), unchecked);
    assert.equal(l.remote("feat/1"), head, "it waits; it does not take alpha in");

    // red: nothing merges, and the front is held with the reason
    l.runs([ghRun({ id: 90, branch: "alpha", sha: unchecked, event: "push", conclusion: "failure" }), entryRun]);
    const red = l.pass();
    assert.match(red.log, /holding #41 at the front: alpha red after #40 \(run 90\)/);
    assert.match(l.file("merge-alpha-red.txt"), /^alpha red after #40 \(run 90\)/);
    assert.equal(l.remote("alpha"), unchecked);
    assert.deepEqual(l.typeChecks(), []);
    assert.deepEqual(l.dispatchedRefs(), []);
    assert.equal(l.file("merge-queue.txt"), "cc-item-1:41:299z:Item 1\n", "held at the front, not taken out of the queue");

    // a newer run of alpha going does not lift it; a green one does, and the front merges
    l.runs([ghRun({ id: 91, branch: "alpha", sha: unchecked, event: "push", status: "in_progress" }),
      ghRun({ id: 90, branch: "alpha", sha: unchecked, event: "push", conclusion: "failure" }), entryRun]);
    assert.match(l.pass().log, /alpha red after #40/);
    l.runs([ghRun({ id: 91, branch: "alpha", sha: unchecked, event: "push" }),
      ghRun({ id: 90, branch: "alpha", sha: unchecked, event: "push", conclusion: "failure" }), entryRun]);
    const green = l.pass();
    assert.match(green.log, /alpha is green again at [0-9a-f]{8}: merging goes on/);
    assert.match(green.log, /merging #41 \(299z\): green on its head [0-9a-f]{8}, alpha's changes since are disjoint/);
    assert.equal(l.remote("alpha^2"), head);
    assert.equal(l.file("merge-alpha-red.txt"), "");
  });
});

describe("a conflict in docs/backlog.md alone (item 299d)", () => {
  /** Item 1 and alpha each change the backlog (and the plan, cleanly), and item 1 is green on its head. */
  const both = (name, itemFiles = {}) => {
    const l = lane(name);
    const head = l.item(1, { "docs/backlog.md": "backlog of: item\n", "item-1.txt": "1\n", ...itemFiles });
    const before = l.alpha({ "docs/backlog.md": "backlog of: alpha\n", "docs/plan.md": "plan\nalpha's row\n", "a.txt": TEN_LINES.replace("line 10\n", "line ten\n") });
    l.queue(1);
    l.runs([ghRun({ id: 21, branch: "feat/1", sha: head })]);
    return { l, before };
  };

  it("writes the backlog again from the merged plan and takes alpha in, instead of holding", () => {
    const { l, before } = both("backlog-only");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41 took alpha [0-9a-f]{8} \([0-9a-f]+\); docs\/backlog\.md rebuilt; CI again/);
    assert.ok(l.holds(before, "feat/1"), "alpha is in the item's branch");
    assert.equal(l.git("show", `${l.remote("feat/1")}:docs/backlog.md`), "backlog of: plan\nalpha's row");
    assert.equal(l.file("merge-held.txt"), "", "nothing held");
  });

  it("still holds when another file conflicts too", () => {
    const { l } = both("backlog-and-more", { "a.txt": TEN_LINES.replace("line 10\n", "line 10 on the item\n") });
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: a\.txt docs\/backlog\.md/);
    assert.doesNotMatch(p.log, /rebuilt/);
  });

  it("still holds when backlog.py fails, with the merge aborted", () => {
    const { l } = both("backlog-fails");
    writeFileSync(join(l.bin, "backlog.fail"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: docs\/backlog\.md/);
    assert.equal(spawnSync("git", ["-C", l.wt(1), "status", "--porcelain"], { encoding: "utf8" }).stdout, "", "the item's worktree is clean");
  });

  it("still aborts the merge cleanly when backlog.py fails after writing the file", () => {
    const { l } = both("backlog-fails-after");
    writeFileSync(join(l.bin, "backlog.fail-after"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: docs\/backlog\.md/);
    assert.doesNotMatch(l.file("merge-held.txt"), /still in progress/);
    assert.equal(spawnSync("git", ["-C", l.wt(1), "rev-parse", "-q", "--verify", "MERGE_HEAD"]).status, 1, "no merge left going");
    assert.equal(spawnSync("git", ["-C", l.wt(1), "status", "--porcelain"], { encoding: "utf8" }).stdout, "", "the item's worktree is clean");
  });
});

describe("a failed backlog rebuild leaves the plan alone (CodeRabbit on #595)", () => {
  it("keeps an unstaged edit to docs/plan.md that the merge did not touch", () => {
    const l = lane("backlog-fails-plan-edit");
    const head = l.item(1, { "docs/backlog.md": "backlog of: item\n", "item-1.txt": "1\n" });
    l.alpha({ "docs/backlog.md": "backlog of: alpha\n", "a.txt": TEN_LINES.replace("line 10\n", "line ten\n") });
    l.queue(1);
    l.runs([ghRun({ id: 21, branch: "feat/1", sha: head })]);
    writeFileSync(join(l.bin, "backlog.fail"), "");
    writeFileSync(join(l.wt(1), "docs", "plan.md"), "plan\nunsaved edit\n");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: docs\/backlog\.md/);
    assert.equal(readFileSync(join(l.wt(1), "docs", "plan.md"), "utf8"), "plan\nunsaved edit\n");
  });
});

describe("a conflict in docs/plan.md, settled by rows (item 299e)", () => {
  const row = (status, id, work) => `| ${status} | ${id}. ${work} | | Opus |`;
  const planOf = (rows) => ["# Plan", "", "| Order | Work | Waits on | Model |", "| --- | --- | --- | --- |", ...rows, "", "The end.", ""].join("\n");
  const base = [
    row("todo", "299x", "Before"), row("todo", "299z", "Item 1"), row("todo", "300", "Three hundred"),
    row("todo", "301", "Three hundred and one"), row("todo", "302", "After"),
  ];
  /** The plan on alpha before item 1 branches; then item 1 marks its own row 299z and starts 300 (and `extra`, a line after
   *  300, when given), and alpha marks 300 and 301 merged: one conflicted hunk from 299z to 301. Item 1 is green on its head. */
  const plans = (name, { extra = row("todo", "300a", "Added by item 1"), itemFiles = {}, alphaFiles = {} } = {}) => {
    const l = lane(name);
    l.alpha({ "docs/plan.md": planOf(base), "docs/backlog.md": `backlog of: ${planOf(base)}` });
    const branchRows = [base[0], row("done (`feat/1`)", "299z", "Item 1"), row("started on the branch", "300", "Three hundred"), extra, base[3], base[4]];
    const head = l.item(1, { "docs/plan.md": planOf(branchRows), "item-1.txt": "1\n", ...itemFiles });
    const alphaRows = [base[0], base[1], row("done. Merged 6 Dec", "300", "Three hundred"), row("done. Merged 6 Dec", "301", "Three hundred and one"), base[4]];
    const before = l.alpha({ "docs/plan.md": planOf(alphaRows), ...alphaFiles });
    l.queue(1);
    l.runs([ghRun({ id: 31, branch: "feat/1", sha: head })]);
    return { l, before };
  };
  /** Alpha's rows, the branch's own row 299z, and its new row 300a after 300, the row it followed. */
  const settled = planOf([
    row("todo", "299x", "Before"), row("done (`feat/1`)", "299z", "Item 1"), row("done. Merged 6 Dec", "300", "Three hundred"),
    row("todo", "300a", "Added by item 1"), row("done. Merged 6 Dec", "301", "Three hundred and one"), row("todo", "302", "After"),
  ]);
  const clean = (l) => {
    assert.equal(spawnSync("git", ["-C", l.wt(1), "rev-parse", "-q", "--verify", "MERGE_HEAD"]).status, 1, "no merge left going");
    assert.equal(spawnSync("git", ["-C", l.wt(1), "status", "--porcelain"], { encoding: "utf8" }).stdout, "", "the item's worktree is clean");
  };

  it("settles a conflict in the plan alone: alpha's rows, the item's own row as the branch has it, its new row kept", () => {
    const { l, before } = plans("plan-only");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41 took alpha [0-9a-f]{8} \([0-9a-f]+\); docs\/plan\.md merged by rows; CI again/);
    assert.ok(l.holds(before, "feat/1"), "alpha is in the item's branch");
    assert.equal(l.git("show", `${l.remote("feat/1")}:docs/plan.md`) + "\n", settled);
    assert.equal(l.git("show", `${l.remote("feat/1")}:docs/backlog.md`) + "\n", `backlog of: ${settled}`, "the backlog is written from the settled plan");
    assert.equal(l.file("merge-held.txt"), "", "nothing held");
  });

  it("holds, keeping an unstaged edit to the backlog that the merge did not touch (CodeRabbit on #595)", () => {
    const { l } = plans("plan-backlog-edit");
    writeFileSync(join(l.wt(1), "docs", "backlog.md"), "my unsaved backlog edit\n");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: docs\/plan\.md/);
    assert.doesNotMatch(p.log, /merged by rows/);
    assert.equal(readFileSync(join(l.wt(1), "docs", "backlog.md"), "utf8"), "my unsaved backlog edit\n");
  });

  it("settles a conflict in the plan and the backlog together", () => {
    const { l } = plans("plan-and-backlog", { itemFiles: { "docs/backlog.md": "backlog of: item\n" }, alphaFiles: { "docs/backlog.md": "backlog of: alpha\n" } });
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /docs\/plan\.md merged by rows; CI again/);
    assert.equal(l.git("show", `${l.remote("feat/1")}:docs/plan.md`) + "\n", settled);
    assert.equal(l.git("show", `${l.remote("feat/1")}:docs/backlog.md`) + "\n", `backlog of: ${settled}`);
    assert.equal(l.file("merge-held.txt"), "");
  });

  it("still holds when another file conflicts too", () => {
    const { l, before } = plans("plan-and-more", {
      itemFiles: { "a.txt": TEN_LINES.replace("line 10\n", "line 10 on the item\n") },
      alphaFiles: { "a.txt": TEN_LINES.replace("line 10\n", "line ten\n") },
    });
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: a\.txt docs\/plan\.md/);
    assert.doesNotMatch(p.log, /merged by rows/);
    assert.ok(!l.holds(before, "feat/1"));
    clean(l);
  });

  it("holds, with the merge aborted, when a conflicted hunk holds a line that is not a plan row", () => {
    const { l, before } = plans("plan-prose", { extra: "Some prose the item wrote between the rows." });
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: docs\/plan\.md/);
    assert.doesNotMatch(l.file("merge-held.txt"), /still in progress/);
    assert.doesNotMatch(p.log, /merged by rows/);
    assert.ok(!l.holds(before, "feat/1"));
    clean(l);
  });

  it("holds, with the merge aborted, when the backlog cannot be written after the plan was settled", () => {
    const { l } = plans("plan-backlog-fails");
    writeFileSync(join(l.bin, "backlog.fail-after"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(l.file("merge-held.txt"), /conflict taking alpha in: docs\/plan\.md/);
    assert.doesNotMatch(l.file("merge-held.txt"), /still in progress/);
    clean(l);
  });
});

describe("plan-merge.py on its own (item 299e)", () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), "plan-merge.py");
  const settle = (name, text, item = "5") => {
    const f = join(scratch, `${name}.md`);
    writeFileSync(f, text);
    const out = spawnSync("python3", [script, item, f], { encoding: "utf8" });
    return { status: out.status, err: out.stderr, text: readFileSync(f, "utf8") };
  };
  it("puts a branch row with no row before it in the hunk before the row it preceded", () => {
    const r = settle("first-row", "<<<<<<< HEAD\n| todo | 4a. New | | Opus |\n| todo | 5. Mine | | Opus |\n=======\n| done | 5. Alpha's | | Opus |\n>>>>>>> abc\n");
    assert.equal(r.status, 0, r.err);
    assert.equal(r.text, "| todo | 4a. New | | Opus |\n| todo | 5. Mine | | Opus |\n");
  });
  it("leaves the file as it was when a marker would remain or a row would appear twice", () => {
    const unfinished = "<<<<<<< HEAD\n| todo | 5. Mine | | Opus |\n";
    assert.deepEqual([settle("unfinished", unfinished).status, settle("unfinished", unfinished).text], [1, unfinished]);
    const twice = "| todo | 6. Six | | Opus |\n<<<<<<< HEAD\n| todo | 6. Six moved | | Opus |\n=======\n| todo | 7. Seven | | Opus |\n>>>>>>> abc\n";
    const r = settle("twice", twice);
    assert.equal(r.status, 1);
    assert.match(r.err, /row 6 would appear twice/);
    assert.equal(r.text, twice);
  });
});

describe("entries already merged or closed on GitHub (item 299e)", () => {
  it("drops an entry within the lookahead whose pull request is merged or closed, and asks only about those", () => {
    const l = lane("already-done", { lookahead: 2 });
    const heads = [1, 2, 3, 4].map((k) => l.item(k));
    setPull(l.bin, 41, pullState({ merged: true, branch: "feat/1", sha: heads[0] }));
    setPull(l.bin, 42, pullState({ merged: false, open: false, branch: "feat/2", sha: heads[1] }));
    l.queue(1, 2, 3, 4);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41 is already merged on GitHub: dropped/);
    assert.match(p.log, /#42 is already closed on GitHub: dropped/);
    assert.equal(l.file("merge-queue.txt"), "cc-item-3:43:299z:Item 3\ncc-item-4:44:299z:Item 4\n");
    assert.equal(l.file("merge-held.txt"), "");
    // the two left are the lookahead now and get their runs; nothing was started for the dropped ones
    assert.deepEqual(l.dispatchedRefs(), ["feat/3", "feat/4"]);
    const viewed = () => l.calls().filter((c) => c[0] === "pr" && c[1] === "view").map((c) => c[2]);
    assert.deepEqual(viewed(), ["41", "42", "43", "44"]);
    // once each pass within the lookahead; one behind it is asked about only when it already holds alpha, before its CI
    // can hold it (CodeRabbit on #606): the fifth entry was made from this alpha, so it is read too
    l.item(5);
    l.queue(3, 4, 5);
    l.pass();
    assert.deepEqual(viewed().slice(4), ["43", "44", "45"]);
  });
});

describe("alpha's health on its newest head (item 299e)", () => {
  const SHA = "5cea5ab7".padEnd(40, "0");
  const health = (w) => {
    const out = spawnSync("bash", ["-c", '. "$0"; alpha_health; echo "red=$alpha_red"', queue], { env: { ...process.env, PATH: `${w.dir}:${process.env.PATH}`, MERGE_QUEUE_DIR: join(w.dir, "q"), MERGE_QUEUE_SOURCED: "1", HOME: w.dir }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return /red=(.*)$/.exec(out.stdout.trim())[1];
  };
  const alphaRun = (id, event, conclusion, sha = SHA) => ({ databaseId: id, event, status: "completed", conclusion, headSha: sha });

  it("reads green when any finished run on the newest head succeeded, though the newest run is red", () => {
    const w = world("alpha-two-runs");
    w.runs([alphaRun(62, "workflow_dispatch", "failure"), alphaRun(61, "push", "success")]);
    w.jobs(62, ["success", "failure"]);
    assert.equal(health(w), "");
  });

  it("reads red when every finished run on the newest head failed, and does not look at an older head", () => {
    const w = world("alpha-all-red");
    w.runs([alphaRun(64, "push", "failure"), alphaRun(63, "workflow_dispatch", "failure"), alphaRun(60, "push", "success", "b".repeat(40))]);
    w.jobs(64, ["failure"]);
    assert.match(health(w), /^alpha red after 5cea5ab7 \(run 64\)/);
  });
});

describe("CodeRabbit's review before a merge (item 299e)", () => {
  /** Item 1 green on its head, with alpha moved on a file it does not touch: the front merges with no new run if allowed. */
  const greenFront = (name) => {
    const l = lane(name);
    const head = l.item(1);
    const before = l.alpha({ "b.txt": "b changed on alpha\n" });
    l.queue(1);
    l.runs([ghRun({ id: 41, branch: "feat/1", sha: head })]);
    return { l, head, before };
  };
  const crReads = (l) => l.calls().filter((c) => c[0] === "api" && c[1] === "graphql" && c.includes("pr=41")).length;

  it("merges when the review is clean", () => {
    const { l, head } = greenFront("cr-clean");
    setReview(l.bin, 41, { open: 0 });
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /merging #41 \(299z\)/);
    assert.equal(l.remote("alpha^2"), head);
    assert.equal(crReads(l), 1);
    assert.equal(l.file("cr-wait.txt"), "");
  });

  it("moves an entry with open findings back to cr-wait and merges nothing, on either way of merging", () => {
    const { l, before } = greenFront("cr-open");
    setReview(l.bin, 41, { open: 2 });
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41 has 2 open CodeRabbit findings: back to cr-wait/);
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.equal(l.file("merge-queue.txt"), "");
    assert.equal(l.file("cr-wait.txt"), "cc-item-1:41:299z:Item 1\n");
    assert.deepEqual(l.typeChecks(), [], "refused before merge-disjoint.sh ran");

    // green on the current alpha: finish-item.sh is never reached
    const c = lane("cr-open-checked");
    const head = c.item(1);
    c.queue(1);
    c.runs([ghRun({ id: 42, branch: "feat/1", sha: head })]);
    setReview(c.bin, 41, { open: 1 });
    const q = c.pass();
    assert.equal(q.rc, 0, q.err);
    assert.match(q.log, /#41 has 1 open CodeRabbit findings: back to cr-wait/);
    assert.doesNotMatch(q.log, /merging #41/);
    assert.equal(c.file("cr-wait.txt"), "cc-item-1:41:299z:Item 1\n");
    assert.ok(!existsSync(join(c.home, "q", "finish-41.log")));
  });

  it("merges nothing, and keeps the entry queued, while the review cannot be read or is still going", () => {
    const { l, before } = greenFront("cr-unread");
    writeFileSync(join(l.bin, "cr-41.fail"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41: green, but CodeRabbit's review reads "not readable": not merging it this pass/);
    assert.equal(l.remote("alpha"), before);
    assert.equal(l.file("merge-queue.txt"), "cc-item-1:41:299z:Item 1\n");
    assert.equal(l.file("cr-wait.txt"), "");

    rmSync(join(l.bin, "cr-41.fail"));
    setReview(l.bin, 41, { pending: true });
    assert.match(l.pass().log, /CodeRabbit's review reads "pending": not merging it this pass/);
    assert.equal(l.remote("alpha"), before);
    setReview(l.bin, 41, { open: 0 });
    assert.match(l.pass().log, /merging #41/);
  });
});

describe("stacked pull requests (item 299f)", () => {
  /** Item k stacked on feat/<parent>: branched from it, its pull request based on it. */
  const stacked = (l, k, parent) => {
    const head = l.item(k, undefined, `feat/${parent}`);
    setPull(l.bin, 40 + k, pullState({ merged: false, open: true, base: `feat/${parent}`, branch: `feat/${k}`, sha: head }));
    return head;
  };
  const patched = (l) => l.calls().filter((c) => c[0] === "api" && c[2] === "PATCH").map((c) => [c[3], c.slice(4).join(" ")]);

  it("keeps a stacked entry waiting in the queue, not held, while the entries behind it go first, until its base is alpha", () => {
    const l = lane("stacked-waits");
    l.item(1);
    stacked(l, 2, 1);
    l.item(3);
    l.queue(2, 3);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#42 waits: stacked on feat\/1, it merges once that branch's pull request has merged and its base is alpha/);
    assert.deepEqual(l.dispatchedRefs(), ["feat/3"], "the entry behind it gets its run; the stacked one none");
    assert.equal(l.file("merge-queue.txt"), "cc-item-2:42:299z:Item 2\ncc-item-3:43:299z:Item 3\n");
    assert.equal(l.file("merge-held.txt"), "");
    // still waiting on the next pass, still not held
    assert.match(l.pass().log, /#42 waits/);
    assert.equal(l.file("merge-held.txt"), "");
    // retargeted to alpha: it is an entry like any other, and gets its run
    setPull(l.bin, 42, pullState({ merged: false, open: true, base: "alpha", branch: "feat/2", sha: l.remote("feat/2") }));
    l.pass();
    assert.deepEqual(l.dispatchedRefs(), ["feat/3", "feat/2"]);
  });

  it("never merges a stacked entry behind the lookahead that is green on the current alpha", () => {
    const l = lane("stacked-behind", { lookahead: 1 });
    l.item(1);
    const child = stacked(l, 2, 1);
    l.item(3);
    l.queue(3, 2);
    const before = l.remote("alpha");
    l.runs([ghRun({ id: 31, branch: "feat/2", sha: child })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#42 waits: stacked on feat\/1/);
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.equal(l.file("merge-queue.txt"), "cc-item-3:43:299z:Item 3\ncc-item-2:42:299z:Item 2\n");
  });

  it("never holds a stacked entry behind the lookahead for a red run: its base is read before the CI handling (CodeRabbit on #606)", () => {
    const l = lane("stacked-red", { lookahead: 1 });
    l.item(1);
    const child = stacked(l, 2, 1);
    l.item(3);
    l.queue(3, 2);
    l.runs([ghRun({ id: 34, branch: "feat/2", sha: child, conclusion: "failure", attempt: 2 })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#42 waits: stacked on feat\/1/);
    assert.equal(l.file("merge-held.txt"), "", "a red run on a base that is about to change holds nothing");
    assert.equal(l.file("merge-queue.txt"), "cc-item-3:43:299z:Item 3\ncc-item-2:42:299z:Item 2\n");
  });

  it("leaves an entry queued, taking it for nothing, when GitHub cannot say what it is based on", () => {
    const l = lane("stacked-unknown");
    l.item(1);
    rmSync(join(l.bin, "pr-41.json"));
    l.queue(1);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41 waits: GitHub cannot say what state it is in or what it is based on/);
    assert.doesNotMatch(p.log, /dropped|merging/);
    assert.deepEqual(l.dispatchedRefs(), [], "no run is started for an entry that may be stacked");
    assert.equal(l.file("merge-queue.txt"), "cc-item-1:41:299z:Item 1\n");
    assert.equal(l.file("merge-held.txt"), "");
  });

  it("changes the base of every pull request stacked on a branch it merged to alpha, right after the push, and logs one it could not", () => {
    const l = lane("stacked-retarget");
    const parent = l.item(1);
    stacked(l, 2, 1);
    stacked(l, 3, 1);
    l.alpha({ "b.txt": "b changed on alpha\n" });
    l.queue(1, 2, 3);
    l.runs([ghRun({ id: 32, branch: "feat/1", sha: parent })]);
    setBased(l.bin, "feat/1", [42, 43]);
    writeFileSync(join(l.bin, "retarget-43.fail"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.equal(l.remote("alpha^2"), parent, "the parent merged");
    assert.deepEqual(patched(l), [["repos/mygogocash/manut-ai/pulls/42", "-f base=alpha --silent"], ["repos/mygogocash/manut-ai/pulls/43", "-f base=alpha --silent"]]);
    assert.match(p.log, /#41 merged; alpha now [0-9a-f]{8}\n.*#42 was stacked on feat\/1: its base is now alpha; it takes alpha in and runs CI as any entry\n.*#43 is stacked on feat\/1, and GitHub would not change its base to alpha: change it by hand/);
    assert.ok(l.calls().some((c) => c[0] === "api" && c[1] === "--paginate" && c[2] === "repos/mygogocash/manut-ai/pulls?base=feat/1&state=open&per_page=100"),
      "every page of the children is read, not the first hundred");
    assert.equal(l.file("merge-queue.txt"), "cc-item-2:42:299z:Item 2\ncc-item-3:43:299z:Item 3\n");
  });

  it("says to change the bases by hand when GitHub cannot say which pull requests are stacked on the merged branch", () => {
    const l = lane("stacked-unread");
    const parent = l.item(1);
    l.alpha({ "b.txt": "b changed on alpha\n" });
    l.queue(1);
    l.runs([ghRun({ id: 33, branch: "feat/1", sha: parent })]);
    writeFileSync(join(l.bin, "based.fail"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /could not read which pull requests are stacked on feat\/1: change their base to alpha by hand/);
    assert.deepEqual(patched(l), []);
  });
});
