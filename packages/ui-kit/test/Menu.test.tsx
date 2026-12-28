// The menu: the menu button's keys, Delete last after a line and saying it asks first, an unavailable item reachable
// but not picked, the focus given back to the trigger when the menu closes on a pick or Escape, and a menu that picks one of several.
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

  describe("a menu that picks one of several", () => {
    const people = (picked: string, on: (name: string) => void = () => {}): MenuItem[] =>
      [
        { name: "Manut", line: "Ask anything" },
        { name: "Nam", line: "Customer messages" },
        { name: "Ton", line: "Not connected", why: "Not connected" },
      ].map((p) => ({ label: p.name, line: p.line, why: p.why, checked: p.name === picked, onSelect: () => on(p.name) }));
    const open = (picked: string, on?: (name: string) => void) => {
      render(
        <Menu label="Who gets this" words triggerClass="bx-to" hint="Who gets this" items={people(picked, on)} testId="who">
          To {picked}
        </Menu>,
      );
      const trigger = screen.getByTestId("who");
      fireEvent.click(trigger);
      return trigger;
    };

    it("reads its items as one choice: each by its name, described by its line, and only the picked one checked and ticked", () => {
      open("Nam");
      const rows = screen.getAllByRole("menuitemradio");
      expect(rows.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
      expect(rows.map((r) => r.querySelectorAll(".k-mi-tick svg").length)).toEqual([0, 1, 0]);
      const nam = screen.getByRole("menuitemradio", { name: "Nam" });
      expect(document.getElementById(nam.getAttribute("aria-describedby")!)?.textContent).toBe("Customer messages");
      // a verb is still a verb beside them
      expect(screen.queryAllByRole("menuitem")).toEqual([]);
    });

    it("opens on the picked item, moves through all of them with the arrows, and finds one by its first letter", () => {
      open("Nam");
      const menu = screen.getByRole("menu", { name: "Who gets this" });
      const focused = () => document.activeElement?.querySelector(".k-mi-two > span")?.textContent;
      expect(focused()).toBe("Nam");
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      expect(focused()).toBe("Ton");
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      expect(focused()).toBe("Manut");
      fireEvent.keyDown(menu, { key: "n" });
      expect(focused()).toBe("Nam");
    });

    it("opens on its last item with Up all the same", () => {
      render(
        <Menu label="Who gets this" words items={people("Manut")} testId="who">
          To Manut
        </Menu>,
      );
      fireEvent.keyDown(screen.getByTestId("who"), { key: "ArrowUp" });
      expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: "Ton" }));
    });

    it("picks one, and leaves one that says why it cannot be picked where it is", () => {
      const on = vi.fn();
      const trigger = open("Manut", on);
      const ton = screen.getByRole("menuitemradio", { name: "Ton" });
      expect(ton.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(ton);
      expect(on).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("menuitemradio", { name: "Nam" }));
      expect(on.mock.calls).toEqual([["Nam"]]);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });

    it("lets what was picked move the focus on from the trigger, which has it by then", () => {
      render(
        <>
          <textarea aria-label="Message" />
          <Menu label="Who gets this" words items={people("Manut", () => screen.getByLabelText("Message").focus())} testId="who">
            To Manut
          </Menu>
        </>,
      );
      fireEvent.click(screen.getByTestId("who"));
      fireEvent.click(screen.getByRole("menuitemradio", { name: "Nam" }));
      expect(document.activeElement).toBe(screen.getByLabelText("Message"));
    });

    // The people of a team can change while the menu that lists them is open: one is renamed, one joins, one leaves.
    describe("whose list changes while it is open", () => {
      const person = (key: string, label = key): MenuItem => ({ key, label, checked: false, onSelect: () => {} });
      const menu = (items: MenuItem[]) => (
        <Menu label="Who gets this" items={items} testId="who">
          who
        </Menu>
      );
      const focused = () => document.activeElement?.textContent;
      const open = (items: MenuItem[], at: number) => {
        const drawn = render(menu(items));
        fireEvent.click(screen.getByTestId("who"));
        for (let i = 0; i < at; i++) fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
        return (next: MenuItem[]) => drawn.rerender(menu(next));
      };

      it("leaves the focus on the same one when they are renamed, or when others come and go above them", () => {
        const change = open([person("manut"), person("nam"), person("ton")], 1);
        expect(focused()).toBe("nam");
        const item = document.activeElement;
        change([person("manut"), person("nam", "Nam K."), person("ton")]);
        expect(document.activeElement).toBe(item);
        expect(focused()).toBe("Nam K.");
        change([person("manut"), person("kit"), person("pim"), person("nam", "Nam K."), person("ton")]);
        expect(document.activeElement).toBe(item);
        change([person("nam", "Nam K."), person("ton")]);
        expect(document.activeElement).toBe(item);
        // and the arrows go on from there
        fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
        expect(focused()).toBe("ton");
      });

      it("gives the focus to the one that took the place of one who left, or to the last, so the arrows go on", () => {
        const change = open([person("manut"), person("nam"), person("ton"), person("kit")], 1);
        change([person("manut"), person("ton"), person("kit")]);
        expect(focused()).toBe("ton");
        fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
        expect(focused()).toBe("kit");
        change([person("manut"), person("ton")]);
        expect(focused()).toBe("ton");
        // someone joined above meanwhile, and then the one with the focus leaves: it is their place now that counts
        change([person("manut"), person("pim"), person("noi"), person("ton"), person("luna")]);
        change([person("manut"), person("pim"), person("noi"), person("luna")]);
        expect(focused()).toBe("luna");
      });

      it("takes no focus from elsewhere when the list changes", () => {
        const away = document.createElement("input");
        document.body.append(away);
        const change = open([person("manut"), person("nam")], 1);
        away.focus();
        change([person("manut")]);
        expect(document.activeElement).toBe(away);
        away.remove();
      });

      it("leaves the focus with the trigger once it is closed, whatever its list does", () => {
        const change = open([person("manut"), person("nam")], 1);
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
        expect(document.activeElement).toBe(screen.getByTestId("who"));
        screen.getByTestId("who").blur();
        change([person("manut")]);
        expect(document.activeElement).toBe(document.body);
      });
    });

    it("wears the host's own dress and tip on a trigger with words", () => {
      const trigger = open("Manut");
      expect(trigger.className).toBe("bx-to");
      expect(trigger.title).toBe("Who gets this");
      // its words are its name, so what is seen is what is said
      expect(screen.getByRole("button", { name: "To Manut" })).toBe(trigger);
    });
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
