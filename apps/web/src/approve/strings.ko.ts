import type { OwnerStrings } from "./strings";

/// The approval page in Korean: the English meaning, translated, in plain polite Korean. The brand, LINE and every name stay in
/// Latin.
export const ko: OwnerStrings = {
  locale: "ko-KR",
  documentTitle: "답장 승인",
  practiceMode: "연습 모드입니다. 이 페이지는 샘플 데이터를 사용하며 실제로는 아무것도 보내지 않습니다.",
  loading: "요청을 불러오는 중",
  tabConsent: "Manut AI의 전송 허용",
  tabSending: "답장을 보내는 중",
  tabSent: "답장을 보냈습니다",
  tabDeclined: "답장을 보내지 않았습니다",
  tabExpired: "요청 기간 만료",
  tabWithdrawn: "요청이 종료되었습니다",
  tabFailed: "답장을 보내지 못했습니다",
  tabUnknown: "전송 여부를 알 수 없습니다",
  offline: "오프라인입니다. 연결한 뒤에 응답해 주세요.",
  openApp: "앱 열기",

  kindLineReply: "LINE 답장",
  memberLine: (member, role) => `${member}, ${role}`,
  consequence: (customer) => `${customer} 님에게 LINE으로 답장을 보냅니다. 보낸 뒤에는 취소할 수 없습니다.`,
  customerWrote: (customer) => `${customer} 님이 보낸 메시지`,
  replyLabel: (member) => `${member}의 답장 (보내지는 내용 그대로)`,
  approve: "승인",
  approving: "승인하는 중",
  no: "보내지 않기",
  declining: "저장하는 중",
  expiresHint: (when) => `${when}까지 응답이 없으면 아무것도 전송되지 않습니다.`,
  whenToday: (clock) => `오늘 ${clock}`,
  whenTomorrow: (clock) => `내일 ${clock}`,
  whenOn: (clock, date) => `${date} ${clock}`,
  decisionFailed: "응답을 확인하지 못했습니다. 다시 시도해 주세요.",
  decisionUnclear: "Manut AI에 연결할 수 없어 응답을 확인하지 못했습니다. 다시 시도해 주세요.",

  consentTitle: (shop) => `Manut AI가 ${shop}의 LINE 메시지를 보내도록 허용`,
  consentIntro: (member, shop) =>
    `${member}이(가) ${shop}의 고객에게 보낼 답장을 작성합니다. 첫 답장을 보내기 전에, 회원님의 LINE 계정으로 메시지를 보내도 된다는 허용이 Manut AI에 필요합니다.`,
  consentPoints: (shop) => [
    `승인한 답장만 ${shop}의 LINE 계정으로 전송됩니다.`,
    "각 링크에는 답장이 하나만 표시되며 24시간 뒤에는 사용할 수 없습니다.",
    "이 허용은 한 번만 하면 됩니다. 취소하려면 Manut AI 팀에 알려 주세요.",
  ],
  consentAllow: "허용하고 이 답장 보내기",
  consentAllowing: "허용하는 중",
  consentNotNow: "나중에",
  consentNeeded: "이 답장을 보내려면 Manut AI에 대한 허용이 필요합니다.",
  consentFailed: "허용이 전달되지 않았습니다. 아무것도 전송되지 않았습니다. 다시 시도해 주세요.",

  sendingTag: "전송 중",
  sendingTitle: (customer) => `승인했습니다. ${customer} 님에게 답장을 보내는 중입니다.`,
  sendingHint: "이 페이지는 자동으로 업데이트됩니다. 닫아도 답장은 계속 전송됩니다.",
  sentTag: "전송됨",
  sentTitle: (member, customer) => `승인했습니다. ${member}이(가) ${customer} 님에게 답장을 보냈습니다.`,
  sentLabel: "보낸 내용",
  answeredAt: (clock) => `${clock}에 응답했습니다.`,
  declinedTag: "보내지 않음",
  declinedTitle: (customer) => `보내지 않기로 했습니다. ${customer} 님에게는 아무것도 전송되지 않았습니다.`,
  declinedHint: (member) => `${member}이(가) 회원님의 응답을 볼 수 있습니다.`,
  expiredTag: "만료됨",
  expiredTitle: (member, customer) =>
    `${member}이(가) ${customer} 님에게 답장을 보내 달라고 요청했지만 24시간 안에 응답이 없어 아무것도 전송되지 않았습니다.`,
  withdrawnTag: "종료됨",
  withdrawnTitle: (member, customer) =>
    `${member}이(가) 팀에서 제외되어 이 요청은 종료되었습니다. ${customer} 님에게는 아무것도 전송되지 않았습니다.`,
  failedTag: "실패",
  failedTitle: (customer) =>
    `승인했지만 LINE에서 답장을 받아 주지 않았습니다. ${customer} 님에게는 아무것도 전송되지 않았습니다.`,
  failedHint: (member) => `${member}이(가) 전송에 실패한 것을 볼 수 있습니다.`,
  unknownTag: "확실하지 않음",
  unknownTitle: "전송되었는지 확실하지 않습니다. 다시 보내지 마세요. 저희가 확인하겠습니다.",
  alreadyAnswered: (clock) =>
    clock
      ? `이 요청은 ${clock}에 이미 응답되어 이번 응답은 사용되지 않았습니다.`
      : "이 요청은 이미 응답되어 이번 응답은 사용되지 않았습니다.",
  nothingSentTwice: "두 번 전송되지 않았습니다.",
  endedBeforeAnswer: "이 요청은 이미 종료되어 이번 응답은 사용되지 않았습니다.",

  approvedBy: (helper, clock) => (clock ? `${helper}이(가) ${clock}에 승인했습니다.` : `${helper}이(가) 승인했습니다.`),
  declinedBy: (helper, clock) =>
    clock ? `${helper}이(가) ${clock}에 보내지 않기로 했습니다.` : `${helper}이(가) 보내지 않기로 했습니다.`,
  helperDeclinedTitle: (helper, customer) =>
    `${helper}이(가) 보내지 않기로 했습니다. ${customer} 님에게는 아무것도 전송되지 않았습니다.`,
  helperFailedTitle: (helper, customer) =>
    `${helper}이(가) 승인했지만 LINE에서 답장을 받아 주지 않았습니다. ${customer} 님에게는 아무것도 전송되지 않았습니다.`,
  alreadyAnsweredBy: (helper, approved, clock) =>
    `${helper}이(가)${clock ? ` ${clock}에` : ""} 이미 ${approved ? "승인" : "보내지 않기로 응답"}해서 이번 응답은 사용되지 않았습니다.`,

  linkExpiredTitle: "이 링크는 만료되었습니다",
  linkExpiredBody:
    "링크는 24시간 동안 사용할 수 있으며 이 링크는 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 응답하려면 Manut AI 팀에 새 링크를 요청하세요.",
  linkInvalidTitle: "이 링크는 사용할 수 없습니다",
  linkInvalidBody: "링크가 잘렸거나 변경되었을 수 있습니다. LINE 메시지에서 다시 열어 주세요.",
  loadErrorTitle: "요청을 불러오지 못했습니다",
  loadErrorBody: "인터넷 연결을 확인하고 다시 시도해 주세요.",
  tryAgain: "다시 시도",
  checkRecipient: (customer, kind) => `보내기 전에 받는 사람을 확인하세요: ${customer} (${kind})`,
  twoStepConfirm: "2단계 확인",
  holdToConfirm: "길게 눌러 승인",
  holdingLabel: "계속 누르고 계세요…",
  releaseLabel: "손을 떼면 승인",
  confirmSend: "확인 후 보내기",
  cancelConfirm: "취소",
  confirmCancelled: "확인이 취소되었습니다. 아무것도 보내지 않았습니다.",
  confirmDisarmed: "메시지가 변경되었습니다. 다시 확인한 뒤 승인해 주세요.",
  armedAnnouncement: "2단계가 준비되었습니다. 확인 후 보내기를 누르거나 Escape로 취소하세요.",
  checkStatus: "상태 확인",
  checkingStatus: "상태 확인 중…",
  stageAccepted: "접수됨 · 전달 확인 대기 중 · 읽음: 보고되지 않음",
  stageDelivered: "접수됨 · 전달됨 · 읽음: 보고되지 않음",
};
