import type { SharedStrings } from "./strings";

/// A shared chat's page in Korean, in the 해요체 the desktop's dictionary uses.
export const ko: SharedStrings = {
  locale: "ko-KR",
  practiceMode: "연습 모드예요. 이 페이지는 샘플 데이터를 써요.",
  loading: "공유된 채팅을 불러오고 있어요",
  tab: (title) => `${title} · 공유된 채팅`,
  tag: "공유된 채팅",
  readOnly: "읽을 수 있게 공유된 이 채팅의 사본이에요. 여기서는 바꾸거나 답할 수 없어요.",
  until: (date) => `${date}까지 공유돼요`,
  cut: "가장 최근 메시지만 보여요.",
  owner: "워크스페이스 주인",
  buddy: "Manut",
  gaveTo: (who) => `Manut이(가) 이 일을 ${who}에게 맡겼어요`,
  file: (name) => `파일: ${name}`,
  offTitle: "이 링크는 꺼졌어요",
  offBody: "이 채팅을 공유한 사람이 공유를 멈췄어요.",
  expiredTitle: "이 링크는 만료됐어요",
  expiredBody: "공유된 채팅은 7일 동안 열 수 있어요.",
  missingTitle: "열 수 없어요",
  missingBody: "이 링크는 쓸 수 없어요. 끝까지 복사됐는지 확인해 주세요.",
  errorTitle: "이 채팅을 불러오지 못했어요",
  errorBody: "연결을 확인하고 다시 시도해 주세요.",
  retry: "다시 시도",
  retrying: "다시 시도하고 있어요…",
};
