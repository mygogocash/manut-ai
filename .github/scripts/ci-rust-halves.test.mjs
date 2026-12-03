// Tests for the macOS Rust halves in ci.yml's `rust` job (item 180), run by `node --test` (the root `pnpm test` does, and
// CI's Desktop tests job). The halves must run every test once between them: a test that ran in neither would never
// be seen to fail. So this runs the step's own script, read out of ci.yml, against a stand-in cargo that lists and
// runs a fixed set of test names the way libtest does (any filter may match, every --skip excludes), and checks what
// each half ran. It also pins the matrix: Linux runs every test in one job, macOS in exactly two halves.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RUST_LEGS } from "./changed-areas.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ci = readFileSync(join(here, "..", "workflows", "ci.yml"), "utf8");
const scratch = mkdtempSync(join(tmpdir(), "ci-rust-halves-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The `rust` job's text, up to the next job. */
function rustJob() {
  const start = ci.indexOf("\n  rust:\n");
  assert.notEqual(start, -1, "ci.yml has a rust job");
  const next = ci.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return ci.slice(start, start + 1 + next);
}

/** The script of the step named `cargo test (half ...)`: the lines of its `run: |` block, without their indent. */
function halvesScript() {
  const job = rustJob();
  const step = job.indexOf("- name: cargo test (half ");
  assert.notEqual(step, -1, "the rust job has a step for the halves");
  const lines = job.slice(step).split("\n");
  const run = lines.findIndex((line) => /^ {8}run: \|$/.test(line));
  assert.ok(run > 0, "the halves' step runs a script");
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== "" && !line.startsWith(" ".repeat(10))) break;
    body.push(line.slice(10));
  }
  return body.join("\n");
}

const words = /\n {6}MACOS_HALF: "([^"\n]+)"\n/.exec(rustJob())?.[1];

// A stand-in for cargo: `--no-run` builds nothing, `-- --list ...` prints the tests the filters and skips pick as
// libtest does ("name: test", then a summary), and any other run appends its harness arguments to $STANDIN_RUNS. With
// STANDIN_LIST_IGNORES_SKIPS set, its list ignores --skip, as a libtest that changed its meaning would.
const bin = join(scratch, "bin");
const cargo = join(bin, "cargo");
spawnSync("mkdir", ["-p", bin]);
writeFileSync(
  cargo,
  `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (args.includes("--no-run")) process.exit(0);
const harness = args.includes("--") ? args.slice(args.indexOf("--") + 1) : [];
const filters = [];
const skips = [];
let list = false;
for (let i = 0; i < harness.length; i++) {
  if (harness[i] === "--list") list = true;
  else if (harness[i] === "--skip") skips.push(harness[++i]);
  else filters.push(harness[i]);
}
const names = process.env.STANDIN_TESTS.split(",");
const ignoreSkips = !!process.env.STANDIN_LIST_IGNORES_SKIPS && list;
const picked = names.filter((n) => (filters.length === 0 || filters.some((f) => n.includes(f))) && (ignoreSkips || !skips.some((s) => n.includes(s))));
if (list) {
  for (const n of picked) console.log(n + ": test");
  console.log("");
  console.log(picked.length + " tests, 0 benchmarks");
} else appendFileSync(process.env.STANDIN_RUNS, JSON.stringify(harness) + "\\n");
`,
);
chmodSync(cargo, 0o755);

const TESTS = [
  "lane::tests::a_lane_is_made",
  "lane_files::write::tests::caps_bytes",
  "lane_diff::tests::the_caps_are_said",
  "lane_helper::tests::a_helper_lane",
  "agent_chat::tests::a_turn",
  "term_daemon::handover::tests::s13",
  "no_app_or_session_exits_after_sixty_seconds",
  "src/lib.rs - one (line 1)",
];

/** Runs the halves' script as GitHub runs a step (bash -e) for one half, and returns the runs the stand-in saw. */
function half(name, env = {}) {
  const runs = join(scratch, `runs-${name}-${Math.random().toString(36).slice(2)}`);
  writeFileSync(runs, "");
  const result = spawnSync("bash", ["-e", "-c", halvesScript()], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HALF: name, MACOS_HALF: "lane:: lane_files::", STANDIN_TESTS: TESTS.join(","), STANDIN_RUNS: runs, ...env },
  });
  const ran = readFileSync(runs, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { ...result, ran };
}

/** The tests a run's harness arguments pick, as libtest would. */
function picks(harness) {
  const filters = [];
  const skips = [];
  for (let i = 0; i < harness.length; i++) {
    if (harness[i] === "--skip") skips.push(harness[++i]);
    else filters.push(harness[i]);
  }
  return TESTS.filter((n) => (filters.length === 0 || filters.some((f) => n.includes(f))) && !skips.some((s) => n.includes(s)));
}

describe("the macOS halves of the Rust tests", () => {
  it("are two jobs beside one Linux job that runs every test, and cargo check runs on Linux and in the first half", () => {
    const job = rustJob();
    // the legs are What changed's answer (item 201): every leg, or Linux alone, from these three
    assert.match(job, /\n {8}include: \$\{\{ fromJSON\(needs\.changes\.outputs\.rust_matrix\) \}\}\n/);
    assert.deepEqual(RUST_LEGS, [
      { label: "ubuntu-latest", os: "ubuntu-latest", half: "all" },
      { label: "macos-latest, 1 of 2", os: "macos-latest", half: "named" },
      { label: "macos-latest, 2 of 2", os: "macos-latest", half: "rest" },
    ]);
    assert.match(job, /- name: cargo check\n {8}if: matrix\.half != 'rest'\n/);
    assert.match(job, /- name: cargo test\n {8}if: matrix\.half == 'all'\n {8}working-directory: apps\/desktop\/src-tauri\n {8}run: cargo test --locked\n/);
    assert.ok(words && words.trim().split(/\s+/).length >= 1, "MACOS_HALF names the first half's words");
    // The count runs inside the halves step, so it cannot see that step skipped: the step's condition is pinned here,
    // and a half the step does not know fails it (the lead's review of 180, 1 Dec 2026).
    assert.match(job, /- name: cargo test \(half [^\n]*\)\n {8}if: matrix\.half != 'all'\n/, "both macOS halves run the halves step");
    assert.match(job, /case "\$HALF" in\n\s+named\) [^\n]*\n\s+rest\) [^\n]*\n\s+\*\) [^\n]*exit 1 ;;/, "a half that is neither named nor rest fails");
  });

  it("run every test once between them: the first half the named ones, the second the rest", () => {
    const first = half("named");
    const second = half("rest");
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.equal(first.ran.length, 1);
    assert.equal(second.ran.length, 1);
    assert.deepEqual(first.ran[0], ["lane::", "lane_files::"]);
    assert.deepEqual(second.ran[0], ["--skip", "lane::", "--skip", "lane_files::"]);
    const a = picks(first.ran[0]);
    const b = picks(second.ran[0]);
    assert.deepEqual([...a, ...b].sort(), [...TESTS].sort());
    assert.deepEqual(a.filter((n) => b.includes(n)), []);
    assert.match(first.stdout, /^8 tests: 2 whose names hold one of lane:: lane_files::, and 6 whose names hold none\.$/m);
  });

  it("refuse to run when the two lists are not every test once", () => {
    const broken = half("rest", { STANDIN_LIST_IGNORES_SKIPS: "1" });
    assert.notEqual(broken.status, 0);
    assert.deepEqual(broken.ran, []);
    assert.match(broken.stdout, /::error::The two halves are not every test once: 2 and 8 of 8\./);
  });

  it("warn, and still run every test in the second half, when no name holds a word", () => {
    const none = half("rest", { MACOS_HALF: "no_such_module::" });
    assert.equal(none.status, 0, none.stdout + none.stderr);
    assert.match(none.stdout, /::warning::No test's name holds a word of MACOS_HALF/);
    assert.deepEqual(picks(none.ran[0]).sort(), [...TESTS].sort());
  });
});
