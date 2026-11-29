// One shared, on-demand look for both sets of lane rows. Nothing is written to disk or sampled while hidden.
import { useEffect, useSyncExternalStore } from "react";
import { getRunningHost, MockRunningHost } from "./host";
import { inTauri } from "../lib/tauri";
import { applyPreviewPorts } from "../code/previewStore";
import { POLL_MS, type FeedOptions } from "./feed";
import { portHints } from "./portHints";
import type { PortRow } from "./portTypes";

export interface PortHost { read(): Promise<PortRow[] | null> }
const validPort = (p: unknown): p is number => typeof p === "number" && Number.isInteger(p) && p > 0 && p <= 65535;
export function readPortRows(raw: unknown): PortRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: PortRow) => {
    if (!r || !["pty", "chat", "preview"].includes(r.kind) || !Number.isSafeInteger(r.session) || r.session < 0 || typeof r.folder !== "string" || !Array.isArray(r.ports) || !r.ports.every(validPort)) return [];
    const ports = [...new Set(r.ports)].sort((a, b) => a - b);
    // The shell derives this address only for a preview, from its own tree's first listener.
    const url = r.kind === "preview" && ports.length && r.url === `http://localhost:${ports[0]}/` ? r.url : null;
    return [{ kind: r.kind, session: r.session, folder: r.folder, ports, config: typeof r.config === "string" ? r.config : null, url }];
  });
}
export class TauriPortHost implements PortHost {
  protected async core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke">> { return import("@tauri-apps/api/core"); }
  async read() {
    const { invoke } = await this.core();
    try { return readPortRows(await invoke("lane_ports")); }
    catch (e) { if (/unsupported|not found/i.test(String(e))) return null; throw e; }
  }
}
export interface MockPortControl { rows: PortRow[]; reads: number; set(rows: PortRow[]): void }
type Globals = { __manutMockPorts?: MockPortControl };
export class MockPortHost implements PortHost {
  readonly control: MockPortControl;
  onChange = () => {};
  constructor(g: Globals = globalThis as Globals) {
    this.control = { rows: [], reads: 0, set: rows => { this.control.rows = rows; this.onChange(); } };
    g.__manutMockPorts = this.control;
  }
  async read() {
    this.control.reads++;
    const host = getRunningHost();
    const previews: PortRow[] = host instanceof MockRunningHost ? host.control.rows.filter(r => r.kind === "preview").map(r => ({
      kind: r.kind, session: r.session, folder: r.folder, ports: r.ports, config: null, url: r.ports.length ? `http://localhost:${r.ports[0]}/` : null,
    })) : [];
    return readPortRows([...this.control.rows, ...previews.filter(p => !this.control.rows.some(r => r.kind === p.kind && r.session === p.session))]);
  }
}

export function createPortFeed(host: PortHost, o: FeedOptions = {}, receive: (rows: PortRow[]) => void = () => {}) {
  const visible = o.visible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
  const setTimer = o.setTimer ?? ((f: () => void, ms: number) => setTimeout(f, ms));
  const clearTimer = o.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let rows: PortRow[] = [];
  const subs = new Set<() => void>();
  let readers = 0, generation = 0;
  let timer: unknown = null;
  let inflight: Promise<void> | null = null;
  let pending = false, supported = true;
  let unhint: (() => void) | null = null;
  const set = (next: PortRow[]) => { rows = next; receive(rows); for (const fn of subs) fn(); };
  async function refresh(): Promise<void> {
    if (!readers || !visible() || !supported) return;
    if (inflight) { pending = true; return inflight; }
    const g = generation;
    inflight = (async () => {
      try {
        const next = await host.read();
        if (g !== generation || !readers || !visible()) return;
        supported = next !== null;
        set(next ?? []);
      } catch {
        // A failed read removes stale ownership claims until a later read succeeds.
        if (g === generation && readers) set([]);
      }
    })();
    await inflight;
    inflight = null;
    if (pending) { pending = false; void refresh(); }
  }
  async function poll(g: number): Promise<void> {
    timer = null;
    await refresh();
    if (g === generation && readers && supported) timer = setTimer(() => void poll(g), o.every ?? POLL_MS);
  }
  return {
    getState: () => rows,
    subscribe(fn: () => void) { subs.add(fn); return () => void subs.delete(fn); },
    refresh,
    start() {
      if (++readers === 1 && supported) {
        unhint = portHints.subscribe(() => void refresh());
        void poll(++generation);
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        if (--readers === 0) {
          generation++;
          unhint?.();
          unhint = null;
          if (timer !== null) clearTimer(timer);
          timer = null;
          pending = false;
          set([]);
        }
      };
    },
  };
}
let singleton: ReturnType<typeof createPortFeed> | null = null;
export function getPortFeed() {
  if (!singleton) {
    const host = inTauri() ? new TauriPortHost() : new MockPortHost();
    const feed = singleton = createPortFeed(host, {}, applyPreviewPorts);
    if (host instanceof MockPortHost) host.onChange = () => void feed.refresh();
  }
  return singleton;
}
export function useLanePorts(on: boolean): readonly PortRow[] {
  const feed = getPortFeed();
  useEffect(() => on ? feed.start() : undefined, [feed, on]);
  return useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
}
