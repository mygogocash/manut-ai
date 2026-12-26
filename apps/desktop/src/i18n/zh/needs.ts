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
  "needs.workflow": "Workflow",
  "needs.workflowAsk": "Step {step} of {steps} asks you: {text} Open its lane to read it; Go on or End the run is on the workflow's card in Settings › Workflows.",
  "needs.terminal": "{agent} is waiting for you in its terminal. Open it to read and answer there.",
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
