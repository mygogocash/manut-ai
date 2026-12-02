import type { local as en } from "../en/local";
export const local: Record<keyof typeof en, string> = {
  "local.title": "通过局域网连接此机器",
  "local.off": "已关闭。此网络上没有开放的连接入口。",
  "local.starting": "正在此网络上开放连接入口。",
  "local.on": "已开启。已配对的桌面应用可通过 {addresses} 连接此机器。",
  "local.failed": "未能开放。请确认此机器有私有网络地址，然后重试。",
  "local.consent.title": "在此网络上开放连接入口？",
  "local.consent.network": "此网络上的任何人都可以尝试连接此机器。它只响应您配对过的设备。请勿在顾客使用的 Wi-Fi 上开启。",
  "local.consent.boundary": "只有 Manut AI 桌面应用会使用它，网页不会使用。配对、每台设备可执行的操作，以及每次答复所需的密钥，都与使用中继时相同。此机器不会在网络上广播，关闭后会断开所有连接。对同一网络上的机器，建议使用 Tailscale。",
  "local.consent.cancel": "取消",
  "local.consent.accept": "同意并开启",
};
