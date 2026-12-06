import type { linkcode as en } from "../en/linkcode";

export const linkcode: Record<keyof typeof en, string> = {
  // Settings › People › 把工作区关联到你的账号 (src/pages/OwnerCodePane.tsx)
  "linkcode.title": "把工作区关联到你的账号",
  "linkcode.lead": "Manut AI 用一次性代码把你的工作区关联到你的账号。在这里获取代码，再发给 Manut AI 里负责你的工作区的人。",
  "linkcode.leadMore": "在 Manut AI 还有别的工作区吗？它也用同样的方式，通过一次性代码关联到你的账号。在这里获取代码，再发给 Manut AI 里负责那个工作区的人。",
  "linkcode.whyEmail": "你用邮箱登录了，但这个邮箱登录还没有关联任何工作区。每种登录方式都是各自的账号，所以关联在另一种方式（比如 Apple）上的工作区不会显示在这里。",
  "linkcode.button": "获取代码",
  "linkcode.asking": "正在获取代码…",
  "linkcode.practice": "练习：这个代码是假的。它不会关联任何东西，也不会发送任何内容。",
  "linkcode.codeLabel": "你的代码",
  "linkcode.ends": "只能用一次，{time} 结束。",
  "linkcode.left.many": "还剩 {n} 分钟",
  "linkcode.left.soon": "不到 1 分钟",
  "linkcode.send": "请在你与 Manut AI 的 LINE 聊天里发送，或者在通话中念给他们听。不要发到别处。",
  "linkcode.again": "获取新代码",
  "linkcode.done": "完成",
  "linkcode.ended": "这个代码已经结束。如果还需要关联工作区，请获取新代码。",
  "linkcode.fail.unavailable": "刚才没能生成代码。请一分钟后再试。",
  "linkcode.failed": "没有成功。请再试一次。",
};
