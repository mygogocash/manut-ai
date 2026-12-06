import type { mp as en } from "../en/mp";

export const mp: Record<keyof typeof en, string> = {
  "mp.title": "모델과 추론",
  "mp.pick": "모델 선택",
  "mp.search": "모델 검색",
  "mp.makers": "모델 회사",
  "mp.all": "전체",
  "mp.other": "기타",
  "mp.offline": "{bot} 오프라인",
  "mp.loading": "모델 불러오는 중…",
  "mp.none": "맞는 모델이 없어요",
  "mp.noAccount": "{bot}에 아직 AI 계정이 없어요. 채팅 아래에서 로그인하면 여기에 모델이 나와요.",
  "mp.reasoning": "생각의 깊이",
  "mp.inHermes": "아직 여기서는 바꿀 수 없어요",
  "mp.appliesChat": "이 채팅에 적용 · {link}",
  "mp.botSettings": "팀원 설정",
  "mp.price": "100만 토큰당 입력 {input} · 출력 {output}",
  "mp.teamWide": "이 팀의 Manut과의 모든 채팅이 이 모델을 써요. 메시지마다 월 한도에 포함돼요.",
  "mp.teamUnknown": "Manut이 제공하지 않는 모델이라 바뀐 것은 없어요.",
};
