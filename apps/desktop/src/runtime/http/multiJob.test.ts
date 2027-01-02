// Tests for Connected runtime multi-member job reading & cascading Stop (item 385d):
// - `jobs.multi` reads `GET /v1/jobs/multi?id=...` with the viewed shop's session.
// - New app with old server (`404 not_found`) falls back cleanly to `{ plan: null, summary: null }`.
// - Malformed or cyclic payloads fail closed to `{ plan: null, summary: null }`.
// - `jobs.stop` accepts a verified multi-job `groupId` for the viewed shop and posts `{ taskId: groupId }`.
// - Helpers are refused `jobs.stop` cleanly; workspace switch drops cached multi-job groups from the prior shop.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  fakeApi,
  memoryVault,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  useMicrotaskCrypto,
  type FakeApi,
} from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");

async function startRuntime(api: FakeApi) {
  const vault = memoryVault(storedSession(NOW));
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, now: () => NOW });
  const host = new HttpHost({ session, now: () => NOW });
  const rt = new HttpRuntime(host);
  await rt.connect();
  return { rt, host };
}

describe("HttpRuntime jobs.multi and group Stop (item 385d)", () => {
  const openRuntimes: HttpRuntime[] = [];

  beforeEach(() => {
    useMicrotaskCrypto();
  });

  afterEach(() => {
    for (const rt of openRuntimes.splice(0)) rt.close();
    vi.restoreAllMocks();
    setLang("en");
  });

  it("reads a multi-member job plan via GET /v1/jobs/multi and allows stopping by verified groupId", async () => {
    const api = fakeApi();
    serveShops(api, [SHOP_A, SHOP_B], { [SHOP_A.id]: [], [SHOP_B.id]: [] });
    const stopBodies: unknown[] = [];

    api.on("GET", "/v1/jobs/multi", (req) => {
      if (req.bearer !== OWNER_A) return { status: 403, json: { error: "owner_only" } };
      return {
        status: 200,
        json: {
          plan: {
            version: 1,
            groupId: "grp-connected-1",
            stopped: false,
            parts: [
              { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running", taskId: "worker-task-ton" },
              { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
            ],
          },
          summary: {
            groupId: "grp-connected-1",
            stage: "working",
            stopped: false,
            total: 2,
            done: 0,
            running: 1,
            waiting: 1,
            failed: 0,
            blocked: 0,
            cancelled: 0,
            awaitingOwner: 0,
          },
        },
      };
    });

    api.on("POST", "/v1/jobs/stop", (req) => {
      if (req.bearer !== OWNER_A) return { status: 403, json: { error: "owner_only" } };
      stopBodies.push(req.body);
      return {
        status: 200,
        json: {
          taskId: "grp-connected-1",
          groupId: "grp-connected-1",
          cancelledParts: ["prices", "post"],
          cancelledTasks: ["worker-task-ton"],
          superseded: 0,
        },
      };
    });

    const { rt } = await startRuntime(api);
    openRuntimes.push(rt);

    const read = await rt.request("jobs.multi", { job: "worker-task-ton" });
    expect(read.plan?.groupId).toBe("grp-connected-1");
    expect(read.plan?.parts).toHaveLength(2);
    expect(read.summary?.stage).toBe("working");

    const stopped = await rt.request("jobs.stop", { job: "grp-connected-1" });
    expect(stopped).toEqual({ job: "grp-connected-1", already: false });
    expect(stopBodies).toEqual([{ taskId: "grp-connected-1" }]);

    // Switching to Shop B (helper) refuses Stop on Shop A's groupId (cannot leak across shops).
    await rt.request("shops.switch", { shop: SHOP_B.id });
    await expect(rt.request("jobs.stop", { job: "grp-connected-1" })).rejects.toMatchObject({ code: "owner_only" });
  });

  it("falls back cleanly to null on an older server returning 404 and fails closed on malformed plans", async () => {
    const api = fakeApi();
    serveShops(api, [SHOP_A], { [SHOP_A.id]: [] });
    let mode: "old_404" | "malformed" = "old_404";

    api.on("GET", "/v1/jobs/multi", () => {
      if (mode === "old_404") return { status: 404, json: { error: "not_found" } };
      return {
        status: 200,
        json: {
          plan: {
            version: 99,
            groupId: "grp-bad",
            stopped: false,
            parts: [{ partId: "a", member: "ton", title: "Bad", dependsOn: ["a"], status: "running" }],
          },
          summary: null,
        },
      };
    });

    const { rt } = await startRuntime(api);
    openRuntimes.push(rt);

    expect(await rt.request("jobs.multi", { job: "worker-task-old" })).toEqual({ plan: null, summary: null });

    mode = "malformed";
    expect(await rt.request("jobs.multi", { job: "worker-task-bad" })).toEqual({ plan: null, summary: null });
    // Unverified groupId is never accepted by jobs.stop.
    await expect(rt.request("jobs.stop", { job: "grp-bad" })).rejects.toMatchObject({ code: "not_found" });
  });
});
