import type { dock as en } from "../en/dock";

export const dock: Record<keyof typeof en, string> = {
  "dock.label": "ปักหมุดไว้",
  "dock.pin": "ปักหมุดที่แถบ",
  "dock.unpin": "เลิกปักหมุด",
  "dock.open": "เปิด",
  "dock.needs": "{name}: รอคุณอยู่",
  "dock.failed": "{name}: ไม่สำเร็จ",
  "dock.running": "{name}: กำลังทำ",
};
