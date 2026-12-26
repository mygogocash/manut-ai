// Host bridge for seller dispute cases (item 390, S4) and evidence packs (item 391, S5).
//
// In the desktop app, every operation goes to the Tauri shell (`src-tauri/src/disputes.rs` and `dispute_evidence.rs`),
// which enforces main-window-only, owner-only (including fail-closed unknown workspaces), 0700/0600 modes, atomic
// writes, OS-dialog-only file picking, and pathless requests.
// In a plain browser (dev, Vitest, Playwright), `MockDisputesHost` mirrors the exact same semantics purely in memory
// (never touching localStorage or sessionStorage and never storing or echoing original source filenames or paths).
import { inTauri } from "../lib/tauri";
import type { ShopRow } from "../lib/protocol";
import { isWorkspaceOwner } from "../lib/shops";
import {
  MAX_AMOUNT_SATANG,
  MAX_NOTES_CHARS,
  MAX_ORDER_NUMBER_CHARS,
  normalizeBangkokInput,
} from "./deadlines";
import {
  ALLOWED_EVIDENCE_EXTS,
  MAX_EVIDENCE_CASE_BYTES,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILES_PER_CASE,
  sanitizeOrderSlug,
} from "./evidence";
import {
  DISPUTE_OUTCOMES,
  DISPUTE_REASONS,
  DISPUTE_STEPS,
  EVIDENCE_SLOTS,
  FACT_IDS,
  MARKETPLACES,
  REMINDER_BUCKETS,
  type DamagedCase,
  type DisputeCallerRole,
  type DisputeCase,
  type DisputeCaseInput,
  type DisputeListResult,
  type EvidenceFile,
  type EvidenceSlot,
  type FactId,
  type FactValues,
  type PickEvidenceResult,
  type ReminderBucket,
} from "./types";

export const MAX_CASES_PER_WORKSPACE = 500;
const CASE_VERSION = 1;
const SAFE_WS = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_CASE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SAFE_EVIDENCE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const encoder = new TextEncoder();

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
  pickEvidence(workspace: string, role: DisputeCallerRole, caseId: string, slot: EvidenceSlot): Promise<PickEvidenceResult>;
  removeEvidence(workspace: string, role: DisputeCallerRole, caseId: string, fileId: string): Promise<DisputeCase>;
  deleteEvidenceFiles(workspace: string, role: DisputeCallerRole, caseId: string): Promise<DisputeCase>;
  dismissRetention(workspace: string, role: DisputeCallerRole, caseId: string): Promise<DisputeCase>;
  openCaseFolder(workspace: string, role: DisputeCallerRole, caseId: string): Promise<void>;
}

/** Determine the active workspace id, ownership, and whether ownership is still loading. */
export function resolveDisputeScope(
  shops: { list: readonly ShopRow[]; current: string | null; loaded?: boolean },
  connected: boolean,
): { workspace: string; role: DisputeCallerRole; owner: boolean; pending: boolean } {
  const pending = connected && shops.loaded === false;
  const owner = !pending && isWorkspaceOwner(shops, connected);
  const workspace = shops.current ?? "local";
  return { workspace, role: owner ? "owner" : "helper", owner, pending };
}

/** Build the workspace role entries to synchronize with the shell's fail-closed role gate. */
export function buildDisputeRoleEntries(
  shops: { list: readonly ShopRow[]; current: string | null; loaded?: boolean },
  connected: boolean,
): { workspace: string; role: DisputeCallerRole }[] | null {
  if (connected && shops.loaded === false) return null;
  const entries: { workspace: string; role: DisputeCallerRole }[] = shops.list.map((s) => ({
    workspace: s.id,
    role: s.role === "owner" ? "owner" : "helper",
  }));
  // Practice and offline local mode have no listed shops before /shops loads (or in unit tests): grant local owner.
  if (!connected && entries.length === 0) {
    entries.push({ workspace: "local", role: "owner" });
  }
  return entries;
}

const syncedSignatures = new WeakMap<DisputesHost, { sig: string; promise: Promise<void> }>();

/**
 * Synchronize known workspace roles with `host` and return the in-flight promise so callers (`DisputesSection`,
 * `DisputeReminderEngine`) can await role sync before reading or writing, preventing startup races.
 */
export function syncDisputeRoles(
  host: DisputesHost,
  shops: { list: readonly ShopRow[]; current: string | null; loaded?: boolean },
  connected: boolean,
): Promise<void> {
  const entries = buildDisputeRoleEntries(shops, connected);
  if (entries === null) return Promise.resolve();
  const sig = JSON.stringify(entries);
  const prev = syncedSignatures.get(host);
  if (prev && prev.sig === sig) return prev.promise;
  const promise = host.syncRoles(entries, true).catch(() => {
    if (syncedSignatures.get(host)?.sig === sig) syncedSignatures.delete(host);
  });
  syncedSignatures.set(host, { sig, promise });
  return promise;
}

/** Drop the cached role-sync signature (called on deliberate sign-out so the next sign-in always re-syncs). */
export function resetDisputeRoleSyncCache(host?: DisputesHost): void {
  if (host) {
    syncedSignatures.delete(host);
  } else if (activeHost) {
    syncedSignatures.delete(activeHost);
  }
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
      "too_many_files",
      "too_large",
      "file_too_large",
      "case_too_large",
      "empty_file",
      "bad_file_kind",
      "not_a_file",
      "unreadable_file",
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

function validateEvidenceId(raw: string): string {
  if (!SAFE_EVIDENCE_ID.test(raw)) {
    throw new Error("bad_input");
  }
  return raw;
}

function cleanMockTs(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 40 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error("bad_input");
  }
  const normalized = normalizeBangkokInput(trimmed);
  if (normalized === null) throw new Error("bad_input");
  return normalized;
}

function cleanMockFacts(facts: readonly FactId[] | undefined): FactId[] {
  if (!facts) return [];
  if (facts.length > FACT_IDS.length) throw new Error("bad_input");
  const out: FactId[] = [];
  for (const f of facts) {
    if (!FACT_IDS.includes(f)) throw new Error("bad_input");
    if (!out.includes(f)) out.push(f);
  }
  return out;
}

function cleanMockFactValues(v: FactValues | undefined): FactValues {
  if (!v) return {};
  const check = (n: number | null | undefined, min: number, max: number): number | null | undefined => {
    if (n === undefined || n === null) return null;
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error("bad_input");
    return n;
  };
  return {
    sentWeightGrams: check(v.sentWeightGrams, 1, 100_000),
    receivedWeightGrams: check(v.receivedWeightGrams, 0, 100_000),
    expectedQty: check(v.expectedQty, 1, 10_000),
    receivedQty: check(v.receivedQty, 0, 10_000),
  };
}

/** Real SHA-256 hex digest using WebCrypto (works in browsers, Playwright, and Node 20+). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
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
      /* role sync is best effort against an older shell; every command still enforces owner_only fail-closed */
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

  async pickEvidence(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    slot: EvidenceSlot,
  ): Promise<PickEvidenceResult> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    if (!EVIDENCE_SLOTS.includes(slot)) throw new Error("bad_input");
    const { invoke } = await this.core();
    return invoke<PickEvidenceResult>("dispute_pick_evidence", {
      req: { workspace, role, caseId, slot },
    }).catch((e) => {
      throw failCode(e);
    });
  }

  async removeEvidence(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    fileId: string,
  ): Promise<DisputeCase> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    validateEvidenceId(fileId);
    const { invoke } = await this.core();
    return invoke<DisputeCase>("dispute_remove_evidence", {
      req: { workspace, role, caseId, fileId },
    }).catch((e) => {
      throw failCode(e);
    });
  }

  async deleteEvidenceFiles(workspace: string, role: DisputeCallerRole, caseId: string): Promise<DisputeCase> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    const { invoke } = await this.core();
    return invoke<DisputeCase>("dispute_delete_evidence_files", {
      req: { workspace, role, caseId },
    }).catch((e) => {
      throw failCode(e);
    });
  }

  async dismissRetention(workspace: string, role: DisputeCallerRole, caseId: string): Promise<DisputeCase> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    const { invoke } = await this.core();
    return invoke<DisputeCase>("dispute_dismiss_retention", {
      req: { workspace, role, caseId },
    }).catch((e) => {
      throw failCode(e);
    });
  }

  async openCaseFolder(workspace: string, role: DisputeCallerRole, caseId: string): Promise<void> {
    if (role !== "owner") throw new Error("owner_only");
    validateWorkspaceId(workspace);
    validateCaseId(caseId);
    const { invoke } = await this.core();
    await invoke("dispute_open_case_folder", { req: { workspace, role, caseId } }).catch((e) => {
      throw failCode(e);
    });
  }
}

/** Stand-in file returned by the mock OS file dialog in browser/unit/Playwright tests. */
export type MockPickedFile =
  | null
  | {
      /** Simulated source path/name (e.g. containing canary PII); MUST NEVER be persisted or leaked. */
      sourcePath: string;
      bytes: Uint8Array;
      isSymlink?: boolean;
      isFolder?: boolean;
      durationSec?: number | null;
      failHalfway?: boolean;
    };

export interface MockDisputesControl {
  byWorkspace: Record<string, { cases: DisputeCase[]; damaged: DamagedCase[] }>;
  roles: Record<string, DisputeCallerRole>;
  /** Records every call's op, workspace and sanitized metadata for security/canary tests (never raw paths or notes). */
  calls: { op: string; workspace?: string; caseId?: string; slot?: string }[];
  /** Stored copied evidence bytes keyed by `${workspace}/${caseId}/${storedName}` for hash verification in tests. */
  copiedFiles?: Record<string, Uint8Array>;
  /** Optional FIFO queue of mock OS dialog selections; when empty, defaults to a synthetic valid file. */
  pickQueue?: MockPickedFile[];
  /** Optional overrides for size limits in tests. */
  maxFileBytes?: number;
  maxCaseBytes?: number;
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

/** In-memory mock host mirroring `src-tauri/src/disputes.rs` and `dispute_evidence.rs` strictly without web storage. */
export class MockDisputesHost implements DisputesHost {
  readonly kind = "mock" as const;
  readonly control: MockDisputesControl;
  private seq = 1;
  private evSeq = 1;

  constructor(g: MockDisputesGlobals = globalThis as MockDisputesGlobals) {
    this.control = g.__manutMockDisputes ?? {
      byWorkspace: {},
      roles: {},
      calls: [],
    };
    this.control.copiedFiles ??= {};
    g.__manutMockDisputes = this.control;
  }

  private checkOwner(workspace: string, role: DisputeCallerRole): string {
    if (role !== "owner") throw new Error("owner_only");
    const ws = validateWorkspaceId(workspace);
    if (this.control.roles[ws] !== "owner") throw new Error("owner_only");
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
    const validated: { workspace: string; role: DisputeCallerRole }[] = [];
    for (const e of entries) {
      const ws = validateWorkspaceId(e.workspace);
      if (e.role !== "owner" && e.role !== "helper") throw new Error("bad_input");
      validated.push({ workspace: ws, role: e.role });
    }
    const next: Record<string, DisputeCallerRole> = clear ? {} : { ...this.control.roles };
    for (const e of validated) {
      next[e.workspace] = e.role;
    }
    this.control.roles = next;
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
    const total = b.cases.length + b.damaged.length;
    return {
      cases: b.cases.slice(0, MAX_CASES_PER_WORKSPACE).map((c) => structuredClone(c)),
      damaged: b.damaged.slice(0, MAX_CASES_PER_WORKSPACE).map((d) => ({ ...d, deletable: d.deletable ?? true })),
      truncated: total > MAX_CASES_PER_WORKSPACE,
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
    if (
      !orderNumber ||
      [...orderNumber].length > MAX_ORDER_NUMBER_CHARS ||
      encoder.encode(orderNumber).length > MAX_ORDER_NUMBER_CHARS * 4
    ) {
      throw new Error("bad_input");
    }
    const notes = item.notes.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
    if ([...notes].length > MAX_NOTES_CHARS || encoder.encode(notes).length > MAX_NOTES_CHARS * 4) {
      throw new Error("bad_input");
    }
    if (
      item.amountSatang !== null &&
      (!Number.isSafeInteger(item.amountSatang) || item.amountSatang < 0 || item.amountSatang > MAX_AMOUNT_SATANG)
    ) {
      throw new Error("bad_input");
    }
    const requestAt = cleanMockTs(item.requestAt);
    const noticeAt = cleanMockTs(item.noticeAt);
    const refundAt = cleanMockTs(item.refundAt);
    const returnSentAt = cleanMockTs(item.returnSentAt);
    const returnArrivedAt = cleanMockTs(item.returnArrivedAt);
    const staffAskedAt = cleanMockTs(item.staffAskedAt);
    const manualDeadline = cleanMockTs(item.manualDeadline);
    const explicitOutcomeAt = cleanMockTs(item.outcomeAt ?? null);

    const b = this.bucket(ws);
    if (item.id && b.damaged.some((d) => d.id === item.id)) {
      throw new Error("damaged_case");
    }
    const now = new Date().toISOString();
    let existingIdx = -1;
    let id: string;
    if (item.id) {
      id = validateCaseId(item.id);
      existingIdx = b.cases.findIndex((c) => c.id === id);
      if (existingIdx < 0) throw new Error("not_found");
    } else {
      if (b.cases.length + b.damaged.length >= MAX_CASES_PER_WORKSPACE) {
        throw new Error("too_many_cases");
      }
      id = `dc-${Date.now().toString(36)}-${(this.seq++).toString(36)}`;
    }
    const existing = existingIdx >= 0 ? b.cases[existingIdx] : null;
    const outcomeAt = item.outcome === "open" ? null : (explicitOutcomeAt ?? existing?.outcomeAt ?? now);
    const tickedFacts =
      item.tickedFacts !== undefined ? cleanMockFacts(item.tickedFacts) : structuredClone(existing?.tickedFacts ?? []);
    const factValues =
      item.factValues !== undefined ? cleanMockFactValues(item.factValues) : structuredClone(existing?.factValues ?? {});
    const retentionDismissedAt =
      item.outcome === "open"
        ? null
        : item.retentionDismissedAt !== undefined
          ? cleanMockTs(item.retentionDismissedAt)
          : (existing?.retentionDismissedAt ?? null);
    const saved: DisputeCase = {
      version: CASE_VERSION,
      id,
      marketplace: item.marketplace,
      step: item.step,
      orderNumber,
      reason: item.reason,
      requestAt,
      noticeAt,
      refundAt,
      returnSentAt,
      returnArrivedAt,
      staffAskedAt,
      manualDeadline,
      outcome: item.outcome,
      outcomeAt,
      amountSatang: item.amountSatang,
      notes,
      reminded: existing ? structuredClone(existing.reminded) : { deadlineIso: null, buckets: [] },
      evidence: existing ? structuredClone(existing.evidence ?? []) : [],
      tickedFacts,
      factValues,
      retentionDismissedAt,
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
    const cleanDeadline = cleanMockTs(deadlineIso);
    if (!cleanDeadline) throw new Error("bad_input");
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
      cur.reminded.deadlineIso === cleanDeadline ? [...cur.reminded.buckets] : [];
    for (const bk of buckets) {
      if (!nextBuckets.includes(bk)) nextBuckets.push(bk);
    }
    const updated: DisputeCase = {
      ...cur,
      reminded: { deadlineIso: cleanDeadline, buckets: nextBuckets },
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
    const damaged = b.damaged.find((d) => d.id === id);
    if (damaged && damaged.deletable === false) throw new Error("io_failed");
    if (!hadCase && !damaged) throw new Error("not_found");
    b.cases = b.cases.filter((c) => c.id !== id);
    b.damaged = b.damaged.filter((d) => d.id !== id);
    if (this.control.copiedFiles) {
      const prefix = `${ws}/${id}/`;
      for (const key of Object.keys(this.control.copiedFiles)) {
        if (key.startsWith(prefix)) delete this.control.copiedFiles[key];
      }
    }
  }

  async pickEvidence(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    slot: EvidenceSlot,
  ): Promise<PickEvidenceResult> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    if (!EVIDENCE_SLOTS.includes(slot)) throw new Error("bad_input");
    this.control.calls.push({ op: "pickEvidence", workspace: ws, caseId: id, slot });

    const b = this.bucket(ws);
    if (b.damaged.some((d) => d.id === id)) throw new Error("damaged_case");
    const idx = b.cases.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error("not_found");
    const cur = b.cases[idx];
    const currentEvidence = cur.evidence ?? [];
    if (currentEvidence.length >= MAX_EVIDENCE_FILES_PER_CASE) throw new Error("too_many_files");

    const picked: MockPickedFile =
      this.control.pickQueue && this.control.pickQueue.length > 0
        ? (this.control.pickQueue.shift() ?? null)
        : {
            sourcePath: `/synthetic/${slot}.jpg`,
            bytes: encoder.encode(`synthetic-original-${slot}-${this.evSeq}`),
            durationSec: slot === "unboxing_clip" || slot === "packing_clip" ? 24 : null,
          };

    if (picked === null) return { status: "cancelled" };
    if (picked.isSymlink) throw new Error("symlink_refused");
    if (picked.isFolder) throw new Error("not_a_file");

    const dot = picked.sourcePath.lastIndexOf(".");
    const ext = dot >= 0 ? picked.sourcePath.slice(dot + 1).toLowerCase() : "";
    if (!(ALLOWED_EVIDENCE_EXTS as readonly string[]).includes(ext)) throw new Error("bad_file_kind");

    const maxFile = this.control.maxFileBytes ?? MAX_EVIDENCE_FILE_BYTES;
    const maxCase = this.control.maxCaseBytes ?? MAX_EVIDENCE_CASE_BYTES;
    if (picked.bytes.byteLength === 0) throw new Error("empty_file");
    if (picked.bytes.byteLength > maxFile) throw new Error("file_too_large");
    const used = currentEvidence.reduce((acc, e) => acc + e.sizeBytes, 0);
    if (used + picked.bytes.byteLength > maxCase) throw new Error("case_too_large");
    if (picked.failHalfway) throw new Error("io_failed");

    const slug = sanitizeOrderSlug(cur.orderNumber);
    let storedName = "";
    for (let seq = 1; seq <= 999; seq += 1) {
      const candidate = `${slug}-${slot}-${String(seq).padStart(2, "0")}.${ext}`;
      if (!currentEvidence.some((e) => e.storedName === candidate)) {
        storedName = candidate;
        break;
      }
    }
    if (!storedName) throw new Error("too_many_files");

    // Copy bytes intact without altering the original buffer, compute SHA-256, and discard sourcePath completely.
    const copied = new Uint8Array(picked.bytes);
    const sha256 = await sha256Hex(copied);
    const now = new Date().toISOString();
    const file: EvidenceFile = {
      id: `ev-${Date.now().toString(36)}-${(this.evSeq++).toString(36)}`,
      slot,
      storedName,
      sizeBytes: copied.byteLength,
      sha256,
      durationSec: picked.durationSec ?? null,
      addedAt: now,
    };
    this.control.copiedFiles![`${ws}/${id}/${storedName}`] = copied;
    const updated: DisputeCase = {
      ...cur,
      evidence: [...currentEvidence, file],
      updatedAt: now,
    };
    b.cases[idx] = updated;
    return { status: "added", case: structuredClone(updated), file: structuredClone(file) };
  }

  async removeEvidence(
    workspace: string,
    role: DisputeCallerRole,
    caseId: string,
    fileId: string,
  ): Promise<DisputeCase> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    const fid = validateEvidenceId(fileId);
    this.control.calls.push({ op: "removeEvidence", workspace: ws, caseId: id });
    const b = this.bucket(ws);
    const idx = b.cases.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error("not_found");
    const cur = b.cases[idx];
    const target = (cur.evidence ?? []).find((e) => e.id === fid);
    if (!target) throw new Error("not_found");
    delete this.control.copiedFiles?.[`${ws}/${id}/${target.storedName}`];
    const updated: DisputeCase = {
      ...cur,
      evidence: (cur.evidence ?? []).filter((e) => e.id !== fid),
      updatedAt: new Date().toISOString(),
    };
    b.cases[idx] = updated;
    return structuredClone(updated);
  }

  async deleteEvidenceFiles(workspace: string, role: DisputeCallerRole, caseId: string): Promise<DisputeCase> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    this.control.calls.push({ op: "deleteEvidenceFiles", workspace: ws, caseId: id });
    const b = this.bucket(ws);
    const idx = b.cases.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error("not_found");
    const cur = b.cases[idx];
    for (const ev of cur.evidence ?? []) {
      delete this.control.copiedFiles?.[`${ws}/${id}/${ev.storedName}`];
    }
    const updated: DisputeCase = {
      ...cur,
      evidence: [],
      retentionDismissedAt: null,
      updatedAt: new Date().toISOString(),
    };
    b.cases[idx] = updated;
    return structuredClone(updated);
  }

  async dismissRetention(workspace: string, role: DisputeCallerRole, caseId: string): Promise<DisputeCase> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    this.control.calls.push({ op: "dismissRetention", workspace: ws, caseId: id });
    const b = this.bucket(ws);
    const idx = b.cases.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error("not_found");
    const cur = b.cases[idx];
    const now = new Date().toISOString();
    const updated: DisputeCase = {
      ...cur,
      retentionDismissedAt: now,
      updatedAt: now,
    };
    b.cases[idx] = updated;
    return structuredClone(updated);
  }

  async openCaseFolder(workspace: string, role: DisputeCallerRole, caseId: string): Promise<void> {
    const ws = this.checkOwner(workspace, role);
    const id = validateCaseId(caseId);
    this.control.calls.push({ op: "openCaseFolder", workspace: ws, caseId: id });
    const b = this.bucket(ws);
    if (!b.cases.some((c) => c.id === id)) throw new Error("not_found");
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
