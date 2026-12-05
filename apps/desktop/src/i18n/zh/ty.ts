import type { ty as en } from "../en/ty";

export const ty: Record<keyof typeof en, string> = {
  "ty.writing": "{name} 正在输入",
  "ty.slow": "模型目前响应较慢",
  "ty.faster": "试试更快的模型",
};
