import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyState, propose, remember } from "@manut/shop-memory";
import {
  CHAT_SUGGESTIONS_ACCEPT_PATH,
  CHAT_SUGGESTIONS_DISMISS_PATH,
  CHAT_SUGGESTIONS_PATH,
  chatSuggestionsRoute,
  pickSuggestion,
  suggestionTaskId,
} from "../src/chat-suggestions";
import worker, { type Env } from "../src/index";
import type { JobRunObject } from "../src/job-run-object";
import type { ModelProvider } from "../src/model-provider";
import type { InboundMessage } from "../src/pilot-store";
import { routineWrite } from "../src/routine-setup";
import { MAX_SUGGESTION_KEYS } from "../src/suggestion-store";
import { tenantCall, tenantDelete } from "../src/tenant-data";
import {
  askingShop,
  begin,
  consentWithdrawn,
  ended,
  finish,
  named,
  PLOY,
  requestId,
  scripted,
  tasksOf,
  usage,
  write,
} from "./chat-jobs-fixtures";
import { bindings, joinHelper, setFlags, shopConsents } from "./people-fixtures";

// Manut may suggest one job at a time from Bangkok dates and what the team already knows (item 383e;
// docs/pilot-api.md, "Manut's job suggestions"). It waits for the owner's word, persists "Not yet" in the
// workspace's TenantObject, never calls a model to pick a suggestion, never suggests books_sheet, and starts
// accepted work strictly through startRun/runWorker.

beforeEach(begin);
afterEach(finish);

const ACTIVE_TEAM = { paused: false, since: null, members: ["nam", "pim", "ton"] as ("nam" | "pim" | "ton")[] };

function msg(id: string, userId: string, text: string, receivedAt: string, displayName?: string): InboundMessage {
  return {
    id,
    connectionId: "conn-1",
    lineUserId: userId,
    ...(displayName ? { displayName } : {}),
    text,
    receivedAt,
  };
}

async function wireWorker(tenant: string, suggestionKey: string, provider: ModelProvider): Promise<string> {
  const taskId = await suggestionTaskId(tenant, suggestionKey);
  await runInDurableObject(bindings.JOB_RUN.get(bindings.JOB_RUN.idFromName(taskId)), (instance: JobRunObject) => {
    instance.provider = provider;
  });
  return taskId;
}

describe("pickSuggestion (pure rules)", () => {
  it("suggests Pim's seasonal post within 21 days of a Bangkok milestone when confirmed team facts exist, ignoring unconfirmed facts", () => {
    // Dec 20, 2026 10:00 Bangkok = 03:00 UTC -> 12 days until New Year 2027.
    const dec20 = Date.UTC(2026, 11, 20, 3, 0, 0);
    // Unconfirmed customer fact alone must NOT trigger a suggestion.
    const unconfirmed = propose(emptyState(), "We sell New Year gift boxes.", { kind: "customer", chat: "c1" }, dec20);
    expect(unconfirmed.ok).toBe(true);
    expect(
      pickSuggestion({
        nowMs: dec20,
        usableFacts: [],
        waitingMessages: [],
        recentJobs: [],
        hasYesterdayPayments: false,
        dismissed: new Set(),
        team: ACTIVE_TEAM,
      }),
    ).toBeNull();

    // Confirmed owner fact triggers at most one suggestion for Pim's post.
    const confirmed = remember(emptyState(), "New Year gift boxes sell out every December.", dec20);
    expect(confirmed.ok).toBe(true);
    const picked = pickSuggestion({
      nowMs: dec20,
      usableFacts: confirmed.ok ? [confirmed.fact] : [],
      waitingMessages: [msg("m1", "U1", "Open today?", new Date(dec20 - 60_000).toISOString(), "Khun Anong")],
      recentJobs: [],
      hasYesterdayPayments: true,
      dismissed: new Set(),
      team: ACTIVE_TEAM,
    });
    expect(picked).toEqual({
      key: "season:new_year:2027",
      reason: "upcoming_date",
      event: "new_year",
      daysUntil: 12,
      job: { kind: "post", member: "pim" },
    });
  });

  it("falls through to yesterday's sales summary and then a waiting customer message, skips dismissed and paused members, and never suggests books_sheet", () => {
    const dec20 = Date.UTC(2026, 11, 20, 3, 0, 0);
    const fact = remember(emptyState(), "We deliver fresh pastries daily.", dec20);
    const facts = fact.ok ? [fact.fact] : [];
    const waiting = [msg("m-wait-1", "U1", "Secret order text never leaked", new Date(dec20 - 120_000).toISOString(), "Khun Ploy")];

    // Dismissing the seasonal suggestion moves to Ton's yesterday sales summary (still 1 suggestion at a time).
    const sales = pickSuggestion({
      nowMs: dec20,
      usableFacts: facts,
      waitingMessages: waiting,
      recentJobs: [],
      hasYesterdayPayments: true,
      dismissed: new Set(["season:new_year:2027"]),
      team: ACTIVE_TEAM,
    });
    expect(sales).toEqual({
      key: "daily_summary:2026-12-19",
      reason: "yesterday_sales",
      day: "2026-12-19",
      job: { kind: "daily_summary", member: "ton" },
    });

    // If Ton already ran daily_summary today, falls through to Nam's waiting customer without leaking message text.
    const reply = pickSuggestion({
      nowMs: dec20,
      usableFacts: facts,
      waitingMessages: waiting,
      recentJobs: [{ kind: "daily_summary", createdAt: dec20 - 30_000 }],
      hasYesterdayPayments: true,
      dismissed: new Set(["season:new_year:2027"]),
      team: ACTIVE_TEAM,
    });
    expect(reply).toEqual({
      key: "reply:m-wait-1",
      reason: "waiting_customer",
      waitingCount: 1,
      customerName: "Khun Ploy",
      job: { kind: "reply", member: "nam" },
    });
    expect(JSON.stringify(reply)).not.toContain("Secret order text");
    expect(reply?.job.kind).not.toBe("books_sheet");

    // Pause everyone returns null.
    expect(
      pickSuggestion({
        nowMs: dec20,
        usableFacts: facts,
        waitingMessages: waiting,
        recentJobs: [],
        hasYesterdayPayments: true,
        dismissed: new Set(),
        team: { ...ACTIVE_TEAM, paused: true, since: new Date(dec20).toISOString() },
      }),
    ).toBeNull();

    // Pausing Pim alone skips Pim's seasonal post and suggests Ton's summary instead.
    const pimPaused = pickSuggestion({
      nowMs: dec20,
      usableFacts: facts,
      waitingMessages: waiting,
      recentJobs: [],
      hasYesterdayPayments: true,
      dismissed: new Set(),
      team: { ...ACTIVE_TEAM, pausedMembers: { pim: new Date(dec20).toISOString() } },
    });
    expect(pimPaused?.job).toEqual({ kind: "daily_summary", member: "ton" });

    // Removing Pim from the team skips Pim's seasonal post as well.
    const pimOff = pickSuggestion({
      nowMs: dec20,
      usableFacts: facts,
      waitingMessages: waiting,
      recentJobs: [],
      hasYesterdayPayments: true,
      dismissed: new Set(),
      team: { ...ACTIVE_TEAM, members: ["nam", "ton"] },
    });
    expect(pimOff?.job).toEqual({ kind: "daily_summary", member: "ton" });
  });
});

async function callWorker(
  path: string,
  method: "GET" | "POST",
  headers: Record<string, string> = {},
  body?: unknown,
  env: Env = bindings,
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const ctx = createExecutionContext();
  const reqHeaders: Record<string, string> = { "cf-connecting-ip": "203.0.113.10", ...headers };
  if (body !== undefined) reqHeaders["content-type"] = "application/json";
  const req = new Request(`https://api.test${path}`, {
    method,
    headers: reqHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, headers: res.headers };
}

async function callDirect(
  path: string,
  method: "GET" | "POST",
  headers: Record<string, string>,
  nowMs: number,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const reqHeaders: Record<string, string> = { ...headers };
  if (body !== undefined) reqHeaders["content-type"] = "application/json";
  const req = new Request(`https://api.test${path}`, {
    method,
    headers: reqHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const res = await chatSuggestionsRoute(
    req,
    new URL(req.url),
    bindings,
    async () => ({ buddyChat: true, chatJobs: true, officeCloud: true }),
    { now: () => nowMs },
  );
  expect(res).not.toBeNull();
  return { status: res!.status, body: (await res!.json()) as Record<string, unknown>, headers: res!.headers };
}

describe("suggestion HTTP contract and TenantObject persistence", () => {
  it("enforces owner-only auth, chatJobs switch off by default, consent, read-only GET, persistent Not yet, and wipe", async () => {
    const one = await askingShop();
    // Add one waiting customer message so a live suggestion exists regardless of calendar date.
    await write(one.shop, [[PLOY, "Are you open on Sunday?"]]);
    await named(one.shop, PLOY, "Khun Ploy");

    // Unauthenticated -> 401.
    expect((await callWorker(CHAT_SUGGESTIONS_PATH, "GET")).status).toBe(401);

    // Helper -> 403 owner_only on GET, dismiss, and accept.
    const helper = await joinHelper(one.shop, "Mint");
    expect((await callWorker(CHAT_SUGGESTIONS_PATH, "GET", helper.headers)).status).toBe(403);
    expect((await callWorker(CHAT_SUGGESTIONS_DISMISS_PATH, "POST", helper.headers, { key: "reply:x", expectedShop: one.shop.tenant })).status).toBe(403);
    expect((await callWorker(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", helper.headers, { key: "reply:x", requestId: requestId(), expectedShop: one.shop.tenant })).status).toBe(403);

    // chatJobs switch off -> 403 feature_disabled (chatJobs stays off by default).
    await setFlags({ chatJobs: false });
    const off = await callWorker(CHAT_SUGGESTIONS_PATH, "GET", one.headers);
    expect(off.status).toBe(403);
    expect(off.body).toEqual({ error: "feature_disabled", feature: "chatJobs" });
    await setFlags({ chatJobs: true });

    // Without consent -> 403 consent_required.
    await consentWithdrawn(one.shop.tenant);
    expect((await callWorker(CHAT_SUGGESTIONS_PATH, "GET", one.headers)).status).toBe(403);
    await shopConsents(one.shop.tenant);

    // GET returns one suggestion, calls zero models, starts zero tasks.
    const got = await callWorker(CHAT_SUGGESTIONS_PATH, "GET", one.headers);
    expect(got.status).toBe(200);
    expect(got.headers.get("cache-control")).toBe("no-store");
    const sug = got.body.suggestion as { key: string; reason: string; job: { kind: string; member: string } } | null;
    expect(sug).not.toBeNull();
    expect(sug!.reason).toBe("waiting_customer");
    expect(sug!.job).toEqual({ kind: "reply", member: "nam" });
    expect((await tasksOf(one.shop.tenant)).length).toBe(0);
    expect((await usage(one.shop.tenant)).calls).toEqual([]);

    // Wrong workspace on dismiss -> 409 shop_mismatch.
    expect((await callWorker(CHAT_SUGGESTIONS_DISMISS_PATH, "POST", one.headers, { key: sug!.key, expectedShop: "pilot:other" })).status).toBe(409);

    // Dismiss ("Not yet") persists in TenantObject so subsequent GET returns null.
    const dismissed = await callWorker(CHAT_SUGGESTIONS_DISMISS_PATH, "POST", one.headers, { key: sug!.key, expectedShop: one.shop.tenant });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body).toEqual({ ok: true, key: sug!.key });
    expect((await callWorker(CHAT_SUGGESTIONS_PATH, "GET", one.headers)).body).toEqual({ suggestion: null });

    // Accepting a dismissed suggestion returns 409 suggestion_stale and starts nothing.
    const staleAccept = await callWorker(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", one.headers, {
      key: sug!.key,
      requestId: requestId(),
      expectedShop: one.shop.tenant,
    });
    expect(staleAccept.status).toBe(409);
    expect(staleAccept.body).toEqual({ error: "suggestion_stale" });
    expect((await tasksOf(one.shop.tenant)).length).toBe(0);

    // Tenant wipe removes suggestion dismissals and tombstones against late writes.
    await tenantDelete(bindings, one.shop.tenant);
    const afterWipe = await tenantCall(bindings, one.shop.tenant, `/suggestions?tenant=${encodeURIComponent(one.shop.tenant)}`);
    expect(await afterWipe.json()).toEqual({ dismissed: {} });
    const tombWrite = await tenantCall(bindings, one.shop.tenant, "/suggestions/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json", "x-suggestions": "1" },
      body: JSON.stringify({ tenant: one.shop.tenant, key: "reply:late", nowMs: Date.now() }),
    });
    expect(tombWrite.status).toBe(404);
  });

  it("accepts a live suggestion through startRun once (idempotent across duplicate presses), rejects client-supplied job fields, honors team pause, and keeps the line in Manut's main chat", async () => {
    const one = await askingShop();
    await write(one.shop, [[PLOY, "Do you have gift boxes left?"]]);
    await named(one.shop, PLOY, "Khun Ploy");

    const got = await callWorker(CHAT_SUGGESTIONS_PATH, "GET", one.headers);
    const sug = got.body.suggestion as { key: string; job: { kind: string; member: string } };
    expect(sug.job).toEqual({ kind: "reply", member: "nam" });

    // Extra client-supplied fields (attempting to override job kind/topic/member) are rejected 400.
    const bad = await callWorker(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", one.headers, {
      key: sug.key,
      requestId: requestId(),
      expectedShop: one.shop.tenant,
      job: { kind: "books_sheet", month: "2026-12" },
    });
    expect(bad.status).toBe(400);

    // Pause everyone: accept refuses 409 team_paused and starts nothing.
    const pausedRes = await routineWrite(bindings, one.shop.tenant, "/routines/team", {
      paused: true,
      nowMs: Date.now(),
      actor: { kind: "owner", id: one.accountId },
    });
    expect(pausedRes?.status).toBe(200);
    const paused = await callWorker(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", one.headers, {
      key: sug.key,
      requestId: requestId(),
      expectedShop: one.shop.tenant,
    });
    expect(paused.status).toBe(409);
    expect(paused.body).toEqual({ error: "team_paused", job: { kind: "reply", member: "nam" } });
    expect((await tasksOf(one.shop.tenant)).length).toBe(0);

    // Resume team, wire scripted worker provider, and accept.
    await routineWrite(bindings, one.shop.tenant, "/routines/team", {
      paused: false,
      nowMs: Date.now(),
      actor: { kind: "owner", id: one.accountId },
    });
    const expectedTaskId = await wireWorker(one.shop.tenant, sug.key, scripted("Yes, gift boxes are still in stock today."));

    const first = await callWorker(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", one.headers, {
      key: sug.key,
      requestId: requestId(),
      expectedShop: one.shop.tenant,
    });
    expect(first.status).toBe(200);
    expect(first.body.job).toEqual({ kind: "reply", member: "nam" });
    expect(first.body.taskId).toBe(expectedTaskId);
    expect((first.body.thread as { companion?: boolean }).companion).toBe(true);
    expect((first.body.answer as { job?: unknown }).job).toEqual({ kind: "reply", member: "nam", taskId: expectedTaskId });
    expect((await tasksOf(one.shop.tenant)).length).toBe(1);
    await ended(one.shop.tenant, expectedTaskId);

    // A second accept with a DIFFERENT requestId for the same suggestion key starts NO second job and returns already: true.
    const second = await callWorker(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", one.headers, {
      key: sug.key,
      requestId: requestId(),
      expectedShop: one.shop.tenant,
    });
    expect(second.status).toBe(200);
    expect(second.body.taskId).toBe(expectedTaskId);
    expect(second.body.already).toBe(true);
    expect((await tasksOf(one.shop.tenant)).length).toBe(1);

    // Suggestion no longer appears on GET once started, and a late dismiss preserves the "started" record.
    expect((await callWorker(CHAT_SUGGESTIONS_PATH, "GET", one.headers)).body).toEqual({ suggestion: null });
    expect((await callWorker(CHAT_SUGGESTIONS_DISMISS_PATH, "POST", one.headers, { key: sug.key, expectedShop: one.shop.tenant })).status).toBe(200);
    const storedAfter = await tenantCall(bindings, one.shop.tenant, `/suggestions?tenant=${encodeURIComponent(one.shop.tenant)}`);
    const storedJson = (await storedAfter.json()) as { dismissed: Record<string, { how: string; taskId?: string }> };
    expect(storedJson.dismissed[sug.key]?.how).toBe("started");
    expect(storedJson.dismissed[sug.key]?.taskId).toBe(expectedTaskId);
  });

  it("suggests and accepts a seasonal post from confirmed memory and yesterday's sales summary from confirmed payments, and bounds stored keys", async () => {
    const one = await askingShop();
    // Dec 20, 2026 10:00 Bangkok (03:00 UTC) -> 12 days until New Year 2027.
    const dec20 = Date.UTC(2026, 11, 20, 3, 0, 0);

    // Record a confirmed owner fact in TenantObject memory.
    const memRes = await tenantCall(bindings, one.shop.tenant, "/memory/remember", {
      method: "POST",
      headers: { "content-type": "application/json", "x-memory": "1" },
      body: JSON.stringify({ tenant: one.shop.tenant, text: "New Year gift sets sell out by Dec 27.", nowMs: dec20 }),
    });
    expect(memRes.status).toBe(200);

    // 1. Seasonal post comes first on Dec 20 (12 days before New Year 2027).
    const gotSeason = await callDirect(CHAT_SUGGESTIONS_PATH, "GET", one.headers, dec20);
    expect(gotSeason.status).toBe(200);
    expect(gotSeason.body.suggestion).toEqual({
      key: "season:new_year:2027",
      reason: "upcoming_date",
      event: "new_year",
      daysUntil: 12,
      job: { kind: "post", member: "pim" },
    });

    // Accept seasonal post -> starts Pim's post job.
    const postTaskId = await wireWorker(one.shop.tenant, "season:new_year:2027", scripted("Order your New Year gift sets early."));
    const accSeason = await callDirect(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", one.headers, dec20, {
      key: "season:new_year:2027",
      requestId: requestId(),
      expectedShop: one.shop.tenant,
    });
    expect(accSeason.status).toBe(200);
    expect(accSeason.body.job).toEqual({ kind: "post", member: "pim" });
    expect(accSeason.body.taskId).toBe(postTaskId);
    await ended(one.shop.tenant, postTaskId);

    // 2. Record a payment (stamped at current clock) and ask as of tomorrow Bangkok (fresh shop so no seasonal post matches).
    const salesShop = await askingShop();
    const payRes = await tenantCall(bindings, salesShop.shop.tenant, "/pilot/payments", {
      method: "POST",
      headers: { "content-type": "application/json", "x-pilot": "1" },
      body: JSON.stringify({
        tenant: salesShop.shop.tenant,
        orderRef: "ORD-1001",
        amountSatang: 45_000,
        promptPayId: "0812345678",
      }),
    });
    expect(payRes.status).toBe(200);
    const { payment } = (await payRes.json()) as { payment: { confirmedAt: string } };
    const payMs = Date.parse(payment.confirmedAt);
    const payBkk = new Date(payMs + 7 * 60 * 60 * 1000);
    const payDayIso = `${String(payBkk.getUTCFullYear()).padStart(4, "0")}-${String(payBkk.getUTCMonth() + 1).padStart(2, "0")}-${String(payBkk.getUTCDate()).padStart(2, "0")}`;
    const tomorrowMs = payMs + 24 * 60 * 60 * 1000;

    const gotSales = await callDirect(CHAT_SUGGESTIONS_PATH, "GET", salesShop.headers, tomorrowMs);
    expect(gotSales.status).toBe(200);
    expect(gotSales.body.suggestion).toEqual({
      key: `daily_summary:${payDayIso}`,
      reason: "yesterday_sales",
      day: payDayIso,
      job: { kind: "daily_summary", member: "ton" },
    });

    // Accept yesterday's sales -> starts Ton's daily_summary job.
    const sumKey = `daily_summary:${payDayIso}`;
    const sumTaskId = await wireWorker(salesShop.shop.tenant, sumKey, scripted("Yesterday's sales totalled 450 baht."));
    const accSales = await callDirect(CHAT_SUGGESTIONS_ACCEPT_PATH, "POST", salesShop.headers, tomorrowMs, {
      key: sumKey,
      requestId: requestId(),
      expectedShop: salesShop.shop.tenant,
    });
    expect(accSales.status).toBe(200);
    expect(accSales.body.job).toEqual({ kind: "daily_summary", member: "ton" });
    expect(accSales.body.taskId).toBe(sumTaskId);
    await ended(salesShop.shop.tenant, sumTaskId);

    // 3. Stored keys are capped at MAX_SUGGESTION_KEYS (FIFO eviction).
    for (let i = 0; i < MAX_SUGGESTION_KEYS + 5; i += 1) {
      const r = await tenantCall(bindings, one.shop.tenant, "/suggestions/dismiss", {
        method: "POST",
        headers: { "content-type": "application/json", "x-suggestions": "1" },
        body: JSON.stringify({ tenant: one.shop.tenant, key: `reply:cap-${i}`, nowMs: dec20 + i }),
      });
      expect(r.status).toBe(200);
    }
    const storedRes = await tenantCall(bindings, one.shop.tenant, `/suggestions?tenant=${encodeURIComponent(one.shop.tenant)}`);
    const stored = (await storedRes.json()) as { dismissed: Record<string, unknown> };
    expect(Object.keys(stored.dismissed).length).toBe(MAX_SUGGESTION_KEYS);
  });
});
