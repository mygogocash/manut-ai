import type { mode as en } from "../en/mode";

export const mode: Record<keyof typeof en, string> = {
  "mode.practice": "练习模式",
  "mode.connected": "已连接到 {host}",
  "mode.connecting": "正在连接 {host}…",
  "mode.signedOut": "已退出 {host}。请重新登录后继续。",
  "mode.offline": "已离线。请检查网络，然后重试。",
  "mode.unavailable": "{host} 没有响应。请稍后重试。",
  "mode.cachedOffline": "离线。显示的是 {time} 时的内容",
  "mode.cachedUnavailable": "无响应。显示的是 {time} 时的内容",
  "mode.oldOffline": "离线。已保存的副本超过 7 天，因此不再显示",
  "mode.oldUnavailable": "无响应。已保存的副本超过 7 天，因此不再显示",
  "mode.unkeptOffline": "离线。这台电脑还不能保存副本，因此没有可显示的内容",
  "mode.unkeptUnavailable": "无响应。这台电脑还不能保存副本，因此没有可显示的内容",
  "mode.open": "连接设置",
};
