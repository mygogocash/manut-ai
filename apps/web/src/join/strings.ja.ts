import type { JoinStrings } from "./strings";

/// The join page, and the sign-in steps it shares, in Japanese: the English meaning, translated, in plain polite Japanese.
export const ja: JoinStrings = {
  documentTitle: "ワークスペースに参加",
  practiceMode: "練習モードです。このページはサンプルデータを使い、メールは送信しません。",
  practiceCode: (code) => `練習モード：メールは送信されていません。コードは ${code} です。`,

  inviteTitle: "Manut AI のワークスペースのお手伝いに招待されました",
  inviteBody: "招待が届いたメールアドレスでサインインしてください。そのあと、どなたのワークスペースかが表示されます。",
  emailLabel: "メールアドレス",
  emailHelp: "6 桁のコードをメールでお送りします。パスワードは不要です。",
  sendCode: "コードを送信",
  sendingCode: "コードを送信中",

  codeTitle: "メールをご確認ください",
  codeSentTo: (masked, life) => `${masked} にコードを送信しました。有効期間は ${life} です。`,
  newCodeSent: "新しいコードを送信しました。前のコードは使えなくなりました。",
  codeLabel: "6 桁のコード",
  signIn: "サインイン",
  signingIn: "サインイン中",
  resendIn: (clock) => `新しいコードは ${clock} 後に依頼できます。`,
  resend: "新しいコードを送信",
  resending: "新しいコードを送信中",
  anotherEmail: "別のメールアドレスを使う",

  wrongCode: (triesLeft) =>
    triesLeft === null
      ? "コードが一致しません。Manut AI から届いた最新のメールをご確認ください。"
      : triesLeft <= 0
        ? "コードが一致せず、これ以上試せません。新しいコードを送信してください。"
        : `コードが一致しません。残り ${triesLeft} 回です。Manut AI から届いた最新のメールをご確認ください。`,
  codeEnded: "このコードは使えなくなりました。コードの有効期間は 10 分で、5 回間違えると無効になります。新しいコードを送信してください。",
  tooManyCodes: (wait) => `このアドレスへのコード送信が多すぎます。${wait} 後にもう一度お試しください。`,
  tooManyTries: (wait) => `このネットワークからの試行が多すぎます。${wait} 後にもう一度お試しください。`,
  offline: "オフラインか、Manut AI に接続できません。接続を確認して、もう一度お試しください。",
  badAddress: "Manut AI はそのメールアドレスを受け付けませんでした。確認して、もう一度お試しください。",
  badCode: "Manut AI はそのコードを受け付けませんでした。確認して、もう一度お試しください。",
  failed: "Manut AI で問題が発生しました。しばらくしてからもう一度お試しください。",
  minutes: (n) => `${n} 分`,
  hours: (n) => `${n} 時間`,

  offTitle: "メールでの参加はまだ利用できません",
  offBody:
    "Manut AI はまだメールのコードでのサインインに対応していないため、この招待は今日は使えません。しばらくしてからもう一度試すよう、ワークスペースのオーナーにお伝えください。",

  signedInAs: (email) => `${email} でサインイン中`,
  checking: "リンクを確認しています…",
  sessionEnded: "参加する前にサインインが終了しました。もう一度サインインしてください。",
  joinFailedTitle: "このリンクを確認できませんでした",
  joinFailed: "参加できたかどうかを確認できませんでした。接続を確認して、もう一度お試しください。",
  tryAgain: "もう一度試す",

  joinedTag: "参加済み",
  joinedTitle: (shop) => `${shop} に参加しました。`,
  joinedBody: (owner) =>
    `${owner} があなたをお手伝いに招待しました。お客様へのメッセージと返信を承認できます。お金に関すること、公開の投稿、そのほかは引き続き ${owner} の承認が必要です。`,
  nextTitle: "次のステップ",
  nextBody: (email, shop) => `Mac で Manut AI を開き、${email} でサインインしてください。${shop} が一覧に表示されます。`,
  joinedHint: "このページからはサインアウトしました。閉じて大丈夫です。",
  continueInBrowser: "ブラウザで続ける",

  wrongEmailTitle: (shop) => `${shop} への招待は別のメールアドレス宛てです`,
  wrongEmailHint: (owner) => `${owner} からの招待が届いたメールアドレスでサインインするか、${owner} に新しい招待を依頼してください。`,
  wrongLineTitle: (shop) => `${shop} への招待は LINE アカウント宛てです`,
  wrongLineHint: (owner) => `Manut AI はまだ LINE でのサインインに対応していません。代わりにメールアドレスで招待するよう ${owner} に依頼してください。`,
  switchAccount: "アカウントを切り替える",

  expiredTitle: "この招待は期限切れです",
  expiredBody: "ワークスペースのオーナーに新しい招待を依頼してください。招待の有効期間は 7 日間です。",
  revokedTitle: "この招待は取り消されました",
  revokedBody: "ワークスペースのオーナーが取り消しました。まだ必要な場合は、新しい招待を依頼してください。",
  usedTitle: "この招待はすでに使用されています",
  usedBody:
    "招待は 1 回だけ使えます。この招待で参加済みの場合は、Mac で Manut AI を開き、そのメールアドレスでサインインしてください。そうでない場合は、ワークスペースのオーナーに新しい招待を依頼してください。",
  openManut: "Manut AI を開く",
  fullTitle: "このワークスペースにはすでにヘルパーが 3 人います",
  fullBody: "ワークスペースのヘルパーは最大 3 人までです。オーナーに 1 人外してもらってから、このリンクをもう一度開いてください。",
  unknownTitle: "この招待リンクは使えません",
  unknownBody: "リンクが途中で切れているか、変更された可能性があります。ワークスペースのオーナーに送り直してもらってください。",
};
