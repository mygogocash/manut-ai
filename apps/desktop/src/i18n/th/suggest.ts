import type { suggest as en } from "../en/suggest";

export const suggest: Record<keyof typeof en, string> = {
  "suggest.group": "ข้อความถัดไปที่แนะนำ",
  "suggest.title": "แนะนำสิ่งที่จะพิมพ์ต่อ",
  "suggest.hintCost": "หลังแชตเขียนโค้ดทำจบรอบ ช่องข้อความที่ว่างอยู่จะแสดงข้อความแนะนำเป็นสีเทา กด Tab เพื่อใช้ หรือพิมพ์เองได้เลย ระบบไม่ส่งเองเด็ดขาด คำแนะนำแต่ละครั้งนับเป็นคำขอเพิ่มบนแพ็กเกจ AI ของคุณ จึงปิดไว้จนกว่าคุณจะเปิด และมีผลกับแชตที่เริ่มหลังจากเปิด",
  "suggest.agents": "ใช้ได้กับ",
  "suggest.agentsHint": "Codex และเอเจนต์เขียนโค้ดอื่นยังขอคำแนะนำไม่ได้ แชตของพวกมันจึงไม่แสดงคำแนะนำ",
  "suggest.agentsValue": "Claude Code",
  "suggest.hint": "ข้อความถัดไปที่แนะนำ กด Tab เพื่อใช้ หรือพิมพ์ทับได้เลย",
};
