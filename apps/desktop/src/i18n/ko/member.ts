import type { member as en } from "../en/member";

export const member: Record<keyof typeof en, string> = {
  "member.back": "내 팀으로 돌아가기",
  "member.message": "{name}에게 메시지",
  "member.powers": "{name}이(가) 할 수 있는 일",
  "member.powersNote": "{name}이(가) 지금 일하는 방식 그대로 보여 줍니다. 이 페이지에서는 권한을 바꿀 수 없습니다.",
  "member.powersNone": "{name}에게는 아직 등록된 것이 없습니다.",
  "member.jobs": "최근 작업",
  "member.jobsLoading": "작업을 불러오는 중…",
  "member.jobsNone": "{name}은(는) 아직 작업을 한 적이 없습니다.",
  "member.jobsFailed": "{name}의 작업을 불러오지 못했습니다. 작업이 없다는 뜻은 아닙니다.",
  "member.jobsOlder": "최근 작업만 불러왔기 때문에 {name}의 오래된 작업이 빠져 있을 수 있습니다.",
  "member.retry": "다시 시도",
  "member.why": "이유: {reason}",
};
