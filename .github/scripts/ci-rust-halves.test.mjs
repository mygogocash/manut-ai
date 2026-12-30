// Tests for the macOS Rust halves and cargo-nextest wiring in ci.yml's `rust` job (item 180), run by `node --test`
// (the root `pnpm test` does, and CI's Desktop tests job). The halves must run every non-ignored runnable test exactly
// once between them: a test that ran in neither would never be seen to fail. So this runs the step's own script, read
// out of ci.yml, against a stand-in `cargo` emitting `cargo nextest list --message-format json` payloads, and verifies
// set equality, overlap rejection, doc-test execution, nextest config placement, and the pinned matrix.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RUST_LEGS } from "./changed-areas.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const ci = readFileSync(join(here, "..", "workflows", "ci.yml"), "utf8");
const nextestConfigPath = join(root, "apps", "desktop", "src-tauri", ".config", "nextest.toml");
const scratch = mkdtempSync(join(tmpdir(), "ci-rust-halves-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The `rust` job's text, up to the next job. */
function rustJob() {
  const start = ci.indexOf("\n  rust:\n");
  assert.notEqual(start, -1, "ci.yml has a rust job");
  const next = ci.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return ci.slice(start, start + 1 + next);
}

/** The script of the step named `cargo nextest (half ...)`: the lines of its `run: |` block, without their indent. */
function halvesScript() {
  const job = rustJob();
  const step = job.indexOf("- name: cargo nextest (half ");
  assert.notEqual(step, -1, "the rust job has a step for the nextest halves");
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

// A stand-in for `cargo nextest`: `--no-run` succeeds without recording a test run, `nextest list --message-format json`
// prints a realistic cargo-nextest 0.9.154 JSON payload across two binaries with runnable, ignored, and partitioned
// tests, and `nextest run` appends its arguments to $STANDIN_RUNS. STANDIN_MODE injects partition defects so the guard
// must fail closed before running any test.
const bin = join(scratch, "bin");
const cargo = join(bin, "cargo");
spawnSync("mkdir", ["-p", bin]);
writeFileSync(
  cargo,
  `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] !== "nextest") process.exit(2);
const sub = args[1];
const partIdx = args.indexOf("--partition");
const partition = partIdx >= 0 ? args[partIdx + 1] : null;
if (sub === "run") {
  if (args.includes("--no-run")) process.exit(0);
  appendFileSync(process.env.STANDIN_RUNS, JSON.stringify(args) + "\\n");
  process.exit(0);
}
if (sub !== "list") process.exit(2);

const suites = {
  "manut": [
    { name: "lane::tests::a_lane_is_made", half: "hash:1/2", ignored: false },
    { name: "lane_files::write::tests::caps_bytes", half: "hash:1/2", ignored: false },
    { name: "agent_chat::tests::a_turn", half: "hash:2/2", ignored: false },
    { name: "term_daemon::mask_screen_tests::a_full_screen_of_new_text_is_read_and_drawn", half: "hash:2/2", ignored: false },
    { name: "term_daemon::mask_screen_tests::a_full_screen_of_new_text_is_read_in_good_time", half: "hash:1/2", ignored: true },
  ],
  "manut::terminal_daemon": [
    { name: "no_app_or_session_exits_after_sixty_seconds", half: "hash:1/2", ignored: false },
    { name: "handover::s13", half: "hash:2/2", ignored: false },
  ],
};

const mode = process.env.STANDIN_MODE || "ok";
const out = { "rust-suites": {} };
for (const [suiteId, cases] of Object.entries(suites)) {
  const testcases = {};
  for (const tc of cases) {
    let matches = !tc.ignored;
    if (partition) {
      if (tc.ignored) {
        matches = false;
      } else if (mode === "overlap") {
        matches = tc.half === partition || tc.name === "lane::tests::a_lane_is_made";
      } else if (mode === "drop_one") {
        matches = tc.half === partition && tc.name !== "agent_chat::tests::a_turn";
      } else if (mode === "drop_and_dup") {
        // Same total count across halves (3 + 3 == 6), but one test is dropped and another is in both halves.
        if (tc.name === "agent_chat::tests::a_turn") matches = false;
        else if (tc.name === "lane::tests::a_lane_is_made") matches = true;
        else matches = tc.half === partition;
      } else if (mode === "empty_first") {
        matches = partition === "hash:2/2";
      } else {
        matches = tc.half === partition;
      }
    }
    testcases[tc.name] = {
      kind: "test",
      ignored: tc.ignored,
      "filter-match": matches
        ? { status: "matches" }
        : { status: "mismatch", reason: tc.ignored ? "ignored" : "partition" },
    };
  }
  if (mode === "extra_in_part1" && partition === "hash:1/2") {
    testcases["ghost::tests::unlisted"] = { kind: "test", ignored: false, "filter-match": { status: "matches" } };
  }
  out["rust-suites"][suiteId] = { status: "listed", testcases };
}
process.stdout.write(JSON.stringify(out));
`,
);
chmodSync(cargo, 0o755);

/** Runs the halves' script as GitHub runs a step (bash -e) for one half, and returns the runs the stand-in saw. */
function runHalf(name, env = {}) {
  const runs = join(scratch, `runs-${name}-${Math.random().toString(36).slice(2)}`);
  writeFileSync(runs, "");
  const result = spawnSync("bash", ["-e", "-c", halvesScript()], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HALF: name, STANDIN_RUNS: runs, ...env },
  });
  const ran = readFileSync(runs, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { ...result, ran };
}

describe("the macOS halves of the Rust tests", () => {
  it("keep the pinned three-leg matrix, cargo-nextest config at workspace root, cargo check, and doc-tests", () => {
    const job = rustJob();
    // the legs are What changed's answer (item 201): every leg, or Linux alone, from these three
    assert.match(job, /\n {8}include: \$\{\{ fromJSON\(needs\.changes\.outputs\.rust_matrix\) \}\}\n/);
    assert.deepEqual(RUST_LEGS, [
      { label: "Linux", os: "ubuntu-latest", half: "all" },
      { label: "macOS, 1 of 2", os: "macos-latest", half: "named" },
      { label: "macOS, 2 of 2", os: "macos-latest", half: "rest" },
    ]);

    // Nextest config lives at the Cargo workspace root (`apps/desktop/src-tauri/.config/nextest.toml`), never repo root.
    const nextestToml = readFileSync(nextestConfigPath, "utf8");
    assert.match(nextestToml, /^\[profile\.ci\]$/m);
    assert.match(nextestToml, /^fail-fast = false$/m);
    assert.match(nextestToml, /^slow-timeout = \{ period = "60s", terminate-after = 4 \}$/m);
    assert.match(nextestToml, /^retries = 0$/m);
    assert.match(nextestToml, /^status-level = "fail"$/m);
    assert.match(nextestToml, /^final-status-level = "flaky"$/m);

    // Pinned install-action + pinned nextest semver + fail-closed fallback.
    assert.match(job, /uses: taiki-e\/install-action@b36b4e6350e00acc48a8ae693c5e5a637a0b4786\b/);
    assert.match(job, /\n {10}tool: nextest@0\.9\.154\n/);
    assert.match(job, /\n {10}fallback: none\n/);

    // Non-test warnings check stays pinned with -D warnings on Linux and macOS half 1.
    assert.match(job, /- name: cargo check\n {8}if: matrix\.half != 'rest'\n {8}working-directory: apps\/desktop\/src-tauri\n {8}env:\n {10}RUSTFLAGS: "-D warnings"\n {8}run: cargo check --locked\n/);

    // Linux compiles once and runs the full ci profile with --no-tests=fail.
    assert.match(job, /- name: cargo nextest\n {8}if: matrix\.half == 'all'\n/);
    assert.match(job, /cargo nextest run --locked --no-run\n/);
    assert.match(job, /cargo nextest run --locked --profile ci --no-tests=fail\n/);

    // macOS halves enforce LC_ALL=C sort + comm -12 + diff -u + explicit case dispatch.
    assert.match(job, /- name: cargo nextest \(half [^\n]*\)\n {8}if: matrix\.half != 'all'\n/);
    assert.match(job, /LC_ALL=C sort/);
    assert.match(job, /comm -12/);
    assert.match(job, /diff -u/);
    assert.match(job, /case "\$HALF" in\n\s+named\) cargo nextest run --locked --profile ci --no-tests=fail --partition hash:1\/2 ;;\n\s+rest\) cargo nextest run --locked --profile ci --no-tests=fail --partition hash:2\/2 ;;\n\s+\*\) [^\n]*exit 1 ;;/);

    // cargo-nextest skips doc-tests, so cargo test --doc --locked stays explicitly pinned on Linux and macOS half 1.
    assert.match(job, /- name: cargo test --doc\n {8}if: matrix\.half != 'rest'\n {8}working-directory: apps\/desktop\/src-tauri\n {8}env:\n {10}RUSTFLAGS: ""\n {8}run: cargo test --doc --locked\n/);
  });

  it("runs hash:1/2 for named and hash:2/2 for rest after proving exact disjoint coverage of non-ignored tests", () => {
    const first = runHalf("named");
    const second = runHalf("rest");
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.equal(first.ran.length, 1);
    assert.equal(second.ran.length, 1);
    assert.deepEqual(first.ran[0], ["nextest", "run", "--locked", "--profile", "ci", "--no-tests=fail", "--partition", "hash:1/2"]);
    assert.deepEqual(second.ran[0], ["nextest", "run", "--locked", "--profile", "ci", "--no-tests=fail", "--partition", "hash:2/2"]);
    assert.match(first.stdout, /^6 runnable tests: 3 in hash:1\/2, and 3 in hash:2\/2\.$/m);
  });

  it("refuses to run when the two halves overlap, drop a test, swap a test while keeping count equal, or leave a half empty", () => {
    for (const [mode, expected] of [
      ["overlap", /The two nextest halves overlap/],
      ["drop_one", /not every runnable test once/],
      ["drop_and_dup", /The two nextest halves overlap/],
      ["extra_in_part1", /not every runnable test once/],
      ["empty_first", /must both be non-empty/],
    ]) {
      const broken = runHalf("rest", { STANDIN_MODE: mode });
      assert.notEqual(broken.status, 0, mode);
      assert.deepEqual(broken.ran, [], mode);
      assert.match(broken.stdout + broken.stderr, expected, mode);
    }
  });

  it("reserves all CPU slots exclusively on macOS for the two live Vision OCR tests in c6_tests.rs", () => {
    const nextestToml = readFileSync(nextestConfigPath, "utf8");
    const c6TestsRs = readFileSync(
      join(root, "apps", "desktop", "src-tauri", "src", "computer", "c6_tests.rs"),
      "utf8",
    );

    const sections = nextestToml.split(/(?=^\[)/m);
    const profileCi = sections.find((section) => /^\[profile\.ci\]\r?\n/.test(section));
    assert.ok(profileCi, "nextest.toml defines [profile.ci]");
    assert.doesNotMatch(
      profileCi,
      /^\s*test-threads\s*=/m,
      '[profile.ci] must leave test-threads unset so threads-required = "num-cpus" reserves every slot',
    );
    const profileDefault = sections.find((section) => /^\[profile\.default\]\r?\n/.test(section));
    if (profileDefault) {
      assert.doesNotMatch(
        profileDefault,
        /^\s*test-threads\s*=/m,
        "[profile.default] must not set test-threads inherited by [profile.ci]",
      );
    }

    const parseOverrideEntries = (section) => {
      const entries = new Map();
      for (const raw of section.split(/\r?\n/).slice(1)) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        assert.ok(eq > 0, `unexpected non-key line inside [[profile.ci.overrides]]: ${line}`);
        const key = line.slice(0, eq).trim();
        const value = line.slice(eq + 1).trim();
        assert.ok(!entries.has(key), `duplicate key "${key}" inside [[profile.ci.overrides]]`);
        entries.set(key, value);
      }
      return entries;
    };

    const platformAppliesToMacos = (platform) => {
      if (platform === undefined) return true;
      // Only explicitly non-macOS platform guards can be ruled out; any other expression is treated fail-closed as
      // potentially matching macOS.
      if (
        platform === `'cfg(target_os = "linux")'` ||
        platform === `'cfg(target_os = "windows")'` ||
        platform === `'cfg(not(target_os = "macos"))'` ||
        platform === `"cfg(target_os = 'linux')"` ||
        platform === `"cfg(target_os = 'windows')"` ||
        platform === `"cfg(not(target_os = 'macos'))"`
      ) {
        return false;
      }
      return true;
    };

    const parseExactTestFilterTerms = (filter) => {
      const match = filter.match(/^'([^']+)'$/) ?? filter.match(/^"([^"]+)"$/);
      if (!match) return null;
      const terms = match[1].split("|").map((term) => term.trim());
      if (terms.length === 0 || !terms.every((term) => /^test\(=[A-Za-z0-9_:.-]+\)$/.test(term))) {
        return null;
      }
      return terms;
    };

    const filterAppliesToTest = (filter, fullTestName) => {
      if (filter === undefined) return true;
      const exactTerms = parseExactTestFilterTerms(filter);
      // Fail closed: any non-exact filter expression (substring, regex, package, all(), etc.) may match the test.
      if (!exactTerms) return true;
      return exactTerms.includes(`test(=${fullTestName})`);
    };

    const overrideBlocks = sections
      .filter((section) => /^\[\[profile\.ci\.overrides\]\]\r?\n/.test(section))
      .map(parseOverrideEntries);
    assert.ok(overrideBlocks.length >= 1, "nextest.toml defines at least one [[profile.ci.overrides]] block");

    const visionTests = [
      "sixty_made_up_windows_leave_zero_tokens_readable_in_look_and_snap",
      "clean_window_comes_back_unpainted_in_look_and_snap",
    ];
    const expectedFilterTerms = visionTests.map((name) => `test(=computer::c6_tests::${name})`);

    // Cargo-nextest applies overrides in first-match-wins order per setting. Inspect all blocks in order so an earlier
    // matching override cannot silently shadow `threads-required = "num-cpus"`, and verify no extra keys sneak in.
    for (const name of visionTests) {
      const fullTestName = `computer::c6_tests::${name}`;
      const firstThreadsOverride = overrideBlocks.find(
        (entries) =>
          entries.has("threads-required") &&
          platformAppliesToMacos(entries.get("platform")) &&
          filterAppliesToTest(entries.get("filter"), fullTestName),
      );
      assert.ok(
        firstThreadsOverride,
        `nextest.toml must define a macOS-applicable [[profile.ci.overrides]] setting threads-required for ${fullTestName}`,
      );
      assert.deepEqual(
        [...firstThreadsOverride.keys()].sort(),
        ["filter", "platform", "threads-required"],
        `macOS Vision override for ${fullTestName} must contain only platform, filter, and threads-required keys`,
      );
      assert.equal(
        firstThreadsOverride.get("platform"),
        `'cfg(target_os = "macos")'`,
        `macOS Vision override for ${fullTestName} must be strictly macOS-only`,
      );
      assert.equal(
        firstThreadsOverride.get("threads-required"),
        '"num-cpus"',
        `first applicable macOS threads-required override for ${fullTestName} must reserve "num-cpus"`,
      );
      assert.deepEqual(
        parseExactTestFilterTerms(firstThreadsOverride.get("filter") ?? ""),
        expectedFilterTerms,
        "macOS Vision override filter must match only the exact two live Vision OCR tests",
      );
    }

    const c6Lines = c6TestsRs.split(/\r?\n/);
    for (const name of visionTests) {
      const fnDeclRe = new RegExp(`^(?:pub(?:\\([^)]*\\))?\\s+)?fn\\s+${name}\\s*\\(`);
      const matches = [];
      for (let i = 0; i < c6Lines.length; i += 1) {
        if (fnDeclRe.test(c6Lines[i].trim())) matches.push(i);
      }
      assert.equal(matches.length, 1, `c6_tests.rs must define fn ${name}() exactly once`);

      // Read the full contiguous attribute block immediately above `fn <name>()` (walking past blank lines and line
      // comments up to the prior item boundary so attributes placed above doc comments are also inspected).
      const attrLines = [];
      for (let i = matches[0] - 1; i >= 0; i -= 1) {
        const trimmed = c6Lines[i].trim();
        if (!trimmed || trimmed.startsWith("//")) continue;
        if (/[{};]$/.test(trimmed) && !trimmed.startsWith("#[")) break;
        attrLines.push(trimmed);
      }
      attrLines.reverse();

      assert.ok(attrLines.includes("#[test]"), `c6_tests.rs fn ${name}() must carry #[test]`);
      assert.ok(
        !attrLines.some((line) => /^#\[ignore(?:\b|\s*=)/.test(line)),
        `c6_tests.rs fn ${name}() must not carry #[ignore]`,
      );
      assert.ok(
        !attrLines.some((line) => line === "#[cfg(any())]" || line === '#[cfg(not(target_os = "macos"))]'),
        `c6_tests.rs fn ${name}() must not be disabled by cfg(any()) or cfg(not(target_os = "macos"))`,
      );
      for (const line of attrLines) {
        assert.ok(
          line === "#[test]" || line === '#[cfg(target_os = "macos")]',
          `c6_tests.rs fn ${name}() has unexpected attribute "${line}" (expected only #[test] or #[cfg(target_os = "macos")])`,
        );
      }
    }
  });

  it("refuses an unknown HALF value without running tests", () => {
    const bad = runHalf("unexpected");
    assert.notEqual(bad.status, 0);
    assert.deepEqual(bad.ran, []);
    assert.match(bad.stdout, /HALF is 'unexpected', neither named nor rest\./);
  });
});
