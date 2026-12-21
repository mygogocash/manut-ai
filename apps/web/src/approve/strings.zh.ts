import type { OwnerStrings } from "./strings";

/// The approval page in Simplified Chinese: the English meaning, translated. The brand, LINE and every name stay in Latin.
export const zh: OwnerStrings = {
  locale: "zh-CN",
  documentTitle: "批准回复",
  practiceMode: "练习模式。此页面使用示例数据，不会实际发送任何内容。",
  loading: "正在加载请求",
  tabConsent: "允许 Manut AI 发送",
  tabSending: "正在发送回复",
  tabSent: "回复已发送",
  tabDeclined: "回复已拒绝",
  tabExpired: "请求已过期",
  tabWithdrawn: "请求已结束",
  tabFailed: "回复未发送",
  tabUnknown: "不确定是否已发送",
  offline: "你已离线。请联网后再回答。",
  openApp: "打开应用",

  kindLineReply: "LINE 回复",
  memberLine: (member, role) => `${member}，${role}`,
  consequence: (customer) => `将通过 LINE 向 ${customer} 发送回复。发送后无法撤回。`,
  customerWrote: (customer) => `${customer} 的留言`,
  replyLabel: (member) => `${member} 的回复（将按此原文发送）`,
  approve: "批准",
  approving: "正在批准",
  no: "不发送",
  declining: "正在保存",
  expiresHint: (when) => `如果在${when} 之前无人回答，将不会发送任何内容。`,
  whenToday: (clock) => `今天 ${clock}`,
  whenTomorrow: (clock) => `明天 ${clock}`,
  whenOn: (clock, date) => `${date} ${clock}`,
  decisionFailed: "无法确认你的回答。请重试。",
  decisionUnclear: "无法连接到 Manut AI 来确认你的回答。请重试。",

  consentTitle: (shop) => `允许 Manut AI 通过 LINE 为 ${shop} 发送消息`,
  consentIntro: (member, shop) =>
    `${member} 会为 ${shop} 的顾客撰写回复。在发出第一条之前，Manut AI 需要你的许可，才能用你的 LINE 账号发送消息。`,
  consentPoints: (shop) => [
    `只有你批准的回复才会发送，并使用 ${shop} 的 LINE 账号。`,
    "每个链接只显示一条回复，24 小时后失效。",
    "此许可只需给出一次。如需收回，请告知 Manut AI 团队。",
  ],
  consentAllow: "允许并发送此回复",
  consentAllowing: "正在允许",
  consentNotNow: "暂不",
  consentNeeded: "Manut AI 需要你的许可，才能发送这条回复。",
  consentFailed: "你的许可未能送达。没有任何内容发出。请重试。",

  sendingTag: "发送中",
  sendingTitle: (customer) => `已批准。正在向 ${customer} 发送回复。`,
  sendingHint: "此页面会自动更新。你可以关闭它，回复仍会发送。",
  sentTag: "已发送",
  sentTitle: (member, customer) => `已批准。${member} 已向 ${customer} 发送回复。`,
  sentLabel: "已发送的内容",
  answeredAt: (clock) => `${clock} 已回答。`,
  declinedTag: "已拒绝",
  declinedTitle: (customer) => `你选择了不发送。没有任何内容发给 ${customer}。`,
  declinedHint: (member) => `${member} 可以看到你的回答。`,
  expiredTag: "已过期",
  expiredTitle: (member, customer) =>
    `${member} 请求向 ${customer} 发送回复，但 24 小时内无人回答，因此没有发送任何内容。`,
  withdrawnTag: "已结束",
  withdrawnTitle: (member, customer) =>
    `${member} 已被移出团队，因此此请求已结束。没有向 ${customer} 发送任何内容。`,
  failedTag: "失败",
  failedTitle: (customer) => `你已批准，但 LINE 没有接受这条回复。没有任何内容发给 ${customer}。`,
  failedHint: (member) => `${member} 可以看到发送失败。`,
  unknownTag: "不确定",
  unknownTitle: "我们不确定是否已发送。请不要重复发送，我们会核实。",
  alreadyAnswered: (clock) =>
    clock ? `此请求已在 ${clock} 回答，因此你的回答未被采用。` : "此请求已被回答，因此你的回答未被采用。",
  nothingSentTwice: "没有重复发送任何内容。",
  endedBeforeAnswer: "此请求已经结束，因此你的回答未被采用。",

  approvedBy: (helper, clock) => (clock ? `${helper} 已于 ${clock} 批准。` : `${helper} 已批准。`),
  declinedBy: (helper, clock) => (clock ? `${helper} 已于 ${clock} 拒绝。` : `${helper} 已拒绝。`),
  helperDeclinedTitle: (helper, customer) => `${helper} 选择了不发送。没有任何内容发给 ${customer}。`,
  helperFailedTitle: (helper, customer) =>
    `${helper} 已批准，但 LINE 没有接受这条回复。没有任何内容发给 ${customer}。`,
  alreadyAnsweredBy: (helper, approved, clock) =>
    `${helper}${clock ? ` 已于 ${clock}` : " 已"}${approved ? "批准" : "拒绝"}此请求，因此你的回答未被采用。`,

  linkExpiredTitle: "此链接已过期",
  linkExpiredBody:
    "链接的有效期为 24 小时，此链接已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在回答，请向 Manut AI 团队索取新链接。",
  linkInvalidTitle: "此链接无法使用",
  linkInvalidBody: "链接可能被截断或被改动。请从 LINE 消息中重新打开。",
  loadErrorTitle: "无法加载此请求",
  loadErrorBody: "请检查网络连接后重试。",
  tryAgain: "重试",
};
