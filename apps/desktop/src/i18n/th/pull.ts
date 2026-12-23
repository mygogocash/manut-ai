import type { pull as en } from "../en/pull";

export const pull: Record<keyof typeof en, string> = {
  "pull.why.pulled": "อัปเดต {branch} ให้ตรงกับ {remote} แล้ว: เพิ่ม {n} commit ใหม่ ({from} ถึง {to})",
  "pull.why.pulledOne": "อัปเดต {branch} ให้ตรงกับ {remote} แล้ว: เพิ่ม 1 commit ใหม่ ({from} ถึง {to})",
  "pull.why.current": "{branch} เป็นเวอร์ชันล่าสุดตรงกับ {remote} แล้ว",
  "pull.why.git_missing": "ไม่ได้ pull: ไม่พบ git บนเครื่องนี้",
  "pull.why.config": "ไม่ได้ pull: การตั้งค่า git ของโปรเจกต์นี้ระบุโปรแกรมให้ git รัน หรือที่อยู่อื่นให้ดึงข้อมูล ({setting}) แอปจะไม่รันเอง ให้ pull ในเทอร์มินัลถ้าคุณเชื่อถือ",
  "pull.why.busy": "ไม่ได้ pull {branch}: git กำลังทำงานค้างอยู่ในโฟลเดอร์นี้",
  "pull.why.detached": "ไม่ได้ pull: โฟลเดอร์นี้ไม่ได้อยู่บน branch ใด",
  "pull.why.no_upstream": "ไม่ได้ pull {branch}: ไม่ได้ติดตาม branch ใดบน remote",
  "pull.why.not_default": "ไม่ได้ pull: โฟลเดอร์นี้อยู่บน {branch} ไม่ใช่ branch หลักของ remote",
  "pull.why.unread": "ไม่ได้ pull {branch}: git ตรวจสอบสถานะในโฟลเดอร์ไม่ได้",
  "pull.why.changes": "ไม่ได้ pull {branch}: โฟลเดอร์มีไฟล์ที่แก้ไขหรือไฟล์ใหม่",
  "pull.why.submodules": "ไม่ได้ pull {branch}: โปรเจกต์นี้มี submodule และแอปไม่ได้เข้าไปดูข้างในเอง ให้ pull ในเทอร์มินัล",
  "pull.why.ahead": "ไม่ได้ pull {branch}: มี commit ที่ยังไม่ได้อยู่บน remote",
  "pull.why.fetch_failed": "ไม่ได้ pull {branch}: ติดต่อ {remote} ไม่ได้ภายใน 10 วินาทีโดยไม่ใช้รหัสผ่าน",
  "pull.why.diverged": "ไม่ได้ pull {branch}: ทั้งในเครื่องและ {remote} ต่างมีอัปเดตใหม่ จึงเลื่อนไปข้างหน้าตรงๆ ไม่ได้",
  "pull.why.failed": "ไม่ได้ pull {branch}: git ปฏิเสธการเลื่อนไปข้างหน้า",
};
