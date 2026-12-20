// Which workspace's words the app shows (item 361, app/draftScope.ts): the store says which one every page shows, a switch is the one thing
// that makes the boxes read other words, and the first workspace learnt is not a switch but takes what was filed under none.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SHOP_ID } from "./draftCut";
import { draftEpoch, draftShop, isCodingKey, isShopId, isUnfiled, onAdopt, onShopMoved, resetDraftShop, restoreDraftShop, setDraftShop, shopOf, slotOf, splitSlot } from "./draftScope";

afterEach(resetDraftShop);

describe("which workspace is open", () => {
  it("is none until one is told, and then words are filed under their plain chat key", () => {
    expect(draftShop()).toBe("");
    expect(shopOf()).toBe("");
    expect(slotOf("buddy")).toBe("buddy");
    expect(slotOf("buddy", "")).toBe("buddy");
  });

  it("files a member's words under the open workspace, so the same key in another workspace is another slot", () => {
    setDraftShop("shop-a");
    const inA = slotOf("buddy");
    setDraftShop("shop-b");
    const inB = slotOf("buddy");
    expect(inA).not.toBe(inB);
    expect(splitSlot(inA)).toEqual({ shop: "shop-a", key: "buddy" });
    expect(splitSlot(inB)).toEqual({ shop: "shop-b", key: "buddy" });
    // a box that names its workspace files under that one, whichever is open
    expect(slotOf("buddy", "shop-a")).toBe(inA);
  });

  it("files a coding chat's words under its plain key in every workspace: it belongs to none", () => {
    setDraftShop("shop-a");
    expect(slotOf("agent:s1")).toBe("agent:s1");
    expect(slotOf("agent:next-step", "shop-b")).toBe("agent:next-step");
    expect(isCodingKey("agent:several")).toBe(true);
    expect(isCodingKey("buddy")).toBe(false);
    expect(isCodingKey("fold:buddy:t1")).toBe(false);
  });

  it("splits a slot at the first separator, so a chat key may hold anything", () => {
    setDraftShop("shop-a");
    expect(splitSlot(slotOf("a\u0000b"))).toEqual({ shop: "shop-a", key: "a\u0000b" });
    expect(splitSlot("buddy")).toEqual({ shop: "", key: "buddy" });
    expect(isUnfiled("buddy")).toBe(true);
    expect(isUnfiled(slotOf("buddy"))).toBe(false);
    expect(isUnfiled("agent:s1")).toBe(false);
  });

  it("takes only an id that can name a workspace: not empty, not past the bound the runtime puts on one, and without the separator", () => {
    expect(isShopId("shop-a")).toBe(true);
    expect(isShopId("y".repeat(MAX_SHOP_ID))).toBe(true);
    expect(isShopId("y".repeat(MAX_SHOP_ID + 1))).toBe(false);
    expect(isShopId("")).toBe(false);
    expect(isShopId("a\u0000b")).toBe(false);
    for (const bad of ["", "a\u0000b", "y".repeat(MAX_SHOP_ID + 1)]) {
      setDraftShop(bad);
      expect(draftShop()).toBe("");
    }
    // an id that names none, given by a box, files under none
    setDraftShop("shop-a");
    expect(slotOf("buddy", "a\u0000b")).toBe("buddy");
  });

  it("keeps the workspace it was told when it is told none: a sign-out, a runtime with no list, or a list that failed", () => {
    setDraftShop("shop-a");
    setDraftShop(null);
    expect(draftShop()).toBe("shop-a");
    expect(slotOf("buddy")).toBe(slotOf("buddy", "shop-a"));
  });
});

describe("the first workspace learnt is not a switch", () => {
  it("takes what was filed under none, once, and makes no box again", () => {
    const taken: string[] = [];
    const heard: number[] = [];
    const off = [onAdopt((shop) => taken.push(shop)), onShopMoved(() => heard.push(draftEpoch()))];
    setDraftShop("shop-a");
    expect(taken).toEqual(["shop-a"]);
    // the boxes are told, and the epoch that makes them again did not move
    expect(heard).toEqual([0]);
    expect(draftEpoch()).toBe(0);
    // the same workspace again says nothing new
    setDraftShop("shop-a");
    expect(heard).toEqual([0]);
    // and a later workspace takes nothing from none: it is a switch
    setDraftShop("shop-b");
    expect(taken).toEqual(["shop-a"]);
    expect(heard).toEqual([0, 1]);
    for (const stop of off) stop();
  });

  it("is still the first workspace for a box that was opened when none was known and names none", () => {
    setDraftShop("shop-a");
    setDraftShop("shop-b");
    // the alias holds after later switches: what such a box wrote belongs to the workspace that took its words
    expect(shopOf("")).toBe("shop-a");
    expect(slotOf("buddy", "")).toBe(slotOf("buddy", "shop-a"));
    expect(slotOf("buddy")).toBe(slotOf("buddy", "shop-b"));
  });

  it("counts a switch each time another workspace is shown, and not when the same one is told again or none is", () => {
    setDraftShop("shop-a");
    setDraftShop("shop-b");
    setDraftShop("shop-b");
    setDraftShop(null);
    expect(draftEpoch()).toBe(1);
    setDraftShop("shop-a");
    expect(draftEpoch()).toBe(2);
  });

  it("calls an adopter only for the first, however many are listening, and stops when told", () => {
    const calls: string[] = [];
    const stop = onAdopt((shop) => calls.push(`one ${shop}`));
    onAdopt((shop) => calls.push(`two ${shop}`));
    stop();
    setDraftShop("shop-a");
    setDraftShop("shop-b");
    expect(calls).toEqual(["two shop-a"]);
  });
});

describe("the restart snapshot's workspace", () => {
  it("is taken as the open one while none is known, as the first workspace learnt is", () => {
    const taken: string[] = [];
    const stop = onAdopt((shop) => taken.push(shop));
    restoreDraftShop("shop-a");
    expect(draftShop()).toBe("shop-a");
    expect(taken).toEqual(["shop-a"]);
    expect(draftEpoch()).toBe(0);
    // the list that follows says the same: nothing happens, and says another: that is a switch
    setDraftShop("shop-a");
    expect(draftEpoch()).toBe(0);
    setDraftShop("shop-b");
    expect(draftEpoch()).toBe(1);
    stop();
  });

  it("changes nothing once a workspace is known, and takes only an id that can name one", () => {
    restoreDraftShop("a\u0000b");
    expect(draftShop()).toBe("");
    setDraftShop("shop-a");
    restoreDraftShop("shop-b");
    expect(draftShop()).toBe("shop-a");
    expect(draftEpoch()).toBe(0);
  });
});

// Item 377: how many times a deliberate sign-out has cleared what was half done. Everything that writes late compares it with the number it
// took when it began, and a lane's own window is bound to it (windows/owner.ts), so it must never go back, and main's page loaded again must
// read the same number, or it would give back a window opened after the sign-out (windows/display.ts `takeUp`).
describe("the deliberate sign-outs so far", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const kept = () => {
    const values = new Map<string, string>();
    return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
  };

  it("only goes up: a switch of workspace and the workspace's reset leave it as it is", async () => {
    vi.stubGlobal("sessionStorage", kept());
    vi.resetModules();
    const m = await import("./draftScope");
    const start = m.draftGen();
    m.raiseDraftGen();
    expect(m.draftGen()).toBe(start + 1);
    m.setDraftShop("shop-a");
    m.setDraftShop("shop-b");
    m.resetDraftShop();
    expect(m.draftGen()).toBe(start + 1);
    m.raiseDraftGen();
    expect(m.draftGen()).toBe(start + 2);
  });

  it("reads the same number in main's page loaded again", async () => {
    const storage = kept();
    vi.stubGlobal("sessionStorage", storage);
    vi.resetModules();
    const first = await import("./draftScope");
    expect(first.draftGen()).toBe(0);
    first.raiseDraftGen();
    first.raiseDraftGen();
    vi.resetModules();
    const again = await import("./draftScope");
    expect(again.draftGen()).toBe(2);
  });

  // A lane's own window opened before the sign-out is bound to the number before it, which main's page loaded again would read when the new
  // one could not be kept, and take that window up with the words it holds (windows/display.ts `takeUp`). The memo of the window's scope goes
  // instead, and that page gives the window back (display.test.ts: "when this page has no memo of it").
  const WINDOW_SCOPE = "manut.window.scope";
  const full = (values: Map<string, string>) => ({
    getItem: (k: string) => values.get(k) ?? null,
    setItem: () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    },
    removeItem: (k: string) => void values.delete(k),
  });

  it("lets the kept lane window's scope go when the number cannot be kept, so main's page loaded again has no window to take up", async () => {
    const values = new Map([[WINDOW_SCOPE, JSON.stringify(["mock", "shop-a", 0])]]);
    vi.stubGlobal("sessionStorage", full(values));
    vi.resetModules();
    const m = await import("./draftScope");
    m.raiseDraftGen();
    expect(m.draftGen()).toBe(1);
    expect(values.has(WINDOW_SCOPE)).toBe(false);
    // the page loaded again reads the number from before the sign-out, and no scope a window could match
    vi.resetModules();
    expect((await import("./draftScope")).draftGen()).toBe(0);
    expect((await import("../windows/scopeMemo")).sessionMemo.get()).toBeNull();
  });

  it("keeps the kept lane window's scope when the number is kept: the page loaded again reads the new number and compares it", async () => {
    const storage = { ...kept(), removeItem: (k: string) => void storage.values.delete(k) };
    storage.values.set(WINDOW_SCOPE, JSON.stringify(["mock", "shop-a", 0]));
    vi.stubGlobal("sessionStorage", storage);
    vi.resetModules();
    const m = await import("./draftScope");
    m.raiseDraftGen();
    expect(storage.values.get(WINDOW_SCOPE)).toBe(JSON.stringify(["mock", "shop-a", 0]));
    vi.resetModules();
    expect((await import("./draftScope")).draftGen()).toBe(1);
  });

  it("starts from none where there is no session storage, it refuses, or it holds no count, and still goes up", async () => {
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    for (const storage of [undefined, refusing, { getItem: () => "-3", setItem: () => {} }, { getItem: () => "1.5", setItem: () => {} }, { getItem: () => "two", setItem: () => {} }]) {
      if (storage) vi.stubGlobal("sessionStorage", storage);
      vi.resetModules();
      const m = await import("./draftScope");
      expect(m.draftGen()).toBe(0);
      m.raiseDraftGen();
      expect(m.draftGen()).toBe(1);
      vi.unstubAllGlobals();
    }
  });
});
