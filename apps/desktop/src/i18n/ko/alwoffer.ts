import type { alwoffer as en } from "../en/alwoffer";

export const alwoffer: Record<keyof typeof en, string> = {
  "alwoffer.label": "제안: “{name}”의 야간 답장",
  "alwoffer.ask": "“{name}”의 최근 답장 {count}개가 쓴 그대로 승인되었습니다. {from}부터 {to}까지 손님의 프로젝트가 어디쯤인지 묻는 질문에는 매번 묻지 않고 답장할까요?",
  "alwoffer.covers": "그 시간 동안 프로젝트가 어디쯤인지 알려 주는 답장만 해당됩니다. 돈, 환불, 게시물, 삭제는 지금처럼 먼저 묻습니다.",
  "alwoffer.allow": "이 루틴에 허용",
  "alwoffer.notNow": "나중에",
  "alwoffer.checkFailed": "이 제안을 확인하지 못했습니다. 이 작업으로 켜진 것은 없습니다. 다시 시도해 주세요.",
  "alwoffer.declineFailed": "‘나중에’를 확인하지 못했습니다. 다시 시도해 주세요.",
  "alwoffer.gone": "이 제안은 닫혔습니다. 이 작업으로 켜진 것은 없습니다.",
};
