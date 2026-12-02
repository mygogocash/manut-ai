// Tests for ci.yml's `result` job (item 194), run by `node --test` (the root `pnpm test` does, and CI's script-test step).
// It is the one check the "Protect main" ruleset requires, so a pull request into main merges, by hand or by GitHub's
// auto-merge, only once it is green. It must therefore wait for every other job, run even when the run is cancelled,
// and pass only when each job passed or was skipped, and (item 197) no job was skipped while What changed answered true
// for its area. This reads the job out of ci.yml and runs its own script against stand-in results.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AREAS } from "./changed-areas.mjs";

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

// Item 197. A job is skipped when What changed answers false for its area. One skipped although the answer was true
// never ran what it should have (a wrong condition, a flag that was not passed on), and used to pass here as a skip.
// The script keeps a table of the area each job waits on; these hold it to the conditions of the jobs, so a job added
// without a row fails this file, and run the check once for every area.
describe("ci.yml's result job reads each area's flag beside its job's state (item 197)", () => {
  /** Every job that waits on an area: all but What changed, which answers them. */
  const gated = others.filter((id) => id !== "changes");

  /** A job's text, up to the next job or the end of the jobs map. */
  function jobText(id) {
    const starts = [...jobsText.matchAll(JOB_KEY)].map((m) => ({ id: m[2], at: m.index }));
    const i = starts.findIndex((each) => each.id === id);
    assert.notEqual(i, -1, `ci.yml has a ${id} job`);
    return jobsText.slice(starts[i].at, starts[i + 1]?.at ?? jobsText.length);
  }

  /** The areas a job's own `if` reads from What changed's outputs, which is what decides whether the job runs. */
  function areasRead(id) {
    const condition = jobText(id).match(/^ {4}if: (.*)$/m)?.[1] ?? "";
    return [...condition.matchAll(/needs\.changes\.outputs\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
  }
  // Read without asserting, so a job that breaks the rule fails the test that says so and not the whole file.
  const areaOf = Object.fromEntries(gated.map((id) => [id, areasRead(id)[0]]));

  /** `needs` as GitHub gives it to a run where What changed answered true for the areas in `on` and false for the
   *  rest, and each job went as it should: passed when its area is on, skipped when it is off. `results` changes
   *  single jobs. */
  const answered = (on, results = {}) => ({
    changes: { result: "success", outputs: Object.fromEntries(AREAS.map((area) => [area, String(on.includes(area))])) },
    ...Object.fromEntries(gated.map((id) => [id, { result: results[id] ?? (on.includes(areaOf[id]) ? "success" : "skipped"), outputs: {} }])),
  });

  it("has each job wait on one area's flag, each area waited on, and each flag passed on from the script by its own name", () => {
    for (const id of gated) {
      const read = areasRead(id);
      assert.equal(read.length, 1, `${id}'s if reads one area of What changed (it reads ${read.join(", ") || "none"})`);
      assert.ok(AREAS.includes(read[0]), `${id}'s area, ${read[0]}, is one that changed-areas.mjs answers`);
    }
    const changes = jobText("changes");
    for (const area of AREAS) {
      assert.ok(gated.some((id) => areaOf[id] === area), `a job waits on ${area}`);
      // the flag the jobs and the result read from What changed's outputs is the one changed-areas.mjs printed for it
      assert.match(changes, new RegExp(`^ {6}${area}: \\$\\{\\{ steps\\.areas\\.outputs\\.${area} \\}\\}$`, "m"), `What changed passes ${area} on as ${area}`);
    }
  });

  for (const area of AREAS) {
    it(`${area}: a job skipped while ${area} is true fails the result, and one skipped while it is false passes`, () => {
      const jobs = gated.filter((id) => areaOf[id] === area);
      assert.ok(jobs.length > 0, `a job waits on ${area}`);
      // the run as it should go: this area's jobs ran and every other job was skipped for its own false flag, which
      // passes although one area is true
      assert.equal(run(answered([area])).status, 0, `${area} on and every other area off, each job as it should go`);
      for (const job of jobs) {
        const out = run(answered([area], { [job]: "skipped" }));
        assert.equal(out.status, 1, `${job} skipped`);
        assert.match(out.stdout, new RegExp(`^::error::${job} skipped although ${area} is true$`, "m"));
      }
      // every other area true and this one false: its jobs skipped is what that run looks like
      assert.equal(run(answered(AREAS.filter((each) => each !== area))).status, 0, `${area} off and every other area on, its jobs skipped`);
    });
  }

  it("fails in a run into main too, and names the missed job beside any that failed", () => {
    // every job runs into main, so a skip fails there with or without the flag (item 194); with it, it says why
    assert.equal(run(answered(AREAS), true).status, 0);
    const main = run(answered(AREAS, { rust: "skipped" }), true);
    assert.equal(main.status, 1);
    assert.match(main.stdout, /^::error::rust skipped although rust is true$/m);
    const two = run(answered(AREAS, { api: "failure", rust: "skipped" }));
    assert.equal(two.status, 1);
    assert.match(two.stdout, /^::error::api failure, rust skipped although rust is true$/m);
  });
});
