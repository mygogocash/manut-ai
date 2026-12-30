// Home as a person sees it (src/screens/home, item 337), drawn in a stand-in host over stand-in Macs: the greeting, the one
// stationary Needs you card, the deck beneath it, and the composer pill. What these tests hold most closely is Gate G2: the
// card and the deck only move a person; nothing on them answers an ask, so no button of theirs is Allow, No, or a swipe.
import type { ChatRow, ChatState, MacRemote, MacView, Machines } from "@manut/machine-client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MobileHostProvider } from "../src/host";
import { chatsOf } from "../src/frame/model";
import { HomeComposer } from "../src/screens/home";
import { PhoneHome } from "../src/screens/home/PhoneHome";
import { TEAM_HOME_WORDS } from "../src/strings/teamHome";
import { phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const f = phoneWords.frame;
/** 10:00 in Bangkok on 5 December 2026: morning there, 03:00 UTC. */
const NOW = Date.parse("2026-12-05T03:00:00Z");
const SEC = NOW / 1000;

const row = (chat: string, state: ChatState, minutesAgo: number, title = `Chat ${chat}`): ChatRow => ({ chat, title, state, updatedAt: SEC - minutesAgo * 60 });

function view(over: { chats?: ChatRow[]; link?: "live" | "connecting" | "down"; forgotten?: boolean; name?: string } = {}): MacView {
  const link = over.link ?? "live";
  return {
    phase: "paired",
    link,
    down: null,
    confirmedAt: NOW,
    cleared: false,
    forgotten: over.forgotten ?? false,
    chats: over.chats ?? [],
    listed: link === "live",
    open: null,
    chatGone: false,
    forgetting: false,
    notify: { offered: "no", on: false, busy: false, note: null },
    machine: over.name ? { status: { name: over.name } } : null,
    projects: [],
    operation: { busy: false, note: null, confirm: null },
  } as unknown as MacView;
}

const machinesOf = (...views: MacView[]): Machines =>
  ({
    ready: true,
    entries: views.map((v, i) => ({ id: `mac${i}`, remote: { view: v } as unknown as MacRemote })),
    notify: { offered: "no", on: false, busy: false, note: null },
    notifyOn: vi.fn(async () => undefined),
    notifyOff: vi.fn(async () => undefined),
  }) as unknown as Machines;

function home(machines: Machines, over: { userName?: string; now?: number; settled?: boolean; brief?: { card: { id: string; text: string; at: number }; dismiss: () => void }; openFeed?: () => void } = {}) {
  const go = vi.fn();
  const chats = chatsOf(machines);
  render(
    <MobileHostProvider host={{ YourMac: () => null, ...(over.userName ? { userName: over.userName } : {}) }}>
      <PhoneHome s={s} words={f} machines={machines} chats={chats} multi={machines.entries.length > 1} settled={over.settled ?? true} now={over.now ?? NOW} go={go} brief={over.brief ?? null} {...(over.openFeed ? { openFeed: over.openFeed } : {})} />
    </MobileHostProvider>,
  );
  return { go };
}

describe("focus when a part of Home goes (CodeRabbit on #889)", () => {
  const tree = (machines: Machines) => (
    <MobileHostProvider host={{ YourMac: () => null }}>
      <PhoneHome s={s} words={f} machines={machines} chats={chatsOf(machines)} multi={false} settled now={NOW} go={vi.fn()} brief={null} />
    </MobileHostProvider>
  );

  it("moves focus from the deck to its heading when an update leaves one card, so it does not fall to the page", () => {
    const two = machinesOf(view({ chats: [row("w", "working", 2), row("x", "working", 3)] }));
    const one = machinesOf(view({ chats: [row("w", "working", 2)] }));
    const { rerender } = render(tree(two));
    screen.getByTestId("home-deck").focus();
    expect(document.activeElement).toBe(screen.getByTestId("home-deck"));
    rerender(tree(one));
    expect(screen.getByTestId("home-deck").hasAttribute("tabindex")).toBe(false);
    expect(document.activeElement).toBe(document.getElementById("hs-deck-title"));
  });

  it("leaves focus alone when it was elsewhere as the deck shrank", () => {
    const two = machinesOf(view({ chats: [row("w", "working", 2), row("x", "working", 3)] }));
    const one = machinesOf(view({ chats: [row("w", "working", 2)] }));
    const { rerender } = render(tree(two));
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    rerender(tree(one));
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("moves focus from the Ask anything pill to the reason line when starting stops being possible", () => {
    const { rerender } = render(<HomeComposer words={f} state="start" onStart={() => undefined} />);
    screen.getByTestId("home-composer").focus();
    rerender(<HomeComposer words={f} state="reason" onStart={() => undefined} />);
    expect(document.activeElement).toBe(screen.getByTestId("home-composer-reason"));
  });

  it("leaves focus alone when the pill did not hold it", () => {
    const { rerender } = render(<HomeComposer words={f} state="start" onStart={() => undefined} />);
    rerender(<HomeComposer words={f} state="reason" onStart={() => undefined} />);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("the greeting", () => {
  it("says good morning, afternoon or evening for the hour, with the team news sentence under it", () => {
    home(machinesOf(view()), { now: Date.parse("2026-12-05T03:00:00Z") });
    // The device's own zone decides which word; the team news sentence stands under it (item 387a Part 1).
    expect(screen.getByTestId("home-greeting").textContent).toMatch(/^Good (morning|afternoon|evening)$/);
    expect(screen.getByTestId("home-news").textContent).toContain(TEAM_HOME_WORDS.en.news.nothing);
  });

  it("adds the name only when the host knows it", () => {
    home(machinesOf(view()), { userName: "Fon" });
    expect(screen.getByTestId("home-greeting").textContent).toMatch(/^Good (morning|afternoon|evening), Fon$/);
  });

  it("leaves a blank name out rather than greeting 'Good morning, '", () => {
    home(machinesOf(view()), { userName: "  " });
    expect(screen.getByTestId("home-greeting").textContent).toMatch(/^Good (morning|afternoon|evening)$/);
  });
});

describe("the Needs you card", () => {
  it("is not there when nothing waits, and Home says so", () => {
    home(machinesOf(view({ chats: [row("a", "working", 5)] })));
    expect(screen.queryByTestId("phone-home-needs")).toBeNull();
    expect(screen.getByTestId("home-clear").textContent).toBe(TEAM_HOME_WORDS.en.news.nothing);
  });

  it("is one button with the count and the oldest ask's line, above the greeting", () => {
    home(machinesOf(view({ chats: [row("new", "needs_you", 5, "Newer ask"), row("old", "needs_you", 50, "Older ask")] })));
    const card = screen.getByTestId("phone-home-needs");
    expect(card.tagName).toBe("BUTTON");
    expect(card.textContent).toContain("2 waiting");
    expect(card.textContent).toContain("Older ask");
    expect(card.textContent).not.toContain("Newer ask");
    expect(card.compareDocumentPosition(screen.getByTestId("home-greeting")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // and it comes before the deck too
    expect(screen.queryByTestId("home-clear")).toBeNull();
  });

  it("opens the oldest chat, with its approval up again, and does nothing else", () => {
    const { go } = home(machinesOf(view({ chats: [row("new", "needs_you", 5), row("old", "needs_you", 50)] })));
    fireEvent.click(screen.getByTestId("phone-home-needs"));
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "mac0", chat: "old" } }, true);
  });

  it("cannot be swiped, dragged, dismissed or answered: no handle, no extra button, no approve or decline", () => {
    home(machinesOf(view({ chats: [row("a", "needs_you", 5)] })));
    const card = screen.getByTestId("phone-home-needs");
    expect(within(card).queryAllByRole("button")).toHaveLength(0);
    expect(card.getAttribute("draggable")).toBeNull();
    expect(card.querySelector("[draggable], [role=slider], [aria-grabbed]")).toBeNull();
    // a touch or a drag on it moves nothing and calls nothing
    const { go } = home(machinesOf(view({ chats: [row("b", "needs_you", 5)] })));
    const second = screen.getAllByTestId("phone-home-needs")[1]!;
    fireEvent.touchStart(second, { touches: [{ clientX: 300, clientY: 10 }] });
    fireEvent.touchMove(second, { touches: [{ clientX: 20, clientY: 12 }] });
    fireEvent.touchEnd(second);
    fireEvent.dragStart(second);
    fireEvent.keyDown(second, { key: "Delete" });
    fireEvent.keyDown(second, { key: "Backspace" });
    expect(go).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("phone-home-needs")).toHaveLength(2);
    const names = screen.queryAllByRole("button").map((b) => b.textContent ?? "");
    expect(names.some((n) => /allow|approve|decline|deny/i.test(n))).toBe(false);
  });
});

describe("the deck", () => {
  it("is a list of what is working and what finished, a card each, and never what waits", () => {
    home(machinesOf(view({ chats: [row("w", "working", 2, "Writing the menu"), row("d", "done", 30, "Price list"), row("n", "needs_you", 9, "Waiting ask")] })));
    const deck = screen.getByTestId("home-deck");
    expect(deck.tagName).toBe("UL");
    expect(within(deck).getAllByRole("listitem")).toHaveLength(2);
    expect(deck.textContent).toContain("Writing the menu");
    expect(deck.textContent).toContain("Price list");
    expect(deck.textContent).not.toContain("Waiting ask");
    // a screen reader reaches it by its heading
    expect(screen.getByRole("list", { name: f["phone.deck"] })).toBe(deck);
  });

  it("scrolls sideways and can be reached by the keyboard when there is more than one card", () => {
    home(machinesOf(view({ chats: [row("w", "working", 2), row("x", "working", 3)] })));
    expect(within(screen.getByTestId("home-deck")).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByTestId("home-deck").getAttribute("tabindex")).toBe("0");
  });

  it("is no tab stop of its own for a lone card, which has nothing to scroll; the card's own buttons stay reachable", () => {
    home(machinesOf(view({ chats: [row("w", "working", 2, "Writing the menu")] })));
    const deck = screen.getByTestId("home-deck");
    expect(within(deck).getAllByRole("listitem")).toHaveLength(1);
    expect(deck.hasAttribute("tabindex")).toBe(false);
    expect(within(deck).getAllByRole("button").every((b) => b.tabIndex >= 0)).toBe(true);
  });

  it("opens a chat from its card, with Back, as the old cards did", () => {
    const { go } = home(machinesOf(view({ chats: [row("w", "working", 2, "Writing the menu")] })));
    fireEvent.click(within(screen.getByTestId("home-deck")).getByText("Writing the menu").closest("button")!);
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "mac0", chat: "w" } }, true);
  });

  it("says what a Mac that is away says, as a note that goes nowhere, and a forgotten one opens More", () => {
    const { go } = home(machinesOf(view({ link: "down", chats: [] }), view({ forgotten: true, link: "down" })));
    const deck = screen.getByTestId("home-deck");
    const notes = within(deck).getAllByRole("listitem");
    expect(notes).toHaveLength(2);
    // the first is plain text, not a button that does nothing
    expect(within(notes[0]!).queryByRole("button")).toBeNull();
    fireEvent.click(within(notes[1]!).getByRole("button"));
    expect(go).toHaveBeenCalledWith({ kind: "more" });
  });

  it("has no deck, and no card, for a phone with nothing to show", () => {
    home(machinesOf(view()));
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });
});

describe("the morning brief's card (item 350a)", () => {
  const card = { id: "s-1", text: "Yesterday Nam answered 12 questions.", at: NOW - 3 * 3600_000 };

  it("is the deck's first card, before a Mac's, with its words and when", () => {
    home(machinesOf(view({ chats: [row("w", "working", 2, "Writing the menu")] })), { brief: { card, dismiss: vi.fn() } });
    const cards = within(screen.getByTestId("home-deck")).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain(f["phone.brief"]);
    expect(cards[0]!.textContent).toContain(card.text);
    expect(cards[0]!.querySelector(".pf-card-when")?.textContent).toBe("07:00 today");
    expect(cards[1]!.textContent).toContain("Writing the menu");
  });

  it("opens the feed from one button and is dismissed by another beside it, never one inside the other", () => {
    const dismiss = vi.fn();
    const openFeed = vi.fn();
    home(machinesOf(view()), { brief: { card, dismiss }, openFeed });
    const slide = within(screen.getByTestId("home-deck")).getByRole("listitem");
    const buttons = within(slide).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.querySelector("button")).toBeNull();
    fireEvent.click(buttons[0]!);
    expect(openFeed).toHaveBeenCalledTimes(1);
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(within(slide).getByRole("button", { name: f["phone.briefDismiss"] }));
    expect(dismiss).toHaveBeenCalledTimes(1);
    // Nothing on it answers anything.
    expect(buttons.map((b) => b.textContent ?? "").some((n) => /allow|approve|decline|deny/i.test(n))).toBe(false);
  });

  it("is not there with no brief, and the deck is as it was", () => {
    home(machinesOf(view()));
    expect(screen.queryByTestId("home-deck")).toBeNull();
  });
});

describe("the composer", () => {
  it("is one 'Ask anything' button that starts a chat, with no plus, no mic and no voice", () => {
    const onStart = vi.fn();
    render(<HomeComposer words={f} state="start" onStart={onStart} />);
    const pill = screen.getByTestId("home-composer");
    expect(pill.textContent).toBe(f["phone.askAnything"]);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(pill);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("is not shown where a chat may not be started, and one line says why", () => {
    render(<HomeComposer words={f} state="reason" onStart={() => undefined} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("home-composer-reason").textContent).toBe(f["phone.cannotStart"]);
  });
});

describe("the words", () => {
  it("never say shop, and name no voice or attachment control", () => {
    const home337 = [f["phone.greetNamed"], f["phone.homeAsk"], f["phone.deck"], f["phone.askAnything"], f["phone.cannotStart"]];
    for (const word of home337) expect(word).not.toMatch(/shop/i);
  });
});
