import type { side as en } from "../en/side";

export const side: Record<keyof typeof en, string> = {
  "side.noBot": "没有名为“{q}”的团队成员",
  "side.noSession": "没有与“{q}”匹配的聊天",
  // spacing: the BOTS | TERMINALS divider
  "side.split": "调整团队成员和终端的高度",
  "side.splitTip": "拖动为团队成员或终端留出更多空间。双击恢复自动。",
  "side.hide": "隐藏侧边菜单",
  "side.show": "显示侧边菜单",
  "side.resize": "侧边菜单宽度",
  "side.resizeTip": "拖动以更改宽度。双击恢复默认宽度。",
};
