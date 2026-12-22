import type { chat as en } from "../en/chat";

export const chat: Record<keyof typeof en, string> = {
  // chat (the chat column's own words)
  "chat.noBotsHint": "아직 사용할 수 있는 팀원이 없어요.",
  "chat.pick": "팀원을 선택하세요",
  "chat.connecting": "연결하는 중…",
  "chat.stuck": "Manut AI가 서비스에 연결할 수 없습니다. 연결을 확인한 후 다시 시도하세요.",
  "chat.notSentSwitching": "보내지 않았습니다: 워크스페이스를 전환하는 중입니다. 잠시 후 다시 보내세요.",
  "chat.notSentMoved": "보내지 않았습니다: 보내기 전에 다른 워크스페이스가 표시되었습니다.",
  "chat.notSentSwitchBegan": "보내지 않았습니다: 보내기 전에 워크스페이스 전환이 시작되었습니다. 다시 보내세요.",
};
