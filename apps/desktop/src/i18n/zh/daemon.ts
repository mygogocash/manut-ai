import type { daemon as en } from "../en/daemon";

export const daemon: Record<keyof typeof en, string> = {
  // the card for a terminal helper that cannot reach Apple's certificate service (item 153i, src/terminal/HelperCard.tsx)
  "daemon.degraded.title": "之前启动的终端无法连接 Apple 证书服务",
  "daemon.degraded.body": "其中的 gh、Codex 等工具会通不过证书检查。新终端在应用内运行，可正常使用。除非你按“重新启动”，否则不会结束任何内容。",
  "daemon.degraded.ends": "重新启动会立即结束其中正在运行的程序，屏幕内容也会丢失。之后新终端会在全新的辅助进程中启动。",
  "daemon.degraded.restart.one": "重新启动这个终端",
  "daemon.degraded.restart.many": "重新启动这 {n} 个终端",
  "daemon.degraded.busy": "正在重新启动...",
  "daemon.degraded.done": "已结束 {n} 个。新终端将在全新的辅助进程中启动。",
  "daemon.degraded.changed": "数量已变为 {n}，因此没有结束任何内容。按钮现已显示新的数量。",
  "daemon.degraded.left": "{n} 个未能及时结束，仍在运行。其他内容没有更改。",
  "daemon.degraded.failed": "无法重新启动辅助进程。仍在运行的终端会显示在这里。",
};
