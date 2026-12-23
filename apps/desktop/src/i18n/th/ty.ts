import type { ty as en } from "../en/ty";

export const ty: Record<keyof typeof en, string> = {
  "ty.writing": "{name} กำลังพิมพ์",
  // a model that says nothing for a while: after 10s the sentence, after a minute Stop and a way to a faster model (the flow's Loading)
  "ty.slow": "ตอนนี้โมเดลตอบช้าหน่อย",
  "ty.faster": "ลองใช้โมเดลที่เร็วกว่า",
};
