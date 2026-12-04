import type { ans as en } from "../en/ans";

export const ans: Record<keyof typeof en, string> = {
  // The row under an answer, and a message that did not send (item 324)
  "ans.acts": "回答の操作",
  "ans.noCost": "費用は報告されていません",
  "ans.didntSend": "送信できませんでした",
  "ans.tryAgain": "もう一度",
  "ans.tryTip": "メッセージを入力欄に戻して、もう一度送れるようにします",
  "ans.answered": "{name}が回答しました",
};
