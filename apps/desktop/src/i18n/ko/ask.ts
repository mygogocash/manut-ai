import type { ask as en } from "../en/ask";

export const ask: Record<keyof typeof en, string> = {
  // the "say it in words" box on Automations and Plugins
  "ask.to": "{bot}에게 보내기",
  "ask.pickBot": "팀원 고르기",
  "ask.send": "{bot} 채팅으로 보내기",
  "ask.offline": "{bot}에 연결할 수 없어요. 인터넷 연결을 확인한 뒤 다시 해 보세요.",
  "ask.allowCmd": "{cmd} 허용할까요?",
  "ask.allowThis": "이 명령을 허용할까요?",
  "ask.questions": "질문 {n}개: {first}",
  "ask.sessionEnded": "이 채팅은 끝났어요",
  "ask.escWaiting": "{name}이(가) 답을 기다리고 있어요",
};
