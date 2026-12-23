import type { omhp as en } from "../en/omhp";

export const omhp: Record<keyof typeof en, string> = {
  "omhp.ready": "oh-my-hermes พร้อมแล้ว ตั้งค่าโมเดลเลยไหม",
  "omhp.fill": "ใส่ลงในช่องข้อความ",
  "omhp.ask": "ตั้งค่าโมเดลจากผู้ให้บริการที่เครื่องนี้มีอยู่แล้ว แสดงสิ่งที่จะเปลี่ยนให้ดูก่อนลงมือทำ",
  "omhp.noSkills": "{bot} ยังไม่แสดงทักษะของ oh-my-hermes",
  "omhp.tools": "{bot} ยังไม่มีเครื่องมือของ oh-my-hermes (แผนย่อยและอื่นๆ) แต่การตั้งค่าโมเดลยังใช้ได้ตามปกติ",
};
