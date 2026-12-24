import type { OwnerStrings } from "./strings";

/// The approval page in Japanese: the English meaning, translated, in plain polite Japanese. The brand, LINE and every name
/// stay in Latin.
export const ja: OwnerStrings = {
  locale: "ja-JP",
  documentTitle: "返信の承認",
  practiceMode: "練習モードです。このページはサンプルデータを使い、実際には何も送信しません。",
  loading: "リクエストを読み込み中",
  tabConsent: "Manut AI による送信の許可",
  tabSending: "返信を送信中",
  tabSent: "返信を送信しました",
  tabDeclined: "返信を見送りました",
  tabExpired: "リクエストの期限切れ",
  tabWithdrawn: "リクエストは終了しました",
  tabFailed: "返信を送信できませんでした",
  tabUnknown: "送信されたか不明です",
  offline: "オフラインです。接続してから回答してください。",
  openApp: "アプリを開く",

  kindLineReply: "LINE 返信",
  memberLine: (member, role) => `${member}、${role}`,
  consequence: (customer) => `${customer} さんに LINE で返信を送信します。送信後は取り消せません。`,
  customerWrote: (customer) => `${customer} さんのメッセージ`,
  replyLabel: (member) => `${member} の返信（送信される内容そのまま）`,
  approve: "承認",
  approving: "承認中",
  no: "送らない",
  declining: "保存中",
  expiresHint: (when) => `${when} までに回答がない場合、何も送信されません。`,
  whenToday: (clock) => `今日 ${clock}`,
  whenTomorrow: (clock) => `明日 ${clock}`,
  whenOn: (clock, date) => `${date} ${clock}`,
  decisionFailed: "回答を確認できませんでした。もう一度お試しください。",
  decisionUnclear: "Manut AI に接続できず、回答を確認できませんでした。もう一度お試しください。",

  consentTitle: (shop) => `Manut AI が ${shop} の LINE メッセージを送信することを許可`,
  consentIntro: (member, shop) =>
    `${member} が ${shop} のお客様への返信を作成します。最初の返信を送信する前に、あなたの LINE アカウントからメッセージを送信する許可が Manut AI に必要です。`,
  consentPoints: (shop) => [
    `承認した返信だけが、${shop} の LINE アカウントから送信されます。`,
    "各リンクには返信が 1 件だけ表示され、24 時間で使えなくなります。",
    "この許可は一度だけ行います。取り消す場合は Manut AI チームにお知らせください。",
  ],
  consentAllow: "許可してこの返信を送信",
  consentAllowing: "許可中",
  consentNotNow: "今はしない",
  consentNeeded: "この返信を送信するには、Manut AI への許可が必要です。",
  consentFailed: "許可を送信できませんでした。何も送信されていません。もう一度お試しください。",

  sendingTag: "送信中",
  sendingTitle: (customer) => `承認しました。${customer} さんへ返信を送信しています。`,
  sendingHint: "このページは自動で更新されます。閉じても返信は送信されます。",
  sentTag: "送信済み",
  sentTitle: (member, customer) => `承認しました。${member} が ${customer} さんへ返信を送信しました。`,
  sentLabel: "送信した内容",
  answeredAt: (clock) => `${clock} に回答しました。`,
  declinedTag: "見送り",
  declinedTitle: (customer) => `送らないと回答しました。${customer} さんには何も送信されていません。`,
  declinedHint: (member) => `${member} があなたの回答を確認できます。`,
  expiredTag: "期限切れ",
  expiredTitle: (member, customer) =>
    `${member} が ${customer} さんへの返信送信を依頼しましたが、24 時間以内に回答がなかったため、何も送信されませんでした。`,
  withdrawnTag: "終了",
  withdrawnTitle: (member, customer) =>
    `${member} がチームから外されたため、このリクエストは終了しました。${customer} さんには何も送信されていません。`,
  failedTag: "失敗",
  failedTitle: (customer) =>
    `承認しましたが、LINE が返信を受け付けませんでした。${customer} さんには何も送信されていません。`,
  failedHint: (member) => `${member} は送信に失敗したことを確認できます。`,
  unknownTag: "不明",
  unknownTitle: "送信されたか確認できません。再送せずにお待ちください。こちらで確認します。",
  alreadyAnswered: (clock) =>
    clock
      ? `このリクエストは ${clock} に回答済みのため、今回の回答は使われませんでした。`
      : "このリクエストは回答済みのため、今回の回答は使われませんでした。",
  nothingSentTwice: "二重には送信されていません。",
  endedBeforeAnswer: "このリクエストはすでに終了していたため、今回の回答は使われませんでした。",

  approvedBy: (helper, clock) => (clock ? `${helper} が ${clock} に承認しました。` : `${helper} が承認しました。`),
  declinedBy: (helper, clock) => (clock ? `${helper} が ${clock} に見送りました。` : `${helper} が見送りました。`),
  helperDeclinedTitle: (helper, customer) => `${helper} が送らないと回答しました。${customer} さんには何も送信されていません。`,
  helperFailedTitle: (helper, customer) =>
    `${helper} が承認しましたが、LINE が返信を受け付けませんでした。${customer} さんには何も送信されていません。`,
  alreadyAnsweredBy: (helper, approved, clock) =>
    `${helper} が${clock ? ` ${clock} に` : ""}${approved ? "承認" : "見送り"}済みのため、今回の回答は使われませんでした。`,

  linkExpiredTitle: "このリンクは期限切れです",
  linkExpiredBody:
    "リンクの有効期間は 24 時間で、このリンクは期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐ回答するには、Manut AI チームに新しいリンクを依頼してください。",
  linkInvalidTitle: "このリンクは使えません",
  linkInvalidBody: "リンクが途中で切れているか、変更された可能性があります。LINE のメッセージからもう一度開いてください。",
  loadErrorTitle: "リクエストを読み込めませんでした",
  loadErrorBody: "インターネット接続を確認して、もう一度お試しください。",
  tryAgain: "もう一度試す",
  checkRecipient: (customer, kind) => `送信前に宛先を確認してください: ${customer} (${kind})`,
  twoStepConfirm: "2段階で確認",
  holdToConfirm: "長押しで承認",
  holdingLabel: "そのまま長押し…",
  releaseLabel: "指を離して承認",
  confirmSend: "確認して送信",
  cancelConfirm: "キャンセル",
  confirmCancelled: "確認を取り消しました。何も送信されていません。",
  confirmDisarmed: "内容が変わりました。もう一度確認してください。",
  armedAnnouncement: "ステップ 2 の準備ができました。確認して送信するか、Escape キーで取り消してください。",
  checkStatus: "状況を確認",
  checkingStatus: "状況を確認中…",
  stageAccepted: "受付済み・送信確認待ち・既読：未報告",
  stageDelivered: "受付済み・送信済み・既読：未報告",
};
