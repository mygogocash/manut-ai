// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { role as en } from "../en/role";

// AI-translated (item 383p; not yet read by a native speaker); stands beside Run as a machine.
export const role: Record<keyof typeof en, string> = {
  "role.title": "这台机器的用途",
  "role.hint": "此处的设置适用于连接到这台机器的所有设备。它会限制这台机器从远程接收的新工作，且绝不会赋予设备超出其级别的能力。",
  "role.any": "任意项目",
  "role.projects": "仅限这些项目",
  "role.named": "仅按名称指定时",
  "role.any.hint": "来自远程的新工作可以在这台机器上的任意项目中启动。在你更改之前，所有机器默认都采用此方式。",
  "role.projects.hint": "来自远程的新工作仅在下方勾选的项目中启动，最多 {n} 个。已在运行的工作不受影响。",
  "role.named.hint": "这台机器会向已配对设备报告此选择。在当前版本中，该选项不会限制来自远程的新工作。",
  "role.pick": "这台机器负责的项目",
  "role.pick.empty": "请勾选这台机器负责的项目。在勾选之前，不会从远程在这里启动任何工作。",
  "role.pick.none": "这台机器还没有列出任何项目。请先在 Manut AI 中打开一个项目。",
  "role.pick.max": "最多可选择 {n} 个项目。取消勾选一个后再选其他项目。",
  "role.gone": "{name} 已不在这台机器上。",
  "role.allGone": "这些项目现在都不在这台机器上了。请重新选择。",
  "role.reading": "正在读取这台机器上的项目…",
  "role.readFailed": "无法读取这台机器上的项目。",
  "role.retry": "重试",
  "role.failed": "无法保存此选择，仍保持原样。",
};
