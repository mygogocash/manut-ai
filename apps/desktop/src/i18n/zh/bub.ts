import type { bub as en } from "../en/bub";

export const bub: Record<keyof typeof en, string> = {
  "bub.replyTarget": "回复目标",
  "bub.quoteTip": "查看这条回复对应的消息",
  "bub.quoteMore": "更早 {n} 条",
  "bub.repliedTo": "回复了你的 {n} 条消息",
  "bub.read": "已读",
  "bub.readAt": "已读 · {time}",
  "bub.model": "由 {model} 回复",
  "bub.firstAnswer": "当前已是第一条回复。",
  "bub.latestAnswer": "当前已是最新回复。",
};
