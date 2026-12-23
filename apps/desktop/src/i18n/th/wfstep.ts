import type { wfstep as en } from "../en/wfstep";

export const wfstep: Record<keyof typeof en, string> = {
  // item 273: steps that ask, wait or choose, and a workflow's own level
  "wfstep.ask": "ถามคุณ: {text}",
  "wfstep.wait.one": "รอ 1 นาที",
  "wfstep.wait.many": "รอ {n} นาที",
  "wfstep.if": "ถ้าคำตอบล่าสุดของเอเจนต์มีคำว่า \"{has}\" ให้ไปที่ {yes} ไม่อย่างนั้นให้ไปที่ {no}",
  "wfstep.to.step": "ขั้นตอนที่ {n}",
  "wfstep.to.end": "จบงาน",
  "wfstep.level": "ระดับที่ Kit ทำเองได้",
  "wfstep.level.note": "ไม่เกินระดับที่ตั้งไว้ของโปรเจกต์นี้ และไม่ใช้กฎที่บันทึกไว้",
  "wfstep.live.ask": "ขั้นตอนที่ {step} จาก {steps} ถามคุณว่า: {text}",
  "wfstep.live.wait": "รอจนถึง {at} ที่ขั้นตอนที่ {step} จาก {steps}",
  "wfstep.go": "ไปต่อ",
  "wfstep.end": "จบการรัน",
  "wfstep.lane.ask": "ขั้นตอนงานรอคุณอยู่ที่ขั้นตอนที่ {step}: {text} กดไปต่อหรือจบการรันบนการ์ดใน ตั้งค่า › ขั้นตอนงาน",
  "wfstep.careful.level": "ไฟล์ขั้นตอนงานอาจระบุระดับที่สูงขึ้นสำหรับเลนได้สูงสุดถึงแก้ไขไฟล์และคำสั่งที่ปลอดภัย โดยเลนจะใช้ค่าระดับที่ต่ำกว่าระหว่างค่านั้นกับระดับของโปรเจกต์ และไม่ใช้กฎที่บันทึกไว้",
  "wfstep.lane.level": "เลนนี้รันขั้นตอนงาน \"{name}\" ไฟล์ของงานระบุระดับที่ Kit ทำเองได้ตรงนี้ โดยไม่เกินระดับของโปรเจกต์และไม่ใช้กฎที่บันทึกไว้",
};
