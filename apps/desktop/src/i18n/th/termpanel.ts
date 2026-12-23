import type { termpanel as en } from "../en/termpanel";

export const termpanel: Record<keyof typeof en, string> = {
  // termpanel (the bottom terminal panel, Ctrl+`)
  "termpanel.label": "เทอร์มินัล",
  "termpanel.tabs": "แท็บเทอร์มินัล",
  "termpanel.newTab": "เทอร์มินัลใหม่",
  "termpanel.closeTab": "ปิด {name}",
  "termpanel.hide": "ซ่อนเทอร์มินัล",
  "termpanel.resize": "ความสูงเทอร์มินัล",
  "termpanel.home": "โฟลเดอร์โฮม",
  "termpanel.ended": "เชลล์จบแล้ว",
  "termpanel.endedCode": "เชลล์จบแล้วด้วยรหัส {code}",
  "termpanel.couldNotStart": "เริ่มเชลล์ไม่ได้: {error}",
  "termpanel.divider": "ปรับขนาดช่อง (ดับเบิลคลิกเพื่อแบ่งเท่ากัน)",
  "termpanel.rang": "ส่งเสียงแจ้งเตือน",
  "termpanel.splitRight": "แบ่งไปทางขวา ({keys})",
  "termpanel.splitRightAction": "แบ่งไปทางขวา",
  "termpanel.splitDownAction": "แบ่งลงด้านล่าง",
  "termpanel.shellReturn": "กด {key} เพื่อเริ่มเชลล์ใหม่",
};
