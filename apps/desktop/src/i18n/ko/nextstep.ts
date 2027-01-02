// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { nextstep as en } from "../en/nextstep";

export const nextstep: Record<keyof typeof en, string> = {
  // the empty Code page's box (item 167g, Paradev's "What should we build next?"): English first, copied into ja, ko and zh
  "nextstep.title": "Kit에게 무엇을 맡길까요?",
  "nextstep.text": "만들거나 고치거나 설명해 줄 내용을 말해 주세요. Kit이 전용 브랜치와 폴더에서 레인을 시작하며 승인하기 전에는 아무것도 반영되지 않습니다.",
  "nextstep.kit": "Kit",
  "nextstep.suggest": "추천",
  "nextstep.s.explain": "이 프로젝트 구조 설명하기",
  "nextstep.s.explainAsk": "이 프로젝트가 어떻게 동작하는지 설명해 주세요. 주요 구성 요소, 시작 위치, 이 컴퓨터에서 실행하는 방법, 먼저 읽어야 할 부분을 알려 주고 파일은 바꾸지 마세요.",
  "nextstep.s.bug": "작은 버그 찾아서 고치기",
  "nextstep.s.bugAsk": "이 프로젝트에서 작고 위험이 낮은 버그를 찾아 고쳐 주세요. 변경은 작게 유지하고 어떤 버그였는지와 어떻게 확인했는지 알려 주세요.",
  "nextstep.s.tests": "빠진 테스트 추가하기",
  "nextstep.s.testsAsk": "이 프로젝트에서 테스트가 없고 위험이 가장 큰 코드를 찾아 기존 테스트 방식에 맞춰 핵심 테스트를 작성하고 실행해 주세요. 무엇을 왜 검증했는지도 알려 주세요.",
  "nextstep.agent": "에이전트",
  "nextstep.agentTip": "{agent}이(가) 레인에서 작업합니다. 다른 에이전트를 고를 수 있으며 보내기 전까지는 아무것도 시작되지 않습니다.",
  "nextstep.branch": "{branch} 기준",
  "nextstep.branchTip": "레인은 {branch}에서 전용 브랜치와 폴더로 시작합니다. 현재 폴더는 계속 {branch}에 머뭅니다.",
  "nextstep.branchRemote": "원격에서 시작이 켜져 있으면 가능할 때 원격의 {branch}에서 시작합니다.",
  "nextstep.noBranch": "브랜치 없음",
  "nextstep.noBranchTip": "이 폴더는 git 저장소가 아니므로 Kit이 별도 브랜치 없이 이 폴더에서 직접 작업합니다.",
  "nextstep.modeFoot": "새 레인은 항상 {agent}의 Ask 모드로 시작합니다. 레인 채팅에서 바꿀 수 있습니다.",
  "nextstep.levelFoot": "모든 레인과 마찬가지로 {agent}은(는) 실행 전에 물어보며 Kit의 수준이 각 요청을 먼저 확인합니다.",
  // what opens in a new lane's draft, each with its key
  "nextstep.opens": "이 레인에서 열 항목",
  "nextstep.open.terminal": "터미널 열기",
  "nextstep.open.details": "세부 정보 열기",
  "nextstep.open.search": "명령 팔레트 열기",
};
