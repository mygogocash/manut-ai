import type { needs as en } from "../en/needs";

export const needs: Record<keyof typeof en, string> = {
  // sidebar (the Needs-you list above BOTS)
  "needs.more": "+{n} 件",
  "needs.one": "1 件の確認待ち",
  "needs.many": "{n} 件の確認待ち",
  "needs.list": "回答待ち",
  "needs.approve": "承認",
  "needs.question": "質問",
  "needs.emptyTitle": "対応が必要なものはありません",
  "needs.emptyText": "チームが送信、支払い、公開をしようとするときは、まずここで確認します。",
  // Needs you says since when an ask waits; History's chips and kinds
  "needs.since": "{when}から待機中",
  "needs.workflow": "Workflow",
  "needs.workflowAsk": "Step {step} of {steps} asks you: {text} Open its lane to read it; Go on or End the run is on the workflow's card in Settings › Workflows.",
  "needs.terminal": "{agent} is waiting for you in its terminal. Open it to read and answer there.",
  // Needs you's states (item 362): while it loads, when it could not load, many waiting at once, a deleted chat, and the day's count
  "needs.loading": "待機中のものを読み込んでいます。",
  "needs.loadError": "待機中のものを読み込めませんでした。",
  "needs.retrying": "再試行しています…",
  "needs.waiting": "{n} 件待機中",
  "needs.waitingOldest": "{n} 件待機中（古い順）",
  "needs.openChat": "チャットを開く",
  "needs.groupName": "{who}、{n} 件待機中",
  "needs.deletedChat": "削除されたチャットから",
  "needs.answeredToday": "今日は {n} 件に回答しました",
};
