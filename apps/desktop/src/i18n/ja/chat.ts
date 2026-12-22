import type { chat as en } from "../en/chat";

export const chat: Record<keyof typeof en, string> = {
  // chat (the chat column's own words)
  "chat.noBotsHint": "まだ利用できるチームメンバーがありません。",
  "chat.pick": "チームメンバーを選択してください",
  "chat.connecting": "接続中…",
  "chat.stuck": "Manut AI がサービスに接続できません。接続を確認して、もう一度お試しください。",
  "chat.notSentSwitching": "送信していません: ワークスペースを切り替えています。少し待ってから、もう一度送信してください。",
  "chat.notSentMoved": "送信していません: 送信する前に別のワークスペースが表示されました。",
  "chat.notSentSwitchBegan": "送信していません: 送信する前にワークスペースの切り替えが始まりました。もう一度送信してください。",
};
