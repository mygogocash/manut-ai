import type { ef as en } from "../en/ef";

export const ef: Record<keyof typeof en, string> = {
  "ef.select": "เลือกระดับความละเอียดการคิด",
  "ef.standard": "มาตรฐาน",
  "ef.none": "โมเดลนี้ไม่มีระดับการคิดให้เลือก",
  "ef.reset": "คืนค่าเริ่มต้น",
  "ef.chooseModel": "เลือกโมเดล",
  "ef.selectModel": "เลือกโมเดล",
  "ef.back": "ย้อนกลับ",
  "ef.slider": "การคิด",
  "ef.utTitle": "ใช้ Ultrathink กับข้อความนี้",
  "ef.utAdds": "เติม “Ultrathink:” ไว้ต้นข้อความนี้ เพื่อให้ Claude Code คิดวิเคราะห์ให้ละเอียดขึ้น",
  "ef.utTyped": "ลบคำว่า “ultrathink” ออกจากข้อความเพื่อปิด",
  "ef.utSlash": "Claude Code จะข้าม ultrathink เมื่อใช้กับคำสั่งแบบ slash",
};
