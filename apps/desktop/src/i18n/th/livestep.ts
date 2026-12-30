import type { livestep as en } from "../en/livestep";

export const livestep: Record<keyof typeof en, string> = {
  "livestep.kind.check_permissions": "กำลังตรวจสิทธิ์",
  "livestep.kind.read_message": "กำลังอ่านข้อความลูกค้า",
  "livestep.kind.read_facts": "กำลังอ่านข้อมูลที่ยืนยันแล้ว",
  "livestep.kind.read_payments": "กำลังอ่านรายการชำระเงินที่บันทึกไว้",
  "livestep.kind.read_style": "กำลังอ่านรูปแบบการตอบ",
  "livestep.kind.call_model": "กำลังร่างข้อความ",
  "livestep.kind.save_draft": "กำลังบันทึกร่าง",
  "livestep.kind.save_made": "กำลังบันทึกลงผลงาน",
  "livestep.kind.ask_approval": "กำลังขออนุมัติจากคุณ",
  "livestep.kind.handoff": "กำลังส่งต่อให้ {who}",
  "livestep.kind.ask_member": "กำลังถาม {who}",
  "livestep.kind.other": "กำลังทำขั้นตอนหนึ่ง",
  "livestep.part.waiting": "จะเริ่มเมื่อ {who} ทำ {what} เสร็จ",
  "livestep.part.blocked": "หยุดไว้เพราะ {what} ทำไม่สำเร็จ",
  "livestep.part.stopped": "หยุดพร้อมส่วนอื่นของงาน",
};
