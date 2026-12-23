import type { sounds as en } from "../en/sounds";

export const sounds: Record<keyof typeof en, string> = {
  // sounds (Settings › General)
  "sounds.title": "เสียง",
  "sounds.hint": "เสียงเบาๆ เมื่อคุณส่งข้อความ สมาชิกทีมตอบหรือถาม หรือรอบงานล้มเหลว",
  "sounds.play": "เล่น",
  "sounds.on": "เปิด",
  "sounds.off": "ปิด",
  // finish chime, tone, settle and effort sounds (item 131)
  "sounds.group": "เสียงและเสียงเตือน",
  "sounds.finish": "เสียงเมื่อทำเสร็จ",
  "sounds.finishHint": "เสียงเตือนเบาๆ เมื่อแชตที่ไม่ได้เปิดดูอยู่ทำรอบเสร็จ ช่วงเวลาเงียบจะปิดเสียงไว้",
  "sounds.tone": "เสียงตอนเสร็จ",
  "sounds.toneHint": "เสียงที่เล่นเมื่อรอบงานเสร็จ: เสียงเตือนในตัวหรือโทนเสียงที่เลือก",
  "sounds.preview": "ลองฟัง",
  "sounds.tone.default": "ค่าเริ่มต้น",
  "sounds.settle": "เสียงตอนเก็บแชต",
  "sounds.settleHint": "เสียงคลิกเบาๆ เมื่อคุณเก็บแชตไว้ด้วยปุ่มพอเท่านี้ก่อน",
  "sounds.effort": "เสียงแถบระดับความละเอียด",
  "sounds.effortHint": "เสียงติ๊กในแต่ละระดับตอนลาก ค่อยๆ สูงขึ้นตามระดับ และมีเสียงจบสั้นๆ ที่ระดับสูงสุด",
  "sounds.tone.heaven": "Heaven",
  "sounds.tone.highwire": "Highwire",
  "sounds.tone.iridium": "Iridium",
  "sounds.tone.krypton": "Krypton",
  "sounds.tone.kzurbSonar": "Kzurb Sonar",
};
