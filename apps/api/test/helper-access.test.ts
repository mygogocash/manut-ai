import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PeopleRecord } from "../src/people-store";
import {
  accept,
  admin,
  asSession,
  auditEntries,
  bindings,
  decide,
  invite,
  inviteToken,
  joinHelper,
  linkedOwner,
  plantRequest,
  shopConsents,
  setFlags,
  setupShop,
  shopTask,
  signIn,
  stubLine,
  type Shop,
} from "./people-fixtures";

// Item 237i, through the real Worker and objects: the People board's two promises for human helpers that the owner kept
// on 4 Dec 2026. A shop has at most three helpers, an invite past that is refused in words, and the owner sets, per
// helper, two switches that open reads to that helper's session only: "See sales, the AI budget and the plan"
// (`GET /v1/budget`) and "See customer chats and orders" (`GET /v1/tasks`, `GET /v1/inbound/attention`). Both are off
// until the owner turns them on, every other owner route still answers a helper 403 owner_only, each grant and revoke is
// its own audit entry, and what a helper may approve is approval-core's `mayDecide` whatever is set.

const enc = encodeURIComponent;
const BOTH_OFF = { sales: false, chats: false };

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Sees = { sales: boolean; chats: boolean };
type People = { helpers: { id: string; sees: Sees }[] };

async function seesOf(shop: Shop, helperId: string): Promise<Sees | undefined> {
  const read = await admin<People>("GET", `/v1/admin/people?tenant=${enc(shop.tenant)}`);
  expect(read.status).toBe(200);
  return read.body.helpers.find((one) => one.id === helperId)?.sees;
}

/// One switch of one helper, as the owner's session sends it: only that switch, never the other.
function setOne(owner: { headers: { authorization: string } }, helperId: string, access: "sales" | "chats", on: boolean) {
  return asSession<{ helperId: string; sees: Sees }>(owner.headers, "POST", "/v1/people/access", { helperId, access, on });
}

/// What the owner's session sets for one helper: each switch in turn, answering the last call's answer (or the first refusal).
async function setAccess(owner: { headers: { authorization: string } }, helperId: string, sees: Sees) {
  let answer = await setOne(owner, helperId, "sales", sees.sales);
  if (answer.status === 200) answer = await setOne(owner, helperId, "chats", sees.chats);
  return answer;
}

/// The status each of the helper's reads answers: the two chats reads and the budget.
async function helperReads(headers: { authorization: string }): Promise<Record<string, number>> {
  const statuses: Record<string, number> = {};
  for (const path of ["/v1/tasks", "/v1/inbound/attention", "/v1/budget"]) {
    statuses[path] = (await asSession(headers, "GET", path)).status;
  }
  return statuses;
}

/// The access entries in the shop's log, oldest first.
async function accessEntries(shop: Shop) {
  return (await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("helper.access_")).reverse();
}

describe("what the owner lets one helper see", () => {
  it("is nothing until the owner turns a switch on, and each switch opens only its own reads", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect(await seesOf(shop, mint.id)).toEqual(BOTH_OFF);
    expect(await helperReads(mint.headers)).toEqual({ "/v1/tasks": 403, "/v1/inbound/attention": 403, "/v1/budget": 403 });
    expect(await asSession(mint.headers, "GET", "/v1/budget")).toEqual({ status: 403, body: { error: "owner_only" } });

    expect(await setAccess(owner, mint.id, { sales: false, chats: true })).toEqual({ status: 200,
      body: { helperId: mint.id, sees: { sales: false, chats: true } } });
    expect(await helperReads(mint.headers)).toEqual({ "/v1/tasks": 200, "/v1/inbound/attention": 200, "/v1/budget": 403 });
    const tasks = await asSession<{ tasks: unknown[]; next: unknown }>(mint.headers, "GET", "/v1/tasks");
    expect(tasks.body).toMatchObject({ tasks: expect.any(Array), next: null });

    expect((await setAccess(owner, mint.id, { sales: true, chats: false })).status).toBe(200);
    expect(await helperReads(mint.headers)).toEqual({ "/v1/tasks": 403, "/v1/inbound/attention": 403, "/v1/budget": 200 });

    // Taken back, it holds from the helper's very next request.
    expect((await setAccess(owner, mint.id, BOTH_OFF)).status).toBe(200);
    expect(await helperReads(mint.headers)).toEqual({ "/v1/tasks": 403, "/v1/inbound/attention": 403, "/v1/budget": 403 });
  });

  it("opens reads only, and nothing else the owner has, whatever is set", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect((await setAccess(owner, mint.id, { sales: true, chats: true })).status).toBe(200);
    for (const [method, path, body] of [
      ["POST", "/v1/tasks", { kind: "reply" }], ["DELETE", "/v1/tasks", undefined],
      ["PUT", "/v1/inbound/attention", {}], ["GET", "/v1/tenant/export", undefined], ["GET", "/v1/schedules", undefined],
      ["GET", "/v1/consent/cloud", undefined], ["PUT", "/v1/consent/cloud", { enabled: true }],
      ["GET", "/v1/memory", undefined], ["GET", "/v1/people", undefined], ["GET", "/v1/people/devices", undefined],
      ["GET", "/v1/routines", undefined], ["POST", "/v1/people/access", { helperId: mint.id, access: "sales", on: true }],
      ["POST", "/v1/people/invites", { name: "Beam", identity: { kind: "line", id: "Ubeam" } }],
    ] as const) {
      expect([method, path, await asSession(mint.headers, method, path, body)]).toEqual([method, path,
        { status: 403, body: { error: "owner_only" } }]);
    }
    // The budget has no write for anyone, so a helper who may read it hears what the owner would.
    expect((await asSession(mint.headers, "POST", "/v1/budget", {})).status).toBe(405);
  });

  it("is that one helper's: another helper of the shop still sees nothing more", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const ice = await joinHelper(shop, "Ice");
    expect((await setAccess(owner, mint.id, { sales: true, chats: true })).status).toBe(200);
    expect(await helperReads(ice.headers)).toEqual({ "/v1/tasks": 403, "/v1/inbound/attention": 403, "/v1/budget": 403 });
    expect(await seesOf(shop, ice.id)).toEqual(BOTH_OFF);
  });

  it("goes with the helper: a removed helper's session ends, and one invited again starts with nothing", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect((await setAccess(owner, mint.id, { sales: true, chats: true })).status).toBe(200);
    expect((await asSession(owner.headers, "POST", "/v1/people/remove", { helperId: mint.id })).status).toBe(200);
    expect(await asSession(mint.headers, "GET", "/v1/budget")).toMatchObject({ status: 401, body: { error: "removed" } });
    expect(await setAccess(owner, mint.id, { sales: true, chats: true })).toEqual({ status: 404,
      body: { error: "not_a_helper" } });
    const again = await joinHelper(shop, "Mint", mint.email);
    expect(await helperReads(again.headers)).toEqual({ "/v1/tasks": 403, "/v1/inbound/attention": 403, "/v1/budget": 403 });
  });

  it("records each grant and each revoke on its own, named by the owner's linked account, and nothing for no change",
    async () => {
      const shop = await setupShop();
      const owner = await linkedOwner(shop);
      const mint = await joinHelper(shop, "Mint");
      expect((await setAccess(owner, mint.id, { sales: true, chats: true })).status).toBe(200);
      expect((await setAccess(owner, mint.id, { sales: true, chats: true })).status).toBe(200);
      expect((await setAccess(owner, mint.id, { sales: false, chats: true })).status).toBe(200);
      const actor = { kind: "owner", id: owner.accountId };
      expect((await accessEntries(shop)).map(({ actor: who, action, subject, outcome }) => ({ who, action, subject, outcome })))
        .toEqual([
          { who: actor, action: "helper.access_granted", subject: { helperId: mint.id, access: "sales" }, outcome: "ok" },
          { who: actor, action: "helper.access_granted", subject: { helperId: mint.id, access: "chats" }, outcome: "ok" },
          { who: actor, action: "helper.access_revoked", subject: { helperId: mint.id, access: "sales" }, outcome: "ok" },
        ]);
    });

  it("changes only the switch it is sent: a stale window that sets Sales cannot bring back a revoked Chats", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect((await setAccess(owner, mint.id, { sales: false, chats: true })).status).toBe(200);
    // Another owner window revokes Chats; this one still shows it on and now turns Sales on.
    expect((await setOne(owner, mint.id, "chats", false)).status).toBe(200);
    expect(await setOne(owner, mint.id, "sales", true)).toEqual({ status: 200,
      body: { helperId: mint.id, sees: { sales: true, chats: false } } });
    expect(await seesOf(shop, mint.id)).toEqual({ sales: true, chats: false });
  });

  it("takes exactly one named switch from the owner's session, and the operator has no route for it", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    for (const body of [{ helperId: mint.id }, { helperId: mint.id, access: "sales" }, { helperId: mint.id,
      access: "sales", on: "yes" }, { helperId: mint.id, access: "all", on: true }, { helperId: mint.id, sales: true,
      chats: true }, { helperId: mint.id, access: "sales", on: true, role: "owner" }, { access: "sales", on: true },
    { helperId: 7, access: "sales", on: true }, []]) {
      expect(await asSession(owner.headers, "POST", "/v1/people/access", body)).toEqual({ status: 400,
        body: { error: "invalid_request" } });
    }
    expect((await asSession(owner.headers, "GET", "/v1/people/access")).status).toBe(405);
    expect(await setAccess(owner, "helper-nobody", { sales: true, chats: true })).toEqual({ status: 404,
      body: { error: "not_a_helper" } });
    // Not even on the owner's word: what a helper may see is the owner's to grant.
    expect((await admin("POST", "/v1/admin/people/access", { tenant: shop.tenant, helperId: mint.id, access: "sales",
      on: true })).status).not.toBe(200);
    expect(await seesOf(shop, mint.id)).toEqual(BOTH_OFF);
    expect(await accessEntries(shop)).toEqual([]);
  });

  it("adds no power to approve: a helper who sees everything is refused money as before", async () => {
    const shop = await setupShop();
    await shopConsents(shop.tenant);
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect((await setAccess(owner, mint.id, { sales: true, chats: true })).status).toBe(200);
    const taskId = await shopTask(shop.tenant);
    const refund = await plantRequest(shop.tenant, taskId, "money");
    const refused = await decide(mint.headers, refund, { optionId: "approve", seenRevision: 1 });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: "not_permitted" });
    const message = await plantRequest(shop.tenant, taskId, "message");
    expect((await decide(mint.headers, message, { optionId: "decline", seenRevision: 1 })).status).toBe(200);
  });
});

describe("the shop's AI budget, GET /v1/budget", () => {
  it("is this month's spend and budget in whole satang, as the operator's month reads it", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: shop.tenant, capSatang: 250_000 })).status).toBe(200);
    const read = await asSession<Record<string, unknown>>(owner.headers, "GET", "/v1/budget");
    const month = await admin<Record<string, unknown>>("GET", `/v1/admin/model/usage?tenant=${enc(shop.tenant)}`);
    expect(read).toEqual({ status: 200, body: { month: month.body.month, capSatang: 250_000,
      spentSatang: month.body.spentSatang, heldSatang: month.body.heldSatang, remainingSatang: month.body.remainingSatang } });
    for (const value of Object.values(read.body).slice(1)) expect(Number.isSafeInteger(value)).toBe(true);
  });

  it("refuses a query, another method, no session and a shop that is no pilot shop", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    expect(await asSession(owner.headers, "GET", `/v1/budget?tenant=${enc(shop.tenant)}`)).toEqual({ status: 400,
      body: { error: "invalid_request" } });
    expect(await asSession(owner.headers, "GET", "/v1/budget?month=2026-01")).toEqual({ status: 400,
      body: { error: "invalid_request" } });
    expect((await asSession(owner.headers, "PUT", "/v1/budget", {})).status).toBe(405);
    expect((await asSession({}, "GET", "/v1/budget")).status).toBe(401);
    expect((await asSession({ authorization: "Bearer test-key" }, "GET", "/v1/budget")).status).toBe(401);
    const someone = await signIn();
    expect(await asSession(someone.headers, "GET", "/v1/budget")).toEqual({ status: 404, body: { error: "not_found" } });
  });
});

describe("at most three helpers", () => {
  it("counts the invites that wait, refuses the fourth place in words, and frees it when an invite is cancelled",
    async () => {
      const shop = await setupShop();
      const owner = await linkedOwner(shop);
      await joinHelper(shop, "Mint");
      await joinHelper(shop, "Ice");
      const third = await asSession<{ invite: { id: string } }>(owner.headers, "POST", "/v1/people/invites",
        { name: "Beam", identity: { kind: "email", address: "beam@northlight.example" } });
      expect(third.status).toBe(200);
      const fourth = { name: "Nok", identity: { kind: "line", id: "Unok" } };
      expect(await asSession(owner.headers, "POST", "/v1/people/invites", fourth)).toEqual({ status: 409,
        body: { error: "helper_limit" } });
      // The operator, on the owner's word, is held to the same limit.
      expect(await invite(shop, "Nok", fourth.identity)).toMatchObject({ status: 409, body: { error: "helper_limit" } });
      expect((await asSession(owner.headers, "POST", "/v1/people/invites/revoke", { inviteId: third.body.invite.id }))
        .status).toBe(200);
      expect((await asSession(owner.headers, "POST", "/v1/people/invites", fourth)).status).toBe(200);
    });

  it("never lets a fourth helper join through an invite made before the limit, and leaves it unused", async () => {
    const shop = await setupShop();
    await joinHelper(shop, "Mint");
    await joinHelper(shop, "Ice");
    const email = "beam@northlight.example";
    const made = await invite(shop, "Beam", { kind: "email", address: email });
    expect(made.status).toBe(200);
    // A third helper written straight into the record, as a shop could hold one from before the limit, so the invite
    // above is now the fourth place.
    await runInDurableObject(bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`)), (_instance, state) => {
      const key = `people:${enc(shop.tenant)}`;
      const record = state.storage.kv.get<PeopleRecord>(key)!;
      state.storage.kv.put(key, { ...record, state: { ...record.state, helpers: [...record.state.helpers,
        { id: "helper-old", identity: { kind: "line", id: "Uold" }, joinedAt: 1, sessions: [] }] } });
    });
    const beam = await signIn(email);
    expect(await accept(beam, inviteToken(made.body.inviteUrl))).toEqual({ status: 409, body: { answer: "helper_limit" } });
    const read = await admin<{ helpers: unknown[]; invites: { id: string; status: string }[] }>("GET",
      `/v1/admin/people?tenant=${enc(shop.tenant)}`);
    expect(read.body.helpers).toHaveLength(3);
    expect(read.body.invites.find((one) => one.id === made.body.invite.id)?.status).toBe("pending");
  });
});
