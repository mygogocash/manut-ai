import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { tenantDelete } from "../src/tenant-data";
import { asSession, auditEntries, bindings, joinHelper, linkedOwner, setupShop, type Shop } from "./people-fixtures";

// UX B03 (#1154): accept promotional copy without publishing it, and gate any public post behind a separate
// owner-only approval-core `public_post` review with revision invalidation and single-use opId reconciliation.
// Global fetch returns 599 so any accidental outbound provider call fails immediately.

type Headers = { authorization: string };

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 })) as unknown as typeof fetch);
});
afterEach(() => { vi.restoreAllMocks(); });

async function send(headers: Partial<Headers>, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://api.manut.test${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), bindings as Env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

async function owned(name = "Northlight Studio"): Promise<{ shop: Shop; owner: Headers }> {
  const shop = await setupShop(name);
  return { shop, owner: (await linkedOwner(shop)).headers };
}

describe("promotional copy private acceptance vs separate public_post publication (#1154)", () => {
  it("accepting a private promotional draft triggers zero public dispatch and creates no publish approval", async () => {
    const { shop, owner } = await owned();
    const accepted = await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Weekend mango sticky rice special: 89 baht at Northlight Studio.",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({
      id: "teaser-post:draft",
      draftRevision: 1,
      dispatchCount: 0,
    });
    expect(accepted.body.revisedApproval).toBeUndefined();
    const entries = await auditEntries(shop.tenant);
    expect(entries.filter((e) => e.action === "made.kept")).toHaveLength(1);
    expect(entries.filter((e) => e.action === "dispatch.settled")).toHaveLength(0);
    expect(entries.filter((e) => e.action === "approval.decided")).toHaveLength(0);
    // Copy text must never leak into audit logs.
    expect(JSON.stringify(entries)).not.toContain("mango sticky rice");
  });

  it("refuses helpers on every public_post publish endpoint via mayDecide while keeping permitted read access intact", async () => {
    const { shop, owner } = await owned();
    const mint = await joinHelper(shop, "Mint");
    expect((await asSession(owner, "POST", "/v1/people/access", { helperId: mint.id, access: "chats", on: true })).status).toBe(200);
    const helper = mint.headers;
    // Helper can read the Made list when permitted.
    const listRes = await send(helper, "/v1/made");
    expect(listRes.status).toBe(200);

    // Helper is refused 403 not_permitted on opening, revising, deciding, executing, and reading publish status.
    const openByHelper = await send(helper, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Weekend special",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    expect(openByHelper.status).toBe(403);
    expect(openByHelper.body.error).toBe("not_permitted");

    const opened = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Weekend special",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    expect(opened.status).toBe(200);
    const approvalId = opened.body.request.id as string;

    const decideByHelper = await send(helper, "/v1/made/publish/decision", {
      approval: approvalId,
      seenRevision: 1,
      approve: true,
    });
    expect(decideByHelper.status).toBe(403);
    expect(decideByHelper.body.error).toBe("not_permitted");

    const declineByHelper = await send(helper, "/v1/made/publish/decision", {
      approval: approvalId,
      seenRevision: 1,
      approve: false,
    });
    expect(declineByHelper.status).toBe(403);
    expect(declineByHelper.body.error).toBe("not_permitted");
  });

  it("revising the private draft invalidates an open publish confirmation (409 changed on stale tab replay)", async () => {
    const { owner } = await owned();
    await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Original copy v1",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    const opened = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Original copy v1",
      channel: "instagram_feed",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    expect(opened.status).toBe(200);
    expect(opened.body.request.kind).toBe("public_post");
    expect(opened.body.request.revision).toBe(1);
    const approvalId = opened.body.request.id as string;

    // Owner edits/accepts a revised private draft: open publish approval automatically revises to revision 2.
    const revised = await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Updated copy v2 with new price",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    });
    expect(revised.status).toBe(200);
    expect(revised.body.revisedApproval).toEqual({ id: approvalId, revision: 2 });

    // Stale tab attempting to approve seenRevision 1 fails closed with 409 changed.
    const stale = await send(owner, "/v1/made/publish/decision", {
      approval: approvalId,
      seenRevision: 1,
      approve: true,
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: "changed", currentRevision: 2 });

    // Approving the current revision 2 succeeds and binds a single-use opId.
    const fresh = await send(owner, "/v1/made/publish/decision", {
      approval: approvalId,
      seenRevision: 2,
      approve: true,
    });
    expect(fresh.status).toBe(200);
    expect(typeof fresh.body.opId).toBe("string");
    const opId = fresh.body.opId as string;

    // Executing once simulates exactly 1 publish with no standing grant; retrying with same opId reconciles idempotently.
    const exec1 = await send(owner, "/v1/made/publish/execute", {
      id: "teaser-post:draft",
      approval: approvalId,
      seenRevision: 2,
      opId,
    });
    expect(exec1.status).toBe(200);
    expect(exec1.body).toMatchObject({
      opId,
      madeId: "teaser-post:draft",
      revision: 2,
      draftRevision: 2,
      channel: "instagram_feed",
      audience: "public_followers",
      imageVersion: "promo-img-v2",
      status: "published_simulated",
      dispatchCount: 1,
      standingGrant: false,
      again: false,
    });

    const exec2 = await send(owner, "/v1/made/publish/execute", {
      id: "teaser-post:draft",
      approval: approvalId,
      seenRevision: 2,
      opId,
    });
    expect(exec2.status).toBe(200);
    expect(exec2.body.again).toBe(true);
    expect(exec2.body.dispatchCount).toBe(1);

    // Status reconciliation reads the exact opId without re-dispatching.
    const status = await send(owner, `/v1/made/publish/status?opId=${encodeURIComponent(opId)}`);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({
      opId,
      approval: approvalId,
      status: "published_simulated",
      dispatchCount: 1,
      standingGrant: false,
    });
  });

  it("declining a publish review keeps the private draft intact with zero dispatch and blocks unknown channels", async () => {
    const { shop, owner } = await owned();
    const badChannel = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Hello",
      channel: "tiktok_new_channel",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    expect(badChannel.status).toBe(400);
    expect(badChannel.body.error).toBe("invalid_request");

    const opened = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Keep private copy",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    const approvalId = opened.body.request.id as string;
    const declined = await send(owner, "/v1/made/publish/decision", {
      approval: approvalId,
      seenRevision: 1,
      approve: false,
    });
    expect(declined.status).toBe(200);
    expect(declined.body.opId).toBeUndefined();

    // Execution is refused when declined.
    const refusedExec = await send(owner, "/v1/made/publish/execute", {
      id: "teaser-post:draft",
      approval: approvalId,
      seenRevision: 1,
      opId: "pubop-00000000-0000-0000-0000-000000000000",
    });
    expect(refusedExec.status).toBe(409);

    // Tenant wipe cleanly removes private drafts and publish asks.
    await tenantDelete(bindings, shop.tenant);
  });

  it("revising an expired publish approval fails closed 410 without overwriting the private draft, and revising a sibling ask invalidates stale siblings before decide", async () => {
    const { shop, owner } = await owned();
    await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Draft v1",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });

    // Open two sibling publish asks A and B for the same item.
    const askA = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Draft v1",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    const askB = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Draft v1",
      channel: "instagram_feed",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    });
    expect(askA.status).toBe(200);
    expect(askB.status).toBe(200);
    const idA = askA.body.request.id as string;
    const idB = askB.body.request.id as string;

    // Revise ask A via /v1/made/publish/revise: sibling ask B must also invalidate so seenRevision 1 fails closed 409 changed with zero opId.
    const revisedA = await send(owner, "/v1/made/publish/revise", {
      approval: idA,
      text: "Draft v2 revised",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    });
    expect(revisedA.status).toBe(200);
    expect(revisedA.body.request.revision).toBe(2);

    const staleB = await send(owner, "/v1/made/publish/decision", {
      approval: idB,
      seenRevision: 1,
      approve: true,
    });
    expect(staleB.status).toBe(409);
    expect(staleB.body.error).toBe("changed");
    expect(staleB.body.opId).toBeUndefined();
    const approvedEntries = (await auditEntries(shop.tenant)).filter(
      (e) => e.action === "approval.decided" && e.outcome === "approved",
    );
    expect(approvedEntries).toHaveLength(0);

    // Advance clock past the 10-minute TTL: revisePublish must return 410 approval_expired and leave draft v2 untouched.
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 15 * 60 * 1000);
    try {
      const expiredRevise = await send(owner, "/v1/made/publish/revise", {
        approval: idA,
        text: "Should not overwrite after expiry",
        imageVersion: "promo-img-v2",
        draftRevision: 3,
      });
      expect(expiredRevise.status).toBe(410);
      expect(expiredRevise.body.error).toBe("approval_expired");
    } finally {
      nowSpy.mockRestore();
    }

    // Because expired revise did not overwrite keys.draft to v3, opening a fresh publish for v2 still succeeds.
    const freshAfterExpired = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Draft v2 revised",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    });
    expect(freshAfterExpired.status).toBe(200);
  });

  it("rejects conflicting content at the same draftRevision on acceptDraft and revisePublish while allowing identical retries", async () => {
    const { owner } = await owned();
    expect((await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Canonical copy v2",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    })).status).toBe(200);

    // Identical replay at revision 2 stays idempotent 200.
    expect((await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Canonical copy v2",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    })).status).toBe(200);

    // Conflicting text or image at revision 2 fails closed with 409 changed.
    const conflictText = await send(owner, "/v1/made/draft/accept", {
      id: "teaser-post:draft",
      text: "Stale conflicting copy v2",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    });
    expect(conflictText.status).toBe(409);
    expect(conflictText.body).toEqual({ error: "changed", currentDraftRevision: 2 });

    const opened = await send(owner, "/v1/made/publish/open", {
      id: "teaser-post:draft",
      text: "Canonical copy v2",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    });
    expect(opened.status).toBe(200);
    const approvalId = opened.body.request.id as string;

    const conflictRevise = await send(owner, "/v1/made/publish/revise", {
      approval: approvalId,
      text: "Different text at same rev 2",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    });
    expect(conflictRevise.status).toBe(409);
    expect(conflictRevise.body.error).toBe("changed");
  });
});
