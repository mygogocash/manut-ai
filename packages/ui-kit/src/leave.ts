// An overlay that leaves faster than it came (the Motion board, docs/motion.md): once closed it stays on the page for
// the Leave move, marked as leaving, so it can fade where it stands, and is then gone. The desktop's Dock does the same
// by hand (Dock.tsx, DOCK_FADE_MS). The popover, the palette, confirm dialogs and the kit's toast use this: an overlay
// its parent removes goes at once. Moved here from apps/desktop/src/ui/leave.ts (item 321), which passes it on.
import { useEffect, useState } from "react";
import { prefersReducedMotion } from "./motion";

/** The Leave move's time, motion.css's `--move-fade-out` / `--move-leave` (the desktop's motion.test.ts holds the two together). */
export const LEAVE_MS = 150;

/** Reads `--move-fade-out` from `:root` so script timers stay bound to motion.css, falling back to `LEAVE_MS`.
 *  Returns 0 immediately when reduced motion is active or when the token resolves to 0. */
export function leaveMs(): number {
  if (prefersReducedMotion()) return 0;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return LEAVE_MS;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--move-fade-out").trim();
  if (!raw) return LEAVE_MS;
  const n = raw.endsWith("ms") ? parseFloat(raw) : raw.endsWith("s") ? parseFloat(raw) * 1000 : NaN;
  return Number.isFinite(n) && n >= 0 ? n : LEAVE_MS;
}

export interface Leaving {
  /** Draw the overlay: it is open, or it is leaving. */
  drawn: boolean;
  /** It is closed and fading: draw it inert, with `data-leaving`, so nothing in it can be pressed or focused. */
  leaving: boolean;
  /** How many times it has opened: a key that gives a reopened overlay a fresh start rather than the leaving one. */
  opened: number;
}

/** Whether to draw an overlay that is `open`, and whether it is on its way out. With reduced motion on it goes at once. */
export function useLeaving(open: boolean): Leaving {
  const [was, setWas] = useState(open);
  const [kept, setKept] = useState(open);
  const [opened, setOpened] = useState(open ? 1 : 0);
  // an opening or a closing is seen in the render that has it: a reopened overlay never draws one frame as leaving,
  // and with reduced motion (or a 0ms token) a closed one never draws one at all
  if (open !== was) {
    setWas(open);
    if (open) {
      setKept(true);
      setOpened((n) => n + 1);
    } else if (leaveMs() <= 0) {
      setKept(false);
    }
  }
  useEffect(() => {
    if (open || !kept) return;
    const ms = leaveMs();
    if (ms <= 0) {
      setKept(false);
      return;
    }
    const h = setTimeout(() => setKept(false), ms);
    return () => clearTimeout(h);
  }, [open, kept]);
  return { drawn: open || kept, leaving: !open && kept, opened };
}
