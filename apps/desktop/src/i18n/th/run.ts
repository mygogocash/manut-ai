import type { run as en } from "../en/run";

export const run: Record<keyof typeof en, string> = {
  "run.title": "สิ่งที่กำลังรันอยู่",
  "run.tag": "กำลังรัน",
  "run.tag.preview": "พรีวิว",
  "run.stop": "หยุด",
  "run.stopping": "กำลังหยุด",
  "run.stopAria": "หยุด {command}",
  "run.stopFailed": "หยุดไม่ได้ ลองอีกครั้ง",
  "run.none": "ไม่มีสิ่งที่เริ่มจากที่นี่ที่ยังรันอยู่",
  "run.here": "กำลังรันในเซสชันนี้",
  "run.port": "พอร์ต {ports}",
  "run.ports": "พอร์ต {ports}",
  "run.unnamed": "คำสั่งหนึ่ง",
  "run.others": "อีก {n} รายการกำลังรันในโปรเจกต์อื่น",
  "run.resources": "ทรัพยากรเครื่อง",
  "run.app": "Manut AI",
  "run.terminal": "เทอร์มินัล",
  "run.lane": "เลน",
  "run.usage": "CPU {cpu} · หน่วยความจำ {memory}",
  "run.measuring": "กำลังวัด",
  "run.unavailable": "ไม่พร้อมใช้งาน",
};
