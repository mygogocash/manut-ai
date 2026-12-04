// Practice's two sample shops (shops.ts): the person's own, which is the demo team's, and Noi Photography, a sample shop they
// help at. /shops puts both shops' requests in Needs you, each naming its shop and offering what the person's role there
// allows; viewing Noi Photography shows Buddy alone with the requests; and switching under the app's store reads every page
// again while every shop's asks stay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeEvent, EventOf } from "../../lib/protocol";
import { createStore, selectAsks, viewedShopName, type ApprovalItem } from "../../state/store";
import { setForwarder } from "../../windows/holder";
import { OWNER_CODE_LIFE_MS, OWNER_CODE_SHAPE } from "../ownerCode";
import { MockHost, MockRuntime } from "./index";
import { HELPED_INTRO, HELPED_REFUSAL, HELPED_SHOP, OWN_SHOP, PRACTICE_OWNER_CODE } from "./shops";

const T0 = 1_800_000_000;

async function open(host = new MockHost({ now: () => T0 })) {
  const rt = new MockRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((e) => events.push(e));
  await rt.connect();
  const asks = () => events.filter((e): e is EventOf<"approval.request"> => e.event === "approval.request");
  return { rt, host, events, asks };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Practice's sample shops", () => {
  it("lists the person's own shop first, unnamed so the app names it as the setup did, then Noi Photography, where they help", async () => {
    const { rt } = await open();
    expect(await rt.request("shops.list", {})).toEqual({
      shops: [
        { id: OWN_SHOP, name: "", owner: "", role: "owner" },
        { id: HELPED_SHOP, name: "Noi Photography", owner: "Noi", role: "helper" },
      ],
      current: OWN_SHOP,
      left: [],
    });
  });

  it("waits on nothing until /shops, then asks in Manut's chat from both shops, each offering what the role there allows", async () => {
    const { rt, asks } = await open();
    expect(asks()).toEqual([]);
    expect((await rt.request("commands.list", { bot: "buddy" })).commands.map((c) => c.name)).toContain("shops");
    await rt.request("chat.send", { bot: "nam", text: "/shops" });
    await vi.advanceTimersByTimeAsync(400);
    const byId = Object.fromEntries(asks().map((a) => [a.request_id, a]));
    expect(Object.keys(byId)).toEqual(["shop-ask-refund-350", "shop-ask-reply-ploy", "shop-ask-refund-120"]);
    for (const a of asks()) expect(a.bot).toBe("buddy");
    // their own shop's refund: theirs to decide, with the note Mint passed on
    expect(byId["shop-ask-refund-350"]).toMatchObject({ kind: "money", choices: ["once", "deny"], shop: { id: OWN_SHOP, role: "owner" }, passed_on: { name: "Mint" } });
    expect(byId["shop-ask-refund-350"].asked_at).toBe(T0 - 40 * 60);
    // at Noi Photography a reply is theirs to decide, and money is Noi's: they may pass it on
    expect(byId["shop-ask-reply-ploy"]).toMatchObject({ kind: "reply", choices: ["once", "deny"], shop: { id: HELPED_SHOP, role: "helper", owner: "Noi" } });
    expect(byId["shop-ask-refund-120"]).toMatchObject({ kind: "money", choices: [], pass_on: true, shop: { role: "helper" } });
  });

  it("takes an answer once where the role may decide, refuses Noi's money, and passes it on once with a note", async () => {
    const { rt } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "/shops" });
    await vi.advanceTimersByTimeAsync(400);
    await expect(rt.request("approval.respond", { bot: "buddy", request_id: "shop-ask-refund-120", choice: "once" })).rejects.toMatchObject({ code: "not_permitted" });
    await rt.request("approval.respond", { bot: "buddy", request_id: "shop-ask-reply-ploy", choice: "once" });
    await expect(rt.request("approval.respond", { bot: "buddy", request_id: "shop-ask-reply-ploy", choice: "deny" })).rejects.toMatchObject({ code: "not_found" });
    await expect(rt.request("approval.pass_on", { bot: "buddy", request_id: "shop-ask-refund-120", note: "  " })).rejects.toMatchObject({ code: "bad_note" });
    expect(await rt.request("approval.pass_on", { bot: "buddy", request_id: "shop-ask-refund-120", note: " Broken jar. " })).toEqual({ passed_on: { name: "", note: "Broken jar.", at: T0 } });
    await expect(rt.request("approval.pass_on", { bot: "buddy", request_id: "shop-ask-refund-120", note: "again" })).rejects.toMatchObject({ code: "already_passed" });
    await expect(rt.request("approval.pass_on", { bot: "buddy", request_id: "shop-ask-refund-350", note: "mine" })).rejects.toMatchObject({ code: "not_a_helper" });
    await expect(rt.request("approval.pass_on", { bot: "buddy", request_id: "shop-ask-reply-ploy", note: "mine" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("viewing Noi Photography shows Manut alone with the requests, and refuses the demo team's writes in words", async () => {
    const { rt, events, asks } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "/shops" });
    await vi.advanceTimersByTimeAsync(400);
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    await vi.advanceTimersByTimeAsync(0);
    expect(events.filter((e) => e.event === "shops.update")).toHaveLength(1);
    expect((await rt.request("shops.list", {})).current).toBe(HELPED_SHOP);
    expect((await rt.request("bots.list", {})).bots.map((b) => b.name)).toEqual(["buddy"]);
    const before = asks().length;
    const chat = await rt.request("chat.open", { bot: "buddy" });
    expect(chat.messages.map((m) => m.text)).toEqual([HELPED_INTRO]);
    await vi.advanceTimersByTimeAsync(0);
    expect(asks().length).toBe(before + 3);
    expect(await rt.request("jobs.list", {})).toEqual({ jobs: [] });
    await expect(rt.request("chat.send", { bot: "buddy", text: "hello" })).rejects.toMatchObject({ code: "not_yet", message: HELPED_REFUSAL });
    await expect(rt.request("shops.switch", { shop: "practice:nowhere" })).rejects.toMatchObject({ code: "not_found" });
    // back at their own shop, the demo team is there again
    await rt.request("shops.switch", { shop: OWN_SHOP });
    expect((await rt.request("bots.list", {})).bots.length).toBeGreaterThan(1);
  });
});

describe("switching shops under the app's store", () => {
  it("reads every page again for the shop now shown, while every shop's asks stay in Needs you", async () => {
    const host = new MockHost({ now: () => T0, pace: 0 });
    const store = createStore(new MockRuntime(host), { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store.actions.init();
    for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(5);
    expect(store.getState().shops).toMatchObject({ current: OWN_SHOP, loaded: true });
    expect(store.getState().shops.list.map((s) => s.id)).toEqual([OWN_SHOP, HELPED_SHOP]);
    await store.actions.selectBot("buddy");
    await store.actions.send("/shops");
    for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(50);
    const shopAsks = () => selectAsks(store.getState()).filter((a) => (a.item as ApprovalItem).shop);
    expect(shopAsks()).toHaveLength(3);
    // asked at their own times, so Needs you can put the newest first
    expect(shopAsks().map((a) => a.ts)).toEqual([T0 - 40 * 60, T0 - 15 * 60, T0 - 5 * 60]);
    expect(store.getState().chats.nam).toBeDefined();
    await store.actions.switchShop(HELPED_SHOP);
    for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(5);
    const s = store.getState();
    expect(s.shops.current).toBe(HELPED_SHOP);
    expect(viewedShopName(s)).toBe("Noi Photography");
    expect(s.bots.map((b) => b.name)).toEqual(["buddy"]);
    // the demo team's chats went with their shop; Buddy's chat is the helped shop's, with every shop's asks in it
    expect(s.chats.nam?.items ?? []).toEqual([]);
    expect(s.chats.buddy.items.filter((i) => i.kind === "assistant").map((i) => (i.kind === "assistant" ? i.text : ""))).toEqual([HELPED_INTRO]);
    expect(shopAsks()).toHaveLength(3);
  });

  // Item 163m (docs/second-window.md "Runtime changes, sign-out or shop switch"): a lane in the second window was moved under the shop shown
  // now, so it comes back to main before another shop is asked for, and no shop is asked for while something the window asked for runs.
  it("gives the lane in the second window back before it asks for another shop, and asks for none while what the window asked for still runs", async () => {
    const host = new MockHost({ now: () => T0, pace: 0 });
    const runtime = new MockRuntime(host);
    const store = createStore(runtime, { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store.actions.init();
    for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(5);
    expect(store.getState().shops.current).toBe(OWN_SHOP);
    const order: string[] = [];
    const request = runtime.request.bind(runtime);
    vi.spyOn(runtime, "request").mockImplementation(((op: string, params: unknown) => {
      if (op === "shops.switch") order.push("shops.switch");
      return request(op as never, params as never);
    }) as never);
    let settled = false;
    setForwarder({
      forward: async () => false,
      main: async () => {},
      held: async () => true,
      giveBack: async () => {},
      scopeChanging: async () => {
        order.push("lane back");
        return settled;
      },
    });
    try {
      // something the window asked for is still running: no other shop is asked for, and the person is told why
      await store.actions.switchShop(HELPED_SHOP);
      for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(5);
      expect(order).toEqual(["lane back"]);
      expect(store.getState().shops.current).toBe(OWN_SHOP);
      expect(store.getState().lastError).toBe(t("second.switchWait"));
      // once it has ended the switch goes on: the lane is back first, and only then is the other shop asked for
      settled = true;
      await store.actions.switchShop(HELPED_SHOP);
      for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(5);
      expect(order).toEqual(["lane back", "lane back", "shops.switch"]);
      expect(store.getState().shops.current).toBe(HELPED_SHOP);
      // the shop already shown is no switch: nothing is given back and nothing is asked for
      order.length = 0;
      await store.actions.switchShop(HELPED_SHOP);
      expect(order).toEqual([]);
    } finally {
      setForwarder(null);
    }
  });
});

// Make your shop in Practice (Settings › Developer, MakeShop.tsx): no network, the API's refusals, and the shop listed with
// the person's others and shown, as the connected runtime shows one the API made.
describe("making a shop in Practice", () => {
  const make = (rt: MockRuntime, params: { name: string; ownerName: string; template: string | null }) =>
    (rt.request as unknown as (op: string, p: unknown) => Promise<{ shop: { id: string } }>)("shops.make", params);
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e: { code: string }) => e.code);

  it("makes a shop of the person's own, lists it after their own and before Noi Photography, and shows it", async () => {
    const { rt, events } = await open();
    const made = await make(rt, { name: "  Khao Hom ", ownerName: "Dao", template: "food" });
    expect(made).toEqual({ shop: { id: "practice:made-1", name: "Khao Hom", owner: "Dao", role: "owner" } });
    await vi.advanceTimersByTimeAsync(50);
    expect(events.some((e) => e.event === "shops.update")).toBe(true);
    expect(await rt.request("shops.list", {})).toEqual({
      shops: [
        { id: OWN_SHOP, name: "", owner: "", role: "owner" },
        { id: "practice:made-1", name: "Khao Hom", owner: "Dao", role: "owner" },
        { id: HELPED_SHOP, name: "Noi Photography", owner: "Noi", role: "helper" },
      ],
      current: "practice:made-1",
      left: [],
    });
    // It is a shop like the others: the switcher moves away from it and back.
    await rt.request("shops.switch", { shop: OWN_SHOP });
    await rt.request("shops.switch", { shop: "practice:made-1" });
    expect((await rt.request("shops.list", {})).current).toBe("practice:made-1");
    // Its people and sign-ins are not pretended: Practice says so in words.
    expect(await refusal(rt.request("people.list", {}))).toBe("not_yet");
  });

  it("refuses as the API would: a name it would not keep, a kind it does not have, a fourth shop", async () => {
    const { rt } = await open();
    expect(await refusal(make(rt, { name: " ", ownerName: "Dao", template: null }))).toBe("invalid_name");
    expect(await refusal(make(rt, { name: "Khao Hom", ownerName: "x".repeat(81), template: null }))).toBe("invalid_owner_name");
    expect(await refusal(make(rt, { name: "Khao Hom", ownerName: "Dao", template: "bakery" }))).toBe("unknown_template");
    for (const name of ["One", "Two", "Three"]) expect((await make(rt, { name, ownerName: "Dao", template: null })).shop.id).toMatch(/^practice:made-/);
    expect(await refusal(make(rt, { name: "Four", ownerName: "Dao", template: null }))).toBe("too_many_shops");
    expect((await rt.request("shops.list", {})).shops).toHaveLength(5);
  });
});

// The owner's link code in Practice (Settings › People): a pretend code in the shape of a real one that ends 15 minutes from now, with
// no network and no account behind it, so a person can walk through asking for one without linking anything.
describe("the link code in Practice", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gives a pretend code in the shape of a real one, ending 15 minutes from now, and sends nothing", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const { rt } = await open();
    const code = await rt.request("shops.ownerCode", {});
    expect(code).toEqual({ code: PRACTICE_OWNER_CODE, expiresAt: T0 + OWNER_CODE_LIFE_MS / 1000 });
    expect(OWNER_CODE_SHAPE.test(code.code)).toBe(true);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("is the person's own and not a shop's: it is given while Noi Photography is shown, too", async () => {
    const { rt } = await open();
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    expect((await rt.request("shops.ownerCode", {})).code).toBe(PRACTICE_OWNER_CODE);
  });
});
