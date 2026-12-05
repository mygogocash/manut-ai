// Every key the app has, by group, for the key sheet (item 167d, src/keysheet) and for Settings › Shortcuts (item 99): the keys the
// person can set (keys.ts), as they set them, and the keys that are fixed because an approval card and the terminal take them
// themselves (a card's 1, 2 and 3, and the terminal's own), each with why it is. Paradev's keyboard page groups its 90 actions as
// Navigation, Workspace, Layout, Terminal, Chat, Window and Help (`R/hotkeys/registry.ts`, MIT); this app has far fewer keys, so
// five groups hold them.
//
// Pure, so a test reads the whole list for either platform without a DOM.
import { t, type Key } from "../i18n";
import { matches } from "../palette/filter";
import { chordLabel, isFamily, KEY_ACTIONS, type KeyAction, type Keys } from "./keys";
import { secondWindowOn } from "../windows/secondWindowSetting";

/** Each settable action's words, as the fixed list's are (`key.*`). They are here, not in Settings' Keyboard rows, so that the
 *  search over Settings (src/settings/search) reads them without loading a page. */
export const ACTION_WORDS: Record<KeyAction, Key> = {
  search: "key.search",
  "quick-open": "key.quickOpen",
  find: "key.find",
  details: "key.details",
  settings: "key.settings",
  "key-sheet": "key.sheet",
  "next-ask": "key.nextAsk",
  "new-session": "key.newSession",
  "new-chat": "key.newChat",
  "session-next": "key.sessionNext",
  "session-prev": "key.sessionPrev",
  graph: "key.graph",
  terminal: "key.terminal",
  sidebar: "key.sidebar",
  "lane-prev": "key.lanePrev",
  "lane-next": "key.laneNext",
  "lane-switcher": "key.laneSwitcher",
  "nav-back": "key.navBack",
  "nav-forward": "key.navForward",
  pane: "key.pane",
  "pane-diff": "key.paneDiff",
  "pane-preview": "key.panePreview",
  "pane-tests": "key.paneTests",
  "terminal-split-right": "key.panelSplitRight",
  "terminal-split-down": "key.panelSplitDown",
  "open-window": "key.openWindow",
  // the nine team members, the nine saved terminal scripts, and Esc: fixed until item 99, set like the rest now
  member: "key.openBot",
  script: "scripts.shortcuts",
  stop: "key.stop",
};

/** The note under a settable key's row that says what a family's or Stop's keys are (their rows say it themselves, since a key is not
 *  enough). A family's says on macOS that ⌥ alone does not do, as it types a character there (keys.ts `typesCharacter`). It is chosen here,
 *  for the page and for the search over Settings alike, since a row is found by the words it shows (the review of 99c). */
export const actionHint = (a: KeyAction, mac: boolean): Key | undefined => (isFamily(a) ? (mac ? "key.familyHintMac" : "key.familyHint") : a === "stop" ? "key.stopHint" : undefined);

/** The settable actions a person is shown, on Settings › Shortcuts (item 99), in its search and on the key sheet: every one, except Open
 *  in its own window while the second window's switch is off (item 163n), so with it off those lists are as they were. */
export function listedKeyActions(): readonly KeyAction[] {
  return secondWindowOn() ? KEY_ACTIONS : KEY_ACTIONS.filter((a) => a !== "open-window");
}

export type KeyGroup = "go" | "chat" | "panels" | "terminals" | "help";

/** In the order the sheet lists them: where to go, the chat, the panels and menu, the terminals, and the sheet's own help. */
export const KEY_GROUPS: readonly KeyGroup[] = ["go", "chat", "panels", "terminals", "help"];

export const GROUP_WORDS: Record<KeyGroup, Key> = {
  go: "keysheet.group.go",
  chat: "keysheet.group.chat",
  panels: "keysheet.group.panels",
  terminals: "keysheet.group.terminals",
  help: "keysheet.group.help",
};

/** The group each settable action is listed under. A `Record` over every action, so one added to keys.ts without a group does not
 *  type-check, and the sheet never lacks one. */
export const GROUP_OF: Record<KeyAction, KeyGroup> = {
  search: "go",
  "quick-open": "go",
  settings: "go",
  "next-ask": "go",
  // the previous and next lane in the side menu's order (item 167a)
  "lane-prev": "go",
  "lane-next": "go",
  "lane-switcher": "go",
  "nav-back": "go",
  "nav-forward": "go",
  find: "chat",
  details: "panels",
  sidebar: "panels",
  graph: "panels",
  terminal: "panels",
  pane: "panels",
  "pane-diff": "panels",
  "pane-preview": "panels",
  "pane-tests": "panels",
  "terminal-split-right": "terminals",
  "terminal-split-down": "terminals",
  "new-session": "terminals",
  "new-chat": "chat",
  "session-next": "terminals",
  "session-prev": "terminals",
  "open-window": "panels",
  "key-sheet": "help",
  member: "go",
  script: "terminals",
  stop: "chat",
};

/** Why a key is fixed: the terminal reads keys too and these work only inside it, the window's own menu takes it, or it is an approval
 *  card's. Each has its words (`FIXED_WHY`), which Settings › Shortcuts writes under the key. */
export type FixedWhy = "terminal" | "window" | "card";

export const FIXED_WHY: Record<FixedWhy, Key> = {
  terminal: "key.fixed.terminal",
  window: "key.fixed.window",
  card: "key.fixed.card",
};

/** A key the app takes itself, written as Settings has always written it. */
export interface FixedKey {
  readonly keys: string;
  readonly what: Key;
  readonly group: KeyGroup;
  readonly why: FixedWhy;
}

/** The keys that stay fixed, in the order Settings lists them after the ones the person can set: the terminal's pane keys and its
 *  text keys (macOS and the others differ, as the terminal does), and an approval card's own 1, 2 and 3. The team's ⌘1 to ⌘9, the
 *  saved scripts' ⌃1 to ⌃9, Esc and the two splits are not here: they are keys the person can set (keys.ts). */
export function fixedKeys(mac: boolean): FixedKey[] {
  const f = (keys: string, what: Key, why: FixedWhy = "terminal", group: KeyGroup = "terminals"): FixedKey => ({ keys, what, group, why });
  return [
    // ⌘W is the menu's Close Window on macOS (app/menuClose.ts), which a page cannot rebind; off macOS it is a terminal key
    f(mac ? "⌘W" : "Ctrl+Shift+W", "key.closePane", mac ? "window" : "terminal"),
    f(mac ? "⌘⌥ ←↑↓→" : "Ctrl+Alt+ ←↑↓→", "key.focusPane"),
    f(mac ? "⌘] · ⌘[" : "Ctrl+Tab · Ctrl+Shift+Tab", "key.stepPane"),
    f(mac ? "⌘⇧⌥ ←↑↓→" : "Ctrl+Alt+Shift+ ←↑↓→", "key.movePane"),
    f(mac ? "⌘⇧↩" : "Ctrl+Shift+Enter", "key.zoomPane"),
    f(mac ? "⌘⌃=" : "Ctrl+Alt+=", "key.equalizePanes"),
    f(mac ? "⌘= · ⌘- · ⌘0" : "Ctrl+= · Ctrl+- · Ctrl+0", "key.termFont"),
    ...(mac
      ? [f("⌘← · ⌘→ · ⌘⌫ · ⌘⌦", "key.termLine"), f("⌥← · ⌥→", "key.termWord"), f("⌘K", "key.termClear")]
      : [f("Ctrl+Shift+C · Ctrl+Shift+V · Ctrl+Insert · Shift+Insert", "key.termCopyPaste")]),
    f(mac ? "⌘Home · ⌘End" : "Ctrl+Home · Ctrl+End", "key.termScroll"),
    f(mac ? "⌘⇧C" : "Alt+Shift+C", "key.copyLink"),
    f(mac ? "Return" : "Enter", "key.shellReturn"),
    // the card's own keys, taken by the focused card (src/chat/cards) and never by the app: the sheet only says so
    f("1 · 2 · 3", "key.cardKeys", "card", "chat"),
  ];
}

export interface SheetRow {
  readonly id: string;
  readonly label: string;
  /** the text of each key the row has, as Settings writes it; none for a key the person gave no key */
  readonly keys: readonly string[];
  /** set for a key the person can set: the sheet offers Change, which opens its row in Settings › Shortcuts */
  readonly action?: KeyAction;
  /** set for a fixed key: why it is, in the words Settings › Shortcuts writes under it */
  readonly why?: FixedWhy;
}

export interface SheetGroup {
  readonly group: KeyGroup;
  readonly heading: Key;
  readonly rows: readonly SheetRow[];
}

/** The sheet for what is typed: every key the app has under its group, the settable ones first (as they are now, the person's own
 *  or the default) and then the fixed ones. A search keeps the rows whose words or keys hold every word typed, and a group with no
 *  row left is left out. */
export function sheetGroups(keys: Keys, mac: boolean, query = ""): SheetGroup[] {
  const settable = listedKeyActions().map((a): [KeyGroup, SheetRow] => [GROUP_OF[a], { id: `key:${a}`, label: t(ACTION_WORDS[a]), keys: keys[a].map((c) => chordLabel(a, c, mac)), action: a }]);
  const fixed = fixedKeys(mac).map((k): [KeyGroup, SheetRow] => [k.group, { id: `fixed:${k.what}`, label: t(k.what), keys: [k.keys], why: k.why }]);
  const all = [...settable, ...fixed];
  return KEY_GROUPS.map((group) => ({
    group,
    heading: GROUP_WORDS[group],
    rows: all.filter(([g, row]) => g === group && matches(`${row.label} ${row.keys.join(" ")}`, query)).map(([, row]) => row),
  })).filter((g) => g.rows.length > 0);
}
