/// The owner's switch for Manut's daily summary (item 333b; docs/pilot-api.md, "Manut's daily summary"), kept in the shop's
/// TenantObject (`t:${tenant}`) beside the feed it posts to, so the tenant export reads it and every tenant wipe removes it.
///
/// The record is the truth about whether a summary may be written. The schedule object's clock (schedule-object.ts) only says
/// when to look: each run reads this record again before anything else, so a switch turned off stops the next run even if the
/// clock could not be told, and a clock that finds it off removes itself.
///
/// Absent means off: an upgrade, a new device or a new shop never turns a model call on by itself.
///
/// Only the Worker reaches these paths: a write also needs the `x-summary` header, as `x-updates` and `x-people` are.

import { readJsonBody } from "./body";
import { actorOr, auditPutSync } from "./audit-log";
import { isValidTenant } from "./companies";

/// When a summary posts unless the owner says otherwise: eight in the morning, in the shop's time zone.
export const DEFAULT_HOUR = 8;
export const DEFAULT_MINUTE = 0;
/// The shop's time zone unless the owner's desktop names another. The pilot's shops are in Thailand, and no shop record keeps a
/// zone of its own yet.
export const DEFAULT_TIME_ZONE = "Asia/Bangkok";
/// The languages a summary can be written in: the desktop's dictionaries, and Thai for the owner the app is for.
export const SUMMARY_LANGUAGES = ["en", "ja", "ko", "zh", "th"] as const;
export type SummaryLanguage = (typeof SUMMARY_LANGUAGES)[number];

export type SummarySwitch = { on: boolean; hour: number; minute: number; timeZone: string; language: SummaryLanguage;
  updatedAt: string | null };

const MAX_BODY_BYTES = 4 * 1024;
const key = (tenant: string) => `daily-summary:${encodeURIComponent(tenant)}`;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Whether `zone` is a time zone the runtime knows. A raw offset Intl accepts but the schedule's quarter-hour grid cannot match
/// is refused by the schedule object, which answers whether it can keep the clock.
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length === 0 || zone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const isHour = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 23;
/// A quarter of an hour, so the time is one the schedule's grid always lands on in every zone.
export const isMinute = (value: unknown): value is number => value === 0 || value === 15 || value === 30 || value === 45;
export const isLanguage = (value: unknown): value is SummaryLanguage => (SUMMARY_LANGUAGES as readonly unknown[]).includes(value);

/// The switch as it is kept, or the default (off, 08:00 Bangkok, English) when the shop has never set it.
export function readSwitch(kv: SyncKvStorage, tenant: string): SummarySwitch {
  return kv.get<SummarySwitch>(key(tenant)) ?? { on: false, hour: DEFAULT_HOUR, minute: DEFAULT_MINUTE,
    timeZone: DEFAULT_TIME_ZONE, language: "en", updatedAt: null };
}

/// `/summary*` on a TenantObject:
/// - `GET /summary?tenant=`: the switch (the default when never set). The tenant export reads this too.
/// - `POST /summary` with `x-summary` and `{ tenant }` plus any of `on, hour, minute, timeZone, language`, as the Worker checked
///   them for the owner: the fields named are written and the rest are kept as the store holds them at the write.
export async function summaryTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  if (request.method === "GET" && url.pathname === "/summary") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    try {
      return json(readSwitch(storage.kv, tenant));
    } catch {
      return json({ error: "summary_unavailable" }, 503);
    }
  }
  if (request.headers.get("x-summary") !== "1") return json({ error: "forbidden" }, 403);
  if (request.method !== "POST" || url.pathname !== "/summary") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant) || (body.on !== undefined && typeof body.on !== "boolean") ||
      (body.hour !== undefined && !isHour(body.hour)) || (body.minute !== undefined && !isMinute(body.minute)) ||
      (body.timeZone !== undefined && !isTimeZone(body.timeZone)) || (body.language !== undefined && !isLanguage(body.language)) ||
      (body.ifUpdatedAt !== undefined && (typeof body.ifUpdatedAt !== "string" || body.ifUpdatedAt.length > 64))) {
    return json({ error: "invalid_request" }, 400);
  }
  // A field the body leaves out keeps the value the store holds at this very moment. The read and the put below have no await
  // between them, so no other write can come in between: a request that read the record earlier and paused can never put a
  // stale switch back over a turn-off another device completed meanwhile.
  // The owner the Worker checked is named for the audit entry; a body naming an actor the log cannot keep is refused whole.
  const actor = actorOr(body.actor, { kind: "owner" });
  if (!actor) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  const ifUpdatedAt = body.ifUpdatedAt;
  // Narrowed here, since a closure below would lose what the checks above proved about the body.
  const { on, hour, minute, timeZone, language } = body as { on?: boolean; hour?: number; minute?: number; timeZone?: string;
    language?: SummaryLanguage };
  // The switch and its audit entry are one write, so an entry exists exactly when the change does. Only a change of `on` is
  // logged: an edit of the hour or language, or the same value again, writes none.
  const result = storage.transactionSync((): { record: SummarySwitch; stale: boolean } => {
    const held = readSwitch(storage.kv, tenant);
    // A write that names `ifUpdatedAt` (the rollback of a turn-on whose clock could not be made) lands only while the record's
    // stamp is still the very one the caller wrote, so a newer save from another device is never turned off by a rollback that
    // read the record before it. The held record comes back with 409 for the caller.
    if (ifUpdatedAt !== undefined && held.updatedAt !== ifUpdatedAt) return { record: held, stale: true };
    // The stamp is the revision token, so it must be strictly later than the one held: the later of now and one millisecond past
    // the held stamp. Reusing a stamp for a third save in the same millisecond would let an older rollback match a newer save.
    const heldMs = held.updatedAt === null ? Number.NaN : Date.parse(held.updatedAt);
    const stampMs = Number.isNaN(heldMs) ? Date.now() : Math.max(Date.now(), heldMs + 1);
    const next: SummarySwitch = { on: on ?? held.on, hour: hour ?? held.hour, minute: minute ?? held.minute,
      timeZone: timeZone ?? held.timeZone, language: language ?? held.language, updatedAt: new Date(stampMs).toISOString() };
    storage.kv.put(key(tenant), next);
    if (next.on !== held.on) {
      const action = next.on ? "summary.turned_on" : "summary.turned_off";
      auditPutSync(storage.kv, tenant, { actor, action, subject: {}, outcome: "ok" }, action);
    }
    return { record: next, stale: false };
  });
  return result.stale ? json(result.record, 409) : json(result.record);
}

/// Part of the TenantObject's tenant wipe: the switch.
export async function wipeSummaryTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  await storage.delete(key(tenant));
}
