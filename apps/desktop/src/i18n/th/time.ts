import type { time as en } from "../en/time";

export const time: Record<keyof typeof en, string> = {
  // time words for the pages
  "time.now": "ตอนนี้",
  "time.inMin": "อีก {n} นาที",
  "time.inHours": "อีก {n} ชม.",
  "time.inDays": "อีก {n} วัน",
  "time.tomorrow": "พรุ่งนี้ {at}",
  "time.today": "วันนี้ {at}",
  "time.nowShort": "ตอนนี้",
  "time.todayDay": "วันนี้",
  "time.yesterday": "เมื่อวาน",
};
