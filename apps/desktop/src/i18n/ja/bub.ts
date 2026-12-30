import type { bub as en } from "../en/bub";

export const bub: Record<keyof typeof en, string> = {
  "bub.replyTarget": "返信先",
  "bub.quoteTip": "この返信の元のメッセージを表示",
  "bub.quoteMore": "以前の {n} 件",
  "bub.repliedTo": "あなたのメッセージ {n} 件に返信",
  "bub.read": "既読",
  "bub.readAt": "既読 · {time}",
  "bub.model": "{model} が返信",
  "bub.firstAnswer": "最初の返信を表示しています。",
  "bub.latestAnswer": "最新の返信を表示しています。",
};
