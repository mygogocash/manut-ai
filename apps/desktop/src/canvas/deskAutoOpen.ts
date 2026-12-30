// Auto-open-once and stay-closed-on-dismiss state for a member's desk (item 384a; docs/design/team-first, "The desk" rule 1):
// A desk opens by itself once when a job the person asked for starts in the active chat. Once the person closes it (× or Esc),
// it stays closed across polls, step updates, and re-renders until they explicitly press Watch, See the steps, or Read the draft.
//
// State is scoped by workspace (`shop ?? "local"`), bounded against unbounded growth, and cleared on sign-out / account switch
// via `onForgetShop` so no workspace/job dismissal state ever leaks across sessions.
import { onForgetShop } from "../runtime/http";

type DeskAutoStatus = "opened" | "dismissed";

const MAX_TRACKED_JOBS = 200;
const STATUS = new Map<string, DeskAutoStatus>();
/** `(shop, jobId)` currently being auto-opened so CanvasPane avoids stealing keyboard focus from the chat box.
 *  Read without mutation during render (`isDeskAutoOpenPending`) and cleared after commit (`clearDeskAutoOpenPending`). */
let pendingAutoOpenKey: string | null = null;

function scopeKey(shop: string | null | undefined, jobId: string): string {
  return `${shop ?? "local"}\0${jobId}`;
}

function setStatus(key: string, next: DeskAutoStatus): void {
  // Refresh insertion order so the oldest entries evict first if a long-running session exceeds the cap.
  if (STATUS.has(key)) STATUS.delete(key);
  STATUS.set(key, next);
  while (STATUS.size > MAX_TRACKED_JOBS) {
    const oldest = STATUS.keys().next().value;
    if (oldest === undefined) break;
    STATUS.delete(oldest);
  }
}

/** Whether the desk may auto-open for `(shop, jobId)`: true only if it has never auto-opened and was never dismissed. */
export function shouldAutoOpenDesk(shop: string | null | undefined, jobId: string): boolean {
  if (!jobId) return false;
  return !STATUS.has(scopeKey(shop, jobId));
}

/** Records that the desk auto-opened once for `(shop, jobId)`. Never downgrades a `dismissed` mark.
 *  Only sets the focus-preservation marker when `didOpen` is true (i.e. we are actually opening the job now),
 *  so an already-open job never leaves a dangling marker that could suppress focus on a later manual open. */
export function markDeskAutoOpened(shop: string | null | undefined, jobId: string, didOpen = true): void {
  if (!jobId) return;
  const key = scopeKey(shop, jobId);
  if (didOpen) pendingAutoOpenKey = key;
  if (STATUS.get(key) === "dismissed") return;
  setStatus(key, "opened");
}

/** Pure read (safe during render): returns true if `(shop, jobId)` is currently opening via automatic desk open. */
export function isDeskAutoOpenPending(shop: string | null | undefined, jobId: string): boolean {
  if (!jobId) return false;
  return pendingAutoOpenKey === scopeKey(shop, jobId);
}

/** Clears any pending auto-open focus marker after CanvasHost commits the open, or when switching away to another job. */
export function clearDeskAutoOpenPending(shop?: string | null, jobId?: string): void {
  if (shop === undefined && jobId === undefined) {
    pendingAutoOpenKey = null;
    return;
  }
  if (!jobId) return;
  if (pendingAutoOpenKey === scopeKey(shop, jobId)) {
    pendingAutoOpenKey = null;
  }
}

/** Records that the person explicitly closed the desk for `(shop, jobId)`, so it stays closed until manually opened. */
export function markDeskDismissed(shop: string | null | undefined, jobId: string): void {
  if (!jobId) return;
  const key = scopeKey(shop, jobId);
  if (pendingAutoOpenKey === key) pendingAutoOpenKey = null;
  setStatus(key, "dismissed");
}

/** Whether the person explicitly closed the desk for `(shop, jobId)`. */
export function isDeskDismissed(shop: string | null | undefined, jobId: string): boolean {
  if (!jobId) return false;
  return STATUS.get(scopeKey(shop, jobId)) === "dismissed";
}

/** Clears tracked desk auto-open state for one workspace, or all workspaces when omitted (tests / sign-out). */
export function resetDeskAutoOpen(shop?: string | null): void {
  if (shop === undefined) {
    STATUS.clear();
    pendingAutoOpenKey = null;
    return;
  }
  const prefix = `${shop ?? "local"}\0`;
  if (pendingAutoOpenKey?.startsWith(prefix)) pendingAutoOpenKey = null;
  for (const key of [...STATUS.keys()]) {
    if (key.startsWith(prefix)) STATUS.delete(key);
  }
}

// Clear tracked workspace/job auto-open and dismissal state whenever a connected session ends (sign-out, expiry,
// account deletion, or leaving a workspace), matching `stopQueue.ts`.
onForgetShop(() => resetDeskAutoOpen());
