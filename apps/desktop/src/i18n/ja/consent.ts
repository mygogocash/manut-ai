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
  // The approval link's own words (apps/web/src/approve/strings.ts), as the owner decided on 3 Dec 2026. The link has them in
  // English only, so every language has them in English until the owner has them translated.
  "consent.title": "Allow Manut AI to send messages for {shop} on LINE",
  "consent.intro": "{member} writes replies to {shop}'s customers. Before the first one goes out, Manut AI needs your permission to send messages from your LINE account.",
  "consent.pointApproved": "Only replies you approve are sent, from {shop}'s LINE account.",
  "consent.pointOnce": "You give this permission once.",
  "consent.allowing": "Allowing",
  "consent.notNow": "Not now",
  "consent.takeBack": "Take it back",
  // a workspace the runtime lists with no name (Practice's own, before the first-run setup names it), inside the words above
  "consent.yourShop": "あなたのワークスペース",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "If you take it back, Manut AI stops working for {shop} in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.",
};
