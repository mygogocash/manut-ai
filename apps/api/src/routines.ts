/// The team's routines from the Worker's side (docs/pilot-api.md, "Routines" and "Shop templates"): the routes that
/// read and change them, and the runner the clocks call. The records and the one-run-per-instant claim are
/// routine-store.ts's, in the shop's TenantObject; building a routine and its clock is routine-setup.ts's; the clocks
/// are the shop's schedule object (schedule-object.ts).
///
/// Routes. An operator's, under the admin gate's exact `ADMIN_METHODS` entries (index.ts), name the shop in the query
/// or the body, and a change needs an existing pilot shop, as the console's other writes do. The shop's own session,
/// or the owner session of the account linked to the shop (docs/several-shops.md), reads and changes its own routines
/// and pauses its own team, and only a pilot shop's: a person's own sign-in, whose tenant is no shop, is answered
/// `not_found`. A helper's session is refused, because the team's routines are the owner's. Making, pausing, resuming
/// or removing a routine needs neither a switch nor consent: nothing runs then. Each run reads both again.
///
/// Removing one is a delete, so a session removes it only through the shared removal approval (item 238b, docs/connected-
/// writes.md, 2; removal-approval.ts): `POST /v1/routines/removal` with `{ routineId, name }` opens the exact ask,
/// `/removal/decision` settles the owner's press once, and `POST /v1/routines/remove` with exactly `{ routineId, approval }`
/// consumes the yes in the write that removes the routine. The operator's `POST /v1/admin/routines/remove` stays as it was,
/// as item 175 kept the console's Forget.
///
/// The same session also answers the questions Buddy asks in the first week (item 238a, docs/connected-writes.md, 1): its
/// read of the routines lists the ones not answered yet, and `POST /v1/questions/answer` is the operator's own relay
/// (`answerQuestion`) made by the owner, whose words become the owner's own fact at once, as `POST /v1/memory/remember`
/// makes them from the same session. It asks for no approval: it sends, posts, pays and deletes nothing, and it settles once
/// by the question's own rule (a question is answered once).
///
/// A run, start to end (`runRoutineOccurrence`):
///
/// 1. The switches (`officeRoutines`, `officeCloud`) and the owner's consent, unless the run is already too late.
/// 2. The claim in the shop's object, which writes the run down as skipped or missed with why, or hands the run over.
/// 3. The worker's job through the job flow (workers.ts, `runWorker`): Ton's summary of yesterday's sales, Pim's post
///    about the routine, or Nam's reply to the newest customer message waiting since the routine last ran. Each is a
///    draft on the job's task for the owner to read. The runner never asks for an external write and never sends,
///    posts or pays, whatever the routine's kind: a routine that would reply, send, pay or delete always asks first,
///    and what asking needs is the approvals' (approval-core), after the owner has read the draft.
/// 4. How the job ended, written on the run with its audit entry.

import { inNightWindow, type StandingAllowance } from "@manut/approval-core";
import { isCharacterId, proposeMemberFromSentence } from "@manut/character-agents";
import { maskSecrets } from "@manut/mask-secrets";
import { parseWriteChoice } from "@manut/member-grants";
import { capabilitiesForJobKind } from "@manut/shop-jobs";
import { templates, type ShopTemplate } from "@manut/shop-templates";
import { notUsedReason, type Fact, type NotUsedReason } from "@manut/shop-memory";
import { appendAudit, type AuditActor } from "./audit-log";
import { endRemovedAsks } from "./member-asks";
import { redactForOperator } from "./memory";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { readPayments } from "./books-sheet";
import { isValidTenant } from "./companies";
import { workGate, type JobFlowEnv } from "./job-flow";
import type { ModelProvider } from "./model-provider";
import { orderStatusClaim } from "./night-replies";
import { ownerCardOnProposal } from "./owner-line";
import { bearer, callerOf, hasExactly, ownerActor, type PeopleEnv } from "./people";
import { OWNER_SESSION } from "./owner-session";
import { operatorIdentity, proposeRoutineReply, sendAllowedReply, type PilotEnv } from "./pilot";
import type { InboundMessage, PilotShopRecord } from "./pilot-store";
import type { ClaimAnswer, Question, RoutineRun, RoutineState, StoredRoutine, Team } from "./routine-store";
import {
  activeAllowance,
  ADD_ID,
  createFingerprintDigest,
  PRESS_ID,
  RECENT_RUNS_LIMIT,
  resolveMemberPowerState,
  ROUTINE_ID,
} from "./routine-store";
import type { ActionProposalJSON, DraftJSON } from "./task-object";
import {
  buildRoutine,
  ensureClocks,
  readRoutines,
  removeClock,
  routinesView,
  routineView,
  routineWrite,
  teamView,
} from "./routine-setup";
import { checkFace, cleanName, MAX_FACE_BODY_BYTES } from "./team-face";
import { authCall, tenantCall, type TenantDataEnv } from "./tenant-data";
import { postUpdate } from "./update-store";
import { runWorker, type WorkerJob } from "./workers";

/// The night a moment belongs to, as Bangkok's date at its evening: from noon one day to noon the next is one night, so the
/// replies of one night after midnight still count with those before it.
export function nightOf(ms: number): string {
  const BANGKOK_MS = 7 * 3_600_000;
  return new Date(ms + BANGKOK_MS - 12 * 3_600_000).toISOString().slice(0, 10);
}

/// The feed line a night reply is counted on: one for each routine, night and Bangkok calendar day. The day is in the key because
/// the daily summary counts a line on the day of its time, and a line that kept the later reply's time would carry the replies
/// from before midnight into the next day's total. A night that crosses midnight is therefore two lines, one for each day.
export function nightReplyKey(routineId: string, ms: number): string {
  const day = new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
  return `night:${routineId}:${nightOf(ms)}:${day}`;
}

export type { RoutineRun } from "./routine-store";
export type { RoutinesView, RoutineView, TeamView } from "./routine-setup";

/// The pilot's bindings are here for a night reply under the owner's allowance, which goes through the pilot's reply flow
/// and its broker (item 237j).
export type RoutineEnv = TenantDataEnv & JobFlowEnv & PeopleEnv & PilotEnv & {
  OFFICE_CLOUD?: string;
  OFFICE_ROUTINES?: string;
  OFFICE_EXTERNAL_WRITES?: string;
  OWNER_LINE?: string;
  BUDDY_CHAT?: string;
  CHAT_JOBS?: string;
};

const MAX_BODY_BYTES = 16 * 1024;
/// A run's reason as the audit log takes it: a code, never words.
const CODE = /^[a-z][a-z0-9_]{0,63}$/;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const enc = encodeURIComponent;

/// The paths this file answers: the operator's and a session's.
function isRoutinesPath(path: string): boolean {
  return path === "/v1/admin/routines" || path.startsWith("/v1/admin/routines/") || path.startsWith("/v1/admin/team/") ||
    path === "/v1/admin/templates" || path === "/v1/admin/questions" || path.startsWith("/v1/admin/questions/") ||
    path === "/v1/routines" || path.startsWith("/v1/routines/") || path.startsWith("/v1/team/") ||
    path === "/v1/questions/answer";
}

/// The owner's routes for who is on the AI team (item 237e): each one's store path and exactly the fields it takes. Adding
/// a member from its template asks nothing, since it sends, posts, pays and deletes nothing and a member's work still asks
/// first; removing one goes through the shared removal approval (removal-approval.ts): opened for the exact member,
/// settled once by the owner, then consumed in the write that takes the member off.
/// Pausing one member and resuming it are the owner's too, from the shop's own session (the redesign's "Pause or remove one
/// member"): like adding, they send, post, pay and delete nothing, so they ask nothing; `sets` is what each route adds to the
/// store's body.
const MEMBER_ROUTES: Readonly<Record<string, { path: string; keys: string[]; optional?: string[]; sets?: Record<string, unknown> }>> = {
  "POST /v1/team/add": { path: "/routines/team/add", keys: ["member"], optional: ["addId"] },
  "POST /v1/team/member/pause": { path: "/routines/team/member", keys: ["member"], sets: { paused: true } },
  "POST /v1/team/member/resume": { path: "/routines/team/member", keys: ["member"], sets: { paused: false } },
  "POST /v1/team/removal": { path: "/routines/team/removal", keys: ["member"] },
  "POST /v1/team/removal/decision": { path: "/routines/team/removal/decision", keys: ["approval", "seenRevision", "approve"] },
  "POST /v1/team/remove": { path: "/routines/team/remove", keys: ["member", "approval"] },
};

/// A session's routes: its own routines, its own team, and the answer to one of its own first-week questions.
const SESSION_ROUTES = new Set(["GET /v1/routines", "GET /v1/routines/runs", "POST /v1/routines", "POST /v1/routines/pause",
  "POST /v1/routines/resume", "POST /v1/routines/removal", "POST /v1/routines/removal/decision", "POST /v1/routines/remove",
  "POST /v1/team/pause", "POST /v1/team/resume", "POST /v1/questions/answer", "POST /v1/team/name", "POST /v1/team/face",
  "GET /v1/team/face", "POST /v1/routines/allowance", "POST /v1/routines/run",
  "POST /v1/routines/allowance/revoke", "POST /v1/routines/allowance/decline",
  "GET /v1/team/characters", "POST /v1/team/characters", "PATCH /v1/team/characters", "DELETE /v1/team/characters",
  "GET /v1/team/powers", "POST /v1/team/powers", "POST /v1/team/members/propose",
  ...Object.keys(MEMBER_ROUTES)]);

/// The owner's three removal steps and the exact fields each takes (item 238b, docs/connected-writes.md, 2). The shop and
/// the owner are the session's, so nothing else is read, and `{ routineId }` alone is refused.
const REMOVAL_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "POST /v1/routines/removal": ["routineId", "name"],
  "POST /v1/routines/removal/decision": ["approval", "seenRevision", "approve"],
  "POST /v1/routines/remove": ["routineId", "approval"],
};

/// Entry point from the Worker, after the ingress gates and the admin gate. Answers null for any other path.
export async function routinesRoute(request: Request, url: URL, env: RoutineEnv, ctx: ExecutionContext):
  Promise<Response | null> {
  const path = url.pathname;
  if (!isRoutinesPath(path)) return null;
  const route = `${request.method} ${path}`;
  if (path.startsWith("/v1/admin/")) return operatorRoute(route, request, url, env, ctx);
  if (!SESSION_ROUTES.has(route)) return json({ error: "not_found" }, 404);
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  const tenant = caller.shop;
  let body: Record<string, unknown> | null = null;
  if (request.method === "POST" || request.method === "PATCH") {
    // A face is a picture: its route takes a body of its own size, and no other route's grows.
    const read = await bodyOf(request, route === "POST /v1/team/face" ? MAX_FACE_BODY_BYTES + 1024 : MAX_BODY_BYTES);
    if (read instanceof Response) return read;
    // The shop is the session's: a body that names `tenant` is always refused rather than read as another shop.
    if ("tenant" in read) return json({ error: "invalid_request" }, 400);
    // Team writes accept an optional `expectedShop` assertion (item 327b): it never selects a shop (the session alone
    // decides `caller.shop`), and fails closed with 409 `shop_mismatch` if the caller's session is for another shop.
    if (path.startsWith("/v1/team/") && "expectedShop" in read) {
      if (!isValidTenant(read.expectedShop)) return json({ error: "invalid_request" }, 400);
      if (read.expectedShop !== tenant) return json({ error: "shop_mismatch" }, 409);
      const { expectedShop: _checked, ...withoutExpected } = read;
      body = withoutExpected;
    } else {
      body = read;
    }
    const fields = REMOVAL_FIELDS[route];
    if (fields && !removalBodyFits(route, body, fields)) return json({ error: "invalid_request" }, 400);
  }
  // Routines are a pilot shop's. A person's own sign-in is the owner of its own tenant, which is no shop: it has no team,
  // and a routine made for it would set a clock that fires for nothing, every time, for good. It is answered 404
  // `not_found`, as the owner's people and Google answer it, and nothing is read or written.
  const shop = await readShop(env, tenant);
  if (shop === undefined) return json({ error: "shop_unavailable" }, 503);
  if (shop === null) return json({ error: "not_found" }, 404);
  if (route === "GET /v1/team/face") return readFace(env, tenant, url.searchParams.get("member"));
  if (path === "/v1/team/characters") {
    return handleCharactersRoute(request, url, env, tenant, body, ownerActor(caller));
  }
  if (path === "/v1/team/powers") {
    return handleTeamPowersRoute(request, url, env, tenant, body, ownerActor(caller));
  }
  if (route === "POST /v1/team/members/propose") {
    return handleProposeMemberRoute(env, tenant, body);
  }
  if (route === "GET /v1/routines/runs") return listRoutineRuns(env, tenant, url.searchParams.get("routineId"));
  if (!body) return listRoutines(env, tenant, true);
  if (REMOVAL_FIELDS[route]) {
    return ownerRemoval(route, env, tenant, body, { owner: caller.accountId ?? OWNER_SESSION,
      ...(caller.accountId ? { ownerSessionHash: await sha256Hex(bearer(request)) } : {}),
      ...(route === "POST /v1/routines/removal" ? { shopName: maskSecrets(shop.name) } : {}), actor: ownerActor(caller) });
  }
  const memberRoute = MEMBER_ROUTES[route];
  if (memberRoute) {
    const allowed = [...memberRoute.keys, ...(memberRoute.optional ?? [])];
    const present = Object.keys(body);
    const shapeOk = memberRoute.keys.every((k) => Object.hasOwn(body, k)) && present.every((k) => allowed.includes(k));
    if (!shapeOk) return json({ error: "invalid_request" }, 400);
    if ("addId" in body && (typeof body.addId !== "string" || !ADD_ID.test(body.addId))) {
      return json({ error: "invalid_request" }, 400);
    }
    // The store checks the owner again in the transaction that settles or removes, as memory's and the links' removals do.
    const owner = memberRoute.path === "/routines/team/add" ? {}
      : memberRoute.sets ? { ...memberRoute.sets, nowMs: Date.now() }
      : { owner: caller.accountId ?? OWNER_SESSION,
        ...(caller.accountId ? { ownerSessionHash: await sha256Hex(bearer(request)) } : {}),
        ...(memberRoute.path === "/routines/team/removal" ? { shopName: maskSecrets(shop.name) } : {}) };
    const response = await routineWrite(env, tenant, memberRoute.path, { ...body, ...owner, actor: ownerActor(caller) });
    if (!response || ![200, 400, 403, 404, 409, 410].includes(response.status)) {
      await response?.body?.cancel();
      return json({ error: "routines_unavailable" }, 503);
    }
    const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!answer) return json({ error: "routines_unavailable" }, 503);
    // The removed member's asks end now (item 373): the removal named them in its outbox in the same write, and this
    // first step of the sweep withdraws them before the answer, so the app's next read shows them ended. A step cut off
    // changes nothing of the answer: the outbox keeps what it did not reach, the next approvals read sweeps it, and a
    // decision on one of them withdraws it first (member-asks.ts).
    if (response.ok && memberRoute.path === "/routines/team/remove") await endRemovedAsks(env, tenant);
    // A change of members answers the team as every team read shows it, preserving `alreadyAddedByThisRequest` on an
    // idempotent `addId` replay so the caller knows its own earlier try succeeded rather than another device winning.
    return json(
      response.ok && answer.team
        ? { team: teamView(answer.team as Team), ...(answer.alreadyAddedByThisRequest === true ? { alreadyAddedByThisRequest: true } : {}) }
        : answer,
      response.status,
    );
  }
  // The log names the owner's linked account when an owner session made the change, as the owner's decisions do
  // (docs/several-shops.md), and the shop's own session otherwise.
  const actor = ownerActor(caller);
  // The night-replies allowance is the owner's alone, from the owner's own session: it is answered here and never by
  // `change`, which the operator's routes share, so no operator route can turn it on for a shop.
  if (route === "POST /v1/routines/allowance" || route === "POST /v1/routines/allowance/revoke" ||
      route === "POST /v1/routines/allowance/decline") {
    return allowanceChange(route, env, tenant, body, actor);
  }
  // Run it again (item 237t) is the owner's alone, from the owner's own session, as the allowance is: exactly
  // `{ routineId, press, pressedAt }`, the press being the idempotency key of one owner's press and `pressedAt` the time it
  // was made, which the store binds to the id and expires it by (docs/decisions/crpress-press-expiry.md). The operator's
  // routes never reach it.
  if (route === "POST /v1/routines/run") {
    // A client from before presses carried a time is told to update rather than run under the old rules, whose evicted
    // press id could start a job twice.
    if (hasExactly(body, ["routineId", "press"])) return json({ error: "update_required" }, 400);
    if (!hasExactly(body, ["routineId", "press", "pressedAt"]) || typeof body.routineId !== "string" ||
        !ROUTINE_ID.test(body.routineId) || typeof body.press !== "string" || !PRESS_ID.test(body.press) ||
        typeof body.pressedAt !== "number" || !Number.isSafeInteger(body.pressedAt) || body.pressedAt <= 0) {
      return json({ error: "invalid_request" }, 400);
    }
    return runRoutineNow(env, tenant, { routineId: body.routineId, press: body.press, pressedAt: body.pressedAt }, actor);
  }
  return change(route, env, tenant, body, actor);
}

/// `POST /v1/routines/allowance` with exactly `{ routineId, scope: "order_status_reply" }`, and
/// `POST /v1/routines/allowance/revoke` with exactly `{ routineId }` (item 237j): the owner turns night order-status
/// replies without asking on or off for one reply routine. The body names the one scope there is, so what the owner's
/// press agreed to is written in the request itself, and anything more is refused rather than read. The rule is
/// approval-core's (`grantAllowance`, `revokeAllowance`), applied in the shop's object with its audit entry in the same
/// write. A helper never gets here (`owner_only` above), and the store refuses a helper's role again.
/// `POST /v1/routines/allowance/decline` with exactly `{ routineId }` (item 237p) is the owner's Not now on the offered
/// allowance: it grants and revokes nothing, and only rests the offer (`@manut/member-grants`' offer.ts).
async function allowanceChange(route: string, env: RoutineEnv, tenant: string, body: Record<string, unknown>,
  actor: AuditActor): Promise<Response> {
  // The allowance names who granted it as a decision would name its decider: the owner's linked account, or the shop's
  // own session.
  const grantedBy = actor.kind === "owner" && actor.id ? actor.id : "owner";
  const granting = route === "POST /v1/routines/allowance";
  // Not now on the offered allowance (item 237p) takes exactly `{ routineId }` and records only the decline.
  const declining = route === "POST /v1/routines/allowance/decline";
  // A grant may name the night window the owner confirmed (`from` and `to`, both or neither): the store grants only while the
  // routine still holds exactly that window, so hours changed from another screen are never covered unseen.
  const named = granting && "from" in body ? ["routineId", "scope", "from", "to"] : ["routineId", "scope"];
  const exact = granting ? hasExactly(body, named) && body.scope === "order_status_reply"
    && (named.length === 2 || (typeof body.from === "string" && typeof body.to === "string"))
    : hasExactly(body, ["routineId"]);
  if (!exact || typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId)) {
    return json({ error: "invalid_request" }, 400);
  }
  const nowMs = Date.now();
  const answer = granting
    ? await routineWrite(env, tenant, "/routines/allowance/grant", { routineId: body.routineId, role: "owner",
      grantedBy, nowMs, actor, ...(named.length === 4 ? { from: body.from, to: body.to } : {}) })
    : await routineWrite(env, tenant, declining ? "/routines/allowance/decline" : "/routines/allowance/revoke",
      { routineId: body.routineId, nowMs, actor });
  // The store's 403 is a helper's role, which this route never sends; it is passed on as the store said it.
  if (answer?.status === 403) {
    await answer.body?.cancel();
    return json({ error: "owner_only" }, 403);
  }
  return routineAnswer(answer, nowMs);
}

/// Whether a removal step's body is exactly its fields, each of the shape the shop's object takes: a routine's id, the
/// name as a routine keeps it (1 to 80 characters), an approval's id, a revision from 1 and a yes or a no.
function removalBodyFits(route: string, body: Record<string, unknown>, fields: readonly string[]): boolean {
  if (!hasExactly(body, fields)) return false;
  const bounded = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(value);
  if ("routineId" in body && (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId))) return false;
  if ("approval" in body && !bounded(body.approval)) return false;
  if ("name" in body && (typeof body.name !== "string" || [...body.name].length < 1 || [...body.name].length > 80)) return false;
  if (route === "POST /v1/routines/removal/decision" && (typeof body.approve !== "boolean" ||
      !Number.isSafeInteger(body.seenRevision) || Number(body.seenRevision) < 1)) return false;
  return true;
}

/// One of the owner's removal steps in the shop's object, which applies approval-core's transitions and commits the
/// consumption with the deletion (routine-store.ts, `removal`). A yes consumed there takes the routine's clock away after,
/// as the operator's removal does. The gate's refusals keep their codes for the desktop; anything else fails closed.
async function ownerRemoval(route: string, env: RoutineEnv, tenant: string, body: Record<string, unknown>,
  authority: Record<string, unknown>): Promise<Response> {
  const path = route.slice("/v1".length + "POST ".length);
  const response = await routineWrite(env, tenant, path, { ...body, ...authority });
  if (!response || ![200, 400, 403, 404, 409, 410].includes(response.status)) {
    await response?.body?.cancel();
    return json({ error: "routines_unavailable" }, 503);
  }
  const answer = await response.json().catch(() => null);
  if (answer === null) return json({ error: "routines_unavailable" }, 503);
  if (response.ok && route === "POST /v1/routines/remove") await removeClock(env, tenant, body.routineId as string);
  return json(answer, response.status);
}

async function bodyOf(request: Request, limit = MAX_BODY_BYTES): Promise<Record<string, unknown> | Response> {
  const parsed = await readJsonBody<unknown>(request, limit);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  return isRecord(parsed.value) ? parsed.value : json({ error: "invalid_request" }, 400);
}

/// The operator's routes. The admin gate already required both credentials and the exact method.
async function operatorRoute(route: string, request: Request, url: URL, env: RoutineEnv, ctx: ExecutionContext):
  Promise<Response> {
  if (route === "GET /v1/admin/templates") return json({ templates: templates().map(templateView) });
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "tenant_required" }, 400);
    if (route === "GET /v1/admin/routines") return listRoutines(env, tenant);
    if (route === "GET /v1/admin/questions") return listQuestions(env, tenant, { redactForOperator: true });
    return json({ error: "not_found" }, 404);
  }
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const body = await bodyOf(request);
  if (body instanceof Response) return body;
  if (!isValidTenant(body.tenant)) return json({ error: "tenant_required" }, 400);
  const tenant = body.tenant;
  // Every change names an existing pilot shop, as the console's other writes do.
  const shop = await readShop(env, tenant);
  if (shop === undefined) return json({ error: "shop_unavailable" }, 503);
  if (shop === null) return json({ error: "shop_not_found" }, 404);
  const actor: AuditActor = { kind: "operator", email: await operatorIdentity(ctx) };
  const { tenant: _tenant, ...rest } = body;
  if (route === "POST /v1/admin/questions/answer") return answerQuestion(env, tenant, rest, actor);
  return change(route.replace("/v1/admin/", "/v1/"), env, tenant, rest, actor);
}

/// A change to the shop's routines or team, the same from an operator and from the shop's session.
async function change(route: string, env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor):
  Promise<Response> {
  switch (route) {
    case "POST /v1/routines":
      return createRoutine(env, tenant, body, actor);
    case "POST /v1/routines/pause":
    case "POST /v1/routines/resume":
      return pauseOrResume(env, tenant, body, actor, route.endsWith("pause") ? "/routines/pause" : "/routines/resume");
    case "POST /v1/routines/remove":
      return removeRoutine(env, tenant, body, actor);
    case "POST /v1/team/pause":
    case "POST /v1/team/resume":
      return hasExactly(body, []) ? pauseTeam(env, tenant, route.endsWith("pause"), actor) : json({ error: "invalid_request" }, 400);
    case "POST /v1/team/name":
      return hasExactly(body, ["member", "name"]) ? renameMember(env, tenant, body, actor) : json({ error: "invalid_request" }, 400);
    case "POST /v1/team/face":
      return hasExactly(body, ["member", "face"]) ? changeFace(env, tenant, body, actor) : json({ error: "invalid_request" }, 400);
    case "POST /v1/questions/answer":
      // Exactly `{ questionId, text }`: the owner's route takes no more than it reads, as the owner's memory routes do, so
      // a client's claim never even looks as if it were read. Everything else is the operator's own relay, below.
      return hasExactly(body, ["questionId", "text"]) ? answerQuestion(env, tenant, body, actor)
        : json({ error: "invalid_request" }, 400);
  }
  return json({ error: "not_found" }, 404);
}

/// `GET /v1/routines/runs?routineId=`: the last `RECENT_RUNS_LIMIT` (10) runs of one routine, newest first, for its owner
/// (item 365; storage keeps up to 30). Refused 404 when the routine does not belong to this shop.
async function listRoutineRuns(env: RoutineEnv, tenant: string, routineId: string | null): Promise<Response> {
  const answer = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
  if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId)) return answer({ error: "invalid_request" }, 400);
  const state = await readRoutines(env, tenant);
  if (!state) return answer({ error: "routines_unavailable" }, 503);
  if (!state.routines.some((routine) => routine.id === routineId)) return answer({ error: "not_found" }, 404);
  const runs = state.recentRuns?.[routineId];
  return answer({ routineId, runs: Array.isArray(runs) ? runs.slice(0, RECENT_RUNS_LIMIT) : [] });
}

/// The shop's routines and team. For the shop's own session (`withQuestions`) the read also lists what Buddy has still to
/// ask the owner, so the app asks for nothing more each minute: the operator's read keeps the answer it always had, since
/// the console reads the questions with their answers from its own route (`GET /v1/admin/questions`).
async function listRoutines(env: RoutineEnv, tenant: string, withQuestions = false): Promise<Response> {
  const state = await readRoutines(env, tenant);
  if (!state) return json({ error: "routines_unavailable" }, 503);
  const view = routinesView(tenant, state, Date.now());
  return json(withQuestions ? { ...view, questions: unansweredQuestions(state) } : view);
}

/// The first-week questions the owner has not answered, in the order the template gave them: each one's id and its words,
/// and nothing of an answered one. What an answer became is the team's fact, which the owner reads in Customize › Memory
/// and which Forget can remove, so a question stays answered (and is never asked again) whether or not its fact is still
/// there.
function unansweredQuestions(state: RoutineState): { id: string; text: string }[] {
  return state.questions.filter((question) => question.factId === undefined).map(({ id, text }) => ({ id, text }));
}

const TEAM_MEMBERS = ["nam", "pim", "ton"] as const;
const isTeamMember = (value: unknown): value is (typeof TEAM_MEMBERS)[number] =>
  typeof value === "string" && (TEAM_MEMBERS as readonly string[]).includes(value);

/// What a write to a member's name or face answers: the store's own answer, or why it could not be reached. A name or a face
/// that was not kept says so, and a refusal the store made is passed on as it made it. Manut is no member of this team: the
/// app's words name him everywhere, so a request for him is an invalid one like any other member that does not exist.
async function teamWrite(env: RoutineEnv, tenant: string, path: string, body: Record<string, unknown>): Promise<Response> {
  const response = await routineWrite(env, tenant, path, { ...body, nowMs: Date.now() });
  if (!response) return json({ error: "routines_unavailable" }, 503);
  const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!answer) return json({ error: "routines_unavailable" }, 503);
  if (response.ok) return json(answer);
  const error = typeof answer.error === "string" ? answer.error : "";
  return [400, 413].includes(response.status) && /^[a-z_]{1,32}$/.test(error) ? json({ error }, response.status)
    : json({ error: "routines_unavailable" }, 503);
}

/// `POST /v1/team/name` with exactly `{ member, name }` (item 238h): one line of at most 64 characters, masked; `""` goes
/// back to the roster's name. Display only: no prompt, draft or message to a customer carries it.
async function renameMember(env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor):
  Promise<Response> {
  const name = cleanName(body.name);
  if (!isTeamMember(body.member) || name === null) return json({ error: "invalid_request" }, 400);
  return teamWrite(env, tenant, "/routines/name", { member: body.member, name, actor });
}

/// `POST /v1/team/face` with exactly `{ member, face }`: a PNG, JPEG or WebP data URL checked by its first bytes and its
/// size, or null to take the face away.
async function changeFace(env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor):
  Promise<Response> {
  if (!isTeamMember(body.member)) return json({ error: "invalid_request" }, 400);
  if (body.face !== null) {
    const checked = checkFace(body.face);
    if (!checked.ok) return json({ error: checked.error }, checked.error === "face_too_large" ? 413 : 400);
  }
  return teamWrite(env, tenant, "/routines/face", { member: body.member, face: body.face, actor });
}

async function handleCharactersRoute(
  request: Request,
  url: URL,
  env: RoutineEnv,
  tenant: string,
  body: Record<string, unknown> | null,
  actor: AuditActor,
): Promise<Response> {
  const answer = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store" } });
  if (request.method === "GET") {
    try {
      const response = await tenantCall(env, tenant, `/routines/team/characters?tenant=${enc(tenant)}`);
      if (![200, 503].includes(response.status)) {
        await response.body?.cancel();
        return answer({ error: "routines_unavailable" }, 503);
      }
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      return data ? answer(data, response.status) : answer({ error: "routines_unavailable" }, 503);
    } catch {
      return answer({ error: "routines_unavailable" }, 503);
    }
  }
  if (request.method === "DELETE") {
    if (url.searchParams.has("expectedShop")) {
      const expected = url.searchParams.get("expectedShop");
      if (!isValidTenant(expected)) return answer({ error: "invalid_request" }, 400);
      if (expected !== tenant) return answer({ error: "shop_mismatch" }, 409);
    }
    let id = url.searchParams.get("id");
    if (!id) {
      const read = await bodyOf(request, MAX_BODY_BYTES);
      if (read instanceof Response) return read;
      if ("tenant" in read) return answer({ error: "invalid_request" }, 400);
      if ("expectedShop" in read) {
        if (!isValidTenant(read.expectedShop)) return answer({ error: "invalid_request" }, 400);
        if (read.expectedShop !== tenant) return answer({ error: "shop_mismatch" }, 409);
      }
      id = typeof read.id === "string" ? read.id : null;
    }
    if (!id || !isCharacterId(id)) return answer({ error: "invalid_id" }, 400);
    const response = await routineWrite(env, tenant, "/routines/team/characters/delete", { id, actor });
    if (!response || ![200, 400, 404, 503].includes(response.status)) {
      await response?.body?.cancel();
      return answer({ error: "routines_unavailable" }, 503);
    }
    const data = await response.json().catch(() => null);
    return data ? answer(data, response.status) : answer({ error: "routines_unavailable" }, 503);
  }
  if (!body) return answer({ error: "invalid_request" }, 400);
  if ("expectedUpdatedAt" in body && (typeof body.expectedUpdatedAt !== "number" || !Number.isFinite(body.expectedUpdatedAt))) {
    return answer({ error: "invalid_request" }, 400);
  }
  const candidate = isRecord(body.character) ? body.character : body;
  const requireExisting = request.method === "PATCH";
  if (requireExisting && !isCharacterId(candidate.id)) {
    return answer({ error: "invalid_id" }, 400);
  }
  const response = await routineWrite(env, tenant, "/routines/team/characters/save", {
    character: candidate,
    requireExisting,
    ...("expectedUpdatedAt" in body ? { expectedUpdatedAt: body.expectedUpdatedAt } : {}),
    nowMs: Date.now(),
    actor,
  });
  if (!response || ![200, 400, 404, 409, 503].includes(response.status)) {
    await response?.body?.cancel();
    return answer({ error: "routines_unavailable" }, 503);
  }
  const data = await response.json().catch(() => null);
  return data ? answer(data, response.status) : answer({ error: "routines_unavailable" }, 503);
}

/// `GET /v1/team/powers?member=` and `POST /v1/team/powers` with exact `{ member, power, answer }` (items 386a/386b).
/// Owner-only (enforced by `routinesRoute`), tenant-scoped, and strictly fail-closed: only `"ask"` or `"never"` is
/// accepted for write powers, never `"allowed"`.
async function handleTeamPowersRoute(
  request: Request,
  url: URL,
  env: RoutineEnv,
  tenant: string,
  body: Record<string, unknown> | null,
  actor: AuditActor,
): Promise<Response> {
  const answer = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store" } });
  if (request.method === "GET") {
    const member = url.searchParams.get("member") ?? "";
    if (!isTeamMember(member) && !isCharacterId(member)) return answer({ error: "not_found" }, 404);
    try {
      const response = await tenantCall(
        env,
        tenant,
        `/routines/team/powers?tenant=${enc(tenant)}&member=${enc(member)}`,
      );
      if (![200, 404, 503].includes(response.status)) {
        await response.body?.cancel();
        return answer({ error: "powers_unavailable" }, 503);
      }
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      return data ? answer(data, response.status) : answer({ error: "powers_unavailable" }, 503);
    } catch {
      return answer({ error: "powers_unavailable" }, 503);
    }
  }
  if (!body || !hasExactly(body, ["member", "power", "answer"])) return answer({ error: "invalid_request" }, 400);
  if (
    typeof body.member !== "string" ||
    (!isTeamMember(body.member) && !isCharacterId(body.member)) ||
    typeof body.power !== "string" ||
    body.power.length === 0 ||
    body.power.length > 64
  ) {
    return answer({ error: "invalid_request" }, 400);
  }
  const choice = parseWriteChoice(body.answer);
  if (choice === null) return answer({ error: "not_offered" }, 400);
  const response = await routineWrite(env, tenant, "/routines/team/powers", {
    member: body.member,
    power: body.power,
    answer: choice,
    nowMs: Date.now(),
    actor,
  });
  if (!response || ![200, 400, 404, 503].includes(response.status)) {
    await response?.body?.cancel();
    return answer({ error: "powers_unavailable" }, 503);
  }
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return data ? answer(data, response.status) : answer({ error: "powers_unavailable" }, 503);
}

/// `POST /v1/team/members/propose` with exact `{ sentence }` (item 386b): owner-only preview that shapes a single sentence
/// into a structured member proposal grounded in real worker jobs with conservative `ask`/`never` powers. Never persists
/// anything; the owner reviews and confirms separately through `POST /v1/team/characters`.
async function handleProposeMemberRoute(
  env: RoutineEnv,
  tenant: string,
  body: Record<string, unknown> | null,
): Promise<Response> {
  const answer = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store" } });
  if (!body || !hasExactly(body, ["sentence"]) || typeof body.sentence !== "string") {
    return answer({ error: "invalid_request" }, 400);
  }
  const routines = await readRoutines(env, tenant);
  if (!routines) return answer({ error: "routines_unavailable" }, 503);
  if (routines.team.characters !== undefined && !Array.isArray(routines.team.characters)) {
    return answer({ error: "powers_unavailable" }, 503);
  }
  const existingNames = [
    ...Object.values(routines.team.names ?? {}).filter((n): n is string => typeof n === "string" && n.length > 0),
    ...(routines.team.characters ?? []).map((c) => c.name),
    "Nam",
    "Pim",
    "Ton",
    "Kit",
    "Manut",
  ];
  const proposed = proposeMemberFromSentence({ sentence: body.sentence, existingNames });
  if (!proposed.ok) return answer({ error: proposed.reason }, 400);
  const capabilities = proposed.proposal.jobKind ? capabilitiesForJobKind(proposed.proposal.jobKind) : [];
  return answer({ proposal: { ...proposed.proposal, capabilities } }, 200);
}

/// `GET /v1/team/face?member=` answers `{ rev, data }`, or 404 `not_found` for a member with no face. A member's picture is the
/// shop's private data, so every answer here is `no-store`: no browser, proxy or shared cache keeps it.
async function readFace(env: RoutineEnv, tenant: string, member: string | null): Promise<Response> {
  const answer = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
  if (!isTeamMember(member)) return answer({ error: "invalid_request" }, 400);
  try {
    const response = await tenantCall(env, tenant,
      `/routines/face?tenant=${enc(tenant)}&member=${member}`);
    if (response.status === 404) {
      await response.body?.cancel();
      return answer({ error: "not_found" }, 404);
    }
    if (!response.ok) {
      await response.body?.cancel();
      return answer({ error: "routines_unavailable" }, 503);
    }
    return answer(await response.json());
  } catch {
    return answer({ error: "routines_unavailable" }, 503);
  }
}

const NEW_ROUTINE_FIELDS = ["name", "action", "trigger", "timeZone", "asksFirst", "member", "draft", "createId"];

/// A routine, switched on by default, or paused as a draft (`draft: true`) with no clock written until the owner turns
/// it on. An active routine checks any supplied `createId` in the ledger first (so replays succeed during a clock outage
/// and write no orphan clock), then writes its clock before the store write (routine-setup.ts, the module note).
async function createRoutine(env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor):
  Promise<Response> {
  if (!Object.keys(body).every((key) => NEW_ROUTINE_FIELDS.includes(key))) return json({ error: "invalid_request" }, 400);
  if (Object.hasOwn(body, "draft") && body.draft !== true) return json({ error: "invalid_request" }, 400);
  if (Object.hasOwn(body, "createId") && (typeof body.createId !== "string" || !ADD_ID.test(body.createId))) {
    return json({ error: "invalid_request" }, 400);
  }
  const isDraft = body.draft === true;
  const createId = typeof body.createId === "string" ? body.createId : undefined;
  const nowMs = Date.now();
  const built = buildRoutine(body, {
    nowMs,
    paused: isDraft,
    ...(isDraft ? { pausedReason: "draft" as const } : {}),
    ...(createId !== undefined ? { createId } : {}),
  });
  if (!built.ok) return json({ error: built.error }, 400);
  if (!isDraft && createId !== undefined) {
    const fingerprint = await createFingerprintDigest(built.routine);
    let lookup: Response;
    try {
      lookup = await tenantCall(
        env,
        tenant,
        `/routines/create-id?tenant=${enc(tenant)}&createId=${enc(createId)}&fingerprint=${enc(fingerprint)}`,
      );
    } catch {
      return json({ error: "routines_unavailable" }, 503);
    }
    if (lookup.status === 409) {
      await lookup.body?.cancel();
      return json({ error: "create_id_reused" }, 409);
    }
    if (!lookup.ok) {
      await lookup.body?.cancel();
      return json({ error: "routines_unavailable" }, 503);
    }
    const existing = (await lookup.json().catch(() => null)) as
      | { found: false }
      | { routine: StoredRoutine; team: Team; lastRun: RoutineRun | null; recentRuns?: RoutineRun[] }
      | null;
    if (!existing) return json({ error: "routines_unavailable" }, 503);
    if ("routine" in existing) {
      return json({ routine: routineView(existing.routine, existing.team, existing.lastRun, nowMs, existing.recentRuns) });
    }
  }
  if (!isDraft && !(await ensureClocks(env, tenant, [built.routine]))) return json({ error: "clock_unavailable" }, 503);
  const response = await routineWrite(env, tenant, "/routines/create", {
    routine: built.routine,
    actor,
    ...(createId !== undefined ? { createId } : {}),
  });
  if (!response) return json({ error: "routines_unavailable" }, 503);
  const parsed = (await response.json().catch(() => null)) as
    | { routine: StoredRoutine; team: Team; lastRun: RoutineRun | null; recentRuns?: RoutineRun[]; error?: undefined }
    | { error: string }
    | null;
  if (!parsed) return json({ error: "routines_unavailable" }, 503);
  if ("error" in parsed && parsed.error !== undefined) {
    if ([400, 404, 409].includes(response.status)) {
      // Confirmed refusal: this freshly generated candidate id was never persisted, so drop its unused clock.
      if (!isDraft) await removeClock(env, tenant, built.routine.id);
      return json({ error: parsed.error }, response.status);
    }
    return json({ error: "routines_unavailable" }, 503);
  }
  const { routine, team, lastRun, recentRuns } = parsed as {
    routine: StoredRoutine; team: Team; lastRun: RoutineRun | null; recentRuns?: RoutineRun[];
  };
  // Concurrent create won the createId race and this call became a replay: drop the unused candidate clock while keeping
  // the winning routine's clock intact.
  if (!isDraft && routine.id !== built.routine.id) {
    await removeClock(env, tenant, built.routine.id);
  }
  return json({ routine: routineView(routine, team, lastRun, nowMs, recentRuns) });
}

/// Removes this draft-resume attempt's token from the clock's `draftTokens` reference set ONLY when a fresh store read
/// confirms the routine is still paused as a draft. `ScheduleObject` deletes the clock only if `draftTokens` becomes
/// empty (and never touches a permanent clock), so a concurrent resume attempt's clock is preserved across any ordering.
async function cleanupDraftClockIfStillDraft(
  env: RoutineEnv,
  tenant: string,
  routineId: string,
  ifOwnerToken: string,
): Promise<void> {
  const latest = await readRoutines(env, tenant);
  const current = latest?.routines.find((routine) => routine.id === routineId);
  if (current && current.paused && current.pausedReason === "draft") {
    await removeClock(env, tenant, routineId, { ifOwnerToken });
  }
}

async function pauseOrResume(env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor,
  path: "/routines/pause" | "/routines/resume"): Promise<Response> {
  if (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId)) return json({ error: "invalid_request" }, 400);
  if (path === "/routines/pause") {
    return routineAnswer(await routineWrite(env, tenant, path, { routineId: body.routineId, actor }), Date.now());
  }
  // Write the clock before flipping the routine to active (matching create): a failing schedule object returns 503
  // `clock_unavailable` with the routine still paused, never 200 `{ paused: false }` without a confirmed clock write.
  const state = await readRoutines(env, tenant);
  if (!state) return json({ error: "routines_unavailable" }, 503);
  const target = state.routines.find((routine) => routine.id === body.routineId);
  if (!target) return json({ error: "not_found" }, 404);
  if (state.team.members !== null && !state.team.members.includes(target.member)) {
    return json({ error: "member_off" }, 409);
  }
  const wasDraft = target.paused && target.pausedReason === "draft";
  const expectedPauseRev = target.pauseRev ?? 0;
  const attemptToken = wasDraft ? crypto.randomUUID() : undefined;
  if (!(await ensureClocks(env, tenant, [target], attemptToken ? { ownerToken: attemptToken } : undefined))) {
    // `ensureClocks` returning false does not prove ScheduleObject persisted nothing before failing to rearm/ack.
    // Conditionally clean up only if still a paused draft AND the clock still carries this attempt's `ownerToken`.
    if (attemptToken) await cleanupDraftClockIfStillDraft(env, tenant, target.id, attemptToken);
    return json({ error: "clock_unavailable" }, 503);
  }
  const answer = await routineWrite(env, tenant, path, { routineId: body.routineId, actor, expectedPauseRev });
  // Never delete a clock when `answer` is null (reply lost after the store may have committed). On a confirmed store
  // error/refusal, delete conditionally by `ifOwnerToken` only after a fresh read confirms the routine is still a draft.
  if (answer !== null && !answer.ok && attemptToken) {
    await cleanupDraftClockIfStillDraft(env, tenant, target.id, attemptToken);
  }
  return routineAnswer(answer, Date.now());
}

/// A routine change's answer as the route gives it: the routine's view, or the store's refusal.
async function routineAnswer(response: Response | null, nowMs: number): Promise<Response> {
  if (!response) return json({ error: "routines_unavailable" }, 503);
  const body = (await response.json().catch(() => null)) as
    | { routine: StoredRoutine; team: Team; lastRun: RoutineRun | null; recentRuns?: RoutineRun[]; error?: undefined }
    | { error: string }
    | null;
  if (!body) return json({ error: "routines_unavailable" }, 503);
  if ("error" in body && body.error !== undefined) {
    return [400, 404, 409].includes(response.status) ? json({ error: body.error }, response.status)
      : json({ error: "routines_unavailable" }, 503);
  }
  const { routine, team, lastRun, recentRuns } = body as {
    routine: StoredRoutine; team: Team; lastRun: RoutineRun | null; recentRuns?: RoutineRun[];
  };
  return json({ routine: routineView(routine, team, lastRun, nowMs, recentRuns) });
}

/// The operator's removal (a session's goes through `ownerRemoval`): the routine and its runs go, then its clock
/// (routine-setup.ts, the module note).
async function removeRoutine(env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor):
  Promise<Response> {
  if (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId)) return json({ error: "invalid_request" }, 400);
  const routineId = body.routineId;
  const response = await routineWrite(env, tenant, "/routines/remove", { routineId, actor });
  if (!response) return json({ error: "routines_unavailable" }, 503);
  await response.body?.cancel();
  if (response.status === 404) return json({ error: "not_found" }, 404);
  if (!response.ok) return json({ error: "routines_unavailable" }, 503);
  await removeClock(env, tenant, routineId);
  return json({ removed: routineId });
}

/// Pause everyone, or resume: every routine's run is skipped and says so while the team is paused.
async function pauseTeam(env: RoutineEnv, tenant: string, paused: boolean, actor: AuditActor): Promise<Response> {
  const response = await routineWrite(env, tenant, "/routines/team", { paused, nowMs: Date.now(), actor });
  if (!response?.ok) {
    await response?.body?.cancel();
    return json({ error: "routines_unavailable" }, 503);
  }
  const { team } = await response.json<{ team: Team }>();
  return json({ team: teamView(team) });
}

// ---------------------------------------------------------------------------
// Shop templates and their first-week questions (the operator's; the owner's session answers a question too)
// ---------------------------------------------------------------------------

/// A template as the console's new-shop form offers it: its own words, from `@manut/shop-templates`.
function templateView(template: ShopTemplate) {
  return {
    id: template.id,
    name: template.name,
    fits: template.fits,
    team: [...template.team],
    routines: template.routines.map((routine) => ({ when: routine.trigger, does: routine.does,
      asksFirst: routine.asksFirst })),
    questions: [...template.questions],
  };
}

type QuestionView = {
  id: string;
  text: string;
  /// The answer as the team now knows it: the owner's fact, its words read from what the team knows. `text` is null
  /// once the owner had the team forget it. `notUsed` is there only when the team keeps that fact but does not use it,
  /// because its words, kept before item 364, look like they hold a password or a PIN, a card number or a full ID number
  /// (item 378, as on the memory routes' facts): the kind, never the words, so the console can say the answer is kept and
  /// not used rather than show it as what the team knows.
  answer: { factId: string; text: string | null; answeredAt: string; notUsed?: NotUsedReason } | null;
};

function questionView(question: Question, facts: readonly Fact[], options: { redactForOperator?: boolean } = {}): QuestionView {
  if (question.factId === undefined) return { id: question.id, text: question.text, answer: null };
  const fact = facts.find((candidate) => candidate.id === question.factId);
  // Worked out from the words each time, as memory.ts's `shown` does, so it never disagrees with what workers are handed
  // (`usable`). Words that are not text are left as they came and say nothing.
  const reason = typeof fact?.text === "string" ? notUsedReason({ text: fact.text }) : null;
  // Operator reads empty the words of any private-looking `notUsed` answer or customer-sourced fact so sensitive
  // strings never travel on the wire.
  const redacted = options.redactForOperator && (reason !== null || fact?.source.kind === "customer");
  const text = redacted ? "" : (fact?.text ?? null);
  return {
    id: question.id,
    text: question.text,
    answer: { factId: question.factId, text, answeredAt: question.answeredAt ?? "",
      ...(reason ? { notUsed: reason } : {}) },
  };
}

async function readFacts(env: RoutineEnv, tenant: string): Promise<Fact[] | null> {
  try {
    const response = await tenantCall(env, tenant, `/memory?tenant=${enc(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const { facts } = await response.json<{ facts?: Fact[] }>();
    return Array.isArray(facts) ? facts : null;
  } catch {
    return null;
  }
}

/// `GET /v1/admin/questions?tenant=`: the template the shop was made from, and what Buddy asks its owner in the first
/// week, each with its answer as the team now knows it. Operator reads pass `{ redactForOperator: true }` so any
/// `notUsed` or customer-sourced answer text is emptied on the wire.
async function listQuestions(env: RoutineEnv, tenant: string, options: { redactForOperator?: boolean } = {}): Promise<Response> {
  const [shop, state, facts] = await Promise.all([readShop(env, tenant), readRoutines(env, tenant), readFacts(env, tenant)]);
  if (shop === undefined || !state || !facts) return json({ error: "questions_unavailable" }, 503);
  return json({ tenant, template: shop?.template ?? null,
    questions: state.questions.map((question) => questionView(question, facts, options)) });
}

/// `POST /v1/admin/questions/answer` with `{ tenant, questionId, text }`, and the owner's own `POST /v1/questions/answer`
/// with `{ questionId, text }` (the shop is the session's): the owner's answer, relayed by the operator or given by the
/// owner, becomes the owner's own fact through memory's `remember`. The text should stand on its own ("Free delivery on
/// orders over ฿1,000"), as any fact the team is told to remember. Once only: a later change is a correction on the fact.
/// The log names who answered (`actor`): the operator's Access identity, or the owner's linked account by its id.
async function answerQuestion(env: RoutineEnv, tenant: string, body: Record<string, unknown>, actor: AuditActor):
  Promise<Response> {
  if (!Object.keys(body).every((key) => key === "questionId" || key === "text") || typeof body.questionId !== "string") {
    return json({ error: "invalid_request" }, 400);
  }
  const response = await routineWrite(env, tenant, "/routines/answer", { questionId: body.questionId, text: body.text,
    nowMs: Date.now(), actor });
  if (!response) return json({ error: "questions_unavailable" }, 503);
  const answer = (await response.json().catch(() => null)) as { question: Question; fact: Fact } | { error: string } | null;
  if (!answer) return json({ error: "questions_unavailable" }, 503);
  if ("error" in answer) {
    return [400, 403, 404, 409].includes(response.status) ? json({ error: answer.error }, response.status)
      : json({ error: "questions_unavailable" }, 503);
  }
  const isOperator = actor.kind === "operator";
  return json({
    question: questionView(answer.question, [answer.fact], { redactForOperator: isOperator }),
    fact: isOperator ? redactForOperator(answer.fact) : answer.fact,
  });
}

// ---------------------------------------------------------------------------
// Running a routine
// ---------------------------------------------------------------------------

/// The switches a run reads: the same rule as index.ts's `featureFlags`, a dynamic record over the environment's
/// default, for those this needs. The clocks run inside the schedule object, and a job asked for in the chat inside its own
/// (job-run-object.ts), where index.ts is not.
/// `ownerLine` is read only for a night reply the allowance leaves for the owner, whose card goes to the owner on LINE as
/// any proposed reply's does; left out, no card is sent. The chat's two are read only for a job asked for there.
type RunFlags = { officeCloud: boolean; officeRoutines: boolean; officeExternalWrites: boolean; ownerLine?: boolean;
  buddyChat?: boolean; chatJobs?: boolean };

export async function runFlags(env: RoutineEnv): Promise<Required<RunFlags>> {
  const defaults: Required<RunFlags> = {
    officeCloud: env.OFFICE_CLOUD === "1",
    officeRoutines: env.OFFICE_ROUTINES === "1",
    officeExternalWrites: env.OFFICE_EXTERNAL_WRITES === "1",
    ownerLine: env.OWNER_LINE === "1",
    buddyChat: env.BUDDY_CHAT === "1",
    chatJobs: env.CHAT_JOBS === "1",
  };
  try {
    const response = await authCall(env, "/flags");
    if (!response.ok) {
      await response.body?.cancel();
      return defaults;
    }
    const dynamic = await response.json<Partial<Record<keyof RunFlags, unknown>>>();
    const pick = (key: keyof RunFlags) => (typeof dynamic[key] === "boolean" ? dynamic[key] : defaults[key]);
    return { officeCloud: pick("officeCloud"), officeRoutines: pick("officeRoutines"),
      officeExternalWrites: pick("officeExternalWrites"), ownerLine: pick("ownerLine"), buddyChat: pick("buddyChat"),
      chatJobs: pick("chatJobs") };
  } catch {
    return defaults;
  }
}

/// One run a clock is due to make: the routine, and the instant it was meant for (never when the alarm came).
export type RoutineOccurrence = { tenant: string; routineId: string; instant: number; late: boolean };

/// How the run went: the run's own status (a duplicate answers the run already recorded), `gone` when the routine no
/// longer exists so the clock can drop it, or `unavailable` when the shop's object could not be reached, which claims
/// nothing and leaves the clock to try again.
export type OccurrenceOutcome =
  | { status: RoutineRun["status"]; reason?: string; taskId?: string }
  | { status: "gone" }
  | { status: "unavailable" };

export type RunOptions = {
  /// The model provider the gateway calls, for tests; production takes it from the environment.
  provider?: ModelProvider;
  /// The switches, for tests; production reads them as index.ts does.
  flags?: () => Promise<RunFlags>;
};

/// Runs one occurrence of a routine. See the module note for the steps.
export async function runRoutineOccurrence(env: RoutineEnv, occurrence: RoutineOccurrence, options: RunOptions = {}):
  Promise<OccurrenceOutcome> {
  const { tenant, routineId, instant, late } = occurrence;
  const flags = options.flags ?? (() => runFlags(env));
  const gate = late ? null : await gateOf(env, tenant, flags);
  const claimed = await claim(env, tenant, { routineId, instant, late, gate, nowMs: Date.now() });
  if (!claimed || "refused" in claimed) return { status: "unavailable" };
  if (claimed.outcome === "gone") return { status: "gone" };
  if (claimed.outcome !== "claimed") return outcomeOf(claimed.run);
  return runClaimed(env, tenant, claimed, instant, { kind: "system" }, flags, options, true);
}

/// The owner's Run it again (item 237t): the routine's run now, started by the owner's press. It is a run like a clock's,
/// claimed by the same transaction, with three differences: the press is its idempotency key (the same press twice is one
/// run), a run that would not start (paused, the team paused, a switch off) is refused with its reason and nothing written,
/// and it never uses a standing allowance, so every reply, send, post, payment or delete it drafts waits for the owner's
/// answer through approval-core as any job's does. Answers the run as it ended, or why it did not start.
export async function runRoutineNow(env: RoutineEnv, tenant: string,
  input: { routineId: string; press: string; pressedAt: number }, startedBy: AuditActor, options: RunOptions = {}):
  Promise<Response> {
  const flags = options.flags ?? (() => runFlags(env));
  const gate = await gateOf(env, tenant, flags);
  const instant = Date.now();
  const claimed = await claim(env, tenant, { routineId: input.routineId, instant, late: false, gate, nowMs: instant,
    press: input.press, pressedAt: input.pressedAt });
  if (!claimed) return json({ error: "routines_unavailable" }, 503);
  if ("refused" in claimed) return json({ error: claimed.refused }, claimed.status);
  if (claimed.outcome === "gone") return json({ error: "not_found" }, 404);
  if (claimed.outcome !== "claimed") return json({ run: claimed.run });
  const ended = await runClaimed(env, tenant, claimed, Date.parse(claimed.run.instant), startedBy, flags, options, false);
  const run: RoutineRun = { ...claimed.run, ...("reason" in ended && ended.reason ? { reason: ended.reason } : {}),
    ...("taskId" in ended && ended.taskId ? { taskId: ended.taskId } : {}),
    status: "status" in ended && ended.status !== "gone" && ended.status !== "unavailable" ? ended.status : "running" };
  return json({ run });
}

/// A claimed run, from its job to how it ended. `allowance` is whether a night reply may go under the owner's standing
/// allowance: a clock's run may, the owner's Run it again never does.
async function runClaimed(env: RoutineEnv, tenant: string, claimed: Extract<ClaimAnswer, { outcome: "claimed" }>,
  instant: number, startedBy: AuditActor, flags: () => Promise<RunFlags>, options: RunOptions, allowance: boolean):
  Promise<OccurrenceOutcome> {
  const { routine, since } = claimed;
  const routineId = routine.id;
  const end = (ended: { status: "done" | "failed" | "skipped"; reason?: string; taskId?: string }) =>
    finish(env, tenant, routineId, instant, ended);
  // The run is claimed now, so it never runs again: whatever happens from here is written down as how it ended, a
  // throw included, rather than leaving it running for ever.
  try {
    const job = await jobFor(env, tenant, routine, since);
    if ("skip" in job) {
      // Quiet night note (item 374): a clock run of a night-reply routine with an active allowance inside its night window
      // records 0 answered when nobody wrote, merging onto the night's single feed line so any later reply upgrades it.
      if (allowance && job.skip === "nothing_to_answer" && routine.action === "reply") {
        const active = activeAllowance(routine);
        const now = Date.now();
        if (active && inNightWindow(active.window, now)) {
          const current = await flags();
          if (current.officeCloud && current.officeExternalWrites) {
            await postNightNote(env, tenant, routine.id, now, { count: 0 });
          }
        }
      }
      return end({ status: "skipped", reason: job.skip });
    }
    if ("fail" in job) return end({ status: "failed", reason: job.fail });
    const run = await runWorker(env, { tenant, member: routine.member, job: job.job, startedBy, quiet: true }, {
      flags: async () => {
        const current = await flags();
        return { officeCloud: current.officeCloud, officeExternalWrites: current.officeExternalWrites };
      },
      ...(options.provider ? { provider: options.provider } : {}),
    });
    if (!run.ok) return end({ status: "failed", reason: codeOf(run.error) });
    // A night reply under the owner's standing allowance (item 237j): only once Nam has drafted it, and only on a routine
    // whose allowance holds. Whatever happens there, the run did its part, so it ends as it would have.
    if (allowance && run.outcome === "done" && job.job.kind === "reply" && activeAllowance(routine)) {
      await replyUnderAllowance(env, tenant, routine.id, job.job.messageId, run.draft, flags).catch(() => undefined);
    }
    // A run that asked the owner did its part, as one that drafted did. No routine asks yet: an append of Ton's books is
    // started by the owner or an operator, and a monthly schedule for it is a later step.
    // A run Pause everyone, a single-member pause, or a member removal stopped part way is skipped and says so.
    return end(run.outcome === "done" || run.outcome === "asked" ? { status: "done", taskId: run.taskId }
      : run.outcome === "cancelled" ? { status: "skipped", taskId: run.taskId, reason: run.reason }
        : { status: "failed", taskId: run.taskId, reason: codeOf(run.reason) });
  } catch {
    return end({ status: "failed", reason: "job_error" });
  }
}

/// Why the switches or consent refuse a run now, as a code, or null when they allow it. The job flow's own gate reads
/// `officeCloud` and consent, as it does again before the worker's every step.
async function gateOf(env: RoutineEnv, tenant: string, flags: () => Promise<RunFlags>): Promise<string | null> {
  const current = await flags();
  if (!current.officeRoutines) return "routines_off";
  const refused = await workGate(env, tenant, async () => current, false);
  if (!refused) return null;
  return refused.error === "consent_required" ? "consent_required" : "cloud_off";
}

/// The store's answer to a claim: the claim, a refusal of the owner's press (`running`, a hold's reason, `not_found`), or
/// null when the shop's object could not be reached or answered something else.
async function claim(env: RoutineEnv, tenant: string, body: Record<string, unknown>):
  Promise<ClaimAnswer | { refused: string; status: 404 | 409 } | null> {
  const response = await routineWrite(env, tenant, "/routines/claim", body);
  if (response && (response.status === 404 || response.status === 409)) {
    const refusal = (await response.json().catch(() => null)) as { error?: unknown } | null;
    return typeof refusal?.error === "string" && CODE.test(refusal.error)
      ? { refused: refusal.error, status: response.status } : null;
  }
  if (!response?.ok) {
    await response?.body?.cancel();
    return null;
  }
  return (await response.json().catch(() => null)) as ClaimAnswer | null;
}

/// How many times the finish write is tried. The store's finish answers a run that already ended as it is, so trying again
/// after a lost answer changes nothing and never runs the job again: the job is done, only its record is being written.
const FINISH_ATTEMPTS = 3;

/// Writes how a claimed run ended, trying again a bounded number of times. If no attempt is confirmed, the run stays
/// `running` in the shop's records (its outcome there is unknown, and after RUN_HOLDS_PRESS_MS it stops holding the owner's
/// next press), and the answer still says how it ended, so the clock records it.
async function finish(env: RoutineEnv, tenant: string, routineId: string, instant: number,
  ended: { status: "done" | "failed" | "skipped"; reason?: string; taskId?: string }): Promise<OccurrenceOutcome> {
  for (let attempt = 0; attempt < FINISH_ATTEMPTS; attempt += 1) {
    const response = await routineWrite(env, tenant, "/routines/finish", { routineId, instant, ...ended, nowMs: Date.now() });
    // A refusal (the run is gone, the body was refused) will not change by asking again.
    if (response && response.status >= 400 && response.status < 500) {
      await response.body?.cancel();
      break;
    }
    const answer = response?.ok ? ((await response.json().catch(() => null)) as { run: RoutineRun } | null) : null;
    if (!answer) await response?.body?.cancel();
    if (answer) return outcomeOf(answer.run);
  }
  return ended;
}

function outcomeOf(run: RoutineRun): OccurrenceOutcome {
  return { status: run.status, ...(run.reason ? { reason: run.reason } : {}), ...(run.taskId ? { taskId: run.taskId } : {}) };
}

function codeOf(reason: string): string {
  return CODE.test(reason) ? reason : "failed";
}

/// The job a run starts for the routine's member: Ton's summary, Pim's post about the routine's name, or Nam's reply to
/// the newest customer message that has no reply and came in since the routine last ran. With no such message, the run
/// has nothing to do and says so.
async function jobFor(env: RoutineEnv, tenant: string, routine: StoredRoutine, since: string | null):
  Promise<{ job: WorkerJob } | { skip: string } | { fail: string }> {
  switch (routine.member) {
    case "ton":
      return { job: { kind: "daily_summary" } };
    case "pim":
      return { job: { kind: "post", topic: routine.name } };
    case "nam": {
      const message = await waitingMessage(env, tenant, since);
      if (message === undefined) return { fail: "messages_unavailable" };
      if (message === null) return { skip: "nothing_to_answer" };
      return { job: { kind: "reply", messageId: message.id } };
    }
  }
}

/// The newest customer message with no reply proposed, received after `since`; null when there is none, undefined when
/// the shop's messages cannot be read. Customers' messages age out after seven days, so older ones are never answered.
async function waitingMessage(env: RoutineEnv, tenant: string, since: string | null):
  Promise<InboundMessage | null | undefined> {
  try {
    const response = await tenantCall(env, tenant, `/pilot/messages?tenant=${enc(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const { messages } = await response.json<{ messages?: InboundMessage[] }>();
    const after = since === null ? -Infinity : Date.parse(since);
    return (messages ?? []).find((message) => message.replyActionId === undefined &&
      Date.parse(message.receivedAt) > after) ?? null;
  } catch {
    return undefined;
  }
}

/// The pilot shop's record, null when the tenant is not one, undefined when it cannot be read.
async function readShop(env: RoutineEnv, tenant: string): Promise<PilotShopRecord | null | undefined> {
  try {
    const response = await tenantCall(env, tenant, `/pilot/shop?tenant=${enc(tenant)}`);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    return (await response.json<{ shop: PilotShopRecord }>()).shop;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Night replies under the owner's standing allowance (item 237j)
// ---------------------------------------------------------------------------

/// How a night reply under the allowance went, for the run's tests and nothing else: nothing was opened (`kept`, with
/// why), the ordinary request was opened and waits for the owner (`asks`, with approval-core's reason), or the allowance
/// settled it and the send began (`sent`, with whether LINE confirmed it).
type AllowedReply =
  | { result: "kept"; why: string }
  | { result: "asks"; actionId: string; why: string }
  | { result: "sent"; actionId: string; confirmed: boolean };

/// The reply Nam just drafted on a routine whose allowance holds, in the one order the allowance allows:
///
/// 1. Only a reply that could be sent at all: past practice mode (the draft says `ask`), with both switches on. A
///    practice draft is never sent by anyone.
/// 2. The runner's claim (night-replies.ts), from the customer's message and the shop's recorded orders. With none, nothing
///    is opened: the draft waits for the owner, as every night reply did before.
/// 3. The ordinary reply, opened through the pilot's reply flow (`proposeRoutineReply`) with its approval-core request and
///    the owner's link, exactly as an operator's proposal would open it.
/// 4. Only then, approval-core's `settleByAllowance` (task-object.ts, `/requests/:id/allowance`). The runner sends only
///    the id of the allowance it saw; the task object reads the routine's current allowance from the routine's own record
///    inside the settle and settles nothing unless that same allowance still holds, so a Turn off that lands at any point
///    before then, even after the runner's own read here, stops this reply. A reply it does not cover stays open for the
///    owner, who gets its card on LINE as for any proposed reply, unless a removal of its member names it (owner-line.ts
///    `pushCard`).
/// 5. A reply it settled is sent through the broker's begin gate and finish, as an approved link's is, and the log says the
///    allowance approved it (`reply.allowed`: the decision, not LINE's delivery, which `confirmed` reports), naming the reply's action, whose record keeps its exact text.
/// Reasons a settle attempt did not settle where the reply should not be counted as waiting under the night allowance
/// (revoked or replaced allowance, outside the night window, or a request no longer pending).
const NOT_NIGHT_WAITING = new Set(["revoked", "changed", "outside_window", "withdrawn", "already_decided", "expired", "not_found"]);

/// Records one morning-note update on Manut's feed for `routineId`, merged per night and Bangkok day (`nightReplyKey`).
/// Only counts and the routine id are written, never customer messages, orders or reply words.
async function postNightNote(
  env: RoutineEnv,
  tenant: string,
  routineId: string,
  at: number,
  counts: { count: number; waiting?: number; failed?: number },
): Promise<void> {
  await postUpdate(env, tenant, {
    kind: "night.replied",
    member: "nam",
    at,
    opens: { routine: routineId },
    params: {
      routineId,
      count: counts.count,
      ...(counts.waiting ? { waiting: counts.waiting } : {}),
      ...(counts.failed ? { failed: counts.failed } : {}),
    },
    merge: nightReplyKey(routineId, at),
  });
}

async function replyUnderAllowance(env: RoutineEnv, tenant: string, routineId: string, messageId: string,
  draft: DraftJSON, flags: () => Promise<RunFlags>): Promise<AllowedReply> {
  if (draft.send?.answer !== "ask") return { result: "kept", why: "practice" };
  const current = await flags();
  if (!current.officeCloud || !current.officeExternalWrites) return { result: "kept", why: "switch_off" };
  const [message, payments, shop] = await Promise.all([readMessage(env, tenant, messageId), readPayments(env, tenant),
    readPilotShop(env, tenant)]);
  if (!message || !payments || !shop) return { result: "kept", why: "unavailable" };
  const claim = orderStatusClaim(message.text, payments.map((payment) => payment.orderRef), routineId);
  if (!claim) {
    // A question outside the order-status scope (such as a refund or mixed request) stays as a draft waiting for the owner.
    const state = await readRoutines(env, tenant);
    const routine = state?.routines.find((candidate) => candidate.id === routineId);
    const allowance = routine ? activeAllowance(routine) : null;
    const waitingAt = Date.now();
    if (allowance && inNightWindow(allowance.window, waitingAt)) {
      await postNightNote(env, tenant, routineId, waitingAt, { count: 0, waiting: 1 });
    }
    return { result: "kept", why: "not_order_status" };
  }
  const proposed = await proposeRoutineReply(env, shop, messageId, draft.text, claim, async () => current);
  if (!proposed.ok) return { result: "kept", why: codeOf(proposed.error) };
  const { taskId, actionId } = proposed;
  const asks = async (why: string, allowance: StandingAllowance | null): Promise<AllowedReply> => {
    await ownerCardOnProposal(env, async () => ({ ownerLine: current.ownerLine === true }), tenant, actionId);
    const waitingAt = Date.now();
    if (!NOT_NIGHT_WAITING.has(why) && allowance && inNightWindow(allowance.window, waitingAt)) {
      await postNightNote(env, tenant, routineId, waitingAt, { count: 0, waiting: 1 });
    }
    return { result: "asks", actionId, why };
  };
  // Read again now: the owner may have turned it off while Nam was drafting, and then no settle is asked at all. This read
  // only saves a call: the task object reads the allowance again inside the settle, which is the read that decides.
  const state = await readRoutines(env, tenant);
  const routine = state?.routines.find((candidate) => candidate.id === routineId);
  const allowance = routine ? activeAllowance(routine) : null;
  if (!allowance || !state) return asks("revoked", null);
  // Fail closed on per-shop member powers before settling a standing night-reply allowance (item 386b):
  // if the owner switched Nam's `reply_customers` to `"never"` (or stored powers are corrupted), never auto-send.
  const powerState = resolveMemberPowerState(state.team, "nam");
  if (!powerState.ok) return asks("powers_unavailable", allowance);
  if (powerState.choices.never.includes("reply_customers")) return asks("never", allowance);
  const answer = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request(
    `https://task/requests/${enc(actionId)}/allowance`, { method: "POST",
      headers: { "content-type": "application/json", "x-tenant": tenant, "x-routines": "1" },
      body: JSON.stringify({ allowanceId: allowance.id }) }));
  const settled = (await answer.json().catch(() => null)) as
    | { settled: true; action: ActionProposalJSON }
    | { settled: false; reason?: string; refused?: string }
    | null;
  if (!answer.ok || !settled) return asks("unavailable", allowance);
  if (!settled.settled) return asks(codeOf(settled.reason ?? settled.refused ?? "not_covered"), allowance);
  const confirmed = await sendAllowedReply(env, tenant, taskId, settled.action);
  // The moment the send was confirmed, taken before the audit write: that write can end after Bangkok's noon, and the reply
  // belongs to the night it was confirmed in (CodeRabbit on #525).
  const confirmedAt = Date.now();
  await appendAudit(env, tenant, { actor: { kind: "system" }, action: "reply.allowed",
    subject: { routineId, taskId, actionId, messageId, allowanceId: allowance.id }, outcome: "approved" });
  // Manut's feed counts the night's replies the owner's allowance sent, one line a night and day for each routine (update-store.ts,
  // `merge`): how many, and the routine by its id. Never the customer, the order or the words, which stay in the reply's
  // own record. It never throws, so the reply above stands whatever happens to the post. Only a confirmed send increments
  // `count` ("answered"); an unconfirmed or failed send increments `failed` so the morning note surfaces it without counting it
  // as answered (item 374).
  await postNightNote(env, tenant, routineId, confirmedAt, confirmed ? { count: 1 } : { count: 0, failed: 1 });
  return { result: "sent", actionId, confirmed };
}

/// The customer's message a reply answers, or null when it cannot be read (aged out, or the object unreachable).
async function readMessage(env: RoutineEnv, tenant: string, messageId: string): Promise<InboundMessage | null> {
  try {
    const response = await tenantCall(env, tenant, `/pilot/message?tenant=${enc(tenant)}&id=${enc(messageId)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const { message } = await response.json<{ message?: InboundMessage }>();
    return message && typeof message.text === "string" ? message : null;
  } catch {
    return null;
  }
}

async function readPilotShop(env: RoutineEnv, tenant: string): Promise<PilotShopRecord | null> {
  return (await readShop(env, tenant)) ?? null;
}
