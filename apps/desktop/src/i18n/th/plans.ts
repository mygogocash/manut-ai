import type { plans as en } from "../en/plans";

export const plans: Record<keyof typeof en, string> = {
  "plans.tab": "แผนงาน",
  "plans.of": "แผนงานของ {bot}",
  "plans.all": "แผนงานทั้งหมด {n} รายการ",
  "plans.none": "ยังไม่มีแผนงาน",
  "plans.noneHint": "เมื่อสมาชิกในทีมคนนี้แบ่งงานให้ซับเอเจนต์ แต่ละส่วนและความคืบหน้าจะแสดงแบบเรียลไทม์ที่นี่",
  "plans.noneHow": "ถ้าอยากเริ่ม ให้ขอให้แบ่งงานออกเป็นส่วนย่อยที่ทำพร้อมกัน หรือส่ง {cmd} พร้อมกับงาน",
  "plans.noneHowHermes": "การวางแผนงานใหญ่เป็นส่วนๆ ต้องใช้ oh-my-hermes ซึ่งยังไม่ได้ติดตั้งบนเครื่องนี้ เพิ่มได้จากปุ่ม + ใต้เทอร์มินัล",
  "plans.stale": "ไม่มีอัปเดตมา {t}",
  "plans.cli": "CLI agents",
  "plans.cliAll": "CLI agents ({n})",
  "plans.showAll": "แสดงทั้งหมด ({n})",
  "plans.fewer": "แสดงน้อยลง",
  "plans.refresh": "รีเฟรช",
  "plans.open": "เปิดแผนงาน {name}",
  "plans.graph": "กราฟแผนงาน",
  "plans.session": "ซับเอเจนต์ในเซสชันนี้",
  "plans.sessionNone": "ยังไม่มีซับเอเจนต์ในเซสชันนี้",
};
