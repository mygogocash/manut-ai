import type { later as en } from "../en/later";

export const later: Record<keyof typeof en, string> = {
  "later.title": "ข้อความที่รอโควตารีเซ็ต",
  "later.limit": "บัญชีนี้ใช้ครบโควตาจนถึง {when} กด Enter เพื่อส่งเลยก็ได้",
  "later.limitFiles": "บัญชีนี้ใช้ครบโควตาจนถึง {when} ข้อความที่มีไฟล์แนบตั้งรอส่งไม่ได้",
  "later.sendAt": "ส่งตอน {when}",
  "later.waiting": "รอส่งตอน {when}:",
  "later.waitingReady": "รอบัญชีกลับมาพร้อมใช้งานอีกครั้ง:",
  "later.late": "ข้อความนี้รออยู่ตั้งแต่ {since} ส่งเลยไหม",
  "later.lateOf": "ข้อความถึง {name} รออยู่ตั้งแต่ {since} ส่งเลยไหม",
  "later.sendNow": "ส่งเลย",
  "later.open": "เปิด",
  "later.cancel": "ยกเลิก",
  "later.aChat": "แชตหนึ่ง",
};
