// Settings › Shortcuts (item 99), drawn from props with react-dom/server: every action's row with its keys and what each state shows
// (changed, none, waiting for a key, refused, done), the fixed keys with why they are, and what a key pressed while a row waits comes
// to (`recordPress`, which sets the key). The keys themselves are app/keys.test.ts's; the page in the app is e2e/keys.spec.ts's.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { currentKeys, defaultKeys, forgetKeys, KEYS_KEY, resetKeys, setKeys, type Chord, type KeyAction } from "../app/keys";
import { fixedKeys, listedKeyActions, sheetGroups } from "../app/keyList";
import { EVERYDAY_PAGES } from "./pages";
import { leavesToButton, recordPress, refusalWords, ShortcutsView, type Note, type Recording, type ShortcutsViewProps } from "./ShortcutsPage";
import { withoutTags } from "../withoutTags";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
  forgetKeys();
  setLang("en");
});
afterEach(() => setLang("en"));

const c = (code: string, m: Partial<Omit<Chord, "code">> = {}): Chord => ({ meta: false, ctrl: false, alt: false, shift: false, ...m, code });
const press = (key: string, code: string | undefined, m: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m });

function props(over: Partial<ShortcutsViewProps> = {}): ShortcutsViewProps {
  const mac = over.mac ?? true;
  const keys = over.keys ?? defaultKeys(mac);
  return { groups: sheetGroups(keys, mac), keys, defaults: defaultKeys(mac), mac, recording: null, note: null, onChange: () => {}, onAdd: () => {}, onRemove: () => {}, onReset: () => {}, onResetAll: () => {}, onTake: () => {}, onSheet: () => {}, ...over };
}
const draw = (over: Partial<ShortcutsViewProps> = {}) => renderToString(createElement(ShortcutsView, props(over)));
/** The html of one action's row, up to the next row. */
const rowOf = (html: string, action: KeyAction) => {
  const at = html.indexOf(`data-testid="keys-${action}"`);
  expect(at, action).toBeGreaterThan(0);
  const start = html.lastIndexOf('<div class="st-row"', at);
  const end = html.indexOf('<div class="st-row"', at);
  return html.slice(start, end < 0 ? undefined : end);
};
const text = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("the page", () => {
  it("is one of Settings' everyday pages, in the You group right after General and Appearance", () => {
    expect(EVERYDAY_PAGES.map((p) => p.id).slice(0, 3)).toEqual(["general", "appearance", "shortcuts"]);
    expect(EVERYDAY_PAGES[2]).toMatchObject({ label: "set.shortcuts", icon: "keyboard", group: "you" });
  });

  it("lists every action the person can set, by group, and says where their keys are kept", () => {
    const html = draw();
    for (const a of listedKeyActions()) expect(html, a).toContain(`data-testid="keys-${a}"`);
    // Open in its own window is listed only while the second window's switch is on (item 163n), and it is off
    expect(html).not.toContain('data-testid="keys-open-window"');
    for (const g of ["go", "chat", "panels", "terminals", "help"]) expect(html, g).toContain(`data-testid="keys-group-${g}"`);
    expect(text(html)).toContain("Press Change and then the keys you want. Your shortcuts are kept on this Mac only.");
    expect(html.indexOf("keys-group-go")).toBeLessThan(html.indexOf("keys-group-chat"));
    expect(rowOf(html, "search")).toContain("⌘K");
    // ⌘N and ⌘⇧O both begin as New chat, each its own key with a mark to remove it; the new session is ⌘⇧N, on the Code page (item 301)
    const chat = rowOf(html, "new-chat");
    expect(chat).toContain("⌘N");
    expect(chat).toContain("⇧⌘O");
    expect(chat.match(/data-testid="keys-remove"/g)).toHaveLength(2);
    expect(rowOf(html, "new-session")).toContain("⇧⌘N");
  });

  it("draws the team's nine, the scripts' nine and Stop as rows to set, a family with its note and no Add", () => {
    const html = draw();
    const member = rowOf(html, "member");
    expect(text(member)).toContain("Open team member 1 to 9");
    expect(text(member)).toContain("⌘1 … ⌘9");
    // on a Mac the note says ⌥ alone will not do, as it types a character there (99c); elsewhere it is as it was
    expect(text(member)).toContain("Choose what to hold. It needs ⌘ or ⌃, since ⌥ alone types a character on a Mac. The numbers 1 to 9 stay as they are.");
    expect(text(rowOf(draw({ mac: false }), "member"))).toContain("Choose what to hold; the numbers 1 to 9 stay as they are.");
    expect(text(rowOf(draw({ mac: false }), "script"))).not.toContain("⌥ alone");
    expect(rowOf(html, "script")).toContain("Choose what to hold. It needs ⌘ or ⌃");
    expect(member).not.toContain('data-testid="keys-add"');
    expect(rowOf(html, "script")).toContain("⌃1 … ⌃9");
    const stop = rowOf(html, "stop");
    expect(text(stop)).toContain("Stop the running answer");
    expect(text(stop)).toContain("Esc");
    expect(text(stop)).toContain("A menu, field or dialog that is open takes Esc first. Esc does not stop a turn that waits for your answer: it moves to the question. Reset brings Esc back.");
  });

  it("lists the fixed keys with a Fixed tag and why, and no key to change", () => {
    const html = draw();
    const fixed = fixedKeys(true);
    for (const k of fixed) expect(text(html), k.what).toContain(k.keys);
    expect(html.match(/data-testid="keys-fixed"/g)).toHaveLength(fixed.length);
    expect(html.match(/class="st-tag">Fixed</g)).toHaveLength(fixed.length);
    expect(text(html)).toContain("An approval's keys stay where its card says they are, so nothing is allowed by a key you did not mean.");
    expect(text(html)).toContain("The window's own menu takes this key, so it stays as it is.");
    expect(text(html)).toContain("Works inside a terminal, where programs read keys too, so these stay as they are.");
    // a fixed row has no Change: only the rows of the actions do
    expect(html.match(/data-testid="keys-change"/g)).toHaveLength(listedKeyActions().length);
  });

  it("is drawn for the keyboard: Ctrl and Alt off a Mac, with the fixed keys written for it", () => {
    const html = draw({ mac: false });
    expect(rowOf(html, "search")).toContain("Ctrl+K");
    expect(rowOf(html, "member")).toContain("Ctrl+1 … Ctrl+9");
    expect(text(html)).toContain("Ctrl+Shift+W");
    // no default for the lane switcher off a Mac
    const none = rowOf(html, "lane-switcher");
    expect(none).toContain(">None<");
    expect(none).toContain(">Set a key<");
    expect(none).not.toContain('data-testid="keys-add"');
    expect(none).not.toContain('data-testid="keys-remove"');
  });
});

describe("a row", () => {
  it("offers Reset, with what it brings back, only once the keys are not the defaults, and Reset all with it", () => {
    expect(draw()).not.toContain('data-testid="keys-reset"');
    expect(draw()).not.toContain("keys-reset-all");
    setKeys("details", [c("KeyB", { meta: true })], true);
    const html = draw({ keys: currentKeys(true) });
    const row = rowOf(html, "details");
    expect(row).toContain("⌘B");
    expect(row).toContain('data-changed="true"');
    expect(row).toContain('data-testid="keys-reset"');
    expect(row).toContain('title="⌘."');
    expect(rowOf(html, "search")).not.toContain("keys-reset");
    expect(html).toContain('data-testid="keys-reset-all"');
    expect(html).toContain("Reset all shortcuts");
  });

  it("offers Add while it has fewer than four keys, and not once it has four or none", () => {
    expect(rowOf(draw(), "details")).toContain('data-testid="keys-add"');
    const four = { ...defaultKeys(true), details: ["KeyB", "KeyU", "KeyI", "KeyO"].map((k) => c(k, { meta: true })) };
    expect(rowOf(draw({ keys: four }), "details")).not.toContain('data-testid="keys-add"');
    const none = { ...defaultKeys(true), details: [] };
    const row = rowOf(draw({ keys: none }), "details");
    expect(row).toContain(">None<");
    expect(row).toContain(">Set a key<");
    expect(row).not.toContain('data-testid="keys-add"');
  });

  it("says what it waits for, and Cancel on the button that was pressed", () => {
    const change: Recording = { action: "details", add: false };
    const waiting = rowOf(draw({ recording: change }), "details");
    expect(waiting).toContain("Press the new keys. Esc cancels.");
    expect(waiting).toContain(">Cancel<");
    expect(waiting).not.toContain('data-testid="keys-reset"');
    // the other rows go on as they were
    expect(rowOf(draw({ recording: change }), "search")).not.toContain("keys-wait");
    const add = rowOf(draw({ recording: { action: "details", add: true } }), "details");
    expect(add).toContain("Press the extra key. Esc cancels.");
    expect(add.match(/>Cancel</g)).toHaveLength(1);
    expect(add).toContain(">Change<");
  });

  it("says why a key was refused under the row, and offers it here instead when that can be done", () => {
    const refused: Note = { action: "details", kind: "refused", text: "⌘K is already used for Command palette: go anywhere, do anything.", take: c("KeyK", { meta: true }) };
    const row = rowOf(draw({ note: refused }), "details");
    expect(row).toContain('role="alert"');
    expect(row).toContain("⌘K is already used for Command palette");
    expect(row).toContain('data-testid="keys-take"');
    expect(row).toContain("Use it here instead");
    const plain = rowOf(draw({ note: { action: "details", kind: "refused", text: "⌘Q belongs to macOS or the window." } }), "details");
    expect(plain).toContain("⌘Q belongs to macOS or the window.");
    expect(plain).not.toContain("keys-take");
    // under its own row only
    expect(rowOf(draw({ note: refused }), "search")).not.toContain("keys-refused");
  });

  it("says what using a key here instead did, as a status", () => {
    const done: Note = { action: "details", kind: "done", text: "⌘K is now for this, and no longer for Command palette: go anywhere, do anything." };
    const row = rowOf(draw({ note: done }), "details");
    expect(row).toContain('role="status"');
    expect(row).toContain('data-testid="keys-done"');
    expect(row).toContain("no longer for Command palette");
  });

  it("names the action in the words of the language shown", () => {
    setLang("ja");
    expect(text(rowOf(draw(), "settings"))).toContain("設定");
    expect(text(draw())).toContain("固定");
    setLang("zh");
    expect(text(draw())).toContain("快捷键");
  });
});

describe("a key pressed while a row waits", () => {
  const change = (action: KeyAction): Recording => ({ action, add: false });
  const add = (action: KeyAction): Recording => ({ action, add: true });

  it("is Esc to cancel, and a lone modifier to wait on", () => {
    expect(recordPress(change("details"), press("Escape", "Escape"), true)).toEqual({ to: "cancel" });
    expect(recordPress(change("details"), press("Meta", "MetaLeft", { metaKey: true }), true)).toEqual({ to: "keep" });
    expect(recordPress(change("details"), press("Shift", "ShiftLeft", { shiftKey: true }), true)).toEqual({ to: "keep" });
    // Esc with a modifier is not a cancel, and not a key either: the system's, so it is refused with why (99c)
    expect(recordPress(change("stop"), press("Escape", "Escape", { metaKey: true }), true)).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "⌘Esc belongs to macOS or the window." } });
    expect(recordPress(change("stop"), press("Escape", "Escape", { metaKey: true, altKey: true }), true)).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "⌥⌘Esc belongs to macOS or the window." } });
    expect(recordPress(change("stop"), press("Escape", "Escape", { ctrlKey: true }), false)).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "Ctrl+Esc belongs to macOS or the window." } });
    expect(recordPress(change("stop"), press("Escape", "Escape", { altKey: true }), false)).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "Alt+Esc belongs to macOS or the window." } });
    // and for another action, with nothing to take
    expect(recordPress(change("details"), press("Escape", "Escape", { ctrlKey: true }), true)).toMatchObject({ to: "refused", note: { action: "details", text: "⌃Esc belongs to macOS or the window." } });
    expect(currentKeys(true).stop).toEqual(defaultKeys(true).stop);
    expect(storage.has(KEYS_KEY)).toBe(false);
    // while a bare Esc is still the cancel, whatever the row
    for (const a of ["stop", "member", "script"] as const) expect(recordPress(change(a), press("Escape", "Escape"), true), a).toEqual({ to: "cancel" });
  });

  it("sets the key, replacing the ones the action has, or adds it beside them", () => {
    expect(recordPress(change("new-session"), press("b", "KeyB", { metaKey: true }), true)).toEqual({ to: "done" });
    expect(currentKeys(true)["new-session"]).toEqual([c("KeyB", { meta: true })]);
    expect(recordPress(add("new-session"), press("u", "KeyU", { metaKey: true }), true)).toEqual({ to: "done" });
    expect(currentKeys(true)["new-session"]).toEqual([c("KeyB", { meta: true }), c("KeyU", { meta: true })]);
    expect(JSON.parse(storage.get(KEYS_KEY)!)).toEqual({ "new-session": ["Meta+KeyB", "Meta+KeyU"] });
  });

  it("says a bare key is not enough, and an F key alone is", () => {
    const out = recordPress(change("details"), press("b", "KeyB"), true);
    // on a Mac ⌥ alone is no way to hold a key for any action (item 99d), so the page does not ask for it
    expect(out).toMatchObject({ to: "refused", note: { action: "details", kind: "refused", text: "Hold ⌘ or ⌃ with a key." } });
    expect(recordPress(change("details"), press("b", "KeyB"), false)).toMatchObject({ note: { text: "Hold Ctrl or Alt with a key." } });
    expect(recordPress(change("details"), press("F6", "F6"), true)).toEqual({ to: "done" });
  });

  it("refuses a key macOS or text editing keeps, saying why, with nothing to take", () => {
    expect(recordPress(change("details"), press("q", "KeyQ", { metaKey: true }), true)).toEqual({ to: "refused", note: { action: "details", kind: "refused", text: "⌘Q belongs to macOS or the window." } });
    expect(recordPress(change("details"), press("c", "KeyC", { metaKey: true }), true)).toMatchObject({ note: { text: "⌘C is for editing text." } });
    expect(currentKeys(true).details).toEqual(defaultKeys(true).details);
  });

  it("refuses a key another action has, naming it, and offers to use it here instead", () => {
    const out = recordPress(change("details"), press("k", "KeyK", { metaKey: true }), true);
    expect(out).toEqual({ to: "refused", note: { action: "details", kind: "refused", text: "⌘K is already used for Command palette: go anywhere, do anything.", take: c("KeyK", { meta: true }) } });
    expect(currentKeys(true).search).toEqual(defaultKeys(true).search);
  });

  it("does not offer a family's key to another action, or any key to a family", () => {
    // ⌘3 is one of the team's nine: named, and not to be taken from the family
    const member = recordPress(change("details"), press("3", "Digit3", { metaKey: true }), true);
    expect(member).toEqual({ to: "refused", note: { action: "details", kind: "refused", text: "⌘3 is already used for Open team member 1 to 9." } });
    // a family asking for a key another action has
    const family = recordPress(change("member"), press("k", "KeyK", { altKey: true, metaKey: true }), true);
    expect(family).toMatchObject({ to: "refused", note: { text: "Hold ⌘ or ⌃ and press a number from 1 to 9." } });
    // ⌘⌥ and a number: ⌥ alone would type a character on a Mac (below)
    expect(recordPress(change("member"), press("4", "Digit4", { altKey: true, metaKey: true }), true)).toEqual({ to: "done" });
    expect(currentKeys(true).member).toEqual([c("Digit1", { meta: true, alt: true })]);
    // and ⌥⌘4 is the family's now: a plain action cannot have it, nor offer to take it
    expect(recordPress(change("details"), press("4", "Digit4", { altKey: true, metaKey: true }), true)).toEqual({ to: "refused", note: { action: "details", kind: "refused", text: "⌥⌘4 is already used for Open team member 1 to 9." } });
  });

  it("refuses ⌥ with no ⌘ or ⌃ for the team's nine and the scripts' nine on a Mac, saying why, and keeps what they had (99c)", () => {
    const text = "⌥4 types a character on a Mac. Hold ⌘ or ⌃ as well.";
    expect(recordPress(change("member"), press("4", "Digit4", { altKey: true }), true)).toEqual({ to: "refused", note: { action: "member", kind: "refused", text } });
    expect(recordPress(change("script"), press("4", "Digit4", { altKey: true }), true)).toEqual({ to: "refused", note: { action: "script", kind: "refused", text } });
    expect(recordPress(change("member"), press("£", "Digit3", { altKey: true, shiftKey: true }), true)).toEqual({ to: "refused", note: { action: "member", kind: "refused", text: "⌥⇧3 types a character on a Mac. Hold ⌘ or ⌃ as well." } });
    expect(storage.has(KEYS_KEY)).toBe(false);
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
    // it is a Mac's rule: off a Mac Alt and a number is a key
    expect(recordPress(change("member"), press("4", "Digit4", { altKey: true }), false)).toEqual({ to: "done" });
  });

  it("refuses ⌥ with no ⌘ or ⌃ for any other action on a Mac too, with the same words, and keeps the key it had: Details on ⌥E would stop é being typed (item 99d)", () => {
    const text = "⌥E types a character on a Mac. Hold ⌘ or ⌃ as well.";
    expect(recordPress(change("details"), press("é", "KeyE", { altKey: true }), true)).toEqual({ to: "refused", note: { action: "details", kind: "refused", text } });
    // Add a key beside the ones it has is told the same way, and ⇧⌥ too
    expect(recordPress(add("search"), press("E", "KeyE", { altKey: true }), true)).toEqual({ to: "refused", note: { action: "search", kind: "refused", text } });
    expect(recordPress(change("stop"), press("Ø", "KeyO", { altKey: true, shiftKey: true }), true)).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "⌥⇧O types a character on a Mac. Hold ⌘ or ⌃ as well." } });
    expect(storage.has(KEYS_KEY)).toBe(false);
    expect(currentKeys(true).details).toEqual(defaultKeys(true).details);
    // nothing is offered to take, the key being nobody's
    expect(recordPress(change("details"), press("é", "KeyE", { altKey: true }), true)).not.toHaveProperty("note.take");
    // off a Mac it is a key, and ⌘ or ⌃ beside the ⌥ is one on a Mac, which types nothing
    expect(recordPress(change("details"), press("e", "KeyE", { altKey: true }), false)).toEqual({ to: "done" });
    expect(recordPress(change("search"), press("j", "KeyJ", { altKey: true, metaKey: true }), true)).toEqual({ to: "done" });
    // an F key, Enter or an arrow types nothing, so ⌥ alone with one is a key as it was (⌥F9 is the pane split's default off a Mac)
    expect(recordPress(change("stop"), press("F9", "F9", { altKey: true }), true)).toEqual({ to: "done" });
  });

  it("refuses ⇧⌘ for the team's nine and the scripts' nine on a Mac, naming the screenshot key that is one of them, and for another action just the key (99c)", () => {
    const shared = "⇧⌘3 belongs to macOS or the window, and this action uses it too.";
    for (const a of ["member", "script"] as const) {
      // another digit than the screenshot's: the one of the nine that is kept is named, which the person did not press
      for (const d of ["1", "7", "9"]) expect(recordPress(change(a), press(d, `Digit${d}`, { metaKey: true, shiftKey: true }), true), `${a} ${d}`).toEqual({ to: "refused", note: { action: a, kind: "refused", text: shared } });
      // the screenshot's own digit is the key that was pressed, so it is told as any key the system keeps
      expect(recordPress(change(a), press("3", "Digit3", { metaKey: true, shiftKey: true }), true), a).toEqual({ to: "refused", note: { action: a, kind: "refused", text: "⇧⌘3 belongs to macOS or the window." } });
    }
    expect(recordPress(change("details"), press("4", "Digit4", { metaKey: true, shiftKey: true }), true)).toEqual({ to: "refused", note: { action: "details", kind: "refused", text: "⇧⌘4 belongs to macOS or the window." } });
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
    // ⇧⌘7 is no screenshot: another action may have it on a Mac, and off a Mac nothing keeps ⇧⌘3 to ⇧⌘5
    expect(recordPress(change("details"), press("7", "Digit7", { metaKey: true, shiftKey: true }), true)).toEqual({ to: "done" });
    resetKeys();
    expect(recordPress(change("member"), press("7", "Digit7", { metaKey: true, shiftKey: true }), false)).toEqual({ to: "done" });
    // a key kept, and not the one pressed, is worded with the key that is kept, and in every language
    expect(refusalWords({ ok: false, why: "system", chord: c("Digit3", { meta: true, shift: true }) }, c("Digit1", { meta: true, shift: true }), true)).toBe(shared);
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const words = refusalWords({ ok: false, why: "system", chord: c("Digit3", { meta: true, shift: true }) }, c("Digit1", { meta: true, shift: true }), true);
      expect(words, lang).toContain("⇧⌘3");
      expect(words, lang).not.toBe(shared);
    }
  });

  it("refuses ⌃⇧⌘ the same way, which copies a screenshot to the clipboard: the family names ⌃⇧⌘3, another action ⌃⇧⌘3 or ⌃⇧⌘4 and not ⌃⇧⌘5 (99c)", () => {
    const held = { ctrlKey: true, metaKey: true, shiftKey: true };
    for (const a of ["member", "script"] as const) {
      for (const d of ["1", "7", "9"]) expect(recordPress(change(a), press(d, `Digit${d}`, held), true), `${a} ${d}`).toEqual({ to: "refused", note: { action: a, kind: "refused", text: "⌃⇧⌘3 belongs to macOS or the window, and this action uses it too." } });
    }
    for (const d of ["3", "4"]) expect(recordPress(change("details"), press(d, `Digit${d}`, held), true), d).toEqual({ to: "refused", note: { action: "details", kind: "refused", text: `⌃⇧⌘${d} belongs to macOS or the window.` } });
    expect(currentKeys(true).member).toEqual(defaultKeys(true).member);
    // ⌃⇧⌘5 is none of macOS's, and off a Mac nothing is
    expect(recordPress(change("details"), press("5", "Digit5", held), true)).toEqual({ to: "done" });
    expect(recordPress(change("search"), press("3", "Digit3", held), false)).toEqual({ to: "done" });
  });

  it("asks for ⌘ or ⌃ on a Mac when no modifier was held, for a family and for any other action alike, since ⌥ alone is a key for none (99c, 99d)", () => {
    expect(recordPress(change("member"), press("4", "Digit4"), true)).toMatchObject({ note: { text: "Hold ⌘ or ⌃ with a key." } });
    expect(recordPress(change("script"), press("4", "Digit4"), true)).toMatchObject({ note: { text: "Hold ⌘ or ⌃ with a key." } });
    expect(recordPress(change("details"), press("4", "Digit4"), true)).toMatchObject({ note: { text: "Hold ⌘ or ⌃ with a key." } });
    expect(recordPress(change("member"), press("4", "Digit4"), false)).toMatchObject({ note: { text: "Hold Ctrl or Alt with a key." } });
    expect(recordPress(change("details"), press("4", "Digit4"), false)).toMatchObject({ note: { text: "Hold Ctrl or Alt with a key." } });
  });

  it("says in Japanese that one of the keys named is held, with いずれか, which reads right with two keys as with three (the review of 99c)", () => {
    setLang("ja");
    expect(recordPress(change("member"), press("4", "Digit4"), true)).toMatchObject({ note: { text: "⌘、⌃ のいずれかを押しながらキーを押してください。" } });
    expect(recordPress(change("details"), press("4", "Digit4"), true)).toMatchObject({ note: { text: "⌘、⌃ のいずれかを押しながらキーを押してください。" } });
    expect(recordPress(change("details"), press("4", "Digit4"), false)).toMatchObject({ note: { text: "Ctrl、Alt のいずれかを押しながらキーを押してください。" } });
    // the line for a family's digit, which the page shows when the key pressed was not a digit
    expect(t("key.needsDigit", { mods: "⌘、⌃" })).toBe("⌘、⌃ のいずれかを押しながら 1〜9 の数字キーを押してください。");
    // the sentence that asks for one of the keys to be given up first is another, and keeps どれか
    expect(t("key.limit", { n: 4 })).toContain("どれか");
  });

  it("says the most keys an action can have, when one more is added", () => {
    for (const k of ["KeyB", "KeyU", "KeyI"]) recordPress(add("details"), press(k.slice(3).toLowerCase(), k, { metaKey: true }), true);
    expect(currentKeys(true).details).toHaveLength(4);
    expect(recordPress(add("details"), press("o", "KeyO", { metaKey: true }), true)).toMatchObject({ to: "refused", note: { text: "An action can have 4 keys at most. Remove one first." } });
  });

  it("words every refusal", () => {
    expect(refusalWords({ ok: false, why: "system" }, c("KeyQ", { meta: true }), true)).toBe("⌘Q belongs to macOS or the window.");
    expect(refusalWords({ ok: false, why: "editing" }, c("KeyC", { meta: true }), true)).toBe("⌘C is for editing text.");
    expect(refusalWords({ ok: false, why: "taken", by: "search" }, c("KeyK", { ctrl: true }), false)).toBe("Ctrl+K is already used for Command palette: go anywhere, do anything.");
    expect(refusalWords({ ok: false, why: "count" }, c("KeyK"), true)).toBe("An action can have 4 keys at most. Remove one first.");
    expect(refusalWords({ ok: false, why: "digit" }, c("KeyK"), false)).toBe("Hold Ctrl or Alt and press a number from 1 to 9.");
    expect(refusalWords({ ok: false, why: "digit" }, c("KeyK"), true)).toBe("Hold ⌘ or ⌃ and press a number from 1 to 9.");
    expect(refusalWords({ ok: false, why: "types" }, c("Digit3", { alt: true }), true)).toBe("⌥3 types a character on a Mac. Hold ⌘ or ⌃ as well.");
  });

  it("words the modifiers a refusal names, and the ⌥ refusal, in every language, with no English \"or\" left in a Japanese, Korean or Chinese sentence (99c)", () => {
    const types = () => refusalWords({ ok: false, why: "types" }, c("Digit3", { alt: true }), true);
    const said = (o: ReturnType<typeof recordPress>) => (o.to === "refused" ? o.note.text : "");
    const english = types();
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      for (const mac of [true, false]) {
        const words = [refusalWords({ ok: false, why: "digit" }, c("KeyK"), mac), said(recordPress({ action: "details", add: false }, press("b", "KeyB"), mac)), said(recordPress({ action: "member", add: false }, press("b", "KeyB"), mac))];
        for (const w of words) {
          expect(w, `${lang} mac=${mac}`).not.toBe("");
          expect(w, `${lang} mac=${mac}`).not.toMatch(/\bor\b/);
        }
      }
      expect(types(), lang).toContain("⌥3");
      expect(types(), lang).not.toBe(english);
    }
  });
});

describe("review findings on PR 129 (item 99)", () => {
  const change = (action: KeyAction): Recording => ({ action, add: false });
  const button = { closest: (sel: string) => (sel === "button" ? {} : null) } as unknown as EventTarget;
  const field = { closest: () => null } as unknown as EventTarget;
  const key = (k: string, m: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}, target: EventTarget | null = button) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target, ...m });

  it("leaves an unmodified Enter or Space to the button that has the focus, so Use it here instead can be pressed from the keyboard", () => {
    expect(leavesToButton(key("Enter"))).toBe(true);
    expect(leavesToButton(key(" "))).toBe(true);
    // not on the page itself, where no button waits for it
    expect(leavesToButton(key("Enter", {}, field))).toBe(false);
    expect(leavesToButton(key("Enter", {}, null))).toBe(false);
  });

  it("still takes a modified Enter or Space, and every other key, as the key being set", () => {
    for (const m of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) {
      expect(leavesToButton(key("Enter", m)), JSON.stringify(m)).toBe(false);
      expect(leavesToButton(key(" ", m)), JSON.stringify(m)).toBe(false);
    }
    expect(leavesToButton(key("k"))).toBe(false);
    expect(leavesToButton(key("Escape"))).toBe(false);
    // and ⌘Enter is a key that can be set: it reaches `recordPress`
    expect(recordPress(change("details"), press("Enter", "Enter", { metaKey: true }), true)).toEqual({ to: "done" });
    expect(currentKeys(true).details).toEqual([c("Enter", { meta: true })]);
  });

  it("refuses a split key that is a fixed pane key, saying so, and offers no key to take", () => {
    const out = recordPress(change("terminal-split-right"), press("Enter", "Enter", { metaKey: true, shiftKey: true }), true);
    expect(out).toEqual({ to: "refused", note: { action: "terminal-split-right", kind: "refused", text: "⇧⌘↩ is a terminal pane key that stays as it is." } });
    expect(currentKeys(true)["terminal-split-right"]).toEqual(defaultKeys(true)["terminal-split-right"]);
    // the same key is the key of other actions to take
    expect(recordPress(change("details"), press("Enter", "Enter", { metaKey: true, shiftKey: true }), true)).toEqual({ to: "done" });
    expect(refusalWords({ ok: false, why: "pane" }, c("Equal", { ctrl: true, alt: true }), false)).toBe("Ctrl+Alt+= is a terminal pane key that stays as it is.");
  });

  it("names the lane switcher for its chord with Shift added, and does not offer to take it", () => {
    const out = recordPress(change("stop"), press("l", "KeyL", { metaKey: true, altKey: true, shiftKey: true }), true);
    expect(out).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "⌥⇧⌘L is already used for Switch lanes." } });
    expect(currentKeys(true).stop).toEqual(defaultKeys(true).stop);
    // the switcher's own chord can be taken, and is offered
    expect(recordPress(change("stop"), press("l", "KeyL", { metaKey: true, altKey: true }), true)).toEqual({ to: "refused", note: { action: "stop", kind: "refused", text: "⌥⌘L is already used for Switch lanes.", take: c("KeyL", { meta: true, alt: true }) } });
  });

  it("words a Reset that was refused with the key as the row writes it: a family's as its first and its last", () => {
    expect(refusalWords({ ok: false, why: "taken", by: "details", chord: c("KeyK", { meta: true }) }, c("KeyK", { meta: true }), true, "search")).toBe("⌘K is already used for Show or hide Details.");
    expect(refusalWords({ ok: false, why: "taken", by: "search" }, c("Digit1", { ctrl: true }), true, "script")).toBe("⌃1 … ⌃9 is already used for Command palette: go anywhere, do anything.");
  });
});

describe("Change and Add a key (item 307)", () => {
  it("carry the class that shows them on a row's hover and focus, and Set stays shown where there is no key yet", () => {
    const html = draw({});
    expect(html).toMatch(/class="st-btn keys-act"[^>]*data-testid="keys-add"/);
    expect(html).toMatch(/class="st-btn keys-act"[^>]*data-testid="keys-change"/);
    const css = readFileSync(join(__dirname, "settings.css"), "utf8");
    expect(css).toMatch(/@media \(hover: hover\) \{\s*\.keys-act:not\(\[aria-pressed="true"\]\) \{\s*opacity: 0;/);
    expect(css).toMatch(/\.st-row:focus-within \.keys-act/);
  });
});
