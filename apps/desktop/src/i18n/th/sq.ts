import type { sq as en } from "../en/sq";

export const sq: Record<keyof typeof en, string> = {
  // steer queue
  "sq.sendNow": "ส่งเลย",
  "sq.sendNowTip": "หยุดคำตอบที่กำลังทำอยู่แล้วส่งข้อความนี้ต่อทันที",
  "sq.steer": "Steer",
  "sq.steerTip": "ส่งแทรกให้คำตอบที่กำลังทำอยู่โดยไม่หยุด",
  "sq.edit": "แก้ไข",
  "sq.editTip": "นำกลับไปไว้ในช่องข้อความ",
  "sq.delete": "ลบ",
  "sq.deleteTip": "ไม่ต้องส่งข้อความนี้",
  "sq.unknown": "อาจอยู่ในคำตอบแล้ว",
  "sq.unused": "ไม่ได้ใช้ · คำตอบก่อนหน้าหยุดไปก่อน",
  "sq.send": "ส่ง",
  "sq.sendTip": "ส่งเป็นข้อความใหม่",
  // the blue chip on a message that waits for the member to finish (item 324, the flow's "Queued: sends when Mali finishes")
  "sq.queued": "รอส่ง: จะส่งเมื่อ {name} ทำเสร็จ",
  // plain-language follow-up clarity labels beside held messages and under the composer (UX E08, #1122)
  "sq.labelSteer": "รอในคิว · ↵ ส่งแทรกเลยโดยไม่หยุด",
  "sq.labelNow": "รอในคิว · ↵ หยุดคำตอบตอนนี้แล้วส่งต่อทันที",
  "sq.labelHanded": "ส่งถึงเอเจนต์แล้ว · จะทำต่อเป็นคิวถัดไป",
  "sq.unknownDetail": "ไม่แน่ใจว่าส่งถึงไหม ดูคำตอบด้านบนก่อนกด ↵ ส่ง หรือลบทิ้ง",
  "sq.unusedDetail": "ยังไม่ได้ส่งเพราะคำตอบก่อนหน้าหยุดไปก่อน กด ↵ ส่ง เพื่อส่งตอนนี้ หรือลบทิ้ง",
  "sq.turnEnded": "คำตอบก่อนหน้าเสร็จไปก่อนแล้ว ข้อความของคุณกลับมาอยู่ในช่องให้ตรวจดูก่อนส่ง",
  "sq.target.steer": "ถึง {target}: กด Enter เพื่อส่งแทรกคำตอบที่กำลังทำโดยไม่หยุด ({mod}Enter เพื่อรอในคิว)",
  "sq.target.queue": "ถึง {target}: กด Enter เพื่อรอจนคำตอบนี้เสร็จ ({mod}Enter เพื่อส่งแทรกเลยโดยไม่หยุด)",
  "sq.target.noSteer": "ถึง {target}: รอจนคำตอบนี้เสร็จโดยไม่หยุด (Enter หรือ {mod}Enter)",
  "sq.target.compare": "{target} ({option})",
};
