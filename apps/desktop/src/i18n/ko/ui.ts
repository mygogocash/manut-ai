import type { ui as en } from "../en/ui";

export const ui: Record<keyof typeof en, string> = {
  "ui.working": "작업 중",
  // the kit's controls' own words (packages/ui-kit/src/words.tsx, item 321)
  "ui.left": "{n}자 남음",
  "ui.limit": "{n}자까지 쓸 수 있어요.",
  "ui.undo": "되돌리기",
  "ui.undoAvailable": "{note}. 되돌릴 수 있어요.",
  "ui.loading": "불러오는 중.",
  "ui.stillLoading": "아직 불러오는 중이에요. 이 페이지를 떠나도 괜찮아요.",
};
