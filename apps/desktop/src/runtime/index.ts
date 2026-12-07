// Which runtime the app talks to. Everything that used to make its own bridge client asks here instead.
//
// The rule is deliberately small: a configured WebSocket URL (the page's `__MANUT_BRIDGE_URL__` stand-in, or the
// `VITE_MANUT_BRIDGE` build variable) selects the WebSocket adapter; otherwise this computer's choice in Settings ›
// Developer does (setting.ts): Connected selects the runtime over apps/api at its origin (`./http`), and
// Practice, the default, the in-process runtime. Nothing is configured in a normal build and Practice is the default,
// so the desktop app starts with no other process and no network. The packaged app's content security policy also
// allows no socket, so a WebSocket runtime there needs that policy widened on purpose (src-tauri/tauri.conf.json);
// the connected runtime needs no change to it, because its requests go through the desktop shell (http/shell.ts).
//
// The choice is read once, when the page starts: the store is built around one runtime and keeps it, so the rest of
// the app (which features `can` show) must read the same choice until the next start.
import { BridgeClient, bridgeUrlConfigured } from "../lib/bridge";
import type { BridgeError, BridgeEvent, EventName, EventOf, Op, OpParams, OpResult } from "../lib/protocol";
import { ALL_CAPABILITIES, MOCK_CAPABILITIES, type RuntimeAdapter, type RuntimeCapabilities, type RuntimeFeature, type RuntimeKind, type RuntimeStatus } from "./adapter";
import { HTTP_CAPABILITIES, HttpRuntime, sharedHttpHost } from "./http";
import { MADE_SHOP, readRuntimeSetting, type RuntimeSetting } from "./setting";

export type { RuntimeAdapter, RuntimeCapabilities, RuntimeFeature, RuntimeKind } from "./adapter";

const PRACTICE_DISCONNECTED: BridgeError = { code: "disconnected", message: "the runtime is not connected" };

let practiceMod: Promise<typeof import("./mock")> | null = null;

/** Loads the Practice runtime chunk on first connect; drops a rejected promise so a later retry can succeed. */
function loadPracticeRuntime(): Promise<typeof import("./mock")> {
  return (practiceMod ??= import("./mock").catch((e) => {
    practiceMod = null;
    throw e;
  }));
}

/** Lazy adapter around `MockRuntime` so Connected builds never parse Practice mode (`./mock/*`) during first load,
 *  while Practice mode still runs identically in production, dev and tests. */
export class PracticeRuntime implements RuntimeAdapter {
  readonly kind = "mock" as const;
  readonly capabilities = MOCK_CAPABILITIES;
  status: RuntimeStatus = "closed";
  private inner: RuntimeAdapter | null = null;
  private opening: Promise<void> | null = null;
  private listeners = new Map<string, Map<(ev: never) => void, (() => void) | null>>();
  private statusHandlers = new Set<(s: RuntimeStatus) => void>();
  /** Incremented on every `close()` so an in-flight chunk load or inner `connect()` knows this attempt was cancelled. */
  private gen = 0;

  connect(): Promise<void> {
    if (this.status === "open") return Promise.resolve();
    if (this.opening) return this.opening;
    const attempt = ++this.gen;
    this.setStatus("connecting");
    let run!: Promise<void>;
    run = (async () => {
      try {
        if (!this.inner) {
          const { MockRuntime } = await loadPracticeRuntime();
          if (this.gen !== attempt) throw PRACTICE_DISCONNECTED;
          const inner = new MockRuntime();
          this.inner = inner;
          inner.onStatus((s) => {
            if (this.inner === inner) this.setStatus(s);
          });
          for (const [event, map] of this.listeners) {
            for (const handler of map.keys()) {
              map.set(handler, inner.on(event as EventName, handler as (ev: EventOf<EventName>) => void));
            }
          }
        }
        await this.inner.connect();
        // `close()` already closed the old connection; never close `this.inner` here because a replacement `connect()`
        // may already own it.
        if (this.gen !== attempt) throw PRACTICE_DISCONNECTED;
        this.setStatus(this.inner.status);
      } catch (e) {
        if (this.gen === attempt && this.status === "connecting") this.setStatus("closed");
        throw e;
      } finally {
        if (this.opening === run) this.opening = null;
      }
    })();
    this.opening = run;
    return run;
  }

  close(): void {
    this.gen += 1;
    this.opening = null;
    this.inner?.close();
    this.setStatus("closed");
  }

  request<K extends Op>(op: K, params?: OpParams<K>): Promise<OpResult<K>> {
    if (this.status !== "open" || !this.inner) return Promise.reject<OpResult<K>>(PRACTICE_DISCONNECTED);
    return this.inner.request(op, params);
  }

  on<K extends EventName>(event: K, handler: (ev: EventOf<K>) => void): () => void {
    let map = this.listeners.get(event);
    if (!map) this.listeners.set(event, (map = new Map()));
    const fn = handler as (ev: never) => void;
    if (!map.has(fn)) {
      map.set(fn, this.inner ? this.inner.on(event, handler) : null);
    }
    return () => {
      const active = this.listeners.get(event);
      if (!active || !active.has(fn)) return;
      const off = active.get(fn);
      active.delete(fn);
      if (active.size === 0) this.listeners.delete(event);
      off?.();
    };
  }

  onAny(handler: (ev: BridgeEvent) => void): () => void {
    return this.on("*" as EventName, handler as (ev: EventOf<EventName>) => void);
  }

  onStatus(handler: (s: RuntimeStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  private setStatus(s: RuntimeStatus): void {
    if (this.status === s) return;
    this.status = s;
    for (const h of [...this.statusHandlers]) h(s);
  }
}

let started: RuntimeSetting | null = null;

/** The choice this page started with. A choice saved since applies at the next start. */
export function startedRuntime(): RuntimeSetting {
  return (started ??= readRuntimeSetting());
}

/** Tests: read the saved choice again, as a new start would. */
export function forgetStartedRuntime(): void {
  started = null;
}

export function runtimeKind(setting: RuntimeSetting = startedRuntime()): RuntimeKind {
  if (bridgeUrlConfigured()) return "websocket";
  return setting.mode === "connected" ? "http" : "mock";
}

/** The team the app shows, as a key for what this computer keeps by member: the runtime it started with (Practice, a
 *  runtime on this computer, or Connected at its origin) and the shop being viewed, where there is one. Practice, a runtime
 *  on this computer and every connected shop name their members alike (each has a Nam, a Pim and a Ton), so what is kept
 *  for a member by its id alone (its look, item 322) would follow the person from Practice into a real shop, and from one
 *  shop into another. No origin has a space in it, so the shop's part never runs into the runtime's. */
export function teamKey(shop: string | null, setting: RuntimeSetting = startedRuntime()): string {
  const runtime = runtimeKind(setting) === "websocket" ? "local" : setting.mode === "connected" ? setting.origin : "practice";
  return shop ? `${runtime} ${shop}` : runtime;
}

/** Whether what is kept for `team` (a `teamKey`) outlives this run. A shop made in Practice does not: Practice makes it
 *  afresh at every start and numbers it from 1 again (mock/shops.ts `MADE_SHOP`), so what is kept for one is kept for the
 *  run only, and never dresses the next shop made in its place. */
export const teamLasts = (team: string): boolean => !team.startsWith(`practice ${MADE_SHOP}`);

/** A new client of the runtime. Each caller gets its own, so a short-lived one can close without ending another's;
 *  in-process and connected clients each share one runtime state (the mock host, or the origin's HTTP host). */
export function createRuntime(setting: RuntimeSetting = startedRuntime()): RuntimeAdapter {
  const kind = runtimeKind(setting);
  if (kind === "websocket") return new BridgeClient();
  if (kind === "http" && setting.mode === "connected") return new HttpRuntime(sharedHttpHost(setting.origin));
  return new PracticeRuntime();
}

export function runtimeCapabilities(setting: RuntimeSetting = startedRuntime()): RuntimeCapabilities {
  const kind = runtimeKind(setting);
  return kind === "websocket" ? ALL_CAPABILITIES : kind === "http" ? HTTP_CAPABILITIES : MOCK_CAPABILITIES;
}

/** Whether the runtime answers a message before the message's own request ends. Connected's chat does: the API answers a
 *  message whole, and says no turn until it has, since a refused message is a message not sent and never a turn that
 *  failed. A chat there shows its member writing while a message is on its way (`answeringOnSend`, chat/parts/Typing.tsx).
 *  Every other runtime takes a message at once, and its turn says when the member works. */
export function answersOnSend(setting: RuntimeSetting = startedRuntime()): boolean {
  return runtimeKind(setting) === "http";
}

/** Whether the runtime has `feature`. Screens and menu rows that need a missing one are not shown. */
export function can(feature: RuntimeFeature): boolean {
  return runtimeCapabilities()[feature];
}
