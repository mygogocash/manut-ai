// What the Settings sheet and the Search overlay decide, without the drawing (item 340), so each rule is tested on its own
// (test/settingsModel.test.ts).
//
// Nothing here reaches a Mac action that stays on the machine (`STAYS_ON_MACHINE`, remote_gate_table.json): Settings only
// shows what the phone already holds, and the one thing it changes is the phone's own look (the prefs store, item 335c) and
// this phone's notifications, through the same switch the Your Mac page has. Search reads what is already loaded and
// asks for nothing.
import { maskSecrets } from "@manut/mask-secrets";

export type Theme = "light" | "dark" | "system";
export const THEMES: readonly Theme[] = ["light", "dark", "system"];

/** The three steps the prefs store keeps (prefsSchema.ts `MOBILE_TEXT_SIZES`), which the kit's type scale reads from
 *  `html[data-text]` (packages/ui-kit/type-scale.css). */
export type TextSize = "small" | "medium" | "large";
export const TEXT_SIZES: readonly TextSize[] = ["small", "medium", "large"];

/** The phone's look, as a store holds it (item 335c's non-secret prefs; item 339 hands it to the host). `set` changes
 *  some of it and keeps the rest. Nothing in it is a secret, a chat or a query. */
export interface SettingsPrefs {
  readonly theme: Theme;
  /** Pure black in dark, for an OLED screen (Gate G1). Only meant while the screen is dark. */
  readonly oledDark: boolean;
  readonly textSize: TextSize;
  set(change: Partial<{ theme: Theme; oledDark: boolean; textSize: TextSize }>): void;
}

/** What a host knows that the sheet cannot read from the Macs: each field is given only where it works now, and a row
 *  with nothing behind it is left out, never drawn disabled. */
export interface HostSettings {
  /** The app's version, under the info button. */
  version: string;
  /** Who is signed in and their workspace, where there is a sign-in (`/app/`; the phone has none yet). */
  person?: { name?: string; workspace?: string };
  /** The existing way to change workspace, where there is one. */
  switchWorkspace?: () => void;
  /** The person's workspaces and the one the controls (Scheduled, Customize, Budget) work on now, where the host can switch between
   *  them (item 344a). Drawn only when there are two or more; choosing one changes the workspace and nothing else, and sends nothing. */
  workspaces?: { current: string; options: readonly { id: string; name: string }[]; choose: (id: string) => void };
  /** Data controls (item 344b): a row that opens the host's page for export, deleting a chat and deleting the account, with its
   *  own label, given only where the person owns the workspace being worked on. Opening it sends nothing. */
  data?: { label: string; open: () => void };
  prefs?: SettingsPrefs;
  /** The language the app is shown in, as the app names it. Read-only: no language is switchable yet. */
  language?: string;
  /** What the workspace has used and may use this month, in integer satang (money is never a float). `freeCap` when the API
   *  says the workspace is spending within the free allowance a new workspace has until Manut AI counts it in (item 305c), so
   *  the limit is named as that. */
  budget?: { spentSatang: number; capSatang: number; freeCap?: true };
  /** The phone guards the keys to its paired Macs with Face ID. */
  faceId?: boolean;
  /** Signing out, where there is a sign-in. Practice mode shows its own way out instead. */
  signOut?: { run: () => void; busy?: boolean; error?: string | null };
}

/** Whether the screen is dark now under `theme`, for showing the pure-black switch only then. */
export function isDark(theme: Theme): boolean {
  if (theme !== "system") return theme === "dark";
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
}

// ---- Search -----------------------------------------------------------------------------------------------------------

/** One thing the person can open from a result. `text` is more of it to look through (a chat's last words, a request's
 *  command); it is never shown whole, only a few words around a match. */
export interface SearchItem {
  readonly id: string;
  readonly title: string;
  readonly text?: string;
  /** A line under the title where nothing in `text` matched: where it is (a Mac's name, a count). */
  readonly meta?: string;
  readonly open: () => void;
}

/** What is already loaded, in the order Search shows it: what waits for the person first, then chats, then projects and files. */
export interface SearchSources {
  readonly waiting: readonly SearchItem[];
  readonly chats: readonly SearchItem[];
  readonly projects: readonly SearchItem[];
}

export const SEARCH_GROUPS = ["waiting", "chats", "projects"] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

export interface SearchHit {
  readonly id: string;
  readonly title: string;
  /** A few words around the match, masked, or the item's `meta`, or nothing. */
  readonly snippet: string | null;
  readonly open: () => void;
}

/** How many words either side of a match a snippet keeps, in characters. */
export const SNIPPET_BEFORE = 24;
export const SNIPPET_AFTER = 56;

const fold = (text: string): string => text.normalize("NFC").toLocaleLowerCase();

/** A few words of `text` around the first place `needle` (folded) is in it, with an ellipsis where it was cut. */
function around(text: string, needle: string): string | null {
  const at = fold(text).indexOf(needle);
  if (at < 0) return null;
  // Folding can change a letter's length (a few scripts); the match is looked for again in the text as it was folded, and
  // a position past the text's end is held to it.
  const from = Math.max(0, at - SNIPPET_BEFORE);
  const to = Math.min(text.length, at + needle.length + SNIPPET_AFTER);
  const one = text.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${one}${to < text.length ? "…" : ""}`;
}

/** The hits for `query` in each group that has any, in `SEARCH_GROUPS` order. An empty or blank query finds nothing (the
 *  overlay shows its empty state). Words are masked (`@manut/mask-secrets`) before they are looked through and before they are
 *  shown, so a key in a chat can neither be read from a snippet nor found by typing it. The query itself is used here and
 *  nowhere else: it is never stored, logged or sent. */
export function searchOf(sources: SearchSources, query: string, mask: (text: string) => string = maskSecrets): { group: SearchGroup; hits: SearchHit[] }[] {
  const needle = fold(query.trim());
  if (needle === "") return [];
  const out: { group: SearchGroup; hits: SearchHit[] }[] = [];
  for (const group of SEARCH_GROUPS) {
    const hits: SearchHit[] = [];
    for (const item of sources[group]) {
      const title = mask(item.title);
      const text = item.text === undefined ? null : mask(item.text);
      const inTitle = fold(title).includes(needle);
      const snippet = text === null ? null : around(text, needle);
      if (!inTitle && snippet === null) continue;
      hits.push({ id: item.id, title, snippet: snippet ?? (item.meta !== undefined ? mask(item.meta) : null), open: item.open });
    }
    if (hits.length > 0) out.push({ group, hits });
  }
  return out;
}
