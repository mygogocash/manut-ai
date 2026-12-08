import { describe, expect, it } from "vitest";
import { FILES_TABS_MAX, keepTab, neighbourOf, openTab, renamedTab, withoutTab, type FileTab } from "./tabRules";
const clean = () => false;
const names = (tabs: readonly FileTab[]) => tabs.map((t) => `${t.path}${t.preview ? "~" : ""}`);
const kept = (...paths: string[]): FileTab[] => paths.map((path) => ({ path, preview: false }));
describe("the tab rules", () => {
  it("a single click opens a preview tab, and the next single click replaces it in place", () => {
    let tabs = openTab(kept("a"), "b", "preview", clean);
    expect(names(tabs)).toEqual(["a", "b~"]);
    tabs = openTab(tabs, "c", "preview", clean);
    expect(names(tabs)).toEqual(["a", "c~"]);
  });
  it("a double click, Quick open or an edit keeps the tab, so the next single click opens another beside it", () => {
    let tabs = openTab([], "a", "preview", clean);
    tabs = openTab(tabs, "a", "keep", clean);
    expect(names(tabs)).toEqual(["a"]);
    tabs = openTab(tabs, "b", "preview", clean);
    expect(names(keepTab(tabs, "b"))).toEqual(["a", "b"]);
    expect(names(openTab(keepTab(tabs, "b"), "c", "preview", clean))).toEqual(["a", "b", "c~"]);
    expect(names(openTab(kept("a"), "b", "keep", clean))).toEqual(["a", "b"]);
  });
  it("a single click on a file that is already open changes nothing, and never turns a kept tab into a preview", () => {
    expect(names(openTab(kept("a", "b"), "a", "preview", clean))).toEqual(["a", "b"]);
  });
  it("a preview with unsaved edits is not replaced", () => {
    const tabs = [{ path: "a", preview: true }];
    expect(names(openTab(tabs, "b", "preview", (p) => p === "a"))).toEqual(["a~", "b~"]);
  });
  it("at the limit, the ninth file closes the oldest tab with nothing unsaved", () => {
    const eight = kept(..."abcdefgh".split(""));
    expect(eight).toHaveLength(FILES_TABS_MAX);
    expect(names(openTab(eight, "i", "keep", clean))).toEqual(["b", "c", "d", "e", "f", "g", "h", "i"]);
    // the oldest is a and it is unsaved, so the next oldest goes
    expect(names(openTab(eight, "i", "keep", (p) => p === "a"))).toEqual(["a", "c", "d", "e", "f", "g", "h", "i"]);
    // the limit minus one makes room without closing anything
    expect(openTab(eight.slice(1), "i", "keep", clean)).toHaveLength(FILES_TABS_MAX);
    expect(names(openTab(eight.slice(1), "i", "keep", clean))).toEqual(["b", "c", "d", "e", "f", "g", "h", "i"]);
  });
  it("when every tab has unsaved edits nothing closes and the new file opens as a preview beyond the limit, at most once", () => {
    const eight = kept(..."abcdefgh".split(""));
    const all = () => true;
    // "i" is asked to be kept but cannot be: nothing may close for it
    const nine = openTab(eight, "i", "keep", all);
    expect(names(nine)).toEqual([..."abcdefgh".split(""), "i~"]);
    // the next file takes the preview's place, since the preview has nothing unsaved
    const again = openTab(nine, "j", "preview", (p) => p !== "i");
    expect(names(again)).toEqual([..."abcdefgh".split(""), "j~"]);
    expect(names(openTab(nine, "j", "keep", (p) => p !== "i"))).toEqual([..."abcdefgh".split(""), "j~"]);
  });
  it("closing picks the right neighbour, rename keeps the place, and a rename onto an open tab leaves one", () => {
    const tabs = kept("a", "b", "c");
    expect(neighbourOf(tabs, "b")).toBe("c");
    expect(neighbourOf(tabs, "c")).toBe("b");
    expect(neighbourOf(kept("a"), "a")).toBeNull();
    expect(neighbourOf(tabs, "zz")).toBeNull();
    expect(names(withoutTab(tabs, "b"))).toEqual(["a", "c"]);
    expect(names(renamedTab(tabs, "b", "x"))).toEqual(["a", "x", "c"]);
    expect(names(renamedTab(tabs, "b", "c"))).toEqual(["a", "c"]);
    expect(names(renamedTab(tabs, "q", "x"))).toEqual(["a", "b", "c"]);
  });
});
