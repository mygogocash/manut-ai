// The frame's small hooks: whether the screen is a tablet's, how much of it the keyboard covers, and one finger's swipe.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { swipeOf } from "./model";

/** Where the drawer stays open as a sidebar (machines.md: "On a tablet the drawer stays open as a sidebar"). The same width
 *  as frame.css's media query, so the drawer's behaviour and its look change together. */
export const TABLET = "(min-width: 600px)";

/** Whether the screen is a tablet's now, following it as it turns. A page with no `matchMedia` (the tests' jsdom) is a phone. */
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
 *  element that captured it, not to the row tapped. A drag the browser takes for a scroll is cancelled, and is no swipe. */
export function useSwipe(onSwipe: (swipe: Swipe) => void, from: (x: number, y: number) => boolean = () => true) {
  const end = useRef<(() => void) | null>(null);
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
        if (swipe) onSwipe(swipe);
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
