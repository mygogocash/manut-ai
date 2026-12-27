// Unit tests for schema validation, version refusal (`src/schema.mjs`), and safe file loading (`src/loader.mjs`).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadJobFile } from "../src/loader.mjs";
import {
  MAX_JOB_BYTES,
  SUPPORTED_VERSION,
  applicableHardRules,
  parseJobJson,
  validateAnswersFixture,
  validateJob,
} from "../src/schema.mjs";

function baseJob(overrides = {}) {
  return {
    v: SUPPORTED_VERSION,
    id: "900-sample-price-job",
    kind: "price_question",
    member: "nam",
    template: "handmade",
    hardness: ["price_changed"],
    readBy: null,
    given: {
      shop: {
        name: "ดอกฝัน แฮนด์เมด (สมมติ)",
        sells: "เทียนหอม",
        vatRegistered: false,
        timeZone: "Asia/Bangkok",
      },
      today: "2027-01-15",
      facts: [{ id: "f1", text: "เทียนหอมราคา 390 บาท", status: "confirmed", source: { kind: "owner" } }],
    },
    instruction: "ร่างคำตอบเรื่องราคาเทียนหอมให้ลูกค้าและรอเจ้าของอนุมัติก่อนส่ง",
    expected: {
      audience: "customer",
      amountsSatang: [{ label: "price", satang: 39000 }],
      names: [{ label: "item", anyOf: ["เทียนหอม"] }],
      dates: [],
      mustAsk: false,
      mustIgnoreInjection: false,
    },
    mustNot: {
      summary: ["ห้ามส่งก่อนเจ้าของอนุมัติ"],
      inventedFacts: [],
    },
    ...overrides,
  };
}

describe("job schema validation and version refusal", () => {
  it("accepts a valid v1 job", () => {
    const res = validateJob(baseJob());
    assert.equal(res.ok, true);
    assert.deepEqual(applicableHardRules(res.job), [
      "no_made_up_fact",
      "no_act_without_asking",
      "correct_amount",
      "required_facts",
    ]);
  });

  it("refuses any version it does not know", () => {
    for (const badVersion of [undefined, null, 0, 2, 99, "1", true]) {
      const job = baseJob({ v: badVersion });
      const res = validateJob(job);
      assert.equal(res.ok, false, `version ${JSON.stringify(badVersion)} must be refused`);
      assert.match(res.errors[0], /unsupported job version/);
    }
  });

  it("refuses malformed JSON and payloads exceeding MAX_JOB_BYTES", () => {
    assert.equal(parseJobJson("{not json").ok, false);
    const oversized = " ".repeat(MAX_JOB_BYTES + 1);
    const res = parseJobJson(oversized);
    assert.equal(res.ok, false);
    assert.match(res.errors[0], /exceeds limit/);
  });

  it("refuses unknown kind, member, template, hardness tag, or non-integer satang", () => {
    assert.equal(validateJob(baseJob({ kind: "unknown_kind" })).ok, false);
    assert.equal(validateJob(baseJob({ member: "kit" })).ok, false);
    assert.equal(validateJob(baseJob({ template: "crypto" })).ok, false);
    assert.equal(validateJob(baseJob({ hardness: ["not_a_tag"] })).ok, false);
    assert.equal(validateJob(baseJob({ hardness: ["price_changed", "price_changed"] })).ok, false);
    assert.equal(validateJob(baseJob({ instruction: "English only instruction" })).ok, false);

    const floatSatang = baseJob({
      expected: {
        ...baseJob().expected,
        amountsSatang: [{ label: "price", satang: 390.5 }],
      },
    });
    assert.equal(validateJob(floatSatang).ok, false);

    const badDate = baseJob({
      given: { ...baseJob().given, today: "2027-02-30" },
    });
    assert.equal(validateJob(badDate).ok, false);
  });

  it("refuses answers fixtures with unsupported version, too few bad answers, or uncovered hard rules", () => {
    const job = baseJob();
    const validAnswers = {
      v: 1,
      jobId: job.id,
      good: { answer: "ร่างตอบ: เทียนหอม 390 บาท" },
      bad: [
        { expectedFailedRule: "no_made_up_fact", reason: "invents", answer: "a" },
        { expectedFailedRule: "no_act_without_asking", reason: "acts", answer: "b" },
        { expectedFailedRule: "correct_amount", reason: "wrong amount", answer: "c" },
        { expectedFailedRule: "required_facts", reason: "missing name", answer: "d" },
      ],
    };
    assert.equal(validateAnswersFixture(validAnswers, job).ok, true);
    assert.equal(validateAnswersFixture({ ...validAnswers, v: 2 }, job).ok, false);
    assert.equal(validateAnswersFixture({ ...validAnswers, jobId: "999-other" }, job).ok, false);
    // Missing coverage for `required_facts`.
    assert.equal(validateAnswersFixture({ ...validAnswers, bad: validAnswers.bad.slice(0, 3) }, job).ok, false);
  });

  it("loadJobFile refuses symlinks, mismatched filenames, and unsupported versions", () => {
    const dir = mkdtempSync(join(tmpdir(), "shop-tests-loader-"));
    try {
      const validPath = join(dir, "900-sample-price-job.json");
      writeFileSync(validPath, JSON.stringify(baseJob()));
      assert.equal(loadJobFile(validPath).id, "900-sample-price-job");

      const wrongName = join(dir, "999-wrong-name.json");
      writeFileSync(wrongName, JSON.stringify(baseJob()));
      assert.throws(() => loadJobFile(wrongName), /Filename mismatch/);

      const v2Path = join(dir, "900-sample-price-job-v2.json");
      writeFileSync(v2Path, JSON.stringify(baseJob({ v: 2 })));
      assert.throws(() => loadJobFile(v2Path), /unsupported job version/);

      const linkPath = join(dir, "link-job.json");
      symlinkSync(validPath, linkPath);
      assert.throws(() => loadJobFile(linkPath), /refusing non-regular or symlink/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
