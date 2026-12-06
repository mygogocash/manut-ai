import type { ui as en } from "../en/ui";

export const ui: Record<keyof typeof en, string> = {
  "ui.working": "处理中",
  // the kit's controls' own words (packages/ui-kit/src/words.tsx, item 321)
  "ui.left": "还可输入 {n} 字",
  "ui.limit": "最多 {n} 个字。",
  "ui.undo": "撤销",
  "ui.undoAvailable": "{note}。可以撤销。",
  "ui.loading": "正在加载。",
  "ui.stillLoading": "仍在加载。你可以先离开此页面。",
};
