// Layered Escape unwinding across mobile-ui and web surfaces:
// - Single LIFO stack dispatcher attached synchronously in useLayoutEffect when at least one handler is active,
//   detaching cleanly when the stack empties and never re-attaching listeners on callback updates.
// - Ignores IME composition (`event.isComposing || event.keyCode === 229`) and already-prevented events.
// - Unwinds strictly one layer per Escape press in deterministic priority order:
//   1. "overlay" (LIFO: modals, sheets, drawers, search overlay, attach sheet, floating quote button)
//   2. "composer" (LIFO: voice dictation, quote chip focus/menu)
//   3. "stream" (LIFO: Stop active streaming reply; never closes, approves, or declines an open AskCard).
import { useLayoutEffect, useRef } from "react";

export type EscapeTier = "overlay" | "composer" | "stream";

const TIER_PRIORITY: readonly EscapeTier[] = ["overlay", "composer", "stream"];

interface EscapeEntry {
  tier: EscapeTier;
  onClose: () => void;
}

const stack: EscapeEntry[] = [];
let attached = false;

function handleDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (event.defaultPrevented) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.isComposing || event.keyCode === 229) return;
  for (const tier of TIER_PRIORITY) {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const entry = stack[i]!;
      if (entry.tier === tier) {
        event.preventDefault();
        entry.onClose();
        return;
      }
    }
  }
}

function syncListener(): void {
  if (stack.length > 0 && !attached) {
    document.addEventListener("keydown", handleDocumentKeyDown);
    attached = true;
  } else if (stack.length === 0 && attached) {
    document.removeEventListener("keydown", handleDocumentKeyDown);
    attached = false;
  }
}

/** Registers a close/stop callback for Escape in the given priority tier (defaults to `"overlay"`).
 *  Unwinds strictly one layer per Escape press without sending any approval action. */
export function useEscape(open: boolean, close: () => void, tier: EscapeTier = "overlay"): void {
  const closeRef = useRef(close);
  const tierRef = useRef(tier);
  const entryRef = useRef<EscapeEntry | null>(null);

  useLayoutEffect(() => {
    closeRef.current = close;
    tierRef.current = tier;
    if (entryRef.current) {
      entryRef.current.tier = tier;
    }
  }, [close, tier]);

  useLayoutEffect(() => {
    if (!open) return;
    const entry: EscapeEntry = {
      tier: tierRef.current,
      onClose: () => closeRef.current(),
    };
    entryRef.current = entry;
    stack.push(entry);
    syncListener();
    return () => {
      const idx = stack.indexOf(entry);
      if (idx >= 0) stack.splice(idx, 1);
      if (entryRef.current === entry) entryRef.current = null;
      syncListener();
    };
  }, [open]);
}
