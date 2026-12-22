// Unsent review batch preview and revision-bound anchor resolution UI (UX E04, #1118).
// Shows target destination, scope refusals, local-only (zero public PR comments) assurance,
// individual note removal, batch cancellation, single-batch send with error recovery,
// and explicit human confirmation for moved or missing anchors after a revision.
import { useEffect, useRef, useState } from "react";
import { Banner, Button, Tag } from "@manut/ui-kit";
import { atText, refusalWords, type Scope } from "../chat/box/carry";
import { t } from "../i18n";
import { getSessions } from "../sessions/sessions";
import { Icon } from "../ui/icons";
import {
  buildBatchPreview,
  cancelReviewBatch,
  confirmMovedAnchor,
  removeReviewNote,
  resolveReviewNote,
  sendReviewBatch,
  useReviewNotes,
  visualAnchorLabel,
  type ReviewBatchPreview,
  type ReviewNote,
} from "./reviewNotes";
import "./reviewNotes.css";

export interface ReviewNotesBatchViewProps {
  preview: ReviewBatchPreview;
  sending?: boolean;
  error?: string | null;
  statusMessage?: string | null;
  onRemove: (noteId: string) => void;
  onCancel: () => void;
  onSend: () => void;
  onConfirmMoved: (noteId: string) => void;
  onResolve: (noteId: string) => void;
}

function anchorLabel(note: ReviewNote): string {
  if (note.at) return atText(note.at);
  if (note.visualAnchor) return visualAnchorLabel(note.visualAnchor);
  return note.kind === "visual" ? t("diff.notes.kindVisual") : t("diff.notes.kindCode");
}

function suggestedLabel(note: ReviewNote): string | null {
  if (note.suggestedAt) return atText(note.suggestedAt);
  if (note.suggestedVisual) return visualAnchorLabel(note.suggestedVisual);
  return null;
}

export function ReviewNotesBatchView({
  preview,
  sending = false,
  error = null,
  statusMessage = null,
  onRemove,
  onCancel,
  onSend,
  onConfirmMoved,
  onResolve,
}: ReviewNotesBatchViewProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const items: { note: ReviewNote; refusedReason: "shop" | "account" | null }[] = [];
  const seen = new Set<string>();
  for (const note of preview.included) {
    seen.add(note.id);
    items.push({ note, refusedReason: null });
  }
  for (const r of preview.refused) {
    if (seen.has(r.note.id)) continue;
    seen.add(r.note.id);
    items.push({ note: r.note, refusedReason: r.reason });
  }
  for (const note of preview.unresolved) {
    if (seen.has(note.id)) continue;
    seen.add(note.id);
    items.push({ note, refusedReason: null });
  }

  if (!items.length && !statusMessage && !error) return null;

  const focusNeighbour = (noteId: string) => {
    const root = rootRef.current;
    if (!root) return;
    const item = root.querySelector<HTMLElement>(`[data-note-id="${noteId}"]`);
    const neighbour = (item?.nextElementSibling ?? item?.previousElementSibling) as HTMLElement | null;
    const nextBtn = neighbour?.querySelector<HTMLElement>('[data-testid="review-note-remove"]');
    if (nextBtn) nextBtn.focus();
    else root.focus();
  };

  return (
    <section
      ref={rootRef}
      tabIndex={-1}
      className="rnb"
      aria-label={t("diff.notes.title")}
      data-testid="review-notes-batch"
      data-rev={preview.currentRev}
    >
      <div className="rnb-head">
        <h2 className="rnb-title">{t("diff.notes.title")}</h2>
        <span className="rnb-rev" data-testid="review-batch-rev">
          {preview.currentRev}
        </span>
        {preview.staleCount > 0 && (
          <Tag tone="wait" testId="review-batch-stale-count">
            {t("diff.notes.unresolvedCount", { n: preview.staleCount })}
          </Tag>
        )}
      </div>

      <div className="rnb-meta" data-testid="review-batch-target">
        <span>{t("diff.notes.target", { target: preview.targetLabel })}</span>
        <span>{t("diff.notes.queued", { n: preview.included.length })}</span>
      </div>

      <p className="vh" role="status" data-testid="review-batch-live">
        {statusMessage ?? ""}
      </p>

      {error && (
        <Banner tone="bad" icon={<Icon name="circle-alert" />} say={error} testId="review-batch-error">
          {error}
        </Banner>
      )}

      {preview.refused.length > 0 && (
        <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="review-batch-refused">
          {t("diff.notes.scopeRefused", { n: preview.refused.length })}
        </Banner>
      )}

      <ul className="rnb-list" aria-label={t("diff.notes.list")}>
        {items.map(({ note, refusedReason }) => {
          const suggested = suggestedLabel(note);
          const tone =
            note.anchorStatus === "moved" ? "wait" : note.anchorStatus === "missing" ? "bad" : note.sent ? "ok" : "idle";
          const statusLabel =
            note.anchorStatus === "moved"
              ? t("diff.notes.statusMoved")
              : note.anchorStatus === "missing"
                ? t("diff.notes.statusMissing")
                : note.sent
                  ? t("diff.notes.statusSent")
                  : t("diff.notes.statusValid");
          return (
            <li
              key={note.id}
              className="rnb-item"
              data-testid="review-note-item"
              data-note-id={note.id}
              data-status={note.anchorStatus}
              data-refused={refusedReason ? "true" : undefined}
            >
              <div className="rnb-row">
                <span className="rnb-anchor">{anchorLabel(note)}</span>
                <span className="rnb-rev">{note.anchorRev}</span>
                <Tag tone={tone} testId="review-note-status">
                  {statusLabel}
                </Tag>
                {refusedReason && (
                  <Tag tone="bad" testId="review-note-refused">
                    {refusalWords(refusedReason)}
                  </Tag>
                )}
              </div>
              {note.note && <p className="rnb-note">{note.note}</p>}
              <pre className="rnb-quote">{note.quote}</pre>
              {note.anchorStatus === "moved" && suggested && (
                <p className="rnb-shift" data-testid="review-note-suggested">
                  {t("diff.notes.movedHint", { from: anchorLabel(note), to: suggested })}
                </p>
              )}
              {note.anchorStatus === "missing" && (
                <p className="rnb-shift" data-testid="review-note-missing">
                  {t("diff.notes.missingHint")}
                </p>
              )}
              <div className="rnb-item-acts">
                {note.anchorStatus === "moved" && suggested && (
                  <Button
                    kind="secondary"
                    onClick={() => onConfirmMoved(note.id)}
                    testId="review-note-confirm"
                  >
                    {t("diff.notes.confirmLocation")}
                  </Button>
                )}
                {(note.anchorStatus !== "valid" || note.sent) && !note.resolved && (
                  <Button
                    kind="quiet"
                    onClick={() => onResolve(note.id)}
                    testId="review-note-resolve"
                  >
                    {t("diff.notes.resolve")}
                  </Button>
                )}
                <Button
                  kind="quiet"
                  onClick={() => {
                    focusNeighbour(note.id);
                    onRemove(note.id);
                  }}
                  testId="review-note-remove"
                >
                  {t("diff.notes.remove")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="rnb-foot">
        <p className="rnb-local" data-testid="review-batch-local">
          {t("diff.notes.localOnly")}
        </p>
        <div className="rnb-acts">
          <Button
            kind="quiet"
            disabled={sending || (preview.included.length === 0 && preview.refused.length === 0)}
            onClick={onCancel}
            testId="review-batch-cancel"
          >
            {t("diff.notes.cancel")}
          </Button>
          <Button
            kind="primary"
            disabled={preview.included.length === 0}
            busy={sending}
            busyLabel={t("diff.notes.sending")}
            onClick={onSend}
            testId="review-batch-send"
          >
            {t("diff.notes.sendBatch", { n: preview.included.length })}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Connected unsent batch and revision-anchor tray for a lane's pane. */
export function ReviewNotesBatch({
  chatKey,
  targetLabel,
  targetScope,
  currentRev,
}: {
  chatKey: string;
  targetLabel: string;
  targetScope: Scope;
  currentRev: string;
}) {
  const notes = useReviewNotes(chatKey);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // Generation counter guards late send resolutions after switching lanes or unmounting (CodeRabbit rule 1).
  const sendGenRef = useRef(0);
  useEffect(() => {
    sendGenRef.current += 1;
    setSending(false);
    setError(null);
    setStatusMessage(null);
    return () => {
      sendGenRef.current += 1;
    };
  }, [chatKey]);

  const preview = buildBatchPreview(notes, chatKey, targetLabel, targetScope, currentRev);
  if (!preview.included.length && !preview.refused.length && !preview.unresolved.length && !error) {
    return null;
  }

  const handleSend = () => {
    if (sending) return;
    const myGen = ++sendGenRef.current;
    setSending(true);
    setError(null);
    void sendReviewBatch(chatKey, targetLabel, targetScope, async (payload) => {
      // Fail closed if the target coding session is missing or no longer running; never route onto another selected chat.
      const rec = getSessions().byKey(chatKey);
      if (!rec || rec.status !== "running") return false;
      await getSessions().send(rec.id, payload);
      return true;
    }).then((res) => {
      if (sendGenRef.current !== myGen) return;
      setSending(false);
      if (res.ok) {
        setStatusMessage(t("diff.notes.sentStatus", { n: res.sentCount }));
      } else if (res.reason === "send_failed") {
        setError(t("diff.notes.sendError"));
      }
    });
  };

  return (
    <ReviewNotesBatchView
      preview={preview}
      sending={sending}
      error={error}
      statusMessage={statusMessage}
      onRemove={(id) => {
        removeReviewNote(chatKey, id);
        setStatusMessage(t("diff.notes.removedStatus"));
      }}
      onCancel={() => {
        cancelReviewBatch(chatKey);
        setError(null);
        setStatusMessage(t("diff.notes.cancelledStatus"));
      }}
      onSend={handleSend}
      onConfirmMoved={(id) => {
        confirmMovedAnchor(chatKey, id);
        setStatusMessage(t("diff.notes.confirmedStatus"));
      }}
      onResolve={(id) => {
        resolveReviewNote(chatKey, id);
        setStatusMessage(t("diff.notes.resolvedStatus"));
      }}
    />
  );
}
