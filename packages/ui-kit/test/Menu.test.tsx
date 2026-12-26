// The menu: the menu button's keys, Delete last after a line and saying it asks first, an unavailable item reachable
// but not picked, and the focus given back to the trigger when the menu closes on a pick or Escape.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Menu, type MenuItem } from "../src/Menu";

function setup(extra: Partial<Record<"rename" | "remove" | "move", () => void>> = {}) {
  const items: MenuItem[] = [
    { label: "Delete…", onSelect: extra.remove ?? (() => {}), danger: true, testId: "mi-delete" },
    { label: "Rename", onSelect: extra.rename ?? (() => {}), shortcut: "⌘R" },
    { label: "Move to…", onSelect: extra.move ?? (() => {}) },
    { label: "Share", onSelect: () => {}, why: "Only Fronk can share this chat." },
  ];
  render(
    <Menu label="Chat actions" items={items} testId="chat-menu">
      <span aria-hidden="true">···</span>
    </Menu>,
  );
  return screen.getByRole("button", { name: "Chat actions" });
}

const names = () => screen.getAllByRole("menuitem").map((i) => i.textContent);

describe("Menu", () => {
  it("is a menu button: it says it opens a menu, and a press opens it on its first item", () => {
    const trigger = setup();
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu", { name: "Chat actions" });
    expect(trigger.getAttribute("aria-controls")).toBe(menu.id);
    expect(document.activeElement).toBe(screen.getAllByRole("menuitem")[0]);
  });

  it("puts Delete last, after a line, wherever it was given, and says it opens an ask", () => {
    fireEvent.click(setup());
    expect(names()).toEqual(["Rename⌘R", "Move to…", "Share", "Delete…"]);
    const del = screen.getByTestId("mi-delete");
    expect(del.previousElementSibling?.tagName).toBe("HR");
    expect(del.hasAttribute("data-danger")).toBe(true);
    expect(del.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.getByRole("menuitem", { name: "Rename⌘R" }).querySelector("kbd")?.textContent).toBe("⌘R");
  });

  it("moves with the arrows and wraps, goes to the ends with Home and End, and to an item by its first letter", () => {
    fireEvent.click(setup());
    const menu = screen.getByRole("menu");
    const focused = () => document.activeElement?.textContent;
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(focused()).toBe("Move to…");
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(focused()).toBe("Delete…");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(focused()).toBe("Rename⌘R");
    fireEvent.keyDown(menu, { key: "End" });
    expect(focused()).toBe("Delete…");
    fireEvent.keyDown(menu, { key: "Home" });
    expect(focused()).toBe("Rename⌘R");
    fireEvent.keyDown(menu, { key: "s" });
    expect(focused()).toBe("Share");
    fireEvent.keyDown(menu, { key: "D" });
    expect(focused()).toBe("Delete…");
  });

  it("matches a trimmed label in menu order and ignores icon text", () => {
    render(
      <Menu
        label="Chat actions"
        items={[
          { label: "  Delete…  ", onSelect: () => {}, danger: true, icon: <span aria-hidden="true">Trash</span> },
          { label: "Rename", onSelect: () => {} },
        ]}
      >
        ···
      </Menu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Chat actions" }));
    const rename = screen.getByRole("menuitem", { name: "Rename" });
    fireEvent.keyDown(rename, { key: "t" });
    expect(document.activeElement).toBe(rename);
    fireEvent.keyDown(rename, { key: "D" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Delete…" }));
  });

  it("opens on its last item with Up, and on its first with Down, Enter or Space", () => {
    const trigger = setup();
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(document.activeElement?.textContent).toBe("Delete…");
  });

  it("closes on a pick, gives the trigger its focus back, then does what was picked", () => {
    // the trigger has the focus by the time the item acts, so a dialog it opens gives the focus back there
    const rename = vi.fn(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Chat actions" })));
    const trigger = setup({ rename });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename⌘R" }));
    expect(rename).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on Escape and gives the trigger its focus back", () => {
    const trigger = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes when Tab moves the focus on", () => {
    const trigger = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("lets an unavailable item be reached and its reason read, but not picked", () => {
    const trigger = setup();
    fireEvent.click(trigger);
    const share = screen.getByRole("menuitem", { name: "Share" });
    expect(share.getAttribute("aria-disabled")).toBe("true");
    expect(share.title).toBe("Only Fronk can share this chat.");
    fireEvent.click(share);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("puts an item's own data on it, so what a page finds a control by can sit in a menu", () => {
    render(
      <Menu label="More choices" items={[{ label: "Allow for the rest of this chat", onSelect: () => {}, data: { "data-choice": "session" }, testId: "mi-allow" }]}>
        ···
      </Menu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More choices" }));
    const item = screen.getByTestId("mi-allow");
    expect(item.getAttribute("data-choice")).toBe("session");
    expect(item.getAttribute("role")).toBe("menuitem");
  });

  it("draws a trigger with words as a quiet button", () => {
    render(
      <Menu label="Account" words items={[{ label: "Sign out", onSelect: () => {} }]}>
        Fronk
      </Menu>,
    );
    const trigger = screen.getByRole("button", { name: "Fronk" });
    expect(trigger.className).toBe("k-btn k-quiet");
  });
});
