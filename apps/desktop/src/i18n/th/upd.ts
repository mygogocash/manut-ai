import type { upd as en } from "../en/upd";

export const upd: Record<keyof typeof en, string> = {
  "upd.tip": "ติดตั้ง Manut AI {version} แล้วรีสตาร์ต",
  "upd.retry": "ลองอัปเดตอีกครั้ง",
  "upd.dismiss": "ปิด",
  "upd.to": "อัปเดตเป็น {version}",
  "upd.failed": "อัปเดตไม่สำเร็จ",
  "upd.restarting": "กำลังรีสตาร์ต…",
  "upd.updating": "กำลังอัปเดต…",
  "upd.updatingPct": "กำลังอัปเดต {n}%",
  // Settings › Updates (item 326): how the update is going, in the flow's words
  "upd.checking": "กำลังตรวจหาอัปเดต",
  "upd.upToDate": "คุณใช้เวอร์ชันล่าสุดแล้ว",
  "upd.on": "คุณกำลังใช้เวอร์ชัน {version}",
  "upd.ready": "เวอร์ชัน {version} พร้อมแล้ว",
  "upd.readyHint": "รีสตาร์ตเพื่ออัปเดต แชต แผง และเซสชันของคุณจะกลับมาต่อจากที่ค้างไว้",
  "upd.laterHint": "รีสตาร์ตเมื่อไรก็ได้ที่สะดวก",
  "upd.restartNow": "รีสตาร์ตเพื่ออัปเดต",
  "upd.later": "ไว้ทีหลัง",
  "upd.downloading": "กำลังดาวน์โหลด {version}…",
  "upd.downloadingPct": "กำลังดาวน์โหลด {version}… {n}%",
  "upd.downloadFailed": "ดาวน์โหลดอัปเดตไม่ได้ เดี๋ยวลองใหม่ทีหลัง",
  "upd.offline": "คุณกำลังใช้เวอร์ชัน {version} การอัปเดตต้องเชื่อมต่ออินเทอร์เน็ต",
  "upd.offlineBare": "การอัปเดตต้องเชื่อมต่ออินเทอร์เน็ต",
  "upd.checkFailed": "ตรวจหาอัปเดตไม่ได้ เดี๋ยวลองใหม่ทีหลัง",
  // said after the person's name by a screen reader when the quiet dot is there: "Fon, Settings, update ready" (the flow's Updates)
  "upd.dotName": "มีอัปเดตพร้อมแล้ว",
};
