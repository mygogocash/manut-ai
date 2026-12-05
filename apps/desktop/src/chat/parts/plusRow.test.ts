// The + menu's keys (item 324, the flow's "press its letter"): F for Files and O for Folder, and the signs that open the
// Teammate, Skills and Actions lists when typed in the box.
import { describe, expect, it } from "vitest";
import { plusRowOf } from "./Attach";

const key = (k: string, code: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; isComposing: boolean }> = {}) => ({
  key: k,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...mods,
});

describe("plusRowOf", () => {
  it("picks each row by its key, with or without Shift", () => {
    expect(plusRowOf(key("f", "KeyF"))).toBe("files");
    expect(plusRowOf(key("F", "KeyF"))).toBe("files");
    expect(plusRowOf(key("o", "KeyO"))).toBe("folder");
    expect(plusRowOf(key("@", "Digit2"))).toBe("teammate");
    expect(plusRowOf(key("$", "Digit4"))).toBe("skills");
    expect(plusRowOf(key("/", "Slash"))).toBe("actions");
  });

  it("finds F and O by the key's place on a Thai layout, where they type ด and น", () => {
    expect(plusRowOf(key("ด", "KeyF"))).toBe("files");
    expect(plusRowOf(key("น", "KeyO"))).toBe("folder");
  });

  it("picks nothing with ⌘, Ctrl or Alt held (⌘O is the chat's own shortcut), while an input method composes, or for any other key", () => {
    expect(plusRowOf(key("o", "KeyO", { metaKey: true }))).toBeNull();
    expect(plusRowOf(key("o", "KeyO", { ctrlKey: true }))).toBeNull();
    expect(plusRowOf(key("f", "KeyF", { altKey: true }))).toBeNull();
    expect(plusRowOf(key("f", "KeyF", { isComposing: true }))).toBeNull();
    expect(plusRowOf(key("a", "KeyA"))).toBeNull();
    expect(plusRowOf(key("Enter", "Enter"))).toBeNull();
    expect(plusRowOf(key("ArrowDown", "ArrowDown"))).toBeNull();
  });
});
