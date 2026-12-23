import type { signup as en } from "../en/signup";

export const signup: Record<keyof typeof en, string> = {
  // Item 305: signing in by email makes a workspace of the person's own, so these say what the person can do themselves.
  "signup.name": "พื้นที่ทำงานของฉัน",
  "signup.ownerName": "เจ้าของ",
  "signup.open": "เปิดพื้นที่ทำงานของคุณ",
  "signup.openHint": "คุณเข้าสู่ระบบแล้ว พื้นที่ทำงานจะเปิดขึ้นเมื่อ Manut AI เริ่มทำงานใหม่ ซึ่งจะปิดเทอร์มินัลที่เปิดอยู่ในแอป",
};
