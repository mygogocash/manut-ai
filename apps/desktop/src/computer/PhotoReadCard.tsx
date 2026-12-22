// Accessible single-use photo-read approval card (item #1161, UX I01).
// Displays member, purpose, exact folder label, operation (`photo_read`), duration and expiry BEFORE any allow control.
// - Defer / reopen / decline reads 0 files and creates 0 previews; later ask requires a fresh decision.
// - When single-use one-read enforcement is unavailable on this platform, explains the limitation and keeps Allow disabled.
// - Uses @manut/ui-kit TwoStepConfirm when supported and permitted, disarming synchronously on scope or revision changes.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Banner, Button, Tag, TwoStepConfirm } from "@manut/ui-kit";
import { dayTime } from "../app/time";
import { useNow } from "../elsewhere/useNow";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import {
  getPhotoReadAdapter,
  photoRefusalMessage,
  PhotoReadGrantSession,
  type PhotoDecisionResult,
  type PhotoReadActor,
  type PhotoReadAdapter,
  type PhotoReadAsk,
  type PhotoReadCapability,
} from "./photoReadGrant";

export interface PhotoReadCardProps {
  readonly ask: PhotoReadAsk;
  readonly actor: PhotoReadActor;
  /** Optional synchronous live-actor resolver checked immediately before allowOnce/decline so mid-flight workspace/role changes fail closed. */
  readonly resolveLiveActor?: () => PhotoReadActor;
  readonly adapter?: PhotoReadAdapter;
  readonly now?: () => number;
  /** Optional hook invoked after a terminal decision (`read_once` or `declined`) so chat cards can settle their backing ask. */
  readonly onSettled?: (result: PhotoDecisionResult) => void | Promise<void>;
}

export function PhotoReadCard({ ask, actor, resolveLiveActor, adapter, now, onSettled }: PhotoReadCardProps) {
  const effectiveAdapter = adapter ?? getPhotoReadAdapter();
  const titleId = useId();
  const summaryId = useId();
  const session = useMemo(
    () => new PhotoReadGrantSession(ask, effectiveAdapter, now ?? Date.now),
    // Recreate session only when the approval request identity or revision changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ask.requestId, ask.revision, ask.jobId, ask.folderPath, ask.expiresAt, effectiveAdapter],
  );

  const [capability, setCapability] = useState<PhotoReadCapability | null>(null);
  const [deferred, setDeferred] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PhotoDecisionResult | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    setDeferred(false);
    setResult(null);
    setBusy(false);
    void effectiveAdapter.capability().then(
      (cap) => {
        if (mounted.current) setCapability(cap);
      },
      () => {
        if (mounted.current) {
          setCapability({ supported: false, reason: "unsupported_platform", maxDurationMs: ask.durationMs });
        }
      },
    );
    return () => {
      mounted.current = false;
    };
  }, [effectiveAdapter, ask.requestId, ask.revision, ask.durationMs]);

  const nowMs = useNow(result === null, 5_000);
  const currentTime = now ? now() : nowMs;
  const expired = currentTime >= ask.expiresAt;
  const isOwner = actor.role === "owner" && actor.authorized;
  const supported = capability?.supported === true;
  const capabilityReady = capability !== null;
  const minutes = Math.max(1, Math.round(ask.durationMs / 60_000));
  const expiresLabel = dayTime(ask.expiresAt, currentTime);

  const confirmKey = `${ask.shopId ?? ""}:${ask.requestId}@${ask.revision}:${ask.jobId}:${ask.folderPath}:${ask.expiresAt}`;

  const handleDefer = () => {
    if (busy || result !== null) return;
    session.defer();
    setDeferred(true);
  };

  const handleReopen = () => {
    if (busy || result !== null) return;
    session.reopen();
    setDeferred(false);
  };

  const handleDecline = async () => {
    if (busy || result !== null) return;
    setBusy(true);
    try {
      const liveActor = resolveLiveActor ? resolveLiveActor() : actor;
      const outcome = session.decline(liveActor);
      if (!mounted.current) return;
      setResult(outcome);
      if (outcome.ok) await onSettled?.(outcome);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const handleAllowOnce = async () => {
    if (busy || result !== null || !supported || !isOwner || expired) return;
    setBusy(true);
    try {
      const liveActor = resolveLiveActor ? resolveLiveActor() : actor;
      const outcome = await session.allowOnce(liveActor);
      if (!mounted.current) return;
      setResult(outcome);
      if (outcome.ok) await onSettled?.(outcome);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <div
      className="card"
      role="group"
      aria-labelledby={titleId}
      aria-describedby={summaryId}
      data-testid="photo-read-card"
    >
      <div className="rv-head">
        <div className="rv-head-text">
          <div className="card-title" id={titleId}>
            {t("folderPerm.photo.title")}
          </div>
          <p className="card-note" data-testid="photo-read-scope-note">
            {t("folderPerm.photo.scopeNote")}
          </p>
        </div>
        <Tag tone="wait" testId="photo-read-revision">
          {t("card.review.revision", { n: ask.revision })}
        </Tag>
      </div>

      <dl className="rv-meta" id={summaryId} data-testid="photo-read-meta">
        <div className="rv-row">
          <dt>{t("folderPerm.photo.member")}</dt>
          <dd data-testid="photo-read-member">{ask.member}</dd>
        </div>
        <div className="rv-row">
          <dt>{t("folderPerm.photo.purpose")}</dt>
          <dd data-testid="photo-read-purpose">{ask.purpose}</dd>
        </div>
        <div className="rv-row">
          <dt>{t("folderPerm.photo.folder")}</dt>
          <dd data-testid="photo-read-folder">{ask.folderName}</dd>
        </div>
        <div className="rv-row">
          <dt>{t("folderPerm.photo.operation")}</dt>
          <dd data-testid="photo-read-operation">{t("folderPerm.photo.operationValue")}</dd>
        </div>
        <div className="rv-row">
          <dt>{t("folderPerm.photo.duration")}</dt>
          <dd data-testid="photo-read-duration">
            {t("folderPerm.photo.durationOnce", { minutes, expires: expiresLabel })}
          </dd>
        </div>
      </dl>

      {result !== null ? (
        result.ok ? (
          result.kind === "read_once" ? (
            <Banner tone="ok" icon={<Icon name="check" />} testId="photo-read-settled-ok">
              {t("folderPerm.photo.readDone", {
                count: result.outcome.filesInspected,
                folder: result.outcome.folderLabel,
              })}
            </Banner>
          ) : (
            <Banner tone="info" icon={<Icon name="circle-alert" />} testId="photo-read-settled-declined">
              {t("folderPerm.photo.declined")}
            </Banner>
          )
        ) : (
          <Banner tone="bad" icon={<Icon name="circle-alert" />} testId="photo-read-refused">
            {t("folderPerm.photo.refused", { reason: photoRefusalMessage(result.reason) })}
          </Banner>
        )
      ) : expired ? (
        <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="photo-read-expired">
          {t("folderPerm.photo.expired")}
        </Banner>
      ) : deferred ? (
        <div className="card-acts" data-testid="photo-read-deferred-bar">
          <span className="card-note" role="status" data-testid="photo-read-deferred-note">
            {t("folderPerm.photo.deferred")}
          </span>
          <Button kind="secondary" onClick={handleReopen} testId="photo-read-reopen">
            {t("folderPerm.photo.reopen")}
          </Button>
        </div>
      ) : (
        <>
          {!isOwner && (
            <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="photo-read-owner-only">
              {t("folderPerm.photo.ownerOnly")}
            </Banner>
          )}
          {capabilityReady && !supported && (
            <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="photo-read-unsupported">
              {t("folderPerm.photo.unsupported")}
            </Banner>
          )}
          {isOwner && supported && (
            <div className="rv-confirm">
              <TwoStepConfirm
                confirmKey={confirmKey}
                onConfirm={handleAllowOnce}
                disabled={busy || !supported || !isOwner || expired}
                busy={busy}
                busyLabel={t("card.sending")}
                holdLabel={t("card.review.hold")}
                holdingLabel={t("card.review.holding")}
                releaseLabel={t("card.review.release")}
                stepOneLabel={t("folderPerm.photo.allowDisabled")}
                stepTwoLabel={t("folderPerm.photo.confirmAllow")}
                cancelLabel={t("card.review.cancelConfirm")}
                cancelledLabel={t("card.review.cancelled")}
                disarmedLabel={t("card.review.disarmed")}
                armedAnnouncement={t("card.review.armed")}
                describedBy={summaryId}
                testId="photo-read-confirm"
              />
            </div>
          )}
          <div className="card-acts">
            {(!supported || !isOwner) && (
              <button
                type="button"
                className="card-btn soft"
                disabled
                aria-disabled="true"
                data-testid="photo-read-allow-disabled"
              >
                {t("folderPerm.photo.allowDisabled")}
              </button>
            )}
            {isOwner && (
              <Button kind="secondary" disabled={busy} onClick={() => void handleDecline()} testId="photo-read-decline">
                {t("folderPerm.photo.decline")}
              </Button>
            )}
            <Button kind="quiet" disabled={busy} onClick={handleDefer} testId="photo-read-defer">
              {t("folderPerm.photo.defer")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
