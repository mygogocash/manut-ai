// Self-contained five-locale copy for the member's desk (items 384a and 384d).
// Every key exists in en, th, ja, ko, and zh with identical placeholder names, plain everyday words,
// no em-dashes, no Thai polite particles, and Thai "แชต".
import { lang, type Lang } from "../i18n";

export type DeskKey =
  | "desk.page.label"
  | "desk.page.inHand"
  | "desk.page.lookback"
  | "desk.page.backToNow"
  | "desk.page.draft"
  | "desk.page.goal"
  | "desk.page.step"
  | "desk.finding.label"
  | "desk.finding.starting"
  | "desk.finding.waiting"
  | "desk.finding.stopped"
  | "desk.finding.stoppedUnsent"
  | "desk.typed.liveHint"
  | "desk.typed.liveQueued"
  | "desk.typed.nextHint"
  | "desk.typed.nextQueued"
  | "desk.typed.read"
  | "desk.chatWorking.live"
  | "desk.chatWorking.next"
  | "desk.doneLine.open"
  | "desk.question.notApproval";

export const DESK_COPY: Record<Lang, Record<DeskKey, string>> = {
  en: {
    "desk.page.label": "Page in hand",
    "desk.page.inHand": "{who} is looking at this now",
    "desk.page.lookback": "Looking back at step {n}",
    "desk.page.backToNow": "Back to now",
    "desk.page.draft": "Reply being written",
    "desk.page.goal": "Request in hand",
    "desk.page.step": "Step {n}",
    "desk.finding.label": "What {who} just found",
    "desk.finding.starting": "{who} is getting started",
    "desk.finding.waiting": "{who} is waiting for your yes",
    "desk.finding.stopped": "Stopped",
    "desk.finding.stoppedUnsent": "Stopped. Nothing was sent",
    "desk.typed.liveHint": "{who} reads new messages after this job.",
    "desk.typed.liveQueued": "{who} will read this after this job.",
    "desk.typed.nextHint": "{who} will read this next.",
    "desk.typed.nextQueued": "{who} will read this next.",
    "desk.typed.read": "{who} has read this.",
    "desk.chatWorking.live": "{who} is working. Anything you type now is read after this job.",
    "desk.chatWorking.next": "{who} is working. Anything you type now will be read next.",
    "desk.doneLine.open": "Open desk",
    "desk.question.notApproval": "Your answer helps the team continue. Anything sent, posted, or paid still asks on a card first.",
  },
  th: {
    "desk.page.label": "หน้าที่กำลังดูอยู่",
    "desk.page.inHand": "{who} กำลังดูหน้านี้อยู่",
    "desk.page.lookback": "กำลังดูย้อนหลังขั้นที่ {n}",
    "desk.page.backToNow": "กลับไปตอนนี้",
    "desk.page.draft": "ข้อความที่กำลังร่าง",
    "desk.page.goal": "คำขอที่ได้รับ",
    "desk.page.step": "ขั้นที่ {n}",
    "desk.finding.label": "สิ่งที่ {who} เพิ่งเจอ",
    "desk.finding.starting": "{who} กำลังเริ่มงาน",
    "desk.finding.waiting": "{who} รอคุณยืนยันอยู่",
    "desk.finding.stopped": "หยุดแล้ว",
    "desk.finding.stoppedUnsent": "หยุดแล้ว ยังไม่ได้ส่งอะไรออกไป",
    "desk.typed.liveHint": "{who} จะอ่านข้อความใหม่หลังจบงานนี้",
    "desk.typed.liveQueued": "{who} จะอ่านข้อความนี้หลังจบงานนี้",
    "desk.typed.nextHint": "{who} จะอ่านข้อความนี้เป็นลำดับถัดไป",
    "desk.typed.nextQueued": "{who} จะอ่านข้อความนี้เป็นลำดับถัดไป",
    "desk.typed.read": "{who} อ่านข้อความนี้แล้ว",
    "desk.chatWorking.live": "{who} กำลังทำงาน ข้อความที่พิมพ์ตอนนี้จะถูกอ่านหลังจบงานนี้",
    "desk.chatWorking.next": "{who} กำลังทำงาน ข้อความที่พิมพ์ตอนนี้จะถูกอ่านถัดไป",
    "desk.doneLine.open": "เปิดโต๊ะงาน",
    "desk.question.notApproval": "คำตอบนี้ช่วยให้ทีมทำงานต่อ หากต้องส่ง โพสต์ หรือจ่ายเงิน จะมีการ์ดถามคุณก่อนเสมอ",
  },
  ja: {
    "desk.page.label": "いま見ている内容",
    "desk.page.inHand": "{who} がいま確認中",
    "desk.page.lookback": "手順 {n} を見返しています",
    "desk.page.backToNow": "いまに戻る",
    "desk.page.draft": "作成中の内容",
    "desk.page.goal": "依頼内容",
    "desk.page.step": "手順 {n}",
    "desk.finding.label": "{who} が見つけたこと",
    "desk.finding.starting": "{who} が作業を始めています",
    "desk.finding.waiting": "{who} があなたの確認を待っています",
    "desk.finding.stopped": "停止しました",
    "desk.finding.stoppedUnsent": "停止しました。何も送信されていません",
    "desk.typed.liveHint": "新しいメッセージはこの作業の後に {who} が読みます。",
    "desk.typed.liveQueued": "{who} はこの作業の後にこれを読みます。",
    "desk.typed.nextHint": "{who} は次にこれを読みます。",
    "desk.typed.nextQueued": "{who} は次にこれを読みます。",
    "desk.typed.read": "{who} はこれを読みました。",
    "desk.chatWorking.live": "{who} が作業中です。いま入力した内容はこの作業の後に読まれます。",
    "desk.chatWorking.next": "{who} が作業中です。いま入力した内容は次に読まれます。",
    "desk.doneLine.open": "作業画面を開く",
    "desk.question.notApproval": "ここでの回答は作業を進めるためのものです。送信・投稿・支払いは必ず別のカードで確認します。",
  },
  ko: {
    "desk.page.label": "지금 보고 있는 내용",
    "desk.page.inHand": "{who}이(가) 지금 확인 중",
    "desk.page.lookback": "{n}단계 다시 보는 중",
    "desk.page.backToNow": "지금으로 돌아가기",
    "desk.page.draft": "작성 중인 내용",
    "desk.page.goal": "요청 내용",
    "desk.page.step": "{n}단계",
    "desk.finding.label": "{who}이(가) 방금 찾은 내용",
    "desk.finding.starting": "{who}이(가) 작업을 시작하는 중",
    "desk.finding.waiting": "{who}이(가) 확인을 기다리는 중",
    "desk.finding.stopped": "중지됨",
    "desk.finding.stoppedUnsent": "중지됨. 보낸 항목 없음",
    "desk.typed.liveHint": "새 메시지는 이 작업이 끝난 뒤 {who}이(가) 읽습니다.",
    "desk.typed.liveQueued": "{who}이(가) 이 작업이 끝난 뒤 읽습니다.",
    "desk.typed.nextHint": "{who}이(가) 다음에 읽습니다.",
    "desk.typed.nextQueued": "{who}이(가) 다음에 읽습니다.",
    "desk.typed.read": "{who}이(가) 읽었습니다.",
    "desk.chatWorking.live": "{who}이(가) 작업 중입니다. 지금 입력한 내용은 이 작업이 끝난 뒤 읽습니다.",
    "desk.chatWorking.next": "{who}이(가) 작업 중입니다. 지금 입력한 내용은 다음에 읽습니다.",
    "desk.doneLine.open": "작업 화면 열기",
    "desk.question.notApproval": "이 답변은 작업을 이어가기 위한 것입니다. 전송, 게시, 결제는 별도 카드에서 먼저 확인합니다.",
  },
  zh: {
    "desk.page.label": "手头页面",
    "desk.page.inHand": "{who} 正在查看",
    "desk.page.lookback": "正在回看第 {n} 步",
    "desk.page.backToNow": "回到现在",
    "desk.page.draft": "正在起草的内容",
    "desk.page.goal": "当前任务",
    "desk.page.step": "第 {n} 步",
    "desk.finding.label": "{who} 刚刚发现",
    "desk.finding.starting": "{who} 正在开始处理",
    "desk.finding.waiting": "{who} 正在等你确认",
    "desk.finding.stopped": "已停止",
    "desk.finding.stoppedUnsent": "已停止，未发送任何内容",
    "desk.typed.liveHint": "新消息会在本次任务完成后由 {who} 阅读。",
    "desk.typed.liveQueued": "{who} 会在本次任务完成后阅读这条消息。",
    "desk.typed.nextHint": "{who} 接下来会阅读这条消息。",
    "desk.typed.nextQueued": "{who} 接下来会阅读这条消息。",
    "desk.typed.read": "{who} 已阅读。",
    "desk.chatWorking.live": "{who} 正在处理中，现在输入的内容会在本次任务完成后阅读。",
    "desk.chatWorking.next": "{who} 正在处理中，现在输入的内容接下来会被阅读。",
    "desk.doneLine.open": "打开工作台",
    "desk.question.notApproval": "这里的回答仅用于让团队继续处理。发送、发布或付款仍会先弹出卡片请你确认。",
  },
};

export function deskText(key: DeskKey, vars?: Record<string, string | number>, localeOverride?: Lang): string {
  const table = DESK_COPY[localeOverride ?? lang()] ?? DESK_COPY.en;
  const raw = table[key] ?? DESK_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
