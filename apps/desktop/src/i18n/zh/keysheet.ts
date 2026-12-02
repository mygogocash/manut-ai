import type { keysheet as en } from "../en/keysheet";

export const keysheet: Record<keyof typeof en, string> = {
  // the key sheet (item 167d): every key by group, with a search; written in ja, ko and zh with Settings › Shortcuts (item 99), which reads the group names
  "keysheet.title": "键盘快捷键",
  "keysheet.ph": "搜索快捷键",
  "keysheet.none": "没有与“{q}”匹配的快捷键",
  "keysheet.changeFor": "更改“{action}”的按键",
  "keysheet.open": "在{where}中更改快捷键",
  "keysheet.group.go": "前往",
  "keysheet.group.chat": "聊天",
  "keysheet.group.panels": "面板",
  "keysheet.group.terminals": "终端",
  "keysheet.group.help": "帮助",
};
