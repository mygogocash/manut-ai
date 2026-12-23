import type { use as en } from "../en/use";

export const use: Record<keyof typeof en, string> = {
  "use.stale": "ไม่มีข้อมูลล่าสุด",
  "use.none": "ยังไม่มีการใช้งาน",
  "use.resetsIn": "รีเซ็ตในอีก {t}",
  "use.near": "ใกล้ถึงขีดจำกัด",
  "use.ok": "ปกติ",
  "use.noRecord": "ไม่มีข้อมูล",
  "use.claudeNext": "จะแสดงหลังรอบงาน Claude ถัดไปใน Manut AI",
  "use.cpaLogin": "เข้าสู่ระบบ CLIProxyAPI",
  "use.meter": "การใช้งาน {name}: {value}",
  "use.card": "การใช้งาน {name}",
  "use.logins": "{n} บัญชีที่เข้าสู่ระบบ",
};
