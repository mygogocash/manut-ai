// What the Settings sheet and the Search overlay decide, without the drawing (items 340 and 348c), so each rule is tested
// on its own (test/settingsModel.test.ts).
//
// Nothing here reaches a Mac action that stays on the machine (`STAYS_ON_MACHINE`, remote_gate_table.json): Settings only
// shows what the phone already holds, and the one thing it changes is the phone's own look (the prefs store, item 335c) and
// this phone's notifications, through the same switch the Your Mac page has. Search reads what is already loaded immediately
// and merges debounced live answers from the cloud API (`POST /v1/web/search`) and paired Macs (`search` RPC).
import type { MacSearchScope, SearchFound as MacSearchFound, SearchHit as MacSearchHit } from "@manut/machine-client";
import { maskSecrets } from "@manut/mask-secrets";
import type { CloudSearchHit, CloudSearchOpens, CloudSearchOutcome, CloudSearchScope } from "../cloud/search";

export type Theme = "light" | "dark" | "system";
export const THEMES: readonly Theme[] = ["light", "dark", "system"];

/** The four steps the prefs store keeps (prefsSchema.ts `MOBILE_TEXT_SIZES`), which the kit's type scale reads from
 *  `html[data-text]` (packages/ui-kit/type-scale.css). */
export type TextSize = "small" | "medium" | "large" | "largest";
export const TEXT_SIZES: readonly TextSize[] = ["small", "medium", "large", "largest"];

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
  /** The language the app is shown in, as the app names it, when read-only. */
  language?: string;
  /** Interactive language switcher for hosts that support switching (English / Thai). */
  languagePicker?: { current: string; options: readonly { value: string; label: string }[]; choose: (lang: string) => void };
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

/** Debounce delay before sending live cloud and Mac search requests while the person is typing. */
export const SEARCH_DEBOUNCE_MS = 250;

/** Maximum query length in Unicode code points once trimmed, matching the API (`MAX_QUERY_CHARS`) and Mac (`SEARCH_QUERY_CHARS`). */
export const SEARCH_QUERY_MAX = 100;

/** Maximum hits requested per live source, matching the API and Mac defaults. */
export const SEARCH_RESULT_LIMIT = 20;

/** One thing the person can open from a result. `text` is more of it to look through (a chat's last words, a request's
 *  command); it is never shown whole, only a few words around a match. */
export interface SearchItem {
  readonly id: string;
  readonly title: string;
  readonly text?: string;
  /** A line under the title where nothing in `text` matched: where it is (a Mac's name, a count). */
  readonly meta?: string;
  /** Stable entity key shared with live cloud or Mac results so the same request or chat is not shown twice. */
  readonly dedupeKey?: string;
  readonly open: () => void;
}

/** One paired Mac that Search can ask live through its encrypted remote channel (item 348b). */
export interface MacSearchSource {
  readonly id: string;
  readonly name?: string;
  /** Whether the Mac's link is live right now; offline Macs are not queried and surface an honest offline note if needed. */
  readonly online: boolean;
  /** Already-loaded chat titles keyed by chat id, used as headings when a message or ask snippet matches. */
  readonly chatTitles: ReadonlyMap<string, string>;
  /** Live `MacRemote.search` wrapper, or null when the Mac is offline or predates `search`. */
  readonly search: ((q: string, limit: number, scope?: MacSearchScope) => Promise<MacSearchFound | null>) | null;
  /** Opens the matching chat on this Mac; `waiting` is true for an open ask so its approval sheet comes up again. */
  readonly open: (chat: string, waiting: boolean) => void;
}

/** One signed-in cloud workspace that Search can ask live through `POST /v1/web/search` (item 348a). */
export interface CloudSearchSource {
  readonly workspaceId: string;
  readonly workspaceName?: string;
  readonly role: "owner" | "helper";
  readonly search: (
    input: { q: string; scope: CloudSearchScope; limit: number },
    options: { signal: AbortSignal },
  ) => Promise<CloudSearchOutcome>;
  readonly open: (opens: CloudSearchOpens) => void;
  readonly onSessionEnded?: () => void;
  readonly onOwnerOnly?: () => void;
}

/** Optional live search endpoints attached to `SearchSources` so both hosts can wire cloud and Mac search cleanly. */
export interface LiveSearchSources {
  readonly macs?: readonly MacSearchSource[];
  readonly cloud?: CloudSearchSource | null;
  /** Opens a cloud search hit when the overlay discovers the signed-in session from `CloudSessionProvider`. */
  readonly openCloud?: (opens: CloudSearchOpens) => void;
}

/** What is already loaded, in the order Search shows it: what waits for the person first, then chats, then projects and files. */
export interface SearchSources {
  readonly waiting: readonly SearchItem[];
  readonly chats: readonly SearchItem[];
  readonly projects: readonly SearchItem[];
  readonly live?: LiveSearchSources;
}

export const SEARCH_GROUPS = ["waiting", "chats", "routines", "memory", "projects"] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

/** Scope chips offered by the Search overlay: cloud scopes (`all`, `approvals`, `chat`, `routines`, `memory`) plus local `projects`. */
export const SEARCH_SCOPES = ["all", "approvals", "chat", "routines", "memory", "projects"] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];

export interface SearchHit {
  readonly id: string;
  readonly title: string;
  /** A few words around the match, masked, or the item's `meta`, or nothing. */
  readonly snippet: string | null;
  /** Optional source tag (machine name or Cloud) shown when results span multiple sources. */
  readonly meta?: string;
  /** Entity key used internally when merging local and live hits. */
  readonly dedupeKey?: string;
  readonly open: () => void;
}

/** How many words either side of a match a snippet keeps, in characters. */
export const SNIPPET_BEFORE = 24;
export const SNIPPET_AFTER = 56;

const fold = (text: string): string => text.normalize("NFC").toLocaleLowerCase();

/** True when the trimmed query exceeds `SEARCH_QUERY_MAX` Unicode code points and must not be sent to the API or a Mac. */
export function queryTooLong(query: string): boolean {
  return [...query.trim()].length > SEARCH_QUERY_MAX;
}

/** Which scope chips to offer for the current sources and cloud role. Owner-only scopes (`routines`, `memory`, and cloud
 *  `chat` when no Mac is paired) are omitted rather than shown disabled, and no bar is shown when fewer than two scopes exist. */
export function availableScopes(sources: SearchSources, cloud: { role: "owner" | "helper" } | null): SearchScope[] {
  const hasMacs = (sources.live?.macs?.length ?? 0) > 0;
  const concrete: SearchScope[] = [];
  if (sources.waiting.length > 0 || cloud !== null || hasMacs) concrete.push("approvals");
  if (sources.chats.length > 0 || cloud?.role === "owner" || hasMacs) concrete.push("chat");
  if (cloud?.role === "owner") concrete.push("routines");
  if (cloud?.role === "owner") concrete.push("memory");
  if (sources.projects.length > 0) concrete.push("projects");
  return concrete.length >= 2 ? ["all", ...concrete] : [];
}

/** Maps a UI scope chip to the cloud API's `scope` field for the caller's role, or null when the cloud must not be queried. */
export function cloudScopeFor(scope: SearchScope, role: "owner" | "helper"): CloudSearchScope | null {
  if (scope === "projects") return null;
  if (role === "helper") return scope === "all" || scope === "approvals" ? scope : null;
  return scope;
}

/** Maps a UI scope chip to the Mac remote-channel `search` scope, or null when Macs should not be queried. */
export function macScopeFor(scope: SearchScope): MacSearchScope | null {
  if (scope === "all") return "all";
  if (scope === "approvals") return "waiting";
  if (scope === "chat") return "chats";
  return null;
}

/** Whether paired Macs should be queried for the active scope chip. */
export function macWanted(scope: SearchScope): boolean {
  return macScopeFor(scope) !== null;
}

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

const LOCAL_GROUPS = ["waiting", "chats", "projects"] as const;

/** The hits for `query` in each local group that has any, in `waiting`, `chats`, `projects` order. An empty or blank query
 *  finds nothing (the overlay shows its empty state). Words are masked (`@manut/mask-secrets`) before they are looked through
 *  and before they are shown, so a key in a chat can neither be read from a snippet nor found by typing it. The query itself
 *  is used here and nowhere else: it is never stored, logged or sent. */
export function searchOf(sources: SearchSources, query: string, mask: (text: string) => string = maskSecrets): { group: SearchGroup; hits: SearchHit[] }[] {
  const needle = fold(query.trim());
  if (needle === "") return [];
  const out: { group: SearchGroup; hits: SearchHit[] }[] = [];
  for (const group of LOCAL_GROUPS) {
    const hits: SearchHit[] = [];
    for (const item of sources[group]) {
      const title = mask(item.title);
      const text = item.text === undefined ? null : mask(item.text);
      const inTitle = fold(title).includes(needle);
      const snippet = text === null ? null : around(text, needle);
      if (!inTitle && snippet === null) continue;
      hits.push({
        id: item.id,
        title,
        snippet: snippet ?? (item.meta !== undefined ? mask(item.meta) : null),
        ...(item.dedupeKey ? { dedupeKey: item.dedupeKey } : {}),
        open: item.open,
      });
    }
    if (hits.length > 0) out.push({ group, hits });
  }
  return out;
}

export interface MergeSearchInput {
  readonly local: readonly { group: SearchGroup; hits: readonly SearchHit[] }[];
  readonly scope: SearchScope;
  readonly cloud: {
    readonly workspaceId: string;
    readonly workspaceName?: string;
    readonly hits: readonly CloudSearchHit[];
    readonly open: (opens: CloudSearchOpens) => void;
    readonly inCloudLabel: string;
  } | null;
  readonly macs: readonly { readonly source: MacSearchSource; readonly hits: readonly MacSearchHit[] }[];
  readonly showWhere: boolean;
  readonly mask?: (text: string) => string;
}

function localGroupAllowed(group: SearchGroup, scope: SearchScope): boolean {
  if (scope === "all") return true;
  if (scope === "approvals") return group === "waiting";
  if (scope === "chat") return group === "chats";
  if (scope === "projects") return group === "projects";
  return false;
}

/** Merges instant in-memory hits with live cloud (`POST /v1/web/search`) and Mac (`search` RPC) hits into ordered groups.
 *  Waiting asks stay prioritized on top, local hits for the same Mac chat or cloud approval are deduplicated cleanly, and
 *  masked snippets from the API and Mac are rendered verbatim without unmasking or alteration. */
export function mergeSearchResults(input: MergeSearchInput): { group: SearchGroup; hits: SearchHit[] }[] {
  const { local, scope, cloud, macs, showWhere, mask = maskSecrets } = input;
  const buckets: Record<SearchGroup, SearchHit[]> = {
    waiting: [],
    chats: [],
    routines: [],
    memory: [],
    projects: [],
  };

  // Live Mac hits carry exact message and ask snippets, so when a Mac has answered for a chat we replace that chat's
  // coarser local row in the same group while keeping local rows for offline or unanswered Macs. Preserving the replaced
  // local row's `id` on the first live replacement keeps its DOM button mounted so keyboard focus never drops on arrival.
  const macWaitingChats = new Set<string>();
  const macRegularChats = new Set<string>();
  if (macWanted(scope)) {
    for (const entry of macs) {
      for (const hit of entry.hits) {
        if (hit.waiting && scope !== "chat") macWaitingChats.add(`mac-waiting:${entry.source.id}\n${hit.chat}`);
        else if (!hit.waiting && scope !== "approvals") macRegularChats.add(`mac-chat:${entry.source.id}\n${hit.chat}`);
      }
    }
  }

  // Local hits go in first so in-memory waiting approvals stay at the very top with zero flicker.
  const localIndexByKey = new Map<string, { group: SearchGroup; index: number }>();
  const replacedLocalIds = new Map<string, string[]>();
  for (const section of local) {
    if (!localGroupAllowed(section.group, scope)) continue;
    for (const hit of section.hits) {
      if (hit.dedupeKey && (macWaitingChats.has(hit.dedupeKey) || macRegularChats.has(hit.dedupeKey))) {
        const list = replacedLocalIds.get(hit.dedupeKey);
        if (list) list.push(hit.id);
        else replacedLocalIds.set(hit.dedupeKey, [hit.id]);
        continue;
      }
      const index = buckets[section.group].length;
      buckets[section.group].push(hit);
      if (hit.dedupeKey) localIndexByKey.set(hit.dedupeKey, { group: section.group, index });
    }
  }

  // Merge live Mac hits, preserving the Mac's masked snippets strictly verbatim.
  if (macWanted(scope)) {
    for (const { source, hits } of macs) {
      const where = showWhere && source.name ? source.name : undefined;
      for (const [index, hit] of hits.entries()) {
        const isWaiting = hit.waiting === true;
        if (scope === "approvals" && !isWaiting) continue;
        if (scope === "chat" && isWaiting) continue;
        const group: SearchGroup = isWaiting ? "waiting" : "chats";
        const rawTitle = source.chatTitles.get(hit.chat);
        const chatTitle = rawTitle ? mask(rawTitle) : null;
        const dedupeKey = `${isWaiting ? "mac-waiting" : "mac-chat"}:${source.id}\n${hit.chat}`;
        const reusedId = replacedLocalIds.get(dedupeKey)?.shift();
        const id = reusedId ?? `mac:${source.id}\n${hit.chat}\n${hit.kind}\n${hit.ref ?? "title"}\n${index}`;
        const open = () => source.open(hit.chat, isWaiting);
        if (hit.kind === "title") {
          buckets[group].push({
            id,
            title: hit.snippet,
            snippet: null,
            ...(where ? { meta: where } : {}),
            open,
          });
        } else {
          buckets[group].push({
            id,
            title: chatTitle ?? hit.snippet,
            snippet: chatTitle ? hit.snippet : null,
            ...(where ? { meta: where } : {}),
            open,
          });
        }
      }
    }
  }

  // Merge live cloud hits, preserving the API's masked snippets strictly verbatim.
  if (cloud) {
    const cloudWhere = showWhere ? (cloud.workspaceName ?? cloud.inCloudLabel) : undefined;
    for (const hit of cloud.hits) {
      if (hit.kind === "approval") {
        if (scope !== "all" && scope !== "approvals") continue;
        const key = `approval:${cloud.workspaceId}/${hit.opens.kind === "approval" ? hit.opens.requestId : hit.id}`;
        const existing = localIndexByKey.get(key);
        if (existing) {
          const prior = buckets[existing.group][existing.index]!;
          buckets[existing.group][existing.index] = {
            ...prior,
            snippet: hit.snippet,
            ...(cloudWhere ? { meta: cloudWhere } : {}),
          };
          continue;
        }
        buckets.waiting.push({
          id: `cloud:approval:${cloud.workspaceId}/${hit.id}`,
          title: hit.snippet,
          snippet: null,
          ...(cloudWhere ? { meta: cloudWhere } : {}),
          open: () => cloud.open(hit.opens),
        });
      } else if (hit.kind === "thread" || hit.kind === "message") {
        if (scope !== "all" && scope !== "chat") continue;
        buckets.chats.push({
          id: `cloud:${hit.kind}:${cloud.workspaceId}/${hit.id}`,
          title: hit.snippet,
          snippet: null,
          ...(cloudWhere ? { meta: cloudWhere } : {}),
          open: () => cloud.open(hit.opens),
        });
      } else if (hit.kind === "routine") {
        if (scope !== "all" && scope !== "routines") continue;
        buckets.routines.push({
          id: `cloud:routine:${cloud.workspaceId}/${hit.id}`,
          title: hit.snippet,
          snippet: null,
          ...(cloudWhere ? { meta: cloudWhere } : {}),
          open: () => cloud.open(hit.opens),
        });
      } else if (hit.kind === "fact") {
        if (scope !== "all" && scope !== "memory") continue;
        buckets.memory.push({
          id: `cloud:fact:${cloud.workspaceId}/${hit.id}`,
          title: hit.snippet,
          snippet: null,
          ...(cloudWhere ? { meta: cloudWhere } : {}),
          open: () => cloud.open(hit.opens),
        });
      }
    }
  }

  return SEARCH_GROUPS.filter((group) => buckets[group].length > 0).map((group) => ({ group, hits: buckets[group] }));
}
