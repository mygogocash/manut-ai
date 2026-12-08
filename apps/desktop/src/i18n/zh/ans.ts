import type { ans as en } from "../en/ans";

export const ans: Record<keyof typeof en, string> = {
  // The row under an answer, and a message that did not send (item 324)
  "ans.acts": "回答操作",
  "ans.noCost": "未报告费用",
  "ans.didntSend": "未发送",
  "ans.tryAgain": "重试",
  "ans.tryTip": "把消息放回输入框，以便再次发送",
  "ans.answered": "{name} 已回答",
  "ans.stoppedMark": "已停止",
  "ans.stopNone": "你已停止这一回合。没有发送任何内容。",
  "ans.stopPlain": "你已停止这一回合。",
  "ans.stopSent1": "你已停止这一回合。你批准了 1 项操作，它可能已经发出。",
  "ans.stopSent": "你已停止这一回合。你批准了 {n} 项操作，它们可能已经发出。",
  "ans.failHalf": "这条回答中途停止了：{why}",
  "ans.failHalfPlain": "这条回答中途停止了。",
  "ans.failNone": "没有收到回答：{why}",
  "ans.failNonePlain": "没有收到回答。",
  "ans.working": "{name} 正在处理：{line}",
  "ans.versionOf": "第 {n} 个回答，共 {m} 个",
  "ans.versionPrev": "上一个回答",
  "ans.versionNext": "下一个回答",
};
