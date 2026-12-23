import type { ask as en } from "../en/ask";

export const ask: Record<keyof typeof en, string> = {
  "ask.to": "ส่งให้ {bot}",
  "ask.pickBot": "เลือกสมาชิกทีม",
  "ask.send": "ส่งไปที่แชตของ {bot}",
  "ask.offline": "ติดต่อ {bot} ไม่ได้ ลองเช็กอินเทอร์เน็ตแล้วลองอีกครั้ง",
  "ask.allowCmd": "อนุญาตให้รัน {cmd}?",
  "ask.allowThis": "อนุญาตให้รันคำสั่งนี้?",
  "ask.questions": "{n} คำถาม: {first}",
  "ask.sessionEnded": "แชตนี้จบลงแล้ว",
  "ask.escWaiting": "{name} กำลังรอคำตอบจากคุณ",
};
