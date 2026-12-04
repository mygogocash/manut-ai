import type { linkcode as en } from "../en/linkcode";

export const linkcode: Record<keyof typeof en, string> = {
  // Settings › People › 워크스페이스를 내 계정에 연결하기 (src/pages/OwnerCodePane.tsx)
  "linkcode.title": "워크스페이스를 내 계정에 연결하기",
  "linkcode.lead": "Manut AI는 한 번만 쓸 수 있는 코드로 워크스페이스를 내 계정에 연결해요. 여기서 코드를 받아서, 내 워크스페이스를 맡은 Manut AI 담당자에게 보내 주세요.",
  "linkcode.leadMore": "Manut AI에 다른 워크스페이스도 있나요? 같은 방법으로, 한 번만 쓸 수 있는 코드로 계정에 연결해요. 여기서 코드를 받아서, 그 워크스페이스를 맡은 Manut AI 담당자에게 보내 주세요.",
  "linkcode.whyEmail": "이메일로 로그인했는데, 이 이메일 로그인에는 아직 연결된 워크스페이스가 없어요. 로그인 방법마다 계정이 따로라서, 다른 방법(예: Apple)에 연결된 워크스페이스는 여기에 보이지 않아요.",
  "linkcode.button": "코드 받기",
  "linkcode.asking": "코드를 받는 중…",
  "linkcode.practice": "연습: 이 코드는 가짜예요. 아무것도 연결하지 않고, 아무것도 보내지 않아요.",
  "linkcode.codeLabel": "내 코드",
  "linkcode.ends": "한 번만 쓸 수 있고, {time}에 끝나요.",
  "linkcode.left.many": "{n}분 남았어요",
  "linkcode.left.soon": "1분도 남지 않았어요",
  "linkcode.send": "나와 Manut AI의 LINE 채팅방에서 보내거나, 통화로 읽어 주세요. 다른 곳에는 보내지 마세요.",
  "linkcode.again": "새 코드 받기",
  "linkcode.done": "완료",
  "linkcode.ended": "그 코드는 끝났어요. 아직 워크스페이스를 연결해야 한다면 새 코드를 받으세요.",
  "linkcode.fail.unavailable": "방금은 코드를 만들지 못했어요. 1분 뒤에 다시 해 보세요.",
  "linkcode.failed": "잘 되지 않았어요. 다시 해 보세요.",
};
