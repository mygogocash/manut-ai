import type { plan as en } from "../en/plan";

export const plan: Record<keyof typeof en, string> = {
  "plan.count": "สิ่งที่ต้องทำ · เสร็จแล้ว {done} จาก {n}",
  "plan.pending": "รอทำ",
  "plan.doing": "กำลังทำ",
  "plan.done": "เสร็จแล้ว",
};
