// Deterministic Thai dispute statement builder filled strictly from ticked facts and attached files (item 391, S5).
//
// Rules:
// - Every sentence points to a ticked fact or an attached evidence file.
// - A fact nobody ticked CANNOT appear in the statement.
// - Purely factual: describes what was observed and recorded, accuses nobody, and uses no Thai polite particles.
// - Never copies `orderNumber`, `notes`, original source filenames, or filesystem paths into the statement so a case
//   field holding markup or prompt-injection instructions changes nothing in the statement.
import { formatFileSize } from "./evidence";
import type { DisputeCase, DisputeReason, EvidenceFile, EvidenceSlot, FactId, FactValues } from "./types";

export type FactNumericField = "sentWeightGrams" | "receivedWeightGrams" | "expectedQty" | "receivedQty";

export interface FactSpec {
  readonly id: FactId;
  readonly reason: DisputeReason;
  /** Optional integer measurement fields shown only when this fact is ticked. */
  readonly numericFields?: readonly FactNumericField[];
  /** Render one neutral Thai sentence for this fact (no polite particles, no accusations). */
  readonly thaiSentence: (values: FactValues) => string;
}

/** Closed list of factual Thai sentence templates per reason. */
export const REASON_FACTS: Readonly<Record<DisputeReason, readonly FactSpec[]>> = {
  wrong_item: [
    {
      id: "packed_correct_item_before_ship",
      reason: "wrong_item",
      thaiSentence: () => "ก่อนจัดส่ง สินค้าที่บรรจุลงกล่องตรงตามรายการคำสั่งซื้อ",
    },
    {
      id: "label_matches_order_on_pack",
      reason: "wrong_item",
      thaiSentence: () => "ใบปะหน้าพัสดุขณะแพ็กสินค้าตรงกับคำสั่งซื้อที่จัดส่ง",
    },
    {
      id: "returned_parcel_label_checked",
      reason: "wrong_item",
      thaiSentence: () => "ตรวจสอบสภาพภายนอกและใบปะหน้าพัสดุที่ส่งคืนแล้ว",
    },
    {
      id: "returned_item_differs_from_sent",
      reason: "wrong_item",
      thaiSentence: () => "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
    },
  ],
  empty_or_incomplete: [
    {
      id: "parcel_outer_checked_before_open",
      reason: "empty_or_incomplete",
      thaiSentence: () => "ตรวจสอบสภาพภายนอกพัสดุคืนและใบปะหน้าก่อนเปิดกล่องแล้ว",
    },
    {
      id: "recorded_unbroken_unboxing",
      reason: "empty_or_incomplete",
      thaiSentence: () => "บันทึกคลิปวิดีโอขณะเปิดพัสดุคืนแบบต่อเนื่องไม่ตัดต่อ",
    },
    {
      id: "parcel_empty_or_missing_parts",
      reason: "empty_or_incomplete",
      numericFields: ["expectedQty", "receivedQty"],
      thaiSentence: (v) => {
        if (validPos(v.expectedQty) && validNonNeg(v.receivedQty)) {
          return `เมื่อเปิดพัสดุคืนพบสินค้า ${v.receivedQty} ชิ้น จากที่จัดส่งไป ${v.expectedQty} ชิ้น`;
        }
        return "เมื่อเปิดพัสดุคืนพบว่ากล่องเปล่าหรือสินค้าไม่ครบตามรายการที่จัดส่ง";
      },
    },
    {
      id: "weight_differs_from_sent",
      reason: "empty_or_incomplete",
      numericFields: ["sentWeightGrams", "receivedWeightGrams"],
      thaiSentence: (v) => {
        if (validPos(v.sentWeightGrams) && validNonNeg(v.receivedWeightGrams)) {
          return `น้ำหนักพัสดุตอนจัดส่ง ${v.sentWeightGrams} กรัม และน้ำหนักพัสดุที่ได้รับคืน ${v.receivedWeightGrams} กรัม`;
        }
        return "น้ำหนักพัสดุที่ได้รับคืนแตกต่างจากน้ำหนักขณะจัดส่ง";
      },
    },
    {
      id: "packed_complete_before_ship",
      reason: "empty_or_incomplete",
      thaiSentence: () => "มีหลักฐานขณะแพ็กสินค้าครบถ้วนก่อนจัดส่ง",
    },
  ],
  used_or_damaged: [
    {
      id: "item_intact_new_before_ship",
      reason: "used_or_damaged",
      thaiSentence: () => "สินค้าก่อนจัดส่งอยู่ในสภาพสมบูรณ์และยังไม่ผ่านการใช้งาน",
    },
    {
      id: "parcel_outer_checked_on_return",
      reason: "used_or_damaged",
      thaiSentence: () => "ตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
    },
    {
      id: "returned_item_shows_use_or_damage",
      reason: "used_or_damaged",
      thaiSentence: () => "สินค้าที่ได้รับคืนมีร่องรอยการใช้งานหรือความเสียหายตามภาพแนบ",
    },
  ],
  missing_item: [
    {
      id: "packed_all_items_on_clip",
      reason: "missing_item",
      numericFields: ["expectedQty"],
      thaiSentence: (v) => {
        if (validPos(v.expectedQty)) {
          return `คลิปขณะแพ็กสินค้าแสดงการบรรจุสินค้าครบ ${v.expectedQty} ชิ้นก่อนปิดผนึกกล่อง`;
        }
        return "คลิปขณะแพ็กสินค้าแสดงการบรรจุสินค้าครบทุกรายการก่อนปิดผนึกกล่อง";
      },
    },
    {
      id: "sent_weight_matches_full_order",
      reason: "missing_item",
      numericFields: ["sentWeightGrams"],
      thaiSentence: (v) => {
        if (validPos(v.sentWeightGrams)) {
          return `น้ำหนักพัสดุขณะจัดส่งอยู่ที่ ${v.sentWeightGrams} กรัม ตรงกับจำนวนสินค้าครบชุด`;
        }
        return "น้ำหนักพัสดุขณะจัดส่งตรงกับจำนวนสินค้าครบชุดตามคำสั่งซื้อ";
      },
    },
  ],
  counterfeit_claim: [
    {
      id: "item_sourced_from_authorized_supplier",
      reason: "counterfeit_claim",
      thaiSentence: () => "สินค้าดังกล่าวจัดซื้อจากผู้จัดจำหน่ายหรือตัวแทนจำหน่ายที่มีเอกสารยืนยันแหล่งที่มา",
    },
    {
      id: "purchase_docs_attached",
      reason: "counterfeit_claim",
      thaiSentence: () => "แนบใบกำกับภาษี ใบเสร็จซื้อสินค้า หรือเอกสารจากตัวแทนจำหน่ายเพื่อประกอบการตรวจสอบ",
    },
  ],
  never_arrived: [
    {
      id: "return_parcel_not_delivered",
      reason: "never_arrived",
      thaiSentence: () => "ตรวจสอบสถานะการจัดส่งแล้ว พัสดุส่งคืนยังไม่ถูกนำส่งถึงผู้ขาย",
    },
    {
      id: "tracking_status_captured",
      reason: "never_arrived",
      thaiSentence: () => "แนบภาพหน้าจอสถานะการติดตามพัสดุส่งคืนล่าสุดจากระบบขนส่ง",
    },
  ],
  carrier_no_pickup: [
    {
      id: "parcels_ready_at_pickup_time",
      reason: "carrier_no_pickup",
      thaiSentence: () => "พัสดุแพ็กพร้อมส่งมอบครบตามนัดรับสินค้าในวันและเวลาที่กำหนด",
    },
    {
      id: "carrier_did_not_arrive_pickup",
      reason: "carrier_no_pickup",
      thaiSentence: () => "ขนส่งไม่ได้เข้ารับพัสดุตามเวลานัดหมาย",
    },
  ],
};

/** Neutral Thai descriptions of each evidence slot (never asserts unticked facts or claims a file proves anything). */
export const THAI_SLOT_LABEL: Readonly<Record<EvidenceSlot, string>> = {
  packing_item_label: "ภาพหรือคลิปขณะแพ็กสินค้าพร้อมใบปะหน้า",
  return_parcel_outside_label: "ภาพภายนอกพัสดุส่งคืนพร้อมใบปะหน้า",
  returned_item: "ภาพสินค้าที่ได้รับคืน",
  unboxing_clip: "คลิปวิดีโอขณะเปิดพัสดุคืน",
  parcel_weight: "ภาพหรือข้อมูลน้ำหนักพัสดุ",
  packing_evidence: "หลักฐานขณะแพ็กสินค้าก่อนจัดส่ง",
  damage_photos: "ภาพสภาพสินค้าที่ได้รับคืน",
  return_parcel_outside: "ภาพภายนอกพัสดุที่ส่งคืน",
  packing_clip: "คลิปขณะแพ็กสินค้าก่อนจัดส่ง",
  sent_weight: "ข้อมูลน้ำหนักพัสดุตอนจัดส่ง",
  invoice_or_dealer: "ใบกำกับภาษี ใบเสร็จซื้อสินค้า หรือเอกสารตัวแทนจำหน่าย",
  tracking_status: "ภาพสถานะการติดตามพัสดุส่งคืน",
  pickup_wait_photo: "ภาพพัสดุที่แพ็กรอรับตามเวลานัดรับสินค้า",
};

/** Facts whose Thai sentence mentions attaching a file, used to show a gentle non-blocking warning when 0 files are attached. */
export const ATTACHMENT_MENTION_FACTS: ReadonlySet<FactId> = new Set<FactId>([
  "returned_item_shows_use_or_damage",
  "purchase_docs_attached",
  "tracking_status_captured",
]);

function validPos(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0;
}

function validNonNeg(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

function thaiEvidenceLine(ev: EvidenceFile, index: number): string {
  const label = THAI_SLOT_LABEL[ev.slot];
  const size = formatFileSize(ev.sizeBytes);
  const dur = ev.durationSec !== null ? `, ความยาว ${ev.durationSec} วินาที` : "";
  // Reference only the neutral slot label, ordinal index, size, and clip duration, never original filename, path, or order number.
  return `แนบหลักฐานที่ ${index + 1}: ${label} (ขนาด ${size}${dur})`;
}

export interface BuiltStatement {
  readonly text: string;
  readonly factSentences: readonly string[];
  readonly fileSentences: readonly string[];
  readonly hasContent: boolean;
}

const SAFE_BANGKOK_TS = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?$/;

function formatPickupTimeThai(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const m = SAFE_BANGKOK_TS.exec(raw.trim());
  if (!m) return null;
  return m[2] ? `${m[1]} ${m[2]} น.` : m[1]!;
}

/**
 * Build the deterministic Thai statement strictly from ticked facts belonging to `item.reason` and attached evidence
 * files. Every sentence maps to a ticked fact or an attached file; unticked facts never appear; `orderNumber` and
 * `notes` are never interpolated so markup/prompt-injection in case fields cannot alter the statement.
 */
export function buildThaiStatement(
  item: Pick<DisputeCase, "reason" | "tickedFacts" | "factValues" | "evidence"> & {
    readonly requestAt?: string | null;
  },
): BuiltStatement {
  const ticked = new Set<FactId>(item.tickedFacts ?? []);
  const values: FactValues = item.factValues ?? {};
  const specs = REASON_FACTS[item.reason];

  const factSentences: string[] = [];
  for (const spec of specs) {
    if (!ticked.has(spec.id)) continue;
    if (spec.id === "carrier_did_not_arrive_pickup") {
      const when = formatPickupTimeThai(item.requestAt);
      factSentences.push(
        when ? `ขนส่งไม่ได้เข้ารับพัสดุตามเวลานัดหมาย (${when})` : spec.thaiSentence(values),
      );
      continue;
    }
    factSentences.push(spec.thaiSentence(values));
  }

  const evidence = item.evidence ?? [];
  const fileSentences = evidence.map((ev, i) => thaiEvidenceLine(ev, i));

  const lines = [...factSentences, ...fileSentences];
  return {
    text: lines.join("\n"),
    factSentences,
    fileSentences,
    hasContent: lines.length > 0,
  };
}
