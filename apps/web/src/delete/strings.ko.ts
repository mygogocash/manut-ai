import type { DeleteStrings } from "./strings";

/// The deletion page in Korean: the English meaning, translated, in plain polite Korean.
const count = (n: number): string => n.toLocaleString("en-US");

export const ko: DeleteStrings = {
  locale: "ko-KR",
  documentTitle: "워크스페이스 데이터 삭제",
  practiceMode: "연습 모드입니다. 이 페이지는 샘플 데이터를 사용하며 실제 데이터는 삭제하지 않습니다.",
  loading: "요청을 불러오는 중",

  kindTag: "데이터 삭제",
  title: (shop) => `Manut AI가 저장한 ${shop}의 모든 데이터를 삭제할까요?`,
  intro: "워크스페이스 데이터 삭제를 요청하셨습니다. 여기서 '예'라고 답하지 않으면 아무것도 삭제되지 않습니다.",
  operatorIntro: "Manut AI 팀이 워크스페이스 데이터 삭제를 요청했습니다. 여기서 '예'라고 답하지 않으면 아무것도 삭제되지 않습니다.",
  unknownIntro: "워크스페이스 데이터 삭제가 요청되었습니다. 여기서 '예'라고 답하지 않으면 아무것도 삭제되지 않습니다.",
  whatGoes: "삭제되는 항목:",
  goesDetails: "워크스페이스 정보",
  goesMessages: (n) => `고객 메시지 ${count(n)}건`,
  goesReplies: (n) => `답장 ${count(n)}건`,
  goesPayments: (n) => `결제 기록 ${count(n)}건`,
  goesLine: "LINE 계정과의 연결 (새 메시지가 더 이상 Manut AI에 도착하지 않습니다)",
  cantUndo: "되돌릴 수 없습니다. LINE 안의 채팅 자체는 건드리지 않습니다.",
  nameLabel: "확인을 위해 워크스페이스 이름을 입력하세요",
  typeToEnable: "워크스페이스 이름을 입력하면 사용할 수 있습니다",
  nameMatches: "이름이 일치합니다. 영구 삭제를 사용할 수 있습니다.",
  offline: "오프라인입니다. 연결한 뒤에 응답해 주세요.",
  deleteAll: "영구 삭제",
  deleting: "삭제하는 중",
  keep: "유지하기",
  keeping: "저장하는 중",
  expiresHint: (when) => `${when}까지 응답이 없으면 아무것도 삭제되지 않습니다.`,
  whenToday: (clock) => `오늘 ${clock}`,
  whenTomorrow: (clock) => `내일 ${clock}`,
  whenOn: (clock, date) => `${date} ${clock}`,
  decisionFailed: "응답을 확인하지 못했습니다. 다시 시도해 주세요.",
  decisionUnclear: "Manut AI에 연결할 수 없어 응답을 확인하지 못했습니다. 다시 시도해 주세요.",

  deletingTitle: (shop) => `${shop}의 데이터를 삭제하는 중…`,
  deletingHint: "'예'라고 답하셨습니다. 이 페이지를 닫아도 Manut AI가 끝까지 삭제합니다.",
  deletedTag: "삭제됨",
  deletedTitle: (shop) => `완료했습니다. ${shop}의 데이터가 삭제되었습니다.`,
  deletedBody:
    "Manut AI는 더 이상 워크스페이스의 고객 메시지, 답장, 결제 정보를 저장하지 않습니다. LINE 안의 채팅 자체는 건드리지 않습니다.",
  answeredAt: (clock) => `${clock}에 응답했습니다.`,
  keptTag: "유지됨",
  keptTitle: "데이터를 유지했습니다. 아무것도 삭제되지 않았습니다.",
  keptHint: "워크스페이스는 그대로 남아 있습니다. 이 페이지를 닫으셔도 됩니다.",
  operatorKeptHint: "Manut AI 팀이 회원님의 응답을 볼 수 있습니다.",
  expiredTag: "만료됨",
  expiredTitle: "1시간 안에 응답이 없어 아무것도 삭제되지 않았습니다.",
  expiredTitle24: "24시간 안에 응답이 없어 아무것도 삭제되지 않았습니다.",
  unknownExpiredTitle: "기한 안에 응답이 없어 아무것도 삭제되지 않았습니다.",
  expiredHint: "데이터를 삭제하려면 설정에서 새 링크를 요청하세요.",
  operatorExpiredHint: "데이터를 삭제하려면 Manut AI 팀에 새 링크를 요청하세요.",
  unknownExpiredHint: "데이터를 삭제하려면 설정에서 새 링크를 요청하거나 Manut AI 팀에 문의하세요.",
  alreadyAnswered: (clock) =>
    clock
      ? `이 요청은 ${clock}에 이미 응답되어 이번 응답은 사용되지 않았습니다.`
      : "이 요청은 이미 응답되어 이번 응답은 사용되지 않았습니다.",

  linkExpiredTitle: "이 링크는 만료되었습니다",
  linkExpiredBody:
    "삭제 링크는 1시간 동안 사용할 수 있으며 이 링크는 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 설정에서 새 링크를 요청하세요.",
  ownerLinkExpiredBody24:
    "이 삭제 링크는 24시간 동안 사용할 수 있었으며 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 설정에서 새 링크를 요청하세요.",
  ownerLinkExpiredBodyUnknown:
    "이 링크는 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 설정에서 새 링크를 요청하세요.",
  operatorLinkExpiredBody:
    "Manut AI 팀의 링크는 24시간 동안 사용할 수 있으며 이 링크는 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 Manut AI 팀에 새 링크를 요청하세요.",
  operatorLinkExpiredBodyUnknown:
    "이 링크는 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 Manut AI 팀에 새 링크를 요청하세요.",
  unknownLinkExpiredBody24:
    "이 삭제 링크는 24시간 동안 사용할 수 있었으며 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 설정에서 새 링크를 요청하거나 Manut AI 팀에 문의하세요.",
  unknownLinkExpiredBody:
    "이 링크는 기간이 지났습니다. 그 전에 응답하셨다면 그 응답은 그대로 유효합니다. 지금 데이터를 삭제하려면 설정에서 새 링크를 요청하거나 Manut AI 팀에 문의하세요.",
  linkInvalidTitle: "이 링크는 사용할 수 없습니다",
  linkInvalidBody:
    "링크가 잘렸거나 변경되었을 수 있습니다. 링크가 담긴 이메일이나 메시지에서 다시 열어 주세요. 이 링크로는 아무것도 삭제되지 않았습니다.",
  loadErrorTitle: "요청을 불러오지 못했습니다",
  loadErrorBody: "인터넷 연결을 확인하고 다시 시도해 주세요.",
  tryAgain: "다시 시도",
};
