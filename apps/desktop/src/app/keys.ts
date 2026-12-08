// The shortcuts the person can set (item 99): each action's keys, as defaults for this computer's system and the
// person's own choices, kept on this Mac only (`manut.keys`, never sent). `shortcuts.ts` reads them for every key press, and
// Settings › Shortcuts (settings/ShortcutsPage.tsx) sets them. The key sheet (item 167d, ⌘/ by default) lists every one of them,
// and the fixed keys, in one place; each place that shows an action's key (the palette's rows, a button's tooltip, an empty
// state) reads it from here, so it is always the key the person set (keyHints.ts).
//
// A chord is the exact modifiers held and one key, named by where it stands (`KeyboardEvent.code`): a letter is still matched
// by the letter it types on a Latin layout (so Dvorak's ⌘K is the K key), and by where it stands on another script's layout
// (Korean, Thai, Russian); the backquote only by where it stands, as layouts print other characters there; any other key by
// where it stands or by the character it types.
//
// Two actions stand for nine keys each, a family: opening team member 1 to 9 (⌘1 to ⌘9) and running saved terminal script 1 to 9
// (⌃1 to ⌃9). Their one chord names the modifiers and carries the digit 1 (`Digit1`), and the other eight digits go with it, so
// the person sets the modifiers and the numbers stay the numbers. Fixed, and never set here: an approval card's 1, 2 and 3 (an
// approval's keys stay where its card says they are), and the terminal's own text and pane keys (keyList.ts says why each is).
// Keys macOS or text editing keep (⌘Q, ⌘W, ⌘C and the like) are refused, and so are keys another action already has. On macOS no
// action is given ⌥ with no ⌘ or ⌃ and a key that types, since that types a character there (`typesCharacter`): a family's ⌥3 is £, and
// Details on ⌥E would stop é being typed in every field (item 99c for the families, 99d for the rest).
//
// Pure but for the small store at the end, so a test reads every rule without a DOM.
import { changes } from "../lib/changes";
import { paneKey } from "../terminal/layout";

export type KeyAction = "quick-open" | "search" | "find" | "details" | "settings" | "key-sheet" | "next-ask" | "graph" | "new-session" | "new-chat" | "session-next" | "session-prev" | "terminal" | "sidebar" | "lane-prev" | "lane-next" | "lane-switcher" | "nav-back" | "nav-forward" | "pane" | "pane-diff" | "pane-preview" | "pane-tests" | "terminal-split-right" | "terminal-split-down" | "member" | "script" | "stop" | "open-window";

/** In the order Settings lists them: an action added later goes last, so the keys a person set before it stay as they were. */
export const KEY_ACTIONS: readonly KeyAction[] = ["search", "find", "details", "settings", "key-sheet", "next-ask", "new-session", "session-next", "session-prev", "lane-prev", "lane-next", "lane-switcher", "nav-back", "nav-forward", "sidebar", "graph", "terminal", "pane", "pane-diff", "pane-preview", "pane-tests", "terminal-split-right", "terminal-split-down", "quick-open", "open-window", "member", "script", "stop", "new-chat"];

/** The most keys one action may have: more than a person can tell apart, and what `parseKeys` reads back. */
export const MAX_KEYS = 4;

/** An action that stands for the digits 1 to 9 at once, by the one chord it keeps (its modifiers, with `Digit1`). */
export type FamilyAction = "member" | "script";
export const isFamily = (a: KeyAction): a is FamilyAction => a === "member" || a === "script";
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export interface Chord {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  /** Where the key stands: `KeyK`, `Digit5`, `Period`, `BracketRight`, `Backquote`, `F5` */
  readonly code: string;
}

export type Keys = Readonly<Record<KeyAction, readonly Chord[]>>;

/** The keys a chord may end in: letters, digits, the punctuation keys, F1 to F12, and a few named keys. Escape is there for Stop's
 *  own default, a bare Esc: a bare press of it never sets a key (Esc cancels Change), and Esc with a modifier is refused (`reservedFor`),
 *  so it is only ever read back. */
const CODE = /^(Key[A-Z]|Digit[0-9]|Period|Comma|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Minus|Equal|Backquote|F([1-9]|1[0-2])|Enter|Space|Escape|Arrow(Up|Down|Left|Right))$/;

/** The characters each punctuation and digit key types, for a press that names no key (an engine with no `code`). */
const CHARS: Record<string, readonly string[]> = {
  Period: ["."],
  Comma: [","],
  Slash: ["/", "?"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  Backquote: ["`"],
  Enter: ["Enter"],
  Space: [" "],
  Escape: ["Escape"],
  ArrowUp: ["ArrowUp"],
  ArrowDown: ["ArrowDown"],
  ArrowLeft: ["ArrowLeft"],
  ArrowRight: ["ArrowRight"],
};

const chord = (code: string, m: Partial<Omit<Chord, "code">> = {}): Chord => ({ meta: false, ctrl: false, alt: false, shift: false, ...m, code });
/** ⌘ on macOS, Ctrl elsewhere. */
const modOf = (mac: boolean) => (mac ? { meta: true } : { ctrl: true });

/** Each action's keys on this system before the person changes any. */
export function defaultKeys(mac: boolean): Keys {
  const m = modOf(mac);
  return {
    // ⌘K, and ⇧⌘P as AI editors open their commands (the owner, 8 Dec 2026, item 354); Ctrl+Shift+P on Windows and Linux. The second
    // gives way to a key the person saved for another action (`givesWay`), as New chat's does.
    search: [chord("KeyK", m), chord("KeyP", { ...m, shift: true })],
    "quick-open": [chord("KeyP", m)],
    // find in the chat in view (item 150); a terminal's own find has the same keys and keeps them while a terminal has the keyboard
    find: [chord("KeyF", m)],
    details: [chord("Period", m)],
    settings: [chord("Comma", m)],
    // the key sheet, as Paradev's ⌘/ (item 167d): nothing else in the app takes a slash chord
    "key-sheet": [chord("Slash", m)],
    "next-ask": [chord("KeyJ", m)],
    graph: [chord("KeyG", { ...m, shift: true })],
    // A new coding or terminal session, from the Code page only (item 301): ⌘N belongs to a new chat with Manut, as in ChatGPT.
    // Ctrl+T elsewhere stays a terminal program's (transpose), so there is no ⌘T either.
    "new-session": [chord("KeyN", { ...m, shift: true })],
    // A new chat with Manut (item 301): ⌘N, and ⌘⇧O as ChatGPT has it. It opens Home with the box ready to type in.
    "new-chat": [chord("KeyN", m), chord("KeyO", { ...m, shift: true })],
    "session-next": [chord("BracketRight", { ...m, shift: true })],
    "session-prev": [chord("BracketLeft", { ...m, shift: true })],
    // Ctrl on macOS too, as in VS Code
    terminal: [chord("Backquote", { ctrl: true })],
    // the side menu, shown or hidden, as ChatGPT's ⌘⇧S (the owner, 27 Nov 2026)
    sidebar: [chord("KeyS", { ...m, shift: true })],
    // the previous and next lane in the side menu's order (item 167a), Paradev's keys for its previous and next workspace
    // (`PREV_WORKSPACE` and `NEXT_WORKSPACE` in its hotkeys registry, MIT): ⌘⌥↑ and ⌘⌥↓ on macOS, Ctrl+Shift+Alt with the
    // arrow elsewhere
    "lane-prev": [chord("ArrowUp", mac ? { meta: true, alt: true } : { ctrl: true, shift: true, alt: true })],
    "lane-next": [chord("ArrowDown", mac ? { meta: true, alt: true } : { ctrl: true, shift: true, alt: true })],
    // The pane is Paradev's show/hide chord; its three chips use the same modifier family.
    pane: [chord("KeyL", m)],
    "pane-diff": [chord("KeyD", { ...m, alt: true })],
    "pane-preview": [chord("KeyP", { ...m, alt: true })],
    "pane-tests": [chord("KeyT", { ...m, alt: true })],
    // These keep the panel's existing defaults, now settable separately from session splits.
    "terminal-split-right": [chord("KeyD", mac ? { meta: true } : { ctrl: true, shift: true })],
    "terminal-split-down": [chord("KeyD", mac ? { meta: true, shift: true } : { alt: true, shift: true })],
    // The first release is Mac only. Other systems wait for a safe chord in their pass: Meta+L can lock Windows,
    // Ctrl+Alt conflicts with AltGr and desktop locks, and required Shift prevents Shift-for-back cycling.
    "lane-switcher": mac ? [chord("KeyL", { meta: true, alt: true })] : [],
    // History through pages and lanes, as Paradev's NAVIGATE_BACK and NAVIGATE_FORWARD. A terminal keeps its pane keys.
    "nav-back": [chord("BracketLeft", m)],
    "nav-forward": [chord("BracketRight", m)],
    // Open in its own window (item 163n): the lane in view, or the terminal that has the keyboard. No key by default on any system
    // (docs/second-window.md: "no new default detach shortcut to collide with lane keys"); the person sets one, and it acts, and its
    // row is listed, only while the second window's switch is on (windows/secondWindowSetting.ts).
    "open-window": [],
    // The two families (above): the team's nine and the saved scripts' nine. The scripts use Control on macOS too, as they always
    // did; off macOS both use Ctrl, and a saved script wins over the member with its number (`onTerminalKey` takes it first).
    member: [chord("Digit1", m)],
    script: [chord("Digit1", { ctrl: true })],
    // Esc, as it always was: the first thing an open popover, field or dialog wants it for still takes it first (shortcuts.ts)
    stop: [chord("Escape")],
  };
}

export const sameChord = (a: Chord, b: Chord) => a.meta === b.meta && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.code === b.code;

type Press = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; getModifierState?: (key: string) => boolean };

/** Keys that type nothing with AltGr held, which a Ctrl+Alt chord on them may still take (the lane keys' arrows), and nothing with ⌥
 *  held on a Mac either, which a chord on ⌥ alone may still take (`typesCharacter`). */
const TYPES_NOTHING = /^(Arrow(Up|Down|Left|Right)|F([1-9]|1[0-2])|Enter|Escape)$/;

/** AltGr, which Windows layouts report as Ctrl and Alt held together (and a French or German one types @ { [ | with): a Ctrl+Alt chord
 *  on a key that types something is never that press, so a character typed with AltGr is the field's and not a shortcut. */
const altGr = (c: Chord, e: Press): boolean => c.ctrl && c.alt && !TYPES_NOTHING.test(c.code) && !!e.getModifierState?.("AltGraph");

/** Whether press `e` is chord `c`: the same modifiers exactly, and its key by the rules above. */
export function matches(c: Chord, e: Press): boolean {
  if (e.metaKey !== c.meta || e.ctrlKey !== c.ctrl || e.altKey !== c.alt || e.shiftKey !== c.shift || altGr(c, e)) return false;
  const letter = /^Key([A-Z])$/.exec(c.code)?.[1]?.toLowerCase();
  if (letter) return e.key.toLowerCase() === letter || (!/^[a-z]$/i.test(e.key) && e.code === c.code);
  if (c.code === "Backquote") return e.code ? e.code === "Backquote" : e.key === "`";
  const digit = /^Digit([0-9])$/.exec(c.code)?.[1];
  if (digit) return e.code ? e.code === c.code : e.key === digit;
  if (/^F([1-9]|1[0-2])$/.test(c.code)) return e.key === c.code || e.code === c.code;
  return e.code === c.code || (CHARS[c.code] ?? []).includes(e.key);
}

/** A press of Esc with no modifier held. Stop has it to begin with, and whatever key Stop has, a bare Esc is also the key that takes a
 *  maximised side panel back to its own width (shortcuts.ts): moving Stop elsewhere never takes that from the person (item 99c). */
export const isBareEsc = (e: Press): boolean => matches(chord("Escape"), e);

/** The chord a press sets, or null: a lone modifier, a key no chord may end in, or no ⌘, Ctrl or ⌥ held (a bare key or
 *  ⇧ with a key would take what the person types), except an F key, which types nothing. */
export function chordFromEvent(e: Press): Chord | null {
  const code = e.code ?? "";
  if (!CODE.test(code)) return null;
  const c = chord(code, { meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
  if (!c.meta && !c.ctrl && !c.alt && !code.startsWith("F")) return null;
  return c;
}

/** Which of a family's nine digits press `e` is (0 for the first), or null: one of the family's chords' modifiers held exactly with
 *  a digit key from 1 to 9, by where it stands, or by the character when the engine names no key. The team's nine also take the
 *  number pad's digits, as they always did; the saved scripts' nine never did. */
export function familyDigit(action: FamilyAction, chords: readonly Chord[], e: Press): number | null {
  for (const c of chords) {
    if (e.metaKey !== c.meta || e.ctrlKey !== c.ctrl || e.altKey !== c.alt || e.shiftKey !== c.shift || altGr(c, e)) continue;
    const digit = e.code ? (/^Digit([1-9])$/.exec(e.code)?.[1] ?? (action === "member" ? /^Numpad([1-9])$/.exec(e.code)?.[1] : undefined)) : /^[1-9]$/.exec(e.key)?.[0];
    if (digit) return Number(digit) - 1;
  }
  return null;
}

/** The saved script a press runs (0 for the first), or null. Saved scripts use Control, including on macOS, unless the person set
 *  other keys for them. Bare digits and Command digits keep their meaning. */
export function terminalScriptIndex(e: Press, keys: Keys = currentKeys()): number | null {
  return familyDigit("script", keys.script, e);
}

/** A press of a digit with the modifiers held, as the one chord a family keeps (`Digit1` and those modifiers), or null when the key
 *  is not a digit from 1 to 9. */
export function familyChord(c: Chord): Chord | null {
  return /^Digit[1-9]$/.test(c.code) ? { ...c, code: "Digit1" } : null;
}

/** The chords an action's keys stand for: each of them, for a family the nine digits with its modifiers, and for the lane switcher each
 *  chord with Shift added too, which also opens it (Shift goes back, `shortcutFor`) and is read before Stop and the keys after it. */
function held(action: KeyAction, chords: readonly Chord[]): Chord[] {
  if (action === "lane-switcher") return chords.flatMap((c) => (c.shift ? [c] : [c, { ...c, shift: true }]));
  return isFamily(action) ? chords.flatMap((c) => DIGITS.map((d): Chord => ({ ...c, code: `Digit${d}` }))) : [...chords];
}

/** Why a chord cannot be set, or null: macOS or the window keep it, or text editing does. */
export function reservedFor(c: Chord, mac: boolean): "system" | "editing" | null {
  // Esc with a modifier held is the system's (⌘⌥Esc is Force Quit on a Mac, Ctrl+Esc opens Windows' Start menu, Alt+Esc steps through its
  // windows), and the one Esc a key may be is Stop's bare Esc, which `chordFromEvent` never makes (the lead's review of item 99, 99c)
  if (c.code === "Escape" && (c.meta || c.ctrl || c.alt || c.shift)) return "system";
  // macOS's screenshots, taken before the app sees the press: ⇧⌘3 (the screen), ⇧⌘4 (a part of it) and ⇧⌘5 (its toolbar), and the first two
  // with ⌃ held too, which copy the picture to the clipboard and not to a file (⌃⇧⌘5 is none). The team's nine on ⇧⌘, or on ⌃⇧⌘, never
  // reached members 3 to 5 (the lead's review of item 99, 99c)
  if (mac && c.meta && c.shift && !c.alt && (c.code === "Digit3" || c.code === "Digit4" || (c.code === "Digit5" && !c.ctrl))) return "system";
  const mod = mac ? c.meta && !c.ctrl : c.ctrl && !c.meta;
  const only = mod && !c.alt;
  if (mac && only && !c.shift && ["KeyQ", "KeyW", "KeyH", "KeyM"].includes(c.code)) return "system";
  if (mac && c.meta && c.alt && !c.ctrl && !c.shift && c.code === "KeyH") return "system";
  if (!mac && c.alt && !c.ctrl && !c.meta && !c.shift && c.code === "F4") return "system";
  if (!mac && only && c.shift && c.code === "KeyW") return "system";
  if (only && !c.shift && ["KeyC", "KeyV", "KeyX", "KeyA", "KeyZ"].includes(c.code)) return "editing";
  if (only && c.shift && c.code === "KeyZ") return "editing";
  if (!mac && only && !c.shift && c.code === "KeyY") return "editing";
  return null;
}

/** Every other action that has chord `c`, in the order of `KEY_ACTIONS`: for a family any of its nine, and for the lane switcher the chord
 *  with Shift too. The team's keys and the saved scripts' are the one pair that may share their keys: off macOS both are Ctrl and a
 *  digit, and a saved script wins over the member with its number, which `onTerminalKey` does by taking the script's key first. */
function ownersOf(keys: Keys, action: KeyAction, c: Chord): KeyAction[] {
  const mine = held(action, [c]);
  const pair = (a: KeyAction) => isFamily(action) && isFamily(a);
  return KEY_ACTIONS.filter((a) => a !== action && !pair(a) && held(a, keys[a]).some((k) => mine.some((m) => sameChord(k, m))));
}

/** The other action that already has chord `c`, if one does (the first of `ownersOf`). */
export function takenBy(keys: Keys, action: KeyAction, c: Chord): KeyAction | null {
  return ownersOf(keys, action, c)[0] ?? null;
}

const KEY_LABEL: Record<string, string> = {
  Period: ".",
  Comma: ",",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Enter: "↩",
  Space: "Space",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};
const keyLabel = (code: string) => /^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit([0-9])$/.exec(code)?.[1] ?? KEY_LABEL[code] ?? code;

/** A chord as one cap for each key, as the canvas's Search board draws a row's key (`⌘` and `N` side by side): `["⇧", "⌘", "G"]` on
 *  macOS (⌃⌥⇧⌘ in Apple's order), `["Ctrl", "Shift", "G"]` elsewhere. */
export function chordCaps(c: Chord, mac: boolean): string[] {
  const k = keyLabel(c.code);
  const mods = mac ? [c.ctrl && "⌃", c.alt && "⌥", c.shift && "⇧", c.meta && "⌘"] : [c.ctrl && "Ctrl", c.meta && "Win", c.alt && "Alt", c.shift && "Shift"];
  return [...mods.filter((m): m is string => !!m), k];
}

/** A chord as the person reads it: `⇧⌘G` on macOS (⌃⌥⇧⌘ in Apple's order), `Ctrl+Shift+G` elsewhere. */
export const chordText = (c: Chord, mac: boolean): string => chordCaps(c, mac).join(mac ? "" : "+");

/** A chord for `aria-keyshortcuts` (WAI-ARIA 1.2): the modifiers as `Control`, `Alt`, `Shift` and `Meta`, then the key, joined with `+`:
 *  `Meta+Shift+G`. A letter is upper case, a punctuation key is its character, a named key (an arrow, Enter, an F key) its name. */
export function chordAria(c: Chord): string {
  const letter = /^Key([A-Z])$/.exec(c.code)?.[1];
  const digit = /^Digit([0-9])$/.exec(c.code)?.[1];
  const key = letter ?? digit ?? (c.code === "Space" ? "Space" : (CHARS[c.code]?.[0] ?? c.code));
  return [c.ctrl && "Control", c.alt && "Alt", c.shift && "Shift", c.meta && "Meta", key].filter(Boolean).join("+");
}

/** An action's keys as Settings shows them: `⌘N · ⇧⌘O`. */
export const keysText = (cs: readonly Chord[], mac: boolean) => cs.map((c) => chordText(c, mac)).join(" · ");

/** One of an action's chords as the person reads it: a family's as its first and its last (`⌘1 … ⌘9`), any other as `chordText`. */
export const chordLabel = (action: KeyAction, c: Chord, mac: boolean): string => (isFamily(action) ? `${chordText(c, mac)} … ${chordText({ ...c, code: "Digit9" }, mac)}` : chordText(c, mac));

/** An action's keys as the key sheet and Settings › Shortcuts write them, a family's as `chordLabel` does. */
export const actionKeysText = (action: KeyAction, cs: readonly Chord[], mac: boolean): string => cs.map((c) => chordLabel(action, c, mac)).join(" · ");

/** A chord as it is kept: `Meta+Shift+KeyG`. */
export const chordString = (c: Chord) => [c.ctrl && "Ctrl", c.meta && "Meta", c.alt && "Alt", c.shift && "Shift", c.code].filter(Boolean).join("+");

export function parseChord(s: unknown): Chord | null {
  if (typeof s !== "string" || s.length > 40) return null;
  const parts = s.split("+");
  const code = parts.pop() ?? "";
  if (!CODE.test(code)) return null;
  const mods = new Set(parts);
  if (parts.some((p) => !["Ctrl", "Meta", "Alt", "Shift"].includes(p)) || mods.size !== parts.length) return null;
  return chord(code, { ctrl: mods.has("Ctrl"), meta: mods.has("Meta"), alt: mods.has("Alt"), shift: mods.has("Shift") });
}

/** The person's own keys as kept (`{ action: ["Meta+KeyK"] }`, an empty list for none), each checked as it is read: an action
 *  or a chord that cannot be read, or that is refused now, is left out, and the action goes back to its default, except for a key
 *  another action has now (below). */
export function parseKeys(raw: string | null, mac: boolean): Partial<Record<KeyAction, Chord[]>> {
  let v: unknown;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    return {};
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Partial<Record<KeyAction, Chord[]>> = {};
  // the actions whose kept keys are left out, whatever the reason: each goes back to its default (below)
  const dropped: KeyAction[] = [];
  for (const a of KEY_ACTIONS) {
    const list = (v as Record<string, unknown>)[a];
    // nothing kept for it: it has its default, as it always did, and that is not a key given up
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > MAX_KEYS) {
      dropped.push(a);
      continue;
    }
    // a family keeps its modifiers and the digit 1 only: any other digit read back is the same row of nine, written once
    const chords = list.map((s) => {
      const c = parseChord(s);
      return c && isFamily(a) ? familyChord(c) : c;
    });
    // every key the action stands for is checked, as the setters do (a family's nine, the lane switcher's chord with Shift added)
    const refused = chords.some((c) => !c || held(a, [c]).some((k) => reservedFor(k, mac)) || bareKey(a, c) || typesCharacter(c, mac));
    // and a split key kept from before a fixed pane key was refused
    if (refused || (PANE_ACTIONS.includes(a) && chords.some((c) => c && fixedPaneKey(c, mac)))) {
      dropped.push(a);
      continue;
    }
    out[a] = chords as Chord[];
  }
  // An action that went back to its default has no key another action has now, as a key is not shared: a key the person gave up and
  // someone took (a team on ⌥ that left ⌘3 to Maximise) is not taken back by the default, which would open member 3 from Maximise's
  // key, or run a saved script from Search's. A family is looked at for all nine of its digits (`takenBy`, `held`), and an action with
  // two defaults keeps the one nobody has, not neither. What is left of the defaults is kept only when something was taken, so an
  // action nothing is in the way of stays on its default, whatever the default becomes.
  if (dropped.length) {
    const d = defaultKeys(mac);
    const effective = Object.fromEntries(KEY_ACTIONS.map((a) => [a, out[a] ?? d[a]])) as unknown as Keys;
    for (const a of dropped) {
      const free = d[a].filter((c) => !takenBy(effective, a, c));
      if (free.length < d[a].length) out[a] = free;
    }
  }
  return out;
}

// ---- the person's keys on this Mac ------------------------------------------------------------------------------------

export const KEYS_KEY = "manut.keys";
export const isMacHere = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const listeners = changes();
let own: Partial<Record<KeyAction, Chord[]>> | null = null;

function readOwn(): Partial<Record<KeyAction, Chord[]>> {
  if (own) return own;
  try {
    own = parseKeys(typeof localStorage !== "undefined" ? localStorage.getItem(KEYS_KEY) : null, isMacHere());
  } catch {
    own = {};
  }
  return own;
}

function saveOwn(next: Partial<Record<KeyAction, Chord[]>>): void {
  own = next;
  try {
    const kept = Object.fromEntries(Object.entries(next).map(([a, cs]) => [a, (cs ?? []).map(chordString)]));
    if (Object.keys(kept).length) localStorage.setItem(KEYS_KEY, JSON.stringify(kept));
    else localStorage.removeItem(KEYS_KEY);
  } catch {
    /* no storage: the keys hold until the app closes */
  }
  listeners.emitSnapshot();
}

/** Every action's keys now: the person's own, else the default. */
export function currentKeys(mac: boolean = isMacHere()): Keys {
  const d = defaultKeys(mac);
  const o = readOwn();
  return Object.fromEntries(KEY_ACTIONS.map((a) => [a, o[a] ?? d[a]])) as unknown as Keys;
}

/** What setting keys came to: done, or refused with why. `digit` is a family's chord with no digit key from 1 to 9, `types` is a chord
 *  on ⌥ with no ⌘ or ⌃ and a key that types, on macOS, where that types a character, `count` is more than `MAX_KEYS`, `pane` is a fixed terminal pane
 *  key, and `taken` names the action that has the chord (`by`). `chord` is the key a refusal is about when the caller did not pass one
 *  (a Reset that would give an action back a key another action has, or a kept key that is one of a family's nine, or the lane
 *  switcher's chord with Shift added, and not the chord that was asked for). */
export type SetResult = { ok: true } | { ok: false; why: "system" | "editing" | "taken" | "digit" | "types" | "count" | "pane"; by?: KeyAction; chord?: Chord };

/** The actions that act inside a terminal's panes, beside the pane keys that stay fixed (terminal/layout.ts `paneKey`): the two splits.
 *  One of them is handled before the fixed keys (terminal/panelKeys.ts), so a chord it took from a fixed pane key would hide that key
 *  while the Shortcuts page still listed it. */
const PANE_ACTIONS: readonly KeyAction[] = ["terminal-split-right", "terminal-split-down"];

/** A press that is chord `c`, as an engine would report it: the key's character or name, and where it stands. */
function pressOf(c: Chord): Press {
  const letter = /^Key([A-Z])$/.exec(c.code)?.[1];
  const key = letter ? letter.toLowerCase() : (/^Digit([0-9])$/.exec(c.code)?.[1] ?? CHARS[c.code]?.[0] ?? c.code);
  return { key, code: c.code, metaKey: c.meta, ctrlKey: c.ctrl, altKey: c.alt, shiftKey: c.shift };
}

/** Whether chord `c` is one of the terminal's fixed pane keys (close, move between, step, move, zoom, even out), which the person
 *  cannot give a split. The splits' own chords are not fixed: they are what the person sets. */
function fixedPaneKey(c: Chord, mac: boolean): boolean {
  const k = paneKey(pressOf(c), mac);
  return !!k && k.kind !== "split";
}

/** A key with no ⌘, Ctrl or ⌥, which is never one of `action`'s however it comes (Settings, a kept value, a later build): only an F key,
 *  or Stop's own Esc, may stand alone. A bare digit is an approval card's 1, 2 and 3, which the card reads only with no modifier
 *  held, and any other bare key, or Shift and a key, types. The recorder never makes one (`chordFromEvent`); this holds the setters
 *  and the kept keys to the same rule (the lead's review of item 99). */
function bareKey(action: KeyAction, c: Chord): boolean {
  return !c.meta && !c.ctrl && !c.alt && !/^F([1-9]|1[0-2])$/.test(c.code) && !(action === "stop" && c.code === "Escape");
}

/** A chord on ⌥ with no ⌘ or ⌃ held and a key that types, on macOS, where ⌥ with a key types a character (⌥3 is £, ⌥E starts é, and ⌥Space
 *  is a no-break space): whichever action has it, the key would be taken from the person's typing in the composer, a field, the editor
 *  or a terminal, and the team's nine would open a member and the scripts' nine run a saved script whenever one was typed (the lead's
 *  reviews of item 99, 99c for the families and 99d for every other action). Like a bare key (`bareKey`), it is never one of an action's
 *  however it comes (Settings, a kept value, a later build). A key that types nothing with ⌥ held (an F key, Enter, an arrow) may stand
 *  on ⌥ alone, as ⌥F9 always could. ⌥ with an arrow does move the caret by a word in a text field, but that costs the person no
 *  character, so it is left to the lead to refuse (docs/decisions/99d-keys-left.md). Off macOS the rule is AltGr's (`altGr`). */
function typesCharacter(c: Chord, mac: boolean): boolean {
  return mac && c.alt && !c.meta && !c.ctrl && !TYPES_NOTHING.test(c.code);
}

/** Why chord `c` can never be given to `action`, whoever has it: a family's chord with no digit, a chord on ⌥ alone for a key that types
 *  on macOS, a key macOS or text editing keep, or a fixed pane key for a split. A family's chord is made the one chord it keeps
 *  (`familyChord`) before it is looked at, so its nine digits are what is checked. */
function invalid(action: KeyAction, c: Chord, mac: boolean): Exclude<SetResult, { ok: true }> | null {
  if (isFamily(action) && !familyChord(c)) return { ok: false, why: "digit" };
  if (bareKey(action, c)) return { ok: false, why: "editing" };
  if (typesCharacter(c, mac)) return { ok: false, why: "types" };
  // every key the action stands for is looked at, and a refusal names the one that is kept when it is not the chord asked for: one of a
  // family's nine, which the person did not press (⇧⌘7 asked for, ⇧⌘3 is the screenshot), or the lane switcher's chord with Shift added
  for (const k of held(action, [c])) {
    const reserved = reservedFor(k, mac);
    if (reserved) return { ok: false, why: reserved, ...(sameChord(k, c) ? {} : { chord: k }) };
  }
  if (PANE_ACTIONS.includes(action) && fixedPaneKey(c, mac)) return { ok: false, why: "pane" };
  return null;
}

/** Why chord `c` cannot be given to `action` now, or null: the checks Settings makes for every key. */
function problem(keys: Keys, action: KeyAction, c: Chord, mac: boolean): Exclude<SetResult, { ok: true }> | null {
  const bad = invalid(action, c, mac);
  if (bad) return bad;
  const by = takenBy(keys, action, c);
  return by ? { ok: false, why: "taken", by } : null;
}

/** A chord as the action keeps it: a family's is its modifiers with the digit 1. */
const kept = (action: KeyAction, c: Chord): Chord => (isFamily(action) ? (familyChord(c) ?? c) : c);

/** The chords of `list` once each, in order. */
const once = (list: readonly Chord[]): Chord[] => list.filter((c, i) => list.findIndex((d) => sameChord(c, d)) === i);

/** Sets an action's keys, after the same checks Settings makes: refused (with why) when a chord is kept by the system or
 *  text editing, or another action has it, or there are more than `MAX_KEYS`. */
export function setKeys(action: KeyAction, chords: readonly Chord[], mac: boolean = isMacHere()): SetResult {
  const keys = currentKeys(mac);
  const list = once(chords.map((c) => kept(action, c)));
  if (list.length > MAX_KEYS) return { ok: false, why: "count" };
  for (const c of list) {
    const bad = problem(keys, action, c, mac);
    if (bad) return bad;
  }
  saveOwn({ ...readOwn(), [action]: list });
  return { ok: true };
}

/** Gives an action one more key, beside the ones it has (item 99: ⌘N and ⌘⇧O are both New chat). Only the new chord is checked: the
 *  ones it has are the person's, or the defaults, as they stand. A key the action already has is left as it is. */
export function addKey(action: KeyAction, chord: Chord, mac: boolean = isMacHere()): SetResult {
  const keys = currentKeys(mac);
  const c = kept(action, chord);
  const have = keys[action];
  if (have.some((k) => sameChord(k, c))) return { ok: true };
  if (have.length >= MAX_KEYS) return { ok: false, why: "count" };
  const bad = problem(keys, action, c, mac);
  if (bad) return bad;
  saveOwn({ ...readOwn(), [action]: [...have, c] });
  return { ok: true };
}

/** Takes one key off an action, which then has the others, or none. */
export function removeKey(action: KeyAction, chord: Chord, mac: boolean = isMacHere()): void {
  saveOwn({ ...readOwn(), [action]: currentKeys(mac)[action].filter((k) => !sameChord(k, chord)) });
}

/** What taking chord `c` for `action` would do: the actions that give it up, each of which has it as one of its own stored keys, or why
 *  not. A family does not take, and a family's key is not taken from it (the person changes the family's row first); nor is a key an
 *  action has only because it stands for more than it stores, the lane switcher's Shift variant, which would take the switcher's own key
 *  with it. Several actions may have the same stored key, and all give it up. */
function planTake(keys: Keys, action: KeyAction, c: Chord, mac: boolean): { give: KeyAction[] } | Exclude<SetResult, { ok: true }> {
  const owners = isFamily(action) ? [] : ownersOf(keys, action, c);
  if (!owners.length) return { ok: false, why: "taken" };
  const odd = owners.find((a) => isFamily(a) || !keys[a].some((k) => sameChord(k, c)));
  if (odd) return { ok: false, why: "taken", by: odd };
  return invalid(action, c, mac) ?? { give: owners };
}

/** Whether `takeKey` would take chord `chord` for `action` now: what Settings offers as Use it here instead only where it can. */
export function canTakeKey(action: KeyAction, chord: Chord, mac: boolean = isMacHere()): boolean {
  return "give" in planTake(currentKeys(mac), action, kept(action, chord), mac);
}

/** Gives `chord` to `action` although another action has it, which then loses that one key (and has none if it was its only one).
 *  With `replace` the action has only that key afterwards, as Change leaves it; without, the key joins the ones it has, as Add does.
 *  Refused, and nothing changed, where `planTake` says it cannot be taken; with the reasons of `addKey` otherwise. */
export function takeKey(action: KeyAction, chord: Chord, mac: boolean = isMacHere(), replace = false): SetResult {
  const keys = currentKeys(mac);
  const c = kept(action, chord);
  const plan = planTake(keys, action, c, mac);
  if (!("give" in plan)) return plan;
  const have = replace ? [] : keys[action];
  const next = have.some((k) => sameChord(k, c)) ? have : [...have, c];
  if (next.length > MAX_KEYS) return { ok: false, why: "count" };
  saveOwn({ ...readOwn(), ...Object.fromEntries(plan.give.map((a) => [a, keys[a].filter((k) => !sameChord(k, c))])), [action]: next });
  return { ok: true };
}

/** Whether `action`'s chord `c` is a default that gives way (item 301b): the two newest chat actions have defaults (⌘N for New chat,
 *  ⇧⌘N for New session), and Search's two, ⌘K and ⇧⌘P (item 354), can land on a key the person had saved for another action before,
 *  such as New session on ⌘N. The saved key wins when a key is pressed (`shortcutFor` asks this), so a hint must not offer the default that would never act. */
export function givesWay(keys: Keys, action: KeyAction, c: Chord, mac: boolean): boolean {
  if (action !== "new-session" && action !== "new-chat" && action !== "search") return false;
  const defaults = defaultKeys(mac);
  const isDefault = (a: KeyAction, k: Chord) => defaults[a].some((d) => sameChord(k, d));
  // Another action holds the chord by its effective chords: a saved lane switcher on ⌘P also opens on ⇧⌘P (`held`), and that press
  // must stay the switcher's, as it was before Search's default came to ⇧⌘P.
  return isDefault(action, c) && KEY_ACTIONS.some((o) => o !== action && held(o, keys[o]).some((d) => sameChord(c, d)) && !isDefault(o, c));
}

/** Whether two lists of chords are the same chords in the same order. */
export const sameKeys = (a: readonly Chord[], b: readonly Chord[]): boolean => a.length === b.length && a.every((c, i) => sameChord(c, b[i]!));

/** The actions whose keys are not their defaults'. */
export const changedKeys = (keys: Keys, defaults: Keys): KeyAction[] => KEY_ACTIONS.filter((a) => !sameKeys(keys[a], defaults[a]));

/** An action back to its default keys, or every action when none is named. One action is refused, and left as it is, when one of its
 *  defaults is another action's now (a key it gave up and someone took): `by` names that action and `chord` the key, and the person
 *  gives it up there first, as for any key. Resetting every action puts every default back at once, so it cannot conflict. */
export function resetKeys(action?: KeyAction, mac: boolean = isMacHere()): SetResult {
  if (!action) {
    saveOwn({});
    return { ok: true };
  }
  const keys = currentKeys(mac);
  for (const c of defaultKeys(mac)[action]) {
    const by = takenBy(keys, action, c);
    if (by) return { ok: false, why: "taken", by, chord: c };
  }
  const next = { ...readOwn() };
  delete next[action];
  saveOwn(next);
  return { ok: true };
}

export const onKeysChange = (fn: () => void) => listeners.subscribe(fn);

/** While Settings waits for the person to press an action's new keys, no shortcut acts on what they press (shortcuts.ts). */
let recording = false;
export const keysRecording = () => recording;
export function setKeysRecording(on: boolean): void {
  recording = on;
}
/** For tests: forget what was read, so the next read is from storage; whoever shows keys reads them again. */
export function forgetKeys(): void {
  own = null;
  listeners.emitSnapshot();
}
