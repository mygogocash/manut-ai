// The shortcuts the person can set (item 99, keys.ts): this system's defaults, how a press is matched on any layout, which
// presses can become keys, which keys are refused and why, how they are kept on this Mac and read back, and that the app's
// shortcuts follow them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionKeysText, addKey, canTakeKey, changedKeys, chordFromEvent, chordLabel, chordString, chordText, currentKeys, defaultKeys, familyChord, familyDigit, forgetKeys, isBareEsc, KEY_ACTIONS, keysText, KEYS_KEY, matches, MAX_KEYS, parseChord, parseKeys, removeKey, reservedFor, resetKeys, setKeys, takeKey, takenBy, terminalScriptIndex, type Chord } from "./keys";
import { shortcutFor } from "./shortcuts";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
  forgetKeys();
});
afterEach(() => vi.unstubAllGlobals());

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

  it("are ⌘ on macOS and Ctrl elsewhere, and Ctrl+` on both", () => {
    // Search has ⇧⌘P too, as AI editors open their commands (item 354)
    expect(keysText(defaultKeys(true).search, true)).toBe("⌘K · ⇧⌘P");
    expect(keysText(defaultKeys(false).search, false)).toBe("Ctrl+K · Ctrl+Shift+P");
    // item 301: ⌘N is a new chat with Manut and ⌘⇧O is too, as in ChatGPT; a new coding session or terminal is ⌘⇧N, and there is no ⌘T
    expect(keysText(defaultKeys(true)["new-chat"], true)).toBe("⌘N · ⇧⌘O");
    expect(keysText(defaultKeys(false)["new-chat"], false)).toBe("Ctrl+N · Ctrl+Shift+O");
    expect(keysText(defaultKeys(true)["new-session"], true)).toBe("⇧⌘N");
    expect(keysText(defaultKeys(false)["new-session"], false)).toBe("Ctrl+Shift+N");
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

describe("⇧⌘P opens the palette as a second default of Search (item 354)", () => {
  it("is Search's with ⌘K on a Mac and Ctrl+Shift+P elsewhere, and a press of it is Search", () => {
    expect(shortcutFor(press("P", "KeyP", { metaKey: true, shiftKey: true }), true)).toEqual({ kind: "search" });
    expect(shortcutFor(press("P", "KeyP", { ctrlKey: true, shiftKey: true }), false)).toEqual({ kind: "search" });
    // ⌘P without Shift stays Quick open, and ⌘K stays Search
    expect(shortcutFor(press("p", "KeyP", { metaKey: true }), true)).toEqual({ kind: "quick-open" });
    expect(shortcutFor(press("k", "KeyK", { metaKey: true }), true)).toEqual({ kind: "search" });
    // ⌥⌘P is the pane's Preview, not this
    expect(shortcutFor(press("p", "KeyP", { metaKey: true, altKey: true }), true)).toEqual({ kind: "pane-preview" });
  });

  it("gives way to a key the person saved for another action, on a Mac and off one, and Search keeps ⌘K", () => {
    for (const [mac, mods, saved] of [[true, { metaKey: true, shiftKey: true }, "Meta+Shift+KeyP"], [false, { ctrlKey: true, shiftKey: true }, "Ctrl+Shift+KeyP"]] as const) {
      storage.clear();
      forgetKeys();
      storage.set(KEYS_KEY, JSON.stringify({ details: [saved] }));
      forgetKeys();
      expect(shortcutFor(press("P", "KeyP", mods), mac), String(mac)).toEqual({ kind: "details" });
      const k = mac ? { meta: true } : { ctrl: true };
      expect(shortcutFor(press("k", "KeyK", mac ? { metaKey: true } : { ctrlKey: true }), mac)).toEqual({ kind: "search" });
      expect(currentKeys(mac).details).toEqual([c("KeyP", { ...k, shift: true })]);
    }
  });

  it("leaves ⇧⌘P and Ctrl+Shift+P to a saved lane switcher on the same key without Shift, which opens it backward", () => {
    for (const [mac, saved, mods] of [[true, "Meta+KeyP", { metaKey: true, shiftKey: true }], [false, "Ctrl+KeyP", { ctrlKey: true, shiftKey: true }]] as const) {
      storage.clear();
      forgetKeys();
      storage.set(KEYS_KEY, JSON.stringify({ "quick-open": [], "lane-switcher": [saved] }));
      forgetKeys();
      expect(shortcutFor(press("P", "KeyP", mods), mac), String(mac)).toEqual({ kind: "lane-switcher" });
      // Search's other default is untouched
      expect(shortcutFor(press("k", "KeyK", mac ? { metaKey: true } : { ctrlKey: true }), mac)).toEqual({ kind: "search" });
    }
  });

  it("is replaced, not joined, when the person sets Search's own keys", () => {
    expect(setKeys("search", [c("KeyO", { meta: true })], true)).toEqual({ ok: true });
    expect(shortcutFor(press("P", "KeyP", { metaKey: true, shiftKey: true }), true)).toBeNull();
    resetKeys("search");
    expect(shortcutFor(press("P", "KeyP", { metaKey: true, shiftKey: true }), true)).toEqual({ kind: "search" });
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
  it("is refused when macOS or the window keep it, or text editing does", () => {
    expect(reservedFor(c("KeyQ", { meta: true }), true)).toBe("system");
    expect(reservedFor(c("KeyW", { meta: true }), true)).toBe("system");
    expect(reservedFor(c("KeyC", { meta: true }), true)).toBe("editing");
    expect(reservedFor(c("KeyZ", { meta: true, shift: true }), true)).toBe("editing");
    // ⌘3 opens a team member, but that is the team's own key now (a family, below), so it is taken and not reserved
    expect(reservedFor(c("Digit3", { meta: true }), true)).toBeNull();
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
    expect(keysText(currentKeys(true).search, true)).toBe("⌘K · ⇧⌘P");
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
  it("recognises the nine positions and keeps them from the other actions", () => {
    for (let i = 1; i <= 9; i++) {
      expect(terminalScriptIndex(press(String(i), `Digit${i}`, { ctrlKey: true }))).toBe(i - 1);
      expect(terminalScriptIndex(press(String(i), `Digit${i}`, { metaKey: true }))).toBeNull();
      expect(shortcutFor(press(String(i), `Digit${i}`, { metaKey: true }), true)).toEqual({ kind: "bot", index: i - 1 });
      // taken by the scripts' nine on a Mac, and by the team's first (which shares Ctrl and the digits with them) elsewhere
      expect(setKeys("search", [c(`Digit${i}`, { ctrl: true })], true)).toEqual({ ok: false, why: "taken", by: "script" });
      expect(setKeys("search", [c(`Digit${i}`, { ctrl: true })], false)).toEqual({ ok: false, why: "taken", by: "member" });
    }
    expect(terminalScriptIndex(press("1", "Digit1", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(terminalScriptIndex(press("1", "Digit1", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(terminalScriptIndex(press("0", "Digit0", { ctrlKey: true }))).toBeNull();
    expect(terminalScriptIndex(press("1", "Numpad1", { ctrlKey: true }))).toBeNull();
  });
});

describe("the team's nine and the scripts' nine are families the person sets (item 99)", () => {
  it("each keeps one chord, its modifiers with the digit 1, and shows as its first key and its last", () => {
    for (const mac of [true, false]) {
      const d = defaultKeys(mac);
      expect(d.member).toEqual([c("Digit1", mac ? { meta: true } : { ctrl: true })]);
      expect(d.script).toEqual([c("Digit1", { ctrl: true })]);
      expect(actionKeysText("member", d.member, mac)).toBe(mac ? "⌘1 … ⌘9" : "Ctrl+1 … Ctrl+9");
      expect(actionKeysText("script", d.script, mac)).toBe(mac ? "⌃1 … ⌃9" : "Ctrl+1 … Ctrl+9");
    }
    expect(chordLabel("search", c("KeyK", { meta: true }), true)).toBe("⌘K");
    expect(familyChord(c("Digit7", { alt: true }))).toEqual(c("Digit1", { alt: true }));
    expect(familyChord(c("KeyK", { alt: true }))).toBeNull();
  });

  it("open the member whose number is pressed, by where the key stands, on the number pad too", () => {
    for (let i = 1; i <= 9; i++) {
      expect(shortcutFor(press(String(i), `Digit${i}`, { metaKey: true }), true)).toEqual({ kind: "bot", index: i - 1 });
      expect(shortcutFor(press(String(i), `Numpad${i}`, { metaKey: true }), true)).toEqual({ kind: "bot", index: i - 1 });
      // no key named: the character says it
      expect(shortcutFor(press(String(i), undefined, { metaKey: true }), true)).toEqual({ kind: "bot", index: i - 1 });
    }
    expect(shortcutFor(press("0", "Digit0", { metaKey: true }), true)).toBeNull();
    expect(shortcutFor(press("1", "Digit1", { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(shortcutFor(press("1", "Digit1", { metaKey: true, altKey: true }), true)).toBeNull();
    // a keyboard whose digit row types symbols still opens the member: the key is named by where it stands
    expect(shortcutFor(press("&", "Digit1", { metaKey: true }), true)).toEqual({ kind: "bot", index: 0 });
  });

  it("follow the modifiers the person chose, whichever digit they pressed, and leave the old ones", () => {
    // ⌘⌥ on a Mac: ⌥ alone would type a character there (below)
    expect(setKeys("member", [c("Digit5", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(JSON.parse(storage.get(KEYS_KEY)!)).toEqual({ member: ["Meta+Alt+Digit1"] });
    expect(shortcutFor(press("3", "Digit3", { metaKey: true, altKey: true }), true)).toEqual({ kind: "bot", index: 2 });
    expect(shortcutFor(press("9", "Digit9", { metaKey: true, altKey: true }), true)).toEqual({ kind: "bot", index: 8 });
    expect(shortcutFor(press("3", "Digit3", { metaKey: true }), true)).toBeNull();
    forgetKeys();
    expect(actionKeysText("member", currentKeys(true).member, true)).toBe("⌥⌘1 … ⌥⌘9");
    resetKeys("member");
    expect(shortcutFor(press("3", "Digit3", { metaKey: true }), true)).toEqual({ kind: "bot", index: 2 });
  });

  it("follow Alt alone off a Mac, where it types nothing a digit would", () => {
    expect(setKeys("member", [c("Digit5", { alt: true })], false)).toEqual({ ok: true });
    expect(JSON.parse(storage.get(KEYS_KEY)!)).toEqual({ member: ["Alt+Digit1"] });
    expect(shortcutFor(press("3", "Digit3", { altKey: true }), false)).toEqual({ kind: "bot", index: 2 });
    expect(setKeys("script", [c("Digit2", { alt: true })], false)).toEqual({ ok: true });
  });

  it("run the saved script whose number is pressed, with the modifiers the person chose", () => {
    expect(terminalScriptIndex(press("4", "Digit4", { ctrlKey: true }))).toBe(3);
    expect(setKeys("script", [c("Digit2", { ctrl: true, alt: true })], true)).toEqual({ ok: true });
    expect(terminalScriptIndex(press("4", "Digit4", { ctrlKey: true, altKey: true }))).toBe(3);
    expect(terminalScriptIndex(press("4", "Digit4", { ctrlKey: true }))).toBeNull();
    expect(familyDigit("script", currentKeys(true).script, press("4", "Numpad4", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(familyDigit("member", currentKeys(true).member, press("4", "Numpad4", { metaKey: true }))).toBe(3);
  });

  it("refuse a key that is not a digit, and take all nine digits from the other actions", () => {
    expect(setKeys("member", [c("KeyK", { alt: true })], true)).toEqual({ ok: false, why: "digit" });
    expect(addKey("script", c("Period", { ctrl: true }), true)).toEqual({ ok: false, why: "digit" });
    // ⌘3 is the team's: every digit with ⌘ is, so another action cannot have one
    for (let i = 1; i <= 9; i++) expect(setKeys("search", [c(`Digit${i}`, { meta: true })], true)).toEqual({ ok: false, why: "taken", by: "member" });
    // and a family cannot take a chord another action has, by any one of its nine
    expect(setKeys("search", [c("Digit4", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("member", [c("Digit1", { meta: true, alt: true })], true)).toEqual({ ok: false, why: "taken", by: "search" });
    // once the team gives its keys up, the digits are free for another action
    resetKeys();
    expect(setKeys("member", [], true)).toEqual({ ok: true });
    expect(setKeys("search", [c("Digit3", { meta: true })], true)).toEqual({ ok: true });
    expect(shortcutFor(press("3", "Digit3", { metaKey: true }), true)).toEqual({ kind: "search" });
  });

  it("may share their modifiers with each other, as they do off macOS: a script that exists wins", () => {
    expect(takenBy(defaultKeys(false), "member", c("Digit1", { ctrl: true }))).toBeNull();
    expect(takenBy(defaultKeys(false), "script", c("Digit1", { ctrl: true }))).toBeNull();
    expect(setKeys("member", [c("Digit1", { ctrl: true })], true)).toEqual({ ok: true });
  });

  it("are read back as the one chord they keep, and an action that cannot be read keeps its default", () => {
    expect(parseKeys(JSON.stringify({ member: ["Meta+Alt+Digit5"], script: ["Ctrl+Alt+Digit1"] }), true)).toEqual({ member: [c("Digit1", { meta: true, alt: true })], script: [c("Digit1", { ctrl: true, alt: true })] });
    expect(parseKeys(JSON.stringify({ member: ["Meta+KeyK"] }), true)).toEqual({});
    expect(parseKeys(JSON.stringify({ member: [] }), true)).toEqual({ member: [] });
  });
});

describe("Stop is a key the person can set, and Esc is its first (item 99)", () => {
  it("is Esc to begin with, shown as Esc, and never set from a bare Esc press (Esc cancels Change)", () => {
    expect(defaultKeys(true).stop).toEqual([c("Escape")]);
    expect(keysText(defaultKeys(true).stop, true)).toBe("Esc");
    expect(shortcutFor(press("Escape", "Escape"), true)).toEqual({ kind: "stop" });
    expect(shortcutFor(press("Escape", "Escape", { metaKey: true }), true)).toBeNull();
    expect(chordFromEvent(press("Escape", "Escape"))).toBeNull();
    expect(chordFromEvent(press("Escape", "Escape", { metaKey: true }))).toEqual(c("Escape", { meta: true }));
    expect(parseChord("Escape")).toEqual(c("Escape"));
  });

  it("can have another key beside Esc, or instead of it, and gets Esc back from Reset", () => {
    expect(addKey("stop", c("Backslash", { meta: true }), true)).toEqual({ ok: true });
    expect(shortcutFor(press("\\", "Backslash", { metaKey: true }), true)).toEqual({ kind: "stop" });
    expect(shortcutFor(press("Escape", "Escape"), true)).toEqual({ kind: "stop" });
    removeKey("stop", c("Escape"), true);
    // Esc that Stop has let go of no longer stops, but it is still the key that takes a maximised panel back (99c)
    expect(shortcutFor(press("Escape", "Escape"), true)).toEqual({ kind: "restore" });
    expect(shortcutFor(press("\\", "Backslash", { metaKey: true }), true)).toEqual({ kind: "stop" });
    forgetKeys();
    expect(shortcutFor(press("Escape", "Escape"), true)).toEqual({ kind: "restore" });
    resetKeys("stop");
    expect(shortcutFor(press("Escape", "Escape"), true)).toEqual({ kind: "stop" });
  });

  it("never takes a key another action has: Esc stays last in the order a press is read", () => {
    expect(setKeys("stop", [c("KeyK", { meta: true })], true)).toEqual({ ok: false, why: "taken", by: "search" });
  });
});

describe("a bare Esc takes a maximised panel back whatever key Stop has (the lead's review of item 99, 99c)", () => {
  const modified: Partial<P>[] = [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { metaKey: true, altKey: true }];
  const onBackslash = { ...defaultKeys(true), stop: [c("Backslash", { meta: true })] };

  it("is a press of Esc with no modifier held, by where the key stands or the character it types, and no other press", () => {
    expect(isBareEsc(press("Escape", "Escape"))).toBe(true);
    expect(isBareEsc(press("Escape", undefined))).toBe(true);
    for (const m of modified) expect(isBareEsc(press("Escape", "Escape", m)), JSON.stringify(m)).toBe(false);
    expect(isBareEsc(press("Enter", "Enter"))).toBe(false);
    expect(isBareEsc(press("\\", "Backslash", { metaKey: true }))).toBe(false);
  });

  it("is a restore when Stop is on another key or has none, and still Stop's when Stop has it, alone or beside another key", () => {
    expect(shortcutFor(press("Escape", "Escape"), true, onBackslash)).toEqual({ kind: "restore" });
    expect(shortcutFor(press("Escape", "Escape"), true, { ...defaultKeys(true), stop: [] })).toEqual({ kind: "restore" });
    expect(shortcutFor(press("Escape", "Escape"), true, defaultKeys(true))).toEqual({ kind: "stop" });
    expect(shortcutFor(press("Escape", "Escape"), true, { ...defaultKeys(true), stop: [c("Escape"), c("Backslash", { meta: true })] })).toEqual({ kind: "stop" });
    // the key Stop moved to is Stop's, and only stops
    expect(shortcutFor(press("\\", "Backslash", { metaKey: true }), true, onBackslash)).toEqual({ kind: "stop" });
  });

  it("is on every system, and is nothing with a modifier held or while an input method composes (Esc cancels its word)", () => {
    for (const mac of [true, false]) {
      expect(shortcutFor(press("Escape", "Escape"), mac, { ...defaultKeys(mac), stop: [] }), `mac=${mac}`).toEqual({ kind: "restore" });
      for (const m of modified) expect(shortcutFor(press("Escape", "Escape", m), mac, { ...defaultKeys(mac), stop: [] }), `${JSON.stringify(m)} mac=${mac}`).toBeNull();
    }
    expect(shortcutFor({ ...press("Escape", "Escape"), isComposing: true }, true, onBackslash)).toBeNull();
  });

  it("never takes a key another action has: it is read after every action", () => {
    // a bare Esc cannot be given to another action (a bare key is refused), but the order still holds for a key that could be
    const keys = { ...defaultKeys(true), stop: [], details: [c("Escape")] };
    expect(shortcutFor(press("Escape", "Escape"), true, keys)).toEqual({ kind: "details" });
  });
});

describe("an action can hold several keys (item 99)", () => {
  it("adds one beside the others, ignores one it has, and stops at the most", () => {
    expect(addKey("details", c("KeyB", { meta: true }), true)).toEqual({ ok: true });
    expect(keysText(currentKeys(true).details, true)).toBe("⌘. · ⌘B");
    expect(addKey("details", c("KeyB", { meta: true }), true)).toEqual({ ok: true });
    expect(currentKeys(true).details).toHaveLength(2);
    expect(JSON.parse(storage.get(KEYS_KEY)!)).toEqual({ details: ["Meta+Period", "Meta+KeyB"] });
    expect(addKey("details", c("KeyU", { meta: true }), true)).toEqual({ ok: true });
    expect(addKey("details", c("KeyI", { meta: true }), true)).toEqual({ ok: true });
    expect(currentKeys(true).details).toHaveLength(MAX_KEYS);
    expect(addKey("details", c("KeyO", { meta: true }), true)).toEqual({ ok: false, why: "count" });
    expect(setKeys("details", [c("KeyB", { meta: true }), c("KeyU", { meta: true }), c("KeyI", { meta: true }), c("KeyO", { meta: true }), c("KeyE", { meta: true })], true)).toEqual({ ok: false, why: "count" });
    // the same key written twice is one key
    expect(setKeys("details", [c("KeyB", { meta: true }), c("KeyB", { meta: true })], true)).toEqual({ ok: true });
    expect(currentKeys(true).details).toEqual([c("KeyB", { meta: true })]);
  });

  it("checks only the key it adds: the keys it has are the person's, or the defaults", () => {
    // New chat has ⌘N and ⌘⇧O to begin with; adding a third key does not look at them again
    expect(addKey("new-chat", c("KeyB", { meta: true }), true)).toEqual({ ok: true });
    expect(keysText(currentKeys(true)["new-chat"], true)).toBe("⌘N · ⇧⌘O · ⌘B");
    expect(addKey("settings", c("KeyK", { meta: true }), true)).toEqual({ ok: false, why: "taken", by: "search" });
    expect(addKey("settings", c("KeyQ", { meta: true }), true)).toEqual({ ok: false, why: "system" });
    expect(addKey("settings", c("KeyC", { meta: true }), true)).toEqual({ ok: false, why: "editing" });
  });

  it("removes one key and leaves the others, down to none, and Reset brings the defaults back", () => {
    removeKey("new-chat", c("KeyO", { meta: true, shift: true }), true);
    expect(keysText(currentKeys(true)["new-chat"], true)).toBe("⌘N");
    expect(shortcutFor(press("o", "KeyO", { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(shortcutFor(press("n", "KeyN", { metaKey: true }), true)).toEqual({ kind: "new-chat" });
    removeKey("new-chat", c("KeyN", { meta: true }), true);
    expect(currentKeys(true)["new-chat"]).toEqual([]);
    forgetKeys();
    expect(currentKeys(true)["new-chat"]).toEqual([]);
    resetKeys("new-chat");
    expect(keysText(currentKeys(true)["new-chat"], true)).toBe("⌘N · ⇧⌘O");
  });

  it("names the actions whose keys are not their defaults", () => {
    expect(changedKeys(currentKeys(true), defaultKeys(true))).toEqual([]);
    setKeys("search", [c("KeyO", { meta: true })], true);
    removeKey("new-chat", c("KeyO", { meta: true, shift: true }), true);
    expect(changedKeys(currentKeys(true), defaultKeys(true))).toEqual(["search", "new-chat"]);
    resetKeys();
    expect(changedKeys(currentKeys(true), defaultKeys(true))).toEqual([]);
  });
});

describe("a key another action has can be used here instead (item 99)", () => {
  it("moves the key: the other action loses it, and this one has it, alone when it was changed and with the others when it was added", () => {
    expect(takeKey("details", c("KeyK", { meta: true }), true, true)).toEqual({ ok: true });
    expect(currentKeys(true).details).toEqual([c("KeyK", { meta: true })]);
    // Search keeps its second default, ⇧⌘P, which nobody took
    expect(currentKeys(true).search).toEqual([c("KeyP", { meta: true, shift: true })]);
    expect(shortcutFor(press("k", "KeyK", { metaKey: true }), true)).toEqual({ kind: "details" });
    forgetKeys();
    expect(currentKeys(true).search).toEqual([c("KeyP", { meta: true, shift: true })]);
    resetKeys();
    expect(takeKey("details", c("KeyK", { meta: true }), true)).toEqual({ ok: true });
    expect(keysText(currentKeys(true).details, true)).toBe("⌘. · ⌘K");
    expect(keysText(currentKeys(true).search, true)).toBe("⇧⌘P");
    // the action that had it keeps its other keys: New chat had two, and Search, which lost ⌘K, still has ⇧⌘P and is given one more
    expect(takeKey("search", c("KeyO", { meta: true, shift: true }), true)).toEqual({ ok: true });
    expect(keysText(currentKeys(true)["new-chat"], true)).toBe("⌘N");
    expect(keysText(currentKeys(true).search, true)).toBe("⇧⌘P · ⇧⌘O");
  });

  it("does not take a key of a family, or for one, or one that no action has, or one that is kept", () => {
    expect(takeKey("details", c("Digit3", { meta: true }), true)).toEqual({ ok: false, why: "taken", by: "member" });
    expect(takeKey("member", c("KeyK", { meta: true }), true)).toEqual({ ok: false, why: "taken" });
    expect(takeKey("details", c("KeyB", { meta: true }), true)).toEqual({ ok: false, why: "taken" });
    expect(takeKey("details", c("KeyQ", { meta: true }), true)).toEqual({ ok: false, why: "taken" });
    expect(currentKeys(true)).toEqual(defaultKeys(true));
  });

  it("stops at the most keys, and changes nothing when it refuses", () => {
    for (const k of ["KeyB", "KeyU", "KeyI"]) expect(addKey("details", c(k, { meta: true }), true)).toEqual({ ok: true });
    expect(takeKey("details", c("KeyK", { meta: true }), true)).toEqual({ ok: false, why: "count" });
    expect(currentKeys(true).search).toEqual(defaultKeys(true).search);
    expect(takeKey("details", c("KeyK", { meta: true }), true, true)).toEqual({ ok: true });
    expect(currentKeys(true).details).toEqual([c("KeyK", { meta: true })]);
  });
});

describe("a split key is never a fixed pane key (item 99, CodeRabbit's finding on PR 129)", () => {
  // each fixed pane key of terminal/layout.ts `paneKey`, as a chord, for a Mac and for the others
  const FIXED: Record<"mac" | "other", Chord[]> = {
    mac: [c("Enter", { meta: true, shift: true }), c("Equal", { meta: true, ctrl: true }), c("ArrowLeft", { meta: true, alt: true }), c("ArrowUp", { meta: true, alt: true, shift: true }), c("BracketRight", { meta: true }), c("BracketLeft", { meta: true })],
    other: [c("Enter", { ctrl: true, shift: true }), c("Equal", { ctrl: true, alt: true }), c("ArrowDown", { ctrl: true, alt: true }), c("ArrowRight", { ctrl: true, alt: true, shift: true })],
  };

  it("refuses each of them for either split, setting, adding or taking, with its own reason", () => {
    for (const mac of [true, false]) for (const action of ["terminal-split-right", "terminal-split-down"] as const) for (const chord of FIXED[mac ? "mac" : "other"]) {
      resetKeys();
      expect(setKeys(action, [chord], mac), `${action} ${chordText(chord, mac)}`).toEqual({ ok: false, why: "pane" });
      expect(addKey(action, chord, mac)).toEqual({ ok: false, why: "pane" });
      expect(currentKeys(mac)[action]).toEqual(defaultKeys(mac)[action]);
    }
  });

  it("refuses them when taken from another action too, which keeps the key it has", () => {
    // ⌘] is Go forward's, and a terminal's own step key: a split may not take it from Go forward
    expect(takeKey("terminal-split-right", c("BracketRight", { meta: true }), true)).toEqual({ ok: false, why: "pane" });
    expect(currentKeys(true)["nav-forward"]).toEqual([c("BracketRight", { meta: true })]);
    expect(currentKeys(true)["terminal-split-right"]).toEqual(defaultKeys(true)["terminal-split-right"]);
  });

  it("leaves the splits their own chords, each other's, and every other key, and the other actions every chord", () => {
    expect(setKeys("terminal-split-right", [c("KeyD", { meta: true, shift: true })], true)).toEqual({ ok: false, why: "taken", by: "terminal-split-down" });
    expect(setKeys("terminal-split-right", [c("KeyD", { meta: true })], true)).toEqual({ ok: true });
    expect(setKeys("terminal-split-down", [c("F9", { meta: true })], true)).toEqual({ ok: true });
    expect(setKeys("terminal-split-right", [c("KeyU", { meta: true, alt: true })], true)).toEqual({ ok: true });
    // a key that only a terminal's text keys use is not a pane key: not refused here
    expect(addKey("terminal-split-right", c("Minus", { meta: true }), true)).toEqual({ ok: true });
    // the other actions are not terminal pane actions: zoom's chord is theirs to take
    expect(setKeys("details", [c("Enter", { meta: true, shift: true })], true)).toEqual({ ok: true });
    expect(setKeys("pane", [c("ArrowLeft", { meta: true, alt: true })], true)).toEqual({ ok: true });
  });

  it("leaves out a split key kept from before this was refused, so the split keeps its default", () => {
    expect(parseKeys(JSON.stringify({ "terminal-split-right": ["Meta+Shift+Enter"], "terminal-split-down": ["Meta+Alt+KeyU"], details: ["Meta+Shift+Enter"] }), true)).toEqual({ "terminal-split-down": [c("KeyU", { meta: true, alt: true })], details: [c("Enter", { meta: true, shift: true })] });
    // what is read from storage is read for the keyboard this is: a Mac's, where ⇧⌘↩ is Zoom (Node reports Linux on CI, so say so)
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, JSON.stringify({ "terminal-split-right": ["Meta+Shift+Enter"] }));
    forgetKeys();
    expect(currentKeys(true)["terminal-split-right"]).toEqual(defaultKeys(true)["terminal-split-right"]);
    forgetKeys();
  });

  it("gives that split no key, and not a key another action has, when another action has its default now", () => {
    // Split right was ⇧⌘↩ (Zoom's), which let the person give Details the ⌘D Split right had left: the split does not take ⌘D back
    const raw = JSON.stringify({ "terminal-split-right": ["Meta+Shift+Enter"], details: ["Meta+KeyD"] });
    expect(parseKeys(raw, true)).toEqual({ details: [c("KeyD", { meta: true })], "terminal-split-right": [] });
    // and with nothing in the way it goes back to its default, as before
    expect(parseKeys(JSON.stringify({ "terminal-split-right": ["Meta+Shift+Enter"], details: ["Meta+KeyU"] }), true)).toEqual({ details: [c("KeyU", { meta: true })] });
    // both splits at once: each by its own default
    expect(parseKeys(JSON.stringify({ "terminal-split-right": ["Meta+Shift+Enter"], "terminal-split-down": ["Meta+Ctrl+Equal"], search: ["Meta+Shift+KeyD"] }), true)).toEqual({ search: [c("KeyD", { meta: true, shift: true })], "terminal-split-down": [] });
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, raw);
    forgetKeys();
    expect(currentKeys(true)["terminal-split-right"]).toEqual([]);
    expect(currentKeys(true).details).toEqual([c("KeyD", { meta: true })]);
    forgetKeys();
  });
});

describe("an action whose kept keys are left out never gets back a key another action has now (the reviews of 99c, CodeRabbit's finding on PR 151)", () => {
  const kept = (raw: unknown) => JSON.stringify(raw);
  /** The keys as the app reads them from storage on a Mac (the machine the test runs on decides nothing). */
  const readOnMac = (raw: unknown) => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, kept(raw));
    forgetKeys();
    return currentKeys(true);
  };

  it("leaves the team no key when it was on ⌥ and Maximise has ⌘3, so ⌘3 stays Maximise's and does not open member 3", () => {
    // #129's page told the person to hold ⌥ for the team; with ⌘1 to ⌘9 free they gave Maximise ⌘3. ⌥ is refused now, and the team's
    // default is ⌘1 to ⌘9, which Maximise has one of
    const raw = { member: ["Alt+Digit1"], graph: ["Meta+Digit3"] };
    expect(parseKeys(kept(raw), true)).toEqual({ graph: [c("Digit3", { meta: true })], member: [] });
    const keys = readOnMac(raw);
    expect(keys.member).toEqual([]);
    expect(shortcutFor(press("3", "Digit3", { metaKey: true }), true)).toEqual({ kind: "graph" });
    expect(shortcutFor(press("2", "Digit2", { metaKey: true }), true)).toBeNull();
    // the row shows the team as changed and with no key, and Reset names the action that has the key, as for any key
    expect(changedKeys(keys, defaultKeys(true))).toContain("member");
    expect(resetKeys("member", true)).toEqual({ ok: false, why: "taken", by: "graph", chord: c("Digit1", { meta: true }) });
    // once Maximise gives ⌘3 up, Reset gives the team its nine back
    removeKey("graph", c("Digit3", { meta: true }), true);
    expect(resetKeys("member", true)).toEqual({ ok: true });
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
  });

  it("leaves the scripts no key when they were on ⌥ and Search has ⌃3, so ⌃3 is Search's and runs no saved script", () => {
    const raw = { script: ["Alt+Digit1"], search: ["Ctrl+Digit3"] };
    expect(parseKeys(kept(raw), true)).toEqual({ search: [c("Digit3", { ctrl: true })], script: [] });
    const keys = readOnMac(raw);
    expect(keys.script).toEqual([]);
    expect(terminalScriptIndex(press("3", "Digit3", { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(press("3", "Digit3", { ctrlKey: true }), true)).toEqual({ kind: "search" });
  });

  it("looks at all nine of a family's digits, and not only the one it keeps", () => {
    for (let d = 1; d <= 9; d++) {
      expect(parseKeys(kept({ member: ["Alt+Digit1"], graph: [`Meta+Digit${d}`] }), true), `⌘${d}`).toEqual({ graph: [c(`Digit${d}`, { meta: true })], member: [] });
      expect(parseKeys(kept({ script: ["Alt+Digit1"], search: [`Ctrl+Digit${d}`] }), true), `⌃${d}`).toEqual({ search: [c(`Digit${d}`, { ctrl: true })], script: [] });
    }
  });

  it("does so whatever the reason the kept keys were left out", () => {
    // Search's default is ⌘K, which Details has now; Search's own kept keys were left out for one reason or another
    const reasons: [string, unknown][] = [
      ["a key macOS keeps", ["Meta+KeyQ"]],
      ["a key text editing keeps", ["Meta+KeyC"]],
      ["a key that is none", ["Hyper+KeyK"]],
      ["a bare key", ["KeyK"]],
      ["more keys than an action may have", ["Meta+KeyU", "Meta+KeyI", "Meta+KeyO", "Meta+KeyY", "Meta+KeyB"]],
      ["a value that is no list", "Meta+KeyU"],
      ["a null", null],
    ];
    for (const [why, search] of reasons) expect(parseKeys(kept({ search, details: ["Meta+KeyK"] }), true), why).toEqual({ details: [c("KeyK", { meta: true })], search: [c("KeyP", { meta: true, shift: true })] });
    // a split's key that is a fixed pane key, as before; the lane switcher on ⌘5, whose Shift variant is the screenshot's
    expect(parseKeys(kept({ "terminal-split-right": ["Meta+Shift+Enter"], details: ["Meta+KeyD"] }), true)).toEqual({ details: [c("KeyD", { meta: true })], "terminal-split-right": [] });
    expect(parseKeys(kept({ "lane-switcher": ["Meta+Digit5"], search: ["Meta+Alt+KeyL"] }), true)).toEqual({ search: [c("KeyL", { meta: true, alt: true })], "lane-switcher": [] });
  });

  it("gives the default back when no other action has it, and an action with nothing kept stays on its default", () => {
    expect(parseKeys(kept({ member: ["Alt+Digit1"], graph: ["Meta+KeyU"] }), true)).toEqual({ graph: [c("KeyU", { meta: true })] });
    // another action on a digit with other modifiers is in nobody's way
    expect(parseKeys(kept({ member: ["Alt+Digit1"], graph: ["Ctrl+Digit3"] }), true)).toEqual({ graph: [c("Digit3", { ctrl: true })] });
    // the team and the scripts may share their keys, so a team on ⌃ is not in the scripts' way
    expect(parseKeys(kept({ script: ["Alt+Digit1"], member: ["Ctrl+Digit1"] }), true)).toEqual({ member: [c("Digit1", { ctrl: true })] });
    // an action nothing was kept for is not read as one that was given up: it has its default whoever has the key too
    expect(parseKeys(kept({ graph: ["Meta+Digit3"] }), true)).toEqual({ graph: [c("Digit3", { meta: true })] });
  });

  it("keeps the default nobody has when an action has two (New chat: ⌘N and ⌘⇧O), and not neither", () => {
    expect(parseKeys(kept({ "new-chat": ["Meta+KeyQ"], details: ["Meta+Shift+KeyO"] }), true)).toEqual({ details: [c("KeyO", { meta: true, shift: true })], "new-chat": [c("KeyN", { meta: true })] });
    expect(parseKeys(kept({ "new-chat": ["Meta+KeyQ"], details: ["Meta+KeyU"] }), true)).toEqual({ details: [c("KeyU", { meta: true })] });
  });
});

describe("AltGr is never a Ctrl+Alt shortcut (item 99, CodeRabbit's finding on PR 129)", () => {
  const withAltGr = (e: P): P => ({ ...e, getModifierState: (k: string) => k === "AltGraph" });

  it("matches a Ctrl+Alt chord for the keys held, and not for a press that is AltGr, which a layout types with", () => {
    const chord = c("Digit1", { ctrl: true, alt: true });
    const held = press("1", "Digit1", { ctrlKey: true, altKey: true });
    expect(matches(chord, held)).toBe(true);
    expect(matches(chord, withAltGr(held))).toBe(false);
    expect(matches(chord, { ...held, getModifierState: () => false })).toBe(true);
    // a chord with only one of the two is not touched by it
    expect(matches(c("KeyK", { ctrl: true }), withAltGr(press("k", "KeyK", { ctrlKey: true })))).toBe(true);
    expect(matches(c("KeyK", { alt: true }), withAltGr(press("k", "KeyK", { altKey: true })))).toBe(true);
    // a key that types nothing with AltGr is still the chord's: the lane keys' Ctrl+Alt+Shift and an arrow off macOS
    const lane = defaultKeys(false)["lane-next"][0]!;
    expect(matches(lane, withAltGr(press("ArrowDown", "ArrowDown", { ctrlKey: true, altKey: true, shiftKey: true })))).toBe(true);
    expect(matches(c("F8", { ctrl: true, alt: true }), withAltGr(press("F8", "F8", { ctrlKey: true, altKey: true })))).toBe(true);
    expect(matches(c("Enter", { ctrl: true, alt: true }), withAltGr(press("Enter", "Enter", { ctrlKey: true, altKey: true })))).toBe(true);
    expect(matches(c("Comma", { ctrl: true, alt: true }), withAltGr(press(",", "Comma", { ctrlKey: true, altKey: true })))).toBe(false);
  });

  it("is the same for the scripts' nine and the team's: a digit typed with AltGr runs nothing", () => {
    const keys = { ...defaultKeys(false), script: [c("Digit1", { ctrl: true, alt: true })], member: [c("Digit1", { ctrl: true, alt: true })] };
    const held = press("4", "Digit4", { ctrlKey: true, altKey: true });
    expect(familyDigit("script", keys.script, held)).toBe(3);
    expect(familyDigit("script", keys.script, withAltGr(held))).toBeNull();
    expect(terminalScriptIndex(withAltGr(held), keys)).toBeNull();
    expect(terminalScriptIndex(held, keys)).toBe(3);
    expect(shortcutFor(withAltGr(held), false, keys)).toBeNull();
    expect(shortcutFor(held, false, keys)).toEqual({ kind: "bot", index: 3 });
  });

  it("leaves the keys it did not touch: Ctrl+digit for the scripts is the same with or without it", () => {
    expect(terminalScriptIndex(withAltGr(press("4", "Digit4", { ctrlKey: true })))).toBe(3);
  });
});

describe("the lane switcher's chord with Shift added is its own too (item 99, CodeRabbit's finding on PR 129)", () => {
  it("is not given to another action, Stop among them, which would never be read before the switcher", () => {
    // ⌥⌘L opens the switcher and ⇧⌥⌘L opens it going back: the second is not free
    expect(setKeys("stop", [c("KeyL", { meta: true, alt: true, shift: true })], true)).toEqual({ ok: false, why: "taken", by: "lane-switcher" });
    expect(addKey("stop", c("KeyL", { meta: true, alt: true, shift: true }), true)).toEqual({ ok: false, why: "taken", by: "lane-switcher" });
    expect(takenBy(defaultKeys(true), "details", c("KeyL", { meta: true, alt: true, shift: true }))).toBe("lane-switcher");
    expect(currentKeys(true).stop).toEqual(defaultKeys(true).stop);
    // and a switcher chord is not given where another action has the chord with Shift: the other way round
    expect(setKeys("details", [c("KeyU", { meta: true, alt: true, shift: true })], true)).toEqual({ ok: true });
    expect(setKeys("lane-switcher", [c("KeyU", { meta: true, alt: true })], true)).toEqual({ ok: false, why: "taken", by: "details" });
    // a switcher chord that already has Shift stands for itself alone
    expect(setKeys("lane-switcher", [c("KeyU", { meta: true, alt: true, shift: true })], true)).toEqual({ ok: false, why: "taken", by: "details" });
    // and one nothing has, with Shift or without, is set
    expect(setKeys("lane-switcher", [c("KeyJ", { meta: true, alt: true, shift: true })], true)).toEqual({ ok: true });
  });

  it("still lets the switcher's own chords, with and without Shift, be set and read", () => {
    expect(setKeys("lane-switcher", [c("KeyU", { ctrl: true })], true)).toEqual({ ok: true });
    expect(shortcutFor(press("u", "KeyU", { ctrlKey: true, shiftKey: true }), true)).toEqual({ kind: "lane-switcher" });
    expect(setKeys("lane-switcher", [], true)).toEqual({ ok: true });
    expect(setKeys("stop", [c("KeyU", { ctrl: true, shift: true })], true)).toEqual({ ok: true });
  });
});


describe("Reset on one action does not give back a key another action has (item 99, CodeRabbit's finding on PR 129)", () => {
  it("is refused, naming the action and the key, and leaves the action as it was; the other action can then give the key up", () => {
    expect(setKeys("search", [c("KeyB", { meta: true })], true)).toEqual({ ok: true });
    expect(setKeys("details", [c("KeyK", { meta: true })], true)).toEqual({ ok: true });
    const before = JSON.parse(storage.get(KEYS_KEY)!);
    expect(resetKeys("search", true)).toEqual({ ok: false, why: "taken", by: "details", chord: c("KeyK", { meta: true }) });
    expect(currentKeys(true).search).toEqual([c("KeyB", { meta: true })]);
    expect(JSON.parse(storage.get(KEYS_KEY)!)).toEqual(before);
    expect(shortcutFor(press("k", "KeyK", { metaKey: true }), true)).toEqual({ kind: "details" });
    // Details gives the key up, and then Search can have its own again
    expect(resetKeys("details", true)).toEqual({ ok: true });
    expect(resetKeys("search", true)).toEqual({ ok: true });
    expect(currentKeys(true)).toEqual(defaultKeys(true));
  });

  it("looks at every default of the action, and at the scripts' nine as a whole", () => {
    // New chat begins as ⌘N and ⌘⇧O: ⌘⇧O given to another action blocks Reset
    removeKey("new-chat", c("KeyO", { meta: true, shift: true }), true);
    expect(setKeys("details", [c("KeyO", { meta: true, shift: true })], true)).toEqual({ ok: true });
    expect(resetKeys("new-chat", true)).toMatchObject({ ok: false, why: "taken", by: "details" });
    resetKeys();
    // the scripts' ⌃1 to ⌃9 are free once the scripts move to ⌘⌥, and Search may take ⌃3; Reset on the scripts is then refused
    expect(setKeys("script", [c("Digit1", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("search", [c("Digit3", { ctrl: true })], true)).toEqual({ ok: true });
    expect(resetKeys("script", true)).toEqual({ ok: false, why: "taken", by: "search", chord: c("Digit1", { ctrl: true }) });
    expect(currentKeys(true).script).toEqual([c("Digit1", { meta: true, alt: true })]);
  });

  it("goes through when nothing else has the defaults, and for every action at once", () => {
    setKeys("search", [c("KeyO", { meta: true })], true);
    expect(resetKeys("search", true)).toEqual({ ok: true });
    expect(storage.has(KEYS_KEY)).toBe(false);
    setKeys("search", [c("KeyB", { meta: true })], true);
    setKeys("details", [c("KeyK", { meta: true })], true);
    // every default back at once cannot conflict
    expect(resetKeys(undefined, true)).toEqual({ ok: true });
    expect(currentKeys(true)).toEqual(defaultKeys(true));
    // the team's and the scripts' nine may share their keys off a Mac, so neither blocks the other's Reset
    setKeys("member", [c("Digit1", { alt: true })], false);
    expect(resetKeys("member", false)).toEqual({ ok: true });
  });
});

describe("Use it here instead takes only what the other action has of its own (item 99, CodeRabbit's finding on PR 129)", () => {
  const shifted = c("KeyL", { meta: true, alt: true, shift: true });

  it("does not take the lane switcher's chord with Shift added, which it has only because it stands for it, and changes nothing", () => {
    const before = JSON.stringify(currentKeys(true));
    expect(canTakeKey("stop", shifted, true)).toBe(false);
    expect(takeKey("stop", shifted, true)).toEqual({ ok: false, why: "taken", by: "lane-switcher" });
    expect(takeKey("stop", shifted, true, true)).toEqual({ ok: false, why: "taken", by: "lane-switcher" });
    expect(JSON.stringify(currentKeys(true))).toBe(before);
    expect(storage.has(KEYS_KEY)).toBe(false);
    // the switcher's own key, with no Shift, is its own and can be taken
    expect(canTakeKey("stop", c("KeyL", { meta: true, alt: true }), true)).toBe(true);
    expect(takeKey("stop", c("KeyL", { meta: true, alt: true }), true)).toEqual({ ok: true });
    expect(currentKeys(true)["lane-switcher"]).toEqual([]);
    expect(shortcutFor(press("l", "KeyL", { metaKey: true, altKey: true, shiftKey: true }), true)).toBeNull();
  });

  it("takes a key from every action that has it as its own, so none keeps it", () => {
    // two actions kept the same key, as an old file could have it
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, JSON.stringify({ search: ["Meta+KeyU"], details: ["Meta+KeyU", "Meta+KeyB"] }));
    forgetKeys();
    expect(canTakeKey("graph", c("KeyU", { meta: true }), true)).toBe(true);
    expect(takeKey("graph", c("KeyU", { meta: true }), true, true)).toEqual({ ok: true });
    expect(currentKeys(true).graph).toEqual([c("KeyU", { meta: true })]);
    expect(currentKeys(true).search).toEqual([]);
    expect(currentKeys(true).details).toEqual([c("KeyB", { meta: true })]);
    forgetKeys();
  });

  it("does not take a key when one of the actions that has it has it only for the others', and changes nothing", () => {
    // Details has ⇧⌥⌘L of its own (an old file), and the switcher's ⌥⌘L stands for it too
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, JSON.stringify({ details: ["Meta+Alt+Shift+KeyL"] }));
    forgetKeys();
    const before = storage.get(KEYS_KEY);
    expect(canTakeKey("stop", shifted, true)).toBe(false);
    expect(takeKey("stop", shifted, true)).toMatchObject({ ok: false, why: "taken" });
    expect(currentKeys(true).details).toEqual([shifted]);
    expect(currentKeys(true).stop).toEqual(defaultKeys(true).stop);
    expect(storage.get(KEYS_KEY)).toBe(before);
    forgetKeys();
  });

  it("keeps what it did: an exact key is taken, a family's is named, a family does not take, and a key nobody has is not taken", () => {
    expect(canTakeKey("details", c("KeyK", { meta: true }), true)).toBe(true);
    expect(canTakeKey("details", c("Digit3", { meta: true }), true)).toBe(false);
    expect(canTakeKey("member", c("KeyK", { meta: true }), true)).toBe(false);
    expect(canTakeKey("details", c("KeyB", { meta: true }), true)).toBe(false);
    expect(canTakeKey("terminal-split-right", c("BracketRight", { meta: true }), true)).toBe(false);
    expect(takeKey("details", c("KeyK", { meta: true }), true, true)).toEqual({ ok: true });
    expect(currentKeys(true).details).toEqual([c("KeyK", { meta: true })]);
    expect(currentKeys(true).search).toEqual([c("KeyP", { meta: true, shift: true })]);
  });
});

describe("a key with no ⌘, Ctrl or ⌥ is never one, however it comes (the lead's review of item 99)", () => {
  it("is refused when set and left out when read back, but an F key and Stop's own Esc", () => {
    for (const mac of [true, false]) {
      // kept for the scripts, a bare 2 would run a script while an approval card has the focus, and the card would never see it
      expect(setKeys("script", [c("Digit3")], mac)).toMatchObject({ ok: false, why: "editing" });
      expect(setKeys("member", [c("Digit1", { shift: true })], mac)).toMatchObject({ ok: false, why: "editing" });
      expect(setKeys("search", [c("KeyK")], mac)).toMatchObject({ ok: false, why: "editing" });
      expect(setKeys("stop", [c("KeyQ")], mac)).toMatchObject({ ok: false, why: "editing" });
      expect(parseKeys(JSON.stringify({ script: ["Digit3"], member: ["Shift+Digit1"], search: ["KeyK"], stop: ["KeyQ"] }), mac)).toEqual({});
      expect(currentKeys(mac).script).toEqual(defaultKeys(mac).script);
      expect(setKeys("search", [c("F7")], mac)).toEqual({ ok: true });
      expect(setKeys("stop", [c("Escape")], mac)).toEqual({ ok: true });
      expect(parseKeys(JSON.stringify({ search: ["F7"], stop: ["Escape"] }), mac)).toEqual({ search: [c("F7")], stop: [c("Escape")] });
    }
  });
});

describe("on macOS a family is refused ⌥ with no ⌘ or ⌃, which types a character (the lead's review of item 99, 99c)", () => {
  const modsOfAlt = [{ alt: true }, { alt: true, shift: true }];

  it("is refused for the team's nine and the scripts' nine by every setter, and nothing is kept", () => {
    for (const m of modsOfAlt) {
      for (const a of ["member", "script"] as const) {
        // ⌥3 is £ (or # on a British Mac): a member or a script would be opened by typing it
        expect(setKeys(a, [c("Digit3", m)], true), `${a} ${JSON.stringify(m)}`).toEqual({ ok: false, why: "types" });
        expect(addKey(a, c("Digit3", m), true)).toEqual({ ok: false, why: "types" });
      }
    }
    expect(storage.has(KEYS_KEY)).toBe(false);
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
    expect(currentKeys(true).script).toEqual(defaultKeys(true).script);
    // ⌥ pressed on any of the nine is the same refusal, as the chord a family keeps has the digit 1
    for (let i = 1; i <= 9; i++) expect(setKeys("member", [c(`Digit${i}`, { alt: true })], true)).toEqual({ ok: false, why: "types" });
  });

  it("is refused by Use it here instead, which makes the same checks", () => {
    // ⌘⌥4 is another action's own key, which a family cannot take; and a family taking would be refused on ⌥ in any case
    expect(setKeys("search", [c("Digit4", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(canTakeKey("member", c("Digit4", { meta: true, alt: true }), true)).toBe(false);
    expect(takeKey("member", c("Digit4", { meta: true, alt: true }), true)).toMatchObject({ ok: false });
    expect(canTakeKey("member", c("Digit4", { alt: true }), true)).toBe(false);
    expect(takeKey("member", c("Digit4", { alt: true }), true)).toMatchObject({ ok: false });
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
  });

  it("is allowed with ⌘ or ⌃ beside it, which types nothing", () => {
    expect(setKeys("member", [c("Digit3", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("script", [c("Digit3", { ctrl: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("member", [c("Digit3", { meta: true, alt: true, shift: true })], true)).toEqual({ ok: true });
    // an action that is no family acts on the one key the person chose, with ⌘ or ⌃ beside the ⌥ as well
    expect(setKeys("details", [c("KeyJ", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("search", [c("KeyE", { ctrl: true, alt: true, shift: true })], true)).toEqual({ ok: true });
  });

  it("is left out of the keys read back, so the family's default stays, and is read as before off a Mac", () => {
    const raw = JSON.stringify({ member: ["Alt+Digit5"], script: ["Alt+Shift+Digit2"], details: ["Alt+KeyD"] });
    // a key kept by an earlier build or by hand, on a Mac: the families and Details go back to their defaults (which nobody else has)
    expect(parseKeys(raw, true)).toEqual({});
    // and as the app reads them from storage on a Mac (the machine the test runs on decides nothing)
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, raw);
    forgetKeys();
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
    expect(shortcutFor(press("3", "Digit3", { altKey: true }), true)).toBeNull();
    expect(shortcutFor(press("3", "Digit3", { metaKey: true }), true)).toEqual({ kind: "bot", index: 2 });
    expect(terminalScriptIndex(press("2", "Digit2", { altKey: true, shiftKey: true }))).toBeNull();
    // the same value is a key off a Mac, where Alt and a digit types nothing
    expect(parseKeys(raw, false)).toEqual({ member: [c("Digit1", { alt: true })], script: [c("Digit1", { alt: true, shift: true })], details: [c("KeyD", { alt: true })] });
  });
});

describe("on macOS no action is on ⌥ with no ⌘ or ⌃ either, for a key that types: Details on ⌥E would stop é being typed (the lead's review of 99c, item 99d)", () => {
  /** The keys ⌥ makes type on a Mac: a letter (é), a digit (£, #), a punctuation key and Space (a non-breaking space). */
  const typing = ["KeyE", "KeyA", "Digit3", "Period", "Comma", "Slash", "Semicolon", "Quote", "BracketLeft", "BracketRight", "Backslash", "Minus", "Equal", "Backquote", "Space"];
  /** One action of each kind: a plain one, Stop (its own Esc), the lane switcher (stands for its Shift variant too), a split, the one with no key. */
  const actions = ["details", "search", "stop", "lane-switcher", "terminal-split-right", "open-window"] as const;

  it("is refused for every action by every setter, ⇧⌥ too, and nothing is kept", () => {
    for (const code of typing) {
      for (const m of [{ alt: true }, { alt: true, shift: true }]) {
        for (const a of actions) {
          expect(setKeys(a, [c(code, m)], true), `${a} ${code} ${JSON.stringify(m)}`).toEqual({ ok: false, why: "types" });
          expect(addKey(a, c(code, m), true), `${a} ${code} ${JSON.stringify(m)}`).toEqual({ ok: false, why: "types" });
        }
      }
    }
    // one good key beside it does not make the list fit: every chord is checked
    expect(setKeys("details", [c("KeyB", { meta: true }), c("KeyE", { alt: true })], true)).toEqual({ ok: false, why: "types" });
    expect(storage.has(KEYS_KEY)).toBe(false);
    expect(currentKeys(true).details).toEqual(defaultKeys(true).details);
  });

  it("is never offered as a key to use here instead, which only a key another action has is", () => {
    // ⌘⌥E is Search's here, so Details may take it; ⌥E is nobody's (no action can have it), so there is nothing to take
    expect(setKeys("search", [c("KeyE", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(canTakeKey("details", c("KeyE", { meta: true, alt: true }), true)).toBe(true);
    expect(canTakeKey("details", c("KeyE", { alt: true }), true)).toBe(false);
    expect(takeKey("details", c("KeyE", { alt: true }), true)).toMatchObject({ ok: false });
    expect(currentKeys(true).details).toEqual(defaultKeys(true).details);
  });

  it("is allowed with ⌘ or ⌃ beside the ⌥, and for a key that types nothing: an F key, Enter, an arrow", () => {
    expect(setKeys("details", [c("KeyE", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("search", [c("KeyE", { ctrl: true, alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("settings", [c("Digit3", { meta: true, alt: true, shift: true })], true)).toEqual({ ok: true });
    // ⌥ and these type nothing, so the page's words ("types a character") would be untrue of them
    for (const code of ["F9", "F1", "Enter", "ArrowUp"]) expect(setKeys("graph", [c(code, { alt: true })], true), code).toEqual({ ok: true });
  });

  it("is not refused off a Mac, where Alt and a letter types nothing (AltGr is its own rule)", () => {
    for (const a of actions) {
      // each action alone, as a key is not shared: the one before would have it
      storage.clear();
      forgetKeys();
      expect(setKeys(a, [c("KeyE", { alt: true })], false), a).toEqual({ ok: true });
    }
    expect(parseKeys(JSON.stringify({ details: ["Alt+KeyE"], search: ["Alt+Shift+Digit3"] }), false)).toEqual({ details: [c("KeyE", { alt: true })], search: [c("Digit3", { alt: true, shift: true })] });
  });

  it("is left out of the keys read back on a Mac, as a kept key from before this was refused, and the action goes back to its default", () => {
    // ⌥E for Details, ⇧⌥3 for Search, and a list that has a good key beside one on ⌥: each is left out whole
    expect(parseKeys(JSON.stringify({ details: ["Alt+KeyE"] }), true)).toEqual({});
    expect(parseKeys(JSON.stringify({ search: ["Alt+Shift+Digit3"] }), true)).toEqual({});
    expect(parseKeys(JSON.stringify({ details: ["Meta+KeyB", "Alt+KeyE"] }), true)).toEqual({});
    // a key that types nothing is read as before, and so is ⌥ beside ⌘
    expect(parseKeys(JSON.stringify({ details: ["Alt+F9"], search: ["Meta+Alt+KeyE"] }), true)).toEqual({ details: [c("F9", { alt: true })], search: [c("KeyE", { meta: true, alt: true })] });
    // as the app reads them from storage on a Mac (the machine the test runs on decides nothing): ⌥E opens nothing, the default key does
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, JSON.stringify({ details: ["Alt+KeyE"] }));
    forgetKeys();
    expect(currentKeys(true).details).toEqual(defaultKeys(true).details);
    expect(shortcutFor(press("e", "KeyE", { altKey: true }), true)).toBeNull();
    expect(shortcutFor(press(".", "Period", { metaKey: true }), true)).toEqual({ kind: "details" });
  });

  it("gives a key left out its default back only where no other action has it now, as the families' and the splits' do (99c)", () => {
    // Details was on ⌥E and Search has taken ⌘. , Details' own default: Details has no key, and ⌘. stays Search's
    const raw = JSON.stringify({ details: ["Alt+KeyE"], search: ["Meta+Period"] });
    expect(parseKeys(raw, true)).toEqual({ search: [c("Period", { meta: true })], details: [] });
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    storage.set(KEYS_KEY, raw);
    forgetKeys();
    expect(currentKeys(true).details).toEqual([]);
    expect(shortcutFor(press(".", "Period", { metaKey: true }), true)).toEqual({ kind: "search" });
    // the row is Changed with no key, and Reset names the action that has the key
    expect(changedKeys(currentKeys(true), defaultKeys(true))).toContain("details");
    expect(resetKeys("details", true)).toEqual({ ok: false, why: "taken", by: "search", chord: c("Period", { meta: true }) });
    // an action with two defaults keeps the one nobody has: New chat on ⌥N, Details on ⌘⇧O
    expect(parseKeys(JSON.stringify({ "new-chat": ["Alt+KeyN"], details: ["Meta+Shift+KeyO"] }), true)).toEqual({ details: [c("KeyO", { meta: true, shift: true })], "new-chat": [c("KeyN", { meta: true })] });
    // with nothing in the way the default comes back, and an action nothing was kept for is not read as one that gave its key up
    expect(parseKeys(JSON.stringify({ details: ["Alt+KeyE"], search: ["Meta+KeyU"] }), true)).toEqual({ search: [c("KeyU", { meta: true })] });
    expect(parseKeys(JSON.stringify({ search: ["Meta+Period"] }), true)).toEqual({ search: [c("Period", { meta: true })] });
  });

  it("leaves the lane switcher on its default when it was kept on ⌥, and a family's refusal is as it was", () => {
    expect(parseKeys(JSON.stringify({ "lane-switcher": ["Alt+KeyL"] }), true)).toEqual({});
    expect(parseKeys(JSON.stringify({ member: ["Alt+Digit1"], details: ["Alt+KeyD"] }), true)).toEqual({});
    expect(setKeys("member", [c("Digit3", { alt: true })], true)).toEqual({ ok: false, why: "types" });
  });
});

describe("Esc with a modifier is never a key, and Stop's bare Esc is (the lead's review of item 99, 99c)", () => {
  // ⌘⌥Esc is Force Quit on a Mac, Ctrl+Esc opens Windows' Start menu and Alt+Esc steps through its windows
  const held: Partial<Omit<Chord, "code">>[] = [{ meta: true }, { ctrl: true }, { alt: true }, { shift: true }, { meta: true, alt: true }, { ctrl: true, shift: true }];

  it("is refused by every setter, for Stop and for any other action, on either system", () => {
    for (const mac of [true, false]) {
      for (const m of held) {
        const chord = c("Escape", m);
        expect(reservedFor(chord, mac), JSON.stringify(m)).toBe("system");
        for (const a of ["stop", "details"] as const) {
          // Shift alone is refused for every action but Stop first, as any key with no ⌘, Ctrl or ⌥ is (it would type); Stop's Esc is not
          // bare once Shift is held, so it is this rule that refuses it
          const why = a !== "stop" && !m.meta && !m.ctrl && !m.alt ? "editing" : "system";
          expect(setKeys(a, [chord], mac), `${a} ${JSON.stringify(m)} mac=${mac}`).toEqual({ ok: false, why });
          expect(addKey(a, chord, mac), `${a} ${JSON.stringify(m)} mac=${mac}`).toEqual({ ok: false, why });
        }
      }
    }
    expect(storage.has(KEYS_KEY)).toBe(false);
    expect(currentKeys(true).stop).toEqual(defaultKeys(true).stop);
  });

  it("is left out of the keys read back, so Stop keeps its Esc, while a bare Esc is read as before", () => {
    for (const mac of [true, false]) {
      for (const m of held) {
        const raw = JSON.stringify({ stop: [chordString(c("Escape", m))] });
        expect(parseKeys(raw, mac), `${raw} mac=${mac}`).toEqual({});
      }
      // one of the keys beside it is enough to drop the action's keys, as for any other key that is refused
      expect(parseKeys(JSON.stringify({ stop: ["Escape", "Meta+Escape"] }), mac)).toEqual({});
      expect(parseKeys(JSON.stringify({ stop: ["Escape"] }), mac)).toEqual({ stop: [c("Escape")] });
      expect(reservedFor(c("Escape"), mac)).toBeNull();
    }
  });

  it("does not move Stop: the bare Esc still stops, and a key beside it still works", () => {
    expect(setKeys("stop", [c("Escape")], true)).toEqual({ ok: true });
    expect(shortcutFor(press("Escape", "Escape"), true)).toEqual({ kind: "stop" });
    expect(addKey("stop", c("Backslash", { meta: true }), true)).toEqual({ ok: true });
    // a press of Esc with a modifier is still nothing, as before
    expect(shortcutFor(press("Escape", "Escape", { metaKey: true }), true)).toBeNull();
  });
});

describe("⇧⌘3, ⇧⌘4 and ⇧⌘5 are macOS's screenshots, and ⌃⇧⌘3 and ⌃⇧⌘4 copy them to the clipboard, so no action can have them (the reviews of item 99, 99c)", () => {
  const shot = (d: number, m: Partial<Omit<Chord, "code">> = {}) => c(`Digit${d}`, { meta: true, shift: true, ...m });

  it("are kept on a Mac for those digits with ⇧⌘, and ⌃⇧⌘ for 3 and 4 only, and by no other system", () => {
    for (const d of [3, 4, 5]) {
      expect(reservedFor(shot(d), true), `⇧⌘${d}`).toBe("system");
      expect(reservedFor(shot(d), false), `⇧⌘${d} off a Mac`).toBeNull();
    }
    for (const d of [1, 2, 6, 7, 8, 9]) expect(reservedFor(shot(d), true), `⇧⌘${d}`).toBeNull();
    // with Control too, the two that copy the picture to the clipboard (these were accepted until the review of 99c); ⌃⇧⌘5 is none
    for (const d of [3, 4]) {
      expect(reservedFor(shot(d, { ctrl: true }), true), `⌃⇧⌘${d}`).toBe("system");
      expect(reservedFor(shot(d, { ctrl: true }), false), `⌃⇧⌘${d} off a Mac`).toBeNull();
    }
    expect(reservedFor(shot(5, { ctrl: true }), true)).toBeNull();
    for (const d of [1, 2, 6, 7, 8, 9]) expect(reservedFor(shot(d, { ctrl: true }), true), `⌃⇧⌘${d}`).toBeNull();
    // with ⌥ beside them, or without Shift or ⌘, they are other keys
    for (const ctrl of [false, true]) {
      expect(reservedFor(shot(4, { alt: true, ctrl }), true)).toBeNull();
      expect(reservedFor(c("Digit4", { meta: true, ctrl }), true)).toBeNull();
      expect(reservedFor(c("Digit4", { shift: true, ctrl }), true)).toBeNull();
    }
  });

  it("are refused for an action on that key, saying so, and nothing is kept", () => {
    for (const d of [3, 4, 5]) {
      expect(setKeys("details", [shot(d)], true), `⇧⌘${d}`).toEqual({ ok: false, why: "system" });
      expect(addKey("search", shot(d), true)).toEqual({ ok: false, why: "system" });
    }
    expect(setKeys("details", [shot(6)], true)).toEqual({ ok: true });
    expect(setKeys("search", [shot(3)], false)).toEqual({ ok: true });
    // with Control, the clipboard's: Details on ⌃⇧⌘3 and Search on ⌃⇧⌘4 were accepted before, though only from a kept value
    for (const d of [3, 4]) {
      expect(setKeys("details", [shot(d, { ctrl: true })], true), `⌃⇧⌘${d}`).toEqual({ ok: false, why: "system" });
      expect(addKey("search", shot(d, { ctrl: true }), true), `⌃⇧⌘${d}`).toEqual({ ok: false, why: "system" });
    }
    expect(setKeys("details", [shot(5, { ctrl: true })], true)).toEqual({ ok: true });
    expect(setKeys("search", [shot(3, { ctrl: true })], false)).toEqual({ ok: true });
  });

  it("are refused for a family on ⇧⌘, whichever digit was pressed, naming the screenshot key that its nine reach", () => {
    // ⇧⌘ and the digit 7: the team's 3, 4 and 5 would never be opened, so the family is refused and the first kept key is named
    for (const a of ["member", "script"] as const) {
      for (const d of [1, 3, 7, 9]) expect(setKeys(a, [shot(d)], true), `${a} ⇧⌘${d}`).toEqual({ ok: false, why: "system", chord: shot(3) });
      expect(addKey(a, shot(7), true)).toEqual({ ok: false, why: "system", chord: shot(3) });
    }
    expect(storage.has(KEYS_KEY)).toBe(false);
    // ⌃⇧⌘ is refused the same way, as its nine reach ⌃⇧⌘3 and ⌃⇧⌘4 (the first of them is named)
    for (const a of ["member", "script"] as const) {
      for (const d of [1, 3, 7, 9]) expect(setKeys(a, [shot(d, { ctrl: true })], true), `${a} ⌃⇧⌘${d}`).toEqual({ ok: false, why: "system", chord: shot(3, { ctrl: true }) });
      expect(addKey(a, shot(7, { ctrl: true }), true)).toEqual({ ok: false, why: "system", chord: shot(3, { ctrl: true }) });
    }
    expect(storage.has(KEYS_KEY)).toBe(false);
    // ⇧ with ⌥ beside ⌘ or ⌃⌘, and ⇧⌃, are not the screenshots; off a Mac nothing is
    expect(setKeys("member", [shot(1, { alt: true })], true)).toEqual({ ok: true });
    expect(setKeys("member", [shot(1, { alt: true, ctrl: true })], true)).toEqual({ ok: true });
    expect(setKeys("member", [c("Digit1", { ctrl: true, shift: true })], true)).toEqual({ ok: true });
    expect(setKeys("script", [shot(1)], false)).toEqual({ ok: true });
    expect(setKeys("script", [shot(1, { ctrl: true })], false)).toEqual({ ok: true });
  });

  it("are refused for the lane switcher on ⌘3 to ⌘5 and on ⌃⌘3 and ⌃⌘4, whose chord with Shift added they are", () => {
    for (const d of [3, 4, 5]) expect(setKeys("lane-switcher", [c(`Digit${d}`, { meta: true })], true), `⌘${d}`).toEqual({ ok: false, why: "system", chord: shot(d) });
    for (const d of [3, 4]) expect(setKeys("lane-switcher", [c(`Digit${d}`, { meta: true, ctrl: true })], true), `⌃⌘${d}`).toEqual({ ok: false, why: "system", chord: shot(d, { ctrl: true }) });
    // ⌃⇧⌘5 is none, so ⌃⌘5 is a key for it
    expect(setKeys("lane-switcher", [c("Digit5", { meta: true, ctrl: true })], true)).toEqual({ ok: true });
  });

  it("are left out of the keys read back, for a family whose nine reach them and for any other action", () => {
    const raw = JSON.stringify({ member: ["Meta+Shift+Digit1"], script: ["Meta+Shift+Digit1"], details: ["Meta+Shift+Digit4"], search: ["Meta+Shift+Digit7"], "lane-switcher": ["Meta+Digit5"] });
    expect(parseKeys(raw, true)).toEqual({ search: [shot(7)] });
    // off a Mac they are keys like any other
    expect(parseKeys(raw, false)).toEqual({ member: [shot(1)], script: [shot(1)], details: [shot(4)], search: [shot(7)], "lane-switcher": [c("Digit5", { meta: true })] });
  });

  it("are left out of the keys read back with Control too, as ⌃⇧⌘3 and ⌃⇧⌘4 (kept as keys before the review of 99c), and ⌃⇧⌘5 is read", () => {
    const raw = JSON.stringify({ member: ["Ctrl+Meta+Shift+Digit1"], script: ["Ctrl+Meta+Shift+Digit1"], details: ["Ctrl+Meta+Shift+Digit3"], graph: ["Ctrl+Meta+Shift+Digit4"], search: ["Ctrl+Meta+Shift+Digit5"], "lane-switcher": ["Ctrl+Meta+Digit4"] });
    expect(parseKeys(raw, true)).toEqual({ search: [shot(5, { ctrl: true })] });
    expect(parseKeys(raw, false)).toEqual({ member: [shot(1, { ctrl: true })], script: [shot(1, { ctrl: true })], details: [shot(3, { ctrl: true })], graph: [shot(4, { ctrl: true })], search: [shot(5, { ctrl: true })], "lane-switcher": [c("Digit4", { meta: true, ctrl: true })] });
    // and a team kept on ⌃⇧⌘ goes back to its default, unless another action has a key in its nine, which then keeps it (point 1 of the review)
    expect(parseKeys(JSON.stringify({ member: ["Ctrl+Meta+Shift+Digit1"], graph: ["Meta+Digit6"] }), true)).toEqual({ graph: [c("Digit6", { meta: true })], member: [] });
    expect(parseKeys(JSON.stringify({ member: ["Ctrl+Meta+Shift+Digit1"], graph: ["Meta+KeyU"] }), true)).toEqual({ graph: [c("KeyU", { meta: true })] });
  });
});
