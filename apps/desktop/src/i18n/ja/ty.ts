import type { ty as en } from "../en/ty";

export const ty: Record<keyof typeof en, string> = {
  "ty.writing": "{name} が入力中",
  "ty.slow": "いまモデルの応答が遅くなっています",
  "ty.faster": "もっと速いモデルを試す",
};
