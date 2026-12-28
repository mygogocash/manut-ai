import type { SharedStrings } from "./strings";

/// A shared chat's page in Simplified Chinese: the English meaning, translated.
export const zh: SharedStrings = {
  locale: "zh-CN",
  practiceMode: "练习模式。此页面使用示例数据。",
  loading: "正在加载分享的聊天",
  tab: (title) => `${title} · 分享的聊天`,
  tag: "分享的聊天",
  readOnly: "这是此聊天的副本，仅供阅读。这里不能更改或回复任何内容。",
  until: (date) => `分享至 ${date}`,
  cut: "只显示最新的消息。",
  owner: "工作区所有者",
  buddy: "Manut",
  gaveTo: (who) => `Manut 把这项工作交给了 ${who}`,
  file: (name) => `文件：${name}`,
  offTitle: "此链接已关闭",
  offBody: "分享此聊天的人已停止分享。",
  expiredTitle: "此链接已过期",
  expiredBody: "分享的聊天可以打开 7 天。",
  missingTitle: "无法打开",
  missingBody: "此链接无效。请检查是否完整复制。",
  errorTitle: "无法加载此聊天",
  errorBody: "请检查网络连接，然后重试。",
  retry: "重试",
  retrying: "正在重试…",
};
