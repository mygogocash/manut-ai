import type { risk as en } from "../en/risk";

export const risk: Record<keyof typeof en, string> = {
  "risk.delete": "ลบไฟล์และโฟลเดอร์",
  "risk.admin": "รันด้วยสิทธิ์ผู้ดูแลระบบ",
  "risk.force": "เขียนทับประวัติบน remote branch",
  "risk.discard": "ทิ้งการแก้ไขบนเครื่องทั้งหมด",
  "risk.erase": "ล้างข้อมูลทั้งดิสก์",
  "risk.rawDisk": "เขียนข้อมูลลงดิสก์โดยตรง",
  "risk.perms": "เปลี่ยนสิทธิ์การเข้าถึงเป็นวงกว้าง",
  "risk.db": "ลบข้อมูลในฐานข้อมูล",
  "risk.pipe": "รันสคริปต์จากอินเทอร์เน็ต",
  "risk.infra": "ลบโครงสร้างพื้นฐานที่ใช้งานจริง",
  "risk.forkBomb": "Fork bomb",
};
