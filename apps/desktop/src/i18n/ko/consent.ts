// AI-translated entries below (item 383p; not yet read by a native speaker)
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
  // The approval link's own words (apps/web/src/approve/strings.ts); AI-translated below (item 383p; not yet read by a native speaker).
  "consent.title": "Manut AI가 LINE에서 {shop}의 메시지를 보낼 수 있도록 허용",
  "consent.intro": "{member}이(가) {shop} 고객에게 보낼 답장을 작성합니다. 첫 메시지를 보내기 전에 Manut AI가 회원님의 LINE 계정으로 메시지를 보낼 수 있도록 허용해 주세요.",
  "consent.pointApproved": "승인한 답장만 {shop}의 LINE 계정에서 전송됩니다.",
  "consent.pointOnce": "이 권한은 한 번만 허용하면 됩니다.",
  "consent.allowing": "허용 중…",
  "consent.notNow": "나중에",
  "consent.takeBack": "권한 철회",
  // a workspace the runtime lists with no name (Practice's own, before the first-run setup names it), inside the words above
  "consent.yourShop": "내 워크스페이스",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "권한을 철회하면 Manut AI는 클라우드에서 {shop}의 작업을 중단합니다. 새 작업은 시작되지 않고 진행 중인 작업은 다음 단계에서 멈추며, 대기 중인 답장은 다시 허용할 때까지 보낼 수 없습니다. 이미 전송 중인 답장은 그대로 도착합니다.",
};
