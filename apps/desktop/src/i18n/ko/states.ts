import type { states as en } from "../en/states";

export const states: Record<keyof typeof en, string> = {
  // the redesign's state patterns, in the flow's words (docs/design/redesign/flows/states.html, item 321)
  "states.empty.title": "아직 만든 게 없어요",
  "states.empty.line": "게시물, 페이지, 가격표를 부탁하면 여기에 나타나요.",
  "states.empty.try": "“{example}” 부탁해 보기",
  "states.loading.team": "팀을 불러오는 중이에요.",
  "states.error.team": "팀을 불러오지 못했어요. 팀원들은 계속 일하고 있어요.",
  "states.tryAgain": "다시 시도",
  "states.offline": "오프라인이에요. 다시 연결되면 메시지를 보낼게요.",
  "states.offline.say": "오프라인.",
  "states.trouble": "Manut AI에 문제가 생겼어요. 팀의 작업은 안전해요.",
  "states.trouble.say": "Manut AI에 문제가 생겼어요.",
  "states.online.say": "다시 온라인이에요.",
  "states.waitingToSend": "보내기 대기 중",
  "states.onlyCanApprove": "{name}님만 승인할 수 있어요.",
  "states.partial": "알림 {total}개 중 {done}개 보냄",
  "states.sent": "보냄",
  "states.noLine": "LINE 계정 없음",
  "states.sentAt": "보냄 · {time}",
  "states.saved": "저장했어요",
  "states.removed": "삭제했어요",
  "states.waitingForYou": "회원님을 기다리는 중",
  "states.paused": "모두 일시 중지됐어요. 다시 시작할 때까지 아무것도 보내지 않아요.",
  "states.paused.say": "모두 일시 중지됐어요.",
  "states.resume": "다시 시작",
};
