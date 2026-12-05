// The keys of Settings' list of pages, a vertical tab list (the WAI-ARIA tabs pattern with automatic activation, as the flow's last
// block says: "The left list is a tab list; arrow keys move, the page follows"). The arrow keys, Home and End move the keyboard to
// another entry of the list and choose it, so the page changes with the keyboard and nothing needs an Enter. The two lists (the pages,
// then the developer pages under "Under the hood") are one run for these keys, with the hood's own button, which is not a tab, passed
// over: it is reached by Tab and opened by Enter, as any disclosure is.
import type { KeyboardEvent } from "react";

const MOVES = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

/** The tab the keyboard lands on from `at` for `key` among `count` tabs (the arrows wrap round), or null for a key that moves nothing. */
export function landing(key: string, at: number, count: number): number | null {
  if (count === 0 || !MOVES.has(key)) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return (at + (key === "ArrowDown" ? 1 : -1) + count) % count;
}

/** `onKeyDown` of a list of tabs, on the list that holds them: the tabs of the whole nav are the run, found from the list's own nav. */
export function tabKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  // only a tab has the arrow keys: the search field above the list and the hood's button keep theirs
  const at = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[role="tab"]') : null;
  const nav = at?.closest("nav");
  if (!at || !nav) return;
  const tabs = [...nav.querySelectorAll<HTMLElement>('[role="tab"]')];
  const to = landing(e.key, tabs.indexOf(at), tabs.length);
  const next = to === null ? undefined : tabs[to];
  if (!next) return;
  e.preventDefault();
  next.focus();
  // the page follows the keyboard
  next.click();
}
