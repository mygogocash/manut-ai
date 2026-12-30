import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import { BEFORE_FEATURES, isModelFeature, MODEL_FEATURES, type ModelFeature } from "../src/model-features";
import { callModel, callModelNamed, featureView, streamModel } from "../src/model-gateway";
import { HOLD_TTL_MS, type FeatureShares, type MeterRecord } from "../src/model-meter";
import type { ChatRequest, ChatResult } from "../src/model-provider";
import { tenantCall, tenantDelete, tenantExport, tenantStub } from "../src/tenant-data";

// The meter by feature (item 304f) against the real TenantObject in workerd: each call names what made it, from a closed
// list a caller cannot step outside; a month's shares always add up to its whole, whichever way its calls end; and a month
// or a record written before features were counted reads as `before_features`, never dropped and never moved.

const bindings = env as unknown as Env;
/// 10:00 on 23 November 2026 in Bangkok.
const NOW = Date.UTC(2026, 10, 23, 3, 0, 0);
const MONTH = "2026-11";

let counter = 0;
const fresh = (label: string) => `model:feature-${label}-${Date.now()}-${counter++}`;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const request: ChatRequest = { model: "claude-sonnet-5-5", messages: [{ role: "user", content: "hello" }], maxOutputTokens: 100 };

function scripted() {
  const provider = {
    id: "scripted",
    missing: null,
    calls: 0,
    async complete(): Promise<ChatResult> {
      provider.calls++;
      return { text: "ok", stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 100 } };
    },
  };
  return provider;
}

async function meter<T = Record<string, unknown>>(tenant: string, path: string, body: Record<string, unknown>) {
  const response = await tenantCall(bindings, tenant, path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-model": "1" },
    body: JSON.stringify({ tenant, ...body }),
  });
  return { status: response.status, body: (await response.json()) as T };
}

async function reserve(tenant: string, feature: unknown, worstMillisatang: number, nowMs = NOW) {
  return meter<{ callId: string; error?: string }>(tenant, "/model/reserve",
    { model: "claude-sonnet-5-5", feature, member: "manut", worstMillisatang, defaultCapSatang: 20_000, nowMs });
}

type Totals = { spentMillisatang: number; ok: number; failed: number; unreadable: number; abandoned: number; features: FeatureShares };
type Usage = { totals: Totals; holds: unknown[]; calls: MeterRecord[] };

async function usage(tenant: string): Promise<Usage> {
  const response = await tenantCall(bindings, tenant, `/model/usage?tenant=${encodeURIComponent(tenant)}&month=${MONTH}`);
  expect(response.status).toBe(200);
  return (await response.json()) as Usage;
}

/// The month as stored, not as read: the shares a write left beside the whole.
async function stored(tenant: string): Promise<{ spentMillisatang: number; ok: number; failed: number; unreadable: number;
  abandoned: number; features?: FeatureShares } | undefined> {
  return runInDurableObject(tenantStub(bindings, tenant), (_instance, state) =>
    state.storage.kv.get(`model-month:${encodeURIComponent(tenant)}:${MONTH}`));
}

/// The month's shares add up to its whole: spend and the calls that ended, as read, and as stored unless the month was
/// put there by hand as a Worker from before would leave it (`asStored: false`).
async function addsUp(tenant: string, { asStored = true } = {}): Promise<Totals> {
  const { totals } = await usage(tenant);
  const shares = Object.values(totals.features);
  const ended = totals.ok + totals.failed + totals.unreadable + totals.abandoned;
  expect(shares.reduce((sum, share) => sum + share!.spentMillisatang, 0)).toBe(totals.spentMillisatang);
  expect(shares.reduce((sum, share) => sum + share!.calls, 0)).toBe(ended);
  const kept = asStored ? await stored(tenant) : undefined;
  if (kept) {
    const keptShares = Object.values(kept.features ?? {});
    expect(keptShares.reduce((sum, share) => sum + share!.spentMillisatang, 0)).toBe(kept.spentMillisatang);
    expect(keptShares.reduce((sum, share) => sum + share!.calls, 0)).toBe(kept.ok + kept.failed + kept.unreadable + kept.abandoned);
  }
  return totals;
}

describe("the list of features", () => {
  it("names every caller once, and takes nothing else, before_features included", () => {
    expect(new Set(MODEL_FEATURES).size).toBe(MODEL_FEATURES.length);
    for (const feature of MODEL_FEATURES) expect(isModelFeature(feature)).toBe(true);
    for (const other of [BEFORE_FEATURES, "other", "", "Manut_chat", " manut_chat", null, undefined, 1, ["manut_chat"], {}]) {
      expect(isModelFeature(other), String(other)).toBe(false);
    }
  });
});

describe("a caller without a feature", () => {
  it("does not compile, and a caller that casts round it is refused before anything is held or sent", async () => {
    const tenant = fresh("no-feature");
    const provider = scripted();
    // @ts-expect-error A caller of the gateway must name its feature; a call without one is a type error.
    expect(await callModel(bindings, tenant, request, { provider, now: () => NOW }))
      .toEqual({ ok: false, status: 400, error: "invalid_request" });
    for (const feature of [undefined, "other", BEFORE_FEATURES, ""]) {
      const named = feature as unknown as ModelFeature;
      expect(await callModel(bindings, tenant, named, "manut", request, { provider, now: () => NOW }), String(feature))
        .toEqual({ ok: false, status: 400, error: "invalid_request" });
      expect(await callModelNamed(bindings, tenant, named, "manut", request, { provider, now: () => NOW, requestKey: "no-feature-key-000001" }))
        .toEqual({ ok: false, status: 400, error: "invalid_request" });
      expect(await streamModel(bindings, tenant, named, "manut", request, { provider, now: () => NOW }))
        .toEqual({ ok: false, status: 400, error: "invalid_request" });
    }
    expect(provider.calls).toBe(0);
    const read = await usage(tenant);
    expect(read.holds).toEqual([]);
    expect(read.calls).toEqual([]);
  });

  it("is refused by the meter itself: no feature, one off the list, or before_features", async () => {
    const tenant = fresh("meter-refuses");
    for (const feature of [undefined, null, "other", BEFORE_FEATURES, "", 7]) {
      expect((await reserve(tenant, feature, 1_000)).status, String(feature)).toBe(400);
    }
    expect((await usage(tenant)).holds).toEqual([]);
    expect((await reserve(tenant, "buddy_chat", 1_000)).status).toBe(200);
  });
});

describe("a month's total by feature", () => {
  it("adds up after a settle, a release, a worst-case settle, an abandonment and a second settle refused", async () => {
    const tenant = fresh("adds-up");

    // A settle at the provider's count.
    const settled = (await reserve(tenant, "buddy_chat", 9_000)).body.callId;
    expect((await meter(tenant, "/model/settle", { callId: settled, inputTokens: 10, outputTokens: 10, millisatang: 4_200,
      nowMs: NOW })).status).toBe(200);
    expect((await addsUp(tenant)).features).toEqual({ buddy_chat: { spentMillisatang: 4_200, calls: 1 } });

    // A release: a call, nothing charged.
    const released = (await reserve(tenant, "team_work", 5_000)).body.callId;
    expect((await meter(tenant, "/model/release", { callId: released, nowMs: NOW })).status).toBe(200);
    expect((await addsUp(tenant)).features).toEqual({ buddy_chat: { spentMillisatang: 4_200, calls: 1 },
      team_work: { spentMillisatang: 0, calls: 1 } });

    // A worst-case settle: the provider answered but its usage could not be read.
    const unread = (await reserve(tenant, "buddy_stream", 7_000)).body.callId;
    expect((await meter(tenant, "/model/settle", { callId: unread, unreadable: true, nowMs: NOW })).status).toBe(200);
    expect((await addsUp(tenant)).features.buddy_stream).toEqual({ spentMillisatang: 7_000, calls: 1 });

    // A second settle of the same call is refused, and changes nothing.
    const before = await usage(tenant);
    expect(await meter(tenant, "/model/settle", { callId: settled, inputTokens: 10, outputTokens: 10, millisatang: 4_200, nowMs: NOW }))
      .toEqual({ status: 409, body: { error: "not_reserved" } });
    expect(await meter(tenant, "/model/release", { callId: unread, nowMs: NOW })).toEqual({ status: 409, body: { error: "not_reserved" } });
    expect((await addsUp(tenant)).features).toEqual(before.totals.features);

    // An abandoned hold, closed by the next write after it expired, at its worst case, in its own feature.
    await reserve(tenant, "daily_summary", 3_000);
    expect((await reserve(tenant, "manut_chat", 1_000, NOW + HOLD_TTL_MS + 1)).status).toBe(200);
    const totals = await addsUp(tenant);
    expect(totals.abandoned).toBe(1);
    expect(totals.features.daily_summary).toEqual({ spentMillisatang: 3_000, calls: 1 });
    expect(totals.spentMillisatang).toBe(4_200 + 7_000 + 3_000);

    // Each record names its feature.
    expect((await usage(tenant)).calls.map((call) => [call.feature, call.outcome]).sort()).toEqual([
      ["buddy_chat", "ok"], ["buddy_stream", "unreadable"], ["daily_summary", "abandoned"], ["team_work", "failed"]]);
  });

  it("counts a call through the gateway in the feature its caller named", async () => {
    const tenant = fresh("gateway");
    for (const feature of ["manut_chat", "buddy_routine", "manut_chat"] as const) {
      expect((await callModel(bindings, tenant, feature, "manut", request, { provider: scripted(), now: () => NOW })).ok).toBe(true);
    }
    const totals = await addsUp(tenant);
    expect(Object.keys(totals.features).sort()).toEqual(["buddy_routine", "manut_chat"]);
    expect(totals.features.manut_chat!.calls).toBe(2);
    expect(totals.features.buddy_routine!.calls).toBe(1);
  });

  it("is shown in the list's order with before_features last, each share rounded up and kept exact beside it", () => {
    expect(featureView({ before_features: { spentMillisatang: 1, calls: 1 }, team_work: { spentMillisatang: 1_500, calls: 2 },
      manut_chat: { spentMillisatang: 0, calls: 1 } })).toEqual([
      { feature: "manut_chat", spentSatang: 0, spentMillisatang: 0, calls: 1 },
      { feature: "team_work", spentSatang: 2, spentMillisatang: 1_500, calls: 2 },
      { feature: "before_features", spentSatang: 1, spentMillisatang: 1, calls: 1 },
    ]);
    expect(featureView({})).toEqual([]);
  });
});

describe("a month and its records from before features", () => {
  it("read as before_features, never dropped and never moved, and a new call adds its own feature beside them", async () => {
    const tenant = fresh("old");
    const enc = encodeURIComponent(tenant);
    // As the meter wrote them before item 304f: a month with no shares, a record and a hold with no feature.
    await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
      state.storage.kv.put(`model-month:${enc}:${MONTH}`, { month: MONTH, spentMillisatang: 9_000, ok: 2, failed: 1, unreadable: 0,
        abandoned: 0, refused: 3, inputTokens: 50, outputTokens: 50, capSatang: 20_000 });
      state.storage.kv.put(`model-call:${enc}:${MONTH}:call-old`, { id: "call-old", at: new Date(NOW).toISOString(),
        model: "claude-sonnet-5-5", inputTokens: 50, outputTokens: 50, millisatang: 9_000, satang: 9, outcome: "ok" });
      state.storage.kv.put(`model-hold:${enc}:call-held-old`, { callId: "call-held-old", month: MONTH, model: "claude-sonnet-5-5",
        worstMillisatang: 2_000, at: NOW, expiresAt: NOW + HOLD_TTL_MS });
    });

    let read = await usage(tenant);
    expect(read.totals.features).toEqual({ before_features: { spentMillisatang: 9_000, calls: 3 } });
    expect(read.calls).toEqual([expect.objectContaining({ id: "call-old", feature: "before_features" })]);
    // A read never writes: the stored month still has no shares.
    expect((await stored(tenant))?.features).toBeUndefined();

    // A new call keeps what came before as it was and adds its own share beside it.
    const callId = (await reserve(tenant, "buddy_chat", 5_000)).body.callId;
    expect((await meter(tenant, "/model/settle", { callId, inputTokens: 1, outputTokens: 1, millisatang: 1_000, nowMs: NOW })).status)
      .toBe(200);
    // The hold from before settles too, as before_features, not as any feature it was not.
    expect((await meter(tenant, "/model/settle", { callId: "call-held-old", inputTokens: 1, outputTokens: 1, millisatang: 500,
      nowMs: NOW })).status).toBe(200);
    const totals = await addsUp(tenant);
    expect(totals.features).toEqual({ buddy_chat: { spentMillisatang: 1_000, calls: 1 },
      before_features: { spentMillisatang: 9_500, calls: 4 } });
    expect((await stored(tenant))?.features).toEqual(totals.features);
    read = await usage(tenant);
    expect(read.calls.find((call) => call.id === "call-held-old")?.feature).toBe("before_features");

    // The export reads them the same way.
    const exported = (await (await tenantExport(bindings, tenant)).json()) as { model: { months: Totals[]; calls: MeterRecord[] } };
    expect(exported.model.months[0]!.features).toEqual(totals.features);
    expect(exported.model.calls.find((call) => call.id === "call-old")?.feature).toBe("before_features");
  });

  it("reads whatever of the whole is in no share as before_features, so a month a Worker from before wrote to still adds up", async () => {
    const tenant = fresh("rollback");
    await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
      state.storage.kv.put(`model-month:${encodeURIComponent(tenant)}:${MONTH}`, { month: MONTH, spentMillisatang: 7_000, ok: 3,
        failed: 0, unreadable: 0, abandoned: 0, refused: 0, inputTokens: 0, outputTokens: 0,
        // A share under a name that is not on the list is not read as any feature on it.
        features: { manut_chat: { spentMillisatang: 4_000, calls: 1 }, retired_feature: { spentMillisatang: 1_000, calls: 1 } } });
    });
    expect((await addsUp(tenant, { asStored: false })).features).toEqual({ manut_chat: { spentMillisatang: 4_000, calls: 1 },
      before_features: { spentMillisatang: 3_000, calls: 2 } });
    // The next settle writes the shares that read, so the month as stored adds up again.
    const callId = (await reserve(tenant, "manut_chat", 2_000)).body.callId;
    expect((await meter(tenant, "/model/settle", { callId, inputTokens: 1, outputTokens: 1, millisatang: 1_000, nowMs: NOW })).status)
      .toBe(200);
    expect((await addsUp(tenant)).features).toEqual({ manut_chat: { spentMillisatang: 5_000, calls: 2 },
      before_features: { spentMillisatang: 3_000, calls: 2 } });
  });
});

describe("the wipe", () => {
  it("takes the shares with the month and the records, and leaves no feature behind", async () => {
    const tenant = fresh("wipe");
    expect((await callModel(bindings, tenant, "buddy_chat", "manut", request, { provider: scripted(), now: () => NOW })).ok).toBe(true);
    await reserve(tenant, "team_work", 1_000);
    expect(Object.keys((await usage(tenant)).totals.features)).toEqual(["buddy_chat"]);

    expect((await tenantDelete(bindings, tenant)).status).toBe(200);
    await runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "model-" })).keys()]).toEqual([]);
    });
    const after = await usage(tenant);
    expect(after.totals.features).toEqual({});
    expect(after.calls).toEqual([]);
    expect(after.holds).toEqual([]);
  });
});
