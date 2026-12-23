import type { editor as en } from "../en/editor";

export const editor: Record<keyof typeof en, string> = {
  "editor.open": "เปิดใน {name}",
  "editor.openAny": "เปิดในตัวแก้ไขโค้ดของคุณ",
  "editor.openProject": "เปิดโปรเจกต์ใน {name}",
  "editor.openSession": "เปิดโฟลเดอร์ของเซสชันนี้ใน {name}",
  "editor.project.title": "ตัวแก้ไขโค้ดสำหรับแต่ละโปรเจกต์",
  "editor.project.hint": "แต่ละโปรเจกต์เปิดด้วยตัวแก้ไขโค้ดแยกต่างหากได้ ถ้าเลือก ตามทุกโปรเจกต์ จะใช้ตัวเลือกด้านบน เก็บไว้บน Mac เครื่องนี้เท่านั้น",
  "editor.project.pick": "โปรเจกต์",
  "editor.project.none": "ยังไม่มีโปรเจกต์ โปรเจกต์จะมาจากแชตโค้ดของคุณ",
  "editor.project.asAll": "ตามทุกโปรเจกต์ ({value})",
  "editor.project.full": "Mac เครื่องนี้บันทึกตัวเลือกนั้นไม่ได้ เก็บตัวแก้ไขเฉพาะโปรเจกต์ได้สูงสุด 100 โปรเจกต์ และพื้นที่เก็บข้อมูลอาจเต็มหรือถูกบล็อก",
  "editor.title": "ตัวแก้ไขโค้ด",
  "editor.hint": "ตัวแก้ไขที่ปุ่ม เปิดใน จะเรียกใช้ แบบอัตโนมัติจะเลือกตัวแรกที่เจอบนเครื่องนี้ตามลำดับ: Visual Studio Code, Cursor, Windsurf, Zed, Xcode (เฉพาะ Mac)",
  "editor.auto": "อัตโนมัติ",
  "editor.none": "ไม่พบตัวแก้ไขโค้ดบนเครื่องนี้ จึงไม่ได้แสดงปุ่ม เปิดในตัวแก้ไขโค้ด ระบบค้นหา Visual Studio Code, Cursor, Windsurf, Zed และ Xcode (เฉพาะ Mac)",
  "editor.gone": "ไม่พบ {name} บนเครื่องนี้ จึงใช้ตัวแก้ไขตัวแรกที่พบแทน",
  "editor.fail.gone": "ไม่มีโฟลเดอร์นี้อยู่แล้ว จึงไม่ได้เปิด",
  "editor.fail.folder": "นั่นไม่ใช่โฟลเดอร์ จึงไม่ได้เปิด",
  "editor.fail.missing": "ไม่พบตัวแก้ไขโค้ดบนเครื่องนี้ จึงไม่ได้เปิดอะไร",
  "editor.fail.other": "เปิดตัวแก้ไขโค้ดไม่ได้ ยังไม่มีอะไรเปลี่ยนไป",
};
