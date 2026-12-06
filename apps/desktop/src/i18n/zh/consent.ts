import type { consent as en } from "../en/consent";

export const consent: Record<keyof typeof en, string> = {
  // Settings › Permission, the workspace's consent to cloud work, for the workspace's owner (src/pages/ConsentPane.tsx,
  // src/pages/consent.ts, src/runtime/http/consent.ts, src/runtime/mock/consent.ts)
  "consent.nav": "许可",
  "consent.loading": "正在读取许可…",
  "consent.retry": "重试",
  "consent.on": "已于{day}允许。",
  "consent.off": "已于{day}撤回。",
  "consent.never": "尚未允许。",
  "consent.err.ownerOnly": "只有工作区的所有者可以查看或更改此许可。",
  "consent.err.noShop": "你还没有加入任何工作区，所以没有可给予的许可。",
  "consent.err.unavailable": "无法读取许可。请稍后重试。",
  "consent.err.unknown": "API 没有回复，也无法再次读取许可，因此它可能已经更改。请稍后重试。",
  "consent.err.unreadable": "此版本的应用无法读取该答复，因此不显示许可。",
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
  "consent.yourShop": "你的工作区",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "If you take it back, Manut AI stops working for {shop} in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.",
};
