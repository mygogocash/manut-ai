import type { shops as en } from "../en/shops";

export const shops: Record<keyof typeof en, string> = {
  // the switcher in the account row, and what is said when the person's place in a workspace ends (docs/several-shops.md)
  "shops.switch": "워크스페이스 바꾸기",
  "shops.menu": "내 워크스페이스",
  "shops.owner": "소유자",
  "shops.helper": "도우미",
  "shops.roleBy": "{role} · {owner}",
  "shops.roleByNth": "{role} · {owner} #{n}",
  "shops.roleNth": "{role} #{n}",
  "shops.switchFailed": "{name}을(를) 열지 못했어요.",
  "shops.switchFailedUnknown": "해당 워크스페이스를 열지 못했어요.",
  "shops.aShop": "어느 워크스페이스",
  "shops.yourShop": "내 워크스페이스",
  "shops.dismiss": "닫기",
  "shops.separateNote": "각 워크스페이스는 팀, 기억, 예산을 서로 분리해 관리해요.",
  "shops.left.removed": "이제 {shop}에 들어갈 수 없어요. {owner} 님이 {date}에 나를 내보냈어요. 실수라면 {owner} 님에게 물어보세요",
  "shops.left.removedNoDate": "이제 {shop}에 들어갈 수 없어요. {owner} 님이 나를 내보냈어요. 실수라면 {owner} 님에게 물어보세요",
  "shops.left.unlinked": "이제 {shop}에 들어갈 수 없어요. {date}에 내 계정과 이 워크스페이스의 연결이 끊겼어요",
  "shops.left.unlinkedNoDate": "이제 {shop}에 들어갈 수 없어요. 내 계정과 이 워크스페이스의 연결이 끊겼어요",
  "shops.left.gone": "{shop}은(는) 이제 내 워크스페이스 목록에 없어요",
};
