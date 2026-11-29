// The shortcuts the person can set (item 99, keys.ts): this system's defaults, how a press is matched on any layout, which
// presses can become keys, which keys are refused and why, how they are kept on this Mac and read back, and that the app's
// shortcuts follow them.
import { beforeEach, describe, expect, it } from "vitest";
import { chordFromEvent, chordString, chordText, currentKeys, defaultKeys, forgetKeys, KEY_ACTIONS, keysText, KEYS_KEY, matches, parseChord, parseKeys, reservedFor, resetKeys, setKeys, takenBy, terminalScriptIndex, type Chord } from "./keys";
import { shortcutFor } from "./shortcuts";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
  forgetKeys();
});

type P = Parameters<typeof matches>[1];
const press = (key: string, code: string | undefined, m: Partial<P> = {}): P => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m });
const c = (code: string, m: Partial<Omit<Chord, "code">> = {}): Chord => ({ meta: false, ctrl: false, alt: false, shift: false, ...m, code });

describe("the defaults", () => {
  it("defaults the switcher only on macOS and lets the person change or remove it on every OS", () => {
    for (const mac of [true, false]) {
      expect(chordFromEvent(press("Tab", "Tab", { ctrlKey: true }))).toBeNull();
      expect(KEY_ACTIONS).toContain("lane-switcher");
      expect(defaultKeys(mac)["lane-switcher"]).toEqual(mac ? [c("KeyL", { meta: true, alt: true })] : []);
      expect(setKeys("lane-switcher", [c("KeyU", { ctrl: true })], mac)).toEqual({ ok: true });
      expect(shortcutFor(press("u", "KeyU", { ctrlKey: true }), mac)).toEqual({ kind: "lane-switcher" });
      expect(setKeys("lane-switcher", [], mac)).toEqual({ ok: true });
      expect(shortcutFor(press("u", "KeyU", { ctrlKey: true }), mac)).toBeNull();
      expect(setKeys("lane-switcher", [c("KeyU", { ctrl: true, shift: true })], mac)).toEqual({ ok: true });
      expect(shortcutFor(press("u", "KeyU", { ctrlKey: true }), mac)).toBeNull();
      expect(shortcutFor(press("u", "KeyU", { ctrlKey: true, shiftKey: true }), mac)).toEqual({ kind: "lane-switcher" });
      resetKeys();
    }
  });
  it("takes no default switcher chord off macOS, keeps a saved choice and resets to no key", () => {
    for (const mods of [{ metaKey: true, altKey: true }, { ctrlKey: true, altKey: true }, { ctrlKey: true, shiftKey: true }]) {
      expect(shortcutFor(press("l", "KeyL", mods), false)).toBeNull();
    }
    expect(setKeys("lane-switcher", [c("KeyU", { ctrl: true })], false)).toEqual({ ok: true });
    forgetKeys();
    expect(shortcutFor(press("u", "KeyU", { ctrlKey: true }), false)).toEqual({ kind: "lane-switcher" });
    resetKeys("lane-switcher");
    expect(currentKeys(false)["lane-switcher"]).toEqual([]);
  });
  it("registers browser-style back and forward as settable keys on both platforms (167k)", () => {
    for (const mac of [true, false]) {
      const mod = mac ? { metaKey: true } : { ctrlKey: true };
      const shown = (key: string) => mac ? `⌘${key}` : `Ctrl+${key}`;
      for (const [action, key, code, step] of [["nav-back", "[", "BracketLeft", -1], ["nav-forward", "]", "BracketRight", 1]] as const) {
        expect(KEY_ACTIONS).toContain(action);
        expect(keysText(defaultKeys(mac)[action], mac)).toBe(shown(key));
        expect(reservedFor(defaultKeys(mac)[action][0], mac)).toBeNull();
        expect(shortcutFor(press(key, code, mod), mac)).toEqual({ kind: "navigation", step });
        expect(setKeys(action, [c(action === "nav-back" ? "KeyU" : "KeyY", mac ? { meta: true, shift: true } : { ctrl: true, shift: true })], mac)).toEqual({ ok: true });
        expect(shortcutFor(press(action === "nav-back" ? "u" : "y", action === "nav-back" ? "KeyU" : "KeyY", { ...mod, shiftKey: true }), mac)).toEqual({ kind: "navigation", step });
        expect(shortcutFor(press(key, code, mod), mac)).toBeNull();
        resetKeys(action);
      }
    }
  });

  it("are ⌘ on macOS and Ctrl elsewhere, ⌘T only on macOS, and Ctrl+` on both", () => {
    expect(keysText(defaultKeys(true).search, true)).toBe("⌘K");
    expect(keysText(defaultKeys(false).search, false)).toBe("Ctrl+K");
    expect(keysText(defaultKeys(true)["new-session"], true)).toBe("⌘N · ⌘T");
    expect(keysText(defaultKeys(false)["new-session"], false)).toBe("Ctrl+N");
    expect(keysText(defaultKeys(true).terminal, true)).toBe("⌃`");
    expect(keysText(defaultKeys(true).graph, true)).toBe("⇧⌘G");
    expect(keysText(defaultKeys(false)["session-next"], false)).toBe("Ctrl+Shift+]");
    // find in the chat in view (item 150): the key a terminal's own find has, which the terminal keeps while it has the keyboard
    expect(keysText(defaultKeys(true).find, true)).toBe("⌘F");
    expect(keysText(defaultKeys(false).find, false)).toBe("Ctrl+F");
    // the side menu, as ChatGPT's
    expect(keysText(defaultKeys(true).sidebar, true)).toBe("⇧⌘S");
    expect(keysText(defaultKeys(false).sidebar, false)).toBe("Ctrl+Shift+S");
    // the previous and next lane (item 167a), as Paradev's previous and next workspace: ⌘⌥ and the arrow on macOS
    expect(keysText(defaultKeys(true)["lane-prev"], true)).toBe("⌥⌘↑");
    expect(keysText(defaultKeys(true)["lane-next"], true)).toBe("⌥⌘↓");
    expect(keysText(defaultKeys(false)["lane-prev"], false)).toBe("Ctrl+Alt+Shift+↑");
    expect(keysText(defaultKeys(false)["lane-next"], false)).toBe("Ctrl+Alt+Shift+↓");
  });

  it("are listed in Settings after the terminal sessions', previous before next, and can each be set like any other (item 167a)", () => {
    const at = (a: string) => KEY_ACTIONS.indexOf(a as never);
    expect(at("lane-prev")).toBe(at("session-prev") + 1);
    expect(at("lane-next")).toBe(at("lane-prev") + 1);
    for (const mac of [true, false]) for (const a of ["lane-prev", "lane-next"] as const) for (const k of defaultKeys(mac)[a]) expect(reservedFor(k, mac), a).toBeNull();
    // no two actions share a default
    for (const mac of [true, false]) for (const a of KEY_ACTIONS) for (const k of defaultKeys(mac)[a]) expect(takenBy(defaultKeys(mac), a, k), a).toBeNull();
    expect(setKeys("lane-next", [c("KeyU", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(keysText(currentKeys(true)["lane-next"], true)).toBe("⌥⌘U");
    expect(shortcutFor(press("u", "KeyU", { metaKey: true, altKey: true }), true)).toEqual({ kind: "lane", step: 1 });
  });
});

describe("a press matches a chord", () => {
  it("with the same modifiers only", () => {
    expect(matches(c("KeyK", { meta: true }), press("k", "KeyK", { metaKey: true }))).toBe(true);
    expect(matches(c("KeyK", { meta: true }), press("k", "KeyK", { metaKey: true, shiftKey: true }))).toBe(false);
    expect(matches(c("KeyK", { meta: true }), press("k", "KeyK", { ctrlKey: true }))).toBe(false);
  });
  it("by the letter on a Latin layout (Dvorak's K is ⌘K), and by where it stands on another script's layout", () => {
    expect(matches(c("KeyK", { meta: true }), press("k", "KeyV", { metaKey: true }))).toBe(true);
    expect(matches(c("KeyT", { meta: true }), press("ㅅ", "KeyT", { metaKey: true }))).toBe(true);
    expect(matches(c("KeyT", { meta: true }), press("ㅅ", "KeyS", { metaKey: true }))).toBe(false);
  });
  it("the backquote only where it stands, whatever it prints; other keys where they stand or by their character", () => {
    expect(matches(c("Backquote", { ctrl: true }), press("₩", "Backquote", { ctrlKey: true }))).toBe(true);
    expect(matches(c("Backquote", { ctrl: true }), press("`", "Equal", { ctrlKey: true }))).toBe(false);
    expect(matches(c("Backquote", { ctrl: true }), press("`", undefined, { ctrlKey: true }))).toBe(true);
    expect(matches(c("BracketRight", { meta: true, shift: true }), press("}", "BracketRight", { metaKey: true, shiftKey: true }))).toBe(true);
    expect(matches(c("Period", { meta: true }), press(".", undefined, { metaKey: true }))).toBe(true);
    expect(matches(c("F5"), press("F5", "F5"))).toBe(true);
  });
});

describe("a press that sets keys", () => {
  it("needs ⌘, Ctrl or ⌥ with a key, or an F key alone; a lone modifier or a bare key is none", () => {
    expect(chordFromEvent(press("p", "KeyP", { metaKey: true }))).toEqual(c("KeyP", { meta: true }));
    expect(chordFromEvent(press("F6", "F6"))).toEqual(c("F6"));
    expect(chordFromEvent(press("p", "KeyP"))).toBeNull();
    expect(chordFromEvent(press("P", "KeyP", { shiftKey: true }))).toBeNull();
    expect(chordFromEvent(press("Meta", "MetaLeft", { metaKey: true }))).toBeNull();
    expect(chordFromEvent(press("PageUp", "PageUp", { metaKey: true }))).toBeNull();
  });
  it("is refused when macOS or the window keep it, text editing does, or it opens a team member", () => {
    expect(reservedFor(c("KeyQ", { meta: true }), true)).toBe("system");
    expect(reservedFor(c("KeyW", { meta: true }), true)).toBe("system");
    expect(reservedFor(c("KeyC", { meta: true }), true)).toBe("editing");
    expect(reservedFor(c("KeyZ", { meta: true, shift: true }), true)).toBe("editing");
    expect(reservedFor(c("Digit3", { meta: true }), true)).toBe("members");
    expect(reservedFor(c("KeyY", { ctrl: true }), false)).toBe("editing");
    expect(reservedFor(c("F4", { alt: true }), false)).toBe("system");
    expect(reservedFor(c("KeyP", { meta: true }), true)).toBeNull();
    expect(reservedFor(c("KeyC", { meta: true, alt: true }), true)).toBeNull();
  });
  it("names the action that already has it", () => {
    expect(takenBy(defaultKeys(true), "details", c("KeyK", { meta: true }))).toBe("search");
    expect(takenBy(defaultKeys(true), "search", c("KeyK", { meta: true }))).toBeNull();
    expect(takenBy(defaultKeys(true), "details", c("KeyF", { meta: true }))).toBe("find");
  });
});

describe("the person's keys on this Mac", () => {
  it("are kept as text, read back checked, and an action or chord that cannot be read keeps its default", () => {
    expect(parseChord(chordString(c("KeyG", { meta: true, shift: true })))).toEqual(c("KeyG", { meta: true, shift: true }));
    expect(parseChord("Hyper+KeyG")).toBeNull();
    expect(parseChord("Meta+Meta+KeyG")).toBeNull();
    expect(parseChord("Meta+PageUp")).toBeNull();
    expect(parseKeys(JSON.stringify({ search: ["Meta+KeyP"], details: ["Meta+KeyC"], nope: ["Meta+KeyX"], settings: "x" }), true)).toEqual({ search: [c("KeyP", { meta: true })] });
    expect(parseKeys("{not json", true)).toEqual({});
  });

  it("set, kept, followed by the shortcuts, refused when taken or reserved, and reset", () => {
    expect(setKeys("search", [c("KeyO", { meta: true })], true)).toEqual({ ok: true });
    expect(JSON.parse(storage.get(KEYS_KEY)!)).toEqual({ search: ["Meta+KeyO"] });
    expect(shortcutFor(press("o", "KeyO", { metaKey: true }), true)).toEqual({ kind: "search" });
    expect(shortcutFor(press("k", "KeyK", { metaKey: true }), true)).toBeNull();
    // read again from storage, as after a restart
    forgetKeys();
    expect(keysText(currentKeys(true).search, true)).toBe("⌘O");
    expect(setKeys("details", [c("KeyO", { meta: true })], true)).toEqual({ ok: false, why: "taken", by: "search" });
    expect(setKeys("details", [c("KeyQ", { meta: true })], true)).toEqual({ ok: false, why: "system" });
    resetKeys("search");
    expect(keysText(currentKeys(true).search, true)).toBe("⌘K");
    expect(storage.has(KEYS_KEY)).toBe(false);
    setKeys("graph", [c("KeyG", { meta: true, alt: true })], true);
    setKeys("settings", [c("F2")], true);
    resetKeys();
    expect(currentKeys(true)).toEqual(defaultKeys(true));
  });

  it("a setting is written as macOS shows keys, and as Windows and Linux do", () => {
    expect(chordText(c("KeyG", { meta: true, alt: true, shift: true, ctrl: true }), true)).toBe("⌃⌥⇧⌘G");
    expect(chordText(c("ArrowUp", { ctrl: true, alt: true }), false)).toBe("Ctrl+Alt+↑");
  });
});


describe("the pane's keys and the panel's splits (item 167f)", () => {
  it("accepts all six defaults, keeps each change and lets the person remove it", () => {
    const actions = ["pane", "pane-diff", "pane-preview", "pane-tests", "terminal-split-right", "terminal-split-down"] as const;
    for (const mac of [true, false]) for (const action of actions) {
      resetKeys();
      const defaults = defaultKeys(mac);
      for (const ch of defaults[action]) expect(reservedFor(ch, mac)).toBeNull();
      expect(takenBy(defaults, action, defaults[action][0])).toBeNull();
      const own = c("F8", { alt: true });
      expect(setKeys(action, [own], mac)).toEqual({ ok: true });
      forgetKeys();
      expect(currentKeys(mac)[action]).toEqual([own]);
      expect(setKeys(action, [], mac)).toEqual({ ok: true });
      expect(currentKeys(mac)[action]).toEqual([]);
    }
  });
});

it("Quick open uses an accepted Command/Ctrl+P and can be remapped", () => {
  for (const mac of [true, false]) {
    resetKeys();
    const keys = defaultKeys(mac);
    expect(keysText(keys["quick-open"], mac)).toBe(mac ? "⌘P" : "Ctrl+P");
    expect(reservedFor(keys["quick-open"][0], mac)).toBeNull();
    expect(takenBy(keys, "quick-open", keys["quick-open"][0])).toBeNull();
    expect(shortcutFor(press("p", "KeyP", mac ? { metaKey: true } : { ctrlKey: true }), mac)).toEqual({ kind: "quick-open" });
    expect(setKeys("quick-open", [c("KeyO", mac ? { meta: true } : { ctrl: true })], mac)).toEqual({ ok: true });
    expect(shortcutFor(press("o", "KeyO", mac ? { metaKey: true } : { ctrlKey: true }), mac)).toEqual({ kind: "quick-open" });
  }
});

describe("terminal scripts keep Control digits and leave Command digits to the team", () => {
  it("recognises the nine positions and reserves them from settable keys", () => {
    for (let i = 1; i <= 9; i++) {
      expect(terminalScriptIndex(press(String(i), `Digit${i}`, { ctrlKey: true }))).toBe(i - 1);
      expect(terminalScriptIndex(press(String(i), `Digit${i}`, { metaKey: true }))).toBeNull();
      expect(shortcutFor(press(String(i), `Digit${i}`, { metaKey: true }), true)).toEqual({ kind: "bot", index: i - 1 });
      for (const mac of [true, false]) expect(setKeys("search", [c(`Digit${i}`, { ctrl: true })], mac)).toEqual({ ok: false, why: "scripts" });
    }
    expect(terminalScriptIndex(press("1", "Digit1", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(terminalScriptIndex(press("1", "Digit1", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(terminalScriptIndex(press("0", "Digit0", { ctrlKey: true }))).toBeNull();
    expect(terminalScriptIndex(press("1", "Numpad1", { ctrlKey: true }))).toBeNull();
  });
});
