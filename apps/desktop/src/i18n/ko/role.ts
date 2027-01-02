// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { role as en } from "../en/role";

// AI-translated (item 383p; not yet read by a native speaker); stands beside Run as a machine.
export const role: Record<keyof typeof en, string> = {
  "role.title": "이 머신의 용도",
  "role.hint": "여기서 정한 설정은 이 머신에 연결하는 모든 기기에 적용됩니다. 원격에서 맡을 새 작업 범위를 제한하며 기기의 권한 수준을 넘는 작업은 허용하지 않습니다.",
  "role.any": "모든 프로젝트",
  "role.projects": "선택한 프로젝트만",
  "role.named": "이름으로 직접 지정할 때만",
  "role.any.hint": "원격에서 들어오는 새 작업을 이 머신의 어느 프로젝트에서나 시작할 수 있습니다. 별도로 바꾸지 않으면 기본값입니다.",
  "role.projects.hint": "원격에서 들어오는 새 작업은 아래에서 체크한 최대 {n}개 프로젝트에서만 시작됩니다. 이미 실행 중인 작업은 바뀌지 않습니다.",
  "role.named.hint": "이 머신은 이 선택을 페어링된 기기에 알립니다. 이 빌드에서는 원격 새 작업을 제한하지 않습니다.",
  "role.pick": "이 머신에서 맡을 프로젝트",
  "role.pick.empty": "이 머신에서 맡을 프로젝트를 선택해 주세요. 선택하기 전에는 원격에서 아무 작업도 시작되지 않습니다.",
  "role.pick.none": "이 머신에 등록된 프로젝트가 아직 없습니다. 먼저 Manut AI에서 프로젝트를 열어 주세요.",
  "role.pick.max": "최대 {n}개까지 선택할 수 있습니다. 다른 프로젝트를 고르려면 하나를 해제해 주세요.",
  "role.gone": "{name}은(는) 더 이상 이 머신에 없습니다.",
  "role.allGone": "선택한 프로젝트가 모두 이 머신에 없습니다. 다시 선택해 주세요.",
  "role.reading": "이 머신의 프로젝트를 불러오는 중…",
  "role.readFailed": "이 머신의 프로젝트를 불러오지 못했습니다.",
  "role.retry": "다시 시도",
  "role.failed": "이 선택을 저장하지 못했습니다. 이전 설정 그대로 유지됩니다.",
};
