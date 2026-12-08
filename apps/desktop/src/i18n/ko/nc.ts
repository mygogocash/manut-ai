import type { nc as en } from "../en/nc";

export const nc: Record<keyof typeof en, string> = {
  // The new-chat screen (item 324)
  "nc.hi.morning": "좋은 아침이에요, {name}님. 무엇을 도와드릴까요?",
  "nc.hi.afternoon": "좋은 오후예요, {name}님. 무엇을 도와드릴까요?",
  "nc.hi.evening": "좋은 저녁이에요, {name}님. 무엇을 도와드릴까요?",
  "nc.hi.morning0": "좋은 아침이에요. 무엇을 도와드릴까요?",
  "nc.hi.afternoon0": "좋은 오후예요. 무엇을 도와드릴까요?",
  "nc.hi.evening0": "좋은 저녁이에요. 무엇을 도와드릴까요?",
  "nc.strip": "이 채팅의 용도",
  "nc.chat": "채팅",
  "nc.make": "{kit}와 만들기",
  "nc.needsNet": "연결이 필요해요",
  "nc.troubleWait": "Manut AI 복구를 기다리는 중이에요",
  "nc.offline": "오프라인이에요. 입력한 내용은 다시 연결될 때까지 여기에 남아요.",
  "nc.ph.chat": "{name}에게 무엇이든 물어보세요",
  "nc.ph.make": "{kit}에게 무엇을 만들게 할까요?",
  "nc.starters": "시작 문장",
  "nc.starter": "시작 문장: {words}",
  "nc.offTitle": "채팅이 꺼져 있어요",
  "nc.offText": "팀과 채팅할 수 있게 해 달라고 {owner}에게 요청하세요.",
  "nc.theOwner": "소유자",
};
