// Bounded, sign-out-safe return-in-context stack for jumping across parallel lanes (UX E05, #1119).
// Captures the prior lane, active file, selection, scroll position, unsubmitted draft, and focused control
// so returning restores the engineer's exact place without leaking across workspaces or surviving sign-out.
import { useSyncExternalStore } from "react";
import { draftGen, draftShop, onDraftGen } from "../app/draftScope";
import { changes } from "../lib/changes";

/** Maximum return snapshots retained in memory; oldest entry is evicted deterministically past this cap. */
export const MAX_RETURN_STACK = 20;

export interface ReturnSelection {
  start: number;
  end: number;
}

export interface ReturnContextInput {
  fromLaneId: string | null;
  fromLabel: string;
  filePath: string | null;
  selection: ReturnSelection | null;
  scrollTop: number;
  draftText: string | null;
  focusTestId: string | null;
  scopeKey?: string;
}

export interface ReturnContextSnapshot extends ReturnContextInput {
  scopeKey: string;
  capturedAt: number;
  draftGen: number;
}

export interface RestoreHooks {
  openLane: (laneId: string) => void;
  openCode?: () => void;
  restoreFile?: (filePath: string) => void;
  restoreDraft?: (laneId: string, draftText: string) => void;
  getScrollElement?: () => HTMLElement | null;
  getSelectionElement?: () => HTMLInputElement | HTMLTextAreaElement | null;
  root?: ParentNode | null;
}

const listeners = changes();
let stack: ReturnContextSnapshot[] = [];
let topSnapshot: ReturnContextSnapshot | null = null;

function publish(): void {
  topSnapshot = stack.length ? stack[stack.length - 1]! : null;
  listeners.emitSnapshot();
}

function currentScope(scopeKey?: string): string {
  return scopeKey !== undefined ? scopeKey : draftShop();
}

/** Push a return snapshot before jumping to an attention lane, bounding stack size to MAX_RETURN_STACK. */
export function pushReturnContext(input: ReturnContextInput): ReturnContextSnapshot {
  const snap: ReturnContextSnapshot = {
    ...input,
    scopeKey: currentScope(input.scopeKey),
    capturedAt: Date.now(),
    draftGen: draftGen(),
  };
  const next = stack.length >= MAX_RETURN_STACK ? stack.slice(-(MAX_RETURN_STACK - 1)) : [...stack];
  next.push(snap);
  stack = next;
  publish();
  return snap;
}

/** Inspect the latest return snapshot allowed for `scopeKey` (defaults to current workspace scope). */
export function peekReturnContext(scopeKey?: string): ReturnContextSnapshot | null {
  const want = currentScope(scopeKey);
  const gen = draftGen();
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i]!;
    if (entry.draftGen === gen && entry.scopeKey === want) return entry;
  }
  return null;
}

/** Pop and return the latest snapshot allowed for `scopeKey`, refusing snapshots from other workspaces or ended sessions. */
export function popReturnContext(scopeKey?: string): ReturnContextSnapshot | null {
  const want = currentScope(scopeKey);
  const gen = draftGen();
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i]!;
    if (entry.draftGen === gen && entry.scopeKey === want) {
      stack = [...stack.slice(0, i), ...stack.slice(i + 1)];
      publish();
      return entry;
    }
  }
  return null;
}

/** Restore the prior lane, file, selection, scroll offset, unsubmitted draft, and prior focused control if still mounted. */
export function restoreReturnContext(snapshot: ReturnContextSnapshot, hooks: RestoreHooks): { focused: boolean } {
  if (snapshot.fromLaneId) {
    hooks.openLane(snapshot.fromLaneId);
    if (snapshot.draftText !== null) {
      hooks.restoreDraft?.(snapshot.fromLaneId, snapshot.draftText);
    }
  } else {
    hooks.openCode?.();
  }

  if (snapshot.filePath) {
    hooks.restoreFile?.(snapshot.filePath);
  }

  const scroller = hooks.getScrollElement?.();
  if (scroller && Number.isFinite(snapshot.scrollTop)) {
    scroller.scrollTop = snapshot.scrollTop;
  }

  const selEl = hooks.getSelectionElement?.();
  if (selEl && snapshot.selection && typeof selEl.setSelectionRange === "function") {
    try {
      selEl.setSelectionRange(snapshot.selection.start, snapshot.selection.end);
    } catch {
      /* Element type may not support selection ranges; keep restoration non-fatal. */
    }
  }

  let focused = false;
  if (snapshot.focusTestId && hooks.root) {
    const candidate = [...hooks.root.querySelectorAll<HTMLElement>("[data-testid]")].find(
      (el) => el.dataset.testid === snapshot.focusTestId,
    );
    const isDisabled = candidate && ("disabled" in candidate ? Boolean((candidate as HTMLButtonElement).disabled) : false);
    if (candidate && candidate.isConnected && !isDisabled && candidate.getAttribute("aria-disabled") !== "true") {
      candidate.focus();
      focused = typeof document !== "undefined" && document.activeElement === candidate;
    }
  }
  return { focused };
}

/** Clear every stored return snapshot (called on tests and deliberate sign-out). */
export function clearReturnContext(): void {
  if (!stack.length && topSnapshot === null) return;
  stack = [];
  publish();
}

/** Subscribe to the top return snapshot for the active workspace scope. */
export function useReturnContext(scopeKey?: string): ReturnContextSnapshot | null {
  return useSyncExternalStore(
    listeners.subscribe,
    () => peekReturnContext(scopeKey),
    () => null,
  );
}

// Clear private file paths, selections and unsubmitted drafts on deliberate sign-out.
onDraftGen(clearReturnContext);
