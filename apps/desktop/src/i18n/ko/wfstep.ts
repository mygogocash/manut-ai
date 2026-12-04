import type { wfstep as en } from "../en/wfstep";

export const wfstep: Record<keyof typeof en, string> = {
  // item 273: steps that ask, wait or choose, and a workflow's own level
  "wfstep.ask": "사용자에게 묻기: {text}",
  "wfstep.wait.one": "1분 기다리기.",
  "wfstep.wait.many": "{n}분 기다리기.",
  "wfstep.if": "에이전트의 마지막 답에 \"{has}\"가 있으면 {yes}(으)로, 없으면 {no}(으)로 이동합니다.",
  "wfstep.to.step": "{n}단계",
  "wfstep.to.end": "끝",
  "wfstep.level": "Kit이 혼자 하는 범위",
  "wfstep.level.note": "이 프로젝트 자체의 다이얼을 넘지 않으며, 저장된 규칙도 쓰지 않습니다",
  "wfstep.live.ask": "{steps}단계 중 {step}단계가 질문합니다: {text}",
  "wfstep.live.wait": "{at}까지 대기 중, {steps}단계 중 {step}단계",
  "wfstep.go": "계속",
  "wfstep.end": "실행 끝내기",
  "wfstep.lane.ask": "워크플로가 {step}단계에서 기다리고 있습니다: {text} 설정 › 워크플로의 카드에서 계속 또는 실행 끝내기를 누르세요.",
  "wfstep.careful.level": "워크플로 파일은 레인에 더 높은 수준을 지정할 수 있으며, 편집과 안전한 명령까지 가능합니다. 그러면 레인은 그 수준과 프로젝트 자체 다이얼 중 낮은 쪽을 쓰고, 저장된 규칙은 쓰지 않습니다.",
  "wfstep.lane.level": "이 레인은 워크플로 \"{name}\"을(를) 실행합니다. Kit이 여기서 혼자 하는 범위는 파일이 정하며, 이 프로젝트 자체의 다이얼을 넘지 않고 저장된 규칙도 적용되지 않습니다.",
};
