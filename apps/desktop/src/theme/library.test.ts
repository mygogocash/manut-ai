// The person's own themes, kept on this Mac (item 99b): saved and read back, changed in place, removed, at most 40, each
// checked as it is read so one changed by hand that breaks the text rule or holds anything but colours is left out; and
// the stylesheet that puts the picked one on the page, with the terminal told which colours it brings.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allThemes, freeName, MAX_THEMES, newThemeId, parseThemes, putTheme, reloadThemes, removeTheme, themeBehind, themeById, THEMES_KEY } from "./library";
import { applyTheme, THEME_STYLE_ID } from "./apply";
import { appTermColors, setAppTermColors } from "../sessions/term/appColors";
import { copyOf, type UserTheme } from "./themes";

let disk: Map<string, string>;
beforeEach(() => {
  disk = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) });
  reloadThemes();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAppTermColors(null);
});

const night: UserTheme = { id: "mine-night001", name: "Night", from: "vscode", dark: { "--main": "#101820", "--aui-ink": "#e8edf2" }, term: { background: "#000000", red: "#ff5555" } };

describe("the themes kept on this Mac", () => {
  it("starts with none, and keeps nothing on disk while there are none", () => {
    expect(allThemes()).toEqual([]);
    expect(disk.has(THEMES_KEY)).toBe(false);
  });

  it("saves a theme and reads it back after a restart", () => {
    expect(putTheme(night)).toEqual({ ok: true, kept: true });
    expect(JSON.parse(disk.get(THEMES_KEY)!)).toEqual({ v: 1, themes: [night] });
    reloadThemes();
    expect(themeById(night.id)).toEqual(night);
  });

  // The themes in memory are the library's one authority and the storage holds a copy it can lose (CodeRabbit on #478): a theme is in
  // use for the run whatever the storage does, and `kept` is how a caller that says "Saved" hears that the copy was not written.
  describe("when the copy on this Mac cannot be written", () => {
    /** A storage that takes reads and refuses writes while `shut` holds, as a full one does (the browser throws on the write). */
    function refusing(shut = true) {
      const state = { shut };
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => disk.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (state.shut) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
          disk.set(k, v);
        },
        removeItem: (k: string) => void disk.delete(k),
      });
      return state;
    }

    it("keeps the theme for the run, ok, and says its copy was not kept, so the next start has not got it", () => {
      refusing();
      expect(putTheme(night)).toEqual({ ok: true, kept: false });
      expect(themeById(night.id)).toEqual(night);
      expect(disk.has(THEMES_KEY)).toBe(false);
      reloadThemes();
      expect(allThemes()).toEqual([]);
    });

    it("says the same for a rename of a theme that was kept: the name is in use, and the copy still has the old one", () => {
      const storage = refusing(false);
      expect(putTheme(night)).toEqual({ ok: true, kept: true });
      storage.shut = true;
      expect(putTheme({ ...night, name: "Night 2" })).toEqual({ ok: true, kept: false });
      expect(themeById(night.id)?.name).toBe("Night 2");
      expect(JSON.parse(disk.get(THEMES_KEY)!).themes[0].name).toBe("Night");
    });

    it("catches the copy up at the next write that goes through, which writes every theme the run holds", () => {
      const storage = refusing();
      expect(putTheme(night)).toEqual({ ok: true, kept: false });
      storage.shut = false;
      expect(putTheme(copyOf(null, "mine-second01", "Second"))).toEqual({ ok: true, kept: true });
      reloadThemes();
      expect(allThemes().map((t) => t.id)).toEqual([night.id, "mine-second01"]);
    });

    it("says it was not kept when there is no storage at all, and still keeps the theme for the run", () => {
      vi.stubGlobal("localStorage", undefined);
      expect(putTheme(night)).toEqual({ ok: true, kept: false });
      expect(themeById(night.id)).toEqual(night);
    });

    it("has no `kept` to say for a theme it refused: nothing was changed, and nothing was written", () => {
      refusing();
      expect(putTheme({ ...night, dark: { "--main": "#101820", "--aui-ink": "#18202a" } })).toEqual({ ok: false, why: "invalid" });
      expect(allThemes()).toEqual([]);
      expect(themeBehind(night.id)).toBe(false);
    });

    // Which theme's copy is behind is the library's to say, not a field's: the Settings window can be closed and opened again, which draws
    // every field anew, and the name that was not kept is still a try that is waiting (CodeRabbit on #478).
    describe("which theme's copy is behind", () => {
      const second = copyOf(null, "mine-second01", "Second");

      it("is the theme whose last write was refused, and no other, and none while every write has gone through", () => {
        const storage = refusing(false);
        putTheme(night);
        putTheme(second);
        expect(themeBehind(night.id)).toBe(false);
        expect(themeBehind(second.id)).toBe(false);
        storage.shut = true;
        putTheme({ ...night, name: "Night 2" });
        expect(themeBehind(night.id)).toBe(true);
        expect(themeBehind(second.id)).toBe(false);
        expect(themeBehind("mine-nothing01")).toBe(false);
      });

      it("is behind as well when there is no storage at all", () => {
        vi.stubGlobal("localStorage", undefined);
        putTheme(night);
        expect(themeBehind(night.id)).toBe(true);
      });

      it("is every theme the run changed since a write went through, and a write that goes through, for any theme, catches them all up", () => {
        const storage = refusing();
        putTheme(night);
        putTheme(second);
        expect(themeBehind(night.id) && themeBehind(second.id)).toBe(true);
        storage.shut = false;
        putTheme(copyOf(null, "mine-third001", "Third"));
        // it wrote the whole list, so the copy has all three
        for (const id of [night.id, second.id, "mine-third001"]) expect(themeBehind(id), id).toBe(false);
        reloadThemes();
        expect(allThemes()).toHaveLength(3);
      });

      it("stays behind for a theme when a later write for another is refused too: a refusal does not catch anything up", () => {
        refusing();
        putTheme(night);
        putTheme(second);
        putTheme({ ...second, name: "Second 2" });
        expect(themeBehind(night.id)).toBe(true);
        expect(themeBehind(second.id)).toBe(true);
      });

      it("is forgotten for a theme that was removed, the others staying behind, and for all of them when the copy is read again", () => {
        refusing();
        putTheme(night);
        putTheme(second);
        removeTheme(night.id);
        expect(themeBehind(night.id)).toBe(false);
        expect(themeBehind(second.id)).toBe(true);
        reloadThemes();
        expect(themeBehind(second.id)).toBe(false);
      });

      it("is left as it was by a theme the library refused, which changed nothing and tried no write", () => {
        const storage = refusing(false);
        putTheme(night);
        storage.shut = true;
        const broken = { ...night, dark: { "--main": "#101820", "--aui-ink": "#18202a" } };
        expect(putTheme(broken)).toEqual({ ok: false, why: "invalid" });
        expect(themeBehind(night.id)).toBe(false);
        putTheme({ ...night, name: "Night 2" });
        expect(putTheme(broken)).toEqual({ ok: false, why: "invalid" });
        expect(themeBehind(night.id)).toBe(true);
      });
    });
  });

  it("changes a theme in place by its id, and removes it", () => {
    putTheme(night);
    putTheme(copyOf(null, "mine-second01", "Second"));
    putTheme({ ...night, name: "Night 2" });
    expect(allThemes().map((t) => t.name)).toEqual(["Night 2", "Second"]);
    removeTheme(night.id);
    expect(allThemes().map((t) => t.id)).toEqual(["mine-second01"]);
    removeTheme("mine-second01");
    expect(disk.has(THEMES_KEY)).toBe(false);
  });

  it("refuses a theme that would not be read back, and a new one past the most it keeps", () => {
    expect(putTheme({ ...night, dark: { "--main": "#101820", "--aui-ink": "#18202a" } })).toEqual({ ok: false, why: "invalid" });
    for (let i = 0; i < MAX_THEMES; i++) expect(putTheme({ ...night, id: `mine-t${String(i).padStart(4, "0")}` }).ok).toBe(true);
    expect(putTheme({ ...night, id: "mine-onemore1" })).toEqual({ ok: false, why: "many" });
    // changing one already kept is still fine
    expect(putTheme({ ...night, id: "mine-t0003", name: "Changed" })).toEqual({ ok: true, kept: true });
  });

  it("reads tolerantly: junk, a wrong shape, a theme changed by hand to break the rule, twice the same id", () => {
    for (const raw of [null, "", "{not json", "[]", '{"themes": 3}', '"x"']) expect(parseThemes(raw), String(raw)).toEqual([]);
    const broken = { ...night, id: "mine-broken01", dark: { "--main": "#101820", "--aui-ink": "#141c24" } };
    expect(parseThemes(JSON.stringify({ v: 1, themes: [night, broken, { ...night, name: "Again" }, 7] }))).toEqual([night]);
  });

  it("gives a new theme an id of the right shape that is not taken, and a name not taken", () => {
    putTheme(night);
    const seq = [0.1, 0.1, 0.5];
    const first = newThemeId(() => 0.1);
    putTheme({ ...night, id: first });
    expect(newThemeId(() => seq.shift()!)).not.toBe(first);
    expect(first).toMatch(/^mine-[a-z0-9]{8}$/);
    expect(freeName("Night")).toBe("Night 2");
    expect(freeName("Other")).toBe("Other");
  });
});

/** A page with a <head> and an <html> enough for applyTheme. */
function fakeDoc() {
  const head: { children: unknown[]; append(el: unknown): void; lastElementChild: unknown } = {
    children: [],
    append(el) {
      this.children = this.children.filter((c) => c !== el).concat(el);
      (el as { parentNode: unknown }).parentNode = head;
    },
    get lastElementChild() {
      return this.children[this.children.length - 1] ?? null;
    },
  };
  const els = new Map<string, { id: string; textContent: string; parentNode: unknown; remove(): void }>();
  const doc = {
    head,
    documentElement: { dataset: {} as Record<string, string> },
    getElementById: (id: string) => [...els.values()].find((e) => e.id === id && head.children.includes(e)) ?? null,
    createElement: () => {
      const el = {
        id: "",
        textContent: "",
        parentNode: null as unknown,
        remove() {
          head.children = head.children.filter((c) => c !== el);
        },
      };
      els.set(String(els.size), el);
      return el;
    },
  };
  return doc;
}

describe("the picked theme on the page", () => {
  it("puts one stylesheet last in <head>, names the look on <html>, and tells the terminal its colours", () => {
    const doc = fakeDoc();
    applyTheme(night, doc as unknown as Document);
    const el = doc.getElementById(THEME_STYLE_ID)!;
    expect(el.textContent).toContain(':root[data-theme="dark"]');
    expect(el.textContent).toContain("--main: #101820;");
    expect(doc.head.lastElementChild).toBe(el);
    expect(doc.documentElement.dataset.palette).toBe(night.id);
    expect(appTermColors()).toEqual({ name: "Night", kinds: ["dark"], colors: night.term });
  });

  it("takes it all away again for the brand's look", () => {
    const doc = fakeDoc();
    applyTheme(night, doc as unknown as Document);
    applyTheme(null, doc as unknown as Document);
    expect(doc.getElementById(THEME_STYLE_ID)).toBeNull();
    expect(doc.documentElement.dataset.palette).toBe("manut");
    expect(appTermColors()).toBeNull();
  });
});
