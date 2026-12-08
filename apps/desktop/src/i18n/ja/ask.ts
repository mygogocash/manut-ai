import type { ask as en } from "../en/ask";

export const ask: Record<keyof typeof en, string> = {
  // the "say it in words" box on Automations and Plugins
  "ask.to": "{bot} に送る",
  "ask.pickBot": "チームメンバーを選ぶ",
  "ask.send": "{bot} のチャットに送信",
  "ask.offline": "{bot} に接続できません。インターネットの接続を確認して、もう一度お試しください。",
  "ask.allowCmd": "{cmd} を許可しますか？",
  "ask.allowThis": "このコマンドを許可しますか？",
  "ask.questions": "質問 {n} 件: {first}",
  "ask.sessionEnded": "このチャットは終了しました",
  "ask.escWaiting": "{name} があなたの返事を待っています",
};
