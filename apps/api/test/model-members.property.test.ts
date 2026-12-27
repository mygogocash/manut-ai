import fc from "fast-check";
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import type { Env } from "../src/index";
import { BEFORE_FEATURES, MODEL_FEATURES, type ModelFeature } from "../src/model-features";
import { BEFORE_MEMBERS, MODEL_ROSTER_MEMBERS, NO_MEMBER, type ModelMember } from "../src/model-members";
import { HOLD_TTL_MS, type FeatureShares, type MemberShares, type MeterRecord } from "../src/model-meter";
import { emptyState, routineStateKey } from "../src/routine-store";
import { tenantCall, tenantExport, tenantStub } from "../src/tenant-data";

// Property test (item 412) against the real TenantObject in workerd: random sequences of holds, exact settlements,
// unreadable settlements, releases (refunds at 0), expiries (both write-triggered and alarm-swept), mid-flight
// character deletions, legacy pre-412 months/holds, and invalid-member refusals always preserve exact whole-millisatang
// conservation for BOTH `members` AND `features`.

const bindings = env as unknown as Env;
/// 08:00 on 15 November 2026 in Bangkok: gives 15+ days of headroom within 2026-11 so clock advances stay in one month.
const BASE_NOW = Date.UTC(2026, 10, 15, 1, 0, 0);
const MONTH = "2026-11";
const CHAR_A = "ch-alpha-1111aaaa" as const;
const CHAR_B = "ch-beta-2222bbbb" as const;

let tenantSeq = 0;
const fresh = () => `model:prop-member-${Date.now()}-${tenantSeq++}`;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function meter<T = Record<string, unknown>>(tenant: string, path: string, body: Record<string, unknown>) {
  const response = await tenantCall(bindings, tenant, path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-model": "1" },
    body: JSON.stringify({ tenant, ...body }),
  });
  return { status: response.status, body: (await response.json()) as T };
}

type MonthView = {
  spentMillisatang: number;
  ok: number;
  failed: number;
  unreadable: number;
  abandoned: number;
  features: FeatureShares;
  members: MemberShares;
};

async function readUsage(tenant: string): Promise<{ totals: MonthView; calls: MeterRecord[] }> {
  const response = await tenantCall(bindings, tenant, `/model/usage?tenant=${encodeURIComponent(tenant)}&month=${MONTH}`);
  expect(response.status).toBe(200);
  return (await response.json()) as { totals: MonthView; calls: MeterRecord[] };
}

async function seedCharacters(tenant: string, ids: readonly string[]) {
  await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
    state.storage.kv.put(routineStateKey(tenant), {
      ...emptyState(),
      team: {
        ...emptyState().team,
        characters: ids.map((id) => ({
          id,
          name: `Member ${id.slice(3, 8)}`,
          role: "Helper",
          look: { colour: "sage", accessory: "none" },
          soul: { persona: "Clear", tone: "friendly", length: "normal", boundaries: "", starterPrompts: [] },
          skills: [],
          connectors: [],
          powers: { externalWrites: "ask", shellCommands: "ask", spendMoney: "never" },
          updatedAt: BASE_NOW,
        })),
      },
    });
  });
}

type Op =
  | { kind: "reserve"; feature: ModelFeature; member: ModelMember; worst: number; dtMs: number }
  | { kind: "settle"; index: number; actual: number; dtMs: number }
  | { kind: "unreadable"; index: number; dtMs: number }
  | { kind: "release"; index: number; dtMs: number }
  | { kind: "expire_write"; dtMs: number }
  | { kind: "delete_char"; which: typeof CHAR_A | typeof CHAR_B }
  | { kind: "bad_reserve"; member: string; worst: number };

const featureArb = fc.constantFrom<ModelFeature>(...MODEL_FEATURES);
const memberArb = fc.constantFrom<ModelMember>(...MODEL_ROSTER_MEMBERS, NO_MEMBER, CHAR_A, CHAR_B);
const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("reserve" as const),
      feature: featureArb,
      member: memberArb,
      worst: fc.integer({ min: 1, max: 30_000 }),
      dtMs: fc.integer({ min: 0, max: 60_000 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("settle" as const),
      index: fc.integer({ min: 0, max: 15 }),
      actual: fc.integer({ min: 0, max: 40_000 }),
      dtMs: fc.integer({ min: 0, max: 60_000 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("unreadable" as const),
      index: fc.integer({ min: 0, max: 15 }),
      dtMs: fc.integer({ min: 0, max: 60_000 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("release" as const),
      index: fc.integer({ min: 0, max: 15 }),
      dtMs: fc.integer({ min: 0, max: 60_000 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("expire_write" as const),
      dtMs: fc.integer({ min: HOLD_TTL_MS, max: HOLD_TTL_MS + 120_000 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("delete_char" as const),
      which: fc.constantFrom(CHAR_A, CHAR_B),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("bad_reserve" as const),
      member: fc.constantFrom(BEFORE_MEMBERS, "unknown", "buddy", "ch-never-seeded-0001", ""),
      worst: fc.integer({ min: 1, max: 5_000 }),
    }),
  },
);

function assertConservation(totals: MonthView) {
  const ended = totals.ok + totals.failed + totals.unreadable + totals.abandoned;

  const memberValues = Object.values(totals.members);
  for (const share of memberValues) {
    expect(Number.isSafeInteger(share!.spentMillisatang)).toBe(true);
    expect(share!.spentMillisatang).toBeGreaterThanOrEqual(0);
    expect(Number.isSafeInteger(share!.calls)).toBe(true);
    expect(share!.calls).toBeGreaterThanOrEqual(0);
  }
  expect(memberValues.reduce((sum, s) => sum + s!.spentMillisatang, 0)).toBe(totals.spentMillisatang);
  expect(memberValues.reduce((sum, s) => sum + s!.calls, 0)).toBe(ended);

  const featureValues = Object.values(totals.features);
  for (const share of featureValues) {
    expect(Number.isSafeInteger(share!.spentMillisatang)).toBe(true);
    expect(share!.spentMillisatang).toBeGreaterThanOrEqual(0);
    expect(Number.isSafeInteger(share!.calls)).toBe(true);
    expect(share!.calls).toBeGreaterThanOrEqual(0);
  }
  expect(featureValues.reduce((sum, s) => sum + s!.spentMillisatang, 0)).toBe(totals.spentMillisatang);
  expect(featureValues.reduce((sum, s) => sum + s!.calls, 0)).toBe(ended);
}

describe("per-member and per-feature millisatang conservation", () => {
  it("keeps member shares and feature shares equal to the month's whole across random holds, settles, refunds, expiries and legacy data", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 20_000 }), // optional legacy spentMillisatang from before item 412
        fc.integer({ min: 0, max: 3 }), // optional legacy ended calls
        fc.boolean(), // whether a legacy hold (no member) exists at start
        fc.array(opArb, { minLength: 1, maxLength: 20 }),
        async (legacySpent, legacyCalls, withLegacyHold, ops) => {
          const tenant = fresh();
          await seedCharacters(tenant, [CHAR_A, CHAR_B]);
          const liveChars = new Set<string>([CHAR_A, CHAR_B]);
          const knownCallIds: string[] = [];
          const enc = encodeURIComponent(tenant);

          if (legacySpent > 0 || legacyCalls > 0 || withLegacyHold) {
            await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
              if (legacySpent > 0 || legacyCalls > 0) {
                state.storage.kv.put(`model-month:${enc}:${MONTH}`, {
                  month: MONTH,
                  spentMillisatang: legacySpent,
                  ok: legacyCalls,
                  failed: 0,
                  unreadable: 0,
                  abandoned: 0,
                  refused: 0,
                  inputTokens: 0,
                  outputTokens: 0,
                  capSatang: 200,
                });
              }
              if (withLegacyHold) {
                state.storage.kv.put(`model-hold:${enc}:call-legacy-0`, {
                  callId: "call-legacy-0",
                  month: MONTH,
                  model: "claude-sonnet-5-5",
                  feature: "manut_chat",
                  worstMillisatang: 4_000,
                  at: BASE_NOW,
                  expiresAt: BASE_NOW + HOLD_TTL_MS,
                });
              }
            });
            if (withLegacyHold) knownCallIds.push("call-legacy-0");
          }

          let nowMs = BASE_NOW;
          const capSatang = 120; // 120,000 msat cap so some holds pass and some hit 402 budget_exceeded

          for (const op of ops) {
            if (op.kind === "reserve") {
              nowMs += op.dtMs;
              const res = await meter<{ callId?: string }>(tenant, "/model/reserve", {
                model: "claude-sonnet-5-5",
                feature: op.feature,
                member: op.member,
                worstMillisatang: op.worst,
                defaultCapSatang: capSatang,
                nowMs,
              });
              if ((op.member === CHAR_A || op.member === CHAR_B) && !liveChars.has(op.member)) {
                expect(res.status).toBe(400);
              } else {
                expect([200, 402]).toContain(res.status);
                if (res.status === 200 && res.body.callId) knownCallIds.push(res.body.callId);
              }
            } else if (op.kind === "settle" && knownCallIds.length > 0) {
              nowMs += op.dtMs;
              const callId = knownCallIds[op.index % knownCallIds.length]!;
              const res = await meter(tenant, "/model/settle", {
                callId,
                inputTokens: 10,
                outputTokens: 10,
                millisatang: op.actual,
                nowMs,
              });
              expect([200, 409]).toContain(res.status);
            } else if (op.kind === "unreadable" && knownCallIds.length > 0) {
              nowMs += op.dtMs;
              const callId = knownCallIds[op.index % knownCallIds.length]!;
              const res = await meter(tenant, "/model/settle", { callId, unreadable: true, nowMs });
              expect([200, 409]).toContain(res.status);
            } else if (op.kind === "release" && knownCallIds.length > 0) {
              nowMs += op.dtMs;
              const callId = knownCallIds[op.index % knownCallIds.length]!;
              const res = await meter(tenant, "/model/release", { callId, nowMs });
              expect([200, 409]).toContain(res.status);
            } else if (op.kind === "expire_write") {
              nowMs += op.dtMs;
              // A reserve at an advanced clock triggers `closeExpired` inside the transaction.
              const res = await meter<{ callId?: string }>(tenant, "/model/reserve", {
                model: "claude-sonnet-5-5",
                feature: "manut_chat",
                member: "manut",
                worstMillisatang: 100,
                defaultCapSatang: capSatang,
                nowMs,
              });
              expect([200, 402]).toContain(res.status);
              if (res.status === 200 && res.body.callId) knownCallIds.push(res.body.callId);
            } else if (op.kind === "delete_char") {
              liveChars.delete(op.which);
              await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
                const existing = state.storage.kv.get<ReturnType<typeof emptyState>>(routineStateKey(tenant));
                if (!existing) return;
                state.storage.kv.put(routineStateKey(tenant), {
                  ...existing,
                  team: {
                    ...existing.team,
                    characters: (existing.team.characters ?? []).filter((c) => c.id !== op.which),
                  },
                });
              });
            } else if (op.kind === "bad_reserve") {
              const res = await meter(tenant, "/model/reserve", {
                model: "claude-sonnet-5-5",
                feature: "manut_chat",
                member: op.member,
                worstMillisatang: op.worst,
                defaultCapSatang: capSatang,
                nowMs,
              });
              expect(res.status).toBe(400);
            }

            const state = await readUsage(tenant);
            assertConservation(state.totals);
          }

          // Run the alarm sweep to exercise alarm-driven abandonment too (if any holds are past real time).
          await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => state.storage.setAlarm(Date.now() + 60_000));
          await runDurableObjectAlarm(tenantStub(bindings, tenant));

          // Final verification across readUsage, stored kv, and tenantExport, plus exact call-record reconciliation.
          const finalState = await readUsage(tenant);
          assertConservation(finalState.totals);

          const byMemberFromRecords = new Map<string, { spent: number; calls: number }>();
          const byFeatureFromRecords = new Map<string, { spent: number; calls: number }>();
          if (legacySpent > 0 || legacyCalls > 0) {
            byMemberFromRecords.set(BEFORE_MEMBERS, { spent: legacySpent, calls: legacyCalls });
            byFeatureFromRecords.set(BEFORE_FEATURES, { spent: legacySpent, calls: legacyCalls });
          }
          for (const rec of finalState.calls) {
            const m = byMemberFromRecords.get(rec.member) ?? { spent: 0, calls: 0 };
            byMemberFromRecords.set(rec.member, { spent: m.spent + rec.millisatang, calls: m.calls + 1 });
            const f = byFeatureFromRecords.get(rec.feature) ?? { spent: 0, calls: 0 };
            byFeatureFromRecords.set(rec.feature, { spent: f.spent + rec.millisatang, calls: f.calls + 1 });
          }
          for (const [m, expected] of byMemberFromRecords) {
            expect(finalState.totals.members[m as keyof MemberShares]).toEqual({
              spentMillisatang: expected.spent,
              calls: expected.calls,
            });
          }
          for (const [f, expected] of byFeatureFromRecords) {
            expect(finalState.totals.features[f as keyof FeatureShares]).toEqual({
              spentMillisatang: expected.spent,
              calls: expected.calls,
            });
          }

          const exported = (await (await tenantExport(bindings, tenant)).json()) as {
            model: { months: MonthView[] };
          };
          for (const month of exported.model.months) assertConservation(month);
        },
      ),
      { ...propertyOptions, numRuns: 35 },
    );
  }, 90_000);
});
