import type { resume as en } from "../en/resume";

export const resume: Record<keyof typeof en, string> = {
  "resume.paused": "Manut AI 重启时已暂停",
  "resume.pausedShort": "已暂停",
  "resume.resume": "继续",
  "resume.historyMissing": "正在运行，历史记录不可用",
  "resume.reconnecting": "正在重新连接助手，历史记录会自动恢复。",
};
