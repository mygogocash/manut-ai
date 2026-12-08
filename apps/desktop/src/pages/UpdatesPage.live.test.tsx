// @vitest-environment jsdom
// The Updates page as it lives (item 333a, CodeRabbit's review of #525), mounted with a stand-in store: what a drawn view cannot
// show, which is what the page does when the cloud's feed is down, when an older page answers after the shop went away and came
// back, and when this Mac's storage refuses the person's "It was me".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { UpdatePost } from "../runtime/updates";
import { UPDATES_SHOWN } from "./updates";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Feed = { shop: string; posts: UpdatePost[]; next: string | null };
const h = vi.hoisted(() => {
  const st = { shops: { current: "pilot:a" as string | null, switching: null as string | null, list: [] as unknown[] }, bots: [] as unknown[] };
  const listeners = new Set<() => void>();
  return {
    st,
    listeners,
    kitRows: [] as unknown[],
    updatesList: undefined as unknown as (cursor?: string) => Promise<unknown>,
    updatesSummary: undefined as unknown as () => Promise<unknown>,
    updatesSetSummary: undefined as unknown as (p: unknown) => Promise<unknown>,
  };
});
vi.mock("../state/store", () => ({
  useStore: () => {
    const snap = useSyncExternalStore(
      (l) => (h.listeners.add(l), () => h.listeners.delete(l)),
      () => JSON.stringify(h.st),
    );
    return { ...JSON.parse(snap), closeSettings: () => {} };
  },
  getStore: () => ({ getState: () => h.st, actions: { updatesList: (c?: string) => h.updatesList(c), updatesSummary: () => h.updatesSummary(),
    updatesSetSummary: (p: unknown) => h.updatesSetSummary(p) } }),
}));
// The face is the avatar's own business (it reads the store's chat targets and pictures); the page only places it.
vi.mock("../ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ui")>()), Avatar: () => null }));
vi.mock("../code/Lanes", () => ({ laneStoresNow: () => ({}), laneRowsFrom: () => h.kitRows, openLane: () => {} }));

const { UpdatesPage } = await import("./UpdatesPage");

const post = (id: string, at: number): UpdatePost => ({ id, kind: "job.done", member: "ton", at, opens: { task: id }, params: { taskId: id } });
const setShop = (current: string) => {
  h.st.shops.current = current;
  for (const l of h.listeners) l();
};

describe("the Updates page, mounted", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const ids = () => [...host.querySelectorAll("[data-testid=upd-open]")].length;
  const open = () => act(async () => root.render(<UpdatesPage />));
  const click = (el: Element | null) => act(async () => (el as HTMLElement).click());

  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    h.kitRows = [];
    h.st.shops.current = "pilot:a";
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("pages this Mac's own Kit posts with Show older when the cloud's feed could not be read", async () => {
    const now = Date.now();
    h.kitRows = Array.from({ length: 25 }, (_, i) => ({ id: `l${i}`, status: "checked", endedAt: now - i * 60_000, lastAt: now - i * 60_000 }));
    h.updatesList = () => Promise.reject(new Error("down"));
    await open();
    expect(q("upd-failed")).not.toBeNull();
    expect(ids()).toBe(UPDATES_SHOWN);
    await click(q("upd-older"));
    expect(ids()).toBe(25);
    expect(q("upd-older")).toBeNull();
  });

  it("drops an older page that answers after the shop went away and came back and its feed was read again", async () => {
    const now = Date.now();
    const page = (tag: string, next: string | null): Feed => ({ shop: "pilot:a", next,
      posts: Array.from({ length: UPDATES_SHOWN }, (_, i) => post(`${tag}${i}`, now - i * 60_000 - (tag === "n" ? 0 : 1_000_000))) });
    let reads = 0;
    let finishOlder: (f: Feed) => void = () => {};
    h.updatesList = (cursor) => {
      if (cursor) return new Promise((done) => (finishOlder = done as (f: Feed) => void));
      reads += 1;
      return Promise.resolve({ ...page(reads === 1 ? "o" : "n", "c1"), shop: h.st.shops.current });
    };
    await open();
    expect(ids()).toBe(UPDATES_SHOWN);
    await click(q("upd-older"));
    // the older page is on its way; the person goes to another shop and back, and the feed is read again
    await act(async () => setShop("pilot:b"));
    await act(async () => setShop("pilot:a"));
    expect(ids()).toBe(UPDATES_SHOWN);
    await act(async () => finishOlder({ shop: "pilot:a", posts: [post("late", now - 9_000_000)], next: null }));
    // the new feed stands, whole, with its own older page still to read, and the late answer's posts are not in it
    expect(ids()).toBe(UPDATES_SHOWN);
    expect(host.innerHTML).not.toContain("late");
    expect(q("upd-older")).not.toBeNull();
  });

  it("does not let an older page that failed after the shop changed put an error on the newer request's feed", async () => {
    const now = Date.now();
    const page: Feed = { shop: "pilot:a", next: "c1",
      posts: Array.from({ length: UPDATES_SHOWN }, (_, i) => post(`p${i}`, now - i * 60_000)) };
    const olderCalls: { fail: () => void; finish: (f: Feed) => void }[] = [];
    let firsts = 0;
    h.updatesList = (cursor) => {
      if (cursor) return new Promise((done, fail) => olderCalls.push({ finish: done as (f: Feed) => void, fail: () => fail(new Error("down")) }));
      firsts += 1;
      // Only the first page read answers; the ones after a shop switch stay pending, so the feed on screen is still the first.
      return firsts === 1 ? Promise.resolve({ ...page, shop: h.st.shops.current }) : new Promise(() => {});
    };
    await open();
    await click(q("upd-older"));
    await act(async () => setShop("pilot:b"));
    await act(async () => setShop("pilot:a"));
    await click(q("upd-older"));
    expect(olderCalls).toHaveLength(2);
    // The first request fails while the second is still on its way: the banner is the second's to raise, not the first's.
    await act(async () => olderCalls[0]!.fail());
    expect(q("upd-older-failed")).toBeNull();
    expect(q("upd-older")?.getAttribute("aria-busy")).toBe("true");
    await act(async () => olderCalls[1]!.finish({ shop: "pilot:a", posts: [post("more", now - 9_000_000)], next: null }));
    expect(q("upd-older-failed")).toBeNull();
  });

  it("keeps the owner's saved switch when a read sent before the save answers after it", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = (on: boolean) => ({ on, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 });
    const reads: ((v: unknown) => void)[] = [];
    let first = true;
    h.updatesSummary = () => {
      if (first) {
        first = false;
        return Promise.resolve({ shop: "pilot:a", summary: sw(false) });
      }
      return new Promise((done) => reads.push(done));
    };
    let finishSave: (v: unknown) => void = () => {};
    let sent: unknown = null;
    h.updatesSetSummary = (p) => {
      sent = p;
      return new Promise((done) => (finishSave = done));
    };
    await open();
    // a second read is on its way (the shop went away and came back) when the owner presses the switch
    await act(async () => setShop("pilot:b"));
    await act(async () => setShop("pilot:a"));
    expect(reads.length).toBe(2);
    await click(q("upd-summary-switch"));
    // the write names the shop the owner acted on
    expect(sent).toMatchObject({ shop: "pilot:a", on: true });
    await act(async () => finishSave({ shop: "pilot:a", summary: sw(true) }));
    expect(q("upd-summary-switch")?.getAttribute("aria-checked")).toBe("true");
    // the older read answers last, with the value from before the save: it must not undo it
    await act(async () => reads[1]!({ shop: "pilot:a", summary: sw(false) }));
    expect(q("upd-summary-switch")?.getAttribute("aria-checked")).toBe("true");
  });

  it("shows another shop's switch when a save for the shop before it is still on its way", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = (on: boolean) => ({ on, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 });
    h.updatesSummary = () => Promise.resolve({ shop: h.st.shops.current, summary: sw(false) });
    h.updatesSetSummary = () => new Promise(() => {});
    await open();
    await click(q("upd-summary-switch"));
    // the owner goes to another shop while the first one's save is still out: that shop's own read must be shown
    await act(async () => setShop("pilot:b"));
    expect(q("upd-summary-switch")?.getAttribute("aria-checked")).toBe("false");
  });

  it("shows the current shop's card and its error when a save fails after the owner went to another shop and back", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = (on: boolean) => ({ on, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 });
    let summaryReads = 0;
    h.updatesSummary = () => {
      summaryReads += 1;
      return Promise.resolve({ shop: h.st.shops.current, summary: sw(false) });
    };
    let failSave: (e: Error) => void = () => {};
    h.updatesSetSummary = () => new Promise((_done, fail) => (failSave = fail));
    await open();
    await click(q("upd-summary-switch"));
    // B's switch is read and shown; A's read on the way back is dropped because A's save is still out
    await act(async () => setShop("pilot:b"));
    await act(async () => setShop("pilot:a"));
    expect(q("upd-summary-switch")).toBeNull();
    const before = summaryReads;
    await act(async () => failSave(new Error("down")));
    // A's own switch is read again, so its card and the error are there with no retry needed
    expect(summaryReads).toBe(before + 1);
    expect(q("upd-summary-switch")).not.toBeNull();
    expect(q("upd-summary-failed")).not.toBeNull();
  });

  it("shows no switch when the runtime answers the read for another shop than the page's", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    h.updatesSummary = () => Promise.resolve({ shop: "pilot:other", summary: { on: true, hour: 8, minute: 0,
      timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 } });
    await open();
    expect(q("upd-summary-switch")).toBeNull();
  });

  it("sends the language the owner reads the app in with each save, read when the save is sent", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 };
    h.updatesSummary = () => Promise.resolve({ shop: h.st.shops.current, summary: sw });
    const sent: unknown[] = [];
    h.updatesSetSummary = (p) => {
      sent.push(p);
      return Promise.resolve({ shop: "pilot:a", summary: sw });
    };
    await open();
    // The language changes after the card was drawn: the one at the click is the one sent.
    await act(async () => setLang("ja"));
    await click(q("upd-summary-switch"));
    expect(sent).toEqual([{ shop: "pilot:a", on: true, language: "ja" }]);
    await act(async () => setLang("zh"));
    await click(q("upd-summary-switch"));
    expect(sent[1]).toEqual({ shop: "pilot:a", on: true, language: "zh" });
  });

  it("reads the switch again after every failed save, since the server may have saved it", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 };
    let summaryReads = 0;
    h.updatesSummary = () => {
      summaryReads += 1;
      return Promise.resolve({ shop: h.st.shops.current, summary: sw });
    };
    h.updatesSetSummary = () => Promise.reject(new Error("down"));
    await open();
    await click(q("upd-summary-switch"));
    expect(summaryReads).toBe(2);
    expect(q("upd-summary-failed")).not.toBeNull();
  });

  it("keeps the card and its alert when a failed save's own re-read fails too", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 };
    let reads = 0;
    h.updatesSummary = () => (++reads === 1 ? Promise.resolve({ shop: h.st.shops.current, summary: sw }) : Promise.reject(new Error("down")));
    h.updatesSetSummary = () => Promise.reject(new Error("down"));
    await open();
    await click(q("upd-summary-switch"));
    expect(reads).toBe(2);
    // the card stays with its failure, so the owner can press the switch again
    expect(q("upd-summary-switch")).not.toBeNull();
    expect(q("upd-summary-failed")).not.toBeNull();
  });

  it("says the switch could not be read, with its own Try again, when the feed is fine; and says nothing for a helper", async () => {
    h.updatesList = (_cursor) => Promise.resolve({ shop: h.st.shops.current, posts: [], next: null });
    const sw = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 };
    let reads = 0;
    h.updatesSummary = () => (++reads === 1 ? Promise.reject(new Error("down")) : Promise.resolve({ shop: h.st.shops.current, summary: sw }));
    await open();
    expect(q("upd-failed")).toBeNull();
    expect(q("upd-summary-switch")).toBeNull();
    expect(q("upd-summary-unread")).not.toBeNull();
    await click(q("upd-summary-retry"));
    expect(reads).toBe(2);
    expect(q("upd-summary-switch")).not.toBeNull();
    expect(q("upd-summary-unread")).toBeNull();

    // A helper's answer is a switch that is not theirs (summary null): no card, and no banner.
    act(() => root.unmount());
    root = createRoot(host);
    h.updatesSummary = () => Promise.resolve({ shop: h.st.shops.current, summary: null });
    await open();
    expect(q("upd-summary-switch")).toBeNull();
    expect(q("upd-summary-unread")).toBeNull();
  });

  it("keeps the loading state of the current shop's older page when another shop's older page answers late", async () => {
    const now = Date.now();
    const page = (shop: string, next: string | null): Feed => ({ shop, next,
      posts: Array.from({ length: UPDATES_SHOWN }, (_, i) => post(`${shop}${i}`, now - i * 60_000)) });
    const asked: string[] = [];
    const finish: Record<string, (f: Feed) => void> = {};
    h.updatesList = (cursor) => {
      const shop = h.st.shops.current as string;
      if (!cursor) return Promise.resolve(page(shop, "c1"));
      asked.push(shop);
      return new Promise((done) => (finish[shop] = done as (f: Feed) => void));
    };
    await open();
    await click(q("upd-older"));
    await act(async () => setShop("pilot:b"));
    await click(q("upd-older"));
    expect(asked).toEqual(["pilot:a", "pilot:b"]);
    // shop A's page answers while B's is still on its way: B stays loading, so a second click asks nothing again
    await act(async () => finish["pilot:a"]!({ shop: "pilot:a", posts: [post("late", now - 9_000_000)], next: null }));
    expect(q("upd-older")?.getAttribute("aria-busy")).toBe("true");
    await click(q("upd-older"));
    expect(asked).toEqual(["pilot:a", "pilot:b"]);
  });

  it("keeps a sign-in rested when the storage refuses to keep it", async () => {
    const now = Date.now();
    h.updatesList = () => Promise.resolve({ shop: "pilot:a", next: null, posts: [{ ...post("d1", now - 60_000), kind: "device.new", member: "manut", opens: { page: "people" }, params: {} }] });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    await open();
    await click(q("upd-me"));
    expect(q("upd-me")).toBeNull();
    expect(q("upd-seen")).not.toBeNull();
  });
});
