// Self-contained five-locale copy for U4 approval fact labels and owner-only tags so this slice never touches
// shared i18n files. Every key exists in en, th, ja, ko, and zh with identical placeholders and clean wording.
import { lang, type Lang } from "../../i18n";

export type U4Key = "u4.fact.amount" | "u4.tag.ownerOnly";

export const U4_COPY: Record<Lang, Record<U4Key, string>> = {
  en: {
    "u4.fact.amount": "Amount",
    "u4.tag.ownerOnly": "Owner only",
  },
  th: {
    "u4.fact.amount": "ยอดรวม",
    "u4.tag.ownerOnly": "เจ้าของเท่านั้น",
  },
  ja: {
    "u4.fact.amount": "金額",
    "u4.tag.ownerOnly": "オーナー専用",
  },
  ko: {
    "u4.fact.amount": "금액",
    "u4.tag.ownerOnly": "소유자 전용",
  },
  zh: {
    "u4.fact.amount": "金额",
    "u4.tag.ownerOnly": "仅限所有者",
  },
};

export function u4Text(key: U4Key, vars?: Record<string, string | number>, localeOverride?: Lang): string {
  const table = U4_COPY[localeOverride ?? lang()] ?? U4_COPY.en;
  const raw = table[key] ?? U4_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
