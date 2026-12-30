// Bubble-phase layered Escape helper for SessionView side panels (lane pane, terminal preview pane):
// - Ignores IME composition, already-handled events (`defaultPrevented`), inner overlays/editable controls,
//   open ReplyChangesView, active design element picking, and forms holding unsaved typed text.
// - Otherwise steps back cleanly: inner control -> focus panel root (panel stays open) -> close panel.
import { composing } from "../lib/ime";

const INNER_LAYER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ui-pop, .sk-pop, .tfind, input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, .monaco-editor, [data-code-editor]';
const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ui-pop, .sk-pop, [data-testid="reply-changes-view"], [data-testid="lane-design-toggle"][aria-pressed="true"]';
const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "password", "number"]);

export interface EscapeKeyLike {
  key: string;
  defaultPrevented: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean };
  target: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
}

export type PanelEscapeResult = "ignored" | "focused-root" | "closed";

/** True when any editable text field inside `root` holds non-empty typed text that Escape must not discard. */
export function hasTypedFormText(root: HTMLElement | null): boolean {
  if (!root) return false;
  const fields = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input");
  for (const field of fields) {
    if (field.disabled || field.readOnly) continue;
    if (field instanceof HTMLInputElement && !TEXT_INPUT_TYPES.has(field.type.toLowerCase())) continue;
    if (field.value.trim().length > 0) return true;
  }
  return false;
}

/** Step Escape back one layer inside `panelRoot` in the bubble phase. */
export function stepPanelEscape(e: EscapeKeyLike, panelRoot: HTMLElement | null, onClose: () => void): PanelEscapeResult {
  if (!panelRoot || e.key !== "Escape" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || composing(e)) return "ignored";
  const target = e.target instanceof Element ? e.target : null;
  if (!target || !panelRoot.contains(target)) return "ignored";

  const innerTarget = target.closest(INNER_LAYER_SELECTOR);
  if (innerTarget && innerTarget !== panelRoot && panelRoot.contains(innerTarget)) return "ignored";

  // If an inner overlay, reply-changes view, or active design pick is open inside the panel, let it dismiss first.
  const openOverlay = panelRoot.querySelector(OPEN_OVERLAY_SELECTOR);
  if (openOverlay && openOverlay !== panelRoot) return "ignored";

  // Never dismiss a panel while a form inside it holds unsaved typed text.
  if (hasTypedFormText(panelRoot)) return "ignored";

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
