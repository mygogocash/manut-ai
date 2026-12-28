// Stops queued while the desktop app is offline, plus workspace-scoped status for background Stops that run or retry
// while the person is viewing another tab or after the job's canvas closes (item 325b; docs/design/redesign/flows/team.md,
// "Stop, do it again, something was wrong, replay": "Stop is kept and sent the moment you're back, and says so"). Kept
// per runtime and workspace (`shop`) outside any single JobCanvas mount so switching canvas tabs never drops a queued
// stop or retry error, and switching workspaces, runtimes, or signing out clears or isolates every entry cleanly.
import { useSyncExternalStore } from "react";
import { runtimeKind } from "../runtime";
import { onForgetShop } from "../runtime/http";

/**
 * Maximum queued stops held per runtime and workspace, and background stop statuses held in all, at once. Past it the oldest
 * queued stop of the same workspace is dropped, so one workspace never evicts another's; a full status map drops a settled note
 * first, then a final error, then hands the oldest armed retry back to the queue (never silently), and last drops only the banner of a retry already in flight, whose request keeps ownership.
 */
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

/** Confirmed Stop fence recorded per workspace and job so late or out-of-order reads never resurrect a stopped job (#1156). */
export interface StoppedJobFence {
  readonly at: number;
  readonly rev: number | null;
}

/** Queued stop entry claimed atomically before sending, carrying the attempt number and any observed job version for the fence. */
export interface QueuedStopEntry {
  readonly attempt: number;
  readonly observed?: StoppedJobFence;
}

// `attempt` is the next send's attempt number: a Stop deferred mid-retry keeps its place so the retry limit is not restarted.
const queued = new Map<string, { runtime: string; shop: string; jobId: string; attempt: number; observed?: StoppedJobFence }>();
const statuses = new Map<string, { runtime: string; shop: string; jobId: string; status: BackgroundStopStatus }>();
const stoppedFences = new Map<string, { runtime: string; shop: string; jobId: string; fence: StoppedJobFence }>();
// Last observed `{ at, rev }` per queued or in-flight Stop so settlement records an accurate monotonic fence even when no chat
// or canvas is mounted for that workspace. Bounded at `STOP_QUEUE_MAX` per `(runtime, shop)` and cleared on sign-out/reset.
const observedByJob = new Map<string, { runtime: string; shop: string; jobId: string; observed: StoppedJobFence }>();
// Stop requests on their way, one per runtime, workspace and job and holding the session epoch they began in. The canvas and the host
// both send Stops, and a job reopened while the host's request is out would otherwise start a second one beside it.
const flights = new Map<string, number>();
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

// The attempt number a retry carries: the one automatic retry is attempt 1, so a retry handed back to the queue is sent once and
// never restarts the sequence (`STOP_MAX_RETRIES` in stopSender.ts is 1; stopQueue.test.ts pins the two together).
const RETRY_ATTEMPT = 1;

/**
 * Claims the right to send a Stop for `(shop, jobId)` on the active runtime. Returns a release function, or null when another
 * request for it is already out (whoever holds it owns the sequence and settles it). Release is idempotent and does nothing once a
 * sign-out has reset the registry, so a late release never frees a newer session's claim.
 */
export function claimStopFlight(shop: string | null, jobId: string): (() => void) | null {
  const key = keyOf(runtimeKind(), shop, jobId);
  if (flights.has(key)) return null;
  const epoch = stopEpoch;
  flights.set(key, epoch);
  notify();
  return () => {
    if (flights.get(key) !== epoch) return;
    flights.delete(key);
    notify();
  };
}

/** Whether a Stop request for `(shop, jobId)` is out on the active runtime. */
export function isStopInFlight(shop: string | null, jobId: string): boolean {
  return flights.has(keyOf(runtimeKind(), shop, jobId));
}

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

function mergeFence(prev: StoppedJobFence | undefined, next: StoppedJobFence): StoppedJobFence {
  if (!prev) return next;
  return {
    at: Math.max(prev.at, next.at),
    rev: next.rev !== null && prev.rev !== null ? Math.max(prev.rev, next.rev) : (next.rev ?? prev.rev),
  };
}

function rememberObserved(runtime: string, shop: string | null, jobId: string, observed: StoppedJobFence | undefined): void {
  if (!observed) return;
  const target = normShop(shop);
  const key = keyOf(runtime, target, jobId);
  const merged = mergeFence(observedByJob.get(key)?.observed, observed);
  if (observedByJob.has(key)) {
    observedByJob.delete(key);
  } else {
    let scoped = 0;
    let oldest: string | undefined;
    for (const [k, entry] of observedByJob) {
      if (entry.runtime !== runtime || entry.shop !== target) continue;
      scoped += 1;
      if (oldest === undefined) oldest = k;
    }
    if (scoped >= STOP_QUEUE_MAX && oldest !== undefined) observedByJob.delete(oldest);
  }
  observedByJob.set(key, { runtime, shop: target, jobId, observed: merged });
}

/** Records the observed `{ at, rev }` of a job whose Stop is queued, in flight, or handing off so settlement fences stale reads. */
export function noteStopObserved(shop: string | null, jobId: string, observed: StoppedJobFence | undefined): void {
  rememberObserved(runtimeKind(), shop, jobId, observed);
}

/** Claims and removes any observed `{ at, rev }` stored for an active Stop of `(shop, jobId)`. */
export function takeStopObserved(shop: string | null, jobId: string): StoppedJobFence | null {
  const key = keyOf(runtimeKind(), shop, jobId);
  const entry = observedByJob.get(key);
  if (!entry) return null;
  observedByJob.delete(key);
  return entry.observed;
}

/** Records a stop to send once this workspace's connection returns. Idempotent so pressing Stop twice queues once. */
export function queueStop(shop: string | null, jobId: string, attempt = 0, observed?: StoppedJobFence): void {
  queueStopFor(runtimeKind(), shop, jobId, attempt, observed);
}

function queueStopFor(runtime: string, shop: string | null, jobId: string, attempt: number, observed?: StoppedJobFence): void {
  const key = keyOf(runtime, shop, jobId);
  const existing = queued.get(key);
  if (existing) {
    if (observed) {
      existing.observed = mergeFence(existing.observed, observed);
      rememberObserved(runtime, shop, jobId, observed);
    }
    return;
  }
  const target = normShop(shop);
  let scoped = 0;
  let oldest: string | undefined;
  for (const [k, entry] of queued) {
    if (entry.runtime !== runtime || entry.shop !== target) continue;
    scoped += 1;
    if (oldest === undefined) oldest = k;
  }
  if (scoped >= STOP_QUEUE_MAX && oldest !== undefined) queued.delete(oldest);
  queued.set(key, { runtime, shop: target, jobId, attempt, ...(observed ? { observed } : {}) });
  if (observed) rememberObserved(runtime, target, jobId, observed);
  notify();
}

/** Cancels a queued stop before the connection returns, returning true when one was waiting. */
export function unqueueStop(shop: string | null, jobId: string): boolean {
  const had = takeQueuedStopEntry(shop, jobId) !== null;
  if (had) observedByJob.delete(keyOf(runtimeKind(), shop, jobId));
  return had;
}

/** Claims a queued stop atomically before sending it, so a second reconnect event can never send the stop twice. */
export function takeQueuedStop(shop: string | null, jobId: string): boolean {
  return takeQueuedStopEntry(shop, jobId) !== null;
}

/** Claims a queued stop like `takeQueuedStop` and returns the attempt it should resume at, or null when none was waiting. */
export function takeQueuedStopAttempt(shop: string | null, jobId: string): number | null {
  return takeQueuedStopEntry(shop, jobId)?.attempt ?? null;
}

/** Claims a queued stop atomically and returns both its attempt number and any observed job version for the stop fence. */
export function takeQueuedStopEntry(shop: string | null, jobId: string): QueuedStopEntry | null {
  const key = keyOf(runtimeKind(), shop, jobId);
  const entry = queued.get(key);
  if (!entry) return null;
  queued.delete(key);
  notify();
  return { attempt: entry.attempt, ...(entry.observed ? { observed: entry.observed } : {}) };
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

// Frees one slot: a settled note is harmless to lose, a final error has already been shown, and an armed retry (its timer
// still pending) is never cancelled without being kept, so it goes back to the queue as the retry's own attempt to be sent when
// its workspace is current and connected. A retry already in flight (its timer fired, its request pending) is owned by that
// request: requeueing it would send a second Stop, so only its banner is dropped and the request's answer sets a fresh status.
function evictOneStatus(): void {
  let victim: string | undefined;
  const pick = (want: (k: string, kind: BackgroundStopStatus["kind"]) => boolean) => {
    for (const [k, entry] of statuses) {
      if (want(k, entry.status.kind)) return k;
    }
    return undefined;
  };
  victim =
    pick((_, kind) => kind === "note") ??
    pick((_, kind) => kind === "error") ??
    pick((k, kind) => kind === "retrying" && bgTimers.has(k)) ??
    pick((_, kind) => kind === "retrying");
  if (victim === undefined) return;
  const entry = statuses.get(victim)!;
  const armed = entry.status.kind === "retrying" && bgTimers.has(victim);
  cancelBgTimer(victim);
  statuses.delete(victim);
  if (armed) queueStopFor(entry.runtime, entry.shop, entry.jobId, RETRY_ATTEMPT, observedByJob.get(victim)?.observed);
}

/** Records a workspace-scoped background stop status (retrying, final error, or settled note) for `(shop, jobId)`. */
export function setStopStatus(shop: string | null, jobId: string, status: BackgroundStopStatus): void {
  const runtime = runtimeKind();
  const key = keyOf(runtime, shop, jobId);
  if (!statuses.has(key) && statuses.size >= STOP_QUEUE_MAX) evictOneStatus();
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

/** Records that `(shop, jobId)` was confirmed stopped at `(at, rev)` so stale polls cannot resurrect it across unmounts (#1156). */
export function recordStoppedFence(shop: string | null, jobId: string, at: number, rev: number | null = null): void {
  const runtime = runtimeKind();
  const target = normShop(shop);
  const key = keyOf(runtime, target, jobId);
  const prev = stoppedFences.get(key)?.fence;
  const nextFence: StoppedJobFence = prev
    ? {
        at: Math.max(prev.at, at),
        rev:
          rev !== null && prev.rev !== null
            ? Math.max(prev.rev, rev)
            : (rev ?? prev.rev),
      }
    : { at, rev };
  if (stoppedFences.has(key)) {
    stoppedFences.delete(key);
  } else {
    let scoped = 0;
    let oldest: string | undefined;
    for (const [k, entry] of stoppedFences) {
      if (entry.runtime !== runtime || entry.shop !== target) continue;
      scoped += 1;
      if (oldest === undefined) oldest = k;
    }
    if (scoped >= STOP_QUEUE_MAX && oldest !== undefined) stoppedFences.delete(oldest);
  }
  stoppedFences.set(key, { runtime, shop: target, jobId, fence: nextFence });
}

/** Reads the confirmed Stop fence for `(shop, jobId)` on the active runtime, or null if none is recorded. */
export function getStoppedFence(shop: string | null, jobId: string): StoppedJobFence | null {
  return stoppedFences.get(keyOf(runtimeKind(), shop, jobId))?.fence ?? null;
}

/** Whether `job` was read before the confirmed Stop that `fence` records, so what it says of the work is out of date. Its revision decides,
 *  which no clock moves; its time does only where one of the two has no revision. */
export const readBeforeStop = (fence: StoppedJobFence, job: { readonly at: number; readonly rev?: number }): boolean =>
  fence.rev !== null && job.rev !== undefined ? job.rev <= fence.rev : job.at <= fence.at;

/** Clears every queued stop, held background status, stop fence, and pending background retry timer (sign-out and test teardown). */
export function resetStopQueue(): void {
  // A Stop request still on its way from the closed session answers nobody: its holder compares this epoch after the await.
  stopEpoch += 1;
  const changed = queued.size > 0 || statuses.size > 0 || flights.size > 0;
  for (const timer of bgTimers.values()) clearTimeout(timer);
  bgTimers.clear();
  flights.clear();
  stoppedFences.clear();
  observedByJob.clear();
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

/** Subscribes the sender of kept Stops (stopSender.ts), CanvasHost and the lines of a chat (chat/given/useGiven.tsx) to every change of what is
 *  kept, on its way or said here. */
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
