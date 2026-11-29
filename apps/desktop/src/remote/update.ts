// A remote update names no source. The machine alone checks its compiled feed and pinned signature key, then reserves
// an idle app before downloading or installing. A day is an expiry of consent, never permission to interrupt work.
import type { UpdateHost, PendingUpdate } from "../sidebar/updater";
import { CHECK_TIMEOUT_MS, UPDATER_ENABLED } from "../sidebar/updater";
import { inTauri } from "../lib/tauri";
import { isAppStore } from "../appStore";
import type { Timers } from "./link";

export const UPDATE_WAIT_MS = 24 * 60 * 60_000;
export const UPDATE_POLL_MS = 1_000;
export interface UpdateActivity { turns: { id: string; title: string }[]; asks: number }
export interface UpdateState { newest: string | null; state: "idle" | "waiting" | "installing" | "failed"; reason: string | null }
export interface MachineUpdaterDeps {
  host: UpdateHost | null;
  read(): UpdateActivity;
  stop(id: string): Promise<string | null>;
  /** Reserves admission synchronously, and returns its release. */
  acquireIdle(): (() => void) | null;
  /** Saves a restart with automatic continuation disabled. A failed save must throw. */
  holdResume(): () => void;
  now(): number;
  timers: Timers;
  changed(): void;
}

/** Unlike the local update button, this path always reads the shell's compiled default endpoint. */
export function machineUpdateHost(): UpdateHost | null {
  if (!UPDATER_ENABLED || !inTauri() || isAppStore()) return null;
  return {
    async check() {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check({ timeout: CHECK_TIMEOUT_MS });
      return update ? { version: update.version, install: async () => { await update.downloadAndInstall(); } } : null;
    },
    async relaunch() { await (await import("@tauri-apps/plugin-process")).relaunch(); },
  };
}

export class MachineUpdater {
  #state: UpdateState = { newest: null, state: "idle", reason: null };
  #pending: { update: PendingUpdate; expiresAt: number; may: () => string | null } | null = null;
  #timer: unknown = null;
  #busy = false;
  #checking: Promise<PendingUpdate | null> | null = null;
  #lastCheck: number | null = null;
  #generation = 0;
  #release: (() => void) | null = null;
  constructor(readonly deps: MachineUpdaterDeps) {}
  snapshot(): UpdateState { return { ...this.#state }; }
  #show(change: Partial<UpdateState>): void { this.#state = { ...this.#state, ...change }; this.deps.changed(); }
  async #check(): Promise<PendingUpdate | null> {
    if (!this.deps.host) return null;
    if (this.#checking) return this.#checking;
    this.#lastCheck = this.deps.now();
    const checking = this.deps.host.check().then((update) => { this.#show({ newest: update?.version ?? null }); return update; });
    this.#checking = checking;
    try { return await checking; } finally { if (this.#checking === checking) this.#checking = null; }
  }
  async refresh(): Promise<void> {
    if (this.#busy || this.#pending || this.#lastCheck !== null && this.deps.now() - this.#lastCheck < 6 * 60 * 60_000) return;
    try { await this.#check(); } catch { this.#show({ reason: "check_failed" }); }
  }
  async request(now: boolean, turns: readonly string[], may: () => string | null, expectedVersion: string): Promise<string | null> {
    if (!this.deps.host) return "not_offered";
    if (this.#busy || this.#pending) return "busy";
    const forbidden = may();
    if (forbidden) return forbidden;
    this.#busy = true;
    const generation = this.#generation;
    try {
      const update = await this.#check();
      if (generation !== this.#generation) return "not_taken";
      const denied = may();
      if (denied) return denied;
      if (!update) return "no_update";
      if (update.version !== expectedVersion) return "changed";
      if (now) {
        // Turn tokens include the turn revision, so a later turn in the same lane is never stopped by an old screen.
        const current = this.deps.read().turns.map((t) => t.id);
        if (new Set(turns).size !== turns.length || current.length !== turns.length || current.some((id) => !turns.includes(id))) return "changed";
        for (const id of turns) {
          const forbidden = may();
          if (forbidden) return forbidden;
          if (!this.deps.read().turns.some((t) => t.id === id)) continue;
          const why = await this.deps.stop(id);
          if (why) return why;
          if (generation !== this.#generation) return "not_taken";
        }
      } else if (turns.length) return "malformed";
      this.#pending = { update, expiresAt: this.deps.now() + UPDATE_WAIT_MS, may };
      this.#show({ state: "waiting", reason: null });
      // Let the encrypted request receipt leave before an idle machine begins restarting.
      this.#plan(0);
      return null;
    } catch {
      this.#show({ state: "failed", reason: "check_failed" });
      return "check_failed";
    } finally { this.#busy = false; }
  }
  #plan(ms: number): void {
    if (this.#timer !== null) this.deps.timers.clear(this.#timer);
    this.#timer = this.deps.timers.set(() => { this.#timer = null; void this.tick(); }, ms);
  }
  #fail(reason: string): void { this.#pending = null; this.#show({ state: "failed", reason }); }
  async tick(): Promise<void> {
    const pending = this.#pending;
    if (!pending || this.#busy) return;
    if (this.deps.now() >= pending.expiresAt) return this.#fail("expired");
    const denied = pending.may();
    if (denied) return this.#fail(denied);
    const activity = this.deps.read();
    if (activity.turns.length > 0 || activity.asks > 0) return this.#plan(Math.min(UPDATE_POLL_MS, pending.expiresAt - this.deps.now()));
    const release = this.deps.acquireIdle();
    if (!release) return this.#plan(UPDATE_POLL_MS);
    this.#release = release;
    let resume: (() => void) | null = null;
    this.#busy = true;
    try {
      const still = this.deps.read();
      if (still.turns.length > 0 || still.asks > 0) { this.#plan(UPDATE_POLL_MS); return; }
      const forbidden = pending.may();
      if (forbidden) return this.#fail(forbidden);
      resume = this.deps.holdResume();
      this.#show({ state: "installing", reason: null });
      await pending.update.install(() => {});
      // Installation has committed. Even a later switch-off keeps the no-continuation marker for the next boot.
      resume = null;
      this.#pending = null;
      await this.deps.host!.relaunch();
      // If a stand-in returns, the reservation stays until this process actually exits.
      resume = null;
    } catch {
      this.#fail("install_failed");
    } finally {
      this.#busy = false;
      if (this.#state.state !== "installing") {
        try { resume?.(); } catch { /* A marker that cannot be removed keeps the next boot conservative. */ }
        this.#release?.(); this.#release = null;
      }
    }
  }
  dispose(): void {
    ++this.#generation;
    this.#pending = null;
    if (this.#timer !== null) this.deps.timers.clear(this.#timer);
    this.#timer = null;
    // An install already in the shell cannot be cancelled. Keep admission held until its promise settles.
    if (!this.#busy) { this.#release?.(); this.#release = null; }
    if (this.#state.state !== "installing") this.#show({ state: "idle", reason: null });
  }
}
