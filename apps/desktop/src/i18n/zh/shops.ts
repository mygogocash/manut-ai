import type { shops as en } from "../en/shops";

export const shops: Record<keyof typeof en, string> = {
  // the switcher in the account row, and what is said when the person's place in a workspace ends (docs/several-shops.md)
  "shops.switch": "切换工作区",
  "shops.menu": "你的工作区",
  "shops.owner": "所有者",
  "shops.helper": "帮手",
  "shops.roleBy": "{role} · {owner}",
  "shops.roleByNth": "{role} · {owner} #{n}",
  "shops.roleNth": "{role} #{n}",
  "shops.switchFailed": "无法打开 {name}。",
  "shops.switchFailedUnknown": "无法打开该工作区。",
  "shops.aShop": "一个工作区",
  "shops.yourShop": "你的工作区",
  "shops.dismiss": "关闭",
  "shops.separateNote": "每个工作区的团队、记忆和预算都相互独立，不会混用。",
  "shops.left.removed": "你已无法再进入 {shop}。{owner} 已在 {date} 把你移出。如果弄错了，请问问 {owner}",
  "shops.left.removedNoDate": "你已无法再进入 {shop}。{owner} 已把你移出。如果弄错了，请问问 {owner}",
  "shops.left.unlinked": "你已无法再进入 {shop}。你的账号已在 {date} 与这个工作区解除关联",
  "shops.left.unlinkedNoDate": "你已无法再进入 {shop}。你的账号已与这个工作区解除关联",
  "shops.left.gone": "{shop} 已不在你的工作区列表里",
};
