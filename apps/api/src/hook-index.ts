import { DurableObject } from "cloudflare:workers";
import { HOOK_ID } from "./hooks";

/// The one index of webhook addresses that hold a claim (item 109a), named HOOK_INDEX_NAME. Durable Objects cannot be
/// listed and nothing else names every address, so without it no operator route could reach them all after a rotation of
/// the vault's key. With it, `POST /v1/admin/hooks/reseal` (hooks-reseal.ts) walks them a page at a time, has each seal
/// its secret again, and says when nothing needs the previous key.
///
/// It keeps each address's id, as `addr:<id>`, and nothing else: no host id, so no address is tied to a Mac (threat model
/// RT-2), no kind and no secret. An address adds itself before it writes its claim and takes itself out when it forgets
/// it (hook-object.ts). One left in after a removal that failed holds no claim, and takes itself out when the walk reaches
/// it (hook-object.ts `resealNow`, item 109b); the walk itself removes nothing. It logs nothing, and only this Worker's own
/// code reaches it.

export const HOOK_INDEX_NAME = "hooks";

function empty(status: number): Response {
  return new Response(null, { status });
}

export class HookIndexObject extends DurableObject {
  /// The most ids one page of the walk reads, and one request adds or takes out. Small, so one page of the walk makes
  /// few calls; static so tests can shorten it.
  static pageSize = 40;

  /// `PUT` and `DELETE` with `{ ids }` add ids or take them out; `GET`, with `after` in the query, reads a page.
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/addresses") return empty(404);
    if (request.method === "GET") return this.page(url.searchParams.get("after"));
    if (request.method !== "PUT" && request.method !== "DELETE") return empty(405);
    const ids = idsOf(await request.json().catch(() => null));
    if (ids === null) return empty(400);
    const keys = ids.map((id) => `addr:${id}`);
    if (request.method === "PUT") await this.ctx.storage.put(Object.fromEntries(keys.map((key) => [key, 1])));
    else await this.ctx.storage.delete(keys);
    return empty(200);
  }

  /// The ids after `after` in the index's order, a page of them, and the id to go on after, or null when this page was
  /// the last one.
  private async page(after: string | null): Promise<Response> {
    if (after !== null && !HOOK_ID.test(after)) return empty(400);
    const size = HookIndexObject.pageSize;
    const listed = await this.ctx.storage.list({ prefix: "addr:", limit: size, ...(after === null ? {} : { startAfter: `addr:${after}` }) });
    const ids = [...listed.keys()].map((key) => key.slice("addr:".length));
    return Response.json({ ids, next: ids.length === size ? ids[ids.length - 1] : null });
  }
}

/// The ids of an add or a take-out: one page at most, each an address's id.
function idsOf(body: unknown): string[] | null {
  const ids = body !== null && typeof body === "object" ? (body as { ids?: unknown }).ids : undefined;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > HookIndexObject.pageSize) return null;
  return ids.every((id): id is string => typeof id === "string" && HOOK_ID.test(id)) ? ids : null;
}
