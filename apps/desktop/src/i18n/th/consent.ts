import type { consent as en } from "../en/consent";

export const consent: Record<keyof typeof en, string> = {
  "consent.nav": "สิทธิ์การอนุญาต",
  "consent.loading": "กำลังอ่านสิทธิ์การอนุญาต…",
  "consent.retry": "ลองอีกครั้ง",
  "consent.on": "อนุญาตเมื่อ {day}",
  "consent.off": "ถอนสิทธิ์เมื่อ {day}",
  "consent.never": "ยังไม่ได้อนุญาต",
  "consent.err.ownerOnly": "เฉพาะเจ้าของพื้นที่ทำงานที่ดูหรือเปลี่ยนสิทธิ์นี้ได้",
  "consent.err.noShop": "คุณยังไม่ได้อยู่ในพื้นที่ทำงาน จึงยังไม่มีสิทธิ์ให้ตั้งค่า",
  "consent.err.unavailable": "อ่านสิทธิ์การอนุญาตไม่ได้ ลองอีกครั้งในอีกสักครู่",
  "consent.err.unknown": "ไม่ได้รับคำตอบจาก API และอ่านสิทธิ์อีกครั้งไม่ได้ สิทธิ์อาจเปลี่ยนไปแล้ว ลองอีกครั้งในอีกสักครู่",
  "consent.err.unreadable": "คำตอบอยู่ในรูปแบบที่แอปเวอร์ชันนี้อ่านไม่ได้ จึงไม่ได้แสดงสิทธิ์",
  "consent.title": "Allow Manut AI to send messages for {shop} on LINE",
  "consent.intro": "{member} writes replies to {shop}'s customers. Before the first one goes out, Manut AI needs your permission to send messages from your LINE account.",
  "consent.pointApproved": "Only replies you approve are sent, from {shop}'s LINE account.",
  "consent.pointOnce": "You give this permission once.",
  "consent.allowing": "Allowing",
  "consent.notNow": "Not now",
  "consent.takeBack": "Take it back",
  "consent.yourShop": "พื้นที่ทำงานของคุณ",
  "consent.takeBackEffect": "If you take it back, Manut AI stops working for {shop} in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.",
};
