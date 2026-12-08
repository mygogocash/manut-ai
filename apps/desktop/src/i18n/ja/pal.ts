import type { pal as en } from "../en/pal";

export const pal: Record<keyof typeof en, string> = {
  "pal.title": "コマンドパレット",
  "pal.ph": "チャット、チームのメンバー、操作を検索",
  "pal.go": "移動",
  "pal.do": "操作",
  "pal.chats": "チャット",
  "pal.history": "履歴で「{q}」を検索",
  "pal.none": "見つかりません",
  "pal.footOpen": "opens the marked row",
  "pal.footClose": "closes",
  "pal.footSearch": "opens this menu from any screen",
  "pal.lanes": "Lanes",
  "pal.laneActions": "Lane actions",
  "pal.switcher": "Switch lanes",
  "pal.bucket.needs": "Needs you",
  "pal.bucket.unseen": "Not opened yet",
  "pal.bucket.working": "Working",
  "pal.bucket.recent": "Recent",
  "pal.switchHelp": "Press again to move, Shift to go back. Release the modifier to open. Esc cancels.",
  "pal.switchKeysHelp": "Arrows to move, Enter to open. Esc cancels.",
  // ⌘K as the sidebar's Search (item 323, chat.md "Search everything"): the newest chats before anything is typed, the members
  // found by name, how many results a screen reader hears, and the way forward when nothing matches
  "pal.recent": "最近",
  "pal.member": "チームのメンバー",
  "pal.count": "{n} 件の結果",
  "pal.count1": "1 件の結果",
  "pal.noneIn": "{n} 件のチャットに「{q}」に一致するものはありません",
  "pal.noneIn1": "1 件のチャットに「{q}」に一致するものはありません",
  "pal.askManut": "代わりに Manut に聞く",
  // the bottom terminal panel's row, worded by its state (item 354)
  "pal.terminalsShow": "ターミナルを表示",
  "pal.terminalsHide": "ターミナルを非表示",
};
