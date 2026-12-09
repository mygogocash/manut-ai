import type { alwoffer as en } from "../en/alwoffer";

export const alwoffer: Record<keyof typeof en, string> = {
  "alwoffer.label": "ご提案：「{name}」の夜間返信",
  "alwoffer.ask": "「{name}」の直近{count}件の返信は、そのままの内容で承認されました。{from}から{to}の間、お客様のプロジェクトの状況についての質問には、毎回確認せずに返信しますか？",
  "alwoffer.covers": "対象はその時間帯の、プロジェクトの状況を伝える返信だけです。お金、返金、投稿、削除はこれまでどおり先に確認します。",
  "alwoffer.allow": "このルーティンで許可",
  "alwoffer.notNow": "今はしない",
  "alwoffer.checkFailed": "このご提案を確認できませんでした。この操作では何もオンにしていません。もう一度お試しください。",
  "alwoffer.declineFailed": "「今はしない」を確認できませんでした。もう一度お試しください。",
  "alwoffer.gone": "このご提案は終了しました。この操作では何もオンにしていません。",
};
