import type { ask as en } from "../en/ask";

export const ask: Record<keyof typeof en, string> = {
  // the "say it in words" box on Automations and Plugins
  "ask.to": "发给 {bot}",
  "ask.pickBot": "选择团队成员",
  "ask.send": "发送到 {bot} 的聊天",
  "ask.offline": "无法连接到 {bot}。请检查网络，然后重试。",
  "ask.allowCmd": "允许 {cmd}？",
  "ask.allowThis": "允许这条命令？",
  "ask.questions": "{n} 个问题：{first}",
  "ask.sessionEnded": "这个聊天已结束",
  "ask.escWaiting": "{name} 正在等你的回答",
};
