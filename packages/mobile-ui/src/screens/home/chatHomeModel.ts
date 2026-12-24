// Workspace-keyed Thai-first mobile Home chat model and #1155 surface contract (UX H01, #1150).
//
// Mirrors desktop's `WorkspaceSurfaceScope`, `WorkCounts`, and `SourceReturnTarget` so phone and web `/app/` share the
// exact same keyed contract without replacing the runtime or importing prototype controls. Every draft and retained
// context is keyed by `shopId` (never shop name) and bounded to prevent unbounded memory growth.
import { maskSecrets } from "@manut/mask-secrets";

export type SurfaceFreshness = "live" | "partial" | "stale" | "failed" | "restricted" | "empty";

export interface WorkspaceSurfaceScope {
  readonly shopId: string;
  readonly shopName: string;
  readonly role: "owner" | "helper";
  readonly refreshSeq: number;
  readonly refreshedAt: number | null;
  readonly status: SurfaceFreshness;
  readonly disambiguator: string | null;
}

export interface WorkCounts {
  readonly waitingJobs: number;
  readonly openDecisions: number;
  readonly unreadResults: number;
}

export interface SourceReturnTarget {
  readonly shopId: string;
  readonly chatKey: string;
  readonly threadId?: string;
  readonly anchorId?: string;
}

/** Thai-first destination names shared between desktop and mobile (UX H01, #1150). */
export const THAI_SURFACE_LABELS = Object.freeze({
  chat: "แชต",
  jobs: "งาน",
  results: "ผลงาน",
});

export const MAX_KEPT_MOBILE_WORKSPACES = 20;
export const MAX_KEPT_MOBILE_DRAFTS = 30;
export const MAX_MOBILE_EXCERPT = 140;
export const MAX_MOBILE_READ_RESULTS = 500;

/** Mirrored Tasks status bucket contract shared with desktop #1155 / #1156. */
export type MobileJobBucket = "waiting" | "in_progress" | "deferred" | "finished";

export interface MobileProjectedJobSummary {
  readonly id: string;
  readonly title: string;
  readonly bucket: MobileJobBucket;
  readonly openQuestionCount: number;
  readonly at: number;
  readonly sourceDeleted: boolean;
}

/** Counts may only be compared when both snapshots belong to the exact same shop, role, and refresh boundary (#1155). */
export function canCompareWorkScopes(a: WorkspaceSurfaceScope, b: WorkspaceSurfaceScope): boolean {
  return a.shopId === b.shopId && a.role === b.role && a.refreshSeq === b.refreshSeq;
}

export interface MobileHomeSignedReply {
  readonly senderName: string;
  readonly excerpt: string;
  readonly atLabel?: string;
}

export interface MobileHomeContext {
  readonly scope: WorkspaceSurfaceScope;
  readonly counts: WorkCounts;
  readonly kind: "empty" | "returning";
  readonly currentThread?: {
    readonly title: string;
    readonly target: SourceReturnTarget;
    readonly onOpen: () => void;
  } | null;
  readonly signedReply?: MobileHomeSignedReply | null;
  readonly nextAction?: {
    readonly label: string;
    readonly onRun: () => void;
  } | null;
  readonly reviewRoute?: {
    readonly label: string;
    readonly count: number;
    readonly onOpen: () => void;
  } | null;
  readonly starter?: {
    readonly label: string;
    readonly text: string;
    readonly onPick: (text: string) => void;
  } | null;
  readonly destinations?: {
    readonly onChat: () => void;
    readonly onJobs: () => void;
    readonly onResults: () => void;
    readonly onCode?: () => void;
    readonly codeLabel?: string;
    readonly navLabel: string;
    readonly labels?: {
      readonly chat: string;
      readonly jobs: string;
      readonly results: string;
    };
  };
  readonly providerUnavailable?: {
    readonly message: string;
    readonly setupLabel: string;
    readonly sampleLabel: string;
    readonly onSetup: () => void;
    readonly onSample: () => void;
  } | null;
  readonly retainedNotice?: string | null;
}

/** Preserved composer and thread state across phone keyboard open/close and Back navigation within one workspace. */
export interface MobileDraftHold {
  readonly shopId: string;
  readonly chatKey: string;
  readonly threadId?: string;
  readonly text: string;
  readonly attachments: readonly string[];
  readonly focusTarget: "composer" | "starter" | "review" | "thread";
  readonly updatedAt: number;
}

const mobileDrafts = new Map<string, MobileDraftHold>();
const mobileKeptContext = new Map<string, MobileHomeContext>();
const mobileReadResults = new Map<string, Set<string>>();

const draftSlot = (shopId: string, chatKey: string): string => `${shopId}\u0000${chatKey}`;

function putBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** Mask secrets before truncating a signed reply excerpt on mobile. */
export function mobileSafeExcerpt(raw: string, max: number = MAX_MOBILE_EXCERPT): string {
  const masked = maskSecrets(raw).replace(/\s+/g, " ").trim();
  if (!masked || masked.length <= max) return masked;
  let cut = Math.max(0, max - 1);
  if (cut > 0) {
    const code = masked.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  }
  return `${masked.slice(0, cut).trimEnd()}…`;
}

/** Compute a disambiguator when two shops share identical names. */
export function mobileShopDisambiguator(
  shopId: string,
  shopName: string,
  shops: readonly { id: string; name: string; owner?: string }[],
): string | null {
  if (!shopId || !shopName.trim()) return null;
  const same = shops.filter((s) => s.name.trim() === shopName.trim());
  if (same.length <= 1) return null;
  const match = same.find((s) => s.id === shopId);
  if (!match) return shopId.slice(-6);
  if (match.owner && same.filter((s) => s.owner === match.owner).length === 1) return match.owner;
  return `#${same.findIndex((s) => s.id === shopId) + 1}`;
}

/** Save unsent text, attachments, active thread and focus target for `(shopId, chatKey)` across Back and keyboard moves. */
export function saveMobileWorkspaceDraft(hold: MobileDraftHold): void {
  putBounded(mobileDrafts, draftSlot(hold.shopId, hold.chatKey), hold, MAX_KEPT_MOBILE_DRAFTS);
}

/** Restore the preserved state for `(shopId, chatKey)`, or null if none exists for that exact workspace. */
export function readMobileWorkspaceDraft(shopId: string, chatKey: string): MobileDraftHold | null {
  return mobileDrafts.get(draftSlot(shopId, chatKey)) ?? null;
}

/** Remove one preserved workspace draft (e.g. after explicit send). */
export function dropMobileWorkspaceDraft(shopId: string, chatKey: string): void {
  mobileDrafts.delete(draftSlot(shopId, chatKey));
}

/** Clear all preserved mobile workspace drafts (deliberate sign-out and tests). */
export function clearMobileWorkspaceDrafts(): void {
  mobileDrafts.clear();
}

/** Store the last known Home context for `shopId` so offline/failed refreshes keep that exact shop's context with its age. */
export function keepMobileHomeContext(ctx: MobileHomeContext): void {
  if (!ctx.scope.shopId) return;
  putBounded(mobileKeptContext, ctx.scope.shopId, ctx, MAX_KEPT_MOBILE_WORKSPACES);
}

/** Read the retained Home context strictly for `shopId` (never returns another shop's context, even with identical names). */
export function readMobileHomeContext(shopId: string): MobileHomeContext | null {
  return mobileKeptContext.get(shopId) ?? null;
}

/** Clear all retained mobile Home contexts and unread result markers (deliberate sign-out and tests). */
export function clearMobileHomeContexts(): void {
  mobileKeptContext.clear();
  mobileReadResults.clear();
}

/** Mark one result read for `shopId` on mobile: changes unread state only, never job or decision counts (#1155). */
export function markMobileResultRead(shopId: string, resultId: string): boolean {
  if (!shopId || !resultId) return false;
  const existing = mobileReadResults.get(shopId);
  if (existing?.has(resultId)) return false;
  const set = existing ?? new Set<string>();
  set.add(resultId);
  while (set.size > MAX_MOBILE_READ_RESULTS) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
  putBounded(mobileReadResults, shopId, set, MAX_KEPT_MOBILE_WORKSPACES);
  return true;
}

/** Count distinct unread result ids for `shopId` on mobile. */
export function countMobileUnreadResults(shopId: string, resultIds: readonly string[]): number {
  if (!shopId || resultIds.length === 0) return 0;
  const seen = new Set<string>();
  const read = mobileReadResults.get(shopId);
  let unread = 0;
  for (const id of resultIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (!read?.has(id)) unread += 1;
  }
  return unread;
}

/** Resolve the mobile Home context safely: suppresses content during a switch, retains per-shop context on offline/error. */
export function resolveMobileHomeContext(input: {
  shopId: string;
  switching: boolean;
  offline: boolean;
  refreshFailed: boolean;
  live: MobileHomeContext | null;
  retainedNotice?: string | null;
  retainedAt?: number | null;
  /** When false, keeps resolution pure during React render; call `keepMobileHomeContext` in an effect. Defaults to true. */
  persist?: boolean;
}): MobileHomeContext | null {
  if (input.switching) return null;
  if (input.live && !input.offline && !input.refreshFailed) {
    if (input.persist !== false) keepMobileHomeContext(input.live);
    return input.live;
  }
  const kept = readMobileHomeContext(input.shopId);
  if (kept && (input.offline || input.refreshFailed)) {
    return {
      ...kept,
      scope: {
        ...kept.scope,
        status: input.refreshFailed && !input.offline ? "failed" : "stale",
        refreshedAt: input.retainedAt ?? kept.scope.refreshedAt,
      },
      retainedNotice: input.retainedNotice ?? kept.retainedNotice ?? null,
    };
  }
  return input.live;
}
