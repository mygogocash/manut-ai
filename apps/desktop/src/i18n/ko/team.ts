import type { team as en } from "../en/team";

export const team: Record<keyof typeof en, string> = {
  "team.stuck": "끝내지 못함",
  "team.emptyTitle": "아직 팀이 없어요",
  "team.emptyText": "앱이 Buddy와 팀에 연결되면 여기에 표시돼요.",
  // Pause everyone, on the Team page (src/pages/TeamPage.tsx)
  "team.paused": "일시중지됨",
  // a member's line on the Team page: what they are doing, what waits for them, or why they are not at work
  "team.line.working": "지금 작업 중",
  "team.line.pausedSince": "{since}부터 일시중지됨. 새 작업을 시작하지 않아요.",
  "team.line.paused": "일시중지됨. 새 작업을 시작하지 않아요.",
  "team.line.stuck": "마지막 작업이 도중에 멈췄어요.",
  "team.line.idleLast": "지금은 할 일이 없어요. 마지막 작업: {when}.",
  "team.line.idle": "지금은 할 일이 없어요.",
  "team.members.addTitle": "팀에 추가",
  "team.members.addLead": "처음부터 추가된 멤버는 없어요. 내 일에 필요한 멤버를 추가하고 언제든 뺄 수 있어요. 공개되거나 비용이 들거나 되돌릴 수 없는 일은 모든 멤버가 먼저 물어봐요.",
  "team.members.add": "{name} 추가",
  "team.members.added": "{name}이(가) 팀에 합류했어요.",
  "team.members.remove": "팀에서 빼기",
  "team.members.removeQ": "{name}을(를) 팀에서 뺄까요?",
  "team.members.removeBody": "{name}은(는) 나를 위한 일을 멈춰요. 루틴은 남아 있고, {name}을(를) 다시 추가할 때까지 실행을 건너뛰어요. 지금까지 한 일은 삭제되지 않아요.",
  "team.members.removeYes": "{name} 빼기",
  "team.members.keep": "{name} 유지",
  "team.members.removed": "{name}을(를) 팀에서 뺐어요.",
  "team.members.alreadyOn": "이 멤버는 이미 팀에 있어요.",
  "team.members.notOn": "이 멤버는 더 이상 팀에 없어요.",
  "team.members.expired": "확인 시간이 지났어요. 이 멤버를 빼려면 다시 시도하세요.",
};
