import type { DeleteStrings } from "./strings";

/// The deletion page in Japanese: the English meaning, translated, in plain polite Japanese.
const count = (n: number): string => n.toLocaleString("en-US");

export const ja: DeleteStrings = {
  locale: "ja-JP",
  documentTitle: "ワークスペースのデータの削除",
  practiceMode: "練習モードです。このページはサンプルデータを使い、実際のデータは削除しません。",
  loading: "リクエストを読み込み中",

  kindTag: "データ削除",
  title: (shop) => `Manut AI が保存している ${shop} のすべてのデータを削除しますか？`,
  intro: "ワークスペースのデータの削除をリクエストしました。ここで「はい」と答えない限り、何も削除されません。",
  operatorIntro: "Manut AI チームがワークスペースのデータの削除を依頼しました。ここで「はい」と答えない限り、何も削除されません。",
  unknownIntro: "ワークスペースのデータの削除がリクエストされました。ここで「はい」と答えない限り、何も削除されません。",
  whatGoes: "削除されるもの：",
  goesDetails: "ワークスペースの情報",
  goesMessages: (n) => `お客様からのメッセージ ${count(n)} 件`,
  goesReplies: (n) => `返信 ${count(n)} 件`,
  goesPayments: (n) => `支払い記録 ${count(n)} 件`,
  goesLine: "LINE アカウントとの接続（新しいメッセージが Manut AI に届かなくなります）",
  cantUndo: "元に戻せません。LINE 内のチャット自体は変更されません。",
  nameLabel: "確認のためワークスペースの名前を入力",
  typeToEnable: "ワークスペースの名前を入力すると有効になります",
  nameMatches: "名前が一致しました。「完全に削除」が使えます。",
  offline: "オフラインです。接続してから回答してください。",
  deleteAll: "完全に削除",
  deleting: "削除中",
  keep: "残す",
  keeping: "保存中",
  expiresHint: (when) => `${when} までに回答がない場合、何も削除されません。`,
  whenToday: (clock) => `今日 ${clock}`,
  whenTomorrow: (clock) => `明日 ${clock}`,
  whenOn: (clock, date) => `${date} ${clock}`,
  decisionFailed: "回答を確認できませんでした。もう一度お試しください。",
  decisionUnclear: "Manut AI に接続できず、回答を確認できませんでした。もう一度お試しください。",

  deletingTitle: (shop) => `${shop} のデータを削除しています…`,
  deletingHint: "「はい」と回答しました。このページを閉じても、Manut AI が最後まで削除します。",
  deletedTag: "削除済み",
  deletedTitle: (shop) => `完了しました。${shop} のデータは削除されました。`,
  deletedBody:
    "Manut AI は、ワークスペースのお客様からのメッセージ、返信、支払いを保存しなくなりました。LINE 内のチャット自体は変更されません。",
  answeredAt: (clock) => `${clock} に回答しました。`,
  keptTag: "保持",
  keptTitle: "データを残しました。何も削除されていません。",
  keptHint: "ワークスペースはそのまま残っています。このページを閉じて構いません。",
  operatorKeptHint: "Manut AI チームがあなたの回答を確認できます。",
  expiredTag: "期限切れ",
  expiredTitle: "1 時間以内に回答がなかったため、何も削除されませんでした。",
  expiredTitle24: "24 時間以内に回答がなかったため、何も削除されませんでした。",
  unknownExpiredTitle: "期限内に回答がなかったため、何も削除されませんでした。",
  expiredHint: "データを削除するには、設定から新しいリンクをリクエストしてください。",
  operatorExpiredHint: "データを削除するには、Manut AI チームに新しいリンクを依頼してください。",
  unknownExpiredHint: "データを削除するには、設定から新しいリンクをリクエストするか、Manut AI チームに依頼してください。",
  alreadyAnswered: (clock) =>
    clock
      ? `このリクエストは ${clock} に回答済みのため、今回の回答は使われませんでした。`
      : "このリクエストは回答済みのため、今回の回答は使われませんでした。",

  linkExpiredTitle: "このリンクは期限切れです",
  linkExpiredBody:
    "削除用リンクの有効期間は 1 時間で、このリンクは期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、設定から新しいリンクをリクエストしてください。",
  ownerLinkExpiredBody24:
    "この削除用リンクの有効期間は 24 時間で、期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、設定から新しいリンクをリクエストしてください。",
  ownerLinkExpiredBodyUnknown:
    "このリンクは期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、設定から新しいリンクをリクエストしてください。",
  operatorLinkExpiredBody:
    "Manut AI チームからのリンクの有効期間は 24 時間で、このリンクは期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、Manut AI チームに新しいリンクを依頼してください。",
  operatorLinkExpiredBodyUnknown:
    "このリンクは期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、Manut AI チームに新しいリンクを依頼してください。",
  unknownLinkExpiredBody24:
    "この削除用リンクの有効期間は 24 時間で、期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、設定から新しいリンクをリクエストするか、Manut AI チームに依頼してください。",
  unknownLinkExpiredBody:
    "このリンクは期限が切れています。それより前に回答済みの場合、その回答は有効です。今すぐデータを削除するには、設定から新しいリンクをリクエストするか、Manut AI チームに依頼してください。",
  linkInvalidTitle: "このリンクは使えません",
  linkInvalidBody:
    "リンクが途中で切れているか、変更された可能性があります。届いたメールまたはメッセージからもう一度開いてください。このリンクからは何も削除されていません。",
  loadErrorTitle: "リクエストを読み込めませんでした",
  loadErrorBody: "インターネット接続を確認して、もう一度お試しください。",
  tryAgain: "もう一度試す",
};
