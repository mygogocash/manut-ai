import type { ans as en } from "../en/ans";

export const ans: Record<keyof typeof en, string> = {
  // The row under an answer, and a message that did not send (item 324)
  "ans.acts": "回答の操作",
  "ans.noCost": "費用は報告されていません",
  "ans.didntSend": "送信できませんでした",
  "ans.tryAgain": "もう一度",
  "ans.tryTip": "メッセージを入力欄に戻して、もう一度送れるようにします",
  "ans.answered": "{name}が回答しました",
  "ans.stoppedMark": "停止しました",
  "ans.stopNone": "このターンを止めました。何も送信されていません。",
  "ans.stopPlain": "このターンを止めました。",
  "ans.stopSent1": "このターンを止めました。承認した操作は 1 件で、すでに実行されている可能性があります。",
  "ans.stopSent": "このターンを止めました。承認した操作は {n} 件で、すでに実行されている可能性があります。",
  "ans.failHalf": "回答が途中で止まりました: {why}",
  "ans.failHalfPlain": "回答が途中で止まりました。",
  "ans.failNone": "回答が届きませんでした: {why}",
  "ans.failNonePlain": "回答が届きませんでした。",
  "ans.working": "{name} が作業中: {line}",
  "ans.versionOf": "回答 {n} / {m}",
  "ans.versionPrev": "前の回答",
  "ans.versionNext": "次の回答",
};
