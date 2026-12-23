import type { gate as en } from "../en/gate";

export const gate: Record<keyof typeof en, string> = {
  "gate.failedHead": "ติดตั้งไม่สำเร็จ",
  "gate.head": "ติดตั้ง Hermes เพื่อเริ่มต้น",
  "gate.text": "บอตของคุณทำงานบน Hermes Agent ซึ่งยังไม่ได้ติดตั้งบนเครื่องนี้ การติดตั้งจะรันคำสั่งด้านล่าง: Hermes แล้วตามด้วย oh-my-hermes",
  "gate.copyCmd": "คัดลอกคำสั่ง",
  "gate.copy": "คัดลอก",
  "gate.copied": "คัดลอกแล้ว",
  "gate.couldNotRun": "รันตัวติดตั้งไม่ได้",
  "gate.stopped": "ตัวติดตั้งหยุดทำงาน (exit {code}) ดูสาเหตุได้จากข้อความด้านบน แก้ไขแล้วกดติดตั้งอีกครั้ง",
  "gate.installing": "กำลังติดตั้ง…",
  "gate.again": "ติดตั้งอีกครั้ง",
  "gate.install": "ติดตั้ง",
  "gate.check": "ตรวจสอบอีกครั้ง",
  "gate.note": "ใช้เวลาไม่กี่นาที หลังจากนั้นค่อยเลือกโมเดลในแอป",
  "gate.unreachable": "Manut AI เชื่อมต่อ Hermes ไม่ได้",
  "gate.starting": "กำลังเปิด Manut AI…",
  "gate.noBridge": "ตัวเชื่อมต่อในเครื่องไม่เริ่มทำงาน",
  "gate.retry": "ลองอีกครั้ง",
  "gate.reviving": "กำลังเริ่มตัวเชื่อมต่อใหม่อีกครั้ง…",
};
