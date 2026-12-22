// Accessible confirmation control for irreversible actions (item #1152, UX B01):
// pairs a cancelable press-and-hold control (cancels on pointer leave, pointer exit, early release, blur, Escape,
// or confirmKey change; confirms ONLY on deliberate completion followed by release inside the target) with an
// equivalent two-step button for keyboard, switch access, and screen-reader users.
//
// Any change to `confirmKey` (for example, editing reply text or bumping revision) synchronously disarms any
// active hold or armed Step-1 confirmation so stale approvals can never settle modified content.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Spinner } from "./Spinner";

export type ConfirmPhase = "idle" | "holding" | "held_ready" | "armed";

export interface TwoStepConfirmProps {
  /** Stable identity of the exact revision/content/recipient being confirmed; changing it disarms immediately. */
  readonly confirmKey: string;
  /** Called strictly once per deliberate confirmation (guarded synchronously against rapid double activation). */
  readonly onConfirm: () => void | Promise<void>;
  /** Optional callback invoked when a hold or armed Step-1 is cancelled before confirmation. */
  readonly onCancel?: () => void;
  /** Duration in ms to complete the press-and-hold gesture before release confirms (default 650ms). */
  readonly holdMs?: number;
  /** Disables both controls and synchronously disarms any active hold or Step-1 state. */
  readonly disabled?: boolean;
  /** Shows busy spinner and blocks duplicate activation while submission is in flight. */
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly holdLabel: string;
  readonly holdingLabel?: string;
  readonly releaseLabel?: string;
  readonly stepOneLabel: string;
  readonly stepTwoLabel: string;
  readonly cancelLabel: string;
  readonly cancelledLabel?: string;
  readonly disarmedLabel?: string;
  readonly armedAnnouncement?: string;
  readonly describedBy?: string;
  /** Prefix for data-testid attributes (`${testId}-hold`, `${testId}-step1`, `${testId}-step2`, `${testId}-cancel`, `${testId}-status`). */
  readonly testId?: string;
  /** Enforces 44px minimum touch height on all interactive buttons (for phone and web link surfaces). */
  readonly minTouch?: boolean;
}

const DEFAULT_HOLD_MS = 650;
const TOUCH_STYLE: CSSProperties = { minHeight: 44 };

function insideTarget(el: HTMLElement, clientX: number, clientY: number): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return true;
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
}

export function TwoStepConfirm({
  confirmKey,
  onConfirm,
  onCancel,
  holdMs = DEFAULT_HOLD_MS,
  disabled = false,
  busy = false,
  busyLabel,
  holdLabel,
  holdingLabel,
  releaseLabel,
  stepOneLabel,
  stepTwoLabel,
  cancelLabel,
  cancelledLabel,
  disarmedLabel,
  armedAnnouncement,
  describedBy,
  testId = "two-step-confirm",
  minTouch = false,
}: TwoStepConfirmProps) {
  const [phase, setPhase] = useState<ConfirmPhase>("idle");
  const [trackedKey, setTrackedKey] = useState(confirmKey);
  const [status, setStatus] = useState("");
  const phaseRef = useRef<ConfirmPhase>("idle");
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdPointerRef = useRef<{ readonly id: number; readonly key: string } | null>(null);
  const armedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const step1Ref = useRef<HTMLButtonElement>(null);
  const step2Ref = useRef<HTMLButtonElement>(null);
  const restoreStep1FocusRef = useRef(false);

  const clampedHoldMs = Math.max(0, Math.round(holdMs));
  const blocked = disabled || busy;
  // Derive active phase so a confirmKey change or disable disarms in the exact commit with zero stale frame.
  const activePhase: ConfirmPhase = !blocked && trackedKey === confirmKey ? phase : "idle";

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearHoldTimer();
      holdPointerRef.current = null;
      armedKeyRef.current = null;
      phaseRef.current = "idle";
    };
  }, []);

  // Synchronously disarm hold/step-1 whenever confirmKey changes or controls become disabled/busy.
  useLayoutEffect(() => {
    const keyChanged = trackedKey !== confirmKey;
    if (!keyChanged && !blocked) return;
    clearHoldTimer();
    const wasActive = phaseRef.current !== "idle";
    phaseRef.current = "idle";
    holdPointerRef.current = null;
    armedKeyRef.current = null;
    if (keyChanged) setTrackedKey(confirmKey);
    setPhase("idle");
    if (keyChanged && wasActive && disarmedLabel) {
      setStatus(disarmedLabel);
    }
  }, [confirmKey, trackedKey, blocked, disarmedLabel]);

  // Focus Step 2 when armed so keyboard, switch, and screen-reader users hear and land on the explicit second step;
  // return focus to Step 1 when Cancel or Escape disarms.
  useLayoutEffect(() => {
    if (activePhase === "armed") {
      step2Ref.current?.focus();
    } else if (restoreStep1FocusRef.current) {
      restoreStep1FocusRef.current = false;
      step1Ref.current?.focus();
    }
  }, [activePhase]);

  const cancelActive = (returnToStep1 = false) => {
    const wasActive = phaseRef.current !== "idle";
    clearHoldTimer();
    holdPointerRef.current = null;
    armedKeyRef.current = null;
    phaseRef.current = "idle";
    if (returnToStep1) restoreStep1FocusRef.current = true;
    setPhase("idle");
    if (wasActive) {
      if (cancelledLabel) setStatus(cancelledLabel);
      onCancel?.();
    }
  };

  const triggerConfirm = () => {
    if (blocked || inFlightRef.current) return;
    inFlightRef.current = true;
    clearHoldTimer();
    holdPointerRef.current = null;
    armedKeyRef.current = null;
    phaseRef.current = "idle";
    setPhase("idle");
    let settled: void | Promise<void>;
    try {
      settled = onConfirm();
    } catch (err) {
      inFlightRef.current = false;
      throw err;
    }
    void Promise.resolve(settled).finally(() => {
      inFlightRef.current = false;
    });
  };

  const onHoldPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (blocked || inFlightRef.current || e.button !== 0) return;
    clearHoldTimer();
    armedKeyRef.current = null;
    holdPointerRef.current = { id: e.pointerId, key: confirmKey };
    phaseRef.current = "holding";
    setPhase("holding");
    if (holdingLabel) setStatus(holdingLabel);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* synthetic test events may not have active pointer capture */
    }
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (phaseRef.current !== "holding" || holdPointerRef.current?.key !== confirmKey) return;
      phaseRef.current = "held_ready";
      setPhase("held_ready");
      if (releaseLabel) setStatus(releaseLabel);
    }, clampedHoldMs);
  };

  const onHoldPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (phaseRef.current !== "holding" && phaseRef.current !== "held_ready") return;
    if (holdPointerRef.current?.id !== e.pointerId) return;
    if (!insideTarget(e.currentTarget, e.clientX, e.clientY)) {
      cancelActive(false);
    }
  };

  const onHoldPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const active = holdPointerRef.current;
    if (!active || active.id !== e.pointerId) return;
    const current = phaseRef.current;
    const stillInside = insideTarget(e.currentTarget, e.clientX, e.clientY);
    if (current === "held_ready" && active.key === confirmKey && stillInside && !blocked && !inFlightRef.current) {
      triggerConfirm();
      return;
    }
    cancelActive(false);
  };

  const onHoldCancel = () => {
    if (phaseRef.current === "holding" || phaseRef.current === "held_ready") {
      cancelActive(false);
    }
  };

  const onHoldKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape" && (phaseRef.current === "holding" || phaseRef.current === "held_ready")) {
      e.preventDefault();
      e.stopPropagation();
      cancelActive(false);
    }
  };

  const armStepOne = () => {
    if (blocked || inFlightRef.current) return;
    clearHoldTimer();
    holdPointerRef.current = null;
    armedKeyRef.current = confirmKey;
    phaseRef.current = "armed";
    setPhase("armed");
    if (armedAnnouncement) setStatus(armedAnnouncement);
  };

  const confirmStepTwo = () => {
    if (blocked || inFlightRef.current) return;
    if (phaseRef.current !== "armed" || armedKeyRef.current !== confirmKey) return;
    triggerConfirm();
  };

  const onArmedKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && phaseRef.current === "armed") {
      e.preventDefault();
      e.stopPropagation();
      cancelActive(true);
    }
  };

  const holdText = busy
    ? (busyLabel ?? holdLabel)
    : activePhase === "held_ready"
      ? (releaseLabel ?? holdLabel)
      : activePhase === "holding"
        ? (holdingLabel ?? holdLabel)
        : holdLabel;

  const btnStyle: CSSProperties | undefined = minTouch ? TOUCH_STYLE : undefined;

  return (
    <div className="k-confirm" role="group" aria-describedby={describedBy} data-testid={testId} onKeyDown={onArmedKeyDown}>
      <div className="k-confirm-row">
        <button
          type="button"
          className="k-btn k-primary k-confirm-hold"
          style={btnStyle}
          disabled={blocked}
          aria-busy={busy || undefined}
          aria-describedby={describedBy}
          data-phase={activePhase}
          data-testid={`${testId}-hold`}
          onPointerDown={onHoldPointerDown}
          onPointerMove={onHoldPointerMove}
          onPointerUp={onHoldPointerUp}
          onPointerLeave={onHoldCancel}
          onPointerCancel={onHoldCancel}
          onBlur={onHoldCancel}
          onKeyDown={onHoldKeyDown}
        >
          <span className="k-confirm-fill" aria-hidden="true" />
          <span className="k-confirm-label">
            {busy && <Spinner size={12} tone="current" />}
            <span>{holdText}</span>
          </span>
        </button>

        {activePhase !== "armed" ? (
          <button
            ref={step1Ref}
            type="button"
            className="k-btn k-confirm-step"
            style={btnStyle}
            disabled={blocked}
            aria-expanded="false"
            aria-describedby={describedBy}
            data-testid={`${testId}-step1`}
            onClick={armStepOne}
          >
            {stepOneLabel}
          </button>
        ) : (
          <div className="k-confirm-armed" data-testid={`${testId}-armed`}>
            <button
              ref={step2Ref}
              type="button"
              className="k-btn k-primary k-confirm-step"
              style={btnStyle}
              disabled={blocked}
              aria-describedby={describedBy}
              data-testid={`${testId}-step2`}
              onClick={confirmStepTwo}
            >
              {stepTwoLabel}
            </button>
            <button
              type="button"
              className="k-btn k-quiet k-confirm-cancel"
              style={btnStyle}
              disabled={busy}
              data-testid={`${testId}-cancel`}
              onClick={() => cancelActive(true)}
            >
              {cancelLabel}
            </button>
          </div>
        )}
      </div>

      <span className="k-confirm-status k-vh" role="status" aria-live="polite" aria-atomic="true" data-testid={`${testId}-status`}>
        {status}
      </span>
    </div>
  );
}
