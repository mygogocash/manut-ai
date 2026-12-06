/// `GET /v1/feed?before=&limit=`: Manut's update feed for a shop session (item 333a; docs/pilot-api.md, "Manut's updates"),
/// newest first. The posts are update-store.ts's; this is who may read which.
///
/// The path is the live feed's (feed.ts), whose socket says that something changed and this read says what. A request that
/// asks for a socket in any way (an `Upgrade` header, or any `Sec-WebSocket-Protocol`, which is where a ticket travels) is
/// always the socket's, so a ticket is still spent by any request that carries one and this read never sees one.
///
/// The shop and the role come from the session alone (`callerOf`), in the order the budget's read keeps: who is asking
/// (401 or 503), then the method (405), then the query (400: only `before` and `limit`, so a shop, a tenant or a role is
/// refused), then the shop. A helper reads only the posts about what the owner lets them see (`AUDIENCE`), so a helper
/// with no switch on reads none of the owner's news, and an empty page is all they learn.

import { callerOf, queryNamesSession, readShop, type PeopleEnv } from "./people";
import { tenantCall } from "./tenant-data";
import { pageOf } from "./update-store";

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/// Whether a request to the feed's path asks for its socket rather than its posts.
export function asksForSocket(request: Request): boolean {
  return request.headers.has("upgrade") || request.headers.has("sec-websocket-protocol");
}

export async function readUpdates(request: Request, url: URL, env: PeopleEnv): Promise<Response> {
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const names = [...url.searchParams.keys()];
  if (queryNamesSession(url) || names.some((name) => name !== "before" && name !== "limit") ||
      new Set(names).size !== names.length) {
    return json({ error: "invalid_request" }, 400);
  }
  const page = pageOf(url);
  if (!page) return json({ error: "invalid_request" }, 400);
  try {
    // A feed is a pilot shop's: a person's own sign-in acts for their own tenant, which has none.
    const shop = await readShop(env, caller.shop);
    if (!shop) return json({ error: "not_found" }, 404);
    const query = new URLSearchParams({ tenant: shop.tenant, role: caller.role, limit: String(page.limit) });
    if (page.before !== null) query.set("before", page.before);
    if (caller.role === "helper") {
      query.set("sales", caller.sees.sales ? "1" : "0");
      query.set("chats", caller.sees.chats ? "1" : "0");
    }
    const response = await tenantCall(env, shop.tenant, `/updates?${query.toString()}`);
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "updates_unavailable" }, 503);
    }
    return json(await response.json());
  } catch {
    return json({ error: "updates_unavailable" }, 503);
  }
}
