import type { consent as en } from "../en/consent";

export const consent: Record<keyof typeof en, string> = {
  // Settings › Permission, the workspace's consent to cloud work, for the workspace's owner (src/pages/ConsentPane.tsx,
  // src/pages/consent.ts, src/runtime/http/consent.ts, src/runtime/mock/consent.ts)
  "consent.nav": "권한",
  "consent.loading": "권한을 확인하는 중…",
  "consent.retry": "다시 시도",
  "consent.on": "{day}에 허용했습니다.",
  "consent.off": "{day}에 철회했습니다.",
  "consent.never": "아직 허용하지 않았습니다.",
  "consent.err.ownerOnly": "이 권한은 워크스페이스 주인만 보고 바꿀 수 있습니다.",
  "consent.err.noShop": "아직 속한 워크스페이스가 없어서 줄 권한이 없습니다.",
  "consent.err.unavailable": "권한을 읽지 못했습니다. 잠시 후 다시 시도하세요.",
  "consent.err.unknown": "API에서 답이 없고 권한을 다시 읽지도 못해서 바뀌었을 수 있습니다. 잠시 후 다시 시도하세요.",
  "consent.err.unreadable": "이 버전의 앱이 읽을 수 없는 응답이라 권한을 표시하지 않습니다.",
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
  "consent.yourShop": "내 워크스페이스",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "If you take it back, Manut AI stops working for {shop} in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.",
};
