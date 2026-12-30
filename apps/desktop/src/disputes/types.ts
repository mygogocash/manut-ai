// Shared types for seller dispute cases (item 390, S4) and evidence packs + Thai statements (item 391, S5),
// mirroring `apps/desktop/src-tauri/src/disputes.rs` and `dispute_evidence.rs`.
// Deliberately contains no fields for buyer name, phone number, address, thumbnails, original source filenames, or paths.

export const MARKETPLACES = ["shopee", "lazada", "tiktok_shop"] as const;
export type Marketplace = (typeof MARKETPLACES)[number];

export const DISPUTE_REASONS = [
  "wrong_item",
  "empty_or_incomplete",
  "used_or_damaged",
  "missing_item",
  "counterfeit_claim",
  "never_arrived",
  "carrier_no_pickup",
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

export const DISPUTE_OUTCOMES = ["open", "sent_waiting", "won", "lost", "partly", "not_sent"] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

export const REMINDER_BUCKETS = ["now", "24h", "6h"] as const;
export type ReminderBucket = (typeof REMINDER_BUCKETS)[number];

export const EVIDENCE_SLOTS = [
  "packing_item_label",
  "return_parcel_outside_label",
  "returned_item",
  "unboxing_clip",
  "parcel_weight",
  "packing_evidence",
  "damage_photos",
  "return_parcel_outside",
  "packing_clip",
  "sent_weight",
  "invoice_or_dealer",
  "tracking_status",
  "pickup_wait_photo",
] as const;
export type EvidenceSlot = (typeof EVIDENCE_SLOTS)[number];

export const FACT_IDS = [
  // wrong_item
  "packed_correct_item_before_ship",
  "label_matches_order_on_pack",
  "returned_parcel_label_checked",
  "returned_item_differs_from_sent",
  // empty_or_incomplete
  "parcel_outer_checked_before_open",
  "recorded_unbroken_unboxing",
  "parcel_empty_or_missing_parts",
  "weight_differs_from_sent",
  "packed_complete_before_ship",
  // used_or_damaged
  "item_intact_new_before_ship",
  "parcel_outer_checked_on_return",
  "returned_item_shows_use_or_damage",
  // missing_item
  "packed_all_items_on_clip",
  "sent_weight_matches_full_order",
  // counterfeit_claim
  "item_sourced_from_authorized_supplier",
  "purchase_docs_attached",
  // never_arrived
  "return_parcel_not_delivered",
  "tracking_status_captured",
  // carrier_no_pickup (item 406)
  "parcels_ready_at_pickup_time",
  "carrier_did_not_arrive_pickup",
] as const;
export type FactId = (typeof FACT_IDS)[number];

export interface EvidenceFile {
  id: string;
  slot: EvidenceSlot;
  storedName: string;
  sizeBytes: number;
  sha256: string;
  durationSec: number | null;
  addedAt: string;
}

export interface FactValues {
  sentWeightGrams?: number | null;
  receivedWeightGrams?: number | null;
  expectedQty?: number | null;
  receivedQty?: number | null;
}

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
  evidence?: EvidenceFile[];
  tickedFacts?: FactId[];
  factValues?: FactValues;
  retentionDismissedAt?: string | null;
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
  tickedFacts?: FactId[];
  factValues?: FactValues;
  retentionDismissedAt?: string | null;
}

export type PickEvidenceResult =
  | { status: "cancelled" }
  | { status: "added"; case: DisputeCase; file: EvidenceFile };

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
