import type { role as en } from "../en/role";

export const role: Record<keyof typeof en, string> = {
  "role.title": "이 머신의 용도",
  "role.hint": "여기서 고르며, 이 머신에 연결하는 모든 기기에 적용됩니다. 원격에서 받는 새 작업을 좁힐 뿐, 기기에 권한 수준 이상을 허용하지 않습니다.",
  "role.any": "무엇이든",
  "role.projects": "이 프로젝트만",
  "role.named": "이름으로 고를 때만",
  "role.any.hint": "원격에서 시작하는 새 작업이 이 머신의 어느 프로젝트에서든 시작될 수 있습니다. 직접 고르기 전까지 모든 머신이 이렇게 동작합니다.",
  "role.projects.hint": "원격에서 시작하는 새 작업은 아래에서 체크한 프로젝트(최대 {n}개)에서만 시작됩니다. 이미 실행 중인 작업은 바뀌지 않습니다.",
  "role.named.hint": "Freest machine은 이 머신을 고르지 않습니다. 원격에서 시작하는 새 작업은 사람이 이 머신을 이름으로 지정할 때만 여기서 시작됩니다.",
  "role.pick": "이 머신이 맡을 프로젝트",
  "role.pick.empty": "이 머신이 맡을 프로젝트를 체크하세요. 체크하기 전에는 원격에서 아무것도 시작되지 않습니다.",
  "role.pick.none": "이 머신에는 아직 프로젝트가 없습니다. 먼저 Manut AI에서 프로젝트를 여세요.",
  "role.pick.max": "최대 {n}개까지입니다. 다른 프로젝트를 고르려면 하나의 체크를 해제하세요.",
  "role.gone": "{name}은(는) 더 이상 이 머신에 없습니다.",
  "role.allGone": "이 프로젝트들은 지금 이 머신에 하나도 없습니다. 다시 고르세요.",
  "role.reading": "이 머신의 프로젝트를 읽는 중...",
  "role.failed": "이 선택을 저장하지 못했습니다. 이전 설정이 그대로 유지됩니다.",
};
