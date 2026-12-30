// Interactive bottom sheet for removing a cloud chat (item 339b; docs/pilot-api.md, "Chat", "Removal approvals"):
// renders with `.pf-sheet.pf-drag-sheet.mo-fade` so it follows the finger 1:1 on drag, springs back with Glide when let go
// short of 45% / 0.5 px/ms, and slides down in at most 250 ms on close (unlike AskSheet.tsx, which uses `.pf-sheet` alone
// and stays still so approval buttons never move under a thumb).
//
// Opening the sheet runs step 1 (`api.open`) to fetch an approval-core request naming the exact chat title; nothing is deleted
// until the owner presses Remove chat (step 2 approve -> step 3 remove). Keep it settles step 2 as declined and leaves the
// chat intact. Answer later, Escape, tapping the scrim, and dragging down mean Cancel (never Remove) and close the sheet
// without answering, except while a decision or deletion is in flight.
import { Button, Pulse } from "@manut/ui-kit";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  isTerminalRemovalCode,
  type ChatRemovalApi,
  type ChatRemovalAsk,
  type ChatRemovalDone,
  type RemovalChat,
} from "../cloud/removeChat";
import { fill } from "../strings/frame";
import { removeChatEn, type RemoveChatWords } from "../strings/removeChat";
import { keepTab } from "./AskSheet";
import { useSheetDrag, useSheetExit } from "./hooks";

type Phase =
  | { readonly kind: "opening" }
  | { readonly kind: "ready"; readonly ask: ChatRemovalAsk; readonly approved: boolean }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "done" };

type Busy = null | "confirm" | "keep";

const endReasonOf = (code: string): "signed_out" | "session_ended" =>
  code === "signed_out" ? "signed_out" : "session_ended";

function sayFailure(w: RemoveChatWords, result: Extract<ChatRemovalDone<unknown>, { ok: false }>): string {
  if (result.uncertain) return w.uncertain;
  if (result.offline) return w.offline;
  const own = Object.hasOwn(w.refusal, result.code) ? w.refusal[result.code] : undefined;
  return typeof own === "string" ? own : w.failed;
}

function findSurvivingControl(doc: Document, exclude: HTMLElement | null): HTMLElement | null {
  const candidates = doc.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])");
  for (const el of candidates) {
    if (exclude?.contains(el)) continue;
    if (el.closest("[inert], [hidden]")) continue;
    if (el.getAttribute("aria-hidden") === "true") continue;
    return el;
  }
  return null;
}

export interface RemoveChatSheetProps {
  chat: RemovalChat;
  /** Workspace id this removal belongs to; a change discards any in-flight step. */
  workspace: string;
  api: ChatRemovalApi;
  /** When false, Confirm and Keep stay disabled and the sheet explains why. */
  online: boolean;
  words?: RemoveChatWords;
  /** Called once step 3 succeeds and the chat is gone. */
  onRemoved: (id: string) => void;
  /** Awaited after step-2 approval and before dispatching step 3 so the removal is durably recorded first (returning false aborts step 3). */
  onBeforeRemove?: (id: string, workspace: string, attemptId?: string) => Promise<boolean | void> | boolean | void;
  /** Called when step 3 fails definitively with a non-uncertain refusal or is aborted before dispatch, so only that attempt's unconfirmed record is rolled back. */
  onRemoveNotApplied?: (id: string, workspace: string, attemptId?: string) => void;
  /** Called if step 3 succeeded after the sheet already unmounted or switched workspaces, so local cleanup still runs. */
  onBackgroundRemoved?: (id: string, workspace: string) => void;
  /** Called when step 3 left the device with no clear answer so the host refreshes its chat list from the server. */
  onUncertain?: () => void;
  /** Called if step 3 ended uncertain after the sheet unmounted or switched workspaces. */
  onBackgroundUncertain?: (id: string, workspace: string) => void;
  /** Called when any step answers with a session-ending 401 or 403. */
  onSessionEnded?: (reason?: "signed_out" | "session_ended") => void;
  /** Host-provided focus target when closing after the original opener disappeared or went inert. */
  fallbackFocus?: () => HTMLElement | null;
  /** Controlled leaving flag set by `PhoneFrame` during the <= 250 ms slide-down exit. */
  leaving?: boolean | undefined;
  /** Called when a controlled leaving transition ends early on `transitionend`. */
  onExited?: (() => void) | undefined;
  /** Closes the sheet without removing the chat. */
  close: () => void;
}

export function RemoveChatSheet({
  chat,
  workspace,
  api,
  online,
  words: w = removeChatEn,
  onRemoved,
  onBeforeRemove,
  onRemoveNotApplied,
  onBackgroundRemoved,
  onUncertain,
  onBackgroundUncertain,
  onSessionEnded,
  fallbackFocus,
  leaving,
  onExited,
  close,
}: RemoveChatSheetProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "opening" });
  const [busy, setBusy] = useState<Busy>(null);
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const grab = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const restoredFocusRef = useRef(false);
  const leavingInitRef = useRef(leaving === true);
  const removedRef = useRef(false);
  const base = useId();
  const titleId = `${base}-title`;
  const detailId = `${base}-detail`;

  const { closing, closingRef, requestClose } = useSheetExit(box, scrim, { leaving, close, onExited });
  const isLeaving = () => closing || closingRef.current;
  const blockClosingEvent = (e: { preventDefault(): void; stopPropagation(): void }) => {
    if (!isLeaving()) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Generation and mount guards ensure a late answer after close, unmount or workspace switch changes nothing.
  const liveRef = useRef(true);
  const genRef = useRef(0);
  const attemptSeqRef = useRef(0);
  const busyRef = useRef<Busy>(null);
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const sessionEndedRef = useRef(onSessionEnded);
  sessionEndedRef.current = onSessionEnded;
  const uncertainRef = useRef(onUncertain);
  uncertainRef.current = onUncertain;
  const beforeRemoveRef = useRef(onBeforeRemove);
  beforeRemoveRef.current = onBeforeRemove;
  const removeNotAppliedRef = useRef(onRemoveNotApplied);
  removeNotAppliedRef.current = onRemoveNotApplied;
  const backgroundRemovedRef = useRef(onBackgroundRemoved);
  backgroundRemovedRef.current = onBackgroundRemoved;
  const backgroundUncertainRef = useRef(onBackgroundUncertain);
  backgroundUncertainRef.current = onBackgroundUncertain;
  const fallbackFocusRef = useRef(fallbackFocus);
  fallbackFocusRef.current = fallbackFocus;
  const closeRef = useRef(close);
  closeRef.current = close;

  // Keep focus on the dialog container before hiding or disabling a focused action button so focus never drops to body.
  const keepFocusInSheet = () => {
    if (box.current && document.activeElement instanceof Node && box.current.contains(document.activeElement)) {
      box.current.focus();
    }
  };

  useLayoutEffect(() => {
    if (!online && phase.kind === "ready" && box.current && document.activeElement instanceof HTMLButtonElement && box.current.contains(document.activeElement) && document.activeElement.disabled) {
      box.current.focus();
    }
  }, [online, phase.kind]);

  const sending = busy !== null;
  const shut = () => {
    if (busyRef.current !== null || isLeaving()) return;
    genRef.current += 1;
    requestClose();
  };
  // Dragging down follows the finger 1:1 and only ever cancels (`shut`), never confirms or removes the chat.
  const drag = useSheetDrag({
    direction: "down",
    surface: box,
    scrim,
    scroller: body,
    handle: grab,
    enabled: !sending && !closing,
    onComplete: shut,
  });

  const restoreFocusOnce = useCallback(() => {
    if (restoredFocusRef.current) return;
    const sheetEl = box.current;
    const ownerDoc = sheetEl?.ownerDocument ?? document;
    const before = openerRef.current;
    const canRestore =
      before?.isConnected &&
      !before.closest("[inert], [hidden]") &&
      before.getAttribute("aria-hidden") !== "true" &&
      !(before instanceof HTMLButtonElement && before.disabled);
    if (canRestore) {
      restoredFocusRef.current = true;
      before.focus();
      return;
    }
    const fallback = fallbackFocusRef.current?.() ?? null;
    if (fallback?.isConnected && !fallback.closest("[inert], [hidden]")) {
      restoredFocusRef.current = true;
      fallback.focus();
      return;
    }
    const surviving = findSurvivingControl(ownerDoc, sheetEl);
    if (surviving) {
      restoredFocusRef.current = true;
      surviving.focus();
    }
  }, []);

  // Focus the sheet container as it opens so screen readers announce the title and exact chat name before the buttons, and
  // return focus to the opener (or fallback) as soon as closing begins, or on unmount if still needed.
  useEffect(() => {
    liveRef.current = true;
    const sheetEl = box.current;
    const ownerDoc = sheetEl?.ownerDocument ?? document;
    openerRef.current = ownerDoc.activeElement instanceof HTMLElement ? ownerDoc.activeElement : null;
    restoredFocusRef.current = false;
    if (!leavingInitRef.current) sheetEl?.focus();
    return () => {
      liveRef.current = false;
      genRef.current += 1;
      if (
        !restoredFocusRef.current &&
        (ownerDoc.activeElement === null || ownerDoc.activeElement === ownerDoc.body || sheetEl?.contains(ownerDoc.activeElement))
      ) {
        restoreFocusOnce();
      }
    };
  }, [restoreFocusOnce]);

  useLayoutEffect(() => {
    if (!closing) return;
    genRef.current += 1;
    restoreFocusOnce();
  }, [closing, restoreFocusOnce]);

  // Step 1: open the exact approval-core request on mount (and whenever the target chat identity or workspace changes).
  const chatId = chat.id;
  const chatTitle = chat.title;
  useEffect(() => {
    if (leaving) return;
    const mine = ++genRef.current;
    busyRef.current = null;
    removedRef.current = false;
    setBusy(null);
    setRemoved(false);
    setError(null);
    if (!onlineRef.current) {
      keepFocusInSheet();
      setPhase({ kind: "failed", message: w.offline });
      return;
    }
    keepFocusInSheet();
    setPhase({ kind: "opening" });
    void Promise.resolve()
      .then(() => api.open({ id: chatId, title: chatTitle }))
      .then(
        (opened) => {
          if (!liveRef.current || genRef.current !== mine) return;
          if (!opened.ok) {
            if (opened.ended) {
              sessionEndedRef.current?.(endReasonOf(opened.code));
              closeRef.current();
              return;
            }
            setPhase({ kind: "failed", message: sayFailure(w, opened) });
            return;
          }
          setPhase({ kind: "ready", ask: opened.value, approved: false });
        },
        () => {
          if (!liveRef.current || genRef.current !== mine) return;
          setPhase({ kind: "failed", message: w.failed });
        },
      );
    return () => {
      genRef.current += 1;
    };
  }, [api, chatId, chatTitle, workspace, w, leaving]);

  async function confirm() {
    if (isLeaving() || removedRef.current || busyRef.current !== null || !onlineRef.current || phase.kind !== "ready") return;
    const mine = genRef.current;
    const stepWorkspace = workspace;
    const { ask, approved } = phase;
    busyRef.current = "confirm";
    setBusy("confirm");
    setError(null);
    const attemptBeforeRemove = beforeRemoveRef.current;
    const attemptNotApplied = removeNotAppliedRef.current;
    const attemptBackgroundRemoved = backgroundRemovedRef.current;
    const attemptBackgroundUncertain = backgroundUncertainRef.current;
    let settledYes = approved;
    let step3Confirmed = false;
    try {
      if (!settledYes) {
        const decided = await api.decide(ask, true);
        if (!liveRef.current || genRef.current !== mine) return;
        if (!decided.ok) {
          if (decided.ended) {
            sessionEndedRef.current?.(endReasonOf(decided.code));
            closeRef.current();
            return;
          }
          if (decided.uncertain) {
            // Step 2 never reached step 3, so require a fresh ask instead of retrying or triggering step-3 reconciliation.
            keepFocusInSheet();
            setPhase({ kind: "failed", message: sayFailure(w, { ok: false, code: "changed" }) });
            return;
          }
          if (isTerminalRemovalCode(decided.code)) {
            keepFocusInSheet();
            setPhase({ kind: "failed", message: sayFailure(w, decided) });
            return;
          }
          setError(sayFailure(w, decided));
          return;
        }
        settledYes = true;
        setPhase({ kind: "ready", ask, approved: true });
      }

      const attemptId = `${mine}-${++attemptSeqRef.current}`;
      let persisted: boolean | void = true;
      try {
        persisted = await attemptBeforeRemove?.(chatId, stepWorkspace, attemptId);
      } catch {
        persisted = false;
      }
      if (!liveRef.current || genRef.current !== mine) {
        if (persisted !== false) attemptNotApplied?.(chatId, stepWorkspace, attemptId);
        return;
      }
      if (persisted === false) {
        setError(w.notSent);
        return;
      }
      if (!onlineRef.current) {
        attemptNotApplied?.(chatId, stepWorkspace, attemptId);
        keepFocusInSheet();
        return;
      }

      const removed = await api.remove({ id: chatId, title: chatTitle }, ask);
      if (!liveRef.current || genRef.current !== mine) {
        if (removed.ok) attemptBackgroundRemoved?.(chatId, stepWorkspace);
        else if (removed.uncertain) attemptBackgroundUncertain?.(chatId, stepWorkspace);
        else if (!removed.ended && removed.code === "thread_not_found") attemptBackgroundRemoved?.(chatId, stepWorkspace);
        else if (!removed.ended) attemptNotApplied?.(chatId, stepWorkspace, attemptId);
        return;
      }
      if (!removed.ok) {
        if (removed.ended) {
          sessionEndedRef.current?.(endReasonOf(removed.code));
          closeRef.current();
          return;
        }
        if (removed.uncertain) {
          // Once a delete request left the device with no clear answer, refresh the chat list from the server and stop offering
          // retry from this sheet so the person checks live server state and never sees a contradictory message.
          keepFocusInSheet();
          uncertainRef.current?.();
          setPhase({ kind: "failed", message: w.uncertain });
          return;
        }
        if (removed.code === "thread_not_found") {
          attemptBackgroundRemoved?.(chatId, stepWorkspace);
        } else {
          attemptNotApplied?.(chatId, stepWorkspace, attemptId);
        }
        if (isTerminalRemovalCode(removed.code)) {
          keepFocusInSheet();
          setPhase({ kind: "failed", message: sayFailure(w, removed) });
          return;
        }
        setError(sayFailure(w, removed));
        return;
      }
      step3Confirmed = true;
      removedRef.current = true;
      setRemoved(true);
    } catch {
      if (!liveRef.current || genRef.current !== mine) {
        if (settledYes) attemptBackgroundUncertain?.(chatId, stepWorkspace);
        return;
      }
      if (settledYes) {
        keepFocusInSheet();
        uncertainRef.current?.();
        setPhase({ kind: "failed", message: w.uncertain });
      } else {
        keepFocusInSheet();
        setPhase({ kind: "failed", message: sayFailure(w, { ok: false, code: "changed" }) });
      }
    } finally {
      // Once step 3 is confirmed, keep busy/removed locked through the <= 250 ms post-removal exit slide so no queued
      // click or key press can re-enter confirm().
      if (!step3Confirmed && liveRef.current && genRef.current === mine) {
        if (!onlineRef.current) keepFocusInSheet();
        busyRef.current = null;
        setBusy(null);
      }
    }
    if (step3Confirmed) {
      try {
        onRemoved(chatId);
      } catch {
        // Deletion is already confirmed by the server; preserve the confirmed result without offering another delete or calling onUncertain.
        if (liveRef.current && genRef.current === mine) {
          busyRef.current = null;
          setBusy(null);
          keepFocusInSheet();
          setPhase({ kind: "done" });
        }
      }
    }
  }

  async function keep() {
    if (isLeaving() || removedRef.current || busyRef.current !== null || !onlineRef.current || phase.kind !== "ready" || phase.approved) return;
    const mine = genRef.current;
    const { ask } = phase;
    busyRef.current = "keep";
    setBusy("keep");
    setError(null);
    let closingNow = false;
    try {
      const decided = await api.decide(ask, false);
      if (!liveRef.current || genRef.current !== mine) return;
      if (!decided.ok) {
        if (decided.ended) {
          sessionEndedRef.current?.(endReasonOf(decided.code));
          closeRef.current();
          return;
        }
        if (decided.uncertain) {
          keepFocusInSheet();
          setPhase({ kind: "failed", message: sayFailure(w, { ok: false, code: "changed" }) });
          return;
        }
        if (isTerminalRemovalCode(decided.code)) {
          closingNow = true;
          requestClose();
          return;
        }
        setError(sayFailure(w, decided));
        return;
      }
      closingNow = true;
      requestClose();
    } catch {
      if (!liveRef.current || genRef.current !== mine) return;
      keepFocusInSheet();
      setPhase({ kind: "failed", message: sayFailure(w, { ok: false, code: "changed" }) });
    } finally {
      if (!closingNow && liveRef.current && genRef.current === mine) {
        if (!onlineRef.current) keepFocusInSheet();
        busyRef.current = null;
        setBusy(null);
      }
    }
  }

  const shownTitle = phase.kind === "ready" ? phase.ask.title : chat.title;

  return (
    <>
      <div
        ref={scrim}
        className="pf-scrim pf-sheet-scrim mo-fade"
        data-open={!closing || undefined}
        aria-hidden="true"
        onClick={closing ? undefined : shut}
        data-testid="phone-remove-scrim"
      />
      <section
        ref={box}
        className="pf-sheet pf-drag-sheet mo-fade"
        role="dialog"
        aria-modal={!closing || undefined}
        aria-hidden={closing || undefined}
        inert={closing || undefined}
        aria-labelledby={titleId}
        aria-describedby={detailId}
        aria-busy={sending || undefined}
        tabIndex={-1}
        data-testid="phone-remove-sheet"
        data-chat={chat.id}
        onClickCapture={blockClosingEvent}
        onKeyDownCapture={blockClosingEvent}
        onPointerDownCapture={blockClosingEvent}
        onKeyDown={(e) => {
          if (isLeaving()) return;
          if (e.key === "Escape") {
            e.stopPropagation();
            shut();
          } else {
            keepTab(e, box.current);
          }
        }}
        {...drag}
      >
        <div ref={grab} className="pf-sheet-grab" aria-hidden="true" data-testid="phone-remove-grab" />
        <div ref={body} className="pf-sheet-body">
          <div className="pf-sheet-ask">
            <h2 id={titleId} className="pf-sheet-title">
              {phase.kind === "done" ? w.removed : w.sheetTitle}
            </h2>
            <div id={detailId} className="pf-sheet-detail">
              <p className="pf-sheet-plan" data-testid="phone-remove-title">
                {phase.kind === "done" ? w.removedNote : fill(w.sheetBody, { title: shownTitle })}
              </p>
            </div>
          </div>
          {/* One polite live region announces opening, offline, and refusal updates without assertive alert interruptions. */}
          <div role="status" aria-live="polite" aria-atomic="true">
            {phase.kind === "opening" && (
              <p className="pf-status" data-testid="phone-remove-opening">
                <Pulse />
                {w.opening}
              </p>
            )}
            {phase.kind === "failed" && (
              <p className="pf-sheet-error" data-testid="phone-remove-error">
                {phase.message}
              </p>
            )}
            {phase.kind === "done" && (
              <p className="pf-status" data-testid="phone-remove-done">
                {w.removed}
              </p>
            )}
            {error && (
              <p className="pf-sheet-error" data-testid="phone-remove-error">
                {error}
              </p>
            )}
            {!online && phase.kind === "ready" && (
              <p className="hint pf-flat" data-testid="phone-remove-offline">
                {w.offline}
              </p>
            )}
          </div>
        </div>
        <div className="pf-sheet-buttons">
          {phase.kind === "ready" && (
            <>
              <Button
                kind="danger"
                busy={!closing && !removed && busy === "confirm"}
                busyLabel={w.removing}
                disabled={closing || removed || !online || (sending && busy !== "confirm")}
                onClick={() => void confirm()}
                testId="phone-remove-confirm"
              >
                {w.confirm}
              </Button>
              <Button
                kind="secondary"
                busy={!closing && !removed && busy === "keep"}
                busyLabel={w.keeping}
                disabled={closing || removed || !online || phase.approved || (sending && busy !== "keep")}
                onClick={() => void keep()}
                testId="phone-remove-keep"
              >
                {w.keep}
              </Button>
            </>
          )}
          <Button kind="quiet" disabled={closing || sending} onClick={shut} testId="phone-remove-later">
            {phase.kind === "failed" || phase.kind === "done" ? w.close : w.later}
          </Button>
        </div>
      </section>
    </>
  );
}
