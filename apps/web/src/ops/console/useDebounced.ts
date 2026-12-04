import { useEffect, useState } from "react";

/// A search's debounce, 0.15 s as the design's motion rules say: the value a page filters by follows the value typed once
/// typing has paused for `ms`, so each key does not redraw a table of hundreds of rows.
export const SEARCH_DEBOUNCE_MS = 150;

/// `atOnce` names the values that are applied in the very render they are given, without the pause: a cleared search shows every shop
/// at once. Such a value also replaces the one that was settled, so the term that was cleared does not come back when the next one is
/// typed before its own pause is over.
export function useDebounced<T>(value: T, ms: number = SEARCH_DEBOUNCE_MS, atOnce?: (value: T) => boolean): T {
  const [settled, setSettled] = useState(value);
  const now = atOnce?.(value) === true;
  useEffect(() => {
    if (now) {
      setSettled(value);
      return;
    }
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms, now]);
  return now ? value : settled;
}
