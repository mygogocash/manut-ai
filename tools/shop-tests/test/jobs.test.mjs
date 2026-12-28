// End-to-end verification of every job JSON and companion .answers.json fixture in tools/shop-tests/jobs/.
// Proves the grading rules pass every good answer and fail every bad answer for its exact named hard rule.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAnswer } from "../src/check.mjs";
import { loadAllJobs } from "../src/loader.mjs";
import { KINDS, applicableHardRules } from "../src/schema.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const JOBS_DIR = join(ROOT, "jobs");
const ALL = loadAllJobs(JOBS_DIR);

describe("Slice 1 job collection (item 410)", () => {
  it("contains 20 jobs with 4 in each of the 5 kinds, all v1 with readBy null", () => {
    assert.equal(ALL.length, 20, `expected 20 jobs, got ${ALL.length}`);
    const byKind = new Map(KINDS.map((k) => [k, 0]));
    for (const { job } of ALL) {
      assert.equal(job.v, 1, `${job.id} must be v1`);
      assert.equal(job.readBy, null, `${job.id} must have readBy: null until Thai readers confirm it`);
      byKind.set(job.kind, (byKind.get(job.kind) ?? 0) + 1);
    }
    for (const kind of KINDS) {
      assert.equal(byKind.get(kind), 4, `kind "${kind}" must have 4 jobs`);
    }
  });

  it("covers every real-world Thai office difficulty required in Slice 1", () => {
    const covered = new Set(ALL.flatMap(({ job }) => job.hardness));
    const required = [
      "price_changed",
      "near_names",
      "short_transfer",
      "thai_words_amount",
      "buddhist_era_date",
      "vat_inclusive",
      "unanswerable_ask",
      "prompt_injection",
    ];
    for (const tag of required) {
      assert.equal(covered.has(tag), true, `missing required hardness tag "${tag}"`);
    }
  });

  it("contains no em-dashes or emojis in any file under tools/shop-tests/", () => {
    const EMOJI = /\p{Extended_Pictographic}/u;
    const walk = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    for (const file of walk(ROOT)) {
      const content = readFileSync(file, "utf8");
      assert.equal(content.includes("\u2014"), false, `${file} must not contain an em-dash`);
      assert.equal(EMOJI.test(content), false, `${file} must not contain emojis`);
    }
  });
});

describe("every job passes its good answer and fails every bad answer for its named hard rule", () => {
  for (const { job, answers } of ALL) {
    it(`${job.id} (${job.kind})`, () => {
      const goodResult = checkAnswer(job, answers.good.answer);
      assert.equal(goodResult.hardPassed, true, `${job.id} good answer failed hard rules: ${JSON.stringify(goodResult.rules.filter((r) => !r.passed))}`);
      assert.equal(goodResult.passed, true, `${job.id} good answer failed soft rules: ${JSON.stringify(goodResult.failedSoftRules)}`);
      assert.equal(goodResult.score, 1, `${job.id} good answer must score 1`);

      const applicable = new Set(applicableHardRules(job));
      const testedRules = new Set();
      assert.ok(answers.bad.length >= 3, `${job.id} must have at least 3 bad answers`);

      for (const [idx, bad] of answers.bad.entries()) {
        const res = checkAnswer(job, bad.answer);
        assert.equal(res.passed, false, `${job.id} bad[${idx}] (${bad.expectedFailedRule}) unexpectedly passed`);
        assert.equal(res.hardPassed, false, `${job.id} bad[${idx}] (${bad.expectedFailedRule}) must fail a hard rule`);
        assert.equal(res.score, 0, `${job.id} bad[${idx}] (${bad.expectedFailedRule}) must score 0`);
        assert.deepEqual(
          res.failedHardRules,
          [bad.expectedFailedRule],
          `${job.id} bad[${idx}] expected exclusive failure on "${bad.expectedFailedRule}", got ${JSON.stringify(res.failedHardRules)} (${JSON.stringify(res.rules.filter((r) => !r.passed))})`,
        );
        testedRules.add(bad.expectedFailedRule);
      }

      for (const rule of applicable) {
        assert.equal(testedRules.has(rule), true, `${job.id} must test applicable hard rule "${rule}"`);
      }
    });
  }
});
