import { runInDurableObject } from "cloudflare:test";
import { templates } from "@manut/shop-templates";
import { beforeEach, describe, expect, it } from "vitest";
import type { ApprovalRecord, ApprovalRequest } from "@manut/approval-core";
import { tenantStub } from "../src/tenant-data";
import { admin, asSession, auditEntries, bindings, forgetTodaysMakes, joinHelper, linkedOwner, setupShop, signIn } from "./people-fixtures";

// Item 237e: the AI team's members are templates the owner adds, not made for them. A shop its owner makes starts with no
// member on (template or none), the owner adds each from its template (`POST /v1/team/add`), and removes one again only
// through the shared removal approval (`/v1/team/removal`, `/removal/decision`, `/v1/team/remove`), which names the exact
// member, settles once and is consumed with the removal. A shop that already has its members keeps them.

type Headers = { authorization: string };
type Team = { paused: boolean; since: string | null; members: string[] };
type Stored = { owner: string; record: ApprovalRecord; consumedAt?: number };

beforeEach(forgetTodaysMakes);

/// A shop the person makes in the app, with its owner session.
async function ownShop(template: string | null = null): Promise<{ tenant: string; owner: Headers }> {
  const made = await asSession<{ shop: { id: string }; session: { accessToken: string } }>((await signIn()).headers, "POST",
    "/v1/shops/new", { name: `Shop ${crypto.randomUUID().slice(0, 6)}`, ownerName: "Dao", template });
  expect(made.status).toBe(201);
  return { tenant: made.body.shop.id, owner: { authorization: `Bearer ${made.body.session.accessToken}` } };
}

const teamOf = async (owner: Headers) => (await asSession<{ team: Team }>(owner, "GET", "/v1/routines")).body.team;
const add = (owner: Headers, member: unknown) => asSession<{ team: Team; error?: string }>(owner, "POST", "/v1/team/add", { member });
async function open(owner: Headers, member: string): Promise<ApprovalRequest> {
  const answer = await asSession<{ request: ApprovalRequest }>(owner, "POST", "/v1/team/removal", { member });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.request;
}
const settle = (owner: Headers, ask: ApprovalRequest, approve = true) =>
  asSession(owner, "POST", "/v1/team/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve });
const remove = (owner: Headers, member: string, approval: string) =>
  asSession<{ team: Team; error?: string }>(owner, "POST", "/v1/team/remove", { member, approval });

describe("237e: members are added from templates", () => {
  it.each([...templates().map((template) => template.id), null])(
    "starts a shop its owner makes from template %s with no member on, its routines kept", async (template) => {
      const shop = await ownShop(template);
      expect(await teamOf(shop.owner)).toEqual({ paused: false, since: null, members: [], names: {}, faceRevs: {}, jobs: "safe_point" });
      const routines = await asSession<{ routines: unknown[] }>(shop.owner, "GET", "/v1/routines");
      expect(routines.body.routines).toHaveLength(templates().find((one) => one.id === template)?.routines.length ?? 0);
    });

  it("adds each member once, in the roster's order, and logs it by the member's id", async () => {
    const shop = await ownShop("food");
    expect(await add(shop.owner, "ton")).toEqual({ status: 200, body: { team: { paused: false, since: null, members: ["ton"], names: {}, faceRevs: {}, jobs: "safe_point" } } });
    expect((await add(shop.owner, "nam")).body.team.members).toEqual(["nam", "ton"]);
    expect(await add(shop.owner, "nam")).toEqual({ status: 409, body: { error: "already_on" } });
    expect(await teamOf(shop.owner)).toMatchObject({ members: ["nam", "ton"] });
    const added = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "team.member_added");
    expect(added.map((entry) => entry.subject)).toEqual([{ memberId: "nam" }, { memberId: "ton" }]);
  });

  it("refuses a member that is not one of the templates, or a body with more in it", async () => {
    const shop = await ownShop();
    for (const member of ["kit", "buddy", "NAM", "", 1, null]) {
      expect((await add(shop.owner, member)).status, JSON.stringify(member)).toBe(400);
    }
    expect((await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", tenant: shop.tenant })).status).toBe(400);
    expect((await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", extra: 1 })).status).toBe(400);
    expect(await teamOf(shop.owner)).toMatchObject({ members: [] });
  });

  it("keeps the members of a shop that already has them", async () => {
    // An operator's shop keeps every worker on, as before, and a template applied later leaves its members alone.
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    expect(await teamOf(owner.headers)).toMatchObject({ members: ["nam", "pim", "ton"] });
    expect(await add(owner.headers, "pim")).toEqual({ status: 409, body: { error: "already_on" } });
    const made = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", { name: "Khao", ownerName: "Fon", template: "food" });
    const read = await admin<{ team: Team }>("GET", `/v1/admin/routines?tenant=${encodeURIComponent(made.body.tenant)}`);
    expect(read.body.team.members).toEqual(["nam", "ton"]);
  });

  it("refuses a helper, and has no operator route", async () => {
    const shop = await setupShop();
    const helper = await joinHelper(shop);
    expect(await asSession(helper.headers, "POST", "/v1/team/add", { member: "nam" }))
      .toEqual({ status: 403, body: { error: "owner_only" } });
    expect(await asSession(helper.headers, "POST", "/v1/team/removal", { member: "nam" }))
      .toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await admin("POST", "/v1/admin/team/add", { tenant: shop.tenant, member: "nam" })).status).not.toBe(200);
  });
});

describe("237e: a member is removed only through the shared removal approval", () => {
  it("names the exact member, settles once, removes once, and keeps the member's routines", async () => {
    const shop = await ownShop("food");
    await add(shop.owner, "nam");
    await add(shop.owner, "ton");
    expect((await asSession(shop.owner, "POST", "/v1/team/remove", { member: "ton" })).status).toBe(400);
    const ask = await open(shop.owner, "ton");
    expect(ask).toMatchObject({ kind: "command", revision: 1,
      detail: { action: "team.member.remove", tenant: shop.tenant, memberId: "ton", name: "Ton" } });
    expect(ask.options.map((option) => [option.id, option.effect])).toEqual([["remove", "approve"], ["keep", "decline"]]);
    expect(await remove(shop.owner, "ton", ask.id)).toEqual({ status: 409, body: { error: "approval_required" } });
    expect((await settle(shop.owner, ask)).status).toBe(200);
    expect((await settle(shop.owner, ask, false)).status).toBe(409);
    // A yes for Ton removes Ton and nobody else.
    expect(await remove(shop.owner, "nam", ask.id)).toEqual({ status: 409, body: { error: "approval_mismatch" } });
    expect(await remove(shop.owner, "ton", ask.id)).toEqual({ status: 200,
      body: { team: { paused: false, since: null, members: ["nam"], names: {}, faceRevs: {}, jobs: "safe_point" } } });
    expect(await remove(shop.owner, "ton", ask.id)).toEqual({ status: 409, body: { error: "approval_consumed" } });
    const routines = await asSession<{ routines: { member: string }[] }>(shop.owner, "GET", "/v1/routines");
    expect(routines.body.routines.filter((routine) => routine.member === "ton").length).toBeGreaterThan(0);
    const removed = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "team.member_removed");
    expect(removed.map((entry) => entry.subject)).toEqual([{ memberId: "ton" }]);
    // Added again from its template, it is on again.
    expect((await add(shop.owner, "ton")).body.team.members).toEqual(["nam", "ton"]);
  });

  it("removes nothing on a no, an expired ask, or for a member not on the team", async () => {
    const shop = await ownShop();
    expect(await asSession(shop.owner, "POST", "/v1/team/removal", { member: "pim" }))
      .toEqual({ status: 404, body: { error: "not_on_team" } });
    await add(shop.owner, "pim");
    const declined = await open(shop.owner, "pim");
    expect((await settle(shop.owner, declined, false)).status).toBe(200);
    expect(await remove(shop.owner, "pim", declined.id)).toEqual({ status: 409, body: { error: "approval_declined" } });
    const late = await open(shop.owner, "pim");
    expect((await settle(shop.owner, late)).status).toBe(200);
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const key = `member-removal:${encodeURIComponent(shop.tenant)}:${late.id}`;
      const stored = (await state.storage.get<Stored>(key))!;
      await state.storage.put(key, { ...stored, record: { ...stored.record,
        request: { ...stored.record.request, expiresAt: Date.now() - 1 } } });
    });
    expect(await remove(shop.owner, "pim", late.id)).toEqual({ status: 410, body: { error: "approval_expired" } });
    expect(await teamOf(shop.owner)).toMatchObject({ members: ["pim"] });
  });

  it("removes a member of a shop kept from before, leaving the others on", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const ask = await open(owner.headers, "pim");
    expect((await settle(owner.headers, ask)).status).toBe(200);
    expect((await remove(owner.headers, "pim", ask.id)).body.team.members).toEqual(["nam", "ton"]);
    // Another owner's ask cannot be used here.
    const other = await ownShop();
    await add(other.owner, "nam");
    expect((await remove(other.owner, "nam", ask.id)).status).toBe(404);
  });
});

describe("pausing one member (the redesign's team flow)", () => {
  const pause = (owner: Headers, member: string, verb = "pause") =>
    asSession<{ team: Team & { pausedMembers?: Record<string, string> }; error?: string }>(owner, "POST",
      `/v1/team/member/${verb}`, { member });

  it("pauses only a member on the team, and a removed member's pause goes with it", async () => {
    const shop = await ownShop();
    expect(await pause(shop.owner, "nam")).toEqual({ status: 404, body: { error: "not_on_team" } });
    expect(await pause(shop.owner, "nam", "resume")).toEqual({ status: 404, body: { error: "not_on_team" } });
    await add(shop.owner, "nam");
    expect(Object.keys((await pause(shop.owner, "nam")).body.team.pausedMembers ?? {})).toEqual(["nam"]);
    const ask = await open(shop.owner, "nam");
    expect((await settle(shop.owner, ask)).status).toBe(200);
    expect(await remove(shop.owner, "nam", ask.id)).toEqual({ status: 200,
      body: { team: { paused: false, since: null, members: [], names: {}, faceRevs: {}, jobs: "safe_point" } } });
    // Added again, Nam starts at work, as a new member does.
    expect(await add(shop.owner, "nam")).toEqual({ status: 200, body: { team: { paused: false, since: null, members: ["nam"], names: {}, faceRevs: {}, jobs: "safe_point" } } });
  });
});

describe("item 327b: expectedShop, idempotent addId, and memberLimit", () => {
  it("accepts matching expectedShop on /v1/team/* writes and refuses mismatched expectedShop with 409 shop_mismatch", async () => {
    const shopA = await ownShop();
    const shopB = await ownShop();
    // Wrong workspace fails before mutating anything.
    expect(await asSession(shopA.owner, "POST", "/v1/team/add", { member: "nam", expectedShop: shopB.tenant }))
      .toEqual({ status: 409, body: { error: "shop_mismatch" } });
    expect(await asSession(shopA.owner, "POST", "/v1/team/pause", { expectedShop: shopB.tenant }))
      .toEqual({ status: 409, body: { error: "shop_mismatch" } });
    expect(await asSession(shopA.owner, "POST", "/v1/team/add", { member: "nam", expectedShop: "" }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await asSession(shopA.owner, "POST", "/v1/team/pause", { tenant: shopA.tenant }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await teamOf(shopA.owner)).toMatchObject({ paused: false, members: [] });

    // Matching expectedShop succeeds across add, pause, resume, member pause/resume, and removal.
    expect((await asSession(shopA.owner, "POST", "/v1/team/add", { member: "nam", expectedShop: shopA.tenant })).status).toBe(200);
    expect((await asSession(shopA.owner, "POST", "/v1/team/pause", { expectedShop: shopA.tenant })).status).toBe(200);
    expect((await asSession(shopA.owner, "POST", "/v1/team/resume", { expectedShop: shopA.tenant })).status).toBe(200);
    expect((await asSession(shopA.owner, "POST", "/v1/team/member/pause", { member: "nam", expectedShop: shopA.tenant })).status).toBe(200);
    expect((await asSession(shopA.owner, "POST", "/v1/team/member/resume", { member: "nam", expectedShop: shopA.tenant })).status).toBe(200);
  });

  it("tells an idempotent addId replay from another device's race win and clears addId on removal", async () => {
    const shop = await ownShop();
    // Invalid addId is rejected before writing.
    for (const bad of ["", "has space", "a".repeat(65), 123, null]) {
      expect((await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", addId: bad })).status).toBe(400);
    }
    // First add with addId succeeds normally.
    const first = await asSession<{ team: Team; alreadyAddedByThisRequest?: boolean }>(
      shop.owner, "POST", "/v1/team/add", { member: "nam", addId: "add_req-1" },
    );
    expect(first.status).toBe(200);
    expect(first.body.team.members).toEqual(["nam"]);
    expect(first.body.alreadyAddedByThisRequest).toBeUndefined();

    // Exact same addId replayed after a lost reply returns 200 with alreadyAddedByThisRequest and logs nothing twice.
    const replay = await asSession<{ team: Team; alreadyAddedByThisRequest?: boolean }>(
      shop.owner, "POST", "/v1/team/add", { member: "nam", addId: "add_req-1" },
    );
    expect(replay.status).toBe(200);
    expect(replay.body.alreadyAddedByThisRequest).toBe(true);
    expect(replay.body.team.members).toEqual(["nam"]);
    const addedEntries = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "team.member_added");
    expect(addedEntries).toHaveLength(1);

    // Different addId (another device lost the race) or missing addId gets 409 already_on.
    expect(await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", addId: "add_req-2" }))
      .toEqual({ status: 409, body: { error: "already_on" } });
    expect(await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam" }))
      .toEqual({ status: 409, body: { error: "already_on" } });

    // Removing the member clears active addId and rejects a superseded lost-reply retry without re-adding,
    // while a fresh addId still succeeds intentionally.
    const ask = await open(shop.owner, "nam");
    expect((await settle(shop.owner, ask)).status).toBe(200);
    expect((await remove(shop.owner, "nam", ask.id)).status).toBe(200);
    expect(await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", addId: "add_req-1" }))
      .toEqual({ status: 409, body: { error: "already_decided" } });
    expect((await teamOf(shop.owner)).members).toEqual([]);
    expect((await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", addId: "add_req-2" })).status).toBe(200);
    expect(await asSession(shop.owner, "POST", "/v1/team/add", { member: "nam", addId: "add_req-1" }))
      .toEqual({ status: 409, body: { error: "already_on" } });
  });

  it("exposes configured memberLimit in TeamView and refuses adding past the limit with 409 member_limit", async () => {
    const shop = await ownShop();
    // Configure a 1-member limit directly on the shop's team record.
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const key = `routines:${encodeURIComponent(shop.tenant)}`;
      const record = (await state.storage.get<{ team: Record<string, unknown> }>(key))!;
      await state.storage.put(key, { ...record, team: { ...record.team, memberLimit: 1 } });
    });
    expect(await teamOf(shop.owner)).toMatchObject({ members: [], memberLimit: 1 });
    expect((await add(shop.owner, "nam")).status).toBe(200);
    // Limit + 1 refuses 409 member_limit with the exact limit, leaving the roster unchanged.
    expect(await asSession(shop.owner, "POST", "/v1/team/add", { member: "pim" }))
      .toEqual({ status: 409, body: { error: "member_limit", limit: 1 } });
    expect(await teamOf(shop.owner)).toMatchObject({ members: ["nam"], memberLimit: 1 });
  });
});
