import type { states as en } from "../en/states";

export const states: Record<keyof typeof en, string> = {
  // the redesign's state patterns, in the flow's words (docs/design/redesign/flows/states.html, item 321)
  "states.empty.title": "まだ何も作っていません",
  "states.empty.line": "投稿、ページ、価格表を頼むと、ここに届きます。",
  "states.empty.try": "「{example}」と頼んでみる",
  "states.loading.team": "チームを読み込んでいます。",
  "states.error.team": "チームを読み込めませんでした。メンバーは作業を続けています。",
  "states.tryAgain": "もう一度試す",
  "states.offline": "オフラインです。戻ったらメッセージを送ります。",
  "states.offline.say": "オフライン。",
  "states.trouble": "Manut AI に問題が起きています。チームの作業は安全です。",
  "states.trouble.say": "Manut AI に問題が起きています。",
  "states.online.say": "オンラインに戻りました。",
  "states.waitingToSend": "送信待ち",
  "states.onlyCanApprove": "これを承認できるのは{name}だけです。",
  "states.partial": "{total}件中{done}件のリマインダーを送信しました",
  "states.sent": "送信済み",
  "states.noLine": "LINEアカウントなし",
  "states.sentAt": "送信済み · {time}",
  "states.saved": "保存しました",
  "states.removed": "削除しました",
  "states.waitingForYou": "あなたを待っています",
  "states.paused": "全員を一時停止しています。再開するまで何も送信されません。",
  "states.paused.say": "全員を一時停止しました。",
  "states.resume": "再開",
};
