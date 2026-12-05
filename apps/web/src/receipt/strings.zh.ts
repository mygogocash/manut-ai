import type { ReceiptStrings } from "./strings";

/// The receipt page in Simplified Chinese: the English meaning, translated.
export const zh: ReceiptStrings = {
  locale: "zh-CN",
  practiceMode: "练习模式。此页面使用示例数据，不会生成文件。",
  loading: "正在加载收据",
  title: "收据",
  tagPaid: "已付款",
  tagPending: "处理中",
  tagRefunded: "已退款",
  tableLabel: "付款内容",
  domainLine: (domain, years) => `${domain} · ${years} 年`,
  vatLine: "VAT 7%（含税）",
  totalLine: "合计",
  refundedLine: (date) => `退款日期 ${date}`,
  paidLine: (when) => `付款时间 ${when}`,
  approvedBy: (name) => `批准人：${name}`,
  pendingNote: "付款仍在处理中。确认完成后即可获取 PDF。",
  download: "下载 PDF",
  noFileInPractice: "练习模式：这里没有可下载的文件。",
  errorTitle: "无法加载此收据。",
  errorBody: "请检查网络连接后重试。",
  tryAgain: "重试",
  signInTitle: "登录后查看此收据",
  signInBody: "收据不公开。",
  signIn: "登录",
};
