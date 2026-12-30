// Self-contained five-locale copy for local evidence retention disclosure and side-by-side statement comparison
// so this module never touches shared i18n files. Every key exists in en, th, ja, ko, and zh with clean wording.
import { lang, type Lang } from "../i18n";

export type RetentionCopyKey =
  | "dispute.ev.localRetentionNote"
  | "dispute.stmt.originalLabel"
  | "dispute.stmt.rewrittenLabel";

export const RETENTION_COPY: Record<Lang, Record<RetentionCopyKey, string>> = {
  en: {
    "dispute.ev.localRetentionNote":
      "These files stay on this computer after you sign out. Anyone using this computer account can open them.",
    "dispute.stmt.originalLabel": "Original statement",
    "dispute.stmt.rewrittenLabel": "Rewritten wording (AI)",
  },
  th: {
    "dispute.ev.localRetentionNote":
      "ไฟล์เหล่านี้จะยังอยู่บนเครื่องนี้หลังออกจากระบบ ทุกคนที่ใช้บัญชีเครื่องนี้เปิดดูได้",
    "dispute.stmt.originalLabel": "ข้อความต้นฉบับ",
    "dispute.stmt.rewrittenLabel": "ถ้อยคำที่ปรับด้วย AI",
  },
  ja: {
    "dispute.ev.localRetentionNote":
      "これらのファイルはサインアウト後もこのパソコンに残ります。このパソコンのアカウントを使う人は誰でも開けます。",
    "dispute.stmt.originalLabel": "元の文章",
    "dispute.stmt.rewrittenLabel": "言い換えた文章（AI）",
  },
  ko: {
    "dispute.ev.localRetentionNote":
      "이 파일들은 로그아웃한 뒤에도 이 컴퓨터에 남습니다. 이 컴퓨터 계정을 사용하는 사람이라면 누구나 열 수 있습니다.",
    "dispute.stmt.originalLabel": "원본 진술서",
    "dispute.stmt.rewrittenLabel": "다듬은 문구(AI)",
  },
  zh: {
    "dispute.ev.localRetentionNote":
      "退出登录后，这些文件仍会留在这台电脑上。使用此电脑账户的任何人都可以打开它们。",
    "dispute.stmt.originalLabel": "原始说明",
    "dispute.stmt.rewrittenLabel": "AI 润色后的措辞",
  },
};

export function retentionText(key: RetentionCopyKey, localeOverride?: Lang): string {
  const table = RETENTION_COPY[localeOverride ?? lang()] ?? RETENTION_COPY.en;
  return table[key] ?? RETENTION_COPY.en[key];
}
