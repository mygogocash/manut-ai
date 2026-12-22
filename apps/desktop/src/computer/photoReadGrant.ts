// Scoped single-use photo-read grant controller, adapter boundary, and minimal-metadata history ledger (item #1161, UX I01).
//
// Safety invariants:
// - Every grant is bound to (jobId, canonicalFolder, operation="photo_read", expiresAt, revision) and settled strictly
//   once through `@manut/approval-core` (`openTransition` / `decideTransition` / `mayDecide` with owner-only `"command"` kind).
// - Defer / reopen / decline performs 0 file reads and generates 0 previews; a later request requires a fresh requestId and decision.
// - Where one-read enforcement is unavailable (e.g. plain browser without Tauri Rust boundary), Allow stays hard-disabled
//   and any allow attempt fails closed with `unsupported_platform`.
// - History retains minimal metadata ONLY (folder basename, photo count, member, jobId, single-use ended flag) with ZERO
//   raw image bytes, ZERO previews, ZERO full filesystem paths, and ZERO background or persistent grants.
import {
  decideTransition,
  mayDecide,
  openTransition,
  type ApprovalRecord,
  type Role,
} from "@manut/approval-core";
import { onDraftGen } from "../app/draftScope";
import { t, type Key } from "../i18n";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { inTauri } from "../lib/tauri";
import { onForgetShop } from "../runtime/http";
import type { ActivityEvent } from "../runtime/mission";
import type { ApprovalItem } from "../state/store";
import { folderLabel } from "./folderRead";

export const PHOTO_READ_OPERATION = "photo_read" as const;
export const MAX_PHOTO_GRANT_DURATION_MS = 15 * 60 * 1_000;
export const DEFAULT_PHOTO_GRANT_DURATION_MS = 5 * 60 * 1_000;
export const MAX_PHOTO_HISTORY = 64;

export interface PhotoReadCapability {
  readonly supported: boolean;
  readonly reason: string;
  readonly maxDurationMs: number;
}

export interface PhotoReadAsk {
  readonly requestId: string;
  readonly jobId: string;
  readonly revision: number;
  readonly member: string;
  readonly purpose: string;
  readonly folderPath: string;
  readonly folderName: string;
  readonly operation: typeof PHOTO_READ_OPERATION;
  readonly durationMs: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly shopId?: string;
}

export interface IssuedPhotoGrant {
  readonly grantId: string;
  readonly jobId: string;
  readonly requestId: string;
  readonly revision: number;
  readonly folderLabel: string;
  readonly operation: string;
  readonly expiresAtMs: number;
}

export interface PhotoReadOutcome {
  readonly grantId: string;
  readonly jobId: string;
  readonly folderLabel: string;
  readonly operation: string;
  readonly filesInspected: number;
  readonly photoNames: readonly string[];
  readonly totalBytes: number;
  readonly skippedSymlinks: number;
  readonly readAtMs: number;
  readonly singleUseConsumed: true;
}

export interface RevokeGrantOutcome {
  readonly revokedCount: number;
  readonly jobClosed: boolean;
}

export interface PhotoReadAdapter {
  capability(): Promise<PhotoReadCapability>;
  issueGrant(req: {
    readonly jobId: string;
    readonly requestId: string;
    readonly revision: number;
    readonly folderPath: string;
    readonly operation: string;
    readonly member: string;
    readonly purpose: string;
    readonly expiresAtMs: number;
    readonly nowMs?: number;
  }): Promise<IssuedPhotoGrant>;
  consumeGrant(req: {
    readonly grantId: string;
    readonly jobId: string;
    readonly revision: number;
    readonly folderPath: string;
    readonly operation: string;
    readonly nowMs?: number;
  }): Promise<PhotoReadOutcome>;
  revoke(req: {
    readonly grantId?: string;
    readonly jobId?: string;
    readonly closeJob?: boolean;
    readonly revokeAll?: boolean;
    readonly nowMs?: number;
  }): Promise<RevokeGrantOutcome>;
}

export interface PhotoReadActor {
  readonly id: string;
  readonly role: Role;
  readonly authorized: boolean;
}

export type PhotoDecisionResult =
  | { readonly ok: true; readonly kind: "read_once"; readonly outcome: PhotoReadOutcome }
  | { readonly ok: true; readonly kind: "declined" }
  | { readonly ok: false; readonly reason: PhotoRefusalReason };

export type PhotoRefusalReason =
  | "unsupported_platform"
  | "not_permitted"
  | "already_decided"
  | "already_consumed"
  | "changed"
  | "expired"
  | "wrong_job"
  | "target_changed"
  | "symlink_not_allowed"
  | "job_closed"
  | "access_revoked"
  | "os_permission_refused"
  | "failed";

export interface PhotoReadHistoryEntry {
  readonly id: string;
  readonly at: number;
  readonly shopId: string;
  readonly jobId: string;
  readonly member: string;
  readonly folderLabel: string;
  readonly operation: typeof PHOTO_READ_OPERATION;
  readonly outcome: "read_once" | "declined" | "revoked" | "expired" | "refused";
  readonly filesInspected: number;
  readonly singleUseEnded: true;
}

const KNOWN_REASONS: ReadonlySet<string> = new Set<PhotoRefusalReason>([
  "unsupported_platform",
  "not_permitted",
  "already_decided",
  "already_consumed",
  "changed",
  "expired",
  "wrong_job",
  "target_changed",
  "symlink_not_allowed",
  "job_closed",
  "access_revoked",
  "os_permission_refused",
  "failed",
]);

function normalizeReason(err: unknown): PhotoRefusalReason {
  const raw = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  if (raw === "duplicate_request") return "already_decided";
  if (raw === "revision_mismatch") return "changed";
  if (KNOWN_REASONS.has(raw)) return raw as PhotoRefusalReason;
  return "failed";
}

export function photoRefusalMessage(reason: PhotoRefusalReason): string {
  const key = `folderPerm.photo.reason.${reason}` as Key;
  const known: Readonly<Record<PhotoRefusalReason, Key>> = {
    unsupported_platform: "folderPerm.photo.reason.unsupported_platform",
    not_permitted: "folderPerm.photo.reason.not_permitted",
    already_decided: "folderPerm.photo.reason.already_consumed",
    already_consumed: "folderPerm.photo.reason.already_consumed",
    changed: "folderPerm.photo.reason.target_changed",
    expired: "folderPerm.photo.reason.expired",
    wrong_job: "folderPerm.photo.reason.wrong_job",
    target_changed: "folderPerm.photo.reason.target_changed",
    symlink_not_allowed: "folderPerm.photo.reason.symlink_not_allowed",
    job_closed: "folderPerm.photo.reason.job_closed",
    access_revoked: "folderPerm.photo.reason.access_revoked",
    os_permission_refused: "folderPerm.photo.reason.os_permission_refused",
    failed: "folderPerm.photo.reason.failed",
  };
  return t(known[reason] ?? key);
}

/** Extracts a safe folder basename for UI labels and minimal-metadata history; strips control/bidi chars and separators. */
export function safeFolderLabel(folderPath: string): string {
  const base = folderLabel(folderPath).replace(/[\\/]/g, "");
  return revealHidden(maskSecrets(base)).trim() || "Photos";
}

function isAbsolutePath(p: string): boolean {
  if (!p || p.includes("\0")) return false;
  return p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);
}

const PHOTO_CMD_PREFIX = "photo_read:";

/** Parses a photo-read approval request from a desktop `ApprovalItem` without widening `src/state/types.ts`. */
export function parsePhotoReadAsk(item: ApprovalItem): PhotoReadAsk | null {
  let env: Record<string, unknown> | null = null;
  if (typeof item.command === "string" && item.command.startsWith(PHOTO_CMD_PREFIX)) {
    try {
      const parsed = JSON.parse(item.command.slice(PHOTO_CMD_PREFIX.length)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        env = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  const isTagged =
    item.approvalKind === PHOTO_READ_OPERATION ||
    (item.tool?.kind === "read" && item.tool.name === PHOTO_READ_OPERATION) ||
    env !== null;
  if (!isTagged) return null;

  const op = typeof env?.operation === "string" ? env.operation : PHOTO_READ_OPERATION;
  if (op !== PHOTO_READ_OPERATION) return null;

  const folderPath =
    (typeof env?.folderPath === "string" && env.folderPath) ||
    (typeof env?.folder === "string" && env.folder) ||
    item.tool?.paths?.[0] ||
    item.tool?.cwd ||
    item.cwd ||
    "";
  if (!isAbsolutePath(folderPath)) return null;

  const jobId =
    (typeof env?.jobId === "string" && env.jobId.trim()) ||
    `job-${item.request_id}`;
  const member =
    (typeof env?.member === "string" && env.member.trim()) ||
    item.member ||
    "Member";
  const purpose =
    (typeof env?.purpose === "string" && env.purpose.trim()) ||
    item.title.trim() ||
    t("folderPerm.photo.operationValue");
  const createdAt =
    typeof env?.createdAt === "number" && Number.isFinite(env.createdAt) && env.createdAt > 0
      ? env.createdAt
      : item.ts > 0
        ? item.ts * 1000
        : Date.now();
  const rawDuration =
    typeof env?.durationMs === "number" && Number.isFinite(env.durationMs)
      ? Math.round(env.durationMs)
      : DEFAULT_PHOTO_GRANT_DURATION_MS;
  const durationMs = Math.max(1_000, Math.min(MAX_PHOTO_GRANT_DURATION_MS, rawDuration));
  const expiresAt =
    typeof env?.expiresAt === "number" && Number.isFinite(env.expiresAt) && env.expiresAt > 0
      ? Math.min(env.expiresAt, createdAt + MAX_PHOTO_GRANT_DURATION_MS)
      : createdAt + durationMs;

  return {
    requestId: item.request_id,
    jobId,
    revision: item.revision ?? 1,
    member: revealHidden(maskSecrets(member)),
    purpose: revealHidden(maskSecrets(purpose)),
    folderPath,
    folderName: safeFolderLabel(folderPath),
    operation: PHOTO_READ_OPERATION,
    durationMs,
    createdAt,
    expiresAt,
    ...(item.shop?.id ? { shopId: item.shop.id } : {}),
  };
}

// ---- Production Tauri Rust adapter + controlled synthetic adapter for E2E/unit tests --------------------------------

const UNSUPPORTED_CAPABILITY: PhotoReadCapability = {
  supported: false,
  reason: "unsupported_platform",
  maxDurationMs: MAX_PHOTO_GRANT_DURATION_MS,
};

const tauriPhotoReadAdapter: PhotoReadAdapter = {
  async capability() {
    if (!inTauri()) return UNSUPPORTED_CAPABILITY;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<PhotoReadCapability>("photo_read_capability");
    } catch {
      return UNSUPPORTED_CAPABILITY;
    }
  },
  async issueGrant(req) {
    if (!inTauri()) throw new Error("unsupported_platform");
    const { invoke } = await import("@tauri-apps/api/core");
    // Never pass client `nowMs` over Tauri IPC; Rust enforces authoritative wall time.
    const { nowMs: _ignored, ...ipcReq } = req;
    return await invoke<IssuedPhotoGrant>("photo_read_grant_issue", { req: ipcReq });
  },
  async consumeGrant(req) {
    if (!inTauri()) throw new Error("unsupported_platform");
    const { invoke } = await import("@tauri-apps/api/core");
    const { nowMs: _ignored, ...ipcReq } = req;
    return await invoke<PhotoReadOutcome>("photo_read_grant_consume", { req: ipcReq });
  },
  async revoke(req) {
    if (!inTauri()) return { revokedCount: 0, jobClosed: Boolean(req.closeJob) };
    const { invoke } = await import("@tauri-apps/api/core");
    const { nowMs: _ignored, ...ipcReq } = req;
    return await invoke<RevokeGrantOutcome>("photo_read_grant_revoke", { req: ipcReq });
  },
};

type PhotoWindowGlobals = {
  __manutPhotoReadAdapter?: PhotoReadAdapter;
};

let overrideAdapter: PhotoReadAdapter | null = null;

/** Selects the active photo-read enforcement adapter: test override, synthetic E2E window fixture, or Tauri Rust shell. */
export function getPhotoReadAdapter(): PhotoReadAdapter {
  if (overrideAdapter) return overrideAdapter;
  if (!inTauri() && typeof window !== "undefined") {
    const mock = (window as unknown as PhotoWindowGlobals).__manutPhotoReadAdapter;
    if (mock) return mock;
  }
  return tauriPhotoReadAdapter;
}

/** Tests only: install or clear a controlled adapter in place of the Tauri shell. */
export function setPhotoReadAdapterForTest(adapter: PhotoReadAdapter | null): void {
  overrideAdapter = adapter;
}

export interface SyntheticPhotoAdapter extends PhotoReadAdapter {
  /** Number of actual folder reads performed (must stay 0 after defer/reopen/decline and <= 1 across simultaneous clients). */
  readonly stats: { readCount: number; previewCount: number; issueCount: number };
  setSupported(supported: boolean): void;
  renameFolder(oldPath: string, newPath: string): void;
  markSymlink(folderPath: string, isSymlink: boolean): void;
}

/** Controlled synthetic fixture adapter matching the Rust `PhotoReadGrantStore` invariants for Vitest and Playwright E2E. */
export function createSyntheticPhotoReadAdapter(opts: {
  readonly supported?: boolean;
  readonly folders?: Readonly<Record<string, readonly string[]>>;
  readonly now?: () => number;
} = {}): SyntheticPhotoAdapter {
  let supported = opts.supported ?? true;
  const now = opts.now ?? Date.now;
  const folderFiles = new Map<string, readonly string[]>(Object.entries(opts.folders ?? {}));
  const symlinkedFolders = new Set<string>();
  const closedJobs = new Set<string>();
  const usedRequests = new Set<string>();
  const grants = new Map<
    string,
    {
      grantId: string;
      jobId: string;
      revision: number;
      folderPath: string;
      folderLabel: string;
      expiresAtMs: number;
      state: "active" | "consumed" | "revoked" | "job_closed";
    }
  >();
  let seq = 1;
  const stats = { readCount: 0, previewCount: 0, issueCount: 0 };

  return {
    stats,
    setSupported(next: boolean) {
      supported = next;
    },
    renameFolder(oldPath: string, newPath: string) {
      const files = folderFiles.get(oldPath);
      folderFiles.delete(oldPath);
      if (files) folderFiles.set(newPath, files);
    },
    markSymlink(folderPath: string, isSymlink: boolean) {
      if (isSymlink) symlinkedFolders.add(folderPath);
      else symlinkedFolders.delete(folderPath);
    },
    async capability() {
      return supported
        ? { supported: true, reason: "synthetic_atomic_single_use", maxDurationMs: MAX_PHOTO_GRANT_DURATION_MS }
        : UNSUPPORTED_CAPABILITY;
    },
    async issueGrant(req) {
      if (!supported) throw new Error("unsupported_platform");
      if (req.operation !== PHOTO_READ_OPERATION) throw new Error("wrong_operation");
      const at = req.nowMs ?? now();
      if (req.expiresAtMs <= at) throw new Error("expired");
      if (req.expiresAtMs - at > MAX_PHOTO_GRANT_DURATION_MS) throw new Error("duration_too_long");
      if (!isAbsolutePath(req.folderPath)) throw new Error("invalid_folder");
      if (symlinkedFolders.has(req.folderPath)) throw new Error("symlink_not_allowed");
      if (!folderFiles.has(req.folderPath)) throw new Error("target_missing");
      if (closedJobs.has(req.jobId)) throw new Error("job_closed");
      if (usedRequests.has(req.requestId)) throw new Error("duplicate_request");
      usedRequests.add(req.requestId);
      stats.issueCount += 1;
      const grantId = `syn-prg-${seq++}`;
      const label = safeFolderLabel(req.folderPath);
      grants.set(grantId, {
        grantId,
        jobId: req.jobId,
        revision: req.revision,
        folderPath: req.folderPath,
        folderLabel: label,
        expiresAtMs: req.expiresAtMs,
        state: "active",
      });
      return {
        grantId,
        jobId: req.jobId,
        requestId: req.requestId,
        revision: req.revision,
        folderLabel: label,
        operation: PHOTO_READ_OPERATION,
        expiresAtMs: req.expiresAtMs,
      };
    },
    async consumeGrant(req) {
      if (!supported) throw new Error("unsupported_platform");
      if (req.operation !== PHOTO_READ_OPERATION) throw new Error("wrong_operation");
      if (closedJobs.has(req.jobId)) throw new Error("job_closed");
      const g = grants.get(req.grantId);
      if (!g) throw new Error("unknown_grant");
      if (g.state === "consumed") throw new Error("already_consumed");
      if (g.state === "job_closed") throw new Error("job_closed");
      if (g.state === "revoked") throw new Error("access_revoked");
      if (g.jobId !== req.jobId) throw new Error("wrong_job");
      if (g.revision !== req.revision) throw new Error("revision_mismatch");
      const at = req.nowMs ?? now();
      if (at >= g.expiresAtMs) {
        g.state = "revoked";
        throw new Error("expired");
      }
      if (symlinkedFolders.has(req.folderPath)) throw new Error("symlink_not_allowed");
      if (req.folderPath !== g.folderPath || !folderFiles.has(req.folderPath)) throw new Error("target_changed");
      // Atomic single-use transition before reading fixture entries.
      g.state = "consumed";
      stats.readCount += 1;
      const names = [...(folderFiles.get(req.folderPath) ?? [])].filter((f) =>
        /\.(jpg|jpeg|png|webp|heic|heif|gif)$/i.test(f),
      );
      return {
        grantId: g.grantId,
        jobId: g.jobId,
        folderLabel: g.folderLabel,
        operation: PHOTO_READ_OPERATION,
        filesInspected: names.length,
        photoNames: names.sort(),
        totalBytes: names.length * 1024,
        skippedSymlinks: 0,
        readAtMs: at,
        singleUseConsumed: true,
      };
    },
    async revoke(req) {
      let revokedCount = 0;
      const jobClosed = Boolean(req.closeJob && req.jobId);
      if (jobClosed && req.jobId) closedJobs.add(req.jobId);
      for (const g of grants.values()) {
        if (g.state !== "active") continue;
        const matchGrant = req.grantId !== undefined && g.grantId === req.grantId;
        const matchJob = req.jobId !== undefined && g.jobId === req.jobId;
        if (req.revokeAll || matchGrant || matchJob) {
          g.state = jobClosed && matchJob ? "job_closed" : "revoked";
          revokedCount += 1;
        }
      }
      return { revokedCount, jobClosed };
    },
  };
}

// ---- Shared per-request approval-core settlement state (prevents cross-surface Decline/Allow splits, #1161) ---------

export const MAX_SHARED_RECORDS = 256;
const sharedRecords = new Map<string, ApprovalRecord>();

function saveSharedRecord(requestId: string, record: ApprovalRecord): void {
  sharedRecords.delete(requestId);
  sharedRecords.set(requestId, record);
  while (sharedRecords.size > MAX_SHARED_RECORDS) {
    const oldest = sharedRecords.keys().next().value;
    if (oldest === undefined) break;
    sharedRecords.delete(oldest);
  }
}

/** Clears shared in-memory approval-core records for photo-read requests (called on sign-out, draftGen, and tests). */
export function clearPhotoReadSessions(): void {
  sharedRecords.clear();
}

// ---- approval-core backed single-use photo-read session -------------------------------------------------------------

export class PhotoReadGrantSession {
  private record: ApprovalRecord;
  private deferredFlag = false;
  private settling = false;
  private activeGrantId: string | null = null;
  private jobClosedFlag = false;
  private revokedFlag = false;

  constructor(
    readonly ask: PhotoReadAsk,
    private readonly adapter: PhotoReadAdapter = getPhotoReadAdapter(),
    private readonly now: () => number = Date.now,
  ) {
    const existing = sharedRecords.get(ask.requestId);
    if (existing) {
      this.record = existing;
      return;
    }
    const opened = openTransition(
      undefined,
      {
        id: ask.requestId,
        // Device filesystem access is strictly owner-only in approval-core (`mayDecide("owner", "command") === true`, helpers refused).
        kind: "command",
        expiresAt: ask.expiresAt,
        options: [
          { id: "allow_once", label: "Allow one read", effect: "approve" },
          { id: "decline", label: "Decline", effect: "decline" },
        ],
        detail: {
          jobId: ask.jobId,
          operation: ask.operation,
          folderLabel: ask.folderName,
          durationMs: ask.durationMs,
        },
      },
      ask.createdAt,
    );
    if (!opened.result.ok || !opened.next) {
      throw new Error(`Invalid photo read ask: ${opened.result.ok ? "missing_record" : opened.result.refused}`);
    }
    // Preserve incoming ask revision (supports revised requests without mutating prior revisions).
    this.record =
      ask.revision > 1
        ? { status: "pending", request: { ...opened.result.request, revision: ask.revision } }
        : opened.next;
    saveSharedRecord(ask.requestId, this.record);
  }

  private currentRecord(): ApprovalRecord {
    const shared = sharedRecords.get(this.ask.requestId);
    if (shared && shared.status !== "pending") {
      this.record = shared;
    }
    return this.record;
  }

  get approvalRecord(): ApprovalRecord {
    return this.currentRecord();
  }

  get deferred(): boolean {
    return this.deferredFlag;
  }

  get grantId(): string | null {
    return this.activeGrantId;
  }

  /** Defers the decision without touching approval-core or filesystem: 0 reads, 0 previews. */
  defer(): void {
    if (this.currentRecord().status !== "pending") return;
    this.deferredFlag = true;
  }

  /** Reopens the deferred ask on the exact same pending approval-core record and revision. */
  reopen(): void {
    if (this.currentRecord().status !== "pending") return;
    this.deferredFlag = false;
  }

  /** Settles Decline once through approval-core: 0 files read, 0 previews, future asks need a new decision. */
  decline(actor: PhotoReadActor): PhotoDecisionResult {
    if (!actor.authorized || !mayDecide(actor.role, "command")) {
      return { ok: false, reason: "not_permitted" };
    }
    const at = this.now();
    const res = decideTransition(
      this.currentRecord(),
      {
        requestId: this.ask.requestId,
        optionId: "decline",
        seenRevision: this.ask.revision,
        decidedBy: actor.id,
        role: actor.role,
      },
      { running: {}, now: at },
    );
    if (!res.result.ok || !res.next) {
      const refused = res.result.ok ? "already_decided" : res.result.refused;
      return { ok: false, reason: refused === "expired" ? "expired" : refused === "changed" ? "changed" : "already_decided" };
    }
    this.record = res.next;
    saveSharedRecord(this.ask.requestId, res.next);
    this.deferredFlag = false;
    recordPhotoReadHistory({
      id: `photo:${this.ask.requestId}:declined`,
      at: Math.floor(at / 1000),
      shopId: this.ask.shopId ?? "",
      jobId: this.ask.jobId,
      member: this.ask.member,
      folderLabel: this.ask.folderName,
      operation: PHOTO_READ_OPERATION,
      outcome: "declined",
      filesInspected: 0,
      singleUseEnded: true,
    });
    return { ok: true, kind: "declined" };
  }

  /** Settles Allow once via approval-core and atomically executes at most one scoped folder read. */
  async allowOnce(actor: PhotoReadActor): Promise<PhotoDecisionResult> {
    if (this.settling) {
      return { ok: false, reason: "already_decided" };
    }
    if (!actor.authorized || !mayDecide(actor.role, "command")) {
      return { ok: false, reason: "not_permitted" };
    }
    if (this.jobClosedFlag) return { ok: false, reason: "job_closed" };
    if (this.revokedFlag) return { ok: false, reason: "access_revoked" };

    this.settling = true;
    try {
      const cap = await this.adapter.capability();
      if (!cap.supported) {
        return { ok: false, reason: "unsupported_platform" };
      }
      const at = this.now();
      if (at >= this.ask.expiresAt) {
        recordPhotoReadHistory({
          id: `photo:${this.ask.requestId}:expired`,
          at: Math.floor(at / 1000),
          shopId: this.ask.shopId ?? "",
          jobId: this.ask.jobId,
          member: this.ask.member,
          folderLabel: this.ask.folderName,
          operation: PHOTO_READ_OPERATION,
          outcome: "expired",
          filesInspected: 0,
          singleUseEnded: true,
        });
        return { ok: false, reason: "expired" };
      }

      const settled = decideTransition(
        this.currentRecord(),
        {
          requestId: this.ask.requestId,
          optionId: "allow_once",
          seenRevision: this.ask.revision,
          decidedBy: actor.id,
          role: actor.role,
        },
        { running: {}, now: at },
      );
      if (!settled.result.ok || !settled.next) {
        const refused = settled.result.ok ? "already_decided" : settled.result.refused;
        return {
          ok: false,
          reason:
            refused === "expired"
              ? "expired"
              : refused === "changed"
                ? "changed"
                : refused === "not_permitted"
                  ? "not_permitted"
                  : "already_decided",
        };
      }
      this.record = settled.next;
      saveSharedRecord(this.ask.requestId, settled.next);
      this.deferredFlag = false;

      const issued = await this.adapter.issueGrant({
        jobId: this.ask.jobId,
        requestId: this.ask.requestId,
        revision: this.ask.revision,
        folderPath: this.ask.folderPath,
        operation: PHOTO_READ_OPERATION,
        member: this.ask.member,
        purpose: this.ask.purpose,
        expiresAtMs: this.ask.expiresAt,
        nowMs: at,
      });
      this.activeGrantId = issued.grantId;

      const outcome = await this.adapter.consumeGrant({
        grantId: issued.grantId,
        jobId: this.ask.jobId,
        revision: this.ask.revision,
        folderPath: this.ask.folderPath,
        operation: PHOTO_READ_OPERATION,
        nowMs: this.now(),
      });

      recordPhotoReadHistory({
        id: `photo:${this.ask.requestId}:read`,
        at: Math.floor(outcome.readAtMs / 1000),
        shopId: this.ask.shopId ?? "",
        jobId: this.ask.jobId,
        member: this.ask.member,
        folderLabel: outcome.folderLabel,
        operation: PHOTO_READ_OPERATION,
        outcome: "read_once",
        filesInspected: outcome.filesInspected,
        singleUseEnded: true,
      });
      return { ok: true, kind: "read_once", outcome };
    } catch (err) {
      const reason = normalizeReason(err);
      recordPhotoReadHistory({
        id: `photo:${this.ask.requestId}:${reason}`,
        at: Math.floor(this.now() / 1000),
        shopId: this.ask.shopId ?? "",
        jobId: this.ask.jobId,
        member: this.ask.member,
        folderLabel: this.ask.folderName,
        operation: PHOTO_READ_OPERATION,
        outcome: reason === "expired" ? "expired" : reason === "job_closed" || reason === "access_revoked" ? "revoked" : "refused",
        filesInspected: 0,
        singleUseEnded: true,
      });
      return { ok: false, reason };
    } finally {
      this.settling = false;
    }
  }

  /** Closes the job, immediately ending any active grant at the adapter boundary. */
  async closeJob(): Promise<RevokeGrantOutcome> {
    this.jobClosedFlag = true;
    const out = await this.adapter.revoke({
      jobId: this.ask.jobId,
      closeJob: true,
      nowMs: this.now(),
    });
    if (out.revokedCount > 0) {
      recordPhotoReadHistory({
        id: `photo:${this.ask.requestId}:closed`,
        at: Math.floor(this.now() / 1000),
        shopId: this.ask.shopId ?? "",
        jobId: this.ask.jobId,
        member: this.ask.member,
        folderLabel: this.ask.folderName,
        operation: PHOTO_READ_OPERATION,
        outcome: "revoked",
        filesInspected: 0,
        singleUseEnded: true,
      });
    }
    return out;
  }

  /** Revokes access immediately, ending any active grant at the adapter boundary. */
  async revokeAccess(): Promise<RevokeGrantOutcome> {
    this.revokedFlag = true;
    const out = await this.adapter.revoke({
      ...(this.activeGrantId ? { grantId: this.activeGrantId } : {}),
      jobId: this.ask.jobId,
      revokeAll: true,
      nowMs: this.now(),
    });
    if (out.revokedCount > 0) {
      recordPhotoReadHistory({
        id: `photo:${this.ask.requestId}:revoked`,
        at: Math.floor(this.now() / 1000),
        shopId: this.ask.shopId ?? "",
        jobId: this.ask.jobId,
        member: this.ask.member,
        folderLabel: this.ask.folderName,
        operation: PHOTO_READ_OPERATION,
        outcome: "revoked",
        filesInspected: 0,
        singleUseEnded: true,
      });
    }
    return out;
  }
}

// ---- Bounded minimal-metadata photo-read history ledger (in-memory only, wiped on sign-out / draftGen) -------------

const historyEntries: PhotoReadHistoryEntry[] = [];
const historyListeners = new Set<() => void>();
let historyVersion = 0;

function emitHistory(): void {
  historyVersion += 1;
  for (const fn of historyListeners) fn();
}

/** Monotonic snapshot version for React `useSyncExternalStore` subscribers. */
export function photoReadHistoryVersion(): number {
  return historyVersion;
}

export function subscribePhotoReadHistory(listener: () => void): () => void {
  historyListeners.add(listener);
  return () => {
    historyListeners.delete(listener);
  };
}

export function recordPhotoReadHistory(entry: PhotoReadHistoryEntry): void {
  const sanitized: PhotoReadHistoryEntry = {
    ...entry,
    folderLabel: safeFolderLabel(entry.folderLabel),
    member: revealHidden(maskSecrets(entry.member)),
    singleUseEnded: true,
  };
  const idx = historyEntries.findIndex((e) => e.id === sanitized.id);
  if (idx >= 0) historyEntries.splice(idx, 1);
  historyEntries.unshift(sanitized);
  if (historyEntries.length > MAX_PHOTO_HISTORY) {
    historyEntries.length = MAX_PHOTO_HISTORY;
  }
  emitHistory();
}

export function listPhotoReadHistory(shopId?: string | null): readonly PhotoReadHistoryEntry[] {
  if (!shopId) return [...historyEntries];
  return historyEntries.filter((e) => e.shopId === "" || e.shopId === shopId);
}

export function clearPhotoReadHistory(): void {
  if (historyEntries.length === 0) return;
  historyEntries.length = 0;
  emitHistory();
}

/** Converts minimal-metadata photo-read records into ActivityPage events (zero raw images, zero full paths, never background). */
export function photoReadHistoryToActivityEvents(entries: readonly PhotoReadHistoryEntry[]): ActivityEvent[] {
  return entries.map((e) => {
    const title =
      e.outcome === "read_once"
        ? t("folderPerm.photo.actReadTitle", { member: e.member, count: e.filesInspected, folder: e.folderLabel })
        : e.outcome === "declined"
          ? t("folderPerm.photo.actDeclinedTitle", { member: e.member, folder: e.folderLabel })
          : t("folderPerm.photo.actEndedTitle", { member: e.member, folder: e.folderLabel });
    const approval =
      e.outcome === "read_once"
        ? t("folderPerm.photo.actApprovalOwner")
        : e.outcome === "declined"
          ? t("folderPerm.photo.actApprovalDeclined")
          : t("folderPerm.photo.actApprovalEnded");
    const status = e.outcome === "read_once" ? "checked" : e.outcome === "declined" ? "used" : "failed";
    return {
      id: e.id,
      at: e.at,
      who: e.member,
      kind: "settings",
      title,
      item: e.folderLabel,
      job: e.jobId,
      approval,
      status,
      where: e.folderLabel,
      undo: t("folderPerm.photo.actUndo"),
      note: t("folderPerm.photo.actScope"),
      text: null,
    };
  });
}

onDraftGen(() => {
  clearPhotoReadHistory();
  clearPhotoReadSessions();
  void getPhotoReadAdapter().revoke({ revokeAll: true }).catch(() => undefined);
});

onForgetShop(() => {
  clearPhotoReadHistory();
  clearPhotoReadSessions();
  void getPhotoReadAdapter().revoke({ revokeAll: true }).catch(() => undefined);
});
