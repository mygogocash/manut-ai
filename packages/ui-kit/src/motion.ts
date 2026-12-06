// Whether the person asked the system for less motion. Moves that run from script (a scroll, a hand-off, a reveal, an
// overlay that stays drawn while it fades) ask this first and settle at once when it is true; the stylesheets do the
// same through the media query itself. Moved here from apps/desktop/src/lib/reducedMotion.ts (item 321), which now
// passes this one on, so the kit's controls and the desktop ask the same question.
export const prefersReducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
