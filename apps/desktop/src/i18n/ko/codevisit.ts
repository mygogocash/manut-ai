import type { codevisit as en } from "../en/codevisit";

export const codevisit: Record<keyof typeof en, string> = {
  "codevisit.settings": "코드",
  "codevisit.project": "프로젝트",
  "codevisit.projectHint": "이 Mac의 폴더를 추가하거나 새 프로젝트를 만드세요.",
  "codevisit.agent": "에이전트",
  "codevisit.agentHint": "선호하는 에이전트를 선택하세요. 실행하거나 설정을 변경하지 않습니다.",
  "codevisit.dialHint": "이 프로젝트에서 Kit이 혼자 할 수 있는 범위를 선택하세요.",
  "codevisit.addFolder": "폴더 추가",
  "codevisit.bring": "Claude Code와 Codex 작업 가져오기",
  "codevisit.later": "나중에 설정에서 변경할 수 있습니다",
  "codevisit.skip": "건너뛰기",
  "codevisit.skipAll": "모두 건너뛰기",
  "codevisit.next": "다음",
  "codevisit.done": "완료",
  "codevisit.needsProject": "수준을 변경하려면 프로젝트를 추가하세요. 그전까지 Kit은 매번 물어봅니다.",
  "codevisit.loadFailed": "에이전트를 읽지 못했습니다. 아무것도 변경되지 않았습니다.",
  "codevisit.retry": "다시 시도",
  "codevisit.noAgents": "에이전트를 찾지 못했습니다. 설정 › 제공자에서 추가할 수 있습니다.",
  "codevisit.folderFailed": "폴더를 추가하지 못했습니다. 아무것도 변경되지 않았습니다. 다시 시도하세요.",
  // the fourth card of the first visit, and the same choice as a row in Settings (item 251a)
  "codevisit.view": "Kit의 작업에서 무엇을 보고 싶으세요?",
  "codevisit.viewHint": "Kit의 메모는 Kit이 한 일을 알려 주고, 버튼 하나로 다음 단계로 넘어갑니다. 코드도 보면 Diff, 미리보기, 테스트가 추가됩니다. 어느 쪽을 선택해도 Kit은 공개적이거나 비용이 들거나 되돌릴 수 없는 일 전에 먼저 물어봅니다.",
  "codevisit.viewOwner": "Kit의 메모와 버튼 하나",
  "codevisit.viewDeveloper": "코드도 보기",
  "codevisit.showCode": "코드 보기",
  "codevisit.showCodeHint": "끄면 Kit의 메모와 버튼 하나를 보여 줍니다. 켜면 코드도 보여 주며 Diff, 미리보기, 테스트가 추가됩니다. 보이는 내용만 바뀌고 Kit이 할 수 있는 일은 바뀌지 않습니다.",
};
