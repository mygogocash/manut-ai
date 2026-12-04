// The first-run setup in the app's store, on the demo runtime: whether the app opens on it, when what the person typed
// is kept on this computer (`manut.shop`), how an earlier version's copy is migrated in place (item 300), how Skip for
// now and Open Manut AI end it for good (`manut.onboarded`), how the members chosen on Your team are added where the
// runtime lets the person choose, and how Settings opens it again. The test node has no localStorage of its own, so each
// test hands the store one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "./store";
import { MockHost, MockRuntime } from "../runtime/mock";
import { startFlow } from "../onboarding/flow";
import { EMPTY_SHOP, type ShopProfile } from "../onboarding/shop";
import type { TeamState } from "../runtime/mission";

/** A localStorage that lives in a Map, with the Map in reach of the test. */
function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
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

const SAVED: ShopProfile = { person: "Fon", shop: "Bright Studio", does: "Brand design", role: "Owner", kinds: ["writing", "customers"], members: ["nam"] };
/** What the setup kept before item 300: what a shop sold, where, and its main channel. */
const OLD = { person: "Fon", shop: "Baan Mali", sells: "Scented candles and soap", places: ["line", "instagram"], main: "line" };

describe("the first-run setup in the store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens on Welcome on a computer that never finished or skipped it, holding what was saved before a quit", async () => {
    memoryStorage({ "manut.shop": JSON.stringify(SAVED) });
    const store = await demoStore();
    expect(store.getState().ui.shop).toEqual(SAVED);
    expect(store.getState().ui.firstRun).toEqual(startFlow("welcome", SAVED));
    // Home is behind it, ready for when it ends
    expect(store.getState().ui.view).toBe("home");
  });

  it("reads an earlier version's copy once into the new fields and writes it back so, keeping the names", async () => {
    const saved = memoryStorage({ "manut.onboarded": "1", "manut.shop": JSON.stringify(OLD) });
    const store = await demoStore();
    const migrated = { ...EMPTY_SHOP, person: "Fon", shop: "Baan Mali", does: "Scented candles and soap (LINE, Instagram)", kinds: ["customers", "marketing"] };
    expect(store.getState().ui.shop).toEqual(migrated);
    // migrated in place: the old fields are gone from this computer, so they are never read the old way again
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual(migrated);
    // the account row still names the person and their business
    expect(store.getState().ui.shop).toMatchObject({ person: "Fon", shop: "Baan Mali" });
  });

  it("leaves a copy already in this version's shape as it is", async () => {
    const raw = JSON.stringify(SAVED);
    const saved = memoryStorage({ "manut.onboarded": "1", "manut.shop": raw });
    await demoStore();
    expect(saved.get("manut.shop")).toBe(raw);
  });

  it("does not open once it was finished or skipped", async () => {
    memoryStorage({ "manut.onboarded": "1" });
    const store = await demoStore();
    expect(store.getState().ui.firstRun).toBeNull();
    expect(store.getState().ui.shop).toEqual(EMPTY_SHOP);
  });

  it("keeps what was typed when a Next moves on, cleaned as it is kept, and writes nothing for Back, typing or a refused Next", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun?.screen).toBe("about");
    a.firstRunDo({ type: "edit", field: "person", value: " Fon " });
    a.firstRunDo({ type: "edit", field: "shop", value: "Bright  Studio " });
    a.firstRunDo({ type: "back" });
    expect(saved.has("manut.shop")).toBe(false);
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun?.screen).toBe("help");
    const kept = { ...EMPTY_SHOP, person: "Fon", shop: "Bright Studio" };
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual(kept);
    // the account row reads it from here at once
    expect(store.getState().ui.shop).toEqual(kept);
    // the draft keeps the words as typed until the setup ends
    expect(store.getState().ui.firstRun?.draft.shop).toBe("Bright  Studio ");
    // a refused Next writes nothing more
    saved.delete("manut.shop");
    a.firstRunDo({ type: "next" });
    expect(store.getState().ui.firstRun?.problems).toEqual(["kinds"]);
    expect(saved.has("manut.shop")).toBe(false);
  });

  it("ends for good on Skip for now, keeping what was typed, and opens Home", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "edit", field: "shop", value: " Bright Studio" });
    // the person wandered to a member's chat behind the setup before skipping (a notification's click can do that)
    await a.selectBot("nam");
    a.firstRunEnd();
    const s = store.getState();
    expect(s.ui.firstRun).toBeNull();
    expect(s.ui.view).toBe("home");
    expect(saved.get("manut.onboarded")).toBe("1");
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual({ ...EMPTY_SHOP, shop: "Bright Studio" });
    expect(s.ui.shop.shop).toBe("Bright Studio");
    // ending twice changes nothing
    a.firstRunEnd();
    expect(store.getState()).toBe(s);
  });

  it("keeps adding the other chosen members when one addition is refused", async () => {
    memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    const offered = (templates?: string[]): TeamState => ({ paused: false, since: null, members: [], routines: 0, running: [], templates });
    vi.spyOn(a, "teamState").mockResolvedValue(offered(["nam", "ton"]));
    const add = vi.spyOn(a, "teamAdd").mockImplementation(async (name) => {
      if (name === "nam") throw new Error("refused");
      return offered([]);
    });
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "kind", kind: "customers" });
    a.firstRunDo({ type: "kind", kind: "documents" });
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "member", name: "nam" });
    a.firstRunDo({ type: "member", name: "ton" });
    a.firstRunEnd();
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls.map((c) => c[0]).sort()).toEqual(["nam", "ton"]);
  });

  it("adds the members chosen on Your team where the runtime offers them, and nothing in Practice's fixed team", async () => {
    memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    const offered = (templates?: string[]): TeamState => ({ paused: false, since: null, members: [], routines: 0, running: [], templates });
    const state = vi.spyOn(a, "teamState").mockResolvedValue(offered(["nam", "ton"]));
    const add = vi.spyOn(a, "teamAdd").mockResolvedValue(offered([]));
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "kind", kind: "customers" });
    a.firstRunDo({ type: "kind", kind: "writing" });
    a.firstRunDo({ type: "next" });
    a.firstRunDo({ type: "member", name: "nam" });
    a.firstRunDo({ type: "member", name: "pim" });
    a.firstRunEnd();
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    // Pim was chosen but the runtime does not offer it (already on the team, say), so only Nam is added
    expect(add).toHaveBeenCalledWith("nam");
    // Practice: no templates, so nothing is added
    state.mockResolvedValue(offered(undefined));
    add.mockClear();
    a.openFirstRun();
    for (let i = 0; i < 2; i++) a.firstRunDo({ type: "next" });
    a.firstRunEnd();
    await vi.waitFor(() => expect(state).toHaveBeenCalledTimes(2));
    expect(add).not.toHaveBeenCalled();
  });

  it("still tries the next chosen member when one add is refused, and adds nothing on Skip for now", async () => {
    memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    const offered: TeamState = { paused: false, since: null, members: [], routines: 0, running: [], templates: ["nam", "ton"] };
    const state = vi.spyOn(a, "teamState").mockResolvedValue(offered);
    const add = vi.spyOn(a, "teamAdd").mockRejectedValueOnce(new Error("refused")).mockResolvedValue(offered);
    const toTeam = () => {
      a.firstRunDo({ type: "next" });
      a.firstRunDo({ type: "next" });
      a.firstRunDo({ type: "kind", kind: "customers" });
      a.firstRunDo({ type: "kind", kind: "documents" });
      a.firstRunDo({ type: "next" });
    };
    toTeam();
    a.firstRunDo({ type: "member", name: "nam" });
    a.firstRunDo({ type: "member", name: "ton" });
    a.firstRunEnd();
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls.map((c) => c[0])).toEqual(["nam", "ton"]);
    // reopened with those members saved, a skip from About you does not add them again
    state.mockClear();
    add.mockClear();
    a.openFirstRun();
    a.firstRunEnd();
    await Promise.resolve();
    expect(state).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it("asks the runtime nothing at the end when no member was chosen", async () => {
    memoryStorage();
    const store = await demoStore();
    const state = vi.spyOn(store.actions, "teamState");
    store.actions.firstRunEnd();
    expect(state).not.toHaveBeenCalled();
  });

  it("opens again from Settings on About you, holding what was saved, and keeps a change when it ends", async () => {
    const saved = memoryStorage({ "manut.onboarded": "1", "manut.shop": JSON.stringify(SAVED) });
    const store = await demoStore();
    const a = store.actions;
    a.openSettings();
    a.openFirstRun();
    expect(store.getState().ui.firstRun).toEqual(startFlow("about", store.getState().ui.shop));
    a.firstRunDo({ type: "edit", field: "does", value: "Logos" });
    a.firstRunDo({ type: "next" });
    // taking customer messages away takes Nam with it, since only that kind offered Nam
    a.firstRunDo({ type: "kind", kind: "customers" });
    a.firstRunDo({ type: "next" });
    a.firstRunEnd();
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual({ ...SAVED, does: "Logos", kinds: ["writing"], members: [] });
    expect(store.getState().ui).toMatchObject({ firstRun: null, view: "home" });
  });

  it("opens and ends without storage too, as a computer that cannot keep the answer", async () => {
    const store = await demoStore();
    expect(store.getState().ui.firstRun?.screen).toBe("welcome");
    store.actions.firstRunEnd();
    expect(store.getState().ui.firstRun).toBeNull();
  });
});
