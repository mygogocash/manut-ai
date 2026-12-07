import type { mp as en } from "../en/mp";

export const mp: Record<keyof typeof en, string> = {
  "mp.title": "模型和推理强度",
  "mp.pick": "选择模型",
  "mp.search": "搜索模型",
  "mp.makers": "模型厂商",
  "mp.all": "全部",
  "mp.other": "其他",
  "mp.offline": "{bot} 已离线",
  "mp.loading": "正在加载模型…",
  "mp.none": "没有匹配的模型",
  "mp.noAccount": "{bot} 还没有 AI 账户。在聊天下方登录后，这里会列出模型。",
  "mp.reasoning": "思考深度",
  "mp.inHermes": "目前还不能在这里更改",
  "mp.appliesChat": "仅对此聊天生效 · {link}",
  "mp.botSettings": "团队成员设置",
  "mp.price": "每百万 token：输入 {input} · 输出 {output}",
  "mp.teamWide": "这个团队里与 Manut 的所有聊天都使用此模型。每条消息都计入你的每月上限。",
  "mp.teamUnknown": "Manut 不提供该模型，所以什么都没有变。",
};
