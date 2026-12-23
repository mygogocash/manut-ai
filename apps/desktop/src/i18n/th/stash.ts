import type { stash as en } from "../en/stash";

export const stash: Record<keyof typeof en, string> = {
  "stash.put": "เก็บไว้ในร่างด้านบนของหน้าหลักแล้ว",
  "stash.failed": "เก็บไว้ไม่ได้ · {error}",
  "stash.tooLong": "เก็บไว้ไม่ได้ · ยาวเกินกว่าจะเก็บในร่าง ลองย่อให้สั้นลงก่อนนะ",
  "stash.missing": "ไฟล์เหล่านี้ตามมาไม่ได้: {names}",
};
