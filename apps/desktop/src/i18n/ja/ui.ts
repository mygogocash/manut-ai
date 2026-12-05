import type { ui as en } from "../en/ui";

export const ui: Record<keyof typeof en, string> = {
  "ui.working": "作業中",
  // the kit's controls' own words (packages/ui-kit/src/words.tsx, item 321)
  "ui.left": "あと{n}文字",
  "ui.limit": "{n}文字までです。",
  "ui.undo": "元に戻す",
  "ui.undoAvailable": "{note}。元に戻せます。",
  "ui.loading": "読み込み中。",
  "ui.stillLoading": "まだ読み込んでいます。このページを離れても大丈夫です。",
};
