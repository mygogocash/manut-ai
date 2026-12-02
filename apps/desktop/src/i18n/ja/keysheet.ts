import type { keysheet as en } from "../en/keysheet";

export const keysheet: Record<keyof typeof en, string> = {
  // the key sheet (item 167d): every key by group, with a search; written in ja, ko and zh with Settings › Shortcuts (item 99), which reads the group names
  "keysheet.title": "キーボードショートカット",
  "keysheet.ph": "ショートカットを検索",
  "keysheet.none": "「{q}」に合うショートカットはありません",
  "keysheet.changeFor": "「{action}」のキーを変更",
  "keysheet.open": "{where} でショートカットを変更",
  "keysheet.group.go": "移動",
  "keysheet.group.chat": "チャット",
  "keysheet.group.panels": "パネル",
  "keysheet.group.terminals": "ターミナル",
  "keysheet.group.help": "ヘルプ",
};
