import type { daemon as en } from "../en/daemon";

export const daemon: Record<keyof typeof en, string> = {
  // the card for a terminal helper that cannot reach Apple's certificate service (item 153i, src/terminal/HelperCard.tsx)
  "daemon.degraded.title": "이전에 시작한 터미널은 Apple 인증서 서비스에 연결할 수 없습니다",
  "daemon.degraded.body": "그 안에서는 gh나 Codex 같은 도구가 인증서 확인에 실패합니다. 새 터미널은 앱 안에서 실행되어 정상적으로 작동합니다. '다시 시작'을 누르지 않으면 아무것도 종료되지 않습니다.",
  "daemon.degraded.ends": "다시 시작하면 그 안에서 실행 중인 프로그램이 지금 종료되고 화면 내용이 사라집니다. 그 뒤 새 터미널은 새 도우미에서 시작됩니다.",
  "daemon.degraded.restart.one": "이 터미널 다시 시작",
  "daemon.degraded.restart.many": "이 터미널 {n}개 다시 시작",
  "daemon.degraded.busy": "다시 시작하는 중...",
  "daemon.degraded.done": "{n}개를 종료했습니다. 새 터미널은 새 도우미에서 시작됩니다.",
  "daemon.degraded.changed": "개수가 {n}개로 바뀌어 아무것도 종료하지 않았습니다. 버튼에 새 개수가 표시됩니다.",
  "daemon.degraded.left": "{n}개가 제때 종료되지 않아 아직 실행 중입니다. 다른 것은 바꾸지 않았습니다.",
  "daemon.degraded.failed": "도우미를 다시 시작하지 못했습니다. 아직 실행 중인 터미널이 있으면 여기에 표시됩니다.",
};
