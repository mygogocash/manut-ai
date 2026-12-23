import type { update as en } from "../en/update";

export const update: Record<keyof typeof en, string> = {
  // while it answers (Settings › General)
  // update (the sidebar's Update button and its confirm) and resume after a restart
  "update.title": "อัปเดตเป็น {version} ไหม",
  "update.body": "Manut AI จะรีสตาร์ต แชตและแผงของคุณจะกลับมาต่อจากที่ค้างไว้",
  "update.running1": "มี 1 แชตกำลังทำงาน: {list}",
  "update.runningN": "มี {n} แชตกำลังทำงาน: {list}",
  "update.thenAuto1": "แชตนี้จะทำต่อหลังรีสตาร์ต",
  "update.thenAuto": "แชตเหล่านี้จะทำต่อหลังรีสตาร์ต",
  "update.thenManual1": "แชตนี้จะกลับมาพร้อมปุ่มทำต่อ",
  "update.thenManual": "แชตเหล่านี้จะกลับมาพร้อมปุ่มทำต่อ",
  "update.thenMixed": "Claude Code, Codex และ OmO จะทำต่อหลังรีสตาร์ต ส่วนอันอื่นจะกลับมาพร้อมปุ่มทำต่อ",
  "update.cancel": "ยกเลิก",
  "update.confirm": "อัปเดตแล้วรีสตาร์ต",
};
