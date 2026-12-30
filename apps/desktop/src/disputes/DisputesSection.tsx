// Dispute cases and deadline clock in Artifacts / Library (item 390, S4).
//
// Shows a list of cases sorted with the nearest deadline first and one case (or create/edit form) open beside it.
// Enforces owner-only access (helper sessions see an explicit owner-only notice and never read local files),
// waits for workspace ownership to load before showing owner-only, clears all cases and drafts immediately on
// deliberate sign-out without re-reading disk, protects open drafts from accidental dismissal, renders every
// user-entered or file-read value strictly as text (never HTML), makes zero network requests, stores nothing in
// page storage, and never overwrites a damaged case file.
import { Banner, Button, Tag } from "@manut/ui-kit";
import { plainBaht } from "@manut/format";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { t, type Key } from "../i18n";
import { focusIfLost } from "../lib/focusLost";
import { runtimeKind, startedRuntime } from "../runtime";
import { useStore } from "../state/store";
import {
  classifyUrgency,
  computeDeadline,
  deadlineProgress,
  defaultStepForMarketplace,
  formatBangkokDateTime,
  formatDisputeAmount,
  MARKETPLACE_NAME,
  MAX_NOTES_CHARS,
  MAX_ORDER_NUMBER_CHARS,
  normalizeBangkokInput,
  parseDisputeAmountSatang,
  ruleForStep,
  sortDisputeCases,
  stepsForMarketplace,
  type DisputeUrgency,
  type EffectiveDeadline,
} from "./deadlines";
import {
  disputeSessionEpoch,
  disputeSessionPhase,
  getDisputesHost,
  isDisputeSessionShut,
  observeDisputeShops,
  onDisputeSessionChange,
  resolveDisputeScope,
  syncDisputeRoles,
  type DisputesHost,
} from "./host";
import { needsRetentionPrompt } from "./evidence";
import { EvidencePanel, type PolishSlotArgs } from "./EvidencePanel";
import { PolishControl } from "./PolishControl";
import {
  consumeNotificationCaseSelection,
  formatDurationText,
  onDisputeDataChanged,
  onDisputeSelectionRequest,
  onDisputeSignOut,
  triggerDisputeReminderCheck,
} from "./reminders";
import {
  DISPUTE_OUTCOMES,
  DISPUTE_REASONS,
  MARKETPLACES,
  type DamagedCase,
  type DisputeCase,
  type DisputeCaseInput,
  type DisputeOutcome,
  type DisputeReason,
  type DisputeStep,
  type Marketplace,
} from "./types";
import "./disputes.css";
import "../sellerPayout/sellersU12.css";

export type DisputeFilter = "all" | "open" | "waiting" | "closed";

function outcomeLabel(o: DisputeOutcome): string {
  return o === "sent_waiting" ? t("libui.dispute.sentWaiting") : t(`dispute.outcome.${o}` as Key);
}

export type DisputesLoadState =
  | { kind: "signed_out" }
  | { kind: "owner_only" }
  | { kind: "loading" }
  | { kind: "failed"; workspace?: string; code: string; roleSync?: boolean }
  | { kind: "ready"; workspace?: string; cases: readonly DisputeCase[]; damaged: readonly DamagedCase[]; truncated?: boolean; scanLimited?: boolean };

export interface DisputeFormDraft {
  id?: string;
  marketplace: Marketplace;
  step: DisputeStep;
  orderNumber: string;
  reason: DisputeReason;
  requestAt: string;
  noticeAt: string;
  refundAt: string;
  returnSentAt: string;
  returnArrivedAt: string;
  staffAskedAt: string;
  manualDeadline: string;
  outcome: DisputeOutcome;
  amount: string;
  notes: string;
}

export interface DeleteConfirmTarget {
  id: string;
  orderNumber: string | null;
  damaged: boolean;
}

export interface PendingCaseOpen {
  id: string;
  orderNumber: string;
}

export interface DisputesViewProps {
  state: DisputesLoadState;
  selectedId: string | null;
  editing: DisputeFormDraft | null;
  pendingOpen?: PendingCaseOpen | null;
  formError: string | null;
  busy: boolean;
  notice: string | null;
  error: string | null;
  confirmDelete: DeleteConfirmTarget | null;
  nowMs: number;
  onSelect: (id: string | null) => void;
  onStartNew: () => void;
  onStartEdit: (item: DisputeCase) => void;
  onChangeDraft: (patch: Partial<DisputeFormDraft>) => void;
  onSubmitForm: () => void;
  onCancelForm: () => void;
  onConfirmSwitchDraft?: () => void;
  onDismissSwitchDraft?: () => void;
  onAskDelete: (target: DeleteConfirmTarget) => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onRetry: () => void;
  /** Quick outcome update (e.g. Mark sent / Staff asked for more, item U12). */
  onQuickOutcome?: (item: DisputeCase, nextOutcome: DisputeOutcome) => void;
  /** Active filter tab (`all` by default so every existing test sees all rows). */
  filter?: DisputeFilter;
  onFilterChange?: (filter: DisputeFilter) => void;
  /** Optional Library "Find something" query narrowing displayed cases. */
  searchQuery?: string;
  /** Extension slot inside an open case card (used by S5 for evidence pack and statement). */
  renderCaseExtra?: (item: DisputeCase) => ReactNode;
}

export function emptyDraft(): DisputeFormDraft {
  return {
    marketplace: "shopee",
    step: defaultStepForMarketplace("shopee"),
    orderNumber: "",
    reason: "wrong_item",
    requestAt: "",
    noticeAt: "",
    refundAt: "",
    returnSentAt: "",
    returnArrivedAt: "",
    staffAskedAt: "",
    manualDeadline: "",
    outcome: "open",
    amount: "",
    notes: "",
  };
}

export function draftFromCase(c: DisputeCase): DisputeFormDraft {
  return {
    id: c.id,
    marketplace: c.marketplace,
    step: c.step,
    orderNumber: c.orderNumber,
    reason: c.reason,
    requestAt: c.requestAt ?? "",
    noticeAt: c.noticeAt ?? "",
    refundAt: c.refundAt ?? "",
    returnSentAt: c.returnSentAt ?? "",
    returnArrivedAt: c.returnArrivedAt ?? "",
    staffAskedAt: c.staffAskedAt ?? "",
    manualDeadline: c.manualDeadline ?? "",
    outcome: c.outcome,
    amount: c.amountSatang !== null ? plainBaht(c.amountSatang) : "",
    notes: c.notes,
  };
}

/** Validate a form draft into a `DisputeCaseInput` or a localized error message. Only visible step-specific date
 *  fields are validated and persisted so an invisible field from an earlier step never blocks saving. */
export function validateDraft(draft: DisputeFormDraft): { ok: true; input: DisputeCaseInput } | { ok: false; error: string } {
  const orderNumber = draft.orderNumber.trim();
  if (!orderNumber) return { ok: false, error: t("dispute.err.orderRequired") };
  if ([...orderNumber].length > MAX_ORDER_NUMBER_CHARS) {
    return { ok: false, error: t("dispute.err.orderTooLong") };
  }
  const notes = draft.notes.trim();
  if ([...notes].length > MAX_NOTES_CHARS) {
    return { ok: false, error: t("dispute.err.notesTooLong") };
  }

  const optionalDate = (raw: string, visible: boolean): { ok: true; value: string | null } | { ok: false } => {
    if (!visible) return { ok: true, value: null };
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    const normalized = normalizeBangkokInput(trimmed);
    return normalized === null ? { ok: false } : { ok: true, value: normalized };
  };

  const requestAt = optionalDate(draft.requestAt, true);
  const noticeAt = optionalDate(draft.noticeAt, draft.step === "shopee_return_never_came");
  const refundAt = optionalDate(draft.refundAt, draft.step === "tiktok_appeal_early_refund");
  const returnSentAt = optionalDate(draft.returnSentAt, draft.step === "shopee_return_other_carrier");
  const returnArrivedAt = optionalDate(draft.returnArrivedAt, true);
  const staffAskedAt = optionalDate(draft.staffAskedAt, draft.step === "lazada_add_evidence");
  const manualDeadline = optionalDate(draft.manualDeadline, true);
  if (
    !requestAt.ok ||
    !noticeAt.ok ||
    !refundAt.ok ||
    !returnSentAt.ok ||
    !returnArrivedAt.ok ||
    !staffAskedAt.ok ||
    !manualDeadline.ok
  ) {
    return { ok: false, error: t("dispute.err.badDate") };
  }

  const amountSatang = parseDisputeAmountSatang(draft.amount);
  if (amountSatang === "invalid") {
    return { ok: false, error: t("dispute.err.badAmount") };
  }

  return {
    ok: true,
    input: {
      ...(draft.id ? { id: draft.id } : {}),
      marketplace: draft.marketplace,
      step: draft.step,
      orderNumber,
      reason: draft.reason,
      requestAt: requestAt.value,
      noticeAt: noticeAt.value,
      refundAt: refundAt.value,
      returnSentAt: returnSentAt.value,
      returnArrivedAt: returnArrivedAt.value,
      staffAskedAt: staffAskedAt.value,
      manualDeadline: manualDeadline.value,
      outcome: draft.outcome,
      amountSatang,
      notes,
    },
  };
}

function urgencyTone(u: DisputeUrgency): "ok" | "wait" | "bad" | "idle" {
  if (u === "past_due" || u === "urgent") return "bad";
  if (u === "soon" || u === "unknown") return "wait";
  if (u === "ok") return "ok";
  return "idle";
}

function urgencyText(u: DisputeUrgency, c: DisputeCase, eff: EffectiveDeadline, nowMs: number): string {
  if (u === "waiting") return outcomeLabel("sent_waiting");
  if (u === "closed") return outcomeLabel(c.outcome);
  if (u === "unknown" || eff.kind !== "known") return t("dispute.status.unknown");
  const diff = eff.deadlineMs - nowMs;
  if (diff <= 0) return t("dispute.status.past_due", { time: formatDurationText(Math.abs(diff)) });
  return t(`dispute.status.${u}` as Key, { time: formatDurationText(diff) });
}

/** Localized source caption for an effective deadline; distinguishes verified vs not-checked-again rules. */
export function deadlineSourceText(eff: EffectiveDeadline): string {
  if (eff.kind === "known" && eff.source === "manual") {
    return t("dispute.deadline.manualSource");
  }
  if (!eff.rule.rechecked) {
    return t("dispute.deadline.ruleUnverifiedSource", { checked: eff.rule.checkedDate, url: eff.rule.sourceUrl });
  }
  return t("dispute.deadline.ruleSource", { checked: eff.rule.checkedDate, url: eff.rule.sourceUrl });
}

function DeleteConfirmDialog({
  target,
  busy,
  onConfirm,
  onCancel,
}: {
  target: DeleteConfirmTarget;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    keepRef.current?.focus();
  }, []);

  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) keepRef.current?.focus();
    wasBusy.current = busy;
  }, [busy]);

  const title = target.damaged
    ? t("dispute.deleteAskDamagedTitle", { id: target.id })
    : t("dispute.deleteAskTitle", { order: target.orderNumber ?? target.id });

  return (
    <div
      ref={boxRef}
      tabIndex={-1}
      className="art-ask"
      role="alertdialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-testid="dispute-delete-ask"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onCancel();
      }}
    >
      <b id={titleId}>{title}</b>
      <p id={bodyId} className="art-warn" data-testid="dispute-delete-body">
        {t("dispute.deleteAskBody")}
      </p>
      <div className="art-btns">
        <Button
          kind="danger"
          busy={busy}
          busyLabel={t("dispute.deleting")}
          onClick={() => {
            boxRef.current?.focus();
            onConfirm();
          }}
          testId="dispute-delete-yes"
        >
          {t("dispute.deleteYes")}
        </Button>
        <button
          ref={keepRef}
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => {
            boxRef.current?.focus();
            onCancel();
          }}
          data-testid="dispute-delete-no"
        >
          {t("dispute.deleteNo")}
        </button>
      </div>
    </div>
  );
}

function DisputeForm({
  draft,
  pendingOpen,
  error,
  busy,
  onChange,
  onSubmit,
  onCancel,
  onConfirmSwitchDraft,
  onDismissSwitchDraft,
}: {
  draft: DisputeFormDraft;
  pendingOpen?: PendingCaseOpen | null;
  error: string | null;
  busy: boolean;
  onChange: (patch: Partial<DisputeFormDraft>) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onConfirmSwitchDraft?: () => void;
  onDismissSwitchDraft?: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const orderRef = useRef<HTMLInputElement>(null);
  const steps = stepsForMarketplace(draft.marketplace);
  const activeRule = ruleForStep(draft.step);

  useEffect(() => {
    orderRef.current?.focus();
  }, []);

  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) orderRef.current?.focus();
    wasBusy.current = busy;
  }, [busy]);

  return (
    <section
      className="dispute-card"
      aria-label={draft.id ? t("dispute.editTitle") : t("dispute.createTitle")}
      data-testid="dispute-form-panel"
    >
      <div className="dispute-card-top">
        <h3 className="dispute-card-title">{draft.id ? t("dispute.editTitle") : t("dispute.createTitle")}</h3>
      </div>

      {pendingOpen && (
        <div className="art-ask" role="status" data-testid="dispute-draft-pending">
          <p className="art-warn">{t("dispute.draftPending", { order: pendingOpen.orderNumber })}</p>
          <div className="art-btns">
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={onConfirmSwitchDraft}
              data-testid="dispute-draft-switch"
            >
              {t("dispute.draftSwitch")}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={onDismissSwitchDraft}
              data-testid="dispute-draft-keep"
            >
              {t("dispute.draftKeep")}
            </button>
          </div>
        </div>
      )}

      <p className="dispute-note" data-testid="dispute-privacy-hint">
        {t("dispute.privacyHint")}
      </p>

      <form
        ref={formRef}
        tabIndex={-1}
        className="dispute-form"
        noValidate
        data-testid="dispute-form"
        onSubmit={(e) => {
          e.preventDefault();
          formRef.current?.focus();
          onSubmit();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (!busy) onCancel();
        }}
      >
        <div className="dispute-grid-2">
          <div className="dispute-field">
            <label htmlFor="dispute-marketplace">{t("dispute.field.marketplace")}</label>
            <select
              id="dispute-marketplace"
              value={draft.marketplace}
              disabled={busy}
              data-testid="dispute-input-marketplace"
              onChange={(e) => {
                const nextMarket = e.target.value as Marketplace;
                onChange({
                  marketplace: nextMarket,
                  step: defaultStepForMarketplace(nextMarket),
                });
              }}
            >
              {MARKETPLACES.map((m) => (
                <option key={m} value={m}>
                  {MARKETPLACE_NAME[m]}
                </option>
              ))}
            </select>
          </div>

          <div className="dispute-field">
            <label htmlFor="dispute-order">{t("dispute.field.orderNumber")}</label>
            <input
              ref={orderRef}
              id="dispute-order"
              type="text"
              value={draft.orderNumber}
              disabled={busy}
              placeholder={t("dispute.field.orderPlaceholder")}
              maxLength={MAX_ORDER_NUMBER_CHARS}
              data-testid="dispute-input-order"
              onChange={(e) => onChange({ orderNumber: e.target.value })}
            />
          </div>
        </div>

        <div className="dispute-field">
          <label htmlFor="dispute-step">{t("dispute.field.step")}</label>
          <select
            id="dispute-step"
            value={draft.step}
            disabled={busy}
            data-testid="dispute-input-step"
            onChange={(e) => onChange({ step: e.target.value as DisputeStep })}
          >
            {steps.map((r) => (
              <option key={r.id} value={r.id}>
                {t(`dispute.step.${r.id}` as Key)}
              </option>
            ))}
          </select>
          {activeRule.thirdParty && (
            <p className="dispute-warn" data-testid="dispute-form-third-party">
              {t("dispute.deadline.thirdParty")}
            </p>
          )}
        </div>

        <div className="dispute-field">
          <label htmlFor="dispute-reason">{t("dispute.field.reason")}</label>
          <select
            id="dispute-reason"
            value={draft.reason}
            disabled={busy}
            data-testid="dispute-input-reason"
            onChange={(e) => onChange({ reason: e.target.value as DisputeReason })}
          >
            {DISPUTE_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`dispute.reason.${r}` as Key)}
              </option>
            ))}
          </select>
        </div>

        <div className="dispute-grid-2">
          <div className="dispute-field">
            <label htmlFor="dispute-request-at">{t("dispute.field.requestAt")}</label>
            <input
              id="dispute-request-at"
              type="text"
              value={draft.requestAt}
              disabled={busy}
              placeholder="2026-12-26T09:00"
              data-testid="dispute-input-request-at"
              onChange={(e) => onChange({ requestAt: e.target.value })}
            />
          </div>

          <div className="dispute-field">
            <label htmlFor="dispute-return-arrived">{t("dispute.field.returnArrivedAt")}</label>
            <input
              id="dispute-return-arrived"
              type="text"
              value={draft.returnArrivedAt}
              disabled={busy}
              placeholder="2026-12-26T14:30"
              data-testid="dispute-input-return-arrived"
              onChange={(e) => onChange({ returnArrivedAt: e.target.value })}
            />
          </div>
        </div>

        {draft.step === "shopee_return_never_came" && (
          <div className="dispute-field">
            <label htmlFor="dispute-notice-at">{t("dispute.field.noticeAt")}</label>
            <input
              id="dispute-notice-at"
              type="text"
              value={draft.noticeAt}
              disabled={busy}
              placeholder="2026-12-20T11:15"
              data-testid="dispute-input-notice-at"
              onChange={(e) => onChange({ noticeAt: e.target.value })}
            />
          </div>
        )}

        {draft.step === "tiktok_appeal_early_refund" && (
          <div className="dispute-field">
            <label htmlFor="dispute-refund-at">{t("dispute.field.refundAt")}</label>
            <input
              id="dispute-refund-at"
              type="text"
              value={draft.refundAt}
              disabled={busy}
              placeholder="2026-12-24T08:00"
              data-testid="dispute-input-refund-at"
              onChange={(e) => onChange({ refundAt: e.target.value })}
            />
          </div>
        )}

        {draft.step === "shopee_return_other_carrier" && (
          <div className="dispute-field">
            <label htmlFor="dispute-return-sent">{t("dispute.field.returnSentAt")}</label>
            <input
              id="dispute-return-sent"
              type="text"
              value={draft.returnSentAt}
              disabled={busy}
              placeholder="2026-12-20"
              data-testid="dispute-input-return-sent"
              onChange={(e) => onChange({ returnSentAt: e.target.value })}
            />
          </div>
        )}

        {draft.step === "lazada_add_evidence" && (
          <div className="dispute-field">
            <label htmlFor="dispute-staff-asked">{t("dispute.field.staffAskedAt")}</label>
            <input
              id="dispute-staff-asked"
              type="text"
              value={draft.staffAskedAt}
              disabled={busy}
              placeholder="2026-12-25T15:00"
              data-testid="dispute-input-staff-asked"
              onChange={(e) => onChange({ staffAskedAt: e.target.value })}
            />
          </div>
        )}

        <div className="dispute-field">
          <label htmlFor="dispute-manual-deadline">{t("dispute.field.manualDeadline")}</label>
          <input
            id="dispute-manual-deadline"
            type="text"
            value={draft.manualDeadline}
            disabled={busy}
            placeholder="2026-12-28 18:00"
            data-testid="dispute-input-manual-deadline"
            onChange={(e) => onChange({ manualDeadline: e.target.value })}
          />
          <p className="dispute-note">{t("dispute.field.dateHint")}</p>
        </div>

        <div className="dispute-grid-2">
          <div className="dispute-field">
            <label htmlFor="dispute-outcome">{t("dispute.field.outcome")}</label>
            <select
              id="dispute-outcome"
              value={draft.outcome}
              disabled={busy}
              data-testid="dispute-input-outcome"
              onChange={(e) => onChange({ outcome: e.target.value as DisputeOutcome })}
            >
              {DISPUTE_OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {outcomeLabel(o)}
                </option>
              ))}
            </select>
          </div>

          <div className="dispute-field">
            <label htmlFor="dispute-amount">{t("dispute.field.amount")}</label>
            <input
              id="dispute-amount"
              type="text"
              inputMode="decimal"
              value={draft.amount}
              disabled={busy}
              placeholder={t("dispute.field.amountPlaceholder")}
              data-testid="dispute-input-amount"
              onChange={(e) => onChange({ amount: e.target.value })}
            />
          </div>
        </div>

        <div className="dispute-field">
          <label htmlFor="dispute-notes">{t("dispute.field.notes")}</label>
          <textarea
            id="dispute-notes"
            value={draft.notes}
            disabled={busy}
            maxLength={MAX_NOTES_CHARS}
            placeholder={t("dispute.field.notesPlaceholder")}
            data-testid="dispute-input-notes"
            onChange={(e) => onChange({ notes: e.target.value })}
          />
        </div>

        {error && (
          <p className="art-msg err" role="alert" data-testid="dispute-form-error">
            {error}
          </p>
        )}

        <div className="art-btns">
          <button type="submit" className="btn dark" disabled={busy} data-testid="dispute-save">
            {busy ? t("dispute.saving") : t("dispute.save")}
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={onCancel} data-testid="dispute-cancel">
            {t("dispute.cancel")}
          </button>
        </div>
      </form>
    </section>
  );
}

function DisputeDetail({
  item,
  nowMs,
  busy,
  confirmDelete,
  onEdit,
  onQuickOutcome,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
  onClose,
  renderExtra,
}: {
  item: DisputeCase;
  nowMs: number;
  busy: boolean;
  confirmDelete: DeleteConfirmTarget | null;
  onEdit: () => void;
  onQuickOutcome?: (nextOutcome: DisputeOutcome) => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onClose: () => void;
  renderExtra?: (item: DisputeCase) => ReactNode;
}) {
  const eff = computeDeadline(item);
  const urgency = classifyUrgency(item.outcome, eff, nowMs);
  const progress = deadlineProgress(item.outcome, eff, nowMs);
  const formattedAmount = formatDisputeAmount(item.amountSatang);
  const askingThis = confirmDelete !== null && !confirmDelete.damaged && confirmDelete.id === item.id;
  const deleteBtnRef = useRef<HTMLButtonElement>(null);

  const wasAsking = useRef(askingThis);
  useEffect(() => {
    if (wasAsking.current && !askingThis) {
      deleteBtnRef.current?.focus();
    }
    wasAsking.current = askingThis;
  }, [askingThis]);

  return (
    <section
      className="dispute-card"
      aria-label={item.orderNumber}
      data-testid="dispute-detail"
      data-case-id={item.id}
      data-urgency={urgency}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || askingThis) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="dispute-card-top">
        <h3 className="dispute-card-title" data-testid="dispute-detail-order">
          {item.orderNumber}
        </h3>
        <Tag tone={urgencyTone(urgency)} testId="dispute-detail-tag">
          {urgencyText(urgency, item, eff, nowMs)}
        </Tag>
      </div>

      <div className="dispute-deadline-box" data-testid="dispute-deadline-box">
        <span className="dispute-sub">{t("dispute.deadline.label")}</span>
        <span className="dispute-deadline-value" data-testid="dispute-deadline-value">
          {item.outcome === "sent_waiting"
            ? outcomeLabel("sent_waiting")
            : eff.kind === "known"
              ? formatBangkokDateTime(eff.deadlineMs)
              : eff.missingAnchor
                ? t("dispute.deadline.missingAnchor")
                : t("dispute.deadline.unknownValue")}
        </span>
        {progress && (
          <div
            className="dispute-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            aria-label={t("libui.dispute.deadlineProgress")}
            aria-valuetext={urgencyText(urgency, item, eff, nowMs)}
            data-testid="dispute-detail-bar"
          >
            <span className={`dispute-bar-fill tone-${progress.tone}`} style={{ width: `${progress.percent}%` }} />
          </div>
        )}
        {item.outcome === "sent_waiting" && (
          <p className="dispute-note" data-testid="dispute-waiting-note">
            {t("libui.dispute.waitingNote")}
          </p>
        )}
        <p className="dispute-source" data-testid="dispute-deadline-source">
          {deadlineSourceText(eff)}
        </p>
        {eff.rule.thirdParty && (eff.kind === "unknown" || eff.source === "rule") && (
          <p className="dispute-warn" data-testid="dispute-third-party-note">
            {t("dispute.deadline.thirdParty")}
          </p>
        )}
        {(item.step === "lazada_answer_request" || item.step === "lazada_return_decision") && (
          <p className="dispute-warn" data-testid="dispute-lazada-warning">
            {t("dispute.deadline.noReopenWarning")}
          </p>
        )}
      </div>

      <dl className="dispute-dl">
        <dt>{t("dispute.detail.marketplace")}</dt>
        <dd data-testid="dispute-detail-marketplace">{MARKETPLACE_NAME[item.marketplace]}</dd>

        <dt>{t("dispute.detail.step")}</dt>
        <dd>{t(`dispute.step.${item.step}` as Key)}</dd>

        <dt>{t("dispute.detail.reason")}</dt>
        <dd data-testid="dispute-detail-reason">{t(`dispute.reason.${item.reason}` as Key)}</dd>

        {item.requestAt && (
          <>
            <dt>{t("dispute.detail.requestAt")}</dt>
            <dd>{item.requestAt}</dd>
          </>
        )}
        {item.noticeAt && (
          <>
            <dt>{t("dispute.detail.noticeAt")}</dt>
            <dd>{item.noticeAt}</dd>
          </>
        )}
        {item.refundAt && (
          <>
            <dt>{t("dispute.detail.refundAt")}</dt>
            <dd>{item.refundAt}</dd>
          </>
        )}
        {item.returnSentAt && (
          <>
            <dt>{t("dispute.detail.returnSentAt")}</dt>
            <dd>{item.returnSentAt}</dd>
          </>
        )}
        {item.returnArrivedAt && (
          <>
            <dt>{t("dispute.detail.returnArrivedAt")}</dt>
            <dd>{item.returnArrivedAt}</dd>
          </>
        )}
        {item.staffAskedAt && (
          <>
            <dt>{t("dispute.detail.staffAskedAt")}</dt>
            <dd>{item.staffAskedAt}</dd>
          </>
        )}

        <dt>{t("dispute.detail.outcome")}</dt>
        <dd data-testid="dispute-detail-outcome">{outcomeLabel(item.outcome)}</dd>

        {formattedAmount !== null && (
          <>
            <dt>{t("dispute.detail.amount")}</dt>
            <dd data-testid="dispute-detail-amount">{formattedAmount}</dd>
          </>
        )}

        {item.notes && (
          <>
            <dt>{t("dispute.detail.notes")}</dt>
            <dd data-testid="dispute-detail-notes">{item.notes}</dd>
          </>
        )}
      </dl>

      <div className="art-btns">
        {onQuickOutcome && item.outcome === "open" && (
          <button
            type="button"
            className="btn"
            disabled={busy || askingThis}
            onClick={() => onQuickOutcome("sent_waiting")}
            data-testid="dispute-mark-sent"
          >
            {t("libui.dispute.markSent")}
          </button>
        )}
        {onQuickOutcome && item.outcome === "sent_waiting" && (
          <button
            type="button"
            className="btn"
            disabled={busy || askingThis}
            onClick={() => onQuickOutcome("open")}
            data-testid="dispute-reopen"
          >
            {t("libui.dispute.reopen")}
          </button>
        )}
        <button type="button" className="btn" disabled={busy || askingThis} onClick={onEdit} data-testid="dispute-edit">
          {t("dispute.edit")}
        </button>
        <button
          ref={deleteBtnRef}
          type="button"
          className="btn ghost"
          disabled={busy || askingThis}
          onClick={onAskDelete}
          data-testid="dispute-delete"
        >
          {t("dispute.delete")}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose} data-testid="dispute-close">
          {t("dispute.close")}
        </button>
      </div>

      {askingThis && confirmDelete && (
        <DeleteConfirmDialog
          target={confirmDelete}
          busy={busy}
          onConfirm={onConfirmDelete}
          onCancel={onCancelDelete}
        />
      )}

      {renderExtra?.(item)}
    </section>
  );
}

/** Pure view of the Dispute cases section so unit tests and SSR can render every state deterministically. */
export function DisputesView(p: DisputesViewProps) {
  const headingId = useId();
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const sorted = useMemo(
    () => (p.state.kind === "ready" ? sortDisputeCases(p.state.cases) : []),
    [p.state],
  );
  const activeFilter: DisputeFilter = p.filter ?? "all";
  const query = (p.searchQuery ?? "").trim().toLowerCase();
  const counts = useMemo(() => {
    let open = 0;
    let waiting = 0;
    let closed = 0;
    for (const c of sorted) {
      if (c.outcome === "open") open += 1;
      else if (c.outcome === "sent_waiting") waiting += 1;
      else closed += 1;
    }
    return { all: sorted.length, open, waiting, closed };
  }, [sorted]);
  const visible = useMemo(() => {
    return sorted.filter((c) => {
      if (activeFilter === "open" && c.outcome !== "open") return false;
      if (activeFilter === "waiting" && c.outcome !== "sent_waiting") return false;
      if (activeFilter === "closed" && (c.outcome === "open" || c.outcome === "sent_waiting")) return false;
      if (!query) return true;
      return (
        c.orderNumber.toLowerCase().includes(query) ||
        MARKETPLACE_NAME[c.marketplace].toLowerCase().includes(query) ||
        t(`dispute.reason.${c.reason}` as Key).toLowerCase().includes(query) ||
        c.notes.toLowerCase().includes(query)
      );
    });
  }, [sorted, activeFilter, query]);
  const retentionDue = useMemo(
    () => sorted.filter((c) => needsRetentionPrompt(c, p.nowMs)),
    [sorted, p.nowMs],
  );
  const selected = p.selectedId ? (sorted.find((c) => c.id === p.selectedId) ?? null) : null;
  const sideOpen = p.editing !== null || selected !== null;

  const onRowKey = (e: KeyboardEvent, index: number) => {
    const row = visible[index];
    if (!row) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      p.onSelect(row.id);
      return;
    }
    const next =
      e.key === "ArrowDown"
        ? index + 1
        : e.key === "ArrowUp"
          ? index - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? visible.length - 1
              : -1;
    if (next < 0 || next >= visible.length) return;
    e.preventDefault();
    rowRefs.current.get(visible[next].id)?.focus();
  };

  if (p.state.kind === "signed_out") {
    return (
      <section className="dispute-sec" aria-labelledby={headingId} data-testid="disputes-section" data-state="signed_out">
        <div className="dispute-head">
          <div className="band" id={headingId}>
            {t("dispute.heading")}
          </div>
        </div>
        <p className="dispute-note" role="status" data-testid="dispute-signed-out">
          {t("dispute.signedOutNote")}
        </p>
      </section>
    );
  }

  if (p.state.kind === "owner_only") {
    return (
      <section className="dispute-sec" aria-labelledby={headingId} data-testid="disputes-section" data-state="owner_only">
        <div className="dispute-head">
          <div className="band" id={headingId}>
            {t("dispute.heading")}
          </div>
        </div>
        <div className="dispute-empty" role="status" data-testid="disputes-owner-only">
          <h3>{t("dispute.ownersOnlyTitle")}</h3>
          <p>{t("dispute.ownersOnlyText")}</p>
        </div>
      </section>
    );
  }

  const focusableId = visible.some((c) => c.id === p.selectedId) ? p.selectedId : visible[0]?.id;

  return (
    <section
      className="dispute-sec"
      aria-labelledby={headingId}
      data-testid="disputes-section"
      data-state={p.state.kind}
    >
      <div className="dispute-head">
        <div className="band" id={headingId}>
          {t("dispute.heading")}
        </div>
        <button
          type="button"
          className="btn dark"
          disabled={p.busy || p.state.kind !== "ready" || p.editing !== null}
          onClick={p.onStartNew}
          data-testid="dispute-new"
        >
          {t("dispute.new")}
        </button>
      </div>

      <p className="dispute-note" data-testid="dispute-reminders-note">
        {t("dispute.remindersNote")}
      </p>

      {p.error && (
        <p className="art-msg err" role="alert" data-testid="dispute-error">
          {p.error}
        </p>
      )}

      {p.notice && (
        <p className="art-msg ok" role="status" data-testid="dispute-notice">
          {p.notice}
        </p>
      )}

      {p.state.kind === "loading" && (
        <p className="dispute-note" role="status" data-testid="dispute-loading">
          {t("dispute.loading")}
        </p>
      )}

      {p.state.kind === "failed" && (
        <Banner
          tone="bad"
          testId="dispute-read-failed"
          action={
            <Button kind="secondary" onClick={p.onRetry} testId="dispute-retry">
              {t("dispute.retry")}
            </Button>
          }
        >
          {p.state.roleSync ? t("dispute.err.roleSyncFailed") : t("dispute.readFailed", { code: p.state.code })}
        </Banner>
      )}

      {p.state.kind === "ready" && (p.state.scanLimited || p.state.truncated) && (
        <Banner tone="warn" testId={p.state.scanLimited ? "dispute-scan-limited-banner" : "dispute-truncated-banner"}>
          {p.state.scanLimited ? t("dispute.scanLimitedBanner") : t("dispute.truncatedBanner")}
        </Banner>
      )}

      {p.state.kind === "ready" && retentionDue.length > 0 && (
        <Banner
          tone="warn"
          testId="dispute-retention-list-banner"
          action={
            <Button
              kind="secondary"
              onClick={() => p.onSelect(retentionDue[0].id)}
              testId="dispute-retention-review-oldest"
            >
              {t("dispute.ret.reviewOldest")}
            </Button>
          }
        >
          {t("dispute.ret.listBanner", { n: retentionDue.length })}
        </Banner>
      )}

      {p.state.kind === "ready" && p.state.damaged.length > 0 && (
        <div className="dispute-col" data-testid="dispute-damaged-section">
          <Banner tone="bad" testId="dispute-damaged-banner">
            {t("dispute.damagedBanner", { n: p.state.damaged.length })}
          </Banner>
          <ul className="dispute-damaged-list" data-testid="dispute-damaged-list">
            {p.state.damaged.map((d) => {
              const askingThis = p.confirmDelete !== null && p.confirmDelete.damaged && p.confirmDelete.id === d.id;
              return (
                <li key={d.id} className="dispute-damaged-row" data-testid="dispute-damaged-row" data-case-id={d.id}>
                  <span>{t("dispute.damagedItem", { id: d.id, code: d.code })}</span>
                  {d.deletable === false ? (
                    <span className="dispute-sub" data-testid="dispute-damaged-manual">
                      {t("dispute.damagedNotDeletable")}
                    </span>
                  ) : !askingThis ? (
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={p.busy}
                      onClick={() => p.onAskDelete({ id: d.id, orderNumber: null, damaged: true })}
                      data-testid="dispute-damaged-delete"
                    >
                      {t("dispute.delete")}
                    </button>
                  ) : null}
                  {askingThis && p.confirmDelete && (
                    <DeleteConfirmDialog
                      target={p.confirmDelete}
                      busy={p.busy}
                      onConfirm={p.onConfirmDelete}
                      onCancel={p.onCancelDelete}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {p.state.kind === "ready" && (
        <div className={`dispute-split${sideOpen ? " open" : ""}`} data-testid="dispute-split">
          <div className="dispute-col">
            {sorted.length > 0 && p.onFilterChange && (
              <div className="dispute-filters" role="group" aria-label={t("libui.dispute.filterLabel")} data-testid="dispute-filters">
                {(["all", "open", "waiting", "closed"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={activeFilter === f}
                    className={`dispute-filter-chip${activeFilter === f ? " on" : ""}`}
                    onClick={() => p.onFilterChange?.(f)}
                    data-testid={`dispute-filter-${f}`}
                  >
                    {t(`libui.dispute.filter.${f}` as Key, { n: counts[f] })}
                  </button>
                ))}
              </div>
            )}
            {sorted.length === 0 ? (
              <div className="dispute-empty" data-testid="dispute-empty">
                <h3>{t("dispute.emptyTitle")}</h3>
                <p>{t("dispute.emptyText")}</p>
              </div>
            ) : visible.length === 0 ? (
              <div className="dispute-empty" data-testid="dispute-filter-empty">
                <p>{t("libui.dispute.noMatchFilter")}</p>
                {activeFilter !== "all" && p.onFilterChange && (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => p.onFilterChange?.("all")}
                    data-testid="dispute-filter-reset"
                  >
                    {t("libui.dispute.showAll")}
                  </button>
                )}
              </div>
            ) : (
              <ul
                className="rows dispute-rows"
                role="listbox"
                aria-label={t("dispute.listLabel")}
                data-testid="dispute-list"
              >
                {visible.map((item, i) => {
                  const eff = computeDeadline(item);
                  const urgency = classifyUrgency(item.outcome, eff, p.nowMs);
                  const progress = deadlineProgress(item.outcome, eff, p.nowMs);
                  const active = p.selectedId === item.id && p.editing === null;
                  return (
                    <li
                      key={item.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(item.id, el);
                        else rowRefs.current.delete(item.id);
                      }}
                      role="option"
                      aria-selected={active}
                      tabIndex={focusableId === item.id ? 0 : -1}
                      className={`dispute-row${active ? " on" : ""}`}
                      data-testid="dispute-row"
                      data-case-id={item.id}
                      data-urgency={urgency}
                      onClick={() => p.onSelect(item.id)}
                      onKeyDown={(e) => onRowKey(e, i)}
                    >
                      <span className="dispute-row-main">
                        <span className="dispute-order">{item.orderNumber}</span>
                        <span className="dispute-sub">
                          {`${MARKETPLACE_NAME[item.marketplace]} · ${t(`dispute.reason.${item.reason}` as Key)}`}
                        </span>
                        {progress && (
                          <span className="dispute-bar" aria-hidden="true" data-testid="dispute-row-bar">
                            <span
                              className={`dispute-bar-fill tone-${progress.tone}`}
                              style={{ width: `${progress.percent}%` }}
                            />
                          </span>
                        )}
                      </span>
                      <span className="dispute-row-tags">
                        <Tag tone={urgencyTone(urgency)} testId="dispute-row-tag">
                          {urgencyText(urgency, item, eff, p.nowMs)}
                        </Tag>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {p.editing !== null ? (
            <DisputeForm
              draft={p.editing}
              pendingOpen={p.pendingOpen}
              error={p.formError}
              busy={p.busy}
              onChange={p.onChangeDraft}
              onSubmit={p.onSubmitForm}
              onCancel={p.onCancelForm}
              onConfirmSwitchDraft={p.onConfirmSwitchDraft}
              onDismissSwitchDraft={p.onDismissSwitchDraft}
            />
          ) : selected !== null ? (
            <DisputeDetail
              item={selected}
              nowMs={p.nowMs}
              busy={p.busy}
              confirmDelete={p.confirmDelete}
              onEdit={() => p.onStartEdit(selected)}
              onQuickOutcome={p.onQuickOutcome ? (next) => p.onQuickOutcome?.(selected, next) : undefined}
              onAskDelete={() => p.onAskDelete({ id: selected.id, orderNumber: selected.orderNumber, damaged: false })}
              onConfirmDelete={p.onConfirmDelete}
              onCancelDelete={p.onCancelDelete}
              onClose={() => {
                p.onSelect(null);
                requestAnimationFrame(() => {
                  rowRefs.current.get(selected.id)?.focus();
                });
              }}
              renderExtra={p.renderCaseExtra}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

export interface DisputesSectionProps {
  host?: DisputesHost;
  renderCaseExtra?: (item: DisputeCase) => ReactNode;
  renderPolishSlot?: (args: PolishSlotArgs) => ReactNode;
  /** Optional Library "Find something" query narrowing displayed cases. */
  searchQuery?: string;
  /** Optional external case selection trigger (e.g. clicking "Open case" on the Online sellers hub banner). */
  openCaseRequest?: { readonly id: string; readonly seq: number } | null;
  /** Reports loaded cases/status for the active owner workspace to the Online sellers summary hub (never leaks on sign-out). */
  onCasesSnapshot?: (
    snapshot: {
      readonly workspace: string;
      readonly status: "loading" | "error" | "ready";
      readonly cases: readonly DisputeCase[];
    } | null,
  ) => void;
}

/** Stateful Dispute cases container mounted in Artifacts / Library. */
export function DisputesSection({
  host: providedHost,
  renderCaseExtra,
  renderPolishSlot,
  searchQuery,
  openCaseRequest,
  onCasesSnapshot,
}: DisputesSectionProps = {}) {
  const host = providedHost ?? getDisputesHost();
  const storeState = useStore();
  const sessionPhase = useSyncExternalStore(onDisputeSessionChange, disputeSessionPhase, disputeSessionPhase);
  const connected = runtimeKind(startedRuntime()) === "http";
  const scope = resolveDisputeScope(storeState.shops, connected);

  const [loadState, setLoadState] = useState<DisputesLoadState>(() => {
    if (sessionPhase === "shut") return { kind: "signed_out" };
    if (sessionPhase === "awaiting_shops") return { kind: "loading" };
    return scope.pending || scope.owner ? { kind: "loading" } : { kind: "owner_only" };
  });
  const [filter, setFilter] = useState<DisputeFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<DisputeFormDraft | null>(null);
  const [pendingOpen, setPendingOpen] = useState<PendingCaseOpen | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DeleteConfirmTarget | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadGen = useRef(0);
  const scopeGen = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const shopsRef = useRef(storeState.shops);
  shopsRef.current = storeState.shops;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const loadStateRef = useRef(loadState);
  loadStateRef.current = loadState;
  const restoreFocusSelector = useRef<string | null>(null);
  const lastHandledOpenSeqRef = useRef(0);
  const mutationOpRef = useRef(0);
  const mutationBusyRef = useRef(false);

  // Restore keyboard focus right after React commits the re-mounted detail or damaged-row button.
  useEffect(() => {
    const sel = restoreFocusSelector.current;
    if (!sel) return;
    restoreFocusSelector.current = null;
    const target = document.querySelector<HTMLElement>(sel);
    focusIfLost(target ?? document.querySelector<HTMLElement>('[data-testid="dispute-new"]'));
  }, [editing, confirmDelete]);

  // Refresh the countdown display every minute while mounted.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // Once a fresh sign-in is waiting for new workspace roles, advance back to active when the store delivers them.
  useEffect(() => {
    if (sessionPhase === "awaiting_shops") {
      observeDisputeShops(storeState.shops);
    }
  }, [sessionPhase, storeState.shops]);

  const load = useCallback(async () => {
    if (isDisputeSessionShut()) {
      setLoadState(disputeSessionPhase() === "awaiting_shops" ? { kind: "loading" } : { kind: "signed_out" });
      return;
    }
    const cur = scopeRef.current;
    if (cur.pending) {
      setLoadState({ kind: "loading" });
      return;
    }
    if (!cur.owner) {
      setLoadState({ kind: "owner_only" });
      return;
    }
    const scopeAtStart = scopeGen.current;
    const epochAtStart = disputeSessionEpoch();
    const gen = ++loadGen.current;
    const ws = cur.workspace;
    const stale = () =>
      gen !== loadGen.current ||
      scopeAtStart !== scopeGen.current ||
      epochAtStart !== disputeSessionEpoch() ||
      isDisputeSessionShut() ||
      scopeRef.current.workspace !== ws ||
      !scopeRef.current.owner;

    try {
      await syncDisputeRoles(host, shopsRef.current, connected);
    } catch {
      if (stale()) return;
      setLoadState((prev) => {
        if (prev.kind === "ready") {
          setReadError(t("dispute.err.roleSyncFailed"));
          return prev;
        }
        return { kind: "failed", workspace: ws, code: "role_sync_failed", roleSync: true };
      });
      return;
    }

    if (stale()) return;
    try {
      const res = await host.list(ws, "owner");
      if (stale()) return;
      setReadError(null);
      setLoadState({
        kind: "ready",
        workspace: ws,
        cases: res.cases,
        damaged: res.damaged,
        truncated: res.truncated,
        scanLimited: res.scanLimited,
      });
      setNowMs(Date.now());
      const fromNotif = consumeNotificationCaseSelection(ws);
      if (fromNotif) {
        const target = res.cases.find((c) => c.id === fromNotif);
        if (target) {
          if (editingRef.current !== null) {
            setPendingOpen({ id: target.id, orderNumber: target.orderNumber });
          } else {
            setSelectedId(target.id);
          }
          return;
        }
      }
      setSelectedId((prev) => (prev && res.cases.some((c) => c.id === prev) ? prev : null));
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      if (code === "owner_only") {
        setReadError(null);
        setLoadState({ kind: "owner_only" });
        return;
      }
      // Never overwrite an already-loaded good list with an empty one on refresh error.
      // Only show the inline read error when keeping a prior ready list; initial load failures use the Banner.
      setLoadState((prev) => {
        if (prev.kind === "ready") {
          setReadError(t("dispute.readFailed", { code }));
          return prev;
        }
        return { kind: "failed", workspace: ws, code };
      });
    }
  }, [host, connected]);

  // Keep the shell's workspace role gate in sync whenever the active session's shops change (never while shut).
  useEffect(() => {
    if (sessionPhase !== "active" || scope.pending) return;
    // Ensures non-owner downgrades and other-workspace role changes reach the shell; failures stay uncached in host.ts.
    void syncDisputeRoles(host, storeState.shops, connected).catch(() => undefined);
  }, [host, storeState.shops, connected, sessionPhase, scope.pending]);

  useEffect(() => {
    scopeGen.current += 1;
    loadGen.current += 1;
    lastHandledOpenSeqRef.current = 0;
    mutationOpRef.current += 1;
    mutationBusyRef.current = false;
    setSelectedId(null);
    setFilter("all");
    setEditing(null);
    setPendingOpen(null);
    setFormError(null);
    setConfirmDelete(null);
    setNotice(null);
    setError(null);
    setReadError(null);
    setBusy(false);
    if (sessionPhase === "shut") {
      setLoadState({ kind: "signed_out" });
      return;
    }
    if (sessionPhase === "awaiting_shops" || scope.pending) {
      setLoadState({ kind: "loading" });
      return;
    }
    if (!scope.owner) {
      setLoadState({ kind: "owner_only" });
      return;
    }
    setLoadState({ kind: "loading" });
    void load();
  }, [sessionPhase, scope.workspace, scope.owner, scope.pending, load]);

  // React to notification clicks, reminder data updates, and deliberate sign-out.
  useEffect(() => {
    const offSelect = onDisputeSelectionRequest(() => {
      if (isDisputeSessionShut()) return;
      const ws = scopeRef.current.workspace;
      if (!scopeRef.current.owner || scopeRef.current.pending) return;
      const targetId = consumeNotificationCaseSelection(ws);
      if (!targetId) return;
      const ready = loadStateRef.current.kind === "ready" ? loadStateRef.current : null;
      const target = ready?.cases.find((c) => c.id === targetId);
      if (editingRef.current !== null) {
        // Keep the half-typed draft intact and offer to open the case instead.
        setPendingOpen({ id: targetId, orderNumber: target?.orderNumber ?? targetId });
      } else {
        setSelectedId(targetId);
      }
    });
    const offData = onDisputeDataChanged(() => {
      if (isDisputeSessionShut()) return;
      if (!scopeRef.current.owner || scopeRef.current.pending) return;
      void load();
    });
    const offSignOut = onDisputeSignOut(() => {
      // Immediately clear every case, damaged item, and typed draft from memory/DOM without re-reading disk.
      scopeGen.current += 1;
      loadGen.current += 1;
      setSelectedId(null);
      setFilter("all");
      setEditing(null);
      setPendingOpen(null);
      setFormError(null);
      setConfirmDelete(null);
      setNotice(null);
      setError(null);
      setReadError(null);
      setBusy(false);
      setLoadState({ kind: "signed_out" });
    });
    return () => {
      scopeGen.current += 1;
      loadGen.current += 1;
      offSelect();
      offData();
      offSignOut();
    };
  }, [load]);

  const handleStartNew = () => {
    if (isDisputeSessionShut() || !scopeRef.current.owner || scopeRef.current.pending || busy) return;
    if (loadStateRef.current.kind !== "ready") return;
    setConfirmDelete(null);
    setPendingOpen(null);
    setFormError(null);
    setError(null);
    setNotice(null);
    setEditing(emptyDraft());
  };

  const handleStartEdit = (item: DisputeCase) => {
    if (isDisputeSessionShut() || !scopeRef.current.owner || scopeRef.current.pending || busy) return;
    setConfirmDelete(null);
    setPendingOpen(null);
    setFormError(null);
    setError(null);
    setNotice(null);
    setEditing(draftFromCase(item));
  };

  const handleCancelForm = () => {
    restoreFocusSelector.current = editing?.id ? '[data-testid="dispute-edit"]' : '[data-testid="dispute-new"]';
    setEditing(null);
    setPendingOpen(null);
    setFormError(null);
  };

  const handleSelectRow = (id: string | null) => {
    if (id !== null && editing !== null) {
      const ready = loadState.kind === "ready" ? loadState : null;
      const target = ready?.cases.find((c) => c.id === id);
      setPendingOpen({ id, orderNumber: target?.orderNumber ?? id });
      return;
    }
    setEditing(null);
    setPendingOpen(null);
    setFormError(null);
    setConfirmDelete(null);
    setSelectedId(id);
  };

  const handleSubmitForm = async () => {
    if (!editing || mutationBusyRef.current || busy || isDisputeSessionShut()) return;
    const cur = scopeRef.current;
    if (!cur.owner || cur.pending) {
      setFormError(t("dispute.err.ownerOnly"));
      return;
    }
    const validated = validateDraft(editing);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }
    const opId = ++mutationOpRef.current;
    mutationBusyRef.current = true;
    const gen = scopeGen.current;
    const epochAtStart = disputeSessionEpoch();
    const ws = cur.workspace;
    const stale = () =>
      gen !== scopeGen.current ||
      epochAtStart !== disputeSessionEpoch() ||
      isDisputeSessionShut() ||
      scopeRef.current.workspace !== ws ||
      !scopeRef.current.owner;
    setBusy(true);
    setFormError(null);
    setError(null);
    setNotice(null);
    try {
      try {
        await syncDisputeRoles(host, shopsRef.current, connected);
      } catch {
        if (stale()) return;
        setFormError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const saved = await host.save(ws, "owner", validated.input);
      if (stale()) return;
      // Insert or replace the saved case locally before closing the form so a failed follow-up read still shows it.
      setLoadState((prev) => {
        if (prev.kind !== "ready") return { kind: "ready", workspace: ws, cases: [saved], damaged: [] };
        const idx = prev.cases.findIndex((c) => c.id === saved.id);
        const nextCases = idx >= 0 ? prev.cases.map((c, i) => (i === idx ? saved : c)) : [...prev.cases, saved];
        return { ...prev, cases: nextCases };
      });
      setEditing(null);
      setPendingOpen(null);
      setSelectedId(saved.id);
      setNotice(t("dispute.saved"));
      await load();
      if (!stale()) triggerDisputeReminderCheck();
      requestAnimationFrame(() => {
        focusIfLost(document.querySelector<HTMLElement>(`[data-testid="dispute-row"][data-case-id="${CSS.escape(saved.id)}"]`));
      });
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      if (code === "owner_only") setFormError(t("dispute.err.ownerOnly"));
      else if (code === "damaged_case") setFormError(t("dispute.err.damaged"));
      else if (code === "too_many_entries") setFormError(t("dispute.err.tooManyEntries"));
      else setFormError(t("dispute.err.saveFailed", { code }));
    } finally {
      if (mutationOpRef.current === opId) {
        mutationBusyRef.current = false;
        if (gen === scopeGen.current && epochAtStart === disputeSessionEpoch()) setBusy(false);
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete || mutationBusyRef.current || busy || isDisputeSessionShut()) return;
    const cur = scopeRef.current;
    if (!cur.owner || cur.pending) {
      setError(t("dispute.err.ownerOnly"));
      return;
    }
    const opId = ++mutationOpRef.current;
    mutationBusyRef.current = true;
    const gen = scopeGen.current;
    const epochAtStart = disputeSessionEpoch();
    const ws = cur.workspace;
    const targetId = confirmDelete.id;
    const stale = () =>
      gen !== scopeGen.current ||
      epochAtStart !== disputeSessionEpoch() ||
      isDisputeSessionShut() ||
      scopeRef.current.workspace !== ws ||
      !scopeRef.current.owner;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await syncDisputeRoles(host, shopsRef.current, connected);
      } catch {
        if (stale()) return;
        setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      await host.delete(ws, "owner", targetId);
      if (stale()) return;
      // Remove the deleted entry locally first so a subsequent read failure never leaves a deleted case visible.
      setLoadState((prev) =>
        prev.kind === "ready"
          ? {
              ...prev,
              cases: prev.cases.filter((c) => c.id !== targetId),
              damaged: prev.damaged.filter((d) => d.id !== targetId),
            }
          : prev,
      );
      setConfirmDelete(null);
      setSelectedId((prev) => (prev === targetId ? null : prev));
      setNotice(t("dispute.deleted"));
      await load();
      requestAnimationFrame(() => {
        const nextRow = document.querySelector<HTMLElement>('[data-testid="dispute-row"][tabindex="0"]');
        const fallback = document.querySelector<HTMLElement>('[data-testid="dispute-new"]');
        focusIfLost(nextRow ?? fallback);
      });
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(t("dispute.err.deleteFailed", { code }));
      // Re-read after a failed delete so the screen reflects the true disk state.
      void load();
    } finally {
      if (mutationOpRef.current === opId) {
        mutationBusyRef.current = false;
        if (gen === scopeGen.current && epochAtStart === disputeSessionEpoch()) setBusy(false);
      }
    }
  };

  const handleCancelDelete = () => {
    const prev = confirmDelete;
    if (prev?.damaged) {
      restoreFocusSelector.current = `[data-testid="dispute-damaged-row"][data-case-id="${CSS.escape(prev.id)}"] [data-testid="dispute-damaged-delete"]`;
    }
    setConfirmDelete(null);
  };

  // Report live workspace-keyed status and cases upward to the Online sellers overview hub.
  useEffect(() => {
    if (!onCasesSnapshot) return;
    if (loadState.kind === "owner_only" || loadState.kind === "signed_out") {
      onCasesSnapshot(null);
      return;
    }
    if (loadState.kind === "loading" || (loadState.workspace !== undefined && loadState.workspace !== scope.workspace)) {
      onCasesSnapshot({ workspace: scope.workspace, status: "loading", cases: [] });
      return;
    }
    if (loadState.kind === "failed") {
      onCasesSnapshot({ workspace: scope.workspace, status: "error", cases: [] });
      return;
    }
    const hasOpenCases = loadState.cases.some((c) => c.outcome === "open");
    if ((loadState.damaged.length > 0 && !hasOpenCases) || (readError !== null && loadState.cases.length === 0)) {
      onCasesSnapshot({ workspace: scope.workspace, status: "error", cases: loadState.cases });
      return;
    }
    onCasesSnapshot({ workspace: scope.workspace, status: "ready", cases: loadState.cases });
  }, [loadState, readError, scope.workspace, onCasesSnapshot]);

  // Honor explicit "Open case" jumps from the Online sellers hub urgent banner strictly once per seq.
  useEffect(() => {
    if (!openCaseRequest) {
      lastHandledOpenSeqRef.current = 0;
      return;
    }
    if (openCaseRequest.seq <= lastHandledOpenSeqRef.current) return;
    if (loadState.kind !== "ready") return;
    if (loadState.workspace !== undefined && loadState.workspace !== scope.workspace) return;
    const target = loadState.cases.find((c) => c.id === openCaseRequest.id);
    lastHandledOpenSeqRef.current = openCaseRequest.seq;
    if (!target) return;
    if (editingRef.current !== null) {
      setPendingOpen({ id: target.id, orderNumber: target.orderNumber });
    } else {
      setFilter("all");
      setSelectedId(target.id);
    }
  }, [openCaseRequest, loadState, scope.workspace]);

  const handleQuickOutcome = async (item: DisputeCase, nextOutcome: DisputeOutcome) => {
    if (mutationBusyRef.current || busy || isDisputeSessionShut()) return;
    const cur = scopeRef.current;
    if (!cur.owner || cur.pending) {
      setError(t("dispute.err.ownerOnly"));
      return;
    }
    const opId = ++mutationOpRef.current;
    mutationBusyRef.current = true;
    const gen = scopeGen.current;
    const epochAtStart = disputeSessionEpoch();
    const ws = cur.workspace;
    const stale = () =>
      gen !== scopeGen.current ||
      epochAtStart !== disputeSessionEpoch() ||
      isDisputeSessionShut() ||
      scopeRef.current.workspace !== ws ||
      !scopeRef.current.owner;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await syncDisputeRoles(host, shopsRef.current, connected);
      } catch {
        if (stale()) return;
        setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const saved = await host.save(ws, "owner", {
        id: item.id,
        marketplace: item.marketplace,
        step: item.step,
        orderNumber: item.orderNumber,
        reason: item.reason,
        requestAt: item.requestAt,
        noticeAt: item.noticeAt,
        refundAt: item.refundAt,
        returnSentAt: item.returnSentAt,
        returnArrivedAt: item.returnArrivedAt,
        staffAskedAt: item.staffAskedAt,
        manualDeadline: item.manualDeadline,
        outcome: nextOutcome,
        outcomeAt: nextOutcome === "open" || nextOutcome === "sent_waiting" ? null : item.outcomeAt,
        amountSatang: item.amountSatang,
        notes: item.notes,
        tickedFacts: item.tickedFacts,
        factValues: item.factValues,
      });
      if (stale()) return;
      setLoadState((prev) =>
        prev.kind === "ready"
          ? { ...prev, cases: prev.cases.map((c) => (c.id === saved.id ? saved : c)) }
          : prev,
      );
      setNotice(t("dispute.saved"));
      await load();
      if (!stale()) {
        triggerDisputeReminderCheck();
        const nextToggleSel =
          nextOutcome === "sent_waiting" ? '[data-testid="dispute-reopen"]' : '[data-testid="dispute-mark-sent"]';
        requestAnimationFrame(() => {
          if (stale()) return;
          focusIfLost(
            document.querySelector<HTMLElement>(nextToggleSel) ??
              document.querySelector<HTMLElement>('[data-testid="dispute-edit"]'),
          );
        });
      }
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(code === "owner_only" ? t("dispute.err.ownerOnly") : t("dispute.err.saveFailed", { code }));
    } finally {
      if (mutationOpRef.current === opId) {
        mutationBusyRef.current = false;
        if (gen === scopeGen.current && epochAtStart === disputeSessionEpoch()) setBusy(false);
      }
    }
  };

  const handleCaseUpdated = useCallback((updated: DisputeCase) => {
    setLoadState((prev) =>
      prev.kind === "ready"
        ? {
            ...prev,
            cases: prev.cases.map((c) => (c.id === updated.id ? updated : c)),
          }
        : prev,
    );
  }, []);

  const defaultRenderPolishSlot = useCallback(
    (args: PolishSlotArgs) => <PolishControl {...args} />,
    [],
  );

  const syncOwnerRoles = useCallback(
    () => syncDisputeRoles(host, shopsRef.current, connected),
    [host, connected],
  );

  const checkLiveOwner = useCallback(
    () => scopeRef.current.owner && !scopeRef.current.pending && scopeRef.current.workspace === scope.workspace,
    [scope.workspace],
  );

  const defaultRenderCaseExtra = useCallback(
    (item: DisputeCase) => (
      <EvidencePanel
        workspace={scope.workspace}
        item={item}
        host={host}
        nowMs={nowMs}
        onCaseUpdated={handleCaseUpdated}
        syncRoles={syncOwnerRoles}
        isOwner={checkLiveOwner}
        renderPolishSlot={renderPolishSlot ?? defaultRenderPolishSlot}
      />
    ),
    [scope.workspace, host, nowMs, handleCaseUpdated, syncOwnerRoles, checkLiveOwner, renderPolishSlot, defaultRenderPolishSlot],
  );

  return (
    <DisputesView
      state={loadState}
      selectedId={selectedId}
      editing={editing}
      pendingOpen={pendingOpen}
      formError={formError}
      busy={busy}
      notice={notice}
      error={error ?? readError}
      confirmDelete={confirmDelete}
      nowMs={nowMs}
      onSelect={handleSelectRow}
      onStartNew={handleStartNew}
      onStartEdit={handleStartEdit}
      onChangeDraft={(patch) => setEditing((prev) => (prev ? { ...prev, ...patch } : prev))}
      onSubmitForm={() => void handleSubmitForm()}
      onCancelForm={handleCancelForm}
      onConfirmSwitchDraft={() => {
        if (!pendingOpen) return;
        const targetId = pendingOpen.id;
        setEditing(null);
        setPendingOpen(null);
        setFormError(null);
        setConfirmDelete(null);
        setSelectedId(targetId);
      }}
      onDismissSwitchDraft={() => setPendingOpen(null)}
      onAskDelete={(target) => {
        setError(null);
        setNotice(null);
        setConfirmDelete(target);
      }}
      onConfirmDelete={() => void handleConfirmDelete()}
      onCancelDelete={handleCancelDelete}
      onRetry={() => {
        setError(null);
        setReadError(null);
        setLoadState({ kind: "loading" });
        void load();
      }}
      onQuickOutcome={(item, nextOutcome) => void handleQuickOutcome(item, nextOutcome)}
      filter={filter}
      onFilterChange={setFilter}
      searchQuery={searchQuery}
      renderCaseExtra={renderCaseExtra ?? defaultRenderCaseExtra}
    />
  );
}
