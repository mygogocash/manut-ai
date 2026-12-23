import type { page as en } from "../en/page";

export const page: Record<keyof typeof en, string> = {
  "page.cancel": "ยกเลิก",
  "page.close": "ปิด",
  "page.back": "ย้อนกลับ",
  "page.offline": "{bot} ออฟไลน์อยู่ ลองอีกครั้งเมื่อกลับมาออนไลน์",
  "page.failed": "ทำไม่สำเร็จ: {error}",
  "page.on": "เปิด",
  "page.off": "ปิด",
  "page.more": "เพิ่มเติมสำหรับ {name}",
};
