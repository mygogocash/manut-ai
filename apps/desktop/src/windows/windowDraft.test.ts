// Item 221d: the words a lane's window keeps on this computer while main cannot take them. Keyed by scope and lane, bounded in the box's
// own unit and in how many lanes it keeps, and never in the way when storage refuses.
import { describe, expect, it, vi } from "vitest";
import { MAX_DRAFT } from "../app/drafts";
import { createWindowDraft, WINDOW_DRAFT_CHARS, WINDOW_DRAFT_KEY, WINDOW_DRAFTS, type DraftStorage } from "./windowDraft";

const memory = () => {
  const m = new Map<string, string>();
  const storage: DraftStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
  return { m, storage };
};

describe("a lane window's kept words", () => {
  it("keeps emptied words as a copy, so a reload does not bring main's older draft back, and drops it only on clear", () => {
    const { storage } = memory();
    const d = createWindowDraft(1, "s1", storage);
    d.write("main's older words");
    expect(d.write("")).toBe(true);
    expect(d.read()).toBe("");
    expect(createWindowDraft(1, "s1", storage).read()).toBe("");
    d.clear();
    expect(d.read()).toBe(null);
  });

  it("keeps its copies in session storage by default, so none outlives the app and meets another lane's reused key", () => {
    const sessionBacking = new Map<string, string>();
    const localBacking = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => sessionBacking.get(k) ?? null, setItem: (k: string, v: string) => void sessionBacking.set(k, v) });
    vi.stubGlobal("localStorage", { getItem: (k: string) => localBacking.get(k) ?? null, setItem: (k: string, v: string) => void localBacking.set(k, v) });
    try {
      expect(createWindowDraft(1, "s1").write("words")).toBe(true);
      expect(sessionBacking.has(WINDOW_DRAFT_KEY)).toBe(true);
      expect(localBacking.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps one copy for each scope and lane, and drops it on clear", () => {
    const { storage } = memory();
    const a = createWindowDraft(1, "s1", storage);
    const otherLane = createWindowDraft(1, "s2", storage);
    const otherScope = createWindowDraft(2, "s1", storage);
    expect(a.write("first lane")).toBe(true);
    expect(otherLane.read()).toBe(null);
    expect(otherScope.read()).toBe(null);
    otherLane.write("second lane");
    expect(a.read()).toBe("first lane");
    a.clear();
    expect(a.read()).toBe(null);
    expect(otherLane.read()).toBe("second lane");
  });

  it(`holds at most ${WINDOW_DRAFT_CHARS} UTF-16 units, the box's own limit`, () => {
    expect(WINDOW_DRAFT_CHARS).toBe(MAX_DRAFT);
    const { storage } = memory();
    const d = createWindowDraft(1, "s1", storage);
    d.write("a".repeat(WINDOW_DRAFT_CHARS));
    expect(d.read()).toHaveLength(WINDOW_DRAFT_CHARS);
    d.write("b".repeat(WINDOW_DRAFT_CHARS + 1));
    expect(d.read()).toBe("b".repeat(WINDOW_DRAFT_CHARS));
  });

  it(`keeps at most ${WINDOW_DRAFTS} lanes' words, dropping the oldest`, () => {
    const { m, storage } = memory();
    let at = 0;
    const of = (n: number) => createWindowDraft(1, `s${n}`, storage, () => ++at);
    for (let n = 0; n <= WINDOW_DRAFTS; n++) of(n).write(`words ${n}`);
    expect(Object.keys(JSON.parse(m.get(WINDOW_DRAFT_KEY)!) as object)).toHaveLength(WINDOW_DRAFTS);
    expect(of(0).read()).toBe(null);
    expect(of(1).read()).toBe("words 1");
    expect(of(WINDOW_DRAFTS).read()).toBe(`words ${WINDOW_DRAFTS}`);
  });

  it("says when storage refused the words, and reads unreadable storage as none", () => {
    const refusing: DraftStorage = {
      getItem: () => "{not json",
      setItem: () => {
        throw new Error("quota");
      },
    };
    const d = createWindowDraft(1, "s1", refusing);
    expect(d.read()).toBe(null);
    expect(d.write("words")).toBe(false);
    expect(createWindowDraft(1, "s1", null).write("words")).toBe(false);
    const { m, storage } = memory();
    m.set(WINDOW_DRAFT_KEY, JSON.stringify({ "1/s1": { text: 5, at: 1 }, "1/s2": "words" }));
    expect(createWindowDraft(1, "s1", storage).read()).toBe(null);
    expect(createWindowDraft(1, "s2", storage).read()).toBe(null);
  });
});
