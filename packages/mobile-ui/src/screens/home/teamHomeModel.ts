// Pure model for the phone team-first Home surface (item 387a Part 1; docs/design/team-first/README.md, step 8):
// - One sentence of news about the team (`phoneTeamNews`, `formatPhoneTeamNews`), obeying the same honesty rules as
//   desktop 382a (`teamNews.ts`): enforces per-host health on every cached chat, never says "Everyone is free" or
//   "Nothing needs your yes" unless every read has answered live, masks secrets before grapheme-safe clipping, and
//   opens without answering.
// - Needs a yes items (`phoneNeedsItems`): oldest first, capped at `HOME_NEEDS_MAX` (3), never answering on Home.
// - Team as a chat list (`phoneTeamRows`): face, name, time, and what each member is doing, ordered by urgency
//   (waiting for a yes, then live working, then free, then checking/unread/offline), pairing every status dot with
//   visible status text and never labelling a cached row from an unhealthy Mac as Free or live Working.
import { FAMILY, type FaceState } from "@manut/faces";
import type { Machines } from "@manut/machine-client";
import { maskSecrets } from "@manut/mask-secrets";
import { allClear, memberOf, waitingChats, type PhoneChat } from "../../frame/model";
import { fill } from "../../strings/frame";
import type { TeamHomeWords } from "../../strings/teamHome";
import type { CardGo } from "./model";

/** Most waiting asks listed on Home before "See all N". */
export const HOME_NEEDS_MAX = 3;
/** Most members named individually in the team news sentence; with more, two are named and the rest are counted. */
export const NEWS_NAMED_MAX = 3;
/** Longest job title quoted in the team news sentence (in grapheme clusters, masked before clipping). */
export const NEWS_TITLE_MAX = 48;

export type HostHealth = "live" | "checking" | "unread" | "offline";
export type PhoneTeamStatus = "needs" | "working" | "idle" | "checking" | "unread" | "offline";

export interface PhoneTeamRow {
  readonly id: string;
  /** Valid `@manut/faces` member id for `MemberFace`. */
  readonly face: string;
  readonly name: string;
  readonly status: PhoneTeamStatus;
  /** One masked line describing what the member is doing, what waits, or their status (always includes a status word when a dot is drawn). */
  readonly line: string;
  /** Short timestamp ("Now", clock/date time) or null when unknown. */
  readonly time: string | null;
  /** Status dot drawn beside words that state the same status; never colour alone. */
  readonly dot: "work" | "wait" | null;
  readonly faceState: FaceState;
  /** Count of waiting asks on this row (used for "+N more" / badge). */
  readonly waitingCount: number;
  /** Active work title for one-member "is working on …" news when distinct from the member's name (live hosts only). */
  readonly workTitle?: string | null;
  /** Navigation target when tapped; null for non-navigable status rows. Never answers an ask. */
  readonly go: CardGo;
}

export interface PhoneNeedsItem {
  readonly id: string;
  readonly title: string;
  /** Valid `@manut/faces` member id. */
  readonly face: string;
  /** Member or source label when known. */
  readonly who: string | null;
  readonly time: string | null;
  /** Number of grouped waiting asks represented by this row (e.g. multiple cloud asks). */
  readonly count?: number;
  readonly go: CardGo;
}

export interface PhoneNamed {
  readonly id: string;
  readonly name: string;
  readonly go: CardGo;
}

export type PhoneNewsPart =
  | { readonly say: "unseen" }
  | { readonly say: "unseenRest" }
  | { readonly say: "working"; readonly who: readonly PhoneNamed[]; readonly others: number; readonly on: string | null }
  | { readonly say: "free" }
  | { readonly say: "yes"; readonly n: number }
  | { readonly say: "waiting"; readonly n: number }
  | { readonly say: "asksUnseen" }
  | { readonly say: "nothing" };

/** Known runtime member ids mapped to `@manut/faces` Cast heads (matching desktop `ui/face.ts`). */
const MEMBER_FACE_MAP: Readonly<Record<string, string>> = Object.freeze({
  buddy: "manut",
  manut: "manut",
  nam: "mali",
  pim: "ploy",
  ton: "arm",
  kit: "kit",
  mali: "mali",
  ploy: "ploy",
  arm: "arm",
  nok: "nok",
});

/** Maps a member id to a valid `@manut/faces` key, falling back safely to `"manut"`. */
export function faceIdForMember(id: string | null | undefined): string {
  if (!id) return "manut";
  const key = id.trim().toLowerCase();
  if (Object.hasOwn(MEMBER_FACE_MAP, key)) return MEMBER_FACE_MAP[key]!;
  if (Object.hasOwn(FAMILY, key)) return key;
  return "manut";
}

/** Display name for a known member id, guarded against prototype property lookups. */
export function memberDisplayName(id: string, words: TeamHomeWords): string {
  const key = id.trim().toLowerCase();
  if (Object.hasOwn(words.team.memberNames, key)) return words.team.memberNames[key]!;
  return id;
}

/** Splits text into user-perceived grapheme clusters so Thai combining vowels/tone marks and ZWJ emoji are never split. */
function graphemesOf(text: string): string[] {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return [...seg.segment(text)].map((part) => part.segment);
  }
  return [...text];
}

/** Masks secrets BEFORE normalizing whitespace and clipping at `max` grapheme clusters so truncation never leaves half a key unmasked or splits Thai combining marks. */
export function clipNewsTitle(raw: string, max: number = NEWS_TITLE_MAX): string {
  if (max <= 0) return "";
  const clean = maskSecrets(raw).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const clusters = graphemesOf(clean);
  if (clusters.length <= max) return clean;
  if (max === 1) return "…";
  const head = clusters.slice(0, max - 1);
  const lastSpace = head.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(max * 0.5) ? head.slice(0, lastSpace) : head;
  return `${cut.join("").trimEnd()}…`;
}

/** Single-line masked text for a row title, machine name, or status line. */
export function safeLine(raw: string): string {
  return maskSecrets(raw).replace(/\s+/g, " ").trim();
}

/** Guards non-finite, zero/negative, and future-skewed timestamps so `whenText` never throws `RangeError` or prints `"tomorrow"` / `"1 January"`. */
export function safeFormatTime(
  ms: number,
  now: number,
  formatTime: (clampedMs: number) => string,
): string | null {
  if (!Number.isFinite(ms) || ms <= 0 || !Number.isFinite(now) || now <= 0) return null;
  const clamped = ms > now ? now : ms;
  try {
    const formatted = formatTime(clamped);
    return formatted.trim() ? formatted : null;
  } catch {
    return null;
  }
}

/** Recognizes the team member id for a Mac chat (`buddy`, `agent:*`, `nam`, `pim`, `ton`, `kit`, or Cast names). */
export function chatMemberId(chatId: string): string | null {
  const id = chatId.trim();
  if (!id) return null;
  const lower = id.toLowerCase();
  if (lower.startsWith("agent:")) return "kit";
  const known = memberOf(lower, MEMBER_FACE_MAP);
  if (known) return known;
  if (Object.hasOwn(MEMBER_FACE_MAP, lower)) return lower === "buddy" ? "manut" : lower;
  return null;
}

const STATUS_RANK: Readonly<Record<PhoneTeamStatus, number>> = {
  needs: 0,
  working: 1,
  idle: 2,
  checking: 3,
  unread: 4,
  offline: 5,
};

function faceStateFor(status: PhoneTeamStatus): FaceState {
  if (status === "needs") return "ask";
  if (status === "working") return "work";
  return "idle";
}

function dotFor(status: PhoneTeamStatus): "work" | "wait" | null {
  if (status === "needs") return "wait";
  if (status === "working") return "work";
  return null;
}

function unhealthyStatusWord(status: "offline" | "unread" | "checking", words: TeamHomeWords): string {
  if (status === "offline") return words.team.statusOffline;
  if (status === "checking") return words.team.statusChecking;
  return words.team.statusUnread;
}

/** Per-host health map from `machines.entries`, used to prevent cached chats on down/partial/checking Macs from claiming Free or live Working. */
export function hostHealthMap(machines: Pick<Machines, "entries">): Map<string, HostHealth> {
  const map = new Map<string, HostHealth>();
  for (const { id, remote } of machines.entries) {
    const view = remote.view;
    if (view.phase === "checking") {
      map.set(id, "checking");
    } else if (view.phase === "unavailable") {
      map.set(id, "unread");
    } else if (view.phase === "paired") {
      if (view.forgotten || view.link === "down") map.set(id, "offline");
      else if (view.partial === true) map.set(id, "unread");
      else if (view.link === "connecting" || !view.listed) map.set(id, "checking");
      else map.set(id, "live");
    } else {
      map.set(id, "unread");
    }
  }
  return map;
}

/** Aggregate health summary across all paired Macs. */
export function machinesHealthy(machines: Pick<Machines, "entries">): {
  readonly live: boolean;
  readonly checking: boolean;
  readonly unread: boolean;
} {
  let checking = false;
  let unread = false;
  for (const state of hostHealthMap(machines).values()) {
    if (state === "checking") checking = true;
    else if (state === "unread" || state === "offline") unread = true;
  }
  return { live: !checking && !unread, checking, unread };
}

export interface PhoneTeamInput {
  readonly machines: Pick<Machines, "entries">;
  readonly chats: readonly PhoneChat[];
  readonly multi: boolean;
  readonly settled: boolean;
  readonly now: number;
  readonly words: TeamHomeWords;
  /** Formats an epoch millisecond timestamp for display in a row. */
  readonly formatTime: (ms: number) => string;
  readonly cloudNeeds?: { readonly count: number; readonly title: string } | null;
  readonly cloudUnread?: boolean;
  readonly cloudBriefTitle?: string | null;
}

function wherePrefix(multi: boolean, machine: string | null, words: TeamHomeWords): string {
  if (!multi || !machine) return "";
  const clean = safeLine(machine);
  return clean ? `${fill(words.team.onMachine, { machine: clean })} · ` : "";
}

/** Builds the Team chat list rows from real paired-Mac chats and optional cloud workspace state, enforcing per-host honesty on every cached chat. */
export function phoneTeamRows(input: PhoneTeamInput): PhoneTeamRow[] {
  const { machines, chats, multi, settled, now, words, formatTime, cloudNeeds, cloudUnread = false, cloudBriefTitle } = input;
  const hostHealth = hostHealthMap(machines);
  const health = machinesHealthy(machines);
  // Sort defensively newest-first so direct library callers passing unsorted arrays get deterministic grouping.
  const orderedChats = chats.toSorted((a, b) => b.row.updatedAt - a.row.updatedAt);
  const byMember = new Map<string, PhoneChat[]>();
  const unnamed: PhoneChat[] = [];

  for (const chat of orderedChats) {
    const member = chatMemberId(chat.row.chat);
    if (member) {
      const list = byMember.get(member);
      if (list) list.push(chat);
      else byMember.set(member, [chat]);
    } else {
      unnamed.push(chat);
    }
  }

  const rows: { row: PhoneTeamRow; sortTs: number }[] = [];

  // 1. Named team members with paired-Mac chats (grouped into one chat-list row per member, checking per-host health).
  for (const [memberId, memberChats] of byMember) {
    const liveChats = memberChats.filter((c) => hostHealth.get(c.host) === "live");
    const unhealthyStates = memberChats
      .map((c) => hostHealth.get(c.host) ?? "unread")
      .filter((s): s is Exclude<HostHealth, "live"> => s !== "live");
    const worstUnhealthy: Exclude<HostHealth, "live"> | null = unhealthyStates.includes("offline")
      ? "offline"
      : unhealthyStates.includes("unread")
        ? "unread"
        : unhealthyStates.includes("checking")
          ? "checking"
          : null;

    const liveWaiting = waitingChats(liveChats);
    const liveWorking = liveChats.filter((c) => c.row.state === "working");
    const newest = memberChats[0]!;

    let status: PhoneTeamStatus;
    let leadChat: PhoneChat;
    if (liveWaiting.length > 0) {
      status = "needs";
      leadChat = liveWaiting[0]!;
    } else if (liveWorking.length > 0) {
      status = "working";
      leadChat = liveWorking[0]!;
    } else if (worstUnhealthy !== null) {
      // Fail-closed: cached chats from an offline, partial, or checking Mac NEVER show as Free or live Working.
      status = worstUnhealthy;
      leadChat = memberChats.find((c) => (hostHealth.get(c.host) ?? "unread") === worstUnhealthy) ?? newest;
    } else {
      status = "idle";
      leadChat = newest;
    }

    const where = wherePrefix(multi, leadChat.machine, words);
    const title = safeLine(leadChat.row.title);
    let line: string;
    if (status === "needs") {
      line = title ? `${where}${words.team.statusNeeds} · ${title}` : `${where}${words.team.statusNeeds}`;
    } else if (status === "working") {
      // Always pair the blue working dot with `statusWorking` so colour is never the sole status indicator.
      line = title ? `${where}${words.team.statusWorking} · ${title}` : `${where}${words.team.statusWorking}`;
    } else if (status === "idle") {
      line = title ? `${where}${words.team.statusFree} · ${title}` : `${where}${words.team.statusFree}`;
    } else {
      const statusWord = unhealthyStatusWord(status, words);
      line = title ? `${where}${statusWord} · ${title}` : `${where}${statusWord}`;
    }

    const time =
      status === "working"
        ? words.team.now
        : safeFormatTime(leadChat.row.updatedAt * 1000, now, formatTime);

    rows.push({
      sortTs: status === "needs" ? liveWaiting[0]!.row.updatedAt : leadChat.row.updatedAt,
      row: {
        id: memberId,
        face: faceIdForMember(memberId),
        name: memberDisplayName(memberId, words),
        status,
        line,
        time,
        dot: dotFor(status),
        faceState: faceStateFor(status),
        waitingCount: liveWaiting.length,
        workTitle: status === "working" && memberId !== "manut" ? title : null,
        go: { kind: "chat", place: { host: leadChat.host, chat: leadChat.row.chat } },
      },
    });
  }

  // 2. Unnamed paired-Mac work chats (such as Practice Mac's sample chats) appear with per-host fail-closed status.
  for (const chat of unnamed) {
    const chHealth = hostHealth.get(chat.host) ?? "unread";
    let status: PhoneTeamStatus;
    if (chHealth !== "live") {
      status = chHealth;
    } else {
      status = chat.row.state === "needs_you" ? "needs" : chat.row.state === "working" ? "working" : "idle";
    }
    const title = safeLine(chat.row.title) || words.team.manutName;
    const where = wherePrefix(multi, chat.machine, words);
    const statusWord =
      status === "needs"
        ? words.team.statusNeeds
        : status === "working"
          ? words.team.statusWorking
          : status === "idle"
            ? words.team.statusFree
            : unhealthyStatusWord(status, words);
    const line = `${where}${statusWord}`;
    const time =
      status === "working"
        ? words.team.now
        : safeFormatTime(chat.row.updatedAt * 1000, now, formatTime);

    rows.push({
      sortTs: chat.row.updatedAt,
      row: {
        id: `${chat.host}:${chat.row.chat}`,
        face: "manut",
        name: title,
        status,
        line,
        time,
        dot: dotFor(status),
        faceState: faceStateFor(status),
        waitingCount: status === "needs" ? 1 : 0,
        workTitle: null,
        go: { kind: "chat", place: { host: chat.host, chat: chat.row.chat } },
      },
    });
  }

  // 3. Merge cloud workspace needs / status onto Manut's row (or add Manut's row on a cloud-only phone).
  const hasCloudContext = (cloudNeeds && cloudNeeds.count > 0) || cloudUnread || Boolean(cloudBriefTitle) || machines.entries.length === 0;
  if (hasCloudContext) {
    const existingIndex = rows.findIndex((entry) => entry.row.id === "manut");
    const cloudCount = cloudNeeds?.count ?? 0;
    if (existingIndex >= 0) {
      const existing = rows[existingIndex]!;
      if (cloudCount > 0) {
        const cloudTitle = safeLine(cloudNeeds!.title);
        const alreadyNeeds = existing.row.status === "needs";
        rows[existingIndex] = {
          sortTs: existing.sortTs,
          row: {
            ...existing.row,
            status: "needs",
            dot: "wait",
            faceState: "ask",
            waitingCount: existing.row.waitingCount + cloudCount,
            line: alreadyNeeds
              ? existing.row.line
              : cloudTitle
                ? `${words.team.statusNeeds} · ${cloudTitle}`
                : words.team.statusNeeds,
            // When the Mac `buddy` chat itself has no waiting asks, tapping the merged row must open Manut's cloud approvals.
            go: alreadyNeeds ? existing.row.go : { kind: "manut" },
          },
        };
      } else if (cloudUnread && existing.row.status === "idle") {
        rows[existingIndex] = {
          sortTs: existing.sortTs,
          row: {
            ...existing.row,
            status: "unread",
            dot: null,
            faceState: "idle",
            line: words.team.statusUnread,
          },
        };
      }
    } else if (cloudCount > 0 || cloudUnread || cloudBriefTitle) {
      const status: PhoneTeamStatus = cloudCount > 0 ? "needs" : cloudUnread ? "unread" : "idle";
      const line =
        cloudCount > 0
          ? safeLine(cloudNeeds!.title)
            ? `${words.team.statusNeeds} · ${safeLine(cloudNeeds!.title)}`
            : words.team.statusNeeds
          : cloudUnread
            ? words.team.statusUnread
            : safeLine(cloudBriefTitle ?? "") || words.team.statusFree;
      rows.push({
        sortTs: now / 1000,
        row: {
          id: "manut",
          face: "manut",
          name: words.team.manutName,
          status,
          line,
          time: null,
          dot: dotFor(status),
          faceState: faceStateFor(status),
          waitingCount: cloudCount,
          workTitle: null,
          go: { kind: "manut" },
        },
      });
    }
  }

  // 4. When paired Macs are checking or unreachable and no chats are known yet, show Manut with the honest status (never Free).
  if (rows.length === 0 && machines.entries.length > 0 && (!settled || health.checking || health.unread)) {
    const states = [...hostHealth.values()];
    const status: "offline" | "unread" | "checking" = states.includes("offline")
      ? "offline"
      : health.unread
        ? "unread"
        : "checking";
    rows.push({
      sortTs: 0,
      row: {
        id: "manut",
        face: "manut",
        name: words.team.manutName,
        status,
        line: unhealthyStatusWord(status, words),
        time: null,
        dot: null,
        faceState: "idle",
        waitingCount: 0,
        workTitle: null,
        go: null,
      },
    });
  }

  rows.sort((a, b) => {
    const diff = STATUS_RANK[a.row.status] - STATUS_RANK[b.row.status];
    if (diff !== 0) return diff;
    // Waiting asks show oldest first; everything else shows newest first.
    if (a.row.status === "needs") return a.sortTs - b.sortTs;
    return b.sortTs - a.sortTs;
  });

  return rows.map((entry) => entry.row);
}

export interface PhoneNeedsSurfaceData {
  readonly items: readonly PhoneNeedsItem[];
  readonly total: number;
  /** Count shown on "See all N" (0 hides the link). Matches the exact number of asks reachable at the link target. */
  readonly seeAllCount: number;
}

/** Builds oldest-first waiting items for the Home Needs a yes surface (capped at `HOME_NEEDS_MAX`), reserving a slot for cloud asks whenever any wait. */
export function phoneNeedsItems(input: {
  readonly chats: readonly PhoneChat[];
  readonly cloudNeeds?: { readonly count: number; readonly title: string } | null;
  readonly now: number;
  readonly words: TeamHomeWords;
  readonly formatTime: (ms: number) => string;
}): PhoneNeedsSurfaceData {
  // Sort defensively newest-first so `waitingChats` consistently returns oldest-first.
  const waiting = waitingChats(input.chats.toSorted((a, b) => b.row.updatedAt - a.row.updatedAt));
  const macItems: PhoneNeedsItem[] = waiting.map((chat) => {
    const member = chatMemberId(chat.row.chat);
    return {
      id: `mac:${chat.host}:${chat.row.chat}`,
      title: safeLine(chat.row.title) || input.words.needs.waitingLine,
      face: faceIdForMember(member),
      who: member ? memberDisplayName(member, input.words) : null,
      time: safeFormatTime(chat.row.updatedAt * 1000, input.now, input.formatTime),
      go: { kind: "chat", place: { host: chat.host, chat: chat.row.chat } },
    };
  });
  const cloudCount = input.cloudNeeds?.count ?? 0;
  const total = waiting.length + cloudCount;
  if (cloudCount > 0) {
    const cloudItem: PhoneNeedsItem = {
      id: "cloud:needs",
      title: safeLine(input.cloudNeeds!.title) || input.words.needs.waitingLine,
      face: "manut",
      who: input.words.team.manutName,
      time: null,
      ...(cloudCount > 1 ? { count: cloudCount } : {}),
      go: { kind: "manut" },
    };
    const visibleMac = macItems.slice(0, Math.max(0, HOME_NEEDS_MAX - 1));
    const items = [...visibleMac, cloudItem];
    // Never send a mixed Mac+cloud count to Mac-only NeedsPage: when both wait, "See all M" only appears if Mac asks
    // exceed the visible Mac slots (matching what NeedsPage displays), while `cloud:needs` opens the cloud asks directly.
    const seeAllCount =
      macItems.length > 0
        ? macItems.length > visibleMac.length
          ? macItems.length
          : 0
        : cloudCount > HOME_NEEDS_MAX
          ? cloudCount
          : 0;
    return { items, total, seeAllCount };
  }
  return {
    items: macItems.slice(0, HOME_NEEDS_MAX),
    total,
    seeAllCount: macItems.length > HOME_NEEDS_MAX ? macItems.length : 0,
  };
}

export interface PhoneNewsInput {
  readonly machines: Pick<Machines, "entries">;
  readonly chats: readonly PhoneChat[];
  readonly rows: readonly PhoneTeamRow[];
  readonly settled: boolean;
  readonly waitingCount: number;
  readonly cloudUnread: boolean;
  readonly helping?: boolean;
}

/** Computes the structured parts of Home's one sentence of news about the team (honesty-first, matching desktop 382a). */
export function phoneTeamNews(input: PhoneNewsInput): PhoneNewsPart[] {
  const { machines, chats, rows, settled, waitingCount, cloudUnread, helping = false } = input;
  const health = machinesHealthy(machines);
  const clear = allClear(machines, chats) && waitingCount === 0 && !cloudUnread;
  const parts: PhoneNewsPart[] = [];

  if (!helping) {
    // Only rows on live hosts have status "working" (guaranteed by per-host checks in `phoneTeamRows`).
    const workingRows = rows.filter((r) => r.status === "working");
    if (health.unread && workingRows.length === 0) {
      parts.push({ say: "unseen" });
    } else if (workingRows.length > 0) {
      const named: PhoneNamed[] = workingRows.map((r) => ({ id: r.id, name: r.name, go: r.go }));
      const who = named.length > NEWS_NAMED_MAX ? named.slice(0, NEWS_NAMED_MAX - 1) : named;
      const others = named.length > NEWS_NAMED_MAX ? named.length - (NEWS_NAMED_MAX - 1) : 0;
      const single = workingRows.length === 1 ? workingRows[0]! : null;
      const on = single?.workTitle ? clipNewsTitle(single.workTitle) || null : null;
      parts.push({ say: "working", who, others, on });
      if (health.unread) parts.push({ say: "unseenRest" });
    } else if (
      machines.entries.length > 0 &&
      health.live &&
      clear &&
      settled &&
      rows.some((r) => r.id !== "manut") &&
      rows.every((r) => r.status === "idle")
    ) {
      // Never claim "Everyone is free." on a cloud-only phone (no cloud team status read) or for Manut alone.
      parts.push({ say: "free" });
    }
  }

  if (waitingCount > 0) {
    parts.push(helping ? { say: "waiting", n: waitingCount } : { say: "yes", n: waitingCount });
  } else if (cloudUnread || (health.unread && !parts.some((p) => p.say === "unseen" || p.say === "unseenRest"))) {
    parts.push({ say: "asksUnseen" });
  } else if (!helping && clear && settled) {
    parts.push({ say: "nothing" });
  }

  return parts;
}

/** Sentence-initial count word (Two..Nine in English, digits in other languages or past 9). */
export function countedWord(n: number, words: TeamHomeWords): string {
  return words.news.count.split(" ")[n - 2] ?? String(n);
}

/** Joins a list of names in the language's natural conjunction format. */
export function joinNames(items: readonly string[], words: TeamHomeWords): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return fill(words.news.listAnd, { a: items[0]!, b: items[1]! });
  const head = items.slice(0, -1).join(words.news.listSep);
  return fill(words.news.listAnd, { a: head, b: items[items.length - 1]! });
}

/** Formats one `PhoneNewsPart` into plain text in the given language. */
export function formatNewsPart(part: PhoneNewsPart, words: TeamHomeWords): string {
  const n = words.news;
  switch (part.say) {
    case "unseen":
      return n.unseen;
    case "unseenRest":
      return n.unseenRest;
    case "working": {
      const names = [
        ...part.who.map((w) => w.name),
        ...(part.others > 0 ? [fill(n.others, { n: part.others })] : []),
      ];
      if (names.length > 1) return fill(n.workingMany, { names: joinNames(names, words) });
      const one = names[0] ?? words.team.manutName;
      return part.on ? fill(n.workingOn, { name: one, what: fill(n.quoted, { what: part.on }) }) : fill(n.working, { name: one });
    }
    case "free":
      return n.free;
    case "yes":
      return part.n === 1 ? n.yesOne : fill(n.yesMany, { n: countedWord(part.n, words) });
    case "waiting":
      return part.n === 1 ? n.waitingOne : fill(n.waitingMany, { n: countedWord(part.n, words) });
    case "asksUnseen":
      return n.asksUnseen;
    case "nothing":
      return n.nothing;
  }
}

/** Formats the complete team news sentence as plain text. */
export function formatPhoneTeamNews(parts: readonly PhoneNewsPart[], words: TeamHomeWords): string {
  return parts.map((p) => formatNewsPart(p, words)).join(words.news.sentenceGap);
}
