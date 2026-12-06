/// A signed-in person's workspace notifications (item 349; docs/pilot-api.md, "Workspace notifications"): their device's
/// registration and their settings, from their own shop session. The pushes themselves are the workspace object's
/// (workspace-push.ts).
///
/// - `GET /v1/notify`: the person's settings (`on`, `quietHours`, `timeZone`), what this device has registered
///   (`device.web`, `device.apns`), what this deploy can send (`available.webPush`, the push key's public half a browser
///   subscribes with, or null; `available.apns`, "on" or "off"), and the kinds this person hears of (`kinds`).
/// - `PUT /v1/notify/prefs` with `{ on }` or `{ on, quietHours: { start, end } }`: the person's settings.
/// - `POST /v1/notify/device` with `{ web?, apns? }`: this device's Web Push subscription (`{ endpoint, p256dh, auth }`)
///   and its APNs device token (`{ token, env }`), each null to remove it.
/// - `POST /v1/notify/device/remove` with `{}`: this device's registration forgotten, as signing out does by itself.
///
/// The shop, the role and the person come from the session alone (`callerOf`), and only a shop session, an owner's
/// (`mos1.`) or a helper's (`mhs1.`), registers: a registration is kept under that session's hash and lives as long as
/// it does, so it goes when the person signs out of the device. The shop's own session, the desktop's, has the relay for
/// its pushes, and is told 403 `not_a_shop_session`. Order: who is asking (401 or 503), the credential's kind (403), the
/// method (405), the query (400), the body (400). The owner and each helper reach their own settings and their own
/// device only.

import { sha256Hex } from "./auth";
import { apnsConfig, type ApnsBindings } from "./apns";
import { readJsonBody } from "./body";
import { bearer, callerOf, hasExactly, type PeopleEnv } from "./people";
import { tenantCall } from "./tenant-data";
import { type WebPushEnv, webPushKey } from "./web-push";
import { kindsFor } from "./workspace-push";

export const NOTIFY_PATHS = ["/v1/notify", "/v1/notify/prefs", "/v1/notify/device", "/v1/notify/device/remove"] as const;

export type NotifyEnv = PeopleEnv & WebPushEnv & ApnsBindings;

const MAX_BODY_BYTES = 8 * 1024;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The route, or null for any other path.
export async function notifyRoute(request: Request, url: URL, env: NotifyEnv): Promise<Response | null> {
  if (!(NOTIFY_PATHS as readonly string[]).includes(url.pathname)) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role === "owner" && caller.accountId === undefined) return json({ error: "not_a_shop_session" }, 403);
  const method = url.pathname === "/v1/notify" ? "GET" : url.pathname === "/v1/notify/prefs" ? "PUT" : "POST";
  if (request.method !== method) return json({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  const person = caller.role === "owner" ? `owner:${caller.accountId}` : `helper:${caller.helperId}`;
  const tokenHash = await sha256Hex(bearer(request));
  let body: Record<string, unknown> = {};
  let path = "/notify/read";
  if (method !== "GET") {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    if (!isRecord(parsed.value)) return json({ error: "invalid_request" }, 400);
    body = parsed.value;
    if (url.pathname === "/v1/notify/prefs") {
      if (!hasExactly(body, ["on"]) && !hasExactly(body, ["on", "quietHours"])) return json({ error: "invalid_request" }, 400);
      path = "/notify/prefs";
    } else if (url.pathname === "/v1/notify/device") {
      const names = Object.keys(body);
      if (names.length === 0 || !names.every((name) => name === "web" || name === "apns")) {
        return json({ error: "invalid_request" }, 400);
      }
      body = { ...body, role: caller.role };
      path = "/notify/device";
    } else {
      if (!hasExactly(body, [])) return json({ error: "invalid_request" }, 400);
      path = "/notify/device/remove";
    }
  }
  try {
    const response = await tenantCall(env, caller.shop, path, { method: "POST",
      headers: { "content-type": "application/json", "x-notify": "1" },
      body: JSON.stringify({ ...body, tenant: caller.shop, tokenHash, person }) });
    if (response.status === 400 || response.status === 401) {
      await response.body?.cancel();
      return json({ error: response.status === 400 ? "invalid_request" : "unauthorized" }, response.status);
    }
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "notify_unavailable" }, 503);
    }
    const answer = (await response.json()) as Record<string, unknown>;
    if (path === "/notify/device/remove") return json(answer);
    return json({ ...answer, available: { webPush: webPushKey(env), apns: apnsConfig(env) !== null ? "on" : "off" },
      kinds: kindsFor(caller.role) });
  } catch {
    return json({ error: "notify_unavailable" }, 503);
  }
}
