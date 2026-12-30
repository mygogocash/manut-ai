import type { ef as en } from "../en/ef";

export const ef: Record<keyof typeof en, string> = {
  // the effort card (item 132): the chip while it is open, the card's title with no levels, its buttons and the slider
  "ef.select": "选择思考深度",
  "ef.standard": "标准",
  "ef.none": "此模型没有可选的思考深度。",
  "ef.reset": "恢复默认",
  "ef.chooseModel": "选择模型",
  "ef.selectModel": "选择模型",
  "ef.back": "返回",
  "ef.slider": "思考深度",
  // the one-click Ultrathink row, Claude Code chats only: a visible line in the draft
  "ef.utTitle": "为此消息开启 Ultrathink",
  "ef.utAdds": "在此消息开头加上“Ultrathink:”，让 Claude Code 更仔细地思考。",
  "ef.utTyped": "要关闭，请从消息中删除“ultrathink”。",
  "ef.utSlash": "Claude Code 会忽略斜杠命令中的 ultrathink。",
  "ef.hint.none": "不做额外思考步骤，回复最快，仍使用同一模型。",
  "ef.hint.low": "思考时间更短，回复更快、用量更少，仍使用同一模型。",
  "ef.hint.medium": "兼顾思考时间、深度与用量，仍使用同一模型。",
  "ef.hint.high": "针对较难任务思考更久，耗时更长且占用更多额度。",
  "ef.hint.max": "针对最难任务做最深思考，耗时最长且占用最多额度。",
  "ef.why.noLevels": "此模型没有可选的思考深度，因此无需恢复默认。",
  "ef.why.cannotPick": "当前无法更改，请等待本条回复完成或先开始聊天。",
};
