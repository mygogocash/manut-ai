// The first run in the app's store, on the demo runtime (item 329): whether the app opens on it, when what the person typed is
// kept on this computer (`manut.shop`), how making the workspace ends it for good (`manut.onboarded`), what it says if this
// computer cannot keep it, the hello Home shows once, and how Settings opens it again. The test node has no localStorage of its
// own, so each test hands the store one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "./store";
import { MockHost, MockRuntime } from "../runtime/mock";
import { startFlow } from "../onboarding/flow";
import { EMPTY_SHOP } from "../onboarding/shop";

/** A localStorage that lives in a Map, with the Map in reach of the test. `full` makes every write be dropped, as a full or
 *  blocked store does. */
function memoryStorage(seed: Record<string, string> = {}, full = false) {
  const map = new Map(Object.entries(seed));
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (!full) map.set(k, String(v));
    },
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  vi.stubGlobal("localStorage", storage);
  return map;
}

async function demoStore() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  return store;
}

const SAVED = { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["products"], places: ["line", "shopee"] } as const;

/** Welcome, the name, and the chips' page, with `name` typed. */
function toChips(store: Awaited<ReturnType<typeof demoStore>>, name = "Northlight Studio") {
  const a = store.actions;
  a.firstRunDo({ type: "next" });
  a.firstRunDo({ type: "name", value: name });
  a.firstRunDo({ type: "next" });
}

describe("the first run in the store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens on Welcome on a computer that never made its workspace, holding what was saved before a quit", async () => {
    memoryStorage({ "manut.shop": JSON.stringify(SAVED) });
    const store = await demoStore();
    expect(store.getState().ui.shop).toEqual({ ...SAVED, does: [...SAVED.does], places: [...SAVED.places] });
    expect(store.getState().ui.firstRun).toEqual(startFlow("welcome", store.getState().ui.shop));
    expect(store.getState().ui.view).toBe("home");
    expect(store.getState().ui.hello).toBeNull();
  });

  it("does not open once the workspace was made", async () => {
    memoryStorage({ "manut.onboarded": "1" });
    const store = await demoStore();
    expect(store.getState().ui.firstRun).toBeNull();
    expect(store.getState().ui.shop).toEqual(EMPTY_SHOP);
  });

  it("keeps the name when its Continue moves on, cleaned as it is kept, and writes nothing for Back, typing or a refused Continue", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun?.problems).toEqual(["name"]);
    a.firstRunDo({ type: "name", value: " Northlight  Studio " });
    a.firstRunDo({ type: "back" });
    a.firstRunDo({ type: "next" });
    expect(saved.has("manut.shop")).toBe(false);
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun?.screen).toBe("about");
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual({ ...EMPTY_SHOP, shop: "Northlight Studio" });
    // the setup is not over: only making the workspace marks it done
    expect(saved.has("manut.onboarded")).toBe(false);
    // the draft keeps the words as typed until the workspace is made
    expect(store.getState().ui.firstRun?.draft.shop).toBe(" Northlight  Studio ");
  });

  it("makes the workspace on Continue: keeps the picks, marks the setup done for good, opens Home and says hello once", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    toChips(store);
    a.firstRunDo({ type: "does", kind: "food" });
    a.firstRunDo({ type: "place", channel: "instagram" });
    // the person wandered to a member's chat behind the setup (a notification's click can do that)
    await a.selectBot("nam");
    const making = a.firstRunMake();
    // the ring shows while it is made, and a second press during it does nothing
    expect(store.getState().ui.firstRun?.making).toBe("making");
    void a.firstRunMake();
    await making;
    const s = store.getState();
    expect(s.ui.firstRun).toBeNull();
    expect(s.ui.view).toBe("home");
    expect(saved.get("manut.onboarded")).toBe("1");
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual({ ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food"], places: ["instagram"] });
    expect(s.ui.shop.shop).toBe("Northlight Studio");
    expect(s.ui.hello).toEqual({ asks: false });
    // the hello ends at the first send or on leaving Home
    a.endHello();
    expect(store.getState().ui.hello).toBeNull();
  });

  it("makes it on Skip with both rows unanswered, and the hello says Manut will ask once, in chat", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    toChips(store);
    a.firstRunDo({ type: "does", kind: "food" });
    a.firstRunDo({ type: "skip" });
    await a.firstRunMake();
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual({ ...EMPTY_SHOP, shop: "Northlight Studio" });
    expect(store.getState().ui.hello).toEqual({ asks: true });
  });

  it("makes nothing without a name, and not from another page", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    await a.firstRunMake();
    a.firstRunDo({ type: "next" });
    await a.firstRunMake();
    expect(saved.has("manut.onboarded")).toBe(false);
    expect(store.getState().ui.firstRun?.screen).toBe("name");
  });

  it("leaves the completion marker unset when the profile does not read back, so a restart runs the setup again", async () => {
    // a store that takes the small marker but drops the larger profile
    const map = memoryStorage();
    const real = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => real.getItem(k),
      setItem: (k: string, v: string) => (k === "manut.shop" ? undefined : real.setItem(k, v)),
      removeItem: (k: string) => real.removeItem(k),
    });
    const store = await demoStore();
    const a = store.actions;
    toChips(store);
    await a.firstRunMake();
    expect(store.getState().ui.firstRun).toMatchObject({ making: "failed" });
    expect(map.has("manut.onboarded")).toBe(false);
  });

  it("says it could not make the workspace when this computer cannot keep it, keeps what was typed, and tries again on the next press", async () => {
    memoryStorage({}, true);
    const store = await demoStore();
    const a = store.actions;
    toChips(store);
    a.firstRunDo({ type: "does", kind: "service" });
    await a.firstRunMake();
    const flow = store.getState().ui.firstRun;
    expect(flow).toMatchObject({ screen: "about", making: "failed", draft: { shop: "Northlight Studio", does: ["service"] } });
    expect(store.getState().ui.hello).toBeNull();
    // the next move clears the error, and a computer that now keeps it makes the workspace
    const saved = memoryStorage();
    a.firstRunDo({ type: "place", channel: "line" });
    expect(store.getState().ui.firstRun?.making).toBeNull();
    await a.firstRunMake();
    expect(store.getState().ui.firstRun).toBeNull();
    expect(saved.get("manut.onboarded")).toBe("1");
  });

  it("opens again from Settings on the name, holding what was saved, with no hello when it ends", async () => {
    const saved = memoryStorage({ "manut.onboarded": "1", "manut.shop": JSON.stringify(SAVED) });
    const store = await demoStore();
    const a = store.actions;
    a.openSettings();
    a.openFirstRun();
    expect(store.getState().ui.firstRun).toEqual(startFlow("name", store.getState().ui.shop));
    a.firstRunDo({ type: "name", value: "Northlight Studio Cafe" });
    a.firstRunDo({ type: "next" });
    await a.firstRunMake();
    expect(JSON.parse(saved.get("manut.shop")!)).toMatchObject({ shop: "Northlight Studio Cafe", does: ["products"], places: ["line", "shopee"] });
    expect(store.getState().ui).toMatchObject({ firstRun: null, view: "home", hello: null });
  });

  it("opens and ends without storage too, as a computer that cannot keep the answer", async () => {
    const store = await demoStore();
    expect(store.getState().ui.firstRun?.screen).toBe("welcome");
    store.actions.firstRunEnd();
    expect(store.getState().ui.firstRun).toBeNull();
  });
});
