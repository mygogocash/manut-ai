import type { sched as en } from "../en/sched";

export const sched: Record<keyof typeof en, string> = {
  "sched.everyMin": "ทุก {n} นาที",
  "sched.everyHours": "ทุก {n} ชม.",
  "sched.everyDays": "ทุก {n} วัน",
  "sched.daily": "ทุกวันเวลา {at}",
  "sched.weekdays": "วันจันทร์-ศุกร์เวลา {at}",
  "sched.weekly": "ทุกวัน{day} เวลา {at}",
  "sched.monthly": "วันที่ {d} ของทุกเดือนเวลา {at}",
  "sched.yearly": "ทุกปีวันที่ {date} เวลา {at}",
  "sched.once": "ครั้งเดียว {date} {at}",
};
