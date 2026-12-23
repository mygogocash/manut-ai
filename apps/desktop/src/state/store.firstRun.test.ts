// The first run in the app's store, on the demo runtime (item 329): whether the app opens on it, when what the person typed is
// kept on this computer (`manut.shop`), how making the workspace ends it for good (`manut.onboarded`), what it says if this
// computer cannot keep it, the hello Home shows once, and how Settings opens it again. The test node has no localStorage of its
// own, so each test hands the store one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "./store";
import { MockHost, MockRuntime } from "../runtime/mock";
import { FIRST_RUN_ASK_KEY, FIRST_RUN_RESUME_KEY, startFlow } from "../onboarding/flow";
import { resetChatgptOfferForTests } from "../chatgpt/offer";
import { onNewChat, resetNewChat } from "../app/newChat";
import { EMPTY_SHOP } from "../onboarding/shop";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";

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
    resetChatgptOfferForTests();
    resetNewChat();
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

  it("makes it on Skip with both rows unanswered, suppresses the immediate repeated prompt, arms inline ChatGPT offer, and requests composer focus", async () => {
    const saved = memoryStorage();
    const store = await demoStore();
    const a = store.actions;
    const focused = vi.fn();
    const off = onNewChat(focused);
    try {
      toChips(store);
      a.firstRunDo({ type: "does", kind: "food" });
      a.firstRunDo({ type: "skip" });
      await a.firstRunMake();
      expect(JSON.parse(saved.get("manut.shop")!)).toEqual({ ...EMPTY_SHOP, shop: "Northlight Studio" });
      expect(saved.get(FIRST_RUN_ASK_KEY)).toBe("done");
      expect(saved.get("manut.chatgptOffer")).toBe("pending");
      expect(store.getState().ui.firstRunAsk).toBeNull();
      expect(store.getState().ui.hello).toEqual({ asks: false });
      expect(focused).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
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

  it("resumes on the name step with partial text after closing midway, and clears resume when going back to Welcome", async () => {
    const saved = memoryStorage();
    const first = await demoStore();
    first.actions.firstRunDo({ type: "next" });
    first.actions.firstRunDo({ type: "name", value: "Northlight " });
    // manut.shop is still unwritten before Continue on name, while resume holds the mid-way step and draft.
    expect(saved.has("manut.shop")).toBe(false);
    expect(saved.has(FIRST_RUN_RESUME_KEY)).toBe(true);

    // Simulate closing and reopening the window with the same localStorage.
    const reopened = await demoStore();
    expect(reopened.getState().ui.firstRun).toEqual(startFlow("name", { ...EMPTY_SHOP, shop: "Northlight " }));

    // Backing up to Welcome clears the resume snapshot so the next launch opens on Welcome.
    reopened.actions.firstRunDo({ type: "back" });
    expect(saved.has(FIRST_RUN_RESUME_KEY)).toBe(false);
    const backAtWelcome = await demoStore();
    expect(backAtWelcome.getState().ui.firstRun?.screen).toBe("welcome");
  });

  it("resumes on the chips step with name and selected chips after closing midway, and clears resume once finished", async () => {
    const saved = memoryStorage();
    const first = await demoStore();
    toChips(first, "Northlight Studio");
    first.actions.firstRunDo({ type: "does", kind: "food" });
    first.actions.firstRunDo({ type: "place", channel: "line" });

    const reopened = await demoStore();
    expect(reopened.getState().ui.firstRun).toEqual(
      startFlow("about", { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food"], places: ["line"] }),
    );

    await reopened.actions.firstRunMake();
    expect(saved.has(FIRST_RUN_RESUME_KEY)).toBe(false);
    expect(saved.get("manut.onboarded")).toBe("1");
    expect(reopened.getState().ui.firstRunAsk).toBeNull();
  });

  it("does not write a first-run resume snapshot when Settings reopens the setup", async () => {
    const saved = memoryStorage({ "manut.onboarded": "1", "manut.shop": JSON.stringify(SAVED) });
    const store = await demoStore();
    store.actions.openFirstRun();
    store.actions.firstRunDo({ type: "name", value: "Renamed Workspace" });
    store.actions.firstRunDo({ type: "next" });
    expect(saved.has(FIRST_RUN_RESUME_KEY)).toBe(false);
  });

  it("suppresses skipped-setup prompts across reloads and workspace switches, and still answers legacy pending follow-ups once", async () => {
    const saved = memoryStorage();
    const first = await demoStore();
    toChips(first, "Northlight Studio");
    first.actions.firstRunDo({ type: "skip" });
    await first.actions.firstRunMake();
    expect(saved.get(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(first.getState().ui.firstRunAsk).toBeNull();

    // Reloading and switching workspaces never re-shows the skipped prompt or onboarding.
    const reloaded = await demoStore();
    expect(reloaded.getState().ui.firstRun).toBeNull();
    expect(reloaded.getState().ui.firstRunAsk).toBeNull();
    await reloaded.actions.switchShop(HELPED_SHOP);
    expect(reloaded.getState().ui.firstRun).toBeNull();
    expect(reloaded.getState().ui.firstRunAsk).toBeNull();
    await reloaded.actions.switchShop(OWN_SHOP);
    expect(reloaded.getState().ui.firstRun).toBeNull();
    expect(reloaded.getState().ui.firstRunAsk).toBeNull();

    // Legacy installs with an explicit pending marker can still answer once, save to runtime memory, and clear it permanently.
    saved.set(FIRST_RUN_ASK_KEY, "pending");
    const host = new MockHost();
    const second = createStore(new MockRuntime(host), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await second.actions.init();
    expect(second.getState().ui.firstRunAsk).toBe("pending");
    expect(second.getState().shops.current).toBe(OWN_SHOP);

    // Empty submission is rejected without touching storage or memory.
    expect(await second.actions.answerFirstRunAsk({ does: [], places: [] })).toEqual({ ok: false, error: "empty" });
    expect(second.getState().ui.firstRunAsk).toBe("pending");

    // Answering saves locally, marks done, and writes a confirmed fact to runtime memory.
    const res = await second.actions.answerFirstRunAsk({ does: ["products"], places: ["line", "shopee"] });
    expect(res).toEqual({
      ok: true,
      shop: { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["products"], places: ["line", "shopee"] },
      remembered: true,
    });
    expect(saved.get(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(JSON.parse(saved.get("manut.shop")!)).toEqual(res.ok ? res.shop : null);
    expect(second.getState().ui.firstRunAsk).toBeNull();
    const listed = await second.actions.memoryList();
    expect(listed.facts.some((f) => f.text === "Work: Sell things. People write on LINE and Shopee." && f.status === "confirmed" && f.source.kind === "owner")).toBe(true);

    // Reopening after answering never asks again and keeps the saved picks.
    const third = await demoStore();
    expect(third.getState().ui.firstRunAsk).toBeNull();
    expect(third.getState().ui.shop).toMatchObject({ shop: "Northlight Studio", does: ["products"], places: ["line", "shopee"] });
  });

  it("treats already_known from memory.remember as remembered and rolls back manut.shop if saving the done marker fails", async () => {
    const map = memoryStorage({
      "manut.onboarded": "1",
      "manut.shop": JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }),
      [FIRST_RUN_ASK_KEY]: "pending",
    });
    const real = localStorage;
    // Allow manut.shop write, block FIRST_RUN_ASK_KEY write to exercise atomic rollback.
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => real.getItem(k),
      setItem: (k: string, v: string) => (k === FIRST_RUN_ASK_KEY ? undefined : real.setItem(k, v)),
      removeItem: (k: string) => real.removeItem(k),
    });
    const host = new MockHost();
    const store = createStore(new MockRuntime(host), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    const failed = await store.actions.answerFirstRunAsk({ does: ["food"], places: [] });
    expect(failed).toEqual({ ok: false, error: "storage" });
    expect(JSON.parse(map.get("manut.shop")!)).toEqual({ ...EMPTY_SHOP, shop: "Northlight Studio" });
    expect(map.get(FIRST_RUN_ASK_KEY)).toBe("pending");
    expect(store.getState().ui.firstRunAsk).toBe("pending");

    // Pre-seed the same fact in runtime memory and restore storage: already_known still reports remembered: true.
    vi.stubGlobal("localStorage", real);
    await store.actions.memoryRemember(OWN_SHOP, "Work: Food and drink.");
    const ok = await store.actions.answerFirstRunAsk({ does: ["food"], places: [] });
    expect(ok).toMatchObject({ ok: true, remembered: true });
  });

  it("keeps the first workspace's id when a save finishes after a switch and leaves the second workspace's state alone", async () => {
    memoryStorage({
      "manut.onboarded": "1",
      "manut.shop": JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }),
      [FIRST_RUN_ASK_KEY]: "pending",
    });
    const rt = new MockRuntime(new MockHost());
    let releaseRemember!: () => void;
    const origRequest = rt.request.bind(rt);
    const rememberSpy = vi.fn();
    rt.request = ((op: string, params: unknown) => {
      if (op === "memory.remember") {
        rememberSpy(params);
        return new Promise((resolve) => {
          releaseRemember = () => resolve(origRequest("memory.remember", params as { shop: string | null; text: string }));
        });
      }
      return origRequest(op as never, params as never);
    }) as typeof rt.request;
    const store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    expect(store.getState().shops.current).toBe(OWN_SHOP);

    const pending = store.actions.answerFirstRunAsk({ does: ["coding"], places: [] });
    expect(rememberSpy).toHaveBeenCalledTimes(1);
    // Switch to the second workspace while the first one's memory.remember is still in flight.
    await store.actions.switchShop(HELPED_SHOP);
    const before = store.getState();
    releaseRemember();
    const res = await pending;

    expect(res).toMatchObject({ ok: true, remembered: true });
    // The request was bound to the workspace that was current when the save began.
    expect(rememberSpy).toHaveBeenCalledWith(expect.objectContaining({ shop: OWN_SHOP }));
    // The late completion changed nothing in the second workspace.
    const after = store.getState();
    expect(after.shops.current).toBe(HELPED_SHOP);
    expect(after.ui.firstRunAsk).toBe(before.ui.firstRunAsk);
    expect(after.ui.shop).toEqual(before.ui.shop);
    expect(after.ui.hello).toEqual(before.ui.hello);
  });

  it("guards against concurrent saves, skips memory.remember in a helped shop, and dismisses permanently on Skip", async () => {
    const saved = memoryStorage({
      "manut.onboarded": "1",
      "manut.shop": JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }),
      [FIRST_RUN_ASK_KEY]: "pending",
    });
    const rt = new MockRuntime(new MockHost());
    let releaseRemember!: () => void;
    const origRequest = rt.request.bind(rt);
    const rememberSpy = vi.fn();
    rt.request = ((op: string, params: unknown) => {
      if (op === "memory.remember") {
        rememberSpy(params);
        return new Promise((resolve) => {
          releaseRemember = () => resolve(origRequest("memory.remember", params as { shop: string | null; text: string }));
        });
      }
      return origRequest(op as never, params as never);
    }) as typeof rt.request;
    const store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();

    const p1 = store.actions.answerFirstRunAsk({ does: ["coding"], places: [] });
    const p2 = store.actions.answerFirstRunAsk({ does: ["food"], places: [] });
    expect(await p2).toEqual({ ok: false, error: "busy" });
    releaseRemember();
    expect(await p1).toMatchObject({ ok: true, remembered: true });
    expect(rememberSpy).toHaveBeenCalledTimes(1);

    // In a helped workspace, saving updates this computer's profile without calling memory.remember.
    saved.set(FIRST_RUN_ASK_KEY, "pending");
    await store.actions.switchShop(HELPED_SHOP);
    expect(store.getState().shops.current).toBe(HELPED_SHOP);
    const helpedRes = await store.actions.answerFirstRunAsk({ does: ["service"], places: [] });
    expect(helpedRes).toMatchObject({ ok: true, remembered: false });
    expect(rememberSpy).toHaveBeenCalledTimes(1);

    // Dismissing refuses to clear the UI when storage drops "done", and succeeds once storage accepts it.
    saved.set(FIRST_RUN_ASK_KEY, "pending");
    saved.set("manut.shop", JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }));
    const real = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => real.getItem(k),
      setItem: (k: string, v: string) => (k === FIRST_RUN_ASK_KEY ? undefined : real.setItem(k, v)),
      removeItem: (k: string) => real.removeItem(k),
    });
    const dismissStore = await demoStore();
    expect(dismissStore.getState().ui.firstRunAsk).toBe("pending");
    expect(dismissStore.actions.dismissFirstRunAsk()).toBe(false);
    expect(saved.get(FIRST_RUN_ASK_KEY)).toBe("pending");
    expect(dismissStore.getState().ui.firstRunAsk).toBe("pending");

    vi.stubGlobal("localStorage", real);
    expect(dismissStore.actions.dismissFirstRunAsk()).toBe(true);
    expect(saved.get(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(dismissStore.getState().ui.firstRunAsk).toBeNull();
    const afterDismiss = await demoStore();
    expect(afterDismiss.getState().ui.firstRunAsk).toBeNull();
  });

  it("keeps firstRunMake retryable if the skipped-setup completion marker cannot persist", async () => {
    const map = memoryStorage();
    const real = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => real.getItem(k),
      setItem: (k: string, v: string) => (k === FIRST_RUN_ASK_KEY ? undefined : real.setItem(k, v)),
      removeItem: (k: string) => real.removeItem(k),
    });
    const store = await demoStore();
    toChips(store, "Northlight Studio");
    store.actions.firstRunDo({ type: "skip" });
    await store.actions.firstRunMake();
    expect(store.getState().ui.firstRun).toMatchObject({ screen: "about", making: "failed" });
    expect(map.has("manut.onboarded")).toBe(false);
    expect(map.has("manut.chatgptOffer")).toBe(false);
    expect(map.has(FIRST_RUN_RESUME_KEY)).toBe(true);

    // Restoring storage lets the retry persist all three keys, arm the inline ChatGPT offer, and clear resume.
    vi.stubGlobal("localStorage", real);
    await store.actions.firstRunMake();
    expect(store.getState().ui.firstRun).toBeNull();
    expect(map.get("manut.onboarded")).toBe("1");
    expect(map.get(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(map.get("manut.chatgptOffer")).toBe("pending");
    expect(map.has(FIRST_RUN_RESUME_KEY)).toBe(false);
  });

  it("keeps a save scoped to its original workspace when switching workspaces while memory.remember is in flight", async () => {
    memoryStorage({
      "manut.onboarded": "1",
      "manut.shop": JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }),
      [FIRST_RUN_ASK_KEY]: "pending",
    });
    const host = new MockHost();
    const rt = new MockRuntime(host);
    let releaseRemember!: () => void;
    const origRequest = rt.request.bind(rt);
    const rememberCalls: Array<{ shop: string | null; text: string }> = [];
    rt.request = ((op: string, params: unknown) => {
      if (op === "memory.remember") {
        rememberCalls.push(params as { shop: string | null; text: string });
        return new Promise((resolve) => {
          releaseRemember = () => resolve(origRequest("memory.remember", params as { shop: string | null; text: string }));
        });
      }
      return origRequest(op as never, params as never);
    }) as typeof rt.request;
    const store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    expect(store.getState().shops.current).toBe(OWN_SHOP);

    // Start saving in workspace 1, switch to workspace 2 before memory.remember settles, then finish.
    const pendingSave = store.actions.answerFirstRunAsk({ does: ["coding"], places: ["line"] });
    await store.actions.switchShop(HELPED_SHOP);
    expect(store.getState().shops.current).toBe(HELPED_SHOP);

    releaseRemember();
    const res = await pendingSave;
    expect(res).toMatchObject({ ok: true, remembered: true });
    // The write kept workspace 1's id and did not alter workspace 2's active selection.
    expect(rememberCalls).toEqual([{ shop: OWN_SHOP, text: "Work: Write code. People write on LINE." }]);
    expect(store.getState().shops.current).toBe(HELPED_SHOP);

    // Switching back to workspace 1 confirms the fact landed in workspace 1's memory.
    await store.actions.switchShop(OWN_SHOP);
    const { facts } = await store.actions.memoryList();
    expect(facts.some((f) => f.text === "Work: Write code. People write on LINE.")).toBe(true);
  });

  it("clears a pending follow-up when the person answers chips via Settings setup again", async () => {
    const saved = memoryStorage({
      "manut.onboarded": "1",
      "manut.shop": JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }),
      [FIRST_RUN_ASK_KEY]: "pending",
    });
    const store = await demoStore();
    expect(store.getState().ui.firstRunAsk).toBe("pending");
    store.actions.openFirstRun();
    store.actions.firstRunDo({ type: "next" });
    store.actions.firstRunDo({ type: "does", kind: "content" });
    await store.actions.firstRunMake();
    expect(saved.get(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(store.getState().ui.firstRunAsk).toBeNull();
  });

  it("sends the first-run workspace name to the active owned workspace via workspace.rename so the switcher updates (item 371)", async () => {
    memoryStorage();
    const rt = new MockRuntime(new MockHost());
    const renames: { shop: string; name: string }[] = [];
    const origRequest = rt.request.bind(rt);
    rt.request = (async (op: string, params: Record<string, unknown>) => {
      if (op === "shops.list") {
        const res = await origRequest("shops.list", {});
        // Simulate a connected workspace whose default server-side name is "My workspace".
        return {
          ...res,
          shops: res.shops.map((s) => (s.id === OWN_SHOP && !s.name ? { ...s, name: "My workspace" } : s)),
        };
      }
      if (op === "workspace.rename") {
        renames.push(params as { shop: string; name: string });
      }
      return origRequest(op as never, params as never);
    }) as typeof rt.request;

    const store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    expect(store.getState().shops.list.find((s) => s.id === OWN_SHOP)?.name).toBe("My workspace");

    toChips(store, "Northlight Studio");
    await store.actions.firstRunMake();

    expect(renames).toEqual([{ shop: OWN_SHOP, name: "Northlight Studio" }]);
    expect(store.getState().shops.list.find((s) => s.id === OWN_SHOP)?.name).toBe("Northlight Studio");
  });

  it("shows 'Couldn't open <name>.' instead of raw transport errors when switching workspaces fails (item 371)", async () => {
    memoryStorage({ "manut.onboarded": "1" });
    const rt = new MockRuntime(new MockHost());
    const origRequest = rt.request.bind(rt);
    rt.request = (async (op: string, params: Record<string, unknown>) => {
      if (op === "shops.switch") {
        throw new Error("ECONNREFUSED 127.0.0.1:8787 internal gateway error");
      }
      return origRequest(op as never, params as never);
    }) as typeof rt.request;

    const store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    expect(store.getState().shops.current).toBe(OWN_SHOP);

    await store.actions.switchShop(HELPED_SHOP);

    expect(store.getState().shops.current).toBe(OWN_SHOP);
    expect(store.getState().lastError).toBe("Couldn't open Noi Photography.");
  });
});
