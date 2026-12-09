/// A payment's receipt, read back for its page (item 331j, docs/decisions/331j-receipt-live.md; docs/pilot-api.md, "A
/// receipt's read"). The page at `/receipt/<token>` is a link, and a link grants nothing: it only names a workspace and a
/// payment, so whoever opens it must be signed in as the owner of that workspace today.
///
/// - The token is `<workspace>.<payment>`: the workspace's id with its dashes left out (32 hex), a dot, and the payment's own
///   id (26 characters), 59 in all. Anything of another length or shape is refused before any lookup.
/// - Only the workspace's owner reads a receipt. Nothing in the app shows a helper the workspace's money today (a helper's
///   switches are for customer chats and orders), so the rule is the owner only, read from the session and never the request.
/// - Every refusal answers one 404, `receipt_not_found`: a token of the wrong shape, no session for that workspace, a
///   helper, a payment of another workspace, one that does not exist and one never confirmed. So the answer never says
///   whether a receipt exists.

import { isShopSession, bearer, callerOf, queryNamesSession, type PeopleEnv } from "./people";
import { SUBSCRIPTION_PAYMENT_ID } from "./pilot-store";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

/// The longest token the route looks at. A token is exactly `RECEIPT_TOKEN_LENGTH` long, so this only bounds what is read
/// from a request before the shape check; the check itself is exact.
export const RECEIPT_TOKEN_LENGTH = 59;
const TOKEN_SHAPE = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})\.(sub-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8})$/;
/// A pilot workspace's id, as `newShopTenant` in pilot.ts makes every one: `pilot:` and a UUID.
const WORKSPACE_ID = /^pilot:([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/;

/// What the page is told for every refusal.
export const RECEIPT_REFUSED = { error: "receipt_not_found" } as const;

/// What a receipt shows and nothing else: the payment's own reference, what was paid for (a word the page says in the
/// reader's language), whole satang, the currency, when it was confirmed, and the business's name. `business` is the
/// workspace that paid, the one the receipt is billed to; the payee of a subscription is always Manut AI.
export type ReceiptRead = {
  reference: string;
  item: "subscription";
  amountSatang: number;
  currency: "thb";
  paidAt: string;
  business: string;
};

/// The token for one payment of a workspace, or null for an id that is not a pilot workspace's or a payment's.
export function receiptToken(workspace: string, paymentId: string): string | null {
  const parts = WORKSPACE_ID.exec(workspace);
  if (!parts || !SUBSCRIPTION_PAYMENT_ID.test(paymentId)) return null;
  return `${parts.slice(1).join("")}.${paymentId}`;
}

/// The workspace and the payment a token names, or null for anything that is not exactly one (length first).
export function parseReceiptToken(token: unknown): { workspace: string; paymentId: string } | null {
  if (typeof token !== "string" || token.length !== RECEIPT_TOKEN_LENGTH) return null;
  const parts = TOKEN_SHAPE.exec(token);
  if (!parts) return null;
  const [, a, b, c, d, e, paymentId] = parts;
  return { workspace: `pilot:${a}-${b}-${c}-${d}-${e}`, paymentId: paymentId! };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/// `GET /v1/receipt?id=<payment id>` with a workspace session. The workspace is the session's own, never the request's, so
/// a payment id of another workspace finds nothing; and the role is checked here, in the handler. Answers null for any
/// other credential, as the lifted routes do.
export async function receiptRead(request: Request, url: URL, env: PeopleEnv & TenantDataEnv): Promise<Response | null> {
  if (!isShopSession(bearer(request))) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const names = [...url.searchParams.keys()];
  if (queryNamesSession(url) || names.length !== 1 || names[0] !== "id") return json({ error: "invalid_request" }, 400);
  const id = url.searchParams.get("id") ?? "";
  if (!SUBSCRIPTION_PAYMENT_ID.test(id)) return json(RECEIPT_REFUSED, 404);
  const response = await tenantCall(env, caller.shop, `/pilot/receipt?tenant=${encodeURIComponent(caller.shop)}&id=${encodeURIComponent(id)}`);
  if (response.status === 404) {
    await response.body?.cancel();
    return json(RECEIPT_REFUSED, 404);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return json({ error: "receipt_unavailable" }, 503);
  }
  const { receipt } = (await response.json()) as { receipt: ReceiptRead };
  return json({ receipt });
}
