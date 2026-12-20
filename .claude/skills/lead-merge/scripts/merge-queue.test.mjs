// Tests for the merge queue's CI step (pipeline-q.sh's entry_ci, item 299b), run by `node --test` through
// .github/scripts/lead-merge-queue.test.mjs, which the root `pnpm test` and CI's Desktop tests job list (rfc2: a file of its
// own, so it runs in a process beside the others). Since item 299b a helper's push starts no CI run, so the queue starts the runs it merges
// on, and the rules that keep that cheap are pinned: a run for the front entry only, once per head; a cancelled run
// answered with a fresh one, never with the one re-run a red run gets. The script is sourced with a stand-in gh first on
// PATH and its files in a test folder; nothing reaches GitHub.
//
// Item 299c's queue looks ahead and merges with no new run when alpha's changes are disjoint; its whole pass is tested
// below that, against local repositories (a bare "origin", the lead's worktree on alpha, the items' worktrees) with
// stand-in-gh.mjs and a stand-in pnpm whose type check passes unless a test says it fails.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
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
  return { dir, env, step, runs, jobs, calls, file };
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

  // On 9 Dec 2026 a `gh api` read hung for 17 minutes and the queue stood still with it. A gh that never answers now
  // ends at GH_CALL_SECONDS and reads as no answer; one that answers in time is unchanged.
  it("ends a gh call that hangs past GH_CALL_SECONDS and takes it as no answer", () => {
    const w = world("hung");
    w.runs([run(21, "workflow_dispatch", "completed", "success")]);
    const ciOf = (seconds, hang) => {
      const started = Date.now();
      const out = spawnSync("bash", ["-c", `. "$0"; ci_of feat/x "$1"`, queue, HEAD], {
        env: { ...w.env, GH_CALL_SECONDS: String(seconds), PATH: `${hang ? join(w.dir, "hang") : w.dir}:${process.env.PATH}` },
        encoding: "utf8",
        timeout: 20_000,
      });
      assert.equal(out.status, 0, out.stderr);
      return { state: out.stdout.trim().split("\n").at(-1), ms: Date.now() - started };
    };
    mkdirSync(join(w.dir, "hang"), { recursive: true });
    writeFileSync(join(w.dir, "hang", "gh"), "#!/bin/bash\nsleep 30\n");
    chmodSync(join(w.dir, "hang", "gh"), 0o755);
    const hung = ciOf(1, true);
    assert.equal(hung.state, "none 0 0");
    assert.ok(hung.ms < 10_000, `a hung gh held the call for ${hung.ms} ms`);
    assert.equal(ciOf(1, false).state, "green 21 1");
  });

  it("keeps a positive GH_CALL_SECONDS with a leading zero, and hands the limit to the scripts the queue starts", () => {
    const w = world("child-limit");
    mkdirSync(join(w.dir, "hang"), { recursive: true });
    writeFileSync(join(w.dir, "hang", "gh"), "#!/bin/bash\nsleep 30\n");
    chmodSync(join(w.dir, "hang", "gh"), 0o755);
    const started = Date.now();
    const out = spawnSync("bash", ["-c", `. "$0"; bash -c 'gh api x; echo "status=$?"'`, queue], {
      env: { ...w.env, GH_CALL_SECONDS: "01", PATH: `${join(w.dir, "hang")}:${process.env.PATH}` }, encoding: "utf8", timeout: 20_000,
    });
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /status=124/);
    assert.ok(Date.now() - started < 10_000);
  });

  it("refuses a GH_CALL_SECONDS that is not a whole number of at least 1", () => {
    for (const bad of ["0", "00", "000", "1.5", "soon", "-3"]) {
      const out = spawnSync("bash", ["-c", `. "$0"`, queue], { env: { ...world(`bad-limit-${bad}`).env, GH_CALL_SECONDS: bad }, encoding: "utf8" });
      assert.notEqual(out.status, 0, `GH_CALL_SECONDS=${JSON.stringify(bad)} was taken`);
      assert.match(out.stdout, /GH_CALL_SECONDS must be a whole number/);
    }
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
    CR_ASKED_DIR: join(home, "q"),
    // TRAIN=1: the tests above the merge train's own keep the queue's one-at-a-time path; merge-train.test.mjs tests trains.
    LEAD_WORKTREE: lead, CI_WAIT_REMOTE: origin, CI_WAIT_TRIES: "1", CI_WAIT_POLL: "0", LOOKAHEAD: String(lookahead), TRAIN: "1",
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
  /** One pass of the queue, with `extra` added to its environment: its return code and what it logged. */
  const pass = (extra = {}) => {
    const out = spawnSync("bash", ["-c", '. "$0"; pass; echo "rc=$?"', queue], { env: { ...env, ...extra }, encoding: "utf8" });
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

  it("merges nothing and keeps the entry when marking the pull request ready fails (CodeRabbit on #934)", () => {
    const l = lane("ready-fails");
    const head = l.item(1);
    const before = l.alpha({ "b.txt": "b changed on alpha\n" });
    l.queue(1);
    l.runs([ghRun({ id: 13, branch: "feat/1", sha: head })]);
    writeFileSync(join(l.bin, "ready.fail"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /could not mark #41 ready on GitHub: nothing merged/);
    assert.equal(l.remote("alpha"), before, "alpha is as it was");
    assert.equal(l.file("merge-merged.txt"), "", "nothing is recorded as merged");
  });

  it("logs the reason a disjoint merge was refused, not gh's hint about waiting on a pull request", () => {
    const l = lane("overlap-hint");
    const head = l.item(1, { "a.txt": TEN_LINES.replace("line 1\n", "line one\n") });
    l.alpha({ "a.txt": TEN_LINES.replace("line 10\n", "line ten\n") });
    l.queue(1);
    l.runs([ghRun({ id: 12, branch: "feat/1", sha: head })]);
    writeFileSync(join(l.bin, "hint"), "");
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /not merged without a run \(alpha and the item both changed these .* a\.txt\); taking alpha in/);
    assert.doesNotMatch(p.log, /hint:|gh event listen/);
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

  // Nearly every item marks its plan row and nearly every merge changes the plan, so the plan and the backlog written from
  // it do not count as meeting (the owner, 6 Dec 2026: merges were taking hours, 10 of 128 merges disjoint that day).
  const PLAN = Array.from({ length: 10 }, (_, i) => `| row ${i + 1} | open |`).join("\n") + "\n";
  const planWith = (row, state) => PLAN.replace(`| row ${row} | open |`, `| row ${row} | ${state} |`);

  it("merges with no new run when alpha and the entry changed only different rows of the plan, the backlog written again", () => {
    const l = lane("disjoint-plan");
    l.alpha({ "docs/plan.md": PLAN, "docs/backlog.md": `backlog of: ${PLAN}` });
    const head = l.item(1, { "item-1.txt": "1\n", "docs/plan.md": planWith(1, "done"), "docs/backlog.md": `backlog of: ${planWith(1, "done")}` });
    const later = planWith(10, "done");
    const before = l.alpha({ "c.txt": "c\n", "docs/plan.md": later, "docs/backlog.md": `backlog of: ${later}` });
    l.queue(1);
    l.runs([ghRun({ id: 14, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /merging #41 \(299z\): green on its head [0-9a-f]{8}, alpha's changes since are disjoint/);
    assert.deepEqual(l.dispatchedRefs(), []);
    assert.equal(l.remote("alpha^1"), before);
    assert.equal(l.remote("alpha^2"), head);
    const merged = PLAN.replace("| row 1 | open |", "| row 1 | done |").replace("| row 10 | open |", "| row 10 | done |");
    assert.equal(l.git("show", "origin/alpha:docs/plan.md") + "\n", merged);
    assert.equal(l.git("show", "origin/alpha:docs/backlog.md") + "\n", `backlog of: ${merged}`, "the backlog is written from the merged plan");
  });

  it("merges with no new run when only the backlog conflicts, writing it again from the merged plan", () => {
    const l = lane("disjoint-backlog-conflict");
    const head = l.item(1, { "item-1.txt": "1\n", "docs/backlog.md": "backlog of: item\n" });
    l.alpha({ "docs/plan.md": "plan\nalpha's row\n", "docs/backlog.md": "backlog of: alpha\n" });
    l.queue(1);
    l.runs([ghRun({ id: 17, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /alpha's changes since are disjoint/);
    assert.equal(l.git("show", "origin/alpha:docs/backlog.md"), "backlog of: plan\nalpha's row");
  });

  it("leaves the lead's worktree clean on alpha when the backlog cannot be written, and takes alpha in", () => {
    const l = lane("disjoint-backlog-fails");
    const head = l.item(1, { "item-1.txt": "1\n", "docs/backlog.md": "backlog of: item\n" });
    const before = l.alpha({ "docs/plan.md": "plan\nalpha's row\n", "docs/backlog.md": "backlog of: alpha\n" });
    writeFileSync(join(l.bin, "backlog.fail-after"), "");
    l.queue(1);
    l.runs([ghRun({ id: 18, branch: "feat/1", sha: head })]);
    l.pass();
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.equal(l.git("rev-parse", "HEAD"), before);
    assert.equal(l.git("status", "--porcelain"), "");
    assert.equal(spawnSync("git", ["-C", l.lead, "rev-parse", "-q", "--verify", "MERGE_HEAD"]).status, 1, "no merge left going");
  });

  // CodeRabbit on #618: in a clean merge the item's backlog is staged, so a backlog written and then failed leaves the
  // file different from the index, and `git merge --abort` refuses ("not uptodate") unless the file goes back first.
  it("aborts a clean merge and leaves the worktree clean when the backlog write fails after the item changed it", () => {
    const l = lane("disjoint-backlog-fails-clean");
    l.alpha({ "docs/plan.md": PLAN, "docs/backlog.md": `backlog of: ${PLAN}` });
    const head = l.item(1, { "item-1.txt": "1\n", "docs/plan.md": planWith(1, "done"), "docs/backlog.md": `backlog of: ${planWith(1, "done")}` });
    const before = l.alpha({ "c.txt": "c\n" });
    writeFileSync(join(l.bin, "backlog.fail-after"), "");
    l.queue(1);
    l.runs([ghRun({ id: 19, branch: "feat/1", sha: head })]);
    l.pass();
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.equal(l.git("rev-parse", "HEAD"), before);
    assert.equal(l.git("status", "--porcelain"), "", "the abort succeeded, so no staged or written backlog is left");
    assert.equal(spawnSync("git", ["-C", l.lead, "rev-parse", "-q", "--verify", "MERGE_HEAD"]).status, 1, "no merge left going");
  });

  it("takes alpha in, as before, when the plan's changes conflict", () => {
    const l = lane("disjoint-plan-conflict");
    l.alpha({ "docs/plan.md": PLAN });
    const head = l.item(1, { "docs/plan.md": planWith(5, "done") });
    const before = l.alpha({ "docs/plan.md": planWith(5, "dropped") });
    l.queue(1);
    l.runs([ghRun({ id: 15, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /#41: green on its head [0-9a-f]{8} but not merged without a run \(the merge does not apply cleanly\)/);
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.equal(l.git("status", "--porcelain"), "", "the lead's worktree is left clean on alpha");
  });

  it("still takes alpha in when a code file meets, though the plan met too", () => {
    const l = lane("disjoint-plan-and-code");
    l.alpha({ "docs/plan.md": PLAN });
    const head = l.item(1, { "a.txt": TEN_LINES.replace("line 1\n", "line one\n"), "docs/plan.md": planWith(1, "done") });
    l.alpha({ "a.txt": TEN_LINES.replace("line 10\n", "line ten\n"), "docs/plan.md": planWith(10, "done") });
    l.queue(1);
    l.runs([ghRun({ id: 16, branch: "feat/1", sha: head })]);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /alpha and the item both changed these .* a\.txt\); taking alpha in/);
    assert.doesNotMatch(p.log, /docs\/plan\.md\); taking alpha in/);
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
  /** Item 1 and alpha each change the backlog (and the plan, cleanly), and item 1 has no run yet, so the queue takes alpha
   *  in. Green on its head, the same entry would now merge with no new run (merge-disjoint.sh leaves the plan and the
   *  backlog out of what meets), which the lookahead's tests cover. */
  const both = (name, itemFiles = {}) => {
    const l = lane(name);
    l.item(1, { "docs/backlog.md": "backlog of: item\n", "item-1.txt": "1\n", ...itemFiles });
    const before = l.alpha({ "docs/backlog.md": "backlog of: alpha\n", "docs/plan.md": "plan\nalpha's row\n", "a.txt": TEN_LINES.replace("line 10\n", "line ten\n") });
    l.queue(1);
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
  it("merges on green CI alone with CR_GATE=off, without reading CodeRabbit, and gates by default", () => {
    // The owner, 6 Dec 2026: "for pending pr if ci pass merge it". Findings are fixed afterwards, in follow-ups.
    const { l, head } = greenFront("cr-gate-off");
    setReview(l.bin, 41, { open: 2 });
    const p = l.pass({ CR_GATE: "off" });
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /merging #41 \(299z\)/);
    assert.equal(l.remote("alpha^2"), head);
    assert.equal(crReads(l), 0, "CodeRabbit is not read");
    const on = greenFront("cr-gate-default");
    setReview(on.l.bin, 41, { open: 2 });
    assert.match(on.l.pass().log, /#41 has 2 open CodeRabbit findings: back to cr-wait/);
  });

  it("merges only the head it checked: a green push while CodeRabbit is read is not merged without a review", () => {
    const { l, head, before } = greenFront("cr-moved");
    setReview(l.bin, 41, { open: 0 });
    // While the queue reads CodeRabbit, a helper pushes a commit whose run is green and which the pull request shows as
    // its head (CodeRabbit on #605: the merge took whatever origin/<branch> pointed to by then).
    writeFileSync(join(l.bin, "on-cr-41"), `set -e
cd "${l.wt(1)}" && echo late > late.txt && git add late.txt && git commit -qm late && git push -q origin HEAD:feat/1
sha=$(git rev-parse HEAD)
cd "${l.bin}"
jq --arg s "$sha" '[{databaseId: 99, attempt: 1, event: "workflow_dispatch", status: "completed", conclusion: "success", headBranch: "feat/1", headSha: $s}] + .' runs.json > runs.tmp && mv runs.tmp runs.json
jq --arg s "$sha" '.head.sha = $s' pr-41.json > pr.tmp && mv pr.tmp pr-41.json
`);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.ok(!existsSync(join(l.bin, "on-cr-41")), "the push happened while CodeRabbit was read");
    assert.match(p.log, /CodeRabbit's review reads "moved": not merging it this pass/);
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.ok(head);
  });

  it("keeps the entry queued, not held, when the branch moves after the review was read (CodeRabbit on #605)", () => {
    const { l, head, before } = greenFront("cr-moved-after");
    setReview(l.bin, 41, { open: 0 });
    // The push comes after cr-state.sh answered for the head this pass picked, so only the merge's own check can see it.
    writeFileSync(join(l.bin, "after-cr-41"), `set -e
cd "${l.wt(1)}" && echo late > late.txt && git add late.txt && git commit -qm late && git push -q origin HEAD:feat/1
`);
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.ok(!existsSync(join(l.bin, "after-cr-41")), "the push happened after CodeRabbit was read");
    assert.match(p.log, new RegExp(`#41: its branch moved after this pass picked ${head.slice(0, 8)}; staying queued`));
    assert.doesNotMatch(p.log, /HELD/);
    assert.equal(l.remote("alpha"), before, "nothing merged");
    assert.equal(l.file("merge-queue.txt"), "cc-item-1:41:299z:Item 1\n", "still queued");
  });

  it("asks CodeRabbit once a head about a real commit it has not reviewed, and merges nothing until it has", () => {
    const { l, before } = greenFront("cr-ask");
    // "h" is the stand-in's name for the pull request's head, as the queue picked it (cr-state.sh is asked about that head).
    const history = { commits: [{ oid: "c1" }, { oid: "h" }], reviews: [{ oid: "c1", body: "## Actionable comments" }, { oid: "h", body: "" }] };
    setReview(l.bin, 41, history);
    const asks = () => l.calls().filter((c) => c[0] === "pr" && c[1] === "comment" && c.includes("41")).length;
    const p = l.pass();
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /CodeRabbit's review reads "none": not merging it this pass/);
    assert.equal(l.remote("alpha"), before);
    assert.equal(asks(), 1);
    l.pass();
    assert.equal(asks(), 1, "asked once for this head");
    // That asks are keyed by head, and not by pull request, is tested on cr-state.sh itself below: the queue's head cannot
    // change under a stand-in without a real commit.
    setReview(l.bin, 41, { ...history, reviews: [...history.reviews, { oid: "h", body: "## Actionable comments" }] });
    assert.match(l.pass().log, /merging #41/);
  });
});

// cr-state.sh's rule (6 Dec 2026): CodeRabbit has reviewed a pull request when a review of its, one with a body, covers
// the newest commit that is not a merge. Its thread replies, "Rate Limit Exceeded" among them, are reviews with an empty
// body on whatever was the head, and read as reviews before; #575 read clean with its last fix unreviewed.
describe("cr-state.sh: a review must cover the newest commit that is not a merge", () => {
  const crState = join(dirname(fileURLToPath(import.meta.url)), "cr-state.sh");
  const read = (name, review, ...args) => {
    const bin = standInGh(join(scratch, "cr-state", name));
    setReview(bin, 7, review);
    // A test can say when this head was asked about: the marker's time, which is what a quiet reply is compared with.
    if (review.askedAt) {
      const mark = join(bin, `cr-asked-7-${review.commits[review.commits.length - 1].oid}`);
      writeFileSync(mark, "");
      utimesSync(mark, new Date(review.askedAt), new Date(review.askedAt));
    }
    // The merges here are made-up ids that no repository holds, so the settled-merge check (tested below with a real
    // repository) is off: on, it would try to fetch them and count each as settled.
    const o = spawnSync("bash", [crState, "7", ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_MERGE_CHECK: "0" }, encoding: "utf8" });
    const asks = ghCalls(bin).filter((c) => c[0] === "pr" && c[1] === "comment").length;
    return { out: o.stdout.trim(), status: o.status, err: o.stderr, asks };
  };
  const real = (oid, at) => ({ oid, at });
  const merge = (oid, at) => ({ oid, merge: true, at });
  const review = (oid) => ({ oid, body: "## Actionable comments" });
  const reply = (oid) => ({ oid, body: "" });

  it("is clean when the newest real commit has a review and only merges from alpha came after it", () => {
    assert.equal(read("merges-after", { commits: [real("c1"), merge("m1"), merge("m2")], reviews: [review("c1")] }).out, "clean");
  });

  it("is none when a real commit came after the last review, and a thread reply on it does not count", () => {
    const r = read("reply-only", { commits: [real("c1"), real("c2")], reviews: [review("c1"), reply("c2")] });
    assert.equal(r.out, "none");
    assert.equal(r.asks, 0, "no ask without --ask");
  });

  it("asks with --ask, once a head", () => {
    const history = { commits: [real("c1"), merge("m1"), real("c2")], reviews: [review("c1")] };
    const bin = join(scratch, "cr-state", "ask");
    const first = read("ask", history, "--ask");
    assert.equal(first.out, "none");
    assert.equal(first.asks, 1);
    assert.ok(existsSync(join(bin, "cr-asked-7-c2")));
    const o = spawnSync("bash", [crState, "7", "--ask"], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_MERGE_CHECK: "0" }, encoding: "utf8" });
    assert.equal(o.stdout.trim(), "none");
    assert.equal(ghCalls(bin).filter((c) => c[0] === "pr" && c[1] === "comment").length, 1);
    // A new real commit is a new head, asked about once more: the marker is keyed by head and not by pull request.
    setReview(bin, 7, { ...history, commits: [...history.commits, real("c3")] });
    spawnSync("bash", [crState, "7", "--ask"], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_MERGE_CHECK: "0" }, encoding: "utf8" });
    assert.equal(ghCalls(bin).filter((c) => c[0] === "pr" && c[1] === "comment").length, 2);
    assert.ok(existsSync(join(bin, "cr-asked-7-c3")));
  });

  it("makes its ask marker before the ask, and removes it when the ask fails (CodeRabbit on #727)", () => {
    const history = { commits: [real("c1"), real("c2")], reviews: [review("c1")] };
    const bin = standInGh(join(scratch, "cr-state", "ask-order"));
    setReview(bin, 7, history);
    // A reply posted while the ask is in flight must not be older than the marker, so the marker is already there then.
    writeFileSync(join(bin, "on-comment"), `[ -e "${join(bin, "cr-asked-7-c2")}" ] && echo yes > "${join(bin, "marker-during-ask")}"\n`);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_MERGE_CHECK: "0" };
    assert.equal(spawnSync("bash", [crState, "7", "--ask"], { env, encoding: "utf8" }).stdout.trim(), "none");
    assert.ok(existsSync(join(bin, "marker-during-ask")), "the marker existed when the ask was sent");
    // A refused ask leaves no marker, so the next run asks again, and the failure is not reported as "none".
    rmSync(join(bin, "cr-asked-7-c2"));
    writeFileSync(join(bin, "comment.fail"), "");
    const failed = spawnSync("bash", [crState, "7", "--ask"], { env, encoding: "utf8" });
    assert.equal(failed.status, 1, failed.stdout);
    assert.ok(!existsSync(join(bin, "cr-asked-7-c2")), "no marker after a failed ask");
    rmSync(join(bin, "comment.fail"));
    assert.equal(spawnSync("bash", [crState, "7", "--ask"], { env, encoding: "utf8" }).stdout.trim(), "none");
    assert.ok(existsSync(join(bin, "cr-asked-7-c2")));
  });

  it("removes its ask marker when it is interrupted while the ask is in flight (CodeRabbit on #727)", () => {
    const bin = standInGh(join(scratch, "cr-state", "ask-signal"));
    setReview(bin, 7, { commits: [real("c1"), real("c2")], reviews: [review("c1")] });
    // The stand-in's hook signals cr-state, two processes up (hook, then gh, then cr-state), as an interrupt would.
    writeFileSync(join(bin, "on-comment"), 'kill -TERM "$(ps -o ppid= -p "$(ps -o ppid= -p $$ | tr -d " ")" | tr -d " ")"\n');
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_MERGE_CHECK: "0" };
    const r = spawnSync("bash", [crState, "7", "--ask"], { env, encoding: "utf8" });
    assert.equal(r.status, 130, r.stdout + r.stderr);
    assert.ok(!existsSync(join(bin, "cr-asked-7-c2")), "no marker for an ask that was cut short");
  });

  it("takes the summary's \"Last reviewed commit\" as a review of that commit", () => {
    const summary = { body: "<!-- This is an auto-generated comment: summarize by coderabbit.ai -->\n> - Last reviewed commit: c2c2c2c2c2c2\n" };
    assert.equal(read("summary", { commits: [real("c1"), real("c2c2c2c2c2c2ffff")], reviews: [review("c1")], comments: [summary] }).out, "clean");
  });

  it("takes a \"No actionable comments\" comment written after this head was asked about, and not one written before", () => {
    const quiet = (at) => ({ body: "No actionable comments were generated in the recent review.", at });
    const commits = [real("c1", "2026-12-06T07:00:00Z"), real("c2", "2026-12-06T08:00:00Z")];
    const askedAt = "2026-12-06T08:02:00Z";
    assert.equal(read("quiet-after", { commits, askedAt, reviews: [review("c1")], comments: [quiet("2026-12-06T08:05:00Z")] }).out, "clean");
    assert.equal(read("quiet-before", { commits, askedAt, reviews: [review("c1")], comments: [quiet("2026-12-06T07:30:00Z")] }).out, "none");
  });

  it("does not take a quiet reply to an earlier commit for a later one that was committed before it and pushed after (CodeRabbit on #605)", () => {
    const quiet = { body: "No actionable comments were generated in the recent review.", at: "2026-12-06T08:05:00Z" };
    // c2 was committed at 08:00 and pushed at 08:10: the reply of 08:05 is older than any ask on c2, and its commit time
    // alone says nothing, so with no ask marker, or one made after the reply, the head is not reviewed.
    const commits = [real("c1", "2026-12-06T07:00:00Z"), real("c2", "2026-12-06T08:00:00Z")];
    assert.equal(read("quiet-unasked", { commits, reviews: [review("c1")], comments: [quiet] }).out, "none");
    assert.equal(read("quiet-asked-later", { commits, askedAt: "2026-12-06T08:12:00Z", reviews: [review("c1")], comments: [quiet] }).out, "none");
  });

  it("answers moved, and asks nothing, when --head is not the head GitHub reports, and clean for the head it is", () => {
    const history = { commits: [real("c1"), real("c2")], reviews: [review("c2")] };
    assert.equal(read("bound-other", history, "--ask", "--head", "c1").out, "moved");
    assert.equal(read("bound-other", history, "--ask", "--head", "c1").asks, 0);
    assert.equal(read("bound-same", history, "--head", "c2").out, "clean");
    assert.equal(read("bound-unknown-flag", history, "--bogus").status, 2);
  });

  it("keeps its ask marker in the queue's own folder when only MERGE_QUEUE_DIR is set (CodeRabbit on #605)", () => {
    const bin = standInGh(join(scratch, "cr-state", "queue-dir"));
    setReview(bin, 7, { commits: [real("c1"), real("c2")], reviews: [review("c1")] });
    const q = join(bin, "q");
    mkdirSync(q);
    const o = spawnSync("bash", [crState, "7", "--ask"], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: "", MERGE_QUEUE_DIR: q, CR_MERGE_CHECK: "0" }, encoding: "utf8" });
    assert.equal(o.stdout.trim(), "none", o.stderr);
    assert.ok(existsSync(join(q, "cr-asked-7-c2")));
  });

  it("reads a history of merges only as reviewed only once CodeRabbit has reviewed something", () => {
    assert.equal(read("merges-only-unreviewed", { commits: [merge("m1"), merge("m2")], reviews: [reply("m2")] }).out, "none");
    assert.equal(read("merges-only-reviewed", { commits: [merge("m1"), merge("m2")], reviews: [review("m1")] }).out, "clean");
  });

  it("is pending only while a \"still reviewing\" comment is recent, and asks once it has gone stale", () => {
    const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60000).toISOString().replace(/\.\d+Z$/, "Z");
    const marker = (minutesAgo) => ({ body: "Currently processing new changes in this PR.", at: at(minutesAgo) });
    const history = { commits: [real("c1", at(120)), real("c2", at(90))], reviews: [review("c1"), reply("c2")] };
    assert.equal(read("marker-fresh", { ...history, comments: [marker(5)] }, "--ask").out, "pending");
    const stale = read("marker-stale", { ...history, comments: [marker(60)] }, "--ask");
    assert.equal(stale.out, "none");
    assert.equal(stale.asks, 1);
    // A marker older than the newest real commit is about an earlier head.
    assert.equal(read("marker-before-commit", { commits: [real("c1", at(120)), real("c2", at(3))], reviews: [review("c1")], comments: [marker(10)] }).out, "none");
  });

  it("needs a review of the head itself when the page holds merges only and older commits lie beyond it", () => {
    // 150 commits, the last 100 all merges: a real commit before them is out of view, and an earlier review counts for
    // nothing (CodeRabbit on #605).
    const page = Array.from({ length: 100 }, (_, i) => merge(`m${i}`));
    assert.equal(read("deep-unreviewed", { commits: page, total: 150, reviews: [review("c-old")] }).out, "none");
    assert.equal(read("deep-head", { commits: page, total: 150, reviews: [review("m99")] }).out, "clean");
    // The whole history in view, merges only: some review is enough, as before.
    assert.equal(read("deep-whole", { commits: page, reviews: [review("m3")] }).out, "clean");
  });

  it("reads open threads only once the newest real commit is reviewed", () => {
    assert.equal(read("open", { open: 2, commits: [real("c1"), merge("m1")], reviews: [review("c1")] }).out, "open 2");
  });

  it("counts any review with a body when there is no commit list, and never a thread reply", () => {
    assert.equal(read("no-commits", {}).out, "clean");
    assert.equal(read("no-commits-reply", { reviews: [reply("h")] }).out, "none");
  });

  it("reads CodeRabbit's Review limit reached notice as none, never pending, and re-asks after its wait passes (item 376)", () => {
    const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60000).toISOString().replace(/\.\d+Z$/, "Z");
    const limitBody = (wait) => `<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->\n> [!WARNING]\n> ## Review limit reached\n> **Next included review available in ${wait}.**\nCurrently processing new changes in this PR.`;
    const commits = [real("c1", at(120)), real("c2", at(90))];
    // Fresh "Review limit reached" notice is never pending, even if it also contains processing text or follows a processing marker.
    const fresh = read("limit-not-pending", { commits, reviews: [review("c1")], comments: [{ body: "Currently processing new changes in this PR.", at: at(6) }, { body: limitBody("40 minutes"), at: at(5) }] });
    assert.equal(fresh.out, "none");

    // While the advertised wait (40 minutes) has not passed since the rate-limit notice, the ask marker holds and no second ask goes out.
    const waiting = read("limit-still-waiting", { commits, askedAt: at(10), reviews: [review("c1")], first: [{ body: limitBody("40 minutes"), at: at(90), updatedAt: at(9) }] }, "--ask");
    assert.equal(waiting.out, "none");
    assert.equal(waiting.asks, 0);

    // Once the advertised wait (40 minutes) has elapsed after the rate-limit notice, the marker clears and --ask asks again.
    const ready = read("limit-ready-again", { commits, askedAt: at(50), reviews: [review("c1")], first: [{ body: limitBody("40 minutes"), at: at(90), updatedAt: at(45) }] }, "--ask");
    assert.equal(ready.out, "none");
    assert.equal(ready.asks, 1);

    // An older rate-limit notice updated before the newest ask marker does not clear that newer marker.
    const olderNotice = read("limit-older-than-ask", { commits, askedAt: at(5), reviews: [review("c1")], first: [{ body: limitBody("40 minutes"), at: at(90), updatedAt: at(60) }] }, "--ask");
    assert.equal(olderNotice.out, "none");
    assert.equal(olderNotice.asks, 0);
  });

  it("creates a missing marker folder on --ask and refuses a symlink marker folder (item 376)", () => {
    const bin = standInGh(join(scratch, "cr-state", "missing-dir"));
    setReview(bin, 7, { commits: [real("c1"), real("c2")], reviews: [review("c1")] });
    const missing = join(bin, "nested", "markers");
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: missing, CR_MERGE_CHECK: "0" };
    const o = spawnSync("bash", [crState, "7", "--ask"], { env, encoding: "utf8" });
    assert.equal(o.status, 0, o.stderr);
    assert.equal(o.stdout.trim(), "none");
    assert.ok(existsSync(join(missing, "cr-asked-7-c2")), "marker created inside newly made folder");

    const sym = join(bin, "sym-markers");
    symlinkSync(missing, sym);
    const blocked = spawnSync("bash", [crState, "7", "--ask"], { env: { ...env, CR_ASKED_DIR: sym }, encoding: "utf8" });
    assert.equal(blocked.status, 1, blocked.stdout);
    assert.match(blocked.stderr, /symlink/);
  });
});

// A merge that settled a conflict in code brings lines no review has seen: #572's merge of alpha rewrote companion.ts on
// 6 Dec 2026 and read clean. cr-state.sh counts the newest such merge as a real commit, read from a real repository with
// git's --remerge-diff, and a merge it cannot read as settled.
describe("cr-state.sh: a merge that settled a conflict in code needs a review", () => {
  const crState = join(dirname(fileURLToPath(import.meta.url)), "cr-state.sh");
  const home = join(scratch, "cr-settled");
  const repo = join(home, "repo");
  const env = gitEnvOf(home);
  mkdirSync(repo, { recursive: true });
  const put = (files) => { for (const [f, text] of Object.entries(files)) writeFileSync(join(repo, f), text); };
  git(env, repo, "init", "-q");
  put({ "a.ts": "one\n", "b.ts": "one\n", "notes.md": "one\n" });
  git(env, repo, "add", "-A");
  git(env, repo, "commit", "-qm", "base");
  git(env, repo, "tag", "base");
  /** The item's commit and its merge of an "alpha" that changed `theirs`; `settle` is what a conflict is settled to. */
  const merged = (name, ours, theirs, settle) => {
    git(env, repo, "checkout", "-q", "-b", `${name}-alpha`, "base");
    put(theirs);
    git(env, repo, "commit", "-qam", "alpha");
    git(env, repo, "checkout", "-q", "-b", `${name}-item`, "base");
    put(ours);
    git(env, repo, "commit", "-qam", "item");
    const c1 = git(env, repo, "rev-parse", "HEAD");
    const m = spawnSync("git", ["merge", "-q", "--no-edit", `${name}-alpha`], { cwd: repo, env, encoding: "utf8" });
    if (settle) {
      assert.notEqual(m.status, 0, "the merge conflicts");
      put(settle);
      git(env, repo, "add", "-A");
      git(env, repo, "commit", "-q", "--no-edit");
    } else assert.equal(m.status, 0, m.stderr);
    return { c1, m: git(env, repo, "rev-parse", "HEAD") };
  };
  const clean = merged("clean", { "a.ts": "item\n" }, { "b.ts": "alpha\n" });
  const code = merged("code", { "a.ts": "item\n" }, { "a.ts": "alpha\n" }, { "a.ts": "both\n" });
  const docs = merged("docs", { "notes.md": "item\n" }, { "notes.md": "alpha\n" }, { "notes.md": "both\n" });
  const read = (name, { c1, m }, reviewedOids, ...args) => {
    const bin = standInGh(join(home, name));
    setReview(bin, 7, { commits: [{ oid: c1 }, { oid: m, merge: true }], reviews: reviewedOids.map((oid) => ({ oid, body: "## Actionable comments" })) });
    const o = spawnSync("bash", [crState, "7", ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_GIT_DIR: repo }, encoding: "utf8" });
    const asks = ghCalls(bin).filter((c) => c[0] === "pr" && c[1] === "comment").length;
    const kept = join(bin, `cr-merge-${m}`);
    return { out: o.stdout.trim(), err: o.stderr, asks, kept: existsSync(kept) ? readFileSync(kept, "utf8").trim() : null };
  };

  it("is clean when the merge after the review settled nothing, and keeps that verdict", () => {
    const r = read("clean", clean, [clean.c1]);
    assert.equal(r.out, "clean", r.err);
    assert.equal(r.kept, "clean");
  });

  it("is none when the merge after the review settled a conflict in code, asks once, and is clean once the merge is reviewed", () => {
    const r = read("code", code, [code.c1], "--ask");
    assert.equal(r.out, "none", r.err);
    assert.equal(r.asks, 1);
    assert.equal(r.kept, "settled");
    assert.equal(read("code-reviewed", code, [code.c1, code.m]).out, "clean");
  });

  it("treats an empty or half-written cached verdict as a miss and writes a whole one (CodeRabbit on #605)", () => {
    const bin = standInGh(join(home, "empty-verdict"));
    setReview(bin, 7, { commits: [{ oid: code.c1 }, { oid: code.m, merge: true }], reviews: [{ oid: code.c1, body: "## Actionable comments" }] });
    writeFileSync(join(bin, `cr-merge-${code.m}`), "");
    const run = () => spawnSync("bash", [crState, "7"], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_GIT_DIR: repo }, encoding: "utf8" });
    assert.equal(run().stdout.trim(), "none", "an empty verdict is not read as clean");
    assert.equal(readFileSync(join(bin, `cr-merge-${code.m}`), "utf8").trim(), "settled");
    writeFileSync(join(bin, `cr-merge-${code.m}`), "cle");
    assert.equal(run().stdout.trim(), "none", "a cut-off value is not read either");
    assert.deepEqual(readdirSync(bin).filter((f) => f.startsWith(".cr-merge-")), [], "no temporary file is left");
  });

  it("asks for a review of the head when the page holds only merges and a settled one in view is not the head (CodeRabbit on #605)", () => {
    const run = (name, reviewed) => {
      const bin = standInGh(join(home, name));
      // 150 commits, the page holds two merges: the settled code merge, then a clean one as the head.
      setReview(bin, 7, { commits: [{ oid: code.m, merge: true }, { oid: clean.m, merge: true }], total: 150, reviews: [{ oid: reviewed, body: "## Actionable comments" }] });
      return spawnSync("bash", [crState, "7"], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_GIT_DIR: repo }, encoding: "utf8" }).stdout.trim();
    };
    assert.equal(run("page-settled-only", code.m), "none", "a review of the settled merge does not cover the head");
    assert.equal(run("page-head", clean.m), "clean");
  });

  it("leaves out a conflict settled in docs alone", () => {
    assert.equal(read("docs", docs, [docs.c1]).out, "clean");
  });

  it("reads the main clone when run from a copy outside any checkout, as the lead runs it from /tmp/lead-cc/bin", () => {
    const outside = mkdtempSync(join(tmpdir(), "cr-state-copy-"));
    writeFileSync(join(outside, "cr-state.sh"), readFileSync(crState));
    const run = (name, { c1, m }) => {
      const bin = standInGh(join(home, name));
      setReview(bin, 7, { commits: [{ oid: c1 }, { oid: m, merge: true }], reviews: [{ oid: c1, body: "## Actionable comments" }] });
      return spawnSync("bash", [join(outside, "cr-state.sh"), "7"], { cwd: outside, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CR_ASKED_DIR: bin, CR_GIT_DIR: "", MERGE_MAIN_CLONE: repo }, encoding: "utf8" }).stdout.trim();
    };
    try {
      assert.equal(run("copy-code", code), "none");
      assert.equal(run("copy-clean", clean), "clean");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("counts a merge it cannot read as settled, and keeps no verdict for it", () => {
    const r = read("unknown", { c1: clean.c1, m: "f".repeat(40) }, [clean.c1]);
    assert.equal(r.out, "none", r.err);
    assert.equal(r.kept, null);
  });
});

describe("cr-sweep.sh's wait file (item 299e)", () => {
  const sweep = join(dirname(fileURLToPath(import.meta.url)), "cr-sweep.sh");

  it("takes an entry out under the queue lock, so an append made while the lock is held is kept", () => {
    const dir = mkdtempSync(join(scratch, "unwait-"));
    const wait = join(dir, "cr-wait.txt");
    writeFileSync(wait, "a:1:x:A\nb:2:y:B\n");
    // The queue holds its lock while it appends c, as to_cr_wait does; unwait must wait for it, then read the file with
    // c in it. Without the lock it rewrote the file from its earlier read and c was lost. A stand-in mkdir notes each try
    // at the lock, so the test goes on only once unwait has tried twice, that is, has found the lock held and is waiting,
    // and checks then that a is still there (CodeRabbit on #605: a sleep let an unwait that ignored the lock pass).
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "mkdir"), `#!/bin/bash\ncase "$1" in */merge-queue.lock) echo try >> "${dir}/tries" ;; esac\nexec /bin/mkdir "$@"\n`);
    chmodSync(join(bin, "mkdir"), 0o755);
    const script = `
      . "$0"
      /bin/mkdir "$MERGE_QUEUE_DIR/merge-queue.lock"
      unwait "a:1:x:A" &
      for _ in $(seq 1 200); do [ "$(wc -l < "$MERGE_QUEUE_DIR/tries" 2>/dev/null || echo 0)" -ge 2 ] && break; sleep 0.05; done
      [ "$(wc -l < "$MERGE_QUEUE_DIR/tries")" -ge 2 ] || exit 8
      grep -qx 'a:1:x:A' "$MERGE_QUEUE_DIR/cr-wait.txt" || exit 9
      printf 'c:3:z:C\\n' >> "$MERGE_QUEUE_DIR/cr-wait.txt"
      rmdir "$MERGE_QUEUE_DIR/merge-queue.lock"
      wait`;
    const out = spawnSync("bash", ["-c", script, sweep], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MERGE_QUEUE_DIR: dir, CR_SWEEP_SOURCED: "1", HOME: dir }, encoding: "utf8" });
    assert.equal(out.status, 0, `exit ${out.status} (8: unwait never waited on the lock; 9: it took a out while the lock was held) ${out.stderr}`);
    assert.equal(readFileSync(wait, "utf8"), "b:2:y:B\nc:3:z:C\n");
    assert.ok(!existsSync(join(dir, "merge-queue.lock")), "the lock is released");
  });
});

describe("cr-sweep.sh's lock on a stop (CodeRabbit on #605)", () => {
  const sweep = join(dirname(fileURLToPath(import.meta.url)), "cr-sweep.sh");
  const stopped = (name, body) => {
    const dir = mkdtempSync(join(scratch, name));
    writeFileSync(join(dir, "cr-wait.txt"), "");
    const out = spawnSync("bash", ["-c", `. "$0"; ${body}; kill -TERM $$; sleep 5`, sweep], { env: { ...process.env, MERGE_QUEUE_DIR: dir, CR_SWEEP_SOURCED: "1", HOME: dir }, encoding: "utf8" });
    return { dir, status: out.status };
  };

  it("releases a lock the sweep holds when it is stopped", () => {
    const { dir, status } = stopped("lock-stop-", 'mkdir "$lock"; held=1');
    assert.equal(status, 143);
    assert.ok(!existsSync(join(dir, "merge-queue.lock")), "the lock is released");
  });

  it("leaves a lock the queue holds alone", () => {
    const { dir } = stopped("lock-other-", 'mkdir "$lock"');
    assert.ok(existsSync(join(dir, "merge-queue.lock")), "the queue's lock stays");
  });

  // The races are made real with a stand-in rmdir or mkdir, first on PATH, that does its work and then stops the sweep
  // once, at the exact moment between the lock changing and `held` following it.
  const raced = (name, tool, body) => {
    const dir = mkdtempSync(join(scratch, name));
    writeFileSync(join(dir, "cr-wait.txt"), "");
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const other = tool === "rmdir" ? '&& /bin/mkdir "$1"' : "";
    writeFileSync(join(bin, tool), `#!/bin/bash\ncase "$1" in */merge-queue.lock) ;; *) exec /bin/${tool} "$@" ;; esac\n` +
      `/bin/${tool} "$@" || exit\nif [ ! -e "${dir}/raced" ]; then touch "${dir}/raced"; true ${other}; kill -TERM "$PPID"; fi\n`);
    chmodSync(join(bin, tool), 0o755);
    const out = spawnSync("bash", ["-c", `. "$0"; ${body}; echo carried-on`, sweep], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MERGE_QUEUE_DIR: dir, CR_SWEEP_SOURCED: "1", HOME: dir }, encoding: "utf8" });
    return { dir, status: out.status, out: out.stdout };
  };

  it("leaves a lock the queue took just after the sweep released its own, when the stop comes between", () => {
    // The stand-in rmdir removes the sweep's lock, the queue takes it at once, and then the stop arrives.
    const { dir, status, out } = raced("lock-race-release-", "rmdir", 'mkdir "$lock"; held=1; release_lock');
    assert.equal(status, 143);
    assert.ok(!out.includes("carried-on"), "the stop is handled");
    assert.ok(existsSync(join(dir, "merge-queue.lock")), "the queue's lock stays");
  });

  it("releases a lock it had just taken when the stop comes before it marked it held", () => {
    const { dir, status } = raced("lock-race-take-", "mkdir", 'unwait "x"');
    assert.equal(status, 143);
    assert.ok(!existsSync(join(dir, "merge-queue.lock")), "the lock is released");
  });
});

describe("cr-sweep.sh's unwait removes one copy (item 299e)", () => {
  it("removes only the first matching line, so a copy the queue moved back in meanwhile is kept", () => {
    const dir = mkdtempSync(join(scratch, "unwait-dup-"));
    const wait = join(dir, "cr-wait.txt");
    writeFileSync(wait, "a:1:x:A\nb:2:y:B\na:1:x:A\n");
    const sweep = join(dirname(fileURLToPath(import.meta.url)), "cr-sweep.sh");
    const out = spawnSync("bash", ["-c", '. "$0"; unwait "a:1:x:A"', sweep], { env: { ...process.env, MERGE_QUEUE_DIR: dir, CR_SWEEP_SOURCED: "1", HOME: dir }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(readFileSync(wait, "utf8"), "b:2:y:B\na:1:x:A\n");
  });
});

describe("q-add.sh's queue directory (item 299e)", () => {
  it("adds to the queue under MERGE_QUEUE_DIR and leaves the default queue alone", () => {
    const dir = mkdtempSync(join(scratch, "qadd-"));
    const qadd = join(dirname(fileURLToPath(import.meta.url)), "q-add.sh");
    const out = spawnSync("bash", [qadd, "w:1:x:T"], { env: { ...process.env, MERGE_QUEUE_DIR: dir }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(readFileSync(join(dir, "merge-queue.txt"), "utf8"), "w:1:x:T\n");
    assert.ok(!existsSync(join(dir, "merge-queue.lock")), "the lock is released");
  });

  // start-item.sh prints the worktree's full path, and the queue looks the name up under the worktrees folder, so a full
  // path held #1035 on 10 Dec 2026. The script cuts a path to its folder name.
  it("cuts a worktree's full path to its folder name", () => {
    const dir = mkdtempSync(join(scratch, "qadd-"));
    const qadd = join(dirname(fileURLToPath(import.meta.url)), "q-add.sh");
    const out = spawnSync("bash", [qadd, "/Users/x/.t3/worktrees/manut-ai/cc-itemx-y/:7:x:Title: with a colon"], {
      env: { ...process.env, MERGE_QUEUE_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(readFileSync(join(dir, "merge-queue.txt"), "utf8"), "cc-itemx-y:7:x:Title: with a colon\n");
  });

  // CodeRabbit on #1037: a title's trailing colon stays, and every trailing slash goes before the name is taken.
  it("keeps a title's trailing colon and takes the name past several trailing slashes", () => {
    const dir = mkdtempSync(join(scratch, "qadd-"));
    const qadd = join(dirname(fileURLToPath(import.meta.url)), "q-add.sh");
    const out = spawnSync("bash", [qadd, "/tmp/w//:7:x:Title:", "/:8:y:T"], { env: { ...process.env, MERGE_QUEUE_DIR: dir }, encoding: "utf8" });
    // the root path has no name, so the batch is refused
    assert.equal(out.status, 2);
    const ok = spawnSync("bash", [qadd, "/tmp/w//:7:x:Title:"], { env: { ...process.env, MERGE_QUEUE_DIR: dir }, encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readFileSync(join(dir, "merge-queue.txt"), "utf8"), "w:7:x:Title:\n");
  });

  it("refuses an entry with no pull request number, and adds none of the batch", () => {
    const dir = mkdtempSync(join(scratch, "qadd-"));
    const qadd = join(dirname(fileURLToPath(import.meta.url)), "q-add.sh");
    const out = spawnSync("bash", [qadd, "w:1:x:T", "w:abc:x:T"], { env: { ...process.env, MERGE_QUEUE_DIR: dir }, encoding: "utf8" });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /not a pull request number/);
    assert.ok(!existsSync(join(dir, "merge-queue.txt")), "nothing is written");
    assert.ok(!existsSync(join(dir, "merge-queue.lock")), "the lock was never taken");
  });

  // CodeRabbit on #1045: the queue reads one entry a line, and `read` checked only an argument's first line, so the second
  // line went into the queue as an entry of its own that no check had seen.
  it("refuses an entry with a line break or a carriage return, and adds none of the batch", () => {
    const dir = mkdtempSync(join(scratch, "qadd-"));
    const qadd = join(dirname(fileURLToPath(import.meta.url)), "q-add.sh");
    for (const bad of ["w:7:x:Title\nv:8:y:Second", "w:7:x:Title\r"]) {
      const out = spawnSync("bash", [qadd, "w:1:x:T", bad], { env: { ...process.env, MERGE_QUEUE_DIR: dir }, encoding: "utf8" });
      assert.equal(out.status, 2, JSON.stringify(bad));
      assert.match(out.stderr, /line break/);
      assert.ok(!existsSync(join(dir, "merge-queue.txt")), "nothing is written");
      assert.ok(!existsSync(join(dir, "merge-queue.lock")), "the lock was never taken");
    }
  });

  it("adds nothing when the lock stays taken", () => {
    const dir = mkdtempSync(join(scratch, "qadd-"));
    mkdirSync(join(dir, "merge-queue.lock"));
    const qadd = join(dirname(fileURLToPath(import.meta.url)), "q-add.sh");
    const bin = mkdtempSync(join(scratch, "qadd-bin-"));
    // A stand-in sleep, so the hundred tries take no time.
    writeFileSync(join(bin, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const out = spawnSync("bash", [qadd, "w:1:x:T"], {
      env: { ...process.env, MERGE_QUEUE_DIR: dir, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /could not take/);
    assert.ok(!existsSync(join(dir, "merge-queue.txt")), "nothing is written");
  });
});

// The sweep run whole on a queue folder of its own, with a stand-in gh and a stand-in for claude-run.sh: a clean entry
// reaches that folder's queue, and an entry with findings gets its brief, marker and helper there, nothing in
// /tmp/lead-cc (CodeRabbit on #605). A queue folder that is a link or open to others is refused before anything is written.
describe("cr-sweep.sh on a queue folder of its own (CodeRabbit on #605)", () => {
  const sweep = join(dirname(fileURLToPath(import.meta.url)), "cr-sweep.sh");
  const world = (name) => {
    const home = mkdtempSync(join(scratch, name));
    const q = join(home, "q");
    mkdirSync(q, { mode: 0o700 });
    const env = gitEnvOf(home);
    const wt = join(home, ".t3", "worktrees", "manut-ai", "wt-open");
    mkdirSync(wt, { recursive: true });
    git(env, wt, "init", "-q");
    writeFileSync(join(wt, "a.txt"), "a\n");
    git(env, wt, "add", ".");
    git(env, wt, "commit", "-qm", "a");
    const bin = standInGh(join(home, "bin"));
    setReview(bin, 51, { open: 0 });
    setReview(bin, 52, { open: 1 });
    const runner = join(home, "runner.sh");
    writeFileSync(runner, `#!/bin/bash\nprintf '%s\\n' "$@" > "${home}/runner-args.tmp" && mv "${home}/runner-args.tmp" "${home}/runner-args"\n`);
    writeFileSync(join(q, "cr-wait.txt"), "wt-clean:51:x:Clean\nwt-open:52:y:Open\n");
    const run = (path = "") => spawnSync("bash", [sweep, "1"], {
      env: { ...env, PATH: `${path}${bin}:${process.env.PATH}`, MERGE_QUEUE_DIR: q, CR_ASKED_DIR: q, CR_MERGE_CHECK: "0", CR_SWEEP_PAUSE: "0", CR_SWEEP_RUNNER: runner, CR_ACCOUNTS: join(home, "acct") },
      encoding: "utf8",
    });
    return { home, q, wt, run, head: git(env, wt, "rev-parse", "HEAD") };
  };
  /** Waits for the detached runner's file, up to five seconds: a signal, not a sleep for a guessed time. */
  const waitFor = (path) => {
    for (let i = 0; i < 100 && !existsSync(path); i++) spawnSync("sleep", ["0.05"]);
    return existsSync(path);
  };

  it("queues a clean entry in its own folder and starts one helper on an entry with findings, its state kept there too", () => {
    const w = world("sweep-run-");
    const out = w.run();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(readFileSync(join(w.q, "merge-queue.txt"), "utf8"), "wt-clean:51:x:Clean\n");
    assert.equal(readFileSync(join(w.q, "cr-wait.txt"), "utf8"), "wt-open:52:y:Open\n");
    assert.match(readFileSync(join(w.q, "merge-msgs", "51.txt"), "utf8"), /^Merge #51 \(item x\): Clean\n[\s\S]*Co-Authored-By: /);
    assert.ok(existsSync(join(w.q, `cr-fixed-52-${w.head}`)), "the marker is in the queue folder");
    assert.ok(!existsSync(`/tmp/lead-cc/cr-fixed-52-${w.head}`), "and not in /tmp/lead-cc");
    assert.ok(waitFor(join(w.home, "runner-args")), "the helper was started");
    const args = readFileSync(join(w.home, "runner-args"), "utf8").trim().split("\n");
    assert.deepEqual(args, [w.wt, join(w.q, "briefs", "cr-52.md"), `cr-52-${w.head.slice(0, 8)}`, join(w.home, "acct"), "sonnet"]);
    assert.match(readFileSync(join(w.q, "briefs", "cr-52.md"), "utf8"), /#52/);
    // A second round on the same head starts no second helper.
    rmSync(join(w.home, "runner-args"));
    const second = w.run();
    assert.equal(second.status, 0);
    assert.ok(!existsSync(join(w.home, "runner-args")));
    // The sweep logs each launch before it returns, so the count is settled when the second sweep ends, where the runner's
    // own file could still be on its way (CodeRabbit on #605).
    const launches = (out.stdout + second.stdout).split("\n").filter((l) => /#52 .*helper started/.test(l));
    assert.equal(launches.length, 1, "one launch in two sweeps");
  });

  it("says queued only when q-add.sh took the entry, and leaves a refused one waiting (CodeRabbit on #1062)", () => {
    const w = world("sweep-refused-");
    // A carriage return in the title: q-add.sh refuses the entry, as the queue reads one entry a line.
    writeFileSync(join(w.q, "cr-wait.txt"), "wt-clean:51:x:Clean\r\n");
    const out = w.run();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const queued = join(w.q, "merge-queue.txt");
    assert.equal(existsSync(queued) ? readFileSync(queued, "utf8") : "", "", "nothing reached the queue");
    assert.equal(readFileSync(join(w.q, "cr-wait.txt"), "utf8"), "wt-clean:51:x:Clean\r\n", "the entry still waits");
    assert.doesNotMatch(out.stdout, /CodeRabbit clean, queued/);
    assert.match(out.stdout, /#51 \(x\): CodeRabbit clean, but q-add\.sh refused the entry \(exit 2\): left in cr-wait\.txt/);
  });

  it("leaves the head to be tried again when its brief could not be written, and marks it only once it was (CodeRabbit on #605)", () => {
    const w = world("sweep-retry-");
    // A stand-in mv that fails while its flag exists makes write_into fail, as a full disk would.
    const shim = join(w.home, "shim");
    mkdirSync(shim);
    writeFileSync(join(shim, "mv"), `#!/bin/bash\n[ -f "${w.home}/mv.fail" ] && exit 1\nexec /bin/mv "$@"\n`);
    chmodSync(join(shim, "mv"), 0o755);
    writeFileSync(join(w.home, "mv.fail"), "");
    assert.equal(w.run(`${shim}:`).status, 0);
    assert.ok(!existsSync(join(w.q, `cr-fixed-52-${w.head}`)), "no marker for a head that was never started");
    assert.ok(!existsSync(join(w.home, "runner-args")), "and no helper");
    rmSync(join(w.home, "mv.fail"));
    assert.equal(w.run(`${shim}:`).status, 0);
    assert.ok(existsSync(join(w.q, `cr-fixed-52-${w.head}`)));
    assert.ok(waitFor(join(w.home, "runner-args")), "the next round started the helper");
  });

  it("refuses a queue folder named with a trailing slash that is a link, leaving the target's mode alone (CodeRabbit on #605)", () => {
    const w = world("sweep-slash-");
    const target = mkdtempSync(join(scratch, "shared-"));
    chmodSync(target, 0o755);
    const linked = join(w.home, "q-link");
    symlinkSync(target, linked);
    const out = spawnSync("bash", [sweep, "1"], { env: { ...process.env, MERGE_QUEUE_DIR: `${linked}//`, HOME: w.home, CR_SWEEP_PAUSE: "0" }, encoding: "utf8" });
    assert.equal(out.status, 1, out.stdout + out.stderr);
    assert.match(out.stderr, /is a link: not starting/);
    assert.equal(statSync(target).mode & 0o777, 0o755, "the folder it points at is left as it was");
  });

  it("replaces a link planted at a brief's name instead of writing through it", () => {
    const w = world("sweep-link-");
    const elsewhere = join(w.home, "elsewhere.md");
    writeFileSync(elsewhere, "keep\n");
    mkdirSync(join(w.q, "briefs"), { mode: 0o700 });
    symlinkSync(elsewhere, join(w.q, "briefs", "cr-52.md"));
    assert.equal(w.run().status, 0);
    assert.equal(readFileSync(elsewhere, "utf8"), "keep\n");
    assert.ok(!lstatSync(join(w.q, "briefs", "cr-52.md")).isSymbolicLink());
  });

  it("refuses to start on a briefs folder that is a link, writing nothing", () => {
    const w = world("sweep-linkdir-");
    const other = mkdtempSync(join(scratch, "other-"));
    symlinkSync(other, join(w.q, "briefs"));
    chmodSync(other, 0o755);
    const out = w.run();
    assert.equal(out.status, 1);
    assert.match(out.stderr, /briefs is a link: not starting/);
    assert.deepEqual(readdirSync(other), []);
    assert.equal(statSync(other).mode & 0o777, 0o755, "the folder it points at is left as it was");
    assert.ok(!existsSync(join(w.q, "merge-queue.txt")));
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

describe("the merge train in the queue's pass (item mtrain)", () => {
  /** Items 1 and 2 green on their own heads, and a gh in front of the stand-in that answers a run started on a train/
   *  branch with a green finished run of its commit, as CI would. */
  const twoGreen = (name) => {
    const l = lane(name);
    const heads = [1, 2].map((k) => l.item(k));
    l.queue(1, 2);
    l.runs(heads.map((sha, i) => ghRun({ id: 70 + i, branch: `feat/${i + 1}`, sha })));
    const wrap = join(l.home, "wrap");
    mkdirSync(wrap, { recursive: true });
    writeFileSync(join(wrap, "gh"), `#!/bin/bash
if [ "$1 $2" = "workflow run" ]; then
  ref=""; prev=""; for a in "$@"; do [ "$prev" = --ref ] && ref=$a; prev=$a; done
  case "$ref" in train/*)
    sha=$(git --git-dir "${join(l.home, "origin.git")}" rev-parse "refs/heads/$ref")
    jq --arg b "$ref" --arg s "$sha" '[{databaseId: 9001, attempt: 1, event: "workflow_dispatch", status: "completed", conclusion: "success", headBranch: $b, headSha: $s}] + .' \\
      "${l.bin}/runs.json" > "${l.bin}/runs.tmp" && mv "${l.bin}/runs.tmp" "${l.bin}/runs.json" ;;
  esac
fi
exec "${l.bin}/gh" "$@"
`);
    chmodSync(join(wrap, "gh"), 0o755);
    return { l, heads, extra: { TRAIN: "3", TRAIN_POLL: "0", TRAIN_DISPATCH_WAIT: "0", PATH: `${wrap}:${l.bin}:${process.env.PATH}` } };
  };

  it("merges the front entries by one train run when TRAIN is above 1", () => {
    const { l, heads, extra } = twoGreen("train-pass");
    const before = l.remote("alpha");
    const p = l.pass(extra);
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /train train\/[0-9a-f]{8}-2: #41 #42 on alpha/);
    assert.deepEqual(l.dispatchedRefs(), [`train/${before.slice(0, 8)}-2`]);
    assert.equal(l.remote("alpha^2"), heads[1]);
    assert.equal(l.remote("alpha~1^2"), heads[0]);
    assert.equal(l.file("merge-queue.txt"), "");
  });

  it("goes on one entry at a time, as before, when no train could start", () => {
    const { l, extra } = twoGreen("train-refused");
    writeFileSync(join(l.bin, "dispatch.fail"), "");
    const p = l.pass(extra);
    assert.equal(p.rc, 0, p.err);
    assert.match(p.log, /train\/[0-9a-f]{8}-2: GitHub would not start a run/);
    // the front, green on a head that holds alpha, goes to the queue's own path (finish-item.sh) in the same pass
    assert.match(p.log, /merging #41 \(299z\): green on the current alpha/);
    assert.doesNotMatch(git(gitEnvOf(l.home), l.home, "--git-dir", join(l.home, "origin.git"), "for-each-ref", "--format=%(refname)"), /refs\/heads\/train\//, "the train branch is deleted");
  });
});

// github-backlog.py's own tests are Python's unittest, which nothing else ran, so the 10 Dec 2026 run that took --help
// for a live sync went unseen. They run here, with the rest of the lead's scripts.
describe("github-backlog.py's unit tests", () => {
  it("pass", () => {
    const test = join(dirname(fileURLToPath(import.meta.url)), "github_backlog_test.py");
    const out = spawnSync("python3", [test], { encoding: "utf8" });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stderr, /^OK$/m);
  });
});

describe("the queue's own merge message says what checked it (CodeRabbit on #1063)", () => {
  /** The message msg_for writes for an entry with none of the lead's, with CR_GATE as given (unset when undefined). */
  const message = (gate) => {
    const dir = mkdtempSync(join(scratch, "msg-"));
    mkdirSync(join(dir, "q", "merge-msgs"), { recursive: true });
    const env = { ...process.env, MERGE_QUEUE_DIR: join(dir, "q"), MERGE_QUEUE_SOURCED: "1", HOME: dir };
    delete env.CR_GATE;
    if (gate !== undefined) env.CR_GATE = gate;
    const out = spawnSync("bash", ["-c", '. "$0"; cat "$(msg_for 51 x Clean disjoint)"', queue], { env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };

  it("with CR_GATE=off, says CodeRabbit's review was not waited for, and never that its findings were answered", () => {
    const m = message("off");
    assert.match(m, /^Merge #51 \(item x\): Clean\n\n/);
    assert.match(m, /CodeRabbit's review not waited for \(CR_GATE=off\), its findings fixed in\nfollow-up pull requests\.\n\nCo-Authored-By: /);
    assert.doesNotMatch(m, /answered/);
  });

  it("with the gate on, says the findings were answered, as the queue then merges only on CodeRabbit's clean", () => {
    const m = message(undefined);
    assert.match(m, /the merged tree type-checked, the review findings\nanswered on the pull request\.\n\nCo-Authored-By: /);
    assert.doesNotMatch(m, /not waited for/);
  });
});
