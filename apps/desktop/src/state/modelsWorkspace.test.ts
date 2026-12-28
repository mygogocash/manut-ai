// @vitest-environment jsdom
// Finding PRRT_kwDOV4SctM7JH5zQ (item 383c4a): `loadModels` guards against workspace switches, and `shop.switched`
// empties cached model options so a late response from workspace A never fills workspace B's menu of AIs.
import { describe, expect, it } from "vitest";
import type { BridgeStatus } from "../lib/bridge";
import type { BridgeEvent, ModelOptions } from "../lib/protocol";
import { createStore, type BridgeLike } from "./store";

const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
};

const signal = () => {
  let tell!: () => void;
  const seen = new Promise<void>((r) => (tell = r));
  return { seen, tell };
};

const optionsFor = (model: string, inputSatangPerMillion: number): ModelOptions => ({
  providers: [{ slug: "anthropic", name: "Anthropic", models: [model] }],
  current: { model, provider: "anthropic", reasoning: "" },
  reasoning_levels: [],
  prices: { [model]: { inputSatangPerMillion, outputSatangPerMillion: inputSatangPerMillion * 5 } },
});

function twoShopModels() {
  let statusH: ((s: BridgeStatus) => void) | null = null;
  let shown = "a";
  let refuseSwitchTo: string | null = null;
  const byShop: Record<string, ModelOptions> = {
    a: optionsFor("model-shop-a", 350),
    b: optionsFor("model-shop-b", 7000),
  };
  const holds = new Map<string, { wait: Promise<void>; arrived: () => void; fail?: boolean }>();
  const holdNext = (shop: string, fail = false) => {
    const g = gate();
    const s = signal();
    holds.set(shop, { wait: g.wait, arrived: s.tell, fail });
    return { arrived: s.seen, release: g.open };
  };
  const bridge: BridgeLike = {
    connect: async () => statusH?.("open"),
    onAny: (_h: (ev: BridgeEvent) => void) => () => {},
    onStatus: (h) => ((statusH = h), () => {}),
    request: (async (op: string, params: Record<string, unknown>) => {
      switch (op) {
        case "hello":
          return { bridge: "mock", version: "0", hermes: { home: "/h" } };
        case "bots.list":
          return {
            bots: [{ name: "buddy", display_name: "Manut", is_default: true, model: "", provider: "", description: "", status: "online", running: false }],
          };
        case "chat.open":
          return { session_id: "s-buddy", messages: [], running: false, model: "", provider: "", reasoning: "" };
        case "shops.list":
          return {
            shops: [
              { id: "a", name: "Shop A", owner: "Fon", role: "owner" },
              { id: "b", name: "Shop B", owner: "Fon", role: "owner" },
              { id: "c", name: "Shop C", owner: "Fon", role: "owner" },
            ],
            current: shown,
            left: [],
          };
        case "shops.switch": {
          const target = String(params.shop);
          if (refuseSwitchTo === target) throw new Error("switch refused");
          shown = target;
          return { current: shown };
        }
        case "models.options": {
          const at = shown;
          // Capture the workspace's response before waiting so a late reply still carries the old workspace's options.
          const result = byShop[at];
          const h = holds.get(at);
          if (h) {
            holds.delete(at);
            h.arrived();
            await h.wait;
            if (h.fail) throw new Error(`models failed in ${at}`);
          }
          return result;
        }
        case "elsewhere.list":
          return { sessions: [] };
        case "routines.list":
          return { routines: [] };
        case "automations.list":
          return { automations: [] };
        case "threads.list":
          return { threads: [] };
        case "agent.box":
          return { box: null };
        default:
          throw new Error(`unexpected op: ${op}`);
      }
    }) as BridgeLike["request"],
  };
  return {
    bridge,
    holdNext,
    setOptions: (shop: string, opts: ModelOptions) => void (byShop[shop] = opts),
    refuseSwitch: (shop: string | null) => void (refuseSwitchTo = shop),
  };
}

describe("loadModels across workspace switches", () => {
  it("clears models on shop.switched and drops a late answer from workspace A after switching to B", async () => {
    const rt = twoShopModels();
    const store = createStore(rt.bridge, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    expect(store.getState().shops.current).toBe("a");
    expect(store.getState().models.buddy?.current.model).toBe("model-shop-a");

    // Start a model read in workspace A and hold it open.
    const lateA = rt.holdNext("a");
    const reqA = store.actions.loadModels("buddy");
    await lateA.arrived;

    // Switch to workspace B: cached options from A are cleared immediately on shop.switched, and B loads its own.
    const holdB = rt.holdNext("b");
    const switching = store.actions.switchShop("b");
    await holdB.arrived;
    expect(store.getState().shops.current).toBe("b");
    expect(store.getState().models.buddy).toBeUndefined();

    // B's options arrive first.
    holdB.release();
    await switching;
    expect(store.getState().models.buddy?.current.model).toBe("model-shop-b");

    // A's late answer arrives last: it must be dropped so B keeps B's options.
    lateA.release();
    await reqA;
    expect(store.getState().models.buddy?.current.model).toBe("model-shop-b");
  });

  it("drops a late answer from A even after switching A -> B -> A, and drops late errors from an earlier workspace", async () => {
    const rt = twoShopModels();
    const store = createStore(rt.bridge, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();

    const staleA = rt.holdNext("a");
    const reqA = store.actions.loadModels("buddy");
    await staleA.arrived;

    // Switch A -> B -> A while A's first read is still pending, with newer options waiting on the second visit to A.
    await store.actions.switchShop("b");
    rt.setOptions("a", optionsFor("model-shop-a-v2", 500));
    await store.actions.switchShop("a");
    expect(store.getState().models.buddy?.current.model).toBe("model-shop-a-v2");

    staleA.release();
    await reqA;
    expect(store.getState().models.buddy?.current.model).toBe("model-shop-a-v2");

    // A non-quiet error from A that arrives after switching to B does not set B's lastError.
    const failingA = rt.holdNext("a", true);
    const reqFail = store.actions.loadModels("buddy", false);
    await failingA.arrived;
    await store.actions.switchShop("b");
    store.dispatch({ type: "error", message: null });
    failingA.release();
    await reqFail;
    expect(store.getState().lastError).toBeNull();
  });

  it("re-reads models when a refused workspace switch settles back on the same workspace", async () => {
    const rt = twoShopModels();
    const store = createStore(rt.bridge, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();

    // Switch to B and hold B's initial model load open.
    const holdB = rt.holdNext("b");
    const toB = store.actions.switchShop("b");
    await holdB.arrived;
    expect(store.getState().models.buddy).toBeUndefined();

    // Press a switch to C that fails while B's model read is still pending: B's first read is dropped as stale,
    // and settling back on B re-reads B's models so the picker is not left empty.
    rt.refuseSwitch("c");
    await store.actions.switchShop("c");
    holdB.release();
    await toB;
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().shops.current).toBe("b");
    expect(store.getState().models.buddy?.current.model).toBe("model-shop-b");
  });
});
