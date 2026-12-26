// Host bridge for seller dispute cases (item 390, S4).
//
// In the desktop app, every operation goes to the Tauri shell (`src-tauri/src/disputes.rs`), which enforces
// main-window-only, owner-only, 0700/0600 modes, atomic writes, and pathless requests.
// In a plain browser (dev, Vitest, Playwright), `MockDisputesHost` mirrors the exact same workspace isolation,
// owner-only refusal, damaged-file preservation, and delete semantics purely in memory (never touching localStorage
// or sessionStorage so sensitive case fields never enter page storage).
import { inTauri } from "../lib/tauri";
import type { ShopRow } from "../lib/protocol";
import { isWorkspaceOwner } from "../lib/shops";
import {
  DISPUTE_OUTCOMES,
  DISPUTE_REASONS,
  DISPUTE_STEPS,
  MARKETPLACES,
  REMINDER_BUCKETS,
  type DamagedCase,
  type DisputeCallerRole,
  type DisputeCase,
  type DisputeCaseInput,
  type DisputeListResult,
  type ReminderBucket,
} from "./types";

export const MAX_CASES_PER_WORKSPACE = 500;
const CASE_VERSION = 1;
const SAFE_WS = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_CASE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface DisputesHost {
  readonly kind: "tauri" | "mock";
  syncRoles(entries: readonly { workspace: string; role: DisputeCallerRole }[], clear: boolean): Promise<void>;
  list(workspace: string, role: DisputeCallerRole): Promise<DisputeListResult>;
  save(workspace: string, role: DisputeCallerRole, item: DisputeCaseInput): Promise<DisputeCase>;
  markReminded(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    deadlineIso: string,
    buckets: readonly ReminderBucket[],
  ): Promise<DisputeCase>;
  delete(workspace: string, role: DisputeCallerRole, caseId: string): Promise<void>;
}

/** Determine the active workspace id and owner/helper role from the app store state. */
export function resolveDisputeScope(
  shops: { list: readonly ShopRow[]; current: string | null },
  connected: boolean,
): { workspace: string; role: DisputeCallerRole; owner: boolean } {
  const owner = isWorkspaceOwner(shops, connected);
  const workspace = shops.current ?? "local";
  return { workspace, role: owner ? "owner" : "helper", owner };
}

function normalizeError(e: unknown): string {
  const code = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (
    [
      "main_only",
      "owner_only",
      "bad_workspace",
      "bad_case_id",
      "bad_input",
      "symlink_refused",
      "not_owner",
      "damaged_case",
      "not_found",
      "too_many_cases",
      "too_large",
      "io_failed",
    ].includes(code)
  ) {
    return code;
  }
  return "io_failed";
}

function failCode(e: unknown): Error {
  return new Error(normalizeError(e));
}

function validateWorkspaceId(raw: string): string {
  if (!SAFE_WS.test(raw) || raw.includes("..") || /^[A-Za-z]:/.test(raw)) {
    throw new Error("bad_workspace");
  }
  return raw;
}

function validateCaseId(raw: string): string {
  if (!SAFE_CASE_ID.test(raw)) {
    throw new Error("bad_case_id");
  }
  return raw;
}

export class TauriDisputesHost implements DisputesHost {
  readonly kind = "tauri" as const;

  protected async core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke">> {
    return import("@tauri-apps/api/core");
  }

  async syncRoles(entries: readonly { workspace: string; role: DisputeCallerRole }[], clear: boolean): Promise<void> {
    try {
      const { invoke } = await this.core();
      await invoke("dispute_sync_roles", { req: { entries, clear } });
    } catch {
      /* role sync is best effort when running against an older shell; every command still checks role fail-closed */
    }
  }

  async list(workspace: string, role: DisputeCallerRole): Promise<DisputeListResult> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    const { invoke } = await this.core();
    return invoke<DisputeListResult>("dispute_list", { req: { workspace, role } }).catch((e) => {
      throw failCode(e);
    });
  }

  async save(workspace: string, role: DisputeCallerRole, item: DisputeCaseInput): Promise<DisputeCase> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    if (item.id) validateCaseId(item.id);
    const { invoke } = await this.core();
    return invoke<DisputeCase>("dispute_save", { req: { workspace, role, item } }).catch((e) => {
      throw failCode(e);
    });
  }

  async markReminded(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    deadlineIso: string,
    buckets: readonly ReminderBucket[],
  ): Promise<DisputeCase> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    const { invoke } = await this.core();
    return invoke<DisputeCase>("dispute_mark_reminded", {
      req: { workspace, role, caseId, deadlineIso, buckets: [...buckets] },
    }).catch((e) => {
      throw failCode(e);
    });
  }

  async delete(workspace: string, role: DisputeCallerRole, caseId: string): Promise<void> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    const { invoke } = await this.core();
    await invoke("dispute_delete", { req: { workspace, role, caseId } }).catch((e) => {
      throw failCode(e);
    });
  }
}

export interface MockDisputesControl {
  byWorkspace: Record<string, { cases: DisputeCase[]; damaged: DamagedCase[] }>;
  roles: Record<string, DisputeCallerRole>;
  /** Records every call's op, workspace and sanitized metadata for security/canary tests (never raw paths). */
  calls: { op: string; workspace?: string; caseId?: string }[];
  failNextRead?: string | null;
  failReads?: string | null;
}

type MockDisputesGlobals = { __manutMockDisputes?: MockDisputesControl };

function stepMatches(marketplace: string, step: string): boolean {
  if (marketplace === "shopee") return step.startsWith("shopee_");
  if (marketplace === "tiktok_shop") return step.startsWith("tiktok_");
  if (marketplace === "lazada") return step.startsWith("lazada_");
  return false;
}

/** In-memory mock host mirroring `src-tauri/src/disputes.rs` semantics without touching web storage. */
export class MockDisputesHost implements DisputesHost {
  readonly kind = "mock" as const;
  readonly control: MockDisputesControl;
  private seq = 1;

  constructor(g: MockDisputesGlobals = globalThis as MockDisputesGlobals) {
    this.control = g.__manutMockDisputes ?? {
      byWorkspace: {},
      roles: {},
      calls: [],
    };
    g.__manutMockDisputes = this.control;
  }

  private checkOwner(workspace: string, role: DisputeCallerRole): string {
    if (role !== "owner") throw new Error("owner_only");
    const ws = validateWorkspaceId(workspace);
    const known = this.control.roles[ws];
    if (known && known !== "owner") throw new Error("owner_only");
    return ws;
  }

  private bucket(ws: string): { cases: DisputeCase[]; damaged: DamagedCase[] } {
    let b = this.control.byWorkspace[ws];
    if (!b) {
      b = { cases: [], damaged: [] };
      this.control.byWorkspace[ws] = b;
    }
    return b;
  }

  async syncRoles(entries: readonly { workspace: string; role: DisputeCallerRole }[], clear: boolean): Promise<void> {
    if (clear) this.control.roles = {};
    for (const e of entries) {
      const ws = validateWorkspaceId(e.workspace);
      this.control.roles[ws] = e.role;
    }
  }

  async list(workspace: string, role: DisputeCallerRole): Promise<DisputeListResult> {
    const ws = this.checkOwner(workspace, role);
    this.control.calls.push({ op: "list", workspace: ws });
    if (this.control.failReads) {
      throw new Error(this.control.failReads);
    }
    if (this.control.failNextRead) {
      const err = this.control.failNextRead;
      this.control.failNextRead = null;
      throw new Error(err);
    }
    const b = this.bucket(ws);
    return {
      cases: b.cases.map((c) => structuredClone(c)),
      damaged: b.damaged.map((d) => ({ ...d })),
    };
  }

  async save(workspace: string, role: DisputeCallerRole, item: DisputeCaseInput): Promise<DisputeCase> {
    const ws = this.checkOwner(workspace, role);
    this.control.calls.push({ op: "save", workspace: ws, ...(item.id ? { caseId: item.id } : {}) });
    if (
      !MARKETPLACES.includes(item.marketplace) ||
      !DISPUTE_STEPS.includes(item.step) ||
      !stepMatches(item.marketplace, item.step) ||
      !DISPUTE_REASONS.includes(item.reason) ||
      !DISPUTE_OUTCOMES.includes(item.outcome)
    ) {
      throw new Error("bad_input");
    }
    const orderNumber = item.orderNumber.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (!orderNumber || orderNumber.length > 120) throw new Error("bad_input");
    const notes = item.notes.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
    if (notes.length > 1000) throw new Error("bad_input");
    if (
      item.amountSatang !== null &&
      (!Number.isSafeInteger(item.amountSatang) || item.amountSatang < 0 || item.amountSatang > 100_000_000_000)
    ) {
      throw new Error("bad_input");
    }

    const b = this.bucket(ws);
    if (item.id && b.damaged.some((d) => d.id === item.id)) {
      throw new Error("damaged_case");
    }
    const now = new Date().toISOString();
    const existingIdx = item.id ? b.cases.findIndex((c) => c.id === item.id) : -1;
    const existing = existingIdx >= 0 ? b.cases[existingIdx] : null;
    if (!existing && b.cases.length + b.damaged.length >= MAX_CASES_PER_WORKSPACE) {
      throw new Error("too_many_cases");
    }
    const id = item.id ? validateCaseId(item.id) : `dc-${Date.now().toString(36)}-${(this.seq++).toString(36)}`;
    const outcomeAt =
      item.outcome === "open"
        ? null
        : (item.outcomeAt ?? existing?.outcomeAt ?? now);
    const saved: DisputeCase = {
      version: CASE_VERSION,
      id,
      marketplace: item.marketplace,
      step: item.step,
      orderNumber,
      reason: item.reason,
      requestAt: item.requestAt || null,
      returnSentAt: item.returnSentAt || null,
      returnArrivedAt: item.returnArrivedAt || null,
      staffAskedAt: item.staffAskedAt || null,
      manualDeadline: item.manualDeadline || null,
      outcome: item.outcome,
      outcomeAt,
      amountSatang: item.amountSatang,
      notes,
      reminded: existing ? structuredClone(existing.reminded) : { deadlineIso: null, buckets: [] },
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (existingIdx >= 0) b.cases[existingIdx] = saved;
    else b.cases.push(saved);
    return structuredClone(saved);
  }

  async markReminded(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    deadlineIso: string,
    buckets: readonly ReminderBucket[],
  ): Promise<DisputeCase> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    this.control.calls.push({ op: "markReminded", workspace: ws, caseId: id });
    if (!buckets.length || buckets.some((bk) => !REMINDER_BUCKETS.includes(bk))) {
      throw new Error("bad_input");
    }
    const b = this.bucket(ws);
    if (b.damaged.some((d) => d.id === id)) throw new Error("damaged_case");
    const idx = b.cases.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error("not_found");
    const cur = b.cases[idx];
    const nextBuckets: ReminderBucket[] =
      cur.reminded.deadlineIso === deadlineIso ? [...cur.reminded.buckets] : [];
    for (const bk of buckets) {
      if (!nextBuckets.includes(bk)) nextBuckets.push(bk);
    }
    const updated: DisputeCase = {
      ...cur,
      reminded: { deadlineIso, buckets: nextBuckets },
    };
    b.cases[idx] = updated;
    return structuredClone(updated);
  }

  async delete(workspace: string, role: DisputeCallerRole, caseId: string): Promise<void> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    this.control.calls.push({ op: "delete", workspace: ws, caseId: id });
    const b = this.bucket(ws);
    const hadCase = b.cases.some((c) => c.id === id);
    const hadDamaged = b.damaged.some((d) => d.id === id);
    if (!hadCase && !hadDamaged) throw new Error("not_found");
    b.cases = b.cases.filter((c) => c.id !== id);
    b.damaged = b.damaged.filter((d) => d.id !== id);
  }
}

let activeHost: DisputesHost | null = null;

export function getDisputesHost(): DisputesHost {
  return (activeHost ??= inTauri() ? new TauriDisputesHost() : new MockDisputesHost());
}

/** Test hook to swap or reset the active disputes host. */
export function setDisputesHostForTest(host: DisputesHost | null): void {
  activeHost = host;
}
