import type { awake as en } from "../en/awake";

export const awake: Record<keyof typeof en, string> = {
  "awake.title": "智能体工作时保持唤醒",
  "awake.hint": "智能体输出、聊天回合进行或机器人回答期间及之后一分钟内阻止闲置睡眠。页面重新加载时也保持。合上盖子仍会睡眠。",
};
