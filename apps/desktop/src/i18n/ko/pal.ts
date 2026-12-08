import type { pal as en } from "../en/pal";

export const pal: Record<keyof typeof en, string> = {
  "pal.title": "명령 팔레트",
  "pal.ph": "채팅, 팀원, 작업 검색",
  "pal.go": "이동",
  "pal.do": "작업",
  "pal.chats": "채팅",
  "pal.history": "기록에서 \"{q}\" 검색",
  "pal.none": "찾은 것이 없습니다",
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
  "pal.recent": "최근",
  "pal.member": "팀원",
  "pal.count": "결과 {n}개",
  "pal.count1": "결과 1개",
  "pal.noneIn": "채팅 {n}개에서 \"{q}\"와 일치하는 것이 없습니다",
  "pal.noneIn1": "채팅 1개에서 \"{q}\"와 일치하는 것이 없습니다",
  "pal.askManut": "대신 Manut에게 묻기",
  // the bottom terminal panel's row, worded by its state (item 354)
  "pal.terminalsShow": "터미널 표시",
  "pal.terminalsHide": "터미널 숨기기",
};
