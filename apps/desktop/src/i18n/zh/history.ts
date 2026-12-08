import type { history as en } from "../en/history";

export const history: Record<keyof typeof en, string> = {
  "history.find": "搜索历史记录",
  "history.findPh": "搜索标题和所有消息",
  "history.reading": "正在读取较早的聊天…",
  "history.emptyTitle": "还没有记录",
  "history.emptyText": "与 Manut 和团队的聊天会按从新到旧的顺序显示在这里。",
  "history.none": "没有与“{q}”匹配的聊天",
  // where a job (the canvas beside the page) and the activity log are opened from
  "history.kind.job": "工作",
  "history.show": "显示",
  "history.lane.all": "全部",
  "history.archive": "归档",
  "history.archiveN": "归档 ({n})",
  "history.pastMore": "显示已导入项目中 Claude Code 和 Codex 各自最新的 {n} 个聊天。",
  "history.pastPartial": "Claude Code 或 Codex 的部分较早聊天无法读取,因此本次搜索未包含它们。",
};
