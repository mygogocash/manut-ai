import type { drafts as en } from "../en/drafts";

export const drafts: Record<keyof typeof en, string> = {
  "drafts.title": "ร่าง",
  "drafts.count": "{n} จาก {max}",
  "drafts.backTo": "นำกลับไปใส่ใน {place}",
  "drafts.move": "ย้ายไปที่",
  "drafts.moveOf": "ย้าย “{words}” ไปที่",
  "drafts.onlyFiles": "มีแต่ไฟล์",
  "drafts.delete": "ลบ",
  "drafts.deleteOf": "ลบร่าง “{words}”",
  "drafts.letGo": "ร่างเก็บได้ {max} รายการ อันเก่าสุดเลยถูกลบออก: {words}",
  "drafts.undo": "เลิกทำ",
  "drafts.home": "หน้าแรก",
  "drafts.toHome": "ช่องพิมพ์หน้าแรก เป็นแชตใหม่",
  "drafts.toChat": "แชตของ {name}",
  "drafts.toProject": "{name} แชตโค้ด",
  "drafts.file": "1 ไฟล์",
  "drafts.files": "{n} ไฟล์",
  "drafts.from": "จาก {place}",
};
