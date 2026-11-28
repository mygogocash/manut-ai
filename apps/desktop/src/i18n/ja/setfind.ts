import type { setfind as en } from "../en/setfind";

export const setfind: Record<keyof typeof en, string> = {
  // search in Settings (item 167i): the field at the head of Settings' list, what it found and Clear; English first, copied into ja, ko and zh (the field's words are written in all three, as Settings › General is held in Chinese)
  "setfind.ph": "設定を検索",
  "setfind.clearAria": "検索をクリア",
  "setfind.clear": "クリア",
  "setfind.one": "「{q}」の結果: 1件",
  "setfind.many": "「{q}」の結果: {n}件",
  "setfind.none": "「{q}」に一致する設定はありません",
};
