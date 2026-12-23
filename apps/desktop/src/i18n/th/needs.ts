import type { needs as en } from "../en/needs";

export const needs: Record<keyof typeof en, string> = {
  "needs.more": "+อีก {n}",
  "needs.one": "รอคุณอยู่ 1 รายการ",
  "needs.many": "รอคุณอยู่ {n} รายการ",
  "needs.list": "รอคำตอบของคุณ",
  "needs.approve": "อนุมัติ",
  "needs.question": "คำถาม",
  "needs.emptyTitle": "ไม่มีอะไรรอคุณ",
  "needs.emptyText": "เมื่อทีมจะส่งข้อความ จ่ายเงิน หรือเผยแพร่อะไร จะมาถามที่นี่ก่อน",
  "needs.since": "รอตั้งแต่ {when}",
  "needs.workflow": "ขั้นตอนงาน",
  "needs.workflowAsk": "ขั้นตอนที่ {step} จาก {steps} ถามคุณว่า: {text} เปิดเลนเพื่ออ่านรายละเอียด ส่วนไปต่อหรือจบการรันอยู่ที่การ์ดขั้นตอนงานใน ตั้งค่า › ขั้นตอนงาน",
  "needs.terminal": "{agent} รอคุณอยู่ในเทอร์มินัล เปิดเพื่ออ่านและตอบตรงนั้น",
  "needs.loading": "กำลังโหลดรายการที่รออยู่",
  "needs.loadError": "โหลดรายการที่รออยู่ไม่ได้",
  "needs.retrying": "กำลังลองอีกครั้ง…",
  "needs.waiting": "รออยู่ {n} รายการ",
  "needs.groupName": "{who}, รออยู่ {n} รายการ",
  "needs.deletedChat": "จากแชตที่ลบไปแล้ว",
  "needs.answeredToday": "วันนี้คุณตอบไปแล้ว {n} รายการ",
};
