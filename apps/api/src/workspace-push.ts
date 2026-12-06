import { DEFAULT_QUIET_HOURS, DEFAULT_TIME_ZONE, inQuietHours, type QuietHours } from "@manut/notify-rules";
import { type ApnsBindings, type ApnsEnvironment, apnsConfig, apnsDeviceToken, apnsEnvironment, providerToken, sendApns,
  workspaceAlertRequest } from "./apns";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { shopSessionWorks } from "./people-store";
import { type WebPushEnv, sendWebPush, webPushAddress, webPushConfig } from "./web-push";
import { encryptPayload, type PushKeys, pushKeysOk } from "./web-push-payload";

/// Push notifications for the workspace's own events (item 349; docs/pilot-api.md, "Workspace notifications";
/// docs/decisions/349-cloud-push.md). The relay already wakes a person's phone when their Mac needs them (relay-object.ts,
/// web-push.ts, apns.ts); this does the same when the workspace in the cloud has something waiting: an approval asked, a
/// first-week question, a job that failed, a routine that stopped.
///
/// It all lives in the workspace's TenantObject, beside the people record whose sessions it hangs on:
///
/// - **Registrations** are one per shop session (`wpush:dev:<tenant>:<token hash>`): the device's Web Push subscription
///   (its address and the two keys the payload is sealed with) and its APNs device token with its environment, and who
///   holds the session, the owner's linked account or a helper. A registration lives exactly as long as its session: every
///   change to the people record prunes the ones whose session no longer works (`pruneRegistrations`), so signing out of a
///   device, the owner removing a helper or the operator unlinking an account ends its pushes in the same moment, and
///   each send checks again first. A push service's 404 or 410, or APNs's 410, forgets that address or token.
/// - **Settings** are one per person (`wpush:pref:<tenant>:<person>`): on or off, and the quiet hours, which
///   `@manut/notify-rules` reads (`inQuietHours`). On by default, with the rules' default quiet hours, 22:00 to 08:00 in
///   Bangkok. During quiet hours nothing is sent and nothing is kept for later: what waits is still on the app's Needs you
///   when the person looks, as the desktop's rules leave a request "waiting in updates".
/// - **Events** only add to a count (`recordEvent`), a synchronous write that cannot fail the write that caused it, and
///   the object's one alarm sends once the burst has had `pushTiming.coalesceMs` to gather (`sendPending`). A burst of
///   twenty asks is one push saying twenty, never twenty pushes.
/// - **Zero content** (docs/remote-access.md, RT-11). A push says one fixed sentence and a count, never a customer's name,
///   a message's words, an amount, an id or anything that could act. The Web Push body is `{"v":1,"k":"workspace","n":N}`,
///   sealed for the one browser (web-push-payload.ts); the APNs alert is localization keys and the count (apns.ts,
///   `workspaceAlertRequest`). Tapping opens the app on its waiting asks, and nothing is approved from a notification
///   (`@manut/notify-rules`' `canApproveFromNotification` is false for every workspace push: it carries no action at all).
/// - **Who hears what.** A helper sees every approval the shop asks (approvals.ts lists them all, so they can pass one on)
///   and nothing else here: questions, jobs and routines are the owner's (routines.ts and chat.ts answer a helper
///   `owner_only`). So a helper's count is the approvals alone, and a burst with none sends a helper nothing.
/// - **Switches.** Web Push only while its key is configured (`webPushConfig`, the relay's own key), APNs only while
///   `APNS_ENABLED` is "1" and its key is set (`apnsConfig`; the Apple key is the owner's step, item 243). With neither,
///   the count is dropped, nothing is sent and nothing fails.
///
/// Nothing here logs a token, an address, a key or a payload.

export const WORKSPACE_KINDS = ["approval", "question", "job_failed", "routine_stopped"] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];

/// What a helper's pushes count: the approvals alone (see the module note).
export const HELPER_KINDS: readonly WorkspaceKind[] = ["approval"];

/// How long a burst gathers before its one push. The object's alarm never comes sooner than a minute from when it is set
/// (tenant-object.ts, `ALARM_FLOOR_MS`), so a minute is what it would be anyway. Tests set it to 0.
export const pushTiming = { coalesceMs: 60_000 };

/// The highest count a push shows: past it the app is the place to look.
export const MAX_SHOWN = 99;
/// Registrations one workspace keeps. Each is a shop session, and sessions are capped per person (people-store.ts), so an
/// honest workspace stays far below; past it the oldest goes.
export const MAX_REGISTRATIONS = 64;
/// The Web Push topic for the workspace's pushes, apart from the relay's ("manut-mac").
export const WORKSPACE_TOPIC = "manut-workspace";

export type Role = "owner" | "helper";
type WebTarget = { endpoint: string } & PushKeys;
type ApnsTarget = { token: string; env: ApnsEnvironment };
export type Registration = { role: Role; person: string; web?: WebTarget; apns?: ApnsTarget; at: number };
export type NotifyPrefs = { on: boolean; quietHours: QuietHours };
type Pending = { firstAt: number; kinds: Partial<Record<WorkspaceKind, number>> };

/// Who a registration and a setting belong to: `owner:<linked account id>` or `helper:<helper id>`, as the Worker reads
/// them from the session (notify.ts). Never an email or a name.
const PERSON = /^(owner|helper):[A-Za-z0-9_.:-]{1,128}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_BODY_BYTES = 8 * 1024;

const enc = encodeURIComponent;
const keys = {
  registration: (tenant: string, hash: string) => `wpush:dev:${enc(tenant)}:${hash}`,
  registrations: (tenant: string) => `wpush:dev:${enc(tenant)}:`,
  allRegistrations: "wpush:dev:",
  prefs: (tenant: string, person: string) => `wpush:pref:${enc(tenant)}:${person}`,
  allPrefs: (tenant: string) => `wpush:pref:${enc(tenant)}:`,
  pending: (tenant: string) => `wpush:pending:${enc(tenant)}`,
  allPending: "wpush:pending:",
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isWorkspaceKind(value: unknown): value is WorkspaceKind {
  return typeof value === "string" && (WORKSPACE_KINDS as readonly string[]).includes(value);
}

export function quietHoursOk(value: unknown): value is QuietHours {
  return isRecord(value) && Object.keys(value).length === 2 && typeof value.start === "string" &&
    typeof value.end === "string" && CLOCK.test(value.start) && CLOCK.test(value.end);
}

/// The kinds `role` hears of.
export function kindsFor(role: Role): readonly WorkspaceKind[] {
  return role === "owner" ? WORKSPACE_KINDS : HELPER_KINDS;
}

/// How many of `pending`'s events `role` may hear of, capped at MAX_SHOWN.
export function countFor(role: Role, pending: Pending["kinds"]): number {
  const total = kindsFor(role).reduce((sum, kind) => sum + (pending[kind] ?? 0), 0);
  return Math.min(total, MAX_SHOWN);
}

/// The one thing a workspace Web Push carries: the marker and the count. The service worker reads nothing else
/// (apps/web/src/app/swPush.ts, `noticeFor`).
export function workspacePayload(count: number): string {
  return JSON.stringify({ v: 1, k: "workspace", n: Math.max(1, Math.min(MAX_SHOWN, Math.trunc(count))) });
}

export function readPrefs(kv: SyncKvStorage, tenant: string, person: string): NotifyPrefs {
  const kept = kv.get<NotifyPrefs>(keys.prefs(tenant, person));
  return { on: kept?.on ?? true, quietHours: kept && quietHoursOk(kept.quietHours) ? kept.quietHours : DEFAULT_QUIET_HOURS };
}

/// One event, added to the workspace's count. Synchronous and alone in its write, so it can neither fail nor slow the
/// write that caused it, and the caller runs it after that write committed. The alarm sends it (`sendPending`).
export function recordEvent(kv: SyncKvStorage, tenant: string, kind: WorkspaceKind, nowMs: number): void {
  if (!isValidTenant(tenant)) return;
  const key = keys.pending(tenant);
  const kept = kv.get<Pending>(key);
  const kinds = { ...kept?.kinds };
  kinds[kind] = Math.min((kinds[kind] ?? 0) + 1, MAX_SHOWN);
  kv.put(key, { firstAt: kept?.firstAt ?? nowMs, kinds } satisfies Pending);
}

/// Whether a burst has gathered long enough to send.
export function pushDue(kv: SyncKvStorage, nowMs: number): boolean {
  for (const [, pending] of kv.list<Pending>({ prefix: keys.allPending })) {
    if (pending.firstAt + pushTiming.coalesceMs <= nowMs) return true;
  }
  return false;
}

/// When the next burst is due, or null with none gathering.
export function nextPushAt(kv: SyncKvStorage): number | null {
  let soonest: number | null = null;
  for (const [, pending] of kv.list<Pending>({ prefix: keys.allPending })) {
    const at = pending.firstAt + pushTiming.coalesceMs;
    if (soonest === null || at < soonest) soonest = at;
  }
  return soonest;
}

/// Forgets every registration whose shop session no longer works (people-store.ts, `shopSessionWorks`): signed out,
/// ended by the owner's removal of a helper or the operator's unlink, or run out. The people route calls it after each
/// change it stored (tenant-object.ts), and each send before it reads the registrations.
export function pruneRegistrations(kv: SyncKvStorage, nowMs: number): number {
  let pruned = 0;
  for (const [key, registration] of [...kv.list<Registration & { tenant: string }>({ prefix: keys.allRegistrations })]) {
    const hash = key.slice(key.lastIndexOf(":") + 1);
    if (!shopSessionWorks(kv, registration.tenant, hash, nowMs)) {
      kv.delete(key);
      pruned += 1;
    }
  }
  return pruned;
}

export function wipeNotifyTenant(storage: DurableObjectStorage, tenant: string): void {
  const kv = storage.kv;
  storage.transactionSync(() => {
    for (const prefix of [keys.registrations(tenant), keys.allPrefs(tenant)]) {
      for (const [key] of [...kv.list({ prefix })]) kv.delete(key);
    }
    kv.delete(keys.pending(tenant));
  });
}

export type PushEnv = WebPushEnv & ApnsBindings;

/// Whether a registration may be sent to right now: it is still kept, its shop session still works, and its person has
/// notifications on and is outside their quiet hours at `nowMs`.
function mayHear(kv: SyncKvStorage, tenant: string, key: string, person: string, nowMs: number): boolean {
  const kept = kv.get<Registration>(key);
  if (!kept || !shopSessionWorks(kv, tenant, key.slice(key.lastIndexOf(":") + 1), nowMs)) return false;
  const prefs = readPrefs(kv, tenant, person);
  return prefs.on && !inQuietHours(nowMs, { quietHours: prefs.quietHours, timeZone: DEFAULT_TIME_ZONE });
}

/// Sends every burst that is due. Each burst's count is taken first, so a send that fails is never retried in a loop and
/// never sent twice: push is a nudge, and what it nudges about waits in the app whatever becomes of it. For each
/// registration whose session still works, of a person who has them on and is outside their quiet hours, it sends the
/// count that person may hear of, to the device's browser while Web Push is configured and to its phone while APNs is.
/// A push service that says an address or a token is gone has it forgotten, if the registration still holds it.
///
/// `nowMs` picks which bursts are due and nothing more. Each outbound request waits on the network, so before each one the
/// registration, its session and the person's settings are read again against `clock`: a helper the owner removed or a
/// quiet hour that began while an earlier device was being sent to is honoured, not sent through on a stale snapshot.
export async function sendPending(storage: DurableObjectStorage, env: PushEnv, nowMs: number,
  fetchImpl: typeof fetch = fetch, clock: () => number = Date.now): Promise<void> {
  const kv = storage.kv;
  const due: { tenant: string; kinds: Pending["kinds"] }[] = [];
  storage.transactionSync(() => {
    for (const [key, pending] of [...kv.list<Pending>({ prefix: keys.allPending })]) {
      if (pending.firstAt + pushTiming.coalesceMs > nowMs) continue;
      kv.delete(key);
      due.push({ tenant: decodeURIComponent(key.slice(keys.allPending.length)), kinds: pending.kinds });
    }
    pruneRegistrations(kv, nowMs);
  });
  const web = webPushConfig(env);
  const apns = apnsConfig(env);
  if (due.length === 0 || (web === null && apns === null)) return;
  const nowSeconds = Math.floor(nowMs / 1000);
  let bearer: string | null | undefined;
  for (const { tenant, kinds } of due) {
    // Read whole first: a gone address is written back below, and a live listing could meet that entry again.
    for (const [key, registration] of [...kv.list<Registration>({ prefix: keys.registrations(tenant) })]) {
      const count = countFor(registration.role, kinds);
      if (count === 0 || !mayHear(kv, tenant, key, registration.person, clock())) continue;
      let webGone = false;
      let apnsGone = false;
      // The target is read again with the person's settings: a device that dropped only its Web Push while an earlier send
      // was out keeps its registration, so `mayHear` alone would still let the cached address through.
      if (web !== null && registration.web && kv.get<Registration>(key)?.web?.endpoint === registration.web.endpoint) {
        const sealed = await encryptPayload(registration.web, new TextEncoder().encode(workspacePayload(count)));
        if (sealed !== null) {
          webGone = (await sendWebPush(web, registration.web.endpoint, fetchImpl, { topic: WORKSPACE_TOPIC, sealed })) === "gone";
        }
      }
      // The web request may have taken a while: ask again before the phone's.
      const apnsNow = kv.get<Registration>(key)?.apns;
      if (apns !== null && registration.apns && apnsNow?.token === registration.apns.token && apnsNow.env === registration.apns.env &&
          mayHear(kv, tenant, key, registration.person, clock())) {
        if (bearer === undefined) bearer = await providerToken(env, apns.keyId);
        if (bearer !== null) {
          const outcome = await sendApns(workspaceAlertRequest(apns, registration.apns, bearer, nowSeconds, count), fetchImpl);
          apnsGone = outcome === "gone";
        }
      }
      if (!webGone && !apnsGone) continue;
      // Read again: the device may have registered a new address or token while the pushes were out.
      const now = kv.get<Registration>(key);
      if (!now) continue;
      const next: Registration = { ...now };
      if (webGone && now.web?.endpoint === registration.web?.endpoint) delete next.web;
      if (apnsGone && now.apns?.token === registration.apns?.token && now.apns?.env === registration.apns?.env) delete next.apns;
      kv.put(key, next);
    }
  }
}

// ---------------------------------------------------------------------------
// `/notify/*` on a TenantObject: only the Worker's notify.ts and the shop's task objects set `x-notify`.
// ---------------------------------------------------------------------------

/// The settings answer for one session: the person's settings and what this device has registered.
function readAnswer(kv: SyncKvStorage, tenant: string, hash: string, person: string) {
  const registration = kv.get<Registration>(keys.registration(tenant, hash));
  const prefs = readPrefs(kv, tenant, person);
  return { on: prefs.on, quietHours: prefs.quietHours, timeZone: DEFAULT_TIME_ZONE,
    device: { web: registration?.web !== undefined, apns: registration?.apns !== undefined } };
}

/// The device part of a registration body: absent (unchanged), null (removed), or a valid target.
function webOf(value: unknown): WebTarget | null | undefined | false {
  if (value === undefined || value === null) return value;
  if (!isRecord(value) || Object.keys(value).length !== 3) return false;
  const { endpoint } = value;
  if (!webPushAddress(endpoint) || !pushKeysOk(value)) return false;
  return { endpoint, p256dh: value.p256dh, auth: value.auth };
}

function apnsOf(value: unknown): ApnsTarget | null | undefined | false {
  if (value === undefined || value === null) return value;
  if (!isRecord(value) || Object.keys(value).length !== 2 || !apnsDeviceToken(value.token) || !apnsEnvironment(value.env)) {
    return false;
  }
  return { token: value.token, env: value.env };
}

/// - `POST /notify/read` with `{ tenant, tokenHash, person }`: the person's settings and this session's device.
/// - `POST /notify/prefs` with `{ tenant, tokenHash, person, on, quietHours? }`: the person's settings changed.
/// - `POST /notify/device` with `{ tenant, tokenHash, role, person, web?, apns? }`: this session's device registered, each
///   part a target or null to remove it. Only while the session still works.
/// - `POST /notify/device/remove` with `{ tenant, tokenHash }`: this session's registration forgotten.
/// - `POST /notify/event` with `{ tenant, kind }`: an event from one of the shop's task objects (task-object.ts).
export async function notifyTenantRoute(storage: DurableObjectStorage, request: Request, url: URL,
  arm: () => Promise<void>): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (request.headers.get("x-notify") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  const kv = storage.kv;
  const nowMs = Date.now();
  if (url.pathname === "/notify/event") {
    if (!isWorkspaceKind(body.kind)) return json({ error: "invalid_request" }, 400);
    recordEvent(kv, tenant, body.kind, nowMs);
    await arm();
    return json({ recorded: true });
  }
  const hash = body.tokenHash;
  if (typeof hash !== "string" || !SHA256_HEX.test(hash)) return json({ error: "invalid_request" }, 400);
  if (url.pathname === "/notify/device/remove") {
    kv.delete(keys.registration(tenant, hash));
    return json({ removed: true });
  }
  const person = body.person;
  if (typeof person !== "string" || !PERSON.test(person)) return json({ error: "invalid_request" }, 400);
  if (url.pathname === "/notify/read") return json(readAnswer(kv, tenant, hash, person));
  if (url.pathname === "/notify/prefs") {
    if (typeof body.on !== "boolean" || (body.quietHours !== undefined && !quietHoursOk(body.quietHours))) {
      return json({ error: "invalid_request" }, 400);
    }
    const quietHours = body.quietHours ?? readPrefs(kv, tenant, person).quietHours;
    kv.put(keys.prefs(tenant, person), { on: body.on, quietHours } satisfies NotifyPrefs);
    return json(readAnswer(kv, tenant, hash, person));
  }
  if (url.pathname === "/notify/device") {
    const role = body.role;
    const web = webOf(body.web);
    const apns = apnsOf(body.apns);
    if ((role !== "owner" && role !== "helper") || !person.startsWith(`${role}:`) || web === false || apns === false ||
        (body.web === undefined && body.apns === undefined)) {
      return json({ error: "invalid_request" }, 400);
    }
    // The Worker checked the session a moment ago; this checks it again where the registration is kept, so a session
    // that ended in between never leaves one behind.
    if (!shopSessionWorks(kv, tenant, hash, nowMs)) return json({ error: "unauthorized" }, 401);
    storage.transactionSync(() => {
      const key = keys.registration(tenant, hash);
      const kept = kv.get<Registration>(key);
      const next: Registration & { tenant: string } = { tenant, role, person, at: nowMs,
        ...(kept?.web ? { web: kept.web } : {}), ...(kept?.apns ? { apns: kept.apns } : {}) };
      if (web === null) delete next.web;
      else if (web !== undefined) next.web = web;
      if (apns === null) delete next.apns;
      else if (apns !== undefined) next.apns = apns;
      if (!next.web && !next.apns) {
        kv.delete(key);
        return;
      }
      kv.put(key, next);
      // Past the cap the oldest registration goes, so a workspace never grows without bound.
      const all = [...kv.list<Registration>({ prefix: keys.registrations(tenant) })];
      if (all.length > MAX_REGISTRATIONS) {
        all.sort((a, b) => a[1].at - b[1].at);
        for (const [old] of all.slice(0, all.length - MAX_REGISTRATIONS)) kv.delete(old);
      }
    });
    return json(readAnswer(kv, tenant, hash, person));
  }
  return json({ error: "not_found" }, 404);
}
