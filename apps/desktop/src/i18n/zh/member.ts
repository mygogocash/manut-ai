import type { member as en } from "../en/member";

export const member: Record<keyof typeof en, string> = {
  "member.back": "返回我的团队",
  "member.message": "给{name}发消息",
  "member.powers": "{name}可以做什么",
  "member.powersNote": "显示的是{name}目前的工作方式。无法在此页面更改权限。",
  "member.powersNone": "{name}目前没有列出任何内容。",
  "member.jobs": "最近的工作",
  "member.jobsLoading": "正在读取工作…",
  "member.jobsNone": "{name}还没有做过工作。",
  "member.jobsFailed": "无法读取{name}的工作。这并不表示没有工作。",
  "member.jobsOlder": "只读取了最新的工作，因此{name}较早的工作可能没有显示。",
  "member.retry": "重试",
  "member.why": "原因：{reason}",
};
