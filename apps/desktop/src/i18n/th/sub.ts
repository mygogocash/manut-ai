import type { sub as en } from "../en/sub";

export const sub: Record<keyof typeof en, string> = {
  "sub.queued": "รอคิว",
  "sub.running": "กำลังรัน",
  "sub.thinking": "กำลังคิด",
  "sub.done": "เสร็จแล้ว",
  "sub.failed": "ล้มเหลว",
  "sub.cancelled": "หยุดแล้ว",
  "sub.stopped": "เงียบไป",
  "sub.waiting": "กำลังรอ",
  "sub.untitled": "เอเจนต์ย่อย {n}",
  "sub.runningDone": "กำลังรัน · เสร็จ {done} จาก {n} · {t}",
  "sub.waitingDone": "กำลังรอ · เสร็จ {done} จาก {n} · {t}",
  "sub.ran1": "รันเอเจนต์ย่อย 1 ตัว · {t}",
  "sub.ranN": "รันเอเจนต์ย่อย {n} ตัว · {t}",
  "sub.nfailed": "ล้มเหลว {n}",
};
