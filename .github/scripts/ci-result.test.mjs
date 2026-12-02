// Tests for ci.yml's `result` job (item 194), run by `node --test` (the root `pnpm test` does, and CI's script-test step).
// It is the one check the "Protect main" ruleset requires, so a pull request into main merges, by hand or by GitHub's
// auto-merge, only once it is green. It must therefore wait for every other job, run even when the run is cancelled,
// and pass only when each job passed or was skipped. This reads the job out of ci.yml and runs its own script against
// stand-in results.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ci = readFileSync(join(here, "..", "workflows", "ci.yml"), "utf8");
const jobsText = ci.slice(ci.indexOf("\njobs:\n") + "\njobs:\n".length);

/** Every job's id under `jobs:`, in the file's order. */
const jobIds = [...jobsText.matchAll(/^ {2}([a-z][a-z0-9-]*):\n/gm)].map((m) => m[1]);
const others = jobIds.filter((id) => id !== "result");

/** The `result` job's text, up to the next job or the end of the file. */
function resultJob() {
  const start = jobsText.search(/^ {2}result:\n/m);
  assert.notEqual(start, -1, "ci.yml has a result job");
  const next = jobsText.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? jobsText.slice(start) : jobsText.slice(start, start + 1 + next);
}

/** The script the job's step gives to `node -e`, between its quotes. */
function script() {
  const m = resultJob().match(/node -e '\n([\s\S]*?)\n\s*'\n/);
  assert.ok(m, "the result job's step runs a node -e script");
  return m[1];
}

/** Runs the job's script with `needs` as GitHub gives it (each job's result), and says how it ended. */
function run(needs) {
  return spawnSync(process.execPath, ["-e", script()], { env: { ...process.env, RESULTS: JSON.stringify(needs) }, encoding: "utf8" });
}
const each = (result) => Object.fromEntries(others.map((id) => [id, { result, outputs: {} }]));

describe("ci.yml's result job, the check main requires (item 194)", () => {
  it("is named CI result, runs always, comes last and waits for every other job", () => {
    const job = resultJob();
    assert.match(job, /^ {4}name: CI result$/m);
    // always(), not !cancelled(): a cancelled run must fail this check, since a ruleset reads a skipped check as passed
    assert.match(job, /^ {4}if: \$\{\{ always\(\) \}\}$/m);
    const needs = job.match(/^ {4}needs: \[(.*)\]$/m);
    assert.ok(needs, "the result job says what it needs");
    assert.deepEqual(needs[1].split(",").map((s) => s.trim()).sort(), [...others].sort());
    assert.equal(jobIds.at(-1), "result");
    assert.ok(others.length >= 10, `ci.yml's jobs were read (${others.join(", ")})`);
  });

  it("passes when every job passed or was skipped, a skipped matrix job among them", () => {
    assert.equal(run(each("success")).status, 0);
    assert.equal(run({ ...each("success"), rust: { result: "skipped", outputs: {} }, e2e: { result: "skipped", outputs: {} } }).status, 0);
    assert.equal(run({ ...each("skipped"), changes: { result: "success", outputs: {} } }).status, 0);
  });

  it("fails when any job failed or was cancelled, and names it", () => {
    for (const result of ["failure", "cancelled"]) {
      const out = run({ ...each("success"), "e2e-summary": { result, outputs: {} } });
      assert.equal(out.status, 1, result);
      assert.match(out.stdout, new RegExp(`::error::e2e-summary ${result}`));
    }
    const two = run({ ...each("success"), changes: { result: "failure", outputs: {} }, rust: { result: "cancelled", outputs: {} } });
    assert.equal(two.status, 1);
    assert.match(two.stdout, /::error::changes failure, rust cancelled/);
  });
});
