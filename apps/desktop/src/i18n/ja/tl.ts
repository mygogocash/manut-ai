import type { tl as en } from "../en/tl";

export const tl: Record<keyof typeof en, string> = {
  "tl.offline": "{bot} は接続されていません。",
  "tl.loading": "読み込み中…",
  "tl.unreachable": "{bot} に接続できません（{error}）。少ししてからもう一度お試しください。",
  "tl.noModel": "{bot} にはまだモデルがありません。右上のモデルメニューから選んで始めてください。",
  "tl.jump": "最新へ",
  "tl.jumpNew": "新着 {n} 件",
  "tl.pinnedOwn": "あなたのメッセージ: {text}",
  "tl.sayHi": "{bot} にあいさつしてみましょう",
  "tl.greet.label": "はじめ方",
  "tl.greet.1": "いま取り組んでいることを教えてください",
  "tl.greet.2": "何を手伝ってもらえますか？",
  "tl.greet.3": "お客さまへの返信を書くのを手伝ってください",
  "tl.rowFailed": "This part of the chat could not be shown.",
  "tl.readFromHere": "Manut はここから読みます・これより前のメッセージは送信されません",
};
