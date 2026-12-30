import type { ef as en } from "../en/ef";

export const ef: Record<keyof typeof en, string> = {
  // the effort card (item 132): the chip while it is open, the card's title with no levels, its buttons and the slider
  "ef.select": "생각의 깊이 선택",
  "ef.standard": "표준",
  "ef.none": "이 모델에는 고를 수 있는 생각의 깊이가 없습니다.",
  "ef.reset": "기본값으로 되돌리기",
  "ef.chooseModel": "모델 고르기",
  "ef.selectModel": "모델 선택",
  "ef.back": "뒤로",
  "ef.slider": "생각의 깊이",
  // the one-click Ultrathink row, Claude Code chats only: a visible line in the draft
  "ef.utTitle": "이 메시지에 Ultrathink",
  "ef.utAdds": "이 메시지 맨 위에 “Ultrathink:”를 넣어 Claude Code가 더 꼼꼼히 생각하게 합니다.",
  "ef.utTyped": "끄려면 메시지에서 “ultrathink”를 지우세요.",
  "ef.utSlash": "Claude Code는 슬래시 명령 안의 ultrathink를 읽지 않습니다.",
  "ef.hint.none": "추가 생각 단계 없이 가장 빠르게 답해요. 같은 모델을 써요.",
  "ef.hint.low": "짧게 생각해서 더 빠르고 사용량도 적어요. 같은 모델을 써요.",
  "ef.hint.medium": "생각하는 시간, 깊이, 사용량의 균형을 맞춰요. 같은 모델을 써요.",
  "ef.hint.high": "어려운 작업에 더 오래 생각해요. 시간이 더 걸리고 한도도 더 써요.",
  "ef.hint.max": "가장 어려운 작업에 가장 깊이 생각해요. 가장 오래 걸리고 한도도 가장 많이 써요.",
  "ef.why.noLevels": "이 모델에는 고를 수 있는 생각의 깊이가 없어 되돌릴 수 없어요.",
  "ef.why.cannotPick": "지금은 바꿀 수 없어요. 현재 답변이 끝나길 기다리거나 채팅을 먼저 시작하세요.",
};
