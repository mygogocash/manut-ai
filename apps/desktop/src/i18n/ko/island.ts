import type { island as en } from "../en/island";

export const island: Record<keyof typeof en, string> = {
  // The iPhone app's Live Activity (item 242): status words and counts only
  "island.needsYou": "확인 필요",
  "island.workingShort": "작업 중",
  "island.working": "Manut 작업 중",
  "island.done": "완료",
  "island.stale": "최신 상태가 아니에요",
  "island.alertNeedsYou": "Manut가 확인을 기다려요",
  "island.alertWorking": "Manut가 작업하고 있어요",
};
