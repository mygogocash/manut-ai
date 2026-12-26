// Pure helper access-change detection, single-notice deduplication, and fail-closed approval action recomputation
// (item #1134, UX U06: Tell a helper when their access changes during a task; docs/design/redesign/flows/team.md).
//
// Authority stays exclusively with `@manut/approval-core`'s `mayDecide` and the server (`apps/api/src/people.ts`,
// `apps/api/src/approvals.ts`, `@manut/people-rules`). This module never widens access, never invents a second
// permission table, and never falsely claims removal when a refresh fails.
import { useSyncExternalStore } from "react";
import { mayDecide, type ApprovalKind } from "@manut/approval-core";
import { draftGen, onDraftGen } from "../app/draftScope";
import { t } from "../i18n";
import { changes } from "../lib/changes";
import type { ShopLeft, ShopRole, ShopRow } from "../lib/protocol";
import { workspaceZone } from "../lib/zone";
import type { HelperPlace, HelperSees, UsualHours } from "../runtime/people";
import type { ApprovalItem, AppState } from "../state/store";

/** Upper bound on remembered transition keys and cached helper places so long-running sessions never grow unboundedly. */
export const MAX_NOTIFIED_TRANSITIONS = 64;

const DEPARTED_CODES: ReadonlySet<string> = new Set(["removed", "unlinked", "gone"]);

/** True when a runtime error code reports that the helper's membership in the workspace ended. */
export function isDepartedCode(code: string): boolean {
  return DEPARTED_CODES.has(code);
}

const placeCache = new Map<string, HelperPlace>();
const placeCacheChanges = changes();

/** Remembers the latest confirmed `people.mine` snapshot for a helper workspace (FIFO-bounded).
 *  Drops writes whose `startedGen` predates a deliberate sign-out (`draftGen()`). */
export function rememberHelperPlace(place: HelperPlace, startedGen?: number): void {
  if (!place.shop) return;
  if (startedGen !== undefined && startedGen !== draftGen()) return;
  if (placeCache.has(place.shop)) placeCache.delete(place.shop);
  placeCache.set(place.shop, place);
  while (placeCache.size > MAX_NOTIFIED_TRANSITIONS) {
    const oldest = placeCache.keys().next().value;
    if (oldest === undefined) break;
    placeCache.delete(oldest);
  }
  placeCacheChanges.emitSnapshot();
}

/** Reads the last confirmed `people.mine` snapshot for `shop`, or null when none is cached. */
export function cachedHelperPlace(shop: string): HelperPlace | null {
  return shop ? (placeCache.get(shop) ?? null) : null;
}

/** Reactively subscribes to the cached `HelperPlace` for `shop` (used by `ChangeEditor` when `access` is omitted). */
export function useCachedHelperPlace(shop: string | null): HelperPlace | null {
  return useSyncExternalStore(
    placeCacheChanges.subscribe,
    () => (shop ? (placeCache.get(shop) ?? null) : null),
    () => null,
  );
}

/** Drops cached `people.mine` state for one workspace (e.g. after removal or role change). */
export function forgetHelperPlace(shop: string): void {
  if (shop && placeCache.delete(shop)) {
    placeCacheChanges.emitSnapshot();
  }
}

/** Clears all cached `HelperPlace` entries (wired to deliberate sign-out via `onDraftGen` and available to tests). */
export function clearHelperPlaceCache(): void {
  if (placeCache.size === 0) return;
  placeCache.clear();
  placeCacheChanges.emitSnapshot();
}

onDraftGen(clearHelperPlaceCache);

/** Point-in-time access view for one workspace, read from existing workspace/helper state. */
export interface HelperAccessSnapshot {
  readonly shop: string;
  readonly shopName: string;
  readonly owner: string;
  /** Current role in `shop`, or null when removed / no longer listed. */
  readonly role: ShopRole | null;
  /** Optional read-visibility switches from `people.mine` (null when not reported). */
  readonly sees: HelperSees | null;
  /** Whether the owner allows this helper to edit their own usual hours. */
  readonly mayHours: boolean;
  /** Configured usual hours for this helper, or null when unset. */
  readonly hours: UsualHours | null;
  /** True only for a helper with configured usual hours whose current wall time is outside them. */
  readonly outsideHours: boolean;
  /** Departure details when removed, unlinked, or gone from `shop`. */
  readonly left: ShopLeft | null;
  /** True when the latest refresh failed: honest error state that blocks submits without claiming removal. */
  readonly refreshFailed: boolean;
}

export type AccessChangeKind = "removed" | "role_reduced" | "hours_outside" | "hours_grant_revoked" | "sees_reduced";

export interface AccessTransition {
  /** Stable dedup key so each transition notifies strictly once (CodeRabbit rule 3). */
  readonly key: string;
  readonly shop: string;
  readonly shopName: string;
  readonly owner: string;
  readonly kind: AccessChangeKind;
  readonly lostSees: readonly ("sales" | "chats")[];
  readonly hours: UsualHours | null;
  readonly left: ShopLeft | null;
  /** True when an open review surface or unauthorized pending edit must be dismissed immediately. */
  readonly mustDismissReview: boolean;
}

export type ActionDenialReason = "refresh_failed" | "removed" | "wrong_shop" | "outside_hours" | "role_not_permitted" | "not_offered";

export type AccessDecision = { readonly allowed: true } | { readonly allowed: false; readonly reason: ActionDenialReason };

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

function clockMinutes(value: string): number | null {
  const m = CLOCK.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function wallMinuteInZone(timeZone: string, nowMs: number): number | null {
  if (!timeZone || !Number.isFinite(nowMs)) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      hour: "numeric",
      minute: "numeric",
    }).formatToParts(new Date(nowMs));
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    const minute = Number(parts.find((p) => p.type === "minute")?.value);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
    return (hour % 24) * 60 + minute;
  } catch {
    return null;
  }
}

/** Whether `nowMs` lies inside a helper's configured usual hours in `timeZone`.
 *  Returns true when `hours` is null (no hours window set); fails closed (false) on malformed hours,
 *  invalid time zones, or non-finite timestamps. Supports both daytime (09:00..17:00) and overnight (21:00..06:00). */
export function isWithinHelperHours(hours: UsualHours | null, nowMs: number, timeZone: string): boolean {
  if (hours === null) return true;
  const from = clockMinutes(hours.from);
  const to = clockMinutes(hours.to);
  if (from === null || to === null || from === to) return false;
  const now = wallMinuteInZone(timeZone, nowMs);
  if (now === null) return false;
  if (from < to) return now >= from && now < to;
  return now >= from || now < to;
}

/** Builds a normalized, fail-closed `HelperAccessSnapshot` for one workspace. */
export function buildAccessSnapshot(input: {
  readonly shop: string;
  readonly shopName?: string;
  readonly row: ShopRow | null;
  readonly left?: ShopLeft | null;
  readonly place?: Pick<HelperPlace, "hours" | "mayHours" | "sees"> | null;
  readonly refreshFailed?: boolean;
  readonly nowMs?: number;
  readonly timeZone?: string;
}): HelperAccessSnapshot {
  const left = input.left ?? null;
  const role: ShopRole | null = left ? null : (input.row?.role ?? null);
  const owner = input.row?.owner || left?.owner || "";
  const shopName = input.shopName || input.row?.name || left?.name || "";
  const hours = role === "helper" ? (input.place?.hours ?? null) : null;
  const mayHours = role === "helper" ? input.place?.mayHours === true : false;
  const sees: HelperSees | null =
    role === "helper" && input.place?.sees
      ? { sales: input.place.sees.sales === true, chats: input.place.sees.chats === true }
      : null;
  const zone = input.timeZone ?? workspaceZone(input.shop);
  const outsideHours = role === "helper" && hours !== null ? !isWithinHelperHours(hours, input.nowMs ?? Date.now(), zone) : false;
  return {
    shop: input.shop,
    shopName,
    owner,
    role,
    sees,
    mayHours,
    hours,
    outsideHours,
    left,
    refreshFailed: input.refreshFailed === true,
  };
}

/** Derives a live `HelperAccessSnapshot` from the store's `shops` slice without modifying store state. */
export function deriveStoreAccessSnapshot(
  shops: { readonly list: readonly ShopRow[]; readonly current: string | null; readonly left: readonly ShopLeft[]; readonly loaded?: boolean },
  shopId: string | null,
  opts: {
    readonly place?: Pick<HelperPlace, "hours" | "mayHours" | "sees"> | null;
    readonly refreshFailed?: boolean;
    readonly nowMs?: number;
    readonly timeZone?: string;
    readonly fallbackShop?: { readonly name: string; readonly owner: string; readonly role: ShopRole } | null;
  } = {},
): HelperAccessSnapshot | null {
  if (!shopId) return null;
  const row = shops.list.find((r) => r.id === shopId) ?? null;
  const left = shops.left.find((l) => l.id === shopId) ?? null;
  if (!row && !left) {
    if (shops.loaded === true && opts.fallbackShop) {
      return buildAccessSnapshot({
        shop: shopId,
        row: null,
        left: { id: shopId, name: opts.fallbackShop.name, owner: opts.fallbackShop.owner, why: "gone", at: null },
        refreshFailed: opts.refreshFailed,
        nowMs: opts.nowMs,
        timeZone: opts.timeZone,
      });
    }
    if (opts.fallbackShop) {
      return buildAccessSnapshot({
        shop: shopId,
        row: { id: shopId, name: opts.fallbackShop.name, owner: opts.fallbackShop.owner, role: opts.fallbackShop.role },
        place: opts.place,
        refreshFailed: opts.refreshFailed,
        nowMs: opts.nowMs,
        timeZone: opts.timeZone,
      });
    }
    return null;
  }
  return buildAccessSnapshot({
    shop: shopId,
    row,
    left,
    place: opts.place,
    refreshFailed: opts.refreshFailed,
    nowMs: opts.nowMs,
    timeZone: opts.timeZone,
  });
}

/** The person's access, at `nowMs`, to the workspace an ask is of: its own when it names one, else the one in view. It is worked out from the
 *  store and from what is kept of a helper's usual hours, which are read for a workspace while it is in view. Until then they are not known, and
 *  only the service judges them. Null when there is no workspace to read. */
export function accessFor(shops: AppState["shops"] | undefined, item: Pick<ApprovalItem, "shop">, nowMs: number): HelperAccessSnapshot | null {
  const shop = item.shop?.id ?? shops?.current;
  if (!shops || !shop) return null;
  return deriveStoreAccessSnapshot(shops, shop, { place: cachedHelperPlace(shop), nowMs, fallbackShop: item.shop });
}

/** Detects a mid-task access restriction on the same workspace.
 *  Returns null on workspace switch (`prev.shop !== next.shop`), on failed refresh (honest error, never fake removal),
 *  or when an owner remains owner. */
export function detectAccessTransition(prev: HelperAccessSnapshot | null, next: HelperAccessSnapshot): AccessTransition | null {
  if (!prev || prev.shop !== next.shop) return null;
  if (next.refreshFailed) return null;
  if (prev.role === "owner" && next.role === "owner" && !next.left) return null;

  const base = {
    shop: next.shop,
    shopName: next.shopName || prev.shopName,
    owner: next.owner || prev.owner,
    hours: next.hours,
    left: next.left,
  };

  if ((prev.role !== null && next.role === null) || (prev.left === null && next.left !== null)) {
    const why = next.left?.why ?? "gone";
    const at = next.left?.at ?? "none";
    return { ...base, kind: "removed", key: `${next.shop}:removed:${why}:${at}`, lostSees: [], mustDismissReview: true };
  }

  if (prev.role === "owner" && next.role === "helper") {
    return { ...base, kind: "role_reduced", key: `${next.shop}:role:owner->helper`, lostSees: [], mustDismissReview: true };
  }

  if (next.role === "helper" && !prev.outsideHours && next.outsideHours) {
    const span = next.hours ? `${next.hours.from}-${next.hours.to}` : "none";
    return { ...base, kind: "hours_outside", key: `${next.shop}:hours_outside:${span}`, lostSees: [], mustDismissReview: true };
  }

  if (next.role === "helper" && prev.mayHours && !next.mayHours) {
    return { ...base, kind: "hours_grant_revoked", key: `${next.shop}:mayHours:off`, lostSees: [], mustDismissReview: false };
  }

  if (next.role === "helper" && prev.sees !== null && next.sees !== null) {
    const lostSees = (["sales", "chats"] as const).filter((k) => prev.sees![k] && !next.sees![k]);
    if (lostSees.length > 0) {
      const key = `${next.shop}:sees_reduced:${lostSees.join(",")}:${Number(next.sees.sales)}${Number(next.sees.chats)}`;
      return { ...base, kind: "sees_reduced", key, lostSees, mustDismissReview: lostSees.includes("chats") };
    }
  }

  return null;
}

/** Bounded ledger ensuring each access transition notifies strictly once until access genuinely recovers. */
export interface AccessNoticeTracker {
  readonly seen: readonly string[];
}

export function createNoticeTracker(): AccessNoticeTracker {
  return { seen: [] };
}

/** Records `transition` against `tracker`: emits `notify` once per transition, drops duplicate refreshes in the same
 *  restricted state, clears keys for states that genuinely recovered, and caps memory at `MAX_NOTIFIED_TRANSITIONS`. */
export function recordNotice(
  tracker: AccessNoticeTracker,
  transition: AccessTransition | null,
  next: HelperAccessSnapshot,
): { readonly tracker: AccessNoticeTracker; readonly notify: AccessTransition | null } {
  const cleaned = tracker.seen.filter((key) => {
    if (!key.startsWith(`${next.shop}:`)) return true;
    if (!next.refreshFailed) {
      if (key.startsWith(`${next.shop}:hours_outside:`) && !next.outsideHours) return false;
      if (key === `${next.shop}:mayHours:off` && next.mayHours) return false;
      if (key === `${next.shop}:role:owner->helper` && next.role === "owner") return false;
      if (key.startsWith(`${next.shop}:removed:`) && next.role !== null && !next.left) return false;
      const seesPrefix = `${next.shop}:sees_reduced:`;
      if (key.startsWith(seesPrefix) && next.sees) {
        const lostPart = key.slice(seesPrefix.length).split(":")[0] ?? "";
        const dims = lostPart.split(",").filter((d): d is "sales" | "chats" => d === "sales" || d === "chats");
        if (dims.length > 0 && dims.every((d) => next.sees![d])) return false;
      }
    }
    return true;
  });

  if (!transition) return { tracker: { seen: cleaned }, notify: null };
  if (cleaned.includes(transition.key)) return { tracker: { seen: cleaned }, notify: null };

  const appended = [...cleaned, transition.key].slice(-MAX_NOTIFIED_TRANSITIONS);
  return { tracker: { seen: appended }, notify: transition };
}

/** Fail-closed check of whether the person represented by `snapshot` may act on `item`.
 *  Delegates role rules directly to `@manut/approval-core`'s `mayDecide`. */
export function canActOnApproval(
  snapshot: HelperAccessSnapshot | null,
  item: Pick<ApprovalItem, "shop" | "choices" | "approvalKind" | "outdated" | "passOn">,
): AccessDecision {
  if (item.outdated) return { allowed: false, reason: "not_offered" };
  const choices = Array.isArray(item.choices) ? item.choices : null;
  if (snapshot === null) {
    return choices === null || choices.length > 0 ? { allowed: true } : { allowed: false, reason: "not_offered" };
  }
  if (snapshot.refreshFailed) return { allowed: false, reason: "refresh_failed" };
  if (snapshot.role === null || snapshot.left !== null) return { allowed: false, reason: "removed" };
  if (item.shop && item.shop.id !== snapshot.shop) return { allowed: false, reason: "wrong_shop" };

  if (snapshot.role === "owner") {
    if (item.approvalKind !== undefined && !mayDecide("owner", item.approvalKind as ApprovalKind)) {
      return { allowed: false, reason: "role_not_permitted" };
    }
    return choices !== null && choices.length > 0 ? { allowed: true } : { allowed: false, reason: "not_offered" };
  }

  // Helper role: outside usual hours is read-only; approval kinds follow approval-core's `mayDecide` and passOn stays owner-only.
  if (snapshot.outsideHours) return { allowed: false, reason: "outside_hours" };
  if (item.passOn) return { allowed: false, reason: "role_not_permitted" };
  if (item.approvalKind !== undefined && !mayDecide("helper", item.approvalKind as ApprovalKind)) {
    return { allowed: false, reason: "role_not_permitted" };
  }
  if (choices === null || choices.length === 0) return { allowed: false, reason: "role_not_permitted" };
  return { allowed: true };
}

/** Fail-closed check for editing and sending an approval via `ChangeEditor`. */
export function canEditApproval(
  snapshot: HelperAccessSnapshot | null,
  item: Pick<ApprovalItem, "shop" | "choices" | "approvalKind" | "outdated" | "passOn" | "revision" | "words">,
): AccessDecision {
  const base = canActOnApproval(snapshot, item);
  if (!base.allowed) return base;
  const choices = Array.isArray(item.choices) ? item.choices : null;
  if (snapshot === null && choices === null) return { allowed: true };
  if (choices === null || !choices.includes("once")) return { allowed: false, reason: "not_offered" };
  return { allowed: true };
}

/** Decides whether an open edit/review surface should be dismissed immediately (`dismiss: true`) or held
 *  disabled in an honest error state (`dismiss: false`, `reason: "refresh_failed"`). */
export function shouldDismissReview(
  snapshot: HelperAccessSnapshot | null,
  item: Pick<ApprovalItem, "shop" | "choices" | "approvalKind" | "outdated" | "passOn" | "revision" | "words">,
): { readonly dismiss: boolean; readonly reason: ActionDenialReason | null } {
  const decision = canEditApproval(snapshot, item);
  if (decision.allowed) return { dismiss: false, reason: null };
  if (decision.reason === "refresh_failed") return { dismiss: false, reason: "refresh_failed" };
  return { dismiss: true, reason: decision.reason };
}

/** Localized headline and body for an access-change transition. */
export function accessChangeMessage(transition: AccessTransition): { readonly title: string; readonly body: string } {
  const title = t("people.access.title");
  const shop = transition.shopName || t("people.thisShop");
  const owner = transition.owner || t("shops.owner");
  switch (transition.kind) {
    case "removed":
      return { title, body: t("people.access.removed", { shop, owner }) };
    case "role_reduced":
      return { title, body: t("people.access.roleReduced", { shop, owner }) };
    case "hours_outside":
      return {
        title,
        body: transition.hours
          ? t("people.access.outsideHours", { from: transition.hours.from, to: transition.hours.to })
          : t("people.access.readOnlyHours"),
      };
    case "hours_grant_revoked":
      return { title, body: t("people.access.hoursRevoked", { owner }) };
    case "sees_reduced": {
      const lostChats = transition.lostSees.includes("chats");
      const lostSales = transition.lostSees.includes("sales");
      const body =
        lostChats && lostSales
          ? t("people.access.seesBothOff", { owner })
          : lostChats
            ? t("people.access.seesChatsOff", { owner })
            : t("people.access.seesSalesOff", { owner });
      return { title, body };
    }
  }
}

/** Why the person may not answer `item` with this access, in the words its card says, or null when they may. What only the owner may decide is
 *  no bar: its card says so itself and offers to ask them, which is that ask's own way and not a change of access. */
export function barredWords(access: HelperAccessSnapshot | null, item: Parameters<typeof canActOnApproval>[1]): string | null {
  if (access === null || (access.role === "owner" && !access.refreshFailed)) return null;
  const decision = canActOnApproval(access, item);
  if (decision.allowed || (item.passOn && decision.reason === "role_not_permitted")) return null;
  return denialMessage(decision.reason, access);
}

/** Short localized explanation shown on a restricted approval card or cancelled editor. */
export function denialMessage(reason: ActionDenialReason, snapshot: HelperAccessSnapshot | null): string {
  const shop = snapshot?.shopName || t("people.thisShop");
  const owner = snapshot?.owner || t("shops.owner");
  switch (reason) {
    case "refresh_failed":
      return t("people.access.readOnlyRefresh");
    case "removed":
      return t("people.access.readOnlyRemoved", { shop });
    case "outside_hours":
      return snapshot?.hours
        ? t("people.access.outsideHours", { from: snapshot.hours.from, to: snapshot.hours.to })
        : t("people.access.readOnlyHours");
    case "role_not_permitted":
      return t("people.access.readOnlyRole", { owner });
    case "wrong_shop":
    case "not_offered":
      return t("people.access.title");
  }
}
