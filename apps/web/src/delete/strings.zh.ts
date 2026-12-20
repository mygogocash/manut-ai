import type { DeleteStrings } from "./strings";

/// The deletion page in Simplified Chinese: the English meaning, translated.
const count = (n: number): string => n.toLocaleString("en-US");

export const zh: DeleteStrings = {
  locale: "zh-CN",
  documentTitle: "删除工作区数据",
  practiceMode: "练习模式。此页面使用示例数据，不会删除任何真实数据。",
  loading: "正在加载请求",

  kindTag: "删除数据",
  title: (shop) => `删除 Manut AI 为 ${shop} 保存的所有数据吗？`,
  intro: "你请求删除工作区数据。除非你在此回答“是”，否则不会删除任何内容。",
  operatorIntro: "Manut AI 团队请求删除你的工作区数据。除非你在此回答“是”，否则不会删除任何内容。",
  unknownIntro: "有人请求删除你的工作区数据。除非你在此回答“是”，否则不会删除任何内容。",
  whatGoes: "将会删除：",
  goesDetails: "工作区信息",
  goesMessages: (n) => `${count(n)} 条顾客留言`,
  goesReplies: (n) => `${count(n)} 条回复`,
  goesPayments: (n) => `${count(n)} 条支付记录`,
  goesLine: "与你的 LINE 账号的连接，新消息将不再送达 Manut AI",
  cantUndo: "无法撤销。你在 LINE 中的聊天本身不会受到影响。",
  nameLabel: "输入工作区名称以确认",
  typeToEnable: "输入工作区名称后可用",
  nameMatches: "名称一致。“永久删除”已可用。",
  offline: "你已离线。请联网后再回答。",
  deleteAll: "永久删除",
  deleting: "正在删除",
  keep: "保留",
  keeping: "正在保存",
  expiresHint: (when) => `如果在${when} 之前你没有回答，将不会删除任何内容。`,
  whenToday: (clock) => `今天 ${clock}`,
  whenTomorrow: (clock) => `明天 ${clock}`,
  whenOn: (clock, date) => `${date} ${clock}`,
  decisionFailed: "无法确认你的回答。请重试。",
  decisionUnclear: "无法连接到 Manut AI 来确认你的回答。请重试。",

  deletingTitle: (shop) => `正在删除 ${shop} 的数据…`,
  deletingHint: "你已回答“是”。即使你关闭此页面，Manut AI 也会完成删除。",
  deletedTag: "已删除",
  deletedTitle: (shop) => `完成。${shop} 的数据已删除。`,
  deletedBody: "Manut AI 不再保存你工作区的顾客留言、回复或支付记录。你在 LINE 中的聊天本身不会受到影响。",
  answeredAt: (clock) => `${clock} 已回答。`,
  keptTag: "已保留",
  keptTitle: "你保留了数据。没有删除任何内容。",
  keptHint: "你的工作区仍然保留。你可以关闭此页面。",
  operatorKeptHint: "Manut AI 团队可以看到你的回答。",
  expiredTag: "已过期",
  expiredTitle: "1 小时内无人回答，因此没有删除任何内容。",
  expiredTitle24: "24 小时内无人回答，因此没有删除任何内容。",
  unknownExpiredTitle: "未在期限内收到回答，因此没有删除任何内容。",
  expiredHint: "如需删除数据，请在设置中重新申请链接。",
  operatorExpiredHint: "如需删除数据，请向 Manut AI 团队索取新链接。",
  unknownExpiredHint: "如需删除数据，请在设置中重新申请链接或联系 Manut AI 团队。",
  alreadyAnswered: (clock) =>
    clock ? `此请求已在 ${clock} 回答，因此你的回答未被采用。` : "此请求已被回答，因此你的回答未被采用。",

  linkExpiredTitle: "此链接已过期",
  linkExpiredBody:
    "删除链接的有效期为 1 小时，此链接已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请在设置中重新申请链接。",
  ownerLinkExpiredBody24:
    "此删除链接的有效期为 24 小时，现已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请在设置中重新申请链接。",
  ownerLinkExpiredBodyUnknown:
    "此链接已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请在设置中重新申请链接。",
  operatorLinkExpiredBody:
    "来自 Manut AI 团队的链接有效期为 24 小时，此链接已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请向 Manut AI 团队索取新链接。",
  operatorLinkExpiredBodyUnknown:
    "此链接已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请向 Manut AI 团队索取新链接。",
  unknownLinkExpiredBody24:
    "此删除链接的有效期为 24 小时，现已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请在设置中重新申请链接或联系 Manut AI 团队。",
  unknownLinkExpiredBody:
    "此链接已失效。如果你在那之前已经回答，你的回答仍然有效。如需现在删除数据，请在设置中重新申请链接或联系 Manut AI 团队。",
  linkInvalidTitle: "此链接无法使用",
  linkInvalidBody: "链接可能被截断或被改动。请从收到它的邮件或消息中重新打开。没有通过它删除任何内容。",
  loadErrorTitle: "无法加载此请求",
  loadErrorBody: "请检查网络连接后重试。",
  tryAgain: "重试",
};
