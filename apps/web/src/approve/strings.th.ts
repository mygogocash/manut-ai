import type { OwnerStrings } from "./strings";

/// The approval page in Thai. A draft for the owner's native read (item 334 makes the Thai dictionary of it): the words are
/// the redesign's Thai word list where it has one (docs/design/redesign/flows/words.html), in Manut's voice: short and warm,
/// never ค่ะ or ครับ, buttons that are verbs. The brand, LINE and every name stay in Latin.
export const th: OwnerStrings = {
  locale: "th-TH",
  documentTitle: "ข้อความตอบกลับที่รอคุณอยู่",
  practiceMode: "โหมดทดลอง หน้านี้ใช้ข้อมูลตัวอย่างและไม่ส่งอะไรออกไปจริง",
  loading: "กำลังโหลดคำขอ",
  tabConsent: "ขออนุญาตให้ Manut AI ส่งข้อความ",
  tabSending: "กำลังส่งข้อความตอบกลับ",
  tabSent: "ส่งข้อความตอบกลับแล้ว",
  tabDeclined: "ไม่ส่งข้อความตอบกลับ",
  tabExpired: "คำขอหมดเวลา",
  tabWithdrawn: "คำขอสิ้นสุดแล้ว",
  tabFailed: "ส่งข้อความตอบกลับไม่ได้",
  tabUnknown: "ยังไม่แน่ใจว่าส่งแล้วหรือไม่",
  offline: "ออฟไลน์อยู่ เชื่อมต่ออินเทอร์เน็ตเพื่อตอบ",
  openApp: "เปิดแอป",

  kindLineReply: "ตอบกลับทาง LINE",
  memberLine: (member, role) => `${member}, ${role}`,
  consequence: (customer) => `จะส่งข้อความตอบกลับถึง ${customer} ทาง LINE ส่งไปแล้วเรียกคืนไม่ได้`,
  customerWrote: (customer) => `${customer} เขียนมาว่า`,
  replyLabel: (member) => `ข้อความของ ${member} ตามที่จะส่งออกไปทุกตัวอักษร`,
  approve: "ส่งเลย",
  approving: "กำลังส่ง",
  no: "ไม่ส่ง",
  declining: "กำลังบันทึก",
  expiresHint: (when) => `ถ้าไม่มีใครตอบภายใน ${when} จะไม่มีอะไรถูกส่งออกไป`,
  whenToday: (clock) => `${clock} วันนี้`,
  whenTomorrow: (clock) => `${clock} พรุ่งนี้`,
  whenOn: (clock, date) => `${clock} วันที่ ${date}`,
  decisionFailed: "ยืนยันคำตอบของคุณไม่ได้ ลองอีกครั้ง",
  decisionUnclear: "ติดต่อ Manut AI เพื่อเช็กคำตอบของคุณไม่ได้ ลองอีกครั้ง",

  consentTitle: (shop) => `อนุญาตให้ Manut AI ส่งข้อความของ ${shop} ทาง LINE`,
  consentIntro: (member, shop) =>
    `${member} เขียนข้อความตอบลูกค้าของ ${shop} ก่อนที่ข้อความแรกจะถูกส่งออกไป Manut AI ต้องได้รับอนุญาตจากคุณเพื่อส่งข้อความจากบัญชี LINE ของคุณ`,
  consentPoints: (shop) => [
    `ส่งเฉพาะข้อความที่คุณอนุมัติ จากบัญชี LINE ของ ${shop}`,
    "แต่ละลิงก์แสดงข้อความตอบกลับเดียว และใช้ไม่ได้หลังผ่านไป 24 ชั่วโมง",
    "คุณให้สิทธิ์นี้ครั้งเดียว ถ้าอยากยกเลิกสิทธิ์ บอกทีม Manut AI ได้เลย",
  ],
  consentAllow: "อนุญาตและส่งข้อความนี้เลย",
  consentAllowing: "กำลังอนุญาต",
  consentNotNow: "ไว้ก่อน",
  consentNeeded: "Manut AI ต้องได้รับอนุญาตจากคุณก่อน จึงจะส่งข้อความนี้ได้",
  consentFailed: "ส่งการอนุญาตของคุณไม่สำเร็จ ยังไม่มีอะไรถูกส่งออกไป ลองอีกครั้ง",

  sendingTag: "กำลังส่ง",
  sendingTitle: (customer) => `อนุมัติแล้ว กำลังส่งข้อความถึง ${customer}`,
  sendingHint: "หน้านี้อัปเดตเอง ปิดหน้านี้ได้เลย ข้อความจะยังถูกส่งต่อ",
  sentTag: "ส่งแล้ว",
  sentTitle: (member, customer) => `อนุมัติแล้ว ${member} ส่งข้อความถึง ${customer} เรียบร้อย`,
  sentLabel: "ข้อความที่ส่งไป",
  answeredAt: (clock) => `ตอบเมื่อ ${clock}`,
  declinedTag: "ไม่ส่ง",
  declinedTitle: (customer) => `คุณเลือกไม่ส่ง ยังไม่มีอะไรถูกส่งถึง ${customer}`,
  declinedHint: (member) => `${member} เห็นคำตอบของคุณ`,
  expiredTag: "หมดเวลา",
  expiredTitle: (member, customer) =>
    `${member} ขอส่งข้อความถึง ${customer} แต่ไม่มีใครตอบภายใน 24 ชั่วโมง จึงไม่ได้ส่งอะไรออกไป`,
  withdrawnTag: "สิ้นสุดแล้ว",
  withdrawnTitle: (member, customer) =>
    `${member} ถูกนำออกจากทีมแล้ว คำขอนี้จึงสิ้นสุดลง ไม่ได้ส่งอะไรถึง ${customer}`,
  failedTag: "ไม่สำเร็จ",
  failedTitle: (customer) => `คุณอนุมัติแล้ว แต่ LINE ไม่รับข้อความนี้ ยังไม่มีอะไรถูกส่งถึง ${customer}`,
  failedHint: (member) => `${member} เห็นว่าส่งไม่สำเร็จ`,
  unknownTag: "ยังไม่แน่ใจ",
  unknownTitle: "ยังไม่แน่ใจว่าส่งไปแล้วหรือไม่ อย่าส่งซ้ำนะ เรากำลังเช็กให้",
  alreadyAnswered: (clock) =>
    clock
      ? `คำขอนี้ถูกตอบแล้วเมื่อ ${clock} คำตอบของคุณจึงไม่ถูกใช้`
      : "คำขอนี้ถูกตอบแล้ว คำตอบของคุณจึงไม่ถูกใช้",
  nothingSentTwice: "ไม่มีอะไรถูกส่งซ้ำ",
  endedBeforeAnswer: "คำขอนี้สิ้นสุดไปแล้ว คำตอบของคุณจึงไม่ถูกใช้",

  approvedBy: (helper, clock) => (clock ? `${helper} อนุมัติเมื่อ ${clock}` : `${helper} อนุมัติ`),
  declinedBy: (helper, clock) => (clock ? `${helper} เลือกไม่ส่งเมื่อ ${clock}` : `${helper} เลือกไม่ส่ง`),
  helperDeclinedTitle: (helper, customer) => `${helper} เลือกไม่ส่ง ยังไม่มีอะไรถูกส่งถึง ${customer}`,
  helperFailedTitle: (helper, customer) =>
    `${helper} อนุมัติแล้ว แต่ LINE ไม่รับข้อความนี้ ยังไม่มีอะไรถูกส่งถึง ${customer}`,
  alreadyAnsweredBy: (helper, approved, clock) =>
    `${helper} ${approved ? "อนุมัติ" : "เลือกไม่ส่ง"}ไปแล้ว${clock ? ` เมื่อ ${clock}` : ""} คำตอบของคุณจึงไม่ถูกใช้`,

  linkExpiredTitle: "ลิงก์นี้หมดอายุแล้ว",
  linkExpiredBody:
    "ลิงก์ใช้ได้ 24 ชั่วโมง และลิงก์นี้หมดเวลาแล้ว ถ้าคุณตอบไปก่อนหน้านั้น คำตอบของคุณยังมีผล ถ้าอยากตอบตอนนี้ ขอลิงก์ใหม่จากทีม Manut AI",
  linkInvalidTitle: "ลิงก์นี้ใช้ไม่ได้",
  linkInvalidBody: "ลิงก์อาจถูกตัดสั้นหรือถูกแก้ไข ลองเปิดจากข้อความใน LINE อีกครั้ง",
  loadErrorTitle: "โหลดคำขอนี้ไม่ได้",
  loadErrorBody: "เช็กการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง",
  tryAgain: "ลองอีกครั้ง",
  checkRecipient: "ตรวจผู้รับก่อนส่ง",
  twoStepConfirm: "ยืนยันแบบสองขั้น",
  holdToConfirm: "กดค้างเพื่อส่ง",
  holdingLabel: "กดค้างไว้ต่อ…",
  releaseLabel: "ปล่อยเพื่อส่ง",
  confirmSend: "ยืนยันและส่ง",
  cancelConfirm: "ยกเลิก",
  confirmCancelled: "ยกเลิกการยืนยันแล้ว ยังไม่มีอะไรถูกส่งออกไป",
  confirmDisarmed: "ข้อความเปลี่ยนไปแล้ว กรุณาตรวจและยืนยันใหม่อีกครั้ง",
  armedAnnouncement: "พร้อมยืนยันขั้นที่ 2 กดยืนยันและส่ง หรือกด Escape เพื่อยกเลิก",
};
