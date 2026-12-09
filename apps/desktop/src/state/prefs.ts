// What this computer keeps for the view model (the look, the theme, the pinned bots and the roster), read
// tolerantly, and the first state built from it. Split out of store.ts (item 125d), which re-exports what it
// exported before.
import { DICT, lang as langInEffect, readLang } from "../i18n";
import { FIRST_RUN_ASK_KEY, FIRST_RUN_RESUME_KEY, firstRunEntry, ONBOARDED_KEY, parseFirstRunAsk, parseFirstRunResume, startFlow } from "../onboarding/flow";
import { parseShop, SHOP_KEY } from "../onboarding/shop";
import type { Bot } from "../lib/protocol";
import { isThemeId } from "../theme/themes";
import { parsePick, type FacePick } from "@manut/faces";
import { BUBBLE_STYLES, CHAT_WIDTHS, PALETTES, type Theme, type Palette, type BubbleStyle, type ChatWidth, type FontChoice, FONT_CHOICES, type Look, type AppState } from "./types";

/** The Chat board's look (item 85f): an answer on the page with only the person's message in a bubble ("open"), at
 *  the board's sizes ("medium": a 17px answer, a 15px message), in the brand's colours and the board's 696px column, with
 *  the team's faces moving (item 322) unless the person or the system's reduced motion stills them. */
export const DEFAULT_LOOK: Look = { palette: "manut", bubbles: "open", text: "medium", width: "medium", faces: "move", font: "system" };
/** Saved looks carry this from item 85f on. A look saved before it held the old defaults (soft bubbles, small text)
 *  whenever the person changed anything else, since the whole look is saved at once: those two values meant "as the
 *  app draws it" and read as today's defaults. A choice made since is kept as it is. */
export const LOOK_VERSION = 2;

/** A saved look (`manut.look`), read tolerantly: an unknown value falls back to the default. The colours are the brand's
 *  or a theme id of the person's own (whether that theme is still kept is the theme's business: src/theme/apply.ts draws
 *  the brand's for one that is gone); a colour set the old picker saved is neither. The chat width and the faces' moves
 *  were added without a new version: a look saved before either has none and reads as what the app always drew (the
 *  medium column, faces that move); nor was the font (item 99e), which reads as the computer's own. */
export function parseLook(raw: string | null): Look {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Look> & { v?: unknown }) : {};
    const before = v.v !== LOOK_VERSION;
    const bubbles = BUBBLE_STYLES.includes(v.bubbles as BubbleStyle) && !(before && v.bubbles === "soft") ? (v.bubbles as BubbleStyle) : DEFAULT_LOOK.bubbles;
    const text = v.text === "small" || v.text === "medium" || v.text === "large" ? (before && v.text === "small" ? DEFAULT_LOOK.text : v.text) : DEFAULT_LOOK.text;
    return {
      palette: PALETTES.includes(v.palette as Palette) || isThemeId(v.palette) ? (v.palette as Palette) : DEFAULT_LOOK.palette,
      bubbles,
      text,
      width: CHAT_WIDTHS.includes(v.width as ChatWidth) ? (v.width as ChatWidth) : DEFAULT_LOOK.width,
      faces: v.faces === "still" ? "still" : DEFAULT_LOOK.faces,
      font: FONT_CHOICES.includes(v.font as FontChoice) ? (v.font as FontChoice) : DEFAULT_LOOK.font,
    };
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

/** What `manut.look` holds: the look and the version it was saved under. */
export const savedLook = (look: Look): string => JSON.stringify({ ...look, v: LOOK_VERSION });

function readLook(): Look {
  try {
    return parseLook(typeof localStorage !== "undefined" ? localStorage.getItem("manut.look") : null);
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

/** Where each member's chosen look is kept on this computer (item 322). */
export const FACES_KEY = "manut.faces";

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The members' chosen looks as `manut.faces` holds them, by team (runtime/index.ts `teamKey`), then by member, read
 *  tolerantly: a member's entry is kept only when it is a colour of the fixed set and a thing of the list (`parsePick`),
 *  so nothing else saved there ever reaches a face, and a team left with none is dropped. */
export function parseFaces(raw: string | null): Record<string, Record<string, FacePick>> {
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!isRecord(v)) return {};
    const teams: [string, Record<string, FacePick>][] = [];
    for (const [team, members] of Object.entries(v)) {
      if (!team || team.length > 512 || !isRecord(members)) continue;
      const kept: [string, FacePick][] = [];
      for (const [member, pick] of Object.entries(members)) {
        const ok = parsePick(pick);
        if (ok && member && member.length <= 128) kept.push([member, ok]);
      }
      // built from their entries, never by assignment, so a team or a member saved as `__proto__` stays an entry of its
      // own and cannot change what the record is
      if (kept.length) teams.push([team, Object.fromEntries(kept)]);
    }
    return Object.fromEntries(teams);
  } catch {
    return {};
  }
}

function readFaces(): Record<string, Record<string, FacePick>> {
  try {
    return parseFaces(typeof localStorage !== "undefined" ? localStorage.getItem(FACES_KEY) : null);
  } catch {
    return {};
  }
}

export function readList(key: string): string[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The saved roster, or null when this computer has none yet (a fresh install, or manut before the roster). */
function readRoster(): string[] | null {
  try {
    if (typeof localStorage === "undefined" || localStorage.getItem(ROSTER_KEY) === null) return null;
  } catch {
    return null;
  }
  return readList(ROSTER_KEY);
}

export const ROSTER_KEY = "manut.roster";

/** The first roster (no `manut.roster` yet): the bot saved for resume, then the pinned bots that still exist; with
 *  neither, the default profile (else the first bot). Bots the person hid from the old sidebar never enter it.
 *  `all`: with nothing saved, every bot joins, the default one first (`StoreOptions.firstRoster`). */
export function seedRoster(bots: readonly Bot[], resumeBot: string | null, pinned: readonly string[], hidden: readonly string[], all = false): string[] {
  const ok = (n: string | null): n is string => !!n && !hidden.includes(n) && bots.some((b) => b.name === n);
  const out: string[] = [];
  for (const n of [resumeBot, ...pinned]) if (ok(n) && !out.includes(n)) out.push(n);
  if (out.length) return out;
  const shown = bots.filter((b) => !hidden.includes(b.name));
  const first = shown.find((b) => b.is_default) ?? shown.find((b) => b.name === "default") ?? shown[0] ?? bots[0];
  if (!first) return [];
  return all ? [first.name, ...shown.filter((b) => b.name !== first.name).map((b) => b.name)] : [first.name];
}

export function saveList(key: string, v: string[]): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* no storage */
  }
}

export function readTheme(): Theme {
  try {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem("manut.theme") : null;
    if (v === "dark" || v === "light" || v === "system") return v;
  } catch {
    /* no storage */
  }
  return "system";
}

/** What this computer keeps under `key`, or null when it keeps nothing there or has no storage to read. */
export function readStored(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    /* no storage, or full: the state still holds it for this run */
  }
}

/** Drops `key` from localStorage if storage is available, swallowing quota or security errors. */
export function removeStored(key: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(key);
  } catch {
    /* no storage */
  }
}

/** The language the window is in, for the picker and `kitWords`: the saved one when its dictionary is in place, else the
 *  one in effect (English after a failed load), so the picker never names a language the page is not showing. The saved
 *  choice itself is left alone for the next start (item rfb1, CodeRabbit on #733). */
function shownLang() {
  const saved = readLang();
  return DICT[saved] ? saved : langInEffect();
}

export function initialState(): AppState {
  const onboarded = readStored(ONBOARDED_KEY);
  const shop = parseShop(readStored(SHOP_KEY));
  // A first run closed mid-way reopens on the same question holding its draft (item 329b); without a resume snapshot,
  // it opens on Welcome holding whatever an earlier run saved.
  const resume = onboarded === "1" ? null : parseFirstRunResume(readStored(FIRST_RUN_RESUME_KEY), shop);
  const entry = firstRunEntry(onboarded, resume);
  const firstRunAsk = parseFirstRunAsk(readStored(FIRST_RUN_ASK_KEY), shop, onboarded);
  return {
    conn: "closed",
    hello: null,
    lastError: null,
    bots: [],
    botsRead: "pending",
    selectedBot: null,
    chats: {},
    unread: {},
    elsewhere: {},
    peeks: {},
    routines: {},
    automations: null,
    models: {},
    agentBox: {},
    replyTo: {},
    threads: {},
    threadsLoading: false,
    shops: { list: [], current: null, left: [], dismissed: [], loaded: false, switching: null },
    ui: {
      panelOpen: false,
      panelTab: "details",
      runId: null,
      panelMax: false,
      draft: null,
      theme: readTheme(),
      look: readLook(),
      view: "chat",
      back: "chat",
      findSeq: 0,
      findQuery: "",
      settingsPage: "general",
      pinned: readList("manut.pinned"),
      faces: readFaces(),
      roster: readRoster(),
      focusAsk: null,
      session: null,
      thread: null,
      automation: null,
      canvas: null,
      pluginsBot: null,
      lang: shownLang(),
      shop,
      firstRun: entry ? startFlow(entry, resume?.draft ?? shop) : null,
      hello: null,
      addMemberDraft: null,
      customizeTab: null,
      customizeNight: null,
      firstRunAsk,
    },
  };
}
