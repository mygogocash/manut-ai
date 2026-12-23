import type { unit as en } from "../en/unit";

export const unit: Record<keyof typeof en, string> = {
  // accounts, usage, update, sidebar, time units (i18n 0.2.5)
  "unit.s": "{n} วิ",
  "unit.m": "{n} นาที",
  "unit.h": "{n} ชม.",
  "unit.d": "{n} วัน",
  "unit.ms": "{m} นาที {s} วิ",
  "unit.hm": "{h} ชม. {m} นาที",
  "unit.dh": "{d} วัน {h} ชม.",
  "unit.lt1m": "<1 นาที",
};
