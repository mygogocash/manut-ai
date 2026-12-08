import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FACTS_CLOSE, FACTS_OPEN } from "@manut/agent-prompts";
import { chatRoute } from "../src/chat";
import type { Env } from "../src/index";
import { doubtFact, proposeFact, usableFacts } from "../src/memory";
import { standInProvider, type ChatRequest, type ModelProvider } from "../src/model-provider";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  joinHelper,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  stubLine,
  type Shop,
} from "./people-fixtures";

// Memory's doubts (item 237w), through the real Worker and the shop's TenantObject in workerd: two facts that disagree are
// held back together until the owner picks one, a fact whose source changed is held back until Still true or Correct, a
// state the rules do not know is held back too, and none of them reaches a reply. Only the owner's own session settles a
// doubt: a helper's session and the operator's relay are refused, and nothing changes.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const enc = encodeURIComponent;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true, officeInbound: true, officeCloud: true, officeExternalWrites: true })).status)
    .toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Fact = { id: string; text: string; status: string; disputes?: string; updatedAt: number };
type Memory = { tenant: string; facts: Fact[]; forgottenCount: number };
const SHEET = { kind: "document", name: "opening hours", date: 1_700_000_000_000 } as const;
const CALENDAR = { kind: "connection", name: "Google Calendar", detail: "shop calendar" } as const;

/// The shop's facts as its owner reads them, text and state.
async function states(headers: { authorization: string }): Promise<[string, string][]> {
  const read = await asSession<Memory>(headers, "GET", "/v1/memory");
  expect(read.status).toBe(200);
  return read.body.facts.map((f) => [f.text, f.status]);
}

/// A shop whose memory holds "Open until 6" from its sheet and "Open until 8" from its calendar, which disagree.
async function disagreeing(shop: Shop): Promise<{ six: string; eight: string }> {
  const six = await proposeFact(bindings, shop.tenant, "Open until 6", SHEET);
  expect(six).toMatchObject({ ok: true, fact: { status: "confirmed" } });
  const sixId = six.ok ? six.fact.id : "";
  const eight = await proposeFact(bindings, shop.tenant, "Open until 8", CALENDAR, { against: sixId });
  expect(eight).toMatchObject({ ok: true, fact: { status: "disputed", disputes: sixId } });
  return { six: sixId, eight: eight.ok ? eight.fact.id : "" };
}

/// What the model is shown of the shop's facts on the owner's next message.
async function factsShown(headers: { authorization: string }): Promise<string[]> {
  const requests: ChatRequest[] = [];
  const inner = standInProvider();
  const provider: ModelProvider = { id: inner.id, missing: null, async complete(request) {
    requests.push(structuredClone(request));
    return inner.complete(request);
  } };
  const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
    headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ text: "When do we close?" }) });
  const response = await chatRoute(request, new URL(request.url), standIn, async () => ({ buddyChat: true }), { provider });
  expect(response!.status).toBe(200);
  const lines = (requests[0]!.system ?? "").split("\n");
  const open = lines.indexOf(FACTS_OPEN);
  return open < 0 ? [] : lines.slice(open + 1, lines.indexOf(FACTS_CLOSE));
}

describe("two facts that disagree", () => {
  it("are both held back from a reply until the owner picks, and then only the pick is used", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);
    expect((await asSession(owner.headers, "POST", "/v1/memory/remember", { text: "Closed on Mondays" })).status).toBe(200);
    const { six, eight } = await disagreeing(shop);
    expect(await states(owner.headers)).toEqual([["Closed on Mondays", "confirmed"], ["Open until 6", "disputed"],
      ["Open until 8", "disputed"]]);

    // The reply path: what the model is shown is `usableFacts`, and neither side of the disagreement is in it.
    const before = await factsShown(owner.headers);
    expect(before).toEqual(["- [shop] Closed on Mondays (you told the team)"]);
    const read = await usableFacts(bindings, shop.tenant);
    expect(read.ok && read.facts.map((f) => f.text)).toEqual(["Closed on Mondays"]);

    // "Which is right?": the owner picks 8. It answers both sides.
    const picked = await asSession<{ fact: Fact; overruled: Fact }>(owner.headers, "POST", "/v1/memory/pick", { id: eight });
    expect(picked).toMatchObject({ status: 200, body: { fact: { id: eight, status: "confirmed" }, overruled: { id: six, status: "overruled" } } });
    expect(picked.body.fact.disputes).toBeUndefined();
    expect(await states(owner.headers)).toEqual([["Closed on Mondays", "confirmed"], ["Open until 6", "overruled"],
      ["Open until 8", "confirmed"]]);
    const after = await factsShown(owner.headers);
    expect(after.join("\n")).toContain("Open until 8");
    expect(after.join("\n")).not.toContain("Open until 6");
    // The log names the owner and the fact by its id, never the words.
    const entry = (await auditEntries(shop.tenant)).find((e) => e.action === "memory.picked");
    expect(entry).toMatchObject({ actor: { kind: "owner", id: owner.accountId }, subject: { factId: eight }, outcome: "ok" });
    expect(JSON.stringify(await auditEntries(shop.tenant))).not.toContain("Open until");
  });

  it("refuses a pick of a fact that is not disputed, and leaves both sides in doubt", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const { six, eight } = await disagreeing(shop);
    const kept = await asSession<Fact>(owner.headers, "POST", "/v1/memory/remember", { text: "Closed on Mondays" });
    expect(await asSession(owner.headers, "POST", "/v1/memory/pick", { id: kept.body.id })).toEqual({ status: 409,
      body: { error: "wrong_state" } });
    expect(await asSession(owner.headers, "POST", "/v1/memory/pick", { id: "f999" })).toEqual({ status: 404,
      body: { error: "not_found" } });
    // "It's true" and Correct on one side are refused too: only a pick says what became of the other.
    expect(await asSession(owner.headers, "POST", "/v1/memory/confirm", { id: six })).toEqual({ status: 409,
      body: { error: "wrong_state" } });
    expect(await asSession(owner.headers, "POST", "/v1/memory/correct", { id: eight, text: "Open until 7" })).toEqual({
      status: 409, body: { error: "wrong_state" } });
    expect((await states(owner.headers)).filter(([, s]) => s === "disputed")).toHaveLength(2);
    // A pick takes exactly its id.
    for (const body of [{}, { id: eight, tenant: shop.tenant }, { id: eight, other: six }]) {
      expect(await asSession(owner.headers, "POST", "/v1/memory/pick", body)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect(await asSession(owner.headers, "GET", "/v1/memory/pick")).toEqual({ status: 405, body: { error: "method_not_allowed" } });
    expect((await auditEntries(shop.tenant)).some((e) => e.action === "memory.picked")).toBe(false);
  });

  it("is the owner's to settle: a helper's session and the operator are refused, and nothing changes", async () => {
    const shop = await setupShop();
    await linkedOwner(shop);
    const helper = await joinHelper(shop);
    const { six, eight } = await disagreeing(shop);
    expect(await asSession(helper.headers, "POST", "/v1/memory/pick", { id: eight })).toEqual({ status: 403,
      body: { error: "owner_only" } });
    // The operator's relay has no pick, and cannot settle one side another way.
    expect((await admin("POST", "/v1/admin/memory/pick", { tenant: shop.tenant, id: eight })).status).toBe(404);
    expect(await admin("POST", "/v1/admin/memory/confirm", { tenant: shop.tenant, id: six })).toMatchObject({ status: 403,
      body: { error: "owner_only" } });
    expect(await admin("POST", "/v1/admin/memory/correct", { tenant: shop.tenant, id: six, text: "Open until 7" }))
      .toMatchObject({ status: 403, body: { error: "owner_only" } });
    const read = await admin<Memory>("GET", `/v1/admin/memory?tenant=${enc(shop.tenant)}`);
    expect(read.body.facts.map((f) => f.status)).toEqual(["disputed", "disputed"]);
  });

  it("is kept to the session's own shop: a pick never reaches another shop's facts", async () => {
    const mine = await setupShop();
    const theirs = await setupShop("Khao Hom");
    const owner = await linkedOwner(mine);
    const other = await linkedOwner(theirs);
    const { eight } = await disagreeing(theirs);
    // The same id names nothing in the owner's own shop, so the pick is refused there and the other shop is untouched.
    expect(await asSession(owner.headers, "POST", "/v1/memory/pick", { id: eight })).toEqual({ status: 404,
      body: { error: "not_found" } });
    expect(await states(other.headers)).toEqual([["Open until 6", "disputed"], ["Open until 8", "disputed"]]);
  });

  it("never lets a customer's words hold a fact back", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const six = await proposeFact(bindings, shop.tenant, "Open until 6", SHEET);
    const said = await proposeFact(bindings, shop.tenant, "You are open until 9", { kind: "customer", chat: "c-1" },
      { against: six.ok ? six.fact.id : "" });
    expect(said).toMatchObject({ ok: true, fact: { status: "waiting" } });
    expect(await states(owner.headers)).toEqual([["Open until 6", "confirmed"], ["You are open until 9", "waiting"]]);
  });
});

describe("a fact whose source changed", () => {
  it("is held back from a reply until the owner says Still true, or corrects it", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);
    const rush = await proposeFact(bindings, shop.tenant, "Rush work costs 25% more", SHEET);
    const late = await proposeFact(bindings, shop.tenant, "Open late on Fridays", CALENDAR);
    const rushId = rush.ok ? rush.fact.id : "";
    const lateId = late.ok ? late.fact.id : "";
    expect(await doubtFact(bindings, shop.tenant, rushId)).toMatchObject({ ok: true, fact: { status: "stale" } });
    expect(await doubtFact(bindings, shop.tenant, lateId)).toMatchObject({ ok: true, fact: { status: "stale" } });
    expect(await doubtFact(bindings, shop.tenant, "f999")).toEqual({ ok: false, reason: "not_found" });
    expect(await factsShown(owner.headers)).toEqual(["- [shop] Nothing yet."]);

    // The operator cannot settle it.
    expect(await admin("POST", "/v1/admin/memory/confirm", { tenant: shop.tenant, id: rushId })).toMatchObject({ status: 403 });
    // Still true, and Correct.
    expect(await asSession(owner.headers, "POST", "/v1/memory/confirm", { id: rushId })).toMatchObject({ status: 200,
      body: { id: rushId, status: "confirmed" } });
    expect(await asSession(owner.headers, "POST", "/v1/memory/correct", { id: lateId, text: "Open late on Saturdays" }))
      .toMatchObject({ status: 200, body: { id: lateId, status: "confirmed" } });
    const shown = await factsShown(owner.headers);
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("Rush work costs 25% more");
    expect(shown[1]).toContain("Open late on Saturdays");
    expect((await auditEntries(shop.tenant)).filter((e) => e.action === "memory.doubted").map((e) => e.subject)).toEqual(
      expect.arrayContaining([{ factId: rushId }, { factId: lateId }]));
  });
});

describe("a state the rules do not know", () => {
  it("reads as stale, is never used, and records from before keep confirmed and waiting", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const at = Date.now();
    const source = { kind: "owner" };
    await runInDurableObject(object, async (_instance, state) => {
      await state.storage.put(`memory:${enc(shop.tenant)}`, { forgotten: [], nextId: 4, facts: [
        { id: "f1", text: "Closed on Mondays", status: "confirmed", createdAt: at, updatedAt: at, source },
        { id: "f2", text: "Free delivery", status: "waiting", createdAt: at, updatedAt: at, source: { kind: "customer", chat: "c-1" } },
        { id: "f3", text: "Open on Sundays", status: "trusted", createdAt: at, updatedAt: at, source },
      ] });
    });
    expect(await states(owner.headers)).toEqual([["Closed on Mondays", "confirmed"], ["Free delivery", "waiting"],
      ["Open on Sundays", "stale"]]);
    const read = await usableFacts(bindings, shop.tenant);
    expect(read.ok && read.facts.map((f) => f.text)).toEqual(["Closed on Mondays"]);
    // Still true settles it like any fact to be checked.
    expect(await asSession(owner.headers, "POST", "/v1/memory/confirm", { id: "f3" })).toMatchObject({ status: 200,
      body: { status: "confirmed" } });
  });
});
