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

  it("reads a multi-member job plan via GET /v1/jobs/multi, enforces cross-shop Stop isolation, and clears cache on sign-out", async () => {
    const api = fakeApi();
    const SHOP_C = { id: "pilot:shop-c", name: "Cedar Roasters", ownerName: "Fon", role: "owner" as const };
    serveShops(api, [SHOP_A, SHOP_B, SHOP_C], { [SHOP_A.id]: [], [SHOP_B.id]: [], [SHOP_C.id]: [] });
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
              { partId: "prices", member: "ton", title: "the prices for 081-234-5678", dependsOn: [], status: "running", taskId: "worker-task-ton" },
              { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting", reason: "Provider:502" },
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

    const { rt, host } = await startRuntime(api);
    openRuntimes.push(rt);

    const read = await rt.request("jobs.multi", { job: "worker-task-ton" });
    expect(read.plan?.groupId).toBe("grp-connected-1");
    expect(read.plan?.parts).toHaveLength(2);
    expect(read.plan?.parts[0]?.title).not.toContain("081-234-5678");
    expect(read.plan?.parts[1]?.reason).toBeUndefined();
    expect(read.summary?.stage).toBe("working");

    const stopped = await rt.request("jobs.stop", { job: "grp-connected-1" });
    expect(stopped).toEqual({ job: "grp-connected-1", already: false });
    expect(stopBodies).toEqual([{ taskId: "grp-connected-1" }]);

    // Switching to another OWNED shop (Shop C) refuses Stop for Shop A's groupId (owner-to-owner isolation).
    await rt.request("shops.switch", { shop: SHOP_C.id });
    await expect(rt.request("jobs.stop", { job: "grp-connected-1" })).rejects.toMatchObject({ code: "not_found" });

    // Switching to Shop B (helper) refuses Stop with owner_only.
    await rt.request("shops.switch", { shop: SHOP_B.id });
    await expect(rt.request("jobs.stop", { job: "grp-connected-1" })).rejects.toMatchObject({ code: "owner_only" });

    // Signing out clears knownMultiGroups completely so a fresh sign-in cannot stop a prior session's cached group.
    await rt.request("shops.switch", { shop: SHOP_A.id });
    await (host as unknown as { session: ApiSession }).session.signOut();
    expect((host as unknown as { knownMultiGroups: Map<string, Set<string>> }).knownMultiGroups.size).toBe(0);
  });

  it("falls back cleanly to null on 404, fails closed on malformed/contradictory plans, and throws on transient 503", async () => {
    const api = fakeApi();
    serveShops(api, [SHOP_A], { [SHOP_A.id]: [] });
    let mode: "old_404" | "malformed" | "contradictory" | "transient_503" = "old_404";

    api.on("GET", "/v1/jobs/multi", () => {
      if (mode === "old_404") return { status: 404, json: { error: "not_found" } };
      if (mode === "transient_503") return { status: 503, json: { error: "task_unavailable" } };
      if (mode === "contradictory") {
        return {
          status: 200,
          json: {
            plan: {
              version: 1,
              groupId: "grp-contra",
              stopped: true,
              parts: [{ partId: "a", member: "ton", title: "Work", dependsOn: [], status: "running" }],
            },
            summary: null,
          },
        };
      }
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
    await expect(rt.request("jobs.stop", { job: "grp-bad" })).rejects.toMatchObject({ code: "not_found" });

    mode = "contradictory";
    expect(await rt.request("jobs.multi", { job: "worker-task-contra" })).toEqual({ plan: null, summary: null });

    mode = "transient_503";
    await expect(rt.request("jobs.multi", { job: "worker-task-503" })).rejects.toMatchObject({ code: "unavailable" });
  });
});
