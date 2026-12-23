import type { pv as en } from "../en/pv";

export const pv: Record<keyof typeof en, string> = {
  "pv.loading": "กำลังโหลด…",
  "pv.opened": "เปิดเทอร์มินัลพร้อม {cmd} แล้ว กรอกคีย์ที่นั่น รายการนี้จะรีเฟรชเมื่อคุณกลับมา",
  "pv.manual": "รัน {cmd} ในเทอร์มินัล",
  "pv.openFailed": "เปิดเทอร์มินัลไม่ได้ ({error}) รัน {cmd} เองได้เลย",
  "pv.addKey": "เพิ่มคีย์",
  "pv.addKeyFor": "เพิ่มคีย์สำหรับ",
  "pv.addApiKeyFor": "เพิ่ม API key สำหรับ",
  "pv.setup": "ตั้งค่าใน Hermes · {cmd}",
  "pv.copyCmd": "คัดลอกคำสั่ง",
  "pv.copy": "คัดลอก",
  "pv.copied": "คัดลอกแล้ว",
  "pv.inUse": "กำลังใช้งาน",
  "pv.addApiKey": "เพิ่ม API key ของ {name}",
  "pv.filter": "กรอง {n} โมเดล",
  "pv.filterOf": "กรองโมเดลของ {name}",
  "pv.noModels": "ไม่มีโมเดล",
  "pv.noMatch": "ไม่มีโมเดลที่ตรงกับ “{q}”",
  "pv.model1": "1 โมเดล",
  "pv.models": "{n} โมเดล",
};
