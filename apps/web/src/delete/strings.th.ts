import type { DeleteStrings } from "./strings";

/// The deletion page in Thai. A draft for the owner's native read (item 334): the flow's own Thai is used where it has a line
/// ("พิมพ์ชื่อพื้นที่ทำงานเพื่อยืนยัน"), the word list's "ลบ", "เก็บไว้" and "ลบแล้วเอาคืนไม่ได้", and Manut's voice: never ค่ะ or ครับ. The
/// design system asks for "workspace" and never "shop" (docs/design/redesign/design-system/README.md), so the Thai says พื้นที่ทำงาน.
const count = (n: number): string => n.toLocaleString("en-US");

export const th: DeleteStrings = {
  locale: "th-TH",
  documentTitle: "ลบข้อมูลพื้นที่ทำงานของคุณ",
  practiceMode: "โหมดทดลอง หน้านี้ใช้ข้อมูลตัวอย่างและไม่ลบอะไรจริง",
  loading: "กำลังโหลดคำขอ",

  kindTag: "ลบข้อมูล",
  title: (shop) => `ลบทุกอย่างที่ Manut AI เก็บไว้ของ ${shop} ไหม`,
  intro: "คุณขอลบข้อมูลพื้นที่ทำงานของคุณ ถ้าคุณไม่ตอบว่าลบที่นี่ จะไม่มีอะไรถูกลบ",
  operatorIntro: "ทีม Manut AI ขอลบข้อมูลพื้นที่ทำงานของคุณ ถ้าคุณไม่ตอบว่าลบที่นี่ จะไม่มีอะไรถูกลบ",
  unknownIntro: "มีคำขอลบข้อมูลพื้นที่ทำงานของคุณ ถ้าคุณไม่ตอบว่าลบที่นี่ จะไม่มีอะไรถูกลบ",
  whatGoes: "สิ่งที่จะถูกลบ:",
  goesDetails: "ข้อมูลพื้นที่ทำงานของคุณ",
  goesMessages: (n) => `ข้อความจากลูกค้า ${count(n)} ข้อความ`,
  goesReplies: (n) => `ข้อความตอบกลับ ${count(n)} ข้อความ`,
  goesPayments: (n) => `รายการชำระเงิน ${count(n)} รายการ`,
  goesLine: "การเชื่อมต่อกับบัญชี LINE ของคุณ ข้อความใหม่จะไม่ส่งมาที่ Manut AI อีก",
  cantUndo: "ลบแล้วเอาคืนไม่ได้ แชตใน LINE เองจะไม่ถูกแตะต้อง",
  nameLabel: "พิมพ์ชื่อพื้นที่ทำงานเพื่อยืนยัน",
  typeToEnable: "พิมพ์ชื่อพื้นที่ทำงานเพื่อเปิดปุ่มลบ",
  nameMatches: "ชื่อตรงกันแล้ว ปุ่มลบถาวรพร้อมใช้",
  offline: "ออฟไลน์อยู่ เชื่อมต่ออินเทอร์เน็ตเพื่อตอบ",
  deleteAll: "ลบถาวร",
  deleting: "กำลังลบ",
  keep: "เก็บไว้",
  keeping: "กำลังบันทึก",
  expiresHint: (when) => `ถ้าคุณไม่ตอบภายใน ${when} จะไม่มีอะไรถูกลบ`,
  whenToday: (clock) => `${clock} วันนี้`,
  whenTomorrow: (clock) => `${clock} พรุ่งนี้`,
  whenOn: (clock, date) => `${clock} วันที่ ${date}`,
  decisionFailed: "ยืนยันคำตอบของคุณไม่ได้ ลองอีกครั้ง",
  decisionUnclear: "ติดต่อ Manut AI เพื่อเช็กคำตอบของคุณไม่ได้ ลองอีกครั้ง",

  deletingTitle: (shop) => `กำลังลบข้อมูลของ ${shop}…`,
  deletingHint: "คุณเลือกลบแล้ว Manut AI จะทำต่อจนเสร็จ แม้คุณจะปิดหน้านี้",
  deletedTag: "ลบแล้ว",
  deletedTitle: (shop) => `เรียบร้อย ข้อมูลของ ${shop} ถูกลบแล้ว`,
  deletedBody:
    "Manut AI ไม่เก็บข้อความจากลูกค้า ข้อความตอบกลับ หรือรายการชำระเงินของพื้นที่ทำงานคุณอีกแล้ว แชตใน LINE เองไม่ถูกแตะต้อง",
  answeredAt: (clock) => `ตอบเมื่อ ${clock}`,
  keptTag: "เก็บไว้",
  keptTitle: "คุณเลือกเก็บข้อมูลไว้ ยังไม่มีอะไรถูกลบ",
  keptHint: "พื้นที่ทำงานของคุณยังอยู่ครบ ปิดหน้านี้ได้เลย",
  operatorKeptHint: "ทีม Manut AI เห็นคำตอบของคุณ",
  expiredTag: "หมดเวลา",
  expiredTitle: "ไม่มีใครตอบภายใน 1 ชั่วโมง จึงไม่มีอะไรถูกลบ",
  expiredTitle24: "ไม่มีใครตอบภายใน 24 ชั่วโมง จึงไม่มีอะไรถูกลบ",
  unknownExpiredTitle: "ไม่มีใครตอบทันเวลา จึงไม่มีอะไรถูกลบ",
  expiredHint: "ถ้าอยากลบข้อมูล ขอลิงก์ใหม่ในการตั้งค่าหรือขอจากทีม Manut AI",
  operatorExpiredHint: "ถ้าอยากลบข้อมูล ขอลิงก์ใหม่จากทีม Manut AI",
  alreadyAnswered: (clock) =>
    clock
      ? `คำขอนี้ถูกตอบแล้วเมื่อ ${clock} คำตอบของคุณจึงไม่ถูกใช้`
      : "คำขอนี้ถูกตอบแล้ว คำตอบของคุณจึงไม่ถูกใช้",

  linkExpiredTitle: "ลิงก์นี้หมดอายุแล้ว",
  linkExpiredBody:
    "ลิงก์สำหรับลบใช้ได้ 1 ชั่วโมง และลิงก์นี้หมดเวลาแล้ว ถ้าคุณตอบไปก่อนหน้านั้น คำตอบของคุณยังมีผล ถ้าอยากลบข้อมูลตอนนี้ ขอลิงก์ใหม่ในการตั้งค่าหรือขอจากทีม Manut AI",
  linkExpiredBody24:
    "ลิงก์สำหรับลบนี้ใช้ได้ 24 ชั่วโมง และหมดเวลาแล้ว ถ้าคุณตอบไปก่อนหน้านั้น คำตอบของคุณยังมีผล ถ้าอยากลบข้อมูลตอนนี้ ขอลิงก์ใหม่ในการตั้งค่าหรือขอจากทีม Manut AI",
  linkExpiredBodyUnknown:
    "ลิงก์นี้หมดเวลาแล้ว ถ้าคุณตอบไปก่อนหน้านั้น คำตอบของคุณยังมีผล ถ้าอยากลบข้อมูลตอนนี้ ขอลิงก์ใหม่ในการตั้งค่าหรือขอจากทีม Manut AI",
  operatorLinkExpiredBody:
    "ลิงก์จากทีม Manut AI ใช้ได้ 24 ชั่วโมง และลิงก์นี้หมดเวลาแล้ว ถ้าคุณตอบไปก่อนหน้านั้น คำตอบของคุณยังมีผล ถ้าอยากลบข้อมูลตอนนี้ ขอลิงก์ใหม่จากทีม Manut AI",
  operatorLinkExpiredBodyUnknown:
    "ลิงก์นี้หมดเวลาแล้ว ถ้าคุณตอบไปก่อนหน้านั้น คำตอบของคุณยังมีผล ถ้าอยากลบข้อมูลตอนนี้ ขอลิงก์ใหม่จากทีม Manut AI",
  linkInvalidTitle: "ลิงก์นี้ใช้ไม่ได้",
  linkInvalidBody: "ลิงก์อาจถูกตัดสั้นหรือถูกแก้ไข ลองเปิดจากอีเมลหรือข้อความที่ได้รับอีกครั้ง ยังไม่มีอะไรถูกลบจากลิงก์นี้",
  loadErrorTitle: "โหลดคำขอนี้ไม่ได้",
  loadErrorBody: "เช็กการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง",
  tryAgain: "ลองอีกครั้ง",
};
