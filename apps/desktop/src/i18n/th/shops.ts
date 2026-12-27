import type { shops as en } from "../en/shops";

export const shops: Record<keyof typeof en, string> = {
  // the switcher in the account row, and what is said when the person's place in a workspace ends (docs/several-shops.md;
  // the canvas's People board words a removal)
  "shops.switch": "สลับพื้นที่ทำงาน",
  "shops.menu": "พื้นที่ทำงานของคุณ",
  "shops.owner": "เจ้าของ",
  "shops.helper": "ผู้ช่วย",
  "shops.roleBy": "{role} · {owner}",
  "shops.roleByNth": "{role} · {owner} #{n}",
  "shops.roleNth": "{role} #{n}",
  "shops.switchFailed": "เปิด {name} ไม่ได้",
  "shops.switchFailedUnknown": "เปิดพื้นที่ทำงานนั้นไม่ได้",
  "shops.aShop": "พื้นที่ทำงานหนึ่ง",
  "shops.yourShop": "พื้นที่ทำงานของคุณ",
  "shops.dismiss": "ปิด",
  "shops.separateNote": "แต่ละธุรกิจแยกทีม ความจำ และวงเงินกัน ไม่ปนกัน",
  "shops.left.removed": "คุณเข้าถึง {shop} ไม่ได้แล้ว {owner} เอาคุณออกเมื่อ {date} ลองถาม {owner} ดูถ้าคิดว่าเป็นการเข้าใจผิด",
  "shops.left.removedNoDate": "คุณเข้าถึง {shop} ไม่ได้แล้ว {owner} เอาคุณออก ลองถาม {owner} ดูถ้าคิดว่าเป็นการเข้าใจผิด",
  "shops.left.unlinked": "คุณเข้าถึง {shop} ไม่ได้แล้ว บัญชีของคุณถูกยกเลิกการเชื่อมกับพื้นที่ทำงานนี้เมื่อ {date}",
  "shops.left.unlinkedNoDate": "คุณเข้าถึง {shop} ไม่ได้แล้ว บัญชีของคุณถูกยกเลิกการเชื่อมกับพื้นที่ทำงานนี้",
  "shops.left.gone": "{shop} ไม่อยู่ในรายการพื้นที่ทำงานของคุณแล้ว",
};
