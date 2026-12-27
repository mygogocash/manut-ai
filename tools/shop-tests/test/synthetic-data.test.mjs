// Synthetic data safety proof for tools/shop-tests/.
// Proves that no job, answer fixture, or doc contains real-looking phone numbers, bank accounts,
// Thai national IDs, tax IDs, payment cards, real Thai addresses, or secrets outside the made-up lists.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  FAKE_ADDRESSES,
  FAKE_BANK_ACCOUNTS,
  FAKE_PHONES,
  FAKE_TAX_IDS,
  auditJobSyntheticData,
  auditSyntheticText,
  isLuhnValidCard,
  isValidThaiIdChecksum,
} from "../src/fake-data.mjs";
import { loadAllJobs } from "../src/loader.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const JOBS_DIR = join(ROOT, "jobs");

describe("made-up data lists are themselves provably synthetic", () => {
  it("uses unallocated prefixes, failing Thai ID checksums, and non-existent postal code 00000", () => {
    for (const phone of FAKE_PHONES) {
      assert.match(phone, /^000-000-\d{4}$/);
    }
    for (const bank of FAKE_BANK_ACCOUNTS) {
      assert.match(bank, /^000-0-00\d{3}-0$/);
    }
    for (const taxId of FAKE_TAX_IDS) {
      assert.match(taxId, /^0000000000\d{3}$/);
      assert.equal(isValidThaiIdChecksum(taxId), false, `${taxId} must NOT pass Thai ID mod-11 checksum`);
    }
    for (const address of FAKE_ADDRESSES) {
      assert.match(address, /00000$/);
      assert.match(address, /(?:สมมติ|ตัวอย่าง|จำลอง|ทดสอบ|นิทาน)/u);
    }
  });

  it("mutant check: auditSyntheticText catches real-looking phones, Thai IDs, cards, banks, addresses, and secrets", () => {
    // Real-looking Thai mobile numbers in Arabic, Thai digits, and +66 format.
    assert.ok(auditSyntheticText("โทร 081-234-5678").length > 0);
    assert.ok(auditSyntheticText("โทร ๐๘๑-๒๓๔-๕๖๗๘").length > 0);
    assert.ok(auditSyntheticText("โทร +66 89 123 4567").length > 0);
    // Unlisted synthetic phone is also refused.
    assert.ok(auditSyntheticText("โทร 000-000-9999").length > 0);

    // Valid-checksum 13-digit Thai ID (1-1001-00000-00-0: sum = 13+12+9 = 34, 34%11=1, (11-1)%10=0).
    const validChecksumId = "1100100000000";
    assert.equal(isValidThaiIdChecksum(validChecksumId), true);
    assert.ok(auditSyntheticText(`เลขบัตร ${validChecksumId}`).length > 0);

    // Luhn-valid Visa-shaped test sequence (split in source so secret scanners do not read a literal card).
    const luhnCard = ["4111", "1111", "1111", "1111"].join(" ");
    assert.equal(isLuhnValidCard(luhnCard.replaceAll(" ", "")), true);
    assert.ok(auditSyntheticText(`บัตร ${luhnCard}`).length > 0);

    // Unlisted bank account and unlisted tax ID.
    assert.ok(auditSyntheticText("เลขบัญชี 123-4-56789-0").length > 0);
    assert.ok(auditSyntheticText("เลขผู้เสียภาษี 0105500000999").length > 0);

    // Address with real Bangkok postal code 10110 and no synthetic markers.
    assert.ok(auditSyntheticText("12/3 ถนนสุขุมวิท แขวงคลองเตย เขตคลองเตย กรุงเทพฯ 10110").length > 0);
    // Compact address without space before เขต still catches real district, while ordinary Thai words `หมดเขต` / `ขอบเขต` do not false-positive.
    assert.ok(auditSyntheticText("แขวงสีลมเขตบางรัก").length > 0);
    assert.deepEqual(auditSyntheticText("โปรโมชันหมดเขตวันที่ 31 ม.ค. 2570 และอยู่ในขอบเขตเงื่อนไข"), []);

    // Secret prefix (concatenated so no literal secret token sits in source).
    assert.ok(auditSyntheticText("key=" + "sk-" + "abcdefghijklmno").length > 0);

    // Real marketplace name inside an order_fees job must be rejected so no real fee is ever stated as a fact.
    const badFeeJob = {
      id: "999-bad-fee",
      kind: "order_fees",
      given: { shop: { name: "ดอกฝัน แฮนด์เมด (สมมติ)" }, feeSchedule: { platformName: "Shopee", rates: [] } },
    };
    assert.ok(auditJobSyntheticData(badFeeJob).some((v) => v.includes("real marketplace")));
  });
});

describe("every job, test answer, and README passes the synthetic-data audit", () => {
  const all = loadAllJobs(JOBS_DIR);

  it("finds zero real-looking personal or business data across all jobs and answers", () => {
    const violations = [];
    for (const { job, answers } of all) {
      violations.push(...auditJobSyntheticData(job, answers));
    }
    assert.deepEqual(violations, []);
  });

  it("ensures every order_fees job supplies its own synthetic fee schedule and never cites real marketplaces", () => {
    const feeJobs = all.filter(({ job }) => job.kind === "order_fees");
    assert.equal(feeJobs.length, 10);
    for (const { job } of feeJobs) {
      assert.ok(Array.isArray(job.given.feeSchedule?.rates) && job.given.feeSchedule.rates.length > 0, `${job.id} needs feeSchedule.rates`);
    }
  });

  it("finds zero real-looking personal or business data in tools/shop-tests/README.md", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    assert.deepEqual(auditSyntheticText(readme, "README.md"), []);
  });
});
