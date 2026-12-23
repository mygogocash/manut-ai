import type { note as en } from "../en/note";

export const note: Record<keyof typeof en, string> = {
  "note.approval": "{bot} รอคุณอนุมัติ",
  "note.mayHoldKey": "คำสั่งนี้อาจมีคีย์ เปิด Manut AI เพื่ออ่านดู",
  "note.question": "{bot} มีคำถาม",
  "note.error": "{bot} หยุดทำงานเพราะเกิดข้อผิดพลาด",
  "note.failed": "รอบนี้ทำงานไม่สำเร็จ",
  "note.session.ended": "{name} จบการทำงานแล้ว",
  "note.session.endedBody": "โปรแกรมทำงานเสร็จแล้ว",
  "note.session.failed": "{name} เริ่มทำงานไม่ได้",
  "note.session.bell": "{name} ต้องการให้คุณดู",
  "note.session.bellBody": "มีเสียงเตือนจากเทอร์มินัล",
  "note.waiting": "กำลังรอคุณอยู่",
  "note.watchMany": "{bot}: แจ้งเตือนที่เฝ้าดู {n} รายการ",
  "note.atShop": "{bot} ที่ {shop}",
};
