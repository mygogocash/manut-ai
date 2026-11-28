import type { setfind as en } from "../en/setfind";

export const setfind: Record<keyof typeof en, string> = {
  // search in Settings (item 167i): the field at the head of Settings' list, what it found and Clear; English first, copied into ja, ko and zh (the field's words are written in all three, as Settings › General is held in Chinese)
  "setfind.ph": "설정 검색",
  "setfind.clearAria": "검색 지우기",
  "setfind.clear": "지우기",
  "setfind.one": "“{q}” 결과 1개",
  "setfind.many": "“{q}” 결과 {n}개",
  "setfind.none": "“{q}”와(과) 일치하는 설정이 없습니다",
};
