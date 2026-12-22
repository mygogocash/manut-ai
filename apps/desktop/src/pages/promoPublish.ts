// Private promotional copy acceptance and separate `public_post` publication workflow (UX B03, #1154).
//
// Core safety invariants backed by `@manut/approval-core`:
// - Accepting or saving a private promotional draft in Made triggers ZERO public dispatch and ZERO publish approval.
// - Publishing requires opening a separate named `public_post` review (`mayDecide("owner", "public_post")`, helpers
//   always refused) showing exact audience, channel, copy text, and image version via accessible confirmation.
// - Revising the private draft invalidates any open publish review via `reviseTransition` (`seenRevision` mismatch ->
//   `changed`), disarming stale confirmations and blocking old-tab replay.
// - Cancelling or declining keeps the private draft completely intact with zero dispatches.
// - Lost workspace access refuses publish actions while keeping already-permitted private draft text readable.
// - An uncertain publish links to the exact same `opId` for read-only reconciliation without auto-retrying, creating
//   new channels, or granting standing publish permission.
import {
  decideTransition,
  mayDecide,
  openTransition,
  reviseTransition,
  type ApprovalRecord,
  type Role,
} from "@manut/approval-core";
import { onDraftGen } from "../app/draftScope";
import {
  PROMO_AUDIENCES,
  PROMO_CHANNELS,
  type MadeItem,
  type PromoAudience,
  type PromoChannel,
  type PromoPublishStatus,
} from "../runtime/made";

const PUBLISH_TTL_MS = 10 * 60 * 1000;
const MAX_TRACKED_PROMOS = 64;

export interface PromoPublishReviewState {
  readonly approvalId: string;
  readonly kind: "public_post";
  readonly record: ApprovalRecord;
  readonly revision: number;
  readonly draftRevision: number;
  readonly channel: PromoChannel;
  readonly audience: PromoAudience;
  readonly text: string;
  readonly imageVersion: string;
  /** Non-null when a draft edit invalidated an earlier review revision and requires a fresh look. */
  readonly invalidatedFromRev: number | null;
  readonly opId: string | null;
  readonly phase: "open" | "declined" | "uncertain" | "published";
  readonly publishedAt: number | null;
}

export interface PromoDraftState {
  readonly shopId: string;
  readonly madeId: string;
  readonly title: string;
  readonly text: string;
  readonly imageVersion: string;
  readonly draftRevision: number;
  readonly channel: PromoChannel;
  readonly audience: PromoAudience;
  readonly acceptedPrivately: boolean;
  readonly acceptedRevision: number | null;
  readonly acceptedAt: number | null;
  /** Strictly 0 until a separate owner-authorized `public_post` settles and executes once. */
  readonly dispatchCount: number;
  /** Never grants standing publish permission. */
  readonly standingGrant: false;
  readonly review: PromoPublishReviewState | null;
  readonly lastNotice: { readonly kind: "ok" | "warn" | "err"; readonly code: string; readonly text?: string } | null;
}

export type PromoActionOutcome =
  | { readonly ok: true; readonly state: PromoDraftState; readonly opId?: string; readonly dispatchTriggered: boolean }
  | {
      readonly ok: false;
      readonly reason:
        | "not_permitted"
        | "access_lost"
        | "invalid_channel"
        | "invalid_audience"
        | "empty_text"
        | "no_review"
        | "changed"
        | "already_decided"
        | "expired"
        | "not_uncertain";
      readonly currentRevision?: number;
      readonly state: PromoDraftState;
    };

export const PROMO_IMAGE_VERSIONS = ["promo-img-v1", "promo-img-v2", "promo-img-none"] as const;

export function isPromoCopyItem(item: Pick<MadeItem, "kind" | "body">): boolean {
  return item.kind === "post" && item.body !== null && item.body.format !== "rows";
}

export function defaultChannelForItem(item: Pick<MadeItem, "title" | "body">): PromoChannel {
  const raw = `${item.title} ${item.body && item.body.format !== "rows" ? item.body.text : ""}`.toLowerCase();
  if (raw.includes("instagram") || raw.includes("teaser")) return "instagram_feed";
  if (raw.includes("line")) return "line_oa_broadcast";
  return "facebook_page";
}

export function defaultAudienceForChannel(channel: PromoChannel): PromoAudience {
  if (channel === "line_oa_broadcast") return "line_friends";
  return "public_followers";
}

export function createInitialPromoState(shopId: string, item: MadeItem): PromoDraftState {
  const text = item.body && item.body.format !== "rows" ? item.body.text : "";
  const channel = defaultChannelForItem(item);
  return {
    shopId,
    madeId: item.id,
    title: item.title,
    text,
    imageVersion: "promo-img-v1",
    draftRevision: 1,
    channel,
    audience: defaultAudienceForChannel(channel),
    acceptedPrivately: false,
    acceptedRevision: null,
    acceptedAt: null,
    dispatchCount: 0,
    standingGrant: false,
    review: null,
    lastNotice: null,
  };
}

/** Confirmation identity key for `TwoStepConfirm`: changing revision, draftRevision, channel, audience, imageVersion,
 *  or exact text synchronously disarms any active hold or Step-1 arming. */
export function promoConfirmKey(review: PromoPublishReviewState, draft: Pick<PromoDraftState, "draftRevision" | "text" | "imageVersion">): string {
  return [
    review.approvalId,
    String(review.revision),
    String(review.draftRevision),
    String(draft.draftRevision),
    review.channel,
    review.audience,
    review.imageVersion,
    draft.imageVersion,
    review.text,
    draft.text,
  ].join("|");
}

export interface PromoShopsSnapshot {
  readonly loaded?: boolean;
  readonly current: string | null;
  readonly list?: readonly { readonly id: string; readonly role: string }[];
  readonly left?: readonly { readonly id: string }[];
}

/** Fail-closed workspace role and authorization check for promotional drafts and `public_post` actions.
 *  When workspaces are loaded and a workspace is selected, a removed helper or unlinked owner (present in `left`
 *  or absent from active `list`) fails closed with `{ role: "helper", authorized: false }`, never elevating to owner. */
export function promoAuthorityOf(
  shops: PromoShopsSnapshot | null | undefined,
  expectedShopId: string,
  offline: boolean,
): { readonly liveShopId: string; readonly role: Role; readonly authorized: boolean } {
  const liveShopId = shops?.current ?? "local";
  const list = shops?.list ?? [];
  const left = shops?.left ?? [];
  if (shops?.current && left.some((l) => l.id === shops.current)) {
    return { liveShopId, role: "helper", authorized: false };
  }
  const hasShopDirectory = Boolean(shops && (shops.loaded || list.length > 0 || left.length > 0));
  if (hasShopDirectory && shops?.current) {
    const active = list.find((s) => s.id === shops.current);
    if (!active) {
      return { liveShopId, role: "helper", authorized: false };
    }
    const role: Role = active.role === "owner" ? "owner" : "helper";
    return { liveShopId, role, authorized: !offline && liveShopId === expectedShopId };
  }
  if (shops?.loaded && !shops.current && left.length > 0) {
    return { liveShopId, role: "helper", authorized: false };
  }
  return { liveShopId, role: "owner", authorized: !offline && liveShopId === expectedShopId };
}

/** Accepts or saves the private promotional draft locally in Made. Guarantees zero public dispatch, zero auto-created
 *  publish approval, and zero standing grant. */
export function acceptPrivateDraft(
  state: PromoDraftState,
  opts: { readonly authorized: boolean; readonly role?: Role; readonly now?: number },
): PromoActionOutcome {
  if (!opts.authorized) {
    return { ok: false, reason: "access_lost", state: { ...state, lastNotice: { kind: "err", code: "access_lost" } } };
  }
  if (opts.role && opts.role !== "owner") {
    return { ok: false, reason: "not_permitted", state: { ...state, lastNotice: { kind: "err", code: "not_permitted" } } };
  }
  if (state.text.trim().length === 0) {
    return { ok: false, reason: "empty_text", state: { ...state, lastNotice: { kind: "err", code: "empty_text" } } };
  }
  const now = opts.now ?? Date.now();
  return {
    ok: true,
    dispatchTriggered: false,
    state: {
      ...state,
      acceptedPrivately: true,
      acceptedRevision: state.draftRevision,
      acceptedAt: now,
      standingGrant: false,
      lastNotice: { kind: "ok", code: "accepted_privately" },
    },
  };
}

/** Revises the private promotional copy or image version. Never dispatches publicly; if a `public_post` review is
 *  currently open, runs `reviseTransition` so its approval revision bumps and stale confirmations fail closed. */
export function revisePrivateDraft(
  state: PromoDraftState,
  opts: {
    readonly authorized: boolean;
    readonly role?: Role;
    readonly text: string;
    readonly imageVersion?: string;
    readonly now?: number;
  },
): PromoActionOutcome {
  if (!opts.authorized) {
    return { ok: false, reason: "access_lost", state: { ...state, lastNotice: { kind: "err", code: "access_lost" } } };
  }
  if (opts.role && opts.role !== "owner") {
    return { ok: false, reason: "not_permitted", state: { ...state, lastNotice: { kind: "err", code: "not_permitted" } } };
  }
  const trimmed = opts.text.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "empty_text", state: { ...state, lastNotice: { kind: "err", code: "empty_text" } } };
  }
  const nextImage = opts.imageVersion ?? state.imageVersion;
  if (trimmed === state.text && nextImage === state.imageVersion) {
    return { ok: true, dispatchTriggered: false, state };
  }
  const nextDraftRevision = state.draftRevision + 1;
  let nextReview = state.review;
  let noticeCode = "draft_revised";
  if (state.review && state.review.phase === "open") {
    const prevRev = state.review.revision;
    const { result, next } = reviseTransition(state.review.record, {
      options: state.review.record.request.options,
      detail: {
        ...(state.review.record.request.detail as Record<string, unknown>),
        text: trimmed,
        imageVersion: nextImage,
        draftRevision: nextDraftRevision,
      },
      expiresAt: state.review.record.request.expiresAt,
    });
    if (result.ok && next) {
      nextReview = {
        ...state.review,
        record: next,
        revision: result.request.revision,
        draftRevision: nextDraftRevision,
        text: trimmed,
        imageVersion: nextImage,
        invalidatedFromRev: prevRev,
      };
      noticeCode = "review_invalidated";
    }
  }
  return {
    ok: true,
    dispatchTriggered: false,
    state: {
      ...state,
      text: trimmed,
      imageVersion: nextImage,
      draftRevision: nextDraftRevision,
      acceptedPrivately: false,
      review: nextReview,
      standingGrant: false,
      lastNotice: { kind: nextReview?.invalidatedFromRev ? "warn" : "ok", code: noticeCode },
    },
  };
}

let localReviewSeq = 0;

/** Opens a separate named `public_post` publish review bound to the exact current draft. Enforces
 *  `mayDecide(role, "public_post")` (owner-only; helpers refused) and allow-listed existing channels only. */
export function openPublishReview(
  state: PromoDraftState,
  opts: {
    readonly role: Role;
    readonly authorized: boolean;
    readonly channel?: PromoChannel;
    readonly audience?: PromoAudience;
    readonly approvalId?: string;
    readonly now?: number;
  },
): PromoActionOutcome {
  if (!opts.authorized) {
    return { ok: false, reason: "access_lost", state: { ...state, lastNotice: { kind: "err", code: "access_lost" } } };
  }
  if (!mayDecide(opts.role, "public_post")) {
    return { ok: false, reason: "not_permitted", state: { ...state, lastNotice: { kind: "err", code: "not_permitted" } } };
  }
  const channel = opts.channel ?? state.channel;
  const audience = opts.audience ?? state.audience;
  if (!(PROMO_CHANNELS as readonly string[]).includes(channel)) {
    return { ok: false, reason: "invalid_channel", state: { ...state, lastNotice: { kind: "err", code: "invalid_channel" } } };
  }
  if (!(PROMO_AUDIENCES as readonly string[]).includes(audience)) {
    return { ok: false, reason: "invalid_audience", state: { ...state, lastNotice: { kind: "err", code: "invalid_audience" } } };
  }
  if (state.text.trim().length === 0) {
    return { ok: false, reason: "empty_text", state: { ...state, lastNotice: { kind: "err", code: "empty_text" } } };
  }
  const now = opts.now ?? Date.now();
  const approvalId = opts.approvalId ?? `promo-pub-${++localReviewSeq}`;
  const detail = {
    action: "made.publish" as const,
    madeId: state.madeId,
    channel,
    audience,
    text: state.text,
    imageVersion: state.imageVersion,
    draftRevision: state.draftRevision,
  };
  const { result, next } = openTransition(undefined, {
    id: approvalId,
    kind: "public_post",
    detail,
    expiresAt: now + PUBLISH_TTL_MS,
    options: [
      { id: "publish", label: "Publish", effect: "approve" },
      { id: "cancel", label: "Cancel", effect: "decline" },
    ],
  }, now);
  if (!result.ok || !next) {
    return { ok: false, reason: "no_review", state };
  }
  return {
    ok: true,
    dispatchTriggered: false,
    state: {
      ...state,
      channel,
      audience,
      standingGrant: false,
      review: {
        approvalId,
        kind: "public_post",
        record: next,
        revision: result.request.revision,
        draftRevision: state.draftRevision,
        channel,
        audience,
        text: state.text,
        imageVersion: state.imageVersion,
        invalidatedFromRev: null,
        opId: null,
        phase: "open",
        publishedAt: null,
      },
      lastNotice: null,
    },
  };
}

/** Settles an open `public_post` publish review once through approval-core's `decideTransition`.
 *  Refuses helpers (`not_permitted`), lost access (`access_lost`), stale revisions (`changed`), or draft drift (`changed`). */
export function decidePublishReview(
  state: PromoDraftState,
  opts: {
    readonly role: Role;
    readonly authorized: boolean;
    readonly approve: boolean;
    readonly seenRevision: number;
    readonly seenDraftRevision: number;
    readonly seenText: string;
    readonly seenImageVersion: string;
    readonly decidedBy: string;
    readonly opId?: string;
    readonly now?: number;
  },
): PromoActionOutcome {
  if (!opts.authorized) {
    return { ok: false, reason: "access_lost", state: { ...state, lastNotice: { kind: "err", code: "access_lost" } } };
  }
  if (!mayDecide(opts.role, "public_post")) {
    return { ok: false, reason: "not_permitted", state: { ...state, lastNotice: { kind: "err", code: "not_permitted" } } };
  }
  const review = state.review;
  if (!review) {
    return { ok: false, reason: "no_review", state };
  }
  // Fail closed on any content or draft revision drift before settling approval-core.
  if (
    opts.seenDraftRevision !== state.draftRevision ||
    opts.seenText !== state.text ||
    opts.seenImageVersion !== state.imageVersion ||
    review.draftRevision !== state.draftRevision ||
    review.text !== state.text ||
    review.imageVersion !== state.imageVersion
  ) {
    return {
      ok: false,
      reason: "changed",
      currentRevision: review.revision,
      state: { ...state, lastNotice: { kind: "warn", code: "changed" } },
    };
  }
  const now = opts.now ?? Date.now();
  const { result, next } = decideTransition(
    review.record,
    {
      requestId: review.approvalId,
      optionId: opts.approve ? "publish" : "cancel",
      seenRevision: opts.seenRevision,
      decidedBy: opts.decidedBy,
      role: opts.role,
    },
    { running: {}, now },
  );
  if (!result.ok || !next) {
    const refused = result.ok ? "already_decided" : result.refused;
    const reason: "not_permitted" | "changed" | "already_decided" | "expired" =
      refused === "not_permitted"
        ? "not_permitted"
        : refused === "changed"
          ? "changed"
          : refused === "expired"
            ? "expired"
            : "already_decided";
    return {
      ok: false,
      reason,
      ...(!result.ok && result.refused === "changed" ? { currentRevision: result.currentRevision } : {}),
      state: { ...state, lastNotice: { kind: reason === "changed" ? "warn" : "err", code: reason } },
    };
  }
  if (!opts.approve) {
    // Cancelling or declining triggers zero dispatches and keeps the private draft completely intact.
    return {
      ok: true,
      dispatchTriggered: false,
      state: {
        ...state,
        standingGrant: false,
        review: {
          ...review,
          record: next,
          phase: "declined",
          opId: null,
          publishedAt: null,
          invalidatedFromRev: null,
        },
        lastNotice: { kind: "ok", code: "publish_declined" },
      },
    };
  }
  const opId = opts.opId ?? `pubop-${review.approvalId}-r${review.revision}`;
  return {
    ok: true,
    opId,
    dispatchTriggered: true,
    state: {
      ...state,
      dispatchCount: state.dispatchCount + 1,
      standingGrant: false,
      review: {
        ...review,
        record: next,
        phase: "published",
        opId,
        publishedAt: now,
        invalidatedFromRev: null,
      },
      lastNotice: { kind: "ok", code: "published_simulated" },
    },
  };
}

/** Records an uncertain publish outcome linked to the exact same `opId` so the owner can reconcile status without
 *  auto-retrying or dispatching a second request. */
export function markPublishUncertain(
  state: PromoDraftState,
  opts: { readonly opId: string },
): PromoActionOutcome {
  if (!state.review) return { ok: false, reason: "no_review", state };
  return {
    ok: true,
    dispatchTriggered: false,
    opId: opts.opId,
    state: {
      ...state,
      standingGrant: false,
      review: {
        ...state.review,
        opId: opts.opId,
        phase: "uncertain",
        publishedAt: null,
      },
      lastNotice: { kind: "warn", code: "publish_uncertain" },
    },
  };
}

/** Reconciles an uncertain publish against a read-only status check for the exact same `opId`. Never re-dispatches. */
export function reconcilePublishOutcome(
  state: PromoDraftState,
  status: PromoPublishStatus,
): PromoActionOutcome {
  const review = state.review;
  if (!review || review.opId !== status.opId) {
    return { ok: false, reason: "not_uncertain", state };
  }
  if (status.status === "published_simulated") {
    return {
      ok: true,
      dispatchTriggered: false,
      opId: status.opId,
      state: {
        ...state,
        dispatchCount: Math.max(state.dispatchCount, 1),
        standingGrant: false,
        review: {
          ...review,
          phase: "published",
          publishedAt: status.publishedAt ?? Date.now(),
        },
        lastNotice: { kind: "ok", code: "reconciled_published" },
      },
    };
  }
  if (status.status === "declined" || status.status === "expired" || status.status === "not_found") {
    return {
      ok: true,
      dispatchTriggered: false,
      opId: status.opId,
      state: {
        ...state,
        standingGrant: false,
        review: {
          ...review,
          phase: "declined",
          publishedAt: null,
        },
        lastNotice: { kind: "warn", code: "reconciled_not_published" },
      },
    };
  }
  return {
    ok: true,
    dispatchTriggered: false,
    opId: status.opId,
    state: {
      ...state,
      lastNotice: { kind: "warn", code: "reconciled_still_pending" },
    },
  };
}

// Workspace-scoped lightweight in-memory cache cleared on deliberate sign-out (`onDraftGen`).
const promoCache = new Map<string, PromoDraftState>();

onDraftGen(() => {
  promoCache.clear();
});

const cacheKey = (shopId: string, madeId: string): string => `${shopId}::${madeId}`;

export function readPromoState(shopId: string, madeId: string): PromoDraftState | null {
  return promoCache.get(cacheKey(shopId, madeId)) ?? null;
}

export function rememberPromoState(state: PromoDraftState): void {
  const key = cacheKey(state.shopId, state.madeId);
  if (promoCache.has(key)) promoCache.delete(key);
  promoCache.set(key, state);
  while (promoCache.size > MAX_TRACKED_PROMOS) {
    const oldest = promoCache.keys().next().value;
    if (oldest !== undefined) promoCache.delete(oldest);
    else break;
  }
}

export function clearPromoCacheForTests(): void {
  promoCache.clear();
  localReviewSeq = 0;
}
