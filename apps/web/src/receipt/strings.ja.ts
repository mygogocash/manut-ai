import type { ReceiptStrings } from "./strings";

/// The receipt page in Japanese: the English meaning, translated. The VAT line says VAT, not 消費税, because it is Thailand's
/// 7% tax the receipt shows.
export const ja: ReceiptStrings = {
  locale: "ja-JP",
  practiceMode: "練習モードです。このページはサンプルデータを使い、ファイルは作成されません。",
  loading: "領収書を読み込み中",
  title: "領収書",
  tagPaid: "支払い済み",
  tagPending: "処理中",
  tagRefunded: "返金済み",
  tableLabel: "お支払いの内容",
  domainLine: (domain, years) => `${domain} · ${years} 年`,
  vatLine: "VAT 7%（込み）",
  totalLine: "合計",
  refundedLine: (date) => `返金日 ${date}`,
  paidLine: (when) => `支払日時 ${when}`,
  approvedBy: (name) => `承認者: ${name}`,
  pendingNote: "お支払いはまだ処理中です。確定したら PDF をご用意します。",
  download: "PDF をダウンロード",
  noFileInPractice: "練習モード: ここにはダウンロードするファイルがありません。",
  errorTitle: "この領収書を読み込めませんでした。",
  errorBody: "インターネット接続を確認して、もう一度お試しください。",
  tryAgain: "もう一度試す",
  signInTitle: "この領収書を見るにはサインインしてください",
  signInBody: "領収書は公開されていません。",
  signIn: "サインイン",
  subscriptionLine: "Manut AI のサブスクリプション",
  billedToLine: (business) => `宛名: ${business}`,
  referenceLine: (reference) => `お支払い参照番号: ${reference}`,
  notFoundTitle: "この領収書を開けません",
  notFoundBody: "領収書が存在しないか、あなたが所有していないワークスペースのものかもしれません。そのワークスペースのオーナーとしてサインインすると表示できます。",
};
