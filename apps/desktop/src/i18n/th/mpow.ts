import type { mpow as en } from "../en/mpow";

export const mpow: Record<keyof typeof en, string> = {
  "mpow.read.route_work": "{name} ส่งต่องานให้สมาชิกที่เหมาะที่สุดได้",
  "mpow.read.read_orders": "{name} อ่านออเดอร์ได้",
  "mpow.read.order_status": "{name} เช็กสถานะออเดอร์ได้",
  "mpow.read.draft_posts": "{name} ร่างโพสต์ได้",
  "mpow.read.read_payments": "{name} อ่านรายการจ่ายเงินได้",
  "mpow.read.check_slips": "{name} ตรวจสลิปโอนเงินได้",
  "mpow.read.draft_books": "{name} ร่างบัญชีได้",

  "mpow.ask.reply_customers": "{name} จะถามคุณก่อนตอบลูกค้า",
  "mpow.ask.place_orders": "{name} จะถามคุณก่อนสร้างออเดอร์",
  "mpow.ask.change_orders": "{name} จะถามคุณก่อนแก้ไขออเดอร์",
  "mpow.ask.publish_posts": "{name} จะถามคุณก่อนเผยแพร่โพสต์",
  "mpow.ask.confirm_payment": "{name} จะถามคุณก่อนยืนยันการจ่ายเงิน",
  "mpow.ask.send_books": "{name} จะถามคุณก่อนส่งบัญชี",
  "mpow.ask.ask_refund": "{name} จะถามคุณก่อนขอคืนเงิน",
  "mpow.ask.append_books": "{name} จะถามคุณก่อนเพิ่มบัญชีรายเดือนลงชีตของคุณ",
  "mpow.ask.run_command": "{name} จะถามคุณก่อนรันคำสั่งบนเครื่องของคุณ",

  "mpow.never.reply_customers": "{name} จะไม่ตอบลูกค้า",
  "mpow.never.place_orders": "{name} จะไม่สร้างออเดอร์",
  "mpow.never.change_orders": "{name} จะไม่แก้ไขออเดอร์",
  "mpow.never.publish_posts": "{name} จะไม่เผยแพร่โพสต์",
  "mpow.never.confirm_payment": "{name} จะไม่ยืนยันการจ่ายเงิน",
  "mpow.never.send_books": "{name} จะไม่ส่งบัญชี",
  "mpow.never.ask_refund": "{name} จะไม่ขอคืนเงิน",
  "mpow.never.append_books": "{name} จะไม่เพิ่มบัญชีรายเดือนลงชีตของคุณ",
  "mpow.never.run_command": "{name} จะไม่รันคำสั่งบนเครื่องของคุณ",

  "mpow.groupLabel": "{power} ของ {name}",
  "mpow.writesNote": "ถ้าตั้งสิ่งที่ {name} ส่ง โพสต์ จ่ายเงิน หรือลบเป็น ไม่ให้ทำ ก็จะไม่ทำและไม่ถามคุณอีก เปลี่ยนกลับเป็น ถามก่อน เพื่อเปิดใช้อีกครั้ง",
  "mpow.readsNote": "การอ่านทำได้เองและไม่มีสวิตช์ปรับในหน้านี้",
  "mpow.changedAsk": "{name} จะถามคุณก่อนสำหรับ {power}",
  "mpow.changedNever": "{name} จะไม่ทำ {power}",
};
