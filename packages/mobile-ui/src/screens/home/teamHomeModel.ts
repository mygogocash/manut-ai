// Pure model for the phone team-first Home surface (item 387a Part 1; docs/design/team-first/README.md, step 8):
// - One sentence of news about the team (`phoneTeamNews`, `formatPhoneTeamNews`), obeying the same honesty rules as
//   desktop 382a (`teamNews.ts`): never says "Everyone is free" or "Nothing needs your yes" unless every read has
//   answered live, masks secrets before clipping titles, and opens without answering.
// - Needs a yes items (`phoneNeedsItems`): oldest first, capped at `HOME_NEEDS_MAX` (3), never answering on Home.
// - Team as a chat list (`phoneTeamRows`): face, name, time, and what each member is doing, ordered by urgency
//   (waiting for a yes, then working, then free, then checking/unread/offline), never labelling an unread or offline
//   member as Free.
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
/** Longest job title quoted in the team news sentence (in characters, masked before clipping). */
export const NEWS_TITLE_MAX = 48;

export type PhoneTeamStatus = "needs" | "working" | "idle" | "checking" | "unread" | "offline";

export interface PhoneTeamRow {
  readonly id: string;
  /** Valid `@manut/faces` member id for `MemberFace`. */
  readonly face: string;
  readonly name: string;
  readonly status: PhoneTeamStatus;
  /** One masked line describing what the member is doing, what waits, or their status. */
  readonly line: string;
  /** Short timestamp ("Now", clock/relative time) or null when unknown. */
  readonly time: string | null;
  /** Status dot drawn beside words that state the same status; never colour alone. */
  readonly dot: "work" | "wait" | null;
  readonly faceState: FaceState;
  /** Count of waiting asks on this row (used for "+N more" / badge). */
  readonly waitingCount: number;
  /** Active work title for one-member "is working on …" news when distinct from the member's name. */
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
  readonly go: CardGo;
}

export interface PhoneNamed {
  readonly id: string;
  readonly name: string;
  readonly go: CardGo;
}

export type PhoneNewsPart =
  | { readonly say: "unseen" }
  | { readonly say: "working"; readonly who: readonly PhoneNamed[]; readonly others: number; readonly on: string | null }
  | { readonly say: "free" }
  | { readonly say: "still" }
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

/** Known team member ids beyond `FAMILY` keys (e.g., runtime ids `nam`, `pim`, `ton`). */
const KNOWN_MEMBERS: Readonly<Record<string, true>> = Object.freeze({
  manut: true,
  buddy: true,
  nam: true,
  pim: true,
  ton: true,
  kit: true,
  mali: true,
  ploy: true,
  arm: true,
  nok: true,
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

/** Masks secrets BEFORE normalizing whitespace and clipping at `max` characters so truncation never leaves half a key unmasked. */
export function clipNewsTitle(raw: string, max: number = NEWS_TITLE_MAX): string {
  const clean = maskSecrets(raw).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const chars = [...clean];
  if (chars.length <= max) return clean;
  const slice = chars.slice(0, Math.max(1, max - 1)).join("");
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(max * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

/** Single-line masked text for a row title or status line. */
function safeLine(raw: string): string {
  return maskSecrets(raw).replace(/\s+/g, " ").trim();
}

/** Recognizes the team member id for a Mac chat (`buddy`, `agent:*`, `nam`, `pim`, `ton`, `kit`, or Cast names). */
export function chatMemberId(chatId: string): string | null {
  const id = chatId.trim();
  if (!id) return null;
  const known = memberOf(id, KNOWN_MEMBERS);
  if (known) return known;
  const lower = id.toLowerCase();
  if (Object.hasOwn(KNOWN_MEMBERS, lower)) return lower === "buddy" ? "manut" : lower;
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

/** Whether every paired Mac is live and has listed cleanly (no disconnected, forgotten, unavailable, or partial Mac). */
export function machinesHealthy(machines: Pick<Machines, "entries">): {
  readonly live: boolean;
  readonly checking: boolean;
  readonly unread: boolean;
} {
  let checking = false;
  let unread = false;
  for (const { remote } of machines.entries) {
    const view = remote.view;
    if (view.phase === "checking") {
      checking = true;
    } else if (view.phase === "unavailable") {
      unread = true;
    } else if (view.phase === "paired") {
      if (view.forgotten || view.link === "down" || view.partial === true) unread = true;
      else if (view.link === "connecting" || !view.listed) checking = true;
    }
  }
  return { live: !checking && !unread, checking, unread };
}

/** Builds the Team chat list rows from real paired-Mac chats and optional cloud workspace state. */
export function phoneTeamRows(input: PhoneTeamInput): PhoneTeamRow[] {
  const { machines, chats, multi, settled, words, formatTime, cloudNeeds, cloudUnread = false, cloudBriefTitle } = input;
  const health = machinesHealthy(machines);
  const byMember = new Map<string, PhoneChat[]>();
  const unnamed: PhoneChat[] = [];

  for (const chat of chats) {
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

  // 1. Named team members with paired-Mac chats (grouped into one chat-list row per member).
  for (const [memberId, memberChats] of byMember) {
    const waiting = waitingChats(memberChats);
    const working = memberChats.filter((c) => c.row.state === "working");
    const newest = memberChats[0]!;
    const leadChat = waiting[0] ?? working[0] ?? newest;
    const status: PhoneTeamStatus = waiting.length > 0 ? "needs" : working.length > 0 ? "working" : "idle";
    const where = multi && leadChat.machine ? `${fill(words.team.onMachine, { machine: leadChat.machine })} · ` : "";
    const title = safeLine(leadChat.row.title);
    const line =
      status === "needs"
        ? title
          ? `${words.team.statusNeeds} · ${title}`
          : words.team.statusNeeds
        : status === "working"
          ? title
            ? `${where}${title}`
            : words.team.statusWorking
          : title
            ? `${words.team.statusFree} · ${title}`
            : words.team.statusFree;
    const time = status === "working" ? (health.live ? words.team.now : formatTime(leadChat.row.updatedAt * 1000)) : formatTime(leadChat.row.updatedAt * 1000);
    rows.push({
      sortTs: status === "needs" ? waiting[0]!.row.updatedAt : leadChat.row.updatedAt,
      row: {
        id: memberId,
        face: faceIdForMember(memberId),
        name: memberDisplayName(memberId, words),
        status,
        line,
        time,
        dot: dotFor(status),
        faceState: status === "working" && !health.live ? "idle" : faceStateFor(status),
        waitingCount: waiting.length,
        workTitle: status === "working" && memberId !== "manut" ? title : null,
        go: { kind: "chat", place: { host: leadChat.host, chat: leadChat.row.chat } },
      },
    });
  }

  // 2. Unnamed paired-Mac work chats (such as Practice Mac's sample chats) appear as chat-list rows with real status & time.
  for (const chat of unnamed) {
    const status: PhoneTeamStatus = chat.row.state === "needs_you" ? "needs" : chat.row.state === "working" ? "working" : "idle";
    const title = safeLine(chat.row.title) || words.team.manutName;
    const where = multi && chat.machine ? `${fill(words.team.onMachine, { machine: chat.machine })} · ` : "";
    const statusWord = status === "needs" ? words.team.statusNeeds : status === "working" ? words.team.statusWorking : words.team.statusFree;
    const line = `${where}${statusWord}`;
    const time = status === "working" ? (health.live ? words.team.now : formatTime(chat.row.updatedAt * 1000)) : formatTime(chat.row.updatedAt * 1000);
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
        faceState: status === "working" && !health.live ? "idle" : faceStateFor(status),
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
        rows[existingIndex] = {
          sortTs: existing.sortTs,
          row: {
            ...existing.row,
            status: "needs",
            dot: "wait",
            faceState: "ask",
            waitingCount: existing.row.waitingCount + cloudCount,
            line: existing.row.status === "needs" ? existing.row.line : cloudTitle ? `${words.team.statusNeeds} · ${cloudTitle}` : words.team.statusNeeds,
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
        sortTs: input.now / 1000,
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
    const status: PhoneTeamStatus = health.unread ? "unread" : "checking";
    rows.push({
      sortTs: 0,
      row: {
        id: "manut",
        face: "manut",
        name: words.team.manutName,
        status,
        line: status === "unread" ? words.team.statusUnread : words.team.statusChecking,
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
}

/** Builds oldest-first waiting items for the Home Needs a yes surface (capped at `HOME_NEEDS_MAX`). */
export function phoneNeedsItems(input: {
  readonly chats: readonly PhoneChat[];
  readonly cloudNeeds?: { readonly count: number; readonly title: string } | null;
  readonly words: TeamHomeWords;
  readonly formatTime: (ms: number) => string;
}): PhoneNeedsSurfaceData {
  const waiting = waitingChats(input.chats);
  const items: PhoneNeedsItem[] = waiting.map((chat) => {
    const member = chatMemberId(chat.row.chat);
    return {
      id: `mac:${chat.host}:${chat.row.chat}`,
      title: safeLine(chat.row.title) || input.words.needs.waitingLine,
      face: faceIdForMember(member),
      who: member ? memberDisplayName(member, input.words) : null,
      time: input.formatTime(chat.row.updatedAt * 1000),
      go: { kind: "chat", place: { host: chat.host, chat: chat.row.chat } },
    };
  });
  const cloudCount = input.cloudNeeds?.count ?? 0;
  if (cloudCount > 0) {
    items.push({
      id: "cloud:needs",
      title: safeLine(input.cloudNeeds!.title) || input.words.needs.waitingLine,
      face: "manut",
      who: input.words.team.manutName,
      time: null,
      go: { kind: "manut" },
    });
  }
  const total = waiting.length + cloudCount;
  return {
    items: items.slice(0, HOME_NEEDS_MAX),
    total,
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
    } else if (clear && settled && rows.length > 0 && rows.every((r) => r.status === "idle")) {
      parts.push({ say: "free" });
    } else if (clear && settled && rows.length > 0 && !rows.some((r) => r.status === "checking" || r.status === "unread")) {
      parts.push({ say: "still" });
    }
  }

  if (waitingCount > 0) {
    parts.push(helping ? { say: "waiting", n: waitingCount } : { say: "yes", n: waitingCount });
  } else if (cloudUnread || (health.unread && !parts.some((p) => p.say === "unseen"))) {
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
    case "still":
      return n.still;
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
