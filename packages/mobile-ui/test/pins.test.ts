// What pinning does (src/more/pins.ts, item 339), apart from how it is drawn: the tab bar holds two, a third asks which to
// replace; the drawer holds twenty chats, and a twenty-first is refused rather than dropping an older pin.
import { describe, expect, it } from "vitest";
import { chatPinId, PINNED_SHOWN, pinnedChatsOf, replaceTab, toggleChat, toggleTab } from "../src/more/pins";
import { MAX_PINNED_IDS } from "../src/prefsSchema";

describe("pinning a tab", () => {
  it("pins up to two and unpins the same way", () => {
    expect(toggleTab([], "needs")).toEqual({ kind: "pinned", tabs: ["needs"] });
    expect(toggleTab(["needs"], "machines")).toEqual({ kind: "pinned", tabs: ["needs", "machines"] });
    expect(toggleTab(["needs", "machines"], "needs")).toEqual({ kind: "unpinned", tabs: ["machines"] });
  });

  it("asks which to replace for a third, and changes nothing until it is told", () => {
    expect(toggleTab(["needs", "machines"], "shops")).toEqual({ kind: "choose", tabs: ["needs", "machines"] });
  });

  it("replaces the one named and keeps the other where it was", () => {
    expect(replaceTab(["needs", "machines"], "needs", "shops")).toEqual(["shops", "machines"]);
    expect(replaceTab(["needs", "machines"], "machines", "shops")).toEqual(["needs", "shops"]);
    expect(replaceTab(["needs", "machines"], "shops", "team")).toEqual(["needs", "machines"]);
    expect(replaceTab(["needs", "machines"], "needs", "machines")).toEqual(["needs", "machines"]);
  });
});

describe("pinning a chat", () => {
  it("is pinned by its two ids, and only when the store's pattern allows them", () => {
    expect(chatPinId("mac-1", "launch")).toBe("mac-1:launch");
    expect(chatPinId("mac 1", "launch")).toBeNull();
    expect(chatPinId("mac-1", "a chat title with words")).toBeNull();
    expect(chatPinId("m".repeat(60), "c".repeat(60))).toBeNull();
  });

  it("pins, unpins, and refuses a twenty-first without dropping one", () => {
    expect(toggleChat([], "a:b")).toEqual({ ids: ["a:b"], full: false });
    expect(toggleChat(["a:b"], "a:b")).toEqual({ ids: [], full: false });
    const full = Array.from({ length: MAX_PINNED_IDS }, (_, i) => `h:c${i}`);
    expect(toggleChat(full, "h:new")).toEqual({ ids: full, full: true });
    expect(toggleChat(full, "h:c3").ids).toHaveLength(MAX_PINNED_IDS - 1);
  });

  it("lists the pinned chats that are still there, in the order they were pinned", () => {
    const chats = [{ id: "a:1" }, { id: "a:2" }, { id: "b:1" }];
    const idOf = (c: { id: string }) => c.id;
    expect(pinnedChatsOf(chats, ["b:1", "gone:9", "a:1"], idOf).map(idOf)).toEqual(["b:1", "a:1"]);
    expect(PINNED_SHOWN).toBe(3);
  });
});
