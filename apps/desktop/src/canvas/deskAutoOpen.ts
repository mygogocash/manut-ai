// Auto-open-once and stay-closed-on-dismiss state for a member's desk (item 384a; docs/design/team-first, "The desk" rule 1):
// A desk opens by itself once when a job the person asked for starts in the active chat. Once the person closes it (× or Esc),
// it stays closed across polls, step updates, and re-renders until they explicitly press Watch, See the steps, or Read the draft.
//
// State is scoped by workspace (`shop ?? "local"`) and bounded so long sessions never accumulate unbounded keys.

type DeskAutoStatus = "opened" | "dismissed";

const MAX_TRACKED_JOBS = 200;
const STATUS = new Map<string, DeskAutoStatus>();
/** Last `(shop, jobId)` opened automatically so CanvasPane avoids stealing keyboard focus from the chat box on auto-open. */
let lastAutoOpenedKey: string | null = null;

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

/** Records that the desk auto-opened once for `(shop, jobId)`. Never downgrades a `dismissed` mark. */
export function markDeskAutoOpened(shop: string | null | undefined, jobId: string): void {
  if (!jobId) return;
  const key = scopeKey(shop, jobId);
  lastAutoOpenedKey = key;
  if (STATUS.get(key) === "dismissed") return;
  setStatus(key, "opened");
}

/** Consumes the auto-open marker for `(shop, jobId)`: returns true once right after an automatic open, false for manual opens. */
export function consumeDeskAutoOpened(shop: string | null | undefined, jobId: string): boolean {
  if (!jobId) return false;
  const key = scopeKey(shop, jobId);
  if (lastAutoOpenedKey !== key) return false;
  lastAutoOpenedKey = null;
  return true;
}

/** Records that the person explicitly closed the desk for `(shop, jobId)`, so it stays closed until manually opened. */
export function markDeskDismissed(shop: string | null | undefined, jobId: string): void {
  if (!jobId) return;
  const key = scopeKey(shop, jobId);
  if (lastAutoOpenedKey === key) lastAutoOpenedKey = null;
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
    lastAutoOpenedKey = null;
    return;
  }
  const prefix = `${shop ?? "local"}\0`;
  if (lastAutoOpenedKey?.startsWith(prefix)) lastAutoOpenedKey = null;
  for (const key of [...STATUS.keys()]) {
    if (key.startsWith(prefix)) STATUS.delete(key);
  }
}
