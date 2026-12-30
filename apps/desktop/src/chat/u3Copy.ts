// Self-contained five-locale copy for U3 desk and split views so this slice never touches shared i18n files.
// Every key exists in en, th, ja, ko, and zh with identical placeholder names and no Thai polite particles.
import { lang, type Lang } from "../i18n";

export type U3Key =
  | "u3.deskMany.title"
  | "u3.deskMany.count"
  | "u3.deskMany.openMember"
  | "u3.deskMany.singleView"
  | "u3.deskMany.allView";

export const U3_COPY: Record<Lang, Record<U3Key, string>> = {
  en: {
    "u3.deskMany.title": "Team working together",
    "u3.deskMany.count": "{n} tasks in this chat",
    "u3.deskMany.openMember": "Open {name}'s desk",
    "u3.deskMany.singleView": "View one",
    "u3.deskMany.allView": "All tasks",
  },
  th: {
    "u3.deskMany.title": "ทีมกำลังช่วยกัน",
    "u3.deskMany.count": "{n} งานในแชตนี้",
    "u3.deskMany.openMember": "เปิดโต๊ะของ {name}",
    "u3.deskMany.singleView": "ดูทีละคน",
    "u3.deskMany.allView": "ดูทั้งหมด",
  },
  ja: {
    "u3.deskMany.title": "チームで分担中",
    "u3.deskMany.count": "このチャットで {n} 件",
    "u3.deskMany.openMember": "{name} の作業画面を開く",
    "u3.deskMany.singleView": "1件ずつ見る",
    "u3.deskMany.allView": "すべて見る",
  },
  ko: {
    "u3.deskMany.title": "팀이 함께 진행 중",
    "u3.deskMany.count": "이 채팅의 작업 {n}건",
    "u3.deskMany.openMember": "{name}의 작업 화면 열기",
    "u3.deskMany.singleView": "하나씩 보기",
    "u3.deskMany.allView": "전체 보기",
  },
  zh: {
    "u3.deskMany.title": "团队协作中",
    "u3.deskMany.count": "此对话中的 {n} 项任务",
    "u3.deskMany.openMember": "打开 {name} 的工作台",
    "u3.deskMany.singleView": "单独查看",
    "u3.deskMany.allView": "全部查看",
  },
};

export function u3Text(key: U3Key, vars?: Record<string, string | number>, localeOverride?: Lang): string {
  const table = U3_COPY[localeOverride ?? lang()] ?? U3_COPY.en;
  const raw = table[key] ?? U3_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
