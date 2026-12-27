// Shared types for seller dispute cases (item 390, S4), mirroring `apps/desktop/src-tauri/src/disputes.rs`.
// Deliberately contains no fields for buyer name, phone number, or address, and no filesystem paths.

export const MARKETPLACES = ["shopee", "lazada", "tiktok_shop"] as const;
export type Marketplace = (typeof MARKETPLACES)[number];

export const DISPUTE_REASONS = [
  "wrong_item",
  "empty_or_incomplete",
  "used_or_damaged",
  "missing_item",
  "counterfeit_claim",
  "never_arrived",
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const DISPUTE_STEPS = [
  "shopee_answer_request",
  "shopee_return_decision",
  "shopee_return_other_carrier",
  "shopee_return_never_came",
  "tiktok_answer_request",
  "tiktok_return_decision",
  "tiktok_appeal_early_refund",
  "lazada_answer_request",
  "lazada_return_decision",
  "lazada_add_evidence",
] as const;
export type DisputeStep = (typeof DISPUTE_STEPS)[number];

export const DISPUTE_OUTCOMES = ["open", "won", "lost", "partly", "not_sent"] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

export const REMINDER_BUCKETS = ["now", "24h", "6h"] as const;
export type ReminderBucket = (typeof REMINDER_BUCKETS)[number];

export interface RemindedState {
  deadlineIso: string | null;
  buckets: ReminderBucket[];
}

export interface DisputeCase {
  version: number;
  id: string;
  marketplace: Marketplace;
  step: DisputeStep;
  orderNumber: string;
  reason: DisputeReason;
  requestAt: string | null;
  noticeAt: string | null;
  refundAt: string | null;
  returnSentAt: string | null;
  returnArrivedAt: string | null;
  staffAskedAt: string | null;
  manualDeadline: string | null;
  outcome: DisputeOutcome;
  outcomeAt: string | null;
  /** Disputed or settled amount in integer satang (never a float). */
  amountSatang: number | null;
  notes: string;
  reminded: RemindedState;
  createdAt: string;
  updatedAt: string;
}

export interface DisputeCaseInput {
  id?: string;
  marketplace: Marketplace;
  step: DisputeStep;
  orderNumber: string;
  reason: DisputeReason;
  requestAt: string | null;
  noticeAt: string | null;
  refundAt: string | null;
  returnSentAt: string | null;
  returnArrivedAt: string | null;
  staffAskedAt: string | null;
  manualDeadline: string | null;
  outcome: DisputeOutcome;
  outcomeAt?: string | null;
  amountSatang: number | null;
  notes: string;
}

export interface DamagedCase {
  id: string;
  code: string;
  deletable: boolean;
}

export interface DisputeListResult {
  cases: DisputeCase[];
  damaged: DamagedCase[];
  truncated?: boolean;
  scanLimited?: boolean;
}

export type DisputeCallerRole = "owner" | "helper";
