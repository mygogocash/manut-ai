import type { setfind as en } from "../en/setfind";

export const setfind: Record<keyof typeof en, string> = {
  // search in Settings (item 167i): the field at the head of Settings' list, what it found and Clear; English first, copied into ja, ko and zh (the field's words are written in all three, as Settings › General is held in Chinese)
  "setfind.ph": "搜索设置",
  "setfind.clearAria": "清除搜索",
  "setfind.clear": "清除",
  "setfind.one": "“{q}”的 1 个结果",
  "setfind.many": "“{q}”的 {n} 个结果",
  "setfind.none": "没有与“{q}”匹配的设置",
};
