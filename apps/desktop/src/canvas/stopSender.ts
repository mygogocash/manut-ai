// Sends the Stops that no open canvas sends itself (item 383c3a): one pressed on a line in a chat, one kept while the app could not reach its
// runtime, and one that a canvas handed on when it closed or moved to another job. CanvasHost sent the last two before, and it is there only
// while a canvas is open, so a Stop that was kept in a canvas the person then closed waited until they opened another. App draws `StopSender`
// for as long as the app is open, so "Stop is kept and will be sent the moment you're back" holds wherever the person went.
//
// There is one sequence for them all, the canvas's own (JobCanvas.tsx): sent once, tried once more by itself after STOP_RETRY_MS, and after
// that the error is said, wherever the person is by then, and nothing more is sent until they press again. Each send is claimed first
// (`claimStopFlight`, and `takeQueuedStopAttempt` for a kept one), so two places that hold the same Stop send it once.
import { useEffect } from "react";
import { reaches, reachesNow, useConnection } from "../app/connection";
import { t } from "../i18n";
import { isBridgeError } from "../lib/protocol";
import { canStopJobs } from "../lib/shops";
import { runtimeKind } from "../runtime";
import { getStore, useStore } from "../state/store";
import { threadKey } from "../threads/types";
import { sayToast, withdrawToast } from "../ui/toasts";
import {
  claimStopFlight,
  clearStopStatus,
  currentStopEpoch,
  getStopStatus,
  isStopEpoch,
  isStopInFlight,
  isStopQueued,
  noteStopObserved,
  queuedStopsForShop,
  queueStop,
  recordStoppedFence,
  scheduleBackgroundStopTimer,
  setStopSettled,
  setStopStatus,
  takeQueuedStopEntry,
  takeStopObserved,
  useStopQueueVersion,
  type StoppedJobFence,
} from "./stopQueue";

/** How long after a failed stop before the app tries once more by itself ("Trying again…", item 325b). */
export const STOP_RETRY_MS = 1_500;
/** Maximum automatic retries after a failed stop before offering Pause everyone. */
export const STOP_MAX_RETRIES = 1;

// Who hears that one of these Stops was answered, by the workspace it was sent for and the job: the canvas's tabs, whose labels are read
// apart, and the lines of the chat shown, which know the job as it was read before the Stop.
const settled = new Set<(shop: string | null, jobId: string) => void>();
/** Calls `fn` with the workspace and the job of each Stop sent from here once it is answered. Returns the way to leave. */
export function onStopSettled(fn: (shop: string | null, jobId: string) => void): () => void {
  settled.add(fn);
  return () => void settled.delete(fn);
}

// Keeps a Stop that cannot run now (out of reach, or its workspace is not the open one) for when that workspace is current and
// connected again, dropping the retry status so no stale banner waits for it.
// `attempt` is the next send's number, so a Stop that already failed once is not given a fresh retry on return.
function deferStop(forShop: string | null, jobId: string, attempt: number, observed?: StoppedJobFence): void {
  clearStopStatus(forShop, jobId);
  queueStop(forShop, jobId, attempt, observed);
}

// The runtime moves to the new workspace in `switchShop` while `shops.current` still names the old one until it is confirmed,
// so a Stop for `forShop` can run only when it is current and no switch is under way.
const canRunStopFor = (forShop: string | null): boolean => {
  const { current, switching } = getStore().getState().shops;
  return current === forShop && switching === null;
};

const mayStop = (): boolean => canStopJobs(getStore().getState().shops, runtimeKind() === "http");

/** Whether what is on the screen tells how a Stop of this job stands: a canvas, which tells of its own job's and of the others' in its banner,
 *  or the chat with the job's line. */
function toldHere(jobId: string): boolean {
  const { ui, selectedBot, chats } = getStore().getState();
  if (ui.canvas) return true;
  if (ui.view !== "chat" || !selectedBot) return false;
  const chat = chats[ui.thread ? threadKey(selectedBot, ui.thread) : selectedBot];
  return chat?.items.some((i) => i.kind === "given" && i.job.id === jobId) ?? false;
}

const refusedKey = (forShop: string | null, jobId: string): string => `stop-refused:${forShop ?? ""}:${jobId}`;

/** Says that a Stop was refused to a person who would not see it: the work they believe stopped goes on. The note leaves by itself; what it
 *  says stays with the job, in its canvas, which the note opens, and on its line. */
function sayRefused(forShop: string | null, jobId: string, message: string): void {
  const here = () => getStore().getState().shops.current === forShop;
  if (!here() || toldHere(jobId)) return;
  const watch = () => {
    if (here()) getStore().actions.openJob(jobId);
  };
  sayToast(t("canvas.stopFailed", { error: message }), { action: { label: t("home.watch"), run: watch } }, refusedKey(forShop, jobId));
}

/** The person pressed Stop for `jobId` outside its canvas. It goes now, or is kept while the app cannot reach its runtime. Nothing happens
 *  while the workspace is being switched, for a workspace that is not the one shown, for a person who may not stop its jobs, and while the
 *  same Stop is on its way, waiting for its second try or kept already: a second press is the same Stop. */
export function askStop(shop: string | null, jobId: string, observed?: StoppedJobFence): void {
  if (!canRunStopFor(shop) || !mayStop()) return;
  if (isStopInFlight(shop, jobId) || isStopQueued(shop, jobId) || getStopStatus(shop, jobId)?.kind === "retrying") return;
  if (observed) noteStopObserved(shop, jobId, observed);
  if (!reachesNow()) {
    deferStop(shop, jobId, 0, observed);
    return;
  }
  clearStopStatus(shop, jobId);
  withdrawToast(refusedKey(shop, jobId));
  void sendStop(shop, jobId, 0, currentStopEpoch(), observed);
}

/** One send of a Stop, with the one retry that may follow it. `epoch` is the session the Stop began in: once sign-out has reset the queue,
 *  nothing it still holds sets a status, arms a timer or sends a request. */
async function sendStop(
  forShop: string | null,
  jobId: string,
  attempt: number,
  epoch: number = currentStopEpoch(),
  observed?: StoppedJobFence,
): Promise<void> {
  if (!isStopEpoch(epoch)) return;
  if (!canRunStopFor(forShop)) {
    deferStop(forShop, jobId, attempt, observed);
    return;
  }
  // A Stop for this job already out (the canvas reopened on it and sent its own) owns the sequence, so this one sends nothing.
  const release = claimStopFlight(forShop, jobId);
  if (!release) return;
  if (observed) noteStopObserved(forShop, jobId, observed);
  try {
    const r = await getStore().actions.missionStop(jobId);
    if (!isStopEpoch(epoch)) return;
    // Record the monotonic stop fence directly on settlement so stale cached reads cannot resurrect a confirmed-stopped
    // job even when no chat or canvas is currently mounted for `forShop`.
    const fence = takeStopObserved(forShop, jobId) ?? observed;
    recordStoppedFence(forShop, jobId, fence ? fence.at : Math.floor(Date.now() / 1000), fence ? fence.rev : null);
    // The answer belongs to the workspace the Stop was sent for, so it settles there even if the person has moved on.
    setStopSettled(forShop, jobId, r.already);
    for (const fn of settled) fn(forShop, jobId);
  } catch (e) {
    if (!isStopEpoch(epoch)) return;
    if (attempt >= STOP_MAX_RETRIES) {
      takeStopObserved(forShop, jobId);
      // The last attempt failed: the error belongs to its own workspace whether or not the link has since dropped, and no
      // further Stop is queued, so reconnecting never sends a third one.
      const message = isBridgeError(e) && typeof e.message === "string" && e.message ? e.message : t("rt.change.noReply");
      setStopStatus(forShop, jobId, { kind: "error", message });
      sayRefused(forShop, jobId, message);
      return;
    }
    retryLater(forShop, jobId, attempt + 1, epoch, observed);
  } finally {
    release();
  }
}

/** Waits a moment before attempt `next`, which is kept instead when it cannot go then, or cannot go now. */
function retryLater(forShop: string | null, jobId: string, next: number, epoch: number, observed?: StoppedJobFence): void {
  if (!canRunStopFor(forShop) || !reachesNow()) {
    deferStop(forShop, jobId, next, observed);
    return;
  }
  setStopStatus(forShop, jobId, { kind: "retrying" });
  scheduleBackgroundStopTimer(forShop, jobId, STOP_RETRY_MS, () => {
    if (!isStopEpoch(epoch)) return;
    if (!canRunStopFor(forShop) || !reachesNow()) {
      deferStop(forShop, jobId, next, observed);
      return;
    }
    void sendStop(forShop, jobId, next, epoch, observed);
  });
}

/** Takes over the retry that a canvas had waiting when the person switched its tab or closed it. The retry was armed in `epoch`; a
 *  sign-out since then ended that session, so nothing of it is armed again or kept. */
export function handOnStopRetry(forShop: string | null, jobId: string, epoch: number, observed?: StoppedJobFence): void {
  if (isStopEpoch(epoch)) retryLater(forShop, jobId, STOP_MAX_RETRIES, epoch, observed);
}

/** Sends the workspace's kept Stops as soon as they can go: drawn once, by App, for as long as the app is open, and draws nothing. The canvas
 *  that is open on a job sends that job's Stop itself, with its own steps and focus. What a list last said of a job is not used to drop
 *  its Stop, because the job may have gone on meanwhile, and a Stop for one that has ended is answered `already`. */
export function StopSender(): null {
  const s = useStore();
  const conn = useConnection();
  const kept = useStopQueueVersion();
  const shop = s.shops.current;
  const inCanvas = s.ui.canvas?.job ?? null;
  const ready = reaches(conn) && s.shops.switching === null && canStopJobs(s.shops, runtimeKind() === "http");
  useEffect(() => {
    if (!ready) return;
    for (const jobId of queuedStopsForShop(shop)) {
      if (jobId === inCanvas) continue;
      const entry = takeQueuedStopEntry(shop, jobId);
      if (entry !== null) void sendStop(shop, jobId, entry.attempt, currentStopEpoch(), entry.observed);
    }
  }, [ready, shop, inCanvas, kept]);
  return null;
}
