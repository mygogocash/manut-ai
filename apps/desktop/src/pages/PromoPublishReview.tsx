// Private promotional copy acceptance and separate owner-only `public_post` review panel (UX B03, #1154).
//
// Embedded inside an opened Made post canvas (`MadeList.tsx`). Never uses h1-h6 elements so the canvas keeps a single
// heading (guardrail in e2e/made-menu.spec.ts). Accepting/saving keeps copy private with zero public dispatch; opening
// publication creates a separate named `public_post` review confirmed through `#1152` `TwoStepConfirm`.
import { mayDecide, type Role } from "@manut/approval-core";
import { maskSecrets } from "@manut/mask-secrets";
import { Button, Tag, TwoStepConfirm } from "@manut/ui-kit";
import { useId, useState } from "react";
import { t, type Key } from "../i18n";
import { PROMO_AUDIENCES, PROMO_CHANNELS, type PromoAudience, type PromoChannel } from "../runtime/made";
import {
  PROMO_IMAGE_VERSIONS,
  promoConfirmKey,
  type PromoDraftState,
} from "./promoPublish";

export interface PromoPublishReviewProps {
  readonly state: PromoDraftState;
  readonly role: Role;
  readonly authorized: boolean;
  readonly busy?: boolean;
  readonly onAcceptPrivate: () => void;
  readonly onReviseDraft: (text: string, imageVersion: string) => void;
  readonly onOpenPublish: (channel: PromoChannel, audience: PromoAudience) => void;
  readonly onConfirmPublish: (seen: {
    readonly seenRevision: number;
    readonly seenDraftRevision: number;
    readonly seenText: string;
    readonly seenImageVersion: string;
  }) => void | Promise<void>;
  readonly onDeclinePublish: (seen: {
    readonly seenRevision: number;
    readonly seenDraftRevision: number;
    readonly seenText: string;
    readonly seenImageVersion: string;
  }) => void;
  readonly onReconcileUncertain?: (opId: string) => void;
}

const channelText = (c: PromoChannel): string => t(`made.promo.channel.${c}` as Key);
const audienceText = (a: PromoAudience): string => t(`made.promo.audience.${a}` as Key);
const imageText = (v: string): string =>
  (PROMO_IMAGE_VERSIONS as readonly string[]).includes(v) ? t(`made.promo.image.${v}` as Key) : v;

function statusTag(state: PromoDraftState): { tone: "ok" | "wait" | "bad" | "idle"; label: string } {
  if (state.review?.phase === "published") return { tone: "ok", label: t("made.promo.tagPublished") };
  if (state.review?.phase === "uncertain") return { tone: "wait", label: t("made.promo.tagUncertain") };
  if (state.acceptedPrivately) return { tone: "ok", label: t("made.promo.tagAccepted") };
  return { tone: "idle", label: t("made.promo.tagPrivate") };
}

function noticeText(state: PromoDraftState): string | null {
  const n = state.lastNotice;
  if (!n) return null;
  if (n.text) return n.text;
  switch (n.code) {
    case "accepted_privately":
      return t("made.promo.acceptedNotice", { v: state.acceptedRevision ?? state.draftRevision });
    case "publish_declined":
      return t("made.promo.declinedNotice");
    case "published_simulated":
      return t("made.promo.publishedNotice", {
        channel: channelText(state.review?.channel ?? state.channel),
        opId: state.review?.opId ?? "",
      });
    case "publish_uncertain":
      return t("made.promo.uncertainNotice", { opId: state.review?.opId ?? "" });
    case "reconciled_published":
      return t("made.promo.reconciledPublished", { opId: state.review?.opId ?? "" });
    case "reconciled_not_published":
      return t("made.promo.reconciledNotPublished", { opId: state.review?.opId ?? "" });
    case "reconciled_still_pending":
      return t("made.promo.reconciledPending", { opId: state.review?.opId ?? "" });
    case "review_invalidated":
    case "changed":
      return t("made.promo.invalidated", { prev: state.review?.invalidatedFromRev ?? Math.max(1, (state.review?.revision ?? 2) - 1) });
    case "not_permitted":
      return t("made.promo.ownerOnly");
    case "access_lost":
      return t("made.promo.accessLost");
    case "already_decided":
      return t("made.promo.alreadyPublished");
    default:
      return null;
  }
}

export function PromoPublishReview({
  state,
  role,
  authorized,
  busy = false,
  onAcceptPrivate,
  onReviseDraft,
  onOpenPublish,
  onConfirmPublish,
  onDeclinePublish,
  onReconcileUncertain,
}: PromoPublishReviewProps) {
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(state.text);
  const [draftImage, setDraftImage] = useState(state.imageVersion);
  const [channel, setChannel] = useState<PromoChannel>(state.channel);
  const [audience, setAudience] = useState<PromoAudience>(state.audience);
  const textId = useId();
  const imageId = useId();
  const channelId = useId();
  const audienceId = useId();
  const reviewDescId = useId();

  const canPublishRole = mayDecide(role, "public_post");
  const canManagePrivate = authorized && role === "owner" && !busy;
  const canPublish = authorized && canPublishRole && !busy;
  const tag = statusTag(state);
  const notice = noticeText(state);
  const openReview = state.review?.phase === "open" ? state.review : null;
  const uncertainReview = state.review?.phase === "uncertain" && state.review.opId ? state.review : null;

  const startEdit = () => {
    if (!canManagePrivate) return;
    setDraftText(state.text);
    setDraftImage(state.imageVersion);
    setEditing(true);
  };

  const saveEdit = () => {
    if (!canManagePrivate || !draftText.trim()) return;
    onReviseDraft(draftText.trim(), draftImage);
    setEditing(false);
  };

  return (
    <section className="rev-panel" aria-label={t("made.promo.panel")} data-testid="promo-private-panel" data-dispatch-count={String(state.dispatchCount)}>
      <div className="rev-head">
        <span className="rev-heading">{t("made.promo.heading")}</span>
        <Tag tone={tag.tone} testId="promo-status-tag">
          {tag.label}
        </Tag>
      </div>

      <p className="rev-boundary" data-testid="promo-boundary">
        {t("made.promo.boundary")}
      </p>

      {!authorized && (
        <p className="art-warn" role="status" data-testid="promo-access-lost">
          {t("made.promo.accessLost")}
        </p>
      )}

      {authorized && !canPublishRole && (
        <p className="art-warn" role="status" data-testid="promo-owner-only">
          {t("made.promo.ownerOnly")}
        </p>
      )}

      <div className="art-btns">
        <Button
          kind="secondary"
          disabled={!canManagePrivate || (state.acceptedPrivately && state.acceptedRevision === state.draftRevision)}
          onClick={onAcceptPrivate}
          testId="promo-accept-private"
        >
          {state.acceptedPrivately && state.acceptedRevision === state.draftRevision
            ? t("made.promo.acceptedBtn", { v: state.draftRevision })
            : t("made.promo.acceptBtn")}
        </Button>
        {!editing && (
          <Button kind="quiet" disabled={!canManagePrivate} onClick={startEdit} testId="promo-edit-toggle">
            {t("made.promo.editBtn")}
          </Button>
        )}
        {canPublishRole && !openReview && !uncertainReview && (
          <Button
            kind="primary"
            disabled={!canPublish}
            onClick={() => onOpenPublish(channel, audience)}
            testId="promo-open-publish"
          >
            {t("made.promo.openPublishBtn")}
          </Button>
        )}
      </div>

      {canPublishRole && !openReview && !uncertainReview && (
        <div className="art-btns" style={{ marginTop: 8, alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <label htmlFor={channelId} className="l2">
            {t("made.promo.channelLabel")}
          </label>
          <select
            id={channelId}
            value={channel}
            disabled={!canPublish}
            onChange={(e) => {
              const next = e.target.value as PromoChannel;
              setChannel(next);
              if (next === "line_oa_broadcast") setAudience("line_friends");
              else if (audience === "line_friends") setAudience("public_followers");
            }}
            data-testid="promo-channel-select"
          >
            {PROMO_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {channelText(c)}
              </option>
            ))}
          </select>
          <label htmlFor={audienceId} className="l2">
            {t("made.promo.audienceLabel")}
          </label>
          <select
            id={audienceId}
            value={audience}
            disabled={!canPublish}
            onChange={(e) => setAudience(e.target.value as PromoAudience)}
            data-testid="promo-audience-select"
          >
            {PROMO_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {audienceText(a)}
              </option>
            ))}
          </select>
        </div>
      )}

      {editing && (
        <div className="art-ask" style={{ marginTop: 10 }} data-testid="promo-edit-form">
          <label htmlFor={textId} className="l2">
            {t("made.promo.textLabel")}
          </label>
          <textarea
            id={textId}
            rows={3}
            value={draftText}
            disabled={busy}
            onChange={(e) => setDraftText(e.target.value)}
            style={{ width: "100%", marginTop: 4 }}
            data-testid="promo-edit-text"
          />
          <div className="art-btns" style={{ marginTop: 8, alignItems: "center" }}>
            <label htmlFor={imageId} className="l2">
              {t("made.promo.imageLabel")}
            </label>
            <select
              id={imageId}
              value={draftImage}
              disabled={busy}
              onChange={(e) => setDraftImage(e.target.value)}
              data-testid="promo-edit-image"
            >
              {PROMO_IMAGE_VERSIONS.map((v) => (
                <option key={v} value={v}>
                  {imageText(v)}
                </option>
              ))}
            </select>
          </div>
          <div className="art-btns" style={{ marginTop: 8 }}>
            <Button kind="primary" disabled={!canManagePrivate || !draftText.trim()} onClick={saveEdit} testId="promo-edit-save">
              {t("made.promo.saveEditBtn")}
            </Button>
            <Button kind="quiet" disabled={busy} onClick={() => setEditing(false)} testId="promo-edit-cancel">
              {t("made.promo.cancelEditBtn")}
            </Button>
          </div>
        </div>
      )}

      {openReview && (
        <div
          className="art-ask"
          role="region"
          aria-label={t("made.promo.reviewTitle")}
          style={{ marginTop: 12 }}
          data-testid="promo-publish-review"
          data-kind="public_post"
          data-revision={String(openReview.revision)}
          data-draft-revision={String(openReview.draftRevision)}
        >
          <div className="rev-head">
            <strong>{t("made.promo.reviewTitle")}</strong>
            <Tag tone="wait" testId="promo-review-kind-tag">
              {t("made.promo.reviewKindValue")}
            </Tag>
          </div>

          {openReview.invalidatedFromRev !== null && (
            <p className="art-msg err" role="alert" data-testid="promo-review-invalidated">
              {t("made.promo.invalidated", { prev: openReview.invalidatedFromRev })}
            </p>
          )}

          <dl>
            <dt>{t("made.promo.reviewKind")}</dt>
            <dd data-testid="promo-review-kind">{t("made.promo.reviewKindValue")}</dd>
            <dt>{t("made.promo.channelLabel")}</dt>
            <dd data-testid="promo-review-channel">{channelText(openReview.channel)}</dd>
            <dt>{t("made.promo.audienceLabel")}</dt>
            <dd data-testid="promo-review-audience">{audienceText(openReview.audience)}</dd>
            <dt>{t("made.promo.imageLabel")}</dt>
            <dd data-testid="promo-review-image">{imageText(openReview.imageVersion)}</dd>
            <dt>{t("made.promo.reviewVersion")}</dt>
            <dd data-testid="promo-review-version">
              {t("made.promo.reviewVersionValue", { draft: openReview.draftRevision, rev: openReview.revision })}
            </dd>
          </dl>

          <p className="l2" style={{ marginTop: 8 }}>
            {t("made.promo.reviewText")}
          </p>
          <pre
            className="made-body"
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "4px 0 8px" }}
            data-testid="promo-review-text"
          >
            {maskSecrets(openReview.text)}
          </pre>

          <p id={reviewDescId} className="art-warn" data-testid="promo-single-use-note">
            {t("made.promo.singleUseNote")}
          </p>

          <TwoStepConfirm
            confirmKey={promoConfirmKey(openReview, state)}
            disabled={!canPublish}
            busy={busy}
            holdLabel={t("made.promo.holdLabel")}
            holdingLabel={t("made.promo.holdingLabel")}
            releaseLabel={t("made.promo.releaseLabel")}
            stepOneLabel={t("made.promo.stepOneLabel")}
            stepTwoLabel={t("made.promo.stepTwoLabel")}
            cancelLabel={t("made.promo.cancelStepLabel")}
            disarmedLabel={t("made.promo.disarmedLabel")}
            armedAnnouncement={t("made.promo.armedAnnouncement")}
            describedBy={reviewDescId}
            testId="promo-confirm"
            onConfirm={() =>
              onConfirmPublish({
                seenRevision: openReview.revision,
                seenDraftRevision: openReview.draftRevision,
                seenText: openReview.text,
                seenImageVersion: openReview.imageVersion,
              })
            }
          />

          <div className="art-btns" style={{ marginTop: 8 }}>
            <Button
              kind="quiet"
              disabled={busy || !canPublishRole}
              onClick={() =>
                onDeclinePublish({
                  seenRevision: openReview.revision,
                  seenDraftRevision: openReview.draftRevision,
                  seenText: openReview.text,
                  seenImageVersion: openReview.imageVersion,
                })
              }
              testId="promo-review-decline"
            >
              {t("made.promo.declineBtn")}
            </Button>
          </div>
        </div>
      )}

      {uncertainReview && uncertainReview.opId && (
        <div className="art-ask" role="status" style={{ marginTop: 12 }} data-testid="promo-uncertain">
          <p className="art-warn" data-testid="promo-uncertain-text">
            {t("made.promo.uncertainNotice", { opId: uncertainReview.opId })}
          </p>
          <p className="l2" data-testid="promo-op-id">
            {uncertainReview.opId}
          </p>
          {onReconcileUncertain && (
            <div className="art-btns" style={{ marginTop: 8 }}>
              <Button
                kind="secondary"
                disabled={!canPublish}
                onClick={() => onReconcileUncertain(uncertainReview.opId!)}
                testId="promo-reconcile-btn"
              >
                {t("made.promo.reconcileBtn")}
              </Button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <p
          className={`art-msg${state.lastNotice?.kind === "err" ? " err" : ""}`}
          role="status"
          aria-live="polite"
          style={{ marginTop: 8 }}
          data-testid="promo-notice"
        >
          {notice}
        </p>
      )}
    </section>
  );
}
