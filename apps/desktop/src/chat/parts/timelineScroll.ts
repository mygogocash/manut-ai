// Pure scroll-pin state transitions and geometry helpers for the chat timeline.
//
// Separating upward-intent detection and bottom-proximity rules from React keeps every edge case
// (small upward nudges inside the bottom zone, browser clamping on content shrink, column reflow,
// macOS elastic overscroll, and nested scrollable blocks) deterministic and directly testable.

/** Distance from the bottom (px) at or below which scrolling downward re-pins the timeline, and
 *  above which a detached timeline shows the "Jump to latest" pill immediately. */
export const BOTTOM_GAP_PX = 8;

/** Subpixel / clamp tolerance (px) for recognizing that the scroll container is flush at the bottom
 *  (for example, when content shrinks and the browser clamps `scrollTop` downward to `maxScrollTop`). */
export const AT_BOTTOM_EPSILON_PX = 1;

export type ScrollMetrics = Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">;

/** Maximum reachable `scrollTop` for a scroll container. */
export function maxScrollTop(el: Pick<HTMLElement, "scrollHeight" | "clientHeight">): number {
  return Math.max(0, el.scrollHeight - el.clientHeight);
}

/** Distance in pixels between the viewport bottom and the bottom of the scrollable content. */
export function distanceFromBottom(el: ScrollMetrics): number {
  return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
}

/** Whether the container has meaningful vertical overflow beyond subpixel rounding. */
export function canScroll(el: Pick<HTMLElement, "scrollHeight" | "clientHeight">): boolean {
  return el.scrollHeight > el.clientHeight + AT_BOTTOM_EPSILON_PX;
}

/** Computes the next `pinned` state when a `scroll` event fires.
 *
 *  Upward movement (`scrollTop < lastTop`) is checked before the bottom re-pin check so a small
 *  upward scroll inside the bottom zone immediately disengages auto-follow instead of yanking
 *  back down on the next token or resize.
 *
 *  Two layout cases stay safe:
 *  - Content shrink while pinned: the browser clamps `scrollTop` downward to `maxScrollTop`,
 *    leaving `dist <= AT_BOTTOM_EPSILON_PX`; that is not upward intent, so `pinned` stays true.
 *  - Column reflow while pinned (such as the side panel narrowing the column): `scrollHeight`
 *    grows while `scrollTop >= lastTop`; `pinned` stays true so `ResizeObserver` snaps back down.
 *
 *  While detached (`!pinned`), only scrolling back down to within `BOTTOM_GAP_PX` of the bottom
 *  re-pins the timeline; scrolling up inside the bottom zone stays detached. */
export function nextPinnedOnScroll(args: {
  pinned: boolean;
  scrollTop: number;
  lastTop: number;
  dist: number;
}): boolean {
  const { pinned, scrollTop, lastTop, dist } = args;
  const movedUp = scrollTop < lastTop;
  if (movedUp && dist > AT_BOTTOM_EPSILON_PX) return false;
  if (!movedUp && dist <= BOTTOM_GAP_PX) return true;
  if (pinned && dist <= AT_BOTTOM_EPSILON_PX) return true;
  return pinned;
}

/** Whether the "Jump to latest" pill should be visible.
 *
 *  Shows immediately once the person has detached above `BOTTOM_GAP_PX` rather than waiting for
 *  a full viewport height (`clientHeight`). Stays hidden while `pinned` is true so reflows before
 *  `ResizeObserver` settles never flash the pill. */
export function isAwayFromBottom(pinned: boolean, dist: number): boolean {
  return !pinned && dist > BOTTOM_GAP_PX;
}

/** Returns true when `target` sits inside a vertically scrollable descendant between `target` and
 *  `container` (exclusive) that still has room to scroll upward (`scrollTop > 0`). In that case
 *  an upward wheel or touch gesture scrolls the inner block rather than the timeline itself. */
export function hasNestedScrollUp(target: EventTarget | null, container: HTMLElement): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== container) {
    if (node instanceof HTMLElement && node.scrollTop > 0 && node.scrollHeight > node.clientHeight + 1) {
      const oy = typeof getComputedStyle === "function" ? getComputedStyle(node).overflowY : "";
      if (oy === "auto" || oy === "scroll" || oy === "overlay") return true;
    }
    node = node.parentElement;
  }
  return false;
}
