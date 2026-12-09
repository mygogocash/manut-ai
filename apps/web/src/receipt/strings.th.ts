import type { ReceiptStrings } from "./strings";

/// The receipt page in Thai. A draft for the owner's native read (item 334): the flow's own Thai where it has a line
/// ("ใบเสร็จ", "ดาวน์โหลด PDF"), the words board's "โหลด … ไม่ได้" for an error, and Manut's voice: never ค่ะ or ครับ. Dates are
/// written 4 ธ.ค. 2026, with the Gregorian year, as the states board's Thai rules say ("Buddhist year only if the system asks"),
/// so the tag asks for the Gregorian calendar by name: a bare th-TH would write 2569.
export const th: ReceiptStrings = {
  locale: "th-TH-u-ca-gregory",
  practiceMode: "โหมดทดลอง หน้านี้ใช้ข้อมูลตัวอย่างและไม่สร้างไฟล์จริง",
  loading: "กำลังโหลดใบเสร็จ",
  title: "ใบเสร็จ",
  tagPaid: "ชำระแล้ว",
  tagPending: "รอดำเนินการ",
  tagRefunded: "คืนเงินแล้ว",
  tableLabel: "รายการที่ชำระ",
  domainLine: (domain, years) => `${domain} · ${years} ปี`,
  vatLine: "VAT 7% (รวมแล้ว)",
  totalLine: "ยอดรวม",
  refundedLine: (date) => `คืนเงินเมื่อ ${date}`,
  paidLine: (when) => `ชำระเมื่อ ${when}`,
  approvedBy: (name) => `อนุมัติโดย ${name}`,
  pendingNote: "การชำระเงินยังไม่เสร็จสมบูรณ์ จะมี PDF ให้เมื่อเสร็จแล้ว",
  download: "ดาวน์โหลด PDF",
  noFileInPractice: "โหมดทดลอง ไม่มีไฟล์ให้ดาวน์โหลดที่นี่",
  errorTitle: "โหลดใบเสร็จนี้ไม่ได้",
  errorBody: "เช็กการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง",
  tryAgain: "ลองอีกครั้ง",
  signInTitle: "เข้าสู่ระบบเพื่อดูใบเสร็จนี้",
  signInBody: "ใบเสร็จไม่เปิดเป็นสาธารณะ",
  signIn: "เข้าสู่ระบบ",
  subscriptionLine: "การสมัครใช้ Manut AI",
  billedToLine: (business) => `ลูกค้า: ${business}`,
  referenceLine: (reference) => `เลขอ้างอิง ${reference}`,
  notFoundTitle: "เปิดใบเสร็จนี้ไม่ได้",
  notFoundBody: "อาจไม่มีใบเสร็จนี้ หรือเป็นของเวิร์กสเปซที่คุณไม่ได้เป็นเจ้าของ เข้าสู่ระบบในฐานะเจ้าของเวิร์กสเปซนั้นเพื่อดู",
};
