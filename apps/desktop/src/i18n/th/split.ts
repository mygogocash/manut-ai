import type { split as en } from "../en/split";

export const split: Record<keyof typeof en, string> = {
  "split.closeSide": "ปิด {name} ที่ฝั่งนี้",
  "split.grip": "ย้าย {name}: ลากไปที่ขอบของช่องอื่น หรือคลิกเพื่อเปิดเมนู",
  "split.zoomed": "ขยายเต็มจอ: 1 จาก {n} ช่อง",
  "split.inSplit": "ในมุมมองแบ่งหน้าจอ: {name}",
  "split.focusedPane": "ช่องที่โฟกัสอยู่ในการแบ่งหน้าจอ: {name}",
  "split.map": "แบ่งหน้าจอ",
  "split.mapFocus": "โฟกัส {name}",
};
