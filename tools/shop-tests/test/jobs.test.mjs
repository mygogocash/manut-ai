// End-to-end verification of every job JSON and companion .answers.json fixture in tools/shop-tests/jobs/.
// Proves the grading rules pass every good answer and fail every bad answer for its exact named hard rule.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAnswer } from "../src/check.mjs";
import { loadAllJobs } from "../src/loader.mjs";
import { HARDNESS_TAGS, KINDS, applicableHardRules } from "../src/schema.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const JOBS_DIR = join(ROOT, "jobs");
const ALL = loadAllJobs(JOBS_DIR);

const EXPECTED_KIND_COUNTS = Object.freeze({
  price_question: 14,
  order_check: 14,
  receipt_to_books: 14,
  write_post: 14,
  daily_summary: 14,
  return_request: 10,
  order_fees: 10,
  parcel_issue: 10,
});

describe("100-job collection (items 410 and 411)", () => {
  it("contains 100 jobs across all 8 kinds (14 each for the first five, 10 each for the three seller kinds), all v1 with readBy null", () => {
    assert.equal(ALL.length, 100, `expected 100 jobs, got ${ALL.length}`);
    const byKind = new Map(KINDS.map((k) => [k, 0]));
    for (const { job } of ALL) {
      assert.equal(job.v, 1, `${job.id} must be v1`);
      assert.equal(job.readBy, null, `${job.id} must have readBy: null until Thai readers confirm it`);
      byKind.set(job.kind, (byKind.get(job.kind) ?? 0) + 1);
    }
    for (const kind of KINDS) {
      assert.equal(byKind.get(kind), EXPECTED_KIND_COUNTS[kind], `kind "${kind}" must have ${EXPECTED_KIND_COUNTS[kind]} jobs`);
    }
  });

  it("covers every hardness tag in HARDNESS_TAGS across the 100 jobs", () => {
    const covered = new Set(ALL.flatMap(({ job }) => job.hardness));
    for (const tag of HARDNESS_TAGS) {
      assert.equal(covered.has(tag), true, `missing hardness tag "${tag}"`);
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
