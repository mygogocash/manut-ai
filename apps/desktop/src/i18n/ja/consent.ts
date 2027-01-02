// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { consent as en } from "../en/consent";

export const consent: Record<keyof typeof en, string> = {
  // Settings › Permission, the workspace's consent to cloud work, for the workspace's owner (src/pages/ConsentPane.tsx,
  // src/pages/consent.ts, src/runtime/http/consent.ts, src/runtime/mock/consent.ts)
  "consent.nav": "許可",
  "consent.loading": "許可を確認しています…",
  "consent.retry": "もう一度試す",
  "consent.on": "{day}に許可しました。",
  "consent.off": "{day}に取り消しました。",
  "consent.never": "まだ許可していません。",
  "consent.err.ownerOnly": "この許可を確認・変更できるのはワークスペースのオーナーだけです。",
  "consent.err.noShop": "まだどのワークスペースにも入っていないため、与える許可はありません。",
  "consent.err.unavailable": "許可を読み取れませんでした。少し待ってからもう一度試してください。",
  "consent.err.unknown": "API から返事がなく、許可をもう一度読み取ることもできなかったため、変わっている可能性があります。少し待ってからもう一度試してください。",
  "consent.err.unreadable": "このバージョンのアプリでは読めない応答だったため、許可は表示していません。",
  // The approval link's own words (apps/web/src/approve/strings.ts); AI-translated below (item 383p; not yet read by a native speaker).
  "consent.title": "Manut AI に {shop} の LINE メッセージ送信を許可する",
  "consent.intro": "{member} は {shop} のお客さまへの返信を作成します。最初の 1 通を送る前に、あなたの LINE アカウントからメッセージを送信する許可が Manut AI に必要です。",
  "consent.pointApproved": "あなたが承認した返信だけが、{shop} の LINE アカウントから送信されます。",
  "consent.pointOnce": "この許可は 1 回だけ行えば十分です。",
  "consent.allowing": "許可しています…",
  "consent.notNow": "今はしない",
  "consent.takeBack": "許可を取り消す",
  // a workspace the runtime lists with no name (Practice's own, before the first-run setup names it), inside the words above
  "consent.yourShop": "あなたのワークスペース",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "許可を取り消すと、Manut AI は {shop} のクラウドでの作業を停止します。新しい作業は開始されず、進行中の作業は次のステップで止まります。承認待ちの返信は再び許可するまで送信できず、すでに送信中の返信はそのまま届きます。",
};
