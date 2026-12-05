import { useEffect, useRef } from "react";

/**
 * Gives the keyboard back to the button that opened a question once the question is answered without settling anything
 * (Keep working, Keep, Esc). The question's safe answer held the focus while it was open, and the question leaves the page when
 * it closes, so the focus would fall to the page and the person would start again from the top of the sidebar.
 *
 * `find` is asked only as the question goes: it answers null when the opener is gone because the question did settle (Pause
 * everyone's button is Resume by then, a removed member's tile is not drawn), and then nothing is moved. A focus the person or
 * another part of the page already placed somewhere is left where it is, as the More menu's own return does (TeamPage.tsx).
 *
 * It lives in the component that stays on the page, never in the question itself, which is the one that leaves.
 */
export function useFocusBack(open: boolean, find: () => HTMLElement | null): void {
  const was = useRef(false);
  const where = useRef(find);
  where.current = find;
  useEffect(() => {
    const closed = was.current && !open;
    was.current = open;
    if (!closed) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const opener = where.current();
    if (!opener) return;
    // A native disabled button (Pause everyone while the connection is lost) ignores focus(), so the keyboard would fall to the
    // page. It goes to the first control on the page that can take it instead (CodeRabbit, 5 Dec 2026).
    if (!opener.matches(":disabled")) {
      opener.focus();
      return;
    }
    const root = opener.closest("main") ?? document;
    root.querySelector<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]')?.focus();
  }, [open]);
}
