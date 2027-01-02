// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { needs as en } from "../en/needs";

export const needs: Record<keyof typeof en, string> = {
  // sidebar (the Needs-you list above BOTS)
  "needs.more": "+{n} 项",
  "needs.one": "1 项待你处理",
  "needs.many": "{n} 项待你处理",
  "needs.list": "等待你的回复",
  "needs.approve": "审批",
  "needs.question": "提问",
  "needs.emptyTitle": "没有需要你处理的事",
  "needs.emptyText": "团队要发送、付款或公开发布内容时，会先在这里问你。",
  // Needs you says since when an ask waits; History's chips and kinds
  "needs.since": "自 {when} 起等待",
  "needs.workflow": "工作流",
  "needs.workflowAsk": "第 {step}/{steps} 步询问你：{text} 请打开对应泳道查看；“继续”或“结束运行”在 设置 › 工作流 的卡片上。",
  "needs.terminal": "{agent} 正在终端里等你回复。请打开终端查看并在那里回答。",
  // Needs you's states (item 362): while it loads, when it could not load, many waiting at once, a deleted chat, and the day's count
  "needs.loading": "正在加载待处理的事项。",
  "needs.loadError": "无法加载待处理的事项。",
  "needs.retrying": "正在重试…",
  "needs.waiting": "{n} 项等待中",
  "needs.waitingOldest": "{n} 项等待中，最早的在前",
  "needs.openChat": "打开聊天",
  "needs.groupName": "{who}，{n} 项等待中",
  "needs.deletedChat": "来自已删除的聊天",
  "needs.answeredToday": "你今天已回复 {n} 项",
};
