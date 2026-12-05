// Reordering the pinned rows of Recent (item 258): a pinned row is dragged onto another pinned row and takes its place, or moved
// one place with Alt+Up and Alt+Down on the focused row (the same move with no pointer). The order is `rows.ts` `movePinned`, kept on
// this computer with the marks.
//
// A Recent row already drags onto a chat box as a copy (`threadContext.ts` `dragRef`). The reorder rides on the same browser drag
// with a data type of its own, so one press does either: dropped on a chat box it is copied into it, dropped on a pinned row it
// moves. Only a pinned row carries the reorder type, and only a pinned row takes it, so an unpinned row can never be dropped into
// the pinned ones and a drop elsewhere changes nothing.
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { movePinnedRow } from "./rows";

/** Told where a moved row now is: its 0-based place, how many rows are in the group, and the key of the row that moved (a drop moves the
 *  dragged row, which is not the row it was dropped on). */
export type Moved = (to: number, total: number, key: string) => void;

/** The live region that says a move aloud (item 258): one visually hidden `role="status"` on the page, made when first needed. Its text is
 *  cleared and set again on each move so a screen reader says the same words twice when the same row moves twice. */
let pending: ReturnType<typeof setTimeout> | undefined;
export function announce(text: string): void {
  if (typeof document === "undefined") return;
  let live = document.querySelector<HTMLElement>('[data-testid="pin-move-live"]');
  if (!live) {
    live = document.createElement("div");
    live.className = "vh";
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("data-testid", "pin-move-live");
    document.body.appendChild(live);
  }
  live.textContent = "";
  const el = live;
  // a newer move replaces one still waiting, so an obsolete place is never said after the newer one was asked for
  clearTimeout(pending);
  pending = setTimeout(() => (el.textContent = text), 30);
}

/** The reorder drag's own data type: the row key of the pinned row being moved. */
export const PINNED_DRAG = "application/x-manut-pinned-row";

/** What a pinned row's drag handle adds to its start: it also carries its key, and may be moved as well as copied. */
export function startPinnedDrag(e: DragEvent | ReactDragEvent, rowKey: string): void {
  const dt = e.dataTransfer;
  if (!dt) return;
  dt.setData(PINNED_DRAG, rowKey);
  dt.effectAllowed = "copyMove";
}

/** The pinned row a drag carries, or null when it is not a reorder drag (a chat copy, a file, anything else). */
export function draggedPinned(dt: DataTransfer | null): string | null {
  if (!dt || !Array.from(dt.types ?? []).includes(PINNED_DRAG)) return null;
  return dt.getData(PINNED_DRAG) || null;
}

/** Whether a drag over a row is a reorder drag. `getData` is empty while a drag is over a target (the browser hides it), so this
 *  reads only the types; `dropPinned` checks the key. */
export function acceptsPinned(dt: DataTransfer | null): boolean {
  return !!dt && Array.from(dt.types ?? []).includes(PINNED_DRAG);
}

/** A reorder drag dropped on the pinned row `onKey` of `order`: the dragged row takes that row's place. True when it moved a row
 *  (the drop is handled either way once it carries the reorder type). */
export function dropPinned(dt: DataTransfer | null, order: readonly string[], onKey: string, onMoved?: Moved): boolean {
  const from = draggedPinned(dt);
  if (!from || from === onKey) return false;
  const to = order.indexOf(onKey);
  if (to < 0 || !order.includes(from)) return false;
  movePinnedRow(order, from, to);
  onMoved?.(to, order.length, from);
  return true;
}

/** Alt+Up and Alt+Down on a pinned row move it one place. True when the key was this move's (so the caller stops it). */
export function keyMovePinned(e: Pick<ReactKeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">, order: readonly string[], key: string, onMoved?: Moved): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return false;
  const at = order.indexOf(key);
  if (at < 0) return false;
  const to = Math.max(0, Math.min(order.length - 1, at + (e.key === "ArrowUp" ? -1 : 1)));
  movePinnedRow(order, key, to);
  // a move past either end changes nothing, and says nothing
  if (to !== at) onMoved?.(to, order.length, key);
  return true;
}
