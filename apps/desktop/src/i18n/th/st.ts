import type { st as en } from "../en/st";

export const st: Record<keyof typeof en, string> = {
  "st.done": "เสร็จแล้ว",
  "st.running": "กำลังรัน",
  "st.failed": "ล้มเหลว",
  "st.blocked": "ติดขัด",
  "st.parked": "พักไว้",
  "st.waiting": "กำลังรอ",
  "st.cancelled": "ยกเลิกแล้ว",
};
