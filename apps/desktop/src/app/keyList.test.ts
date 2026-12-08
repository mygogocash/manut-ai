// The key sheet's list (item 167d, keyList.ts): every registered action by group as the person has set it, then the fixed keys,
// searched by the words and by the keys shown, and the fixed keys that stay fixed with the reason each is (item 99).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { currentKeys, defaultKeys, forgetKeys, KEYS_KEY, KEY_ACTIONS, setKeys, type Chord } from "./keys";
import { FIXED_WHY, fixedKeys, GROUP_OF, GROUP_WORDS, KEY_GROUPS, sheetGroups } from "./keyList";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
  forgetKeys();
  setLang("en");
});
afterEach(() => setLang("en"));

const c = (code: string, m: Partial<Omit<Chord, "code">> = {}): Chord => ({ meta: false, ctrl: false, alt: false, shift: false, ...m, code });
const rowsOf = (groups: ReturnType<typeof sheetGroups>) => groups.flatMap((g) => g.rows);

describe("the groups", () => {
  it("name a group for every action keys.ts registers, so none is missing from the sheet", () => {
    expect(Object.keys(GROUP_OF).sort()).toEqual([...KEY_ACTIONS].sort());
    for (const a of KEY_ACTIONS) expect(KEY_GROUPS, a).toContain(GROUP_OF[a]);
    for (const g of KEY_GROUPS) expect(GROUP_WORDS[g], g).toMatch(/^keysheet\.group\./);
  });
});

describe("the sheet lists every key", () => {
  it("each registered action once, under its group, in the groups' order, with the keys the person has", () => {
    const groups = sheetGroups(defaultKeys(true), true);
    expect(groups.map((g) => g.group)).toEqual([...KEY_GROUPS]);
    const settable = rowsOf(groups).filter((r) => r.action);
    // every action but Open in its own window, which is listed only while the second window's switch is on (item 163n), and it is off
    expect(settable.map((r) => r.action).sort((a, b) => String(a).localeCompare(String(b)))).toEqual([...KEY_ACTIONS].filter((a) => a !== "open-window").sort((a, b) => a.localeCompare(b)));
    for (const g of groups) for (const r of g.rows) if (r.action) expect(GROUP_OF[r.action], r.id).toBe(g.group);
    const row = (a: string) => settable.find((r) => r.action === a)!;
    expect(row("search").keys).toEqual(["⌘K", "⇧⌘P"]);
    // ⌘N and ⌘⇧O both start a new chat with Manut, and both are listed; a new session is ⌘⇧N (item 301)
    expect(row("new-chat").keys).toEqual(["⌘N", "⇧⌘O"]);
    expect(row("new-session").keys).toEqual(["⇧⌘N"]);
    expect(row("key-sheet").keys).toEqual(["⌘/"]);
    expect(row("key-sheet").label).toBe("Show every shortcut");
    expect(row("nav-back")).toMatchObject({ label: "Go back", keys: ["⌘["] });
    expect(row("nav-forward")).toMatchObject({ label: "Go forward", keys: ["⌘]"] });
    expect(GROUP_OF["nav-back"]).toBe("go");
    expect(GROUP_OF["nav-forward"]).toBe("go");
    expect(row("lane-switcher")).toMatchObject({ label: "Switch lanes", keys: ["⌥⌘L"] });
    expect(GROUP_OF["lane-switcher"]).toBe("go");
  });

  it("lists the team's nine, the scripts' nine and Stop as keys the person can set, a family as its first key and its last", () => {
    const rows = rowsOf(sheetGroups(defaultKeys(true), true)).filter((r) => r.action);
    const row = (a: string) => rows.find((r) => r.action === a)!;
    expect(row("member")).toMatchObject({ label: "Open team member 1 to 9", keys: ["⌘1 … ⌘9"] });
    expect(row("script")).toMatchObject({ keys: ["⌃1 … ⌃9"] });
    expect(row("stop")).toMatchObject({ label: "Stop the running answer", keys: ["Esc"] });
    expect(GROUP_OF.member).toBe("go");
    expect(GROUP_OF.script).toBe("terminals");
    expect(GROUP_OF.stop).toBe("chat");
    const off = rowsOf(sheetGroups(defaultKeys(false), false)).filter((r) => r.action);
    expect(off.find((r) => r.action === "member")!.keys).toEqual(["Ctrl+1 … Ctrl+9"]);
    expect(off.find((r) => r.action === "script")!.keys).toEqual(["Ctrl+1 … Ctrl+9"]);
    // a family the person set is written with the modifiers they chose
    expect(setKeys("member", [c("Digit4", { meta: true, alt: true })], true)).toEqual({ ok: true });
    expect(rowsOf(sheetGroups(currentKeys(true), true)).find((r) => r.action === "member")!.keys).toEqual(["⌥⌘1 … ⌥⌘9"]);
  });

  it("is drawn for the keyboard: Ctrl+K, Ctrl+Shift+P and Ctrl+Shift+S off a Mac", () => {
    const rows = rowsOf(sheetGroups(defaultKeys(false), false));
    expect(rows.find((r) => r.action === "search")!.keys).toEqual(["Ctrl+K", "Ctrl+Shift+P"]);
    expect(rows.find((r) => r.action === "sidebar")!.keys).toEqual(["Ctrl+Shift+S"]);
    expect(rows.find((r) => r.action === "lane-switcher")).toMatchObject({ label: "Switch lanes", keys: [] });
  });

  it("lists the key the person set, not the default, and None for an action they gave no key", () => {
    setKeys("details", [c("KeyB", { meta: true })], true);
    storage.set(KEYS_KEY, JSON.stringify({ ...JSON.parse(storage.get(KEYS_KEY)!), find: [] }));
    forgetKeys();
    const rows = rowsOf(sheetGroups(currentKeys(true), true));
    expect(rows.find((r) => r.action === "details")!.keys).toEqual(["⌘B"]);
    expect(rows.find((r) => r.action === "find")!.keys).toEqual([]);
  });

  it("shows both saved navigation keys under Go to, and no key after one is disabled", () => {
    expect(setKeys("nav-back", [c("KeyU", { meta: true, shift: true })], true)).toEqual({ ok: true });
    expect(setKeys("nav-forward", [c("KeyY", { meta: true, shift: true })], true)).toEqual({ ok: true });
    forgetKeys();
    const go = sheetGroups(currentKeys(true), true).find((g) => g.group === "go")!;
    expect(go.rows.find((r) => r.action === "nav-back")!.keys).toEqual(["⇧⌘U"]);
    expect(go.rows.find((r) => r.action === "nav-forward")!.keys).toEqual(["⇧⌘Y"]);
    expect(setKeys("nav-back", [], true)).toEqual({ ok: true });
    const rows = rowsOf(sheetGroups(currentKeys(true), true));
    expect(rows.find((r) => r.action === "nav-back")!.keys).toEqual([]);
  });

  it("lists the fixed keys after the settable ones of their group, with no action to change", () => {
    const groups = sheetGroups(defaultKeys(true), true);
    const fixed = rowsOf(groups).filter((r) => !r.action);
    // a card's 1, 2 and 3, and the terminal's own: all of the fixed rows, each with why it is fixed
    expect(fixed.map((r) => r.keys[0]).sort()).toEqual(fixedKeys(true).map((k) => k.keys).sort());
    for (const r of fixed) expect(Object.keys(FIXED_WHY), r.id).toContain(r.why);
    const chat = groups.find((g) => g.group === "chat")!.rows;
    expect(chat.map((r) => r.keys[0])).toContain("1 · 2 · 3");
    // Esc is Stop's key now, which the person can set: a settable row, not a fixed one
    expect(chat.find((r) => r.keys[0] === "Esc")).toMatchObject({ action: "stop" });
    // a group lists what is settable first
    for (const g of groups) {
      const firstFixed = g.rows.findIndex((r) => !r.action);
      if (firstFixed >= 0) expect(g.rows.slice(firstFixed).every((r) => !r.action), g.group).toBe(true);
    }
    // the two splits are keys the person can set, for the panel's terminals and a session's alike
    const terminals = groups.find((g) => g.group === "terminals")!.rows;
    expect(terminals.find((r) => r.id === "key:terminal-split-right")!.keys).toEqual(["⌘D"]);
    expect(terminals.find((r) => r.id === "key:terminal-split-down")!.keys).toEqual(["⇧⌘D"]);
  });

  it("has a row id for each key that is its own", () => {
    const ids = rowsOf(sheetGroups(defaultKeys(true), true)).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("speaks the app's language", () => {
    setLang("ja");
    const groups = sheetGroups(defaultKeys(true), true);
    expect(rowsOf(groups).find((r) => r.action === "settings")!.label).toBe("設定");
  });
});

describe("the sheet's search", () => {
  const all = sheetGroups(defaultKeys(true), true);
  const ids = (q: string) => rowsOf(sheetGroups(defaultKeys(true), true, q)).map((r) => r.id);

  it("keeps every row for nothing typed, and drops the groups with no row left", () => {
    expect(rowsOf(sheetGroups(defaultKeys(true), true, "  ")).length).toBe(rowsOf(all).length);
    const found = sheetGroups(defaultKeys(true), true, "find in a chat");
    expect(found.map((g) => g.group)).toEqual(["chat"]);
    expect(found[0]!.rows.map((r) => r.action)).toEqual(["find"]);
  });

  it("finds by the words shown, every word in any order and in any case", () => {
    expect(ids("TERMINAL panel bottom")).toEqual(["key:terminal"]);
    expect(ids("shortcut every")).toEqual(["key:key-sheet"]);
    const terminal = ids("terminal");
    expect(terminal).toContain("key:terminal");
    expect(terminal).toContain("fixed:key.termFont");
    expect(terminal).not.toContain("key:search");
  });

  it("finds by the keys shown, as the person reads them", () => {
    expect(ids("⇧⌘S")).toEqual(["key:sidebar"]);
    // ⌘K is the palette's, and the terminal's own Clear
    expect(ids("⌘K").sort()).toEqual(["fixed:key.termClear", "key:search"]);
  });

  it("says nothing is found with no group at all", () => {
    expect(sheetGroups(defaultKeys(true), true, "zzzzzz")).toEqual([]);
  });
});

describe("the keys that stay fixed", () => {
  it("are the terminal's own and a card's, as the page lists them, for a Mac and for the others", () => {
    expect(fixedKeys(true).map((k) => [k.keys, k.what, k.why])).toEqual([
      ["⌘W", "key.closePane", "window"],
      ["⌘⌥ ←↑↓→", "key.focusPane", "terminal"],
      ["⌘] · ⌘[", "key.stepPane", "terminal"],
      ["⌘⇧⌥ ←↑↓→", "key.movePane", "terminal"],
      ["⌘⇧↩", "key.zoomPane", "terminal"],
      ["⌘⌃=", "key.equalizePanes", "terminal"],
      ["⌘= · ⌘- · ⌘0", "key.termFont", "terminal"],
      ["⌘← · ⌘→ · ⌘⌫ · ⌘⌦", "key.termLine", "terminal"],
      ["⌥← · ⌥→", "key.termWord", "terminal"],
      ["⌘K", "key.termClear", "terminal"],
      ["⌘Home · ⌘End", "key.termScroll", "terminal"],
      ["⌘⇧C", "key.copyLink", "terminal"],
      ["Return", "key.shellReturn", "terminal"],
      ["1 · 2 · 3", "key.cardKeys", "card"],
    ]);
    expect(fixedKeys(false).map((k) => [k.keys, k.what, k.why])).toEqual([
      ["Ctrl+Shift+W", "key.closePane", "terminal"],
      ["Ctrl+Alt+ ←↑↓→", "key.focusPane", "terminal"],
      ["Ctrl+Tab · Ctrl+Shift+Tab", "key.stepPane", "terminal"],
      ["Ctrl+Alt+Shift+ ←↑↓→", "key.movePane", "terminal"],
      ["Ctrl+Shift+Enter", "key.zoomPane", "terminal"],
      ["Ctrl+Alt+=", "key.equalizePanes", "terminal"],
      ["Ctrl+= · Ctrl+- · Ctrl+0", "key.termFont", "terminal"],
      ["Ctrl+Shift+C · Ctrl+Shift+V · Ctrl+Insert · Shift+Insert", "key.termCopyPaste", "terminal"],
      ["Ctrl+Home · Ctrl+End", "key.termScroll", "terminal"],
      ["Alt+Shift+C", "key.copyLink", "terminal"],
      ["Enter", "key.shellReturn", "terminal"],
      ["1 · 2 · 3", "key.cardKeys", "card"],
    ]);
  });

  it("leave an approval card's 1, 2 and 3 to the card: listed, never an action the app can take", () => {
    expect(fixedKeys(true).find((k) => k.what === "key.cardKeys")).toMatchObject({ group: "chat", why: "card" });
    // a bare digit is never a key the app takes: an action's key on a digit always holds ⌘, Ctrl or ⌥ (the team's and the scripts' nine)
    for (const mac of [true, false]) for (const a of KEY_ACTIONS) for (const ch of defaultKeys(mac)[a]) if (/^Digit[0-9]$/.test(ch.code)) expect(ch.meta || ch.ctrl || ch.alt, a).toBe(true);
  });

  it("give every reason its words", () => {
    for (const why of Object.keys(FIXED_WHY) as (keyof typeof FIXED_WHY)[]) expect(FIXED_WHY[why]).toBe(`key.fixed.${why}`);
  });
});
