// The questions the views ask of the state: a bot's timeline, the asks still waiting and how they read, the
// sidebar's bots, the shop's name. Split out of store.ts (item 125d), which re-exports every one. The two
// memos are module-level and live here only.
import { maskCommand, revealHidden } from "../lib/secrets";
import { t as tr } from "../i18n";
import type { Bot, ShopRow } from "../lib/protocol";
import type { SubagentRow, ApprovalItem, ClarifyItem, ChatItem, TimelineItem, AppState } from "./types";
import { subagentEnded } from "./helpers";

// ---- selectors ------------------------------------------------------------------------------

/**
 * The bot's timeline: its chat rows in order. The bot's sessions elsewhere (Slack, Discord, cron) are not placed in
 * it: the header's "N other places" and the side panel show them (khope: answers from other channels in this chat,
 * with nothing saying where they came from, made the chat hard to follow).
 */
export function selectTimeline(state: AppState, bot: string): TimelineItem[] {
  return state.chats[bot]?.items ?? EMPTY_ITEMS;
}
const EMPTY_ITEMS: ChatItem[] = [];

/** A shop's name as the app shows it: its own; or, for a shop the person owns that the runtime lists unnamed (Practice's
 *  own shop, which is the demo team's), the name the first-run setup took on this computer. "" when neither names it. */
export function shopName(state: Pick<AppState, "ui">, shop: Pick<ShopRow, "name" | "role">): string {
  return shop.name || (shop.role === "owner" ? state.ui.shop.shop : "");
}

/** The shop every page shows, as the account row and Home name it: the one the runtime shows when it lists the person's
 *  shops, else the shop the first-run setup took on this computer; "" when neither names one. */
export function viewedShopName(state: Pick<AppState, "shops" | "ui">): string {
  const current = state.shops.list.find((s) => s.id === state.shops.current);
  return current ? shopName(state, current) : state.ui.shop.shop;
}

/** One approval or question still waiting on the person, in any bot's chat. */
export interface Ask {
  bot: string;
  item: ApprovalItem | ClarifyItem;
  /** seconds since epoch */
  ts: number;
}

/** Per-items lookup index so open-ask checks avoid rescanning every item and fanout on each ask. */
interface AskIndex {
  subById: Map<string, SubagentRow>;
  activities: { startedAt: number; owner: number }[];
  monotonic: boolean;
}

const askIndexCache = new WeakMap<readonly ChatItem[], AskIndex>();

function askIndexOf(items: readonly ChatItem[]): AskIndex {
  const cached = askIndexCache.get(items);
  if (cached) return cached;
  const subById = new Map<string, SubagentRow>();
  const activities: { startedAt: number; owner: number }[] = [];
  let monotonic = true;
  let prevStartedAt = -Infinity;
  for (const i of items) {
    if (i.kind !== "activity") continue;
    const startedAt = i.turn.startedAt;
    if (!(startedAt >= prevStartedAt)) monotonic = false;
    prevStartedAt = startedAt;
    activities.push({ startedAt, owner: i.turn.endedAt ?? -1 });
    for (const f of i.turn.fanouts ?? []) {
      const seenInFanout = f.subs.length > 1 ? new Set<string>() : null;
      for (const s of f.subs) {
        if (seenInFanout) {
          if (seenInFanout.has(s.id)) continue;
          seenInFanout.add(s.id);
        }
        subById.set(s.id, s);
      }
    }
  }
  const index: AskIndex = { subById, activities, monotonic };
  askIndexCache.set(items, index);
  return index;
}

function ownerForAsk(index: AskIndex, limitMs: number): number | undefined {
  const { activities, monotonic } = index;
  if (!activities.length) return undefined;
  if (monotonic) {
    let lo = 0;
    let hi = activities.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (activities[mid].startedAt <= limitMs) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? activities[lo - 1].owner : undefined;
  }
  for (let k = activities.length - 1; k >= 0; k--) {
    if (activities[k].startedAt <= limitMs) return activities[k].owner;
  }
  return undefined;
}

/** False once the ask is answered, expired, or what raised it is gone: the turn it was asked in is over (it went
 *  unanswered), or the subagent that asked has ended. An ask of a subagent follows that subagent, not the turn: a
 *  background one runs on after the turn and still waits for the answer (Claude Code asks after its `result`, and
 *  keeps waiting on an ask its turn left open). An ask raised while no turn ran stays open until answered, expired
 *  (the agent withdrew it, or its session ended) or its subagent ends. */
export function askOpen(items: ChatItem[], it: ApprovalItem | ClarifyItem): boolean {
  if (it.expired) return false;
  if (it.kind === "approval" ? !!it.resolved : it.answer !== undefined) return false;
  const index = askIndexOf(items);
  const sub = it.subagent?.id ? index.subById.get(it.subagent.id) : undefined;
  if (sub) return !subagentEnded(sub);
  const owner = ownerForAsk(index, it.ts * 1000 + 1);
  return !!it.outside || owner === undefined || owner === -1;
}

/** One chat's open asks, oldest first, kept per items array: a chat event makes a new `state.chats` but leaves every other
 *  chat's items as they were, so only the chat that changed is read again (a streamed token changes none). */
const chatAsksCache = new WeakMap<readonly ChatItem[], { bot: string; out: Ask[] }>();

function chatAsks(bot: string, items: ChatItem[]): Ask[] {
  const hit = chatAsksCache.get(items);
  if (hit && hit.bot === bot) return hit.out;
  const out: Ask[] = [];
  for (const it of items) {
    if ((it.kind === "approval" || it.kind === "clarify") && askOpen(items, it)) out.push({ bot, item: it, ts: it.ts });
  }
  // a stable sort: asks at the same moment keep their order in the chat
  out.sort((a, b) => a.ts - b.ts);
  chatAsksCache.set(items, { bot, out });
  return out;
}

/** The open asks of the chat under `key`, oldest first: what the sessions store and a chat's views read. */
export function asksIn(state: AppState, key: string): Ask[] {
  const chat = state.chats[key];
  return chat ? chatAsks(key, chat.items) : [];
}

let asksCache: { chats: AppState["chats"]; out: Ask[] } | null = null;

/** Every open ask across bots, oldest first. Memoised on `state.chats`, so safe to call from render. Asks at the same moment
 *  keep the chats' order, then their order in their chat, as before the per-chat lists. */
export function selectAsks(state: Pick<AppState, "chats">): Ask[] {
  if (asksCache && asksCache.chats === state.chats) return asksCache.out;
  const out = Object.entries(state.chats).flatMap(([bot, chat]) => chatAsks(bot, chat.items));
  out.sort((a, b) => a.ts - b.ts);
  asksCache = { chats: state.chats, out };
  return out;
}


/** Safe basename-only summary for a `photo_read` approval so sidebar/Home/Needs never display raw JSON envelopes or full paths (#1161). */
function photoReadAskText(it: ApprovalItem): string | null {
  const tagged =
    it.approvalKind === "photo_read" ||
    it.command.startsWith("photo_read:") ||
    (it.tool?.kind === "read" && it.tool.name === "photo_read");
  if (!tagged) return null;
  let folderPath = it.tool?.paths?.[0] || it.tool?.cwd || it.cwd || "";
  if (it.command.startsWith("photo_read:")) {
    try {
      const parsed = JSON.parse(it.command.slice("photo_read:".length)) as Record<string, unknown>;
      if (typeof parsed.folderPath === "string") folderPath = parsed.folderPath;
      else if (typeof parsed.folder === "string") folderPath = parsed.folder;
    } catch {
      /* malformed envelope still stays hidden */
    }
  }
  const base = folderPath.split(/[\\/]+/).filter(Boolean).pop() ?? "";
  const safeBase = base ? revealHidden(base) : "";
  return safeBase
    ? `${tr("folderPerm.photo.operationValue")} · ${safeBase}`
    : tr("folderPerm.photo.operationValue");
}

/** One plain line for an ask: "Allow `rm -rf build/`?" or the (first) question. A command's keys are masked as on its
 *  card (maskCommand), never anything else in it; a browser write's sentence is as typed. Every character that does not
 *  show, or that reorders what does, is a visible mark, as on the card (item 121). */
export function askText(it: ApprovalItem | ClarifyItem): string {
  if (it.kind === "approval") {
    const photo = photoReadAskText(it);
    if (photo) return photo;
    return it.command ? tr("ask.allowCmd", { cmd: `\`${it.whole ? revealHidden(it.command) : maskCommand(it.command)}\`` }) : revealHidden(it.title) || tr("ask.allowThis");
  }
  const n = it.questions?.length ?? 0;
  return revealHidden(n > 1 ? tr("ask.questions", { n, first: it.questions![0].question }) : it.question);
}

let sideCache: { bots: Bot[]; pinned: string[]; roster: string[] | null; out: Bot[] } | null = null;

/** The sidebar's bots: the roster's bots that Hermes still lists, pinned ones first (in pin order), then the rest
 *  in the order they joined. ⌘1…⌘9 follow this order too. Memoised. */
export function selectSidebarBots(state: AppState): Bot[] {
  const { bots } = state;
  const { pinned, roster } = state.ui;
  if (sideCache && sideCache.bots === bots && sideCache.pinned === pinned && sideCache.roster === roster) return sideCache.out;
  const botsByName = new Map<string, Bot>();
  for (const b of bots) if (!botsByName.has(b.name)) botsByName.set(b.name, b);
  const listed: Bot[] = [];
  const listedByName = new Map<string, Bot>();
  for (const n of roster ?? []) {
    const b = botsByName.get(n);
    if (!b) continue;
    listed.push(b);
    if (!listedByName.has(b.name)) listedByName.set(b.name, b);
  }
  const pins: Bot[] = [];
  for (const n of pinned) {
    const b = listedByName.get(n);
    if (b) pins.push(b);
  }
  const pinnedSet = new Set(pinned);
  const out = [...pins, ...listed.filter((b) => !pinnedSet.has(b.name))];
  sideCache = { bots, pinned, roster, out };
  return out;
}

/** Profiles on this computer that are not in the roster: what the sidebar `+` offers, as Hermes lists them. */
export function selectUnlisted(state: AppState): Bot[] {
  const rosterSet = new Set(state.ui.roster ?? []);
  return state.bots.filter((b) => !rosterSet.has(b.name));
}

export function selectUnreadTotal(state: AppState): number {
  return Object.values(state.unread).reduce((a, b) => a + b, 0);
}
