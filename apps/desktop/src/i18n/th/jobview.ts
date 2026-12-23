import type { jobview as en } from "../en/jobview";

export const jobview: Record<keyof typeof en, string> = {
  "jobview.back": "กลับไปที่เลน",
  "jobview.tabs": "เอเจนต์ในงานนี้",
  "jobview.openLane": "เปิดเลน",
  "jobview.stop": "หยุด",
  "jobview.stopAll": "หยุดทั้งหมด",
  "jobview.stopAllAsk": "หยุดเอเจนต์ทั้ง {n} ตัวที่กำลังทำงานอยู่เลยไหม",
  "jobview.keep": "ทำต่อ",
  "jobview.again": "ถามใหม่อีกรอบ",
  "jobview.againTip": "เปิดถามหลายเอเจนต์ด้วยเอเจนต์และข้อความเดิม ไม่มีอะไรถูกส่งจนกว่าคุณจะกดส่ง",
  "jobview.nothingRuns": "ไม่มีอะไรกำลังทำงานอยู่ในเลนนี้",
  "jobview.chatLabel": "เลนของ {agent}",
  "jobview.openTip": "ดูเอเจนต์ของงานนี้เทียบกันข้างๆ",
  "jobview.none": "งานนี้ไม่เหลือเลนแล้ว",
};
