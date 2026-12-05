import type { phone as en } from "../en/phone";

export const phone: Record<keyof typeof en, string> = {
  // The iPhone app's frame (item 330): the same meaning as the English, for when the app follows the phone's language.
  // the top bar and the drawer
  "phone.menu": "메뉴",
  "phone.closeMenu": "메뉴 닫기",
  "phone.newChat": "새 채팅",
  "phone.manut": "Manut",
  "phone.needsYou": "확인 필요",
  "phone.needsYouCount": "확인 필요, {count}개 대기 중",
  "phone.more": "기타",
  "phone.today": "오늘",
  "phone.yesterday": "어제",
  "phone.earlier": "이전",
  "phone.onMachine": "{machine}에서",
  "phone.practice": "연습",
  "phone.practiceNote": "연습 중이에요. 가짜 Mac을 쓰고 있고, 이 휴대폰 밖으로는 아무것도 나가지 않아요.",
  // the shell (item 336)
  "phone.home": "홈",
  "phone.back": "뒤로",
  "phone.tabs": "섹션",
  "phone.exitPractice": "나가기",
  // Manut's page
  "phone.morning": "좋은 아침이에요",
  "phone.afternoon": "좋은 오후예요",
  "phone.evening": "좋은 저녁이에요",
  "phone.waitingOne": "1개가 기다리고 있어요.",
  "phone.waitingMany": "{count}개가 기다리고 있어요.",
  "phone.allClear": "확인할 일이 없어요",
  "phone.allClearBody": "팀이 무언가를 하기 전에 물어보면 여기에 표시돼요.",
  "phone.recent": "최근 채팅",
  "phone.greetNamed": "{greeting}, {name}님",
  "phone.homeAsk": "오늘은 어떤 일을 할까요?",
  "phone.deck": "지금",
  "phone.askAnything": "무엇이든 물어보세요",
  "phone.cannotStart": "이 폰에서는 보고 답할 수 있지만 아직 채팅을 시작할 수는 없어요.",
  // the chat
  "phone.boxLocked": "메시지는 Mac에서 보내세요. 이 휴대폰에서는 보고 답할 수 있어요.",
  "phone.showAll": "모두 보기",
  "phone.showLess": "접기",
  "phone.backOnline": "다시 온라인이에요.",
  "phone.sending": "보내는 중",
  "phone.queued": "대기 중",
  "phone.notSent": "보내지 못했어요",
  "phone.tryAgain": "다시 시도",
  // the approval's sheet
  "phone.answerLater": "나중에 답하기",
};
