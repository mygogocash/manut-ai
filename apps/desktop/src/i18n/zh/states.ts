import type { states as en } from "../en/states";

export const states: Record<keyof typeof en, string> = {
  // the redesign's state patterns, in the flow's words (docs/design/redesign/flows/states.html, item 321)
  "states.empty.title": "还没有作品",
  "states.empty.line": "请团队做一篇帖子、一个页面或一份价目表，成果会出现在这里。",
  "states.empty.try": "试试“{example}”",
  "states.loading.team": "正在加载团队。",
  "states.error.team": "无法加载团队。你的成员仍在工作。",
  "states.tryAgain": "重试",
  "states.offline": "已离线。恢复连接后会发送消息。",
  "states.offline.say": "已离线。",
  "states.trouble": "Manut AI 暂时遇到问题。你的团队的工作是安全的。",
  "states.trouble.say": "Manut AI 暂时遇到问题。",
  "states.online.say": "已恢复在线。",
  "states.waitingToSend": "等待发送",
  "states.onlyCanApprove": "只有 {name} 可以批准。",
  "states.partial": "已发送 {done}/{total} 条提醒",
  "states.sent": "已发送",
  "states.noLine": "没有 LINE 账号",
  "states.sentAt": "已发送 · {time}",
  "states.saved": "已保存",
  "states.removed": "已删除",
  "states.waitingForYou": "等你处理",
  "states.paused": "所有成员已暂停。在你恢复之前不会发送任何内容。",
  "states.paused.say": "所有成员已暂停。",
  "states.resume": "恢复",
};
