// U10 shared update-ready dialog primitive: explains the incoming version, what pauses and resumes across restart,
// and what changed, with full modal focus trapping, sibling inertness, Escape/backdrop dismissal, and opener focus
// restoration. Also supports non-modal rendering for inline surfaces.
import { useEffect, useId, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { maskSecrets } from "@manut/mask-secrets";
import { Button } from "@manut/ui-kit";
import type { Lang } from "../../i18n";
import { composing } from "../../lib/ime";
import { Icon } from "../icons";
import { formatMemberList, stateText } from "./statesCopy";
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]):not([type='radio']), input[type='radio']:checked:not([disabled]), [tabindex]:not([tabindex='-1'])";

export interface UpdateReadyProps {
  /** Controls visibility when rendered as a modal or inline card. */
  readonly open?: boolean | undefined;
  readonly version: string;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  /** Active team members whose work will pause briefly and continue after restart. */
  readonly workingMembers?: readonly string[] | undefined;
  /** Release highlights displayed as a short checklist. */
  readonly highlights?: readonly string[] | undefined;
  /** Optional install failure message; masked through maskSecrets before rendering. */
  readonly error?: string | undefined;
  /** True while downloading or installing; prevents accidental dismiss via Escape or scrim click. */
  readonly busy?: boolean | undefined;
  readonly laterLabel?: string | undefined;
  readonly updateLabel?: string | undefined;
  readonly updatingLabel?: string | undefined;
  readonly onLater: () => void;
  readonly onUpdate: () => void;
  /** When true (default), renders in a portal over document.body with focus trap and inert background siblings. */
  readonly modal?: boolean | undefined;
  readonly initialFocus?: "update" | "later" | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

/** Manages modal inertness, focus containment, Tab wrapping, Escape dismissal, and opener focus restoration in the
 *  exact browser-safe order: capture opener -> mark siblings inert -> focus dialog; on close: clear inert -> restore
 *  opener focus (focusing an element inside an inert subtree is ignored by browsers). */
function useUpdateModalLifecycle(
  scrimRef: RefObject<HTMLDivElement | null>,
  boxRef: RefObject<HTMLDivElement | null>,
  firstRef: RefObject<HTMLElement | null>,
  onEscape: () => void,
) {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (typeof document === "undefined") return;
    const held = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const before = held === document.body ? null : held;

    const madeInert: HTMLElement[] = [];
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement) || child === scrimRef.current) continue;
      if (child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      if ("inert" in child) (child as HTMLElement & { inert: boolean }).inert = true;
      madeInert.push(child);
    }

    firstRef.current?.focus();

    return () => {
      for (const el of madeInert) {
        el.removeAttribute("inert");
        if ("inert" in el) (el as HTMLElement & { inert: boolean }).inert = false;
      }
      if (before?.isConnected) before.focus();
    };
  }, [scrimRef, firstRef]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFocusIn = (e: FocusEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) firstRef.current?.focus();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (composing(e)) return;
        e.preventDefault();
        e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== "Tab" || !boxRef.current) return;
      const els = [...boxRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!els.length) return;
      const head = els[0];
      const tail = els[els.length - 1];
      const at = document.activeElement;
      const inside = !!at && boxRef.current.contains(at);
      if (e.shiftKey && (at === head || !inside)) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && (at === tail || !inside)) {
        e.preventDefault();
        head.focus();
      }
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [boxRef, firstRef]);
}

interface CardContentProps {
  readonly version: string;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly workingMembers?: readonly string[] | undefined;
  readonly highlights?: readonly string[] | undefined;
  readonly error?: string | undefined;
  readonly busy: boolean;
  readonly laterLabel?: string | undefined;
  readonly updateLabel?: string | undefined;
  readonly updatingLabel?: string | undefined;
  readonly onLater: () => void;
  readonly onUpdate: () => void;
  readonly modal: boolean;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId: string;
  readonly boxRef?: RefObject<HTMLDivElement | null> | undefined;
  readonly laterButtonRef?: RefObject<HTMLElement | null> | undefined;
  readonly updateButtonRef?: RefObject<HTMLElement | null> | undefined;
}

function UpdateReadyCard({
  version,
  title,
  description,
  workingMembers,
  highlights,
  error,
  busy,
  laterLabel,
  updateLabel,
  updatingLabel,
  onLater,
  onUpdate,
  modal,
  lang,
  className,
  testId,
  boxRef,
  laterButtonRef,
  updateButtonRef,
}: CardContentProps) {
  const titleId = useId();
  const descId = useId();

  const headingText = title ?? stateText("update.title", { version }, lang);
  const bodyText =
    description ??
    (workingMembers && workingMembers.length > 0
      ? stateText("update.bodyWorking", { members: formatMemberList(workingMembers, lang) }, lang)
      : stateText("update.body", undefined, lang));
  const safeError = error ? maskSecrets(error) : "";

  return (
    <div
      ref={boxRef}
      className={`u10-state u10-dialog${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-modal={modal ? "true" : undefined}
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid={testId}
    >
      <h2 id={titleId} className="u10-dialog-title">
        {headingText}
      </h2>
      <p id={descId} className="u10-dialog-desc">
        {bodyText}
      </p>
      {highlights && highlights.length > 0 ? (
        <ul className="u10-steps" data-testid={`${testId}-highlights`}>
          {highlights.map((item, idx) => (
            <li key={idx} className="u10-steps-item" data-state="available">
              <span className="u10-steps-ic" aria-hidden="true">
                <Icon name="check" />
              </span>
              <span className="u10-steps-text">{item}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {safeError ? (
        <div className="u10-ban u10-ban-bad" role="alert" data-testid={`${testId}-error`}>
          <span className="u10-ban-ic" aria-hidden="true">
            <Icon name="circle-x" />
          </span>
          <span className="u10-ban-text">{safeError}</span>
        </div>
      ) : null}
      <div className="u10-actions u10-actions-end">
        <div
          className="u10-action-slot"
          ref={(el) => {
            if (laterButtonRef) laterButtonRef.current = el?.querySelector<HTMLButtonElement>("button") ?? null;
          }}
        >
          <Button kind="quiet" onClick={onLater} disabled={busy} testId={`${testId}-later`}>
            {laterLabel ?? stateText("update.later", undefined, lang)}
          </Button>
        </div>
        <div
          className="u10-action-slot"
          ref={(el) => {
            if (updateButtonRef) updateButtonRef.current = el?.querySelector<HTMLButtonElement>("button") ?? null;
          }}
        >
          <Button
            kind="primary"
            onClick={onUpdate}
            busy={busy}
            busyLabel={updatingLabel ?? stateText("update.updating", undefined, lang)}
            testId={`${testId}-confirm`}
          >
            {updateLabel ?? stateText("update.now", undefined, lang)}
          </Button>
        </div>
      </div>
    </div>
  );
}

function UpdateReadyModal(
  props: Omit<CardContentProps, "modal" | "boxRef" | "laterButtonRef" | "updateButtonRef"> & {
    readonly initialFocus: "update" | "later";
  },
) {
  const { initialFocus, busy, onLater, testId, ...cardProps } = props;
  const scrimRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const laterButtonRef = useRef<HTMLElement | null>(null);
  const updateButtonRef = useRef<HTMLElement | null>(null);
  const firstRef = initialFocus === "later" ? laterButtonRef : updateButtonRef;

  useUpdateModalLifecycle(scrimRef, boxRef, firstRef, () => {
    if (!busy) onLater();
  });

  const card = (
    <UpdateReadyCard
      {...cardProps}
      busy={busy}
      onLater={onLater}
      testId={testId}
      modal
      boxRef={boxRef}
      laterButtonRef={laterButtonRef}
      updateButtonRef={updateButtonRef}
    />
  );

  if (typeof document === "undefined") return card;

  return createPortal(
    <div
      ref={scrimRef}
      className="u10-scrim"
      data-testid={`${testId}-scrim`}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) onLater();
      }}
    >
      {card}
    </div>,
    document.body,
  );
}

export function UpdateReady({
  open = true,
  version,
  title,
  description,
  workingMembers,
  highlights,
  error,
  busy = false,
  laterLabel,
  updateLabel,
  updatingLabel,
  onLater,
  onUpdate,
  modal = true,
  initialFocus = "update",
  lang,
  className,
  testId = "update-ready",
}: UpdateReadyProps) {
  if (!open) return null;
  if (!modal) {
    return (
      <UpdateReadyCard
        version={version}
        title={title}
        description={description}
        workingMembers={workingMembers}
        highlights={highlights}
        error={error}
        busy={busy}
        laterLabel={laterLabel}
        updateLabel={updateLabel}
        updatingLabel={updatingLabel}
        onLater={onLater}
        onUpdate={onUpdate}
        modal={false}
        lang={lang}
        className={className}
        testId={testId}
      />
    );
  }
  return (
    <UpdateReadyModal
      version={version}
      title={title}
      description={description}
      workingMembers={workingMembers}
      highlights={highlights}
      error={error}
      busy={busy}
      laterLabel={laterLabel}
      updateLabel={updateLabel}
      updatingLabel={updatingLabel}
      onLater={onLater}
      onUpdate={onUpdate}
      initialFocus={initialFocus}
      lang={lang}
      className={className}
      testId={testId}
    />
  );
}
