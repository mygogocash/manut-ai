import type { pal as en } from "../en/pal";

export const pal: Record<keyof typeof en, string> = {
  "pal.title": "命令面板",
  "pal.ph": "搜索聊天、团队成员和操作",
  "pal.go": "前往",
  "pal.do": "操作",
  "pal.chats": "聊天",
  "pal.history": "在历史记录中搜索“{q}”",
  "pal.none": "没有找到",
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
  "pal.member": "团队成员",
  "pal.count": "{n} 个结果",
  "pal.count1": "1 个结果",
  "pal.noneIn": "在 {n} 个聊天中没有与“{q}”匹配的内容",
  "pal.noneIn1": "在 1 个聊天中没有与“{q}”匹配的内容",
  "pal.askManut": "改为问 Manut",
  // the bottom terminal panel's row, worded by its state (item 354)
  "pal.terminalsShow": "显示终端",
  "pal.terminalsHide": "隐藏终端",
};
