import type { ans as en } from "../en/ans";

export const ans: Record<keyof typeof en, string> = {
  // The row under an answer, and a message that did not send (item 324)
  "ans.acts": "回答操作",
  "ans.noCost": "未报告费用",
  "ans.didntSend": "未发送",
  "ans.tryAgain": "重试",
  "ans.tryTip": "把消息放回输入框，以便再次发送",
  "ans.answered": "{name} 已回答",
};
