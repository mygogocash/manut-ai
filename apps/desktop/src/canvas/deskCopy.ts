// Self-contained five-locale copy for the member's desk (items 384a, 384c, 384d, and 385c).
// Every key exists in en, th, ja, ko, and zh with identical placeholder names, plain everyday words,
// no em-dashes, no Thai polite particles, and Thai "แชต".
import { lang, type Lang } from "../i18n";

export type DeskKey =
  | "desk.page.label"
  | "desk.page.inHand"
  | "desk.page.lookback"
  | "desk.page.backToNow"
  | "desk.page.draftWriting"
  | "desk.page.draftReady"
  | "desk.page.goal"
  | "desk.page.stopped"
  | "desk.page.summary"
  | "desk.finding.starting"
  | "desk.finding.waiting"
  | "desk.finding.stopped"
  | "desk.finding.stoppedUnsent"
  | "desk.typed.liveHint"
  | "desk.typed.liveAskToHint"
  | "desk.typed.liveQueued"
  | "desk.typed.liveAskToQueued"
  | "desk.typed.nextHint"
  | "desk.typed.nextQueued"
  | "desk.typed.read"
  | "desk.chatWorking.live"
  | "desk.chatWorking.next"
  | "desk.question.notApproval"
  | "desk.pageKind.message"
  | "desk.pageKind.facts"
  | "desk.pageKind.payments"
  | "desk.pageKind.draft"
  | "desk.pageKind.made"
  | "desk.pageKind.approval"
  | "desk.pageKind.member_ask"
  | "desk.pages.label"
  | "desk.sources.label"
  | "desk.sources.lines"
  | "desk.sources.usedLine"
  | "desk.sources.masked"
  | "desk.memberAsk.region"
  | "desk.memberAsk.asked"
  | "desk.memberAsk.open"
  | "desk.memberAsk.hide"
  | "desk.memberAsk.waiting"
  | "desk.memberAsk.done"
  | "desk.memberAsk.failed"
  | "desk.memberAsk.stopped"
  | "desk.memberAsk.notApproval";

export const DESK_COPY: Record<Lang, Record<DeskKey, string>> = {
  en: {
    "desk.page.label": "Page in hand",
    "desk.page.inHand": "{who} is looking at this now",
    "desk.page.lookback": "Looking back at step {n}",
    "desk.page.backToNow": "Back to now",
    "desk.page.draftWriting": "Draft in progress",
    "desk.page.draftReady": "Draft ready",
    "desk.page.goal": "Request in hand",
    "desk.page.stopped": "Last page in hand",
    "desk.page.summary": "Work summary",
    "desk.finding.starting": "{who} is getting started",
    "desk.finding.waiting": "{who} is waiting for your yes",
    "desk.finding.stopped": "Stopped",
    "desk.finding.stoppedUnsent": "Stopped. Nothing was sent",
    "desk.typed.liveHint": "{who} reads new messages after this job.",
    "desk.typed.liveAskToHint": "New notes go to {askWho} in a new chat. {who} finishes this job first.",
    "desk.typed.liveQueued": "{who} will read this after this job.",
    "desk.typed.liveAskToQueued": "Sent to {askWho} in a new chat. {who} finishes this job first.",
    "desk.typed.nextHint": "{who} reads new messages next.",
    "desk.typed.nextQueued": "{who} will read this next.",
    "desk.typed.read": "{who} has read this.",
    "desk.chatWorking.live": "{who} is working. Anything you type now is read after this job.",
    "desk.chatWorking.next": "{who} is working. Anything you type now will be read next.",
    "desk.question.notApproval": "Your answer helps the team continue. Anything sent, posted, paid, or deleted still asks on a card first.",
    "desk.pageKind.message": "Customer message",
    "desk.pageKind.facts": "Confirmed facts",
    "desk.pageKind.payments": "Recorded payments",
    "desk.pageKind.draft": "Draft reply",
    "desk.pageKind.made": "Library item",
    "desk.pageKind.approval": "Approval request",
    "desk.pageKind.member_ask": "Team question",
    "desk.pages.label": "Pages from this job",
    "desk.sources.label": "Built from",
    "desk.sources.lines": "{n} marked",
    "desk.sources.usedLine": "Used in reply",
    "desk.sources.masked": "Private details masked",
    "desk.memberAsk.region": "Questions between team members",
    "desk.memberAsk.asked": "{from} asked {to}",
    "desk.memberAsk.open": "See what was said",
    "desk.memberAsk.hide": "Hide",
    "desk.memberAsk.waiting": "Waiting for {to}",
    "desk.memberAsk.done": "Answered",
    "desk.memberAsk.failed": "Could not answer",
    "desk.memberAsk.stopped": "Stopped",
    "desk.memberAsk.notApproval": "Messages between team members never approve sending, posting, or paying.",
  },
  th: {
    "desk.page.label": "หน้าที่กำลังดูอยู่",
    "desk.page.inHand": "{who} กำลังดูหน้านี้อยู่",
    "desk.page.lookback": "กำลังดูย้อนหลังขั้นที่ {n}",
    "desk.page.backToNow": "กลับไปตอนนี้",
    "desk.page.draftWriting": "กำลังร่างข้อความ",
    "desk.page.draftReady": "ร่างพร้อมตรวจ",
    "desk.page.goal": "คำขอที่ได้รับ",
    "desk.page.stopped": "หน้าล่าสุดที่ดูอยู่",
    "desk.page.summary": "สรุปงาน",
    "desk.finding.starting": "{who} กำลังเริ่มงาน",
    "desk.finding.waiting": "{who} รอคุณยืนยันอยู่",
    "desk.finding.stopped": "หยุดแล้ว",
    "desk.finding.stoppedUnsent": "หยุดแล้ว ไม่มีอะไรถูกส่งออกไป",
    "desk.typed.liveHint": "{who} จะอ่านข้อความใหม่หลังจบงานนี้",
    "desk.typed.liveAskToHint": "ข้อความใหม่จะไปหา {askWho} ในแชตใหม่ {who} จะทำงานนี้ให้เสร็จก่อน",
    "desk.typed.liveQueued": "{who} จะอ่านข้อความนี้หลังจบงานนี้",
    "desk.typed.liveAskToQueued": "ส่งให้ {askWho} ในแชตใหม่แล้ว {who} จะทำงานนี้ให้เสร็จก่อน",
    "desk.typed.nextHint": "{who} จะอ่านข้อความใหม่ถัดไป",
    "desk.typed.nextQueued": "{who} จะอ่านข้อความนี้ถัดไป",
    "desk.typed.read": "{who} อ่านข้อความนี้แล้ว",
    "desk.chatWorking.live": "{who} กำลังทำงาน ข้อความที่พิมพ์ตอนนี้จะถูกอ่านหลังจบงานนี้",
    "desk.chatWorking.next": "{who} กำลังทำงาน ข้อความที่พิมพ์ตอนนี้จะถูกอ่านถัดไป",
    "desk.question.notApproval": "คำตอบนี้ช่วยให้ทีมทำงานต่อ หากต้องส่ง โพสต์ จ่ายเงิน หรือลบ จะมีการ์ดถามคุณก่อนเสมอ",
    "desk.pageKind.message": "ข้อความลูกค้า",
    "desk.pageKind.facts": "ข้อมูลที่ยืนยันแล้ว",
    "desk.pageKind.payments": "บันทึกการชำระเงิน",
    "desk.pageKind.draft": "ร่างคำตอบ",
    "desk.pageKind.made": "ผลงานในคลัง",
    "desk.pageKind.approval": "คำขออนุมัติ",
    "desk.pageKind.member_ask": "คำถามในทีม",
    "desk.pages.label": "หน้าต่างๆ ในงานนี้",
    "desk.sources.label": "อ้างอิงจาก",
    "desk.sources.lines": "ทำเครื่องหมาย {n} จุด",
    "desk.sources.usedLine": "ใช้ในคำตอบ",
    "desk.sources.masked": "ซ่อนข้อมูลส่วนตัวไว้แล้ว",
    "desk.memberAsk.region": "การถามกันในทีม",
    "desk.memberAsk.asked": "{from} ถาม {to}",
    "desk.memberAsk.open": "ดูข้อความที่คุยกัน",
    "desk.memberAsk.hide": "ซ่อน",
    "desk.memberAsk.waiting": "รอ {to} ตอบ",
    "desk.memberAsk.done": "ตอบแล้ว",
    "desk.memberAsk.failed": "ตอบไม่ได้",
    "desk.memberAsk.stopped": "หยุดแล้ว",
    "desk.memberAsk.notApproval": "ข้อความระหว่างคนในทีมไม่ถือเป็นการอนุมัติให้ส่ง โพสต์ หรือจ่ายเงิน",
  },
  ja: {
    "desk.page.label": "いま見ている内容",
    "desk.page.inHand": "{who} がいま確認中",
    "desk.page.lookback": "手順 {n} を見返しています",
    "desk.page.backToNow": "いまに戻る",
    "desk.page.draftWriting": "下書きを作成中",
    "desk.page.draftReady": "下書きができました",
    "desk.page.goal": "依頼内容",
    "desk.page.stopped": "最後に見ていた内容",
    "desk.page.summary": "作業のまとめ",
    "desk.finding.starting": "{who} が作業を始めています",
    "desk.finding.waiting": "{who} があなたの確認を待っています",
    "desk.finding.stopped": "停止しました",
    "desk.finding.stoppedUnsent": "停止しました。何も送信されていません",
    "desk.typed.liveHint": "新しいメッセージはこの作業の後に {who} が読みます。",
    "desk.typed.liveAskToHint": "新しいメモは別のチャットで {askWho} に届きます。{who} は先にこの作業を終えます。",
    "desk.typed.liveQueued": "{who} はこの作業の後にこれを読みます。",
    "desk.typed.liveAskToQueued": "別のチャットで {askWho} に送りました。{who} は先にこの作業を終えます。",
    "desk.typed.nextHint": "新しいメッセージは次に {who} が読みます。",
    "desk.typed.nextQueued": "{who} は次にこれを読みます。",
    "desk.typed.read": "{who} はこれを読みました。",
    "desk.chatWorking.live": "{who} が作業中です。いま入力した内容はこの作業の後に読まれます。",
    "desk.chatWorking.next": "{who} が作業中です。いま入力した内容は次に読まれます。",
    "desk.question.notApproval": "ここでの回答は作業を進めるためのものです。送信・投稿・支払い・削除は必ず別のカードで確認します。",
    "desk.pageKind.message": "お客様メッセージ",
    "desk.pageKind.facts": "確認済みの情報",
    "desk.pageKind.payments": "記録済みの支払い",
    "desk.pageKind.draft": "返信の下書き",
    "desk.pageKind.made": "ライブラリの項目",
    "desk.pageKind.approval": "確認リクエスト",
    "desk.pageKind.member_ask": "チーム内の確認",
    "desk.pages.label": "この作業で見たページ",
    "desk.sources.label": "根拠",
    "desk.sources.lines": "{n} 箇所を参照",
    "desk.sources.usedLine": "返信に使用",
    "desk.sources.masked": "個人情報は伏せられています",
    "desk.memberAsk.region": "メンバー同士の確認",
    "desk.memberAsk.asked": "{from} が {to} に確認",
    "desk.memberAsk.open": "やり取りを見る",
    "desk.memberAsk.hide": "閉じる",
    "desk.memberAsk.waiting": "{to} の返答待ち",
    "desk.memberAsk.done": "返答あり",
    "desk.memberAsk.failed": "確認できませんでした",
    "desk.memberAsk.stopped": "停止しました",
    "desk.memberAsk.notApproval": "メンバー同士のやり取りで送信・投稿・支払いが承認されることはありません。",
  },
  ko: {
    "desk.page.label": "지금 보고 있는 내용",
    "desk.page.inHand": "{who}이(가) 지금 확인 중",
    "desk.page.lookback": "{n}단계 다시 보는 중",
    "desk.page.backToNow": "지금으로 돌아가기",
    "desk.page.draftWriting": "초안 작성 중",
    "desk.page.draftReady": "초안 준비됨",
    "desk.page.goal": "요청 내용",
    "desk.page.stopped": "마지막으로 보던 내용",
    "desk.page.summary": "작업 요약",
    "desk.finding.starting": "{who}이(가) 작업을 시작하는 중",
    "desk.finding.waiting": "{who}이(가) 확인을 기다리는 중",
    "desk.finding.stopped": "중지됨",
    "desk.finding.stoppedUnsent": "중지됨. 보낸 항목 없음",
    "desk.typed.liveHint": "새 메시지는 이 작업이 끝난 뒤 {who}이(가) 읽습니다.",
    "desk.typed.liveAskToHint": "새 메모는 새 채팅으로 {askWho}에게 전달됩니다. {who}이(가) 이 작업을 먼저 마칩니다.",
    "desk.typed.liveQueued": "{who}이(가) 이 작업이 끝난 뒤 읽습니다.",
    "desk.typed.liveAskToQueued": "새 채팅으로 {askWho}에게 보냈습니다. {who}이(가) 이 작업을 먼저 마칩니다.",
    "desk.typed.nextHint": "새 메시지는 다음에 {who}이(가) 읽습니다.",
    "desk.typed.nextQueued": "{who}이(가) 다음에 읽습니다.",
    "desk.typed.read": "{who}이(가) 읽었습니다.",
    "desk.chatWorking.live": "{who}이(가) 작업 중입니다. 지금 입력한 내용은 이 작업이 끝난 뒤 읽습니다.",
    "desk.chatWorking.next": "{who}이(가) 작업 중입니다. 지금 입력한 내용은 다음에 읽습니다.",
    "desk.question.notApproval": "이 답변은 작업을 이어가기 위한 것입니다. 전송, 게시, 결제, 삭제는 별도 카드에서 먼저 확인합니다.",
    "desk.pageKind.message": "고객 메시지",
    "desk.pageKind.facts": "확인된 정보",
    "desk.pageKind.payments": "결제 기록",
    "desk.pageKind.draft": "답변 초안",
    "desk.pageKind.made": "보관함 항목",
    "desk.pageKind.approval": "승인 요청",
    "desk.pageKind.member_ask": "팀 내 질문",
    "desk.pages.label": "이 작업에서 본 페이지",
    "desk.sources.label": "근거",
    "desk.sources.lines": "{n}곳 표시됨",
    "desk.sources.usedLine": "답변에 사용됨",
    "desk.sources.masked": "개인 정보 가림 처리됨",
    "desk.memberAsk.region": "팀원 간 질문",
    "desk.memberAsk.asked": "{from}이(가) {to}에게 물어봄",
    "desk.memberAsk.open": "대화 내용 보기",
    "desk.memberAsk.hide": "접기",
    "desk.memberAsk.waiting": "{to} 답변 대기 중",
    "desk.memberAsk.done": "답변 완료",
    "desk.memberAsk.failed": "답변 실패",
    "desk.memberAsk.stopped": "중지됨",
    "desk.memberAsk.notApproval": "팀원 간 메시지는 전송, 게시, 결제의 승인이 되지 않습니다.",
  },
  zh: {
    "desk.page.label": "手头页面",
    "desk.page.inHand": "{who} 正在查看",
    "desk.page.lookback": "正在回看第 {n} 步",
    "desk.page.backToNow": "回到现在",
    "desk.page.draftWriting": "正在起草",
    "desk.page.draftReady": "草稿已就绪",
    "desk.page.goal": "当前任务",
    "desk.page.stopped": "最后查看的内容",
    "desk.page.summary": "任务摘要",
    "desk.finding.starting": "{who} 正在开始处理",
    "desk.finding.waiting": "{who} 正在等你确认",
    "desk.finding.stopped": "已停止",
    "desk.finding.stoppedUnsent": "已停止，未发送任何内容",
    "desk.typed.liveHint": "新消息会在本次任务完成后由 {who} 阅读。",
    "desk.typed.liveAskToHint": "新留言会在新对话中发给 {askWho}，{who} 会先完成当前任务。",
    "desk.typed.liveQueued": "{who} 会在本次任务完成后阅读这条消息。",
    "desk.typed.liveAskToQueued": "已在新对话中发给 {askWho}，{who} 会先完成当前任务。",
    "desk.typed.nextHint": "新消息接下来会由 {who} 阅读。",
    "desk.typed.nextQueued": "{who} 接下来会阅读这条消息。",
    "desk.typed.read": "{who} 已阅读。",
    "desk.chatWorking.live": "{who} 正在处理中，现在输入的内容会在本次任务完成后阅读。",
    "desk.chatWorking.next": "{who} 正在处理中，现在输入的内容接下来会被阅读。",
    "desk.question.notApproval": "这里的回答仅用于让团队继续处理。发送、发布、付款或删除仍会先弹出卡片请你确认。",
    "desk.pageKind.message": "客户消息",
    "desk.pageKind.facts": "已确认信息",
    "desk.pageKind.payments": "已记录付款",
    "desk.pageKind.draft": "回复草稿",
    "desk.pageKind.made": "素材库内容",
    "desk.pageKind.approval": "确认请求",
    "desk.pageKind.member_ask": "团队内询问",
    "desk.pages.label": "本次任务查看的页面",
    "desk.sources.label": "依据来源",
    "desk.sources.lines": "已标记 {n} 处",
    "desk.sources.usedLine": "用于回复",
    "desk.sources.masked": "已隐藏隐私信息",
    "desk.memberAsk.region": "成员之间的询问",
    "desk.memberAsk.asked": "{from} 问了 {to}",
    "desk.memberAsk.open": "查看对话内容",
    "desk.memberAsk.hide": "收起",
    "desk.memberAsk.waiting": "等待 {to} 回复",
    "desk.memberAsk.done": "已回复",
    "desk.memberAsk.failed": "未能回复",
    "desk.memberAsk.stopped": "已停止",
    "desk.memberAsk.notApproval": "成员之间的消息绝不会代替你批准发送、发布或付款。",
  },
};

export function deskText(key: DeskKey, vars?: Record<string, string | number>, localeOverride?: Lang): string {
  const table = DESK_COPY[localeOverride ?? lang()] ?? DESK_COPY.en;
  const raw = table[key] ?? DESK_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
