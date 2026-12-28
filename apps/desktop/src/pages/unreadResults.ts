// Workspace-keyed unread results tracker and list focus/scroll return memory (UX C01, #1155).
//
// Tracks which finished result ids a person has opened in each workspace so opening a result changes unread state ONLY
// and never mutates job or open-decision counts. Every map is keyed strictly by workspace id (never shop name, CodeRabbit
// rule 5), bounded by named constants (rule 6), and cleared on deliberate sign-out via `draftGen` / `onDraftGen`.
import { useSyncExternalStore } from "react";
import { draftGen, onDraftGen } from "../app/draftScope";
import { changes } from "../lib/changes";

/** Maximum workspaces tracked in memory for unread results and return focus/scroll state (CodeRabbit rule 6). */
export const MAX_UNREAD_SHOPS = 20;

/** Maximum read result ids retained per workspace before oldest entries evict (CodeRabbit rule 6). */
export const MAX_READ_IDS_PER_SHOP = 500;

export interface ListReturnState {
  readonly focusId: string;
  readonly scrollTop: number;
}

const readByShop = new Map<string, Set<string>>();
const returnByShop = new Map<string, ListReturnState>();
const updates = changes();
let version = 0;
let trackedGen = draftGen();

function touch(): void {
  version += 1;
  updates.emitSnapshot();
}

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    readByShop.clear();
    returnByShop.clear();
    trackedGen = gen;
    version += 1;
  }
}

/** Drop all workspace read markers and return-position records (called on deliberate sign-out and in tests). */
export function clearUnreadResults(): void {
  readByShop.clear();
  returnByShop.clear();
  trackedGen = draftGen();
  touch();
}

onDraftGen(clearUnreadResults);

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function addBoundedSet(set: Set<string>, id: string, limit: number): void {
  if (set.has(id)) set.delete(id);
  set.add(id);
  while (set.size > limit) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

/** The id that stands for what a job made, in the counts of the Jobs page and in Home's sentence. The Library's items have ids of their own,
 *  so whatever opens a job, or something it made, marks this one as well (item 382a). */
export const jobResult = (job: string): string => `job:${job}`;

/** Mark one result id as read for `shopId`. Changes unread state only and never alters job or decision counts. */
export function markResultRead(shopId: string, resultId: string): boolean {
  syncGen();
  if (!shopId || !resultId) return false;
  const existing = readByShop.get(shopId);
  if (existing?.has(resultId)) return false;
  const set = existing ?? new Set<string>();
  addBoundedSet(set, resultId, MAX_READ_IDS_PER_SHOP);
  setBoundedMap(readByShop, shopId, set, MAX_UNREAD_SHOPS);
  touch();
  return true;
}

/** Whether `resultId` in `shopId` has not been opened yet. */
export function isResultUnread(shopId: string, resultId: string): boolean {
  syncGen();
  if (!shopId || !resultId) return false;
  return !(readByShop.get(shopId)?.has(resultId) ?? false);
}

/** Count distinct unread result ids for `shopId` (duplicate ids are collapsed so card duplication never inflates counts). */
export function countUnreadResults(shopId: string, resultIds: readonly string[]): number {
  syncGen();
  if (!shopId || resultIds.length === 0) return 0;
  const seen = new Set<string>();
  const read = readByShop.get(shopId);
  let unread = 0;
  for (const raw of resultIds) {
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    if (!read?.has(raw)) unread += 1;
  }
  return unread;
}

/** Snapshot of read result ids for `shopId` (primarily for pure projections and tests). */
export function readResultIdsFor(shopId: string): ReadonlySet<string> {
  syncGen();
  return readByShop.get(shopId) ?? new Set<string>();
}

/** Subscribe to unread result changes so Home, Tasks, and Artifacts counts update in lockstep. */
export function useUnreadVersion(): number {
  return useSyncExternalStore(
    updates.subscribe,
    () => {
      syncGen();
      return version;
    },
    () => 0,
  );
}

const returnKey = (shopId: string, surface: string): string => `${shopId}\u0000${surface}`;

/** Save focus target and scroll offset before leaving a Jobs or Results list so returning restores the person's place. */
export function rememberListReturn(shopId: string, surface: string, focusId: string, scrollTop: number): void {
  syncGen();
  if (!shopId || !surface || !focusId) return;
  const safeScroll = Number.isFinite(scrollTop) && scrollTop >= 0 ? scrollTop : 0;
  setBoundedMap(returnByShop, returnKey(shopId, surface), { focusId, scrollTop: safeScroll }, MAX_UNREAD_SHOPS);
}

/** Consume and return the saved focus target and scroll offset for `(shopId, surface)`, or null if none was saved. */
export function takeListReturn(shopId: string, surface: string): ListReturnState | null {
  syncGen();
  const key = returnKey(shopId, surface);
  const found = returnByShop.get(key) ?? null;
  if (found !== null) returnByShop.delete(key);
  return found;
}
