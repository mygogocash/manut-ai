// What Needs you reads and does beyond its rows (items 362 and 380d): whether the start's reads are over, Try again, "You answered N today",
// the asks that ended while it was open, how its cards are arranged and which groups are open, when a press on a card is not taken, where the
// focus goes, and J and K. Each is a hook so NeedsPage.tsx stays a view; the rules they apply are in needsStates.ts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { answeredToday, answersVersion, nextDayStartIn, subscribeAnswers } from "../app/answers";
import { OPENED_HOLD_MS } from "../chat/cards/MessageBox";
import {
  foldCardElement,
  readMotionTokens,
  safeAnimate,
  sanitiseFoldGhost,
  SLIDE_ANIM_ID,
  SLIDE_GRACE_MS,
  SLIDE_OFFSET_ATTR,
  translateYOf,
  type CardMotionTokens,
} from "../chat/cards/Cards.slot";
import { kitAnswered } from "../code/kitAsks";
import { prefersReducedMotion } from "../lib/reducedMotion";
import { workspaceZone } from "../lib/zone";
import { getStore, type AppState, type Ask } from "../state/store";
import { arrange, askRowKey, asksRead, holdEnded, keysAreTheirs, memberKey, movedFrom, movedTo, stepOf, type Arrangement, type Asker, type AsksRead, type Held, type OpenAsk } from "./needsStates";

/** Where the read of what is waiting stands: the store's own state, and whether the start's reads are over (`resumed`, which the store
 *  settles once whether they worked or not). Until then an empty list is not "Nothing needs you". */
export function useAsksRead(s: AppState): AsksRead {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    // A late answer changes nothing (rule 1): a page that closed before the start ended is not written to.
    let live = true;
    void getStore().resumed.then(() => {
      if (live) setStarted(true);
    });
    return () => {
      live = false;
    };
  }, []);
  return asksRead(s, started);
}

/** Try again: reads what the page could not read (the store's `rereadAsks`) and says so while it does. A press while a read is on its
 *  way does nothing, so two presses make one read; a read that ends after the page closed, after a workspace switch, or after another
 *  read began changes nothing (CodeRabbit rules 1, 2 and 5). */
export function useRetry(workspace: string, read: AsksRead) {
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const turn = useRef(0);
  const busy = useRef(false);
  useLayoutEffect(() => {
    if (attempt && read !== "failed") setAttempt(0);
  }, [read, attempt]);
  useLayoutEffect(() => {
    setAttempt(0);
    turn.current += 1;
    busy.current = false;
    setRetrying(false);
    return () => {
      turn.current += 1;
      busy.current = false;
    };
  }, [workspace]);
  const retry = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    const mine = (turn.current += 1);
    setRetrying(true);
    getStore()
      .actions.rereadAsks()
      .catch(() => false)
      .finally(() => {
        // Cleared whatever happened, in finally (rule 2); only the active retry clears busy and the view, so a slow retry from
        // an earlier workspace can neither unlock nor clear the current workspace's retry (rules 1 and 5).
        if (turn.current === mine) {
          busy.current = false;
          setRetrying(false);
          setAttempt((n) => n + 1);
        }
      });
  }, []);
  return { retrying, retry, attempt };
}

/** The list covers every workspace. Include the local log once and use the selection while the list is unavailable.
 *  Refresh at the earliest midnight among the clocks in use, then arm the next one. */
export function useAnsweredToday({ list, current }: AppState["shops"]): number {
  useSyncExternalStore(subscribeAnswers, answersVersion, answersVersion);
  const local = workspaceZone(null);
  const clocks = useMemo(() => {
    const ids = new Set(list.length ? list.map((shop) => shop.id) : [current ?? ""]);
    ids.add("");
    return [...ids].map((id) => ({ id, zone: id ? workspaceZone(id) : local }));
  }, [list, current, local]);
  const [days, setDays] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const zones = new Set(clocks.map(({ zone }) => zone));
    const midnight = Math.min(...[...zones].map((zone) => nextDayStartIn(zone, now)));
    const h = setTimeout(() => setDays((n) => n + 1), midnight - now + 1_000);
    return () => clearTimeout(h);
  }, [clocks, days]);
  const now = Date.now();
  return clocks.reduce((sum, { id, zone }) => sum + answeredToday(id, now, zone), 0);
}

/** An ask Kit's level answered by itself never waited on the person, however long its card was in the chat before that was known. */
const byItself = (a: OpenAsk): boolean => kitAnswered(a.bot, a.request) !== undefined;

/** The asks that ended while the page was open, by `askRowKey` (needsStates.ts `holdEnded`). They are worked out while the page is drawn, so an
 *  ask that ends keeps its card in the very same place in the tree: the card then closes as it does in a chat, and hands its focus on. */
export function useEnded(workspace: string, asks: readonly Ask[]): readonly string[] {
  const open = useMemo(() => asks.map((a): OpenAsk => ({ key: askRowKey(a), bot: a.bot, request: a.item.request_id })), [asks]);
  const [held, setHeld] = useState<Held>(() => holdEnded(null, workspace, open));
  const now = holdEnded(held, workspace, open, byItself);
  if (now !== held) setHeld(now);
  return now.ended;
}

/** The order of the groups the page shows its cards in, or null for one flat list, held while the page is open (needsStates.ts `arrange`). `step`
 *  goes on the list: the person's first step into a card, by the keyboard or the pointer, holds it from then on, also while the start's reads
 *  are still on their way, since a regroup would take the words they begin to write there. */
export function useArrangement(workspace: string, rows: readonly (Asker & { readonly ended?: boolean })[], read: AsksRead) {
  const reading = read === "loading";
  const [held, setHeld] = useState<Arrangement>(() => arrange(null, workspace, rows, reading));
  const now = arrange(held, workspace, rows, reading);
  if (now !== held) setHeld(now);
  const into = (e: React.SyntheticEvent) => {
    if (now.fixed || !(e.target instanceof Element && e.target.closest(CARD))) return;
    setHeld((was) => (was.workspace === workspace ? { ...was, fixed: true } : was));
  };
  // a button pressed by the pointer takes no focus in WebKit, so a press is a step of its own
  return { groups: now.groups, step: { onFocus: into, onClick: into } };
}

/** The groups the person opened, kept for one workspace: a switch of workspace starts them all closed again (rule 5). */
export function useOpenGroups(workspace: string): { open: ReadonlySet<string>; toggle: (key: string) => void } {
  const [held, setHeld] = useState<{ workspace: string; keys: ReadonlySet<string> }>({ workspace, keys: new Set() });
  const keys = held.workspace === workspace ? held.keys : new Set<string>();
  const toggle = useCallback(
    (key: string) =>
      setHeld((now) => {
        const was = now.workspace === workspace ? now.keys : new Set<string>();
        const next = new Set(was);
        if (!next.delete(key)) next.add(key);
        return { workspace, keys: next };
      }),
    [workspace],
  );
  return { open: keys, toggle };
}

/** What a step lands on: a card, a row's open button, or a group's heading, in the order the page draws them. */
const STOP = "[data-need-stop]";
/** An ask on the page, whether it waits or is over. */
const CARD = "li[data-ask]";
/** On an ask that only just moved, came or changed: no press on it is taken yet. */
const MOVED = "data-moved";
/** A card no further than this from where it was, in px, has not moved: a zoomed window rounds a place differently from one time to the next. */
const SAME_PLACE = 1;

/** How far down the list a card rests in layout, without counting any running translateY transform on the card.
 *  Uses getBoundingClientRect relative to the list (not offsetTop, whose offsetParent shifts when the page body's
 *  arrival fade finishes) and subtracts the card's active vertical transform so a mid-slide measurement never sees
 *  a sliding card as having moved again or restarts its hold. */
export const placeIn = (list: HTMLElement, card: HTMLElement): number =>
  card.getBoundingClientRect().top - translateYOf(card) - list.getBoundingClientRect().top;

interface HoldRecord {
  gen: number;
  anim: Animation | null;
  slideTimer: ReturnType<typeof setTimeout> | null;
  holdTimer: ReturnType<typeof setTimeout> | null;
  sliding: boolean;
}

interface ElementSnap {
  readonly source: HTMLElement;
  readonly preClone: HTMLElement | null;
  readonly width: number;
  readonly height: number;
  readonly radius: string;
  readonly turn: string | undefined;
}

interface LiSnap {
  main: ElementSnap | null;
  followup: ElementSnap | null;
}

const OPEN_MAIN_CARD = '.need-ask > .card:not([data-testid="card-batch-summary"]):not([data-testid="card-send-failed"])';
const OPEN_FOLLOWUP_CARD = '.card-batch-followup > .card:not([data-testid="card-send-failed"])';
const SETTLED_MAIN_TARGET = '[data-testid="card-line"], [data-testid="card-batch-summary"]';

function consumeSlideOffset(li: HTMLElement): number {
  const raw = li.getAttribute(SLIDE_OFFSET_ATTR);
  if (raw === null) return 0;
  li.removeAttribute(SLIDE_OFFSET_ATTR);
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function scrollPortOf(list: HTMLElement): { scrollTop: number; top: number } {
  let el: HTMLElement | null = list.parentElement;
  while (el) {
    const oy = typeof getComputedStyle === "function" ? getComputedStyle(el).overflowY : "";
    if (oy === "auto" || oy === "scroll" || oy === "overlay") {
      return { scrollTop: el.scrollTop, top: el.getBoundingClientRect().top };
    }
    el = el.parentElement;
  }
  const scroller = list.ownerDocument.scrollingElement;
  return { scrollTop: scroller ? scroller.scrollTop : 0, top: 0 };
}

/** True when a grouped batch row had at least one more reply transition to ended than on the previous render. */
function hasMoreEnded(prev: string | undefined, next: string | undefined): boolean {
  if (prev === undefined || next === undefined || prev === next) return false;
  const count = (s: string) => s.split("|").filter((part) => part === "ended").length;
  return count(next) > count(prev);
}

/** No press lands on a card while it slides or in the moment after it stops, first came, or began to ask something else
 *  (items 380d and M2). An answered card folds to its one line in Move time (360 ms) and the waiting cards below glide up
 *  into the space with Move and no bounce. Throughout the slide, and for `OPENED_HOLD_MS` (700 ms) after the slide ends
 *  or is cancelled (never from when it began), pointer presses and number keys do nothing on those cards while their
 *  buttons stay visibly fainter via `data-moved`. Every card is held when an ask ends, since a page scrolled to its end
 *  moves the cards above it too, and otherwise the ones that moved or ask something else now (needsStates.ts `askTurn`).
 *
 *  Only a press that aims at a place is held: a pointer's, and a number key, which answers whichever card has the focus.
 *  Enter and Space press the one button the person put the focus on, wherever it has gone since. A key held down is one
 *  press, as on the card itself, so what it repeats never reaches the next card. Text being typed, an open menu and a
 *  dialog keep their keys.
 *
 *  `waiting` is what each row that still waits asks, by the row's key. The mark is on the element, not in the page's
 *  state, so nothing is drawn again for it. If an animation is missing or fails, the hold still runs on a timer. */
export function useStillCards(root: RefObject<HTMLElement | null>, waiting: ReadonlyMap<string, string>, workspace?: string) {
  const seenAs = useRef(new WeakMap<HTMLElement, { readonly place: number; readonly height: number; readonly turn: string | undefined }>());
  const holds = useRef(new Map<HTMLElement, HoldRecord>());
  const cardSnaps = useRef(new WeakMap<HTMLElement, LiSnap>());
  const foldCleanups = useRef(new Set<() => void>());
  const lastListTop = useRef<number | null>(null);
  const asks = useRef(waiting);

  const clearFolds = useCallback(() => {
    for (const clean of [...foldCleanups.current]) clean();
    foldCleanups.current.clear();
  }, []);

  const cancelHoldWork = (rec: HoldRecord) => {
    if (rec.slideTimer !== null) {
      clearTimeout(rec.slideTimer);
      rec.slideTimer = null;
    }
    if (rec.holdTimer !== null) {
      clearTimeout(rec.holdTimer);
      rec.holdTimer = null;
    }
    if (rec.anim) {
      const anim = rec.anim;
      rec.anim = null;
      try {
        anim.cancel();
      } catch {
        // Ignore already-cancelled animations during interruption or unmount.
      }
    }
    rec.sliding = false;
  };

  const ensureHold = (li: HTMLElement): HoldRecord => {
    let rec = holds.current.get(li);
    if (!rec) {
      rec = { gen: 0, anim: null, slideTimer: null, holdTimer: null, sliding: false };
      holds.current.set(li, rec);
    }
    return rec;
  };

  const armHoldTimer = useCallback((li: HTMLElement, rec: HoldRecord, gen: number) => {
    if (rec.holdTimer !== null) clearTimeout(rec.holdTimer);
    rec.holdTimer = setTimeout(() => {
      if (rec.gen !== gen) return;
      rec.holdTimer = null;
      li.removeAttribute(MOVED);
      holds.current.delete(li);
    }, OPENED_HOLD_MS);
  }, []);

  const holdStill = useCallback(
    (li: HTMLElement) => {
      const rec = ensureHold(li);
      const gen = (rec.gen += 1);
      cancelHoldWork(rec);
      li.setAttribute(MOVED, "");
      armHoldTimer(li, rec, gen);
    },
    [armHoldTimer],
  );

  const slideAndHold = useCallback(
    (li: HTMLElement, dy: number, tokens: CardMotionTokens) => {
      const rec = ensureHold(li);
      const gen = (rec.gen += 1);
      cancelHoldWork(rec);
      li.setAttribute(MOVED, "");
      rec.sliding = true;

      const finishSlide = () => {
        if (rec.gen !== gen || !rec.sliding) return;
        rec.sliding = false;
        const stray = rec.anim;
        rec.anim = null;
        if (rec.slideTimer !== null) {
          clearTimeout(rec.slideTimer);
          rec.slideTimer = null;
        }
        if (stray && stray.playState === "running") {
          try {
            stray.cancel();
          } catch {
            // Ignore animations that already settled before the timer fired.
          }
        }
        armHoldTimer(li, rec, gen);
      };

      const anim = safeAnimate(
        li,
        [{ transform: `translateY(${dy}px)` }, { transform: "none" }],
        { duration: tokens.moveMs, easing: tokens.moveEasing, fill: "none" },
        tokens.plainEasing,
      );
      if (!anim) {
        finishSlide();
        return;
      }
      anim.id = SLIDE_ANIM_ID;
      rec.anim = anim;

      if (typeof anim.finished?.then === "function") {
        // Fallback timer guarantees the post-slide hold always starts even if a WAAPI finished promise never settles.
        rec.slideTimer = setTimeout(finishSlide, tokens.moveMs + SLIDE_GRACE_MS);
        void anim.finished.then(finishSlide, finishSlide);
      } else {
        rec.slideTimer = setTimeout(finishSlide, tokens.moveMs);
      }
    },
    [armHoldTimer],
  );

  const captureSnaps = useCallback((list: HTMLElement, forceGroupedClone = false) => {
    for (const li of list.querySelectorAll<HTMLElement>(CARD)) {
      const turn = asks.current.get(li.dataset.ask ?? "");
      const prev = cardSnaps.current.get(li);
      const mainEl = li.querySelector<HTMLElement>(OPEN_MAIN_CARD);
      let main: ElementSnap | null = null;
      if (mainEl) {
        const rect = mainEl.getBoundingClientRect();
        if (rect.height > 0 && rect.width > 0) {
          const isGroupedCard = mainEl.dataset.testid === "card-grouped-reply";
          const radius = typeof getComputedStyle === "function" ? getComputedStyle(mainEl).borderRadius : "";
          const prevMain = prev?.main;
          const prevClone = prevMain?.preClone ?? null;
          const reuseClone =
            isGroupedCard &&
            !forceGroupedClone &&
            prevClone !== null &&
            prevMain?.source === mainEl &&
            prevMain.turn === turn &&
            Math.abs(prevMain.height - rect.height) <= SAME_PLACE &&
            Math.abs(prevMain.width - rect.width) <= SAME_PLACE;
          main = {
            source: mainEl,
            // GroupedReplyCard reuses its outer div element when flipping to its summary, so pre-clone its open visual state.
            preClone: isGroupedCard ? (reuseClone ? prevClone : sanitiseFoldGhost(mainEl)) : null,
            width: rect.width,
            height: rect.height,
            radius,
            turn,
          };
        }
      }

      const followupEl = li.querySelector<HTMLElement>(OPEN_FOLLOWUP_CARD);
      let followup: ElementSnap | null = null;
      if (followupEl) {
        const rect = followupEl.getBoundingClientRect();
        if (rect.height > 0 && rect.width > 0) {
          const radius = typeof getComputedStyle === "function" ? getComputedStyle(followupEl).borderRadius : "";
          followup = { source: followupEl, preClone: null, width: rect.width, height: rect.height, radius, turn };
        }
      }

      cardSnaps.current.set(li, { main, followup });
    }
  }, []);

  const look = useCallback(
    (every = false, forceGroupedClone = false) => {
      const list = root.current;
      if (!list) return;
      const reduced = prefersReducedMotion();
      const tokens = readMotionTokens(list.ownerDocument);
      const listRect = list.getBoundingClientRect();
      const prevListTop = lastListTop.current;
      const anchorShift = prevListTop === null ? 0 : listRect.top - prevListTop;
      lastListTop.current = listRect.top;
      const port = scrollPortOf(list);
      let foldedAbove = false;
      let offscreenShrunk = 0;

      for (const li of list.querySelectorAll<HTMLElement>(CARD)) {
        const savedOffset = consumeSlideOffset(li);
        const currentTy = translateYOf(li);
        const liRect = li.getBoundingClientRect();
        const place = liRect.top - currentTy - listRect.top;
        const height = liRect.height;
        const turn = asks.current.get(li.dataset.ask ?? "");
        const was = seenAs.current.get(li);
        const priorOffset = currentTy + savedOffset;
        const prevBottom = prevListTop !== null && was ? prevListTop + was.place + was.height : null;
        const wasAbovePort =
          port.scrollTop > 0 &&
          ((prevBottom !== null && prevBottom <= port.top + SAME_PLACE) || (was !== undefined && liRect.bottom <= port.top + SAME_PLACE));

        // Fold any visible open card inside this row that just settled to its line (or completed batch summary).
        const snap = cardSnaps.current.get(li);
        if (snap && !reduced && tokens.moveMs > 0) {
          const hasOpenEditor = li.querySelector('[data-testid="card-change-words"]') !== null;
          const isEnded = li.querySelector('[data-testid="needs-ended"]') !== null;
          if (snap.main && !hasOpenEditor && isEnded) {
            const target = li.querySelector<HTMLElement>(SETTLED_MAIN_TARGET);
            const stillOpenMain = li.querySelector<HTMLElement>(OPEN_MAIN_CARD);
            if (target && !stillOpenMain) {
              foldedAbove = true;
              if (!wasAbovePort) {
                const ghost = snap.main.preClone ?? sanitiseFoldGhost(snap.main.source);
                let clean: (() => void) | null = null;
                clean = foldCardElement({
                  host: list,
                  ghost,
                  oldWidth: snap.main.width,
                  oldHeight: snap.main.height,
                  oldRadius: snap.main.radius,
                  target,
                  tokens,
                  topOffset: currentTy,
                  onDone: () => {
                    if (clean) foldCleanups.current.delete(clean);
                  },
                });
                if (clean) foldCleanups.current.add(clean);
              }
            }
          }
          if (snap.followup && !hasOpenEditor) {
            const followupBox = li.querySelector<HTMLElement>(".card-batch-followup");
            const followupLine = followupBox?.querySelector<HTMLElement>('[data-testid="card-line"]');
            const followupStillOpen = followupBox?.querySelector<HTMLElement>('.card:not([data-testid="card-send-failed"])');
            if (followupLine && !followupStillOpen) {
              foldedAbove = true;
              if (!wasAbovePort) {
                const ghost = sanitiseFoldGhost(snap.followup.source);
                let clean: (() => void) | null = null;
                clean = foldCardElement({
                  host: list,
                  ghost,
                  oldWidth: snap.followup.width,
                  oldHeight: snap.followup.height,
                  oldRadius: snap.followup.radius,
                  target: followupLine,
                  tokens,
                  topOffset: currentTy,
                  onDone: () => {
                    if (clean) foldCleanups.current.delete(clean);
                  },
                });
                if (clean) foldCleanups.current.add(clean);
              }
            }
          }
        }

        const layoutDy = was ? was.place - place : 0;
        const movedInLayout = was !== undefined && Math.abs(layoutDy) > SAME_PLACE;
        const turnChanged = was !== undefined && was.turn !== turn;
        const needsResume = Math.abs(savedOffset) > SAME_PLACE;
        const isNew = was === undefined;

        if (!every && !isNew && !movedInLayout && !turnChanged && !needsResume) {
          if (was && Math.abs(was.height - height) > SAME_PLACE) {
            seenAs.current.set(li, { place, height, turn });
            if (wasAbovePort && was.height > height) offscreenShrunk += was.height - height;
          }
          continue;
        }

        seenAs.current.set(li, { place, height, turn });

        // Subtract browser scroll-anchoring compensation (whether already applied or pending for off-screen rows that
        // just shrank above the scrollport) so a card pinned on screen by scroll anchoring never gets a spurious slide.
        let visualDy = 0;
        if (movedInLayout || needsResume) {
          const effectiveAnchor = layoutDy > 0 ? Math.max(Math.max(0, anchorShift), Math.min(port.scrollTop, offscreenShrunk)) : 0;
          const compensated = layoutDy > 0 ? Math.max(0, layoutDy - effectiveAnchor) : layoutDy;
          visualDy = compensated + priorOffset;
        }

        if (wasAbovePort && was && was.height - height > SAME_PLACE) {
          offscreenShrunk += was.height - height;
        }

        const existing = holds.current.get(li);
        // Only glide waiting asks upward when an ask above them ended/folded (or resuming such a slide); downward shifts
        // from headers, notices, or an open editor stay still in place and are still held via data-moved.
        if (visualDy > SAME_PLACE && (every || needsResume || foldedAbove) && !reduced && tokens.moveMs > 0) {
          slideAndHold(li, visualDy, tokens);
        } else if (existing?.sliding && !reduced && tokens.moveMs > 0) {
          // Still sliding (for example, words changed mid-slide): stay marked held so the full 700 ms begins when the slide stops.
          li.setAttribute(MOVED, "");
        } else {
          holdStill(li);
        }
      }

      captureSnaps(list, forceGroupedClone);
    },
    [root, slideAndHold, holdStill, captureSnaps],
  );

  // Clear in-flight fold ghosts when switching workspaces so nothing from an earlier workspace lingers.
  useLayoutEffect(() => {
    clearFolds();
    lastListTop.current = null;
  }, [workspace, clearFolds]);

  useLayoutEffect(() => {
    const ended = [...asks.current.entries()].some(([key, prevTurn]) => !waiting.has(key) || hasMoreEnded(prevTurn, waiting.get(key)));
    asks.current = waiting;
    look(ended);
  });

  useEffect(() => {
    const held = holds.current;
    const el = root.current;
    // a card can grow without the page being drawn: its editor opens, a font arrives, the window is made narrower
    const seen = !el || typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => look());
    if (el) seen?.observe(el);
    // A card can also flip between open and settled summary on its own local state (such as GroupedReplyCard clearing
    // busy after its last reply settles) without re-rendering NeedsPage; observe card subtree mutations so folds and
    // slides fire before paint and without waiting for a later page render. Ignore direct list-level ghost insertions.
    const mutated =
      !el || typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver((records) => {
            if (records.some((r) => r.target instanceof Element && r.target.closest(CARD) !== null)) look();
          });
    if (el) mutated?.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid"] });
    // Keep the list's last viewport top fresh across user scrolls so scroll-anchoring detection never sees a manual scroll.
    const onScroll = () => {
      if (root.current) lastListTop.current = root.current.getBoundingClientRect().top;
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      seen?.disconnect();
      mutated?.disconnect();
      document.removeEventListener("scroll", onScroll, { capture: true });
      clearFolds();
      // each mark goes with its timers and animations: were this to run again over the same cards, they would stay held for good
      for (const [li, rec] of held) {
        rec.gen += 1;
        cancelHoldWork(rec);
        li.removeAttribute(MOVED);
      }
      held.clear();
    };
  }, [look, root, clearFolds]);
  const hold = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  return {
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      // a click no pointer made (Enter or Space on a button) counts none
      if (e.detail === 0 || !(e.target instanceof Element) || e.target.closest("[role='dialog'], [role='alertdialog'], dialog")) return;
      look(false, true);
      if (e.target.closest(`${CARD}[${MOVED}]`)) hold(e);
    },
    onKeyDownCapture: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !(e.target instanceof Element) || keysAreTheirs(e.target)) return;
      const card = e.target.closest(CARD);
      const number = /^\d$/.test(e.key);
      // Space on the card itself scrolls the page, and goes on doing so while it is held
      if (!card || !(number || ((e.key === "Enter" || e.key === " ") && e.target.closest("button, a[href], summary")))) return;
      look(false, true);
      if (e.repeat || (number && card.hasAttribute(MOVED))) hold(e);
    },
  };
}

/** Where the focus goes inside a card whose control went under it, the first that is there: what took that control's place (the words being
 *  changed, the notice that they may not be, the line that says the ask was asked again), the card of a send that was refused, the one line of
 *  an ask that is over, or the card itself while it waits. The first three take a lost focus themselves (AskChange.tsx), but later than the
 *  page does. The page does not scroll for it: what takes the place is where the control was, and the person may have read on. */
const PLACES = ['[data-testid="card-change-words"]', '[data-testid="card-change-revoked"] button', '[data-testid="card-asked-again"]', '[data-testid="card-send-failed"]', '[data-testid="card-batch-summary"]', '[data-testid="card-line"]', STOP];

/** A row that goes, a regroup, or a card that changes under the focus leaves it on nothing. Keep what had it until the new list is committed,
 *  including the extra render when the card needs its group opened. A normal blur (including leaving Try again) cancels restoration. A card that
 *  closes hands its own focus on first (Cards.slot.tsx), and this finds nothing lost. A card also drops a control without the page being drawn
 *  (its note to the owner is cancelled, its "Other" field is left), so the page watches its cards as well: a repair that waited for the next
 *  time it is drawn would pull the page back to a card the person had since scrolled away from. */
export function useNeedsFocus(
  root: RefObject<HTMLElement | null>,
  rows: readonly { key: string; who: string; shop?: string }[],
  read: AsksRead,
  toggle: (key: string) => void,
) {
  const focused = useRef<HTMLElement | null>(null);
  // the very element, since a card's button can go while its card stays
  const control = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    focused.current = null;
    control.current = null;
  }, [toggle]);
  const restore = () => {
    const old = focused.current;
    const host = root.current;
    if (!old || control.current?.isConnected || !host) return;
    focused.current = null;
    control.current = null;
    if (document.activeElement !== document.body || host.closest("[inert], [hidden], [aria-hidden='true']")) return;
    if (old.isConnected && old.matches(CARD)) {
      for (const place of PLACES) {
        const to = old.querySelector<HTMLElement>(place);
        if (to) return to.focus({ preventScroll: true });
      }
    }
    if (old.hasAttribute("data-retry") && read !== "ready") return;
    const stops = [...host.querySelectorAll<HTMLElement>(STOP)];
    const card = rows.find((r) => r.key === old.dataset.ask);
    const member = card ? memberKey(card) : old.dataset.member;
    const header = stops.find((stop) => stop.dataset.member === member && stop.hasAttribute("aria-expanded"));
    if (card && header?.getAttribute("aria-expanded") === "false") {
      focused.current = old;
      toggle(memberKey(card));
      return;
    }
    const same = card && stops.find((stop) => stop.closest<HTMLElement>("[data-ask]")?.dataset.ask === card.key);
    (same ?? header ?? stops.find((stop) => stop.closest<HTMLElement>("[data-member]")?.dataset.member === member) ?? stops[0] ?? host).focus();
  };
  const latest = useRef(restore);
  useLayoutEffect(() => {
    latest.current = restore;
    restore();
  });
  useEffect(() => {
    if (!root.current) return;
    // only for a card that is still here: one that went is the drawn list's to answer for, above
    const seen = new MutationObserver(() => {
      if (focused.current?.isConnected) latest.current();
    });
    seen.observe(root.current, { childList: true, subtree: true });
    return () => seen.disconnect();
  }, [root]);
  return {
    onFocusCapture: (event: React.FocusEvent<HTMLElement>) => {
      focused.current = event.target.closest<HTMLElement>("[data-ask], [data-member], [data-retry]");
      control.current = event.target;
    },
    onBlurCapture: () => {
      focused.current = null;
      control.current = null;
    },
  };
}

/** J and K move the focus from one card to the next and back, wherever the focus is on the page, and never while the person is typing in
 *  a field or working in a dialog or menu. `root` holds the cards. The key is taken only when something was moved to. An ask that is over is
 *  no stop, and from one that has the focus a step goes to the card below or above it. */
export function useNeedsKeys(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const step = stepOf(e);
      if (step === null || keysAreTheirs(e.target) || keysAreTheirs(document.activeElement)) return;
      const host = root.current;
      // a page that is not in front (inert, hidden) has no keys
      if (!host || host.closest("[inert], [hidden], [aria-hidden='true']")) return;
      const stops = [...host.querySelectorAll<HTMLElement>(STOP)];
      const active = document.activeElement;
      // the focus may be on one of a card's buttons: that card is the one it is on
      const at = stops.findIndex((s) => s === active || s.closest(CARD)?.contains(active));
      const over = at < 0 && host.contains(active) ? active?.closest(CARD) : null;
      const to = over ? movedFrom(stops.length, stops.filter((s) => (over.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_PRECEDING) !== 0).length, step) : movedTo(stops.length, at, step);
      if (to < 0 || to === at) return;
      e.preventDefault();
      stops[to]?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root]);
}
