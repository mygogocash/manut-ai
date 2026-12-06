import type { OpenStrings } from "./strings";

/// The hand-off page in Simplified Chinese: the English meaning, translated. One message serves both a chat that does not
/// exist and one the visitor may not see.
export const zh: OpenStrings = {
  practiceMode: "练习模式。此页面使用示例数据，不会打开任何内容。",
  tabOpening: (what) => `正在打开 ${what}`,
  tabMissing: "无法打开",
  tabMac: "在你的 Mac 上打开",
  openingTitle: "正在打开 Manut AI…",
  ifNothing: "如果没有反应：",
  useBrowser: "改用浏览器",
  missingTitle: "无法打开",
  missingBody: "此聊天不存在，或你没有查看权限。",
  goToChats: "前往我的聊天",
  macTitle: "在你的 Mac 上打开",
  macBody: "终端和本地文件都在你的 Mac 上，因此浏览器无法显示。",
};
