/// The owner's own workspace from Settings (item 237u; docs/pilot-api.md, "The owner's workspace"): renaming it, and asking
/// for the link that deletes it to be mailed to them. `docs/decisions/237u-settings-workspace.md` has the design.
///
/// - **`POST /v1/shops/rename`** with exactly `{ name }` and the workspace's owner session. The workspace is the session's
///   alone (`callerOf`): the body names none. A helper is 403 `owner_only`. The name is read as a made workspace's name is
///   (`keptName`, people-store.ts), so 1 to `MAX_NAME` code points; one more is 400 `invalid_name`.
/// - **`POST /v1/shops/deletion`** with exactly `{ shop }` and the person's own sign-in. It deletes nothing. It opens the
///   owner confirmation of deleting the workspace (pilot.ts, `openOwnerDeletionLink`), mints the deletion link the web's
///   deletion page answers, and mails it to the address the sign-in verified. The deletion happens only on that page,
///   through the deletion record and wipe that exist (pilot.ts, `decideDeletionByLink`). The link is in the mail alone:
///   never in an answer, a log line or a URL this Worker logs.

import { MAILED_DELETION_TTL_MS, mintDeletionToken, usableSecret } from "./approval-link";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { EmailSendError, senderFor, type CodeEmail, type SenderEnv } from "./email-sender";
import {
  bearer,
  callerOf,
  hasExactly,
  ownerActor,
  queryNamesSession,
  readPeople,
  readShop,
  signedInPerson,
  type PeopleEnv,
} from "./people";
import { keptName } from "./people-store";
import { openOwnerDeletionLink, originOf, type PilotEnv } from "./pilot";
import type { DeletionLifetimeHours, DeletionMailAnswer } from "./pilot-store";
import { authCall, tenantCall } from "./tenant-data";

export const RENAME_PATH = "/v1/shops/rename";
export const WORKSPACE_DELETION_PATH = "/v1/shops/deletion";

/// Re-exported from approval-link.ts so callers and tests keep the same name: an hour, as the canvas says
/// ("Links for deletes last 1 hour"), where the operator's lasts a day (approval-link.ts, `DELETION_LINK_TTL_MS`).
export { MAILED_DELETION_TTL_MS };

const MAX_BODY_BYTES = 4 * 1024;

export type WorkspaceEnv = PeopleEnv & PilotEnv & SenderEnv;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Both routes, or null for any other path.
export async function workspaceRoute(request: Request, url: URL, env: WorkspaceEnv): Promise<Response | null> {
  if (url.pathname === RENAME_PATH) return renameRoute(request, url, env);
  if (url.pathname === WORKSPACE_DELETION_PATH) return deletionRoute(request, url, env);
  return null;
}

// ---------------------------------------------------------------------------
// Rename
// ---------------------------------------------------------------------------

/// The order is who is asking (401 or 503), the role (403), the method (405), the query and the body (400), the name
/// (400 `invalid_name`), and only then the workspace's record.
async function renameRoute(request: Request, url: URL, env: WorkspaceEnv): Promise<Response> {
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, ["name"]) || typeof body.name !== "string") {
    return json({ error: "invalid_request" }, 400);
  }
  const name = keptName(body.name);
  if (!name) return json({ error: "invalid_name" }, 400);
  try {
    const shop = await readShop(env, caller.shop);
    // A person's own sign-in acts for their own tenant, which is no workspace.
    if (!shop) return json({ error: "not_found" }, 404);
    const response = await tenantCall(env, shop.tenant, "/pilot/shop-name", {
      method: "POST",
      headers: { "content-type": "application/json", "x-pilot": "1" },
      body: JSON.stringify({ tenant: shop.tenant, name, actor: ownerActor(caller) }),
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return json({ error: "not_found" }, 404);
    }
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "shop_unavailable" }, 503);
    }
    const renamed = (await response.json()) as { shop: { tenant: string; name: string } };
    return json({ shop: { id: renamed.shop.tenant, name: renamed.shop.name } });
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }
}

// ---------------------------------------------------------------------------
// Delete, by a mailed link
// ---------------------------------------------------------------------------

/// The order is who is asking (401), the method (405), the body (400), whether the workspace is theirs to delete (404, the
/// same answer as one that does not exist), whether there is an address to mail (409 `no_email`), and whether this Worker
/// can mint and mail a link (503 `not_configured`), all before anything is opened.
async function deletionRoute(request: Request, url: URL, env: WorkspaceEnv): Promise<Response> {
  const person = await signedInPerson(bearer(request), env);
  if (!person) return json({ error: "unauthorized" }, 401);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, ["shop"]) || !isValidTenant(body.shop)) {
    return json({ error: "invalid_request" }, 400);
  }
  const tenant = body.shop;
  // The workspace's own people record says who owns it, as `POST /v1/shops/session` reads it: the account linked now,
  // signed in as this person. Anyone else, or a workspace that does not exist, learns nothing.
  let accountId: string;
  try {
    const shop = await readShop(env, tenant);
    if (!shop) return json({ error: "not_found" }, 404);
    const people = await readPeople(env, tenant);
    if (!people) return json({ error: "shop_unavailable" }, 503);
    if (!people.ownerAccount || people.ownerAccount.subject !== person.tenant) return json({ error: "not_found" }, 404);
    accountId = people.ownerAccount.id;
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }
  // The link goes only to the address this sign-in verified: the owner's own mailbox, never one a request names.
  if (!person.email) return json({ error: "no_email" }, 409);
  const webOrigin = originOf(env.WEB_ORIGIN);
  if (!webOrigin) return json({ error: "not_configured", setting: "WEB_ORIGIN" }, 503);
  if (!usableSecret(env.APPROVAL_LINK_SECRET)) return json({ error: "not_configured", setting: "APPROVAL_LINK_SECRET" }, 503);
  const sender = senderFor(env);
  if (!sender) return json({ error: "email_not_configured" }, 503);

  const opened = await openOwnerDeletionLink(env, tenant, accountId, MAILED_DELETION_TTL_MS);
  if (!opened.ok) {
    const status = opened.error === "already_confirmed" || opened.error === "deletion_waiting" ? 409 : 503;
    return json({ error: opened.error }, status);
  }
  const expiresAt = new Date(opened.expiresAtMs).toISOString();
  // The claim comes before the mail, so a second request while this confirmation waits finds it and mails nothing.
  const claim = await mailStep(env, tenant, opened.confirmationId, "claim");
  if (!claim) return json({ error: "audit_unavailable" }, 503);
  if (claim.outcome === "already") return json({ status: "already_sent", expiresAt });
  // The confirmation stopped waiting in the moment since it was opened (decided, or past its hour): nothing to mail.
  if (claim.outcome !== "claimed") return json({ error: "deletion_closed" }, 409);

  const token = await mintDeletionToken(env.APPROVAL_LINK_SECRET, { tenant, confirmationId: opened.confirmationId,
    expiresAtMs: opened.expiresAtMs });
  const email = deletionEmail(person.email, opened.shopName, `${webOrigin}/delete/${token}`, expiresAt,
    `workspace-deletion/${opened.confirmationId}/${claim.nonce}`, opened.lifetimeHours);
  const sent = await send(sender, email);
  if (sent === "sent") {
    // The mark is for the record only: the claim already stops a second mail, so a mark that fails changes nothing.
    await mailStep(env, tenant, opened.confirmationId, "sent", claim.nonce);
    return json({ status: "sent", expiresAt }, 202);
  }
  if (sent === "refused") {
    // Resend refused it, so nothing went: the claim is given back and asking again mails.
    await mailStep(env, tenant, opened.confirmationId, "release", claim.nonce);
    return json({ error: "send_refused" }, 503);
  }
  // No answer came: the mail may have gone. The claim stays, so asking again says it was asked for and mails nothing.
  return json({ error: "send_unconfirmed" }, 502);
}

/// One step of the mail's claim in AuthObject (pilot-store.ts, `deletionMailStep`), or null when AuthObject did not answer.
async function mailStep(env: WorkspaceEnv, tenant: string, id: string, step: "claim" | "release" | "sent", nonce?: string):
  Promise<DeletionMailAnswer | null> {
  const response = await authCall(env, "/pilot-deletions/mail", {
    method: "POST",
    headers: { "content-type": "application/json", "x-admin": "1" },
    body: JSON.stringify({ tenant, id, step, ...(nonce ? { nonce } : {}) }),
  }).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    return null;
  }
  return (await response.json().catch(() => null)) as DeletionMailAnswer | null;
}

/// What a send came to: `sent` when the mail service took it, `refused` when it said no (so nothing went), and `unknown`
/// when no answer came or the service failed in a way that does not say whether it took it. Only the failure's code is
/// logged: never the address, the link or the service's own message.
async function send(sender: { send(email: CodeEmail): Promise<void> }, email: CodeEmail):
  Promise<"sent" | "refused" | "unknown"> {
  try {
    await sender.send(email);
    return "sent";
  } catch (error) {
    const code = error instanceof EmailSendError ? error.code : "unknown";
    console.error("deletion link not sent", code);
    if (!(error instanceof EmailSendError)) return "unknown";
    return error.code === "E_RESEND_UNREACHABLE" || error.code === "E_RESEND_UNAVAILABLE" ? "unknown" : "refused";
  }
}

/// The mail: what the link does, how long it works, and that nothing goes unless they confirm on the page. The workspace's
/// name is the one its confirmation keeps, with any control character taken out, since a subject is a header line.
export function deletionEmail(
  to: string,
  workspace: string,
  link: string,
  expiresAt: string,
  idempotencyKey: string,
  lifetimeHours: DeletionLifetimeHours | undefined = 1,
): CodeEmail {
  const name = workspace.replace(/\p{Cc}/gu, " ").trim();
  const expiryLine = lifetimeHours === 1
    ? `The link works once, for one hour (until ${expiresAt}).`
    : lifetimeHours === 24
      ? `The link works once, for 24 hours (until ${expiresAt}).`
      : `The link works once, until ${expiresAt}.`;
  return {
    to,
    idempotencyKey,
    subject: "Confirm deleting your Manut AI workspace",
    text: [
      `You asked to delete the workspace "${name}" in Manut AI.`,
      "",
      "To delete it, open this link and type the workspace's name:",
      link,
      "",
      expiryLine,
      "Nothing is deleted unless you confirm on that page. If you did not ask for this, ignore this email.",
    ].join("\n"),
  };
}
