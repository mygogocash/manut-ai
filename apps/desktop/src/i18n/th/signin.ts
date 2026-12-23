import type { signin as en } from "../en/signin";

export const signin: Record<keyof typeof en, string> = {
  // Practice and Connected in the person's words, one line each: what each means for their work. They are said wherever the
  // person chooses between them (item 231): the first run's Welcome, Settings › General and Settings › Developer's Runtime.
  // The palette's Runtime row only flips the choice, in the titles alone, and is left as it was. Item 300 wrote them for
  // anyone who works with AI, not only a shop.
  "signin.practice": "พื้นที่ทำงานตัวอย่างไว้ลองใช้แอปบนเครื่องนี้ ไม่มีอะไรออกไปถึงคนจริง",
  "signin.connected": "บัญชีจริงของคุณหรือของธุรกิจ สิ่งที่ทีมทำจะแสดงที่นี่ และไม่มีอะไรถูกส่ง โพสต์ หรือจ่ายเงินจนกว่าคุณจะอนุมัติ",
  // Settings › General's Sign in group (src/settings/SignInPanel.tsx)
  "signin.group": "เข้าสู่ระบบ",
  "signin.on": "เปิดใช้อยู่",
  "signin.noApi": "ยังไม่ได้ตั้งค่าการเข้าสู่ระบบบนเครื่องนี้ หากจะใช้บัญชีจริง เปิด ตั้งค่า ไปที่หน้านักพัฒนา แล้วเลือกเชื่อมต่อแล้ว",
  // Sign-in polite announcement and Sign out ask (item 370, flows/account.md)
  "signin.announced": "เข้าสู่ระบบแล้ว",
  "signin.signOut.title": "ออกจากระบบบนเครื่องนี้ไหม",
  "signin.signOut.body": "ทีมของคุณยังทำงานต่อตามปกติ ออกจากระบบเฉพาะเครื่องนี้เท่านั้น",
  "signin.signOut.builds": "บิลด์ของ Kit บน Mac เครื่องนี้จะหยุดไว้ก่อน",
  "signin.signOut.stay": "อยู่ต่อ",
  "signin.signOut.signingOut": "กำลังออกจากระบบ…",
};
