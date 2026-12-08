import type { nc as en } from "../en/nc";

export const nc: Record<keyof typeof en, string> = {
  // The new-chat screen (item 324)
  "nc.hi.morning": "早上好，{name}。有什么可以帮你的？",
  "nc.hi.afternoon": "下午好，{name}。有什么可以帮你的？",
  "nc.hi.evening": "晚上好，{name}。有什么可以帮你的？",
  "nc.hi.morning0": "早上好。有什么可以帮你的？",
  "nc.hi.afternoon0": "下午好。有什么可以帮你的？",
  "nc.hi.evening0": "晚上好。有什么可以帮你的？",
  "nc.strip": "这个聊天的用途",
  "nc.chat": "聊天",
  "nc.make": "和 {kit} 一起做",
  "nc.needsNet": "需要网络连接",
  "nc.troubleWait": "正在等待 Manut AI 恢复",
  "nc.offline": "你已离线。输入的内容会留在这里，等你重新连接。",
  "nc.ph.chat": "问 {name} 任何事",
  "nc.ph.make": "想让 {kit} 做什么？",
  "nc.starters": "开场提示",
  "nc.starter": "开场提示：{words}",
  "nc.offTitle": "你的聊天已关闭",
  "nc.offText": "请 {owner} 允许你和团队聊天。",
  "nc.theOwner": "所有者",
};
