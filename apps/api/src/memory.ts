/// What Buddy's team knows about a shop, from the Worker's side: the routes that read it and that act on the owner's
/// say over each fact, and `proposeFact`, the one way a worker adds to it. The rules are `@manut/shop-memory`'s; the
/// shop's state, its one transaction per change and its audit entry are memory-store.ts's, in the shop's TenantObject.
///
/// The owner's say is "It's true" on a waiting fact, Correct, Forget, and "Tell Buddy something to remember"
/// (docs/pilot-api.md, "Memory"). The owner says it from their own shop session once the operator has linked their
/// account (docs/several-shops.md, slice 4), and the operator relays it through the console whenever the owner asks
/// them to, linked or not. Both make each change through the same operation of the shop's object. A worker never does these. It proposes what it learned, and
/// what a customer said waits for the owner. So `proposeFact` is a function the job flow calls, and no route leads to it.
///
/// Memory's doubts (item 237w): a worker can propose a fact against one it disagrees with, or say a fact's source changed
/// (`doubtFact`), and either holds the fact back from every reply. Only the owner settles a doubt: "Which is right?"
/// (`/v1/memory/pick`) is the owner's session's alone, and Still true or Correct on a fact in doubt is refused to anyone
/// else inside the shop's object (memory-store.ts, `settles`).
///
/// What the team does not use (item 378): a fact kept before item 364 whose words look like they hold a password or a PIN, a
/// card number or a full ID number is never handed to a worker (`usableFacts`, by the package's `usable`), and every fact the
/// owner's and the operator's routes answer says so with `notUsed`, the kind its words look like, so each screen shows it as
/// not used with the reason and Forget. It is worked out on the way out and never stored: the shop's record, its export and its
/// audit entries stay exactly as they were, and nothing is deleted by itself.

import { emptyState, FACT_STATUSES, normalise, notUsedReason, REFUSALS, usable, type Fact, type FactSource, type Refusal } from "@manut/shop-memory";
import type { AuditActor } from "./audit-log";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { bearer, callerOf, hasExactly, ownerActor, queryNamesSession, readShop, type PeopleEnv } from "./people";
import { OWNER_SESSION } from "./owner-session";
import { sha256Hex } from "./auth";
import { maskSecrets } from "@manut/mask-secrets";
import { operatorIdentity } from "./pilot";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

type MemoryEnv = Pick<TenantDataEnv, "TENANT">;

const MAX_BODY_BYTES = 16 * 1024;

/// The owner's changes to what the team knows, by the last part of their path (`/v1/admin/memory/<path>` for the
/// operator, `/v1/memory/<path>` for the owner's session): the object path each one is, and the exact body the owner's
/// session sends for it (the operator's also names the shop's `tenant`). A proposal is not among them.
type Change = { path: string; keys: readonly string[] };

const CHANGES: Readonly<Record<string, Change>> = {
  remember: { path: "/memory/remember", keys: ["text"] },
  confirm: { path: "/memory/confirm", keys: ["id"] },
  correct: { path: "/memory/correct", keys: ["id", "text"] },
  forget: { path: "/memory/forget", keys: ["id"] },
};
// The console keeps its separate, existing operator relay. These shapes apply only to an owner's session.
const OWNER_REMOVALS: Readonly<Record<string, Change>> = {
  removal: { path: "/memory/removal", keys: ["id", "text"] },
  "removal/decision": { path: "/memory/removal/decision", keys: ["approval", "seenRevision", "approve"] },
  forget: { path: "/memory/forget", keys: ["id", "approval"] },
};
// "Which is right?" (item 237w): only the owner settles a disagreement, so the pick is a change of the owner's own session
// alone, checked here (`sessionRoute` answers anyone but the owner 403 before anything is read) and again in the shop's
// object by the actor. The operator's relay has no path to it.
const OWNER_SETTLES: Readonly<Record<string, Change>> = {
  pick: { path: "/memory/pick", keys: ["id"] },
};

/// The owner session's change at `path`, or null: a removal step, a pick, or one of the changes the operator relays too.
function ownerChangeAt(path: string): Change | null {
  if (Object.hasOwn(OWNER_REMOVALS, path)) return OWNER_REMOVALS[path] ?? null;
  if (Object.hasOwn(OWNER_SETTLES, path)) return OWNER_SETTLES[path] ?? null;
  return changeAt(path);
}

/// The change at `path`, or null. Only a path the table names as its own: never a name every object inherits.
function changeAt(path: string): Change | null {
  return Object.hasOwn(CHANGES, path) ? CHANGES[path] ?? null : null;
}

/// What the shop's object answers to a write that was understood: a fact, or a refusal (403 `owner_only` for a change
/// that would settle a doubt from anyone but the owner). Anything else is the object failing, and is not passed on as if
/// it were an answer.
const ANSWERED = new Set([200, 400, 403, 404, 409]);

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// A fact as the owner's and the operator's routes answer it: as the shop's object keeps it, with `notUsed` when the team does
/// not use it because its words look like they hold a password or a PIN, a card number or a full ID number (item 378, the
/// package's `notUsedReason`). The field names the kind only, never the words, and is left out for every other fact, so an
/// answer about one of those is the same as before. Anything that is not a fact's shape is passed on as it came.
function shown(fact: unknown): unknown {
  if (!isRecord(fact) || typeof fact.text !== "string") return fact;
  const reason = notUsedReason({ text: fact.text });
  return reason ? { ...fact, notUsed: reason } : fact;
}

/// Operator responses strip customer-sourced text and chat identifiers as well as the text of any `notUsed` fact
/// (item 378), so customer words and private-looking strings never leave the server on console routes. Checking
/// `notUsedReason` directly as well as `fact.notUsed` keeps callers safe even when passing a raw `Fact`.
export function redactForOperator(fact: unknown): unknown {
  if (!isRecord(fact)) return fact;
  let redacted = fact;
  if (isRecord(redacted.source) && redacted.source.kind === "customer") {
    redacted = { ...redacted, text: "", source: { kind: "customer", chat: "" } };
  }
  const hasNotUsed = redacted.notUsed !== undefined
    || (typeof redacted.text === "string" && notUsedReason({ text: redacted.text }) !== null);
  if (hasNotUsed) {
    redacted = { ...redacted, text: "" };
  }
  return redacted;
}

/// A change's answer as the routes give it: the fact it made or left (`shown`), or, for a pick, both sides, since the side the
/// owner did not pick may be a fact kept before item 364. Forget's `{ id }` holds no fact and passes as it came.
function shownAnswer(body: unknown): unknown {
  if (isRecord(body) && "fact" in body && "overruled" in body) return { ...body, fact: shown(body.fact), overruled: shown(body.overruled) };
  return shown(body);
}

function memoryWrite(env: MemoryEnv, tenant: string, path: string, body: Record<string, unknown>): Promise<Response> {
  return tenantCall(env, tenant, path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-memory": "1" },
    body: JSON.stringify({ tenant, ...body }),
  });
}

/// `/v1/admin/memory` and `/v1/admin/memory/*`, after the admin gate, which already required both credentials and an
/// exact method; and `/v1/memory` and the owner's changes under it, from a shop session. Answers null for any other path,
/// so no route leads to a worker's proposal.
export async function memoryRoute(
  request: Request,
  url: URL,
  env: PeopleEnv,
  ctx: ExecutionContext,
): Promise<Response | null> {
  if (url.pathname === "/v1/memory") return sessionRoute(request, url, env, null);
  if (url.pathname.startsWith("/v1/memory/")) {
    const path = url.pathname.slice("/v1/memory/".length);
    const change = ownerChangeAt(path);
    return change ? sessionRoute(request, url, env, change) : null;
  }
  if (url.pathname !== "/v1/admin/memory" && !url.pathname.startsWith("/v1/admin/memory/")) return null;
  if (request.method === "GET" && url.pathname === "/v1/admin/memory") {
    const tenant = url.searchParams.get("tenant") ?? "";
    return isValidTenant(tenant) ? readMemory(env, tenant, { redact: true }) : json({ error: "tenant_required" }, 400);
  }
  const change = request.method === "POST" && url.pathname.startsWith("/v1/admin/memory/")
    ? changeAt(url.pathname.slice("/v1/admin/memory/".length)) : null;
  return change ? operatorChange(request, env, ctx, change) : json({ error: "not_found" }, 404);
}

/// Every fact the team holds for the shop, waiting ones included, oldest first, each saying whether the team does not use it
/// for its words (`shown`, item 378), and how many texts it was told to forget. Never the fingerprints of those: the count is
/// all the owner or an operator needs. Operator reads pass `{ redact: true }` so customer words, customer chat ids, and
/// `notUsed` words are emptied on the wire while owner reads remain untouched.
async function readMemory(env: MemoryEnv, tenant: string, options: { redact?: boolean } = {}): Promise<Response> {
  try {
    const response = await tenantCall(env, tenant, `/memory?tenant=${encodeURIComponent(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "memory_unavailable" }, 503);
    }
    const memory: unknown = await response.json();
    if (!isRecord(memory) || !Array.isArray(memory.facts)) return json({ error: "memory_unavailable" }, 503);
    const facts = options.redact
      ? memory.facts.map((fact) => redactForOperator(shown(fact)))
      : memory.facts.map(shown);
    return json({ tenant, facts, forgottenCount: memory.forgottenCount });
  } catch {
    return json({ error: "memory_unavailable" }, 503);
  }
}

/// `POST /v1/admin/memory/{remember,confirm,correct,forget}` with `{ tenant, ... }`: the operator relays the owner's
/// change, recorded in the shop's audit log under the operator's Access identity (none for a service token).
async function operatorChange(request: Request, env: MemoryEnv, ctx: ExecutionContext, change: Change): Promise<Response> {
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body)) return json({ error: "invalid_request" }, 400);
  if (!isValidTenant(body.tenant)) return json({ error: "tenant_required" }, 400);
  return writeMemory(env, body.tenant, change, body, { kind: "operator", email: await operatorIdentity(ctx) });
}

/// `GET /v1/memory` and `POST /v1/memory/{remember,confirm,correct,forget}` (`change` null for the read): the owner's say
/// over what the team knows, from their own shop session (docs/several-shops.md, slice 4), or the shop's own session.
/// The shop and the role come from the session alone (`callerOf`), so the body names neither, and the log names the
/// owner's linked account by its id (`ownerActor`). A helper's session is told the route is the owner's rather than that
/// it ended, as on the team's routines: what the team knows can hold the owner's costs and suppliers, and a helper's
/// work is the conversations.
///
/// The order is who is asking (401 or 503), then the role (403), the method (405), the query and the body (400), and
/// only then the shop's record: what the team knows is a pilot shop's, so a person's own sign-in, whose tenant is no shop,
/// is answered 404 `not_found`, as the owner's people and Google answer it, and nothing is kept for it.
async function sessionRoute(request: Request, url: URL, env: PeopleEnv, change: Change | null): Promise<Response> {
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  if (request.method !== (change ? "POST" : "GET")) return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  let body: Record<string, unknown> | null = null;
  if (change) {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    if (!isRecord(parsed.value) || !hasExactly(parsed.value, change.keys)) return json({ error: "invalid_request" }, 400);
    body = parsed.value;
  }
  const removal = change && Object.values(OWNER_REMOVALS).includes(change);
  const opening = change?.path === "/memory/removal";
  const deciding = change?.path === "/memory/removal/decision";
  const bounded = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(v);
  if (removal && ((!deciding && !bounded(body!.id)) || (!opening && !bounded(body!.approval)) ||
      (opening && (typeof body!.text !== "string" || body!.text.length === 0 || body!.text.length > 560)) ||
      (deciding && (typeof body!.approve !== "boolean" || !Number.isSafeInteger(body!.seenRevision) || Number(body!.seenRevision) < 1)))) {
    return json({ error: "invalid_request" }, 400);
  }
  try {
    const shop = await readShop(env, caller.shop);
    if (!shop) return json({ error: "not_found" }, 404);
    if (opening) body = { ...body, shopName: maskSecrets(shop.name) };
  } catch {
    return json({ error: "memory_unavailable" }, 503);
  }
  if (!change || !body) return readMemory(env, caller.shop);
  if (removal) {
    const response = await memoryWrite(env, caller.shop, change.path, { ...body, owner: caller.accountId ?? OWNER_SESSION,
      ...(caller.accountId ? { ownerSessionHash: await sha256Hex(bearer(request)) } : {}), actor: ownerActor(caller) }).catch(() => null);
    if (!response || ![200, 400, 403, 404, 409, 410].includes(response.status)) {
      await response?.body?.cancel();
      return json({ error: "memory_unavailable" }, 503);
    }
    return json(await response.json(), response.status);
  }
  return writeMemory(env, caller.shop, change, body, ownerActor(caller));
}

/// One change in the shop's object, recorded in its audit log under `actor`. Answers what the object answers: the fact
/// on success, saying whether the team uses it (`shownAnswer`; Forget answers its id), or the package's refusal with its
/// status.
async function writeMemory(env: MemoryEnv, tenant: string, change: Change, body: Record<string, unknown>,
  actor: AuditActor): Promise<Response> {
  try {
    const response = await memoryWrite(env, tenant, change.path, { text: body.text, id: body.id, nowMs: Date.now(), actor });
    if (!ANSWERED.has(response.status)) {
      await response.body?.cancel();
      return json({ error: "memory_unavailable" }, 503);
    }
    const answer: unknown = await response.json();
    if (response.status !== 200) return json(answer, response.status);
    const displayed = shownAnswer(answer);
    return json(actor.kind === "operator" ? redactForOperator(displayed) : displayed, response.status);
  } catch {
    return json({ error: "memory_unavailable" }, 503);
  }
}

/// Why a proposal did not become a fact: one of the package's refusals, a tenant that is not one, or the shop's
/// object not answering.
export type ProposeResult =
  | { ok: true; fact: Fact }
  | { ok: false; reason: Refusal | "invalid_request" | "unavailable" };

/// Every refusal of the package's, from its own list, so a refusal it adds (item 364's `looks_like_*`) is passed on as
/// itself and never read as the object failing.
const REASONS: ReadonlySet<string> = new Set<Refusal | "invalid_request">([...REFUSALS, "invalid_request"]);

const STATUSES: ReadonlySet<unknown> = new Set(FACT_STATUSES);

/// A whole fact of one of the closed set of states. One that is not whole, or of a state not known, is left out: `usable`
/// would never hand it out, and `normalise` then holds back the side of any disagreement it was part of.
function isFact(value: unknown): value is Fact {
  return isRecord(value) && typeof value.id === "string" && typeof value.text === "string" &&
    STATUSES.has(value.status) && typeof value.createdAt === "number" &&
    typeof value.updatedAt === "number" && isRecord(value.source) &&
    (value.disputes === undefined || typeof value.disputes === "string");
}

/// What a worker may read of a shop's memory: the facts the owner's own data says or the owner confirmed, oldest first,
/// as `@manut/shop-memory`'s `usable` decides. A fact a customer told the team waits for the owner's "It's true", and
/// until then this never hands it out, so it can never reach a model; one kept before item 364 whose words look like they
/// hold a password or a PIN, a card number or a full ID number is never handed out either (item 378), though it stays kept.
/// Like `proposeFact`, a function the job flow's workers call (workers.ts), with no route to it.
///
/// It never throws. A stored fact that is not whole is left out rather than passed on, and a shop's object that cannot
/// be reached or answers anything but its facts is `memory_unavailable`: a worker must hear that, not run as if the team
/// knew nothing.
export async function usableFacts(
  env: MemoryEnv,
  tenant: string,
): Promise<{ ok: true; facts: Fact[] } | { ok: false; error: "invalid_request" | "memory_unavailable" }> {
  if (!isValidTenant(tenant)) return { ok: false, error: "invalid_request" };
  try {
    const response = await tenantCall(env, tenant, `/memory?tenant=${encodeURIComponent(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, error: "memory_unavailable" };
    }
    const answer: unknown = await response.json();
    if (!isRecord(answer) || !Array.isArray(answer.facts)) return { ok: false, error: "memory_unavailable" };
    // The package's rule, applied to the whole facts the object holds: the state around them is only what `usable` reads.
    // A fact in doubt (either side of a disagreement, a source that changed) is not confirmed, so it never reaches a reply.
    return { ok: true, facts: usable(normalise({ ...emptyState(), facts: answer.facts.filter(isFact) })) };
  } catch {
    return { ok: false, error: "memory_unavailable" };
  }
}

/// A worker's proposal for the job flow to call: the team learned something about a shop. What comes from the owner's
/// own data becomes a fact at once, and what a customer said waits for the owner's "It's true" (the package's rule).
/// There is no route for it, so no operator can make a worker's proposal, and no worker can confirm one.
///
/// It never throws: the job it was called from is not the memory's to fail. The answer is the fact, or why it was
/// not kept: a refusal of the package's, `invalid_request` for a tenant that is not one or a proposal too large to send,
/// or `unavailable` when the shop's object cannot be reached or does not answer as it should. `actor` is who the log names: the worker's attempt
/// when the job flow gives it, Manut AI's system otherwise. `now` is the clock of the caller, for tests.
export async function proposeFact(
  env: MemoryEnv,
  tenant: string,
  text: string,
  source: FactSource,
  options: { actor?: AuditActor; now?: () => number; against?: string } = {},
): Promise<ProposeResult> {
  if (!isValidTenant(tenant)) return { ok: false, reason: "invalid_request" };
  try {
    // `against`: the fact this one disagrees with (item 237w). From the owner's own data the two are held back together
    // until the owner picks one; a customer's words never hold a fact back (the package's rule).
    const response = await memoryWrite(env, tenant, "/memory/propose", {
      text,
      source,
      nowMs: (options.now ?? Date.now)(),
      ...(options.actor ? { actor: options.actor } : {}),
      ...(options.against !== undefined ? { against: options.against } : {}),
    });
    // A proposal too large for the shop's object to read is not a fact or a source of any shop: it cannot be sent, which
    // is not the object failing.
    if (response.status === 413) {
      await response.body?.cancel();
      return { ok: false, reason: "invalid_request" };
    }
    const answer: unknown = await response.json();
    if (response.status === 200 && isFact(answer)) return { ok: true, fact: answer };
    if (ANSWERED.has(response.status) && isRecord(answer) && typeof answer.error === "string" && REASONS.has(answer.error)) {
      return { ok: false, reason: answer.error as Refusal | "invalid_request" };
    }
  } catch {
    // Unavailable, below.
  }
  return { ok: false, reason: "unavailable" };
}

/// A worker saw that where a fact came from changed (a document edited, a connection's sheet rewritten): the fact is held
/// back as `stale` until the owner says Still true or corrects it (item 237w). Like `proposeFact`, a function the job flow
/// calls, with no route to it, so no operator can doubt a fact and no worker can settle one. It never throws: the answer
/// is the fact as it now stands, a refusal of the package's (`not_found`), `invalid_request`, or `unavailable`.
export async function doubtFact(
  env: MemoryEnv,
  tenant: string,
  id: string,
  options: { actor?: AuditActor; now?: () => number } = {},
): Promise<ProposeResult> {
  if (!isValidTenant(tenant)) return { ok: false, reason: "invalid_request" };
  try {
    const response = await memoryWrite(env, tenant, "/memory/doubt", {
      id,
      nowMs: (options.now ?? Date.now)(),
      ...(options.actor ? { actor: options.actor } : {}),
    });
    const answer: unknown = await response.json();
    if (response.status === 200 && isFact(answer)) return { ok: true, fact: answer };
    if (ANSWERED.has(response.status) && isRecord(answer) && typeof answer.error === "string" && REASONS.has(answer.error)) {
      return { ok: false, reason: answer.error as Refusal | "invalid_request" };
    }
  } catch {
    // Unavailable, below.
  }
  return { ok: false, reason: "unavailable" };
}
