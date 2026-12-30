// Isolated offline sample customer reply rehearsal view (UX G02, #1111).
// Uses `@manut/ui-kit` Banner, Button and Tag plus an in-memory `approval-core` engine.
// Exiting discards only this sample and leaves real drafts, workspace state and history untouched.
import { useEffect, useRef, useState } from "react";
import { FAMILY } from "@manut/faces";
import { Banner, Button, Tag } from "@manut/ui-kit";
import { t, type Lang } from "../i18n";
import { BrandMark } from "../sidebar/menuIcons";
import { DrawnFace } from "../ui";
import {
  createPracticeRehearsal,
  REHEARSAL_DRAFT_LIMIT,
  type PracticeRehearsalEngine,
  type RehearsalError,
  type RehearsalSnapshot,
} from "./practiceModel";
import "./practiceRehearsal.css";
import "./onboardingU2.css";

function errorMessage(err: RehearsalError): string | null {
  if (err === "empty") return t("onb.practice.errEmpty");
  if (err === "too_long") return t("onb.practice.errTooLong", { max: REHEARSAL_DRAFT_LIMIT });
  if (err === "already_settled") return t("onb.practice.errSettled");
  if (err === "stale_revision") return t("onb.practice.errStale");
  return null;
}

export interface PracticeRehearsalViewProps {
  state: RehearsalSnapshot;
  onDraft: (next: string) => void;
  onShorten: () => void;
  onReview: () => void;
  onRevise: () => void;
  onApprove: () => void;
  onCancel: () => void;
  onReset: () => void;
  onExit: () => void;
  onContinueSetup: () => void;
}

/** Pure, hookless view of the Practice Rehearsal so SSR tests can inspect every phase directly. */
export function PracticeRehearsalView(p: PracticeRehearsalViewProps) {
  const { state } = p;
  const err = errorMessage(state.error);
  const count = state.draft.length;
  const over = count > REHEARSAL_DRAFT_LIMIT;

  return (
    <section className="pr-wrap" aria-labelledby="practice-rehearsal-title" data-testid="practice-rehearsal" data-phase={state.phase}>
      <div className="pr-head">
        <div className="pr-title-row">
          <Tag tone="wait" testId="practice-badge">
            {t("onb.practice.badge")}
          </Tag>
          <span className="pr-rev" data-testid="practice-revision">
            {t("onb.practice.revision", { n: state.revision })}
          </span>
        </div>
        <h1 id="practice-rehearsal-title" tabIndex={-1}>
          {t("onb.practice.title")}
        </h1>
        <p className="pr-lead">{t("onb.practice.lead")}</p>
      </div>

      <Banner tone="info" testId="practice-banner">
        {t("onb.practice.banner")}
      </Banner>

      <div className="pr-card" data-testid="practice-context">
        <div className="pr-meta" data-testid="practice-recipient">
          <span className="pr-who">
            <DrawnFace look={FAMILY.mali} state={state.phase === "review" ? "ask" : "idle"} size={40} />
            <span>
              <span className="pr-meta-k">{t("onb.practice.recipientLabel")}</span>
              <span className="pr-meta-v">
                <b>{state.recipient}</b>
                <span className="pr-channel">{state.channel}</span>
              </span>
            </span>
          </span>
        </div>
        <div className="pr-incoming" data-testid="practice-customer-msg">
          <span className="pr-meta-k">{t("onb.practice.incomingLabel")}</span>
          <blockquote>{state.customerMessage}</blockquote>
        </div>
      </div>

      {state.phase === "edit" && (
        <div className="pr-panel" data-testid="practice-edit">
          <div className="pr-field">
            <label htmlFor="practice-draft-input" className="pr-label">
              {t("onb.practice.draftLabel")}
            </label>
            <textarea
              id="practice-draft-input"
              className="pr-textarea"
              rows={4}
              value={state.draft}
              disabled={state.busy}
              aria-invalid={err ? true : undefined}
              aria-describedby={err ? "practice-draft-err practice-draft-count" : "practice-draft-hint practice-draft-count"}
              onChange={(e) => p.onDraft(e.currentTarget.value)}
              data-testid="practice-draft-input"
            />
            <div className="pr-field-foot">
              <span id="practice-draft-hint" className="pr-hint">
                {t("onb.practice.draftHint")}
              </span>
              <span id="practice-draft-count" className={over ? "pr-count pr-err" : "pr-count"} data-testid="practice-char-count">
                {t("onb.practice.charCount", { count, max: REHEARSAL_DRAFT_LIMIT })}
              </span>
            </div>
            {err && (
              <p id="practice-draft-err" className="pr-err" role="alert" data-testid="practice-error">
                {err}
              </p>
            )}
          </div>
          <div className="pr-actions">
            <Button kind="quiet" disabled={state.busy} onClick={p.onReset} testId="practice-reset">
              {t("onb.practice.reset")}
            </Button>
            <Button kind="quiet" disabled={state.busy} onClick={p.onCancel} testId="practice-cancel">
              {t("onb.practice.cancel")}
            </Button>
            <span className="pr-sp" />
            <Button disabled={state.busy} onClick={p.onShorten} testId="practice-shorten">
              {t("onb.practice.shorten")}
            </Button>
            <Button kind="primary" busy={state.busy} onClick={p.onReview} testId="practice-review">
              {t("onb.practice.review")}
            </Button>
          </div>
        </div>
      )}

      {state.phase === "review" && (
        <div className="pr-panel pr-review" role="group" aria-labelledby="practice-review-h" data-testid="practice-review-panel">
          <div className="pr-review-head">
            <h2 id="practice-review-h" tabIndex={-1}>
              {t("onb.practice.reviewTitle")}
            </h2>
            <Tag tone="wait">{t("onb.practice.badge")}</Tag>
          </div>
          <p className="pr-hint">{t("onb.practice.reviewNote")}</p>
          <div className="pr-preview" data-testid="practice-review-words">
            {state.draft}
          </div>
          {err && (
            <p className="pr-err" role="alert" data-testid="practice-error">
              {err}
            </p>
          )}
          <div className="pr-actions">
            <Button kind="quiet" disabled={state.busy} onClick={p.onCancel} testId="practice-cancel">
              {t("onb.practice.cancel")}
            </Button>
            <Button disabled={state.busy} onClick={p.onRevise} testId="practice-revise">
              {t("onb.practice.revise")}
            </Button>
            <span className="pr-sp" />
            <Button kind="primary" busy={state.busy} onClick={p.onApprove} testId="practice-approve">
              {t("onb.practice.approve")}
            </Button>
          </div>
        </div>
      )}

      {(state.phase === "approved" || state.phase === "cancelled") && (
        <div className="pr-panel pr-outcome" data-testid="practice-outcome" data-outcome={state.phase}>
          <Banner tone="info" testId="practice-outcome-banner">
            {t(state.phase === "approved" ? "onb.practice.approvedBanner" : "onb.practice.cancelledBanner")}
          </Banner>
          <div className="pr-outcome-meta">
            <Tag tone={state.phase === "approved" ? "ok" : "idle"}>
              {t(state.phase === "approved" ? "onb.practice.approvedLabel" : "onb.practice.cancelledLabel")}
            </Tag>
            <Tag tone="wait">{t("onb.practice.badge")}</Tag>
          </div>
          {state.settledWords && (
            <div className="pr-preview" data-testid="practice-settled-words">
              {state.settledWords}
            </div>
          )}
          <div className="pr-actions">
            <Button kind="quiet" disabled={state.busy} onClick={p.onExit} testId="practice-exit-outcome">
              {t("onb.practice.exit")}
            </Button>
            <Button disabled={state.busy} onClick={p.onReset} testId="practice-reset">
              {t("onb.practice.reset")}
            </Button>
            <span className="pr-sp" />
            <Button kind="primary" onClick={p.onContinueSetup} testId="practice-continue-setup">
              {t("onb.practice.continueSetup")}
            </Button>
          </div>
        </div>
      )}

      {(state.phase === "edit" || state.phase === "review") && (
        <div className="pr-foot">
          <Button kind="quiet" onClick={p.onExit} testId="practice-exit">
            {t("onb.practice.exit")}
          </Button>
        </div>
      )}

      {/* Persistent polite live region announces state transitions once per change for screen readers. */}
      <p className="k-vh" role="status" aria-live="polite" data-testid="practice-live">
        {state.notice}
      </p>
    </section>
  );
}

/** Interactive offline Practice Rehearsal shell mounted from Welcome. Discards its entire state on exit. */
export function PracticeRehearsal({
  lang,
  onExit,
  onContinueSetup,
}: {
  lang: Lang;
  onExit: () => void;
  onContinueSetup: () => void;
}) {
  const engineRef = useRef<PracticeRehearsalEngine | null>(null);
  // Generation counter drops any late async transition after unmount or language reset.
  const genRef = useRef(0);
  const [state, setState] = useState<RehearsalSnapshot>(() => ({
    phase: "edit",
    requestId: "practice-reply-init",
    revision: 1,
    recipient: t("onb.practice.recipient"),
    channel: t("onb.practice.channel"),
    customerMessage: t("onb.practice.customerMsg"),
    draft: t("onb.practice.initialDraft"),
    settledWords: null,
    error: null,
    notice: "",
    busy: false,
  }));

  useEffect(() => {
    const mine = ++genRef.current;
    void createPracticeRehearsal().then((engine) => {
      if (genRef.current !== mine) return;
      engineRef.current = engine;
      setState(engine.snapshot());
      document.getElementById("practice-rehearsal-title")?.focus();
    });
    return () => {
      genRef.current += 1;
      engineRef.current = null;
    };
  }, [lang]);

  const runAsync = async (
    fn: (e: PracticeRehearsalEngine) => Promise<unknown>,
    focusFor?: (next: RehearsalSnapshot) => string | undefined,
  ) => {
    const engine = engineRef.current;
    if (!engine) return;
    const mine = ++genRef.current;
    setState((prev) => ({ ...prev, busy: true }));
    try {
      await fn(engine);
    } finally {
      if (genRef.current === mine) {
        const next = engine.snapshot();
        setState(next);
        const target = focusFor?.(next);
        if (target) {
          requestAnimationFrame(() => document.getElementById(target)?.focus());
        }
      }
    }
  };

  // Global Escape handler ensures keyboard exit/back works even while focus transitions between phases.
  const phaseRef = useRef(state.phase);
  phaseRef.current = state.phase;
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  useEffect(() => {
    const onWindowKey = (e: globalThis.KeyboardEvent) => {
      // Ignore Escape while an IME composition popup is active in ja/ko/zh so cancelling candidates never exits rehearsal.
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      if (phaseRef.current === "review") {
        const engine = engineRef.current;
        if (!engine) return;
        engine.revise();
        setState(engine.snapshot());
        requestAnimationFrame(() => document.getElementById("practice-draft-input")?.focus());
        return;
      }
      exitRef.current();
    };
    window.addEventListener("keydown", onWindowKey);
    return () => window.removeEventListener("keydown", onWindowKey);
  }, []);

  return (
    <div className="frun frun-u2 pr-screen" data-testid="first-run" data-screen="rehearsal" lang={lang}>
      <div className="frun-split">
        <aside className="frun-aside frun-aside-rehearse" aria-hidden="true">
          <div className="frun-brand-row">
            <BrandMark size={30} />
            <span>Manut AI</span>
          </div>
          <p className="frun-aside-title">{t("onb.practice.title")}</p>
          <p className="frun-aside-lead">{t("onb.welcome.promise")}</p>
          <div className="frun-cast">
            <DrawnFace look={FAMILY.mali} state={state.phase === "review" ? "ask" : "idle"} size={72} />
            <DrawnFace look={FAMILY.manut} size={56} />
          </div>
        </aside>
        <div className="frun-main">
          <div className="pr-col">
            <PracticeRehearsalView
              state={state}
              onDraft={(next) => {
                const engine = engineRef.current;
                if (!engine) return;
                engine.setDraft(next);
                setState(engine.snapshot());
              }}
              onShorten={() => {
                const engine = engineRef.current;
                if (!engine) return;
                engine.shorten();
                setState(engine.snapshot());
              }}
              onReview={() => {
                void runAsync(
                  (e) => e.review(),
                  (next) => (next.phase === "review" ? "practice-review-h" : "practice-draft-input"),
                );
              }}
              onRevise={() => {
                const engine = engineRef.current;
                if (!engine) return;
                engine.revise();
                setState(engine.snapshot());
                requestAnimationFrame(() => document.getElementById("practice-draft-input")?.focus());
              }}
              onApprove={() => {
                void runAsync((e) => e.approve(), () => "practice-rehearsal-title");
              }}
              onCancel={() => {
                void runAsync((e) => e.cancel(), () => "practice-rehearsal-title");
              }}
              onReset={() => {
                void runAsync((e) => e.reset(), () => "practice-draft-input");
              }}
              onExit={onExit}
              onContinueSetup={onContinueSetup}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
