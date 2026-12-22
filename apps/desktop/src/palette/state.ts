// Whether the command palette is open, and where the focus goes back to when it closes. Kept outside React so ⌘K (a
// window key handler), the menu's Search button and the overlay all see one answer.
import { useSyncExternalStore } from "react";

interface Focusable {
  focus(): void;
  isConnected?: boolean;
}

let open = false;
let mode: "commands" | "files" = "commands";
export const paletteMode = () => mode;
let from: Focusable | null = null;
const subs = new Set<() => void>();
const tell = () => {
  for (const f of [...subs]) f();
};

/** Give the focus back to `el` if it is still on the page. True when it was given. */
export function restoreFocus(el: Focusable | null): boolean {
  if (!el || el.isConnected === false) return false;
  el.focus();
  return true;
}

/** Finds a safe enabled fallback control outside the closing palette when the recorded opener was removed from the page. */
function fallbackFocusTarget(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const preferred = [
    '[data-testid="composer"]:not([disabled])',
    '[data-testid="menu-search"]:not([disabled])',
    'main[tabindex="-1"]',
    'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  ];
  for (const selector of preferred) {
    for (const candidate of document.querySelectorAll<HTMLElement>(selector)) {
      if (candidate.closest('[data-testid="palette-backdrop"], [inert], [hidden], [aria-hidden="true"]')) continue;
      return candidate;
    }
  }
  return null;
}

export const paletteOpen = () => open;

/** Open the palette, remembering what had the focus. `active` is that element (the page's active element by default). */
export function openPalette(active: Focusable | null = typeof document === "undefined" ? null : (document.activeElement as Focusable | null), view: "commands" | "files" = "commands"): void {
  if (open && mode === view) return;
  mode = view;
  if (open) { tell(); return; }
  from = active;
  open = true;
  tell();
}

/** Close it and, unless told not to, give the focus back to where it was (or to a safe enabled control if the opener left). */
export function closePalette(opts: { restore?: boolean } = {}): void {
  if (!open) return;
  open = false;
  const back = from;
  from = null;
  tell();
  if (opts.restore !== false && !restoreFocus(back)) {
    fallbackFocusTarget()?.focus();
  }
}

/** ⌘K: open when closed, close when open. */
export function togglePalette(): void {
  if (open) closePalette();
  else openPalette();
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function usePaletteOpen(): boolean {
  return useSyncExternalStore(subscribe, paletteOpen, paletteOpen);
}

/** Quick open shares the palette's modal and focus return, with its file list in place of commands. */
export function openQuickOpen(): void { openPalette(undefined, "files"); }
export function usePaletteMode(): "commands" | "files" { return useSyncExternalStore(subscribe, paletteMode, paletteMode); }
