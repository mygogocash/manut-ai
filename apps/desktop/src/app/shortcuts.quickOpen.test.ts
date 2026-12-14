// Quick open's key, ⌘P by default, opens the open lane's files. Where no lane offers them it used to do nothing at all, which an AI editor's
// ⌘P never does, so there it opens the palette as ⌘K does (item 358). A key the person saved for another action stays that action's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStore } from "../state/store";
import { closePalette, paletteMode, paletteOpen } from "../palette/state";
import { closeKeySheet } from "../keysheet/state";
import { forgetKeys, KEYS_KEY, setKeys, type Chord } from "./keys";

// What the open lane registers with the palette (palette/places.ts): handed over, or taken away, by each test.
const here = vi.hoisted(() => ({ places: {} as Record<string, unknown> }));
vi.mock("../palette/places", async (importOriginal) => ({ ...(await importOriginal<typeof import("../palette/places")>()), getPlaces: () => here.places }));

const { onShortcutKey, shortcutFor } = await import("./shortcuts");

const P = { key: "p", code: "KeyP" };
const K = { key: "k", code: "KeyK" };
const O = { key: "o", code: "KeyO" };
const lane = { laneFiles: { dir: "/l/x", chatKey: "c", open: vi.fn() } };
const saved = new Map<string, string>();

/** One press of `k` with ⌘ (Ctrl when `mac` is false), as the window's handler gets it. */
const press = (k: { key: string; code: string }, over: Record<string, unknown> = {}, mac = true) => {
  const e = { ...k, metaKey: mac, ctrlKey: !mac, altKey: false, shiftKey: false, repeat: false, target: null, defaultPrevented: false, preventDefault: vi.fn(), ...over };
  onShortcutKey(e as unknown as KeyboardEvent);
  return e;
};
const chord = (code: string, m: Partial<Omit<Chord, "code">> = {}): Chord => ({ meta: false, ctrl: false, alt: false, shift: false, ...m, code });

beforeEach(async () => {
  saved.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  forgetKeys();
  here.places = {};
  await getStore().actions.init();
  getStore().actions.firstRunEnd();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
});
afterEach(() => {
  closePalette({ restore: false });
  vi.unstubAllGlobals();
  forgetKeys();
});

describe("⌘P where no lane offers its files", () => {
  it("opens the palette as ⌘K does, and a second press closes it as ⌘K does", () => {
    const e = press(P);
    // the key is taken, so a browser's own ⌘P (print) does not also act
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(paletteOpen()).toBe(true);
    expect(paletteMode()).toBe("commands");
    press(P);
    expect(paletteOpen()).toBe(false);
    // the same two presses of ⌘K
    press(K);
    expect(paletteOpen()).toBe(true);
    expect(paletteMode()).toBe("commands");
    press(K);
    expect(paletteOpen()).toBe(false);
  });

  it("is the same in a lane that offers no files, as the owner's view is: no row there, and the palette in its place", () => {
    // the owner's lane registers no `laneFiles` place (item 251b), so the place is just not there
    here.places = { lane: { newLane: vi.fn() } };
    press(P);
    expect(paletteOpen()).toBe(true);
    expect(paletteMode()).toBe("commands");
  });

  it("leaves a held key's repeats and a press something else already handled", () => {
    const held = press(P, { repeat: true });
    expect(paletteOpen()).toBe(false);
    expect(held.preventDefault).not.toHaveBeenCalled();
    const handled = press(P, { defaultPrevented: true });
    expect(paletteOpen()).toBe(false);
    expect(handled.preventDefault).not.toHaveBeenCalled();
  });

  it("leaves Ctrl+P to a terminal's program off a Mac, with a lane or without one", () => {
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    forgetKeys();
    const terminal = { closest: (sel: string) => (sel === ".xterm" ? {} : null) };
    for (const places of [{}, lane]) {
      here.places = places;
      const e = press(P, { target: terminal }, false);
      expect(paletteOpen()).toBe(false);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    // outside a terminal Ctrl+P is the key, as ⌘P is on a Mac
    press(P, {}, false);
    expect(paletteOpen()).toBe(true);
  });
});

describe("⌘P in a lane that offers its files", () => {
  it("is still Quick open: the palette on the lane's files", () => {
    here.places = lane;
    press(P);
    expect(paletteOpen()).toBe(true);
    expect(paletteMode()).toBe("files");
  });

  it("switches an open palette to the lane's files, where ⌘K would close it", () => {
    here.places = lane;
    press(K);
    expect(paletteMode()).toBe("commands");
    press(P);
    expect(paletteOpen()).toBe(true);
    expect(paletteMode()).toBe("files");
  });
});

describe("whose key ⌘P is", () => {
  it("stays another action's when the person saved it there: no palette, in a lane or out of one", () => {
    saved.set(KEYS_KEY, JSON.stringify({ details: ["Meta+KeyP"] }));
    forgetKeys();
    expect(shortcutFor({ ...P, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toEqual({ kind: "details" });
    for (const places of [{}, lane]) {
      here.places = places;
      press(P);
      expect(paletteOpen()).toBe(false);
    }
  });

  it("follows Quick open's own key: the key the person gave it does this, and ⌘P, now free, does nothing", () => {
    expect(setKeys("quick-open", [chord("KeyO", { meta: true })], true)).toEqual({ ok: true });
    const e = press(P);
    expect(paletteOpen()).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    press(O);
    expect(paletteOpen()).toBe(true);
    expect(paletteMode()).toBe("commands");
    closePalette({ restore: false });
    here.places = lane;
    press(O);
    expect(paletteMode()).toBe("files");
  });
});
