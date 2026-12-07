import type { cmp as en } from "../en/cmp";

export const cmp: Record<keyof typeof en, string> = {
  "cmp.skillHint": "{bot} 没有技能列表：请在开头输入完整名称，例如 {example}",
  "cmp.skillSigil": "技能用 $ 输入，可写在消息的任意位置，例如 {example}。/ 命令会原样发给 {bot}。",
  "cmp.removeReply": "移除回复目标",
  "cmp.remove": "移除",
  "cmp.offline": "{bot} 已离线",
  "cmp.replyThere": "告诉 {bot} 要在那里发什么",
  "cmp.asking": "在上方回答，或直接输入回复",
  "cmp.message": "给 {bot} 发消息",
  "cmp.stop": "停止",
  "cmp.send": "发送",
  "cmp.regen": "重新生成",
  "cmp.regenTip": "再发送一次你的最后一条消息，生成新的回答",
  // The box's offline and server-trouble chips, length counter and + menu (item 324, 237v)
  "cmp.away": "离线 · 已存为草稿",
  "cmp.trouble": "Manut AI 暂时遇到问题 · 已存为草稿",
  "cmp.count": "{n} / {max}",
  "cmp.countSay": "{n} / {max} 个字符",
  "cmp.tooLong": "超过了消息的长度上限（{max} 个字符）。请改为作为文件附加。",
  "cmp.asFile": "作为文件附加",
  "cmp.leftOut": "文字太长，无法完整存为草稿，所以结尾的部分被省略了。",
  "cmp.plus.files": "文件",
  "cmp.plus.teammate": "团队成员",
  "cmp.plus.skills": "技能",
  "cmp.plus.actions": "操作",
};
