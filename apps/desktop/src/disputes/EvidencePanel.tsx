// Evidence pack checklist, fact checkboxes, deterministic Thai statement, and 90-day retention prompt (item 391, S5).
//
// Security and privacy guarantees:
// - Files are picked strictly via the shell's OS file dialog (`host.pickEvidence`); this component never names or
//   receives a filesystem path or an original source filename, and renders zero thumbnails or `<img>` tags.
// - Checks only file open/size/clip duration; never claims a file proves anything. Missing items never block.
// - Statement is built deterministically from ticked facts and attached files only (`buildThaiStatement`); unticked
//   facts cannot appear, and case `orderNumber`/`notes` never enter the statement.
// - 90 days after a case ends, asks before deleting evidence files; never deletes files unasked.
// - End actions are strictly Copy the statement and Open the folder (no send action, nothing touches approvals).
import { Banner, Button, Tag } from "@manut/ui-kit";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { t, type Key } from "../i18n";
import { focusIfLost } from "../lib/focusLost";
import { runtimeKind, startedRuntime } from "../runtime";
import { getStore } from "../state/store";
import {
  checklistProgress,
  formatClipDuration,
  formatFileSize,
  needsRetentionPrompt,
} from "./evidence";
import {
  disputeSessionEpoch,
  disputeSessionPhase,
  isDisputeSessionShut,
  onDisputeSessionChange,
  syncDisputeRoles,
  type DisputesHost,
} from "./host";
import { onDisputeSignOut } from "./reminders";
import { ATTACHMENT_MENTION_FACTS, buildThaiStatement, REASON_FACTS, type FactNumericField } from "./statement";
import type { DisputeCase, EvidenceSlot, FactId, FactValues } from "./types";

export interface PolishSlotArgs {
  item: DisputeCase;
  baseStatement: string;
  factSentences: readonly string[];
  fileSentences: readonly string[];
  hasContent: boolean;
  polishedText: string | null;
  onApplyPolished: (text: string) => void;
  onResetPolished: () => void;
}

export interface EvidencePanelProps {
  workspace: string;
  item: DisputeCase;
  host: DisputesHost;
  nowMs: number;
  onCaseUpdated: (updated: DisputeCase) => void;
  /** Synchronizes workspace roles before any S5 shell call; failures block the action and surface a retry message. */
  syncRoles?: () => Promise<void>;
  /** Extension slot for optional own-key wording polish (Commit 2 of S5). */
  renderPolishSlot?: (args: PolishSlotArgs) => ReactNode;
}

function evidenceErrorWords(code: string): string {
  switch (code) {
    case "file_too_large":
      return t("dispute.ev.err.fileTooLarge");
    case "case_too_large":
      return t("dispute.ev.err.caseTooLarge");
    case "too_many_files":
      return t("dispute.ev.err.tooManyFiles");
    case "symlink_refused":
      return t("dispute.ev.err.symlink");
    case "not_a_file":
      return t("dispute.ev.err.notAFile");
    case "bad_file_kind":
      return t("dispute.ev.err.badKind");
    case "empty_file":
      return t("dispute.ev.err.empty");
    case "owner_only":
      return t("dispute.err.ownerOnly");
    default:
      return t("dispute.ev.err.failed", { code });
  }
}

function parseOptionalInt(raw: string, min: number, max: number): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return "invalid";
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < min || n > max) return "invalid";
  return n;
}

function fieldBounds(field: FactNumericField): { min: number; max: number } {
  if (field === "sentWeightGrams") return { min: 1, max: 100_000 };
  if (field === "receivedWeightGrams") return { min: 0, max: 100_000 };
  if (field === "expectedQty") return { min: 1, max: 10_000 };
  return { min: 0, max: 10_000 };
}

function valuesToDraft(v: FactValues | undefined): Record<FactNumericField, string> {
  return {
    sentWeightGrams: v?.sentWeightGrams != null ? String(v.sentWeightGrams) : "",
    receivedWeightGrams: v?.receivedWeightGrams != null ? String(v.receivedWeightGrams) : "",
    expectedQty: v?.expectedQty != null ? String(v.expectedQty) : "",
    receivedQty: v?.receivedQty != null ? String(v.receivedQty) : "",
  };
}

function RetentionConfirmDialog({
  busy,
  onConfirm,
  onCancel,
}: {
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

  return (
    <div
      ref={boxRef}
      tabIndex={-1}
      className="art-ask"
      role="alertdialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-testid="dispute-retention-ask"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onCancel();
      }}
    >
      <b id={titleId}>{t("dispute.ret.confirmTitle")}</b>
      <p id={bodyId} className="art-warn">
        {t("dispute.ret.confirmBody")}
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
          testId="dispute-retention-yes"
        >
          {t("dispute.ret.confirmYes")}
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
          data-testid="dispute-retention-no"
        >
          {t("dispute.ret.confirmNo")}
        </button>
      </div>
    </div>
  );
}

export function EvidencePanel({
  workspace,
  item,
  host,
  nowMs,
  onCaseUpdated,
  syncRoles,
  renderPolishSlot,
}: EvidencePanelProps) {
  const sessionPhase = useSyncExternalStore(onDisputeSessionChange, disputeSessionPhase, disputeSessionPhase);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRetention, setConfirmRetention] = useState(false);
  const [polishedText, setPolishedText] = useState<string | null>(null);
  const [numDraft, setNumDraft] = useState<Record<FactNumericField, string>>(() => valuesToDraft(item.factValues));

  const genRef = useRef(0);
  const factSaveGenRef = useRef(0);
  const retentionAskBtnRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRet = useRef(false);

  const ensureSynced = useCallback((): Promise<void> => {
    if (isDisputeSessionShut()) return Promise.reject(new Error("signed_out"));
    if (syncRoles) return syncRoles();
    const state = getStore().getState();
    const connected = runtimeKind(startedRuntime()) === "http";
    return syncDisputeRoles(host, state.shops, connected);
  }, [syncRoles, host]);

  // Shut down immediately on sign-out or session suspension even if mounted standalone without DisputesSection.
  useEffect(() => {
    const clearAll = () => {
      genRef.current += 1;
      factSaveGenRef.current += 1;
      setBusy(false);
      setError(null);
      setNotice(null);
      setConfirmRetention(false);
      setPolishedText(null);
    };
    if (sessionPhase !== "active") {
      clearAll();
    }
    const offSignOut = onDisputeSignOut(clearAll);
    return () => {
      offSignOut();
    };
  }, [sessionPhase]);

  // Reset local transient state whenever the open case or workspace changes.
  useEffect(() => {
    genRef.current += 1;
    factSaveGenRef.current += 1;
    setBusy(false);
    setError(null);
    setNotice(null);
    setConfirmRetention(false);
    setPolishedText(null);
    setNumDraft(valuesToDraft(item.factValues));
    // Re-initialize numeric drafts only on workspace or case switch; value-level sync runs separately below.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, item.id]);

  // Sync numeric drafts only when the persisted values themselves actually change (not on a background list reload
  // with identical values), so a reminder refresh never wipes a half-typed number.
  const persistedValuesKey = JSON.stringify(valuesToDraft(item.factValues));
  useEffect(() => {
    setNumDraft(valuesToDraft(item.factValues));
    // Intentionally keyed by serialized values so identical object refreshes keep half-typed input intact.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [persistedValuesKey]);

  // Restore focus to the Delete evidence button when cancelling the 90-day retention confirm dialog.
  useEffect(() => {
    if (wasConfirmingRet.current && !confirmRetention) {
      focusIfLost(retentionAskBtnRef.current);
    }
    wasConfirmingRet.current = confirmRetention;
  }, [confirmRetention]);

  const progress = useMemo(() => checklistProgress(item.reason, item.evidence), [item.reason, item.evidence]);
  const facts = REASON_FACTS[item.reason];
  const tickedSet = useMemo(() => new Set<FactId>(item.tickedFacts ?? []), [item.tickedFacts]);
  const showRetention = needsRetentionPrompt(item, nowMs);

  // Build live Thai statement from persisted ticked facts + live valid numbers + attached evidence.
  const liveFactValues = useMemo<FactValues>(() => {
    const out: FactValues = { ...item.factValues };
    for (const field of ["sentWeightGrams", "receivedWeightGrams", "expectedQty", "receivedQty"] as const) {
      const { min, max } = fieldBounds(field);
      const parsed = parseOptionalInt(numDraft[field], min, max);
      if (parsed !== "invalid") out[field] = parsed;
    }
    return out;
  }, [item.factValues, numDraft]);

  const built = useMemo(
    () =>
      buildThaiStatement({
        reason: item.reason,
        tickedFacts: item.tickedFacts,
        factValues: liveFactValues,
        evidence: item.evidence,
      }),
    [item.reason, item.tickedFacts, liveFactValues, item.evidence],
  );

  // Clear any accepted polished text if the underlying deterministic statement changes (e.g. facts or files edited).
  const prevBaseRef = useRef(built.text);
  useEffect(() => {
    if (prevBaseRef.current !== built.text) {
      prevBaseRef.current = built.text;
      setPolishedText(null);
    }
  }, [built.text]);

  const activeStatement = polishedText ?? built.text;

  const handlePick = async (slot: EvidenceSlot) => {
    if (busy || isDisputeSessionShut()) return;
    const gen = genRef.current;
    const epoch = disputeSessionEpoch();
    const stale = () => gen !== genRef.current || epoch !== disputeSessionEpoch() || isDisputeSessionShut();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await ensureSynced();
      } catch {
        if (!stale()) setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const res = await host.pickEvidence(workspace, "owner", item.id, slot);
      if (stale()) return;
      if (res.status === "added") {
        onCaseUpdated(res.case);
        setNotice(t("dispute.ev.added"));
      }
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(evidenceErrorWords(code));
    } finally {
      if (gen === genRef.current && epoch === disputeSessionEpoch()) setBusy(false);
    }
  };

  const handleRemoveFile = async (fileId: string) => {
    if (busy || isDisputeSessionShut()) return;
    const gen = genRef.current;
    const epoch = disputeSessionEpoch();
    const stale = () => gen !== genRef.current || epoch !== disputeSessionEpoch() || isDisputeSessionShut();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await ensureSynced();
      } catch {
        if (!stale()) setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const updated = await host.removeEvidence(workspace, "owner", item.id, fileId);
      if (stale()) return;
      onCaseUpdated(updated);
      setNotice(t("dispute.ev.removed"));
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(evidenceErrorWords(code));
    } finally {
      if (gen === genRef.current && epoch === disputeSessionEpoch()) setBusy(false);
    }
  };

  const persistFacts = async (nextTicked: FactId[], nextValues: FactValues) => {
    if (isDisputeSessionShut()) return;
    const gen = genRef.current;
    const epoch = disputeSessionEpoch();
    const saveGen = ++factSaveGenRef.current;
    const stale = () =>
      gen !== genRef.current || saveGen !== factSaveGenRef.current || epoch !== disputeSessionEpoch() || isDisputeSessionShut();
    setError(null);
    setNotice(null);
    try {
      try {
        await ensureSynced();
      } catch {
        if (!stale()) setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const updated = await host.save(workspace, "owner", {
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
        outcome: item.outcome,
        outcomeAt: item.outcomeAt,
        amountSatang: item.amountSatang,
        notes: item.notes,
        tickedFacts: nextTicked,
        factValues: nextValues,
      });
      if (stale()) return;
      onCaseUpdated(updated);
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(t("dispute.err.saveFailed", { code }));
    }
  };

  const handleToggleFact = (factId: FactId, checked: boolean) => {
    if (busy || isDisputeSessionShut()) return;
    const cur = item.tickedFacts ?? [];
    const next: FactId[] = checked ? (cur.includes(factId) ? [...cur] : [...cur, factId]) : cur.filter((f) => f !== factId);
    void persistFacts(next, liveFactValues);
  };

  const handleCommitNumber = (field: FactNumericField) => {
    if (busy || isDisputeSessionShut()) return;
    const { min, max } = fieldBounds(field);
    const parsed = parseOptionalInt(numDraft[field], min, max);
    if (parsed === "invalid") {
      setError(t("dispute.ev.err.badNumber"));
      return;
    }
    const prevVal = item.factValues?.[field] ?? null;
    if (parsed === prevVal) return;
    const nextValues: FactValues = { ...item.factValues, [field]: parsed };
    void persistFacts(item.tickedFacts ?? [], nextValues);
  };

  const handleCopyStatement = async () => {
    if (!activeStatement || isDisputeSessionShut()) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(activeStatement);
      if (!isDisputeSessionShut()) setNotice(t("dispute.stmt.copied"));
    } catch {
      if (!isDisputeSessionShut()) setError(t("dispute.stmt.copyFailed"));
    }
  };

  const handleOpenFolder = async () => {
    if (busy || isDisputeSessionShut()) return;
    const gen = genRef.current;
    const epoch = disputeSessionEpoch();
    const stale = () => gen !== genRef.current || epoch !== disputeSessionEpoch() || isDisputeSessionShut();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await ensureSynced();
      } catch {
        if (!stale()) setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      await host.openCaseFolder(workspace, "owner", item.id);
      if (stale()) return;
      setNotice(t("dispute.ev.folderOpened"));
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(t("dispute.ev.openFolderFailed", { code }));
    } finally {
      if (gen === genRef.current && epoch === disputeSessionEpoch()) setBusy(false);
    }
  };

  const handleConfirmDeleteEvidence = async () => {
    if (busy || isDisputeSessionShut()) return;
    const gen = genRef.current;
    const epoch = disputeSessionEpoch();
    const stale = () => gen !== genRef.current || epoch !== disputeSessionEpoch() || isDisputeSessionShut();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await ensureSynced();
      } catch {
        if (!stale()) setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const updated = await host.deleteEvidenceFiles(workspace, "owner", item.id);
      if (stale()) return;
      setConfirmRetention(false);
      onCaseUpdated(updated);
      setNotice(t("dispute.ret.deleted"));
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(evidenceErrorWords(code));
    } finally {
      if (gen === genRef.current && epoch === disputeSessionEpoch()) setBusy(false);
    }
  };

  const handleDismissRetention = async () => {
    if (busy || isDisputeSessionShut()) return;
    const gen = genRef.current;
    const epoch = disputeSessionEpoch();
    const stale = () => gen !== genRef.current || epoch !== disputeSessionEpoch() || isDisputeSessionShut();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      try {
        await ensureSynced();
      } catch {
        if (!stale()) setError(t("dispute.err.roleSyncFailed"));
        return;
      }
      if (stale()) return;
      const updated = await host.dismissRetention(workspace, "owner", item.id);
      if (stale()) return;
      setConfirmRetention(false);
      onCaseUpdated(updated);
    } catch (e) {
      if (stale()) return;
      const code = e instanceof Error ? e.message : "io_failed";
      setError(evidenceErrorWords(code));
    } finally {
      if (gen === genRef.current && epoch === disputeSessionEpoch()) setBusy(false);
    }
  };

  if (sessionPhase !== "active") return null;

  return (
    <div className="dispute-ev" data-testid="dispute-evidence-panel" data-case-id={item.id}>
      {showRetention && (
        <div className="dispute-col" data-testid="dispute-retention-prompt">
          <Banner tone="warn" testId="dispute-retention-banner">
            {t("dispute.ret.banner")}
          </Banner>
          {!confirmRetention ? (
            <div className="art-btns">
              <button
                ref={retentionAskBtnRef}
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => setConfirmRetention(true)}
                data-testid="dispute-retention-delete"
              >
                {t("dispute.ret.deleteFiles")}
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => void handleDismissRetention()}
                data-testid="dispute-retention-keep"
              >
                {t("dispute.ret.keepFiles")}
              </button>
            </div>
          ) : (
            <RetentionConfirmDialog
              busy={busy}
              onConfirm={() => void handleConfirmDeleteEvidence()}
              onCancel={() => setConfirmRetention(false)}
            />
          )}
        </div>
      )}

      <div className="dispute-ev-head">
        <h4 className="dispute-ev-title">{t("dispute.ev.heading")}</h4>
        <Tag
          tone={progress.missingCount === 0 ? "ok" : "wait"}
          testId="dispute-ev-summary-tag"
        >
          {progress.missingCount === 0
            ? t("dispute.ev.allAttached", { n: progress.attachedCount })
            : t("dispute.ev.missingCount", { missing: progress.missingCount, total: progress.totalSlots })}
        </Tag>
      </div>

      <p className="dispute-note" data-testid="dispute-ev-privacy">
        {t("dispute.ev.privacyNote")}
      </p>

      {error && (
        <p className="art-msg err" role="alert" data-testid="dispute-ev-error">
          {error}
        </p>
      )}
      {notice && (
        <p className="art-msg ok" role="status" data-testid="dispute-ev-notice">
          {notice}
        </p>
      )}

      <ul className="dispute-ev-list" data-testid="dispute-ev-checklist">
        {progress.items.map((slotRow) => (
          <li
            key={slotRow.slot}
            className="dispute-ev-slot"
            data-testid="dispute-ev-slot"
            data-slot={slotRow.slot}
            data-missing={slotRow.missing ? "true" : "false"}
          >
            <div className="dispute-ev-slot-top">
              <div className="dispute-ev-slot-label">
                <span>{t(`dispute.slot.${slotRow.slot}` as Key)}</span>
                <Tag tone={slotRow.missing ? "wait" : "ok"} testId={`dispute-ev-slot-tag-${slotRow.slot}`}>
                  {slotRow.missing ? t("dispute.ev.missing") : t("dispute.ev.attached", { n: slotRow.files.length })}
                </Tag>
              </div>
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => void handlePick(slotRow.slot)}
                data-testid={`dispute-ev-add-${slotRow.slot}`}
              >
                {t("dispute.ev.addFile")}
              </button>
            </div>

            {slotRow.files.length > 0 && (
              <ul className="dispute-ev-files">
                {slotRow.files.map((f) => (
                  <li key={f.id} className="dispute-ev-file" data-testid="dispute-ev-file" data-file-id={f.id}>
                    <div className="dispute-ev-file-info">
                      <span className="dispute-ev-file-name" data-testid="dispute-ev-file-name">
                        {f.storedName}
                      </span>
                      <span className="dispute-sub" data-testid="dispute-ev-file-meta">
                        {f.durationSec !== null
                          ? t("dispute.ev.fileMetaClip", {
                              size: formatFileSize(f.sizeBytes),
                              duration: formatClipDuration(f.durationSec),
                              hash: f.sha256.slice(0, 12),
                            })
                          : t("dispute.ev.fileMeta", {
                              size: formatFileSize(f.sizeBytes),
                              hash: f.sha256.slice(0, 12),
                            })}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy}
                      onClick={() => void handleRemoveFile(f.id)}
                      data-testid={`dispute-ev-remove-${f.id}`}
                    >
                      {t("dispute.ev.remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>

      {progress.extraFiles.length > 0 && (
        <div className="dispute-col" data-testid="dispute-ev-extra">
          <span className="dispute-sub">{t("dispute.ev.otherFiles")}</span>
          <ul className="dispute-ev-files">
            {progress.extraFiles.map((f) => (
              <li key={f.id} className="dispute-ev-file" data-testid="dispute-ev-file" data-file-id={f.id}>
                <div className="dispute-ev-file-info">
                  <span className="dispute-ev-file-name">{f.storedName}</span>
                  <span className="dispute-sub">
                    {t("dispute.ev.fileMeta", {
                      size: formatFileSize(f.sizeBytes),
                      hash: f.sha256.slice(0, 12),
                    })}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => void handleRemoveFile(f.id)}
                >
                  {t("dispute.ev.remove")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="dispute-ev-section" data-testid="dispute-facts-section">
        <h4 className="dispute-ev-title">{t("dispute.facts.heading")}</h4>
        <p className="dispute-note">{t("dispute.facts.hint")}</p>
        <ul className="dispute-facts-list">
          {facts.map((fact) => {
            const checked = tickedSet.has(fact.id);
            const inputId = `dispute-fact-${item.id}-${fact.id}`;
            return (
              <li key={fact.id} className="dispute-fact-item">
                <label className="dispute-fact-label" htmlFor={inputId}>
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    data-testid={`dispute-fact-${fact.id}`}
                    onChange={(e) => handleToggleFact(fact.id, e.target.checked)}
                  />
                  <span>{t(`dispute.fact.${fact.id}` as Key)}</span>
                </label>
                {checked && ATTACHMENT_MENTION_FACTS.has(fact.id) && progress.attachedCount === 0 && (
                  <p className="dispute-warn" data-testid={`dispute-fact-nofile-${fact.id}`}>
                    {t("dispute.facts.noFileWarn")}
                  </p>
                )}
                {checked && fact.numericFields && (
                  <div className="dispute-fact-nums">
                    {fact.numericFields.map((nf) => {
                      const numId = `dispute-num-${item.id}-${nf}`;
                      return (
                        <div key={nf} className="dispute-field">
                          <label htmlFor={numId}>{t(`dispute.factNum.${nf}` as Key)}</label>
                          <input
                            id={numId}
                            type="text"
                            inputMode="numeric"
                            value={numDraft[nf]}
                            disabled={busy}
                            data-testid={`dispute-fact-num-${nf}`}
                            onChange={(e) => setNumDraft((prev) => ({ ...prev, [nf]: e.target.value }))}
                            onBlur={() => handleCommitNumber(nf)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleCommitNumber(nf);
                              }
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="dispute-ev-section" data-testid="dispute-statement-section">
        <div className="dispute-ev-head">
          <h4 className="dispute-ev-title">{t("dispute.stmt.heading")}</h4>
          {polishedText && <Tag tone="ok" testId="dispute-stmt-polished-tag">{t("dispute.stmt.polishedTag")}</Tag>}
        </div>
        <p className="dispute-note">{t("dispute.stmt.hint")}</p>

        {built.hasContent ? (
          <>
            <pre className="dispute-stmt-box" data-testid="dispute-statement-text">
              {activeStatement}
            </pre>
            {polishedText && (
              <p className="dispute-warn" data-testid="dispute-stmt-check-note">
                {t("dispute.stmt.checkPolished")}
              </p>
            )}
          </>
        ) : (
          <p className="dispute-note" data-testid="dispute-statement-empty">
            {t("dispute.stmt.empty")}
          </p>
        )}

        {renderPolishSlot?.({
          item,
          baseStatement: built.text,
          factSentences: built.factSentences,
          fileSentences: built.fileSentences,
          hasContent: built.hasContent,
          polishedText,
          onApplyPolished: (text) => setPolishedText(text),
          onResetPolished: () => setPolishedText(null),
        })}

        <div className="art-btns">
          <button
            type="button"
            className="btn dark"
            disabled={!built.hasContent || busy}
            onClick={() => void handleCopyStatement()}
            data-testid="dispute-copy-statement"
          >
            {t("dispute.stmt.copy")}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void handleOpenFolder()}
            data-testid="dispute-open-folder"
          >
            {t("dispute.ev.openFolder")}
          </button>
        </div>
      </div>
    </div>
  );
}
