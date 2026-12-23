import type { gathered as en } from "../en/gathered";

export const gathered: Record<keyof typeof en, string> = {
  "gathered.tab": "รวบรวมแล้ว {n}/{total}",
  "gathered.count": "รวบรวมแล้ว: ตอบ {n} จาก {total}",
  "gathered.compare": "เทียบกันในแชต…",
  "gathered.compareTip": "วางคำตอบเหล่านี้ไว้ในช่องแชตโดยยังไม่ส่ง ไม่มีอะไรถูกส่งจนกว่าคุณจะกดส่งที่นั่น",
  "gathered.compareNeed": "ต้องมีอย่างน้อย 2 คำตอบถึงจะเทียบกันได้",
  "gathered.answer": "คำตอบ",
  "gathered.waitingCount": "รอคุณอยู่ {n} รายการ",
  "gathered.laneLabel": "คำตอบของ {agent}",
  "gathered.waiting": "รอคำตอบจากคุณ สิ่งที่เขียนไว้ตอนนี้ยังไม่นับเป็นคำตอบ",
  "gathered.working": "กำลังทำอยู่",
  "gathered.failed": "หยุดไปโดยยังไม่มีคำตอบ",
  "gathered.none": "ยังไม่ได้ตอบ",
  "gathered.files": "ไฟล์ที่เปลี่ยน: {n}",
  "gathered.noFiles": "ไม่มีไฟล์ที่เปลี่ยน",
  "gathered.filesMore": "และอีก {n} ไฟล์",
  "gathered.tests": "เทสต์",
  "gathered.noTests": "ยังไม่ได้รันเทสต์",
  "gathered.put": "ใส่ {n} คำตอบไว้ในช่องแชตของ {title} แล้ว ไม่มีอะไรถูกส่งจนกว่าคุณจะกดส่งที่นั่น",
  "gathered.open": "เปิดแชตนั้น",
  "gathered.gone": "ไม่มี {title} อยู่แล้ว",
};
