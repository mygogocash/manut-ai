import type { ans as en } from "../en/ans";

export const ans: Record<keyof typeof en, string> = {
  // The row under an answer, and a message that did not send (item 324)
  "ans.acts": "답변 작업",
  "ans.noCost": "비용이 보고되지 않음",
  "ans.didntSend": "보내지 못했어요",
  "ans.tryAgain": "다시 시도",
  "ans.tryTip": "메시지를 입력창에 다시 넣어 다시 보낼 수 있게 해요",
  "ans.answered": "{name}가 답했어요",
  "ans.stoppedMark": "멈춤",
  "ans.stopNone": "이 턴을 멈췄어요. 보낸 것은 없어요.",
  "ans.stopPlain": "이 턴을 멈췄어요.",
  "ans.stopSent1": "이 턴을 멈췄어요. 승인한 작업은 1건이고, 이미 실행됐을 수 있어요.",
  "ans.stopSent": "이 턴을 멈췄어요. 승인한 작업은 {n}건이고, 이미 실행됐을 수 있어요.",
  "ans.failHalf": "답변이 중간에 멈췄어요: {why}",
  "ans.failHalfPlain": "답변이 중간에 멈췄어요.",
  "ans.failNone": "답변이 오지 않았어요: {why}",
  "ans.failNonePlain": "답변이 오지 않았어요.",
  "ans.working": "{name} 작업 중: {line}",
  "ans.versionOf": "답변 {n} / {m}",
  "ans.versionPrev": "이전 답변",
  "ans.versionNext": "다음 답변",
};
