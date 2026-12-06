import type { cost as en } from "../en/cost";

export const cost: Record<keyof typeof en, string> = {
  "cost.line": "연 뒤로: {what}",
  "cost.lineTitle": "이 채팅을 연 뒤 답변에 쓰인 양(런타임이 알려 준 대로): 답변 {n}개에 {what}",
};
