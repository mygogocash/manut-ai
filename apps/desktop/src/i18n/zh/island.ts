import type { island as en } from "../en/island";

export const island: Record<keyof typeof en, string> = {
  // The iPhone app's Live Activity (item 242): status words and counts only
  "island.needsYou": "需要你处理",
  "island.workingShort": "进行中",
  "island.working": "Manut 进行中",
  "island.done": "完成",
  "island.stale": "不是最新状态",
  "island.alertNeedsYou": "Manut 需要你处理",
  "island.alertWorking": "Manut 正在工作",
};
