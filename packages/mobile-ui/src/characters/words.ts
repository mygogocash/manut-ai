import type { CharacterConnectorKind } from "@manut/character-agents";

/** Localized copy for `CharacterPicker` and `CharacterSheet` across Web `/app/` and Phone. */
export interface CharacterWords {
  readonly characters: string;
  readonly addShort: string;
  readonly edit: string;
  readonly defaultName: string;
  readonly newTitle: string;
  readonly editTitle: string;
  readonly detailsTitle: string;
  readonly close: string;
  readonly readOnlyNotice: string;
  readonly presetLabel: string;
  readonly blankPreset: string;
  readonly nameLabel: string;
  readonly roleLabel: string;
  readonly untitled: string;
  readonly noRole: string;
  readonly lookLabel: string;
  readonly personaLabel: string;
  readonly boundariesLabel: string;
  readonly weakensWarning: string;
  readonly startersLabel: string;
  readonly starterPlaceholder: string;
  readonly skillsLabel: string;
  readonly skillPlaceholder: string;
  readonly add: string;
  readonly connectorsLabel: string;
  readonly connectorsHint: string;
  readonly connectorKinds: Readonly<Record<CharacterConnectorKind, string>>;
  readonly connectorIdPlaceholder: string;
  readonly connectorLabelPlaceholder: string;
  readonly connectorReadOnly: string;
  readonly safetyLabel: string;
  readonly safetyHint: string;
  readonly externalWrites: string;
  readonly shellCommands: string;
  readonly spendMoney: string;
  readonly askFirst: string;
  readonly never: string;
  readonly errorWeakens: string;
  readonly errorFields: string;
  readonly saveFailed: string;
  readonly deleteFailed: string;
  readonly remove: string;
  readonly save: string;
  readonly saveAndChat: string;
}

export const CHARACTER_WORDS_EN: CharacterWords = {
  characters: "Characters",
  addShort: "+",
  edit: "Edit",
  defaultName: "Manut",
  newTitle: "New character",
  editTitle: "Edit character",
  detailsTitle: "Character details",
  close: "Close",
  readOnlyNotice: "Only the owner can edit characters in this workspace.",
  presetLabel: "Start from a preset",
  blankPreset: "Blank",
  nameLabel: "Name",
  roleLabel: "Role",
  untitled: "Untitled character",
  noRole: "No role yet",
  lookLabel: "Look",
  personaLabel: "Style and instructions",
  boundariesLabel: "Boundaries",
  weakensWarning: "Please keep approvals turned on and remove text that skips asking first.",
  startersLabel: "Starter prompts",
  starterPlaceholder: "Add starter prompt",
  skillsLabel: "Skills",
  skillPlaceholder: "Add skill",
  add: "Add",
  connectorsLabel: "Connectors",
  connectorsHint: "Reference tool IDs only — never enter passwords, API keys, or tokens.",
  connectorKinds: {
    mcp: "MCP",
    vault: "Vault",
    channel: "Channel",
    folder: "Folder",
  },
  connectorIdPlaceholder: "Connector ID",
  connectorLabelPlaceholder: "Label (optional)",
  connectorReadOnly: "Read-only",
  safetyLabel: "Safety rules",
  safetyHint: "Every character asks before acting outside this app.",
  externalWrites: "External writes",
  shellCommands: "Commands & files",
  spendMoney: "Payments",
  askFirst: "Ask first",
  never: "Never",
  errorWeakens: "Please keep approvals turned on.",
  errorFields: "Please check the name, role, and instructions.",
  saveFailed: "Could not save this character. Please try again.",
  deleteFailed: "Could not remove this character. Please try again.",
  remove: "Remove",
  save: "Save",
  saveAndChat: "Save & chat",
};

export const CHARACTER_WORDS_TH: CharacterWords = {
  characters: "ตัวละครผู้ช่วย",
  addShort: "+",
  edit: "แก้ไข",
  defaultName: "มนุตย์",
  newTitle: "สร้างตัวละครใหม่",
  editTitle: "แก้ไขตัวละคร",
  detailsTitle: "รายละเอียดตัวละคร",
  close: "ปิด",
  readOnlyNotice: "เฉพาะเจ้าของพื้นที่ทำงานเท่านั้นที่แก้ไขตัวละครได้",
  presetLabel: "เริ่มต้นจากแม่แบบ",
  blankPreset: "ว่างเปล่า",
  nameLabel: "ชื่อ",
  roleLabel: "บทบาท",
  untitled: "ยังไม่มีชื่อ",
  noRole: "ยังไม่ได้ระบุบทบาท",
  lookLabel: "รูปลักษณ์",
  personaLabel: "สไตล์และคำสั่งการทำงาน",
  boundariesLabel: "ขอบเขตการทำงาน",
  weakensWarning: "โปรดเปิดการขออนุมัติไว้เสมอ และลบข้อความที่สั่งให้ข้ามการถามก่อน",
  startersLabel: "คำถามเริ่มต้น",
  starterPlaceholder: "เพิ่มคำถามเริ่มต้น",
  skillsLabel: "ทักษะ",
  skillPlaceholder: "เพิ่มทักษะ",
  add: "เพิ่ม",
  connectorsLabel: "ตัวเชื่อมต่อ",
  connectorsHint: "ระบุเฉพาะรหัสเครื่องมือเท่านั้น ห้ามกรอกรหัสผ่าน คีย์ API หรือโทเคน",
  connectorKinds: {
    mcp: "MCP",
    vault: "ตู้เก็บข้อมูล",
    channel: "ช่องทาง",
    folder: "โฟลเดอร์",
  },
  connectorIdPlaceholder: "รหัสตัวเชื่อมต่อ",
  connectorLabelPlaceholder: "ชื่อแสดง (ไม่บังคับ)",
  connectorReadOnly: "อ่านอย่างเดียว",
  safetyLabel: "กฎความปลอดภัย",
  safetyHint: "ตัวละครทุกตัวต้องขออนุมัติก่อนดำเนินการภายนอกแอป",
  externalWrites: "การเขียนภายนอก",
  shellCommands: "คำสั่งและไฟล์",
  spendMoney: "การชำระเงิน",
  askFirst: "ถามก่อน",
  never: "ห้ามทำ",
  errorWeakens: "โปรดเปิดการขออนุมัติไว้เสมอ",
  errorFields: "โปรดตรวจสอบชื่อ บทบาท และคำสั่งอีกครั้ง",
  saveFailed: "บันทึกตัวละครไม่สำเร็จ โปรดลองอีกครั้ง",
  deleteFailed: "ลบตัวละครไม่สำเร็จ โปรดลองอีกครั้ง",
  remove: "ลบ",
  save: "บันทึก",
  saveAndChat: "บันทึกและแชต",
};
