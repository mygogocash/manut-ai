import type { customize as en } from "../en/customize";

export const customize: Record<keyof typeof en, string> = {
  "customize.automations": "团队按计划执行的任务",
  "customize.allRoutines": "全部定时任务",
  "customize.plugins": "团队成员可以使用的技能和工具",
  "customize.emptyTitle": "还没有记住任何内容",
  "customize.emptyText": "团队了解到的你的业务信息会显示在这里。",
  // 自定义 › 连接：把这台 Mac 用作工作区的前哨
  "customize.tab.memory": "记忆与定时任务",
  "customize.tab.connections": "连接",
  "customize.rules.title": "业务规则",
  "customize.rules.hint": "无论谁接手工作，团队里的每个人都会遵守。",
  "customize.rules.add": "添加规则",
  "customize.rules.label": "团队规则",
  "customize.rules.placeholder": "例如：未经确认不得自行降价",
  "customize.rules.empty": "还没有业务规则。添加规则后，每位成员都会按同一标准执行。",
  "customize.rules.edit": "修改",
  "customize.rules.remove": "移除",
  "customize.rules.removeAsk": "要移除这条规则吗？团队将不再按此规则执行。",
  "customize.rules.removeYes": "移除规则",
  "customize.rules.guard": "规则无法更改需要提前确认的事项。发送、发布、付款和删除仍会每次向你确认。",
  "customize.rules.duplicate": "团队已有这条规则。",
};
