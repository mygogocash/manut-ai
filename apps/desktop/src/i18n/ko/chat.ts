import type { chat as en } from "../en/chat";

export const chat: Record<keyof typeof en, string> = {
  // chat (the chat column's own words)
  "chat.noBotsHint": "아직 사용할 수 있는 팀원이 없어요.",
  "chat.pick": "팀원을 선택하세요",
  "chat.connecting": "연결하는 중…",
  "chat.stuck": "Manut AI가 서비스에 연결할 수 없습니다. 연결을 확인한 후 다시 시도하세요.",
};
