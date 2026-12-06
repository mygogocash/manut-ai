import type { island as en } from "../en/island";

export const island: Record<keyof typeof en, string> = {
  // The iPhone app's Live Activity (item 242): status words and counts only
  "island.needsYou": "対応が必要",
  "island.workingShort": "作業中",
  "island.working": "Manut が作業中",
  "island.done": "完了",
  "island.stale": "最新の状態ではありません",
  "island.alertNeedsYou": "Manut があなたの対応を待っています",
  "island.alertWorking": "Manut が作業しています",
};
