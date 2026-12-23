import type { harness as en } from "../en/harness";

export const harness: Record<keyof typeof en, string> = {
  "harness.working": "กำลังทำ: {who}",
  "harness.trail": "ตำแหน่งปัจจุบัน",
  "harness.openChat": "เปิดเป็นแชต",
  "harness.closeChat": "กลับไปที่แผน",
  "harness.loading": "กำลังอ่านเซสชัน…",
  "harness.error": "อ่านเซสชันไม่ได้: {error}",
  "harness.none": "ยังไม่พบเซสชันสำหรับส่วนนี้",
  "harness.noCli": "{agent} รันส่วนนี้ไว้ แต่เซสชันไม่ได้อยู่บนเครื่องนี้",
  "harness.openChild": "เปิด {name}",
  "harness.session": "เซสชัน",
};
