import type { history as en } from "../en/history";

export const history: Record<keyof typeof en, string> = {
  "history.find": "기록 검색",
  "history.findPh": "제목과 모든 메시지 검색",
  "history.reading": "이전 채팅을 읽는 중…",
  "history.emptyTitle": "아직 기록이 없어요",
  "history.emptyText": "Manut와 팀의 채팅이 최신순으로 여기에 표시돼요.",
  "history.none": "“{q}”와 맞는 채팅이 없어요",
  // where a job (the canvas beside the page) and the activity log are opened from
  "history.kind.job": "작업",
  "history.show": "표시",
  "history.lane.all": "전체",
  "history.archive": "보관함",
  "history.archiveN": "보관함 ({n})",
  "history.pastMore": "가져온 프로젝트에서 Claude Code와 Codex 각각의 최신 채팅 {n}개를 보여 줍니다.",
  "history.pastPartial": "Claude Code 또는 Codex의 오래된 채팅 일부를 읽지 못해 이 검색에서 제외했습니다.",
};
