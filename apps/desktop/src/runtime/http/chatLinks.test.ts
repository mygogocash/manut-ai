// Chat links on the connected runtime (chatLinks.ts; docs/pilot-api.md, "Chat links"): nothing is sent while Settings › Artifacts ›
// Allow sharing chats by link is off; a link is made only from an ask the person settled with a yes, once, through the API's own
// ask (item 331f): opened with exactly `{ thread, includeDetails }` and the API's id of the conversation, then settled with that yes
// only when the API's ask names the same conversation and details choice; a shop the person helps at and a chat the API does not keep are
// refused with nothing sent; and the API's answers are read field by field.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import { answerArtifactAsk, askToShare, askToShareChat, resetArtifactAsks } from "../artifactAsks";
import type { ChatSharePlan } from "../chatLinks";
import type { ShopRole } from "../../lib/protocol";
import { OpError } from "../mock/host";
import { chatLinkHandlers, decodeChatLink, decodeChatLinks } from "./chatLinks";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

const SHOP = "pilot:northlight";
const API_ID = "cht-000000001-000-0000abcd";
const LINK = { id: "chl-000000001-000-0000abcd", thread: API_ID, title: "Our prices", includeDetails: false, by: "acct", createdAt: 1_000_000,
  expiresAt: 1_000_000 + 7 * 86_400_000, opens: 2, messages: 4 };
const URL_MADE = `https://web.manut.test/shared/${"S".repeat(43)}.${"k".repeat(32)}`;

type Call = { method: "GET" | "POST"; shop: string | null; path: string; body?: unknown };

function fakeLink(role: ShopRole = "owner", answer: (c: Call) => ShopAnswer = () => ({ kind: "ok", status: 200, json: {} })) {
  const calls: Call[] = [];
  const link = {
    live: () => undefined,
    viewed: async () => ({ shop: SHOP, role }),
    roleAt: (shop: string) => (shop === SHOP ? role : undefined),
    inShops: () => true,
    read: async (shop: string | null, path: string) => answer(calls[calls.push({ method: "GET", shop, path }) - 1]!),
    write: async (shop: string | null, path: string, body: unknown) => answer(calls[calls.push({ method: "POST", shop, path, body }) - 1]!),
    departed: () => new OpError("left", "left"),
  } as unknown as OwnerLink;
  return { link, calls };
}

const target = (bot: string, thread: string) => (bot === "buddy" && thread === "conv-1" ? { shop: SHOP, api: API_ID, title: "Our prices", messages: 4 } : null);
const plan = (over: Partial<ChatSharePlan> = {}): ChatSharePlan => ({ shop: SHOP, title: "Our prices", messages: 4, bot: "buddy", thread: "conv-1", includeDetails: false, ...over });
const ASK_ID = "6f1c2d3e-4a5b-4c6d-8e7f-001122334455";
/** The API's answers to the two steps: its ask, naming `detail`, then the link its yes made. */
const api = (detail: Record<string, unknown> = {}) => (c: Call): ShopAnswer => c.path === "/v1/chat-links/ask"
  ? { kind: "ok", status: 200, json: { request: { id: ASK_ID, kind: "public_post", revision: 1, detail: { action: "chat.link.create",
    threadId: API_ID, includeDetails: (c.body as { includeDetails: boolean }).includeDetails, ...detail } } } }
  : { kind: "ok", status: 200, json: { decision: { optionId: "share" }, link: { ...LINK, url: URL_MADE } } };
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: OpError) => ({ code: e.code, message: e.message }));

async function settled(p: ChatSharePlan, yes = true) {
  const id = await askToShareChat(p);
  expect(await answerArtifactAsk(id, yes)).toEqual({ ok: true, yes });
  return id;
}

beforeEach(() => {
  setLang("en");
  resetArtifactAsks();
});
afterEach(() => vi.unstubAllGlobals());

describe("while sharing chats is off", () => {
  it("sends nothing, a read included, and leaves a settled ask unused", async () => {
    let on = false;
    const { link, calls } = fakeLink("owner", api());
    const ops = chatLinkHandlers(link, target, () => on);
    const ask = await settled(plan());
    for (const run of [() => ops["chatLinks.target"]({ bot: "buddy", thread: "conv-1" }), () => ops["chatLinks.list"]({}), () => ops["chatLinks.create"]({ ask })]) {
      expect(await refusal(run())).toEqual({ code: "switched_off", message: t("shr.err.switchedOff") });
    }
    expect(calls).toEqual([]);
    on = true;
    expect((await ops["chatLinks.create"]({ ask })).url).toBe(URL_MADE);
  });
});

describe("sharing switched off while the ask is pending", () => {
  it("declines the API's ask with a no and makes no link", async () => {
    let on = true;
    const inner = api();
    const { link, calls } = fakeLink("owner", (c) => {
      // The switch goes off while the API's ask is on its way back.
      if (c.path === "/v1/chat-links/ask") on = false;
      return inner(c);
    });
    const ops = chatLinkHandlers(link, target, () => on);
    expect(await refusal(ops["chatLinks.create"]({ ask: await settled(plan()) }))).toEqual({ code: "switched_off", message: t("shr.err.switchedOff") });
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ["/v1/chat-links/ask", { thread: API_ID, includeDetails: false }],
      ["/v1/chat-links/ask/decision", { approval: ASK_ID, seenRevision: 1, approve: false }],
    ]);
  });
});

describe("making a link", () => {
  it("opens the API's ask with exactly the conversation's API id and the details choice, and settles it yes, once, only after a yes", async () => {
    const { link, calls } = fakeLink("owner", api());
    const ops = chatLinkHandlers(link, target, () => true);
    expect(await ops["chatLinks.target"]({ bot: "buddy", thread: "conv-1" })).toEqual({ shop: SHOP, title: "Our prices", messages: 4 });
    const ask = await settled(plan({ includeDetails: true }));
    const made = await ops["chatLinks.create"]({ ask });
    expect(made).toEqual({ url: URL_MADE, link: { ...decodeChatLink(LINK)! } });
    expect(calls).toEqual([
      { method: "POST", shop: SHOP, path: "/v1/chat-links/ask", body: { thread: API_ID, includeDetails: true } },
      { method: "POST", shop: SHOP, path: "/v1/chat-links/ask/decision", body: { approval: ASK_ID, seenRevision: 1, approve: true } },
    ]);
    // used once
    expect(await refusal(ops["chatLinks.create"]({ ask }))).toMatchObject({ code: "not_settled" });
    expect(calls).toHaveLength(2);
  });

  it("answers no to an API ask that names another conversation or another details choice, and makes nothing", async () => {
    for (const other of [{ threadId: "cht-000000009-000-0000ffff" }, { includeDetails: true }, { action: "artifact.publish" }]) {
      const { link, calls } = fakeLink("owner", api(other));
      const ops = chatLinkHandlers(link, target, () => true);
      expect(await refusal(ops["chatLinks.create"]({ ask: await settled(plan()) }))).toMatchObject({ code: "not_settled" });
      expect(calls.map((c) => [c.path, c.body])).toEqual([
        ["/v1/chat-links/ask", { thread: API_ID, includeDetails: false }],
        ["/v1/chat-links/ask/decision", { approval: ASK_ID, seenRevision: 1, approve: false }],
      ]);
    }
  });

  it("makes nothing for an ask answered no, still waiting, of another kind, or never opened", async () => {
    const { link, calls } = fakeLink();
    const ops = chatLinkHandlers(link, target, () => true);
    const no = await settled(plan(), false);
    const waiting = await askToShareChat(plan());
    const page = await askToShare({ shop: SHOP, title: "Menu", kind: "html", text: "<h1>x</h1>", bytes: 10 });
    await answerArtifactAsk(page, true);
    for (const ask of [no, waiting, page, "made-up"]) expect(await refusal(ops["chatLinks.create"]({ ask }))).toMatchObject({ code: "not_settled" });
    expect(calls).toEqual([]);
  });

  it("refuses a shop the person helps at, and a chat the API does not keep, with nothing sent", async () => {
    const helper = fakeLink("helper");
    const ops = chatLinkHandlers(helper.link, target, () => true);
    expect(await refusal(ops["chatLinks.target"]({ bot: "buddy", thread: "conv-1" }))).toEqual({ code: "not_yours", message: "Helpers can share only what they made." });
    const ask = await settled(plan());
    expect(await refusal(ops["chatLinks.create"]({ ask }))).toMatchObject({ code: "not_yours" });
    expect(helper.calls).toEqual([]);
    const owner = fakeLink();
    const mine = chatLinkHandlers(owner.link, target, () => true);
    expect(await refusal(mine["chatLinks.target"]({ bot: "kit", thread: "lane-1" }))).toMatchObject({ code: "not_shareable" });
    expect(owner.calls).toEqual([]);
  });

  it("says the API's refusals in words, and an ask it cannot read as Couldn't create the link, and a yes whose link it cannot read as unconfirmed", async () => {
    let next: ShopAnswer = { kind: "refused", status: 403, code: "feature_disabled", json: {} };
    const { link } = fakeLink("owner", () => next);
    const ops = chatLinkHandlers(link, target, () => true);
    expect(await refusal(ops["chatLinks.create"]({ ask: await settled(plan()) }))).toEqual({ code: "feature_disabled", message: t("shr.err.featureOff") });
    next = { kind: "ok", status: 200, json: { request: { id: ASK_ID } } };
    expect(await refusal(ops["chatLinks.create"]({ ask: await settled(plan()) }))).toEqual({ code: "unavailable", message: "Couldn't create the link." });
    const { link: bad } = fakeLink("owner", (c) => c.path === "/v1/chat-links/ask" ? api()(c)
      : { kind: "ok", status: 200, json: { link: { ...LINK, url: "javascript:alert(1)" } } });
    expect(await refusal(chatLinkHandlers(bad, target, () => true)["chatLinks.create"]({ ask: await settled(plan()) })))
      .toEqual({ code: "unconfirmed", message: t("shr.err.unconfirmed") });
  });
});

describe("when the answer to the decision is lost", () => {
  const lostAnswers: Array<[string, ShopAnswer]> = [
    ["offline", { kind: "offline" }],
    ["unavailable", { kind: "unavailable" }],
    ["a 200 with no link it can read", { kind: "ok", status: 200, json: { decision: { optionId: "share" } } }],
  ];
  for (const [name, lost] of lostAnswers) {
    it(`says it could not confirm, and points to the open links, when the yes got ${name}`, async () => {
      const { link, calls } = fakeLink("owner", (c) => (c.path === "/v1/chat-links/ask" ? api()(c) : lost));
      const ops = chatLinkHandlers(link, target, () => true);
      const err = await refusal(ops["chatLinks.create"]({ ask: await settled(plan()) }));
      expect(err).toEqual({ code: "unconfirmed", message: t("shr.err.unconfirmed") });
      expect(err?.message).toContain("Settings › Sharing");
      // The list shows chat links only while sharing chats is on, so the words say so (CodeRabbit on #847).
      expect(err?.message).toContain("only while sharing chats is on in Settings › Artifacts");
      expect(err?.message).not.toBe(t("shr.err.create"));
      expect(calls.at(-1)).toMatchObject({ path: "/v1/chat-links/ask/decision", body: { approve: true } });
    });
  }

  // The API refuses with this before it reads the ask, so even the yes's answer is a known refusal (CodeRabbit on #847), while a
  // 503 with any other code, or none, stays unknown (the cases above).
  it("keeps the web-origin refusal's own words when the yes gets it, since nothing was made", async () => {
    for (const code of ["web_origin_not_configured", "chat_links_unavailable"]) {
      const { link } = fakeLink("owner", (c) => (c.path === "/v1/chat-links/ask" ? api()(c) : { kind: "unavailable", status: 503, code }));
      const err = await refusal(chatLinkHandlers(link, target, () => true)["chatLinks.create"]({ ask: await settled(plan()) }));
      expect(err).toEqual(code === "web_origin_not_configured"
        ? { code, message: t("shr.err.featureOff") }
        : { code: "unconfirmed", message: t("shr.err.unconfirmed") });
    }
  });

  it("keeps a known refusal's own words, and the plain failure when the ask could not be opened", async () => {
    const { link } = fakeLink("owner", (c) => (c.path === "/v1/chat-links/ask" ? api()(c) : { kind: "refused", status: 409, code: "too_many", json: {} }));
    expect(await refusal(chatLinkHandlers(link, target, () => true)["chatLinks.create"]({ ask: await settled(plan()) })))
      .toEqual({ code: "too_many", message: t("shr.err.tooMany") });
    // nothing was sent that could make a link, so this is a plain failure, not an unknown
    const { link: down } = fakeLink("owner", () => ({ kind: "unavailable" }));
    expect(await refusal(chatLinkHandlers(down, target, () => true)["chatLinks.create"]({ ask: await settled(plan()) })))
      .toEqual({ code: "unavailable", message: "Couldn't create the link." });
  });

  it("keeps the plain failure for a lost no, which cannot have made a link", async () => {
    const { link } = fakeLink("owner", (c) => (c.path === "/v1/chat-links/ask" ? api({ includeDetails: true })(c) : { kind: "offline" }));
    expect(await refusal(chatLinkHandlers(link, target, () => true)["chatLinks.create"]({ ask: await settled(plan()) })))
      .toMatchObject({ code: "offline" });
  });
});

describe("the list and stopping", () => {
  it("reads the shop's open links in seconds, and refuses an answer with one it cannot read whole", () => {
    expect(decodeChatLinks({ publishing: "on", links: [LINK] })).toEqual({ publishing: "on", links: [{ id: LINK.id, thread: API_ID, title: "Our prices",
      includeDetails: false, createdAt: 1000, expiresAt: 1000 + 7 * 86_400, opens: 2, messages: 4 }] });
    expect(decodeChatLinks({ publishing: "on", links: [LINK, { ...LINK, opens: "2" }] })).toBeNull();
    expect(decodeChatLinks({ publishing: "maybe", links: [] })).toBeNull();
  });

  it("stops a link with the session of the shop it names, and only says so when the API did", async () => {
    const { link, calls } = fakeLink("owner", (c) => ({ kind: "ok", status: 200, json: { id: (c.body as { id: string }).id } }));
    const ops = chatLinkHandlers(link, target, () => true);
    expect(await ops["chatLinks.stop"]({ shop: SHOP, id: LINK.id })).toEqual({ id: LINK.id });
    expect(calls).toEqual([{ method: "POST", shop: SHOP, path: "/v1/chat-links/stop", body: { id: LINK.id } }]);
    expect(await refusal(ops["chatLinks.stop"]({ shop: "pilot:other", id: LINK.id }))).toMatchObject({ code: "not_found" });
    expect(calls).toHaveLength(1);
  });
});
