import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import { runDailySummary } from "../src/daily-summary";
import { startAttempt, type JobFlags } from "../src/job-flow";
import { callModel } from "../src/model-gateway";
import { bangkokMonth, DEFAULT_CAP_SATANG, MILLISATANG_PER_SATANG } from "../src/model-price";
import { standInProvider, type ChatRequest, type ModelProvider } from "../src/model-provider";
import { summaryDay } from "../src/schedule-object";
import { MAX_SELF_SERVE_FREE_CAP_SATANG } from "../src/self-serve-cap";
import { tenantCall } from "../src/tenant-data";
import { WORKER_MODEL } from "../src/workers";
import { trustedTaskPut } from "./authenticated-fixtures";
import { admin, asSession, bindings, callWith, forgetTodaysMakes, signIn } from "./people-fixtures";

// Item 305c: the self-serve free cap, wired through the meter's reserve, `GET /v1/budget`, the operator's usage page, the
// daily summary and the job flow together, so what a person is shown is what the meter holds them to
// (docs/decisions/305c-free-cap.md). Every test sets the var on a copy of the bindings only: no environment sets it.

const FREE = 2_000;
const ZONE = "Asia/Bangkok";
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const enc = encodeURIComponent;
/// The values a mistyped var could hold. Each must behave exactly as unset.
const BAD: (string | number)[] = [String(MAX_SELF_SERVE_FREE_CAP_SATANG + 1), MAX_SELF_SERVE_FREE_CAP_SATANG + 1, "2,000",
  "-1", -1, "two thousand", "", "20.5", 20.5, "1e3", " 2000"];

const withCap = (value: string | number | undefined): Env => {
  const target = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
  if (value !== undefined) target.SELF_SERVE_FREE_CAP_SATANG = value;
  return target;
};

/// The one clock every test here reads, set before any fixture: a run that starts near a Bangkok month's end would
/// otherwise reserve in one month and read in the next. Only `Date` is faked, so timers and the pool's own waits run.
const BANGKOK_OFFSET_MS = 7 * 3600 * 1000;
const NEAR_MONTH_END_DAY = 28;
function freezeClock(): void {
  const real = Date.now();
  const bangkok = new Date(real + BANGKOK_OFFSET_MS);
  // Within the last days of a month the clock moves to its fifteenth, noon, Bangkok time, so no step can cross the end.
  const frozen = bangkok.getUTCDate() >= NEAR_MONTH_END_DAY
    ? Date.UTC(bangkok.getUTCFullYear(), bangkok.getUTCMonth(), 15, 12) - BANGKOK_OFFSET_MS
    : real;
  vi.useFakeTimers({ toFake: ["Date"], now: frozen });
}

beforeEach(async () => {
  freezeClock();
  await forgetTodaysMakes();
  // Nothing leaves the Worker: a call that tried would fail its test.
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/// A model provider that answers as the stand-in does and keeps every request it was sent.
function recording(): { requests: ChatRequest[]; provider: ModelProvider } {
  const requests: ChatRequest[] = [];
  const inner = standInProvider();
  return { requests, provider: { id: inner.id, missing: inner.missing, async complete(request) {
    requests.push(structuredClone(request));
    return inner.complete(request);
  } } };
}

const REQUEST: ChatRequest = { model: WORKER_MODEL, system: "You write posts.", maxOutputTokens: 200,
  messages: [{ role: "user", content: "Draft a post." }] };

type Owner = { authorization: string };

/// A workspace its owner made, which waits for an operator, with the owner's consent to cloud work.
async function waitingTeam(): Promise<{ tenant: string; owner: Owner }> {
  const made = await asSession<{ shop: { id: string }; session: { accessToken: string }; teamWaits?: string }>(
    (await signIn()).headers, "POST", "/v1/shops/new", { name: `Free ${crypto.randomUUID().slice(0, 6)}`, ownerName: "Dao",
      template: null });
  expect(made.status).toBe(201);
  expect(made.body.teamWaits).toBe("not_counted_in");
  const tenant = made.body.shop.id;
  expect((await tenantCall(bindings, tenant, "/consent", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenant, cloudWork: true }) })).status).toBe(200);
  return { tenant, owner: { authorization: `Bearer ${made.body.session.accessToken}` } };
}

const countIn = async (tenant: string) =>
  expect((await admin("POST", "/v1/admin/pilot/gate/cohort", { tenant, counted: true })).status).toBe(200);

const budget = (target: Env, owner: Owner) => callWith(target, "/v1/budget", { headers: owner });
const usage = (target: Env, tenant: string) => callWith(target, `/v1/admin/model/usage?tenant=${enc(tenant)}`,
  { operator: true });

/// The meter's reserve, asked directly as the Worker asks it.
async function reserve(tenant: string, worstMillisatang: number, freeCapSatang?: unknown) {
  const response = await tenantCall(bindings, tenant, "/model/reserve", { method: "POST",
    headers: { "content-type": "application/json", "x-model": "1" },
    body: JSON.stringify({ tenant, model: WORKER_MODEL, feature: "team_work", member: "pim", worstMillisatang, defaultCapSatang: DEFAULT_CAP_SATANG,
      ...(freeCapSatang === undefined ? {} : { freeCapSatang }), nowMs: Date.now() }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("with the free cap off", () => {
  it("unset: a waiting team makes no call and its budget page reads exactly as before", async () => {
    const team = await waitingTeam();
    const model = recording();
    expect(await callModel(withCap(undefined), team.tenant, "manut_chat", "manut", REQUEST, { provider: model.provider }))
      .toEqual({ ok: false, status: 403, error: "not_counted_in" });
    expect(model.requests).toEqual([]);
    // The page shows the counted-in cap it always showed, with no word of a free cap.
    expect(await budget(withCap(undefined), team.owner)).toEqual({ status: 200, body: { month: bangkokMonth(Date.now()),
      capSatang: DEFAULT_CAP_SATANG, spentSatang: 0, heldSatang: 0, remainingSatang: DEFAULT_CAP_SATANG } });
    const read = await usage(withCap(undefined), team.tenant);
    expect(read.body).toMatchObject({ capSatang: DEFAULT_CAP_SATANG, capSource: "default", heldSatang: 0 });
    expect(read.body).not.toHaveProperty("freeCap");
  });

  it("0 is off as unset is", async () => {
    const team = await waitingTeam();
    expect(await callModel(withCap("0"), team.tenant, "manut_chat", "manut", REQUEST, { provider: recording().provider }))
      .toMatchObject({ ok: false, status: 403, error: "not_counted_in" });
    expect((await budget(withCap(0), team.owner)).body).not.toHaveProperty("freeCap");
  });

  it("a value that cannot be read is off: the waiting team spends nothing, and a counted-in team is not stopped", async () => {
    const waiting = await waitingTeam();
    const counted = await waitingTeam();
    await countIn(counted.tenant);
    const unset = (await budget(withCap(undefined), waiting.owner)).body;
    for (const value of BAD) {
      const model = recording();
      expect(await callModel(withCap(value), waiting.tenant, "manut_chat", "manut", REQUEST, { provider: model.provider }), String(value))
        .toEqual({ ok: false, status: 403, error: "not_counted_in" });
      expect(model.requests, String(value)).toEqual([]);
      expect((await budget(withCap(value), waiting.owner)).body, String(value)).toEqual(unset);
      expect(await callModel(withCap(value), counted.tenant, "manut_chat", "manut", REQUEST, { provider: model.provider }), String(value))
        .toMatchObject({ ok: true });
    }
  });
});

describe("with the free cap on", () => {
  it("lets a waiting team spend within it, and every reader shows the same cap", async () => {
    const team = await waitingTeam();
    const target = withCap(String(FREE));
    const model = recording();
    const answered = await callModel(target, team.tenant, "manut_chat", "manut", REQUEST, { provider: model.provider });
    expect(answered).toMatchObject({ ok: true });
    expect(model.requests).toHaveLength(1);
    const spent = answered.ok ? answered.costSatang : NaN;
    const page = await budget(target, team.owner);
    expect(page).toEqual({ status: 200, body: { month: bangkokMonth(Date.now()), capSatang: FREE, spentSatang: spent,
      heldSatang: 0, remainingSatang: expect.any(Number), freeCap: true } });
    expect(page.body.remainingSatang).toBeLessThanOrEqual(FREE - spent);
    expect(page.body.remainingSatang).toBeGreaterThanOrEqual(FREE - spent - 1);
    expect((await usage(target, team.tenant)).body).toMatchObject({ capSatang: FREE, capSource: "free", freeCap: true,
      counts: { ok: 1 } });
  });

  it("holds a call that reaches the free cap exactly, and refuses one satang more, naming the free cap", async () => {
    const team = await waitingTeam();
    const whole = FREE * MILLISATANG_PER_SATANG;
    expect((await reserve(team.tenant, whole + 1, FREE))).toMatchObject({ status: 402,
      body: { error: "budget_exceeded", capSatang: FREE, freeCap: true } });
    expect((await reserve(team.tenant, whole, FREE)).status).toBe(200);
    expect((await reserve(team.tenant, 1, FREE))).toMatchObject({ status: 402, body: { capSatang: FREE, freeCap: true } });
  });

  it("says freeCap on the gateway's refusal, so the chat can say the free allowance is used", async () => {
    const team = await waitingTeam();
    const big: ChatRequest = { ...REQUEST, maxOutputTokens: 16_000 };
    const refused = await callModel(withCap("1"), team.tenant, "manut_chat", "manut", big, { provider: recording().provider });
    expect(refused).toMatchObject({ ok: false, status: 402, error: "budget_exceeded", capSatang: 1, freeCap: true });
  });

  it("keeps an operator's lower cap, zero among them", async () => {
    const team = await waitingTeam();
    const target = withCap(String(FREE));
    expect((await callWith(target, "/v1/admin/model/cap", { method: "PUT", operator: true,
      body: { tenant: team.tenant, capSatang: 500 } })).body).toMatchObject({ capSatang: 500, capSource: "override",
      freeCap: true });
    expect((await budget(target, team.owner)).body).toMatchObject({ capSatang: 500, freeCap: true });
    expect((await reserve(team.tenant, 500 * MILLISATANG_PER_SATANG + 1, FREE)).body).toMatchObject({ capSatang: 500 });
    await callWith(target, "/v1/admin/model/cap", { method: "PUT", operator: true, body: { tenant: team.tenant, capSatang: 0 } });
    expect((await reserve(team.tenant, 1, FREE))).toMatchObject({ status: 402, body: { capSatang: 0 } });
  });

  it("never raises a team's room: an operator's higher cap still leaves the free cap", async () => {
    const team = await waitingTeam();
    const target = withCap(String(FREE));
    await callWith(target, "/v1/admin/model/cap", { method: "PUT", operator: true,
      body: { tenant: team.tenant, capSatang: 50_000 } });
    expect((await budget(target, team.owner)).body).toMatchObject({ capSatang: FREE, freeCap: true });
  });

  it("gives the counted-in cap once an operator counts the team in, and says no more of a free cap", async () => {
    const team = await waitingTeam();
    const target = withCap(String(FREE));
    expect((await reserve(team.tenant, FREE * MILLISATANG_PER_SATANG, FREE)).status).toBe(200);
    await countIn(team.tenant);
    const page = (await budget(target, team.owner)).body;
    expect(page).toMatchObject({ capSatang: DEFAULT_CAP_SATANG });
    expect(page).not.toHaveProperty("freeCap");
    const more = await reserve(team.tenant, 1, FREE);
    expect(more.status).toBe(200);
    expect(more.body).not.toHaveProperty("freeCap");
  });

  it("measures no threshold against a free cap once the team is counted in, and notes the counted-in cap's on its next call", async () => {
    const team = await waitingTeam();
    const month = bangkokMonth(Date.now());
    const crossings = async () => {
      const response = await tenantCall(bindings, team.tenant, `/model/usage?tenant=${enc(team.tenant)}&month=${month}`);
      return ((await response.json()) as { totals: { crossings?: unknown[] } }).totals.crossings ?? [];
    };
    const settle = async (callId: unknown, satang: number) => expect((await tenantCall(bindings, team.tenant, "/model/settle",
      { method: "POST", headers: { "content-type": "application/json", "x-model": "1" }, body: JSON.stringify({ tenant: team.tenant,
        callId, inputTokens: 1, outputTokens: 1, millisatang: satang * MILLISATANG_PER_SATANG, nowMs: Date.now() }) })).status).toBe(200);
    const first = await reserve(team.tenant, 1_500 * MILLISATANG_PER_SATANG, FREE);
    await settle(first.body.callId, 1_500);
    const second = await reserve(team.tenant, 200 * MILLISATANG_PER_SATANG, FREE);
    await countIn(team.tenant);
    // 1,700 satang is 85% of the free cap that was remembered, and 8.5% of the cap now in effect: no 80% note is true.
    await settle(second.body.callId, 200);
    expect(await crossings()).toEqual([]);
    // The next reservation reseeds the month with the counted-in cap, which 1,700 satang is far under.
    expect((await reserve(team.tenant, 1, FREE)).status).toBe(200);
    expect(await crossings()).toEqual([]);
  });

  it("refuses a free cap the meter cannot read, before anything is held", async () => {
    const team = await waitingTeam();
    for (const value of [MAX_SELF_SERVE_FREE_CAP_SATANG + 1, -1, 1.5, "2000", null, true]) {
      expect((await reserve(team.tenant, 1, value)), String(value)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect((await usage(withCap(String(FREE)), team.tenant)).body).toMatchObject({ heldSatang: 0, counts: { refused: 0 } });
  });
});

describe("the job flow and the daily summary read the same cap", () => {
  it("tells a waiting team's job what is left of the free cap", async () => {
    const team = await waitingTeam();
    const taskId = `free-task-${crypto.randomUUID()}`;
    expect((await tenantCall(bindings, team.tenant, "/index", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: team.tenant, taskId }) })).status).toBe(200);
    expect((await trustedTaskPut(taskId, { id: taskId, title: "A post", objective: "Draft a post.", state: "draft",
      location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: new Date().toISOString() }, team.tenant)).status).toBe(200);
    const started = await startAttempt(withCap(String(FREE)), { tenant: team.tenant, taskId, executorId: "stand-in" },
      { flags: on });
    expect(started).toMatchObject({ ok: true, job: { capSatang: FREE } });
  });

  it("asks the model for a summary within the free cap, and nothing once the free cap has no room", async () => {
    const instant = Date.now();
    const day = summaryDay(ZONE, instant - 24 * 3600 * 1000);
    const summaryReady = async () => {
      const team = await waitingTeam();
      expect((await asSession(team.owner, "POST", "/v1/feed/summary", { on: true })).status).toBe(200);
      expect((await tenantCall(bindings, team.tenant, "/updates/post", { method: "POST",
        headers: { "content-type": "application/json", "x-updates": "1" },
        body: JSON.stringify({ tenant: team.tenant, kind: "job.done", member: "ton", at: day.fromMs + 3600 * 1000,
          opens: { task: "t-1" }, params: { taskId: "t-1" } }) })).status).toBe(200);
      return team;
    };
    const target = { ...withCap(String(FREE)), BUDDY_CHAT: "1" } as Env;
    // A team whose free cap is all held has no room: the summary says the budget is used and asks no model. Under the
    // counted-in cap the page showed before, it would have had ฿200 of room and asked.
    const full = await summaryReady();
    expect((await reserve(full.tenant, FREE * MILLISATANG_PER_SATANG, FREE)).status).toBe(200);
    const none = recording();
    expect(await runDailySummary(target, full.tenant, day, { provider: none.provider, now: () => instant })).toBe("budget");
    expect(none.requests).toEqual([]);
    // The summary's own check saw the free cap, so the gateway was never asked and the ledger counts no refusal.
    expect((await usage(target, full.tenant)).body).toMatchObject({ counts: { refused: 0 } });
    const room = await summaryReady();
    const asked = recording();
    expect(await runDailySummary(target, room.tenant, day, { provider: asked.provider, now: () => instant })).toBe("posted");
    expect(asked.requests).toHaveLength(1);
  });
});
