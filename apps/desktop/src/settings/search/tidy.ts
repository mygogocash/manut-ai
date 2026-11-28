// Search in Settings (item 167i): what a page keeps on screen besides its rows while a search is on. A row draws itself or nothing
// (`../DevRow.tsx`), but a page also draws headings, notes, lists and previews around its rows, which no row decides. While the
// search is on, this keeps what holds a row the search kept and a heading that has one under it, and hides the rest, so the person
// sees only the matches. It reads the page as it is drawn, as item 150's find does, and only sets `data-st-hide` on elements that
// hold no row (`settings.css` hides them), never a node React made, so nothing is removed from the tree and a page that draws
// itself again meets nothing it does not know. With nothing typed, or on a page shown whole, it hides nothing.
import { useLayoutEffect, type RefObject } from "react";

const HIDE = "data-st-hide";
const ROW = "[data-find-row]";

const holdsRow = (el: Element): boolean => el.matches(ROW) || !!el.querySelector(ROW);

/** Hide what holds no kept row among `parent`'s children, and look inside what does. A heading stays when a kept row comes before
 *  the next heading, so a note between a heading and its rows does not take the heading away. */
function sweep(parent: Element): void {
  const kids = Array.from(parent.children);
  kids.forEach((el, i) => {
    if (el.matches(ROW)) return;
    if (el.classList.contains("st-gh")) {
      let kept = false;
      for (let j = i + 1; j < kids.length && !kids[j]!.classList.contains("st-gh"); j += 1) kept ||= holdsRow(kids[j]!);
      if (!kept) el.setAttribute(HIDE, "");
      return;
    }
    if (holdsRow(el)) sweep(el);
    else el.setAttribute(HIDE, "");
  });
}

/** Take back every hiding this made inside `root`. */
export function untidy(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll(`[${HIDE}]`))) el.removeAttribute(HIDE);
}

/** Hide what the search left empty on each page inside `root`, deciding again from scratch. */
export function tidy(root: ParentNode): void {
  untidy(root);
  for (const page of Array.from(root.querySelectorAll(".st-page"))) sweep(page);
}

/** Keep `ref`'s pages tidy while `on`, and again whenever a page inside draws more or less (a list that loaded, a row that came). */
export function useTidy(ref: RefObject<HTMLElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !on) return;
    tidy(root);
    if (typeof MutationObserver === "undefined") return;
    // only children coming and going are watched: setting the attribute above is not one, so it never starts another round
    const watch = new MutationObserver(() => tidy(root));
    watch.observe(root, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      untidy(root);
    };
  }, [ref, on]);
}
