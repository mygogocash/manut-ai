import type { sq as en } from "../en/sq";

export const sq: Record<keyof typeof en, string> = {
  // steer queue
  "sq.sendNow": "지금 보내기",
  "sq.sendNowTip": "진행 중인 답을 멈추고 이 메시지를 다음으로 보내요",
  "sq.steer": "Steer",
  "sq.steerTip": "멈추지 않고 진행 중인 답에 전달해요",
  "sq.edit": "수정",
  "sq.editTip": "입력창으로 되돌려요",
  "sq.delete": "삭제",
  "sq.deleteTip": "보내지 않아요",
  "sq.unknown": "이미 답에 들어갔을 수 있어요",
  "sq.unused": "쓰이지 않음 · 답이 먼저 멈췄어요",
  "sq.send": "보내기",
  "sq.sendTip": "새 메시지로 보내요",
  "sq.queued": "대기 중: {name} 님이 끝나면 보내요",
  "sq.labelSteer": "대기 중 · ↵ 멈추지 않고 지금 답에 추가",
  "sq.labelNow": "대기 중 · ↵ 지금 답을 멈추고 다음으로 전송",
  "sq.labelHanded": "에이전트에 전달됨 · 다음 순서로 실행",
  "sq.unknownDetail": "전달 여부가 확실하지 않습니다. 위의 답을 확인한 뒤 ↵ 보내기를 누르거나 삭제해 주세요.",
  "sq.unusedDetail": "이전 답이 먼저 멈춰 보내지지 않았습니다. ↵ 보내기로 다시 보내거나 삭제해 주세요.",
  "sq.turnEnded": "이전 답이 먼저 끝났습니다. 보내기 전에 확인할 수 있도록 입력창으로 되돌렸습니다.",
  "sq.target.steer": "받는 대상 {target}: Enter는 멈추지 않고 지금 답에 추가 ({mod}Enter는 대기)",
  "sq.target.queue": "받는 대상 {target}: Enter는 이 답이 끝난 뒤 전송 ({mod}Enter는 멈추지 않고 지금 추가)",
  "sq.target.noSteer": "받는 대상 {target}: 진행 중인 답을 멈추지 않고 끝난 뒤 전송 (Enter 또는 {mod}Enter)",
  "sq.target.compare": "{target} ({option})",
};
