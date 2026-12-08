import type { powers as en } from "../en/powers";

export const powers: Record<keyof typeof en, string> = {
  // 멤버의 권한을 "안 함"으로, 그리고 다시 "먼저 묻기"로(항목 237m): 설정의 멤버 페이지와 멤버가 하는 말
  "powers.title": "{name}이(가) 할 수 있는 일",
  "powers.never": "안 함",
  "powers.why": "{name}이(가) 보내거나 올리거나 결제하는 일을 \"안 함\"으로 두면 그 일을 하지 않고 묻지도 않아요. \"먼저 묻기\"로 되돌릴 수 있어요. 읽기는 \"허용\" 그대로이고, 돈과 게시는 \"허용\"으로 바꿀 수 없어요.",
  "powers.reading": "이 멤버가 할 수 있는 일을 읽는 중…",
  "powers.readFailed": "{name}이(가) 할 수 있는 일을 읽지 못했어요.",
  "powers.readAgain": "다시 시도",
  "powers.notChanged": "바꾸지 못했어요. 그대로예요.",
  "powers.unsure": "바뀌었는지 확인하지 못했어요. 다시 시도해서 지금 상태를 확인해 주세요.",
  "powers.notSaved": "이 컴퓨터에 저장하지 못했어요. 바뀐 건 없어요.",
  "powers.notOffered": "이 항목에는 그 답을 고를 수 없어요.",
  "powers.notOwner": "멤버가 할 수 있는 일은 소유자만 정할 수 있어요.",
  "powers.saidNever": "\"{power}\"은(는) 저에게 \"안 함\"으로 되어 있어서 묻지 않았고 아무것도 하지 않았어요. 설정의 제 페이지에서 \"먼저 묻기\"로 되돌릴 수 있어요.",
  "powers.saidNeverAny": "그 일은 저에게 \"안 함\"으로 되어 있어서 묻지 않았고 아무것도 하지 않았어요.",
  "powers.withdrawn": "거둬들였어요: 지금은 \"안 함\"으로 되어 있어요.",
};
