import type { alwoffer as en } from "../en/alwoffer";

export const alwoffer: Record<keyof typeof en, string> = {
  "alwoffer.label": "ข้อเสนอ: ตอบตอนกลางคืนสำหรับ {name}",
  "alwoffer.ask": "{count} คำตอบล่าสุดจาก “{name}” คุณอนุมัติส่งตามที่ร่างไว้ทั้งหมดเลย ให้ตอบคำถามเรื่องสถานะงานของลูกค้าช่วง {from} ถึง {to} โดยไม่ต้องถามทุกครั้งไหม?",
  "alwoffer.covers": "เฉพาะคำตอบที่บอกสถานะงานในช่วงเวลานั้นเท่านั้น เรื่องเงิน คืนเงิน โพสต์ และลบจะยังถามก่อนทุกครั้ง",
  "alwoffer.allow": "ให้ทำได้เลยสำหรับงานนี้",
  "alwoffer.notNow": "ไว้ก่อน",
  "alwoffer.checkFailed": "ตรวจข้อเสนอนี้ไม่ได้ ยังไม่ได้เปิดสิทธิ์อะไร ลองอีกครั้ง",
  "alwoffer.declineFailed": "ยืนยัน ไว้ก่อน ไม่ได้ ลองอีกครั้ง",
  "alwoffer.gone": "ข้อเสนอนี้ปิดไปแล้ว ยังไม่ได้เปิดสิทธิ์อะไร",
};
