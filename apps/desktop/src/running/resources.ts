// On-demand machine readings for What keeps running. The shell chooses every pid; this page sends only whether a new
// pair of CPU readings should start, never a pid or a folder to inspect.
import { inTauri } from "../lib/tauri";
import { t } from "../i18n";
import type { FeedOptions } from "./feed";
import type { RunningRow } from "./model";

export interface Usage { memoryBytes: number; cpuPercent: number | null }
export type ResourceRow = Pick<RunningRow, "kind" | "session" | "folder" | "pid" | "started"> & { usage: Usage | null };
export interface ResourceSnapshot { app: Usage | null; sessions: ResourceRow[]; commands: ResourceRow[] }
export interface ResourceHost { read(reset: boolean): Promise<ResourceSnapshot | null> }
export const RESOURCE_POLL_MS = 2_000;

const nonnegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
function usage(v: unknown): Usage | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Usage;
  return nonnegative(r.memoryBytes) && (r.cpuPercent === null || nonnegative(r.cpuPercent)) ? { memoryBytes: r.memoryBytes, cpuPercent: r.cpuPercent } : null;
}
function rows(v: unknown): ResourceRow[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((r: ResourceRow) => {
    if (!r || !["pty", "chat", "preview"].includes(r.kind) || !Number.isSafeInteger(r.session) || r.session < 0 ||
      !Number.isSafeInteger(r.pid) || r.pid <= 1 || typeof r.folder !== "string" || !(r.started === null || nonnegative(r.started))) return [];
    return [{ kind: r.kind, session: r.session, folder: r.folder, pid: r.pid, started: r.started, usage: usage(r.usage) }];
  });
}
export function readResources(v: unknown): ResourceSnapshot {
  const r = (v && typeof v === "object" ? v : {}) as Partial<ResourceSnapshot>;
  return { app: usage(r.app), sessions: rows(r.sessions), commands: rows(r.commands) };
}

export class TauriResourceHost implements ResourceHost {
  protected async core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke">> { return import("@tauri-apps/api/core"); }
  async read(reset: boolean) {
    const { invoke } = await this.core();
    try { return readResources(await invoke("running_resources", { reset })); }
    catch (e) {
      if (/unsupported|not found/i.test(String(e))) return null;
      throw e;
    }
  }
}

/** The browser stand-in has its own readings, so a spec never asks the real computer for any process. */
export class MockResourceHost implements ResourceHost {
  snapshot: ResourceSnapshot = { app: null, sessions: [], commands: [] };
  calls: boolean[] = [];
  onChange = () => {};
  set(snapshot: ResourceSnapshot) { this.snapshot = readResources(snapshot); this.onChange(); }
  async read(reset: boolean) { this.calls.push(reset); return readResources(this.snapshot); }
}

/** Missing or first readings are said explicitly; a missing measurement is never written as zero. */
export function usageText(v: Usage | null): string {
  const memory = v === null ? t("run.unavailable") : v.memoryBytes >= 1e9 ? `${(v.memoryBytes / 1e9).toFixed(2)} GB` : `${(v.memoryBytes / 1e6).toFixed(1)} MB`;
  const cpu = v === null ? t("run.unavailable") : v.cpuPercent === null ? t("run.measuring") : `${v.cpuPercent.toFixed(1)}%`;
  return t("run.usage", { cpu, memory });
}

export function createResourceFeed(host: ResourceHost, o: FeedOptions = {}) {
  const visible = o.visible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let snapshot: ResourceSnapshot | null = null;
  const subs = new Set<() => void>();
  let readers = 0;
  let generation = 0;
  let timer: unknown = null;
  let inflight: Promise<void> | null = null;
  let fresh = true;
  let supported = true;
  const set = (next: ResourceSnapshot | null) => { snapshot = next; for (const fn of subs) fn(); };
  function refresh(): Promise<void> {
    if (!readers || !visible() || !supported) { fresh = true; return Promise.resolve(); }
    if (inflight) return inflight;
    const g = generation;
    const reset = fresh;
    inflight = (async () => {
      try {
        const value = await host.read(reset);
        if (g !== generation || !readers || !visible()) return;
        fresh = false;
        supported = value !== null;
        set(value);
      } catch {
        // Stale figures would look current, so a failed read says Unavailable until the next succeeds.
        if (g === generation && readers) { fresh = true; set(null); }
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }
  async function poll(g: number): Promise<void> {
    timer = null;
    await refresh();
    if (g === generation && readers && supported) timer = setTimer(() => void poll(g), RESOURCE_POLL_MS);
  }
  return {
    getState: () => snapshot,
    subscribe(fn: () => void) { subs.add(fn); return () => void subs.delete(fn); },
    start() {
      if (++readers === 1) { fresh = true; set(null); void poll(++generation); }
      let done = false;
      return () => {
        if (done) return;
        done = true;
        if (--readers === 0) {
          generation++;
          fresh = true;
          if (timer !== null) clearTimer(timer);
          timer = null;
        }
      };
    },
    refresh,
  };
}

let singleton: ReturnType<typeof createResourceFeed> | null = null;
export function getResourceFeed() {
  if (!singleton) {
    const host = inTauri() ? new TauriResourceHost() : new MockResourceHost();
    const feed = singleton = createResourceFeed(host);
    if (host instanceof MockResourceHost) {
      (globalThis as typeof globalThis & { __manutMockResources?: MockResourceHost }).__manutMockResources = host;
      host.onChange = () => void feed.refresh();
    }
  }
  return singleton;
}
