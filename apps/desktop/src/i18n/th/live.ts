import type { live as en } from "../en/live";

export const live: Record<keyof typeof en, string> = {
  "live.running": "กำลังรัน",
  "live.reading": "กำลังอ่าน",
  "live.searching": "กำลังค้นหา",
  "live.searchingWeb": "กำลังค้นเว็บ",
  "live.editing": "กำลังแก้ไข",
  "live.asking": "กำลังถาม",
  "live.usingSkill": "กำลังใช้ทักษะ",
  "live.waitApproval": "รอคุณอยู่",
  "live.retrying": "ลองใหม่ครั้งที่ {n} จาก {max}",
  "live.waitAnswer": "รอคำตอบของคุณ",
  "live.lost": "การเชื่อมต่อขาดหาย",
};
