// The drawer's pins, dots and foot (src/frame/Drawer.tsx, item 339): the first group of rows, a Pinned section kept in the
// preferences store, the state dots (blue only for Working), the Mac's name, a swipe left that offers Pin and never Remove, and a
// foot that holds only what a host can open.
import type { ChatRow, ChatState } from "@manut/machine-client";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi, type Mock } from "vitest";
import { MobileHostProvider, type MobileHost, type WorkspaceChat, type WorkspaceChats } from "../src";
import { ChatsPartialStatus, Drawer, type Page } from "../src/frame/Drawer";
import type { PhoneChat } from "../src/frame/model";
import { createMemoryPrefsStore, MAX_PINNED_IDS, type MobilePrefsStore } from "../src/prefsSchema";
import { phoneStrings, phoneWords } from "./words";

const f = phoneWords.frame;
const m = phoneStrings().mac;
const NOW = Date.parse("2026-12-05T03:00:00Z");
const row = (chat: string, state: ChatState, minutesAgo: number, title = `Chat ${chat}`): ChatRow => ({ chat, title, state, updatedAt: NOW / 1000 - minutesAgo * 60 });
const chat = (host: string, r: ChatRow, machine: string | null = null): PhoneChat => ({ host, machine, row: r });
const NoMac = () => null;

interface Opts {
  chats?: PhoneChat[];
  host?: Partial<MobileHost>;
  store?: MobilePrefsStore;
  multi?: boolean;
  canStart?: boolean;
  modal?: boolean;
  page?: Page | null;
  go?: Mock<(page: Page, again?: boolean) => void>;
  partial?: boolean;
}

function draw(o: Opts = {}) {
  const store = o.store ?? createMemoryPrefsStore();
  const go = o.go ?? vi.fn<(page: Page, again?: boolean) => void>();
  const host: MobileHost = { YourMac: NoMac, prefs: store, ...o.host };
  render(
    <MobileHostProvider host={host}>
      <Drawer
        m={m}
        words={f}
        chats={o.chats ?? []}
        partial={o.partial ?? false}
        page={o.page ?? null}
        now={NOW}
        canStart={o.canStart ?? false}
        multi={o.multi ?? false}
        go={go}
        modal={o.modal ?? false}
        open
        close={vi.fn()}
        id="drawer"
      />
    </MobileHostProvider>,
  );
  return { store, go };
}

const three = () => [chat("mac", row("a", "working", 5)), chat("mac", row("b", "needs_you", 10)), chat("mac", row("c", "done", 20))];
const items = () => screen.getAllByTestId("phone-chat-item");
const chatRow = (id: string) => document.querySelector<HTMLElement>(`[data-chat="${id}"]`)!;

describe("a list a Mac says is partial (item 222b)", () => {
  it("says the rest of the Mac's chats come back when its window opens, and says nothing of a whole list", () => {
    draw({ chats: three(), partial: true });
    expect(screen.getByTestId("phone-chats-partial").textContent).toBe(f["phone.chatsPartial"]);
    expect(items()).toHaveLength(3);
  });

  it("says nothing when the list is whole", () => {
    draw({ chats: three() });
    expect(screen.queryByTestId("phone-chats-partial")).toBeNull();
  });
});

describe("the partial list's one live region (CodeRabbit on #949)", () => {
  const status = () => screen.getByTestId("phone-chats-partial-status");

  it("is polite and says each change once, to partial and back to whole, and nothing of how things stood when it opened", () => {
    const view = render(<ChatsPartialStatus partial words={f} />);
    expect(status().getAttribute("role")).toBe("status");
    expect(status().getAttribute("aria-live")).toBe("polite");
    expect(status().textContent).toBe("");
    view.rerender(<ChatsPartialStatus partial={false} words={f} />);
    expect(status().textContent).toBe(f["phone.chatsWhole"]);
    view.rerender(<ChatsPartialStatus partial={false} words={f} />);
    expect(status().textContent).toBe(f["phone.chatsWhole"]);
    view.rerender(<ChatsPartialStatus partial words={f} />);
    expect(status().textContent).toBe(f["phone.chatsPartial"]);
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("does not say the list is whole again when a partial Mac is forgotten and the Mac left was whole all along (CodeRabbit on #987)", () => {
    const both = new Map([["mac-a", true], ["mac-b", false]]);
    const view = render(<ChatsPartialStatus partial hosts={both} words={f} />);
    // Mac A is forgotten: nothing partial is left, though no list was restored
    view.rerender(<ChatsPartialStatus partial={false} hosts={new Map([["mac-b", false]])} words={f} />);
    expect(status().textContent).toBe("");
  });

  it("says it when the partial Mac itself lists whole, with another Mac beside it", () => {
    const view = render(<ChatsPartialStatus partial hosts={new Map([["mac-a", true], ["mac-b", false]])} words={f} />);
    view.rerender(<ChatsPartialStatus partial={false} hosts={new Map([["mac-a", false], ["mac-b", false]])} words={f} />);
    expect(status().textContent).toBe(f["phone.chatsWhole"]);
  });

  it("is not in the drawer, so a drawer and a sidebar both mounted do not say it twice", () => {
    draw({ chats: three(), partial: true });
    expect(screen.getByTestId("phone-chats-partial").getAttribute("role")).toBeNull();
    expect(screen.queryByTestId("phone-chats-partial-status")).toBeNull();
  });
});

describe("the first group of rows", () => {
  it("is Home, Manut, Needs you with its count, and More, in that order, before any chat", () => {
    draw({ chats: three() });
    const rows = [...document.querySelectorAll("[data-testid^=phone-row-]")].map((e) => e.getAttribute("data-testid"));
    expect(rows).toEqual(["phone-row-home", "phone-row-manut", "phone-row-needs", "phone-row-more"]);
    expect(within(screen.getByTestId("phone-row-needs")).getByText("1")).toBeTruthy();
    expect(screen.getByTestId("phone-row-needs").getAttribute("aria-label")).toBe("Needs you, 1 waiting");
  });

  it("opens each row's page", () => {
    const { go } = draw();
    fireEvent.click(screen.getByTestId("phone-row-home"));
    fireEvent.click(screen.getByTestId("phone-row-more"));
    expect(go.mock.calls.map((c) => (c[0] as Page).kind)).toEqual(["home", "more"]);
  });
});

describe("the chats", () => {
  it("are grouped by day under Chats, with a blue dot while working and an amber one while waiting, named", () => {
    draw({ chats: three() });
    expect(screen.getByRole("heading", { name: f["phone.chats"] })).toBeTruthy();
    expect(screen.getByRole("heading", { name: f["phone.today"] })).toBeTruthy();
    expect(within(chatRow("a")).getByRole("img", { name: m.states.working }).className).toContain("pf-dot-work");
    const waiting = within(chatRow("b")).getByRole("img", { name: m.states.needs_you });
    expect(waiting.className).not.toContain("pf-dot-work");
    expect(within(chatRow("c")).queryByRole("img")).toBeNull();
  });

  it("name the Mac only when there is more than one", () => {
    draw({ chats: [chat("mac", row("a", "done", 5), "Noi's Mac")], multi: true });
    expect(chatRow("a").textContent).toContain("On Noi's Mac");
  });

  it("say nothing of a Mac when there is one", () => {
    draw({ chats: [chat("mac", row("a", "done", 5), "Noi's Mac")] });
    expect(chatRow("a").textContent).not.toContain("Noi's Mac");
  });
});

describe("Pinned", () => {
  const pinned = () => createMemoryPrefsStore({ pinnedIds: ["mac:b", "mac:a"] });

  it("lists the pinned chats once, in the order pinned, and not again among the days", () => {
    draw({ chats: three(), store: pinned() });
    const section = screen.getByTestId("phone-pinned");
    expect(within(section).getByRole("heading").textContent).toBe(f["phone.pinned"]);
    expect([...section.querySelectorAll("[data-chat]")].map((e) => e.getAttribute("data-chat"))).toEqual(["b", "a"]);
    expect(document.querySelectorAll('[data-chat="a"]')).toHaveLength(1);
    expect(document.querySelectorAll(".pf-chat")).toHaveLength(3);
  });

  it("is not drawn with nothing pinned, and leaves out a chat its Mac no longer lists", () => {
    draw({ chats: three() });
    expect(screen.queryByTestId("phone-pinned")).toBeNull();
  });

  it("shows three and the rest under See all", () => {
    const many = Array.from({ length: 5 }, (_, i) => chat("mac", row(`p${i}`, "done", i + 1)));
    draw({ chats: many, store: createMemoryPrefsStore({ pinnedIds: many.map((c) => `mac:${c.row.chat}`) }) });
    const section = screen.getByTestId("phone-pinned");
    expect(section.querySelectorAll("[data-chat]")).toHaveLength(3);
    fireEvent.click(screen.getByTestId("phone-pinned-all"));
    expect(section.querySelectorAll("[data-chat]")).toHaveLength(5);
    expect(screen.getByTestId("phone-pinned-all").textContent).toBe(f["phone.showLess"]);
  });
});

describe("a swipe left on a chat", () => {
  const lift = (x: number, y: number) => {
    const up = new Event("pointerup") as Event & { pointerId: number; clientX: number; clientY: number };
    Object.assign(up, { pointerId: 1, clientX: x, clientY: y });
    act(() => {
      window.dispatchEvent(up);
    });
  };
  /** The Pin button of one chat's row (every row holds one, inert until its row is swiped). */
  const pinOf = (id: string) => chatRow(id).closest("li")!.querySelector<HTMLElement>("[data-testid=phone-chat-pin]")!;
  const swipe = (id: string) => {
    fireEvent.pointerDown(chatRow(id).closest(".pf-swipe-row")!, { pointerId: 1, pointerType: "touch", button: 0, clientX: 200, clientY: 50 });
    lift(100, 52);
  };

  it("offers Pin, and only Pin: a Mac's chat has no remote removal", () => {
    draw({ chats: three() });
    const item = items()[0]!;
    expect(item.hasAttribute("data-open")).toBe(false);
    expect(item.querySelector(".pf-swipe-acts")!.hasAttribute("inert")).toBe(true);
    swipe("a");
    expect(item.hasAttribute("data-open")).toBe(true);
    expect(item.querySelector(".pf-swipe-acts")!.hasAttribute("inert")).toBe(false);
    expect([...item.querySelectorAll(".pf-act")].map((b) => b.textContent)).toEqual([f["phone.pinChat"]]);
    expect(document.body.textContent).not.toMatch(/Remove|Delete/);
  });

  it("pins the chat into the store, which then lists it under Pinned, and unpins it from there", () => {
    const { store } = draw({ chats: three() });
    swipe("a");
    fireEvent.click(pinOf("a"));
    expect(store.get().pinnedIds).toEqual(["mac:a"]);
    expect(screen.getByTestId("phone-pinned").querySelector("[data-chat=a]")).toBeTruthy();
    swipe("a");
    const pin = pinOf("a");
    expect(pin.textContent).toBe(f["phone.unpinChat"]);
    fireEvent.click(pin);
    expect(store.get().pinnedIds).toEqual([]);
  });

  it("is not heard by the drawer, so a swipe on a chat does not also close it", () => {
    const close = vi.fn();
    const store = createMemoryPrefsStore();
    render(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: store }}>
        <Drawer m={m} words={f} chats={three()} page={null} now={NOW} canStart={false} multi={false} go={vi.fn()} modal open close={close} id="d" />
      </MobileHostProvider>,
    );
    swipe("a");
    expect(close).not.toHaveBeenCalled();
    expect(items()[0]!.hasAttribute("data-open")).toBe(true);
  });

  it("opens from the Left arrow and closes on Escape or the Right arrow, and a screen reader has a button for it", () => {
    draw({ chats: three() });
    const row0 = chatRow("a");
    fireEvent.keyDown(row0, { key: "ArrowLeft" });
    expect(items()[0]!.hasAttribute("data-open")).toBe(true);
    fireEvent.keyDown(row0, { key: "Escape" });
    expect(items()[0]!.hasAttribute("data-open")).toBe(false);
    const sr = screen.getByRole("button", { name: "Actions for Chat a" });
    fireEvent.click(sr);
    expect(items()[0]!.hasAttribute("data-open")).toBe(true);
    expect(sr.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens the chat on a tap, and a tap on an opened row only closes its actions", () => {
    const { go } = draw({ chats: three() });
    fireEvent.click(chatRow("a"));
    expect(go).toHaveBeenCalledOnce();
    swipe("b");
    fireEvent.click(chatRow("b"));
    expect(go).toHaveBeenCalledOnce();
    expect(items()[1]!.hasAttribute("data-open")).toBe(false);
  });

  it("refuses a twenty-first pin, says so, and keeps all twenty", () => {
    const many = Array.from({ length: MAX_PINNED_IDS + 1 }, (_, i) => chat("mac", row(`c${i}`, "done", i + 1)));
    const ids = many.slice(0, MAX_PINNED_IDS).map((c) => `mac:${c.row.chat}`);
    const { store } = draw({ chats: many, store: createMemoryPrefsStore({ pinnedIds: ids }) });
    swipe(`c${MAX_PINNED_IDS}`);
    fireEvent.click(pinOf(`c${MAX_PINNED_IDS}`));
    expect(store.get().pinnedIds).toEqual(ids);
    expect(screen.getByTestId("phone-pins-full").textContent).toBe(f["phone.pinsFull"]);
  });

  it("offers no Pin on a chat whose ids the store would not take, so no word of a chat is kept", () => {
    draw({ chats: [chat("mac one", row("x", "done", 1))] });
    expect(screen.queryByTestId("phone-chat-pin")).toBeNull();
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
  });
});

describe("the foot", () => {
  it("holds a New pill only where a Mac lets this phone start a chat", () => {
    draw({ canStart: false });
    expect(screen.queryByTestId("phone-row-new")).toBeNull();
    expect(document.querySelector(".pf-dfoot")).toBeNull();
  });

  it("holds New, and the joined Search and Account pill once a host opens them", () => {
    const onSearch = vi.fn(), onSettings = vi.fn();
    const { go } = draw({ canStart: true, host: { onSearch, onSettings } });
    fireEvent.click(screen.getByTestId("phone-row-new"));
    expect((go.mock.calls[0]![0] as Page).kind).toBe("new");
    fireEvent.click(screen.getByRole("button", { name: f["phone.search"] }));
    fireEvent.click(screen.getByRole("button", { name: f["phone.account"] }));
    expect(onSearch).toHaveBeenCalledOnce();
    expect(onSettings).toHaveBeenCalledOnce();
  });

  it("leaves the Search and Account pill out until item 340", () => {
    draw({ canStart: true });
    expect(document.querySelector(".pf-join")).toBeNull();
  });
});

describe("as the page's drawer", () => {
  it("is inert as a sidebar while a sheet is up, and as an over-the-page drawer while shut", () => {
    render(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <Drawer m={m} words={f} chats={[]} page={null} now={NOW} canStart={false} multi={false} go={vi.fn()} modal={false} open close={vi.fn()} id="d" inert />
      </MobileHostProvider>,
    );
    expect(screen.getByTestId("phone-drawer").hasAttribute("inert")).toBe(true);
  });
});

describe("the two kinds of pin (item 343)", () => {
  const ws = (id: string, pinned: boolean, minutesAgo: number, title = `Thread ${id}`): WorkspaceChat => ({ id, title, pinned, updatedAt: NOW - minutesAgo * 60_000 });
  /** A host signed in to the cloud, whose server keeps the pins: `pin` answers as the server would, and the list is given again. */
  function cloud(chats: WorkspaceChat[], took = true) {
    const pins: [string, boolean][] = [];
    const opened: string[] = [];
    const workspace: WorkspaceChats = {
      chats,
      pin: vi.fn(async (id: string, pinned: boolean) => (pins.push([id, pinned]), took)),
      open: (id) => opened.push(id),
    };
    return { workspace, pins, opened };
  }
  const pinButton = (id: string) => chatRow(id).closest("li")!.querySelector<HTMLElement>("[data-testid=phone-chat-pin]")!;

  it("lists the workspace's server-pinned chats first under Pinned, then the Mac chats pinned on this device, each once", () => {
    const { workspace } = cloud([ws("t1", true, 3), ws("t2", false, 4), ws("t3", true, 30)]);
    draw({ chats: three(), store: createMemoryPrefsStore({ pinnedIds: ["mac:b"] }), host: { workspace } });
    const section = screen.getByTestId("phone-pinned");
    expect([...section.querySelectorAll("[data-chat]")].map((e) => e.getAttribute("data-chat"))).toEqual(["ws:t1", "ws:t3", "b"]);
    // the unpinned workspace chat is among the days, beside the Macs'
    expect(document.querySelectorAll('[data-chat="ws:t2"]')).toHaveLength(1);
    expect(section.querySelector('[data-chat="ws:t2"]')).toBeNull();
    expect(document.querySelectorAll('[data-chat="ws:t1"]')).toHaveLength(1);
  });

  it("pins a workspace chat on the server, never in this device's store, and a Mac chat in the store, never on the server", async () => {
    const { workspace, pins } = cloud([ws("t2", false, 4)]);
    const { store } = draw({ chats: three(), host: { workspace } });
    await act(async () => {
      fireEvent.click(pinButton("ws:t2"));
    });
    expect(pins).toEqual([["t2", true]]);
    expect(store.get().pinnedIds).toEqual([]);
    fireEvent.click(pinButton("a"));
    expect(store.get().pinnedIds).toEqual(["mac:a"]);
    expect(pins).toEqual([["t2", true]]);
  });

  it("unpins a server-pinned chat on the server", async () => {
    const { workspace, pins } = cloud([ws("t1", true, 3)]);
    draw({ host: { workspace } });
    expect(pinButton("ws:t1").textContent).toBe(f["phone.unpinChat"]);
    await act(async () => {
      fireEvent.click(pinButton("ws:t1"));
    });
    expect(pins).toEqual([["t1", false]]);
  });

  it("says so when the server did not take the pin, and does not show it pinned", async () => {
    const { workspace } = cloud([ws("t2", false, 4)], false);
    draw({ host: { workspace } });
    await act(async () => {
      fireEvent.click(pinButton("ws:t2"));
    });
    expect(screen.getByTestId("phone-pins-full").textContent).toBe(f["phone.pinFailed"]);
    expect(screen.queryByTestId("phone-pinned")).toBeNull();
  });

  it("does not count server pins toward this device's twenty, and opens a workspace chat through the host", () => {
    const { workspace, opened } = cloud([ws("t1", true, 3)]);
    const many = Array.from({ length: MAX_PINNED_IDS }, (_, i) => `mac:x${i}`);
    const { store } = draw({ chats: three(), store: createMemoryPrefsStore({ pinnedIds: many }), host: { workspace } });
    expect(store.get().pinnedIds).toHaveLength(MAX_PINNED_IDS);
    fireEvent.click(chatRow("ws:t1"));
    expect(opened).toEqual(["t1"]);
  });

  it("lists only the Mac chats, pinned on this device, for a host not signed in to the cloud", () => {
    draw({ chats: three(), store: createMemoryPrefsStore({ pinnedIds: ["mac:a"] }) });
    expect([...screen.getByTestId("phone-pinned").querySelectorAll("[data-chat]")].map((e) => e.getAttribute("data-chat"))).toEqual(["a"]);
    expect(document.querySelector('[data-chat^="ws:"]')).toBeNull();
  });
});
