// The Search overlay (src/settings/SearchOverlay.tsx, items 340 and 348c): the keyboard at once, the empty state above the
// pill, scope chips with keyboard navigation, debounced live cloud and Mac search with stale-response cancellation, workspace
// switching and sign-out safety, honest loading/offline/error/partial states, masked snippets, and that a query is kept nowhere.
import type { SearchFound as MacSearchFound } from "@manut/machine-client";
import { useLayoutEffect } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudSearchOutcome } from "../src/cloud/search";
import {
  SEARCH_DEBOUNCE_MS,
  SEARCH_QUERY_MAX,
  type CloudSearchSource,
  type MacSearchSource,
  type SearchItem,
  type SearchSources,
} from "../src/settings/model";
import { SearchOverlay } from "../src/settings/SearchOverlay";
import { SEARCH_WORD_KEYS } from "../src/settings/words";
import { fill, phoneWords } from "./words";

const w = phoneWords.settings;
const item = (id: string, title: string, over: Partial<SearchItem> = {}): SearchItem => ({ id, title, open: vi.fn(), ...over });

function draw(sources: Partial<SearchSources> = {}) {
  const close = vi.fn();
  const all: SearchSources = { waiting: [], chats: [], projects: [], ...sources };
  render(<SearchOverlay words={w} sources={all} close={close} />);
  return { close };
}
const type = (text: string) => fireEvent.change(screen.getByTestId("search-input"), { target: { value: text } });

describe("opening", () => {
  it("raises the keyboard at once: the field has the focus, as a search field the keyboard says Search on", () => {
    draw();
    const input = screen.getByTestId("search-input") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input.type).toBe("search");
    expect(input.getAttribute("enterkeyhint")).toBe("search");
    expect(screen.getByRole("dialog", { name: "Search" })).toBeTruthy();
  });

  it("shows an empty state above the pill, in the words of what it can search", () => {
    draw();
    const empty = screen.getByTestId("search-empty");
    expect(empty.textContent).toBe(w["phone.find.empty"]);
    const form = screen.getByRole("search");
    expect(empty.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts the close button beside the pill, and closes from it and from Escape", () => {
    const { close } = draw();
    const form = screen.getByRole("search");
    fireEvent.click(within(form).getByRole("button", { name: "Close search" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("keeps Tab inside the dialog: from the close button back to the field, and Shift+Tab the other way", () => {
    draw();
    const input = screen.getByTestId("search-input"), close = screen.getByTestId("search-close");
    close.focus();
    fireEvent.keyDown(close, { key: "Tab" });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(close);
  });

  it("gives the focus back to where it was when it closes", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [] }} close={vi.fn()} />);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe("results", () => {
  const sources = () => ({
    projects: [item("p", "Invoice tool", { meta: "Noi's Mac" })],
    chats: [item("c", "Invoice questions", { text: "Fon asked when the invoice for March goes out." })],
    waiting: [item("w", "Send reply", { text: "Your invoice is ready." })],
  });

  it("lists what waits first, then chats, then projects, each under its heading", () => {
    draw(sources());
    type("invoice");
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual([w["phone.find.waiting"], w["phone.find.chats"], w["phone.find.projects"]]);
    expect(screen.queryByTestId("search-empty")).toBeNull();
  });

  it("says how many it found, to a screen reader", () => {
    draw(sources());
    type("invoice");
    expect(screen.getByText(fill(w["phone.find.results"], { count: 3 }))).toBeTruthy();
  });

  it("says nothing was found, with what was typed", () => {
    draw(sources());
    type("zebra");
    expect(screen.getByTestId("search-none").textContent).toBe(fill(w["phone.find.none"], { query: "zebra" }));
  });

  it("goes back to the empty state when the field is cleared", () => {
    draw(sources());
    type("invoice");
    type("");
    expect(screen.getByTestId("search-empty")).toBeTruthy();
  });

  it("opens a result and closes the overlay, and a waiting request opens as its own item says", () => {
    const open = vi.fn();
    const { close } = draw({ waiting: [item("w", "Send reply", { open })] });
    type("reply");
    fireEvent.click(screen.getByRole("button", { name: /Send reply/ }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("masks a key in a snippet", () => {
    draw({ chats: [item("c", "Setup", { text: "use token=sk-live-0123456789abcdefghijklmnopqrstuv in the shop settings" })] });
    type("settings");
    const row = screen.getByTestId("search-chats");
    expect(row.textContent).toContain("••••");
    expect(row.textContent).not.toContain("sk-live-0123456789");
  });

  it("answers nothing: a result is a plain button that only opens a page", () => {
    draw({ waiting: [item("w", "Send reply to Fon")] });
    type("reply");
    const hit = screen.getByRole("button", { name: /Send reply to Fon/ });
    expect(hit.textContent).not.toMatch(/approve|decline|allow|\bno\b/i);
  });
});

describe("the query", () => {
  it("is kept nowhere: not in storage, not in the address, and gone when the overlay closes", () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    const before = location.href;
    const view = render(<SearchOverlay words={w} sources={{ waiting: [], chats: [item("c", "Invoices")], projects: [] }} close={vi.fn()} />);
    type("invoices");
    expect(set).not.toHaveBeenCalled();
    expect(location.href).toBe(before);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    view.unmount();
    render(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [] }} close={vi.fn()} />);
    expect((screen.getByTestId("search-input") as HTMLInputElement).value).toBe("");
  });

  it("never says shop in a word of it", () => {
    for (const key of SEARCH_WORD_KEYS) expect(w[key], key).not.toMatch(/\bshops?\b/i);
  });
});

/** Deferred promise helper so race tests interleave slow and fast answers deterministically with no sleeps. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("live debounced search and scope chips (item 348c)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function cloudSource(over: Partial<CloudSearchSource> = {}): CloudSearchSource {
    return {
      workspaceId: "ws-1",
      workspaceName: "Northlight Studio",
      role: "owner",
      search: vi.fn(async (): Promise<CloudSearchOutcome> => ({ state: "ok", answer: { hits: [], partial: false } })),
      open: vi.fn(),
      ...over,
    };
  }

  function macSource(over: Partial<MacSearchSource> = {}): MacSearchSource {
    return {
      id: "mac-1",
      name: "Fon's Mac",
      online: true,
      chatTitles: new Map([["launch", "December client update"]]),
      search: vi.fn(async (): Promise<MacSearchFound | null> => ({ hits: [], partial: false })),
      open: vi.fn(),
      ...over,
    };
  }

  it("debounces live queries by SEARCH_DEBOUNCE_MS, keeps instant waiting hits visible and merges live results", async () => {
    vi.useFakeTimers();
    const cloudSearch = vi.fn(async (): Promise<CloudSearchOutcome> => ({
      state: "ok",
      answer: {
        hits: [
          {
            kind: "routine",
            id: "rt-1",
            opens: { kind: "routine", routineId: "rt-1" },
            at: 1000,
            snippet: "Invoice weekly check",
          },
          {
            kind: "fact",
            id: "f-1",
            opens: { kind: "fact", factId: "f-1" },
            at: 900,
            snippet: "Invoice token •••• hidden",
          },
        ],
        partial: true,
      },
    }));
    const macSearch = vi.fn(async (): Promise<MacSearchFound | null> => ({
      hits: [{ chat: "launch", kind: "message", ref: "l2", ts: 1100, snippet: "Drafted invoice for 41 clients" }],
      partial: false,
    }));
    const cloud = cloudSource({ search: cloudSearch });
    const mac = macSource({ search: macSearch });
    draw({ waiting: [item("w1", "Approve invoice reply")], live: { cloud, macs: [mac] } });

    type("in");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50);
    });
    expect(cloudSearch).not.toHaveBeenCalled();
    expect(macSearch).not.toHaveBeenCalled();

    // Instant local waiting match shows before debounce completes, with loading indicator instead of false "Nothing found".
    type("invoice");
    expect(screen.getByTestId("search-waiting").textContent).toContain("Approve invoice reply");
    expect(screen.getByTestId("search-loading")).toBeTruthy();
    expect(screen.queryByTestId("search-none")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });

    expect(cloudSearch).toHaveBeenCalledTimes(1);
    expect(cloudSearch).toHaveBeenCalledWith({ q: "invoice", scope: "all", limit: 20 }, { signal: expect.any(AbortSignal) });
    expect(macSearch).toHaveBeenCalledTimes(1);
    expect(macSearch).toHaveBeenCalledWith("invoice", 20, "all");
    expect(screen.queryByTestId("search-loading")).toBeNull();

    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual([w["phone.find.waiting"], w["phone.find.chats"], w["phone.find.routines"], w["phone.find.memory"]]);
    expect(screen.getByTestId("search-memory").textContent).toContain("Invoice token •••• hidden");
    expect(screen.getByTestId("search-partial").textContent).toBe(w["phone.find.partial"]);
  });

  it("aborts and discards stale out-of-order responses so an older slow search never overwrites a newer one", async () => {
    vi.useFakeTimers();
    const first = deferred<CloudSearchOutcome>();
    const second = deferred<CloudSearchOutcome>();
    const signals: AbortSignal[] = [];
    const cloudSearch = vi.fn((input: { q: string }, opts: { signal: AbortSignal }) => {
      signals.push(opts.signal);
      return input.q === "alpha" ? first.promise : second.promise;
    });
    draw({ live: { cloud: cloudSource({ search: cloudSearch }) } });

    type("alpha");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    expect(cloudSearch).toHaveBeenCalledTimes(1);
    expect(signals[0]!.aborted).toBe(false);

    type("beta");
    expect(signals[0]!.aborted).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    expect(cloudSearch).toHaveBeenCalledTimes(2);

    // Resolve the newer search first, then resolve the stale first search late.
    await act(async () => {
      second.resolve({
        state: "ok",
        answer: {
          hits: [{ kind: "routine", id: "r-beta", opens: { kind: "routine", routineId: "r-beta" }, at: 2000, snippet: "Beta routine" }],
          partial: false,
        },
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId("search-routines").textContent).toContain("Beta routine");

    await act(async () => {
      first.resolve({
        state: "ok",
        answer: {
          hits: [{ kind: "routine", id: "r-alpha", opens: { kind: "routine", routineId: "r-alpha" }, at: 1000, snippet: "Stale alpha" }],
          partial: false,
        },
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId("search-routines").textContent).toContain("Beta routine");
    expect(screen.queryByText("Stale alpha")).toBeNull();
  });

  it("drops an in-flight search from workspace A when switching to workspace B and resets forbidden scopes for a helper", async () => {
    vi.useFakeTimers();
    const wsAResult = deferred<CloudSearchOutcome>();
    const wsBResult = deferred<CloudSearchOutcome>();
    const searchA = vi.fn(() => wsAResult.promise);
    const searchB = vi.fn(() => wsBResult.promise);
    const cloudA = cloudSource({ workspaceId: "ws-a", workspaceName: "Northlight Studio", role: "owner", search: searchA });
    const cloudB = cloudSource({ workspaceId: "ws-b", workspaceName: "Noi Photography", role: "helper", search: searchB });

    const view = render(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [], live: { cloud: cloudA } }} close={vi.fn()} />);

    // Select owner-only Routines scope in workspace A and start searching.
    fireEvent.click(screen.getByTestId("search-scope-routines"));
    expect(screen.getByTestId("search-scope-routines").getAttribute("aria-checked")).toBe("true");
    type("summary");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    expect(searchA).toHaveBeenCalledWith({ q: "summary", scope: "routines", limit: 20 }, { signal: expect.any(AbortSignal) });

    // Switch to helper workspace B before workspace A resolves.
    view.rerender(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [], live: { cloud: cloudB } }} close={vi.fn()} />);
    // Owner-only scope chips are removed for the helper workspace.
    expect(screen.queryByTestId("search-scope-routines")).toBeNull();
    expect(screen.queryByTestId("search-scope-memory")).toBeNull();

    // Workspace A answers late: must never appear in workspace B.
    await act(async () => {
      wsAResult.resolve({
        state: "ok",
        answer: {
          hits: [{ kind: "routine", id: "r-a", opens: { kind: "routine", routineId: "r-a" }, at: 1000, snippet: "Private A routine" }],
          partial: false,
        },
      });
      await Promise.resolve();
    });
    expect(screen.queryByText("Private A routine")).toBeNull();

    // Workspace B searches with safe scope "all", never "routines".
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      wsBResult.resolve({
        state: "ok",
        answer: {
          hits: [{ kind: "approval", id: "a-b", opens: { kind: "approval", taskId: "tb", requestId: "a-b" }, at: 1500, snippet: "Helper B reply" }],
          partial: false,
        },
      });
      await Promise.resolve();
    });
    expect(searchB).toHaveBeenCalledWith({ q: "summary", scope: "all", limit: 20 }, { signal: expect.any(AbortSignal) });
    expect(screen.getByTestId("search-waiting").textContent).toContain("Helper B reply");
    expect(screen.queryByText("Private A routine")).toBeNull();
  });

  it("supports keyboard-only navigation across scope chips (ArrowRight/Left/Home/End) and Tab/Shift+Tab/Escape/Enter", async () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const close = vi.fn();
    const cloud = cloudSource({
      search: vi.fn(async ({ scope }): Promise<CloudSearchOutcome> => ({
        state: "ok",
        answer: {
          hits:
            scope === "routines" || scope === "all"
              ? [{ kind: "routine", id: "rt-1", opens: { kind: "routine", routineId: "rt-1" }, at: 1000, snippet: "Morning summary" }]
              : [],
          partial: false,
        },
      })),
      open,
    });
    render(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [item("p1", "Studio")], live: { cloud } }} close={close} />);

    const group = screen.getByTestId("search-scopes");
    expect(group.getAttribute("role")).toBe("radiogroup");
    const allChip = screen.getByTestId("search-scope-all");
    allChip.focus();
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("search-scope-approvals"));
    expect(screen.getByTestId("search-scope-approvals").getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(group, { key: "End" });
    expect(document.activeElement).toBe(screen.getByTestId("search-scope-projects"));
    fireEvent.keyDown(group, { key: "Home" });
    expect(document.activeElement).toBe(allChip);
    fireEvent.keyDown(group, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByTestId("search-scope-projects"));

    // Select Routines, type query, verify Tab wraps from Close to Routines, Shift+Tab wraps back to Close, and Enter opens the focused hit.
    const routinesChip = screen.getByTestId("search-scope-routines");
    fireEvent.click(routinesChip);
    type("Morning");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    const overlay = screen.getByTestId("search-overlay");
    const closeBtn = screen.getByTestId("search-close");
    closeBtn.focus();
    fireEvent.keyDown(overlay, { key: "Tab" });
    expect(document.activeElement).toBe(routinesChip);
    fireEvent.keyDown(overlay, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    const hitBtn = within(screen.getByTestId("search-routines")).getByRole("button", { name: "Morning summary" });
    hitBtn.focus();
    fireEvent.keyDown(hitBtn, { key: "Enter" });
    // Native `<button type="button">` activates `click` on Enter in browsers; jsdom dispatches keyDown without synthesizing click.
    fireEvent.click(hitBtn);
    expect(open).toHaveBeenCalledWith({ kind: "routine", routineId: "rt-1" });
    expect(close).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("enforces the 100-code-point query limit plus one without sending a remote request", async () => {
    vi.useFakeTimers();
    const cloudSearch = vi.fn(async (): Promise<CloudSearchOutcome> => ({ state: "ok", answer: { hits: [], partial: false } }));
    draw({ live: { cloud: cloudSource({ search: cloudSearch }) } });

    type("a".repeat(SEARCH_QUERY_MAX + 1));
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2);
    });
    expect(cloudSearch).not.toHaveBeenCalled();
    expect(screen.getByTestId("search-too-long").textContent).toBe(fill(w["phone.find.tooLong"], { max: SEARCH_QUERY_MAX }));

    type("a".repeat(SEARCH_QUERY_MAX));
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(cloudSearch).toHaveBeenCalledTimes(1);
  });

  it("shows honest offline, failed + immediate retry (preserving focus), 429 rate-limited, 403 owner_only and 401 ended states, never as empty", async () => {
    vi.useFakeTimers();
    let mode: CloudSearchOutcome = { state: "offline" };
    const onSessionEnded = vi.fn();
    const onOwnerOnly = vi.fn();
    const cloudSearch = vi.fn(async () => mode);
    draw({
      waiting: [item("w1", "Local waiting invoice")],
      live: { cloud: cloudSource({ search: cloudSearch, onSessionEnded, onOwnerOnly }) },
    });

    // Offline keeps local hits visible and renders offline notice instead of "Nothing found".
    type("invoice");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(screen.getByTestId("search-waiting").textContent).toContain("Local waiting invoice");
    expect(screen.getByTestId("search-offline").textContent).toContain(w["phone.find.offline"]);
    expect(screen.queryByTestId("search-none")).toBeNull();

    // Retry fires immediately (no debounce wait) and restores focus to search input before the retry button unmounts.
    mode = { state: "ok", answer: { hits: [], partial: false } };
    const retryBtn = screen.getByTestId("search-retry");
    retryBtn.focus();
    await act(async () => {
      fireEvent.click(retryBtn);
      await Promise.resolve();
    });
    expect(cloudSearch).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(screen.getByTestId("search-input"));
    expect(screen.queryByTestId("search-offline")).toBeNull();

    // 403 owner_only triggers account check and shows restricted message, never "Nothing found".
    mode = { state: "owner_only" };
    type("zebra");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(onOwnerOnly).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("search-error").textContent).toContain(w["phone.find.ownerOnly"]);
    expect(screen.queryByTestId("search-none")).toBeNull();

    // 429 rate_limited shows honest wait message with retry.
    mode = { state: "rate_limited" };
    type("mango");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(screen.getByTestId("search-error").textContent).toContain(w["phone.find.rateLimited"]);
    expect(screen.getByTestId("search-retry")).toBeTruthy();

    // 401 session ended triggers onSessionEnded and shows signed-out message.
    mode = { state: "ended" };
    type("papaya");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("search-error").textContent).toContain(w["phone.find.signedOut"]);
    expect(screen.queryByTestId("search-none")).toBeNull();
  });

  it("shows an honest offline notice when all paired Macs are offline and no cloud workspace is active", () => {
    const offlineMac = macSource({ online: false, search: null });
    draw({ live: { macs: [offlineMac], cloud: null } });
    type("zebra");
    expect(screen.getByTestId("search-offline").textContent).toContain(w["phone.find.offline"]);
    expect(screen.queryByTestId("search-none")).toBeNull();
  });

  it("shows the partial-search notice instead of 'nothing found' when an incomplete scan returns zero hits", async () => {
    vi.useFakeTimers();
    const cloud = cloudSource({
      search: vi.fn(async (): Promise<CloudSearchOutcome> => ({ state: "ok", answer: { hits: [], partial: true } })),
    });
    draw({ live: { cloud } });
    type("ancient");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(screen.queryByTestId("search-none")).toBeNull();
    expect(screen.getByTestId("search-partial").textContent).toBe(w["phone.find.partial"]);
    expect(screen.getByTestId("search-status").textContent).toBe(w["phone.find.partial"]);
  });

  it("updates the single polite live region for loading, failure and partial state even when local hits keep count unchanged", async () => {
    vi.useFakeTimers();
    const pending = deferred<CloudSearchOutcome>();
    const cloud = cloudSource({ search: vi.fn(() => pending.promise) });
    draw({ waiting: [item("w1", "Local waiting invoice")], live: { cloud } });

    type("invoice");
    const status = screen.getByTestId("search-status");
    // Only one live status element exists inside the overlay.
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(status.textContent).toContain(fill(w["phone.find.results"], { count: 1 }));
    expect(status.textContent).toContain(w["phone.find.searching"]);

    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      pending.resolve({ state: "offline" });
      await Promise.resolve();
    });
    // Local count stayed 1, yet live-region text changed to announce the offline notice.
    expect(status.textContent).toContain(fill(w["phone.find.results"], { count: 1 }));
    expect(status.textContent).toContain(w["phone.find.offline"]);
    expect(status.textContent).not.toContain(w["phone.find.searching"]);
  });

  it("never exposes previous workspace cloud hits on the first render frame after switching workspaces", async () => {
    vi.useFakeTimers();
    const openA = vi.fn();
    const openB = vi.fn();
    const cloudA = cloudSource({
      workspaceId: "ws-a",
      workspaceName: "Alpha Studio",
      role: "owner",
      open: openA,
      search: vi.fn(async (): Promise<CloudSearchOutcome> => ({
        state: "ok",
        answer: {
          hits: [{ kind: "routine", id: "rt-a", opens: { kind: "routine", routineId: "rt-a" }, at: 1000, snippet: "Alpha private routine" }],
          partial: false,
        },
      })),
    });
    const cloudB = cloudSource({
      workspaceId: "ws-b",
      workspaceName: "Beta Studio",
      role: "owner",
      open: openB,
      search: vi.fn(() => new Promise<CloudSearchOutcome>(() => {})),
    });

    let sawLeakedHitBeforeEffect = false;
    function Probe({ ws }: { ws: CloudSearchSource }) {
      // Runs synchronously after DOM commit and before passive `useEffect` clears state, catching any 1-frame cross-workspace leak.
      useLayoutEffect(() => {
        if (ws.workspaceId === "ws-b" && (document.body.textContent ?? "").includes("Alpha private routine")) {
          sawLeakedHitBeforeEffect = true;
        }
      });
      return <SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [], live: { cloud: ws } }} close={vi.fn()} />;
    }

    const view = render(<Probe ws={cloudA} />);
    type("Alpha");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(screen.getByTestId("search-routines").textContent).toContain("Alpha private routine");

    view.rerender(<Probe ws={cloudB} />);
    expect(sawLeakedHitBeforeEffect).toBe(false);
    expect(screen.queryByText("Alpha private routine")).toBeNull();
  });

  it("restores focus to the search input when the entire scope bar disappears while All is focused", () => {
    const ownerCloud = cloudSource({ workspaceId: "ws-a", role: "owner" });
    const helperCloud = cloudSource({ workspaceId: "ws-b", role: "helper" });
    const view = render(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [], live: { cloud: ownerCloud } }} close={vi.fn()} />);

    const allChip = screen.getByTestId("search-scope-all");
    allChip.focus();
    expect(document.activeElement).toBe(allChip);

    // Switching to a helper workspace with no Macs or projects removes the entire scope bar while `scope` stays "all".
    view.rerender(<SearchOverlay words={w} sources={{ waiting: [], chats: [], projects: [], live: { cloud: helperCloud } }} close={vi.fn()} />);
    expect(screen.queryByTestId("search-scopes")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("search-input"));
  });

  it("preserves keyboard focus on a local Mac result row when live Mac hits upgrade it in place", async () => {
    vi.useFakeTimers();
    const macPending = deferred<MacSearchFound | null>();
    const mac = macSource({
      id: "m1",
      name: "Fon's Mac",
      chatTitles: new Map([["launch", "December client update"]]),
      search: vi.fn(() => macPending.promise),
    });
    draw({
      waiting: [item("m1\nlaunch", "December client update", { text: "Send invoice draft", dedupeKey: "mac-waiting:m1\nlaunch" })],
      live: { cloud: null, macs: [mac] },
    });

    type("invoice");
    const rowBtn = within(screen.getByTestId("search-waiting")).getByRole("button", { name: /December client update/ });
    rowBtn.focus();
    expect(document.activeElement).toBe(rowBtn);

    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      macPending.resolve({
        hits: [{ chat: "launch", kind: "ask", ref: "broadcast", ts: 1200, snippet: "Send invoice email ••••", waiting: true }],
        partial: false,
      });
      await Promise.resolve();
    });

    // The focused button stayed mounted and focused while upgrading to the live masked snippet.
    expect(document.activeElement).toBe(rowBtn);
    expect(rowBtn.textContent).toContain("Send invoice email ••••");
  });

  it("passes the mapped Mac scope ('all', 'waiting', 'chats') when querying paired Macs", async () => {
    vi.useFakeTimers();
    const macSearch = vi.fn(async (): Promise<MacSearchFound | null> => ({ hits: [], partial: false }));
    const mac = macSource({ search: macSearch });
    draw({ live: { cloud: cloudSource({ role: "owner" }), macs: [mac] } });

    type("hello");
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(macSearch).toHaveBeenLastCalledWith("hello", 20, "all");

    fireEvent.click(screen.getByTestId("search-scope-approvals"));
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(macSearch).toHaveBeenLastCalledWith("hello", 20, "waiting");

    fireEvent.click(screen.getByTestId("search-scope-chat"));
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(macSearch).toHaveBeenLastCalledWith("hello", 20, "chats");
  });
});
