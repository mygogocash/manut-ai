// The frame's small hooks: whether the screen is a tablet's, how much of it the keyboard covers, one finger's swipe,
// interactive 1:1 drag-follow and timed slide-down exit for non-approval sheets and drawers, the clock the page's times
// are read against, and the note that a Mac is back.
import type { Machines } from "@manut/machine-client";
import { prefersReducedMotion } from "@manut/ui-kit";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  DEFAULT_DRAWER_SIZE_PX,
  DEFAULT_SHEET_SIZE_PX,
  DRAG_SLOP_PX,
  MAX_DRAG_SAMPLES,
  SHEET_CLOSE_MS,
  SHEET_GLIDE_MS,
  dragVelocity,
  drawerCloseOffsetOf,
  drawerOpenOffsetOf,
  scrimOpacityOf,
  sheetOffsetOf,
  shouldCompleteDrag,
  swipeOf,
  type DragSample,
} from "./model";

/** How often the page's times ("Today", "5 minutes ago") are read again while nothing else changes. */
export const CLOCK_MS = 30_000;

/** Whether the device reports a network connection, updated on browser online/offline events. Offline is the one state a
 *  page knows before asking, so approval buttons and sends lock immediately instead of letting someone tap a stale ask.
 *  When `beforeOffline` is given, it runs synchronously right before flipping offline so focused controls that are about
 *  to unmount or disable can transfer focus cleanly first. */
export function useOnline(beforeOffline?: () => void): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const beforeRef = useRef(beforeOffline);
  beforeRef.current = beforeOffline;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      const next = typeof navigator === "undefined" ? true : navigator.onLine !== false;
      if (!next) beforeRef.current?.();
      setOnline(next);
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    // Re-sample immediately after attaching listeners so a drop between initial render and effect mount is never missed.
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** The time now, in milliseconds, moved on every `CLOCK_MS`, so a page left open through midnight, or for an hour, still
 *  says the right day and "ago". `clock` is the app's `Date.now`; a test hands its own. */
export function useNow(clock: () => number): number {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    setNow(clock());
    const tick = setInterval(() => setNow(clock()), CLOCK_MS);
    return () => clearInterval(tick);
  }, [clock]);
  return now;
}

/** Calls `back` once each time a Mac that was connected, lost, and is connected again: the flow's "Back online." A Mac that
 *  never connected and then does is not "back". Run on every render, so it sees every change the shared client makes. */
export function useBackOnline(machines: Machines | null, back: () => void): void {
  const live = useRef(new Set<string>());
  const lost = useRef(new Set<string>());
  useEffect(() => {
    if (!machines) return;
    for (const { id, remote } of machines.entries) {
      const view = remote.view;
      if (view.phase !== "paired") continue;
      if (view.link === "live") {
        live.current.add(id);
        if (lost.current.delete(id)) back();
      } else if (view.link === "down" && live.current.has(id)) {
        lost.current.add(id);
      }
    }
  });
}

/** Where the drawer stays open as a sidebar (machines.md: "On a tablet the drawer stays open as a sidebar"). The markup
 *  differs by this query (PhoneFrame.tsx), so frame.css has no query of its own to keep in step with it. */
export const TABLET = "(min-width: 600px)";

/** Whether the screen is a tablet's now, following it as it turns. A page with no `matchMedia`, or one where the tablet
 *  query does not match (as in jsdom tests by default), is a phone. */
export function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof matchMedia === "function" && matchMedia(TABLET).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(TABLET);
    const change = () => setWide(query.matches);
    change();
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return wide;
}

/** How many pixels of the page the on-screen keyboard covers, as `--pf-kb` on the frame, so the box sits above it
 *  (machines.md: "the box above the keyboard", in landscape too). iOS's web view keeps the page's height and lays the
 *  keyboard over it; the visual viewport is what shrinks, and the difference is the keyboard. */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
    if (!viewport) return;
    const measure = () => setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)));
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, []);
  return inset;
}

type Swipe = NonNullable<ReturnType<typeof swipeOf>>;

/** One finger's drag that starts on an element, read when it lifts: `onSwipe` hears what it was (model.ts `swipeOf`). `from`
 *  may refuse a drag by where it starts. Pointer events carry a touch on iOS and a mouse in the tests' browsers alike.
 *  The lift is heard on the window, wherever it lands: capturing the pointer instead would send a tap's click to the
 *  element that captured it, not to the row tapped. A drag the browser takes for a scroll is cancelled, and is no swipe.
 *  What the element says by then is what hears it, not what it said at the touch: a sheet that an answer made busy while a
 *  finger held its handle must refuse that finger's lift. */
export function useSwipe(onSwipe: (swipe: Swipe) => void, from: (x: number, y: number) => boolean = () => true) {
  const end = useRef<(() => void) | null>(null);
  const latest = useRef(onSwipe);
  // In a layout effect, so no lift falls between a draw and the passive effects that follow it.
  useLayoutEffect(() => {
    latest.current = onSwipe;
  });
  useEffect(() => () => end.current?.(), []);
  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!from(e.clientX, e.clientY)) return;
      end.current?.();
      const id = e.pointerId, x = e.clientX, y = e.clientY;
      const up = (lift: PointerEvent) => {
        if (lift.pointerId !== id) return;
        stop();
        const swipe = swipeOf(x, y, lift.clientX, lift.clientY);
        if (swipe) latest.current(swipe);
      };
      const cancel = (gone: PointerEvent) => {
        if (gone.pointerId === id) stop();
      };
      const stop = () => {
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        end.current = null;
      };
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      end.current = stop;
    },
  };
}

const defaultNow = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Forces a synchronous style/layout flush so an inline dragged transform or opacity commits before a transition begins. */
function flushLayout(el: HTMLElement): void {
  el.getBoundingClientRect();
}

/** Reads the live CSS transform translation along `axis` (in CSS pixels) so an interrupted Glide return starts from
 *  where the sheet or drawer currently sits rather than jumping back to its rest position. */
function readTranslate(el: HTMLElement, axis: "x" | "y"): number {
  const raw = typeof getComputedStyle === "function" ? getComputedStyle(el).transform : "";
  if (!raw || raw === "none") return 0;
  const m2 = /^matrix\(\s*([^)]+)\)$/.exec(raw);
  if (m2) {
    const parts = m2[1]!.split(",").map(Number);
    const value = axis === "x" ? parts[4] : parts[5];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
  const m3 = /^matrix3d\(\s*([^)]+)\)$/.exec(raw);
  if (m3) {
    const parts = m3[1]!.split(",").map(Number);
    const value = axis === "x" ? parts[12] : parts[13];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
  return 0;
}

/** Whether `target` sits inside a scrolled container inside `boundary`, including `scroller`. */
function hasScrolledAncestor(target: EventTarget | null, boundary: HTMLElement | null, scroller: HTMLElement | null): boolean {
  if (scroller && scroller.scrollTop > 0) return true;
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    if (node.scrollTop > 0) return true;
    node = node.parentElement;
  }
  return false;
}

function isTextControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

/** Suppresses the single stray click event browsers may synthesize inside `surface` right after releasing an interactive
 *  drag so dragging a sheet or drawer never activates a button or row underneath the finger, without blocking taps outside it. */
function suppressTrailingClick(surface: HTMLElement | null): void {
  if (typeof window === "undefined" || !surface) return;
  const block = (event: MouseEvent) => {
    if (event.target instanceof Node && surface.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
    clear();
  };
  const timer = setTimeout(() => clear(), 0);
  const clear = () => {
    window.removeEventListener("click", block, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", block, true);
}

export type SheetDragDirection = "down" | "left" | "right-edge";

export interface SheetDragOptions {
  /** `"down"` for bottom sheets, `"left"` for closing a modal drawer, `"right-edge"` for opening a modal drawer from the left edge. */
  readonly direction: SheetDragDirection;
  readonly surface: RefObject<HTMLElement | null>;
  readonly scrim?: RefObject<HTMLElement | null> | undefined;
  /** Scrollable body inside a vertical sheet; its own scroll wins until it is at its top. */
  readonly scroller?: RefObject<HTMLElement | null> | undefined;
  /** Fixed header or grab handle that may always start a vertical drag even when `scroller` is scrolled. */
  readonly handle?: RefObject<HTMLElement | null> | undefined;
  /** Whether a drag may run now; checked at touch start, on every move, and on lift. */
  readonly enabled: boolean;
  /** Optional start-position guard (for example, `x <= EDGE_PX` for the drawer edge swipe). */
  readonly from?: ((x: number, y: number) => boolean) | undefined;
  /** Called once when the drag crosses 45% or is flicked past 0.5 px/ms (or matches a lift-only swipe). */
  readonly onComplete: () => void;
  /** Clock in milliseconds; defaults to `performance.now` and can be overridden in tests. */
  readonly now?: (() => number) | undefined;
}

interface ActiveDrag {
  readonly id: number;
  readonly x0: number;
  readonly y0: number;
  readonly onHandle: boolean;
  readonly baseOffset: number;
  readonly samples: DragSample[];
  locked: boolean;
  moved: boolean;
  lastOffset: number;
  readonly cleanup: () => void;
}

/** Interactive 1:1 finger tracking for non-approval phone sheets (Settings, Share, Remove chat) and modal drawers.
 *  Follows the finger 1:1, resists with rubber-band diminishing travel past the resting edge, hands off cleanly to an
 *  inner scroller until scrolled to the top, aborts safely back to rest on `pointercancel`, window blur, disabled state,
 *  or a second finger touching down, and springs back with the kit's Glide token when released below the dismiss thresholds.
 *  `AskSheet` deliberately does not use this hook and stays stationary. */
export function useSheetDrag(options: SheetDragOptions) {
  const optsRef = useRef(options);
  useLayoutEffect(() => {
    optsRef.current = options;
  });

  const activeRef = useRef<ActiveDrag | null>(null);
  const returnCleanRef = useRef<(() => void) | null>(null);

  const clearReturn = useCallback(() => {
    returnCleanRef.current?.();
    returnCleanRef.current = null;
  }, []);

  const measureSize = (el: HTMLElement | null, direction: SheetDragDirection): number => {
    const rect = el?.getBoundingClientRect();
    if (direction === "down") return rect && rect.height > 0 ? rect.height : DEFAULT_SHEET_SIZE_PX;
    return rect && rect.width > 0 ? rect.width : DEFAULT_DRAWER_SIZE_PX;
  };

  const snapRest = useCallback(() => {
    clearReturn();
    const { surface, scrim } = optsRef.current;
    const el = surface.current;
    const veil = scrim?.current ?? null;
    if (el) {
      el.removeAttribute("data-motion");
      el.style.transform = "";
    }
    if (veil) {
      veil.removeAttribute("data-motion");
      veil.style.opacity = "";
    }
  }, [clearReturn]);

  const startReturn = useCallback(
    (animate: boolean) => {
      clearReturn();
      const { surface, scrim } = optsRef.current;
      const el = surface.current;
      const veil = scrim?.current ?? null;
      if (!el) return;
      if (!animate || prefersReducedMotion()) {
        el.removeAttribute("data-motion");
        el.style.transform = "";
        if (veil) {
          veil.removeAttribute("data-motion");
          veil.style.opacity = "";
        }
        return;
      }
      // Commit the dragged position as the before-change style so the Glide transition runs even if move and lift fell in one frame.
      el.style.animation = "none";
      flushLayout(el);
      el.setAttribute("data-motion", "return");
      el.style.transform = "";
      if (veil) {
        veil.style.animation = "none";
        veil.setAttribute("data-motion", "return");
        veil.style.opacity = "";
      }
      const finish = () => {
        el.removeEventListener("transitionend", onEnd);
        clearTimeout(timer);
        if (el.getAttribute("data-motion") === "return") el.removeAttribute("data-motion");
        if (veil && veil.getAttribute("data-motion") === "return") veil.removeAttribute("data-motion");
        returnCleanRef.current = null;
      };
      const onEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === "transform") finish();
      };
      const timer = setTimeout(finish, SHEET_GLIDE_MS + 40);
      el.addEventListener("transitionend", onEnd);
      returnCleanRef.current = () => {
        el.removeEventListener("transitionend", onEnd);
        clearTimeout(timer);
      };
    },
    [clearReturn],
  );

  // If the surface becomes disabled mid-drag (for example, a removal request starts sending or an AskSheet opens over an
  // in-flight edge swipe), abort immediately and restore rest without ever completing.
  useLayoutEffect(() => {
    if (options.enabled) return;
    const current = activeRef.current;
    if (!current) return;
    current.cleanup();
    activeRef.current = null;
    if (current.locked) snapRest();
  }, [options.enabled, snapRest]);

  useEffect(
    () => () => {
      activeRef.current?.cleanup();
      activeRef.current = null;
      clearReturn();
    },
    [clearReturn],
  );

  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      const opts = optsRef.current;
      if (!opts.enabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      // Multi-touch interruption: a second finger landing during an active drag cancels cleanly back to rest and never completes.
      if (activeRef.current !== null) {
        if (e.pointerId !== activeRef.current.id) {
          const prev = activeRef.current;
          prev.cleanup();
          activeRef.current = null;
          if (prev.locked) startReturn(true);
        }
        return;
      }

      if (opts.from && !opts.from(e.clientX, e.clientY)) return;

      const surfaceEl = opts.surface.current;
      const scrollerEl = opts.scroller?.current ?? null;
      const handleEl = opts.handle?.current ?? null;

      let onHandle = false;
      if (opts.direction === "down" && handleEl) {
        if (e.target instanceof Node && handleEl.contains(e.target)) onHandle = true;
        else {
          const rect = handleEl.getBoundingClientRect();
          if (rect.height > 0 && e.clientY >= rect.top && e.clientY <= rect.bottom) onHandle = true;
        }
      }

      if (opts.direction === "down" && !onHandle) {
        if (isTextControl(e.target)) return;
        // A drag that starts inside scrolled content belongs to the sheet's own scroll, never to dismissing the sheet.
        if (hasScrolledAncestor(e.target, surfaceEl, scrollerEl)) return;
      }

      const axis = opts.direction === "down" ? "y" : "x";
      const sizeAtStart = measureSize(surfaceEl, opts.direction);
      const isReturning = surfaceEl?.getAttribute("data-motion") === "return";
      let baseOffset = opts.direction === "right-edge" ? -sizeAtStart : 0;
      if (isReturning && surfaceEl) {
        clearReturn();
        baseOffset = readTranslate(surfaceEl, axis);
      }

      const pointerId = e.pointerId;
      const x0 = e.clientX;
      const y0 = e.clientY;
      const clock = opts.now ?? defaultNow;
      const posOf = (clientX: number, clientY: number): number =>
        opts.direction === "down" ? clientY : opts.direction === "left" ? -clientX : clientX;

      const pushSample = (samples: DragSample[], pos: number, time: number) => {
        samples.push({ pos, time });
        if (samples.length > MAX_DRAG_SAMPLES) samples.shift();
      };

      const applyVisual = (drag: ActiveDrag, clientX: number, clientY: number): { offset: number; travel: number; size: number } => {
        const currentOpts = optsRef.current;
        const el = currentOpts.surface.current;
        const veil = currentOpts.scrim?.current ?? null;
        const reduced = prefersReducedMotion();
        const size = measureSize(el, currentOpts.direction);

        let offset = 0;
        let travel = 0;
        let openProgress = 1;

        if (currentOpts.direction === "down") {
          const raw = drag.baseOffset + (clientY - drag.y0);
          offset = sheetOffsetOf(raw, reduced);
          travel = raw;
          openProgress = 1 - Math.max(0, offset) / size;
        } else if (currentOpts.direction === "left") {
          const raw = drag.baseOffset + (clientX - drag.x0);
          offset = drawerCloseOffsetOf(raw, size, reduced);
          travel = -raw;
          openProgress = 1 - Math.max(0, -offset) / size;
        } else {
          // Right-edge opening starts from `-size` (or live interrupted `baseOffset`) and moves right toward `0`.
          const dragged = drag.baseOffset + size + (clientX - drag.x0);
          offset = drawerOpenOffsetOf(dragged, size, reduced);
          travel = dragged;
          openProgress = (size + offset) / size;
        }

        drag.lastOffset = offset;
        if (el) {
          el.style.animation = "none";
          el.setAttribute("data-motion", "drag");
          el.style.transform = currentOpts.direction === "down" ? `translateY(${offset}px)` : `translateX(${offset}px)`;
        }
        if (veil) {
          veil.style.animation = "none";
          veil.setAttribute("data-motion", "drag");
          veil.style.opacity = String(scrimOpacityOf(openProgress));
        }
        return { offset, travel, size };
      };

      const abort = () => {
        const current = activeRef.current;
        if (!current || current.id !== pointerId) return;
        current.cleanup();
        activeRef.current = null;
        if (current.locked) startReturn(true);
      };

      const onMove = (move: PointerEvent) => {
        const current = activeRef.current;
        if (!current || move.pointerId !== pointerId) return;
        const currentOpts = optsRef.current;
        if (!currentOpts.enabled) {
          abort();
          return;
        }
        current.moved = true;
        const dx = move.clientX - current.x0;
        const dy = move.clientY - current.y0;

        if (!current.locked) {
          if (Math.hypot(dx, dy) < DRAG_SLOP_PX) return;
          if (currentOpts.direction === "down") {
            if (Math.abs(dx) > Math.abs(dy)) {
              abort();
              return;
            }
            const scrollEl = currentOpts.scroller?.current ?? null;
            if (!current.onHandle) {
              if (scrollEl && scrollEl.scrollTop > 0) {
                abort();
                return;
              }
              // Pulling upward inside a scrollable list at top=0 should scroll the list rather than rubber-band the sheet.
              if (dy < 0 && scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight) {
                abort();
                return;
              }
            }
          } else {
            if (Math.abs(dy) >= Math.abs(dx)) {
              abort();
              return;
            }
            // Right-edge opening ignores leftward drags before locking so a back-swipe does not flicker the closed drawer.
            if (currentOpts.direction === "right-edge" && dx <= 0) {
              abort();
              return;
            }
          }
          current.locked = true;
        }

        if (move.cancelable) move.preventDefault();
        pushSample(current.samples, posOf(move.clientX, move.clientY), (currentOpts.now ?? defaultNow)());
        applyVisual(current, move.clientX, move.clientY);
      };

      const onUp = (lift: PointerEvent) => {
        const current = activeRef.current;
        if (!current || lift.pointerId !== pointerId) return;
        current.cleanup();
        activeRef.current = null;
        const currentOpts = optsRef.current;
        if (!currentOpts.enabled) {
          if (current.locked) snapRest();
          return;
        }

        if (!current.locked) {
          // Preserve lift-only swipe gestures (no pointermove) for existing synthetic tests and single-event inputs.
          if (!current.moved) {
            const way = swipeOf(current.x0, current.y0, lift.clientX, lift.clientY);
            const expected = currentOpts.direction === "down" ? "down" : currentOpts.direction === "left" ? "close" : "open";
            if (way === expected) currentOpts.onComplete();
          }
          return;
        }

        if (current.moved) suppressTrailingClick(currentOpts.surface.current);
        const nowFn = currentOpts.now ?? defaultNow;
        const endTime = nowFn();
        const endPos = posOf(lift.clientX, lift.clientY);
        const vel = dragVelocity(current.samples, endPos, endTime);
        const { travel, size } = applyVisual(current, lift.clientX, lift.clientY);

        if (shouldCompleteDrag(travel, size, vel)) {
          const el = currentOpts.surface.current;
          const veil = currentOpts.scrim?.current ?? null;
          if (currentOpts.direction === "down") {
            if (prefersReducedMotion()) {
              snapRest();
            } else if (el) {
              // Commit the current dragged offset so the sheet's closing transition starts from here with zero jump.
              flushLayout(el);
            }
            currentOpts.onComplete();
          } else if (currentOpts.direction === "left") {
            if (el && !prefersReducedMotion()) flushLayout(el);
            if (el) {
              el.removeAttribute("data-motion");
              el.style.transform = "";
            }
            if (veil) {
              veil.removeAttribute("data-motion");
              veil.style.opacity = "";
            }
            currentOpts.onComplete();
          } else {
            // Opening drawer from edge: glide smoothly from current offset to open (`translateX(0)`).
            startReturn(true);
            currentOpts.onComplete();
          }
        } else {
          startReturn(true);
        }
      };

      const onCancel = (gone: PointerEvent) => {
        if (gone.pointerId === pointerId) abort();
      };

      const onSecondPointer = (other: PointerEvent) => {
        if (other.pointerId !== pointerId) abort();
      };

      const onBlur = () => abort();

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("pointerdown", onSecondPointer, true);
        window.removeEventListener("blur", onBlur);
      };

      const drag: ActiveDrag = {
        id: pointerId,
        x0,
        y0,
        onHandle,
        baseOffset,
        samples: [{ pos: posOf(x0, y0), time: clock() }],
        locked: isReturning,
        moved: false,
        lastOffset: baseOffset,
        cleanup,
      };
      activeRef.current = drag;

      if (isReturning && surfaceEl) {
        surfaceEl.style.animation = "none";
        surfaceEl.setAttribute("data-motion", "drag");
        surfaceEl.style.transform = opts.direction === "down" ? `translateY(${baseOffset}px)` : `translateX(${baseOffset}px)`;
      }

      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("pointerdown", onSecondPointer, true);
      window.addEventListener("blur", onBlur);
    },
  };
}

export interface SheetExitOptions {
  /** Controlled leaving flag provided by a parent (such as `PhoneFrame` via `useSheetLeaving`), or `undefined` when the
   *  sheet manages its own slide-down exit before calling `close`. */
  readonly leaving?: boolean | undefined;
  readonly close: () => void;
  /** Optional notification when the controlled exit slide's transform transition finishes early. */
  readonly onExited?: (() => void) | undefined;
}

/** Coordinates the <= 250 ms slide-down exit for non-approval sheets (Settings, Share, Remove chat) in both controlled
 *  (`PhoneFrame`) and standalone (`OwnerShell` or unit test) hosts, closing at once under reduced motion and ensuring
 *  double-close only answers once. */
export function useSheetExit(
  surface: RefObject<HTMLElement | null>,
  scrim: RefObject<HTMLElement | null>,
  options: SheetExitOptions,
): { readonly closing: boolean; readonly closingRef: RefObject<boolean>; readonly requestClose: () => void } {
  const [internalClosing, setInternalClosing] = useState(false);
  const closingRef = useRef(options.leaving === true);
  const leavingPropRef = useRef(options.leaving);
  const closeRef = useRef(options.close);
  const onExitedRef = useRef(options.onExited);
  useLayoutEffect(() => {
    leavingPropRef.current = options.leaving;
    closeRef.current = options.close;
    onExitedRef.current = options.onExited;
    if (options.leaving !== undefined) closingRef.current = options.leaving;
  });

  const closing = options.leaving !== undefined ? options.leaving : internalClosing;

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (leavingPropRef.current !== undefined) {
      closeRef.current();
      return;
    }
    if (prefersReducedMotion()) {
      closeRef.current();
      return;
    }
    setInternalClosing(true);
  }, []);

  useLayoutEffect(() => {
    if (!closing) return;
    const el = surface.current;
    const veil = scrim.current;
    if (el) {
      // Clear any arrival animation (`.mo-fade`) and commit any dragged transform before starting the closing slide.
      el.style.animation = "none";
      if (el.style.transform) flushLayout(el);
      el.setAttribute("data-motion", "close");
      el.style.transform = "";
    }
    if (veil) {
      veil.style.animation = "none";
      if (veil.style.opacity) flushLayout(veil);
      veil.setAttribute("data-motion", "close");
      veil.style.opacity = "";
    }
  }, [closing, surface, scrim]);

  useEffect(() => {
    if (!closing) return;
    const controlled = leavingPropRef.current !== undefined;
    const el = surface.current;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (controlled) onExitedRef.current?.();
      else closeRef.current();
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === "transform") finish();
    };
    el?.addEventListener("transitionend", onEnd);
    const timer = controlled ? null : setTimeout(finish, SHEET_CLOSE_MS);
    return () => {
      el?.removeEventListener("transitionend", onEnd);
      if (timer !== null) clearTimeout(timer);
    };
  }, [closing, surface]);

  return { closing, closingRef, requestClose };
}

export interface SheetLeaving<T> {
  readonly value: T | null;
  readonly leaving: boolean;
  /** Increments each time a sheet opens from closed/leaving so reopening mounts a fresh instance. */
  readonly seq: number;
  /** Ends the leaving phase early when the sheet's transform transition completes. */
  readonly finish: () => void;
}

/** Keeps a closed non-approval sheet mounted for at most `SHEET_CLOSE_MS` (250 ms) so it can slide down while the host
 *  releases modal inertness and focus immediately. Drops at once under reduced motion or when `dropNow` is true
 *  (sign-out, workspace switch, or another modal opening). */
export function useSheetLeaving<T>(current: T | null, dropNow: boolean): SheetLeaving<T> {
  // Refs are updated only in commit-phase layout effects so double-invoked renders under React StrictMode stay pure.
  const committedRef = useRef<T | null>(current);
  const isOpenRef = useRef(current !== null);
  const [kept, setKept] = useState<T | null>(null);
  const [wasOpen, setWasOpen] = useState(current !== null);
  const [seq, setSeq] = useState(current !== null ? 1 : 0);

  if (current !== null) {
    if (!wasOpen) {
      setWasOpen(true);
      setSeq((n) => n + 1);
    }
    if (kept !== null) setKept(null);
  } else if (wasOpen) {
    setWasOpen(false);
    const snapshot = committedRef.current;
    if (!dropNow && !prefersReducedMotion() && snapshot !== null) {
      setKept(snapshot);
    } else if (kept !== null) {
      setKept(null);
    }
  } else if (kept !== null && (dropNow || prefersReducedMotion())) {
    setKept(null);
  }

  const leaving = current === null && kept !== null && !dropNow && !prefersReducedMotion();

  useLayoutEffect(() => {
    isOpenRef.current = current !== null;
    if (current !== null) committedRef.current = current;
    else if (!leaving) committedRef.current = null;
  }, [current, leaving]);

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setKept(null), SHEET_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const finish = useCallback(() => {
    if (!isOpenRef.current) setKept(null);
  }, []);

  if (current !== null) return { value: current, leaving: false, seq, finish };
  if (leaving) return { value: kept, leaving: true, seq, finish };
  return { value: null, leaving: false, seq, finish };
}
