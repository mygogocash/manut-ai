// One-layer-at-a-time Escape stepping for SessionView side panels (owner preview, terminal preview, lane pane).
// Layer 0: active IME composition -> ignored.
// Layer 1: open inner menu/dialog/listbox/popover or editable/code-editor control -> ignored so inner layer handles Escape first.
// Layer 2: inner focusable control inside the panel -> focuses the panel root container while keeping the panel open.
// Layer 3: panel root itself holds focus -> closes the panel and restores focus to its opener.
import { composing } from "../lib/ime";

const INNER_LAYER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ui-pop, .sk-pop, .tfind, input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, .monaco-editor, [data-code-editor]';
const OPEN_OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ui-pop, .sk-pop';

export interface EscapeKeyLike {
  key: string;
  defaultPrevented: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean };
  target: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
}

export type PanelEscapeResult = "ignored" | "focused-root" | "closed";

/** Step Escape back one layer inside `panelRoot`. */
export function stepPanelEscape(e: EscapeKeyLike, panelRoot: HTMLElement | null, onClose: () => void): PanelEscapeResult {
  if (!panelRoot || e.key !== "Escape" || e.defaultPrevented || composing(e)) return "ignored";
  const target = e.target instanceof Element ? e.target : null;
  if (!target || !panelRoot.contains(target)) return "ignored";

  const innerTarget = target.closest(INNER_LAYER_SELECTOR);
  if (innerTarget && innerTarget !== panelRoot && panelRoot.contains(innerTarget)) return "ignored";

  // If an inner overlay/menu is open inside the panel, let it dismiss before stepping out to the panel root.
  const openOverlay = panelRoot.querySelector(OPEN_OVERLAY_SELECTOR);
  if (openOverlay && openOverlay !== panelRoot) return "ignored";

  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (active !== panelRoot) {
    if (!panelRoot.hasAttribute("tabindex")) panelRoot.setAttribute("tabindex", "-1");
    e.preventDefault();
    e.stopPropagation();
    panelRoot.focus({ preventScroll: true });
    return "focused-root";
  }

  e.preventDefault();
  e.stopPropagation();
  onClose();
  return "closed";
}
