import type { ui as en } from "../en/ui";

export const ui: Record<keyof typeof en, string> = {
  "ui.working": "กำลังทำ",
  // the kit's controls' own words (packages/ui-kit/src/words.tsx, item 321)
  "ui.left": "เหลืออีก {n}",
  "ui.limit": "ไม่เกิน {n} ตัวอักษร",
  "ui.undo": "เลิกทำ",
  "ui.undoAvailable": "{note} กดเลิกทำได้",
  "ui.loading": "กำลังโหลด",
  "ui.stillLoading": "ยังโหลดอยู่ ออกไปหน้าอื่นก่อนได้นะ",
};
