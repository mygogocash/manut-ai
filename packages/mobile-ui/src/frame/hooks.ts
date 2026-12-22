// The frame's small hooks: whether the screen is a tablet's, how much of it the keyboard covers, one finger's swipe, the
// clock the page's times are read against, and the note that a Mac is back.
import type { Machines } from "@manut/machine-client";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { swipeOf } from "./model";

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
