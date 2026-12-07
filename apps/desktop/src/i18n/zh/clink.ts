import type { clink as en } from "../en/clink";

export const clink: Record<keyof typeof en, string> = {
  // a link to one chat (item 331b, manut://chat/<workspace>/<chat>)
  "clink.copy": "复制链接",
  "clink.copied": "链接已复制。只有已经能看到这个聊天的人才能打开它。",
  "clink.copyFailed": "无法复制链接",
  "clink.notHere": "这个聊天不在此应用中。它可能属于这台 Mac 未登录的工作区。",
  "clink.notHereNoBrowser": "这个聊天不在此应用中。在浏览器中打开链接即可在那里查看。",
  "clink.browser": "在浏览器中打开",
};
