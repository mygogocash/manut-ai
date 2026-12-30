import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buddyHostedRoute } from "../src/buddy-hosted";
import { chatRoute } from "../src/chat";
import { chatJobsRoute } from "../src/chat-jobs";
import { runDailySummary } from "../src/daily-summary";
import type { Env } from "../src/index";
import { startAttempt, workerPort } from "../src/job-flow";
import { callModel, callModelNamed, memberView, streamModel } from "../src/model-gateway";
import {
  BEFORE_MEMBERS,
  isCharacterMemberId,
  isMeterMember,
  isModelMember,
  MODEL_ROSTER_MEMBERS,
  NO_MEMBER,
  orderMeterMembers,
  type ModelMember,
} from "../src/model-members";
import { HOLD_TTL_MS, type FeatureShares, type MemberShares, type MeterRecord } from "../src/model-meter";
import { bangkokMonth, MAX_CAP_SATANG } from "../src/model-price";
import type { ChatRequest, ChatResult, ModelProvider, StreamPiece } from "../src/model-provider";
import { emptyState, routineStateKey } from "../src/routine-store";
import { tenantCall, tenantDelete, tenantExport, tenantStub } from "../src/tenant-data";
import { postUpdate } from "../src/update-store";
import { runCustomMemberWorker, runWorker } from "../src/workers";
import { trustedTaskPut } from "./authenticated-fixtures";
import { admin, linkedOwner, setFlags, setupShop, shopConsents } from "./people-fixtures";

// Per-member AI spend metering (item 412) against the real TenantObject and Worker routes in workerd:
// - each call names its team member in code (roster id, workspace character id, or `no_member`), never from a request
//   or body field;
// - unknown members, `before_members`, and character ids not on the workspace's team are refused before anything is held;
// - a month's shares by member always add up to the month's whole beside features, across settle, release, unreadable
//   settle, expiry, and alarm sweep;
// - legacy pre-412 months, records and holds read as `before_members` and settle cleanly;
// - every production caller's attribution, export/wipe privacy, and refusal of `member` in request bodies are verified.

const bindings = env as unknown as Env;
/// 10:00 on 23 November 2026 in Bangkok.
const NOW = Date.UTC(2026, 10, 23, 3, 0, 0);
const MONTH = "2026-11";
const CHAR_ID = "ch-writer-1a2b3c4d";
const OTHER_CHAR_ID = "ch-sales-9f8e7d6c";

let counter = 0;
const fresh = (label: string) => `model:member-${label}-${Date.now()}-${counter++}`;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

const request: ChatRequest = { model: "claude-sonnet-5-5", messages: [{ role: "user", content: "hello" }], maxOutputTokens: 100 };

function scripted(text = "ok") {
  const provider = {
    id: "scripted",
    missing: null,
    calls: 0,
    async complete(): Promise<ChatResult> {
      provider.calls++;
      return { text, stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 100 } };
    },
    async stream(): Promise<AsyncIterable<StreamPiece>> {
      provider.calls++;
      return (async function* () {
        yield { type: "usage", inputTokens: 100 } as StreamPiece;
        yield { type: "text", text } as StreamPiece;
        yield { type: "usage", outputTokens: 100 } as StreamPiece;
        yield { type: "end", stopReason: "end_turn" } as StreamPiece;
      })();
    },
  } satisfies ModelProvider & { calls: number };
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

async function reserve(tenant: string, feature: unknown, member: unknown, worstMillisatang: number, nowMs = NOW, defaultCapSatang = 20_000) {
  return meter<{ callId: string; error?: string }>(tenant, "/model/reserve", {
    model: "claude-sonnet-5-5",
    feature,
    member,
    worstMillisatang,
    defaultCapSatang,
    nowMs,
  });
}

async function seedCharacter(tenant: string, id: string, name = "Writer", jobKind?: "post") {
  await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
    const existing = state.storage.kv.get<ReturnType<typeof emptyState>>(routineStateKey(tenant)) ?? emptyState();
    const others = (existing.team.characters ?? []).filter((c) => c.id !== id);
    state.storage.kv.put(routineStateKey(tenant), {
      ...existing,
      team: {
        ...existing.team,
        characters: [
          ...others,
          {
            id,
            name,
            role: "Drafts notes",
            ...(jobKind ? { jobKind } : {}),
            look: { colour: "mint", accessory: "none" },
            soul: { persona: "Helpful", tone: "friendly", length: "normal", boundaries: "", starterPrompts: [] },
            skills: [],
            connectors: [],
            powers: { externalWrites: "ask", shellCommands: "ask", spendMoney: "never" },
            updatedAt: NOW,
          },
        ],
      },
    });
  });
}

async function removeCharacter(tenant: string, id: string) {
  await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
    const existing = state.storage.kv.get<ReturnType<typeof emptyState>>(routineStateKey(tenant));
    if (!existing) return;
    state.storage.kv.put(routineStateKey(tenant), {
      ...existing,
      team: {
        ...existing.team,
        characters: (existing.team.characters ?? []).filter((c) => c.id !== id),
      },
    });
  });
}

type Totals = {
  spentMillisatang: number;
  ok: number;
  failed: number;
  unreadable: number;
  abandoned: number;
  features: FeatureShares;
  members: MemberShares;
};
type Usage = { totals: Totals; holds: { callId: string; member?: string }[]; calls: MeterRecord[] };

async function usage(tenant: string, month = MONTH): Promise<Usage> {
  const response = await tenantCall(bindings, tenant, `/model/usage?tenant=${encodeURIComponent(tenant)}&month=${month}`);
  expect(response.status).toBe(200);
  return (await response.json()) as Usage;
}

async function stored(tenant: string, month = MONTH) {
  return runInDurableObject(tenantStub(bindings, tenant), (_instance, state) =>
    state.storage.kv.get<{
      spentMillisatang: number;
      ok: number;
      failed: number;
      unreadable: number;
      abandoned: number;
      features?: FeatureShares;
      members?: MemberShares;
    }>(`model-month:${encodeURIComponent(tenant)}:${month}`),
  );
}

async function addsUp(tenant: string, { asStored = true, month = MONTH } = {}): Promise<Totals> {
  const { totals } = await usage(tenant, month);
  const ended = totals.ok + totals.failed + totals.unreadable + totals.abandoned;
  const fShares = Object.values(totals.features);
  const mShares = Object.values(totals.members);
  expect(fShares.reduce((sum, s) => sum + s!.spentMillisatang, 0)).toBe(totals.spentMillisatang);
  expect(fShares.reduce((sum, s) => sum + s!.calls, 0)).toBe(ended);
  expect(mShares.reduce((sum, s) => sum + s!.spentMillisatang, 0)).toBe(totals.spentMillisatang);
  expect(mShares.reduce((sum, s) => sum + s!.calls, 0)).toBe(ended);
  const kept = asStored ? await stored(tenant, month) : undefined;
  if (kept) {
    const keptEnd = kept.ok + kept.failed + kept.unreadable + kept.abandoned;
    expect(Object.values(kept.features ?? {}).reduce((sum, s) => sum + s!.spentMillisatang, 0)).toBe(kept.spentMillisatang);
    expect(Object.values(kept.features ?? {}).reduce((sum, s) => sum + s!.calls, 0)).toBe(keptEnd);
    expect(Object.values(kept.members ?? {}).reduce((sum, s) => sum + s!.spentMillisatang, 0)).toBe(kept.spentMillisatang);
    expect(Object.values(kept.members ?? {}).reduce((sum, s) => sum + s!.calls, 0)).toBe(keptEnd);
  }
  return totals;
}

describe("the member rules and ordering", () => {
  it("accepts roster ids, character ids and no_member, and refuses before_members and anything unknown", () => {
    expect(new Set(MODEL_ROSTER_MEMBERS).size).toBe(MODEL_ROSTER_MEMBERS.length);
    for (const m of [...MODEL_ROSTER_MEMBERS, NO_MEMBER, CHAR_ID]) {
      expect(isModelMember(m), m).toBe(true);
      expect(isMeterMember(m), m).toBe(true);
    }
    expect(isCharacterMemberId(CHAR_ID)).toBe(true);
    expect(isModelMember(BEFORE_MEMBERS)).toBe(false);
    expect(isMeterMember(BEFORE_MEMBERS)).toBe(true);
    for (const bad of ["buddy", "other", "", "Nam", " nam", "ch-", "ch-A", "ch-a b", null, undefined, 1, ["nam"], {}, "__proto__"]) {
      expect(isModelMember(bad), String(bad)).toBe(false);
      expect(isMeterMember(bad), String(bad)).toBe(false);
    }
  });

  it("orders roster members first, then custom characters sorted, then no_member, with before_members last", () => {
    expect(
      orderMeterMembers([BEFORE_MEMBERS, OTHER_CHAR_ID, NO_MEMBER, "ton", CHAR_ID, "manut", "nam", "kit", "pim"]),
    ).toEqual(["manut", "nam", "pim", "ton", "kit", OTHER_CHAR_ID, CHAR_ID, NO_MEMBER, BEFORE_MEMBERS]);
    expect(
      memberView({
        [BEFORE_MEMBERS]: { spentMillisatang: 1, calls: 1 },
        [NO_MEMBER]: { spentMillisatang: 500, calls: 1 },
        [CHAR_ID]: { spentMillisatang: 2_500, calls: 2 },
        pim: { spentMillisatang: 0, calls: 1 },
        manut: { spentMillisatang: 1_000, calls: 1 },
      }),
    ).toEqual([
      { member: "manut", spentSatang: 1, spentMillisatang: 1_000, calls: 1 },
      { member: "pim", spentSatang: 0, spentMillisatang: 0, calls: 1 },
      { member: CHAR_ID, spentSatang: 3, spentMillisatang: 2_500, calls: 2 },
      { member: NO_MEMBER, spentSatang: 1, spentMillisatang: 500, calls: 1 },
      { member: BEFORE_MEMBERS, spentSatang: 1, spentMillisatang: 1, calls: 1 },
    ]);
    expect(memberView({})).toEqual([]);
  });
});

describe("a caller without a known member", () => {
  it("fails the type check when member is forgotten, and casts or unknown characters are refused before holding", async () => {
    const tenant = fresh("no-member");
    const provider = scripted();
    // @ts-expect-error A caller of the gateway must name its member; forgetting it is a type error.
    expect(await callModel(bindings, tenant, "manut_chat", request, { provider, now: () => NOW })).toEqual({
      ok: false,
      status: 400,
      error: "invalid_request",
    });
    // @ts-expect-error callModelNamed also requires member.
    expect(await callModelNamed(bindings, tenant, "manut_chat", request, { provider, now: () => NOW })).toEqual({
      ok: false,
      status: 400,
      error: "invalid_request",
    });
    // @ts-expect-error streamModel also requires member.
    expect(await streamModel(bindings, tenant, "buddy_stream", request, { provider, now: () => NOW })).toEqual({
      ok: false,
      status: 400,
      error: "invalid_request",
    });
    for (const bad of [undefined, "other", "buddy", BEFORE_MEMBERS, "", CHAR_ID]) {
      const named = bad as unknown as ModelMember;
      expect(await callModel(bindings, tenant, "manut_chat", named, request, { provider, now: () => NOW }), String(bad)).toEqual({
        ok: false,
        status: 400,
        error: "invalid_request",
      });
      expect(
        await callModelNamed(bindings, tenant, "manut_chat", named, request, {
          provider,
          now: () => NOW,
          requestKey: "no-member-key-000001",
        }),
        String(bad),
      ).toEqual({ ok: false, status: 400, error: "invalid_request" });
      expect(await streamModel(bindings, tenant, "buddy_stream", named, request, { provider, now: () => NOW }), String(bad)).toEqual({
        ok: false,
        status: 400,
        error: "invalid_request",
      });
    }
    expect(provider.calls).toBe(0);
    const read = await usage(tenant);
    expect(read.holds).toEqual([]);
    expect(read.calls).toEqual([]);
  });

  it("is refused by the meter itself for missing, unknown, before_members, or unseeded character id", async () => {
    const tenant = fresh("meter-refuses");
    for (const bad of [undefined, null, "other", "buddy", BEFORE_MEMBERS, "", 7, CHAR_ID]) {
      expect((await reserve(tenant, "manut_chat", bad, 1_000)).status, String(bad)).toBe(400);
    }
    expect((await usage(tenant)).holds).toEqual([]);
    // Once the character exists on the workspace's team, reserving for it succeeds.
    await seedCharacter(tenant, CHAR_ID);
    expect((await reserve(tenant, "manut_chat", CHAR_ID, 1_000)).status).toBe(200);
  });

  it("ignores a member property injected onto a ChatRequest and bills the caller's code-named member", async () => {
    const tenant = fresh("injected-request");
    const provider = scripted();
    const tainted = { ...request, member: "pim" } as ChatRequest;
    expect((await callModel(bindings, tenant, "manut_chat", "manut", tainted, { provider, now: () => NOW })).ok).toBe(true);
    const read = await usage(tenant);
    expect(read.calls).toHaveLength(1);
    expect(read.calls[0]!.member).toBe("manut");
    expect(Object.keys(read.totals.members)).toEqual(["manut"]);
  });
});

describe("a month's total by member across every outcome", () => {
  it("adds up across settle, release, unreadable settle, abandonment, alarm sweep, and character removal mid-flight", async () => {
    const tenant = fresh("outcomes");
    await seedCharacter(tenant, CHAR_ID, "Copywriter");

    // 1. Exact settle for manut.
    const settled = (await reserve(tenant, "manut_chat", "manut", 9_000)).body.callId;
    expect(
      (await meter(tenant, "/model/settle", { callId: settled, inputTokens: 10, outputTokens: 10, millisatang: 4_200, nowMs: NOW })).status,
    ).toBe(200);

    // 2. Release (refund at 0 msat) for nam.
    const released = (await reserve(tenant, "team_work", "nam", 5_000)).body.callId;
    expect((await meter(tenant, "/model/release", { callId: released, nowMs: NOW })).status).toBe(200);

    // 3. Unreadable settle (worst case) for a custom character whose profile is deleted before settlement.
    const charHold = (await reserve(tenant, "manut_chat", CHAR_ID, 6_000)).body.callId;
    await removeCharacter(tenant, CHAR_ID);
    // New reserve for the removed character is refused before anything is held.
    expect((await reserve(tenant, "manut_chat", CHAR_ID, 1_000)).status).toBe(400);
    // Already-held call still settles to that character's own share so money is never lost.
    expect((await meter(tenant, "/model/settle", { callId: charHold, unreadable: true, nowMs: NOW })).status).toBe(200);

    // 4. Second settle refused (409) changes nothing.
    const before = await usage(tenant);
    expect(await meter(tenant, "/model/settle", { callId: settled, inputTokens: 1, outputTokens: 1, millisatang: 10, nowMs: NOW })).toEqual({
      status: 409,
      body: { error: "not_reserved" },
    });
    expect((await addsUp(tenant)).members).toEqual(before.totals.members);

    // 5. Abandoned hold closed by the next write for no_member.
    await reserve(tenant, "manut_chat", NO_MEMBER, 2_500, NOW);
    const nextHold = (await reserve(tenant, "team_work", "pim", 3_000, NOW + HOLD_TTL_MS + 1)).body.callId;
    expect((await meter(tenant, "/model/settle", { callId: nextHold, inputTokens: 5, outputTokens: 5, millisatang: 1_500, nowMs: NOW + HOLD_TTL_MS + 1 })).status).toBe(200);

    const totals = await addsUp(tenant);
    expect(totals.spentMillisatang).toBe(4_200 + 6_000 + 2_500 + 1_500);
    expect(totals.members).toEqual({
      manut: { spentMillisatang: 4_200, calls: 1 },
      nam: { spentMillisatang: 0, calls: 1 },
      pim: { spentMillisatang: 1_500, calls: 1 },
      [CHAR_ID]: { spentMillisatang: 6_000, calls: 1 },
      [NO_MEMBER]: { spentMillisatang: 2_500, calls: 1 },
    });
  });

  it("attributes alarm-swept expired holds to their member", async () => {
    const tenant = fresh("alarm");
    const expiredAt = Date.now() - HOLD_TTL_MS - 120_000;
    const month = bangkokMonth(expiredAt);
    const held = await reserve(tenant, "team_work", "ton", 4_500, expiredAt);
    expect(held.status).toBe(200);
    await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => state.storage.setAlarm(Date.now() + 60_000));
    expect(await runDurableObjectAlarm(tenantStub(bindings, tenant))).toBe(true);
    const totals = await addsUp(tenant, { month });
    expect(totals.members).toEqual({ ton: { spentMillisatang: 4_500, calls: 1 } });
  });
});

describe("a month, hold and record written before item 412", () => {
  it("read as before_members and settle cleanly when held by older code and settled by newer code", async () => {
    const tenant = fresh("legacy");
    const enc = encodeURIComponent(tenant);
    // Stored as item 304f wrote them: features exist, no `members` on the month and no `member` on the record or hold.
    await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
      state.storage.kv.put(`model-month:${enc}:${MONTH}`, {
        month: MONTH,
        spentMillisatang: 9_000,
        ok: 2,
        failed: 1,
        unreadable: 0,
        abandoned: 0,
        refused: 1,
        inputTokens: 50,
        outputTokens: 50,
        capSatang: 20_000,
        features: { manut_chat: { spentMillisatang: 9_000, calls: 3 } },
      });
      state.storage.kv.put(`model-call:${enc}:${MONTH}:call-pre-412`, {
        id: "call-pre-412",
        at: new Date(NOW).toISOString(),
        model: "claude-sonnet-5-5",
        feature: "manut_chat",
        inputTokens: 50,
        outputTokens: 50,
        millisatang: 9_000,
        satang: 9,
        outcome: "ok",
      });
      state.storage.kv.put(`model-hold:${enc}:call-hold-pre-412`, {
        callId: "call-hold-pre-412",
        month: MONTH,
        model: "claude-sonnet-5-5",
        feature: "team_work",
        worstMillisatang: 2_000,
        at: NOW,
        expiresAt: NOW + HOLD_TTL_MS,
      });
    });

    // Read before any write: reads as `before_members` without mutating storage, including open pre-412 holds and export.
    let read = await usage(tenant);
    expect(read.totals.members).toEqual({ before_members: { spentMillisatang: 9_000, calls: 3 } });
    expect(read.totals.features).toEqual({ manut_chat: { spentMillisatang: 9_000, calls: 3 } });
    expect(read.calls).toEqual([expect.objectContaining({ id: "call-pre-412", feature: "manut_chat", member: "before_members" })]);
    expect(read.holds).toEqual([expect.objectContaining({ callId: "call-hold-pre-412", feature: "team_work", member: "before_members" })]);
    const legacyExport = (await (await tenantExport(bindings, tenant)).json()) as {
      model: { months: { members: MemberShares }[]; calls: MeterRecord[]; holds: { callId: string; feature?: string; member?: string }[] };
    };
    expect(legacyExport.model.months[0]!.members).toEqual({ before_members: { spentMillisatang: 9_000, calls: 3 } });
    expect(legacyExport.model.calls).toEqual([expect.objectContaining({ id: "call-pre-412", feature: "manut_chat", member: "before_members" })]);
    expect(legacyExport.model.holds).toEqual([expect.objectContaining({ callId: "call-hold-pre-412", feature: "team_work", member: "before_members" })]);
    expect((await stored(tenant))?.members).toBeUndefined();

    // New call for pim beside the old spend.
    const newHold = (await reserve(tenant, "team_work", "pim", 3_000)).body.callId;
    expect(
      (await meter(tenant, "/model/settle", { callId: newHold, inputTokens: 1, outputTokens: 1, millisatang: 1_200, nowMs: NOW })).status,
    ).toBe(200);
    // Legacy hold made by older code settles cleanly as `before_members`.
    expect(
      (await meter(tenant, "/model/settle", { callId: "call-hold-pre-412", inputTokens: 1, outputTokens: 1, millisatang: 800, nowMs: NOW })).status,
    ).toBe(200);

    const totals = await addsUp(tenant);
    expect(totals.members).toEqual({
      pim: { spentMillisatang: 1_200, calls: 1 },
      before_members: { spentMillisatang: 9_800, calls: 4 },
    });
    expect(totals.features).toEqual({
      manut_chat: { spentMillisatang: 9_000, calls: 3 },
      team_work: { spentMillisatang: 2_000, calls: 2 },
    });
    read = await usage(tenant);
    expect(read.calls.find((c) => c.id === "call-hold-pre-412")).toMatchObject({ feature: "team_work", member: "before_members" });
  });

  it("folds partial or unrecognised stored member shares into before_members so sums always match", async () => {
    const tenant = fresh("rollback");
    await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
      state.storage.kv.put(`model-month:${encodeURIComponent(tenant)}:${MONTH}`, {
        month: MONTH,
        spentMillisatang: 7_000,
        ok: 3,
        failed: 0,
        unreadable: 0,
        abandoned: 0,
        refused: 0,
        inputTokens: 0,
        outputTokens: 0,
        features: { manut_chat: { spentMillisatang: 7_000, calls: 3 } },
        members: {
          manut: { spentMillisatang: 4_000, calls: 1 },
          retired_member: { spentMillisatang: 1_000, calls: 1 },
        },
      });
    });
    expect((await addsUp(tenant, { asStored: false })).members).toEqual({
      manut: { spentMillisatang: 4_000, calls: 1 },
      before_members: { spentMillisatang: 3_000, calls: 2 },
    });
    const callId = (await reserve(tenant, "manut_chat", "manut", 2_000)).body.callId;
    expect((await meter(tenant, "/model/settle", { callId, inputTokens: 1, outputTokens: 1, millisatang: 1_000, nowMs: NOW })).status).toBe(200);
    expect((await addsUp(tenant)).members).toEqual({
      manut: { spentMillisatang: 5_000, calls: 2 },
      before_members: { spentMillisatang: 3_000, calls: 2 },
    });
  });

  it("reads and settles a rolled-back hold with an unrecognised future member or feature as before_members / before_features", async () => {
    const tenant = fresh("rollback-hold");
    const enc = encodeURIComponent(tenant);
    await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
      state.storage.kv.put(`model-hold:${enc}:call-future-hold`, {
        callId: "call-future-hold",
        month: MONTH,
        model: "claude-sonnet-5-5",
        feature: "future_feature",
        member: "future_bot",
        worstMillisatang: 2_000,
        at: NOW,
        expiresAt: NOW + HOLD_TTL_MS,
      });
    });

    const before = await usage(tenant);
    expect(before.holds).toEqual([
      expect.objectContaining({ callId: "call-future-hold", feature: "before_features", member: "before_members" }),
    ]);

    const settled = await meter<{ record: MeterRecord }>(tenant, "/model/settle", {
      callId: "call-future-hold",
      inputTokens: 5,
      outputTokens: 5,
      millisatang: 600,
      nowMs: NOW,
    });
    expect(settled.status).toBe(200);
    expect(settled.body.record).toMatchObject({ id: "call-future-hold", feature: "before_features", member: "before_members" });

    const after = await addsUp(tenant);
    expect(after.members).toEqual({ before_members: { spentMillisatang: 600, calls: 1 } });
    expect(after.features).toEqual({ before_features: { spentMillisatang: 600, calls: 1 } });
    expect((await stored(tenant))?.members).toEqual({ before_members: { spentMillisatang: 600, calls: 1 } });
  });

  it("keeps cumulative monthly member spend above the single-call MAX_AMOUNT ceiling on its member", async () => {
    const tenant = fresh("above-max-amount");
    const first = await reserve(tenant, "manut_chat", "manut", 500_000_000_000, NOW, MAX_CAP_SATANG);
    expect(first.status).toBe(200);
    expect(
      (await meter(tenant, "/model/settle", {
        callId: first.body.callId,
        inputTokens: 1,
        outputTokens: 1,
        millisatang: 500_000_000_001,
        nowMs: NOW,
      })).status,
    ).toBe(200);

    const second = await reserve(tenant, "manut_chat", "manut", 499_999_999_999, NOW, MAX_CAP_SATANG);
    expect(second.status).toBe(200);
    expect(
      (await meter(tenant, "/model/settle", {
        callId: second.body.callId,
        inputTokens: 1,
        outputTokens: 1,
        millisatang: 500_000_000_000,
        nowMs: NOW,
      })).status,
    ).toBe(200);

    const totals = await addsUp(tenant);
    expect(totals.spentMillisatang).toBe(1_000_000_000_001);
    expect(totals.members).toEqual({ manut: { spentMillisatang: 1_000_000_000_001, calls: 2 } });
    expect(totals.features).toEqual({ manut_chat: { spentMillisatang: 1_000_000_000_001, calls: 2 } });
  });
});

describe("request bodies carrying a member field change nothing", () => {
  it("refuses every HTTP route that calls the gateway when the body or query names member", async () => {
    expect((await setFlags({ buddyChat: true, chatJobs: true, officeCloud: true })).status).toBe(200);
    const shop = await setupShop("No Member Field Shop");
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);
    const provider = scripted("Hello");
    const hostedEnv = {
      ...bindings,
      BUDDY_HOSTED: "on",
      BUDDY_FREE_ALLOWANCE_SATANG: "500",
      MODEL_PROVIDER: "stand-in",
    } as Env;

    // 1. POST /v1/chat/messages with member field -> 400.
    const chatMsgReq = new Request("https://api.manut.test/v1/chat/messages", {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ text: "hi", member: "pim" }),
    });
    const chatMsgRes = await chatRoute(chatMsgReq, new URL(chatMsgReq.url), bindings, async () => ({ buddyChat: true }), { provider });
    expect(chatMsgRes?.status).toBe(400);

    // 2. POST /v1/chat/messages with forged non-existent characterId -> 404.
    const forgedCharReq = new Request("https://api.manut.test/v1/chat/messages", {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ text: "hi", characterId: CHAR_ID }),
    });
    const forgedCharRes = await chatRoute(forgedCharReq, new URL(forgedCharReq.url), bindings, async () => ({ buddyChat: true }), { provider });
    expect(forgedCharRes?.status).toBe(404);

    // 3. POST /v1/chat/threads/title with member field -> 400.
    const titleReq = new Request("https://api.manut.test/v1/chat/threads/title", {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ id: "cht-000000001-abc-00000001", member: "nam" }),
    });
    const titleRes = await chatRoute(titleReq, new URL(titleReq.url), bindings, async () => ({ buddyChat: true }), { provider });
    expect(titleRes?.status).toBe(400);

    // 4. POST /v1/chat/jobs with member field -> 400.
    const jobsReq = new Request("https://api.manut.test/v1/chat/jobs", {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ requestId: "member-body-jobs-0001", expectedShop: shop.tenant, words: "write a post", member: "ton" }),
    });
    const jobsRes = await chatJobsRoute(
      jobsReq,
      new URL(jobsReq.url),
      bindings,
      async () => ({ buddyChat: true, chatJobs: true, officeCloud: true }),
      { provider },
    );
    expect(jobsRes?.status).toBe(400);

    // 5. All three Buddy hosted POST routes + GET query with member -> 400.
    const hostedBody = { system: "You are Manut.", messages: [{ role: "user", text: "hi" }] };
    for (const [method, path, body] of [
      ["GET", "/v1/buddy/hosted?member=pim", undefined],
      ["POST", "/v1/buddy/hosted/chat", { ...hostedBody, member: "pim" }],
      ["POST", "/v1/buddy/hosted/stream", { ...hostedBody, requestId: "member-body-stream-01", member: "nam" }],
      ["POST", "/v1/buddy/hosted/routine", { requestId: "member-body-routine-1", words: "every Friday at 4pm", member: "ton" }],
    ] as const) {
      const req = new Request(`https://api.manut.test${path}`, {
        method,
        headers: { ...owner.headers, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const res = await buddyHostedRoute(req, new URL(req.url), hostedEnv, { provider });
      expect(res?.status, `${method} ${path}`).toBe(400);
    }

    expect(provider.calls).toBe(0);
    const read = await usage(shop.tenant, bangkokMonth(Date.now()));
    expect(read.holds).toEqual([]);
    expect(read.calls).toEqual([]);
  });
});

describe("every production caller attributes the right member", () => {
  it("records manut, character id, no_member, and worker roster members across all callers", async () => {
    const shop = await setupShop("Attribution Studio");
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);
    await seedCharacter(shop.tenant, CHAR_ID, "Custom Persona");
    const nowMs = Date.now();
    const month = bangkokMonth(nowMs);
    const provider = scripted('{"unclear":"none"}');

    // 1. POST /v1/chat/messages without character -> manut.
    const msgRes = await chatRoute(
      new Request("https://api.manut.test/v1/chat/messages", {
        method: "POST",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ text: "hello manut" }),
      }),
      new URL("https://api.manut.test/v1/chat/messages"),
      bindings,
      async () => ({ buddyChat: true }),
      { provider, now: () => nowMs },
    );
    expect(msgRes?.status).toBe(200);
    const msgBody = (await msgRes!.json()) as { thread: { id: string } };

    // 2. POST /v1/chat/threads/title -> no_member.
    const titleProvider = scripted("Hello greeting");
    const titleRes = await chatRoute(
      new Request("https://api.manut.test/v1/chat/threads/title", {
        method: "POST",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ id: msgBody.thread.id }),
      }),
      new URL("https://api.manut.test/v1/chat/threads/title"),
      bindings,
      async () => ({ buddyChat: true }),
      { provider: titleProvider, now: () => nowMs + 10 },
    );
    expect(titleRes?.status).toBe(200);

    // 3. POST /v1/chat/messages with valid workspace character -> CHAR_ID.
    const charRes = await chatRoute(
      new Request("https://api.manut.test/v1/chat/messages", {
        method: "POST",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ text: "hi character", characterId: CHAR_ID }),
      }),
      new URL("https://api.manut.test/v1/chat/messages"),
      bindings,
      async () => ({ buddyChat: true }),
      { provider, now: () => nowMs + 20 },
    );
    expect(charRes?.status).toBe(200);

    // 4. POST /v1/chat/jobs -> manut.
    const jobsRes = await chatJobsRoute(
      new Request("https://api.manut.test/v1/chat/jobs", {
        method: "POST",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ requestId: "attr-chat-jobs-000001", expectedShop: shop.tenant, words: "just saying hello" }),
      }),
      new URL("https://api.manut.test/v1/chat/jobs"),
      bindings,
      async () => ({ buddyChat: true, chatJobs: true, officeCloud: true }),
      { provider, now: () => nowMs + 30 },
    );
    expect(jobsRes?.status).toBe(200);

    // 5. runWorker: ask Nam for Pim's post -> Nam hands off to Pim, Pim's model call bills pim (never nam).
    const worked = await runWorker(
      bindings,
      {
        tenant: shop.tenant,
        member: "nam",
        job: { kind: "post", topic: "fresh mango" },
        startedBy: { kind: "operator", email: "ops@manut.test" },
      },
      { flags: async () => ({ officeCloud: true, officeExternalWrites: true }), provider: scripted("Post draft text") },
    );
    expect(worked).toMatchObject({ ok: true, member: "pim", passedFrom: "nam", outcome: "done" });

    // 6. runDailySummary -> manut.
    await tenantCall(bindings, shop.tenant, "/summary", {
      method: "POST",
      headers: { "content-type": "application/json", "x-summary": "1" },
      body: JSON.stringify({ tenant: shop.tenant, on: true, hour: 8, minute: 0, language: "en", timeZone: "Asia/Bangkok" }),
    });
    expect((await setFlags({ buddyChat: true })).status).toBe(200);
    await postUpdate(bindings, shop.tenant, {
      kind: "job.done",
      member: "pim",
      at: nowMs - 3_600_000,
      opens: { task: "task-1" },
      params: { taskId: "task-1" },
    });
    const sumOutcome = await runDailySummary(
      bindings,
      shop.tenant,
      { fromMs: nowMs - 7_200_000, toMs: nowMs, day: "2026-11-22" },
      { provider: scripted("Yesterday Pim finished one job."), now: () => nowMs + 40 },
    );
    expect(sumOutcome).toBe("posted");

    // 7, 8, 9. Buddy hosted chat (manut), stream (manut), routine (no_member).
    const hostedEnv = { ...bindings, BUDDY_HOSTED: "on", BUDDY_FREE_ALLOWANCE_SATANG: "5000", MODEL_PROVIDER: "stand-in" } as Env;
    const hostedBody = { system: "You are Manut.", messages: [{ role: "user", text: "hi" }] };
    expect(
      (
        await buddyHostedRoute(
          new Request("https://api.manut.test/v1/buddy/hosted/chat", {
            method: "POST",
            headers: { ...owner.headers, "content-type": "application/json" },
            body: JSON.stringify(hostedBody),
          }),
          new URL("https://api.manut.test/v1/buddy/hosted/chat"),
          hostedEnv,
          { provider, now: () => nowMs + 50 },
        )
      )?.status,
    ).toBe(200);
    const streamRes = await buddyHostedRoute(
      new Request("https://api.manut.test/v1/buddy/hosted/stream", {
        method: "POST",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ ...hostedBody, requestId: "attr-hosted-stream-01" }),
      }),
      new URL("https://api.manut.test/v1/buddy/hosted/stream"),
      hostedEnv,
      { provider, now: () => nowMs + 60 },
    );
    expect(streamRes?.status).toBe(200);
    await streamRes!.text();
    const routineRes = await buddyHostedRoute(
      new Request("https://api.manut.test/v1/buddy/hosted/routine", {
        method: "POST",
        headers: { ...owner.headers, "content-type": "application/json" },
        body: JSON.stringify({ requestId: "attr-hosted-routine-1", words: "summarize every day at 9am" }),
      }),
      new URL("https://api.manut.test/v1/buddy/hosted/routine"),
      hostedEnv,
      { provider: scripted('{"action":"brief","trigger":{"kind":"daily","at":"09:00"}}'), now: () => nowMs + 70 },
    );
    expect(routineRes?.status).toBe(200);

    const totals = await addsUp(shop.tenant, { month });
    expect(totals.members.manut?.calls).toBe(5); // chat message, chat-jobs, daily_summary, buddy_chat, buddy_stream
    expect(totals.members.pim?.calls).toBe(1); // worker post (handed off from nam)
    expect(totals.members.nam).toBeUndefined(); // nam made no model call when handing off
    expect(totals.members[CHAR_ID]?.calls).toBe(1); // character chat message
    expect(totals.members[NO_MEMBER]?.calls).toBe(2); // thread title, buddy_routine

    // Admin usage route and GET /v1/buddy/hosted both return byMember in deterministic order.
    const adminUsage = await admin<{ byMember: { member: string; calls: number; spentMillisatang: number }[] }>(
      "GET",
      `/v1/admin/model/usage?tenant=${encodeURIComponent(shop.tenant)}&month=${month}`,
    );
    expect(adminUsage.status).toBe(200);
    expect(adminUsage.body.byMember.map((r) => [r.member, r.calls])).toEqual([
      ["manut", 5],
      ["pim", 1],
      [CHAR_ID, 1],
      [NO_MEMBER, 2],
    ]);

    const hostedStatus = await buddyHostedRoute(
      new Request("https://api.manut.test/v1/buddy/hosted", { headers: owner.headers }),
      new URL("https://api.manut.test/v1/buddy/hosted"),
      hostedEnv,
      { provider, now: () => nowMs + 80 },
    );
    expect(hostedStatus?.status).toBe(200);
    const statusJson = (await hostedStatus!.json()) as { byMember: { member: string; spentSatang: number }[] };
    expect(statusJson.byMember.map((r) => r.member)).toEqual(["manut", "pim", CHAR_ID, NO_MEMBER]);
  });

  it("attributes custom workspace member worker calls to characterId (never delegate executorId) and fails closed if deleted", async () => {
    expect((await setFlags({ officeCloud: true, officeExternalWrites: true })).status).toBe(200);
    const shop = await setupShop("Custom Worker Spend Shop");
    await linkedOwner(shop);
    await shopConsents(shop.tenant);
    await seedCharacter(shop.tenant, CHAR_ID, "Custom Poster", "post");
    const month = bangkokMonth(Date.now());

    // 1. Custom member post job runs under delegate executorId="pim" + characterId=CHAR_ID -> bills CHAR_ID, NEVER pim.
    const worked = await runCustomMemberWorker(
      bindings,
      {
        tenant: shop.tenant,
        characterId: CHAR_ID,
        job: { kind: "post", topic: "seasonal fruit" },
        startedBy: { kind: "operator", email: "ops@manut.test" },
      },
      { flags: async () => ({ officeCloud: true, officeExternalWrites: true }), provider: scripted("Custom post draft") },
    );
    expect(worked).toMatchObject({ ok: true, member: "pim", outcome: "done" });

    const afterRun = await addsUp(shop.tenant, { month });
    expect(afterRun.members[CHAR_ID]?.calls).toBe(1);
    expect(afterRun.members.pim).toBeUndefined();
    expect(afterRun.members[NO_MEMBER]).toBeUndefined();

    // 2. If the custom character is deleted mid-attempt, workerPort.callModel fails closed (never falls back to pim or no_member).
    const taskId = `custom-spend-deleted-${crypto.randomUUID()}`;
    expect(
      (
        await tenantCall(bindings, shop.tenant, "/index", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tenant: shop.tenant, taskId }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await trustedTaskPut(
          taskId,
          {
            id: taskId,
            title: "Post draft",
            objective: "Write a post",
            state: "draft",
            location: "cloud",
            funding: "cloudBYOK",
            criteria: [],
            updatedAt: new Date().toISOString(),
          },
          shop.tenant,
        )
      ).status,
    ).toBe(200);
    const started = await startAttempt(
      bindings,
      {
        tenant: shop.tenant,
        taskId,
        executorId: "pim",
        characterId: CHAR_ID,
        startedBy: { kind: "operator", email: "ops@manut.test" },
      },
      { flags: async () => ({ officeCloud: true, officeExternalWrites: true }) },
    );
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    await removeCharacter(shop.tenant, CHAR_ID);
    const provider = scripted("Should never run");
    const port = workerPort(bindings, started.job, {
      flags: async () => ({ officeCloud: true, officeExternalWrites: true }),
      provider,
    });
    const refused = await port.callModel(request);
    expect(refused.ok).toBe(false);
    expect(provider.calls).toBe(0);

    const afterDeleted = await addsUp(shop.tenant, { month });
    expect(afterDeleted.members[CHAR_ID]?.calls).toBe(1);
    expect(afterDeleted.members.pim).toBeUndefined();
    expect(afterDeleted.members[NO_MEMBER]).toBeUndefined();
  });
});

describe("tenant export and wipe", () => {
  it("exports member shares and call members with metadata only, and wipes everything on deletion", async () => {
    const tenant = fresh("export-wipe");
    await seedCharacter(tenant, CHAR_ID, "Secret Display Name");
    expect((await callModel(bindings, tenant, "manut_chat", CHAR_ID, request, { provider: scripted("private text"), now: () => NOW })).ok).toBe(
      true,
    );
    expect((await reserve(tenant, "team_work", "nam", 1_500)).status).toBe(200);

    const exported = (await (await tenantExport(bindings, tenant)).json()) as {
      model: { months: Totals[]; calls: MeterRecord[]; holds: { member?: string }[] };
    };
    expect(exported.model.months[0]!.members).toEqual({
      [CHAR_ID]: { spentMillisatang: exported.model.months[0]!.spentMillisatang, calls: 1 },
    });
    expect(exported.model.calls).toEqual([expect.objectContaining({ feature: "manut_chat", member: CHAR_ID })]);
    expect(exported.model.holds).toEqual([expect.objectContaining({ member: "nam" })]);
    // The meter export stores only the id, never a display name, prompt, or answer.
    expect(JSON.stringify(exported.model)).not.toContain("Secret Display Name");
    expect(JSON.stringify(exported.model)).not.toContain("private text");

    expect((await tenantDelete(bindings, tenant)).status).toBe(200);
    await runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "model-" })).keys()]).toEqual([]);
    });
    const after = await usage(tenant);
    expect(after.totals.members).toEqual({});
    expect(after.totals.features).toEqual({});
    expect(after.calls).toEqual([]);
    expect(after.holds).toEqual([]);
  });
});
