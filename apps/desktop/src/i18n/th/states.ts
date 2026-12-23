import type { states as en } from "../en/states";

export const states: Record<keyof typeof en, string> = {
  // the redesign's state patterns, in the flow's words (docs/design/redesign/flows/states.html, item 321)
  "states.empty.title": "ยังไม่มีผลงาน",
  "states.empty.line": "ลองขอให้ทำโพสต์ หน้าเว็บ หรือรายการราคา แล้วงานจะมาอยู่ที่นี่",
  "states.empty.try": "ลอง “{example}”",
  "states.loading.team": "กำลังโหลดทีม",
  "states.error.team": "โหลดทีมไม่ได้ สมาชิกทีมยังทำงานอยู่เหมือนเดิม",
  "states.tryAgain": "ลองอีกครั้ง",
  "states.offline": "ออฟไลน์อยู่ ข้อความจะส่งเมื่อกลับมา",
  "states.offline.say": "ออฟไลน์อยู่",
  // server trouble told apart from offline (account.md, item 237v); status link waits on an owner address
  "states.trouble": "Manut AI กำลังมีปัญหา งานของทีมคุณยังปลอดภัยดี",
  "states.trouble.say": "Manut AI กำลังมีปัญหา",
  "states.online.say": "กลับมาออนไลน์แล้ว",
  "states.waitingToSend": "รอส่ง",
  "states.onlyCanApprove": "เฉพาะ {name} ที่อนุมัติได้",
  "states.partial": "ส่งแจ้งเตือนแล้ว {done} จาก {total}",
  "states.sent": "ส่งแล้ว",
  "states.noLine": "ไม่มีบัญชี LINE",
  "states.sentAt": "ส่งแล้ว · {time}",
  "states.saved": "บันทึกแล้ว",
  "states.removed": "เอาออกแล้ว",
  "states.waitingForYou": "รอคุณอยู่",
  "states.paused": "หยุดทุกคนไว้แล้ว จะไม่มีอะไรถูกส่งจนกว่าคุณจะกดทำต่อ",
  "states.paused.say": "หยุดทุกคนไว้แล้ว",
  "states.resume": "ทำต่อ",
};
