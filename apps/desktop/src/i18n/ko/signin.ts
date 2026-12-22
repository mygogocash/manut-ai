import type { signin as en } from "../en/signin";

export const signin: Record<keyof typeof en, string> = {
  // Practice and Connected in an owner's words, one line each: what each means for the shop. They are said wherever the person
  // chooses between them (item 231): the first run's Welcome, Settings › General and Settings › Developer's Runtime. The
  // palette's Runtime row only flips the choice, in the titles alone, and is left as it was.
  "signin.practice": "이 컴퓨터에서 앱을 써 볼 수 있는 샘플 워크스페이스예요. 실제 누구에게도 아무것도 가지 않아요.",
  "signin.connected": "나 또는 내 비즈니스의 실제 계정이에요. 팀이 한 일이 여기에 보이고, 내가 승인하기 전에는 아무것도 보내거나 게시하거나 결제하지 않아요.",
  // Settings › General's Sign in group (src/settings/SignInPanel.tsx)
  "signin.group": "로그인",
  "signin.on": "사용 중",
  "signin.noApi": "이 컴퓨터에는 아직 로그인이 설정되어 있지 않아요. 실제 계정으로 일하려면 설정을 열고 개발자 페이지에서 연결을 선택하세요.",
  // Sign-in polite announcement and Sign out ask (item 370, flows/account.md)
  "signin.announced": "로그인됨",
  "signin.signOut.title": "이 컴퓨터에서 로그아웃할까요?",
  "signin.signOut.body": "팀은 계속 일해요. 이 컴퓨터에서만 로그아웃돼요.",
  "signin.signOut.builds": "이 Mac의 Kit 빌드는 일시 중지돼요.",
  "signin.signOut.stay": "로그인 유지",
  "signin.signOut.signingOut": "로그아웃하는 중…",
};
