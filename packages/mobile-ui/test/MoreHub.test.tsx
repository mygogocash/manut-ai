// More's bento grid and its pins (src/more/MoreHub.tsx, item 339): what it shows, that a long press, a tile's own menu and the
// keyboard each pin and unpin, that a third pin asks which to replace, that the gear and the Search pill appear only once a host
// gives what they open, and that nothing is written to the page's storage.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { MobileHostProvider, type MobileHost } from "../src";
import { MoreAction, MoreHub, MorePill, HOLD_MS, type MoreTile } from "../src/more";
import { createMemoryPrefsStore, type MobilePrefsStore } from "../src/prefsSchema";
import { moreWordsOf } from "../src/strings/frame";
import { phoneWords } from "./words";

const f = phoneWords.frame;
const words = moreWordsOf(f);
const NoMac = () => null;

function tiles(open: (id: string) => void = vi.fn()): MoreTile[] {
  return [
    { id: "needs", title: f["phone.needsYou"], hue: "arm", icon: <i />, badge: 2, name: "Needs you, 2 waiting", open: () => open("needs") },
    { id: "machines", title: f["phone.yourMac"], hue: "kit", icon: <i />, open: () => open("machines") },
    { id: "shops", title: "Workspaces", hue: "nok", icon: <i />, open: () => open("shops") },
  ];
}

function draw(opts: { host?: Partial<MobileHost>; store?: MobilePrefsStore; open?: Mock<(id: string) => void> } = {}) {
  const store = opts.store ?? createMemoryPrefsStore();
  const host: MobileHost = { YourMac: NoMac, prefs: store, ...opts.host };
  render(
    <MobileHostProvider host={host}>
      <MoreHub words={words} tiles={tiles(opts.open)} />
    </MobileHostProvider>,
  );
  return store;
}

const tile = (id: string) => screen.getByTestId(`more-tile-${id}`);
async function hold(id: string) {
  vi.useFakeTimers();
  fireEvent.pointerDown(tile(id), { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 1 });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(HOLD_MS + 20);
  });
  fireEvent.pointerUp(tile(id), { pointerId: 1 });
  vi.useRealTimers();
}

afterEach(() => vi.useRealTimers());

describe("what More shows", () => {
  it("is a grid of the tiles it is given, each a title and an icon, with the hint under it", () => {
    draw();
    const grid = screen.getByTestId("more-grid");
    expect([...grid.querySelectorAll(".mh-title")].map((t) => t.textContent)).toEqual([f["phone.needsYou"], f["phone.yourMac"], "Workspaces"]);
    expect(tile("needs").getAttribute("aria-label")).toBe("Needs you, 2 waiting");
    expect(within(tile("needs")).getByText("2")).toBeTruthy();
    expect(screen.getByTestId("more-hint").textContent).toBe("Tap and hold an item to pin it to the tab bar");
    expect(document.body.textContent).not.toMatch(/shop/i);
  });

  it("opens a tile's page on a tap", () => {
    const open = vi.fn<(id: string) => void>();
    draw({ open });
    fireEvent.click(tile("machines"));
    expect(open).toHaveBeenCalledWith("machines");
  });

  it("draws a tile only when it is given one: a tile left out is not greyed in its place", () => {
    render(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <MoreHub words={words} tiles={tiles().slice(1, 2)} />
      </MobileHostProvider>,
    );
    expect(screen.queryByTestId("more-tile-needs")).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("data-testid"))).toEqual(["more-tile-machines", "more-options-machines"]);
  });
});

describe("the gear and the Search pill", () => {
  const draws = (host: Partial<MobileHost>) =>
    render(
      <MobileHostProvider host={{ YourMac: NoMac, ...host }}>
        <MoreAction words={words} />
        <MorePill words={words} />
      </MobileHostProvider>,
    );

  it("are left out until item 340 gives Settings and Search", () => {
    draws({});
    expect(screen.queryByTestId("more-settings")).toBeNull();
    expect(screen.queryByTestId("more-search")).toBeNull();
  });

  it("open what the host gives, and are named", () => {
    const onSettings = vi.fn(), onSearch = vi.fn();
    draws({ onSettings, onSearch });
    fireEvent.click(screen.getByRole("button", { name: f["phone.settings"] }));
    fireEvent.click(screen.getByRole("button", { name: f["phone.search"] }));
    expect(onSettings).toHaveBeenCalledOnce();
    expect(onSearch).toHaveBeenCalledOnce();
  });
});

describe("pinning with a long press", () => {
  it("pins a tile, does not also open it, and says so politely", async () => {
    const open = vi.fn<(id: string) => void>();
    const store = draw({ open });
    await hold("needs");
    expect(store.get().pinnedTabs).toEqual(["needs"]);
    fireEvent.click(tile("needs"));
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByTestId("more-said").textContent).toBe("Needs you is pinned to the tab bar.");
    expect(tile("needs").getAttribute("data-pinned")).toBe("true");
    // the next tap is a tap again
    fireEvent.click(tile("needs"));
    expect(open).toHaveBeenCalledWith("needs");
  });

  it("opens a tile that cannot be pinned on its first tap, even after a hold on another tile ended in a cancel", async () => {
    const open = vi.fn<(id: string) => void>();
    render(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <MoreHub words={words} tiles={[...tiles(open), { id: "sites", title: "Sites", hue: "kit", icon: <i />, open: () => open("sites") }]} />
      </MobileHostProvider>,
    );
    vi.useFakeTimers();
    fireEvent.pointerDown(tile("needs"), { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOLD_MS + 20);
    });
    // The system took the touch (a scroll or a call): no pointerup, no click.
    fireEvent.pointerCancel(tile("needs"), { pointerId: 1 });
    vi.useRealTimers();
    fireEvent.pointerDown(tile("sites"), { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 2 });
    fireEvent.pointerUp(tile("sites"), { pointerId: 2 });
    fireEvent.click(tile("sites"));
    expect(open).toHaveBeenCalledWith("sites");
  });

  it("unpins a pinned tile the same way", async () => {
    const store = draw({ store: createMemoryPrefsStore({ pinnedTabs: ["machines"] }) });
    await hold("machines");
    expect(store.get().pinnedTabs).toEqual([]);
  });

  it("is not a long press if the finger lifts early or drifts away (a scroll)", async () => {
    vi.useFakeTimers();
    const store = draw();
    fireEvent.pointerDown(tile("needs"), { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOLD_MS - 100);
    });
    fireEvent.pointerUp(tile("needs"), { pointerId: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    fireEvent.pointerDown(tile("machines"), { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 2 });
    fireEvent.pointerMove(tile("machines"), { clientX: 10, clientY: 80, pointerId: 2 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOLD_MS + 100);
    });
    expect(store.get().pinnedTabs).toEqual([]);
  });
});

describe("pinning from the tile's own menu", () => {
  it("is a button a keyboard and a screen reader reach, named for its tile, that offers Pin and then Unpin", () => {
    const store = draw();
    const options = screen.getByRole("button", { name: "Options for Needs you" });
    expect(options.getAttribute("aria-haspopup")).toBe("menu");
    expect(options.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(options);
    expect(options.getAttribute("aria-expanded")).toBe("true");
    const item = screen.getByRole("menuitem", { name: "Pin to tab bar" });
    expect(document.activeElement).toBe(item);
    fireEvent.click(item);
    expect(store.get().pinnedTabs).toEqual(["needs"]);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(options);
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin from tab bar" }));
    expect(store.get().pinnedTabs).toEqual([]);
  });

  it("opens from the menu key on the tile, and closes on Escape with the focus back on its button", () => {
    draw();
    fireEvent.keyDown(tile("machines"), { key: "ContextMenu" });
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("more-options-machines"));
  });
});

describe("a third pin", () => {
  const full = () => createMemoryPrefsStore({ pinnedTabs: ["needs", "machines"] });

  it("asks which to replace, in a dialog that takes the focus, and pins nothing until a choice", () => {
    const store = draw({ store: full() });
    fireEvent.click(screen.getByTestId("more-options-shops"));
    fireEvent.click(screen.getByTestId("more-pin-shops"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getByRole("heading").textContent).toBe(f["phone.replaceTitle"]);
    expect(within(dialog).getAllByRole("button").map((b) => b.textContent)).toEqual(["Replace Needs you", "Replace Your Mac", "Cancel"]);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByTestId("more-grid").hasAttribute("inert")).toBe(true);
    expect(store.get().pinnedTabs).toEqual(["needs", "machines"]);
  });

  it("replaces the one chosen and keeps the other", () => {
    const store = draw({ store: full() });
    fireEvent.click(screen.getByTestId("more-options-shops"));
    fireEvent.click(screen.getByTestId("more-pin-shops"));
    fireEvent.click(screen.getByTestId("more-replace-needs"));
    expect(store.get().pinnedTabs).toEqual(["shops", "machines"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is cancelled by Cancel and by Escape, and changes nothing", () => {
    const store = draw({ store: full() });
    for (const close of [() => fireEvent.click(screen.getByTestId("more-replace-cancel")), () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })]) {
      fireEvent.click(screen.getByTestId("more-options-shops"));
      fireEvent.click(screen.getByTestId("more-pin-shops"));
      close();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(store.get().pinnedTabs).toEqual(["needs", "machines"]);
    }
  });

  it("keeps a pin this host has no tile for, and it holds its slot of the two (CodeRabbit on #766)", () => {
    const store = draw({ store: createMemoryPrefsStore({ pinnedTabs: ["team"] }) });
    fireEvent.click(screen.getByTestId("more-options-machines"));
    fireEvent.click(screen.getByTestId("more-pin-machines"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.get().pinnedTabs).toEqual(["team", "machines"]);
    // The bar is full with one hidden pin: a third pin asks, offering only the pin that can be seen.
    fireEvent.click(screen.getByTestId("more-options-needs"));
    fireEvent.click(screen.getByTestId("more-pin-needs"));
    expect(screen.queryByTestId("more-replace-team")).toBeNull();
    fireEvent.click(screen.getByTestId("more-replace-machines"));
    expect(store.get().pinnedTabs).toEqual(["team", "needs"]);
  });

  it("leaves both hidden pins alone and says the slots are full (CodeRabbit on #766)", () => {
    const store = draw({ store: createMemoryPrefsStore({ pinnedTabs: ["team", "scheduled"] }) });
    fireEvent.click(screen.getByTestId("more-options-machines"));
    fireEvent.click(screen.getByTestId("more-pin-machines"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.get().pinnedTabs).toEqual(["team", "scheduled"]);
    expect(screen.getByTestId("more-said").textContent).toBe(words.pinsFull);
  });
});

describe("storage", () => {
  it("writes nothing to localStorage or sessionStorage: the store's own backing keeps pins", async () => {
    draw();
    await hold("needs");
    fireEvent.click(screen.getByTestId("more-options-machines"));
    fireEvent.click(screen.getByTestId("more-pin-machines"));
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("pins with a host that gives no store, for as long as the page is drawn", () => {
    render(
      <MobileHostProvider host={{ YourMac: NoMac }}>
        <MoreHub words={words} tiles={tiles()} />
      </MobileHostProvider>,
    );
    fireEvent.click(screen.getByTestId("more-options-needs"));
    fireEvent.click(screen.getByTestId("more-pin-needs"));
    expect(tile("needs").getAttribute("data-pinned")).toBe("true");
  });
});
