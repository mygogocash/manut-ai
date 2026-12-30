// Evidence pack checklist definitions, file size/duration formatting, and 90-day retention rule (item 391, S5).
//
// Rules:
// - Every reason maps strictly to the evidence slots listed in the S5 specification.
// - Missing checklist items are shown clearly as missing and NEVER block saving, generating, copying, or opening.
// - Check only that a file opens, its size, and a clip's length; NEVER claim a file proves anything.
// - 90 days after a case ends (`outcome !== "open"` and `outcomeAt` >= 90 days ago), ask the owner whether to delete
//   its evidence files (label photos hold buyer details); NEVER delete unasked.
import { DAY_MS } from "./deadlines";
import type { DisputeCase, DisputeReason, EvidenceFile, EvidenceSlot } from "./types";

export const MAX_EVIDENCE_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_EVIDENCE_CASE_BYTES = 250 * 1024 * 1024;
export const MAX_EVIDENCE_FILES_PER_CASE = 30;
export const MAX_ORDER_SLUG_LEN = 32;
export const RETENTION_DAYS = 90;
export const RETENTION_MS = RETENTION_DAYS * DAY_MS;

export const ALLOWED_EVIDENCE_EXTS = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
  "mp4",
  "mov",
  "webm",
  "m4v",
  "pdf",
] as const;

/** Exact evidence slots asked for per dispute reason (S5 table). */
export const REASON_CHECKLIST: Readonly<Record<DisputeReason, readonly EvidenceSlot[]>> = {
  wrong_item: ["packing_item_label", "return_parcel_outside_label", "returned_item"],
  empty_or_incomplete: ["return_parcel_outside_label", "unboxing_clip", "parcel_weight", "packing_evidence"],
  used_or_damaged: ["damage_photos", "packing_evidence", "return_parcel_outside"],
  missing_item: ["packing_clip", "sent_weight"],
  counterfeit_claim: ["invoice_or_dealer"],
  never_arrived: ["tracking_status"],
  carrier_no_pickup: ["pickup_wait_photo"],
};

export interface ChecklistSlotStatus {
  readonly slot: EvidenceSlot;
  readonly files: readonly EvidenceFile[];
  readonly missing: boolean;
}

export interface ChecklistProgress {
  readonly items: readonly ChecklistSlotStatus[];
  readonly extraFiles: readonly EvidenceFile[];
  readonly missingCount: number;
  readonly attachedCount: number;
  readonly totalSlots: number;
  readonly totalBytes: number;
}

/** Group attached evidence files against the required checklist for `reason`. Missing items never block anything. */
export function checklistProgress(reason: DisputeReason, evidence: readonly EvidenceFile[] | undefined): ChecklistProgress {
  const list = evidence ?? [];
  const slots = REASON_CHECKLIST[reason];
  const slotSet = new Set<EvidenceSlot>(slots);

  const items: ChecklistSlotStatus[] = slots.map((slot) => {
    const files = list.filter((f) => f.slot === slot);
    return { slot, files, missing: files.length === 0 };
  });
  const extraFiles = list.filter((f) => !slotSet.has(f.slot));
  const missingCount = items.filter((i) => i.missing).length;
  const totalBytes = list.reduce((acc, f) => acc + f.sizeBytes, 0);

  return {
    items,
    extraFiles,
    missingCount,
    attachedCount: list.length,
    totalSlots: slots.length,
    totalBytes,
  };
}

/**
 * Sanitize an order number identically to `dispute_evidence::sanitize_order_slug` in Rust so mock tests match the
 * shell's exact file naming behavior (no separators, no `..`, max 32 chars, `"order"` fallback).
 */
export function sanitizeOrderSlug(orderNumber: string): string {
  let out = "";
  let prevSep = true;
  for (const ch of orderNumber) {
    if (/[A-Za-z0-9]/.test(ch)) {
      if (out.length >= MAX_ORDER_SLUG_LEN) break;
      out += ch;
      prevSep = false;
    } else if (ch === "_") {
      if (out.length > 0 && !prevSep && out.length < MAX_ORDER_SLUG_LEN) {
        out += "_";
        prevSep = true;
      }
    } else if (!prevSep && out.length > 0 && out.length < MAX_ORDER_SLUG_LEN) {
      out += "-";
      prevSep = true;
    }
  }
  out = out.replace(/[-_]+$/, "");
  return out || "order";
}

/**
 * True when a closed case with attached evidence files is at least 90 days past its end date (`outcomeAt`) and the
 * owner has not already dismissed the deletion prompt. Asking only; never deletes files automatically.
 */
export function needsRetentionPrompt(c: DisputeCase, nowMs: number): boolean {
  if (c.outcome === "open" || c.outcome === "sent_waiting") return false;
  if (!c.evidence || c.evidence.length === 0) return false;
  if (!c.outcomeAt) return false;
  if (c.retentionDismissedAt) return false;
  const endedMs = Date.parse(c.outcomeAt);
  if (!Number.isFinite(endedMs)) return false;
  return nowMs - endedMs >= RETENTION_MS;
}

/** Human-readable byte size (`B`, `KB`, `MB`). */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Format clip length in seconds as `MM:SS` (or `H:MM:SS`). */
export function formatClipDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(rem)}` : `${mins}:${pad(rem)}`;
}
