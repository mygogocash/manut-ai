import type { second as en } from "../en/second";

export const second: Record<keyof typeof en, string> = {
  "second.loadingTitle": "正在准备此视图",
  "second.loadingNote": "主界面正在发送它，请稍候。",
  "second.disconnectedTitle": "正在等待主界面",
  "second.disconnectedNote": "此界面暂时无法连接到主界面。它会不断重试，一旦连上就会重新显示该视图。",
  "second.failedTitle": "此视图无法在这里显示",
  "second.failedNote": "请关闭此界面，然后从主界面重试。",
};
