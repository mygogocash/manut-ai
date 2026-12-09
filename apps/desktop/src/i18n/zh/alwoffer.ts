import type { alwoffer as en } from "../en/alwoffer";

export const alwoffer: Record<keyof typeof en, string> = {
  "alwoffer.label": "建议：“{name}”的夜间回复",
  "alwoffer.ask": "“{name}”最近的 {count} 条回复都按原样获得批准。{from} 到 {to} 之间，询问顾客项目进展到哪了的问题是否不再每次询问就直接回复？",
  "alwoffer.covers": "仅限这段时间内说明项目进展到哪了的回复。涉及金额、退款、发帖和删除的操作仍会先询问。",
  "alwoffer.allow": "为此定时任务允许",
  "alwoffer.notNow": "暂不",
  "alwoffer.checkFailed": "无法确认此建议。此操作没有开启任何功能。请重试。",
  "alwoffer.declineFailed": "无法确认“暂不”。请重试。",
  "alwoffer.gone": "此建议已关闭。此操作没有开启任何功能。",
};
