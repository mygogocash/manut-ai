import { useEffect, useState } from "react";

/// A search's debounce, 0.15 s as the design's motion rules say: the value a page filters by follows the value typed once
/// typing has paused for `ms`, so each key does not redraw a table of hundreds of rows.
export const SEARCH_DEBOUNCE_MS = 150;

export function useDebounced<T>(value: T, ms: number = SEARCH_DEBOUNCE_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
