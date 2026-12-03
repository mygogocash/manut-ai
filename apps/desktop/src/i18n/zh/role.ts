import type { role as en } from "../en/role";

export const role: Record<keyof typeof en, string> = {
  "role.title": "此机器的用途",
  "role.hint": "在此处选择，对连接到此机器的所有设备生效。它只会缩小此机器从远程接受的新任务范围，不会让设备获得超出其级别的权限。",
  "role.any": "不限",
  "role.projects": "仅限这些项目",
  "role.named": "仅在按名称选择时",
  "role.any.hint": "来自远程的新任务可以在此机器的任何项目中开始。在你选择之前，每台机器都是这样工作的。",
  "role.projects.hint": "来自远程的新任务只会在下方勾选的项目中开始，最多 {n} 个。已在运行的任务不受影响。",
  "role.named.hint": "Freest machine 不会选择此机器。来自远程的新任务只有在有人按名称指定此机器时才会在这里开始。",
  "role.pick": "此机器负责的项目",
  "role.pick.empty": "请勾选此机器负责的项目。在勾选之前，远程无法在此机器上开始任何任务。",
  "role.pick.none": "此机器还没有任何项目。请先在 Manut AI 中打开一个项目。",
  "role.pick.max": "最多 {n} 个项目。要选择其他项目，请先取消勾选一个。",
  "role.gone": "{name} 已不在此机器上。",
  "role.allGone": "这些项目现在都不在此机器上。请重新选择。",
  "role.reading": "正在读取此机器的项目...",
  "role.failed": "无法保存此选择，仍保持原来的设置。",
};
