import type { nc as en } from "../en/nc";

export const nc: Record<keyof typeof en, string> = {
  // The new-chat screen (item 324)
  "nc.hi.morning": "早上好，{name}。",
  "nc.hi.afternoon": "下午好，{name}。",
  "nc.hi.evening": "晚上好，{name}。",
  "nc.hi.morning0": "早上好。",
  "nc.hi.afternoon0": "下午好。",
  "nc.hi.evening0": "晚上好。",
  "nc.make": "和 {kit} 一起做",
  "nc.ph": "需要做什么？",
  "nc.who": "发给谁",
  "nc.to": "发给 {name}",
  "nc.who.manut": "什么都可以问",
  "nc.who.mac": "在这台 Mac 上，用 {agent}",
  "nc.offline": "你已离线。输入的内容会留在这里，等你重新连接。",
  "nc.starters": "开场提示",
  "nc.starter": "开场提示：{words}",
  "nc.offTitle": "你的聊天已关闭",
  "nc.offText": "请 {owner} 允许你和团队聊天。",
  "nc.theOwner": "所有者",
};
