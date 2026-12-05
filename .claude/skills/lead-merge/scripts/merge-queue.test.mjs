// Tests for the merge queue's CI step (pipeline-q.sh's entry_ci, item 299b), run by `node --test` through
// .github/scripts/lead-merge.test.mjs, which imports this file so the root `pnpm test` and CI's Desktop tests job run it
// with no change to their lists. Since item 299b a helper's push starts no CI run, so the queue starts the runs it merges
// on, and the rules that keep that cheap are pinned: a run for the front entry only, once per head; a cancelled run
// answered with a fresh one, never with the one re-run a red run gets. The script is sourced with a stand-in gh first on
// PATH and its files in a test folder; nothing reaches GitHub.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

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

  it("never starts a run for an entry behind the front, and does not wait on it", () => {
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
