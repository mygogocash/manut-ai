import type { chat as en } from "../en/chat";

export const chat: Record<keyof typeof en, string> = {
  // chat (the chat column's own words)
  "chat.noBotsHint": "还没有可用的团队成员。",
  "chat.pick": "选择一个团队成员",
  "chat.connecting": "正在连接…",
  "chat.stuck": "Manut AI 暂时无法连接到它的服务。请检查网络后重试。",
  "chat.notSentSwitching": "未发送：正在切换工作区。请稍后再发送。",
  "chat.notSentMoved": "未发送：发送前已显示另一个工作区。",
  "chat.notSentSwitchBegan": "未发送：发送前已开始切换工作区。请再发送一次。",
};
