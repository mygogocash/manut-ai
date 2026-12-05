import type { PaidStrings } from "./strings";

/// The page Stripe sends a shop's owner back to, in Thai. A draft for the owner's native read (item 334): no ค่ะ or ครับ, and
/// the brand and Stripe's name stay in Latin.
export const th: PaidStrings = {
  documentTitle: "ขอบคุณ",
  title: "ขอบคุณ",
  body: "ถ้าคุณเพิ่งชำระเงินในหน้าของ Stripe ก็ไม่ต้องทำอะไรเพิ่มที่นี่ Manut AI จะบันทึกการชำระเงินทันทีที่ Stripe ยืนยัน",
  close: "ปิดหน้านี้ได้เลย",
};
