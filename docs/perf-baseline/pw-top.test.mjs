// Tests for docs/perf-baseline/pw-top.mjs, run by `node --test` under root `pnpm test`. Verifies recursive Playwright
// JSON aggregation, `timings.json` exclusion, and explicit rejection of symlinked report files and directories.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "pw-top.mjs");
const root = mkdtempSync(join(tmpdir(), "pw-top-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

function run(dir) {
  return spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
}

function report(specs) {
  return JSON.stringify({
    suites: [
      {
        specs: specs.map(([file, title, durations]) => ({
          file,
          title,
          tests: [{ results: durations.map((duration) => ({ duration })) }],
        })),
      },
    ],
  });
}

describe("pw-top.mjs traversal", () => {
  it("aggregates nested Playwright JSON reports and skips timings.json and non-JSON files", () => {
    const dir = join(root, "nested");
    const nested = join(dir, "shard-1", "inner");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(dir, "a.json"), report([["fast.spec.ts", "quick", [500]]]));
    writeFileSync(join(nested, "b.json"), report([["slow.spec.ts", "heavy", [2000, 1500]]]));
    writeFileSync(join(nested, "timings.json"), "{ not valid playwright json");
    writeFileSync(join(nested, "notes.txt"), "ignored");

    const out = run(dir);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /^spec files: 2 sum s: 4 tests: 2\n/);
    assert.match(out.stdout, /\| 1 \| slow\.spec\.ts \| 3\.5 \|/);
    assert.match(out.stdout, /\| 2 \| fast\.spec\.ts \| 0\.5 \|/);
    assert.match(out.stdout, /\| 3\.5 \| slow\.spec\.ts :: heavy \| x2 \|/);
  });

  it("explicitly rejects symlinked report files instead of silently omitting them", () => {
    const dir = join(root, "sym-file");
    mkdirSync(dir, { recursive: true });
    const target = join(root, "real-report.json");
    writeFileSync(target, report([["linked.spec.ts", "t", [1000]]]));
    symlinkSync(target, join(dir, "linked.json"));

    const out = run(dir);
    assert.notEqual(out.status, 0);
    assert.match(out.stderr, /Refusing symlink in Playwright report directory:/);
  });

  it("explicitly rejects symlinked subdirectories instead of silently omitting them", () => {
    const dir = join(root, "sym-dir");
    const external = join(root, "external-shard");
    mkdirSync(dir, { recursive: true });
    mkdirSync(external, { recursive: true });
    writeFileSync(join(external, "r.json"), report([["ext.spec.ts", "t", [1000]]]));
    symlinkSync(external, join(dir, "linked-shard"));

    const out = run(dir);
    assert.notEqual(out.status, 0);
    assert.match(out.stderr, /Refusing symlink in Playwright report directory:/);
  });
});
