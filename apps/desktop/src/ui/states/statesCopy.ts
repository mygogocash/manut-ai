// Self-contained five-locale copy map for U10 shared state primitives (StateEmpty, StateLoad, StateError, StateDown,
// StateNoRight, UpdateReady, StateCrash). Kept inside ui/states/ so shared i18n area files stay untouched during
// parallel screen waves; follows the active desktop language from src/i18n synchronously, with an optional per-call
// language override for isolated tests and crash boundaries.
import { lang, listText, type Lang } from "../../i18n";

export type StateCopyKey =
  | "empty.needs.title"
  | "empty.needs.line"
  | "empty.needs.action"
  | "empty.library.title"
  | "empty.library.line"
  | "empty.library.action"
  | "empty.memory.title"
  | "empty.memory.line"
  | "empty.memory.action"
  | "empty.payouts.title"
  | "empty.payouts.line"
  | "empty.payouts.action"
  | "empty.routines.title"
  | "empty.routines.line"
  | "empty.routines.action"
  | "empty.code.title"
  | "empty.code.line"
  | "empty.code.action"
  | "load.label"
  | "load.slow"
  | "error.title"
  | "error.body"
  | "error.retry"
  | "error.report"
  | "error.details"
  | "error.inline"
  | "error.sendAgain"
  | "error.edit"
  | "down.banner"
  | "down.title"
  | "down.since"
  | "down.subtitle"
  | "down.canTitle"
  | "down.canRead"
  | "down.canDraft"
  | "down.canLocal"
  | "down.cannotTitle"
  | "down.cannotSend"
  | "down.cannotCloud"
  | "down.retry"
  | "noRight.title"
  | "noRight.body"
  | "noRight.bodyNamed"
  | "noRight.request"
  | "noRight.requestOwner"
  | "noRight.requested"
  | "noRight.back"
  | "update.title"
  | "update.body"
  | "update.bodyWorking"
  | "update.later"
  | "update.now"
  | "update.updating"
  | "crash.title"
  | "crash.body"
  | "crash.reopen"
  | "crash.report"
  | "crash.details";

export const STATES_COPY: Record<Lang, Record<StateCopyKey, string>> = {
  en: {
    "empty.needs.title": "Nothing waiting on you",
    "empty.needs.line": "When your team wants to send, post, or pay, they will ask here.",
    "empty.needs.action": "View approved items",
    "empty.library.title": "Nothing created yet",
    "empty.library.line": "Work your team creates is saved here so you can find it later.",
    "empty.library.action": "Ask Ploy to draft a post",
    "empty.memory.title": "Nothing remembered yet",
    "empty.memory.line": "Share a price, opening hours, or a rule for your team to remember.",
    "empty.memory.action": "Tell Manut",
    "empty.payouts.title": "No payout files yet",
    "empty.payouts.line": "Add a payout file from your marketplace to see actual settlements.",
    "empty.payouts.action": "Add file",
    "empty.routines.title": "No scheduled work yet",
    "empty.routines.line": "Hand daily repeating work over to your team.",
    "empty.routines.action": "Set up first routine",
    "empty.code.title": "No projects yet",
    "empty.code.line": "Start with a simple web page.",
    "empty.code.action": "Start",
    "load.label": "Loading.",
    "load.slow": "Opening your latest work. The connection is slower than usual.",
    "error.title": "Could not complete this step",
    "error.body": "Nothing was changed or sent. You can try again.",
    "error.retry": "Try again",
    "error.report": "Tell the Manut team",
    "error.details": "Details",
    "error.inline": "Message could not be sent. Saved as a draft.",
    "error.sendAgain": "Send again",
    "error.edit": "Edit",
    "down.banner": "Manut AI is having an outage. We are working on it. Your messages are saved as drafts.",
    "down.title": "The team is paused for now",
    "down.since": "Started at {since}. We will let you know as soon as it is back.",
    "down.subtitle": "We will let you know as soon as it is back.",
    "down.canTitle": "Still available now",
    "down.canRead": "Read chats, library, and memory",
    "down.canDraft": "Write drafts to send later",
    "down.canLocal": "Use local AI on this computer to draft messages",
    "down.cannotTitle": "Unavailable right now",
    "down.cannotSend": "Send messages and approve actions",
    "down.cannotCloud": "Cloud work",
    "down.retry": "Check again",
    "noRight.title": "Only the owner can view this page",
    "noRight.body": "The owner has not enabled access to this page yet.",
    "noRight.bodyNamed": "{owner} has not enabled {area} for {viewer} yet.",
    "noRight.request": "Request access",
    "noRight.requestOwner": "Ask {owner} for access",
    "noRight.requested": "Access request sent.",
    "noRight.back": "Back to Home",
    "update.title": "Update to version {version}?",
    "update.body": "The app will restart itself. Work in progress will pause briefly and continue.",
    "update.bodyWorking": "The app will restart itself. Work from {members} will pause briefly and continue.",
    "update.later": "Later",
    "update.now": "Update now",
    "update.updating": "Updating...",
    "crash.title": "This page could not open",
    "crash.body": "Your work is saved. Nothing was sent.",
    "crash.reopen": "Reopen",
    "crash.report": "Tell the Manut team",
    "crash.details": "Details",
  },
  th: {
    "empty.needs.title": "ไม่มีอะไรรอคุณ",
    "empty.needs.line": "ถ้าทีมอยากส่ง โพสต์ หรือจ่าย จะมาถามตรงนี้",
    "empty.needs.action": "ดูที่อนุมัติไปแล้ว",
    "empty.library.title": "ยังไม่มีผลงาน",
    "empty.library.line": "ของที่ทีมทำจะมาเก็บไว้ให้หาเจอ",
    "empty.library.action": "ลองให้ Ploy ทำโพสต์",
    "empty.memory.title": "ยังไม่ได้จำอะไร",
    "empty.memory.line": "บอกราคา เวลาเปิด หรือกฎของคุณสักข้อ",
    "empty.memory.action": "บอก Manut",
    "empty.payouts.title": "ยังไม่มีไฟล์รายรับ",
    "empty.payouts.line": "ใส่ไฟล์จากแพลตฟอร์มขาย แล้วเห็นเงินเข้าจริง",
    "empty.payouts.action": "ใส่ไฟล์",
    "empty.routines.title": "ยังไม่มีงานประจำ",
    "empty.routines.line": "งานที่ทำซ้ำทุกวัน ยกให้ทีมได้",
    "empty.routines.action": "ตั้งงานแรก",
    "empty.code.title": "ยังไม่มีโปรเจกต์",
    "empty.code.line": "เริ่มจากหน้าเว็บง่ายๆ สักหน้า",
    "empty.code.action": "เริ่ม",
    "load.label": "กำลังโหลด",
    "load.slow": "กำลังเปิดงานล่าสุดของคุณ เน็ตช้ากว่าปกติ",
    "error.title": "ทำรายการนี้ไม่สำเร็จ",
    "error.body": "ยังไม่ได้แก้ไขหรือส่งอะไรออกไป ลองใหม่ได้",
    "error.retry": "ลองใหม่",
    "error.report": "บอกทีม Manut",
    "error.details": "รายละเอียด",
    "error.inline": "ส่งข้อความไม่สำเร็จ เก็บเป็นร่างไว้แล้ว",
    "error.sendAgain": "ส่งอีกครั้ง",
    "error.edit": "แก้",
    "down.banner": "Manut AI ขัดข้องอยู่ เรากำลังแก้ ข้อความของคุณเก็บเป็นร่างไว้แล้ว",
    "down.title": "ทีมพักชั่วคราว",
    "down.since": "เริ่มเมื่อ {since} จะบอกทันทีที่กลับมา",
    "down.subtitle": "จะบอกทันทีที่กลับมา",
    "down.canTitle": "ตอนนี้ยังทำได้",
    "down.canRead": "อ่านแชต ผลงาน และความจำ",
    "down.canDraft": "เขียนร่างไว้ส่งทีหลัง",
    "down.canLocal": "ใช้ AI ในเครื่องร่างข้อความ",
    "down.cannotTitle": "ยังทำไม่ได้",
    "down.cannotSend": "ส่งข้อความและอนุมัติงาน",
    "down.cannotCloud": "งานบนคลาวด์",
    "down.retry": "ตรวจอีกครั้ง",
    "noRight.title": "หน้านี้ดูได้เฉพาะเจ้าของ",
    "noRight.body": "เจ้าของยังไม่ได้เปิดสิทธิ์ให้ดูหน้านี้",
    "noRight.bodyNamed": "{area} {owner}ยังไม่ได้เปิดให้{viewer}ดู",
    "noRight.request": "ขอสิทธิ์ดูหน้านี้",
    "noRight.requestOwner": "ขอดูจาก{owner}",
    "noRight.requested": "ส่งคำขอดูหน้านี้แล้ว",
    "noRight.back": "กลับหน้าแรก",
    "update.title": "อัปเดตเป็นรุ่น {version} ไหม",
    "update.body": "ปิดแล้วเปิดใหม่ให้เอง งานที่กำลังทำจะหยุดชั่วคราวแล้วทำต่อ",
    "update.bodyWorking": "ปิดแล้วเปิดใหม่ให้เอง งานของ {members} จะหยุดชั่วคราวแล้วทำต่อ",
    "update.later": "ไว้ก่อน",
    "update.now": "อัปเดตเลย",
    "update.updating": "กำลังอัปเดต...",
    "crash.title": "หน้านี้เปิดไม่ขึ้น",
    "crash.body": "งานของคุณเก็บไว้ครบ ไม่มีอะไรถูกส่งออกไป",
    "crash.reopen": "เปิดใหม่",
    "crash.report": "บอกทีม Manut",
    "crash.details": "รายละเอียด",
  },
  ja: {
    "empty.needs.title": "確認待ちはありません",
    "empty.needs.line": "チームが送信、投稿、支払いを行う前にここで確認します。",
    "empty.needs.action": "承認済みを見る",
    "empty.library.title": "まだ作成されたものがありません",
    "empty.library.line": "チームが作った成果物はここに保存され、すぐに見つけられます。",
    "empty.library.action": "Ployに投稿案を頼む",
    "empty.memory.title": "まだ記憶していることはありません",
    "empty.memory.line": "価格や営業時間、ルールなどを1つ伝えてみてください。",
    "empty.memory.action": "Manutに伝える",
    "empty.payouts.title": "入金ファイルがまだありません",
    "empty.payouts.line": "売上ファイルを追加すると、実際の入金額を確認できます。",
    "empty.payouts.action": "ファイルを追加",
    "empty.routines.title": "定期作業がまだありません",
    "empty.routines.line": "毎日繰り返す作業をチームに任せられます。",
    "empty.routines.action": "最初の定期作業を作る",
    "empty.code.title": "プロジェクトがまだありません",
    "empty.code.line": "シンプルなWebページから始めてみましょう。",
    "empty.code.action": "始める",
    "load.label": "読み込み中。",
    "load.slow": "最新の作業を開いています。接続が普段より遅くなっています。",
    "error.title": "処理できませんでした",
    "error.body": "変更や送信は行われていません。もう一度お試しください。",
    "error.retry": "やり直す",
    "error.report": "Manutチームに知らせる",
    "error.details": "詳細",
    "error.inline": "メッセージを送信できませんでした。下書きとして保存しました。",
    "error.sendAgain": "もう一度送る",
    "error.edit": "編集",
    "down.banner": "Manut AIで障害が発生しています。復旧作業中です。メッセージは下書きとして保存されています。",
    "down.title": "チームは一時停止中です",
    "down.since": "{since} から発生しています。復旧次第お知らせします。",
    "down.subtitle": "復旧次第お知らせします。",
    "down.canTitle": "今できること",
    "down.canRead": "チャット、成果物、メモリの閲覧",
    "down.canDraft": "後で送る下書きの作成",
    "down.canLocal": "このパソコンのローカルAIで下書きを作成",
    "down.cannotTitle": "現在できないこと",
    "down.cannotSend": "メッセージの送信と作業の承認",
    "down.cannotCloud": "クラウド上の作業",
    "down.retry": "再確認する",
    "noRight.title": "このページはオーナーのみ閲覧できます",
    "noRight.body": "オーナーがまだこのページの閲覧権限を有効にしていません。",
    "noRight.bodyNamed": "{owner}はまだ{viewer}に{area}の閲覧を許可していません。",
    "noRight.request": "閲覧をリクエスト",
    "noRight.requestOwner": "{owner}に閲覧を依頼する",
    "noRight.requested": "閲覧リクエストを送信しました。",
    "noRight.back": "ホームに戻る",
    "update.title": "バージョン {version} にアップデートしますか",
    "update.body": "アプリは自動で再起動します。進行中の作業は一時停止してから再開されます。",
    "update.bodyWorking": "アプリは自動で再起動します。{members}の作業は一時停止してから再開されます。",
    "update.later": "あとで",
    "update.now": "今すぐアップデート",
    "update.updating": "アップデート中...",
    "crash.title": "このページを開けませんでした",
    "crash.body": "作業内容はすべて保存されています。何も送信されていません。",
    "crash.reopen": "開き直す",
    "crash.report": "Manutチームに知らせる",
    "crash.details": "詳細",
  },
  ko: {
    "empty.needs.title": "기다리는 항목이 없습니다",
    "empty.needs.line": "팀이 전송, 게시 또는 결제를 하려면 여기에서 먼저 물어봅니다.",
    "empty.needs.action": "승인한 항목 보기",
    "empty.library.title": "아직 만든 결과물이 없습니다",
    "empty.library.line": "팀이 만든 작업물이 여기에 모여 쉽게 찾을 수 있습니다.",
    "empty.library.action": "Ploy에게 게시물 초안 요청하기",
    "empty.memory.title": "아직 기억해 둔 내용이 없습니다",
    "empty.memory.line": "가격, 운영 시간 또는 팀이 지킬 규칙을 하나 알려 주세요.",
    "empty.memory.action": "Manut에게 알려 주기",
    "empty.payouts.title": "정산 파일이 아직 없습니다",
    "empty.payouts.line": "판매 채널 정산 파일을 넣으면 실제 입금액을 확인할 수 있습니다.",
    "empty.payouts.action": "파일 추가",
    "empty.routines.title": "예약된 작업이 아직 없습니다",
    "empty.routines.line": "매일 반복하는 일을 팀에 맡길 수 있습니다.",
    "empty.routines.action": "첫 예약 작업 만들기",
    "empty.code.title": "아직 프로젝트가 없습니다",
    "empty.code.line": "간단한 웹 페이지부터 시작해 보세요.",
    "empty.code.action": "시작",
    "load.label": "불러오는 중입니다.",
    "load.slow": "최근 작업을 여는 중입니다. 연결이 평소보다 느립니다.",
    "error.title": "작업을 완료하지 못했습니다",
    "error.body": "변경되거나 전송된 내용은 없습니다. 다시 시도할 수 있습니다.",
    "error.retry": "다시 시도",
    "error.report": "Manut 팀에 알리기",
    "error.details": "세부 정보",
    "error.inline": "메시지를 보내지 못했습니다. 초안으로 저장했습니다.",
    "error.sendAgain": "다시 보내기",
    "error.edit": "편집",
    "down.banner": "Manut AI에 장애가 발생해 복구 중입니다. 작성한 메시지는 초안으로 저장되었습니다.",
    "down.title": "팀이 잠시 멈춰 있습니다",
    "down.since": "{since}에 시작되었습니다. 복구되면 바로 알려 드립니다.",
    "down.subtitle": "복구되면 바로 알려 드립니다.",
    "down.canTitle": "지금 할 수 있는 일",
    "down.canRead": "채팅, 결과물 및 메모리 읽기",
    "down.canDraft": "나중에 보낼 초안 작성",
    "down.canLocal": "이 컴퓨터의 로컬 AI로 메시지 초안 작성",
    "down.cannotTitle": "지금 할 수 없는 일",
    "down.cannotSend": "메시지 전송 및 작업 승인",
    "down.cannotCloud": "클라우드 작업",
    "down.retry": "다시 확인",
    "noRight.title": "소유자만 볼 수 있는 페이지입니다",
    "noRight.body": "소유자가 아직 이 페이지의 열람 권한을 열지 않았습니다.",
    "noRight.bodyNamed": "{owner}님이 아직 {viewer}님에게 {area} 열람 권한을 열지 않았습니다.",
    "noRight.request": "열람 요청하기",
    "noRight.requestOwner": "{owner}님에게 열람 요청",
    "noRight.requested": "열람 요청을 보냈습니다.",
    "noRight.back": "홈으로 돌아가기",
    "update.title": "버전 {version}(으)로 업데이트할까요",
    "update.body": "앱이 자동으로 다시 시작됩니다. 진행 중인 작업은 잠시 멈췄다가 이어서 진행됩니다.",
    "update.bodyWorking": "앱이 자동으로 다시 시작됩니다. {members}의 작업은 잠시 멈췄다가 이어서 진행됩니다.",
    "update.later": "나중에",
    "update.now": "지금 업데이트",
    "update.updating": "업데이트 중...",
    "crash.title": "이 페이지를 열지 못했습니다",
    "crash.body": "작업 내용은 모두 안전하게 저장되었으며 전송된 항목은 없습니다.",
    "crash.reopen": "다시 열기",
    "crash.report": "Manut 팀에 알리기",
    "crash.details": "세부 정보",
  },
  zh: {
    "empty.needs.title": "目前没有待你确认的事项",
    "empty.needs.line": "团队要发送消息、发布内容或付款前，都会在这里先问你。",
    "empty.needs.action": "查看已批准记录",
    "empty.library.title": "还没有作品",
    "empty.library.line": "团队完成的内容都会保存在这里，方便随时查找。",
    "empty.library.action": "让 Ploy 起草一条帖子",
    "empty.memory.title": "还没有记住任何信息",
    "empty.memory.line": "告诉团队一个价格、营业时间或业务规则。",
    "empty.memory.action": "告诉 Manut",
    "empty.payouts.title": "还没有结算文件",
    "empty.payouts.line": "添加销售平台的结算文件，即可查看实际到账金额。",
    "empty.payouts.action": "添加文件",
    "empty.routines.title": "还没有定时任务",
    "empty.routines.line": "每天重复的工作可以交给团队处理。",
    "empty.routines.action": "创建第一个定时任务",
    "empty.code.title": "还没有项目",
    "empty.code.line": "先从一个简单的网页开始。",
    "empty.code.action": "开始",
    "load.label": "正在加载。",
    "load.slow": "正在打开你最近的工作，当前网络连接比平时慢。",
    "error.title": "未能完成此操作",
    "error.body": "没有修改或发送任何内容，你可以重试。",
    "error.retry": "重试",
    "error.report": "告知 Manut 团队",
    "error.details": "详细信息",
    "error.inline": "消息发送失败，已保存为草稿。",
    "error.sendAgain": "重新发送",
    "error.edit": "编辑",
    "down.banner": "Manut AI 暂时出现故障，我们正在修复。你的消息已保存为草稿。",
    "down.title": "团队暂时休息中",
    "down.since": "始于 {since}，恢复后会立即通知你。",
    "down.subtitle": "恢复后会立即通知你。",
    "down.canTitle": "现在仍可进行",
    "down.canRead": "查看聊天、作品和记忆",
    "down.canDraft": "撰写草稿以便稍后发送",
    "down.canLocal": "使用本机 AI 起草消息",
    "down.cannotTitle": "暂时无法进行",
    "down.cannotSend": "发送消息和批准操作",
    "down.cannotCloud": "云端任务",
    "down.retry": "重新检查",
    "noRight.title": "此页面仅限所有者查看",
    "noRight.body": "所有者尚未开启此页面的访问权限。",
    "noRight.bodyNamed": "{owner} 尚未向 {viewer} 开放{area}权限。",
    "noRight.request": "申请查看权限",
    "noRight.requestOwner": "向 {owner} 申请查看",
    "noRight.requested": "已发送查看申请。",
    "noRight.back": "返回首页",
    "update.title": "要更新到版本 {version} 吗",
    "update.body": "应用将自动重启，正在进行的工作会短暂暂停后继续。",
    "update.bodyWorking": "应用将自动重启，{members} 的工作会短暂暂停后继续。",
    "update.later": "稍后再说",
    "update.now": "立即更新",
    "update.updating": "正在更新...",
    "crash.title": "此页面无法打开",
    "crash.body": "你的工作已完整保存，没有任何内容被发送出去。",
    "crash.reopen": "重新打开",
    "crash.report": "告知 Manut 团队",
    "crash.details": "详细信息",
  },
};

/** Reads one localized state primitive string, filling `{slot}` placeholders without mutating shared i18n bundles. */
export function stateText(key: StateCopyKey, vars?: Readonly<Record<string, string | number>>, overrideLang?: Lang): string {
  const active = overrideLang ?? lang();
  const table = STATES_COPY[active] ?? STATES_COPY.en;
  const raw = table[key] ?? STATES_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** Formats a list of member names in the active language ("Ploy and Arm", "Ploy กับ Arm", etc.). */
export function formatMemberList(members: readonly string[], overrideLang?: Lang): string {
  const active = overrideLang ?? lang();
  if (active === "th" && members.length === 2) return `${members[0]} กับ ${members[1]}`;
  return listText([...members], active);
}
