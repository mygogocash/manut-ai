import type { customize as en } from "../en/customize";

export const customize: Record<keyof typeof en, string> = {
  "customize.automations": "팀이 정해진 일정에 따라 하는 작업",
  "customize.allRoutines": "모든 루틴",
  "customize.plugins": "팀원이 쓸 수 있는 기술과 도구",
  "customize.emptyTitle": "아직 기억한 것이 없어요",
  "customize.emptyText": "팀이 내 비즈니스에 대해 알게 된 것이 여기에 표시돼요.",
  // 맞춤 설정 › 연결: 이 Mac을 워크스페이스의 아웃포스트로
  "customize.tab.memory": "기억과 루틴",
  "customize.tab.connections": "연결",
  "customize.rules.title": "비즈니스 규칙",
  "customize.rules.hint": "누가 일을 맡든 팀 모두가 항상 따릅니다.",
  "customize.rules.add": "규칙 추가",
  "customize.rules.label": "팀을 위한 규칙",
  "customize.rules.placeholder": "예: 확인 없이 임의로 할인하지 않기",
  "customize.rules.empty": "아직 비즈니스 규칙이 없습니다. 팀 모두가 같은 기준을 따르도록 추가해 보세요.",
  "customize.rules.edit": "수정",
  "customize.rules.remove": "삭제",
  "customize.rules.removeAsk": "이 규칙을 삭제할까요? 팀이 더 이상 이 규칙을 따르지 않습니다.",
  "customize.rules.removeYes": "삭제하기",
  "customize.rules.guard": "먼저 확인이 필요한 작업은 규칙으로 바꿀 수 없습니다. 전송, 게시, 결제, 삭제는 매번 확인합니다.",
  "customize.rules.duplicate": "이미 같은 규칙이 있습니다.",
};
