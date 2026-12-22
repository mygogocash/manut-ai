// Live More and Settings controls over the shared cloud client (item 344d, mirroring apps/web/src/app/controls.ts and
// sites.ts from items 344a and 344b): Scheduled, Customize, Budget, Sites and Data controls, all calling only allowlisted
// `/v1/web/*` routes through `CloudClient` (which uses the phone's native `manut-api` plugin on iOS and fetch on the web).
//
// Security invariants enforced here:
// - every answer is parsed field by field and malformed responses fail closed (`bad_response`);
// - every vault password travels as a parameter of one call into that call's JSON body and is never stored or logged;
// - night reply allowances are checked locally with `@manut/approval-core`'s `grantAllowance` and `ALLOWANCE_SCOPES` first;
// - routine removal, memory forget and chat deletion follow the strict 3-step `approval-core` flow (`open -> decide -> act`),
//   binding the exact workspace, entity id, text/title, revision and expiry, with a single-use / in-flight spend guard;
// - budget values must be non-negative safe integer satang (`Number.isSafeInteger`), so floats never reach `formatMoney`;
// - Google OAuth URLs must come strictly from `https://accounts.google.com`;
// - offline mode refuses mutations (and reads) before any request leaves the device, without corrupting held deletion state;
// - account deletion holds the exact confirmation across incomplete/401/503/429 responses and clears local session on 200.
import { ALLOWANCE_SCOPES, decodeDecision, decodeRequest, grantAllowance, toKnownRequest, type ApprovalRequest } from "@manut/approval-core";
import type { CloudAnswer, CloudClient, CloudResult, CloudShopRoute, CloudWorkspace } from "../cloud/client";
import type {
  BooksRun,
  ChatItem,
  CustomizeApi,
  DataApi,
  Done,
  FactItem,
  ForgetAsk,
  GoogleState,
  OutpostItem,
  OwnedConfirmation,
  RemovalAsk,
  RoutineAsk,
  RoutineItem,
  ScheduledApi,
  SignInItem,
  SitesApi,
} from "./model";
import { notUsedOf } from "./model";
import type { ControlsWords } from "./words";

/** Maximum number of open removal/forget asks kept in memory per adapter so repeated opens cannot grow unbounded. */
export const MAX_HELD_ASKS = 64;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x): x is string => typeof x === "string") ? [...v] : null);

/** Whether the browser or WebView currently reports a network connection. */
export function isNavigatorOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

export interface CloudControlOptions {
  readonly now?: () => number;
  readonly isOnline?: () => boolean;
  /** Called when a control route returns 401 `signed_out` so the session holder can verify and clean up. */
  readonly onEnded?: () => void;
}

/** Records one ask in a bounded map, evicting the oldest entry if the map reaches `MAX_HELD_ASKS`. */
function rememberHeld<T>(map: Map<string, T>, id: string, entry: T): void {
  if (map.has(id)) map.delete(id);
  while (map.size >= MAX_HELD_ASKS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(id, entry);
}

type ShopCallResult<T> = {
  readonly done: Done<T>;
  /** True only when the request never left the device (pre-flight offline) or got a definitive non-executed 429. */
  readonly retryableUnspent: boolean;
};

/** Sends one allowlisted shop-scoped control request through `CloudClient`, failing closed when offline or malformed. */
async function callShopDetailed<T>(
  client: CloudClient,
  workspace: string,
  route: CloudShopRoute,
  fields: Readonly<Record<string, unknown>> | undefined,
  read: (body: unknown) => T | null,
  options: CloudControlOptions = {},
  revalidateOwnerOnly = true,
): Promise<ShopCallResult<T>> {
  const online = options.isOnline ?? isNavigatorOnline;
  if (!online()) return { done: { ok: false, code: "network" }, retryableUnspent: true };
  const isGet = route.startsWith("GET ");

  const interpret = (result: CloudResult<CloudAnswer>): ShopCallResult<T> => {
    if (!result.ok) {
      const code =
        result.refusal.kind === "offline"
          ? "network"
          : result.refusal.kind === "failed" && result.refusal.tooLarge
            ? "too_large"
            : "bad_response";
      return { done: { ok: false, code }, retryableUnspent: false };
    }
    const answer = result.value;
    if (answer.status >= 200 && answer.status < 300) {
      const value = read(answer.body);
      return value === null
        ? { done: { ok: false, code: "bad_response" }, retryableUnspent: false }
        : { done: { ok: true, value }, retryableUnspent: false };
    }
    const code = isRecord(answer.body) ? text(answer.body.error) : null;
    // Any remaining 401 or owner-only 403 triggers account revalidation so a signed-out or demoted helper loses owner controls at once.
    if (answer.status === 401 || (revalidateOwnerOnly && answer.status === 403 && code === "owner_only")) {
      options.onEnded?.();
    }
    // The owner check runs before any write, so a 403 `owner_only` (the role changed after the yes) is a refusal that
    // changed nothing: the held approval stays usable and the offline copy is kept, as for a 429.
    return { done: { ok: false, code: code ?? "bad_response" }, retryableUnspent: answer.status === 429 || (answer.status === 403 && code === "owner_only") };
  };

  const first = await client.webShop({ workspace, route, ...(fields ? { fields } : {}) });
  if (first.ok && first.value.status === 401 && isRecord(first.value.body) && text(first.value.body.error) === "session_ended") {
    // Workspace session expired while still signed in: reopen via `/v1/web/shops` once. Safe GETs retry once; POST writes
    // never replay automatically after a 401. Call `onEnded()` only if reopening shows the account is signed out.
    const reopened = await client.workspaces();
    if (reopened.ok && !reopened.value.signedIn) {
      options.onEnded?.();
      return { done: { ok: false, code: "signed_out" }, retryableUnspent: false };
    }
    if (!reopened.ok) {
      // The proxy answered 401 session_ended before it called the removal target, so the write never ran: it stays
      // retryable by hand with the same approval, and nothing offline is erased for it.
      return { done: { ok: false, code: reopened.refusal.kind === "offline" ? "network" : "session_ended" }, retryableUnspent: true };
    }
    if (isGet) {
      return interpret(await client.webShop({ workspace, route }));
    }
    // The 401 came before dispatch (see above), so the POST was never sent and the same approval may be spent again.
    return { done: { ok: false, code: "session_ended" }, retryableUnspent: true };
  }
  return interpret(first);
}

async function callShop<T>(
  client: CloudClient,
  workspace: string,
  route: CloudShopRoute,
  fields: Readonly<Record<string, unknown>> | undefined,
  read: (body: unknown) => T | null,
  options: CloudControlOptions = {},
  revalidateOwnerOnly = true,
): Promise<Done<T>> {
  return (await callShopDetailed(client, workspace, route, fields, read, options, revalidateOwnerOnly)).done;
}

type HeldAsk = {
  readonly request: ApprovalRequest;
  readonly subject: string;
  deciding: boolean;
  approved: boolean;
  spending: boolean;
  spent: boolean;
};

// ---- Scheduled --------------------------------------------------------------------------------------------------------

type RoutineRule = { action: string; timeZone: string; trigger: { kind: string; from?: string; to?: string } };

/** Parses one routine purely without mutating caller rule maps, so a malformed sibling row never alters allowance rules. */
function parseRoutine(raw: unknown): { item: RoutineItem; rule: RoutineRule } | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const name = text(raw.name);
  const when = text(raw.when);
  const action = text(raw.action);
  const timeZone = text(raw.timeZone);
  if (id === null || name === null || when === null || typeof raw.paused !== "boolean" || action === null || timeZone === null || !isRecord(raw.trigger)) {
    return null;
  }
  const kind = text(raw.trigger.kind);
  if (kind === null) return null;
  const trigger = {
    kind,
    ...(typeof raw.trigger.from === "string" ? { from: raw.trigger.from } : {}),
    ...(typeof raw.trigger.to === "string" ? { to: raw.trigger.to } : {}),
  };
  const allowance = isRecord(raw.allowance) ? raw.allowance : null;
  const night = allowance && text(allowance.from) !== null && text(allowance.to) !== null
    ? { from: allowance.from as string, to: allowance.to as string }
    : null;
  const window = raw.allowable === true && trigger.from !== undefined && trigger.to !== undefined
    ? { from: trigger.from, to: trigger.to }
    : null;
  return {
    item: { id, name, when, paused: raw.paused, next: text(raw.next), night, window },
    rule: { action, timeZone, trigger },
  };
}

/** Scheduled routines adapter over `CloudClient` for one owned workspace. */
export function cloudScheduledApi(client: CloudClient, shop: string, options: CloudControlOptions = {}): ScheduledApi {
  const now = options.now ?? Date.now;
  const rules = new Map<string, RoutineRule>();
  const held = new Map<string, HeldAsk>();
  const one = (body: unknown) => {
    const parsed = isRecord(body) ? parseRoutine(body.routine) : null;
    if (!parsed) return null;
    rules.set(parsed.item.id, parsed.rule);
    return parsed.item;
  };
  const change = (route: CloudShopRoute, id: string, extra: Record<string, unknown> = {}) =>
    callShop(client, shop, route, { routineId: id, ...extra }, one, options);

  return {
    list: () =>
      callShop(
        client,
        shop,
        "GET /v1/web/routines",
        undefined,
        (body) => {
          if (!isRecord(body) || !Array.isArray(body.routines)) return null;
          const parsed = body.routines.map(parseRoutine);
          if (!parsed.every((entry): entry is { item: RoutineItem; rule: RoutineRule } => entry !== null)) return null;
          // Commit parsed rules only after every row validates so a rejected list never shifts allowance windows.
          for (const entry of parsed) rules.set(entry.item.id, entry.rule);
          return parsed.map((entry) => entry.item);
        },
        options,
      ),
    pause: (id) => change("POST /v1/web/routines/pause", id),
    resume: (id) => change("POST /v1/web/routines/resume", id),
    async allow(id) {
      const rule = rules.get(id);
      if (!rule) return { ok: false, code: "not_found" };
      // Run approval-core's standing allowance rule locally first so ineligible routines never leave the phone.
      const checked = grantAllowance({ id: "check", routine: { id, ...rule }, role: "owner", grantedBy: "owner", now: now() });
      if (!checked.ok) return { ok: false, code: checked.refused };
      // The grant names the window the owner was shown, so the server refuses (409 `window_changed`) if it changed since.
      const { from, to } = rule.trigger;
      return change("POST /v1/web/routines/allowance", id, { scope: ALLOWANCE_SCOPES[0], ...(from !== undefined && to !== undefined ? { from, to } : {}) });
    },
    stop: (id) => change("POST /v1/web/routines/allowance/revoke", id),

    openRemoval: (routine) =>
      callShop(
        client,
        shop,
        "POST /v1/web/routines/removal",
        { routineId: routine.id, name: routine.name },
        (body): RoutineAsk | null => {
          try {
            const request = isRecord(body) ? toKnownRequest(decodeRequest(body.request)) : undefined;
            const detail = request && isRecord(request.detail) ? request.detail : null;
            if (!request || request.kind !== "command" || !detail || !request.expiresAt || request.expiresAt <= now()) return null;
            if (detail.action !== "routine.remove" || detail.routineId !== routine.id || detail.name !== routine.name || detail.tenant !== shop) return null;
            if (!request.options.some((o) => o.id === "remove" && o.effect === "approve") || !request.options.some((o) => o.id === "keep" && o.effect === "decline")) {
              return null;
            }
            rememberHeld(held, request.id, { request, subject: routine.id, deciding: false, approved: false, spending: false, spent: false });
            return { id: request.id, revision: request.revision };
          } catch {
            return null;
          }
        },
        options,
      ),

    async decideRemoval(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.spent || mine.spending || mine.approved) {
        return { ok: false, code: "approval_required" };
      }
      if (mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.deciding = true;
      try {
        const got = await callShop(
          client,
          shop,
          "POST /v1/web/routines/removal/decision",
          { approval: ask.id, seenRevision: ask.revision, approve },
          (body) => {
            try {
              const decision = isRecord(body) ? decodeDecision(body.decision) : null;
              if (!decision || decision.requestId !== ask.id || decision.seenRevision !== ask.revision || decision.role !== "owner" || !decision.decidedBy) return null;
              return decision.optionId === (approve ? "remove" : "keep") ? approve : null;
            } catch {
              return null;
            }
          },
          options,
        );
        if (!got.ok) return got;
        mine.approved = approve;
        if (!approve) held.delete(ask.id);
        return { ok: true, value: null };
      } finally {
        mine.deciding = false;
      }
    },

    async remove(id, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.subject !== id || !mine.approved) {
        return { ok: false, code: "approval_required" };
      }
      if (mine.spent || mine.spending || mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.spending = true;
      try {
        const { done, retryableUnspent } = await callShopDetailed(
          client,
          shop,
          "POST /v1/web/routines/remove",
          { routineId: id, approval: ask.id },
          (body) => (isRecord(body) && body.removed === id ? id : null),
          options,
        );
        if (!done.ok) {
          // Once the destructive POST left the device, ambiguous post-dispatch failures consume the held approval so it cannot replay.
          if (!retryableUnspent) {
            mine.spent = true;
            held.delete(ask.id);
          }
          return done;
        }
        mine.spent = true;
        held.delete(ask.id);
        return done;
      } finally {
        mine.spending = false;
      }
    },
  };
}

// ---- Customize --------------------------------------------------------------------------------------------------------

function factOf(raw: unknown, words: Pick<ControlsWords, "sourceOwner" | "sourceLearned">): FactItem | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const body = text(raw.text);
  const source = isRecord(raw.source) ? text(raw.source.kind) : null;
  if (id === null || body === null || source === null || typeof raw.status !== "string") return null;
  // Only a confirmed fact is shown as used, as the web's `/app/` reads it (apps/web/src/app/controls.ts). Every other state the
  // API holds back (waiting, either side of a disagreement, a fact whose source changed, one the owner overruled, and any state
  // this build does not know) is shown as waiting for the owner: never as used, and never failing the whole list, which a fact
  // the team keeps but does not use (item 378) can be in any of. Its words decide `notUsed`, the API's word read as it says it.
  const status = raw.status === "confirmed" ? "confirmed" : "waiting";
  return {
    id, text: body, status, source: source === "owner" ? words.sourceOwner : words.sourceLearned, corrected: typeof raw.correctedAt === "number",
    notUsed: notUsedOf(raw.notUsed),
  };
}

/** Customize (Shop Memory) adapter over `CloudClient` for one owned workspace, with 3-step Forget through approval-core. */
export function cloudCustomizeApi(
  client: CloudClient,
  shop: string,
  words: Pick<ControlsWords, "sourceOwner" | "sourceLearned">,
  options: CloudControlOptions = {},
): CustomizeApi {
  const now = options.now ?? Date.now;
  const held = new Map<string, HeldAsk>();
  const one = (body: unknown) => factOf(body, words);

  return {
    list: () =>
      callShop(
        client,
        shop,
        "GET /v1/web/memory",
        undefined,
        (body) => {
          if (!isRecord(body) || !Array.isArray(body.facts)) return null;
          const items = body.facts.map((f) => factOf(f, words));
          return items.every((f): f is FactItem => f !== null) ? items : null;
        },
        options,
      ),
    remember: (value) => callShop(client, shop, "POST /v1/web/memory/remember", { text: value }, one, options),
    confirm: (id) => callShop(client, shop, "POST /v1/web/memory/confirm", { id }, one, options),
    correct: (id, value) => callShop(client, shop, "POST /v1/web/memory/correct", { id, text: value }, one, options),

    openForget: (fact) =>
      callShop(
        client,
        shop,
        "POST /v1/web/memory/removal",
        { id: fact.id, text: fact.text },
        (body): ForgetAsk | null => {
          try {
            const request = isRecord(body) ? toKnownRequest(decodeRequest(body.request)) : undefined;
            const detail = request && isRecord(request.detail) ? request.detail : null;
            if (!request || request.kind !== "command" || !detail || !request.expiresAt || request.expiresAt <= now()) return null;
            if (detail.action !== "memory.forget" || detail.factId !== fact.id || detail.text !== fact.text || detail.tenant !== shop) return null;
            if (!request.options.some((o) => o.id === "remove" && o.effect === "approve") || !request.options.some((o) => o.id === "keep" && o.effect === "decline")) {
              return null;
            }
            rememberHeld(held, request.id, { request, subject: fact.id, deciding: false, approved: false, spending: false, spent: false });
            return { id: request.id, revision: request.revision };
          } catch {
            return null;
          }
        },
        options,
      ),

    async decideForget(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.spent || mine.spending || mine.approved) {
        return { ok: false, code: "approval_required" };
      }
      if (mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.deciding = true;
      try {
        const got = await callShop(
          client,
          shop,
          "POST /v1/web/memory/removal/decision",
          { approval: ask.id, seenRevision: ask.revision, approve },
          (body) => {
            try {
              const decision = isRecord(body) ? decodeDecision(body.decision) : null;
              if (!decision || decision.requestId !== ask.id || decision.seenRevision !== ask.revision || decision.role !== "owner" || !decision.decidedBy) return null;
              return decision.optionId === (approve ? "remove" : "keep") ? approve : null;
            } catch {
              return null;
            }
          },
          options,
        );
        if (!got.ok) return got;
        mine.approved = approve;
        if (!approve) held.delete(ask.id);
        return { ok: true, value: null };
      } finally {
        mine.deciding = false;
      }
    },

    async forget(fact, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.subject !== fact.id || !mine.approved) {
        return { ok: false, code: "approval_required" };
      }
      if (mine.spent || mine.spending || mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.spending = true;
      try {
        const { done, retryableUnspent } = await callShopDetailed(
          client,
          shop,
          "POST /v1/web/memory/forget",
          { id: fact.id, approval: ask.id },
          (body) => (isRecord(body) && body.id === fact.id ? fact.id : null),
          options,
        );
        if (!done.ok) {
          if (!retryableUnspent) {
            mine.spent = true;
            held.delete(ask.id);
          }
          return done;
        }
        mine.spent = true;
        held.delete(ask.id);
        return { ok: true, value: null };
      } finally {
        mine.spending = false;
      }
    },
  };
}

// ---- Budget -----------------------------------------------------------------------------------------------------------

/** Reads this month's AI spend and limit in whole non-negative integer satang, or null on `owner_only`, error, or float. */
export async function readCloudBudget(
  client: CloudClient,
  shop: string,
  options: CloudControlOptions = {},
): Promise<{ spentSatang: number; capSatang: number; freeCap?: true } | null> {
  const got = await callShop(
    client,
    shop,
    "GET /v1/web/budget",
    undefined,
    (body) => {
      if (!isRecord(body)) return null;
      const { spentSatang, capSatang, freeCap } = body;
      const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
      // `freeCap` is kept only when it is exactly `true`, as the web parser does, so Settings labels a free allowance honestly.
      return whole(spentSatang) && whole(capSatang)
        ? { spentSatang, capSatang, ...(freeCap === true ? { freeCap: true as const } : {}) }
        : null;
    },
    options,
    // Helpers without a `sales` grant legitimately receive 403 `owner_only` on budget without being demoted.
    false,
  );
  return got.ok ? got.value : null;
}

// ---- Sites (Vault & Google) -------------------------------------------------------------------------------------------

function signInOf(raw: unknown): SignInItem | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const site = text(raw.site);
  const username = text(raw.username);
  const origins = strings(raw.origins);
  const members = strings(raw.members);
  const passwordSetAt = text(raw.passwordSetAt);
  if (id === null || site === null || username === null || origins === null || members === null || passwordSetAt === null) return null;
  if (raw.state !== "working" && raw.state !== "broken") return null;
  return { id, site, origins, username, members, broken: raw.state === "broken", passwordSetAt };
}

function outpostOf(raw: unknown): OutpostItem | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const name = text(raw.name);
  if (id === null || name === null || (raw.kind !== "this_mac" && raw.kind !== "cloud") || (raw.status !== "online" && raw.status !== "asleep")) return null;
  return { id, name, kind: raw.kind, online: raw.status === "online" };
}

function httpsUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
}

function googleOf(raw: unknown): GoogleState | null {
  if (!isRecord(raw) || typeof raw.connected !== "boolean") return null;
  const c = isRecord(raw.connection) ? raw.connection : null;
  if (!raw.connected || !c) return { connected: false, broken: null, sheet: null };
  const broken = c.state === "broken" ? (isRecord(c.broken) ? text(c.broken.words) : null) ?? "" : null;
  const sheet = isRecord(c.sheet) && text(c.sheet.title) !== null ? { title: c.sheet.title as string, url: httpsUrl(c.sheet.url) } : null;
  return { connected: true, broken, sheet };
}

function booksOf(raw: unknown): BooksRun | null {
  if (!isRecord(raw)) return null;
  if (raw.outcome === "asked") return { outcome: "asked" };
  if (raw.outcome === "done") {
    const draft = isRecord(raw.draft) ? text(raw.draft.text) : null;
    return draft === null ? null : { outcome: "done", text: draft };
  }
  if (raw.outcome === "failed" || raw.outcome === "cancelled") return { outcome: "failed", reason: text(raw.reason) ?? raw.outcome };
  return null;
}

/** Validates Google's OAuth consent URL strictly to `https://accounts.google.com` with no userinfo or custom port. */
export function cloudConsentUrl(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  const url = httpsUrl(raw.url);
  if (url === null) return null;
  const parsed = new URL(url);
  return parsed.hostname === "accounts.google.com" && parsed.port === "" && parsed.username === "" && parsed.password === "" ? url : null;
}

export interface CloudSitesOptions extends CloudControlOptions {
  /** Optional external browser opener seam for opening verified Google OAuth URLs outside the WebView. */
  readonly openExternal?: (url: string) => void;
}

/** Sites (Cloud Browser Control Vault & Google Sheets) adapter over `CloudClient` for one owned workspace. */
export function cloudSitesApi(client: CloudClient, shop: string, options: CloudSitesOptions = {}): SitesApi {
  const one = (body: unknown) => (isRecord(body) ? signInOf(body.signIn) : null);
  const outpost = (body: unknown) => (isRecord(body) ? outpostOf(body.outpost) : null);
  const openExternal = options.openExternal
    ? (url: string) => {
        // Re-verify the URL scheme and host before handing anything to the system browser opener seam.
        if (cloudConsentUrl({ url }) !== null) options.openExternal?.(url);
      }
    : undefined;

  return {
    signIns: () =>
      callShop(
        client,
        shop,
        "GET /v1/web/vault/sign-ins",
        undefined,
        (body) => {
          if (!isRecord(body) || !Array.isArray(body.signIns)) return null;
          const items = body.signIns.map(signInOf);
          return items.every((s): s is SignInItem => s !== null) ? items : null;
        },
        options,
      ),
    add: (s, password) =>
      callShop(client, shop, "POST /v1/web/vault/sign-ins", { site: s.site, origins: [...s.origins], username: s.username, password, members: [...s.members] }, one, options),
    setPassword: (id, password) => callShop(client, shop, "POST /v1/web/vault/sign-ins/password", { signInId: id, password }, one, options),
    setMembers: (id, members) => callShop(client, shop, "POST /v1/web/vault/sign-ins/members", { signInId: id, members: [...members] }, one, options),
    rename: (id, site) => callShop(client, shop, "POST /v1/web/vault/sign-ins/rename", { signInId: id, site }, one, options),
    change: (id, origins, username, password) =>
      callShop(client, shop, "POST /v1/web/vault/sign-ins/change", { signInId: id, origins: [...origins], username, password }, one, options),
    remove: (id) =>
      callShop(client, shop, "POST /v1/web/vault/sign-ins/remove", { signInId: id }, (body) => (isRecord(body) && body.removed === true && body.signInId === id ? id : null), options),
    outposts: () =>
      callShop(
        client,
        shop,
        "GET /v1/web/vault/outposts",
        undefined,
        (body) => {
          if (!isRecord(body) || !Array.isArray(body.outposts)) return null;
          const items = body.outposts.map(outpostOf);
          return items.every((o): o is OutpostItem => o !== null) ? items : null;
        },
        options,
      ),
    renameOutpost: (id, name) => callShop(client, shop, "POST /v1/web/vault/outposts/rename", { outpostId: id, name }, outpost, options),
    removeOutpost: (id) =>
      callShop(client, shop, "POST /v1/web/vault/outposts/remove", { outpostId: id }, (body) => (isRecord(body) && body.removed === true && body.outpostId === id ? id : null), options),
    google: () => callShop(client, shop, "GET /v1/web/google", undefined, googleOf, options),
    connect: () => callShop(client, shop, "POST /v1/web/google/connect", {}, cloudConsentUrl, options),
    disconnect: async () => {
      const got = await callShop(client, shop, "POST /v1/web/google/disconnect", {}, (body) => (isRecord(body) && body.disconnected === true ? true : null), options);
      return got.ok ? { ok: true, value: null } : got;
    },
    books: (month) => callShop(client, shop, "POST /v1/web/google/books", { month }, booksOf, options),
    ...(openExternal ? { openExternal } : {}),
  };
}

// ---- Data controls ----------------------------------------------------------------------------------------------------

/** Saves `body` as a JSON file through a temporary Blob link. */
export function downloadExportFile(name: string, body: string): void {
  const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Safe export file name carrying the workspace slug and UTC date. */
export function cloudExportName(shop: string, at: number): string {
  const collapsed = shop.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  let start = 0;
  let end = collapsed.length;
  while (start < end && collapsed[start] === "-") start += 1;
  while (end > start && collapsed[end - 1] === "-") end -= 1;
  const safe = collapsed.slice(start, end) || "workspace";
  return `manut-ai-export-${safe}-${new Date(at).toISOString().slice(0, 10)}.json`;
}

type HeldCloudDeletion = {
  /** Every membership id (`you`) of this person the adapter saw. A workspace's `you` is the person's membership in that
   *  one workspace, so a deletion that removed the first workspace leaves the others with ids already in this set. */
  readonly people: ReadonlySet<string>;
  /** The signed-in session the record was made under, which alone identifies a person who now has no workspace to show. */
  readonly epoch: number | null;
  readonly owned: OwnedConfirmation;
};

/** Exact confirmation held in memory for this session after an incomplete or unconfirmed account deletion so the retry
 *  resubmits it unchanged (docs/decisions/344b-sites-data.md). Bound to the person's membership ids and session, cleared on
 *  explicit sign-out, and never persisted to storage. */
// One record per account (several people can stop a deletion on one phone), so one account's answer never clears or
// replaces another's. A deletion remembers its own account's record as it began and writes only while that same record
// is still the one held, so an older deletion's late answer never replaces a newer attempt by the same account.
let heldCloudDeletions: readonly HeldCloudDeletion[] = [];
const heldDeletionListeners = new Set<() => void>();

/** Whether a record belongs to the person with these membership ids in this signed-in session: by ids when both sides
 *  have some, and by the session when either has none (no workspace is left, or the server named no `you`). */
function recordIsFor(held: HeldCloudDeletion, mine: ReadonlySet<string>, epoch: number | null): boolean {
  if (mine.size > 0 && held.people.size > 0) return [...mine].some((id) => held.people.has(id));
  return held.epoch === epoch;
}

function recordFor(mine: ReadonlySet<string>, epoch: number | null): HeldCloudDeletion | null {
  return heldCloudDeletions.find((held) => recordIsFor(held, mine, epoch)) ?? null;
}

/** Replaces the account's record (`before`, or none) with `next`, or removes it when `next` is null. */
function writeHeldCloudDeletion(before: HeldCloudDeletion | null, next: HeldCloudDeletion | null): void {
  heldCloudDeletions = [...heldCloudDeletions.filter((held) => held !== before), ...(next ? [next] : [])];
  for (const listener of heldDeletionListeners) listener();
}

function peopleOf(workspaces: readonly CloudWorkspace[]): Set<string> {
  const out = new Set<string>();
  for (const one of workspaces) {
    if (typeof one.you === "string" && one.you.length > 0) out.add(one.you);
  }
  return out;
}

function heldDeletionFor(workspaces?: readonly CloudWorkspace[], epoch: number | null = null): OwnedConfirmation | null {
  // No workspace list asked about: the caller holds no identity to check (a unit's direct read).
  if (!workspaces) return heldCloudDeletions[heldCloudDeletions.length - 1]?.owned ?? null;
  // With ids to compare, only the person who recorded the deletion matches. With none (no workspace is left, or the
  // server named no `you`), only the same signed-in session does, so another person who signs in never inherits it.
  return recordFor(peopleOf(workspaces), epoch)?.owned ?? null;
}

/** Whether a stopped account deletion is waiting to be finished for the active session's person. */
export function hasHeldCloudDeletion(workspaces?: readonly CloudWorkspace[], epoch: number | null = null): boolean {
  return heldDeletionFor(workspaces, epoch) !== null;
}

/** Subscribes to changes in held account deletion state so the frame updates reactively. */
export function subscribeHeldCloudDeletion(listener: () => void): () => void {
  heldDeletionListeners.add(listener);
  return () => {
    heldDeletionListeners.delete(listener);
  };
}

let preparedExport: { readonly slot: string; readonly name: string; readonly body: string } | null = null;

/** Drops an export that was read but not yet handed over, when the session it belongs to ends. */
export function forgetPreparedExport(): void {
  preparedExport = null;
}

/** Clears held deletion state (on explicit sign-out and in tests). */
export function forgetHeldCloudDeletion(): void {
  if (heldCloudDeletions.length === 0) return;
  heldCloudDeletions = [];
  for (const listener of heldDeletionListeners) listener();
}

/** What a `save` seam throws when the system needs a fresh tap to hand the file over (iOS Web Share without activation). */
export const EXPORT_NEEDS_TAP = "share_needs_tap";
const needsTap = (error: unknown): boolean => error instanceof Error && error.message === EXPORT_NEEDS_TAP;

export interface CloudDataOptions extends CloudControlOptions {
  /** Called once, as soon as `POST /v1/web/account/deletion` returns 200 `{ deleted: true }` and before any local cleanup. */
  readonly onDeleted: () => void;
  /** Called when a check after a lost deletion answer confirmed the session is over: the signed-out result of that one check
   *  is applied as it stands, and the deletion itself stays unconfirmed (held for Finish deleting, never posted again). */
  readonly onSessionOver?: () => void;
  /** Called after `onDeleted` when this device's session jar could not be cleared, so the card can say what is left to do. */
  readonly onJarCleanupFailed?: () => void;
  /** Called when `POST /v1/web/chat/threads/remove` succeeds or fails ambiguously post-dispatch so the host wipes offline copies. */
  readonly onChatRemoved?: (chatId: string, workspace: string, person: string | null) => void;
  /** The signed-in session this adapter belongs to, kept with a held account deletion to tell who it belongs to. */
  readonly epoch?: number;
  /** Optional check verified immediately before saving an export so a workspace switch mid-export skips delivering the old file. */
  readonly isStillActive?: () => boolean;
  readonly save?: (name: string, body: string) => void | Promise<void>;
}

/** Data controls adapter over `CloudClient` for one owned workspace and the person's account deletion. */
export function cloudDataApi(
  client: CloudClient,
  shop: string,
  workspaces: readonly CloudWorkspace[],
  options: CloudDataOptions,
): DataApi {
  const now = options.now ?? Date.now;
  const save = options.save ?? downloadExportFile;
  const online = options.isOnline ?? isNavigatorOnline;
  const held = new Map<string, HeldAsk>();
  let deleting = false;
  const epoch = options.epoch ?? null;
  // The person's membership id in this workspace, which says whose offline copy a chat removal may erase.
  const person = workspaces.find((one) => one.id === shop)?.you ?? null;
  const owned: OwnedConfirmation = workspaces.filter((one) => one.role === "owner").map((one) => ({ shop: one.id, name: one.name }));
  // The export read and serialised but not yet handed over, kept only for the second tap. It lives outside the adapter,
  // under this session and workspace, so a rebuild for an unrelated workspace's new name does not lose it; one export is
  // held at most, so it is bounded by the 16 MiB reply cap.
  const slot = `${epoch ?? ""}/${shop}`;
  const getPrepared = () => (preparedExport?.slot === slot ? preparedExport : null);
  const setPrepared = (next: { readonly name: string; readonly body: string } | null) => {
    preparedExport = next ? { slot, ...next } : null;
  };
  const failedDelivery = (error: unknown, only?: object): Done<string> => {
    if (needsTap(error)) return { ok: false, code: "export_ready" };
    // When `only` is given, the failure is that file's and clears it only while it is still the one held.
    if (only === undefined || getPrepared() === only) setPrepared(null);
    return { ok: false, code: "save_failed" };
  };

  return {
    owned,
    finishExport() {
      const ready = getPrepared();
      if (!ready) return Promise.resolve({ ok: false, code: "save_failed" });
      if (options.isStillActive && !options.isStillActive()) {
        setPrepared(null);
        return Promise.resolve({ ok: false, code: "workspace_changed" });
      }
      // Nothing is awaited before `save`: the share call must still run inside the tap that called this.
      let handedOver: Promise<void>;
      try {
        handedOver = Promise.resolve(save(ready.name, ready.body));
      } catch (error) {
        handedOver = Promise.reject(error);
      }
      return handedOver.then(
        (): Done<string> => {
          // Only the file this call handed over: a newer export staged meanwhile (here, for the same workspace) stays.
          if (getPrepared() === ready) setPrepared(null);
          return { ok: true, value: ready.name };
        },
        (error: unknown) => failedDelivery(error, ready),
      );
    },
    async exportData() {
      const got = await callShop(client, shop, "GET /v1/web/tenant/export", undefined, (body) => (isRecord(body) && body.tenant === shop ? body : null), options);
      if (!got.ok) return got;
      if (options.isStillActive && !options.isStillActive()) return { ok: false, code: "workspace_changed" };
      const name = cloudExportName(shop, now());
      const body = JSON.stringify(got.value, null, 2);
      setPrepared(null);
      try {
        await Promise.resolve(save(name, body));
      } catch (error) {
        // A switch or a sign-out while the save was pending leaves the slot alone: the file belongs to the scope that read it.
        if (options.isStillActive && !options.isStillActive()) return { ok: false, code: "workspace_changed" };
        if (needsTap(error)) setPrepared({ name, body });
        return failedDelivery(error);
      }
      return { ok: true, value: name };
    },
    chats: () =>
      callShop(
        client,
        shop,
        "GET /v1/web/chat/threads",
        undefined,
        (body) => {
          if (!isRecord(body) || !Array.isArray(body.threads)) return null;
          const items = body.threads.map((t): ChatItem | null => {
            if (!isRecord(t)) return null;
            const id = text(t.id);
            const title = text(t.title);
            return id === null || title === null || typeof t.messageCount !== "number" ? null : { id, title, messageCount: t.messageCount };
          });
          return items.every((c): c is ChatItem => c !== null) ? items : null;
        },
        options,
      ),

    openChatRemoval: (chat) =>
      callShop(
        client,
        shop,
        "POST /v1/web/chat/threads/removal",
        { id: chat.id, title: chat.title },
        (body): RemovalAsk | null => {
          try {
            const request = isRecord(body) ? toKnownRequest(decodeRequest(body.request)) : undefined;
            const detail = request && isRecord(request.detail) ? request.detail : null;
            if (!request || request.kind !== "command" || !detail || !request.expiresAt || request.expiresAt <= now()) return null;
            if (detail.action !== "chat.thread.remove" || detail.threadId !== chat.id || detail.title !== chat.title || detail.tenant !== shop) return null;
            if (!request.options.some((o) => o.id === "remove" && o.effect === "approve") || !request.options.some((o) => o.id === "keep" && o.effect === "decline")) {
              return null;
            }
            rememberHeld(held, request.id, { request, subject: chat.id, deciding: false, approved: false, spending: false, spent: false });
            return { id: request.id, revision: request.revision };
          } catch {
            return null;
          }
        },
        options,
      ),

    async decideChatRemoval(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.spent || mine.spending || mine.approved) {
        return { ok: false, code: "approval_required" };
      }
      if (mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.deciding = true;
      try {
        const got = await callShop(
          client,
          shop,
          "POST /v1/web/chat/threads/removal/decision",
          { approval: ask.id, seenRevision: ask.revision, approve },
          (body) => {
            try {
              const decision = isRecord(body) ? decodeDecision(body.decision) : null;
              if (!decision || decision.requestId !== ask.id || decision.seenRevision !== ask.revision || decision.role !== "owner" || !decision.decidedBy) return null;
              return decision.optionId === (approve ? "remove" : "keep") ? approve : null;
            } catch {
              return null;
            }
          },
          options,
        );
        if (!got.ok) return got;
        mine.approved = approve;
        if (!approve) held.delete(ask.id);
        return { ok: true, value: null };
      } finally {
        mine.deciding = false;
      }
    },

    async removeChat(chat, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.subject !== chat.id || !mine.approved) {
        return { ok: false, code: "approval_required" };
      }
      if (mine.spent || mine.spending || mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.spending = true;
      try {
        const { done, retryableUnspent } = await callShopDetailed(
          client,
          shop,
          "POST /v1/web/chat/threads/remove",
          { id: chat.id, approval: ask.id },
          (body) => (isRecord(body) && body.id === chat.id ? chat.id : null),
          options,
        );
        if (!done.ok) {
          // Once the destructive POST left the device, ambiguous failures consume the held approval and wipe the offline copy fail-closed.
          if (!retryableUnspent) {
            mine.spent = true;
            held.delete(ask.id);
            options.onChatRemoved?.(chat.id, shop, person);
          }
          return done;
        }
        mine.spent = true;
        held.delete(ask.id);
        options.onChatRemoved?.(chat.id, shop, person);
        return { ok: true, value: null };
      } finally {
        mine.spending = false;
      }
    },

    pending: () => heldDeletionFor(workspaces, epoch),

    async deleteAccount(confirmation) {
      // Offline before sending: the request never left the device, so keep prior held state unchanged.
      if (!online()) return { ok: false, code: "network" };
      if (deleting) return { ok: false, code: "deletion_running" };
      deleting = true;
      const mine = peopleOf(workspaces);
      // This account's own record as the deletion begins; another account's is never read, copied from or written.
      const began = recordFor(mine, epoch);
      // A record this account made passes its membership ids on (recovery after one workspace was removed).
      const people = new Set([...mine, ...(began ? began.people : [])]);
      // The account's record is written only while it is still the one this deletion began under, so a late answer never
      // replaces or clears a newer attempt by the same account (nor, being keyed by account, another account's record).
      const mayWrite = () => recordFor(mine, epoch) === began;
      const hold = () => {
        if (mayWrite()) writeHeldCloudDeletion(began, { people, epoch, owned: confirmation });
      };
      const release = () => {
        // Nothing held means nothing to clear.
        if (began !== null && mayWrite()) writeHeldCloudDeletion(began, null);
      };
      try {
        let confirmed = false;
        const result = await client.accountDeletion(confirmation, () => {
          confirmed = true;
          release();
          options.onDeleted();
        });
        if (!result.ok) {
          // The request left the device and its outcome is unknown, so hold the confirmation for Finish deleting. The
          // server may have deleted and cleared the cookies before the answer was lost, so the session is checked again
          // (never the deletion itself): a session that is over leaves the signed-in screens at once.
          hold();
          const check = await client.workspaces();
          if (check.ok && !check.value.signedIn) (options.onSessionOver ?? options.onEnded)?.();
          return { ok: false, code: "network" };
        }
        const answer = result.value;
        const code = isRecord(answer.body) ? text(answer.body.error) : null;
        if (answer.status === 200 && isRecord(answer.body) && answer.body.deleted === true) {
          if (!confirmed) {
            release();
            options.onDeleted();
          }
          if (answer.jarCleanupFailed) options.onJarCleanupFailed?.();
          return { ok: true, value: null };
        }
        if (answer.status === 500 && code === "deletion_incomplete") {
          hold();
          return { ok: false, code };
        }
        if (code === "signed_out" || code === "deletion_running" || answer.status === 401) {
          if (code === "signed_out" || answer.status === 401) options.onEnded?.();
          return { ok: false, code: code ?? "signed_out" };
        }
        if (answer.status === 503 || answer.status === 429 || code === "account_unavailable" || code === "rate_limited") {
          return { ok: false, code: code ?? (answer.status === 429 ? "rate_limited" : "account_unavailable") };
        }
        release();
        return { ok: false, code: code ?? "bad_response" };
      } finally {
        deleting = false;
      }
    },
  };
}

/** Account-only Data controls adapter for finishing a stopped account deletion when no owned workspaces remain. */
export function cloudAccountOnlyDataApi(client: CloudClient, options: CloudDataOptions, workspaces: readonly CloudWorkspace[] = []): DataApi {
  const refused = () => Promise.resolve({ ok: false as const, code: "no_workspace" });
  return {
    // The current membership context stays, so `pending()` still matches the hold through a workspace that survived.
    ...cloudDataApi(client, "", workspaces, options),
    accountOnly: true,
    exportData: refused,
    chats: refused,
    openChatRemoval: refused,
    decideChatRemoval: refused,
    removeChat: refused,
  };
}

// ---- Host controls seam -----------------------------------------------------------------------------------------------

export interface CloudControlsInput {
  readonly client: CloudClient;
  readonly workspace: CloudWorkspace | null;
  readonly workspaces: readonly CloudWorkspace[];
  readonly words: Pick<ControlsWords, "sourceOwner" | "sourceLearned">;
  readonly now: () => number;
  readonly onEnded: () => void;
  readonly onDeleted: () => void;
  readonly onJarCleanupFailed?: () => void;
  readonly onSessionOver?: () => void;
  readonly onChatRemoved?: (chatId: string, workspace: string, person: string | null) => void;
  readonly epoch?: number;
  readonly isStillActive?: () => boolean;
}

export interface CloudControlsBundle {
  readonly scheduled: ScheduledApi | null;
  readonly customize: CustomizeApi | null;
  readonly sites: SitesApi | null;
  readonly data: DataApi | null;
  readonly readBudget: (() => Promise<{ spentSatang: number; capSatang: number; freeCap?: true } | null>) | null;
  readonly hasPendingDeletion: boolean;
}

/** Factory a host hands to `MobileHost.controls` to wire live More and Settings controls over the signed-in cloud client. */
export type CloudControlsFactory = (input: CloudControlsInput) => CloudControlsBundle;

export interface CloudControlsFactoryOptions {
  readonly save?: (name: string, body: string) => void | Promise<void>;
  readonly isOnline?: () => boolean;
  readonly openExternal?: (url: string) => void;
}

/** Builds a `CloudControlsFactory` enforcing owner vs helper scoping identically to `/app/` (344a, 344b, 344d). */
export function createCloudControlsFactory(factoryOptions: CloudControlsFactoryOptions = {}): CloudControlsFactory {
  return (input) => {
    const { client, workspace, workspaces, words, now, onEnded, onDeleted, onJarCleanupFailed, onSessionOver, onChatRemoved, isStillActive, epoch } = input;
    const base: CloudControlOptions = {
      now,
      onEnded,
      ...(factoryOptions.isOnline ? { isOnline: factoryOptions.isOnline } : {}),
    };
    const owns = workspace !== null && workspace.role === "owner";
    const pending = hasHeldCloudDeletion(workspaces, input.epoch ?? null);
    const dataOptions: CloudDataOptions = {
      ...base,
      onDeleted,
      ...(onJarCleanupFailed ? { onJarCleanupFailed } : {}),
      ...(onSessionOver ? { onSessionOver } : {}),
      ...(onChatRemoved ? { onChatRemoved } : {}),
      ...(epoch !== undefined ? { epoch } : {}),
      ...(isStillActive ? { isStillActive } : {}),
      ...(factoryOptions.save ? { save: factoryOptions.save } : {}),
    };
    const sitesOptions: CloudSitesOptions = {
      ...base,
      ...(factoryOptions.openExternal ? { openExternal: factoryOptions.openExternal } : {}),
    };
    return {
      scheduled: owns && workspace ? cloudScheduledApi(client, workspace.id, base) : null,
      customize: owns && workspace ? cloudCustomizeApi(client, workspace.id, words, base) : null,
      sites: owns && workspace ? cloudSitesApi(client, workspace.id, sitesOptions) : null,
      data: owns && workspace
        ? cloudDataApi(client, workspace.id, workspaces, dataOptions)
        : pending
          ? cloudAccountOnlyDataApi(client, dataOptions, input.workspaces)
          : null,
      // Budget is asked for both owners and helpers (helpers with a `sales` grant receive integer satang; others get `owner_only`).
      readBudget: workspace ? () => readCloudBudget(client, workspace.id, base) : null,
      hasPendingDeletion: pending,
    };
  };
}
