// Self-contained five-locale copy for remaining jobs from a multi-job chat message (item 383k).
// Every key exists in en, th, ja, ko, and zh with identical placeholder names, everyday words,
// no em-dashes, no Thai polite particles, Thai "แชต", and localized My team names.
// Note (item 387b): Thai and English texts below have not been read by a native speaker yet.
import { lang, type Lang } from "../i18n";

export type RemainingJobsKey =
  | "rj.region"
  | "rj.titleStarted"
  | "rj.titleNone"
  | "rj.leadStarted"
  | "rj.leadNone"
  | "rj.kind.reply"
  | "rj.kind.replyTo"
  | "rj.kind.post"
  | "rj.kind.page"
  | "rj.kind.prices"
  | "rj.kind.summary"
  | "rj.kind.books"
  | "rj.status.waiting"
  | "rj.status.member_paused"
  | "rj.status.member_off"
  | "rj.status.never"
  | "rj.status.customer_not_found"
  | "rj.status.customer_ambiguous"
  | "rj.start"
  | "rj.starting"
  | "rj.lockedOther"
  | "rj.dismiss"
  | "rj.boundary"
  | "rj.never"
  | "rj.startError";

export const REMAINING_JOBS_COPY: Record<Lang, Record<RemainingJobsKey, string>> = {
  en: {
    "rj.region": "Remaining jobs from your message",
    "rj.titleStarted": "Started 1 job, {n} left from your message",
    "rj.titleNone": "Nothing started from that message",
    "rj.leadStarted": "Nothing extra starts until you say yes.",
    "rj.leadNone": "Here is why each part could not start yet.",
    "rj.kind.reply": "Reply to a customer",
    "rj.kind.replyTo": "Reply to {name}",
    "rj.kind.post": "Write a post",
    "rj.kind.page": "Write a page",
    "rj.kind.prices": "Make a price list",
    "rj.kind.summary": "Sum up yesterday's sales",
    "rj.kind.books": "Update the books",
    "rj.status.waiting": "Waiting for your yes ({who})",
    "rj.status.member_paused": "{who} is paused right now",
    "rj.status.member_off": "{who} is not on your team",
    "rj.status.never": "Turned off for {who} in My team",
    "rj.status.customer_not_found": "No matching customer found on LINE",
    "rj.status.customer_ambiguous": "More than one LINE customer matched; name them in a new message",
    "rj.start": "Start this",
    "rj.starting": "Starting...",
    "rj.lockedOther": "Check or retry the unconfirmed job first",
    "rj.dismiss": "Done",
    "rj.boundary": "Each button starts one job at a time. Sending or posting still asks for your yes.",
    "rj.never": "{who} is turned off for this kind of work. Change it in My team.",
    "rj.startError": "Could not start this part. Try again.",
  },
  th: {
    "rj.region": "งานที่เหลือจากข้อความของคุณ",
    "rj.titleStarted": "เริ่มแล้ว 1 งาน เหลืออีก {n} งานจากข้อความนี้",
    "rj.titleNone": "ยังไม่ได้เริ่มงานใดจากข้อความนี้",
    "rj.leadStarted": "จะไม่เริ่มงานอื่นเพิ่มจนกว่าคุณจะกดยืนยัน",
    "rj.leadNone": "สาเหตุที่แต่ละงานยังเริ่มไม่ได้",
    "rj.kind.reply": "ตอบลูกค้า",
    "rj.kind.replyTo": "ตอบ {name}",
    "rj.kind.post": "เขียนโพสต์",
    "rj.kind.page": "เขียนหน้าเอกสาร",
    "rj.kind.prices": "ทำรายการราคา",
    "rj.kind.summary": "สรุปยอดขายเมื่อวาน",
    "rj.kind.books": "อัปเดตบัญชี",
    "rj.status.waiting": "รอคุณกดเริ่ม ({who})",
    "rj.status.member_paused": "{who} ถูกพักไว้ตอนนี้",
    "rj.status.member_off": "{who} ไม่ได้อยู่ในทีมของคุณ",
    "rj.status.never": "ปิดสิทธิ์งานนี้ของ {who} ไว้ในทีมของฉัน",
    "rj.status.customer_not_found": "ไม่พบลูกค้าที่ตรงกันบน LINE",
    "rj.status.customer_ambiguous": "พบลูกค้าบน LINE มากกว่าหนึ่งคน ลองส่งข้อความใหม่พร้อมระบุชื่อลูกค้า",
    "rj.start": "เริ่มงานนี้",
    "rj.starting": "กำลังเริ่ม...",
    "rj.lockedOther": "ตรวจสอบหรือลองเริ่มงานที่ยังไม่ยืนยันก่อน",
    "rj.dismiss": "ปิด",
    "rj.boundary": "แต่ละปุ่มเริ่มงานทีละงาน การส่งหรือโพสต์จริงจะขอคำยืนยันจากคุณเสมอ",
    "rj.never": "ปิดสิทธิ์งานนี้ของ {who} ไว้ เปลี่ยนได้ที่ทีมของฉัน",
    "rj.startError": "เริ่มงานนี้ไม่สำเร็จ ลองอีกครั้ง",
  },
  ja: {
    "rj.region": "メッセージに残っている仕事",
    "rj.titleStarted": "1件開始しました。残り{n}件あります",
    "rj.titleNone": "このメッセージから仕事を開始できませんでした",
    "rj.leadStarted": "あなたが選ぶまで次の仕事は始まりません。",
    "rj.leadNone": "それぞれ開始できなかった理由です。",
    "rj.kind.reply": "お客様へ返信する",
    "rj.kind.replyTo": "{name} へ返信する",
    "rj.kind.post": "投稿を書く",
    "rj.kind.page": "ページを書く",
    "rj.kind.prices": "価格表を作る",
    "rj.kind.summary": "昨日の売上をまとめる",
    "rj.kind.books": "帳簿を更新する",
    "rj.status.waiting": "開始の確認待ち ({who})",
    "rj.status.member_paused": "{who} は現在一時停止中です",
    "rj.status.member_off": "{who} はチームにいません",
    "rj.status.never": "マイチームで {who} の権限がオフになっています",
    "rj.status.customer_not_found": "LINE で該当するお客様が見つかりませんでした",
    "rj.status.customer_ambiguous": "LINE で複数のお客様が一致しました。新しいメッセージで指定してください",
    "rj.start": "これを開始",
    "rj.starting": "開始中...",
    "rj.lockedOther": "未確認の仕事を先に確認または再試行してください",
    "rj.dismiss": "閉じる",
    "rj.boundary": "ボタンごとに1件ずつ開始します。送信や投稿の前には必ず確認を求めます。",
    "rj.never": "{who} のこの仕事の権限がオフです。マイチームで変更できます。",
    "rj.startError": "この仕事を開始できませんでした。もう一度試してください。",
  },
  ko: {
    "rj.region": "메시지에 남은 일",
    "rj.titleStarted": "1개 시작함, 메시지에 {n}개 남음",
    "rj.titleNone": "이 메시지에서 시작한 일이 없습니다",
    "rj.leadStarted": "직접 누르기 전에는 다른 일을 시작하지 않습니다.",
    "rj.leadNone": "각 항목이 시작되지 않은 이유입니다.",
    "rj.kind.reply": "고객에게 답장하기",
    "rj.kind.replyTo": "{name}에게 답장하기",
    "rj.kind.post": "게시글 쓰기",
    "rj.kind.page": "문서 쓰기",
    "rj.kind.prices": "가격표 만들기",
    "rj.kind.summary": "어제 매출 정리하기",
    "rj.kind.books": "장부 업데이트하기",
    "rj.status.waiting": "시작 확인 대기 중 ({who})",
    "rj.status.member_paused": "{who}이(가) 지금 일시 중지되어 있습니다",
    "rj.status.member_off": "{who}이(가) 팀에 없습니다",
    "rj.status.never": "내 팀에서 {who}의 권한이 꺼져 있습니다",
    "rj.status.customer_not_found": "LINE에서 일치하는 고객을 찾지 못했습니다",
    "rj.status.customer_ambiguous": "LINE에서 여러 고객이 일치합니다. 새 메시지로 대상을 지정해 주세요",
    "rj.start": "이 일 시작",
    "rj.starting": "시작 중...",
    "rj.lockedOther": "확인되지 않은 일을 먼저 확인하거나 다시 시도하세요",
    "rj.dismiss": "닫기",
    "rj.boundary": "버튼마다 한 번에 하나의 일만 시작합니다. 실제 전송이나 게시는 항상 다시 확인을 요청합니다.",
    "rj.never": "{who}의 이 작업 권한이 꺼져 있습니다. 내 팀에서 바꿀 수 있습니다.",
    "rj.startError": "이 일을 시작하지 못했습니다. 다시 시도해 주세요.",
  },
  zh: {
    "rj.region": "消息中剩余的任务",
    "rj.titleStarted": "已开始 1 项，消息中还有 {n} 项",
    "rj.titleNone": "未能从这条消息开始任何任务",
    "rj.leadStarted": "在你确认之前，不会额外开始其他任务。",
    "rj.leadNone": "以下是各项未能开始的原因。",
    "rj.kind.reply": "回复客户",
    "rj.kind.replyTo": "回复 {name}",
    "rj.kind.post": "撰写帖子",
    "rj.kind.page": "撰写页面",
    "rj.kind.prices": "制作价目表",
    "rj.kind.summary": "汇总昨日销售",
    "rj.kind.books": "更新账目",
    "rj.status.waiting": "等待你确认开始 ({who})",
    "rj.status.member_paused": "{who} 目前已暂停",
    "rj.status.member_off": "{who} 不在你的团队中",
    "rj.status.never": "已在我的团队中关闭 {who} 的此项权限",
    "rj.status.customer_not_found": "在 LINE 上未找到匹配的客户",
    "rj.status.customer_ambiguous": "LINE 上匹配到多位客户，请发一条新消息指定客户",
    "rj.start": "开始这项",
    "rj.starting": "正在开始...",
    "rj.lockedOther": "请先检查或重试未确认的任务",
    "rj.dismiss": "关闭",
    "rj.boundary": "每个按钮每次只开始一项任务。发送或发布前仍会请你确认。",
    "rj.never": "{who} 的此项工作权限已关闭，可在我的团队中更改。",
    "rj.startError": "无法开始这项任务，请重试。",
  },
};

export function remainingJobsText(
  key: RemainingJobsKey,
  vars?: Record<string, string | number>,
  localeOverride?: Lang,
): string {
  const table = REMAINING_JOBS_COPY[localeOverride ?? lang()] ?? REMAINING_JOBS_COPY.en;
  const raw = table[key] ?? REMAINING_JOBS_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
