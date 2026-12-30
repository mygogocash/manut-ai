// Dedicated five-language copy for the phone live working line and member desk bottom sheet (item 387a Part 2;
// mirrors desktop `384a` + `384d` `deskCopy.ts` inside `@manut/mobile-ui` without crossing package boundaries).
// Exact key and placeholder parity across en, th, ja, ko, and zh; zero Thai polite particles, Buddy, shop words,
// em-dashes, or emojis.

export const DESK_SHEET_LOCALES = ["en", "th", "ja", "ko", "zh"] as const;
export type DeskSheetLang = (typeof DESK_SHEET_LOCALES)[number];

export interface DeskSheetWords {
  readonly lang: DeskSheetLang;
  readonly pageLabel: string;
  readonly pageInHand: string;
  readonly pageLookback: string;
  readonly backToNow: string;
  readonly pageDraft: string;
  readonly pageGoal: string;
  readonly pageStep: string;
  readonly findingStarting: string;
  readonly findingWaiting: string;
  readonly findingStopped: string;
  readonly findingStoppedUnsent: string;
  readonly stepsHeading: string;
  readonly openDesk: string;
  readonly closeDesk: string;
  readonly stop: string;
  readonly stopping: string;
  readonly workingStatus: string;
  readonly waitingStatus: string;
  readonly doneStatus: string;
  readonly stoppedStatus: string;
  readonly typedLiveHint: string;
  readonly typedLiveQueued: string;
  readonly typedNextHint: string;
  readonly typedNextQueued: string;
  readonly typedRead: string;
  readonly doneSummaryOne: string;
  readonly doneSummaryMany: string;
  readonly questionNotApproval: string;
}

export const DESK_SHEET_WORDS: Readonly<Record<DeskSheetLang, DeskSheetWords>> = {
  en: {
    lang: "en",
    pageLabel: "Page in hand",
    pageInHand: "{who} is looking at this now",
    pageLookback: "Looking back at step {n}",
    backToNow: "Back to now",
    pageDraft: "Reply being written",
    pageGoal: "Request in hand",
    pageStep: "Step {n}",
    findingStarting: "{who} is getting started",
    findingWaiting: "{who} is waiting for your yes",
    findingStopped: "Stopped",
    findingStoppedUnsent: "Stopped. Nothing was sent",
    stepsHeading: "Steps",
    openDesk: "Open desk",
    closeDesk: "Close",
    stop: "Stop",
    stopping: "Stopping…",
    workingStatus: "Working",
    waitingStatus: "Needs your yes",
    doneStatus: "Done",
    stoppedStatus: "Stopped",
    typedLiveHint: "{who} reads new messages after this job.",
    typedLiveQueued: "{who} will read this after this job.",
    typedNextHint: "{who} will read this next.",
    typedNextQueued: "{who} will read this next.",
    typedRead: "{who} has read this.",
    doneSummaryOne: "1 step",
    doneSummaryMany: "{count} steps",
    questionNotApproval: "Your answer helps the team continue. Anything sent, posted, or paid still asks on a card first.",
  },
  th: {
    lang: "th",
    pageLabel: "หน้าที่กำลังดูอยู่",
    pageInHand: "{who} กำลังดูหน้านี้อยู่",
    pageLookback: "กำลังดูย้อนหลังขั้นที่ {n}",
    backToNow: "กลับไปตอนนี้",
    pageDraft: "ข้อความที่กำลังร่าง",
    pageGoal: "คำขอที่ได้รับ",
    pageStep: "ขั้นที่ {n}",
    findingStarting: "{who} กำลังเริ่มงาน",
    findingWaiting: "{who} รอคุณยืนยันอยู่",
    findingStopped: "หยุดแล้ว",
    findingStoppedUnsent: "หยุดแล้ว ยังไม่ได้ส่งอะไรออกไป",
    stepsHeading: "ขั้นตอน",
    openDesk: "เปิดโต๊ะงาน",
    closeDesk: "ปิด",
    stop: "หยุด",
    stopping: "กำลังหยุด…",
    workingStatus: "กำลังทำงาน",
    waitingStatus: "รอคุณอนุมัติ",
    doneStatus: "เสร็จแล้ว",
    stoppedStatus: "หยุดแล้ว",
    typedLiveHint: "{who} จะอ่านข้อความใหม่หลังจบงานนี้",
    typedLiveQueued: "{who} จะอ่านข้อความนี้หลังจบงานนี้",
    typedNextHint: "{who} จะอ่านข้อความนี้เป็นลำดับถัดไป",
    typedNextQueued: "{who} จะอ่านข้อความนี้เป็นลำดับถัดไป",
    typedRead: "{who} อ่านข้อความนี้แล้ว",
    doneSummaryOne: "1 ขั้น",
    doneSummaryMany: "{count} ขั้น",
    questionNotApproval: "คำตอบนี้ช่วยให้ทีมทำงานต่อ หากต้องส่ง โพสต์ หรือจ่ายเงิน จะมีการ์ดถามคุณก่อนเสมอ",
  },
  ja: {
    lang: "ja",
    pageLabel: "いま見ている内容",
    pageInHand: "{who} がいま確認中",
    pageLookback: "手順 {n} を見返しています",
    backToNow: "いまに戻る",
    pageDraft: "作成中の内容",
    pageGoal: "依頼内容",
    pageStep: "手順 {n}",
    findingStarting: "{who} が作業を始めています",
    findingWaiting: "{who} があなたの確認を待っています",
    findingStopped: "停止しました",
    findingStoppedUnsent: "停止しました。何も送信されていません",
    stepsHeading: "手順",
    openDesk: "作業画面を開く",
    closeDesk: "閉じる",
    stop: "停止",
    stopping: "停止中…",
    workingStatus: "作業中",
    waitingStatus: "あなたの許可待ち",
    doneStatus: "完了",
    stoppedStatus: "停止済み",
    typedLiveHint: "新しいメッセージはこの作業の後に {who} が読みます。",
    typedLiveQueued: "{who} はこの作業の後にこれを読みます。",
    typedNextHint: "{who} は次にこれを読みます。",
    typedNextQueued: "{who} は次にこれを読みます。",
    typedRead: "{who} はこれを読みました。",
    doneSummaryOne: "1 件の手順",
    doneSummaryMany: "{count} 件の手順",
    questionNotApproval: "ここでの回答は作業を進めるためのものです。送信・投稿・支払いは必ず別のカードで確認します。",
  },
  ko: {
    lang: "ko",
    pageLabel: "지금 보고 있는 내용",
    pageInHand: "{who}이(가) 지금 확인 중",
    pageLookback: "{n}단계 다시 보는 중",
    backToNow: "지금으로 돌아가기",
    pageDraft: "작성 중인 내용",
    pageGoal: "요청 내용",
    pageStep: "{n}단계",
    findingStarting: "{who}이(가) 작업을 시작하는 중",
    findingWaiting: "{who}이(가) 확인을 기다리는 중",
    findingStopped: "중지됨",
    findingStoppedUnsent: "중지됨. 보낸 항목 없음",
    stepsHeading: "단계",
    openDesk: "작업 화면 열기",
    closeDesk: "닫기",
    stop: "중지",
    stopping: "중지 중…",
    workingStatus: "작업 중",
    waitingStatus: "허락 대기 중",
    doneStatus: "완료",
    stoppedStatus: "중지됨",
    typedLiveHint: "새 메시지는 이 작업이 끝난 뒤 {who}이(가) 읽습니다.",
    typedLiveQueued: "{who}이(가) 이 작업이 끝난 뒤 읽습니다.",
    typedNextHint: "{who}이(가) 다음에 읽습니다.",
    typedNextQueued: "{who}이(가) 다음에 읽습니다.",
    typedRead: "{who}이(가) 읽었습니다.",
    doneSummaryOne: "1단계",
    doneSummaryMany: "{count}단계",
    questionNotApproval: "이 답변은 작업을 이어가기 위한 것입니다. 전송, 게시, 결제는 별도 카드에서 먼저 확인합니다.",
  },
  zh: {
    lang: "zh",
    pageLabel: "手头页面",
    pageInHand: "{who} 正在查看",
    pageLookback: "正在回看第 {n} 步",
    backToNow: "回到现在",
    pageDraft: "正在起草的内容",
    pageGoal: "当前任务",
    pageStep: "第 {n} 步",
    findingStarting: "{who} 正在开始处理",
    findingWaiting: "{who} 正在等你确认",
    findingStopped: "已停止",
    findingStoppedUnsent: "已停止，未发送任何内容",
    stepsHeading: "步骤",
    openDesk: "打开工作台",
    closeDesk: "关闭",
    stop: "停止",
    stopping: "正在停止…",
    workingStatus: "工作中",
    waitingStatus: "等你同意",
    doneStatus: "已完成",
    stoppedStatus: "已停止",
    typedLiveHint: "新消息会在本次任务完成后由 {who} 阅读。",
    typedLiveQueued: "{who} 会在本次任务完成后阅读这条消息。",
    typedNextHint: "{who} 接下来会阅读这条消息。",
    typedNextQueued: "{who} 接下来会阅读这条消息。",
    typedRead: "{who} 已阅读。",
    doneSummaryOne: "1 步",
    doneSummaryMany: "{count} 步",
    questionNotApproval: "这里的回答仅用于让团队继续处理。发送、发布或付款仍会先弹出卡片请你确认。",
  },
};

export function deskSheetLangOf(locale?: string | null): DeskSheetLang {
  const tag = (locale ?? "").trim().toLowerCase();
  if (tag === "th" || tag.startsWith("th-") || tag.startsWith("th_")) return "th";
  if (tag === "ja" || tag.startsWith("ja-") || tag.startsWith("ja_")) return "ja";
  if (tag === "ko" || tag.startsWith("ko-") || tag.startsWith("ko_")) return "ko";
  if (tag === "zh" || tag.startsWith("zh-") || tag.startsWith("zh_")) return "zh";
  return "en";
}

export function deskSheetWordsFor(locale?: string | null): DeskSheetWords {
  return DESK_SHEET_WORDS[deskSheetLangOf(locale)];
}
