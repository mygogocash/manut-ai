// The find bar of a chat (item 150, extended for UX U03 / #1131), modelled on the terminal's (sessions/term/find-bar.tsx):
// a field, "3 of 12", Match case (Aa, Alt+C), Previous, Next, Reply (for the active match) and Close, at the top right of
// the chat's column only while it is open, so a closed bar covers nothing. Enter and Shift+Enter move between the matches;
// Esc closes it and gives the keyboard back to the chat box. It finds across the chat's messages and its steps, folded
// groups included (finder.ts, read.ts), paints each match without touching the messages (paint.ts) and keeps nothing: what
// was typed goes with the bar, and opening, navigating or closing a match never posts text or alters another thread's draft.
//
// For paged conversations (`Chat.older`), the bar shows when older history has not been searched yet and loads prior pages
// on demand in bounded batches (`olderSearch.ts`), with honest inline error recovery and a stale-response guard across chat
// switches, workspace switches, query changes, sign-out and close.
//
// `FindBarView` draws from props alone, so a test draws each state; `ChatFind` is what a timeline mounts.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKey, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Button } from "@manut/ui-kit";
import "../../sessions/term/find.css";
import "./find.css";
import { ChevronDown, CloseIcon } from "../../ui";
import { composing } from "../../lib/ime";
import { t } from "../../i18n";
import { findCountText } from "../../sessions/term/find-bar";
import { findOptionKey, isFindKey } from "../../sessions/term/engine-input";
import { isMacPlatform } from "../../sessions/term/engine-links";
import type { FindResults } from "../../sessions/term/engine-find";
import { useConnection } from "../../app/connection";
import { draftGen, shopOf, useDraftEpoch, useDraftGen } from "../../app/draftScope";
import { askFrom, chatTarget } from "../../state/chatRoutes";
import { getStore, useStore } from "../../state/store";
import { setReplyDestination, truncateSurrogateSafe } from "../box/replyDestination";
import { makeChatFinder, type ChatFinder } from "./finder";
import { forceOpen, setFinding } from "./folds";
import { registerFindHost, usedFindHost, type FindHost } from "./host";
import {
  FIND_OLDER_PAGE_BATCH,
  makeOlderSearchController,
  OLDER_SEARCH_IDLE,
  type OlderSearchController,
  type OlderSearchState,
} from "./olderSearch";
import { bringIntoView, makePainter, rangeOf, topBlock } from "./paint";
import { readBlocks, type ElLike } from "./read";
import { FIND_PLAIN, type FindOptions } from "./text";

/** What Match case shows: the letters themselves, the same in every language, as the terminal's bar has it. */
const CASE_GLYPH = "Aa";

/** Status text for the incomplete-history / older-page search row, or null when the chat has no older history to mention. */
export function olderStatusText(
  older: OlderSearchState,
  hasOlder: boolean,
  text: string,
  results: FindResults,
): string | null {
  if (older.status === "loading") return t("find.olderSearching");
  if (older.status === "error") return older.error ?? t("find.olderFailed");
  if (!hasOlder) {
    return older.status === "complete" || older.searchedAny ? t("find.olderAllLoaded") : null;
  }
  if (older.batchCapped) return t("find.olderBatchDone", { n: older.loadedPages || FIND_OLDER_PAGE_BATCH });
  if (!text) return t("find.olderNotLoaded");
  return results.count > 0 ? t("find.olderMayExist") : t("find.olderIncomplete");
}

export interface FindBarViewProps {
  text: string;
  options: FindOptions;
  results: FindResults;
  /** True when the conversation still has unloaded older pages before the first shown message. */
  hasOlder?: boolean;
  /** Current state of on-demand older-page search. */
  older?: OlderSearchState;
  /** Trigger bounded on-demand loading of older pages (or retry after a failure). */
  onSearchOlder?: () => void;
  /** Carry the currently highlighted match's conversation into the composer as a removable destination chip. */
  onReply?: () => void;
  barRef?: RefObject<HTMLDivElement | null>;
  inputRef?: RefObject<HTMLInputElement | null>;
  layerRef?: RefObject<HTMLDivElement | null>;
  onText: (text: string) => void;
  onCase: () => void;
  onStep: (dir: 1 | -1) => void;
  onClose: () => void;
}

export function FindBarView(p: FindBarViewProps) {
  const none = !p.text || p.results.count === 0;
  const hasOlder = Boolean(p.hasOlder);
  const older = p.older ?? OLDER_SEARCH_IDLE;
  const countText = findCountText(p.results, p.text);
  const olderLine = olderStatusText(older, hasOlder, p.text, p.results);
  const canReply = Boolean(p.onReply && p.text && p.results.count > 0 && p.results.index >= 0);
  const liveMessage = [countText, olderLine].filter(Boolean).join(". ");
  return (
    <>
      <div
        ref={p.barRef}
        className="tfind cfind"
        role="search"
        aria-label={t("find.chatLabel")}
        data-testid="chat-find"
        onKeyDown={(e) => {
          // Esc closes from the field and from a button the person clicked last, and is not the running answer's Stop
          if (e.key === "Escape" && !composing(e)) {
            e.preventDefault();
            e.stopPropagation();
            p.onClose();
            return;
          }
          if (!composing(e) && findOptionKey(e) === "caseSensitive") {
            e.preventDefault();
            e.stopPropagation();
            p.onCase();
          }
        }}
      >
        <div className="cfind-main">
          <input
            ref={p.inputRef}
            type="text"
            className="tfind-q"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={t("find.placeholder")}
            aria-label={t("find.chatLabel")}
            value={p.text}
            data-testid="chat-find-input"
            onChange={(e) => p.onText(e.target.value)}
            onKeyDown={(e: ReactKey<HTMLInputElement>) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!composing(e) && p.text) {
                  if (p.results.count === 0 && hasOlder && p.onSearchOlder) p.onSearchOlder();
                  else p.onStep(e.shiftKey ? -1 : 1);
                }
              } else if (isFindKey(e.nativeEvent, isMacPlatform(), false)) {
                // find again while the bar is open: back to its field, with what is in it selected
                e.preventDefault();
                e.currentTarget.select();
              }
            }}
          />
          <span className="tfind-n" data-testid="chat-find-count">
            {countText}
          </span>
          <button
            type="button"
            className="tfind-b tfind-opt"
            aria-label={t("find.matchCase")}
            title={t("find.matchCaseTip")}
            aria-pressed={p.options.caseSensitive}
            // a click leaves the keyboard in the field, so Enter goes on to the next match
            onMouseDown={(e) => e.preventDefault()}
            onClick={p.onCase}
            data-testid="chat-find-case"
          >
            {CASE_GLYPH}
          </button>
          <button
            type="button"
            className="tfind-b"
            aria-label={t("find.prev")}
            title={t("find.prev")}
            disabled={none}
            onClick={() => p.onStep(-1)}
            data-testid="chat-find-prev"
          >
            <span className="tfind-up">
              <ChevronDown />
            </span>
          </button>
          <button
            type="button"
            className="tfind-b"
            aria-label={t("find.next")}
            title={t("find.next")}
            disabled={none}
            onClick={() => p.onStep(1)}
            data-testid="chat-find-next"
          >
            <ChevronDown />
          </button>
          {canReply && (
            <Button
              kind="quiet"
              className="cfind-act"
              title={t("find.replyTip")}
              onClick={p.onReply}
              testId="chat-find-reply"
            >
              {t("find.reply")}
            </Button>
          )}
          <button
            type="button"
            className="tfind-b"
            aria-label={t("find.close")}
            title={t("find.close")}
            onClick={p.onClose}
            data-testid="chat-find-close"
          >
            <CloseIcon />
          </button>
        </div>
        {olderLine && (
          <div
            className={`cfind-older${older.status === "error" ? " is-error" : ""}`}
            data-testid="chat-find-older"
            data-state={older.status}
            data-incomplete={hasOlder ? "true" : "false"}
          >
            <span className="cfind-older-text" data-testid="chat-find-older-text">
              {olderLine}
            </span>
            {older.status === "error" && p.onSearchOlder ? (
              <Button kind="secondary" className="cfind-act" onClick={p.onSearchOlder} testId="chat-find-retry">
                {t("find.olderRetry")}
              </Button>
            ) : hasOlder && p.onSearchOlder ? (
              <Button
                kind="quiet"
                className="cfind-act"
                busy={older.status === "loading"}
                onClick={p.onSearchOlder}
                testId="chat-find-older-btn"
              >
                {p.text ? t("find.searchOlder") : t("find.loadOlder")}
              </Button>
            ) : null}
          </div>
        )}
        {/* Single polite live region for the whole find bar: announces match counts, incomplete history, loading and errors. */}
        <span className="vh" role="status" aria-live="polite" aria-atomic="true" data-testid="chat-find-status">
          {liveMessage}
        </span>
      </div>
      {/* the boxes of a web view with no highlights (paint.ts); empty, and out of everyone's way, where it has them */}
      <div className="cf-layer" ref={p.layerRef} aria-hidden="true" />
    </>
  );
}

/** The one short line of the chat that is selected, which is what the person most likely wants to find. */
function selected(root: HTMLElement | null): string {
  const sel = typeof document === "undefined" ? null : document.getSelection();
  if (!root || !sel || sel.isCollapsed || !sel.rangeCount || !root.contains(sel.getRangeAt(0).commonAncestorContainer)) return "";
  const s = sel.toString();
  return s && s.length <= 200 && !/[\r\n]/.test(s) ? s : "";
}

const look = (el: ElLike) => {
  const s = getComputedStyle(el as unknown as Element);
  return { display: s.display, visibility: s.visibility };
};

/** Wait one paint frame so prepended older messages commit to the timeline DOM before Find re-reads blocks. */
const afterPaint = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

/** Human-readable name for the conversation `chat` (thread title when in a thread, else route label or member display name). */
function destinationLabelFor(chat: string): string {
  const st = getStore().getState();
  const target = chatTarget(chat);
  if (target.session) {
    const row = (st.threads[target.bot] ?? []).find((r) => r.thread === target.session);
    if (row) return row.title.trim() || t("thread.untitled");
  }
  return askFrom(st, chat);
}

function FindBar({
  chat,
  epoch,
  scroller,
  hold,
  onClose,
  again,
}: {
  chat: string;
  epoch: number;
  scroller: RefObject<HTMLDivElement | null>;
  hold: RefObject<(() => void) | undefined>;
  onClose: () => void;
  again: RefObject<(() => void) | null>;
}) {
  const s = useStore();
  const conn = useConnection();
  const barRef = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const finder = useRef<ChatFinder | null>(null);
  const olderCtrl = useRef<OlderSearchController | null>(null);
  const [text, setText] = useState(() => selected(scroller.current));
  const [options, setOptions] = useState<FindOptions>(FIND_PLAIN);
  const [results, setResults] = useState<FindResults>({ index: -1, count: 0, capped: false });
  const [olderState, setOlderState] = useState<OlderSearchState>(OLDER_SEARCH_IDLE);
  const [hasComposer, setHasComposer] = useState(false);

  const chatRec = s.chats[chat];
  const hasOlder = Boolean(chatRec?.older);
  const target = chatTarget(chat);
  const canLoadOlder = Boolean(target.session);

  // Refs read by the async older-page controller so closures always observe the latest committed values.
  const textRef = useRef(text);
  const optsRef = useRef(options);
  const offlineRef = useRef(conn.offline);
  const prevBlockKeys = useRef<Set<string>>(new Set());
  useLayoutEffect(() => {
    textRef.current = text;
    optsRef.current = options;
    offlineRef.current = conn.offline;
  }, [text, options, conn.offline]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let gone = false;
    // Offer Reply only when this timeline's pane actually has a composer (never in read-only SideBySide LaneChat).
    setHasComposer(Boolean(el.parentElement?.querySelector("[data-testid=composer]")));
    const painter = makePainter(el, layer.current);
    const f = makeChatFinder({
      read: () => readBlocks(el as unknown as ElLike, { look }),
      top: (blocks) => topBlock(el, blocks),
      // a group held open is drawn at once, so its match can be measured and scrolled to; a bar being torn down is not
      // the time to draw anything (React draws while it commits), and the groups only go back to the person's own state
      fold: (ids) => (gone ? forceOpen(ids) : flushSync(() => forceOpen(ids))),
      paint: (blocks, matches, current) => painter.paint(blocks, matches, current),
      show: (block, match) => {
        const r = rangeOf(block, match.start, match.end);
        const moved = r ? bringIntoView(el, r) : false;
        // Looking at an older match, or in a group the find opened, is the person's own move away from the bottom: the column
        // stops following new messages until they scroll back down. A match already in view, in the open, leaves the view as it
        // was, so a person at the bottom stays there.
        if (moved || block.fold) hold.current?.();
      },
    });
    finder.current = f;
    const off = f.onResults(setResults);

    const ctrl = makeOlderSearchController({
      scope: () => ({
        chat,
        shop: shopOf(),
        signOutGen: draftGen(),
        query: textRef.current,
        caseSensitive: optsRef.current.caseSensitive,
      }),
      cursor: () => getStore().getState().chats[chat]?.older,
      isOffline: () => offlineRef.current || (typeof navigator !== "undefined" && navigator.onLine === false),
      loadPage: async (signal) => {
        if (signal.aborted || !target.session) return;
        // Refresh first so any recently arrived bottom message is already in prevBlockKeys before prepending older rows.
        f.refresh();
        prevBlockKeys.current = f.blockKeys();
        await getStore().actions.threadOlder(target.bot, target.session);
      },
      afterPage: () => afterPaint(),
      focusNewMatch: () => {
        if (gone) return false;
        f.refresh();
        return textRef.current ? f.focusNewMatch(prevBlockKeys.current) : false;
      },
      onState: (next) => {
        if (gone) return;
        // Move focus back to the search input BEFORE unmounting a focused Retry or Load older button.
        const activeEl = typeof document === "undefined" ? null : document.activeElement;
        if (activeEl instanceof HTMLElement && barRef.current?.contains(activeEl)) {
          const testId = activeEl.getAttribute("data-testid");
          const retryGoing = testId === "chat-find-retry" && next.status !== "error";
          const loadGoing = testId === "chat-find-older-btn" && (!getStore().getState().chats[chat]?.older || next.status === "complete" || next.status === "error");
          if (retryGoing || loadGoing) input.current?.focus();
        }
        setOlderState(next);
      },
      offlineMessage: () => t("find.olderOffline"),
      fallbackError: () => t("find.olderFailed"),
    });
    olderCtrl.current = ctrl;

    again.current = () => {
      input.current?.focus();
      input.current?.select();
    };
    again.current();

    // the chat changes while the bar is open (a message, an answer growing): read it again, a moment after it stops moving
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reread = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        f.refresh();
      }, 120);
    };
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(reread);
    mo?.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"] });
    // boxes lie over the page and have to follow it; the browser's own highlights follow it by themselves
    let frame = 0;
    const redraw = () => {
      if (painter.kind !== "boxes" || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        f.repaint();
      });
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(redraw);
    ro?.observe(el);
    el.addEventListener("scroll", redraw, { passive: true });

    // The first read and search wait for this commit to end: the folded groups were drawn hidden in the same pass as the
    // bar, and a search that opens one draws the page again, which React does not do from inside a commit.
    const first = text;
    queueMicrotask(() => {
      if (gone) return;
      f.refresh();
      if (first) f.search(first, FIND_PLAIN);
    });

    return () => {
      gone = true;
      ctrl.dispose();
      olderCtrl.current = null;
      if (timer) clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      mo?.disconnect();
      ro?.disconnect();
      el.removeEventListener("scroll", redraw);
      off();
      f.dispose();
      painter.clear();
      finder.current = null;
      again.current = null;
      setFinding(chat, false);
    };
    // the bar is made once for its chat and workspace epoch; what is typed after goes through the handlers below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, epoch]);

  const focusAfterClose = () => {
    const pane = scroller.current?.parentElement;
    // Focus moves before the bar unmounts so focus never drops to document.body (CodeRabbit UI rule).
    (pane?.querySelector<HTMLElement>("[data-testid=composer]:not(:disabled)") ?? scroller.current)?.focus();
  };

  const close = () => {
    olderCtrl.current?.invalidate(true);
    focusAfterClose();
    onClose();
  };

  const flip = () => {
    const next = { caseSensitive: !options.caseSensitive };
    optsRef.current = next;
    olderCtrl.current?.invalidate();
    setOptions(next);
    finder.current?.search(text, next);
  };

  const handleReply = () => {
    const activeMatch = finder.current?.currentMatch();
    if (!activeMatch) return;
    const st = getStore().getState();
    // Use shopOf() with no argument so an away sign-out (shops.current === null) stays in the open workspace (item 361).
    const currentShop = shopOf();
    const previousReply = st.replyTo[chat] ?? null;
    const rowId = activeMatch.block.key.split(":")[0] || undefined;
    const excerpt = truncateSurrogateSafe(activeMatch.block.text, 96);
    setReplyDestination(
      chat,
      {
        destination: destinationLabelFor(chat),
        targetChat: chat,
        excerpt,
        rowId,
        previousReply,
      },
      currentShop,
    );
    // Suspend any prior external "Reply there" target so the next send stays in this conversation; clearing the chip restores it.
    if (previousReply) getStore().actions.setReplyTo(null, chat);
    close();
  };

  return (
    <FindBarView
      text={text}
      options={options}
      results={results}
      hasOlder={canLoadOlder && hasOlder}
      older={olderState}
      onSearchOlder={canLoadOlder ? () => void olderCtrl.current?.searchOlder() : undefined}
      onReply={hasComposer ? handleReply : undefined}
      barRef={barRef}
      inputRef={input}
      layerRef={layer}
      onText={(v) => {
        textRef.current = v;
        olderCtrl.current?.invalidate();
        setText(v);
        finder.current?.search(v, options);
      }}
      onCase={flip}
      onStep={(dir) => finder.current?.step(dir)}
      onClose={close}
    />
  );
}

/** Mounted by every timeline (chat/parts/Timeline.tsx). It registers the chat as a place ⌘F can open a bar in (host.ts),
 *  and draws the bar while it is open. `hold` tells the timeline to stop following new messages. */
export function ChatFind({ chat, scroller, hold }: { chat: string; scroller: RefObject<HTMLDivElement | null>; hold?: () => void }) {
  const epoch = useDraftEpoch();
  const signOutGen = useDraftGen();
  const scopeKey = `${chat}:${epoch}:${signOutGen}`;
  // The chat + workspace epoch + session generation the bar was opened for: switching chat, switching workspace or signing out closes it.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === scopeKey;
  const isOpen = useRef(false);
  isOpen.current = open;
  const again = useRef<(() => void) | null>(null);
  const holdRef = useRef(hold);
  holdRef.current = hold;
  useEffect(() => {
    const root = () => scroller.current?.parentElement ?? null;
    const host: FindHost = {
      holds: (n) => !!n && !!root()?.contains(n),
      shown: () => (root()?.getClientRects().length ?? 0) > 0,
      open: () => {
        if (isOpen.current) return again.current?.();
        // the bar and the activity lines' hidden steps are drawn in one pass, so the bar finds them the moment it reads
        flushSync(() => {
          setFinding(chat, true);
          setOpenFor(scopeKey);
        });
      },
      close: () => setOpenFor(null),
      isOpen: () => isOpen.current,
    };
    const off = registerFindHost(host);
    const el = root();
    const used = () => usedFindHost(host);
    el?.addEventListener("pointerdown", used, true);
    el?.addEventListener("focusin", used, true);
    return () => {
      off();
      el?.removeEventListener("pointerdown", used, true);
      el?.removeEventListener("focusin", used, true);
    };
  }, [chat, scopeKey, scroller]);
  if (!open) return null;
  return <FindBar key={scopeKey} chat={chat} epoch={epoch} scroller={scroller} hold={holdRef} onClose={() => setOpenFor(null)} again={again} />;
}
