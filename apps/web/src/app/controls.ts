// The live More and Settings controls on `/app/` (item 344a): Scheduled, Customize and Budget, each a thin reader and writer over
// the web's shop routes (`PilotApi.webShop`, docs/pilot-api.md, "The web app's session"). The shared views (`@manut/mobile-ui`'s
// ScheduledPage and CustomizePage) draw what these hand them and call only these methods, so this file is where each rule is
// kept once:
//
// - an answer is read field by field, and one this build cannot read is a refusal, never a guess (the same care the desktop's
//   runtime takes with the API's answers);
// - the night reply allowance is approval-core's: the scope sent is its `ALLOWANCE_SCOPES` and the routine is checked with its
//   `grantAllowance` first, so a routine it would refuse is refused here with nothing sent, and the API checks again;
// - forgetting a fact is the API's three steps, and step 3 is refused here unless step 2 came back as the owner's yes for the very
//   ask step 1 opened, for that fact and its exact words, before it ran out; an ask answers one step at a time, so a second
//   answer or use sent while the first is on its way is refused here with nothing sent (`deciding`, `spending`), as the phone's
//   cloudControls.ts does;
// - the budget is whole satang, read as integers and refused if it is anything else, so a float never reaches `formatMoney`.
//
// Nothing here keeps a token (the session is in cookies the page cannot read), and nothing is logged.
import { ALLOWANCE_SCOPES, decodeDecision, decodeRequest, grantAllowance, toKnownRequest, type ApprovalRequest } from "@manut/approval-core";
import { notUsedOf, type ControlsWords, type CustomizeApi, type Done, type FactItem, type ForgetAsk, type RoutineAsk, type RoutineItem, type ScheduledApi } from "@manut/mobile-ui/shell";
import type { PilotApi, WebAnswer, WebShopRoute } from "../api";

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** One call, as a `Done`: a 200 whose body `read` can read is the value, anything else is the API's own error code (or `bad_response`,
 *  or `network` for no answer at all). */
export async function call<T>(api: PilotApi, shopId: string, route: WebShopRoute, fields: Record<string, unknown> | undefined, read: (body: unknown) => T | null): Promise<Done<T>> {
  let answer: WebAnswer;
  try {
    answer = await api.webShop({ shop: shopId, route, ...(fields ? { fields } : {}) });
  } catch {
    return { ok: false, code: "network" };
  }
  if (answer.status >= 200 && answer.status < 300) {
    const value = read(answer.body);
    return value === null ? { ok: false, code: "bad_response" } : { ok: true, value };
  }
  const code = isRecord(answer.body) ? text(answer.body.error) : null;
  return { ok: false, code: code ?? "bad_response" };
}

// ---- Scheduled --------------------------------------------------------------------------------------------------------

/** The part of a routine the allowance rule reads, kept from the read so a routine is checked before anything is sent. */
type Rule = { action: string; timeZone: string; trigger: { kind: string; from?: string; to?: string } };

function routineOf(raw: unknown, rules: Map<string, Rule>): RoutineItem | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const name = text(raw.name);
  const when = text(raw.when);
  const action = text(raw.action);
  const timeZone = text(raw.timeZone);
  if (id === null || name === null || when === null || typeof raw.paused !== "boolean" || action === null || timeZone === null || !isRecord(raw.trigger)) return null;
  const kind = text(raw.trigger.kind);
  if (kind === null) return null;
  const trigger = { kind, ...(typeof raw.trigger.from === "string" ? { from: raw.trigger.from } : {}), ...(typeof raw.trigger.to === "string" ? { to: raw.trigger.to } : {}) };
  rules.set(id, { action, timeZone, trigger });
  const allowance = isRecord(raw.allowance) ? raw.allowance : null;
  const night = allowance && text(allowance.from) !== null && text(allowance.to) !== null ? { from: allowance.from as string, to: allowance.to as string } : null;
  // The API says whether the owner may turn the allowance on (`allowable`); the window shown is the routine's own.
  const window = raw.allowable === true && trigger.from !== undefined && trigger.to !== undefined ? { from: trigger.from, to: trigger.to } : null;
  return { id, name, when, paused: raw.paused, next: text(raw.next), night, window };
}

/** Scheduled for one workspace. Only a workspace the person owns is given one: the API refuses a helper every one of these routes
 *  (`owner_only`), and the app then draws no tile for it. */
export function scheduledApi(api: PilotApi, shop: string, now: () => number = Date.now): ScheduledApi {
  const rules = new Map<string, Rule>();
  const held = new Map<string, Held>();
  const one = (body: unknown) => (isRecord(body) ? routineOf(body.routine, rules) : null);
  const change = (route: WebShopRoute, id: string, extra: Record<string, unknown> = {}) => call(api, shop, route, { routineId: id, ...extra }, one);
  return {
    list: () =>
      call(api, shop, "GET /v1/web/routines", undefined, (body) => {
        if (!isRecord(body) || !Array.isArray(body.routines)) return null;
        const items = body.routines.map((r) => routineOf(r, rules));
        return items.every((r): r is RoutineItem => r !== null) ? items : null;
      }),
    pause: (id) => change("POST /v1/web/routines/pause", id),
    resume: (id) => change("POST /v1/web/routines/resume", id),
    async allow(id) {
      const rule = rules.get(id);
      if (!rule) return { ok: false, code: "not_found" };
      // approval-core's own rule first: a routine it would refuse never leaves the page. The id and owner here are stand-ins that
      // make nothing; the API grants with its own.
      const checked = grantAllowance({ id: "check", routine: { id, ...rule }, role: "owner", grantedBy: "owner", now: now() });
      if (!checked.ok) return { ok: false, code: checked.refused };
      return change("POST /v1/web/routines/allowance", id, { scope: ALLOWANCE_SCOPES[0] });
    },
    stop: (id) => change("POST /v1/web/routines/allowance/revoke", id),

    // Step 1: the ask the API opens must be a command naming this routine and its exact name, in this workspace, offering Remove (approve)
    // and Keep (decline), and not already over. Anything else is not shown as the person's ask.
    openRemoval: (routine) =>
      call(api, shop, "POST /v1/web/routines/removal", { routineId: routine.id, name: routine.name }, (body): RoutineAsk | null => {
        try {
          const request = isRecord(body) ? toKnownRequest(decodeRequest(body.request)) : undefined;
          const detail = request && isRecord(request.detail) ? request.detail : null;
          if (!request || request.kind !== "command" || !detail || !request.expiresAt || request.expiresAt <= now()) return null;
          if (detail.action !== "routine.remove" || detail.routineId !== routine.id || detail.name !== routine.name || detail.tenant !== shop) return null;
          if (!request.options.some((o) => o.id === "remove" && o.effect === "approve") || !request.options.some((o) => o.id === "keep" && o.effect === "decline")) return null;
          held.set(request.id, { request, subject: routine.id, deciding: false, approved: false, spending: false, spent: false });
          return { id: request.id, revision: request.revision };
        } catch {
          return null;
        }
      }),

    // Step 2: only an ask step 1 opened, at the revision the person saw, answered by the owner for this ask with the option pressed.
    async decideRemoval(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.spending || mine.spent) return { ok: false, code: "approval_required" };
      if (mine.deciding) return { ok: false, code: "approval_consumed" };
      mine.deciding = true;
      try {
        const got = await call(api, shop, "POST /v1/web/routines/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve }, (body) => {
          try {
            const decision = isRecord(body) ? decodeDecision(body.decision) : null;
            if (!decision || decision.requestId !== ask.id || decision.seenRevision !== ask.revision || decision.role !== "owner" || !decision.decidedBy) return null;
            return decision.optionId === (approve ? "remove" : "keep") ? approve : null;
          } catch {
            return null;
          }
        });
        if (!got.ok) return got;
        mine.approved = approve;
        return { ok: true, value: null };
      } finally {
        mine.deciding = false;
      }
    },

    // Step 3: never without step 2's yes for this very ask and routine, and not after it ran out or was used. The API's body is
    // exactly `{ routineId, approval }`.
    async remove(id, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.subject !== id || !mine.approved) return { ok: false, code: "approval_required" };
      if (mine.spent || mine.spending || mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.spending = true;
      try {
        const got = await call(api, shop, "POST /v1/web/routines/remove", { routineId: id, approval: ask.id }, (body) => (isRecord(body) && body.removed === id ? id : null));
        if (!got.ok) return got;
        mine.spent = true;
        held.delete(ask.id);
        return got;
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
  if (id === null || body === null || source === null) return null;
  // Only a confirmed fact is shown as used. Every other state (waiting, either side of a disagreement, a fact whose source
  // changed, one the owner overruled, and any state this build does not know) is held back by the API and shown here as
  // waiting for the owner (item 237w): never as used, and never dropping the whole list. Its "It's true" settles a fact to
  // be checked; on one side of a disagreement the API refuses it, since only the desktop's "Which is right?" picks one. A fact the
  // team keeps but does not use for its words (item 378) carries the API's `notUsed`, read as the API says it, in any state.
  const status = raw.status === "confirmed" ? "confirmed" : "waiting";
  return {
    id, text: body, status, source: source === "owner" ? words.sourceOwner : words.sourceLearned, corrected: typeof raw.correctedAt === "number",
    notUsed: notUsedOf(raw.notUsed),
  };
}

/** What a held ask is: the request the API opened, the fact or routine (`subject`) and words it names, whether an answer or its use
 *  is on its way (`deciding`, `spending`), whether the owner's yes for it was settled, and whether it was used. */
type Held = { request: ApprovalRequest; subject: string; deciding: boolean; approved: boolean; spending: boolean; spent: boolean };

/** Customize for one owned workspace, with its three-step Forget. */
export function customizeApi(api: PilotApi, shop: string, words: Pick<ControlsWords, "sourceOwner" | "sourceLearned">, now: () => number = Date.now): CustomizeApi {
  const held = new Map<string, Held>();
  const one = (body: unknown) => factOf(body, words);
  return {
    list: () =>
      call(api, shop, "GET /v1/web/memory", undefined, (body) => {
        if (!isRecord(body) || !Array.isArray(body.facts)) return null;
        const items = body.facts.map((f) => factOf(f, words));
        return items.every((f): f is FactItem => f !== null) ? items : null;
      }),
    remember: (value) => call(api, shop, "POST /v1/web/memory/remember", { text: value }, one),
    confirm: (id) => call(api, shop, "POST /v1/web/memory/confirm", { id }, one),
    correct: (id, value) => call(api, shop, "POST /v1/web/memory/correct", { id, text: value }, one),

    // Step 1: the ask the API opens must be a command naming this fact and these exact words, in this workspace, offering Forget (approve)
    // and Keep (decline), and not already over. Anything else is not shown as the person's ask.
    openForget: (fact) =>
      call(api, shop, "POST /v1/web/memory/removal", { id: fact.id, text: fact.text }, (body): ForgetAsk | null => {
        try {
          const request = isRecord(body) ? toKnownRequest(decodeRequest(body.request)) : undefined;
          const detail = request && isRecord(request.detail) ? request.detail : null;
          if (!request || request.kind !== "command" || !detail || !request.expiresAt || request.expiresAt <= now()) return null;
          if (detail.action !== "memory.forget" || detail.factId !== fact.id || detail.text !== fact.text || detail.tenant !== shop) return null;
          if (!request.options.some((o) => o.id === "remove" && o.effect === "approve") || !request.options.some((o) => o.id === "keep" && o.effect === "decline")) return null;
          held.set(request.id, { request, subject: fact.id, deciding: false, approved: false, spending: false, spent: false });
          return { id: request.id, revision: request.revision };
        } catch {
          return null;
        }
      }),

    // Step 2: only an ask step 1 opened, at the revision the person saw. The answer must be the owner's, for this ask, naming the option
    // that was pressed, or it is not taken as an answer.
    async decideForget(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision || mine.spending || mine.spent) return { ok: false, code: "approval_required" };
      if (mine.deciding) return { ok: false, code: "approval_consumed" };
      mine.deciding = true;
      try {
        const got = await call(api, shop, "POST /v1/web/memory/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve }, (body) => {
          try {
            const decision = isRecord(body) ? decodeDecision(body.decision) : null;
            if (!decision || decision.requestId !== ask.id || decision.seenRevision !== ask.revision || decision.role !== "owner" || !decision.decidedBy) return null;
            return decision.optionId === (approve ? "remove" : "keep") ? approve : null;
          } catch {
            return null;
          }
        });
        if (!got.ok) return got;
        mine.approved = approve;
        return { ok: true, value: null };
      } finally {
        mine.deciding = false;
      }
    },

    // Step 3: never without step 2's yes for this very ask and fact, and not after it ran out or was used.
    async forget(fact, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.subject !== fact.id || !mine.approved) return { ok: false, code: "approval_required" };
      if (mine.spent || mine.spending || mine.deciding) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      mine.spending = true;
      try {
        const got = await call(api, shop, "POST /v1/web/memory/forget", { id: fact.id, approval: ask.id }, (body) => (isRecord(body) && body.id === fact.id ? fact.id : null));
        if (!got.ok) return got;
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

/** The budget as the Settings sheet shows it (`@manut/mobile-ui`'s `budget`). */
export type WebBudget = { spentSatang: number; capSatang: number; freeCap?: true };

/** This month's AI spend and limit, in whole satang, or null when the API does not give it to this person (a helper the owner has
 *  not let see sales is refused `owner_only`) or answers with anything that is not a whole, non-negative number of satang.
 *  `freeCap` only when the API says exactly `true`: the limit is the free allowance of a workspace not yet counted in (item 305c). */
export async function readBudget(api: PilotApi, shop: string): Promise<WebBudget | null> {
  const got = await call(api, shop, "GET /v1/web/budget", undefined, (body): WebBudget | null => {
    if (!isRecord(body)) return null;
    const { spentSatang, capSatang } = body;
    const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
    if (!whole(spentSatang) || !whole(capSatang)) return null;
    return body.freeCap === true ? { spentSatang, capSatang, freeCap: true } : { spentSatang, capSatang };
  });
  return got.ok ? got.value : null;
}
