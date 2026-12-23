import type { bot as en } from "../en/bot";

export const bot: Record<keyof typeof en, string> = {
  "bot.online": "เชื่อมแล้ว",
  "bot.offline": "ยังไม่ได้เชื่อม",
  "bot.starting": "กำลังเริ่ม…",
  "bot.working": "กำลังทำ",
  "bot.connecting": "กำลังเชื่อมต่อ…",
};
