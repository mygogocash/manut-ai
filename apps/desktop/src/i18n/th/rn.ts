import type { rn as en } from "../en/rn";

export const rn: Record<keyof typeof en, string> = {
  "rn.close": "ปิดโหนด",
  "rn.attempt": "ครั้งที่ {n} จาก {total}",
  "rn.notStarted": "ยังไม่เริ่ม",
  "rn.route": "เส้นทาง: {why}",
  "rn.why": "เหตุผล: ",
  "rn.open": "เปิด",
  "rn.noHandoff": "ไม่มีข้อความส่งต่อ",
  "rn.ask": "ถามในแชต",
  "rn.askHint": "ใส่คำขอลองใหม่ลงในช่องข้อความ ยังไม่ได้ส่งออกไป",
  "rn.chainHead": "chain head",
  "rn.fallback": "fallback",
  "rn.exhausted": "ลองครบทั้งสายแล้ว",
  "rn.task": "งาน {n}",
  "rn.from": " จาก {from}",
  "rn.retryMsg": "ลอง {node} ใหม่อีกครั้งในการรัน {run}",
};
