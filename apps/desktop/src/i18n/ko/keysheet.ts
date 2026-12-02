import type { keysheet as en } from "../en/keysheet";

export const keysheet: Record<keyof typeof en, string> = {
  // the key sheet (item 167d): every key by group, with a search; written in ja, ko and zh with Settings › Shortcuts (item 99), which reads the group names
  "keysheet.title": "키보드 단축키",
  "keysheet.ph": "단축키 검색",
  "keysheet.none": "“{q}”와(과) 맞는 단축키가 없습니다",
  "keysheet.changeFor": "“{action}”의 키 변경",
  "keysheet.open": "{where}에서 단축키 변경",
  "keysheet.group.go": "이동",
  "keysheet.group.chat": "채팅",
  "keysheet.group.panels": "패널",
  "keysheet.group.terminals": "터미널",
  "keysheet.group.help": "도움말",
};
