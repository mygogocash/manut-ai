/// A shop its owner makes, signed in, with no operator (docs/several-shops.md, "A shop its owner makes"; docs/pilot-api.md,
/// "Making a shop of your own"). This is the roadmap's Phase 5 gate, onboarding that converts without an operator, and it
/// is off until the owner opens sign-ups: `POST /v1/shops/new` answers 403 `sign_ups_closed`, and wakes nothing, unless the
/// var `SELF_SERVE_SHOPS` is exactly "on". No environment sets it. Who may sign up, the pilot's customers and any price are
/// the owner's calls, and none of them is built in: a self-serve shop has no payment step, since billing is parked.
///
/// The shop is made by the same code the operator's route uses (pilot.ts `writeNewShop`), template and all, and its owner is
/// the person who asked from the first write: the write that makes the shop also links their account as its owner and
/// opens this device's owner session (pilot-store.ts, people-store.ts), with `shop.created`, `shop.made_by_owner`,
/// `owner.linked` and `owner.session_opened` in the shop's audit log, each naming the account by its link id, never its
/// subject or an email. The answer is the shop and that owner session, as `POST /v1/shops/session` answers an owner.
///
/// Limits. The ingress gate (index.ts) counts every try per source address before anything is read, while sign-ups are
/// open (`SELF_SERVE_SHOP_LIMITER`). An account may have made `SHOPS_MADE_LIMIT` shops at a time: the slot is reserved in
/// AuthObject before anything is made (shops-store.ts), in one transaction, so racing requests cannot pass it. Once the shop
/// is made, one more AuthObject transaction puts it on the console's list and in the person's index together, so the
/// console and the person's own list never disagree about it.
///
/// A make that fails part way. The same transaction that takes the slot puts the make on AuthObject's journal of makes, so
/// a stopped make is never lost: it is never listed, it gives its slot back, and asking again for the same shop (the same
/// name, owner name and template) finds it and finishes that shop on a slot it takes again, never a second one. The shop's
/// own object holds the shop whole or nothing of it, so there is no half-made shop to find.
///
/// The pilot gate leaves a self-serve shop out of its cohort unless an operator adds it (pilot-gate.ts), and the console's
/// Shops overview marks it, so an operator sees where it came from.
///
/// Across accounts. One mailbox can have as many accounts as it likes, so the day's makes are capped too, all accounts
/// together (`SELF_SERVE_MAKES_PER_DAY`, decided in the same AuthObject transaction as the slot): 429 `sign_ups_full`. And
/// the team of a shop made here waits until an operator counts it in (shop-waits.ts): no model call and no routine run,
/// so nothing it asks for is sent to a model or spent on the owner's key. The answer says so (`teamWaits`).

import type { ShopTemplate } from "@manut/shop-templates";
import { macMakeSource } from "./approval-link";
import type { AuditActor } from "./audit-log";
import { readJsonBody } from "./body";
import { relaySourceGroup } from "./relay";
import { bearer, deviceKindOf, hasExactly, newOwnerSession, openOwnerSession, sessionOf, signedInPerson, type PeopleEnv } from "./people";
import { keptName } from "./people-store";
import { newShopTenant, writeNewShop, type PilotEnv } from "./pilot";
import { checkedTemplate } from "./routine-setup";
import { NOT_COUNTED_IN } from "./shop-waits";
import { beginMake, finishMadeShop, releaseMadeShop, SHOPS_MADE_LIMIT, twice } from "./shops-store";

export type SelfServeEnv = PeopleEnv & PilotEnv & {
  /// Sign-ups are open only while this is exactly "on". Unset in every environment until the owner opens them.
  SELF_SERVE_SHOPS?: string;
  /// The secret a make's source is tagged under (approval-link.ts, `macMakeSource`). Unusable, nothing is made.
  APPROVAL_LINK_SECRET?: string;
};

const MAX_BODY_BYTES = 16 * 1024;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Whether people may make their own shops. Anything but exactly "on" keeps sign-ups closed.
export function signUpsOpen(env: Pick<SelfServeEnv, "SELF_SERVE_SHOPS">): boolean {
  return env.SELF_SERVE_SHOPS === "on";
}

/// The template a request names: one of `@manut/shop-templates`' own, or null for none (JSON null). Undefined for anything
/// else, which is not a template.
function templateOf(value: unknown): ShopTemplate | null | undefined {
  if (value === null) return null;
  return checkedTemplate(value) ?? undefined;
}

/// `POST /v1/shops/new` with exactly `{ name, ownerName, template }`, and the person's own signed-in session (Apple's or
/// email's; a shop session, a helper's or the operator key is no one signed in). The order is: sign-ups open (403), who is
/// asking (401), the method (405), the body (400), the names and the template (400), then the account's limit (409).
export function newShopRoute(request: Request, env: SelfServeEnv): Promise<Response> {
  return makeOwnShop(request, env, false);
}

/// `POST /v1/shops/first` with exactly `{ name, ownerName }`: the workspace signing in makes for a person who has none
/// (docs/pilot-api.md, "Your first workspace"; docs/decisions/305-self-serve-signup.md). The app asks for it right after a
/// sign-in finds the person in no workspace, so nobody waits for an operator or a link code. It is `POST /v1/shops/new`
/// with no template and one more rule, decided in the same AuthObject transaction as the slot: a person already in a
/// listed workspace, as owner or helper, or with a make of their own still counting, is refused 409 `has_workspace` and
/// nothing is made. Asking again with the same names after a try that stopped part way finishes that workspace, so two
/// devices signing in at once land in the same one. Every limit of `/new` holds, the source's day included.
export function firstShopRoute(request: Request, env: SelfServeEnv): Promise<Response> {
  return makeOwnShop(request, env, true);
}

async function makeOwnShop(request: Request, env: SelfServeEnv, first: boolean): Promise<Response> {
  // Closed: nothing is read, not even who is asking, so the route costs nothing and says nothing more while it is off.
  if (!signUpsOpen(env)) return json({ error: "sign_ups_closed" }, 403);
  const person = await signedInPerson(bearer(request), env);
  if (!person) return json({ error: "unauthorized" }, 401);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  // Exactly these fields: an owner, a tenant, a role or a price is refused rather than dropped, so a client's claim never
  // even looks as if it were read. A first workspace has no template: the person picks a kind later, if ever.
  const fields = first ? ["name", "ownerName"] : ["name", "ownerName", "template"];
  if (!isRecord(body) || !hasExactly(body, fields)) return json({ error: "invalid_request" }, 400);
  // A name as people-store.ts keeps a helper's: no outer spaces, 1 to 80 characters, no control characters, so a name a
  // stranger typed can never break a line in the console or a log.
  const name = keptName(body.name);
  if (!name) return json({ error: "invalid_name" }, 400);
  const ownerName = keptName(body.ownerName);
  if (!ownerName) return json({ error: "invalid_owner_name" }, 400);
  const template = first ? null : templateOf(body.template);
  if (template === undefined) return json({ error: "unknown_template" }, 400);
  // Every make is counted against where it came from, as a tag under the secret and never the address (approval-link.ts,
  // `macMakeSource`). The ingress gate refuses a source it cannot read while sign-ups are open, so a missing one here is
  // a Worker that cannot count, and nothing is made.
  const group = relaySourceGroup(request.headers.get("cf-connecting-ip"));
  let source: string;
  try {
    if (!group) throw new Error("no_source");
    source = await macMakeSource(env.APPROVAL_LINK_SECRET, group);
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }

  const candidate = newShopTenant();
  // The make goes on the journal and takes one of the person's slots in one transaction, before anything of the shop is
  // written. If this same shop is already on the journal, an earlier try stopped part way and this one finishes it.
  const begun = await beginMake(env, { tenant: candidate, name, ownerName, template: template?.id ?? null,
    subject: person.tenant, source, ...(first ? { first: true as const } : {}) });
  if (begun === "too_many") return json({ error: "too_many_shops", limit: SHOPS_MADE_LIMIT }, 409);
  // Already somewhere to land, or another make of theirs is still counting: nothing was reserved or written, and the person's
  // list has the workspace once that make ends (the desktop asks again while it does not).
  if (begun === "has_workspace") return json({ error: "has_workspace" }, 409);
  // The day's sign-ups are full, all accounts together or from this source: nothing was reserved or written.
  if (begun !== null && "full" in begun) {
    return Response.json({ error: begun.fromHere ? "too_many_from_here" : "sign_ups_full", retryAfter: begun.full },
      { status: 429, headers: { "cache-control": "no-store", "retry-after": String(begun.full) } });
  }
  // A failure whose slot may have been taken all the same (only the answer was lost) gives it back, as every failure below does.
  if (begun === null) {
    await releaseMadeShop(env, person.tenant, candidate);
    return json({ error: "shop_unavailable" }, 503);
  }
  const { tenant } = begun;
  const unavailable = async () => {
    await releaseMadeShop(env, person.tenant, tenant);
    return json({ error: "shop_unavailable" }, 503);
  };
  try {
    const accountId = `owner-${crypto.randomUUID()}`;
    const session = await newOwnerSession(tenant);
    // The owner's account makes the shop, so every entry of the making names it, by its link id.
    const actor: AuditActor = { kind: "owner", id: accountId };
    const made = await writeNewShop(env, tenant, { name, ownerName, template }, actor, { accountId, subject: person.tenant,
      sessionId: session.sessionId, tokenHash: session.tokenHash, expiresAt: session.expiresAt,
      device: deviceKindOf(request), ...(person.signIn ? { signIn: person.signIn } : {}),
      ...(person.email ? { email: person.email } : {}) });
    if (!made) return await unavailable();
    let owner = { account: { id: accountId }, session: sessionOf(session) };
    if (made === "existing") {
      // An earlier try wrote the shop with its first owner session, whose token only that try's answer would have carried
      // and never reached anyone. This try opens a session of its own, as the person's sign-in opens their shop (shops.ts),
      // for the account that try linked, and leaves the person's index to the write that lists the shop.
      const opened = await openOwnerSession(env, person, tenant, { index: false, device: deviceKindOf(request) });
      if (!opened || opened === "not_the_owner") return await unavailable();
      owner = opened;
    }
    // Listed and indexed together, last, and asked twice if need be: a shop whose setup or listing could not be written is
    // never listed, and its session's token, which only this answer would carry, is never sent, so nothing can use it.
    if (!(await twice(() => finishMadeShop(env, person.tenant, tenant, owner.account.id)))) return await unavailable();
    // The answer says plainly that the team waits, and why: no operator has counted the shop in yet (shop-waits.ts).
    return json({ shop: { id: tenant, name, ownerName, template: template?.id ?? null }, role: "owner",
      account: owner.account, session: owner.session, teamWaits: NOT_COUNTED_IN }, 201);
  } catch {
    return await unavailable();
  }
}
