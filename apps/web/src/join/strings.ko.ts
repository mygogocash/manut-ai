import type { JoinStrings } from "./strings";

/// The join page, and the sign-in steps it shares, in Korean: the English meaning, translated, in plain polite Korean.
export const ko: JoinStrings = {
  documentTitle: "워크스페이스 참여",
  practiceMode: "연습 모드입니다. 이 페이지는 샘플 데이터를 사용하며 이메일을 보내지 않습니다.",
  practiceCode: (code) => `연습 모드: 이메일은 전송되지 않았습니다. 코드는 ${code}입니다.`,

  inviteTitle: "Manut AI에서 워크스페이스를 함께 돕도록 초대받았습니다",
  inviteBody: "초대가 전송된 이메일 주소로 로그인하세요. 그러면 누구의 워크스페이스인지 확인할 수 있습니다.",
  emailLabel: "이메일",
  emailHelp: "6자리 코드를 이메일로 보내 드립니다. 비밀번호는 없습니다.",
  sendCode: "코드 보내기",
  sendingCode: "코드를 보내는 중",

  codeTitle: "이메일을 확인하세요",
  codeSentTo: (masked, life) => `${masked}(으)로 코드를 보냈습니다. ${life} 동안 사용할 수 있습니다.`,
  newCodeSent: "새 코드를 보냈습니다. 이전 코드는 더 이상 사용할 수 없습니다.",
  codeLabel: "6자리 코드",
  signIn: "로그인",
  signingIn: "로그인하는 중",
  resendIn: (clock) => `${clock} 뒤에 새 코드를 요청할 수 있습니다.`,
  resend: "새 코드 보내기",
  resending: "새 코드를 보내는 중",
  anotherEmail: "다른 이메일 사용",

  wrongCode: (triesLeft) =>
    triesLeft === null
      ? "코드가 일치하지 않습니다. Manut AI에서 보낸 최신 이메일을 확인하세요."
      : triesLeft <= 0
        ? "코드가 일치하지 않으며 더 이상 시도할 수 없습니다. 새 코드를 보내세요."
        : `코드가 일치하지 않습니다. ${triesLeft}번 남았습니다. Manut AI에서 보낸 최신 이메일을 확인하세요.`,
  codeEnded: "이 코드는 더 이상 사용할 수 없습니다. 코드는 10분 동안 유효하며 5번 틀리면 만료됩니다. 새 코드를 보내세요.",
  tooManyCodes: (wait) => `이 주소로 요청한 코드가 너무 많습니다. ${wait} 뒤에 다시 시도해 주세요.`,
  tooManyTries: (wait) => `이 네트워크에서 시도한 횟수가 너무 많습니다. ${wait} 뒤에 다시 시도해 주세요.`,
  offline: "오프라인이거나 Manut AI에 연결할 수 없습니다. 연결을 확인하고 다시 시도해 주세요.",
  badAddress: "Manut AI가 해당 주소를 받아들이지 않았습니다. 확인한 뒤 다시 시도해 주세요.",
  badCode: "Manut AI가 해당 코드를 받아들이지 않았습니다. 확인한 뒤 다시 시도해 주세요.",
  failed: "Manut AI에 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.",
  minutes: (n) => `${n}분`,
  hours: (n) => `${n}시간`,

  offTitle: "이메일로 참여하는 기능은 아직 사용할 수 없습니다",
  offBody:
    "Manut AI가 아직 이메일 코드로 로그인할 수 없어 이 초대는 오늘 사용할 수 없습니다. 나중에 다시 시도해 달라고 워크스페이스 소유자에게 요청하세요.",

  signedInAs: (email) => `${email}(으)로 로그인됨`,
  checking: "링크를 확인하는 중…",
  sessionEnded: "참여하기 전에 로그인이 종료되었습니다. 다시 로그인하세요.",
  joinFailedTitle: "이 링크를 확인하지 못했습니다",
  joinFailed: "참여했는지 확인하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.",
  tryAgain: "다시 시도",

  joinedTag: "참여함",
  joinedTitle: (shop) => `${shop}에 참여했습니다.`,
  joinedBody: (owner) =>
    `${owner}이(가) 회원님을 도우미로 초대했습니다. 고객에게 보내는 메시지와 답장을 승인할 수 있습니다. 금전, 공개 게시물 및 그 밖의 일은 계속 ${owner}의 승인을 기다립니다.`,
  nextTitle: "다음 단계",
  nextBody: (email, shop) => `Mac에서 Manut AI를 열고 ${email}(으)로 로그인하세요. ${shop}이(가) 목록에 표시됩니다.`,
  joinedHint: "이 페이지에서 로그아웃되었으므로 닫아도 됩니다.",
  continueInBrowser: "브라우저에서 계속하기",

  wrongEmailTitle: (shop) => `${shop} 초대는 다른 이메일 주소로 보낸 것입니다`,
  wrongEmailHint: (owner) => `${owner}의 초대를 받은 이메일 주소로 로그인하거나 ${owner}에게 새 초대를 요청하세요.`,
  wrongLineTitle: (shop) => `${shop} 초대는 LINE 계정으로 보낸 것입니다`,
  wrongLineHint: (owner) => `Manut AI는 아직 LINE으로 로그인할 수 없습니다. 대신 이메일 주소로 초대해 달라고 ${owner}에게 요청하세요.`,
  switchAccount: "계정 전환",

  expiredTitle: "이 초대는 만료되었습니다",
  expiredBody: "워크스페이스 소유자에게 새 초대를 요청하세요. 초대는 7일 동안 유효합니다.",
  revokedTitle: "이 초대는 취소되었습니다",
  revokedBody: "워크스페이스 소유자가 취소했습니다. 아직 필요하다면 새 초대를 요청하세요.",
  usedTitle: "이 초대는 이미 사용되었습니다",
  usedBody:
    "초대는 한 번만 사용할 수 있습니다. 이 초대로 이미 참여했다면 Mac에서 Manut AI를 열고 그 이메일로 로그인하세요. 아니라면 워크스페이스 소유자에게 새 초대를 요청하세요.",
  openManut: "Manut AI 열기",
  fullTitle: "이 워크스페이스에는 이미 도우미가 3명 있습니다",
  fullBody: "워크스페이스에는 도우미를 최대 3명까지 둘 수 있습니다. 소유자에게 한 명을 제거해 달라고 요청한 뒤 이 링크를 다시 여세요.",
  unknownTitle: "이 초대 링크는 사용할 수 없습니다",
  unknownBody: "링크가 잘렸거나 변경되었을 수 있습니다. 워크스페이스 소유자에게 다시 보내 달라고 요청하세요.",
};
