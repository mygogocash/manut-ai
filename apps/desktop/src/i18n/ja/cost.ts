import type { cost as en } from "../en/cost";

export const cost: Record<keyof typeof en, string> = {
  "cost.line": "開いてから: {what}",
  "cost.lineTitle": "このチャットを開いてから回答に使われた量（ランタイムの報告による）: {n} 件の回答で {what}",
};
