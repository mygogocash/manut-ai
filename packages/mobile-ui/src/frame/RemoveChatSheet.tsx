// Motionless approval sheet for removing a cloud chat (item 339b; docs/pilot-api.md, "Chat", "Removal approvals"):
// renders inside `.pf-sheet.mo-fade` (Arrive in place with zero travel, matching AskSheet.tsx and shellCss.test.ts rule 4).
//
// Opening the sheet runs step 1 (`api.open`) to fetch an approval-core request naming the exact chat title; nothing is deleted
// until the owner presses Remove chat (step 2 approve -> step 3 remove). Keep it settles step 2 as declined and leaves the
// chat intact. Answer later, Escape, tapping the scrim and swiping down close the sheet without answering, except while a
// decision or deletion is in flight.
import { Button, Pulse } from "@manut/ui-kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
import { useSwipe } from "./hooks";

type Phase =
  | { readonly kind: "opening" }
  | { readonly kind: "ready"; readonly ask: ChatRemovalAsk; readonly approved: boolean }
  | { readonly kind: "failed"; readonly message: string };

type Busy = null | "confirm" | "keep";

function sayFailure(w: RemoveChatWords, result: Extract<ChatRemovalDone<unknown>, { ok: false }>): string {
  if (result.uncertain) return w.uncertain;
  if (result.offline) return w.offline;
  return w.refusal[result.code] ?? w.failed;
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
  /** Called when step 3 left the device with no clear answer so the host refreshes its chat list from the server. */
  onUncertain?: () => void;
  /** Called when any step answers with a session-ending 401 or 403. */
  onSessionEnded?: () => void;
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
  onUncertain,
  onSessionEnded,
  close,
}: RemoveChatSheetProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "opening" });
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const base = useId();
  const titleId = `${base}-title`;
  const detailId = `${base}-detail`;

  // Generation and mount guards ensure a late answer after close, unmount or workspace switch changes nothing.
  const liveRef = useRef(true);
  const genRef = useRef(0);
  const busyRef = useRef<Busy>(null);
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const sessionEndedRef = useRef(onSessionEnded);
  sessionEndedRef.current = onSessionEnded;
  const uncertainRef = useRef(onUncertain);
  uncertainRef.current = onUncertain;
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
    if (busyRef.current !== null) return;
    genRef.current += 1;
    close();
  };
  const swipe = useSwipe((way) => {
    if (way === "down") shut();
  });

  // Focus the sheet container as it opens so screen readers announce the title and exact chat name before the buttons, and
  // return focus to the opener on unmount only when it is still connected and not inside an inert container.
  useEffect(() => {
    liveRef.current = true;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.focus();
    return () => {
      liveRef.current = false;
      genRef.current += 1;
      if (before?.isConnected && !before.closest("[inert]")) before.focus();
    };
  }, []);

  // Step 1: open the exact approval-core request on mount (and whenever the target chat identity or workspace changes).
  const chatId = chat.id;
  const chatTitle = chat.title;
  useEffect(() => {
    const mine = ++genRef.current;
    busyRef.current = null;
    setBusy(null);
    setError(null);
    if (!onlineRef.current) {
      setPhase({ kind: "failed", message: w.offline });
      return;
    }
    setPhase({ kind: "opening" });
    void Promise.resolve()
      .then(() => api.open({ id: chatId, title: chatTitle }))
      .then(
        (opened) => {
          if (!liveRef.current || genRef.current !== mine) return;
          if (!opened.ok) {
            if (opened.ended) {
              sessionEndedRef.current?.();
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
  }, [api, chatId, chatTitle, workspace, w]);

  async function confirm() {
    if (busyRef.current !== null || !onlineRef.current || phase.kind !== "ready") return;
    const mine = genRef.current;
    const { ask, approved } = phase;
    busyRef.current = "confirm";
    setBusy("confirm");
    setError(null);
    let settledYes = approved;
    try {
      if (!settledYes) {
        const decided = await api.decide(ask, true);
        if (!liveRef.current || genRef.current !== mine) return;
        if (!decided.ok) {
          if (decided.ended) {
            onSessionEnded?.();
            close();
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

      const removed = await api.remove({ id: chatId, title: chatTitle }, ask);
      if (!liveRef.current || genRef.current !== mine) return;
      if (!removed.ok) {
        if (removed.ended) {
          onSessionEnded?.();
          close();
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
        if (isTerminalRemovalCode(removed.code)) {
          keepFocusInSheet();
          setPhase({ kind: "failed", message: sayFailure(w, removed) });
          return;
        }
        setError(sayFailure(w, removed));
        return;
      }
      onRemoved(chatId);
    } catch {
      if (!liveRef.current || genRef.current !== mine) return;
      if (settledYes) {
        keepFocusInSheet();
        uncertainRef.current?.();
        setPhase({ kind: "failed", message: w.uncertain });
      } else {
        setError(w.failed);
      }
    } finally {
      if (liveRef.current && genRef.current === mine) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  }

  async function keep() {
    if (busyRef.current !== null || !onlineRef.current || phase.kind !== "ready" || phase.approved) return;
    const mine = genRef.current;
    const { ask } = phase;
    busyRef.current = "keep";
    setBusy("keep");
    setError(null);
    try {
      const decided = await api.decide(ask, false);
      if (!liveRef.current || genRef.current !== mine) return;
      if (!decided.ok) {
        if (decided.ended) {
          onSessionEnded?.();
          close();
          return;
        }
        if (isTerminalRemovalCode(decided.code)) {
          close();
          return;
        }
        setError(sayFailure(w, decided));
        return;
      }
      close();
    } catch {
      if (!liveRef.current || genRef.current !== mine) return;
      setError(w.failed);
    } finally {
      if (liveRef.current && genRef.current === mine) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  }

  const shownTitle = phase.kind === "ready" ? phase.ask.title : chat.title;

  return (
    <>
      <div className="pf-scrim pf-sheet-scrim mo-fade" data-open aria-hidden="true" onClick={shut} data-testid="phone-remove-scrim" />
      <section
        ref={box}
        className="pf-sheet mo-fade"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={detailId}
        aria-busy={sending || undefined}
        tabIndex={-1}
        data-testid="phone-remove-sheet"
        data-chat={chat.id}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            shut();
          } else {
            keepTab(e, box.current);
          }
        }}
      >
        <div className="pf-sheet-grab" aria-hidden="true" data-testid="phone-remove-grab" {...swipe} />
        <div className="pf-sheet-body">
          <div className="pf-sheet-ask">
            <h2 id={titleId} className="pf-sheet-title">
              {w.sheetTitle}
            </h2>
            <div id={detailId} className="pf-sheet-detail">
              <p className="pf-sheet-plan" data-testid="phone-remove-title">
                {fill(w.sheetBody, { title: shownTitle })}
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
                busy={busy === "confirm"}
                busyLabel={w.removing}
                disabled={!online || (sending && busy !== "confirm")}
                onClick={() => void confirm()}
                testId="phone-remove-confirm"
              >
                {w.confirm}
              </Button>
              <Button
                kind="secondary"
                busy={busy === "keep"}
                busyLabel={w.keeping}
                disabled={!online || phase.approved || (sending && busy !== "keep")}
                onClick={() => void keep()}
                testId="phone-remove-keep"
              >
                {w.keep}
              </Button>
            </>
          )}
          <Button kind="quiet" disabled={sending} onClick={shut} testId="phone-remove-later">
            {phase.kind === "failed" ? w.close : w.later}
          </Button>
        </div>
      </section>
    </>
  );
}
