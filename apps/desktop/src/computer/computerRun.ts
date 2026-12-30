// Running state, Stop button and chat-scoped redirect hook for computer use (item 407, docs/computer-use.md).
//
// The shell pushes job snapshots on a private main-window channel (`computer_job_listen`) with a hub-wide monotonic
// `seq` so the running bar shows what computer use is doing, offers Stop, and never drops a new room's updates after
// an earlier room stopped. Sending a new message in a chat while its turn runs calls `computer_redirect` with that
// chat's scope (`"agent:<session>"` or `"buddy:<chat_id>"`), so one chat never redirects another chat's job.
//
// In a plain browser (dev, e2e) with `window.__manutComputerRunMock` set, `window.__manutComputerJob(payload)` drives
// the bar and `window.__manutComputerRun` records stop and redirect calls.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { isMacPlatform } from "../lib/platform";
import { inTauri } from "../lib/tauri";
import type { Action } from "../state/reducer";
import type { AppState } from "../state/types";

export type ComputerJobState = "running" | "paused" | "stopped" | "redirected";

export interface ComputerJob {
  state: ComputerJobState;
  doing: string;
  app?: string;
  run: number;
  seq: number;
}

export interface ComputerRunHost {
  listen(onState: (raw: unknown) => void): Promise<() => void>;
  stop(): Promise<void>;
  redirect(scope: string): Promise<void>;
}

interface ComputerRunMock {
  stops: number;
  redirects: number;
  lastScope?: string;
  failStop?: boolean;
}

type MockGlobals = {
  __manutComputerRunMock?: boolean;
  __manutComputerRun?: ComputerRunMock;
  __manutComputerJob?: (payload: unknown) => void;
};

const STATES: readonly ComputerJobState[] = ["running", "paused", "stopped", "redirected"];
const DOING_MAX = 240;
const APP_MAX = 120;
const clean = (v: string) => v.replace(/\p{Cf}/gu, "");
const mockOn = () => typeof window !== "undefined" && !!(window as unknown as MockGlobals).__manutComputerRunMock;

/** Validates a shell/mock job payload; returns null on malformed shapes. */
export function readComputerJob(raw: unknown): ComputerJob | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.state !== "string" || !STATES.includes(r.state as ComputerJobState)) return null;
  if (typeof r.run !== "number" || !Number.isInteger(r.run) || r.run < 0) return null;
  const seq = r.seq === undefined ? r.run : r.seq;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) return null;
  const doing = typeof r.doing === "string" ? clean(r.doing).slice(0, DOING_MAX) : "";
  const app = typeof r.app === "string" && clean(r.app).trim() ? clean(r.app).trim().slice(0, APP_MAX) : undefined;
  return { state: r.state as ComputerJobState, doing, ...(app ? { app } : {}), run: r.run, seq };
}

function tauriHost(): ComputerRunHost {
  return {
    async listen(onState) {
      const { invoke, Channel } = await import("@tauri-apps/api/core");
      let active = true;
      const ch = new Channel<unknown>();
      ch.onmessage = (payload) => {
        if (active) onState(payload);
      };
      await invoke("computer_job_listen", { onState: ch });
      return () => {
        active = false;
      };
    },
    async stop() {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("computer_stop");
    },
    async redirect(scope: string) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("computer_redirect", { scope });
    },
  };
}

function mockHost(): ComputerRunHost {
  const g = window as unknown as MockGlobals;
  const m: ComputerRunMock = (g.__manutComputerRun ??= { stops: 0, redirects: 0 });
  return {
    async listen(onState) {
      g.__manutComputerJob = (payload: unknown) => onState(payload);
      return () => {
        if (g.__manutComputerJob) delete g.__manutComputerJob;
      };
    },
    async stop() {
      m.stops += 1;
      if (m.failStop) throw new Error("stop failed");
      onJobPayload({ state: "stopped", doing: "", run: lastSeq + 1, seq: lastSeq + 1 });
    },
    async redirect(scope: string) {
      m.redirects += 1;
      m.lastScope = scope;
    },
  };
}

let customHost: ComputerRunHost | null = null;
let currentJob: ComputerJob | null = null;
let lastSeq = 0;
let stopError = false;
let stopping = false;
let listenGen = 0;
const buddyChatIds = new Map<string, number>();
const listeners = changes();

function resolvedHost(): ComputerRunHost | null {
  if (customHost) return customHost;
  if (mockOn() && !inTauri()) return mockHost();
  if (inTauri() && isMacPlatform()) return tauriHost();
  return null;
}

/** Normalizes Buddy conversation keys so MockHost's `"<bot>\u0000<thread>"` and the store's `"fold:<bot>:<thread>"`
 *  resolve to the same canonical key without colliding across distinct threads or main chats. */
function normalizeBuddyChatKey(key: string): string {
  if (key.startsWith("fold:")) {
    const rest = key.slice(5);
    const at = rest.indexOf(":");
    if (at > 0 && at + 1 < rest.length) return `${rest.slice(0, at)}\u0000${rest.slice(at + 1)}`;
  }
  return key;
}

/** Records the shell chat id backing Buddy conversation `key` so mid-turn messages redirect only that chat's room. */
export function registerBuddyComputerChat(key: string, chatId: number | null): void {
  const normalized = normalizeBuddyChatKey(key);
  if (chatId === null) buddyChatIds.delete(normalized);
  else buddyChatIds.set(normalized, chatId);
}

/** Test hook to replace the shell transport and reset state cleanly between tests. */
export function setComputerRunHost(host: ComputerRunHost | null): void {
  customHost = host;
  currentJob = null;
  lastSeq = 0;
  stopError = false;
  stopping = false;
  listenGen += 1;
  buddyChatIds.clear();
  listeners.emitSnapshot();
}

export interface ComputerRunView {
  job: ComputerJob | null;
  stopping: boolean;
  stopError: boolean;
}

let cachedView: ComputerRunView = { job: null, stopping: false, stopError: false };
function emit(): void {
  cachedView = { job: currentJob, stopping, stopError };
  listeners.emitSnapshot();
}

/** Applies one payload from the shell, dropping stale updates with a lower hub-wide `seq` (rule 1). */
export function onJobPayload(raw: unknown): void {
  if (raw === null || raw === undefined) {
    currentJob = null;
    stopping = false;
    stopError = false;
    emit();
    return;
  }
  const job = readComputerJob(raw);
  if (!job) return;
  if (job.seq < lastSeq) return;
  lastSeq = job.seq;
  currentJob = job;
  if (job.state !== "running") {
    stopping = false;
    stopError = false;
  }
  emit();
}

/** Starts listening to computer use job updates; returns a cleanup that invalidates late messages. */
export function startComputerJobListen(): () => void {
  const host = resolvedHost();
  if (!host) return () => {};
  const gen = ++listenGen;
  let stopFn: (() => void) | null = null;
  let cancelled = false;
  void host
    .listen((raw) => {
      if (cancelled || gen !== listenGen) return;
      onJobPayload(raw);
    })
    .then(
      (dispose) => {
        if (cancelled || gen !== listenGen) {
          dispose();
          return;
        }
        stopFn = dispose;
      },
      () => undefined,
    );
  return () => {
    cancelled = true;
    stopFn?.();
  };
}

export function useComputerRun(): ComputerRunView {
  return useSyncExternalStore(
    (l) => listeners.subscribe(l),
    () => cachedView,
    () => cachedView,
  );
}

/** Triggers Stop from the running bar, restoring an explicit retryable error if the shell call fails (rule 2). */
export async function stopComputerJob(): Promise<boolean> {
  const host = resolvedHost();
  if (!host || stopping) return false;
  stopping = true;
  stopError = false;
  emit();
  try {
    await host.stop();
    stopping = false;
    emit();
    return true;
  } catch {
    stopping = false;
    stopError = true;
    emit();
    return false;
  }
}

/** Dismisses a paused or stopped banner without affecting a running job. */
export function dismissComputerJob(): void {
  if (!currentJob || currentJob.state === "running") return;
  currentJob = null;
  stopError = false;
  emit();
}

/** Triggers Redirect for a specific chat scope when a new message arrives while its turn is running. */
export async function redirectComputerJob(scope: string): Promise<void> {
  const host = resolvedHost();
  if (!host || !scope) return;
  try {
    await host.redirect(scope);
  } catch {
    /* best effort when no room is active */
  }
}

function resolveRedirectScope(bot: string): string | null {
  if (bot.startsWith("agent:")) return bot;
  const buddyId = buddyChatIds.get(normalizeBuddyChatKey(bot));
  if (buddyId !== undefined) return `buddy:${buddyId}`;
  if (mockOn() && !inTauri() && currentJob?.state === "running") return bot;
  return null;
}

/** Small store hook (`store.ts` `onAction`): when the person sends a new message in a chat whose own turn is running,
 *  notify the shell to redirect that chat's computer use room alone. Unrelated chats, idle chats, replays and
 *  app-posted rows never trigger it. */
export function onChatMessageForComputer(action: Action, prev: AppState): void {
  if (action.type !== "local.user" || action.replay || action.posted) return;
  const host = resolvedHost();
  if (!host) return;
  const chatBusy = !!prev.chats[action.bot]?.turn || action.held === true;
  if (!chatBusy && !(mockOn() && !inTauri() && currentJob?.state === "running")) return;
  const scope = resolveRedirectScope(action.bot);
  if (!scope) return;
  void redirectComputerJob(scope);
}
