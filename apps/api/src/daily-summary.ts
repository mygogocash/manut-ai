/// Manut's daily summary (item 333b; docs/pilot-api.md, "Manut's daily summary"; docs/decisions/333b-daily-summary.md): once a
/// day, at the hour the owner chose, Manut writes one short summary of the day before from that day's feed posts, through the
/// model gateway, and posts it to the feed as a `summary`. Off by default, and it spends from the shop's AI budget only while the
/// owner has it on (the owner, 5 Dec 2026).
///
/// - `GET /v1/feed/summary`: the switch, with the most one day's summary can cost (`maxDailySatang`, from the call's token caps).
/// - `POST /v1/feed/summary` with `{ on, hour?, minute?, language?, timeZone? }`: the switch, set by the owner alone.
///
/// Only the owner's own session reads or sets it: a helper is refused 403 `owner_only`, whatever the owner lets them see, as
/// every owner route refuses one, and the operator key is no session at all.
///
/// What reaches the model. The day's posts as counts by kind and nothing else (update-store.ts, `dayCounts`): a post holds no
/// customer's words, no name and nothing typed, and the counts drop even the ids and times. The call goes through `callModel`,
/// the one gateway chat's messages go through: priced, held against the shop's monthly cap, and settled at what the provider
/// bills. Its answer is masked by the app's one masker and capped before it is kept (update-store.ts, `keptSummaryText`).
///
/// When nothing is written. A run is checked in the order chat checks a message, cheapest first, and stops at the first that
/// says no, having spent nothing: the switch (off: the clock removes itself), Manut's AI switch (`buddyChat`, the switch chat
/// checks), the shop's consent to cloud work, a day with no posts, and the budget's room for the call's worst case. A refused or
/// failed call posts nothing. Only the budget says why, once a month, in one fixed sentence (`summary.skipped`).

import { maskSecrets } from "@manut/mask-secrets";
import { readJsonBody } from "./body";
import { CHAT_MODEL } from "./chat";
import { callModel, type ModelGatewayEnv } from "./model-gateway";
import type { UsageState } from "./model-meter";
import { bangkokMonth, ceilSatang, costMillisatang, gatewaySettings, MILLISATANG_PER_SATANG, priceOf,
  worstCaseMillisatang, type GatewaySettingsEnv } from "./model-price";
import type { ChatRequest, ModelProvider } from "./model-provider";
import { callerOf, ownerActor, readShop, type PeopleEnv } from "./people";
import { shownCap } from "./self-serve-cap";
import { isHour, isLanguage, isMinute, isTimeZone, type SummaryLanguage, type SummarySwitch } from "./summary-store";
import { authCall, scheduleStub, tenantCall, type TenantDataEnv } from "./tenant-data";
import { MAX_SUMMARY_CHARS, postUpdate, UPDATE_KINDS, type DayCounts } from "./update-store";

export const SUMMARY_PATH = "/v1/feed/summary";
/// The model a summary is written with: chat's, the gateway's cheapest.
const SUMMARY_MODEL = CHAT_MODEL;
/// A summary is two or three short sentences; this is room for them in any of its languages, and what the gateway holds.
export const SUMMARY_MAX_OUTPUT_TOKENS = 200;
/// The most input a summary's call can send, by the gateway's own estimate: its fixed instructions and one line a kind. A test
/// holds the largest request this module can build under it, so the daily cost said to the owner is never below the truth.
export const SUMMARY_MAX_INPUT_TOKENS = 1_500;
const MAX_BODY_BYTES = 4 * 1024;
const BODY_KEYS = ["on", "hour", "minute", "language", "timeZone"];

export type SummaryEnv = PeopleEnv & ModelGatewayEnv & GatewaySettingsEnv & Pick<TenantDataEnv, "TENANT" | "AUTH" | "SCHEDULES"> & {
  /// The environment's default for Manut's chat switch, as index.ts reads it when no dynamic flag is set.
  BUDDY_CHAT?: string;
};
/// The gateway's call and the clock, for tests, as `callModel` takes them.
export type SummaryOptions = { provider?: ModelProvider; now?: () => number };

function json(data: unknown, status = 200): Response {
  // The owner's own setting: no browser or proxy keeps a copy.
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The most one day's summary can cost, in whole satang rounded up: the call's input and output caps at the model's price. Null
/// when the gateway's settings cannot be read, which also means no summary could be written.
export function maxDailySatang(env: GatewaySettingsEnv): number | null {
  const settings = gatewaySettings(env);
  const price = priceOf(SUMMARY_MODEL);
  if (!settings.ok || !price) return null;
  return ceilSatang(costMillisatang(price, { inputTokens: SUMMARY_MAX_INPUT_TOKENS, outputTokens: SUMMARY_MAX_OUTPUT_TOKENS },
    settings.settings.satangPerUsd));
}

/// `/v1/feed/summary`, or null for any other path. The order every owner route keeps: who is asking (401 or 503), the role
/// (403 `owner_only`), the method (405), the query and the body (400 or 413), then the shop (404 for a person's own sign-in).
export async function summaryRoute(request: Request, url: URL, env: SummaryEnv): Promise<Response | null> {
  if (url.pathname !== SUMMARY_PATH) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  let change: Record<string, unknown> | null = null;
  if (request.method === "POST") {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (!isRecord(body) || (body.on !== undefined && typeof body.on !== "boolean") || Object.keys(body).length === 0 || !Object.keys(body).every((name) => BODY_KEYS.includes(name)) ||
        (body.hour !== undefined && !isHour(body.hour)) || (body.minute !== undefined && !isMinute(body.minute)) ||
        (body.language !== undefined && !isLanguage(body.language)) ||
        (body.timeZone !== undefined && !isTimeZone(body.timeZone))) {
      return json({ error: "invalid_request" }, 400);
    }
    change = body;
  }
  try {
    // A summary is a pilot shop's: a person's own sign-in acts for their own tenant, which has none.
    const shop = await readShop(env, caller.shop);
    if (!shop) return json({ error: "not_found" }, 404);
    const current = await readSwitchOf(env, shop.tenant);
    if (!current) return json({ error: "summary_unavailable" }, 503);
    if (change === null) return json(viewOf(current, env));
    const next = {
      // A body without `on` is an edit of the hour or language alone: the switch stays as the store holds it now, so a device
      // that read it earlier can never turn the summary on again by moving the hour.
      on: (change.on as boolean | undefined) ?? current.on,
      hour: (change.hour as number | undefined) ?? current.hour,
      minute: (change.minute as number | undefined) ?? current.minute,
      timeZone: (change.timeZone as string | undefined) ?? current.timeZone,
      language: (change.language as SummaryLanguage | undefined) ?? current.language,
    };
    // Turning on keeps the clock first and the switch after: a switch that could not be written leaves a clock that finds it
    // off at its hour and removes itself. Turning off writes the switch first, which is what every run reads, so the next run
    // stops even if the clock cannot be told now.
    if (next.on && !(await setClock(env, shop.tenant, next))) return json({ error: "summary_unavailable" }, 503);
    const written = await tenantCall(env, shop.tenant, "/summary", { method: "POST",
      headers: { "content-type": "application/json", "x-summary": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...change, actor: ownerActor(caller) }) }).catch(() => null);
    if (!written?.ok) {
      await written?.body?.cancel();
      if (next.on) {
        // A refused write leaves the switch as it was, but a request that never answered may have committed, so the clock goes to
        // the hour the store holds now: the hour a run happens at is the hour the owner's app reads. When that cannot be read,
        // the clock keeps the new hour, which is what a committed write would have wanted. A switch that was off has no clock to
        // go back to, and the one just made finds it off and removes itself.
        const persisted = await readSwitchOf(env, shop.tenant);
        if (persisted?.on) await setClock(env, shop.tenant, persisted);
      }
      return json({ error: "summary_unavailable" }, 503);
    }
    const kept = (await written.json()) as SummarySwitch;
    // A device turning the summary off at the same moment can remove the clock made above after this switch write is still to
    // come, and its own read then finds the switch off and leaves it. The clock is made once more now the switch is on, so the
    // last of the two requests to finish leaves them agreeing. The switch is committed by now and the first clock is armed at
    // the same hour, so a failure here is not a failed save: the answer says what was kept.
    // The clock follows the record the store committed, not `next`: an edit that left the switch out may have met a turn-off that
    // finished after this request read the record, and the store kept that.
    // A turn-on is never answered as on with no clock behind it: nothing would ever run, and the owner would believe it did.
    // The clock is tried once more; if that fails too the switch is put back off (only if it is still the very record this
    // request wrote, so another device's later change is never undone) and the answer is a failed save, which the app shows
    // and reads the switch again after. The first clock, if it was armed, finds the switch off at its hour and removes itself.
    if (kept.on && !(await setClock(env, shop.tenant, kept)) && !(await setClock(env, shop.tenant, kept))) {
      // The store checks the record's stamp itself at the write (`ifUpdatedAt`): a read here and a write there leave room for
      // another device's save in between, and an unconditional off would undo it.
      const back = await tenantCall(env, shop.tenant, "/summary", { method: "POST",
        headers: { "content-type": "application/json", "x-summary": "1" },
        body: JSON.stringify({ tenant: shop.tenant, on: false, ifUpdatedAt: kept.updatedAt }) }).catch(() => null);
      await back?.body?.cancel();
      return json({ error: "summary_unavailable" }, 503);
    }
    if (!kept.on) {
      await removeClock(env, shop.tenant);
      // Another device can turn the summary on between this switch write and the removal above, and the removal would then take
      // the clock that enable just made: the switch is on and nothing ever runs. The switch is read again once the clock is gone,
      // and a clock is made again for a switch that is on, so the last of the two requests to finish leaves them agreeing.
      const now = await readSwitchOf(env, shop.tenant);
      if (now?.on) await setClock(env, shop.tenant, now);
    }
    return json(viewOf(kept, env));
  } catch {
    return json({ error: "summary_unavailable" }, 503);
  }
}

/// The switch as the owner's app reads it: the record and the most a day can cost.
function viewOf(record: SummarySwitch, env: GatewaySettingsEnv): SummarySwitch & { maxDailySatang: number | null } {
  return { on: record.on, hour: record.hour, minute: record.minute, timeZone: record.timeZone, language: record.language,
    updatedAt: record.updatedAt, maxDailySatang: maxDailySatang(env) };
}

async function readSwitchOf(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<SummarySwitch | null> {
  const response = await tenantCall(env, tenant, `/summary?tenant=${encodeURIComponent(tenant)}`).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    return null;
  }
  return (await response.json()) as SummarySwitch;
}

async function setClock(env: Pick<TenantDataEnv, "SCHEDULES">, tenant: string,
  at: { hour: number; minute: number; timeZone: string }): Promise<boolean> {
  try {
    const response = await scheduleStub(env, tenant).fetch(new Request("https://schedules/summary-clock", { method: "POST",
      headers: { "content-type": "application/json", "x-tenant": tenant, "x-summary": "1" },
      body: JSON.stringify({ hour: at.hour, minute: at.minute, timeZone: at.timeZone }) }));
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/// Best effort: a clock left behind finds the switch off at its hour and removes itself.
async function removeClock(env: Pick<TenantDataEnv, "SCHEDULES">, tenant: string): Promise<void> {
  try {
    const response = await scheduleStub(env, tenant).fetch(new Request("https://schedules/summary-clock", { method: "DELETE",
      headers: { "x-tenant": tenant, "x-summary": "1" } }));
    await response.body?.cancel();
  } catch {
    // See above.
  }
}

/// What one run did, for the clock's record and for tests. `off` tells the clock to remove itself.
export type SummaryOutcome = "off" | "ai_off" | "no_consent" | "no_posts" | "budget" | "failed" | "posted" | "unavailable";

/// The day a run is about: its first and last moments (`fromMs` inclusive, `toMs` exclusive) and its date in the shop's zone.
export type SummaryDay = { fromMs: number; toMs: number; day: string };

/// One run of the daily summary for `tenant` and the day before its hour. The schedule object's clock calls it at most once a
/// day (schedule-object.ts, `summarySweep`).
export async function runDailySummary(env: SummaryEnv, tenant: string, day: SummaryDay, options: SummaryOptions = {}):
  Promise<SummaryOutcome> {
  const now = options.now ?? Date.now;
  const record = await readSwitchOf(env, tenant);
  if (!record) return "unavailable";
  if (!record.on) return "off";
  if (!(await aiSwitchOn(env))) return "ai_off";
  const consent = await tenantCall(env, tenant, `/consent?tenant=${encodeURIComponent(tenant)}`).catch(() => null);
  if (!consent?.ok) {
    await consent?.body?.cancel();
    return "unavailable";
  }
  if (((await consent.json()) as { cloudWork?: unknown }).cloudWork !== true) return "no_consent";
  const read = await tenantCall(env, tenant,
    `/updates/day?tenant=${encodeURIComponent(tenant)}&from=${day.fromMs}&to=${day.toMs}`).catch(() => null);
  if (!read?.ok) {
    await read?.body?.cancel();
    return "unavailable";
  }
  const { counts } = (await read.json()) as { counts: DayCounts };
  if (Object.values(counts).every((count) => !count)) return "no_posts";

  const request = summaryRequest(counts, day.day, record.language);
  const room = await budgetRoom(env, tenant, request, now());
  if (room === null) return "unavailable";
  if (!room) {
    await skippedForBudget(env, tenant, now());
    return "budget";
  }
  const answered = await callModel(env, tenant, "daily_summary", request, options);
  if (!answered.ok) {
    if (answered.status === 402) {
      await skippedForBudget(env, tenant, now());
      return "budget";
    }
    return "failed";
  }
  // A model that stopped for any reason but finishing (a refusal, the output cap) wrote no summary to keep.
  if (answered.stopReason !== "end_turn") return "failed";
  const text = [...maskSecrets(answered.text.trim())].slice(0, MAX_SUMMARY_CHARS).join("").trim();
  if (text === "") return "failed";
  const posted = await postUpdate(env, tenant, { kind: "summary", member: "manut", at: now(), opens: { page: "team" },
    params: { day: day.day }, once: `summary:${day.day}`, text });
  return posted ? "posted" : "failed";
}

/// Manut's AI switch: `buddyChat`, the switch chat checks before it asks the gateway, read as index.ts reads it (the dynamic
/// flag when one is set, else the environment's default). Unreadable flags read as the default, as index.ts does.
async function aiSwitchOn(env: Pick<SummaryEnv, "AUTH" | "BUDDY_CHAT">): Promise<boolean> {
  try {
    const response = await authCall(env, "/flags");
    if (response.ok) {
      const flags = (await response.json()) as { buddyChat?: unknown };
      if (typeof flags.buddyChat === "boolean") return flags.buddyChat;
    } else {
      await response.body?.cancel();
    }
  } catch {
    // The default below.
  }
  return env.BUDDY_CHAT === "1";
}

/// Whether this month's budget has room for the call's worst case, read as `GET /v1/budget` reads it: true, false, or null when
/// the meter or the gateway's settings cannot be read. The gateway checks again when it holds the call; this is so a budget at its
/// limit is never even asked, and the ledger keeps no refusal for a summary.
async function budgetRoom(env: SummaryEnv, tenant: string, request: ChatRequest, nowMs: number): Promise<boolean | null> {
  const settings = gatewaySettings(env);
  const price = priceOf(request.model);
  if (!settings.ok || !price) return null;
  const response = await tenantCall(env, tenant,
    `/model/usage?tenant=${encodeURIComponent(tenant)}&month=${bangkokMonth(nowMs)}`).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    return null;
  }
  const state = (await response.json()) as UsageState;
  // The same cap the reserve holds the team to and `GET /v1/budget` shows (self-serve-cap.ts).
  const cap = shownCap(env, settings.settings.defaultCapSatang, state);
  const held = state.holds.reduce((sum, hold) => sum + hold.worstMillisatang, 0);
  const left = cap.capSatang * MILLISATANG_PER_SATANG - state.totals.spentMillisatang - held;
  return left >= worstCaseMillisatang(price, request, settings.settings.satangPerUsd);
}

/// The one fixed sentence said when the budget was why there is no summary, at most once a Bangkok month (the budget's month).
function skippedForBudget(env: SummaryEnv, tenant: string, nowMs: number): Promise<boolean> {
  const month = bangkokMonth(nowMs);
  return postUpdate(env, tenant, { kind: "summary.skipped", member: "manut", at: nowMs, opens: { page: "budget" },
    params: { reason: "budget_used", month }, once: `summary-skipped:${month}` });
}

/// What each kind counts, as the model is told it: plain words, never a post's own fields.
const KIND_WORDS: Readonly<Record<keyof DayCounts, string>> = {
  "job.done": "jobs the team finished",
  "job.failed": "jobs the team could not finish",
  "routine.done": "routines that ran",
  "routine.failed": "routines that did not finish",
  "night.replied": "order questions answered overnight under the owner's allowance",
  "team.paused_long": "reminders that the whole team has been paused for a day or more",
  "device.new": "helper sign-ins on a new device",
  "budget.near": "notices that the month's AI budget is nearly used",
};

const LANGUAGE_NAMES: Readonly<Record<SummaryLanguage, string>> = {
  en: "English", ja: "Japanese", ko: "Korean", zh: "Simplified Chinese", th: "Thai",
};

/// The summary's call: fixed instructions and one line a kind that happened, with its count. Nothing else is in it.
export function summaryRequest(counts: DayCounts, day: string, language: SummaryLanguage): ChatRequest {
  const lines = UPDATE_KINDS.flatMap((kind) => {
    if (kind === "summary" || kind === "summary.skipped") return [];
    const count = counts[kind];
    return count ? [`- ${KIND_WORDS[kind]}: ${count}`] : [];
  });
  const system = [
    "You are Manut, the lead of a small business's AI team, writing the owner a short note about yesterday at work.",
    `Write in ${LANGUAGE_NAMES[language]}, in two or three plain, friendly sentences, under 400 characters, with no heading, list or emoji.`,
    "Use only the counts you are given. Do not invent events, names, customers or numbers, and do not suggest spending money.",
  ].join("\n");
  return {
    model: SUMMARY_MODEL,
    system,
    messages: [{ role: "user", content: `What happened at work on ${day}:\n${lines.join("\n")}` }],
    maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
  };
}
