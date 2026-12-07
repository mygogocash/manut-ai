import type { cmp as en } from "../en/cmp";

export const cmp: Record<keyof typeof en, string> = {
  "cmp.skillHint": "{bot}의 스킬 목록이 없어요. 메시지 맨 앞에 스킬 이름을 전부 입력하세요. 예: {example}",
  "cmp.skillSigil": "스킬은 메시지 어디에서나 $로 입력해요. 예: {example}. / 명령어는 입력한 그대로 {bot}에게 보내요.",
  "cmp.removeReply": "답장 대상 지우기",
  "cmp.remove": "지우기",
  "cmp.offline": "{bot} 오프라인",
  "cmp.replyThere": "{bot}에게 거기에 올릴 내용을 말하세요",
  "cmp.asking": "위에서 답하거나 입력해서 답하세요",
  "cmp.message": "{bot}에게 메시지",
  "cmp.stop": "멈추기",
  "cmp.send": "보내기",
  "cmp.regen": "다시 생성",
  "cmp.regenTip": "마지막 메시지를 다시 보내 새 답변을 받습니다",
  // The box's offline and server-trouble chips, length counter and + menu (item 324, 237v)
  "cmp.away": "오프라인 · 임시 저장됨",
  "cmp.trouble": "Manut AI에 문제 발생 · 임시 저장됨",
  "cmp.count": "{n} / {max}",
  "cmp.countSay": "{max}자 중 {n}자",
  "cmp.tooLong": "메시지로 보낼 수 있는 길이({max}자)를 넘었어요. 파일로 첨부하세요.",
  "cmp.asFile": "파일로 첨부",
  "cmp.leftOut": "텍스트가 너무 길어 임시 저장에 다 담지 못해서 끝부분이 빠졌어요.",
  "cmp.plus.files": "파일",
  "cmp.plus.teammate": "팀원",
  "cmp.plus.skills": "스킬",
  "cmp.plus.actions": "작업",
};
