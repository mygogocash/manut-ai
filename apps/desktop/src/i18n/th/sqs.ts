import type { sqs as en } from "../en/sqs";

export const sqs: Record<keyof typeof en, string> = {
  // steer queue sessions
  "sqs.handed": "ส่งถึง {agent} แล้ว · จะทำต่อเป็นคิวถัดไป",
  "sqs.noSteer": "{agent} รับข้อความแทรกระหว่างกำลังตอบไม่ได้",
};
