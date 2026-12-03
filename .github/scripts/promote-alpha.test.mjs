// Tests for promote-alpha.yml (item 200), run by `node --test` (the root `pnpm test` does, and CI's script-test step).
// The workflow promotes alpha into main whenever CI passes on alpha, so what it must never do matters most. It must not:
// - promote a commit alpha has moved on from;
// - turn on auto-merge while main's ruleset does not require "CI result" (auto-merge would merge at once, untested);
// - turn it on under a strict rule that would hold every later release;
// - act without its token.
// This reads the workflow's own script out of the file and runs it with a stand-in `gh` that answers from the scenario
// and records every call.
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

// A stand-in for gh: it logs each call and answers from the scenario's environment (what the real one prints after --jq).
const gh = join(scratch, "gh");
writeFileSync(gh, `#!/bin/bash
echo "$*" >> "$GH_LOG"
case "$1 $2" in
  "api repos/o/r/git/ref/heads/alpha") echo "$ALPHA_NOW" ;;
  "api repos/o/r/compare/main...$GREEN") echo "$AHEAD" ;;
  "api --paginate") printf "%s" "$RULE_LINES" ;;
  "api repos/o/r/pulls?state=open&base=main&head=o:alpha") echo "$OPEN_PR" ;;
  "api -X") echo "$NEW_PR" ;;
  "pr merge") ;;
  *) echo "unexpected gh $*" >&2; exit 9 ;;
esac
`);
chmodSync(gh, 0o755);

const GREEN = "a".repeat(40);
const ciResult = (strict = false) => ({ strict_required_status_checks_policy: strict, required_status_checks: [{ context: "CI result", integration_id: 15368 }] });
/** What gh prints for the rules after --jq: one rule's parameters a line, from every page. */
const lines = (rules) => rules.map((rule) => JSON.stringify(rule)).join("\n");
const RULES = lines([ciResult()]);
/** Runs the script as the step would (bash -e) in one scenario, and returns its exit, output and the gh calls made. */
function promote({ token = "t", alphaNow = GREEN, ahead = "3", rules = RULES, openPr = "", newPr = "8" } = {}) {
  const log = join(scratch, `log-${Math.random().toString(36).slice(2)}`);
  writeFileSync(log, "");
  const out = spawnSync("bash", ["-e", "-c", script()], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${scratch}:${process.env.PATH}`, GH_LOG: log, GH_TOKEN: token, REPO: "o/r", GREEN,
      ALPHA_NOW: alphaNow, AHEAD: ahead, RULE_LINES: rules, OPEN_PR: openPr, NEW_PR: newPr },
  });
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { status: out.status, stdout: out.stdout, calls };
}
const did = (calls, start) => calls.some((call) => call.startsWith(start));

describe("promote-alpha.yml (item 200)", () => {
  it("runs on a green push run of CI on alpha only, one at a time, with its token from the main-only environment", () => {
    assert.match(workflow, /\non:\n {2}workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[alpha\]\n/);
    assert.match(workflow, /\n {4}if: github\.event\.workflow_run\.conclusion == 'success' && github\.event\.workflow_run\.event == 'push'\n/);
    assert.match(workflow, /\nconcurrency:\n {2}group: promote-alpha\n {2}cancel-in-progress: false\n/);
    assert.match(workflow, /\npermissions:\n {2}contents: read\n/);
    assert.match(workflow, /\n {4}environment: promote\n/);
    assert.match(workflow, /\n {10}GH_TOKEN: \$\{\{ secrets\.PROMOTE_TOKEN \}\}\n/);
    // the green run's commit comes in through env, never pasted into the script; and no run is started by hand, whose
    // checks a ruleset would not count (CodeRabbit's finding on #194)
    assert.match(workflow, /\n {10}GREEN: \$\{\{ github\.event\.workflow_run\.head_sha \}\}\n/);
    assert.doesNotMatch(script(), /\$\{\{/);
    assert.doesNotMatch(script(), /workflow run/);
  });

  it("opens the release pull request and turns on auto-merge with a merge commit; the pull request's own run checks it", () => {
    const { status, calls } = promote();
    assert.equal(status, 0);
    assert.ok(did(calls, "api -X POST repos/o/r/pulls -f title=Release: alpha into main -f head=alpha -f base=main"), calls.join("\n"));
    // the rules are read from every page, a hundred to a page
    assert.ok(did(calls, "api --paginate repos/o/r/rules/branches/main?per_page=100 --jq"), calls.join("\n"));
    assert.ok(calls.includes("pr merge 8 --repo o/r --auto --merge"), calls.join("\n"));
    assert.ok(!calls.some((call) => /--squash|--rebase/.test(call)), "never a squash or a rebase");
  });

  it("only turns on auto-merge when the release pull request is open already", () => {
    const { status, calls } = promote({ openPr: "7 false" });
    assert.equal(status, 0);
    assert.ok(!did(calls, "api -X POST"), "no second pull request");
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

  it("refuses, and promotes nothing, without its token, without main's CI result rule, or under a strict one", () => {
    const untouched = (calls) => !did(calls, "api -X POST") && !did(calls, "pr merge");
    const tokenless = promote({ token: "" });
    assert.notEqual(tokenless.status, 0);
    assert.match(tokenless.stdout, /::error::PROMOTE_TOKEN is not set .*Contents, Pull requests and Workflows read and write/);
    assert.deepEqual(tokenless.calls, []);
    const ruleless = promote({ rules: "" });
    assert.notEqual(ruleless.status, 0);
    assert.match(ruleless.stdout, /::error::main's ruleset does not require "CI result"/);
    assert.ok(untouched(ruleless.calls), ruleless.calls.join("\n"));
    // any strict rule on main, for CI result or another check, in any ruleset, holds every later release (CodeRabbit on #194)
    const lint = { strict_required_status_checks_policy: true, required_status_checks: [{ context: "lint" }] };
    // lines from every page of the answer, so a strict rule on a later page counts (CodeRabbit on #194)
    for (const rules of [[ciResult(true)], [ciResult(), lint], [ciResult(), ciResult(true)]]) {
      const strict = promote({ rules: lines(rules) });
      assert.notEqual(strict.status, 0, JSON.stringify(rules));
      assert.match(strict.stdout, /::error::a rule on main wants the branch up to date/);
      assert.ok(untouched(strict.calls), strict.calls.join("\n"));
    }
  });

  it("leaves a release pull request turned back into a draft alone: that is how a person holds a release", () => {
    const { status, stdout, calls } = promote({ openPr: "7 true" });
    assert.equal(status, 0);
    assert.match(stdout, /Release pull request #7 is a draft, so it is held/);
    assert.ok(!did(calls, "pr merge") && !did(calls, "api -X POST"), calls.join("\n"));
  });
});
