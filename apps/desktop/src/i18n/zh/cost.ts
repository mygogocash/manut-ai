import type { cost as en } from "../en/cost";

export const cost: Record<keyof typeof en, string> = {
  "cost.line": "打开以来：{what}",
  "cost.lineTitle": "自打开此聊天以来回答所用（据运行时报告）：{n} 个回答共 {what}",
};
