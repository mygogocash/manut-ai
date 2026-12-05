// The Search overlay (src/settings/SearchOverlay.tsx, item 340): the keyboard at once, the empty state above the pill, the
// order of the groups, masked snippets, and that a query is kept nowhere.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SearchItem, SearchSources } from "../src/settings/model";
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
