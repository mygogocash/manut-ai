import type { ReceiptStrings } from "./strings";

/// The receipt page in Korean: the English meaning, translated.
export const ko: ReceiptStrings = {
  locale: "ko-KR",
  practiceMode: "연습 모드입니다. 이 페이지는 샘플 데이터를 사용하며 파일은 만들어지지 않습니다.",
  loading: "영수증을 불러오는 중",
  title: "영수증",
  tagPaid: "결제 완료",
  tagPending: "처리 중",
  tagRefunded: "환불됨",
  tableLabel: "결제 내역",
  domainLine: (domain, years) => `${domain} · ${years}년`,
  vatLine: "VAT 7%(포함)",
  totalLine: "합계",
  refundedLine: (date) => `환불일 ${date}`,
  paidLine: (when) => `결제 일시 ${when}`,
  approvedBy: (name) => `승인: ${name}`,
  pendingNote: "결제가 아직 처리 중입니다. 확정되면 PDF가 준비됩니다.",
  download: "PDF 다운로드",
  noFileInPractice: "연습 모드: 여기에는 다운로드할 파일이 없습니다.",
  errorTitle: "이 영수증을 불러오지 못했습니다.",
  errorBody: "인터넷 연결을 확인하고 다시 시도해 주세요.",
  tryAgain: "다시 시도",
  signInTitle: "이 영수증을 보려면 로그인하세요",
  signInBody: "영수증은 공개되지 않습니다.",
  signIn: "로그인",
};
