// What the phone's chat frame (item 330, docs/design/redesign/flows/machines.md, "Chat on the phone" and "Approve on the
// phone") reads from the shared client, apart from how it is drawn, so each rule is tested on its own (test/frameModel.test.ts):
// every chat of every paired Mac, the chat the app opens on, the drawer's days, the count that needs the person, which
// approval the bottom sheet shows next, and when a swipe counts.
//
// Nothing here answers anything. The sheet only ever shows an ask; Allow once and No stay `MacRemote`'s, which the Mac
// settles through the same entry its own card uses (apps/desktop/src/remote/fromStore.ts, approval-core's rule that an ask
// settles once). Closing a sheet, however it is closed, changes nothing but what is on the phone's screen.
import type { ApprovalAsk, AskState, ChatRow, MacRemote, MacView, Machines } from "@manut/machine-client";
import { dayOffset, formatClock } from "@manut/format";
import { maskSecrets } from "@manut/mask-secrets";

type Paired = Extract<MacView, { phase: "paired" }>;

/** One chat as the drawer lists it: the Mac it is on (its id in `Machines`, and its name when the Mac has said it) and its row. */
export interface PhoneChat {
  readonly host: string;
  readonly machine: string | null;
  readonly row: ChatRow;
}

/** Where a chat lives: the Mac's id and the chat's own id on that Mac. Two Macs can each have a chat named `buddy`. */
export interface ChatPlace {
  readonly host: string;
  readonly chat: string;
}

export const samePlace = (a: ChatPlace | null, b: ChatPlace | null): boolean => !!a && !!b && a.host === b.host && a.chat === b.chat;

/** Every chat of every paired Mac, newest first. A Mac whose list has not arrived adds nothing yet. */
export function chatsOf(machines: Pick<Machines, "entries">): PhoneChat[] {
  const all: PhoneChat[] = [];
  for (const entry of machines.entries) {
    const view = entry.remote.view;
    if (view.phase !== "paired" || !view.chats) continue;
    const machine = view.machine?.status.name ?? null;
    for (const row of view.chats) all.push({ host: entry.id, machine, row });
  }
  return all.toSorted((a, b) => b.row.updatedAt - a.row.updatedAt);
}

/** Whether every paired Mac that is on its way has said which chats it has, on the link that is up (the shared client's
 *  `listed`: the list a Mac held before a drop, or while the app was out of view, is not its word now), so the app can choose
 *  where to open and tell a list being read from one that is empty. A Mac that is down, cleared or forgotten will not say it
 *  soon, and is not waited for. */
export function listsSettled(machines: Pick<Machines, "entries">): boolean {
  return machines.entries.every(({ remote }) => {
    const view = remote.view;
    if (view.phase !== "paired") return view.phase !== "checking";
    return view.listed || view.link === "down" || view.cleared || view.forgotten;
  });
}

/** Whether the app may say that nothing needs the person: every Mac is connected and has said which chats it has on that
 *  link (`listed`, not merely holds a list: one kept through a drop or out of view may lack an approval that came since), and
 *  none of them waits. A Mac that cannot be asked may be holding an approval, so while one is away, being reached, being
 *  read, cleared or forgotten, a page says only what it knows (its note), never "all clear" over a list it cannot vouch for. A
 *  list a Mac says is partial (item 222b: its window is closed, and a chat its core does not record may be waiting) is not one
 *  it vouches for either. */
export function allClear(machines: Pick<Machines, "entries">, chats: readonly PhoneChat[]): boolean {
  if (chats.some((c) => c.row.state === "needs_you")) return false;
  return machines.entries.every(({ remote }) => {
    const view = remote.view;
    return view.phase === "paired" && view.link === "live" && view.listed && !view.forgotten && view.partial !== true;
  });
}

/** Whether a paired Mac's newest list holds only some of its chats (item 222b): the drawer then says that the rest show once
 *  Manut AI is open on that Mac. */
export function listsPartial(machines: Pick<Machines, "entries">): boolean {
  return machines.entries.some(({ remote }) => remote.view.phase === "paired" && remote.view.partial === true);
}

/** Each paired Mac's id with whether its newest list is partial (item 222b), so a change in the whole can be told from a Mac going
 *  away: forgetting a partial Mac makes `listsPartial` false though no list was restored (CodeRabbit on #987). */
export function partialHosts(machines: Pick<Machines, "entries">): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const { id, remote } of machines.entries) if (remote.view.phase === "paired") out.set(id, remote.view.partial === true);
  return out;
}

/** The chat the app opens on (the design's "the last chat"): the newest that needs the person, so a notification, which
 *  says only that a Mac needs them, lands on what it was about; else the newest chat. Null opens Manut's page, the greeting. */
export function firstChat(chats: readonly PhoneChat[]): PhoneChat | null {
  return chats.find((c) => c.row.state === "needs_you") ?? chats[0] ?? null;
}

/** The chats that wait on the person, oldest first, as the Needs you page lists them ("so nothing hides in a long chat"). */
export function waitingChats(chats: readonly PhoneChat[]): PhoneChat[] {
  return chats.filter((c) => c.row.state === "needs_you").toReversed();
}

/** Manut's page's three suggestions: what needs the person first, newest first, then the newest of the rest. */
export function suggestions(chats: readonly PhoneChat[], count = 3): PhoneChat[] {
  return [...chats.filter((c) => c.row.state === "needs_you"), ...chats.filter((c) => c.row.state !== "needs_you")].slice(0, count);
}

export type Day = "today" | "yesterday" | "earlier";

/** The drawer's days, on the shop's calendar, each with its chats newest first. A day with no chat is left out. */
export function byDay(chats: readonly PhoneChat[], now: number): { day: Day; chats: PhoneChat[] }[] {
  return daysOf(chats, (chat) => chat.row.updatedAt * 1000, now);
}

/** The same days for any list, each item placed by when it was last written (`msOf`, in milliseconds): the drawer puts a
 *  workspace's chats (item 343) in them beside the Macs'. */
export function daysOf<T>(items: readonly T[], msOf: (item: T) => number, now: number): { day: Day; chats: T[] }[] {
  const days: Record<Day, T[]> = { today: [], yesterday: [], earlier: [] };
  for (const item of items) {
    const offset = dayOffset(new Date(msOf(item)).toISOString(), now);
    days[offset >= 0 ? "today" : offset === -1 ? "yesterday" : "earlier"].push(item);
  }
  return (["today", "yesterday", "earlier"] as const).filter((day) => days[day].length > 0).map((day) => ({ day, chats: days[day] }));
}

export type Greeting = "morning" | "afternoon" | "evening";

/** The greeting by the shop's clock: morning until noon, afternoon until six, evening after. */
export function greetingAt(now: number): Greeting {
  const hour = Number(formatClock(new Date(now).toISOString()).slice(0, 2));
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

/** The face beside a chat's replies, where the chat says whose it is: on a Mac a member's chat is named by the member's id
 *  (`buddy` is Manut's own), and a coding lane (`agent:`) is Kit's room. Any other chat names nobody, and gets no face. */
export function memberOf(chat: string, family: Readonly<Record<string, unknown>>): string | null {
  if (chat === "buddy") return "manut";
  if (chat.startsWith("agent:")) return "kit";
  return Object.hasOwn(family, chat) ? chat : null;
}

/** What one approval offers this phone now, as the Mac's card offers it (apps/web's `ApprovalCard`, the same rules): Allow
 *  once with the passkey and No, each only where the Mac offers it and the level allows it, and only while the Mac has
 *  answered for this chat on the link that is up (`live`). */
export interface ApprovalOffer {
  readonly once: boolean;
  readonly no: boolean;
  /** Something can be pressed for it now. */
  readonly answerable: boolean;
  /** This phone's answer went through: the ask is settled, and its buttons go. */
  readonly settled: boolean;
  readonly busy: AskState["busy"];
}

export function approvalOffer(ask: ApprovalAsk, state: AskState | null, remote: Pick<MacRemote, "may">, live: boolean): ApprovalOffer {
  const once = ask.offers.includes("once") && remote.may("allow");
  const no = ask.offers.includes("deny") && remote.may("reply", { no: true });
  // A closed ask is already settled and must never offer answer buttons, even before AskState receives a local note.
  const settled = !ask.open || state?.note === "allowed" || state?.note === "declined";
  return {
    once,
    no,
    answerable: live && ask.open && !settled && !ask.needsUpdate && (once || no),
    settled,
    busy: state?.busy ?? null,
  };
}

/** Canonical channel separation between cloud workspace approvals and paired-Mac capabilities (UX X03, #1127). */
export type ApprovalChannel = "cloud_workspace" | "paired_mac";

/** Maps a mobile approval source to its strict authorization channel so cloud and paired-Mac flows never mix. */
export function approvalChannelOf(source: "cloud" | "paired_mac"): ApprovalChannel {
  return source === "cloud" ? "cloud_workspace" : "paired_mac";
}

/** Verifies whether a paired-Mac action (`allow` or `deny`) is allowed for `source`. Cloud workspace approvals never
 *  invoke paired-Mac remote capabilities, and paired-Mac actions still require the Mac grant floor on `remote`. */
export function canUsePairedMacAction(
  source: "cloud" | "paired_mac",
  remote: Pick<MacRemote, "may"> | null | undefined,
  action: "allow" | "deny",
): boolean {
  if (approvalChannelOf(source) !== "paired_mac" || !remote) return false;
  return action === "allow" ? remote.may("allow") : remote.may("reply", { no: true });
}

/** Classification of a mobile route or incoming link while `#1006`, `#1007`, and `#1012` deep links stay separate. */
export type MobileRouteClassification =
  | { readonly supported: true }
  | { readonly supported: false; readonly kind: "deferred_link" | "unknown_route"; readonly label: string };

const SUPPORTED_ROUTE_NAMES: ReadonlySet<string> = new Set([
  "today",
  "home",
  "needs",
  "manut",
  "chat",
  "more",
  "mac",
  "shops",
  "scheduled",
  "customize",
  "sites",
  "data",
  "new",
]);

const DEFERRED_LINK_PREFIXES: readonly string[] = [
  "approval",
  "approvals",
  "approve",
  "task",
  "tasks",
  "job",
  "jobs",
  "activity",
  "history",
  "link",
  "deep",
  "open",
  "handoff",
  "review",
  "decision",
];

const MAX_ROUTE_LABEL = 80;

/** Strips query strings, fragments, secret tokens, opaque path tokens, and control characters so URL secrets never show in UI. */
function safeRouteLabel(raw: string): string {
  const noQuery = raw.split(/[?&#=]/, 1)[0] ?? "";
  // Preserve leading `#` when raw started with `#`, removing only query, fragment, or key-value suffixes.
  const trimmed = raw.startsWith("#") ? `#${raw.slice(1).split(/[?&#=]/, 1)[0] ?? ""}` : noQuery;
  const masked = maskSecrets(trimmed)
    // Redact long opaque URL path tokens (e.g., /approve/<24+ char secret token>) while keeping short readable ids.
    .replace(/\/[A-Za-z0-9_.-]{24,}(?=\/|$)/g, "/[redacted]")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  return masked.length > MAX_ROUTE_LABEL ? `${masked.slice(0, MAX_ROUTE_LABEL - 1)}...` : masked;
}

/** Classifies a hash, path, or custom-scheme route into supported existing navigation vs explicit unsupported routes.
 *  Keeps `#1006`, `#1007`, and `#1012` deferred deep links visibly unsupported instead of activating them early. */
export function classifyMobileRoute(raw: string | null | undefined): MobileRouteClassification {
  const input = (raw ?? "").trim();
  if (input === "" || input === "#" || input === "/" || input === "/app" || input === "/app/" || input === "/app/index.html") {
    return { supported: true };
  }
  if (input.startsWith("#pair=") || input.startsWith("pair=")) {
    return { supported: true };
  }
  if (input.startsWith("/app/chat/")) {
    return { supported: true };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    return { supported: false, kind: "deferred_link", label: safeRouteLabel(input) };
  }
  let normalized = input;
  if (normalized.startsWith("#")) normalized = normalized.slice(1);
  if (normalized.startsWith("/app/")) normalized = normalized.slice("/app/".length);
  else if (normalized.startsWith("/")) normalized = normalized.slice(1);
  const pathOnly = (normalized.split(/[?&]/, 1)[0] ?? "").replace(/\/+$/, "").toLowerCase();
  if (pathOnly === "" || SUPPORTED_ROUTE_NAMES.has(pathOnly)) {
    return { supported: true };
  }
  const firstSegment = pathOnly.split("/", 1)[0] ?? "";
  if (DEFERRED_LINK_PREFIXES.includes(firstSegment)) {
    return { supported: false, kind: "deferred_link", label: safeRouteLabel(input) };
  }
  return { supported: false, kind: "unknown_route", label: safeRouteLabel(input) };
}

/** Whether the chat on screen is answerable from here: the link is up and the Mac has answered for this chat on it. A kept
 *  chat shown on going back has its asks without buttons until then (docs/multi-machine.md, part 13). */
export const chatLive = (view: Paired): boolean => view.link === "live" && !!view.open?.current;

/** The key a presented sheet is remembered by, so one closed is never put up again by itself. */
export const sheetKey = (place: ChatPlace, ask: string): string => JSON.stringify([place.host, place.chat, ask]);

/** The sheets shown so far with `key` added: closed or answered, a sheet is remembered so it does not come back by itself. */
export const rememberSheet = (shown: ReadonlySet<string>, key: string): ReadonlySet<string> => new Set(shown).add(key);

/** The sheets shown so far, forgetting every one of `place`'s chat: opened from Needs you or Manut's cards, a chat puts its
 *  waiting approval up again, even one the person closed before ("Each opens its chat with its approval as a sheet again"). */
export function forgetSheets(shown: ReadonlySet<string>, place: ChatPlace): ReadonlySet<string> {
  // A key is `["host","chat","ask"]`, so every key of this chat begins with its first two items and the comma that leads into
  // the ask. JSON escapes a quote inside a name, so no other chat's key can begin the same way.
  const mine = `${JSON.stringify([place.host, place.chat]).slice(0, -1)},`;
  return new Set([...shown].filter((key) => !key.startsWith(mine)));
}

/** The approval the bottom sheet shows next for the chat on screen: the oldest open one this phone can answer now, that no
 *  sheet has shown before. Oldest is by the ask's own time (`ts`), not by its place in the list, which is the order the asks
 *  came in; two of the same time keep that order. Once shown, closing it is not an answer: the card keeps waiting in the chat
 *  with its own buttons, and the sheet does not come back for it by itself. */
export function sheetAsk(view: MacView, place: ChatPlace, remote: Pick<MacRemote, "may">, shown: ReadonlySet<string>): ApprovalAsk | null {
  if (view.phase !== "paired" || !view.open || view.open.view.chat !== place.chat) return null;
  const live = chatLive(view);
  let oldest: ApprovalAsk | null = null;
  for (const ask of view.open.view.asks) {
    if (ask.kind !== "approval" || !ask.open || shown.has(sheetKey(place, ask.id))) continue;
    const offer = approvalOffer(ask, view.open.asks.get(ask.id) ?? null, remote, live);
    if (offer.answerable && !offer.settled && (oldest === null || ask.ts < oldest.ts)) oldest = ask;
  }
  return oldest;
}

/** Whether the sheet for `ask` should go by itself: this phone's answer settled it, the Mac settled it (or it ended), or the
 *  chat on screen is another one. While an answer is on its way it stays, as the design says ("the sheet can't be swiped
 *  away for that second"). */
export function sheetDone(view: MacView, place: ChatPlace, ask: string): boolean {
  if (view.phase !== "paired" || !view.open || view.open.view.chat !== place.chat) return true;
  const shown = view.open.view.asks.find((a) => a.id === ask);
  const state = view.open.asks.get(ask);
  if (state?.busy) return false;
  return !shown || !shown.open || state?.note === "allowed" || state?.note === "declined";
}

/** How far a finger must travel for a swipe to count, in CSS pixels: far enough that a tap that wobbles or a scroll that
 *  starts sideways is not one, near enough for one thumb. */
export const SWIPE_PX = 48;
/** The drawer's edge: a swipe that opens it starts this close to the screen's left edge, as iOS's own edge swipes do. */
export const EDGE_PX = 24;

/** Whether a drag from (x0, y0) to (x1, y1) is a swipe to the right (`open`), to the left (`close`), or down (`down`):
 *  mostly along its way, and at least `SWIPE_PX` long. */
export function swipeOf(x0: number, y0: number, x1: number, y1: number): "open" | "close" | "down" | null {
  const dx = x1 - x0, dy = y1 - y0;
  if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) return dx > 0 ? "open" : "close";
  if (dy >= SWIPE_PX && dy > Math.abs(dx) * 1.5) return "down";
  return null;
}

/** A message is shown whole up to twelve lines; one longer starts folded with Show all (the design's edge case). Measured
 *  by its own line breaks and length, so it is the same on every screen width the test runs on. */
export const FOLD_LINES = 12;
export function folds(text: string, perLine = 48): boolean {
  let lines = 0;
  for (const line of text.split("\n")) lines += Math.max(1, Math.ceil([...line].length / perLine));
  return lines > FOLD_LINES;
}
