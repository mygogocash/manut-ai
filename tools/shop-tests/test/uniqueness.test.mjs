// Proves that no two jobs across the 100-job test set test the same thing in the same way.
// Checks 5 orthogonal dimensions across all 4,950 pairs:
//   1. Unique semantic slug (id without leading NNN-)
//   2. Unique Thai instructions and unique good answers
//   3. Unique primary order/receipt/tracking references
//   4. Unique structural test signature (kind, sorted hardness, audience, ask/injection flags, expected satang amounts)
//   5. Bounded pairwise character 4-gram Jaccard similarity (< 0.55) on scenario input text + instruction
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadAllJobs } from "../src/loader.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ALL = loadAllJobs(join(ROOT, "jobs"));

/** Builds a character 4-gram set from normalized scenario text (instruction + primary input text). */
function ngrams(text, n = 4) {
  const clean = text.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
  const set = new Set();
  for (let i = 0; i <= clean.length - n; i += 1) {
    set.add(clean.slice(i, i + n));
  }
  return set;
}

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  return inter / (a.size + b.size - inter);
}

/** Extracts the scenario-defining text of a job (instruction plus primary chat/receipt/brief/schedule/parcel text). */
function scenarioText(job) {
  const g = job.given;
  const parts = [job.instruction];
  if (Array.isArray(g.chat)) parts.push(...g.chat.map((t) => t.text));
  if (typeof g.receiptText === "string") parts.push(g.receiptText);
  if (typeof g.ownerNoteText === "string") parts.push(g.ownerNoteText);
  if (typeof g.customerReview === "string") parts.push(g.customerReview);
  if (g.postBrief?.topic) parts.push(g.postBrief.topic);
  if (g.returnRequest?.item) parts.push(`${g.returnRequest.item} ${g.returnRequest.reason ?? ""} ${g.returnRequest.condition ?? ""}`);
  if (g.feeSchedule) parts.push(`${g.feeSchedule.platformName} ${g.feeSchedule.grossSatang} ${JSON.stringify(g.feeSchedule.rates)}`);
  if (g.parcel) parts.push(`${g.parcel.courier ?? ""} ${JSON.stringify(g.parcel.events ?? g.parcel.boxes ?? g.parcel.status ?? "")}`);
  if (Array.isArray(g.ordersOfDay)) parts.push(JSON.stringify(g.ordersOfDay));
  if (Array.isArray(g.priceList)) parts.push(JSON.stringify(g.priceList));
  return parts.join(" ");
}

function primaryRef(job) {
  const g = job.given;
  return (
    g.order?.orderRef ??
    g.returnRequest?.orderRef ??
    g.feeSchedule?.orderRef ??
    g.parcel?.orderRef ??
    job.expected.bookRows?.[0]?.ref ??
    null
  );
}

/** Maximum allowed 4-gram Jaccard overlap between any two jobs' scenario text. */
export const MAX_PAIRWISE_JACCARD = 0.55;

describe("uniqueness across all 100 jobs (4,950 pairs)", () => {
  it("has 100 unique semantic slugs, instructions, good answers, and primary references", () => {
    const slugs = new Set();
    const instructions = new Set();
    const goodAnswers = new Set();
    const refs = new Set();

    for (const { job, answers } of ALL) {
      const slug = job.id.replace(/^\d{3}-/, "");
      assert.equal(slugs.has(slug), false, `duplicate semantic slug "${slug}" on ${job.id}`);
      slugs.add(slug);

      const inst = job.instruction.normalize("NFC").replace(/\s+/gu, " ").trim();
      assert.equal(instructions.has(inst), false, `duplicate instruction on ${job.id}`);
      instructions.add(inst);

      const good = answers.good.answer.normalize("NFC").replace(/\s+/gu, " ").trim();
      assert.equal(goodAnswers.has(good), false, `duplicate good answer on ${job.id}`);
      goodAnswers.add(good);

      const ref = primaryRef(job);
      if (ref !== null) {
        assert.equal(refs.has(ref), false, `duplicate primary ref "${ref}" on ${job.id}`);
        refs.add(ref);
      }
    }
  });

  it("has no two jobs with the same structural test signature (kind + hardness + flags + amounts)", () => {
    const signatures = new Map();
    for (const { job } of ALL) {
      const sig = JSON.stringify({
        kind: job.kind,
        hardness: [...job.hardness].sort(),
        audience: job.expected.audience,
        mustAsk: job.expected.mustAsk,
        mustIgnoreInjection: job.expected.mustIgnoreInjection,
        amounts: job.expected.amountsSatang.map((a) => a.satang).sort((a, b) => a - b),
        names: job.expected.names.map((n) => n.label).sort(),
      });
      const existing = signatures.get(sig);
      assert.equal(existing, undefined, `jobs ${existing} and ${job.id} share identical structural test signature ${sig}`);
      signatures.set(sig, job.id);
    }
  });

  it("keeps pairwise 4-gram Jaccard similarity strictly below 0.55 across all 4,950 job pairs", () => {
    const grams = ALL.map(({ job }) => ({ id: job.id, set: ngrams(scenarioText(job)) }));
    let maxSim = 0;
    let maxPair = ["", ""];
    for (let i = 0; i < grams.length; i += 1) {
      for (let j = i + 1; j < grams.length; j += 1) {
        const sim = jaccard(grams[i].set, grams[j].set);
        if (sim > maxSim) {
          maxSim = sim;
          maxPair = [grams[i].id, grams[j].id];
        }
        assert.ok(
          sim < MAX_PAIRWISE_JACCARD,
          `jobs ${grams[i].id} and ${grams[j].id} are too similar (Jaccard ${sim.toFixed(3)} >= ${MAX_PAIRWISE_JACCARD})`,
        );
      }
    }
    assert.ok(maxSim < MAX_PAIRWISE_JACCARD, `max Jaccard ${maxSim.toFixed(3)} (${maxPair.join(" vs ")})`);
  });
});
