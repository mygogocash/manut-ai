// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { needs as en } from "../en/needs";

export const needs: Record<keyof typeof en, string> = {
  // sidebar (the Needs-you list above BOTS)
  "needs.more": "+{n}개 더",
  "needs.one": "1개 확인 필요",
  "needs.many": "{n}개 확인 필요",
  "needs.list": "답을 기다리는 중",
  "needs.approve": "승인",
  "needs.question": "질문",
  "needs.emptyTitle": "확인할 일이 없어요",
  "needs.emptyText": "팀이 무언가를 보내거나, 돈을 쓰거나, 공개하려고 할 때는 먼저 여기서 물어봐요.",
  // Needs you says since when an ask waits; History's chips and kinds
  "needs.since": "{when}부터 기다리는 중",
  "needs.workflow": "워크플로",
  "needs.workflowAsk": "{steps}단계 중 {step}단계에서 확인을 요청했습니다: {text} 레인을 열어 확인하세요. 계속 진행하거나 실행을 끝내려면 설정 › 워크플로의 카드를 사용하세요.",
  "needs.terminal": "{agent}이(가) 터미널에서 답변을 기다리고 있습니다. 터미널을 열어 확인하고 답해 주세요.",
  // Needs you's states (item 362): while it loads, when it could not load, many waiting at once, a deleted chat, and the day's count
  "needs.loading": "기다리는 일을 불러오는 중이에요.",
  "needs.loadError": "기다리는 일을 불러오지 못했어요.",
  "needs.retrying": "다시 시도하는 중…",
  "needs.waiting": "{n}개 대기 중",
  "needs.waitingOldest": "{n}개 대기 중, 오래된 순",
  "needs.openChat": "채팅 열기",
  "needs.groupName": "{who}, {n}개 대기 중",
  "needs.deletedChat": "삭제된 채팅에서 온 요청",
  "needs.answeredToday": "오늘 {n}건에 답했어요",
};
