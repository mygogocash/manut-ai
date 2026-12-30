// Dedicated five-language strings for the phone team-first Home surface (item 387a Part 1;
// docs/design/team-first/README.md, step 8): the one sentence of news about the team, the Needs a yes
// surface, and the Team chat list (face, name, time, what each member is doing).
//
// Kept inside `@manut/mobile-ui` so phone and web `/app/` share one complete five-language table
// (English, Thai, Japanese, Korean, Chinese) without crossing the package boundary into `apps/desktop`.
// Thai copy avoids polite particles, "Buddy", shop words, em-dashes, and emojis.

export const TEAM_HOME_LOCALES = ["en", "th", "ja", "ko", "zh"] as const;
export type TeamHomeLang = (typeof TEAM_HOME_LOCALES)[number];

export interface TeamHomeWords {
  readonly lang: TeamHomeLang;
  /** Team news sentence (parallels desktop 382a `news.*`). */
  readonly news: {
    readonly unseen: string;
    readonly working: string;
    readonly workingOn: string;
    readonly workingMany: string;
    readonly others: string;
    readonly quoted: string;
    readonly free: string;
    readonly still: string;
    readonly yesOne: string;
    readonly yesMany: string;
    readonly waitingOne: string;
    readonly waitingMany: string;
    readonly asksUnseen: string;
    readonly nothing: string;
    /** Two through nine as written at the start of a sentence, space-separated. */
    readonly count: string;
    readonly listAnd: string;
    readonly listSep: string;
    readonly sentenceGap: string;
  };
  /** Needs a yes surface on Home (opens the ask; never answers on Home). */
  readonly needs: {
    readonly heading: string;
    readonly look: string;
    readonly seeAll: string;
    readonly waitingLine: string;
  };
  /** Team as a chat list (face, name, time, what each member is doing). */
  readonly team: {
    readonly heading: string;
    readonly manutName: string;
    readonly now: string;
    readonly statusWorking: string;
    readonly statusNeeds: string;
    readonly statusFree: string;
    readonly statusOffline: string;
    readonly statusChecking: string;
    readonly statusUnread: string;
    readonly asOf: string;
    readonly moreWaiting: string;
    readonly onMachine: string;
    readonly memberNames: Readonly<Record<string, string>>;
  };
}

const MEMBER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  buddy: "Manut",
  manut: "Manut",
  nam: "Nam",
  pim: "Pim",
  ton: "Ton",
  kit: "Kit",
  mali: "Mali",
  nok: "Nok",
  ploy: "Ploy",
  arm: "Arm",
});

export const TEAM_HOME_WORDS: Readonly<Record<TeamHomeLang, TeamHomeWords>> = {
  en: {
    lang: "en",
    news: {
      unseen: "Can't see what the team is doing right now.",
      working: "{name} is working.",
      workingOn: "{name} is working on {what}.",
      workingMany: "{names} are working.",
      others: "{n} others",
      quoted: "“{what}”",
      free: "Everyone is free.",
      still: "Nobody is working right now.",
      yesOne: "One thing needs your yes.",
      yesMany: "{n} things need your yes.",
      waitingOne: "One thing is waiting for you.",
      waitingMany: "{n} things are waiting for you.",
      asksUnseen: "Can't see what is waiting for you right now.",
      nothing: "Nothing needs your yes.",
      count: "Two Three Four Five Six Seven Eight Nine",
      listAnd: "{a} and {b}",
      listSep: ", ",
      sentenceGap: " ",
    },
    needs: {
      heading: "Needs a yes",
      look: "Look",
      seeAll: "See all {n}",
      waitingLine: "Needs your yes",
    },
    team: {
      heading: "Team",
      manutName: "Manut",
      now: "Now",
      statusWorking: "Working",
      statusNeeds: "Needs your yes",
      statusFree: "Free",
      statusOffline: "Offline",
      statusChecking: "Checking…",
      statusUnread: "Couldn't check",
      asOf: "As of {time}",
      moreWaiting: "+{n} more",
      onMachine: "on {machine}",
      memberNames: MEMBER_NAMES,
    },
  },
  th: {
    lang: "th",
    news: {
      unseen: "ตอนนี้ดูไม่ได้ว่าทีมกำลังทำอะไรอยู่",
      working: "{name} กำลังทำงานอยู่",
      workingOn: "{name} กำลังทำงาน {what}",
      workingMany: "{names} กำลังทำงานอยู่",
      others: "อีก {n} คน",
      quoted: "“{what}”",
      free: "ทุกคนว่างอยู่",
      still: "ตอนนี้ไม่มีใครทำงานอยู่",
      yesOne: "มี 1 เรื่องรอคุณอนุมัติ",
      yesMany: "มี {n} เรื่องรอคุณอนุมัติ",
      waitingOne: "มี 1 เรื่องรอคุณอยู่",
      waitingMany: "มี {n} เรื่องรอคุณอยู่",
      asksUnseen: "ตอนนี้ดูไม่ได้ว่ามีอะไรรอคุณอยู่",
      nothing: "ไม่มีอะไรรอคุณอนุมัติ",
      count: "2 3 4 5 6 7 8 9",
      listAnd: "{a} และ {b}",
      listSep: ", ",
      sentenceGap: " ",
    },
    needs: {
      heading: "รอคุณอนุมัติ",
      look: "ดู",
      seeAll: "ดูทั้งหมด {n}",
      waitingLine: "รอคุณอนุมัติ",
    },
    team: {
      heading: "ทีม",
      manutName: "Manut",
      now: "ตอนนี้",
      statusWorking: "กำลังทำงาน",
      statusNeeds: "รอคุณอนุมัติ",
      statusFree: "ว่าง",
      statusOffline: "ออฟไลน์",
      statusChecking: "กำลังตรวจ…",
      statusUnread: "ตรวจไม่ได้",
      asOf: "ข้อมูลเมื่อ {time}",
      moreWaiting: "อีก {n}",
      onMachine: "บน {machine}",
      memberNames: MEMBER_NAMES,
    },
  },
  ja: {
    lang: "ja",
    news: {
      unseen: "いまチームが何をしているか確認できません。",
      working: "{name}が作業中です。",
      workingOn: "{name}が{what}を進めています。",
      workingMany: "{names}が作業中です。",
      others: "ほか{n}人",
      quoted: "「{what}」",
      free: "全員が待機中です。",
      still: "いま作業中のメンバーはいません。",
      yesOne: "あなたの許可を待っているものが1件あります。",
      yesMany: "あなたの許可を待っているものが{n}件あります。",
      waitingOne: "あなたを待っているものが1件あります。",
      waitingMany: "あなたを待っているものが{n}件あります。",
      asksUnseen: "いま何があなたを待っているか確認できません。",
      nothing: "あなたの許可を待っているものはありません。",
      count: "2 3 4 5 6 7 8 9",
      listAnd: "{a}と{b}",
      listSep: "、",
      sentenceGap: "",
    },
    needs: {
      heading: "確認が必要",
      look: "確認",
      seeAll: "すべて見る（{n}）",
      waitingLine: "あなたの許可待ち",
    },
    team: {
      heading: "チーム",
      manutName: "Manut",
      now: "いま",
      statusWorking: "作業中",
      statusNeeds: "あなたの許可待ち",
      statusFree: "待機中",
      statusOffline: "オフライン",
      statusChecking: "確認中…",
      statusUnread: "確認できません",
      asOf: "{time}時点",
      moreWaiting: "ほか{n}件",
      onMachine: "{machine}",
      memberNames: MEMBER_NAMES,
    },
  },
  ko: {
    lang: "ko",
    news: {
      unseen: "지금은 팀이 무엇을 하고 있는지 볼 수 없어요.",
      working: "{name}이(가) 작업 중이에요.",
      workingOn: "{name}이(가) {what} 작업을 하고 있어요.",
      workingMany: "{names}이(가) 작업 중이에요.",
      others: "다른 {n}명",
      quoted: "“{what}”",
      free: "모두 대기 중이에요.",
      still: "지금 작업 중인 팀원이 없어요.",
      yesOne: "허락을 기다리는 일이 1개 있어요.",
      yesMany: "허락을 기다리는 일이 {n}개 있어요.",
      waitingOne: "기다리는 일이 1개 있어요.",
      waitingMany: "기다리는 일이 {n}개 있어요.",
      asksUnseen: "지금은 무엇이 기다리고 있는지 볼 수 없어요.",
      nothing: "허락을 기다리는 일이 없어요.",
      count: "2 3 4 5 6 7 8 9",
      listAnd: "{a}, {b}",
      listSep: ", ",
      sentenceGap: " ",
    },
    needs: {
      heading: "확인이 필요해요",
      look: "보기",
      seeAll: "모두 보기 ({n})",
      waitingLine: "허락 대기 중",
    },
    team: {
      heading: "팀",
      manutName: "Manut",
      now: "지금",
      statusWorking: "작업 중",
      statusNeeds: "허락 대기 중",
      statusFree: "대기 중",
      statusOffline: "오프라인",
      statusChecking: "확인 중…",
      statusUnread: "확인할 수 없음",
      asOf: "{time} 기준",
      moreWaiting: "+{n}건",
      onMachine: "{machine}",
      memberNames: MEMBER_NAMES,
    },
  },
  zh: {
    lang: "zh",
    news: {
      unseen: "现在看不到团队在做什么。",
      working: "{name}正在工作。",
      workingOn: "{name}正在做{what}。",
      workingMany: "{names}正在工作。",
      others: "另外 {n} 人",
      quoted: "“{what}”",
      free: "所有人都空闲。",
      still: "现在没有人在工作。",
      yesOne: "有 1 件事等你同意。",
      yesMany: "有 {n} 件事等你同意。",
      waitingOne: "有 1 件事在等你。",
      waitingMany: "有 {n} 件事在等你。",
      asksUnseen: "现在看不到有什么在等你。",
      nothing: "没有需要你同意的事。",
      count: "2 3 4 5 6 7 8 9",
      listAnd: "{a}和{b}",
      listSep: "、",
      sentenceGap: "",
    },
    needs: {
      heading: "等你同意",
      look: "查看",
      seeAll: "查看全部 {n}",
      waitingLine: "等你同意",
    },
    team: {
      heading: "团队",
      manutName: "Manut",
      now: "现在",
      statusWorking: "工作中",
      statusNeeds: "等你同意",
      statusFree: "空闲",
      statusOffline: "离线",
      statusChecking: "检查中…",
      statusUnread: "无法检查",
      asOf: "截至 {time}",
      moreWaiting: "+{n} 项",
      onMachine: "在 {machine}",
      memberNames: MEMBER_NAMES,
    },
  },
};

/** Resolves a BCP 47 locale tag (for example `"th-TH"`, `"ja"`, `"zh-Hans"`, `"en-GB"`) to one of the five supported languages. */
export function teamHomeLangOf(locale?: string | null): TeamHomeLang {
  const tag = (locale ?? "").trim().toLowerCase();
  if (tag === "th" || tag.startsWith("th-") || tag.startsWith("th_")) return "th";
  if (tag === "ja" || tag.startsWith("ja-") || tag.startsWith("ja_")) return "ja";
  if (tag === "ko" || tag.startsWith("ko-") || tag.startsWith("ko_")) return "ko";
  if (tag === "zh" || tag.startsWith("zh-") || tag.startsWith("zh_")) return "zh";
  return "en";
}

export function teamHomeWordsFor(locale?: string | null): TeamHomeWords {
  return TEAM_HOME_WORDS[teamHomeLangOf(locale)];
}
