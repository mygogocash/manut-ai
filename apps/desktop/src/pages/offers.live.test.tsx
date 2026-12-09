// @vitest-environment jsdom
// The allowance offer on the Manut page (item 237p), mounted with a stand-in store: the card grants nothing by itself, Allow reads
// the routines again and only then opens the night-replies confirm in Customize, Not now goes only once it is written, a late
// answer after a workspace switch changes nothing, and a helper is shown no card.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { RoutineRow } from "../runtime/routines";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => {
  const st = {
    shops: { current: "ws-a" as string | null, switching: null as string | null,
      list: [{ id: "ws-a", role: "owner" }, { id: "ws-b", role: "owner" }, { id: "ws-h", role: "helper" }] },
    bots: [] as unknown[],
  };
  return {
    st,
    listeners: new Set<() => void>(),
    routineList: undefined as unknown as (opts?: { fresh?: boolean }) => Promise<unknown>,
    routineDeclineOffer: undefined as unknown as (shop: string | null, routine: string) => Promise<unknown>,
    openPage: vi.fn(),
    grants: vi.fn(),
  };
});
vi.mock("../state/store", () => ({
  useStore: () => {
    const snap = useSyncExternalStore((l) => (h.listeners.add(l), () => h.listeners.delete(l)), () => JSON.stringify(h.st));
    return { ...JSON.parse(snap), closeSettings: () => {} };
  },
  getStore: () => ({ getState: () => h.st, actions: {
    updatesList: async () => ({ shop: h.st.shops.current, posts: [], next: null }),
    updatesSummary: async () => ({ shop: h.st.shops.current, summary: null }),
    updatesSetSummary: async () => undefined,
    routineList: (opts?: { fresh?: boolean }) => h.routineList(opts),
    routineDeclineOffer: (shop: string | null, routine: string) => h.routineDeclineOffer(shop, routine),
    // Any grant from this page would be a second way round the confirm: none may ever be called.
    routineAllowNightReplies: h.grants,
    openPage: h.openPage,
  } }),
}));
vi.mock("../ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ui")>()), Avatar: () => null }));
vi.mock("../code/Lanes", () => ({ laneStoresNow: () => ({}), laneRowsFrom: () => [], openLane: () => {} }));

const { UpdatesPage } = await import("./UpdatesPage");

const row = (over: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "night-replies", name: "Answer order-status questions", when: "Between 21:00 and 08:00", action: "reply", asksFirst: true,
  enabled: true, next: null, timeZone: "Asia/Bangkok", removable: true, nightReplies: null, nightRepliesAllowable: true,
  nightWindow: { from: "21:00", to: "08:00" }, allowanceOffer: true, ...over,
});
const list = (shop: string, routines: RoutineRow[]) => async () => ({ shop, routines });
/** A promise and its resolver, so a test answers a call exactly when it chooses. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((y, n) => ((resolve = y), (reject = n)));
  return { promise, resolve, reject };
}

describe("the allowance offer card", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const cards = () => [...host.querySelectorAll("[data-testid=upd-offer]")].map((c) => c.getAttribute("data-routine"));
  const open = () => act(async () => root.render(<UpdatesPage />));
  const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
  const setShop = (current: string) =>
    act(async () => {
      h.st.shops.current = current;
      for (const l of h.listeners) l();
    });

  beforeEach(() => {
    setLang("en");
    h.st.shops.current = "ws-a";
    h.openPage.mockReset();
    h.grants.mockReset();
    h.routineList = list("ws-a", [row(), row({ id: "brief", allowanceOffer: false, nightRepliesAllowable: false, nightWindow: null })]);
    h.routineDeclineOffer = async (_shop, routine) => ({ routine: row({ id: routine, allowanceOffer: false }) });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows one card for the offered routine, naming it, its hours and what it never covers", async () => {
    await open();
    expect(cards()).toEqual(["night-replies"]);
    expect(q("upd-offer-ask")?.textContent).toBe("Your last 5 replies from “Answer order-status questions” were approved as written. Answer questions about where a customer's project stands between 21:00 and 08:00 without asking each time?");
    expect(q("upd-offer")?.textContent).toContain("Money, refunds, posts and deletes still ask first.");
    expect(q("upd-offer")?.getAttribute("aria-label")).toBe("Offer: night replies for Answer order-status questions");
  });

  it("Allow reads the routines again and opens the night-replies confirm for that routine, granting nothing itself", async () => {
    await open();
    let reads = 0;
    const base = h.routineList;
    const asked: unknown[] = [];
    h.routineList = (opts) => ((reads += 1), asked.push(opts), base());
    await click(q("upd-offer-allow"));
    expect(reads).toBe(1);
    // a read made now, never a kept one (CodeRabbit on #860)
    expect(asked).toEqual([{ fresh: true }]);
    expect(h.openPage).toHaveBeenCalledWith("customize", { night: { shop: "ws-a", routine: "night-replies" } });
    expect(h.grants).not.toHaveBeenCalled();
  });

  it("Allow opens nothing when the offer closed meanwhile, and says so", async () => {
    await open();
    h.routineList = list("ws-a", [row({ nightReplies: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok", since: 1 }, allowanceOffer: false })]);
    await click(q("upd-offer-allow"));
    expect(h.openPage).not.toHaveBeenCalled();
    expect(cards()).toEqual([]);
    expect(q("upd-offer-note")?.textContent).toBe("That offer has closed. This did not turn anything on.");
  });

  it("Allow opens nothing when the read fails, and the card stays with a way to try again", async () => {
    await open();
    h.routineList = () => Promise.reject(new Error("down"));
    await click(q("upd-offer-allow"));
    expect(h.openPage).not.toHaveBeenCalled();
    expect(q("upd-offer-failed")?.textContent).toBe("Couldn't check this offer. This did not turn anything on. Try again.");
    expect((q("upd-offer-allow") as HTMLButtonElement).disabled).toBe(false);
  });

  it("drops Allow's late answer once the workspace was switched: nothing opens in the other one", async () => {
    await open();
    const held = later<{ shop: string; routines: RoutineRow[] }>();
    h.routineList = () => held.promise;
    await click(q("upd-offer-allow"));
    h.routineList = list("ws-b", []);
    await setShop("ws-b");
    await act(async () => held.resolve({ shop: "ws-a", routines: [row()] }));
    expect(h.openPage).not.toHaveBeenCalled();
    expect(cards()).toEqual([]);
  });

  it("Not now names the routine and its workspace, and the card goes only once it is written, focus moving off it first", async () => {
    await open();
    const held = later<{ routine: RoutineRow }>();
    const asked: unknown[] = [];
    h.routineDeclineOffer = (shop, routine) => (asked.push([shop, routine]), held.promise);
    q("upd-offer-notnow")?.focus();
    await click(q("upd-offer-notnow"));
    expect(asked).toEqual([["ws-a", "night-replies"]]);
    expect(cards()).toEqual(["night-replies"]);
    await act(async () => held.resolve({ routine: row({ allowanceOffer: false }) }));
    expect(cards()).toEqual([]);
    expect(document.activeElement).toBe(q("updates"));
    expect(h.grants).not.toHaveBeenCalled();
  });

  it("with two cards, Not now on one moves the focus to the other's Allow, which is enabled by then (CodeRabbit on #860)", async () => {
    h.routineList = list("ws-a", [row({ id: "night-a", name: "First" }), row({ id: "night-b", name: "Second" })]);
    await open();
    expect(cards()).toEqual(["night-a", "night-b"]);
    const held = later<{ routine: RoutineRow }>();
    h.routineDeclineOffer = () => held.promise;
    const first = host.querySelector<HTMLElement>('[data-routine="night-a"] [data-testid="upd-offer-notnow"]')!;
    first.focus();
    await click(first);
    await act(async () => held.resolve({ routine: row({ id: "night-a", allowanceOffer: false }) }));
    expect(cards()).toEqual(["night-b"]);
    expect(document.activeElement).toBe(host.querySelector('[data-routine="night-b"] [data-testid="upd-offer-allow"]'));
  });

  it("with two cards, Allow on one that finds both closed leaves the focus on the page and not on the other card that goes too (CodeRabbit on #915)", async () => {
    h.routineList = list("ws-a", [row({ id: "night-a", name: "First" }), row({ id: "night-b", name: "Second" })]);
    await open();
    expect(cards()).toEqual(["night-a", "night-b"]);
    h.routineList = list("ws-a", [row({ id: "night-a", allowanceOffer: false }), row({ id: "night-b", allowanceOffer: false })]);
    const first = host.querySelector<HTMLElement>('[data-routine="night-a"] [data-testid="upd-offer-allow"]')!;
    first.focus();
    await click(first);
    expect(cards()).toEqual([]);
    expect(document.activeElement).toBe(q("updates"));
  });

  it("when Allow finds the offer closed, the focus is not left on the removed card", async () => {
    await open();
    h.routineList = list("ws-a", [row({ allowanceOffer: false })]);
    q("upd-offer-allow")?.focus();
    await click(q("upd-offer-allow"));
    expect(cards()).toEqual([]);
    expect(document.activeElement).toBe(q("updates"));
  });

  it("keeps the card with an error when Not now could not be confirmed, and drops it if a read then shows it landed", async () => {
    await open();
    h.routineDeclineOffer = () => Promise.reject(new Error("lost"));
    await click(q("upd-offer-notnow"));
    expect(cards()).toEqual(["night-replies"]);
    expect(q("upd-offer-failed")?.textContent).toBe("Couldn't confirm Not now. Try again.");
    h.routineList = list("ws-a", [row({ allowanceOffer: false })]);
    await click(q("upd-offer-notnow"));
    expect(cards()).toEqual([]);
    expect(q("upd-offer-failed")).toBeNull();
  });

  it("shows a helper no card, and reads no routines for one", async () => {
    let reads = 0;
    h.routineList = () => ((reads += 1), list("ws-h", [row()])());
    h.st.shops.current = "ws-h";
    await open();
    expect(cards()).toEqual([]);
    expect(reads).toBe(0);
  });
});
