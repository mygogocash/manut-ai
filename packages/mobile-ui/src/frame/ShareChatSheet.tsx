// The phone's share sheet for a cloud chat (item 331d; docs/decisions/331d-share-link-rest.md): renders with
// `.pf-sheet.pf-drag-sheet.mo-fade` so it follows the finger 1:1 on drag, springs back with Glide below 45% / 0.5 px/ms,
// and slides down in at most 250 ms on close (unlike AskSheet.tsx, which uses `.pf-sheet` alone and stays still).
//
// Opening it asks the server for the share ask (`chatLinkAsk`, through `ChatShareApi`) and shows exactly what its yes allows:
// the title the link will show, how many messages it carries, whether amounts and names are in it, and who may open it for
// how long. Nothing is shared until the owner presses Make link, which settles that ask once (`chatLinkDecide`); "Link made"
// is said only when that answer carries the link's address. A lost answer is "we could not confirm": the sheet reads the open
// links again before offering anything, and a second answer names the same ask, which the server settles once.
import { Button, Pulse } from "@manut/ui-kit";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CloudShareAsk } from "../cloud/client";
import type { ChatShareApi, ShareDone } from "../cloud/shareChat";
import { fill } from "../strings/frame";
import { shareChatEn, type ShareChatWords } from "../strings/shareChat";
import { keepTab } from "./AskSheet";
import { useSheetDrag, useSheetExit } from "./hooks";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** The refusals to a decision that end its ask: a new ask is needed before anything can be shared. */
const ASK_AGAIN_CODES: ReadonlySet<string> = new Set(["approval_expired", "approval_not_found", "changed"]);

export type SharePhase =
  | { readonly kind: "asking" }
  | { readonly kind: "shown"; readonly ask: CloudShareAsk; readonly note?: string }
  | { readonly kind: "made"; readonly url: string }
  | { readonly kind: "earlier"; readonly linkMade: boolean }
  | { readonly kind: "declined" }
  | { readonly kind: "changed" }
  | { readonly kind: "unknown"; readonly ask: CloudShareAsk; readonly checking: boolean }
  | { readonly kind: "failed"; readonly message: string; readonly askAgain: boolean };

type Busy = null | "confirm" | "decline";

export interface ShareChatSheetProps {
  chat: { readonly id: string; readonly title: string };
  /** The workspace this share belongs to; the host closes the sheet on a switch, and a late answer is dropped. */
  workspace: string;
  api: ChatShareApi;
  online: boolean;
  words?: ShareChatWords;
  /** Called when a step answers that the person's session has ended. */
  onSessionEnded?: (reason: "signed_out" | "session_ended") => void;
  /** Where focus goes on close when the opener is gone or inert. */
  fallbackFocus?: () => HTMLElement | null;
  /** Controlled leaving flag set by `PhoneFrame` during the <= 250 ms slide-down exit. */
  leaving?: boolean | undefined;
  /** Called when a controlled leaving transition ends early on `transitionend`. */
  onExited?: (() => void) | undefined;
  close: () => void;
}

const sayRefusal = (w: ShareChatWords, code: string): string => (Object.hasOwn(w.refusal, code) ? w.refusal[code]! : w.failed);

/** How long the link works, as one whole sentence. */
function lastsOf(w: ShareChatWords, ms: number): string {
  if (ms >= 2 * DAY_MS) return fill(w.lastsDays, { count: Math.round(ms / DAY_MS) });
  if (ms >= DAY_MS) return w.lastsDay;
  return fill(w.lastsHours, { count: Math.max(1, Math.round(ms / HOUR_MS)) });
}

export function ShareChatSheet({ chat, workspace, api, online, words: w = shareChatEn, onSessionEnded, fallbackFocus, leaving, onExited, close }: ShareChatSheetProps) {
  const [phase, setPhase] = useState<SharePhase>({ kind: "asking" });
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const grab = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const restoredFocusRef = useRef(false);
  const leavingInitRef = useRef(leaving === true);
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

  // A late answer after close, unmount, a workspace switch or a new ask changes nothing: every step takes the generation
  // before its first await and drops its result unless that generation is still the latest (rule 1).
  const liveRef = useRef(true);
  const genRef = useRef(0);
  const busyRef = useRef<Busy>(null);
  // The ids of the chat's open links before the decision was sent, or null when they could not be read: what a lost
  // answer's re-read compares against.
  const beforeRef = useRef<Promise<readonly string[] | null> | null>(null);
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const endedRef = useRef(onSessionEnded);
  endedRef.current = onSessionEnded;
  const fallbackRef = useRef(fallbackFocus);
  fallbackRef.current = fallbackFocus;
  const closeRef = useRef(close);
  closeRef.current = close;

  // Focus moves to the sheet before a state change hides or disables the focused button, so it never drops to the page.
  const keepFocusInSheet = () => {
    if (box.current && document.activeElement instanceof Node && box.current.contains(document.activeElement)) box.current.focus();
  };

  // Going offline disables Make link, Don't share and Ask again. The layout effect runs before the browser's focus fixup,
  // so a focused one that was just disabled hands focus to the sheet rather than letting it drop to the page, as
  // RemoveChatSheet.tsx does.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!online && box.current && active instanceof HTMLButtonElement && active.disabled && box.current.contains(active)) box.current.focus();
  }, [online, phase.kind]);

  const endedBy = (done: ShareDone<unknown>): boolean => {
    if (done.ok || done.kind !== "ended") return false;
    endedRef.current?.(done.reason);
    closeRef.current();
    return true;
  };

  const shut = () => {
    if (busyRef.current !== null || isLeaving()) return;
    genRef.current += 1;
    requestClose();
  };
  const drag = useSheetDrag({
    direction: "down",
    surface: box,
    scrim,
    scroller: body,
    handle: grab,
    enabled: busy === null && !closing,
    onComplete: shut,
  });

  const restoreFocusOnce = useCallback(() => {
    if (restoredFocusRef.current) return;
    const usable = (el: HTMLElement | null | undefined): el is HTMLElement =>
      !!el?.isConnected && !el.closest("[inert], [hidden]") && !(el instanceof HTMLButtonElement && el.disabled);
    if (usable(openerRef.current)) {
      restoredFocusRef.current = true;
      openerRef.current.focus();
      return;
    }
    const fallback = fallbackRef.current?.();
    if (usable(fallback)) {
      restoredFocusRef.current = true;
      fallback.focus();
    }
  }, []);

  // Focus the sheet as it opens, so a screen reader reads the title and what would be shared first, and give focus back to
  // the opener as soon as closing begins (or on unmount if still needed).
  useEffect(() => {
    liveRef.current = true;
    const sheetEl = box.current;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    restoredFocusRef.current = false;
    if (!leavingInitRef.current) sheetEl?.focus();
    return () => {
      liveRef.current = false;
      genRef.current += 1;
      if (
        !restoredFocusRef.current &&
        (document.activeElement === null || document.activeElement === document.body || sheetEl?.contains(document.activeElement))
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

  /** Opens a new ask (and reads the chat's open links beside it, for a lost answer to compare with). */
  const askNow = () => {
    if (isLeaving()) return;
    const mine = ++genRef.current;
    busyRef.current = null;
    setBusy(null);
    setError(null);
    setCopyNote(null);
    keepFocusInSheet();
    if (!onlineRef.current) {
      setPhase({ kind: "failed", message: w.offline, askAgain: true });
      return;
    }
    setPhase({ kind: "asking" });
    beforeRef.current = api.linksOn(chat.id).then((read) => (read.ok ? read.value : null), () => null);
    void api.ask(chat.id, false).then((asked) => {
      if (!liveRef.current || genRef.current !== mine) return;
      if (endedBy(asked)) return;
      if (asked.ok) setPhase({ kind: "shown", ask: asked.value });
      else if (asked.kind === "offline") setPhase({ kind: "failed", message: w.offline, askAgain: true });
      else if (asked.kind === "refused") setPhase({ kind: "failed", message: sayRefusal(w, asked.code), askAgain: asked.code !== "not_yours" && asked.code !== "thread_not_found" });
      else setPhase({ kind: "failed", message: w.failed, askAgain: true });
    });
  };

  const askRef = useRef(askNow);
  askRef.current = askNow;
  useEffect(() => {
    if (leaving) return;
    askRef.current();
    return () => {
      genRef.current += 1;
    };
  }, [chat.id, workspace, api, leaving]);

  /** After a lost answer: read the chat's open links again and compare them with before the decision. */
  const check = async (ask: CloudShareAsk, mine: number) => {
    setPhase({ kind: "unknown", ask, checking: true });
    const before = (await beforeRef.current) ?? null;
    if (!liveRef.current || genRef.current !== mine) return;
    const now = await api.linksOn(chat.id);
    if (!liveRef.current || genRef.current !== mine) return;
    if (endedBy(now)) return;
    if (now.ok && before !== null) {
      keepFocusInSheet();
      if (now.value.some((id) => !before.includes(id))) setPhase({ kind: "earlier", linkMade: true });
      else setPhase({ kind: "shown", ask, note: w.notFound });
      return;
    }
    setPhase({ kind: "unknown", ask, checking: false });
  };

  const decide = async (approve: boolean) => {
    if (isLeaving() || busyRef.current !== null || !onlineRef.current || phase.kind !== "shown") return;
    const mine = genRef.current;
    const { ask } = phase;
    const kind: Busy = approve ? "confirm" : "decline";
    busyRef.current = kind;
    setBusy(kind);
    setError(null);
    try {
      // The links before the decision are read first, so a lost answer's re-read has something true to compare with. When
      // that read failed, it is read once more now, before anything is sent: a yes sent with no baseline could never be
      // checked after a lost answer, and a snapshot taken after the yes would hide the link it made.
      if (approve) {
        let before = (await beforeRef.current) ?? null;
        if (!liveRef.current || genRef.current !== mine) return;
        if (before === null) {
          // The whole result is kept, not only its list: a signed-out answer here ends the session like any other read, and
          // the sheet must close and clear the offline copy rather than show a private chat to whoever holds the device.
          const read = await api.linksOn(chat.id).catch((): ShareDone<readonly string[]> => ({ ok: false, kind: "offline" }));
          if (!liveRef.current || genRef.current !== mine) return;
          if (endedBy(read)) return;
          before = read.ok ? read.value : null;
          beforeRef.current = Promise.resolve(before);
          if (before === null) {
            setError(w.noBaseline);
            return;
          }
        }
      }
      if (!liveRef.current || genRef.current !== mine) return;
      const done = await api.decide(ask, approve);
      if (!liveRef.current || genRef.current !== mine) return;
      if (endedBy(done)) return;
      keepFocusInSheet();
      if (done.ok) {
        setPhase(done.value.shared ? { kind: "made", url: done.value.url } : { kind: "declined" });
        return;
      }
      if (done.kind === "unknown") {
        busyRef.current = null;
        setBusy(null);
        await check(ask, mine);
        return;
      }
      if (done.kind === "offline") {
        setError(w.offline);
        return;
      }
      if (done.kind !== "refused") {
        setError(w.failed);
        return;
      }
      if (done.code === "already_decided") setPhase({ kind: "earlier", linkMade: done.linkId !== undefined });
      else if (done.code === "thread_changed") setPhase({ kind: "changed" });
      else if (ASK_AGAIN_CODES.has(done.code)) setPhase({ kind: "failed", message: sayRefusal(w, done.code), askAgain: true });
      else if (done.code === "thread_not_found" || done.code === "approval_owner_mismatch" || done.code === "not_yours") {
        setPhase({ kind: "failed", message: sayRefusal(w, done.code), askAgain: false });
      }
      // Anything else (too many links open, a rate limit) leaves the ask waiting: say why, and the same ask can be answered again.
      else setError(sayRefusal(w, done.code));
    } finally {
      if (liveRef.current && genRef.current === mine) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  };

  const checkAgain = () => {
    if (isLeaving() || phase.kind !== "unknown" || phase.checking) return;
    keepFocusInSheet();
    void check(phase.ask, genRef.current);
  };

  const copy = async (url: string) => {
    if (isLeaving()) return;
    const mine = genRef.current;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!liveRef.current || genRef.current !== mine) return;
    setCopyNote(copied ? w.copied : w.copyFailed);
    if (!copied) linkField.current?.select();
  };

  const sending = busy !== null;
  const title =
    phase.kind === "made" ? w.made : phase.kind === "declined" ? w.declined : w.sheetTitle;

  return (
    <>
      <div
        ref={scrim}
        className="pf-scrim pf-sheet-scrim mo-fade"
        data-open={!closing || undefined}
        aria-hidden="true"
        onClick={closing ? undefined : shut}
        data-testid="phone-share-scrim"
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
        data-testid="phone-share-sheet"
        data-chat={chat.id}
        data-phase={phase.kind}
        onClickCapture={blockClosingEvent}
        onKeyDownCapture={blockClosingEvent}
        onPointerDownCapture={blockClosingEvent}
        onKeyDown={(e) => {
          if (isLeaving()) return;
          if (e.key === "Escape") {
            e.stopPropagation();
            shut();
          } else keepTab(e, box.current);
        }}
        {...drag}
      >
        <div ref={grab} className="pf-sheet-grab" aria-hidden="true" data-testid="phone-share-grab" />
        <div ref={body} className="pf-sheet-body">
          <div className="pf-sheet-ask">
            <h2 id={titleId} className="pf-sheet-title">
              {title}
            </h2>
            <div id={detailId} className="pf-sheet-detail">
              {phase.kind === "shown" || phase.kind === "unknown" ? (
                <ul className="pf-sheet-plan" data-testid="phone-share-plan">
                  <li data-testid="phone-share-title">{fill(w.chatTitle, { title: phase.ask.title })}</li>
                  <li data-testid="phone-share-messages">
                    {phase.ask.messages > phase.ask.copiesNewest
                      ? fill(w.messagesNewest, { shown: phase.ask.copiesNewest, count: phase.ask.messages })
                      : fill(w.messagesAll, { count: phase.ask.messages })}
                  </li>
                  <li data-testid="phone-share-details">{phase.ask.includeDetails ? w.detailsShown : w.detailsHidden}</li>
                  <li>{lastsOf(w, phase.ask.linkLastsMs)}</li>
                </ul>
              ) : phase.kind === "made" ? (
                <>
                  <p className="pf-sheet-plan">{w.madeNote}</p>
                  <input
                    ref={linkField}
                    className="k-input"
                    readOnly
                    value={phase.url}
                    aria-label={w.linkLabel}
                    data-testid="phone-share-url"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </>
              ) : (
                <p className="pf-sheet-plan" data-testid="phone-share-title">
                  {fill(w.chatTitle, { title: chat.title })}
                </p>
              )}
            </div>
          </div>
          {/* One polite live region for every change of state, once per change. */}
          <div role="status" aria-live="polite" aria-atomic="true" data-testid="phone-share-status">
            {phase.kind === "asking" && (
              <p className="pf-status">
                <Pulse />
                {w.asking}
              </p>
            )}
            {phase.kind === "shown" && phase.note && <p className="hint pf-flat">{phase.note}</p>}
            {phase.kind === "made" && <p className="pf-status">{copyNote ?? w.made}</p>}
            {phase.kind === "earlier" && <p className="pf-sheet-error">{phase.linkMade ? w.earlierLink : w.earlierNo}</p>}
            {phase.kind === "changed" && <p className="pf-sheet-error">{w.changed}</p>}
            {phase.kind === "unknown" && (
              <p className="pf-sheet-error">
                {w.unknown} {phase.checking ? w.checking : null}
              </p>
            )}
            {phase.kind === "failed" && <p className="pf-sheet-error">{phase.message}</p>}
            {error && <p className="pf-sheet-error">{error}</p>}
            {!online && phase.kind === "shown" && <p className="hint pf-flat">{w.offline}</p>}
          </div>
        </div>
        <div className="pf-sheet-buttons">
          {phase.kind === "shown" && (
            <>
              <Button
                kind="primary"
                busy={!closing && busy === "confirm"}
                busyLabel={w.confirming}
                disabled={closing || !online || (sending && busy !== "confirm")}
                onClick={() => void decide(true)}
                testId="phone-share-confirm"
              >
                {w.confirm}
              </Button>
              <Button
                kind="secondary"
                busy={!closing && busy === "decline"}
                busyLabel={w.declining}
                disabled={closing || !online || (sending && busy !== "decline")}
                onClick={() => void decide(false)}
                testId="phone-share-decline"
              >
                {w.decline}
              </Button>
            </>
          )}
          {phase.kind === "made" && (
            <Button kind="primary" disabled={closing} onClick={() => void copy(phase.url)} testId="phone-share-copy">
              {w.copy}
            </Button>
          )}
          {phase.kind === "unknown" && (
            <Button kind="secondary" disabled={closing} busy={!closing && phase.checking} busyLabel={w.checking} onClick={checkAgain} testId="phone-share-check">
              {w.checkAgain}
            </Button>
          )}
          {(phase.kind === "changed" || (phase.kind === "failed" && phase.askAgain)) && (
            <Button kind="secondary" disabled={closing || !online} onClick={() => askNow()} testId="phone-share-ask-again">
              {w.askAgain}
            </Button>
          )}
          <Button kind="quiet" disabled={closing || sending} onClick={shut} testId="phone-share-later">
            {phase.kind === "shown" || phase.kind === "asking" ? w.later : w.close}
          </Button>
        </div>
      </section>
    </>
  );
}
