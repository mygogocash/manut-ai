// Self-contained five-locale copy for disambiguating customers with the same LINE display name (item 383l).
// Every key exists in en, th, ja, ko, and zh with identical placeholder names, everyday words,
// no em-dashes, no Thai polite particles, and Thai "แชต".
// Note (item 387b): Thai and English texts below have not been read by a native speaker yet.
import { lang, type Lang } from "../i18n";

export type CustomerChoiceKey =
  | "cc.region"
  | "cc.title"
  | "cc.lead"
  | "cc.unnamed"
  | "cc.boundary"
  | "cc.cancel"
  | "cc.picking"
  | "cc.expired"
  | "cc.never"
  | "cc.pickError";

export const CUSTOMER_CHOICE_COPY: Record<Lang, Record<CustomerChoiceKey, string>> = {
  en: {
    "cc.region": "Choose which customer to reply to",
    "cc.title": "More than one customer is named {name}",
    "cc.lead": "Pick the message you want Nam to answer.",
    "cc.unnamed": "Customer on LINE",
    "cc.boundary": "Choosing a customer only prepares a draft. Sending still asks for your yes.",
    "cc.cancel": "Cancel",
    "cc.picking": "Starting...",
    "cc.expired": "That customer message is no longer available.",
    "cc.never": "{who} is turned off for replying to customers. Change this in My team.",
    "cc.pickError": "Could not start the reply. Try again.",
  },
  th: {
    "cc.region": "เลือกลูกค้าที่ต้องการตอบ",
    "cc.title": "มีลูกค้าชื่อ {name} มากกว่าหนึ่งคน",
    "cc.lead": "เลือกข้อความที่ต้องการให้ Nam ร่างคำตอบ",
    "cc.unnamed": "ลูกค้าบน LINE",
    "cc.boundary": "การเลือกลูกค้าจะแค่ร่างคำตอบให้ก่อน การส่งจริงจะขอคำยืนยันจากคุณเสมอ",
    "cc.cancel": "ยกเลิก",
    "cc.picking": "กำลังเริ่ม...",
    "cc.expired": "ไม่พบข้อความลูกค้ารายนี้แล้ว",
    "cc.never": "ปิดสิทธิ์การตอบลูกค้าของ {who} ไว้ เปลี่ยนได้ที่ My team",
    "cc.pickError": "เริ่มร่างคำตอบไม่สำเร็จ ลองอีกครั้ง",
  },
  ja: {
    "cc.region": "返信するお客様を選ぶ",
    "cc.title": "{name} というお客様が複数います",
    "cc.lead": "Nam に返信を下書きしてほしいメッセージを選んでください。",
    "cc.unnamed": "LINE のお客様",
    "cc.boundary": "お客様を選ぶと下書きのみ作成します。送信前に必ず確認を求めます。",
    "cc.cancel": "キャンセル",
    "cc.picking": "開始中...",
    "cc.expired": "このお客様のメッセージはもう見つかりません。",
    "cc.never": "{who} のお客様への返信はオフになっています。My team で変更できます。",
    "cc.pickError": "返信の準備を始められませんでした。もう一度試してください。",
  },
  ko: {
    "cc.region": "답변할 고객 선택",
    "cc.title": "{name} 이름의 고객이 여러 명 있습니다",
    "cc.lead": "Nam이 답변 초안을 만들 메시지를 선택하세요.",
    "cc.unnamed": "LINE 고객",
    "cc.boundary": "고객을 선택해도 초안만 준비합니다. 실제로 보내기 전에 다시 확인을 요청합니다.",
    "cc.cancel": "취소",
    "cc.picking": "시작 중...",
    "cc.expired": "해당 고객 메시지를 더 이상 찾을 수 없습니다.",
    "cc.never": "{who}의 고객 답변 권한이 꺼져 있습니다. My team에서 변경할 수 있습니다.",
    "cc.pickError": "답변 준비를 시작하지 못했습니다. 다시 시도해 주세요.",
  },
  zh: {
    "cc.region": "选择要回复的客户",
    "cc.title": "有多位名为 {name} 的客户",
    "cc.lead": "请选择需要 Nam 起草回复的消息。",
    "cc.unnamed": "LINE 客户",
    "cc.boundary": "选择客户只会准备回复草稿，发送前仍会请你确认。",
    "cc.cancel": "取消",
    "cc.picking": "正在开始...",
    "cc.expired": "已找不到该客户的消息。",
    "cc.never": "{who} 回复客户的权限已关闭，可在 My team 中更改。",
    "cc.pickError": "无法开始起草回复，请重试。",
  },
};

export function customerChoiceText(
  key: CustomerChoiceKey,
  vars?: Record<string, string | number>,
  localeOverride?: Lang,
): string {
  const table = CUSTOMER_CHOICE_COPY[localeOverride ?? lang()] ?? CUSTOMER_CHOICE_COPY.en;
  const raw = table[key] ?? CUSTOMER_CHOICE_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
