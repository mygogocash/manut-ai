// The overlay, drawn with react-dom/server as the other component tests draw theirs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { forgetKeys, KEYS_KEY, setKeys } from "../app/keys";
import { highlightLabel, PaletteView, pointerMoved, type PaletteViewProps } from "./Palette";
import type { Group } from "./groups";
import { laneMarkOf } from "../code/laneMark";
import type { LaneStatus } from "../code/lane";
import type { KeyAction } from "../app/keys";

const noop = () => {};
const row = (id: string, label: string, hint?: string) => ({ id, label, hint, run: noop });
const groups: Group[] = [
  { key: "go", heading: "pal.go", rows: [{ ...row("go:a", "Team"), icon: "users" }, row("go:b", "History")], icon: "chevron-right" },
  { key: "do", heading: "pal.do", rows: [row("do:a", "New session")], icon: "chevron-right" },
  { key: "chats", heading: "pal.chats", rows: [row("chat:a", "Refund for Khun Mali", "Nam")], icon: "clock" },
];

function draw(over: Partial<PaletteViewProps> = {}) {
  return renderToString(<PaletteView query="" onQuery={noop} groups={groups} cursor={0} onPick={noop} onHover={noop} onKeyDown={noop} onBackdrop={noop} {...over} />);
}
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("the palette's overlay", () => {
  beforeEach(() => setLang("en"));

  it("is a modal dialog with a field over a listbox of options", () => {
    const html = draw();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('role="listbox"');
    expect(count(html, 'role="option"')).toBe(4);
  });

  it("heads the groups Go to, Actions and Chats, in that order, in sentence case as the Search board writes them", () => {
    const html = draw();
    const at = ["Go to", "Actions", "Chats"].map((h) => html.indexOf(`>${h}<`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("marks exactly the row under the cursor, and names it for the field", () => {
    const html = draw({ cursor: 2 });
    expect(count(html, 'aria-selected="true"')).toBe(1);
    expect(html).toContain('aria-activedescendant="palette-opt-2"');
    expect(html).toMatch(/id="palette-opt-2"[^>]*aria-selected="true"/);
  });

  it("shows a chat's member beside its title, and says so when nothing is found", () => {
    expect(draw()).toContain("Refund for Khun Mali");
    const none = draw({ groups: [] });
    expect(none).toContain('data-testid="palette-none"');
    expect(none).toContain("Nothing found");
    expect(none).not.toContain("aria-activedescendant");
  });

  it("draws every row as the canvas's Search board does: an icon of the set before its word (item 85i)", () => {
    const html = draw();
    expect(count(html, 'class="pal-row')).toBe(4);
    for (const m of html.matchAll(/<li[^>]*class="pal-row[^"]*"[^>]*>(.*?)<\/li>/g)) expect(m[1]).toMatch(/^<svg class="ic"[^>]*viewBox="0 0 16 16"/);
    // a row's own icon, else its group's: Team is the menu's users, a chat the clock of Recent
    expect(html).toMatch(/data-row="go:a"><svg[^>]*><circle cx="6" cy="6" r="2.2"/);
    expect(html).toMatch(/data-row="chat:a"><svg[^>]*><circle cx="8" cy="8" r="5.5"/);
    // the field has the magnifier and says Esc closes it
    expect(html).toMatch(/<div class="pal-s"><svg class="ic"[^>]*>.*<input[^>]*data-testid="palette-input"[^>]*\/><span class="pal-kbd" aria-hidden="true">Esc<\/span>/);
  });

  it("speaks the app's language", () => {
    setLang("ja");
    const html = draw({ groups: [{ key: "go", heading: "pal.go", rows: [row("go:a", "x")], icon: "chevron-right" }] });
    expect(html).toContain("移動");
    expect(html).toContain("コマンドパレット");
  });
});

describe("the cursor follows the pointer only when the pointer moves", () => {
  it("takes a move to a new place, and never the first move or one at the same place (the list changing under a resting pointer)", () => {
    expect(pointerMoved(null, 10, 20)).toBe(false);
    expect(pointerMoved({ x: 10, y: 20 }, 10, 20)).toBe(false);
    expect(pointerMoved({ x: 10, y: 20 }, 11, 20)).toBe(true);
    expect(pointerMoved({ x: 10, y: 20 }, 10, 19)).toBe(true);
  });
});

describe("a palette row that stands for a lane (item 167b)", () => {
  beforeEach(() => setLang("en"));
  const lane = (status: LaneStatus, notLooked = false) => ({ ...row(`lane:${status}`, `Lane ${status}`, "kit/promptpay-qr"), lane: laneMarkOf(status, notLooked) });
  const lanes = (rows: ReturnType<typeof lane>[]): Group[] => [{ key: "do", heading: "pal.do", rows, icon: "chevron-right" }];

  it("draws the lane's one mark in the icon's place, in the state's tone, with its words for a screen reader", () => {
    const html = draw({ groups: lanes([lane("checked"), lane("working"), lane("needs_you"), lane("tests_failed"), lane("not_run")]) });
    expect(count(html, 'data-testid="palette-lane-mark"')).toBe(5);
    for (const [status, tone, words] of [["checked", "ok", "Checked"], ["working", "run", "Working"], ["needs_you", "warn", "Needs you"], ["tests_failed", "err", "Tests failed"], ["not_run", "plain", "Not run yet"]] as const) {
      const li = new RegExp(`<li[^>]*data-row="lane:${status}"[^>]*>[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
      expect(li, status).toContain(`data-tone="${tone}"`);
      expect(li, status).toContain(`<span class="vh">, ${words}</span>`);
      // the mark stands where the other rows' icon does: there is no icon beside it
      expect(li, status).not.toContain('<svg class="ic"');
    }
    // only the working dot is one that pulses, as everywhere else
    expect(html).toContain('class="lane-dot run"');
    expect(count(html, "lane-dot run")).toBe(1);
  });

  it("puts a lane that was not looked at in weight 600 (the row's `unread`), and no other row", () => {
    const html = draw({ groups: lanes([lane("checked", true), lane("checked", false)]) });
    expect(count(html, "pal-row on unread") + count(html, "pal-row unread")).toBe(1);
    expect(html).toMatch(/pal-row[^"]*unread"[^>]*data-row="lane:checked"/);
    // the mark is the state's: the same green dot either way, no colour of its own
    expect(count(html, 'class="lane-dot ok"')).toBe(2);
  });

  it("draws no mark for a row that is no lane's", () => {
    const html = draw();
    expect(html).not.toContain("lane-dot");
    expect(html).not.toContain("unread");
  });
});

// ---- keys where the actions are (item 167d) -------------------------------------------------------------------------------------

describe("the keys the palette teaches", () => {
  const storage = new Map<string, string>();
  const mac = (on: boolean) => vi.stubGlobal("navigator", { platform: on ? "MacIntel" : "Linux x86_64" });
  beforeEach(() => {
    storage.clear();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
    forgetKeys();
    setLang("en");
    mac(true);
  });
  afterEach(() => vi.unstubAllGlobals());

  const keyed = (id: string, label: string, keyAction: KeyAction) => ({ ...row(id, label), keyAction });
  const withKeys: Group[] = [
    { key: "do", heading: "pal.do", rows: [keyed("do:new-session", "New chat or terminal", "new-session"), row("do:new-chat", "New chat with Manut")], icon: "chevron-right" },
  ];
  const rowHtml = (html: string, id: string) => new RegExp(`<li[^>]*data-row="${id}"[^>]*>.*?</li>`).exec(html)![0];

  it("shows a row's key at its tail as the Search board draws it, a cap for each key, and names it to assistive technology", () => {
    const html = draw({ groups: withKeys });
    const keyedRow = rowHtml(html, "do:new-session");
    // a new session is ⌘⇧N (item 301): ⌘N is the new chat's
    expect(keyedRow).toContain('aria-keyshortcuts="Shift+Meta+N"');
    expect(keyedRow).toMatch(/<span class="pal-n">New chat or terminal<\/span><span class="kcaps" aria-hidden="true" data-testid="keycaps"><kbd class="kcap">⇧<\/kbd><kbd class="kcap">⌘<\/kbd><kbd class="kcap">N<\/kbd><\/span><\/li>/);
    // a row whose action has no key shows none
    const plain = rowHtml(html, "do:new-chat");
    expect(plain).not.toContain("kcap");
    expect(plain).not.toContain("aria-keyshortcuts");
  });

  it("draws the keys of the keyboard it is on: Ctrl and N off a Mac", () => {
    mac(false);
    forgetKeys();
    const keyedRow = rowHtml(draw({ groups: withKeys }), "do:new-session");
    expect(keyedRow).toContain('aria-keyshortcuts="Control+Shift+N"');
    expect(keyedRow).toContain('<kbd class="kcap">Ctrl</kbd><kbd class="kcap">Shift</kbd><kbd class="kcap">N</kbd>');
  });

  it("shows the key the person set, and follows when they change it", () => {
    setKeys("new-session", [{ meta: true, ctrl: false, alt: true, shift: false, code: "KeyB" }], true);
    const keyedRow = rowHtml(draw({ groups: withKeys }), "do:new-session");
    expect(keyedRow).toContain('<kbd class="kcap">⌥</kbd><kbd class="kcap">⌘</kbd><kbd class="kcap">B</kbd>');
    expect(keyedRow).toContain('aria-keyshortcuts="Alt+Meta+B"');
    expect(keyedRow).not.toContain(">N<");
  });

  it("shows no key for an action the person gave none", () => {
    storage.set(KEYS_KEY, JSON.stringify({ "new-session": [], search: [] }));
    forgetKeys();
    const html = draw({ groups: withKeys });
    expect(rowHtml(html, "do:new-session")).not.toContain("kcap");
    expect(rowHtml(html, "do:new-session")).not.toContain("aria-keyshortcuts");
    expect(html).not.toContain('data-testid="palette-foot-key"');
  });

  it("ends on a foot that says what Return does, what Esc does and which key opens the palette (the person's own)", () => {
    const foot = /<div class="pal-foot" data-testid="palette-foot">(.*?)<\/div><\/div><\/div>$/.exec(draw())![1];
    expect(foot).toMatch(/<kbd class="kcap">Return<\/kbd><\/span>opens the marked row/);
    expect(foot).toMatch(/<kbd class="kcap">Esc<\/kbd><\/span>closes/);
    expect(foot).toMatch(/data-testid="palette-foot-key"><span class="kcaps"[^>]*><kbd class="kcap">⌘<\/kbd><kbd class="kcap">K<\/kbd><\/span>opens this menu from any screen/);
    // the first of the three, Return, leads; the palette's own key is last
    expect(foot.indexOf("Return")).toBeLessThan(foot.indexOf("Esc"));
    expect(foot.indexOf("Esc")).toBeLessThan(foot.indexOf("opens this menu"));
    setKeys("search", [{ meta: true, ctrl: false, alt: false, shift: false, code: "KeyO" }], true);
    expect(draw()).toMatch(/data-testid="palette-foot-key">.*<kbd class="kcap">O<\/kbd>.*opens this menu/);
    mac(false);
    forgetKeys();
    expect(draw()).toContain('<kbd class="kcap">Enter</kbd>');
  });
});

it("Quick open is the palette's accessible file list, with its own key and a cut notice", () => {
  const html = draw({ mode: "files", status: "The file list was cut short.", groups: [{ key: "files", heading: "lane.pane.files", icon: "code", rows: [row("file:a", "src/a.ts")] }] });
  expect(html).toContain('aria-label="Quick open"');
  expect(html).toContain('data-testid="palette-group-files"');
  expect(html).toContain('data-row="file:a"');
  expect(html).toContain('role="status"');
  expect(html).not.toContain('data-row="go:');
});

it("draws a script's fixed Control key in the same caps as settable action keys", () => {
  const html = draw({ groups: [{ key: "do", heading: "pal.do", icon: "terminal", rows: [{ id: "do:terminal-script:a", label: "Run checks", fixedKey: { caps: ["⌃", "1"], aria: "Control+1", text: "⌃1" }, run: noop }] }] });
  expect(html).toContain('aria-keyshortcuts="Control+1"');
  expect(html).toContain('<kbd class="kcap">⌃</kbd>');
});

describe("search match highlighting and timestamps (U1)", () => {
  beforeEach(() => setLang("en"));

  it("wraps case-insensitive English and Thai matches in <mark class=\"pal-mark\"> and leaves empty queries plain", () => {
    expect(highlightLabel("Refund for Khun Mali", "")).toBe("Refund for Khun Mali");
    expect(highlightLabel("Refund for Khun Mali", "   ")).toBe("Refund for Khun Mali");
    const enHtml = draw({ query: "mali", groups: [{ key: "chats", heading: "pal.chats", icon: "message", rows: [{ ...row("chat:1", "Refund for Khun Mali", "Nam"), when: "14:02" }] }] });
    expect(enHtml).toContain('<span class="pal-n">Refund for Khun <mark class="pal-mark">Mali</mark></span>');
    expect(enHtml).toContain('<span class="pal-sub">Nam · 14:02</span>');

    const thHtml = draw({ query: "เค้ก 2 ปอนด์", groups: [{ key: "chats", heading: "pal.chats", icon: "message", rows: [{ ...row("chat:2", "ตอบคุณฝนเรื่องเค้ก 2 ปอนด์", "Mali"), when: "14:02" }] }] });
    expect(thHtml).toContain('<mark class="pal-mark">เค้ก</mark>');
    expect(thHtml).toContain('<mark class="pal-mark">ปอนด์</mark>');
  });

  it("caps highlighted tokens safely and escapes HTML special characters in labels", () => {
    const html = draw({
      query: "k1 k2 k3 k4 k5 k6 k7 k8 k9",
      groups: [{ key: "chats", heading: "pal.chats", icon: "message", rows: [row("chat:x", "<script>k1 k9</script>")] }],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    // First 8 tokens (k1..k8) are highlighted; 9th token (k9) stays plain text under MAX_HIGHLIGHT_TOKENS.
    expect(html).toContain('<mark class="pal-mark">k1</mark>');
    expect(html).not.toContain('<mark class="pal-mark">k9</mark>');
  });
});
