// Focused approval review dialog shared by chat cards and Needs you (item #1152, UX B01):
// displays the initiating member, workspace, recipient, channel/source, exact message text, revision, and effect
// before any irreversible confirmation. Pairs cancelable hold-to-confirm with an equivalent two-step button
// (@manut/ui-kit TwoStepConfirm), bumps revision via reviseOnly on edit (synchronously disarming prior confirmations),
// keeps decline/defer/back non-sending, and fails closed on stale, expired, removed, wrong-workspace, or unauthorized states.
import "./cards.css";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { formatMoney } from "@manut/format";
import { Banner, Button, Tag, TwoStepConfirm } from "@manut/ui-kit";
import { dayTime } from "../../app/time";
import {
  getPhotoReadAdapter,
  parsePhotoReadAsk,
  photoRefusalMessage,
  PhotoReadGrantSession,
  type PhotoReadActor,
  type PhotoReadCapability,
} from "../../computer/photoReadGrant";
import { useNow } from "../../elsewhere/useNow";
import { t } from "../../i18n";
import { ASK_WORDS_MAX } from "../../lib/askWords";
import { focusIfLost } from "../../lib/focusLost";
import { composing } from "../../lib/ime";
import { maskCommand, maskSecrets, revealHidden } from "../../lib/secrets";
import { AccessChangedNotice } from "../../pages/AccessChangedNotice";
import {
  cachedHelperPlace,
  canActOnApproval,
  canEditApproval,
  denialMessage,
  deriveStoreAccessSnapshot,
  useCachedHelperPlace,
  type AccessTransition,
  type ActionDenialReason,
  type HelperAccessSnapshot,
} from "../../pages/helperAccess";
import { getStore, shopName, useStore, type ApprovalItem } from "../../state/store";
import { Icon } from "../../ui/icons";
import { canChange } from "./AskChange";
import { ALLOW_LABEL, expiredLabel, reviseOnly, settleApprovalOutcome, type SettleOptions } from "./respond";
import { useStillSending } from "./stillSending";
import { kindText, langOf } from "./teamAsk";
import { u4Text } from "./u4Copy";
import "./cardsU4.css";

const REVIEWABLE_KINDS: ReadonlySet<string> = new Set([
  "reply",
  "message",
  "money",
  "public_post",
  "payment_confirmation",
  "photo_read",
]);

/** True for customer-facing, external, financial, or scoped workspace approvals that offer the focused review dialog (#1152).
 *  Local shell and Kit coding-agent command cards keep their direct inline buttons without adding an extra Review button. */
export function canOpenReviewDialog(item: ApprovalItem): boolean {
  if (item.outdated || !item.choices.includes("once")) return false;
  if (item.words !== undefined || Boolean(item.recipient)) return true;
  if (item.approvalKind && REVIEWABLE_KINDS.has(item.approvalKind)) return true;
  if (item.shop && item.approvalKind !== "command" && !item.tool) return true;
  return false;
}

function effectLabel(item: ApprovalItem): string {
  const isReply = item.approvalKind === "reply" || item.approvalKind === "message" || item.words !== undefined;
  if (isReply) {
    return item.recipient
      ? t("card.review.effectReplyTo", { recipient: revealHidden(maskSecrets(item.recipient)) })
      : t("card.review.effectReply");
  }
  return t("card.review.effectAction");
}

function formatSafeSatang(satang: number | undefined): string | null {
  if (typeof satang !== "number" || !Number.isSafeInteger(satang) || satang < 0) return null;
  return formatMoney(satang, { always: true });
}

function blockedTransition(reason: ActionDenialReason, snap: HelperAccessSnapshot | null): AccessTransition {
  const shop = snap?.shop ?? "";
  const workspace = snap?.shopName ?? "";
  const owner = snap?.owner ?? "";
  if (reason === "removed") {
    return {
      key: `${shop}:removed:review`,
      shop,
      shopName: workspace,
      owner,
      kind: "removed",
      lostSees: [],
      hours: null,
      left: snap?.left ?? null,
      mustDismissReview: true,
    };
  }
  if (reason === "outside_hours") {
    return {
      key: `${shop}:hours_outside:review`,
      shop,
      shopName: workspace,
      owner,
      kind: "hours_outside",
      lostSees: [],
      hours: snap?.hours ?? null,
      left: null,
      mustDismissReview: true,
    };
  }
  return {
    key: `${shop}:role:review`,
    shop,
    shopName: workspace,
    owner,
    kind: "role_reduced",
    lostSees: [],
    hours: null,
    left: null,
    mustDismissReview: true,
  };
}

export interface ReviewDialogProps {
  readonly bot: string;
  readonly item: ApprovalItem;
  /** The access the card goes by, where the page that shows it reads one (Needs you, item 380d): a check that failed is known there only.
   *  Left out, the dialog works it out from the store and the helper's kept place. */
  readonly access?: HelperAccessSnapshot | null;
  /** Read again as an answer goes, also after it waited for another one: why the person may not answer at that moment (Needs you, item 380d). */
  readonly barredNow?: SettleOptions["barred"];
  /** Element to restore keyboard focus to when the dialog closes. */
  readonly returnFocusTo?: HTMLElement | null;
  readonly onClose: () => void;
}

export function ReviewDialog({ bot, item, access, barredNow, returnFocusTo, onClose }: ReviewDialogProps) {
  const store = useStore();
  const titleId = useId();
  const summaryId = useId();
  const factsId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const editBoxRef = useRef<HTMLTextAreaElement>(null);
  const genRef = useRef(0);

  // Capture the workspace this review opened under so switching workspaces mid-review fails closed.
  const [openedShop] = useState<string | null>(() => item.shop?.id ?? store.shops?.current ?? null);
  const canonical =
    store.chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === item.id) ?? null;
  const shown = canonical ?? item;

  const shopId = shown.shop?.id ?? openedShop;
  const cachedPlace = useCachedHelperPlace(shopId);
  const photoAsk = parsePhotoReadAsk(shown);
  const isResolvedPre = Boolean(canonical?.resolved);
  const isExpiredPre = Boolean(canonical?.expired);
  const isEndedPre = canonical === null || isResolvedPre || isExpiredPre;
  // Tick for helper usual-hours boundaries AND while a photo-read review dialog is open so expiry updates live for owners too (#1161).
  const nowMs = useNow(cachedPlace?.hours != null || (photoAsk !== null && !isEndedPre), 5_000);
  const accessSnap =
    access !== undefined
      ? access
      : shown.shop && store.shops
        ? deriveStoreAccessSnapshot(store.shops, shown.shop.id, {
            place: cachedPlace,
            nowMs,
            fallbackShop: { name: shown.shop.name, owner: shown.shop.owner, role: shown.shop.role },
          })
        : null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => shown.words ?? "");
  const [busy, setBusy] = useState<"approve" | "decline" | "revise" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const stillSending = useStillSending(busy === "approve");
  const photoReqId = photoAsk?.requestId;
  const photoRev = photoAsk?.revision;
  const photoDurationMs = photoAsk?.durationMs;
  const [photoCap, setPhotoCap] = useState<PhotoReadCapability | null>(null);

  useEffect(() => {
    if (photoReqId === undefined || photoDurationMs === undefined) {
      setPhotoCap(null);
      return;
    }
    let live = true;
    void getPhotoReadAdapter()
      .capability()
      .then(
        (cap) => {
          if (live) setPhotoCap(cap);
        },
        () => {
          if (live) setPhotoCap({ supported: false, reason: "unsupported_platform", maxDurationMs: photoDurationMs });
        },
      );
    return () => {
      live = false;
    };
  }, [photoReqId, photoRev, photoDurationMs]);

  useEffect(() => {
    const g = genRef;
    return () => {
      g.current += 1;
    };
  }, []);

  // Place initial focus on the heading (never on confirm controls) so an accidental Enter can never approve.
  useLayoutEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (editing) editBoxRef.current?.focus();
  }, [editing]);

  // The button with the focus can go while the dialog is open (the ask ended, the access could not be checked). The heading takes the focus
  // then, so Escape and Tab still work: they are heard inside the dialog only.
  useLayoutEffect(() => {
    focusIfLost(headingRef.current);
  });

  const closeAndRestoreFocus = useCallback(() => {
    if (busy !== null) return;
    genRef.current += 1;
    if (returnFocusTo && returnFocusTo.isConnected) {
      returnFocusTo.focus();
    }
    onClose();
  }, [busy, onClose, returnFocusTo]);

  const botInfo = store.bots.find((b) => b.name === bot);
  const memberName = shown.member || botInfo?.display_name || bot;
  const workspaceLabel = shown.shop ? shopName(store, shown.shop) : (store.shops?.list.find((r) => r.id === openedShop)?.name ?? "");
  const exactText = photoAsk ? photoAsk.purpose : (shown.words ?? shown.command ?? shown.title);
  const displayedText = photoAsk
    ? photoAsk.purpose
    : shown.words !== undefined
      ? revealHidden(maskSecrets(shown.words))
      : shown.command
        ? shown.whole
          ? revealHidden(maskSecrets(shown.command))
          : maskCommand(shown.command)
        : revealHidden(maskSecrets(shown.title));
  const wrongShop = openedShop !== null && store.shops?.current !== undefined && store.shops.current !== openedShop;
  const gone = canonical === null;
  const isResolved = Boolean(canonical?.resolved);
  const isExpired = Boolean(canonical?.expired);
  const isEnded = gone || isResolved || isExpired;

  // Map photo_read to approval-core's owner-only "command" kind so workspace owners are never locked out by unknown approvalKind (#1161).
  const accessTarget = canonical && photoAsk ? { ...canonical, approvalKind: "command" } : canonical;
  const accessDecision = accessTarget ? canActOnApproval(accessSnap, accessTarget) : ({ allowed: false, reason: "not_offered" } as const);
  const accessBlocked = !isEnded && !wrongShop && !accessDecision.allowed;
  const photoUnsupported = photoAsk !== null && photoCap !== null && !photoCap.supported;
  const photoCapPending = photoAsk !== null && photoCap === null;
  const photoExpired = photoAsk !== null && nowMs >= photoAsk.expiresAt;
  const photoRoleBlocked = photoAsk !== null && accessSnap !== null && accessSnap.role !== "owner";
  const canEditNow = !isEnded && !wrongShop && !accessBlocked && photoAsk === null && canonical !== null && canChange(canonical, accessSnap);
  const canApproveNow =
    !isEnded &&
    !wrongShop &&
    !accessBlocked &&
    !photoUnsupported &&
    !photoCapPending &&
    !photoExpired &&
    !photoRoleBlocked &&
    !editing &&
    canonical !== null &&
    canonical.choices.includes("once");
  const canDeclineNow = !isEnded && !wrongShop && !accessBlocked && !photoRoleBlocked && !editing && canonical !== null && canonical.choices.includes("deny");

  // Dismiss inline edit if access is revoked or the request ends while editing. A check that only failed keeps the words, as Change's editor
  // does (AskChange.tsx): they cannot be saved until a check works.
  const accessLost = accessBlocked && accessDecision.reason !== "refresh_failed";
  useEffect(() => {
    if (editing && (isEnded || wrongShop || accessLost)) {
      setEditing(false);
      setDraft("");
    }
  }, [editing, isEnded, wrongShop, accessLost]);

  const seenRevision = shown.revision ?? 1;
  const photoScopeKey = photoAsk ? `:${photoAsk.jobId}:${photoAsk.folderPath}:${photoAsk.expiresAt}` : "";
  const formattedAmount = formatSafeSatang(shown.amountSatang);
  const safeRecipient = shown.recipient ? revealHidden(maskSecrets(shown.recipient)) : "";
  const safeHow = shown.how ? revealHidden(maskSecrets(shown.how)) : "";
  const hasFacts = Boolean(safeRecipient || formattedAmount);
  const describedIds = hasFacts ? `${summaryId} ${factsId}` : summaryId;
  const confirmKey = JSON.stringify([
    openedShop ?? "",
    shown.request_id,
    seenRevision,
    shown.recipient ?? "",
    shown.amountSatang ?? "",
    shown.how ?? "",
    exactText,
    photoScopeKey,
    editing ? "edit" : "review",
  ]);

  // Re-evaluate live workspace and helper usual-hours access synchronously at action time (`Date.now()`)
  // so crossing a boundary between 5-second UI ticks can never dispatch a stale edit or approval.
  const liveAccessOf = (liveItem: ApprovalItem): HelperAccessSnapshot | null => {
    const liveShops = getStore().getState().shops;
    const liveShopId = liveItem.shop?.id ?? openedShop;
    if (!liveShopId || !liveShops) return null;
    return deriveStoreAccessSnapshot(liveShops, liveShopId, {
      place: cachedHelperPlace(liveShopId),
      nowMs: Date.now(),
      ...(liveItem.shop
        ? { fallbackShop: { name: liveItem.shop.name, owner: liveItem.shop.owner, role: liveItem.shop.role } }
        : {}),
    });
  };

  const handleSaveEdit = async () => {
    if (!canonical || busy !== null || !canEditNow) return;
    const latestState = getStore().getState();
    const liveItem = latestState.chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === canonical.id) ?? null;
    if (!liveItem || liveItem.resolved || liveItem.expired) return;
    if (openedShop !== null && latestState.shops?.current !== undefined && latestState.shops.current !== openedShop) return;
    const latestAccess = liveAccessOf(liveItem);
    const latestDecision = canEditApproval(latestAccess, liveItem);
    if (!latestDecision.allowed) {
      setEditing(false);
      setDraft("");
      setErr(denialMessage(latestDecision.reason, latestAccess));
      return;
    }
    const mine = ++genRef.current;
    setBusy("revise");
    setErr(null);
    try {
      const outcome = await reviseOnly(
        getStore(),
        bot,
        { id: liveItem.id, request_id: liveItem.request_id, ask_gen: liveItem.ask_gen, revision: liveItem.revision ?? 1, shop: liveItem.shop },
        draft,
        { from: "card", ...(openedShop !== null ? { shop: openedShop } : {}), barred: barredNow },
      );
      if (genRef.current !== mine) return;
      if (outcome.kind === "revised") {
        setEditing(false);
        setDraft(outcome.words);
        headingRef.current?.focus();
      } else {
        setErr(outcome.words);
      }
    } finally {
      if (genRef.current === mine) setBusy(null);
    }
  };

  const handleSettle = async (choice: "once" | "deny") => {
    if (!canonical || busy !== null || isEnded || wrongShop) return;
    if (choice === "once" && !canApproveNow) return;
    if (choice === "deny" && !canDeclineNow) return;
    const latestState = getStore().getState();
    const liveItem = latestState.chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === canonical.id) ?? null;
    if (!liveItem || liveItem.resolved || liveItem.expired) return;
    if (openedShop !== null && latestState.shops?.current !== undefined && latestState.shops.current !== openedShop) return;
    const latestAccess = liveAccessOf(liveItem);
    const livePhotoAsk = parsePhotoReadAsk(liveItem);
    const latestAccessTarget = livePhotoAsk ? { ...liveItem, approvalKind: "command" } : liveItem;
    const latestDecision = canActOnApproval(latestAccess, latestAccessTarget);
    if (!latestDecision.allowed) {
      setErr(denialMessage(latestDecision.reason, latestAccess));
      return;
    }
    const mine = ++genRef.current;
    const expectedRev = canonical.revision;
    const expectedWords = canonical.words;
    const expectedRecipient = canonical.recipient;
    const expectedAmount = canonical.amountSatang;
    const expectedHow = canonical.how;
    const expectedCommand = canonical.command;
    // Fail closed BEFORE touching the photo FS boundary if revision, words, recipient, amount, how, command, or photo scope drifted since review opened (#1161).
    if (
      liveItem.revision !== expectedRev ||
      liveItem.words !== expectedWords ||
      liveItem.recipient !== expectedRecipient ||
      liveItem.amountSatang !== expectedAmount ||
      liveItem.how !== expectedHow ||
      liveItem.command !== expectedCommand ||
      (photoAsk !== null &&
        (!livePhotoAsk ||
          livePhotoAsk.jobId !== photoAsk.jobId ||
          livePhotoAsk.folderPath !== photoAsk.folderPath ||
          livePhotoAsk.expiresAt !== photoAsk.expiresAt ||
          livePhotoAsk.revision !== photoAsk.revision))
    ) {
      setErr(t("rt.ask.changed"));
      return;
    }
    setBusy(choice === "once" ? "approve" : "decline");
    setErr(null);
    try {
      // Scoped photo_read asks must settle through approval-core + the single-use Rust/controlled FS boundary first (#1161).
      if (livePhotoAsk) {
        const photoRole = latestAccess ? (latestAccess.role === "owner" ? "owner" : "helper") : "owner";
        const photoAuthorized = latestAccess ? latestAccess.role === "owner" && !latestAccess.left && !latestAccess.refreshFailed : true;
        const photoActor: PhotoReadActor = { id: photoRole, role: photoRole, authorized: photoAuthorized };
        const photoSession = new PhotoReadGrantSession(livePhotoAsk, getPhotoReadAdapter());
        const photoOutcome = choice === "once" ? await photoSession.allowOnce(photoActor) : photoSession.decline(photoActor);
        if (genRef.current !== mine) return;
        if (!photoOutcome.ok) {
          setErr(photoRefusalMessage(photoOutcome.reason));
          return;
        }
      }
      const settled = await settleApprovalOutcome(getStore(), bot, liveItem, choice, undefined, {
        from: "card",
        ...(openedShop !== null ? { shop: openedShop } : {}),
        barred: barredNow,
        seen: (live) => {
          if (live.revision !== expectedRev) return "changed";
          if (live.words !== expectedWords) return "changed";
          if (live.recipient !== expectedRecipient) return "changed";
          if (live.amountSatang !== expectedAmount) return "changed";
          if (live.how !== expectedHow) return "changed";
          if (live.command !== expectedCommand) return "changed";
          return null;
        },
      });
      if (genRef.current !== mine) return;
      if (settled.kind !== "accepted") {
        setErr(settled.words);
      } else {
        headingRef.current?.focus();
      }
    } finally {
      if (genRef.current === mine) setBusy(null);
    }
  };

  const onDialogKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (composing(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (editing) {
        if (busy === null) setEditing(false);
        return;
      }
      closeAndRestoreFocus();
      return;
    }
    if (e.key === "Tab" && dialogRef.current) {
      const focusables = [...dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), textarea:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )];
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === headingRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const settledSummary = canonical?.resolved
    ? canonical.decidedVia === "phone"
      ? t("card.answeredOnPhone")
      : canonical.decidedVia === "link"
        ? t("card.answeredFromLink")
        : t(ALLOW_LABEL[canonical.resolved])
    : canonical?.expired
      ? expiredLabel(canonical)
      : t("card.review.gone");

  const overlay = (
    <div
      className="rv-backdrop"
      data-testid="review-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeAndRestoreFocus();
      }}
    >
      <div
        ref={dialogRef}
        className="rv-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedIds}
        data-testid="review-dialog"
        onKeyDown={onDialogKeyDown}
      >
        <div className="rv-head">
          <div className="rv-head-text">
            <h2 ref={headingRef} id={titleId} tabIndex={-1} className="rv-title">
              {t("card.review.title")}
            </h2>
            <p className="rv-cue" data-testid="review-check-recipient">
              {t("card.review.checkRecipient")}
            </p>
          </div>
          {shown.revision !== undefined && (
            <Tag tone="wait" testId="review-revision">
              {t("card.review.revision", { n: shown.revision })}
            </Tag>
          )}
        </div>

        <dl className="rv-meta" id={summaryId}>
          <div className="rv-row">
            <dt>{t("card.review.member")}</dt>
            <dd data-testid="review-member">{memberName}</dd>
          </div>
          {workspaceLabel && (
            <div className="rv-row">
              <dt>{t("card.review.workspace")}</dt>
              <dd data-testid="review-workspace">{workspaceLabel}</dd>
            </div>
          )}
          <div className="rv-row">
            <dt>{t("card.review.source")}</dt>
            <dd data-testid="review-source">{kindText(shown) ?? t("card.review.sourceAction")}</dd>
          </div>
          {safeHow && (
            <div className="rv-row">
              <dt>{t("card.details")}</dt>
              <dd data-testid="review-how">{safeHow}</dd>
            </div>
          )}
          <div className="rv-row">
            <dt>{t("card.review.effect")}</dt>
            <dd data-testid="review-effect">{photoAsk ? t("folderPerm.photo.scopeNote") : effectLabel(shown)}</dd>
          </div>
          {photoAsk && (
            <>
              <div className="rv-row">
                <dt>{t("folderPerm.photo.purpose")}</dt>
                <dd data-testid="review-photo-purpose">{photoAsk.purpose}</dd>
              </div>
              <div className="rv-row">
                <dt>{t("folderPerm.photo.folder")}</dt>
                <dd data-testid="review-photo-folder">{photoAsk.folderName}</dd>
              </div>
              <div className="rv-row">
                <dt>{t("folderPerm.photo.operation")}</dt>
                <dd data-testid="review-photo-operation">{t("folderPerm.photo.operationValue")}</dd>
              </div>
              <div className="rv-row">
                <dt>{t("folderPerm.photo.duration")}</dt>
                <dd data-testid="review-photo-duration">
                  {t("folderPerm.photo.durationOnce", {
                    minutes: Math.max(1, Math.round(photoAsk.durationMs / 60_000)),
                    expires: dayTime(photoAsk.expiresAt, nowMs),
                  })}
                </dd>
              </div>
            </>
          )}
        </dl>

        {editing ? (
          <form
            className="rv-edit-form"
            data-testid="review-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveEdit();
            }}
          >
            <label htmlFor="review-edit-textarea" className="rv-label">
              {t("card.change.label")}
            </label>
            <textarea
              id="review-edit-textarea"
              ref={editBoxRef}
              className="card-in card-pass-in"
              rows={4}
              maxLength={ASK_WORDS_MAX}
              value={draft}
              disabled={busy !== null}
              readOnly={!canEditNow}
              onChange={(e) => setDraft(e.target.value)}
              data-testid="review-edit-words"
            />
            <div className="rv-edit-acts">
              <Button kind="primary" type="submit" disabled={busy !== null || !canEditNow || !draft.trim()} busy={busy === "revise"} testId="review-edit-save">
                {t("card.review.saveEdit")}
              </Button>
              <Button kind="secondary" disabled={busy !== null} onClick={() => setEditing(false)} testId="review-edit-cancel">
                {t("card.review.cancelEdit")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="rv-body">
            <div className="rv-label">{t("card.review.message")}</div>
            <p className="rv-words" lang={langOf(exactText)} data-testid="review-words">
              {displayedText}
            </p>
          </div>
        )}

        {hasFacts && (
          <dl className="rv-meta" id={factsId} data-testid="review-facts">
            {safeRecipient && (
              <div className="rv-row">
                <dt>{t("card.review.recipient")}</dt>
                <dd data-testid="review-recipient">{safeRecipient}</dd>
              </div>
            )}
            {formattedAmount && (
              <div className="rv-row">
                <dt>{u4Text("u4.fact.amount")}</dt>
                <dd className="card-num" data-testid="review-amount">
                  {formattedAmount}
                </dd>
              </div>
            )}
          </dl>
        )}

        {isEnded && (
          <Banner tone={canonical?.resolved === "once" || canonical?.resolved === "session" ? "ok" : "info"} icon={<Icon name="circle-alert" />} testId="review-ended">
            {settledSummary}
          </Banner>
        )}

        {!isEnded && wrongShop && (
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="review-blocked">
            {t("card.review.wrongWorkspace", { workspace: workspaceLabel || t("card.review.workspace") })}
          </Banner>
        )}

        {accessBlocked && (
          <div data-testid="review-blocked">
            {accessDecision.reason === "refresh_failed" ? (
              <AccessChangedNotice transition={null} refreshFailed />
            ) : (
              <AccessChangedNotice transition={blockedTransition(accessDecision.reason, accessSnap)} />
            )}
            <p className="rv-note">{denialMessage(accessDecision.reason, accessSnap)}</p>
          </div>
        )}

        {photoRoleBlocked && !accessBlocked && !isEnded && (
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="review-photo-owner-only">
            {t("folderPerm.photo.ownerOnly")}
          </Banner>
        )}

        {photoUnsupported && (
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="review-photo-unsupported">
            {t("folderPerm.photo.unsupported")}
          </Banner>
        )}

        {photoAsk !== null && photoExpired && !isEnded && (
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="review-photo-expired">
            {t("folderPerm.photo.expired")}
          </Banner>
        )}

        {err && (
          <Banner tone="bad" icon={<Icon name="circle-alert" />} testId="review-error">
            {t("card.notSent", { error: err })}
          </Banner>
        )}

        {stillSending && (
          <p className="rv-note" role="status" data-testid="review-still-sending">
            {t("card.stillSending")}
          </p>
        )}

        {canApproveNow && (
          <div className="rv-confirm">
            <TwoStepConfirm
              confirmKey={confirmKey}
              onConfirm={() => handleSettle("once")}
              disabled={busy !== null}
              busy={busy === "approve"}
              busyLabel={t("card.sending")}
              holdLabel={t("card.review.hold")}
              holdingLabel={t("card.review.holding")}
              releaseLabel={t("card.review.release")}
              stepOneLabel={t("card.review.twoStep")}
              stepTwoLabel={t("card.review.confirmSend")}
              cancelLabel={t("card.review.cancelConfirm")}
              cancelledLabel={t("card.review.cancelled")}
              disarmedLabel={t("card.review.disarmed")}
              armedAnnouncement={t("card.review.armed")}
              describedBy={describedIds}
              testId="review-confirm"
            />
          </div>
        )}

        <div className="rv-foot">
          {canEditNow && !editing && (
            <Button
              kind="secondary"
              disabled={busy !== null}
              onClick={() => {
                setDraft(canonical?.words ?? "");
                setErr(null);
                setEditing(true);
              }}
              testId="review-edit"
            >
              {t("card.review.edit")}
            </Button>
          )}
          {canDeclineNow && (
            <Button kind="secondary" disabled={busy !== null} busy={busy === "decline"} onClick={() => void handleSettle("deny")} testId="review-decline">
              {t("card.review.decline")}
            </Button>
          )}
          <Button kind="quiet" disabled={busy !== null} onClick={closeAndRestoreFocus} testId="review-back">
            {isEnded ? t("card.review.close") : t("card.review.back")}
          </Button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" && document.body ? createPortal(overlay, document.body) : overlay;
}
