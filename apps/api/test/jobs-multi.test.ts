import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MultiJobPlan, MultiJobSummary } from "../../../packages/team-mail/src/multiJob";
import type { Env } from "../src/index";
import type { JobFlags } from "../src/job-flow";
import { jobsMultiRoute } from "../src/jobs-multi";
import { standInProvider } from "../src/model-provider";
import { credStub, tenantCall } from "../src/tenant-data";
import { runMultiMemberJob } from "../src/workers";
import {
  asSession,
  bindings,
  joinHelper,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  signIn,
} from "./people-fixtures";

// Item 385d screen read route (`GET /v1/jobs/multi?id=<taskOrGroupId>`):
// - Reads a shop's multi-member job plan by groupId or any child taskId.
// - Enforces session auth, helper `"chats"` access (matching `GET /v1/tasks`), cross-shop isolation,
//   strict query validation, fail-closed 503 on TenantObject failures, and defense-in-depth title/reason sanitization.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const flagsOn: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;
const CUSTOMER = `U${"d".repeat(32)}`;

type MultiJobBody = { plan?: MultiJobPlan | null; summary?: MultiJobSummary | null; error?: string };

beforeEach(async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }),
  );
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function customerWrites(shop: { tenant: string; connectionId: string }, text: string): Promise<string> {
  const response = await tenantCall(bindings, shop.tenant, "/pilot/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({
      tenant: shop.tenant,
      connectionId: shop.connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text }],
    }),
  });
  expect(response.status).toBe(200);
  const { created } = await response.json<{ created: { id: string }[] }>();
  return created[0]!.id;
}

describe("GET /v1/jobs/multi (item 385d screen read route)", () => {
  it("returns the projected plan and summary by groupId or child taskId, and null for non-multi tasks", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);

    const ran = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shop.tenant,
        groupId: "grp-read-385d",
        startedBy: OPS,
        parts: [
          { partId: "ton-prices", member: "ton", title: "the prices", job: { kind: "daily_summary" } },
          {
            partId: "pim-post",
            member: "pim",
            title: "Promo post",
            job: { kind: "post", topic: "weekend special" },
            dependsOn: ["ton-prices"],
          },
        ],
      },
      { flags: flagsOn, provider: standInProvider() },
    );
    expect(ran.ok).toBe(true);
    if (!ran.ok) return;
    const childTaskId = ran.plan.parts.find((p) => p.partId === "pim-post")?.taskId;
    expect(childTaskId).toBeTruthy();

    const byGroup = await asSession<MultiJobBody>(owner.headers, "GET", "/v1/jobs/multi?id=grp-read-385d");
    expect(byGroup.status).toBe(200);
    const directRes = await jobsMultiRoute(
      new Request("https://api.manut.test/v1/jobs/multi?id=grp-read-385d", { method: "GET", headers: owner.headers }),
      new URL("https://api.manut.test/v1/jobs/multi?id=grp-read-385d"),
      bindings,
    );
    expect(directRes?.headers.get("cache-control")).toBe("no-store");
    expect(byGroup.body.plan?.groupId).toBe("grp-read-385d");
    expect(byGroup.body.plan?.parts.map((p) => [p.partId, p.status])).toEqual([
      ["ton-prices", "done"],
      ["pim-post", "done"],
    ]);
    expect(byGroup.body.summary).toMatchObject({ groupId: "grp-read-385d", stage: "done", done: 2, total: 2 });

    const byChild = await asSession<MultiJobBody>(
      owner.headers,
      "GET",
      `/v1/jobs/multi?id=${encodeURIComponent(childTaskId!)}`,
    );
    expect(byChild.status).toBe(200);
    expect(byChild.body.plan?.groupId).toBe("grp-read-385d");
    expect(byChild.body.summary?.done).toBe(2);

    const unknown = await asSession<MultiJobBody>(owner.headers, "GET", "/v1/jobs/multi?id=worker-task-plain");
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ plan: null, summary: null });
  });

  it("reports failed upstream and transitively blocked downstream parts accurately for the desk screen", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);
    const messageId = await customerWrites(shop, "Are you open tonight?");
    // Revoke LINE connection so Nam's reply part fails deterministically.
    const revoked = await credStub(bindings, shop.tenant).fetch(
      new Request(`https://cred/connections/${encodeURIComponent(shop.connectionId)}`, {
        method: "DELETE",
        headers: { "x-tenant": shop.tenant },
      }),
    );
    expect(revoked.status).toBe(200);

    const ran = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shop.tenant,
        groupId: "grp-blocked-385d",
        startedBy: OPS,
        parts: [
          { partId: "nam-reply", member: "nam", title: "Customer reply", job: { kind: "reply", messageId } },
          {
            partId: "pim-post",
            member: "pim",
            title: "Follow-up post",
            job: { kind: "post", topic: "hours" },
            dependsOn: ["nam-reply"],
          },
          {
            partId: "ton-recap",
            member: "ton",
            title: "Daily recap",
            job: { kind: "daily_summary" },
            dependsOn: ["pim-post"],
          },
        ],
      },
      { flags: flagsOn, provider: standInProvider() },
    );
    expect(ran.ok).toBe(true);

    const res = await asSession<MultiJobBody>(owner.headers, "GET", "/v1/jobs/multi?id=grp-blocked-385d");
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({ stage: "failed", failed: 1, blocked: 2, done: 0 });
    expect(res.body.plan?.parts.find((p) => p.partId === "pim-post")).toMatchObject({
      status: "blocked",
      blockedBy: "nam-reply",
      reason: "dependency_failed",
    });
    expect(res.body.plan?.parts.find((p) => p.partId === "ton-recap")).toMatchObject({
      status: "blocked",
      blockedBy: "nam-reply",
      reason: "dependency_failed",
    });
  });

  it("enforces cross-shop isolation, helper chats access, auth, method, and query validation", async () => {
    const shopA = await setupShop("Shop A");
    const ownerA = await linkedOwner(shopA);
    await shopConsents(shopA.tenant);

    const shopB = await setupShop("Shop B");
    const ownerB = await linkedOwner(shopB);

    const ran = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shopA.tenant,
        groupId: "grp-secret-shop-a",
        startedBy: OPS,
        parts: [
          { partId: "ton-a", member: "ton", title: "Shop A summary", job: { kind: "daily_summary" } },
          { partId: "pim-a", member: "pim", title: "Shop A post", job: { kind: "post", topic: "promo" }, dependsOn: ["ton-a"] },
        ],
      },
      { flags: flagsOn, provider: standInProvider() },
    );
    expect(ran.ok).toBe(true);
    if (!ran.ok) return;
    const childTaskA = ran.plan.parts.find((p) => p.partId === "pim-a")!.taskId!;

    // Shop B owner cannot read Shop A's groupId or child taskId.
    const crossGroup = await asSession<MultiJobBody>(ownerB.headers, "GET", "/v1/jobs/multi?id=grp-secret-shop-a");
    expect(crossGroup.status).toBe(200);
    expect(crossGroup.body).toEqual({ plan: null, summary: null });

    const crossChild = await asSession<MultiJobBody>(
      ownerB.headers,
      "GET",
      `/v1/jobs/multi?id=${encodeURIComponent(childTaskA)}`,
    );
    expect(crossChild.status).toBe(200);
    expect(crossChild.body).toEqual({ plan: null, summary: null });

    // Helper without `chats` access is refused 403; once granted `chats`, helper can read.
    const helper = await joinHelper(shopA);
    const deniedHelper = await asSession<MultiJobBody>(helper.headers, "GET", "/v1/jobs/multi?id=grp-secret-shop-a");
    expect(deniedHelper.status).toBe(403);
    expect(deniedHelper.body.error).toBe("owner_only");

    expect(
      (await asSession(ownerA.headers, "POST", "/v1/people/access", { helperId: helper.id, access: "chats", on: true }))
        .status,
    ).toBe(200);
    const allowedHelper = await asSession<MultiJobBody>(helper.headers, "GET", "/v1/jobs/multi?id=grp-secret-shop-a");
    expect(allowedHelper.status).toBe(200);
    expect(allowedHelper.body.plan?.groupId).toBe("grp-secret-shop-a");

    // Unauthenticated, personal non-shop sign-in, wrong method, and invalid query params fail closed.
    const unauth = await asSession<MultiJobBody>({}, "GET", "/v1/jobs/multi?id=grp-secret-shop-a");
    expect(unauth.status).toBe(401);

    const personal = await signIn("solo-385d@example.test");
    const soloRes = await asSession<MultiJobBody>(
      { authorization: `Bearer ${personal.accessToken}` },
      "GET",
      "/v1/jobs/multi?id=grp-secret-shop-a",
    );
    expect(soloRes.status).toBe(404);

    const badMethod = await asSession<MultiJobBody>(ownerA.headers, "POST", "/v1/jobs/multi?id=grp-secret-shop-a", {});
    expect(badMethod.status).toBe(405);

    for (const badPath of [
      "/v1/jobs/multi",
      "/v1/jobs/multi?id=",
      "/v1/jobs/multi?id=a&id=b",
      "/v1/jobs/multi?id=grp-secret-shop-a&extra=1",
      "/v1/jobs/multi?id=grp-secret-shop-a&tenant=other",
      `/v1/jobs/multi?id=${"a".repeat(513)}`,
    ]) {
      const res = await asSession<MultiJobBody>(ownerA.headers, "GET", badPath);
      expect(res.status, badPath).toBe(400);
    }
  });

  it("fails closed 503 when TenantObject lookup fails and sanitizes titles/reasons on projection", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);

    const interceptTenant = (onLookup: () => Promise<Response>): DurableObjectNamespace =>
      new Proxy(bindings.TENANT, {
        get(target, prop) {
          if (prop === "get") {
            return (id: DurableObjectId) => {
              const real = target.get(id);
              return new Proxy(real, {
                get(stubTarget, stubProp) {
                  if (stubProp === "fetch") {
                    return (input: RequestInfo | URL, init?: RequestInit) => {
                      const req = input instanceof Request ? input : new Request(input, init);
                      if (new URL(req.url).pathname === "/multi-job/lookup") return onLookup();
                      return stubTarget.fetch(input, init);
                    };
                  }
                  const val: unknown = Reflect.get(stubTarget, stubProp);
                  return typeof val === "function" ? (val as (...args: unknown[]) => unknown).bind(stubTarget) : val;
                },
              });
            };
          }
          const val: unknown = Reflect.get(target, prop);
          return typeof val === "function" ? (val as (...args: unknown[]) => unknown).bind(target) : val;
        },
      });

    const brokenTenantEnv = {
      ...bindings,
      TENANT: interceptTenant(() => Promise.resolve(new Response("boom", { status: 500 }))),
    };

    const req = new Request("https://api.manut.test/v1/jobs/multi?id=grp-fail-503", {
      method: "GET",
      headers: owner.headers,
    });
    const res = await jobsMultiRoute(req, new URL(req.url), brokenTenantEnv);
    expect(res?.status).toBe(503);
    expect(await res?.json()).toEqual({ error: "task_unavailable" });

    // Even if a stored plan carries a raw free-text reason, secret-shaped code, or unmasked token/phone, projection strips/masks it.
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const ghToken = ["ghp", "1234567890abcdef1234567890abcdef1234"].join("_");
    const dirtyEnv = {
      ...bindings,
      TENANT: interceptTenant(() => {
        const dirtyPlan: MultiJobPlan = {
          version: 1,
          groupId: "grp-dirty",
          stopped: false,
          stopReason: "Provider:502",
          parts: [
            {
              partId: "p1",
              member: "ton",
              title: `Call 081-234-5678 with ${syntheticKey}`,
              dependsOn: [],
              status: "failed",
              reason: syntheticKey,
            },
            {
              partId: "p2",
              member: "pim",
              title: "Second part",
              dependsOn: ["p1"],
              status: "blocked",
              blockedBy: "p1",
              reason: ghToken,
            },
          ],
        };
        return Promise.resolve(Response.json({ groupId: "grp-dirty", plan: dirtyPlan }));
      }),
    };

    const cleanReq = new Request("https://api.manut.test/v1/jobs/multi?id=grp-dirty", {
      method: "GET",
      headers: owner.headers,
    });
    const cleanRes = await jobsMultiRoute(cleanReq, new URL(cleanReq.url), dirtyEnv);
    expect(cleanRes?.status).toBe(200);
    const cleanBody = await cleanRes!.json<MultiJobBody>();
    expect(cleanBody.plan?.parts[0]?.title).not.toContain("081-234-5678");
    expect(cleanBody.plan?.parts[0]?.title).not.toContain(syntheticKey);
    expect(cleanBody.plan?.parts[0]?.reason).toBeUndefined();
    expect(cleanBody.plan?.parts[1]?.reason).toBeUndefined();
    expect(cleanBody.plan?.stopReason).toBeUndefined();

    // Contradictory stored plan (`stopped: true` with a `running` part) fails closed 503.
    const contradictoryEnv = {
      ...bindings,
      TENANT: interceptTenant(() =>
        Promise.resolve(
          Response.json({
            groupId: "grp-bad",
            plan: {
              version: 1,
              groupId: "grp-bad",
              stopped: true,
              parts: [{ partId: "p1", member: "ton", title: "Work", dependsOn: [], status: "running" }],
            },
          }),
        ),
      ),
    };
    const badRes = await jobsMultiRoute(
      new Request("https://api.manut.test/v1/jobs/multi?id=grp-bad", { method: "GET", headers: owner.headers }),
      new URL("https://api.manut.test/v1/jobs/multi?id=grp-bad"),
      contradictoryEnv,
    );
    expect(badRes?.status).toBe(503);
    expect(await badRes?.json()).toEqual({ error: "task_unavailable" });
  });
});
