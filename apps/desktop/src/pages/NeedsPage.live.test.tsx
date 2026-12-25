// @vitest-environment jsdom
// The real Needs you page over a store the test drives (item 362): that the page waits for the start's reads before it says "Nothing needs you",
// says when a read failed and lets Try again read once, puts the focus somewhere when the banner it was on goes, counts "You answered N today" on
// the workspace's own clock across midnight and across workspaces, holds its groups while it is open and per workspace, and listens for J and K
// only while it is open. The view's own states are in needsView.test.tsx, the rules in needsStates.test.ts, answering in
// NeedsPage.answer.test.tsx.
import { act, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordAnswer, reloadAnswers } from "../app/answers";
import { clearHalfDone } from "../app/signOutClear";
import { setLang } from "../i18n";
import { pinComputerZone } from "../lib/zone";
import type { Bot } from "../lib/protocol";
import { forgetShop } from "../runtime/http";
import { blankState } from "../state/blank";
import type { AppState, ApprovalItem } from "../state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the page reads of the store: the state it is given, the actions it calls, and the start's promise. */
const box = vi.hoisted((): {
  listeners: Set<() => void>;
  state: unknown;
  snapshot: unknown;
  actions: Record<string, unknown>;
  resumed: Promise<void>;
  subscribe: (l: () => void) => () => void;
} => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    state: null,
    snapshot: null,
    actions: {},
    resumed: Promise.resolve(),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
});

vi.mock("../state/store", async (original) => {
  const actual = await original<typeof import("../state/store")>();
  return {
    ...actual,
    useStore: () => useSyncExternalStore(box.subscribe, () => box.snapshot) as never,
    getStore: () => ({ getState: () => box.state, subscribe: box.subscribe, actions: box.actions, resumed: box.resumed }) as never,
  };
});
vi.mock("../sessions/sessions", async (original) => ({ ...(await original<typeof import("../sessions/sessions")>()), useSessions: () => ({ list: [], agents: null }) as never }));
vi.mock("../workflows/runner", async (original) => ({ ...(await original<typeof import("../workflows/runner")>()), useWorkflows: () => ({ live: {}, runs: [] }) as never }));
vi.mock("../ui", async (original) => ({ ...(await original<typeof import("../ui")>()), Avatar: () => null }));

const { NeedsPage } = await import("./NeedsPage");
const { groupByMember } = await import("./needsStates");

const bot = (name: string): Bot => ({ name, display_name: name, is_default: false, model: "m", provider: "p", description: "", status: "online", running: false });
const approval = (id: string, ts: number): ApprovalItem => ({ kind: "approval", id: `approval-${id}`, ts, request_id: id, title: `Allow ${id}?`, command: "", choices: ["once", "deny"] });
const chat = (items: ApprovalItem[], openError: string | null = null) => ({ items, loaded: true, openError }) as unknown as AppState["chats"][string];
const asks = (bot: string, n: number, from = 0) => Array.from({ length: n }, (_, i) => approval(`${bot}-${from + i}`, 1_000 + from + i));

/** The state the page reads, as the store would hold it once the team was read, with `over` on top. */
function base(over: Partial<AppState> = {}): AppState {
  const s = blankState();
  return { ...s, botsRead: "read", bots: [bot("Nam"), bot("Mali")], ui: { ...s.ui, roster: ["Nam", "Mali"] }, shops: { ...s.shops, current: "shop-a" }, chats: {}, ...over };
}
/** Changes the store's state and tells the page, as the store does. */
function setState(patch: Partial<AppState>): void {
  box.state = { ...(box.state as AppState), ...patch };
  box.snapshot = { ...(box.state as AppState), ...box.actions };
  for (const l of box.listeners) l();
}
const NOW = Date.UTC(2026, 11, 11, 6, 0, 0); // 13:00 on 11 December in Bangkok, 01:00 in New York

const memory = new Map<string, string>();
let host: HTMLDivElement;
let root: Root;
let release: () => void;
const rereadAsks = vi.fn<() => Promise<boolean>>();
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** What J stops at: each card, and each group's heading. */
const stops = () => [...host.querySelectorAll<HTMLElement>("[data-need-stop]")];
const mount = (ui: ReactNode = <NeedsPage />) => act(async () => root.render(ui));
/** The start has not ended: its reads are still on their way. */
const startPending = () => {
  box.resumed = new Promise<void>((resolve) => (release = resolve));
};

beforeEach(() => {
  setLang("en");
  pinComputerZone("Asia/Bangkok");
  memory.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  });
  reloadAnswers();
  rereadAsks.mockReset();
  box.actions = { rereadAsks, jumpToAsk: vi.fn(), openSession: vi.fn() };
  box.resumed = Promise.resolve();
  box.state = base();
  box.snapshot = { ...(box.state as AppState), ...box.actions };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  pinComputerZone("Asia/Bangkok");
});

describe("the start", () => {
  it("shows the skeleton until the start's reads are over, and only then says 'Nothing needs you'", async () => {
    vi.useFakeTimers();
    startPending();
    await mount();
    expect(q("needs-empty")).toBeNull();
    act(() => void vi.advanceTimersByTime(250));
    expect(host.querySelectorAll(".need-skel")).toHaveLength(2);
    expect(q("needs-empty")).toBeNull();
    await act(async () => release());
    expect(q("needs-empty")).not.toBeNull();
    expect(host.querySelectorAll(".need-skel")).toHaveLength(0);
  });

  it("stays on the skeleton while the team list itself has not answered, even after the start's reads ended", async () => {
    box.state = base({ botsRead: "pending" });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    vi.useFakeTimers();
    await mount();
    act(() => void vi.advanceTimersByTime(250));
    expect(q("needs-empty")).toBeNull();
    expect(host.querySelectorAll(".need-skel")).toHaveLength(2);
    await act(async () => setState({ botsRead: "read" }));
    expect(q("needs-empty")).not.toBeNull();
  });

  it("shows an ask that arrived before the start ended, and no skeleton", async () => {
    startPending();
    box.state = base({ chats: { Nam: chat(asks("Nam", 1)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(all("needs-row")).toHaveLength(1);
    expect(q("needs-loading")).toBeNull();
  });
});

describe("when a read failed", () => {
  it("says so above the cards the page already has, and Try again reads once however many times it is pressed", async () => {
    let finish!: (ok: boolean) => void;
    rereadAsks.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
    box.state = base({ botsRead: "failed", chats: { Nam: chat(asks("Nam", 2)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(q("needs-load-error")).not.toBeNull();
    expect(all("needs-row")).toHaveLength(2);
    const retry = q("needs-retry")!;
    act(() => retry.click());
    act(() => retry.click());
    act(() => retry.click());
    expect(rereadAsks).toHaveBeenCalledTimes(1);
    expect(q("needs-retry")!.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      finish(false);
    });
    // it did not work: the banner stays, the cards stay, and the button is there to press again
    expect(q("needs-load-error")).not.toBeNull();
    expect(all("needs-row")).toHaveLength(2);
    expect(q("needs-retry")!.hasAttribute("aria-busy")).toBe(false);
    act(() => q("needs-retry")!.click());
    expect(rereadAsks).toHaveBeenCalledTimes(2);
  });

  it("announces each failed retry without replacing the focused button", async () => {
    setState({ botsRead: "failed" });
    rereadAsks.mockResolvedValue(false);
    await mount();
    const retry = q("needs-retry")!;
    retry.focus();
    for (let i = 0; i < 2; i++) {
      const previous = q("needs-live")!.firstChild;
      await act(async () => retry.click());
      expect(text(q("needs-live"))).toBe("Couldn't load what's waiting.");
      expect(q("needs-live")!.firstChild).not.toBe(previous);
      expect(document.activeElement).toBe(retry);
    }
  });

  it("leaves focus alone on background recovery, including after the retry button lost focus", async () => {
    setState({ botsRead: "failed" });
    await mount();
    await act(async () => setState({ botsRead: "read" }));
    expect(document.activeElement).toBe(document.body);
    await act(async () => setState({ botsRead: "failed" }));
    q("needs-retry")!.focus();
    q("needs-retry")!.blur();
    await act(async () => setState({ botsRead: "read" }));
    expect(document.activeElement).toBe(document.body);
  });

  it("is ready for another press when the read threw, since the busy flag is cleared whatever happened", async () => {
    rereadAsks.mockRejectedValueOnce(new Error("bridge closed")).mockResolvedValue(false);
    box.state = base({ botsRead: "failed" });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    await act(async () => q("needs-retry")!.click());
    expect(q("needs-retry")!.hasAttribute("aria-busy")).toBe(false);
    expect(q("needs-load-error")).not.toBeNull();
    expect(q("needs-empty")).toBeNull();
    await act(async () => q("needs-retry")!.click());
    expect(rereadAsks).toHaveBeenCalledTimes(2);
  });

  it("is a different state from an empty list, and a read that works takes the banner away", async () => {
    box.state = base({ botsRead: "failed" });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(q("needs-empty")).toBeNull();
    expect(text(q("needs-load-error"))).toContain("Couldn't load what's waiting.");
    await act(async () => setState({ botsRead: "read" }));
    expect(q("needs-load-error")).toBeNull();
    expect(q("needs-empty")).not.toBeNull();
  });

  it("is failed when an online member's chat could not be read, though the team list was", async () => {
    box.state = base({ chats: { Nam: chat([], "connection lost"), Mali: chat([]) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(q("needs-load-error")).not.toBeNull();
    expect(q("needs-empty")).toBeNull();
  });

  it("puts the focus on the first card when Try again worked and took the button the focus was on away", async () => {
    let finish!: (ok: boolean) => void;
    rereadAsks.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
    box.state = base({ botsRead: "failed", chats: { Nam: chat(asks("Nam", 2)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    q("needs-retry")!.focus();
    act(() => q("needs-retry")!.click());
    expect(document.activeElement).toBe(q("needs-retry"));
    await act(async () => {
      setState({ botsRead: "read" });
      finish(true);
    });
    expect(q("needs-load-error")).toBeNull();
    expect(document.activeElement).toBe(stops()[0]);
    expect(stops()[0].dataset.testid).toBe("card-approval");
  });

  it("puts the focus on the column when it worked and nothing waits, so the keyboard is not sent to the top of the page", async () => {
    let finish!: (ok: boolean) => void;
    rereadAsks.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
    box.state = base({ botsRead: "failed" });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    q("needs-retry")!.focus();
    act(() => q("needs-retry")!.click());
    await act(async () => {
      setState({ botsRead: "read" });
      finish(true);
    });
    expect(q("needs-empty")).not.toBeNull();
    expect(document.activeElement).toBe(q("needs-col"));
  });

  it("leaves the focus where the person has put it since, and moves it only when it was lost", async () => {
    let finish!: (ok: boolean) => void;
    rereadAsks.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
    box.state = base({ botsRead: "failed", chats: { Nam: chat(asks("Nam", 1)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount(
      <>
        <NeedsPage />
        <input data-testid="elsewhere" />
      </>,
    );
    q("needs-retry")!.focus();
    act(() => q("needs-retry")!.click());
    q("elsewhere")!.focus();
    await act(async () => {
      setState({ botsRead: "read" });
      finish(true);
    });
    expect(document.activeElement).toBe(q("elsewhere"));
  });

  it("resets Try again on a workspace switch, so a slow retry from the previous workspace neither locks nor clears the current one", async () => {
    const pending: ((ok: boolean) => void)[] = [];
    rereadAsks.mockImplementation(() => new Promise<boolean>((resolve) => pending.push(resolve)));
    box.state = base({ botsRead: "failed" });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    act(() => q("needs-retry")!.click());
    expect(q("needs-retry")!.getAttribute("aria-busy")).toBe("true");
    expect(rereadAsks).toHaveBeenCalledTimes(1);

    // Switch to shop-b while shop-a's retry is still in flight: shop-b can press Try again right away.
    await act(async () => setState({ shops: { ...base().shops, current: "shop-b" } }));
    expect(q("needs-retry")!.hasAttribute("aria-busy")).toBe(false);
    act(() => q("needs-retry")!.click());
    expect(rereadAsks).toHaveBeenCalledTimes(2);
    expect(q("needs-retry")!.getAttribute("aria-busy")).toBe("true");

    // shop-a's older retry finishes first: shop-b's button stays busy until shop-b's own retry finishes.
    await act(async () => pending[0](false));
    expect(q("needs-retry")!.getAttribute("aria-busy")).toBe("true");
    await act(async () => pending[1](false));
    expect(q("needs-retry")!.hasAttribute("aria-busy")).toBe(false);
  });
});

describe("You answered N today", () => {
  // 23:30 and 00:30 on 11 December in Bangkok, and 23:59 on 10 December there
  const lateYesterday = Date.UTC(2026, 11, 10, 16, 59, 0);
  const justAfterMidnight = Date.UTC(2026, 11, 10, 17, 30, 0);
  const morning = Date.UTC(2026, 11, 11, 1, 0, 0);

  it("counts the person's answers since midnight in the workspace's zone: shop-a's day is Bangkok's, whatever zone this computer is in", async () => {
    vi.useFakeTimers({ now: NOW });
    pinComputerZone("America/New_York");
    recordAnswer("shop-a", "r1", lateYesterday);
    recordAnswer("shop-a", "r2", justAfterMidnight);
    recordAnswer("shop-a", "r3", morning);
    await mount();
    expect(text(q("needs-answered"))).toBe("You answered 2 today.");
  });

  it("uses this computer's own day for a workspace with no shop, where New York's day began at 05:00Z", async () => {
    vi.useFakeTimers({ now: NOW });
    box.state = base({ shops: { ...base().shops, current: null } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    pinComputerZone("America/New_York");
    // 01:00 on 11 December in New York: the three answers above are all the day before there
    recordAnswer("", "r1", lateYesterday);
    recordAnswer("", "r2", justAfterMidnight);
    recordAnswer("", "r3", morning);
    await mount();
    expect(q("needs-answered")).toBeNull();
    pinComputerZone("Asia/Bangkok");
    await act(async () => setState({}));
    expect(text(q("needs-answered"))).toBe("You answered 2 today.");
  });

  it("sums listed shops and local answers once each on their own clocks, whichever shop is selected", async () => {
    vi.useFakeTimers({ now: NOW });
    pinComputerZone("America/New_York");
    const list = ["shop-a", "shop-b", "shop-a"].map((id) => ({ id, name: id, owner: "Bee", role: "owner" as const }));
    const shops = { ...base().shops, list };
    setState({ shops });
    recordAnswer("shop-a", "r1", morning);
    recordAnswer("shop-b", "r1", morning);
    recordAnswer("", "yesterday", morning);
    recordAnswer("", "today", NOW);
    recordAnswer("unlisted", "other", NOW);
    await mount();
    expect(text(q("needs-answered"))).toBe("You answered 3 today.");
    await act(async () => setState({ shops: { ...shops, current: "shop-b" } }));
    expect(text(q("needs-answered"))).toBe("You answered 3 today.");
    await act(async () => vi.advanceTimersByTimeAsync(11 * 3_600_000 + 1_000).then(() => undefined));
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
  });

  it("falls back to the selected workspace while the list is empty", async () => {
    vi.useFakeTimers({ now: NOW });
    recordAnswer("shop-a", "r1", morning);
    recordAnswer("shop-b", "r1", morning);
    recordAnswer("shop-b", "r2", morning);
    recordAnswer("shop-b", "r3", morning);
    await mount();
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
    await act(async () => setState({ shops: { ...base().shops, current: "shop-b" } }));
    expect(text(q("needs-answered"))).toBe("You answered 3 today.");
    await act(async () => setState({ shops: { ...base().shops, current: "shop-c" } }));
    expect(q("needs-answered")).toBeNull();
  });

  it("is said live: an answer taken while the page is open is counted at once, and a second delivery of it is not", async () => {
    vi.useFakeTimers({ now: NOW });
    await mount();
    expect(q("needs-answered")).toBeNull();
    await act(async () => recordAnswer("shop-a", "r1", NOW));
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
    vi.setSystemTime(NOW + 1_000);
    await act(async () => recordAnswer("shop-a", "r1", NOW + 1_000));
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
    vi.setSystemTime(NOW + 2_000);
    await act(async () => recordAnswer("shop-a", "r2", NOW + 2_000));
    expect(text(q("needs-answered"))).toBe("You answered 2 today.");
  });

  it("does not call yesterday's answers today's when the page is left open past midnight", async () => {
    // 23:59:30 on 11 December in Bangkok
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 11, 16, 59, 30) });
    recordAnswer("shop-a", "r1", Date.UTC(2026, 11, 11, 3, 0, 0));
    recordAnswer("shop-a", "r2", Date.UTC(2026, 11, 11, 4, 0, 0));
    await mount();
    expect(text(q("needs-answered"))).toBe("You answered 2 today.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    // midnight itself has come, and the count is read again a second later
    expect(text(q("needs-answered"))).toBe("You answered 2 today.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(q("needs-answered")).toBeNull();
    expect(q("needs-empty")).not.toBeNull();
  });

  it("is forgotten when the person signs out, from wherever that is done", async () => {
    vi.useFakeTimers({ now: NOW });
    recordAnswer("shop-a", "r1", morning);
    await mount();
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
    await act(async () => {
      clearHalfDone({ dispatch: () => undefined });
    });
    expect(q("needs-answered")).toBeNull();
    expect(memory.has("manut.answers")).toBe(false);
    await act(async () => recordAnswer("shop-a", "r2", morning));
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
    await act(async () => {
      await forgetShop();
    });
    expect(q("needs-answered")).toBeNull();
    expect(memory.has("manut.answers")).toBe(false);
  });

  it("is said under the cards while asks are waiting, and by the all-clear when none is", async () => {
    vi.useFakeTimers({ now: NOW });
    recordAnswer("shop-a", "r1", morning);
    box.state = base({ chats: { Nam: chat(asks("Nam", 1)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(all("needs-row")).toHaveLength(1);
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
    expect(q("needs-empty")).toBeNull();
    await act(async () => setState({ chats: {} }));
    expect(all("needs-answered").map((note) => note.parentElement)).toEqual([q("needs-empty")]);
  });
});

describe("grouping, per workspace", () => {
  const twentyOne = () => base({ chats: { Mali: chat(asks("Mali", 12)), Nam: chat(asks("Nam", 9)) } });

  it("keeps the fifth card focused, the very same one, when a 21st ask arrives", async () => {
    setState({ chats: { Mali: chat(asks("Mali", 12)), Nam: chat(asks("Nam", 8)) } });
    await mount();
    for (let i = 0; i < 5; i++) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
    const fifth = stops()[4];
    expect(document.activeElement).toBe(fifth);
    await act(async () => setState({ chats: twentyOne().chats }));
    expect(all("needs-group")).toHaveLength(0);
    expect(all("needs-row")).toHaveLength(21);
    expect(fifth.isConnected).toBe(true);
    expect(document.activeElement).toBe(fifth);
  });

  it("opens the group of the card that had the focus when its workspace takes another name, which makes the group another one", async () => {
    const at = (name: string, items: ApprovalItem[]) => chat(items.map((i) => ({ ...i, shop: { id: "shop-a", name, owner: "Fon", role: "owner" as const } })));
    const named = (name: string) => ({ Mali: at(name, asks("Mali", 12)), Nam: at(name, asks("Nam", 9)) });
    setState({ chats: named("Northlight") });
    await mount();
    act(() => all("needs-group")[0].click());
    act(() => stops()[5].focus());
    const before = text(document.activeElement);
    expect(before).toContain("Mali · Northlight · ");
    await act(async () => setState({ chats: named("Northlight Studio") }));
    expect(all("needs-group").filter((g) => g.getAttribute("aria-expanded") === "true")).toHaveLength(1);
    expect(text(document.activeElement)).toBe(before.replace("Northlight", "Northlight Studio"));
    expect(document.activeElement!.getAttribute("data-testid")).toBe("card-approval");
  });

  it("moves a focused header to that member's first card when grouping ends, which only a start that still reads can do", async () => {
    startPending();
    setState(twentyOne());
    await mount();
    all("needs-group")[1].focus();
    await act(async () => setState({ chats: { Mali: chat(asks("Mali", 12)), Nam: chat(asks("Nam", 8)) } }));
    expect(all("needs-group")).toHaveLength(0);
    expect(document.activeElement).toBe(stops().find((card) => text(card).includes("Allow Nam-0?")));
  });

  it("focuses the header before a click hides the focused card", async () => {
    setState(twentyOne());
    await mount();
    const header = q("needs-group")!;
    act(() => header.click());
    q("needs-open")!.focus();
    act(() => header.click());
    expect(q("needs-open")).toBeNull();
    expect(document.activeElement).toBe(header);
  });

  it("opens a member's cards from its heading and closes them from it again", async () => {
    box.state = twentyOne();
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(all("needs-group")).toHaveLength(2);
    expect(all("needs-row")).toHaveLength(0);
    act(() => all("needs-group")[0].click());
    expect(all("needs-group")[0].getAttribute("aria-expanded")).toBe("true");
    expect(all("needs-row")).toHaveLength(12);
    act(() => all("needs-group")[1].click());
    expect(all("needs-row")).toHaveLength(21);
    act(() => all("needs-group")[0].click());
    expect(all("needs-group")[0].getAttribute("aria-expanded")).toBe("false");
    expect(all("needs-row")).toHaveLength(9);
  });

  it("stays grouped as the asks fall to twenty and below, and is the flat list when the page is opened again", async () => {
    box.state = twentyOne();
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    expect(all("needs-group")).toHaveLength(2);
    const fewer = { Mali: chat(asks("Mali", 3)), Nam: chat(asks("Nam", 8)) };
    await act(async () => setState({ chats: fewer }));
    // the member with fewer now keeps the first place it had
    expect(all("needs-group").map((g) => g.getAttribute("aria-label"))).toEqual(["Mali, 3 waiting", "Nam, 8 waiting"]);
    await mount(null);
    await mount();
    expect(all("needs-group")).toHaveLength(0);
    expect(all("needs-row")).toHaveLength(11);
  });

  it("starts every group closed again in another workspace, and the person's opening of one there is its own", async () => {
    box.state = twentyOne();
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    act(() => all("needs-group")[0].click());
    expect(all("needs-row")).toHaveLength(12);
    await act(async () => setState({ shops: { ...base().shops, current: "shop-b" } }));
    expect(all("needs-group")).toHaveLength(2);
    expect(all("needs-row")).toHaveLength(0);
    // the member's group key is the same one in the other workspace, so a leak would show it open
    expect(all("needs-group").every((g) => g.getAttribute("aria-expanded") === "false")).toBe(true);
    const key = groupByMember([{ who: "Mali" }])[0].key;
    expect(key).toBeTruthy();
  });
});

describe("J and K on the page", () => {
  const press = (target: EventTarget, key: string, code: string) => {
    const e = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
    act(() => void target.dispatchEvent(e));
    return e;
  };

  it("moves between the cards from anywhere on the page, and is let go of when the page is left", async () => {
    box.state = base({ chats: { Nam: chat(asks("Nam", 3)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount();
    press(document.body, "j", "KeyJ");
    expect(document.activeElement).toBe(stops()[0]);
    press(document.activeElement!, "j", "KeyJ");
    expect(document.activeElement).toBe(stops()[1]);
    // from one of a card's buttons the step is from that card
    all("needs-open")[1].focus();
    press(document.activeElement!, "j", "KeyJ");
    expect(document.activeElement).toBe(stops()[2]);
    await mount(null);
    expect(press(document.body, "j", "KeyJ").defaultPrevented).toBe(false);
  });

  it("leaves the letter to a field on the same page", async () => {
    box.state = base({ chats: { Nam: chat(asks("Nam", 3)) } });
    box.snapshot = { ...(box.state as AppState), ...box.actions };
    await mount(
      <>
        <NeedsPage />
        <input data-testid="composer" />
      </>,
    );
    q("composer")!.focus();
    const e = press(q("composer")!, "j", "KeyJ");
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(q("composer"));
  });
});
