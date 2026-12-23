import type { mode as en } from "../en/mode";

export const mode: Record<keyof typeof en, string> = {
  "mode.practice": "โหมดทดลอง",
  "mode.connected": "เชื่อมกับ {host} แล้ว",
  "mode.connecting": "กำลังเชื่อมกับ {host}…",
  "mode.signedOut": "ออกจากระบบ {host} แล้ว เข้าสู่ระบบอีกครั้งเพื่อไปต่อ",
  "mode.offline": "ออฟไลน์อยู่ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง",
  "mode.unavailable": "{host} ไม่ตอบสนอง ลองอีกครั้งในอีกสักครู่",
  "mode.cachedOffline": "ออฟไลน์อยู่ แสดงข้อมูลล่าสุดตอน {time}",
  "mode.cachedUnavailable": "ไม่ตอบสนอง แสดงข้อมูลล่าสุดตอน {time}",
  "mode.oldOffline": "ออฟไลน์อยู่ ข้อมูลที่บันทึกไว้เก่าเกิน 7 วันจึงไม่แสดง",
  "mode.oldUnavailable": "ไม่ตอบสนอง ข้อมูลที่บันทึกไว้เก่าเกิน 7 วันจึงไม่แสดง",
  "mode.unkeptOffline": "ออฟไลน์อยู่ เครื่องนี้ยังเก็บสำเนาที่บันทึกไว้ไม่ได้จึงไม่แสดง",
  "mode.unkeptUnavailable": "ไม่ตอบสนอง เครื่องนี้ยังเก็บสำเนาที่บันทึกไว้ไม่ได้จึงไม่แสดง",
  "mode.open": "ตั้งค่าการเชื่อมต่อ",
};
