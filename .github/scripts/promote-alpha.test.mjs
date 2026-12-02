// Tests for promote-alpha.yml (item 200), run by `node --test` (the root `pnpm test` does, and CI's script-test step).
// The workflow promotes alpha into main whenever CI passes on alpha, so what it must never do matters most: promote a
// commit alpha has moved on from, or turn on auto-merge while main's ruleset does not require "CI result" (auto-merge would
// then merge at once, untested). This reads the workflow's own script out of the file and runs it with a stand-in `gh`
// that answers from the scenario and records every call.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const workflow = readFileSync(join(here, "..", "workflows", "promote-alpha.yml"), "utf8");
const scratch = mkdtempSync(join(tmpdir(), "promote-alpha-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The step's script: the lines of its `run: |` block, without their indent. */
function script() {
  const m = workflow.match(/\n {8}run: \|\n((?: {10}.*\n|\n)+)/);
  assert.ok(m, "the workflow's step has a run block");
  return m[1].split("\n").map((line) => line.slice(10)).join("\n");
}

// A stand-in for gh: it logs each call and answers from the scenario's environment.
const gh = join(scratch, "gh");
writeFileSync(gh, `#!/bin/bash
echo "$*" >> "$GH_LOG"
case "$1 $2" in
  "api repos/o/r/git/ref/heads/alpha") echo "$ALPHA_NOW" ;;
  "api repos/o/r/compare/main...$GREEN") echo "$AHEAD" ;;
  "api repos/o/r/rules/branches/main") echo "$REQUIRED" ;;
  "api repos/o/r/pulls?state=open&base=main&head=o:alpha") echo "$OPEN_PR" ;;
  "api -X") echo "$NEW_PR" ;;
  "workflow run"|"pr merge") ;;
  *) echo "unexpected gh $*" >&2; exit 9 ;;
esac
`);
chmodSync(gh, 0o755);

const GREEN = "a".repeat(40);
/** Runs the script as the step would (bash -e) in one scenario, and returns its exit, output and the gh calls made. */
function promote({ alphaNow = GREEN, ahead = "3", required = "true", openPr = "", newPr = "8" } = {}) {
  const log = join(scratch, `log-${Math.random().toString(36).slice(2)}`);
  writeFileSync(log, "");
  const out = spawnSync("bash", ["-e", "-c", script()], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${scratch}:${process.env.PATH}`, GH_LOG: log, GH_TOKEN: "t", REPO: "o/r", GREEN,
      ALPHA_NOW: alphaNow, AHEAD: ahead, REQUIRED: required, OPEN_PR: openPr, NEW_PR: newPr },
  });
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { status: out.status, stdout: out.stdout, stderr: out.stderr, calls };
}
const did = (calls, start) => calls.some((call) => call.startsWith(start));

describe("promote-alpha.yml (item 200)", () => {
  it("runs on a green push run of CI on alpha only, one at a time, from main", () => {
    assert.match(workflow, /\non:\n {2}workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[alpha\]\n/);
    assert.match(workflow, /\n {4}if: github\.event\.workflow_run\.conclusion == 'success' && github\.event\.workflow_run\.event == 'push'\n/);
    assert.match(workflow, /\nconcurrency:\n {2}group: promote-alpha\n {2}cancel-in-progress: false\n/);
    assert.match(workflow, /\npermissions:\n {2}contents: read\n/);
    // the green run's commit comes in through env, never pasted into the script
    assert.match(workflow, /\n {10}GREEN: \$\{\{ github\.event\.workflow_run\.head_sha \}\}\n/);
    assert.doesNotMatch(script(), /\$\{\{/);
  });

  it("opens the release pull request, starts CI on alpha for it and turns on auto-merge with a merge commit", () => {
    const { status, calls } = promote();
    assert.equal(status, 0);
    assert.ok(did(calls, "api -X POST repos/o/r/pulls -f title=Release: alpha into main -f head=alpha -f base=main"), calls.join("\n"));
    assert.ok(calls.includes("workflow run ci.yml --repo o/r --ref alpha"), calls.join("\n"));
    assert.ok(calls.includes("pr merge 8 --repo o/r --auto --merge"), calls.join("\n"));
    assert.ok(!calls.some((call) => /--squash|--rebase/.test(call)), "never a squash or a rebase");
  });

  it("only turns on auto-merge when the release pull request is open already: its runs come from the pushes", () => {
    const { status, calls } = promote({ openPr: "7" });
    assert.equal(status, 0);
    assert.ok(!did(calls, "api -X POST"), "no second pull request");
    assert.ok(!did(calls, "workflow run"), "no extra run");
    assert.ok(calls.includes("pr merge 7 --repo o/r --auto --merge"), calls.join("\n"));
  });

  it("promotes nothing when alpha moved on from the green commit, or main holds it already", () => {
    const moved = promote({ alphaNow: "b".repeat(40) });
    assert.equal(moved.status, 0);
    assert.deepEqual(moved.calls, ["api repos/o/r/git/ref/heads/alpha --jq .object.sha"]);
    assert.match(moved.stdout, /alpha moved on/);
    const held = promote({ ahead: "0" });
    assert.equal(held.status, 0);
    assert.ok(!did(held.calls, "api -X POST") && !did(held.calls, "pr merge"), held.calls.join("\n"));
    assert.match(held.stdout, /main already holds alpha/);
  });

  it("refuses, and promotes nothing, when main's ruleset does not require CI result", () => {
    const { status, stdout, calls } = promote({ required: "false" });
    assert.notEqual(status, 0);
    assert.match(stdout, /::error::main's ruleset does not require "CI result"/);
    assert.ok(!did(calls, "api -X POST") && !did(calls, "workflow run") && !did(calls, "pr merge"), calls.join("\n"));
  });
});
