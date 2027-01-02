// AI-translated entries below (item 383p; not yet read by a native speaker)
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
  // The approval link's own words (apps/web/src/approve/strings.ts); AI-translated below (item 383p; not yet read by a native speaker).
  "consent.title": "允许 Manut AI 代表 {shop} 在 LINE 上发送消息",
  "consent.intro": "{member} 会为 {shop} 的顾客起草回复。在发出第一条回复之前，Manut AI 需要你的许可，才能通过你的 LINE 账号发送消息。",
  "consent.pointApproved": "只有你批准的回复才会通过 {shop} 的 LINE 账号发送。",
  "consent.pointOnce": "此许可只需授予一次。",
  "consent.allowing": "正在允许…",
  "consent.notNow": "暂不",
  "consent.takeBack": "撤回许可",
  // a workspace the runtime lists with no name (Practice's own, before the first-run setup names it), inside the words above
  "consent.yourShop": "你的工作区",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "撤回后，Manut AI 将停止在云端为 {shop} 工作：不会启动新任务，进行中的任务会在下一步停止，待你确认的回复在重新允许前无法发送，但已在发送途中的回复仍会送达。",
};
