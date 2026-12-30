// Host bridge for local-only seller payout persistence (`seller_payout_store.rs`) and CSV export
// (`csv_save.rs`). Mirrors `disputes/host.ts` access rules so helper sessions, unsynced workspaces,
// and secondary windows are refused fail-closed and nothing ever touches page storage or the network.

import { inTauri } from "../lib/tauri";
import type { ShopRow } from "../lib/protocol";
import { isWorkspaceOwner } from "../lib/shops";
import { onForgetShop } from "../runtime/http";
import type { ParsedOrderLine, SellerCallerRole } from "../sellerFiles/host";
import type { Marketplace, PaidOrder, ProductCost } from "../../../../packages/seller-payout/src/index";

/** One shared constant matching `seller_payout_store::RETENTION_MONTHS`. */
export const SELLER_PAYOUT_RETENTION_MONTHS = 13;
export const SELLER_PAYOUT_STORE_VERSION = 1;

export interface StoredIncomeFile {
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  readonly statementAt?: number;
  readonly mapId: string;
  readonly marketplace: Marketplace;
  readonly checked: boolean;
  readonly source: string;
  readonly presentColumns?: readonly string[];
  readonly unmappedHeaders: readonly string[];
  readonly hasExplicitPayoutTotal: boolean;
  readonly orders: readonly PaidOrder[];
}

export interface StoredOrderFile {
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  readonly exportedAt?: number;
  readonly mapId: string;
  readonly marketplace: Marketplace;
  readonly checked: boolean;
  readonly source: string;
  readonly presentColumns?: readonly string[];
  readonly unmappedHeaders: readonly string[];
  readonly lines: readonly ParsedOrderLine[];
}

export interface SellerPayoutStoreState {
  readonly version: number;
  readonly retentionMonths: number;
  readonly updatedAtMs: number;
  readonly incomeFiles: readonly StoredIncomeFile[];
  readonly orderFiles: readonly StoredOrderFile[];
  readonly costs: Readonly<Record<string, ProductCost>>;
  readonly parcelSentDays?: number;
  readonly parcelUnpaidDays?: number;
}

export type LoadPayoutOutcome =
  | { readonly status: "empty"; readonly retentionMonths: number }
  | { readonly status: "loaded"; readonly state: SellerPayoutStoreState }
  | { readonly status: "damaged"; readonly code: string };

export interface SavePayoutPayload {
  readonly workspace: string;
  readonly role: SellerCallerRole;
  readonly incomeFiles: readonly StoredIncomeFile[];
  readonly orderFiles: readonly StoredOrderFile[];
  readonly costs: Readonly<Record<string, ProductCost>>;
  readonly parcelSentDays?: number;
  readonly parcelUnpaidDays?: number;
}

export interface SellerPayoutHost {
  readonly kind: "tauri" | "mock";
  syncRoles(
    entries: readonly { workspace: string; role: SellerCallerRole }[],
    clear: boolean,
    seq: number,
  ): Promise<void>;
  load(workspace: string, role: SellerCallerRole): Promise<LoadPayoutOutcome>;
  save(payload: SavePayoutPayload): Promise<SellerPayoutStoreState>;
  deleteAll(workspace: string, role: SellerCallerRole): Promise<void>;
  exportCsv(suggestedName: string, csvText: string): Promise<"saved" | "cancelled">;
}

const SAFE_WORKSPACE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function checkWorkspace(ws: string): void {
  if (!SAFE_WORKSPACE.test(ws) || ws.includes("..")) {
    throw new Error("bad_workspace");
  }
}

/** Resolve the active workspace, ownership, and whether workspace ownership is still loading. */
export function resolveSellerScope(
  shops: { list?: readonly ShopRow[]; current?: string | null; loaded?: boolean } | undefined,
  connected: boolean,
): { workspace: string; role: SellerCallerRole; owner: boolean; pending: boolean } {
  const safeShops = {
    list: Array.isArray(shops?.list) ? shops.list : [],
    current: shops?.current ?? null,
    loaded: shops?.loaded,
  };
  const pending = connected && safeShops.loaded === false;
  // When connected, fail closed unless the active workspace is explicitly listed with role "owner".
  const currentRow =
    safeShops.current !== null ? safeShops.list.find((s) => s.id === safeShops.current) : undefined;
  const owner =
    !pending && (connected ? currentRow?.role === "owner" : isWorkspaceOwner(safeShops, false));
  const workspace = safeShops.current ?? "local";
  return { workspace, role: owner ? "owner" : "helper", owner, pending };
}

/** Build workspace role entries to synchronize with the shell's fail-closed role gate. */
export function buildSellerRoleEntries(
  shops: { list?: readonly ShopRow[]; current?: string | null; loaded?: boolean } | undefined,
  connected: boolean,
): { workspace: string; role: SellerCallerRole }[] | null {
  if (connected && shops?.loaded === false) return null;
  const list = Array.isArray(shops?.list) ? shops.list : [];
  const entries: { workspace: string; role: SellerCallerRole }[] = list.map((s) => ({
    workspace: s.id,
    role: s.role === "owner" ? "owner" : "helper",
  }));
  const current = shops?.current ?? null;
  if (!connected && (entries.length === 0 || current === null)) {
    if (!entries.some((e) => e.workspace === "local")) {
      entries.push({ workspace: "local", role: "owner" });
    }
  }
  return entries;
}

// Seed from epoch milliseconds * 1000 so a webview reload strictly exceeds prior shell `last_seq` values.
let roleSyncSeq = Date.now() * 1000;

export function nextSellerRoleSyncSeq(): number {
  const floor = Date.now() * 1000;
  roleSyncSeq = Math.max(roleSyncSeq + 1, floor);
  return roleSyncSeq;
}

/** Synchronize known workspace roles with the shell gate using a monotonic sequence number. */
export async function syncSellerRoles(
  host: SellerPayoutHost,
  shops: { list: readonly ShopRow[]; current: string | null; loaded?: boolean },
  connected: boolean,
): Promise<void> {
  const entries = buildSellerRoleEntries(shops, connected);
  if (entries === null) return;
  await host.syncRoles(entries, true, nextSellerRoleSyncSeq());
}

/** Listeners notified on deliberate sign-out so any mounted payout screen drops in-memory state immediately. */
const signOutListeners = new Set<() => void>();

export function onSellerPayoutSignOut(listener: () => void): () => void {
  signOutListeners.add(listener);
  return () => {
    signOutListeners.delete(listener);
  };
}

/** Listeners notified when payout/order files change in memory so Money Received and Parcels stay in sync. */
const dataListeners = new Set<(source: "payout" | "parcels") => void>();

export function onSellerPayoutDataChanged(listener: (source: "payout" | "parcels") => void): () => void {
  dataListeners.add(listener);
  return () => {
    dataListeners.delete(listener);
  };
}

export function emitSellerPayoutDataChanged(source: "payout" | "parcels"): void {
  for (const fn of [...dataListeners]) {
    try {
      fn(source);
    } catch {
      // Keep notifying remaining listeners.
    }
  }
}

/** Called from `clearHalfDone` on deliberate sign-out: drops mounted state and revokes the shell role gate. */
export function clearSellerPayoutSession(): void {
  for (const fn of [...signOutListeners]) {
    try {
      fn();
    } catch {
      // Keep running remaining cleanup listeners.
    }
  }
  const host = getSellerPayoutHost();
  void host.syncRoles([], true, nextSellerRoleSyncSeq()).catch(() => undefined);
}

// Keep payout access shut on non-deliberate session expiry / account switch too (`forgetShop`), not only deliberate sign-out.
onForgetShop(clearSellerPayoutSession);

function createTauriSellerPayoutHost(): SellerPayoutHost {
  return {
    kind: "tauri",
    async syncRoles(entries, clear, seq) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("seller_sync_roles", { req: { entries, clear, seq } });
    },
    async load(workspace, role) {
      checkWorkspace(workspace);
      if (role !== "owner") throw new Error("owner_only");
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<LoadPayoutOutcome>("seller_payout_load", { req: { workspace, role } });
    },
    async save(payload) {
      checkWorkspace(payload.workspace);
      if (payload.role !== "owner") throw new Error("owner_only");
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<SellerPayoutStoreState>("seller_payout_save", {
        req: {
          workspace: payload.workspace,
          role: payload.role,
          incomeFiles: payload.incomeFiles,
          orderFiles: payload.orderFiles,
          costs: payload.costs,
          ...(payload.parcelSentDays !== undefined ? { parcelSentDays: payload.parcelSentDays } : {}),
          ...(payload.parcelUnpaidDays !== undefined ? { parcelUnpaidDays: payload.parcelUnpaidDays } : {}),
        },
      });
    },
    async deleteAll(workspace, role) {
      checkWorkspace(workspace);
      if (role !== "owner") throw new Error("owner_only");
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("seller_payout_delete", { req: { workspace, role } });
    },
    async exportCsv(suggestedName, csvText) {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<string>("save_csv_file", { name: suggestedName, text: csvText });
      return res === "saved" ? "saved" : "cancelled";
    },
  };
}

/** Browser-only Playwright/dev stand-in hook (never consulted inside Tauri, never uses page storage). */
export interface BrowserMockSellerPayout {
  byWorkspace?: Record<string, SellerPayoutStoreState>;
  damaged?: Record<string, string>;
  exportResult?: "saved" | "cancelled";
  exportedCsvs?: Array<{ name: string; text: string }>;
}

function browserMockSellerPayout(): BrowserMockSellerPayout | null {
  if (inTauri()) return null;
  const w = globalThis as unknown as { __manutMockSellerPayout?: BrowserMockSellerPayout };
  return w.__manutMockSellerPayout ?? null;
}

/** Pure in-memory stand-in used in plain browsers, Vitest, and Playwright (never writes page storage). */
export class MockSellerPayoutHost implements SellerPayoutHost {
  readonly kind = "mock" as const;
  private lastSeq = 0;
  private roles = new Map<string, SellerCallerRole>();
  private states = new Map<string, SellerPayoutStoreState>();
  private damaged = new Map<string, string>();
  readonly exportedCsvs: Array<{ name: string; text: string }> = [];
  exportResult: "saved" | "cancelled" = "saved";
  failExport = false;

  reset(): void {
    this.lastSeq = 0;
    this.roles.clear();
    this.states.clear();
    this.damaged.clear();
    this.exportedCsvs.length = 0;
    this.exportResult = "saved";
    this.failExport = false;
  }

  setDamaged(workspace: string, code: string): void {
    this.damaged.set(workspace, code);
  }

  seedState(workspace: string, state: SellerPayoutStoreState): void {
    this.states.set(workspace, state);
    this.damaged.delete(workspace);
  }

  peekState(workspace: string): SellerPayoutStoreState | undefined {
    return this.states.get(workspace);
  }

  private assertOwner(workspace: string, role: SellerCallerRole): void {
    checkWorkspace(workspace);
    if (role !== "owner") throw new Error("owner_only");
    if (this.roles.get(workspace) !== "owner") throw new Error("owner_only");
  }

  async syncRoles(
    entries: readonly { workspace: string; role: SellerCallerRole }[],
    clear: boolean,
    seq: number,
  ): Promise<void> {
    if (seq < this.lastSeq) return;
    this.lastSeq = seq;
    if (clear) this.roles.clear();
    for (const e of entries) {
      checkWorkspace(e.workspace);
      this.roles.set(e.workspace, e.role);
    }
  }

  async load(workspace: string, role: SellerCallerRole): Promise<LoadPayoutOutcome> {
    this.assertOwner(workspace, role);
    const hook = browserMockSellerPayout();
    const hookDmg = hook?.damaged?.[workspace];
    if (hookDmg) return { status: "damaged", code: hookDmg };
    const dmg = this.damaged.get(workspace);
    if (dmg) return { status: "damaged", code: dmg };
    const existing = this.states.get(workspace) ?? hook?.byWorkspace?.[workspace];
    if (!existing) {
      return { status: "empty", retentionMonths: SELLER_PAYOUT_RETENTION_MONTHS };
    }
    return { status: "loaded", state: existing };
  }

  async save(payload: SavePayoutPayload): Promise<SellerPayoutStoreState> {
    this.assertOwner(payload.workspace, payload.role);
    const hook = browserMockSellerPayout();
    if (this.damaged.has(payload.workspace) || hook?.damaged?.[payload.workspace]) {
      throw new Error("damaged_store");
    }
    const existing = this.states.get(payload.workspace) ?? hook?.byWorkspace?.[payload.workspace];
    const parcelSentDays = payload.parcelSentDays ?? existing?.parcelSentDays;
    const parcelUnpaidDays = payload.parcelUnpaidDays ?? existing?.parcelUnpaidDays;
    const next: SellerPayoutStoreState = {
      version: SELLER_PAYOUT_STORE_VERSION,
      retentionMonths: SELLER_PAYOUT_RETENTION_MONTHS,
      updatedAtMs: Date.now(),
      incomeFiles: payload.incomeFiles.map((f) => ({ ...f })),
      orderFiles: payload.orderFiles.map((f) => ({ ...f })),
      costs: { ...payload.costs },
      ...(parcelSentDays !== undefined ? { parcelSentDays } : {}),
      ...(parcelUnpaidDays !== undefined ? { parcelUnpaidDays } : {}),
    };
    this.states.set(payload.workspace, next);
    if (hook?.byWorkspace) hook.byWorkspace[payload.workspace] = next;
    return next;
  }

  async deleteAll(workspace: string, role: SellerCallerRole): Promise<void> {
    this.assertOwner(workspace, role);
    this.states.delete(workspace);
    this.damaged.delete(workspace);
    const hook = browserMockSellerPayout();
    if (hook?.byWorkspace) delete hook.byWorkspace[workspace];
    if (hook?.damaged) delete hook.damaged[workspace];
  }

  async exportCsv(suggestedName: string, csvText: string): Promise<"saved" | "cancelled"> {
    if (this.failExport) throw new Error("write_failed");
    const hook = browserMockSellerPayout();
    const res = hook?.exportResult ?? this.exportResult;
    if (res === "saved") {
      this.exportedCsvs.push({ name: suggestedName, text: csvText });
      hook?.exportedCsvs?.push({ name: suggestedName, text: csvText });
    }
    return res;
  }
}

let activeHost: SellerPayoutHost | null = null;
let defaultMockHost: MockSellerPayoutHost | null = null;

export function getSellerPayoutHost(): SellerPayoutHost {
  if (activeHost) return activeHost;
  if (inTauri()) {
    activeHost = createTauriSellerPayoutHost();
    return activeHost;
  }
  if (!defaultMockHost) {
    defaultMockHost = new MockSellerPayoutHost();
  }
  return defaultMockHost;
}

export function getMockSellerPayoutHost(): MockSellerPayoutHost {
  if (!defaultMockHost) {
    defaultMockHost = new MockSellerPayoutHost();
  }
  return defaultMockHost;
}

export function setSellerPayoutHostForTests(host: SellerPayoutHost | null): void {
  activeHost = host;
}
