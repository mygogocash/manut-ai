import type { sq as en } from "../en/sq";

export const sq: Record<keyof typeof en, string> = {
  // steer queue
  "sq.sendNow": "立即发送",
  "sq.sendNowTip": "停止当前回答，接着发送这条",
  "sq.steer": "Steer",
  "sq.steerTip": "不停止，交给当前回答",
  "sq.edit": "编辑",
  "sq.editTip": "放回输入框",
  "sq.delete": "删除",
  "sq.deleteTip": "不发送",
  "sq.unknown": "可能已经在回答里了",
  "sq.unused": "未使用 · 回答先停止了",
  "sq.send": "发送",
  "sq.sendTip": "作为新消息发送",
  "sq.queued": "排队中：{name} 完成后发送",
  "sq.labelSteer": "排队等待 · 按 ↵ 不中断并立即加入当前回复",
  "sq.labelNow": "排队等待 · 按 ↵ 停止当前回复并立即发送",
  "sq.labelHanded": "已交给智能体 · 将在下一轮执行",
  "sq.unknownDetail": "是否送达不确定。请先查看上方回复，再决定按 ↵ 发送或删除。",
  "sq.unusedDetail": "由于上一条回复先停止，此消息未发送。可按 ↵ 发送重新发送，或删除。",
  "sq.turnEnded": "上一条回复已先结束。消息已放回输入框，请确认后再发送。",
  "sq.target.steer": "发给 {target}：按 Enter 不中断并加入当前回复（按 {mod}Enter 排队等待）",
  "sq.target.queue": "发给 {target}：按 Enter 等当前回复完成后发送（按 {mod}Enter 不中断立即加入）",
  "sq.target.noSteer": "发给 {target}：不中断当前回复，完成后发送（Enter 或 {mod}Enter）",
  "sq.target.compare": "{target} ({option})",
};
