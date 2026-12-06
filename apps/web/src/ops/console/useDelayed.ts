import { useEffect, useState } from "react";

/// The design system's loading rules: a skeleton appears only after a read has taken 0.2 s, so a fast answer never flashes one,
/// and a read that has taken 10 s says it is still going and that the page can be left.
export const SKELETON_AFTER_MS = 200;
export const STILL_LOADING_AFTER_MS = 10_000;

/// True once `active` has been true for `ms` without a break, and false as soon as it is false.
export function useDelayed(active: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && late;
}
