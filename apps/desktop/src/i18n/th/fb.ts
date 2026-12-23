import type { fb as en } from "../en/fb";

export const fb: Record<keyof typeof en, string> = {
  "fb.denied": "ไม่อนุญาต",
  "fb.allowed": "ทำได้เลย",
  "fb.waiting": "รอคุณอยู่ · {title}",
  "fb.answered": "ตอบแล้ว: {answer}",
  "fb.question": "คำถาม · {q}",
  "fb.routine": "งานประจำ · {name} · {status}",
  "fb.elsewhere": "ที่อื่น",
};
