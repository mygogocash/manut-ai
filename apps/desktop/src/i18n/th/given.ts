import type { given as en } from "../en/given";

export const given: Record<keyof typeof en, string> = {
  "given.to": "{lead} มอบงานนี้ให้ {who}",
  "given.working": "{who} กำลังทำอยู่",
  "given.asks": "{who} รอคำตอบจากคุณ",
  "given.drafted": "ร่างของ {who} พร้อมให้อ่านแล้ว",
  "given.done": "{who} ทำเสร็จแล้ว",
  "given.failed": "{who} ทำงานนี้ไม่สำเร็จ",
  "given.unconfirmed": "ยืนยันไม่ได้ว่าถูกส่งออกไปแล้วหรือยัง",
  "given.stopped": "หยุดแล้ว ไม่มีอะไรถูกส่งออกไป",
  "given.lost": "ตอนนี้ดูไม่ได้ว่า {who} กำลังทำอะไรอยู่",
  "given.pruned": "รายละเอียดงานที่เก่ากว่า 30 วันไม่ได้เก็บไว้แล้ว",
  "given.why": "ดูสาเหตุ",
};
