// Connected path from a signed specialist reply in chat to the job, specialist member panel, and source thread
// (UX C03, #1157: Follow a specialist from a signed reply to the team; docs/design/redesign/flows/team.md).
//
// Keeps Manut as the main conversation (never creates a second agent inbox, never auto-reassigns work, and never widens
// helper permissions). Reuses #1134's `helperAccess.ts` for fail-closed helper filtering and live mid-session refresh.
// Bounded in-memory path state clears on deliberate sign-out (`onDraftGen`) and workspace switch (`onShopMoved`).
import { useEffect, useSyncExternalStore, type RefObject } from "react";
import { draftGen, onDraftGen, onShopMoved } from "../app/draftScope";
import { t } from "../i18n";
import { changes } from "../lib/changes";
import type { Bot, MsgJob } from "../lib/protocol";
import type { JobRow } from "../runtime/mission";
import { jumpTo } from "../chat/parts/jump";
import { chatRoute, getStore, type Ask } from "../state/store";
import { canActOnApproval, denialMessage, type HelperAccessSnapshot } from "./helperAccess";
import { lastJobs } from "./memberJobs";
import { asksOf } from "./team";

/** Upper bound on remembered per-workspace specialist origins so long-running sessions never grow unboundedly. */
export const MAX_SPECIALIST_ORIGINS = 20;

/** Origin captured when opening a specialist from a signed reply in chat. */
export interface SpecialistPathOrigin {
  readonly shopId: string | null;
  /** Chat key where the signed reply appeared (e.g. "buddy" or a thread key). */
  readonly sourceChat: string;
  /** Human label for the source thread (e.g. "Manut"). */
  readonly sourceLabel: string;
  /** Message row id in the source thread to scroll back to and highlight on Back. */
  readonly messageId: string | null;
  /** Linked job id from the signed reply, when present. */
  readonly jobId: string | null;
  /** Specialist member id originally named on the signed reply. */
  readonly signedMemberId: string;
  /** Display name captured on the signed reply (stays accurate even if the member is later removed). */
  readonly signedMemberName: string;
  /** Optional role captured at open time (useful for removed members or similar display names). */
  readonly signedMemberRole?: string | null;
  /** Exact scrollTop of the source timeline before leaving, restored on Back. */
  readonly scrollTop: number | null;
  /** Draft snapshot captured before leaving (drafts.ts preserves the live draft per workspace + chat). */
  readonly draftText: string;
  /** Selector for the signed-reply control to receive focus on Back. */
  readonly returnFocusSelector: string | null;
  /** Deliberate sign-out generation (`draftGen()`) so stale origins never leak across accounts. */
  readonly gen: number;
}

export interface SignedSpecialistMatch {
  readonly memberId: string;
  readonly displayName: string;
  readonly role: string | null;
  readonly known: boolean;
  readonly jobId: string | null;
}

export type MemberHistoryKind = "active" | "paused" | "paused_team" | "removed" | "reassigned";

export interface MemberHistorySummary {
  readonly kind: MemberHistoryKind;
  /** Accurate localized history label for paused, removed, or reassigned members (null when active). */
  readonly label: string | null;
  /** Short localized badge for removed or reassigned history states (null otherwise). */
  readonly tag: string | null;
  /** When reassigned, the member id currently holding the linked job (never auto-reassigned by UI). */
  readonly currentAssigneeId: string | null;
  /** When reassigned, the disambiguated display name of the member currently holding the linked job. */
  readonly currentAssigneeName: string | null;
  /** Lead contact name (Manut stays the main conversation). */
  readonly leadName: string;
  /** Latest known update timestamp in epoch seconds (from linked job or member's newest job), or null. */
  readonly lastUpdateAt: number | null;
  /** Plain title of the linked or newest active job, or null. */
  readonly currentWork: string | null;
}

export interface UnansweredQuestionInfo {
  readonly askId: string;
  readonly summary: string;
  readonly actorKind: "you" | "owner_only" | "outside_hours" | "removed" | "refresh_failed";
  readonly actorName: string;
  readonly actorLabel: string;
  readonly canOpen: boolean;
}

export interface MemberAvailableControls {
  /** Contact lead ("Talk to Manut") so Manut remains the main conversation. */
  readonly canMessageLead: boolean;
  /** Direct "Message <name>" control (owner only, active non-removed specialist). */
  readonly canMessageMember: boolean;
  /** Whether clicking a job row or linked job opens the job canvas. */
  readonly canOpenJobs: boolean;
  /** Whether owner-only member powers are shown (never shown to helpers or removed access). */
  readonly showPowers: boolean;
  /** Whether owner team management controls are permitted (never for helpers or removed members). */
  readonly canManageTeam: boolean;
  /** True when the panel is restricted by helper role or access change. */
  readonly restricted: boolean;
  /** Plain explanation shown when helper visibility or actions are restricted. */
  readonly restrictionNote: string | null;
}

interface PendingReturnRestore {
  readonly shopId: string | null;
  readonly sourceChat: string;
  readonly messageId: string | null;
  readonly scrollTop: number | null;
  readonly returnFocusSelector: string | null;
  readonly gen: number;
}

const originByShop = new Map<string, SpecialistPathOrigin>();
const originChanges = changes();
let pendingRestore: PendingReturnRestore | null = null;

const shopKey = (shopId: string | null): string => shopId ?? "";

/** Records the connected origin for a signed reply before navigating to the specialist panel. */
export function openSpecialistPath(origin: Omit<SpecialistPathOrigin, "gen">): SpecialistPathOrigin {
  const entry: SpecialistPathOrigin = { ...origin, gen: draftGen() };
  const key = shopKey(entry.shopId);
  if (originByShop.has(key)) originByShop.delete(key);
  originByShop.set(key, entry);
  while (originByShop.size > MAX_SPECIALIST_ORIGINS) {
    const oldest = originByShop.keys().next().value;
    if (oldest === undefined) break;
    originByShop.delete(oldest);
  }
  originChanges.emitSnapshot();
  return entry;
}

/** Returns the active signed-reply origin for `shopId`, or null when none or invalidated by sign-out. */
export function activeSpecialistOrigin(shopId: string | null): SpecialistPathOrigin | null {
  const entry = originByShop.get(shopKey(shopId)) ?? null;
  if (!entry) return null;
  return entry.gen === draftGen() ? entry : null;
}

/** Subscribes reactively to the active signed-reply origin for `shopId`. */
export function useSpecialistOrigin(shopId: string | null): SpecialistPathOrigin | null {
  return useSyncExternalStore(
    originChanges.subscribe,
    () => activeSpecialistOrigin(shopId),
    () => null,
  );
}

/** Clears the signed-reply origin for one workspace (or all workspaces when omitted). */
export function clearSpecialistOrigin(shopId?: string | null): void {
  if (shopId === undefined) {
    if (originByShop.size === 0 && pendingRestore === null) return;
    originByShop.clear();
    pendingRestore = null;
    originChanges.emitSnapshot();
    return;
  }
  if (originByShop.delete(shopKey(shopId))) {
    originChanges.emitSnapshot();
  }
}

/** Arms exact message, scroll, and focus restoration before returning from the specialist panel to its source thread.
 *  Never clears or overwrites the chat's unsent composer draft. */
export function armReturnToSource(origin: SpecialistPathOrigin): void {
  if (origin.gen !== draftGen()) return;
  if (origin.messageId) {
    jumpTo(origin.sourceChat, origin.messageId);
  }
  pendingRestore = {
    shopId: origin.shopId,
    sourceChat: origin.sourceChat,
    messageId: origin.messageId,
    scrollTop: origin.scrollTop,
    returnFocusSelector: origin.returnFocusSelector,
    gen: origin.gen,
  };
}

/** Consumes a pending Back restoration for `(shopId, sourceChat, messageId)` once. When `returnFocusSelector` is
 *  given, only the matching control consumes the restore so header faces and timeline rows never steal each other's focus. */
export function takeReturnRestore(
  shopId: string | null,
  sourceChat: string,
  messageId: string | null,
  returnFocusSelector?: string | null,
): { readonly scrollTop: number | null; readonly returnFocusSelector: string | null } | null {
  const p = pendingRestore;
  if (!p) return null;
  if (p.gen !== draftGen()) {
    pendingRestore = null;
    return null;
  }
  if (p.shopId !== shopId || p.sourceChat !== sourceChat) return null;
  if (p.messageId !== messageId) return null;
  if (returnFocusSelector !== undefined && p.returnFocusSelector !== returnFocusSelector) return null;
  pendingRestore = null;
  return { scrollTop: p.scrollTop, returnFocusSelector: p.returnFocusSelector };
}

/** Goes back to the chat a member's page was opened from. A chat of its own knows how it is opened (its key names no member); a member's
 *  main chat is opened by their name, with `openMain`. */
export function returnToSource(origin: SpecialistPathOrigin, openMain: (bot: string) => void): void {
  armReturnToSource(origin);
  clearSpecialistOrigin(origin.shopId);
  const own = chatRoute(origin.sourceChat);
  if (own) own.open();
  else openMain(origin.sourceChat);
}

/** Finds the timeline scroller for `control`, falling back to the open chat's pane when the control lives in the header. */
function timelineScroller(chat: string, control: HTMLElement | null): HTMLElement | null {
  const inside = control?.closest<HTMLElement>(".thread");
  if (inside) return inside;
  if (typeof document === "undefined") return null;
  for (const pane of document.querySelectorAll<HTMLElement>("[data-pane]")) {
    if (pane.dataset.pane === chat) return pane.querySelector<HTMLElement>(".thread");
  }
  return null;
}

/** Puts the keyboard back on the control of a chat's row or header face that a member's page was opened from, and the column where it stood,
 *  once the person has come back from there. `chat` is the chat's key, and undefined for a row that has no such control. */
export function useReturnFocus(
  chat: string | undefined,
  messageId: string | null,
  control: RefObject<HTMLElement | null>,
  returnFocusSelector?: string | null,
): void {
  useEffect(() => {
    if (!chat) return;
    const restore = takeReturnRestore(getStore().getState().shops.current, chat, messageId, returnFocusSelector);
    if (!restore) return;
    const scroller = timelineScroller(chat, control.current);
    if (scroller && restore.scrollTop !== null) scroller.scrollTop = restore.scrollTop;
    control.current?.focus();
  }, [chat, messageId, control, returnFocusSelector]);
}

/** Clears all stored specialist origins and pending return restorations (wired to sign-out and workspace switch). */
export function clearAllSpecialistPaths(): void {
  clearSpecialistOrigin();
}

onDraftGen(clearAllSpecialistPaths);
onShopMoved(() => {
  pendingRestore = null;
  originChanges.emitSnapshot();
});

const normName = (s: string): string => s.trim().toLowerCase();

function firstToken(s: string): string {
  const parts = normName(s).split(/\s+/);
  return parts[0] ?? "";
}

/** Disambiguates a member's label when another member shares the same or similar display name (same normalized name or
 *  matching first token across distinct members), appending ` · <role>` (and `(<id>)` if roles also collide). */
export function disambiguateMemberLabel(
  member: { readonly name: string; readonly displayName: string; readonly role: string },
  all: readonly { readonly name: string; readonly displayName: string; readonly role: string }[],
): string {
  const myName = normName(member.displayName);
  const myFirst = firstToken(member.displayName);
  const others = all.filter((m) => m.name !== member.name);
  const collidesName = others.some((m) => {
    const otherName = normName(m.displayName);
    if (otherName === myName) return true;
    const otherFirst = firstToken(m.displayName);
    return myFirst.length >= 2 && otherFirst === myFirst;
  });
  if (!collidesName) return member.displayName;
  const role = member.role.trim();
  if (!role) return `${member.displayName} (${member.name})`;
  const collidesRole = others.some(
    (m) =>
      (normName(m.displayName) === myName || (myFirst.length >= 2 && firstToken(m.displayName) === myFirst)) &&
      normName(m.role) === normName(role),
  );
  return collidesRole ? `${member.displayName} · ${role} (${member.name})` : `${member.displayName} · ${role}`;
}

function slugOf(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return clean || "specialist";
}

/** Resolves the specialist attribution on an assistant reply with a linked job.
 *  Matches by job assignee when known (preventing similar-display-name collisions), then by exact id or display name.
 *  Returns a history match even when the specialist was removed from the team so removed-member history stays reachable. */
export function resolveSignedSpecialist(input: {
  readonly job?: MsgJob | null;
  readonly chatBot?: string;
  readonly bots: readonly Pick<Bot, "name" | "display_name" | "description">[];
  readonly jobs?: readonly JobRow[];
  readonly who?: string;
}): SignedSpecialistMatch | null {
  const { job, chatBot, bots, jobs = [] } = input;
  if (!job) return null;
  const memberRows = bots.map((b) => ({ name: b.name, displayName: b.display_name, role: b.description }));
  const linkedJob = jobs.find((j) => j.id === job.id) ?? null;

  // 1. Explicit signer (`job.who`) from Connected or signed specialist reply.
  const signedRaw = job.who?.trim() ?? "";
  if (signedRaw) {
    const byId = memberRows.find((b) => normName(b.name) === normName(signedRaw));
    if (byId) {
      return {
        memberId: byId.name,
        displayName: disambiguateMemberLabel(byId, memberRows),
        role: byId.role || null,
        known: true,
        jobId: job.id,
      };
    }
    const matchingNames = memberRows.filter((b) => normName(b.displayName) === normName(signedRaw));
    if (matchingNames.length === 1) {
      const m = matchingNames[0];
      return {
        memberId: m.name,
        displayName: disambiguateMemberLabel(m, memberRows),
        role: m.role || null,
        known: true,
        jobId: job.id,
      };
    }
    if (matchingNames.length > 1) {
      // Disambiguate similar/identical display names via the linked job's bot id when available.
      const byJob = linkedJob ? matchingNames.find((m) => m.name === linkedJob.bot) : undefined;
      const picked = byJob ?? matchingNames[0];
      return {
        memberId: picked.name,
        displayName: disambiguateMemberLabel(picked, memberRows),
        role: picked.role || null,
        known: true,
        jobId: job.id,
      };
    }
    // Specialist was removed from the active roster: preserve accurate historical name and id.
    return {
      memberId: slugOf(signedRaw),
      displayName: signedRaw,
      role: null,
      known: false,
      jobId: job.id,
    };
  }

  // 2. Job row names a non-lead specialist directly.
  if (linkedJob && linkedJob.bot && linkedJob.bot !== "buddy") {
    const matched = memberRows.find((b) => b.name === linkedJob.bot);
    return {
      memberId: linkedJob.bot,
      displayName: matched ? disambiguateMemberLabel(matched, memberRows) : linkedJob.bot,
      role: matched?.role || null,
      known: Boolean(matched),
      jobId: job.id,
    };
  }

  // 3. Reply sits in a specialist's own chat (not Manut's main chat and not a coding lane).
  if (chatBot && chatBot !== "buddy" && !chatBot.startsWith("agent:")) {
    const matched = memberRows.find((b) => b.name === chatBot);
    return {
      memberId: chatBot,
      displayName: matched ? disambiguateMemberLabel(matched, memberRows) : input.who || chatBot,
      role: matched?.role || null,
      known: Boolean(matched),
      jobId: job.id,
    };
  }

  return null;
}

/** Computes accurate history state (active, paused, team-paused, removed, or reassigned), lead contact, current work,
 *  and last update for a specialist panel. Pure read-only projection: never auto-reassigns work. */
export function resolveMemberHistoryState(input: {
  readonly memberId: string;
  readonly memberDisplayName: string;
  readonly origin?: SpecialistPathOrigin | null;
  readonly bots: readonly Pick<Bot, "name" | "display_name" | "description" | "paused">[];
  readonly jobs: readonly JobRow[];
  readonly teamPaused: boolean;
  readonly pausedMembers?: Readonly<Record<string, number>> | undefined;
  readonly leadName?: string;
}): MemberHistorySummary {
  const memberRows = input.bots.map((b) => ({ name: b.name, displayName: b.display_name, role: b.description }));
  const leadBot = input.bots.find((b) => b.name === "buddy");
  const leadName = input.leadName || leadBot?.display_name || "Manut";
  const bot = input.bots.find((b) => b.name === input.memberId) ?? null;

  const linkedJob = input.origin?.jobId ? (input.jobs.find((j) => j.id === input.origin?.jobId) ?? null) : null;
  const memberJobList = lastJobs(input.jobs, input.memberId);
  const newestJob = linkedJob ?? memberJobList[0] ?? null;
  const lastUpdateAt = newestJob ? newestJob.at : null;
  const currentWork = newestJob ? newestJob.title : null;

  // Mid-session or historical reassignment: the linked job now belongs to another specialist.
  if (linkedJob && linkedJob.bot && linkedJob.bot !== input.memberId) {
    const assignee = memberRows.find((m) => m.name === linkedJob.bot);
    const toName = assignee ? disambiguateMemberLabel(assignee, memberRows) : linkedJob.bot;
    const fromName = input.origin?.signedMemberName || input.memberDisplayName;
    return {
      kind: "reassigned",
      label: t("member.history.reassigned", { from: fromName, to: toName }),
      tag: t("member.history.reassignedTag"),
      currentAssigneeId: linkedJob.bot,
      currentAssigneeName: toName,
      leadName,
      lastUpdateAt,
      currentWork,
    };
  }

  // Member removed from the team roster: keep history readable without claiming they are active.
  if (!bot) {
    return {
      kind: "removed",
      label: t("member.history.removed"),
      tag: t("member.history.removedTag"),
      currentAssigneeId: null,
      currentAssigneeName: null,
      leadName,
      lastUpdateAt,
      currentWork,
    };
  }

  if (input.teamPaused) {
    return {
      kind: "paused_team",
      label: t("member.history.pausedTeam"),
      tag: null,
      currentAssigneeId: null,
      currentAssigneeName: null,
      leadName,
      lastUpdateAt,
      currentWork,
    };
  }

  if (bot.paused || (input.pausedMembers && input.pausedMembers[input.memberId] !== undefined)) {
    return {
      kind: "paused",
      label: t("member.history.paused"),
      tag: null,
      currentAssigneeId: null,
      currentAssigneeName: null,
      leadName,
      lastUpdateAt,
      currentWork,
    };
  }

  return {
    kind: "active",
    label: null,
    tag: null,
    currentAssigneeId: null,
    currentAssigneeName: null,
    leadName,
    lastUpdateAt,
    currentWork,
  };
}

/** Identifies who can act on each unanswered question for a specialist, reusing #1134's `canActOnApproval`. Which asks are theirs is
 *  the team's own rule (team.ts `asksOf`, item 381a), so the page lists what the member's row and tile say waits, and never the ask of
 *  another member, or of another workspace's, who goes by the same name. */
export function resolveUnansweredQuestions(input: {
  readonly asks: readonly Ask[];
  readonly memberId: string;
  /** the workspace shown */
  readonly shop: string | null;
  readonly access: HelperAccessSnapshot | null;
  readonly ownerName?: string;
}): UnansweredQuestionInfo[] {
  const { asks, memberId, shop, access } = input;
  const owner = input.ownerName || access?.owner || t("shops.owner");

  // When helper access is removed or chat visibility was revoked, hide unavailable question details immediately.
  if (access && (access.role === null || access.left !== null || access.refreshFailed)) return [];
  if (access?.role === "helper" && access.sees !== null && !access.sees.chats) return [];

  return asksOf(asks, memberId, shop).map((ask) => {
    const summary =
      ask.item.kind === "approval"
        ? ask.item.title || ask.item.command || t("needs.waiting")
        : ask.item.question || ask.item.questions?.[0]?.question || t("needs.waiting");

    if (ask.item.kind === "approval") {
      const decision = canActOnApproval(access, ask.item);
      if (decision.allowed) {
        return {
          askId: ask.item.id,
          summary,
          actorKind: "you",
          actorName: t("act.you"),
          actorLabel: t("member.question.youCanAct"),
          canOpen: true,
        };
      }
      if (decision.reason === "outside_hours") {
        return {
          askId: ask.item.id,
          summary,
          actorKind: "outside_hours",
          actorName: owner,
          actorLabel: t("member.question.outsideHours", { owner }),
          canOpen: false,
        };
      }
      if (decision.reason === "removed" || decision.reason === "refresh_failed") {
        return {
          askId: ask.item.id,
          summary,
          actorKind: decision.reason,
          actorName: owner,
          actorLabel: denialMessage(decision.reason, access),
          canOpen: false,
        };
      }
      return {
        askId: ask.item.id,
        summary,
        actorKind: "owner_only",
        actorName: owner,
        actorLabel: t("member.question.onlyOwner", { owner }),
        canOpen: false,
      };
    }

    // Clarify question: owners can always answer; helpers outside hours or removed cannot act.
    if (access && access.role === "helper") {
      if (access.outsideHours) {
        return {
          askId: ask.item.id,
          summary,
          actorKind: "outside_hours",
          actorName: owner,
          actorLabel: t("member.question.outsideHours", { owner }),
          canOpen: false,
        };
      }
      return {
        askId: ask.item.id,
        summary,
        actorKind: "owner_only",
        actorName: owner,
        actorLabel: t("member.question.onlyOwner", { owner }),
        canOpen: false,
      };
    }

    return {
      askId: ask.item.id,
      summary,
      actorKind: "you",
      actorName: t("act.you"),
      actorLabel: t("member.question.youCanAct"),
      canOpen: true,
    };
  });
}

/** Fail-closed helper job filter: owners keep full member job list; restricted helpers see only permitted tasks,
 *  and mid-session revocation (`removed`, `refreshFailed`, `sees.chats = false`, `sees.sales = false`) immediately
 *  strips unavailable details. */
export function filterPermittedMemberJobs(
  jobs: readonly JobRow[],
  memberId: string,
  access: HelperAccessSnapshot | null,
  opts: { readonly permittedJobIds?: ReadonlySet<string> | null } = {},
): JobRow[] {
  const base = lastJobs(jobs, memberId);
  if (!access || access.role === "owner") return base;
  if (access.role === null || access.left !== null || access.refreshFailed) return [];
  if (access.sees !== null && !access.sees.chats) return [];
  // Helpers without sales visibility never see books/finance specialist jobs.
  if (access.sees !== null && !access.sees.sales && memberId === "ton") return [];
  if (opts.permittedJobIds !== undefined && opts.permittedJobIds !== null) {
    return base.filter((j) => opts.permittedJobIds!.has(j.id));
  }
  return base;
}

/** Computes exact available controls on the specialist panel from live role/helper access and member state.
 *  Never grants helpers owner actions, never offers direct specialist inbox to helpers, and immediately strips
 *  invalid controls when access is reduced or refreshed mid-session. */
export function resolveMemberControls(input: {
  readonly access: HelperAccessSnapshot | null;
  readonly historyKind: MemberHistoryKind;
}): MemberAvailableControls {
  const { access, historyKind } = input;
  const removedMember = historyKind === "removed";

  if (!access || (access.role === "owner" && !access.left && !access.refreshFailed)) {
    return {
      canMessageLead: true,
      canMessageMember: !removedMember,
      canOpenJobs: true,
      showPowers: true,
      canManageTeam: !removedMember,
      restricted: false,
      restrictionNote: null,
    };
  }

  // Removed helper or failed access refresh: strip all actions and unavailable details immediately (fail-closed).
  if (access.role === null || access.left !== null || access.refreshFailed) {
    return {
      canMessageLead: false,
      canMessageMember: false,
      canOpenJobs: false,
      showPowers: false,
      canManageTeam: false,
      restricted: true,
      restrictionNote: t("member.restricted.noDetails"),
    };
  }

  // Helper role: Manut stays the lead contact (no direct specialist inbox escalation, no owner powers/team edits).
  const chatsAllowed = access.sees === null || access.sees.chats;
  const canActNow = !access.outsideHours && chatsAllowed;
  const owner = access.owner || t("shops.owner");
  return {
    canMessageLead: canActNow,
    canMessageMember: false,
    canOpenJobs: canActNow,
    showPowers: false,
    canManageTeam: false,
    restricted: true,
    restrictionNote: !chatsAllowed
      ? t("member.restricted.noDetails")
      : access.outsideHours
        ? denialMessage("outside_hours", access)
        : t("member.restricted.helper", { owner }),
  };
}
