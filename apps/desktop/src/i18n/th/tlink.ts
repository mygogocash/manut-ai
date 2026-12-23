import type { tlink as en } from "../en/tlink";

export const tlink: Record<keyof typeof en, string> = {
  // terminal links (manut://terminal/<id>)
  "tlink.copy": "คัดลอกลิงก์",
  "tlink.copied": "คัดลอกลิงก์แล้ว",
  "tlink.gone": "ไม่มีเทอร์มินัลนี้อยู่บนเครื่อง",
  "tlink.st.working": "กำลังทำ",
  "tlink.st.waiting": "กำลังรอ",
  "tlink.st.done": "เสร็จแล้ว",
  "tlink.st.ended": "จบแล้ว",
};
