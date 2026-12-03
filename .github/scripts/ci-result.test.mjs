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

/** A job's key at the `jobs:` map's indent, as YAML and GitHub read one: a letter or _ first, then letters, digits, - or
 *  _, plain or quoted, with nothing after its colon but spaces or a comment. A narrower pattern (lower case and hyphens
 *  only) let a job written `lint_docs:`, `Lint:`, `lint: # x` or `lint: ` go unseen (the lead's review of #145). */
const JOB_KEY = /^ {2}(["']?)([A-Za-z_][A-Za-z0-9_-]*)\1:[ \t]*(?:#.*)?$/gm;

/** The `jobs:` map's text: from its line to the next key at the top level, or the end. */
function jobsSection(text) {
  const at = text.indexOf("\njobs:\n");
  assert.notEqual(at, -1, "the workflow has a jobs map");
  const body = text.slice(at + "\njobs:\n".length);
  const end = body.search(/^[^\s#]/m);
  return end === -1 ? body : body.slice(0, end);
}

/** Every job's id in a workflow's text, in the file's order. */
const jobIdsOf = (text) => [...jobsSection(text).matchAll(JOB_KEY)].map((m) => m[2]);

const jobsText = jobsSection(ci);
const jobIds = jobIdsOf(ci);
const others = jobIds.filter((id) => id !== "result");

/** The `result` job's text, up to the next job or the end of the jobs map. */
function resultJob() {
  const starts = [...jobsText.matchAll(JOB_KEY)].map((m) => ({ id: m[2], at: m.index }));
  const i = starts.findIndex((each) => each.id === "result");
  assert.notEqual(i, -1, "ci.yml has a result job");
  return jobsText.slice(starts[i].at, starts[i + 1]?.at ?? jobsText.length);
}

/** The script the job's step gives to `node -e`, between its quotes. */
function script() {
  const m = resultJob().match(/node -e '\n([\s\S]*?)\n\s*'\n/);
  assert.ok(m, "the result job's step runs a node -e script");
  return m[1];
}

/** Runs the job's script with `needs` as GitHub gives it (each job's result), as a run into main or any other, and says how
 *  it ended. */
function run(needs, intoMain = false) {
  return spawnSync(process.execPath, ["-e", script()], { env: { ...process.env, RESULTS: JSON.stringify(needs), EVERY_JOB: String(intoMain) }, encoding: "utf8" });
}
const each = (result) => Object.fromEntries(others.map((id) => [id, { result, outputs: {} }]));

describe("ci.yml's result job, the check main requires (item 194)", () => {
  it("is named CI result only on a pull request into main, runs always, comes last and waits for every other job", () => {
    const job = resultJob();
    // "CI result", the check main requires, only on a pull request's run into main; any other run's is another name
    assert.match(job, /^ {4}name: \$\{\{ github\.event_name == 'pull_request' && github\.base_ref == 'main' && 'CI result' \|\| 'CI result \(not main\)' \}\}$/m);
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

  it("into main, where every job runs, fails on a skipped job too, as on a cancel that skipped the Playwright summary", () => {
    // the run named "CI result" (a pull request into main) is the run that sets EVERY_JOB
    assert.match(resultJob(), /^ {10}EVERY_JOB: \$\{\{ github\.event_name == 'pull_request' && github\.base_ref == 'main' \}\}$/m);
    assert.equal(run(each("success"), true).status, 0);
    const skipped = run({ ...each("success"), "e2e-summary": { result: "skipped", outputs: {} } }, true);
    assert.equal(skipped.status, 1);
    assert.match(skipped.stdout, /::error::e2e-summary skipped/);
    // elsewhere a skipped job could not see the change, and passes
    assert.equal(run({ ...each("success"), "e2e-summary": { result: "skipped", outputs: {} } }, false).status, 0);
  });

  it("sees a job however its key is written, so a job left out of needs cannot hide", () => {
    const job = "\n    runs-on: ubuntu-latest\n    steps:\n      - run: exit 1\n";
    for (const [line, id] of [["  lint_docs:", "lint_docs"], ["  Lint:", "Lint"], ["  lint: # x", "lint"], ["  lint: ", "lint"], ['  "lint":', "lint"], ["  'lint':", "lint"]]) {
      const ids = jobIdsOf(`${ci.trimEnd()}\n\n${line}${job}`);
      assert.ok(ids.includes(id), JSON.stringify(line));
      // the result job's needs do not name it, so the needs check above would fail on such a file
      assert.notDeepEqual(ids.filter((each) => each !== "result").sort(), [...others].sort(), JSON.stringify(line));
    }
    // a key deeper in a job, a key with a value on its line, and the next top-level key are not jobs
    assert.deepEqual(jobIdsOf("on: push\njobs:\n  a:\n    name: x\n    steps:\n      - run: y\n  b: # c\n  c: d\nenv:\n  e:\n"), ["a", "b"]);
  });
});

// The lint job (item 208, the owner, 2 Dec 2026: "please maximize Bun, oxlint, orbstack for our project"). The test above
// holds the result job's `needs` to every job in the file, so a lint job left out of it fails there; these hold the
// other way round, so the gate cannot be dropped together with its entry in `needs` without a test saying so, and
// cannot be kept in name while it can no longer fail.
describe("ci.yml's lint job, which the result job waits for (item 208)", () => {
  /** A job's text: from its key to the next job's, or the end of the jobs map. */
  function jobText(id) {
    const starts = [...jobsText.matchAll(JOB_KEY)].map((m) => ({ id: m[2], at: m.index }));
    const i = starts.findIndex((each) => each.id === id);
    assert.notEqual(i, -1, `ci.yml has a ${id} job`);
    return jobsText.slice(starts[i].at, starts[i + 1]?.at ?? jobsText.length);
  }

  it("is waited for by the result job, so a lint that failed fails CI result and is named", () => {
    const needs = resultJob().match(/^ {4}needs: \[(.*)\]$/m);
    assert.ok(needs?.[1].split(",").map((s) => s.trim()).includes("lint"), "the result job needs lint");
    for (const result of ["failure", "cancelled"]) {
      const out = run({ ...each("success"), lint: { result, outputs: {} } });
      assert.equal(out.status, 1, result);
      assert.match(out.stdout, new RegExp(`::error::lint ${result}`));
    }
    // a lint skipped because no file it reads changed is a pass, as for every other job (changed-areas.mjs), but not into
    // main, where every job runs
    assert.equal(run({ ...each("success"), lint: { result: "skipped", outputs: {} } }).status, 0);
    assert.equal(run({ ...each("success"), lint: { result: "skipped", outputs: {} } }, true).status, 1);
  });

  it("installs the workspace, then runs the repository's own `pnpm lint`, and nothing lets the job pass when that fails", () => {
    const job = jobText("lint");
    // type-aware rules read the installed packages' types, so the install comes first, as in every other job
    const setup = /^ {6}- uses: \.\/\.github\/actions\/setup-workspace$/m.exec(job);
    const lint = /^ {6}- run: pnpm lint( .*)?$/m.exec(job);
    assert.ok(setup, "the job sets the workspace up");
    assert.ok(lint, "the job runs pnpm lint");
    assert.ok(setup.index < lint.index, "the install comes before the lint");
    // a gate that cannot fail is no gate: no step swallows an exit code, and no flag turns diagnostics off
    assert.doesNotMatch(job, /continue-on-error/);
    assert.doesNotMatch(job, /\|\| *(true|:)/);
    assert.doesNotMatch(lint[0], /--silent/);
  });

  it("waits for the first job, reads the type check's area (changed-areas.test.mjs says why that is enough) and has a timeout", () => {
    const job = jobText("lint");
    assert.match(job, /^ {4}needs: changes$/m);
    assert.match(job, /^ {4}if: needs\.changes\.outputs\.typecheck == 'true'$/m);
    assert.match(job, /^ {4}timeout-minutes: \d+$/m);
  });

  it("runs the type-aware oxlint the owner's row asks for, since the rules on promises and methods read types", () => {
    const pkg = JSON.parse(readFileSync(join(here, "..", "..", "package.json"), "utf8"));
    assert.match(pkg.scripts.lint, /^oxlint --type-aware /);
  });
});
