import type { powers as en } from "../en/powers";

export const powers: Record<keyof typeof en, string> = {
  // 把成员的权限设为“不做”，再改回“先询问”(项目 237m)：设置里的成员页面，以及成员说的话
  "powers.title": "{name} 可以做什么",
  "powers.never": "不做",
  "powers.why": "把 {name} 发送、发布或付款的事设为“不做”，它就不会去做，也不会来问你。选“先询问”可以改回来。读取保持“允许”，涉及钱和发布的事永远不能设为“允许”。",
  "powers.reading": "正在读取这位成员可以做什么…",
  "powers.readFailed": "无法读取 {name} 可以做什么。",
  "powers.readAgain": "重试",
  "powers.notChanged": "没能修改，保持原样。",
  "powers.unsure": "无法确认是否已修改。请重试，看看现在的状态。",
  "powers.notSaved": "没能保存到这台电脑上，什么都没有变。",
  "powers.notOffered": "这一项不能选这个答案。",
  "powers.notOwner": "只有所有者能决定成员可以做什么。",
  "powers.saidNever": "“{power}”对我设成了“不做”，所以我没有问你，也什么都没做。你可以在设置里我的页面把它改回“先询问”。",
  "powers.saidNeverAny": "这件事对我设成了“不做”，所以我没有问你，也什么都没做。",
  "powers.withdrawn": "已撤回：现在设成了“不做”。",
};
