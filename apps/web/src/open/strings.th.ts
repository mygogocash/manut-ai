import type { OpenStrings } from "./strings";

/// The hand-off page in Thai. A draft for the owner's native read (item 334): never ค่ะ or ครับ, the brand and Mac stay in
/// Latin, and one message serves both a chat that does not exist and one the visitor may not see, as the flow asks.
export const th: OpenStrings = {
  practiceMode: "โหมดทดลอง หน้านี้ใช้ข้อมูลตัวอย่างและไม่เปิดอะไรจริง",
  tabOpening: (what) => `กำลังเปิด ${what}`,
  tabMissing: "เปิดไม่ได้",
  tabMac: "เปิดบน Mac ของคุณ",
  openingTitle: "กำลังเปิด Manut AI…",
  ifNothing: "ถ้าไม่มีอะไรเกิดขึ้น:",
  useBrowser: "ใช้เบราว์เซอร์แทน",
  missingTitle: "เปิดไม่ได้",
  missingBody: "ไม่มีแชทนี้ หรือคุณไม่มีสิทธิ์ดู",
  goToChats: "ไปที่แชทของฉัน",
  macTitle: "เปิดบน Mac ของคุณ",
  macBody: "เทอร์มินัลและไฟล์ในเครื่องอยู่บน Mac ของคุณ เบราว์เซอร์จึงแสดงไม่ได้",
};
