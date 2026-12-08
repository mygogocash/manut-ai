// Durable tracking records for cloud chat deletions whose step 3 was dispatched or went uncertain (item 339b).
// Holds opaque identifiers and stage only (never chat titles or credentials) and delegates to `OfflineStore` on native
// iOS (`manut-offline`, UserDefaults, no Face ID) with a lazy `localStorage` fallback for non-native hosts that never
// writes when empty.
import type { OfflinePendingRemoval, OfflineStore } from "../offline/model";

export type PendingRemovalStage = OfflinePendingRemoval["stage"];

export const MAX_PENDING_REMOVALS = 64;
export const PENDING_REMOVALS_STORAGE_KEY = "manut.chat.pendingRemovals.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates and deduplicates raw pending removal records by `(workspace, chatId)`. */
export function sanitizePendingRemovals(raw: unknown): OfflinePendingRemoval[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: OfflinePendingRemoval[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const { workspace, person, chatId, stage, existsCount } = item;
    if (typeof workspace !== "string" || !workspace || workspace.length > 200) continue;
    if (person !== null && person !== undefined && (typeof person !== "string" || !person || person.length > 200)) continue;
    if (typeof chatId !== "string" || !chatId || chatId.length > 200) continue;
    if (stage !== "pending" && stage !== "watch" && stage !== "cleanup") continue;
    if (typeof existsCount !== "number" || !Number.isSafeInteger(existsCount) || existsCount < 0 || existsCount > 10) continue;
    const key = `${workspace}\0${chatId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ workspace, person: person ?? null, chatId, stage, existsCount });
    if (out.length >= MAX_PENDING_REMOVALS) break;
  }
  return out;
}

function webStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Reads fallback records from `localStorage`, returning empty on missing or corrupt data. */
export function readFallbackPendingRemovals(): OfflinePendingRemoval[] {
  try {
    const raw = webStorage()?.getItem(PENDING_REMOVALS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizePendingRemovals(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Writes fallback records only when non-empty (or clears an existing key once drained) so normal mounts never touch `localStorage`. */
export function writeFallbackPendingRemovals(records: readonly OfflinePendingRemoval[]): void {
  try {
    const store = webStorage();
    if (!store) return;
    const clean = sanitizePendingRemovals(records);
    if (clean.length === 0) {
      if (store.getItem(PENDING_REMOVALS_STORAGE_KEY) !== null) store.removeItem(PENDING_REMOVALS_STORAGE_KEY);
      return;
    }
    store.setItem(PENDING_REMOVALS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Blocked site data or private windows stay tracked in memory for this session.
  }
}

/** Whether an offline store provides durable native persistence across incognito WebView restarts. */
export function hasNativePendingRemovals(copy: OfflineStore | null | undefined): boolean {
  return Boolean(copy?.pendingRemovals && copy?.savePendingRemovals);
}
