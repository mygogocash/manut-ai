import type { disk as en } from "../en/disk";

export const disk: Record<keyof typeof en, string> = {
  "disk.gb": "{n} GB",
  "disk.noteLow": "พื้นที่ดิสก์ใกล้เต็ม: เหลือ {free}",
  "disk.noteCritical": "พื้นที่ดิสก์เหลือน้อยมาก: เหลือ {free}",
  "disk.noteBody": "เคลียร์พื้นที่บน {volume} ก่อนที่การบิลด์และเอเจนต์จะเริ่มทำงานไม่ได้",
  "disk.chip": "ว่าง {free}",
  "disk.chipTitle": "พื้นที่ดิสก์บน {volume} เหลือน้อย เปิดตั้งค่า",
  "disk.setting": "เตือนเมื่อพื้นที่ดิสก์เหลือน้อยกว่า",
  "disk.settingHint": "Manut AI ตรวจดิสก์ที่มีโฟลเดอร์บ้านของคุณนาทีละครั้ง และไม่เคยลบอะไรเอง",
};
