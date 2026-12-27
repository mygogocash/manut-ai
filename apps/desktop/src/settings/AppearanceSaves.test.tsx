// @vitest-environment jsdom
// Settings > Appearance as a page of the window (item 326), drawn and used in a browser document: every choice saves at once and says
// "Saved" by its own row; the theme chosen is said to a screen reader ("Dark theme", the flow's Appearance); a name the library
// refuses is "Couldn't save" with the reason, the old name back in the field (before, the field went on showing a name that was not
// kept); and a name the library took but whose copy this computer would not write is "Couldn't save" in the words of every setting it
// would not keep, and never "Saved" (CodeRabbit on #478). The page's words in the four languages and its look are Appearance.test.tsx's.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { reloadThemes, themeById } from "../theme/library";
import type { UserTheme } from "../theme/themes";
import type { Store } from "../state/store";
import { SettingsWindow } from "./window/SettingsWindow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The library keeps its own rules (library.test.ts): here it is made to refuse, which a name that was read back through the same checks
// seldom does, so the page's answer to a refusal can be seen.
const library = vi.hoisted(() => ({ refuse: false }));
vi.mock("../theme/library", async (importOriginal) => {
  const real = await importOriginal<typeof import("../theme/library")>();
  return { ...real, putTheme: (th: UserTheme) => (library.refuse ? { ok: false as const, why: "invalid" as const } : real.putTheme(th)) };
});

const harbor: UserTheme = { id: "mine-harbor01", name: "Harbor Night", from: "vscode", dark: { "--main": "#1b2330", "--aui-ink": "#d8dee9", "--side": "#161d28" } };

/** Whether this computer's storage takes a write: a full one, or one the browser refuses, throws on `setItem` and reads as it did. */
const storage = { shut: false };

function disk(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (storage.shut) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
  });
}

let store: Store;
let Appearance: () => React.ReactElement;
beforeAll(async () => {
  Appearance = (await import("./Appearance")).Appearance;
  store = (await import("../state/store")).getStore();
}, 30_000);

describe("Settings > Appearance, used", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = <E extends HTMLElement>(testId: string) => host.querySelector<E>(`[data-testid="${testId}"]`)!;
  /** The "Saved" mark of the row a control is in. */
  const markOf = (testId: string) => q(testId).closest(".st-row")!.querySelector<HTMLElement>('[data-testid="row-save"]')!;
  const whyOf = (testId: string) => q(testId).closest(".st-row")!.querySelector<HTMLElement>('[data-testid="row-why"]');
  const radios = (testId: string) => [...q(testId).querySelectorAll<HTMLElement>('[role="radio"]')];
  const choose = (testId: string, label: string) =>
    act(async () => {
      radios(testId)
        .find((r) => r.textContent === label)!
        .click();
    });
  /** Type into a field the way a person does: React reads the value the browser holds, so it is set through the browser's own setter. */
  const type = (el: HTMLInputElement, value: string) =>
    act(() => {
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const leave = (el: HTMLInputElement) =>
    act(() => {
      el.blur();
    });
  const key = (el: HTMLInputElement, name: string) => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    act(() => {
      el.dispatchEvent(event);
    });
    return event;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setLang("en");
    storage.shut = false;
    disk({ "manut.themes": JSON.stringify({ v: 1, themes: [harbor] }) });
    reloadThemes();
    library.refuse = false;
    act(() => {
      store.actions.setLook({ palette: "manut", width: "medium", text: "medium", bubbles: "soft", font: "manut" });
      store.actions.setTheme("dark");
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Appearance />));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    reloadThemes();
  });

  it("offers System, Light and Dark in the order the drawing has them", () => {
    expect(radios("theme-seg").map((r) => r.textContent)).toEqual(["System", "Light", "Dark"]);
  });

  it("says the theme chosen to a screen reader in a live region that was there, empty, before, and Saved by its row", async () => {
    expect(q("theme-said").getAttribute("role")).toBe("status");
    expect(q("theme-said").textContent).toBe("");
    await choose("theme-seg", "Light");
    expect(store.getState().ui.theme).toBe("light");
    expect(q("theme-said").textContent).toBe("Light theme");
    expect(markOf("theme-seg").textContent).toBe("Saved");
    await choose("theme-seg", "System");
    expect(q("theme-said").textContent).toBe("System theme");
    await choose("theme-seg", "Dark");
    expect(q("theme-said").textContent).toBe("Dark theme");
  });

  it("saves a text size at once (including Largest at 125%) and says Saved by that row and no other", async () => {
    expect(radios("text-seg").map((r) => r.textContent)).toEqual(["Small", "Medium", "Large", "Largest"]);
    await choose("text-seg", "Largest");
    expect(store.getState().ui.look.text).toBe("largest");
    expect(JSON.parse(localStorage.getItem("manut.look")!)).toMatchObject({ text: "largest", v: 2 });
    expect(markOf("text-seg").textContent).toBe("Saved");
    expect(markOf("bubbles-seg").textContent).toBe("");
    expect(markOf("width-seg").textContent).toBe("");
    // and goes quiet on its own after 2 seconds
    act(() => void vi.advanceTimersByTime(2000));
    expect(markOf("text-seg").textContent).toBe("");
  });

  it("moves through all four text sizes with arrow, Home and End keys, and rolls back Largest honestly when storage refuses", async () => {
    const sizeRadios = radios("text-seg");
    const press = (el: HTMLElement, keyName: string) =>
      act(async () => {
        el.focus();
        el.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }));
      });
    // Medium -> ArrowRight -> Large -> ArrowRight -> Largest
    await press(sizeRadios[1], "ArrowRight");
    expect(store.getState().ui.look.text).toBe("large");
    expect(document.activeElement).toBe(sizeRadios[2]);
    await press(sizeRadios[2], "ArrowRight");
    expect(store.getState().ui.look.text).toBe("largest");
    expect(document.activeElement).toBe(sizeRadios[3]);
    expect(markOf("text-seg").textContent).toBe("Saved");
    // Home -> Small, End -> Largest
    await press(sizeRadios[3], "Home");
    expect(store.getState().ui.look.text).toBe("small");
    expect(document.activeElement).toBe(sizeRadios[0]);
    const before = localStorage.getItem("manut.look");
    storage.shut = true;
    await press(sizeRadios[0], "End");
    expect(document.activeElement).toBe(sizeRadios[3]);
    expect(store.getState().ui.look.text).toBe("small");
    expect(sizeRadios[0].getAttribute("aria-checked")).toBe("true");
    expect(sizeRadios[3].getAttribute("aria-checked")).toBe("false");
    expect(markOf("text-seg").textContent).toBe("");
    expect(whyOf("text-seg")?.textContent).toBe("Couldn’t save. This computer would not keep it. Try again.");
    expect(localStorage.getItem("manut.look")).toBe(before);
  });

  it("offers Manut first in Font, saves System/Geist/Source Serif/Manut at once and says Saved", async () => {
    expect(radios("font-seg").map((r) => r.textContent)).toEqual(["Manut", "System", "Geist", "Source Serif"]);
    await choose("font-seg", "System");
    expect(store.getState().ui.look.font).toBe("system");
    expect(JSON.parse(localStorage.getItem("manut.look")!)).toMatchObject({ font: "system", v: 2 });
    expect(markOf("font-seg").textContent).toBe("Saved");
    await choose("font-seg", "Manut");
    expect(store.getState().ui.look.font).toBe("manut");
    expect(JSON.parse(localStorage.getItem("manut.look")!)).toMatchObject({ font: "manut", v: 2 });
  });

  it("saves the bubble style, the chat width and the colours the same way", async () => {
    await choose("bubbles-seg", "Solid");
    expect(store.getState().ui.look.bubbles).toBe("solid");
    expect(markOf("bubbles-seg").textContent).toBe("Saved");
    await choose("width-seg", "Wide");
    expect(store.getState().ui.look.width).toBe("wide");
    expect(markOf("width-seg").textContent).toBe("Saved");
    const pick = q<HTMLSelectElement>("theme-pick");
    await act(async () => {
      pick.value = harbor.id;
      pick.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(store.getState().ui.look.palette).toBe(harbor.id);
    expect(markOf("theme-pick").textContent).toBe("Saved");
  });

  describe("Faces move (item 322), a row that saves like the others", () => {
    const faces = () => q<HTMLButtonElement>("faces-move");

    it("saves at once from the switch and says Saved by its row and no other", async () => {
      act(() => void store.actions.setLook({ faces: "move" }));
      expect(faces().getAttribute("aria-checked")).toBe("true");
      await act(async () => faces().click());
      expect(store.getState().ui.look.faces).toBe("still");
      expect(faces().getAttribute("aria-checked")).toBe("false");
      expect(markOf("faces-move").textContent).toBe("Saved");
      expect(markOf("width-seg").textContent).toBe("");
      await act(async () => faces().click());
      expect(store.getState().ui.look.faces).toBe("move");
    });

    it("is off and out of reach while the system asks for less motion, says why, and says nothing when pressed; the saved choice stays", async () => {
      act(() => void store.actions.setLook({ faces: "move" }));
      const original = window.matchMedia;
      const asked = (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)", media: query, addEventListener() {}, removeEventListener() {} });
      Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: asked });
      try {
        // the system's setting is read as the page opens, so the page is opened again under it
        act(() => root.unmount());
        root = createRoot(host);
        act(() => root.render(<Appearance />));
        expect(faces().getAttribute("aria-checked")).toBe("false");
        expect(faces().disabled).toBe(true);
        expect(q("faces-hint").textContent).toBe("Off while your computer is set to reduce motion");
        await act(async () => faces().click());
        expect(store.getState().ui.look.faces).toBe("move");
        expect(markOf("faces-move").textContent).toBe("");
      } finally {
        Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: original });
      }
    });
  });

  // The look and the theme are held in memory by the store and written to this computer as a copy it can lose (state/createStore.ts), so a
  // write the storage refused left the new choice in force and the row saying "Saved", while the next start had the old one (CodeRabbit on
  // #478). The writer now says whether it was written, and a row whose choice was not says so in the words of every setting this computer
  // would not keep, with the control back on what the next start will have, so that choosing it again is the try the words ask for.
  describe("when this computer would not keep a choice of the look", () => {
    const NOT_KEPT = "Couldn’t save. This computer would not keep it. Try again.";
    const chosen = (testId: string) => radios(testId).find((r) => r.getAttribute("aria-checked") === "true")?.textContent;
    const rows = [
      { name: "the theme", id: "theme-seg", pick: "Light", was: "Dark", key: "manut.theme", read: () => store.getState().ui.theme, before: "dark", after: "light" },
      { name: "the bubble style", id: "bubbles-seg", pick: "Solid", was: "Soft", key: "manut.look", read: () => store.getState().ui.look.bubbles, before: "soft", after: "solid" },
      { name: "the text size (Largest)", id: "text-seg", pick: "Largest", was: "Medium", key: "manut.look", read: () => store.getState().ui.look.text, before: "medium", after: "largest" },
      { name: "the chat width", id: "width-seg", pick: "Wide", was: "Medium", key: "manut.look", read: () => store.getState().ui.look.width, before: "medium", after: "wide" },
      { name: "the font", id: "font-seg", pick: "System", was: "Manut", key: "manut.look", read: () => store.getState().ui.look.font, before: "manut", after: "system" },
    ];

    it.each(rows)("$name: not Saved, the control back on the old choice, the stored copy as it was, and the try that goes through says Saved", async ({ id, pick, was, key, read, before, after }) => {
      const stored = localStorage.getItem(key);
      expect(stored).not.toBeNull();
      expect(chosen(id)).toBe(was);
      storage.shut = true;
      await choose(id, pick);
      expect(markOf(id).textContent).toBe("");
      expect(whyOf(id)?.textContent).toBe(NOT_KEPT);
      // the app is back on the choice that the next start will have, and the control shows it, so choosing the new one is a try that can be made
      expect(read()).toBe(before);
      expect(chosen(id)).toBe(was);
      expect(localStorage.getItem(key)).toBe(stored);
      // the computer takes the write now
      storage.shut = false;
      await choose(id, pick);
      expect(whyOf(id)).toBeNull();
      expect(markOf(id).textContent).toBe("Saved");
      expect(read()).toBe(after);
      expect(chosen(id)).toBe(pick);
      expect(localStorage.getItem(key)).not.toBe(stored);
    });

    it("does not tell a screen reader a theme that was not kept, and does for the try that was", async () => {
      storage.shut = true;
      await choose("theme-seg", "Light");
      expect(q("theme-said").textContent).toBe("");
      storage.shut = false;
      await choose("theme-seg", "Light");
      expect(q("theme-said").textContent).toBe("Light theme");
    });

    it("puts the faces switch back and says it was not kept, then says Saved for the try that goes through", async () => {
      const faces = () => q<HTMLButtonElement>("faces-move");
      act(() => void store.actions.setLook({ faces: "move" }));
      const stored = localStorage.getItem("manut.look");
      storage.shut = true;
      await act(async () => faces().click());
      expect(markOf("faces-move").textContent).toBe("");
      expect(whyOf("faces-move")?.textContent).toBe(NOT_KEPT);
      expect(store.getState().ui.look.faces).toBe("move");
      expect(faces().getAttribute("aria-checked")).toBe("true");
      expect(localStorage.getItem("manut.look")).toBe(stored);
      storage.shut = false;
      await act(async () => faces().click());
      expect(whyOf("faces-move")).toBeNull();
      expect(markOf("faces-move").textContent).toBe("Saved");
      expect(store.getState().ui.look.faces).toBe("still");
      expect(faces().getAttribute("aria-checked")).toBe("false");
    });

    describe("the colours", () => {
      const pickColours = (id: string) =>
        act(async () => {
          const pick = q<HTMLSelectElement>("theme-pick");
          pick.value = id;
          pick.dispatchEvent(new Event("change", { bubbles: true }));
        });

      it("go back to the ones in force, the theme that followed them included, and say Saved for the try that goes through", async () => {
        // a theme that has only a dark kind draws in Dark, so choosing it from Light changes the theme as well as the colours
        act(() => void store.actions.setTheme("light"));
        const look = localStorage.getItem("manut.look");
        const theme = localStorage.getItem("manut.theme");
        storage.shut = true;
        await pickColours(harbor.id);
        expect(markOf("theme-pick").textContent).toBe("");
        expect(whyOf("theme-pick")?.textContent).toBe(NOT_KEPT);
        expect(store.getState().ui.look.palette).toBe("manut");
        expect(store.getState().ui.theme).toBe("light");
        expect(q<HTMLSelectElement>("theme-pick").value).toBe("manut");
        expect(localStorage.getItem("manut.look")).toBe(look);
        expect(localStorage.getItem("manut.theme")).toBe(theme);
        storage.shut = false;
        await pickColours(harbor.id);
        expect(whyOf("theme-pick")).toBeNull();
        expect(markOf("theme-pick").textContent).toBe("Saved");
        expect(store.getState().ui.look.palette).toBe(harbor.id);
        expect(store.getState().ui.theme).toBe("dark");
        expect(localStorage.getItem("manut.theme")).toBe("dark");
      });

      it("are drawn for the run by Make a theme all the same: it says Made and no Saved, and ignores a copy that was not written", async () => {
        storage.shut = true;
        await act(async () => q("theme-make").click());
        expect(q("theme-note").getAttribute("role")).toBe("status");
        expect(store.getState().ui.look.palette).not.toBe("manut");
        expect(whyOf("theme-pick")).toBeNull();
      });
    });
  });

  describe("the name of a theme of the person's own", () => {
    beforeEach(() => {
      act(() => void store.actions.setLook({ palette: harbor.id }));
    });
    const field = () => q<HTMLInputElement>("theme-name");

    it("is kept when the field is left, and its row says Saved", () => {
      type(field(), "Harbor Day");
      leave(field());
      expect(themeById(harbor.id)?.name).toBe("Harbor Day");
      expect(markOf("theme-name").textContent).toBe("Saved");
    });

    it("is kept on Enter, and the field keeps the keyboard, so leaving it after that is nothing more", () => {
      type(field(), "Quiet Harbor");
      const enter = key(field(), "Enter");
      expect(enter.defaultPrevented).toBe(false);
      expect(themeById(harbor.id)?.name).toBe("Quiet Harbor");
      expect(markOf("theme-name").textContent).toBe("Saved");
      // a field that left itself on Enter would give the keyboard to the page's body, which is outside the Settings window (next test)
      expect(document.activeElement).toBe(field());
      leave(field());
      expect(markOf("theme-name").textContent).toBe("Saved");
      expect(whyOf("theme-name")).toBeNull();
      expect(themeById(harbor.id)?.name).toBe("Quiet Harbor");
    });

    // The Settings window hears Tab and Esc only for keys that come from inside it (window/SettingsWindow.tsx), and a keyboard that is
    // nowhere is on the page's body, outside it. So where the keyboard is after an Enter decides whether Esc still closes the window and
    // Tab still stays in it (CodeRabbit on #478). Here the page is drawn in the real window, and a key goes where a browser sends it.
    describe("inside the Settings window", () => {
      const onClose = vi.fn();
      beforeEach(() => {
        onClose.mockClear();
        act(() =>
          root.render(
            <SettingsWindow onClose={onClose}>
              <Appearance />
            </SettingsWindow>,
          ),
        );
      });
      /** A key goes to the element that holds the keyboard, and to the page's body when nothing does. */
      const press = (name: string) => {
        const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
        act(() => {
          (document.activeElement ?? document.body).dispatchEvent(event);
        });
        return event;
      };
      const inWindow = () => q("settings-window").contains(document.activeElement);

      it("keeps the keyboard in the window after an Enter that saved the name, so the window still closes on Esc", () => {
        type(field(), "Quiet Harbor");
        press("Enter");
        expect(themeById(harbor.id)?.name).toBe("Quiet Harbor");
        expect(inWindow()).toBe(true);
        // the name is as saved, so this Esc has nothing to undo and is the window's
        expect(press("Escape").defaultPrevented).toBe(true);
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it("keeps the keyboard in the window after an Enter that changed nothing, or that cleared the name", () => {
        // the window took the keyboard as it opened; a press on the field is what gives it to the field
        act(() => field().focus());
        press("Enter");
        expect(document.activeElement).toBe(field());
        type(field(), "   ");
        press("Enter");
        expect(field().value).toBe("Harbor Night");
        expect(inWindow()).toBe(true);
        expect(press("Escape").defaultPrevented).toBe(true);
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it("keeps the keyboard in the window after an Enter that the library refused or that the computer would not keep", () => {
        library.refuse = true;
        type(field(), "Harbor Day");
        press("Enter");
        expect(whyOf("theme-name")).not.toBeNull();
        expect(inWindow()).toBe(true);
        library.refuse = false;
        storage.shut = true;
        type(field(), "Harbor Day");
        press("Enter");
        expect(whyOf("theme-name")?.textContent).toBe("Couldn’t save. This computer would not keep it. Try again.");
        expect(inWindow()).toBe(true);
        expect(press("Escape").defaultPrevented).toBe(true);
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it("still lets the field have the first Esc when its draft was changed, and the window the one after it", () => {
        type(field(), "Something else");
        expect(press("Escape").defaultPrevented).toBe(true);
        expect(field().value).toBe("Harbor Night");
        expect(onClose).not.toHaveBeenCalled();
        press("Escape");
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it("is put back on Esc when it was changed, and the Esc goes no further, so the window stays", () => {
      type(field(), "Something else");
      const esc = key(field(), "Escape");
      expect(esc.defaultPrevented).toBe(true);
      expect(field().value).toBe("Harbor Night");
      leave(field());
      expect(themeById(harbor.id)?.name).toBe("Harbor Night");
    });

    it("lets an Esc that has nothing to undo go on to the window, which closes", () => {
      expect(key(field(), "Escape").defaultPrevented).toBe(false);
    });

    // A key that steers an input method (Japanese, Korean, Chinese) is the method's, not the field's: the browser marks it `isComposing`,
    // and Safari, the Mac's web view, sends the Enter that commits a word as keyCode 229 once the composition has ended (lib/ime.ts).
    const imeKey = (el: HTMLInputElement, name: string, how: "marked" | "committing") => {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, isComposing: how === "marked" });
      if (how === "committing") Object.defineProperty(event, "keyCode", { value: 229 });
      act(() => {
        el.dispatchEvent(event);
      });
      return event;
    };

    it("keeps a draft the Esc of an input method cancelled, and puts the old name back only for the Esc after it", () => {
      type(field(), "ハーバー");
      const cancelled = imeKey(field(), "Escape", "marked");
      expect(cancelled.defaultPrevented).toBe(false);
      expect(field().value).toBe("ハーバー");
      const esc = key(field(), "Escape");
      expect(esc.defaultPrevented).toBe(true);
      expect(field().value).toBe("Harbor Night");
    });

    it("does not keep the name for an Enter that only commits a word, marked as composing or sent as keyCode 229, but does for the Enter after it", () => {
      type(field(), "ハーバー");
      for (const how of ["marked", "committing"] as const) {
        imeKey(field(), "Enter", how);
        expect(document.activeElement, how).toBe(field());
        expect(themeById(harbor.id)?.name, how).toBe("Harbor Night");
        expect(markOf("theme-name").textContent, how).toBe("");
      }
      key(field(), "Enter");
      expect(themeById(harbor.id)?.name).toBe("ハーバー");
      expect(markOf("theme-name").textContent).toBe("Saved");
    });

    it("saves nothing, and says nothing, for a name left as it was or cleared (the old name comes back)", () => {
      leave(field());
      type(field(), "   ");
      leave(field());
      expect(field().value).toBe("Harbor Night");
      expect(themeById(harbor.id)?.name).toBe("Harbor Night");
      expect(markOf("theme-name").textContent).toBe("");
      expect(whyOf("theme-name")).toBeNull();
    });

    it("says Couldn't save with the reason and puts the old name back when the library refuses the new one", () => {
      library.refuse = true;
      type(field(), "Harbor Day");
      leave(field());
      expect(field().value).toBe("Harbor Night");
      expect(themeById(harbor.id)?.name).toBe("Harbor Night");
      expect(whyOf("theme-name")?.textContent).toBe("Couldn’t save. it is not a theme file Manut AI can read (JSON, comments allowed).");
      expect(markOf("theme-name").textContent).toBe("");
      // the next try that goes through clears it
      library.refuse = false;
      type(field(), "Harbor Day");
      leave(field());
      expect(whyOf("theme-name")).toBeNull();
      expect(themeById(harbor.id)?.name).toBe("Harbor Day");
    });

    // The library keeps a theme in memory as its one authority and writes the storage as a copy it can lose (theme/library.ts): a name it
    // took and could not write is in force for this run, and "Saved" would be false for it, since the next start has the old name.
    describe("when this computer would not keep the name", () => {
      const NOT_KEPT = "Couldn’t save. This computer would not keep it. Try again.";
      /** The name the storage holds for the theme, which is what the next start reads. */
      const stored = () => (JSON.parse(localStorage.getItem("manut.themes")!) as { themes: UserTheme[] }).themes.find((th) => th.id === harbor.id)?.name;
      const focus = () => act(() => field().focus());

      it("says Couldn't save in the words of the settings it would not keep, and not Saved, and keeps the name in force in the field", () => {
        storage.shut = true;
        type(field(), "Harbor Day");
        leave(field());
        expect(markOf("theme-name").textContent).toBe("");
        expect(whyOf("theme-name")?.textContent).toBe(NOT_KEPT);
        // the library has the name for this run, as it always did, so the field shows what the app now uses and not the old name
        expect(themeById(harbor.id)?.name).toBe("Harbor Day");
        expect(field().value).toBe("Harbor Day");
        // and the copy that a restart reads still has the old name, which is what the row says
        expect(stored()).toBe("Harbor Night");
      });

      it("says it on Enter as well as on leaving the field", () => {
        storage.shut = true;
        type(field(), "Quiet Harbor");
        key(field(), "Enter");
        expect(markOf("theme-name").textContent).toBe("");
        expect(whyOf("theme-name")?.textContent).toBe(NOT_KEPT);
      });

      it("takes the try the words ask for: the field left again with the same name writes it, and Saved is said once it is kept", () => {
        storage.shut = true;
        type(field(), "Harbor Day");
        leave(field());
        expect(whyOf("theme-name")?.textContent).toBe(NOT_KEPT);
        // the computer still refuses: the same words, not Saved, not silence
        focus();
        leave(field());
        expect(whyOf("theme-name")?.textContent).toBe(NOT_KEPT);
        expect(markOf("theme-name").textContent).toBe("");
        // it takes the write now
        storage.shut = false;
        focus();
        leave(field());
        expect(whyOf("theme-name")).toBeNull();
        expect(markOf("theme-name").textContent).toBe("Saved");
        expect(stored()).toBe("Harbor Day");
        // and once kept, leaving the field unchanged is a name left as it was again: nothing written, nothing said
        act(() => void vi.advanceTimersByTime(2000));
        focus();
        leave(field());
        expect(markOf("theme-name").textContent).toBe("");
        expect(whyOf("theme-name")).toBeNull();
      });

      // The try that the words ask for must not depend on the field that said them (CodeRabbit on #478): closing the Settings window and
      // opening it again draws every field anew, and the field then holds the name the library uses, which it has no memory of having tried.
      describe("after the Settings window was closed and opened again", () => {
        const onClose = vi.fn();
        /** What App.tsx does when Settings closes and opens: the window and every field in it are gone, and drawn again. */
        const reopen = () => {
          act(() => root.render(null));
          act(() =>
            root.render(
              <SettingsWindow onClose={onClose}>
                <Appearance />
              </SettingsWindow>,
            ),
          );
        };
        beforeEach(() => {
          act(() =>
            root.render(
              <SettingsWindow onClose={onClose}>
                <Appearance />
              </SettingsWindow>,
            ),
          );
        });

        it("still takes the try: Enter in the field writes the name the library holds, and Saved is said once it is kept", () => {
          storage.shut = true;
          type(field(), "Harbor Day");
          key(field(), "Enter");
          expect(whyOf("theme-name")?.textContent).toBe(NOT_KEPT);
          reopen();
          // the name in use is in the new field, and no row has said anything yet
          expect(field().value).toBe("Harbor Day");
          expect(markOf("theme-name").textContent).toBe("");
          expect(whyOf("theme-name")).toBeNull();
          // the computer still refuses: the same words, not Saved, not silence
          focus();
          key(field(), "Enter");
          expect(whyOf("theme-name")?.textContent).toBe(NOT_KEPT);
          expect(stored()).toBe("Harbor Night");
          // it takes the write now
          storage.shut = false;
          key(field(), "Enter");
          expect(whyOf("theme-name")).toBeNull();
          expect(markOf("theme-name").textContent).toBe("Saved");
          expect(stored()).toBe("Harbor Day");
        });

        it("takes it on leaving the field as well, and only once: when the name is kept, the window opened again finds nothing to try", () => {
          storage.shut = true;
          type(field(), "Harbor Day");
          leave(field());
          storage.shut = false;
          reopen();
          focus();
          leave(field());
          expect(markOf("theme-name").textContent).toBe("Saved");
          expect(stored()).toBe("Harbor Day");
          act(() => void vi.advanceTimersByTime(2000));
          reopen();
          focus();
          leave(field());
          expect(markOf("theme-name").textContent).toBe("");
          expect(whyOf("theme-name")).toBeNull();
        });

        it("has no try waiting for a name that was kept the first time", () => {
          type(field(), "Harbor Day");
          leave(field());
          expect(markOf("theme-name").textContent).toBe("Saved");
          reopen();
          focus();
          leave(field());
          expect(markOf("theme-name").textContent).toBe("");
          expect(whyOf("theme-name")).toBeNull();
        });
      });

      it("puts the name in force back on Esc, not the one that was not kept at the start, and a different name is a try of its own", () => {
        storage.shut = true;
        type(field(), "Harbor Day");
        leave(field());
        type(field(), "Something else");
        expect(key(field(), "Escape").defaultPrevented).toBe(true);
        expect(field().value).toBe("Harbor Day");
        // a different name is written like any change, and the storage taking it keeps every name the run holds
        storage.shut = false;
        type(field(), "Harbor Evening");
        leave(field());
        expect(markOf("theme-name").textContent).toBe("Saved");
        expect(stored()).toBe("Harbor Evening");
      });

      it("still refuses, and puts the old name back, when the library refuses a name on a computer that would not keep it either", () => {
        storage.shut = true;
        library.refuse = true;
        type(field(), "Harbor Day");
        leave(field());
        expect(field().value).toBe("Harbor Night");
        expect(themeById(harbor.id)?.name).toBe("Harbor Night");
        expect(whyOf("theme-name")?.textContent).toBe("Couldn’t save. it is not a theme file Manut AI can read (JSON, comments allowed).");
      });
    });
  });
});
