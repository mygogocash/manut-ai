// What Settings and Search decide, without the drawing (src/settings/model.ts, item 340).
import { describe, expect, it, vi } from "vitest";
import { SNIPPET_AFTER, SNIPPET_BEFORE, isDark, searchOf, textSizeOf, type SearchItem, type SearchSources } from "../src/settings/model";

const item = (id: string, title: string, over: Partial<SearchItem> = {}): SearchItem => ({ id, title, open: vi.fn(), ...over });
const sources = (over: Partial<SearchSources> = {}): SearchSources => ({ waiting: [], chats: [], projects: [], ...over });

describe("searchOf", () => {
  it("finds nothing for an empty or blank query", () => {
    const s = sources({ chats: [item("a", "Invoices")] });
    expect(searchOf(s, "")).toEqual([]);
    expect(searchOf(s, "   ")).toEqual([]);
  });

  it("orders the groups: what waits first, then chats, then projects, whatever order they were given", () => {
    const s = sources({ projects: [item("p", "Invoice app")], chats: [item("c", "Invoice chat")], waiting: [item("w", "Invoice request")] });
    expect(searchOf(s, "invoice").map((g) => g.group)).toEqual(["waiting", "chats", "projects"]);
  });

  it("leaves out a group with no hit, and matches without regard to case", () => {
    const s = sources({ waiting: [item("w", "Pay the supplier")], chats: [item("c", "Shop hours")] });
    const found = searchOf(s, "SUPPLIER");
    expect(found.map((g) => g.group)).toEqual(["waiting"]);
    expect(found[0]?.hits.map((h) => h.id)).toEqual(["w"]);
  });

  it("matches Thai text, where there are no spaces between words", () => {
    const s = sources({ chats: [item("c", "สรุปยอดขาย", { text: "ขออภัยที่พัสดุล่าช้า ลูกค้ารออยู่" })] });
    const found = searchOf(s, "พัสดุ");
    expect(found[0]?.hits[0]?.snippet).toContain("พัสดุล่าช้า");
  });

  it("shows a few words around the match, cut with an ellipsis, and never the whole text", () => {
    const text = `${"a".repeat(100)} needle ${"b".repeat(200)}`;
    const hit = searchOf(sources({ chats: [item("c", "Notes", { text })] }), "needle")[0]?.hits[0];
    expect(hit?.snippet?.startsWith("…")).toBe(true);
    expect(hit?.snippet?.endsWith("…")).toBe(true);
    expect(hit?.snippet?.length).toBeLessThanOrEqual("needle".length + SNIPPET_BEFORE + SNIPPET_AFTER + 2);
  });

  it("masks a key in a snippet, and a key cannot be found by typing it", () => {
    const secret = "sk-live-0123456789abcdefghijklmnopqrstuv";
    const s = sources({ chats: [item("c", "Setup", { text: `my key is token=${secret} for the shop` })] });
    const found = searchOf(s, "for the shop");
    expect(found[0]?.hits[0]?.snippet).toContain("••••");
    expect(found[0]?.hits[0]?.snippet).not.toContain(secret);
    expect(searchOf(s, "0123456789abcdef")).toEqual([]);
  });

  it("masks a title that holds a key, and falls back to the meta where only the title matched", () => {
    const hit = searchOf(sources({ projects: [item("p", "Deploy", { meta: "On Noi's Mac" })] }), "deploy")[0]?.hits[0];
    expect(hit?.snippet).toBe("On Noi's Mac");
    const masked = searchOf(sources({ chats: [item("c", "key=ghp_abcdefghijklmnopqrstuvwxyz0123456789")] }), "key");
    expect(masked[0]?.hits[0]?.title).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("keeps no trace of the query: it reads nothing from storage and writes nothing to it", () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    searchOf(sources({ chats: [item("c", "Invoices")] }), "invoices");
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});

describe("the look", () => {
  it("says whether the screen is dark, following the system under System", () => {
    expect(isDark("dark")).toBe(true);
    expect(isDark("light")).toBe(false);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("dark") }));
    expect(isDark("system")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("names the text size nearest a scale", () => {
    expect(textSizeOf(1)).toBe("normal");
    expect(textSizeOf(1.5)).toBe("larger");
    expect(textSizeOf(0.5)).toBe("small");
  });
});
