// A member's rename or picture can be sent twice and answer in either order, and a picture is prepared before it is sent, while the shop
// shown may change. These cover what the store applies of such answers (CodeRabbit on #381, 6 Dec 2026).
import { describe, expect, it } from "vitest";
import { createStore, type BridgeLike } from "./store";

const tick = () => new Promise((r) => setTimeout(r, 0));

async function opened() {
  const gates: (() => void)[] = [];
  let shop = "a";
  const calls: { op: string; params: any }[] = [];
  const bridge: BridgeLike = {
    connect: async () => {},
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string, params: any) => {
      if (op === "hello") return { bridge: "mock", version: "test", hermes: { home: "/scratch" } };
      if (op === "bots.list")
        return { bots: [{ name: "ton", display_name: "Ton", is_default: false, model: "m", provider: "p", description: "", status: "offline", running: false }] };
      if (op === "shops.list") return { shops: [{ id: "a", name: "A", owner: "Fon", role: "owner" }, { id: "b", name: "B", owner: "Fon", role: "owner" }], current: shop, left: [] };
      if (op === "shops.switch") {
        shop = String(params.shop);
        return {};
      }
      if (op === "bots.rename" || op === "bots.set_avatar") {
        calls.push({ op, params });
        // Each reply is held until the test lets it go, and says what was sent in it.
        await new Promise<void>((r) => gates.push(r));
        return op === "bots.rename" ? { display_name: params.name } : { avatar_rev: params.clear ? null : params.data === "one" ? 1 : 2 };
      }
      if (op === "elsewhere.list") return { sessions: [] };
      if (op === "routines.list") return { routines: [] };
      if (op === "automations.list") return { automations: [] };
      if (op === "models.options") return { providers: [], current: { model: "m", provider: "p", reasoning: "high" }, reasoning_levels: [] };
      return {};
    }) as BridgeLike["request"],
  };
  const store = createStore(bridge);
  await store.actions.init();
  await tick();
  return { store, gates, calls };
}

describe("answers that come in another order than they were sent", () => {
  it("never puts an older rename over a newer one when the first answers last", async () => {
    const { store, gates } = await opened();
    const first = store.actions.renameBot("ton", "One");
    const second = store.actions.renameBot("ton", "Two");
    await tick();
    gates[1]!();
    await second;
    gates[0]!();
    await first;
    expect(store.getState().bots.find((b) => b.name === "ton")?.display_name).toBe("Two");
  });

  it("never puts an older picture revision over a newer one", async () => {
    const { store, gates } = await opened();
    const first = store.actions.setAvatar("ton", "one");
    const second = store.actions.setAvatar("ton", "two");
    await tick();
    gates[1]!();
    await second;
    gates[0]!();
    await first;
    expect(store.getState().bots.find((b) => b.name === "ton")?.avatar_rev).toBe(2);
  });
});

describe("a picture prepared while the shop shown changed", () => {
  it("is refused before anything is sent, and one prepared with no change in between goes", async () => {
    const { store, gates, calls } = await opened();
    const at = store.actions.shopMark();
    await store.actions.switchShop("b");
    await expect(store.actions.setAvatar("ton", "one", at)).rejects.toMatchObject({ code: "shop_moved" });
    expect(calls).toHaveLength(0);
    const fresh = store.actions.setAvatar("ton", "one", store.actions.shopMark());
    await tick();
    gates[0]!();
    await fresh;
    expect(calls).toHaveLength(1);
  });
});
