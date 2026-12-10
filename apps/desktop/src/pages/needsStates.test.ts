// @vitest-environment jsdom
// Needs you's states, groups and keys as plain functions (item 362; docs/design/redesign/flows/approvals.md, "Needs you").
import { describe, expect, it } from "vitest";
import type { Bot, BotStatus } from "../lib/protocol";
import { blankState } from "../state/blank";
import type { AppState } from "../state/store";
import { NEEDS_GROUP_OVER, asksRead, groupByMember, isGrouped, keysAreTheirs, movedTo, stepOf } from "./needsStates";

const bot = (name: string, status: BotStatus = "online"): Bot => ({ name, display_name: name, is_default: false, model: "m", provider: "p", description: "", status, running: false });

/** A state whose team list was read as `botsRead` says, with `roster` listed from `bots` and `chats` as given (only what the page reads of one). */
function state(over: { botsRead?: AppState["botsRead"]; bots?: Bot[]; roster?: string[]; chats?: Record<string, { loaded?: boolean; openError?: string | null }> }): AppState {
  const s = blankState();
  return {
    ...s,
    botsRead: over.botsRead ?? "read",
    bots: over.bots ?? [],
    ui: { ...s.ui, roster: over.roster ?? null },
    chats: { ...over.chats } as unknown as AppState["chats"],
  };
}

describe("when the asks are grouped", () => {
  it("is past twenty: twenty are listed whole and twenty-one are grouped by member", () => {
    expect(NEEDS_GROUP_OVER).toBe(20);
    expect(isGrouped(0)).toBe(false);
    expect(isGrouped(NEEDS_GROUP_OVER)).toBe(false);
    expect(isGrouped(NEEDS_GROUP_OVER + 1)).toBe(true);
  });
});

describe("where the read of what is waiting stands", () => {
  const team = { bots: [bot("Nam"), bot("Mali")], roster: ["Nam", "Mali"] };

  it("is loading until the start's reads are over, and until the team list has answered", () => {
    expect(asksRead(state({ botsRead: "pending" }), true)).toBe("loading");
    expect(asksRead(state({ botsRead: "pending" }), false)).toBe("loading");
    // the team list is here but the members' chats are still being read
    expect(asksRead(state({ botsRead: "read", ...team }), false)).toBe("loading");
  });

  it("is ready when the team and every online member's chat were read, so an empty list is then 'Nothing needs you'", () => {
    expect(asksRead(state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: null }, Mali: { loaded: true } } }), true)).toBe("ready");
    // a team of no one: nothing to ask
    expect(asksRead(state({ botsRead: "read" }), true)).toBe("ready");
  });

  it("is failed when the team list could not be read, whether or not the start is over, and never an empty list", () => {
    expect(asksRead(state({ botsRead: "failed" }), true)).toBe("failed");
    expect(asksRead(state({ botsRead: "failed" }), false)).toBe("failed");
  });

  it("is failed when an online member's chat could not be read, since what that member asks is not known", () => {
    const failed = state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: "connection lost" }, Mali: { loaded: true, openError: null } } });
    expect(asksRead(failed, true)).toBe("failed");
  });

  it("is failed when the read failed with an error that carried no words: the kind of the error says it failed, not its length", () => {
    expect(asksRead(state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: "" } } }), true)).toBe("failed");
  });

  it("is ready again once that chat was read: a read that worked clears its error", () => {
    const failed = state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: "connection lost" } } });
    const again = state({ botsRead: "read", ...team, chats: { Nam: { loaded: true, openError: null } } });
    expect(asksRead(failed, true)).toBe("failed");
    expect(asksRead(again, true)).toBe("ready");
  });

  it("does not call a member who is offline a failure: an offline member's chat is not read at the start", () => {
    const s = state({ botsRead: "read", bots: [bot("Nam", "offline")], roster: ["Nam"], chats: { Nam: { loaded: false, openError: "offline" } } });
    expect(asksRead(s, true)).toBe("ready");
  });

  it("does not count a profile outside the team: only the team's members ask", () => {
    const s = state({ botsRead: "read", bots: [bot("Nam"), bot("Stranger")], roster: ["Nam"], chats: { Stranger: { loaded: true, openError: "x" } } });
    expect(asksRead(s, true)).toBe("ready");
  });
});

describe("grouping the asks by member", () => {
  const row = (who: string, key: string, shop?: string) => ({ who, key, ...(shop ? { shop } : {}) });

  it("makes a group for each member with how many wait, the member with the most first, and each card in its own order", () => {
    const rows = [row("Nam", "n1"), row("Mali", "m1"), row("Mali", "m2"), row("Nam", "n2"), row("Mali", "m3"), row("Pim", "p1")];
    const groups = groupByMember(rows);
    expect(groups.map((g) => [g.who, g.rows.map((r) => r.key)])).toEqual([
      ["Mali", ["m1", "m2", "m3"]],
      ["Nam", ["n1", "n2"]],
      ["Pim", ["p1"]],
    ]);
  });

  it("keeps members with the same count in the order their first card comes", () => {
    const groups = groupByMember([row("Pim", "p1"), row("Nam", "n1"), row("Mali", "m1")]);
    expect(groups.map((g) => g.who)).toEqual(["Pim", "Nam", "Mali"]);
  });

  it("keeps one name in two shops as two groups, and never runs a shop and a name together", () => {
    const groups = groupByMember([row("Buddy", "a", "Ran Pa Noi"), row("Buddy", "b", "Noi Photography"), row("Buddy", "c", "Ran Pa Noi"), row("c", "d", "a|b"), row("b|c", "e", "a")]);
    expect(groups.map((g) => g.rows.map((r) => r.key))).toEqual([["a", "c"], ["b"], ["d"], ["e"]]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(4);
  });

  it("is no group for no asks, and names no member twice", () => {
    expect(groupByMember([])).toEqual([]);
    const names = groupByMember(Array.from({ length: 30 }, (_, i) => row(`m${i % 3}`, `k${i}`))).map((g) => g.who);
    expect(names).toHaveLength(3);
  });
});

describe("J and K", () => {
  const press = (key: string, over: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...over,
  });

  it("is forward on J and back on K, and nothing on any other key", () => {
    expect(stepOf(press("j", { code: "KeyJ" }))).toBe(1);
    expect(stepOf(press("k", { code: "KeyK" }))).toBe(-1);
    for (const key of ["l", "h", "ArrowDown", "Enter", " ", "1"]) expect(stepOf(press(key)), key).toBeNull();
  });

  it("is only the bare key: with ⌘, Ctrl, Alt or Shift held it belongs to another shortcut or to a capital letter", () => {
    for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const) {
      expect(stepOf(press("j", { code: "KeyJ", [mod]: true })), mod).toBeNull();
      expect(stepOf(press("k", { code: "KeyK", [mod]: true })), mod).toBeNull();
    }
  });

  it("is nothing while an input method is composing, in either way a browser says so", () => {
    expect(stepOf(press("j", { code: "KeyJ", isComposing: true }))).toBeNull();
    expect(stepOf(press("k", { code: "KeyK", keyCode: 229 }))).toBeNull();
  });

  it("goes by what the key prints on a Latin layout, and by where it is when the layout prints no Latin letter", () => {
    // Thai: the physical J key prints a Thai letter, so its place is what is read
    expect(stepOf(press("า", { code: "KeyJ" }))).toBe(1);
    expect(stepOf(press("ำ", { code: "KeyK" }))).toBe(-1);
    // Dvorak: the key that prints "j" is where C is on QWERTY, and the key where QWERTY has J prints "h"
    expect(stepOf(press("j", { code: "KeyC" }))).toBe(1);
    expect(stepOf(press("h", { code: "KeyJ" }))).toBeNull();
  });
});

describe("where J and K leave the keys alone", () => {
  const inDom = (html: string, pick: string): Element => {
    document.body.innerHTML = html;
    return document.body.querySelector(pick)!;
  };

  it("is anything the person types in: a field, a text area, a menu of choices, anything editable, and the roles that stand in for one", () => {
    for (const [html, pick] of [
      ["<input>", "input"],
      ["<textarea></textarea>", "textarea"],
      ["<select><option>a</option></select>", "select"],
      ['<div contenteditable="true"><span id="t">x</span></div>', "#t"],
      ['<div contenteditable=""><b>x</b></div>', "b"],
      ['<div role="textbox"></div>', "div"],
      ['<div role="combobox"></div>', "div"],
      ['<div role="searchbox"></div>', "div"],
      ['<div role="spinbutton"></div>', "div"],
    ] as const) {
      expect(keysAreTheirs(inDom(html, pick)), html).toBe(true);
    }
  });

  it("is anything open that holds the keyboard for itself: a dialog, an alert dialog, a menu, a list of choices, a modal", () => {
    for (const html of [
      '<div role="dialog"><button id="b">x</button></div>',
      '<div role="alertdialog"><button id="b">x</button></div>',
      '<div role="menu"><button id="b">x</button></div>',
      '<div role="listbox"><button id="b">x</button></div>',
      '<div aria-modal="true"><button id="b">x</button></div>',
      '<dialog open><button id="b">x</button></dialog>',
    ]) {
      expect(keysAreTheirs(inDom(html, "#b")), html).toBe(true);
    }
  });

  it("is not a card, a button, the page, a window or nothing", () => {
    expect(keysAreTheirs(inDom('<ul><li data-ask><button id="b">x</button></li></ul>', "#b"))).toBe(false);
    expect(keysAreTheirs(document.body)).toBe(false);
    expect(keysAreTheirs(inDom('<div contenteditable="false"><button id="b">x</button></div>', "#b"))).toBe(false);
    expect(keysAreTheirs(window)).toBe(false);
    expect(keysAreTheirs(document)).toBe(false);
    expect(keysAreTheirs(null)).toBe(false);
  });
});

describe("where a step lands", () => {
  it("is nowhere when there is nothing to land on", () => {
    expect(movedTo(0, -1, 1)).toBe(-1);
    expect(movedTo(0, 0, -1)).toBe(-1);
  });

  it("is the first card for J and the last for K when the focus is on none", () => {
    expect(movedTo(5, -1, 1)).toBe(0);
    expect(movedTo(5, -1, -1)).toBe(4);
  });

  it("moves one card at a time", () => {
    expect(movedTo(5, 2, 1)).toBe(3);
    expect(movedTo(5, 2, -1)).toBe(1);
  });

  it("stops at the ends and does not wrap, so the end of the list is felt", () => {
    expect(movedTo(5, 4, 1)).toBe(4);
    expect(movedTo(5, 0, -1)).toBe(0);
    expect(movedTo(1, 0, 1)).toBe(0);
    expect(movedTo(1, 0, -1)).toBe(0);
  });
});
