// Stops queued while the desktop app is offline (item 325b; docs/design/redesign/flows/team.md, "Stop, do it again,
// something was wrong, replay": "Stop is kept and sent the moment you're back, and says so"). Kept per runtime and
// workspace (`shop`) outside any single JobCanvas mount so switching canvas tabs while offline never drops a queued
// stop, and switching workspaces or runtimes never flushes one workspace's stop into another.
import { useSyncExternalStore } from "react";
import { runtimeKind } from "../runtime";
import { onForgetShop } from "../runtime/http";

/** Maximum queued stops held in memory at once; past this the oldest entry is dropped so the map stays bounded. */
export const STOP_QUEUE_MAX = 32;

const queued = new Map<string, { runtime: string; shop: string; jobId: string }>();
const listeners = new Set<() => void>();

const normShop = (shop: string | null) => shop ?? "";
const keyOf = (runtime: string, shop: string | null, jobId: string) => `${runtime}\0${normShop(shop)}\0${jobId}`;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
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

/** Clears every queued stop (sign-out and test teardown). */
export function resetStopQueue(): void {
  if (queued.size === 0) return;
  queued.clear();
  notify();
}

// Clear any queued offline stops whenever the connected session ends (sign-out, expiry, account deletion, or leaving the shop)
// so a stop queued before sign-out can never fire after a later sign-in reopens the same workspace in-place.
onForgetShop(resetStopQueue);

/** Subscribes a canvas to whether a stop is queued for `(shop, jobId)`. */
export function useStopQueued(shop: string | null, jobId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isStopQueued(shop, jobId),
    () => isStopQueued(shop, jobId),
  );
}
