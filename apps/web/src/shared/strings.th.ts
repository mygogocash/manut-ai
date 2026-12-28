import type { SharedStrings } from "./strings";

/// A shared chat's page in Thai. A draft for the owner's native read, in Manut's voice: never ค่ะ or ครับ. Dates use the
/// Gregorian year, as the states board's Thai rules say, so the tag names the calendar.
export const th: SharedStrings = {
  locale: "th-TH-u-ca-gregory",
  practiceMode: "โหมดทดลอง หน้านี้ใช้ข้อมูลตัวอย่าง",
  loading: "กำลังโหลดแชทที่แชร์",
  tab: (title) => `${title} · แชทที่แชร์`,
  tag: "แชทที่แชร์",
  readOnly: "สำเนาของแชทนี้ แชร์ไว้ให้อ่าน แก้ไขหรือตอบอะไรในหน้านี้ไม่ได้",
  until: (date) => `แชร์ถึง ${date}`,
  cut: "แสดงเฉพาะข้อความล่าสุด",
  owner: "เจ้าของเวิร์กสเปซ",
  buddy: "Manut",
  gaveTo: (who) => `Manut มอบงานนี้ให้ ${who}`,
  file: (name) => `ไฟล์: ${name}`,
  offTitle: "ลิงก์นี้ถูกปิดแล้ว",
  offBody: "คนที่แชร์แชทนี้หยุดแชร์แล้ว",
  expiredTitle: "ลิงก์นี้หมดอายุแล้ว",
  expiredBody: "แชทที่แชร์เปิดดูได้ 7 วัน",
  missingTitle: "เปิดไม่ได้",
  missingBody: "ลิงก์นี้ใช้ไม่ได้ ลองดูว่าคัดลอกมาครบหรือไม่",
  errorTitle: "โหลดแชทนี้ไม่ได้",
  errorBody: "ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง",
  retry: "ลองอีกครั้ง",
  retrying: "กำลังลองอีกครั้ง…",
};
