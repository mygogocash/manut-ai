// "Improve the wording" button + explicit confirmation dialog through the person's own AI key (item 391, S5).
//
// Rules:
// - Completely hidden when no own API key is saved in the shell (`ownKeyStatus()`) or when no facts are ticked.
// - Has its own confirmation dialog naming the AI company (OpenAI or Anthropic) and exactly what is sent (only the
//   ticked facts; never files, order numbers, notes, or names).
// - Calls `getHost().ownKeyChat` directly as it stands (zero edits to `own_key.rs` or `ownKey.ts`), and re-appends
//   the deterministic attached-file lines unchanged after validation.
// - Cancels any in-flight call immediately if facts change, the case switches, Stop is clicked, the component unmounts,
//   or the person signs out, so a late reply can never re-insert an unticked fact or stale weight.
import { Button } from "@manut/ui-kit";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { focusIfLost } from "../lib/focusLost";
import {
  aiChoice,
  classifyKeyStatusError,
  failureSaid,
  onAiChoice,
  providerName,
  type KeyFailure,
  type OwnKeyHost,
  type Provider,
} from "../runtime/ownKey";
import { getHost } from "../sessions/host";
import type { PolishSlotArgs } from "./EvidencePanel";
import {
  disputeSessionEpoch,
  disputeSessionPhase,
  isDisputeSessionShut,
  onDisputeSessionChange,
} from "./host";
import {
  buildPolishPayload,
  resolveOwnKeyProvider,
  startOwnKeyPolish,
  type RunningPolish,
} from "./polish";
import { onDisputeSignOut } from "./reminders";
import { retentionText } from "./retentionCopy";

export type DisputeOwnKeyHost = Pick<OwnKeyHost, "ownKeyStatus" | "ownKeyChat" | "ownKeyStop">;

export interface PolishControlProps extends PolishSlotArgs {
  ownKeyHost?: DisputeOwnKeyHost;
}

type KnownKeyError = KeyFailure | "none" | "refused" | "consent_required" | "locked" | "unavailable";

const KEY_FAILURES: readonly KnownKeyError[] = [
  "bad_key",
  "no_credit",
  "busy",
  "model",
  "offline",
  "declined",
  "cut",
  "prompt_too_long",
  "old_version",
  "cap_reached",
  "rate_brake",
  "chat_busy",
  "consent_required",
  "failed",
  "none",
  "refused",
  "locked",
  "unavailable",
];

function isKnownKeyError(reason: string): reason is KnownKeyError {
  return KEY_FAILURES.some((code) => code === reason);
}

function providerErrorWords(reason: string, provider: Provider): string {
  const statusKind = classifyKeyStatusError(reason);
  if (statusKind === "locked" || statusKind === "unavailable") {
    return failureSaid(statusKind, provider);
  }
  if (isKnownKeyError(reason)) {
    return failureSaid(reason, provider);
  }
  return failureSaid("failed", provider);
}

export function PolishControl({
  item,
  baseStatement,
  factSentences,
  fileSentences,
  hasContent,
  polishedText,
  comparisonShown = false,
  onApplyPolished,
  onResetPolished,
  ownKeyHost: providedHost,
}: PolishControlProps) {
  const host = providedHost ?? getHost();
  const sessionPhase = useSyncExternalStore(onDisputeSessionChange, disputeSessionPhase, disputeSessionPhase);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [asking, setAsking] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleId = useId();
  const bodyId = useId();
  const activeRunRef = useRef<RunningPolish | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const wasAskingRef = useRef(false);
  const onResetRef = useRef(onResetPolished);
  onResetRef.current = onResetPolished;

  const factKey = factSentences.join("\n");
  const latestFactKeyRef = useRef(factKey);
  latestFactKeyRef.current = factKey;
  const latestFilesRef = useRef(fileSentences);
  latestFilesRef.current = fileSentences;

  // Probe whether an own API key is saved; re-check whenever Settings > AI changes.
  useEffect(() => {
    if (sessionPhase !== "active") return;
    let alive = true;
    const probe = () => {
      if (isDisputeSessionShut()) return;
      void host
        .ownKeyStatus()
        .then((st) => {
          if (!alive || isDisputeSessionShut()) return;
          setProvider(resolveOwnKeyProvider(st, aiChoice().provider));
        })
        .catch(() => {
          if (!alive || isDisputeSessionShut()) return;
          setProvider(null);
        });
    };
    probe();
    const offChoice = onAiChoice(probe);
    return () => {
      alive = false;
      offChoice();
    };
  }, [host, sessionPhase]);

  // Cancel any in-flight call immediately on case switch, fact/number edit, unmount, or sign-out so a late
  // reply written from stale facts or before sign-out can never overwrite the statement or appear on screen.
  useEffect(() => {
    const cancelAll = (clearPolished: boolean) => {
      activeRunRef.current?.stop();
      activeRunRef.current = null;
      setRunning(false);
      setAsking(false);
      setError(null);
      if (clearPolished) onResetRef.current();
    };
    if (sessionPhase !== "active") {
      cancelAll(true);
    }
    const offSignOut = onDisputeSignOut(() => cancelAll(true));
    return () => {
      offSignOut();
      cancelAll(false);
    };
  }, [item.id, factKey, sessionPhase]);

  // Focus Cancel when confirm dialog opens, and restore focus to trigger button when closed.
  useEffect(() => {
    if (asking) {
      cancelBtnRef.current?.focus();
    } else if (wasAskingRef.current) {
      focusIfLost(triggerBtnRef.current);
    }
    wasAskingRef.current = asking;
  }, [asking]);

  // While signed out / suspended, with no own key set, or with no ticked facts to rewrite, show nothing.
  if (sessionPhase !== "active" || provider === null || !hasContent || factSentences.length === 0) return null;

  const company = providerName(provider);

  const handleConfirmSend = async () => {
    if (running || isDisputeSessionShut()) return;
    setAsking(false);
    setError(null);
    const capturedFactKey = latestFactKeyRef.current;
    const capturedEpoch = disputeSessionEpoch();
    let payload;
    try {
      payload = buildPolishPayload(factSentences, item.orderNumber);
    } catch {
      setError(t("dispute.polish.err.blocked"));
      return;
    }

    setRunning(true);
    const run = startOwnKeyPolish(host, provider, payload);
    activeRunRef.current = run;
    const res = await run.promise;
    if (
      activeRunRef.current !== run ||
      latestFactKeyRef.current !== capturedFactKey ||
      capturedEpoch !== disputeSessionEpoch() ||
      isDisputeSessionShut()
    ) {
      return;
    }
    activeRunRef.current = null;
    setRunning(false);

    if (res.ok) {
      // Re-append the deterministic attached-file lines unchanged so the model never touches file metadata.
      const combined = [...(res.text ? [res.text] : []), ...latestFilesRef.current].join("\n");
      onApplyPolished(combined);
      return;
    }
    if (res.kind === "cancelled") return;
    if (res.kind === "validation") {
      if (res.reason === "invented_number_or_date") {
        setError(t("dispute.polish.err.invented"));
      } else {
        setError(t("dispute.polish.err.rejected"));
      }
      return;
    }
    setError(providerErrorWords(res.reason, provider));
  };

  const handleStop = () => {
    activeRunRef.current?.stop();
    activeRunRef.current = null;
    setRunning(false);
  };

  return (
    <div className="dispute-col" data-testid="dispute-polish-area">
      {polishedText && !running && !comparisonShown && (
        <div className="dispute-grid-2" data-testid="dispute-polish-compare">
          <div className="dispute-col">
            <span className="dispute-sub" data-testid="dispute-polish-original-label">
              {retentionText("dispute.stmt.originalLabel")}
            </span>
            <pre className="dispute-stmt-box" data-testid="dispute-polish-original">
              {baseStatement}
            </pre>
          </div>
          <div className="dispute-col">
            <span className="dispute-sub" data-testid="dispute-polish-rewritten-label">
              {retentionText("dispute.stmt.rewrittenLabel")}
            </span>
            <pre className="dispute-stmt-box" data-testid="dispute-polish-rewritten">
              {polishedText}
            </pre>
          </div>
        </div>
      )}
      {error && (
        <p className="art-msg err" role="alert" data-testid="dispute-polish-error">
          {error}
        </p>
      )}

      {!asking ? (
        <div className="art-btns">
          <button
            ref={triggerBtnRef}
            type="button"
            className="btn ghost"
            disabled={running}
            onClick={() => {
              setError(null);
              setAsking(true);
            }}
            data-testid="dispute-polish-btn"
          >
            {running ? t("dispute.polish.running", { provider: company }) : t("dispute.polish.button")}
          </button>
          {running && (
            <button
              type="button"
              className="btn ghost"
              onClick={handleStop}
              data-testid="dispute-polish-stop"
            >
              {t("dispute.polish.stop")}
            </button>
          )}
          {polishedText && !running && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setError(null);
                onResetPolished();
              }}
              data-testid="dispute-polish-reset"
            >
              {t("dispute.polish.reset")}
            </button>
          )}
        </div>
      ) : (
        <div
          tabIndex={-1}
          className="art-ask"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby={titleId}
          aria-describedby={bodyId}
          data-testid="dispute-polish-ask"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            setAsking(false);
          }}
        >
          <b id={titleId}>{t("dispute.polish.askTitle", { provider: company })}</b>
          <p id={bodyId} className="art-warn" data-testid="dispute-polish-ask-body">
            {t("dispute.polish.askBody", { provider: company })}
          </p>
          <div className="art-btns">
            <Button
              kind="primary"
              onClick={() => void handleConfirmSend()}
              testId="dispute-polish-yes"
            >
              {t("dispute.polish.askYes", { provider: company })}
            </Button>
            <button
              ref={cancelBtnRef}
              type="button"
              className="btn ghost"
              onClick={() => setAsking(false)}
              data-testid="dispute-polish-no"
            >
              {t("dispute.cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
