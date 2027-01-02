import type { given as en } from "../en/given";

export const given: Record<keyof typeof en, string> = {
  "given.to": "{lead} 把这项工作交给了 {who}",
  "given.working": "{who} 正在处理",
  "given.asks": "{who} 在等你回复",
  "given.drafted": "{who} 的草稿写好了",
  "given.done": "{who} 已经做完了",
  "given.failed": "{who} 没能完成这项工作",
  "given.unconfirmed": "无法确认是否已发出",
  "given.stopped": "已停止。没有发送任何内容",
  "given.lost": "现在看不到 {who} 在做什么",
  "given.pruned": "超过 30 天的工作记录已不再保留",
  "given.why": "查看原因",
};
