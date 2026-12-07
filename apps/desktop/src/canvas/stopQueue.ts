// Stops queued while the desktop app is offline, plus workspace-scoped status for background Stops that run or retry
// while the person is viewing another tab or after the job's canvas closes (item 325b; docs/design/redesign/flows/team.md,
// "Stop, do it again, something was wrong, replay": "Stop is kept and sent the moment you're back, and says so"). Kept
// per runtime and workspace (`shop`) outside any single JobCanvas mount so switching canvas tabs never drops a queued
// stop or retry error, and switching workspaces, runtimes, or signing out clears or isolates every entry cleanly.
import { useSyncExternalStore } from "react";
import { runtimeKind } from "../runtime";
import { onForgetShop } from "../runtime/http";

/** Maximum queued stops or background stop statuses held in memory at once; past this the oldest entry is dropped. */
export const STOP_QUEUE_MAX = 32;

/** Workspace-scoped state of a background Stop (or one handed off when JobCanvas unmounts mid-retry). */
export type BackgroundStopStatus =
  | { kind: "retrying" }
  | { kind: "error"; message: string }
  | { kind: "note"; note: "stopped" | "already" };

export interface BackgroundStopEntry {
  jobId: string;
  status: BackgroundStopStatus;
}

const queued = new Map<string, { runtime: string; shop: string; jobId: string }>();
const statuses = new Map<string, { runtime: string; shop: string; jobId: string; status: BackgroundStopStatus }>();
const bgTimers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let statusVersion = 0;
// Moves on every time the queue is reset (sign-out, expiry, leaving the workspace), so a Stop begun in an earlier session can
// tell, when its answer or retry timer arrives, that the session it belonged to is over even if the same workspace is reopened.
let stopEpoch = 0;

/** The current session's marker; capture it before a Stop's `await` and compare it with `isStopEpoch` after. */
export const currentStopEpoch = (): number => stopEpoch;

/** Whether `epoch` is still the session in force, so nothing from a closed session changes state or sends a request. */
export const isStopEpoch = (epoch: number): boolean => epoch === stopEpoch;

const normShop = (shop: string | null) => shop ?? "";
const keyOf = (runtime: string, shop: string | null, jobId: string) => `${runtime}\0${normShop(shop)}\0${jobId}`;

function notify() {
  statusVersion += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function cancelBgTimer(key: string): void {
  const timer = bgTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    bgTimers.delete(key);
  }
}

/** Records a stop to send once this workspace's connection returns. Idempotent so pressing Stop twice queues once. */
export function queueStop(shop: string | null, jobId: string): void {
  const runtime = runtimeKind();
  const key = keyOf(runtime, shop, jobId);
  if (queued.has(key)) return;
  if (queued.size >= STOP_QUEUE_MAX) {
    const oldest = queued.keys().next().value;
    if (oldest !== undefined) queued.delete(oldest);
  }
  queued.set(key, { runtime, shop: normShop(shop), jobId });
  notify();
}

/** Cancels a queued stop before the connection returns, returning true when one was waiting. */
export function unqueueStop(shop: string | null, jobId: string): boolean {
  const removed = queued.delete(keyOf(runtimeKind(), shop, jobId));
  if (removed) notify();
  return removed;
}

/** Claims a queued stop atomically before sending it, so a second reconnect event can never send the stop twice. */
export function takeQueuedStop(shop: string | null, jobId: string): boolean {
  return unqueueStop(shop, jobId);
}

/** Whether a stop is currently queued for `jobId` in `shop` on the active runtime. */
export function isStopQueued(shop: string | null, jobId: string): boolean {
  return queued.has(keyOf(runtimeKind(), shop, jobId));
}

/** Every job id with a queued stop in `shop` on the active runtime, in insertion order. */
export function queuedStopsForShop(shop: string | null): string[] {
  const runtime = runtimeKind();
  const target = normShop(shop);
  const out: string[] = [];
  for (const entry of queued.values()) {
    if (entry.runtime === runtime && entry.shop === target) out.push(entry.jobId);
  }
  return out;
}

/** Records a workspace-scoped background stop status (retrying, final error, or settled note) for `(shop, jobId)`. */
export function setStopStatus(shop: string | null, jobId: string, status: BackgroundStopStatus): void {
  const runtime = runtimeKind();
  const key = keyOf(runtime, shop, jobId);
  if (!statuses.has(key) && statuses.size >= STOP_QUEUE_MAX) {
    const oldest = statuses.keys().next().value;
    if (oldest !== undefined) {
      cancelBgTimer(oldest);
      statuses.delete(oldest);
    }
  }
  statuses.set(key, { runtime, shop: normShop(shop), jobId, status });
  notify();
}

/** Records a settled background Stop outcome (`already` vs freshly stopped) without placing English state literals in `.tsx`. */
export function setStopSettled(shop: string | null, jobId: string, already: boolean): void {
  setStopStatus(shop, jobId, { kind: "note", note: already ? "already" : "stopped" });
}

/** Clears any background stop status and cancels any pending background retry timer for `(shop, jobId)`. */
export function clearStopStatus(shop: string | null, jobId: string): void {
  const key = keyOf(runtimeKind(), shop, jobId);
  cancelBgTimer(key);
  if (statuses.delete(key)) notify();
}

/** Reads the current background stop status for `(shop, jobId)`, or null when none is held. */
export function getStopStatus(shop: string | null, jobId: string): BackgroundStopStatus | null {
  return statuses.get(keyOf(runtimeKind(), shop, jobId))?.status ?? null;
}

/** Schedules a bounded background retry timer for `(shop, jobId)` owned by the stop queue so sign-out or reset cancels it. */
export function scheduleBackgroundStopTimer(shop: string | null, jobId: string, delayMs: number, run: () => void): void {
  const key = keyOf(runtimeKind(), shop, jobId);
  cancelBgTimer(key);
  const timer = setTimeout(() => {
    bgTimers.delete(key);
    run();
  }, delayMs);
  bgTimers.set(key, timer);
}

/** Every held background stop status in `shop` on the active runtime, in insertion order. */
export function stopStatusesForShop(shop: string | null): BackgroundStopEntry[] {
  const runtime = runtimeKind();
  const target = normShop(shop);
  const out: BackgroundStopEntry[] = [];
  for (const entry of statuses.values()) {
    if (entry.runtime === runtime && entry.shop === target) out.push({ jobId: entry.jobId, status: entry.status });
  }
  return out;
}

/** Clears every queued stop, held background status, and pending background retry timer (sign-out and test teardown). */
export function resetStopQueue(): void {
  // A Stop request still on its way from the closed session answers nobody: its holder compares this epoch after the await.
  stopEpoch += 1;
  let changed = queued.size > 0 || statuses.size > 0;
  for (const timer of bgTimers.values()) clearTimeout(timer);
  bgTimers.clear();
  if (queued.size > 0) queued.clear();
  if (statuses.size > 0) statuses.clear();
  if (changed) notify();
}

/** Subscribes a canvas to whether a stop is queued for `(shop, jobId)`. */
export function useStopQueued(shop: string | null, jobId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isStopQueued(shop, jobId),
    () => isStopQueued(shop, jobId),
  );
}

/** Subscribes a canvas to any background stop status held for `(shop, jobId)`. */
export function useStopStatus(shop: string | null, jobId: string): BackgroundStopStatus | null {
  return useSyncExternalStore(
    subscribe,
    () => getStopStatus(shop, jobId),
    () => getStopStatus(shop, jobId),
  );
}

/** Subscribes CanvasHost to changes in background stop statuses for the active runtime. */
export function useStopQueueVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => statusVersion,
    () => statusVersion,
  );
}

// Clear any queued offline stops, background stop statuses and retry timers whenever the connected session ends
// (sign-out, expiry, account deletion, or leaving the shop) so nothing can fire after a later sign-in reopens the shop.
onForgetShop(resetStopQueue);
