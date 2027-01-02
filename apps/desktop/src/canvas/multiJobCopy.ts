// Self-contained five-locale copy for the multi-member rows desk (item 385d).
// Every key exists in en, th, ja, ko, and zh with identical placeholder names, everyday words,
// no em-dashes, no Thai polite particles, and Thai "แชต".
// Note (item 387b): Thai and English texts below have not been read by a native speaker yet.
import { lang, type Lang } from "../i18n";

export type MultiJobKey =
  | "mj.title"
  | "mj.region"
  | "mj.progress"
  | "mj.stopAll"
  | "mj.stopping"
  | "mj.stoppedBanner"
  | "mj.stoppedKeepAsks"
  | "mj.eachAsks"
  | "mj.openDesk"
  | "mj.openNeeds"
  | "mj.backToAll"
  | "mj.status.working"
  | "mj.status.waiting"
  | "mj.status.needsYou"
  | "mj.status.done"
  | "mj.status.failed"
  | "mj.status.blocked"
  | "mj.status.stopped"
  | "mj.stage.working"
  | "mj.stage.waiting"
  | "mj.stage.done"
  | "mj.stage.failed"
  | "mj.stage.partly"
  | "mj.stage.stopped"
  | "mj.smallPage.label"
  | "mj.smallPage.masked"
  | "mj.stopErrorFallback";

export const MULTI_JOB_COPY: Record<Lang, Record<MultiJobKey, string>> = {
  en: {
    "mj.title": "Team working together",
    "mj.region": "Team members working on one job",
    "mj.progress": "{done} of {total} parts done",
    "mj.stopAll": "Stop all",
    "mj.stopping": "Stopping...",
    "mj.stoppedBanner": "Stopped. Every running or waiting part was stopped.",
    "mj.stoppedKeepAsks": "Any request already waiting in Needs you stays open for your choice.",
    "mj.eachAsks": "Each part still asks for its own yes before anything goes out.",
    "mj.openDesk": "Open desk",
    "mj.openNeeds": "Open in Needs you",
    "mj.backToAll": "Back to all parts",
    "mj.status.working": "Working",
    "mj.status.waiting": "Waiting",
    "mj.status.needsYou": "Needs your yes",
    "mj.status.done": "Done",
    "mj.status.failed": "Could not finish",
    "mj.status.blocked": "Stopped",
    "mj.status.stopped": "Stopped",
    "mj.stage.working": "Working",
    "mj.stage.waiting": "Waiting for you",
    "mj.stage.done": "Done",
    "mj.stage.failed": "Needs a look",
    "mj.stage.partly": "Partly done",
    "mj.stage.stopped": "Stopped",
    "mj.smallPage.label": "Page in hand",
    "mj.smallPage.masked": "Private details masked",
    "mj.stopErrorFallback": "Could not stop every part. Try again.",
  },
  th: {
    "mj.title": "ทีมกำลังช่วยกันทำงานนี้",
    "mj.region": "สมาชิกทีมที่กำลังทำงานเดียวกัน",
    "mj.progress": "เสร็จแล้ว {done} จาก {total} ส่วน",
    "mj.stopAll": "หยุดทั้งหมด",
    "mj.stopping": "กำลังหยุด...",
    "mj.stoppedBanner": "หยุดแล้ว ทุกส่วนที่กำลังทำหรือรออยู่ถูกหยุดทั้งหมด",
    "mj.stoppedKeepAsks": "คำขอที่รออยู่ใน ต้องดู ยังเปิดรอการตัดสินใจของคุณอยู่",
    "mj.eachAsks": "แต่ละส่วนยังต้องขอคำยืนยันจากคุณแยกกันก่อนส่งหรือทำอะไรออกไป",
    "mj.openDesk": "เปิดโต๊ะงาน",
    "mj.openNeeds": "เปิดใน ต้องดู",
    "mj.backToAll": "กลับไปดูทุกส่วน",
    "mj.status.working": "กำลังทำ",
    "mj.status.waiting": "รอคิว",
    "mj.status.needsYou": "รอคุณยืนยัน",
    "mj.status.done": "เสร็จแล้ว",
    "mj.status.failed": "ทำไม่สำเร็จ",
    "mj.status.blocked": "หยุดไว้",
    "mj.status.stopped": "หยุดแล้ว",
    "mj.stage.working": "กำลังทำ",
    "mj.stage.waiting": "รอคุณยืนยัน",
    "mj.stage.done": "เสร็จแล้ว",
    "mj.stage.failed": "ต้องตรวจสอบ",
    "mj.stage.partly": "เสร็จบางส่วน",
    "mj.stage.stopped": "หยุดแล้ว",
    "mj.smallPage.label": "หน้าที่กำลังดูอยู่",
    "mj.smallPage.masked": "ซ่อนข้อมูลส่วนตัวไว้แล้ว",
    "mj.stopErrorFallback": "หยุดทุกส่วนไม่สำเร็จ ลองอีกครั้ง",
  },
  ja: {
    "mj.title": "チームで分担中",
    "mj.region": "1つの作業を分担するメンバー",
    "mj.progress": "{total} 件中 {done} 件完了",
    "mj.stopAll": "すべて停止",
    "mj.stopping": "停止中...",
    "mj.stoppedBanner": "停止しました。進行中または待機中の部分をすべて止めました。",
    "mj.stoppedKeepAsks": "要確認に残っている依頼は、そのままあなたの判断を待っています。",
    "mj.eachAsks": "外へ送る前に、それぞれの部分が個別に確認を求めます。",
    "mj.openDesk": "作業画面を開く",
    "mj.openNeeds": "要確認を開く",
    "mj.backToAll": "すべての担当に戻る",
    "mj.status.working": "作業中",
    "mj.status.waiting": "待機中",
    "mj.status.needsYou": "確認待ち",
    "mj.status.done": "完了",
    "mj.status.failed": "完了できませんでした",
    "mj.status.blocked": "停止しました",
    "mj.status.stopped": "停止しました",
    "mj.stage.working": "作業中",
    "mj.stage.waiting": "確認待ち",
    "mj.stage.done": "完了",
    "mj.stage.failed": "確認が必要",
    "mj.stage.partly": "一部完了",
    "mj.stage.stopped": "停止しました",
    "mj.smallPage.label": "見ているページ",
    "mj.smallPage.masked": "個人情報は伏せられています",
    "mj.stopErrorFallback": "すべての部分を停止できませんでした。もう一度試してください。",
  },
  ko: {
    "mj.title": "팀이 함께 작업 중",
    "mj.region": "한 작업을 나누어 진행하는 팀원",
    "mj.progress": "{total}개 중 {done}개 완료",
    "mj.stopAll": "모두 중지",
    "mj.stopping": "중지 중...",
    "mj.stoppedBanner": "중지됨. 진행 중이거나 대기 중인 부분을 모두 멈췄습니다.",
    "mj.stoppedKeepAsks": "확인 필요에 이미 올라온 요청은 선택을 기다리며 그대로 남아 있습니다.",
    "mj.eachAsks": "밖으로 보내기 전에 각 부분이 따로 확인을 요청합니다.",
    "mj.openDesk": "작업 화면 열기",
    "mj.openNeeds": "확인 필요에서 열기",
    "mj.backToAll": "전체 작업으로 돌아가기",
    "mj.status.working": "작업 중",
    "mj.status.waiting": "대기 중",
    "mj.status.needsYou": "확인 필요",
    "mj.status.done": "완료",
    "mj.status.failed": "완료하지 못함",
    "mj.status.blocked": "중지됨",
    "mj.status.stopped": "중지됨",
    "mj.stage.working": "작업 중",
    "mj.stage.waiting": "확인 기다리는 중",
    "mj.stage.done": "완료",
    "mj.stage.failed": "확인 필요",
    "mj.stage.partly": "일부 완료",
    "mj.stage.stopped": "중지됨",
    "mj.smallPage.label": "보고 있는 페이지",
    "mj.smallPage.masked": "개인 정보 가림 처리됨",
    "mj.stopErrorFallback": "모든 부분을 중지하지 못했습니다. 다시 시도해 주세요.",
  },
  zh: {
    "mj.title": "团队协作中",
    "mj.region": "共同处理同一任务的成员",
    "mj.progress": "已完成 {done} / {total} 项",
    "mj.stopAll": "全部停止",
    "mj.stopping": "正在停止...",
    "mj.stoppedBanner": "已停止。所有进行中或等待中的部分均已停止。",
    "mj.stoppedKeepAsks": "已在待确认中的请求仍会保留，等待你的决定。",
    "mj.eachAsks": "每一部分在发出任何内容前仍会单独请你确认。",
    "mj.openDesk": "打开工作台",
    "mj.openNeeds": "前往待确认",
    "mj.backToAll": "返回全部进度",
    "mj.status.working": "进行中",
    "mj.status.waiting": "等待中",
    "mj.status.needsYou": "等你确认",
    "mj.status.done": "已完成",
    "mj.status.failed": "未能完成",
    "mj.status.blocked": "已停止",
    "mj.status.stopped": "已停止",
    "mj.stage.working": "进行中",
    "mj.stage.waiting": "等你确认",
    "mj.stage.done": "已完成",
    "mj.stage.failed": "需要查看",
    "mj.stage.partly": "部分完成",
    "mj.stage.stopped": "已停止",
    "mj.smallPage.label": "手头页面",
    "mj.smallPage.masked": "已隐藏隐私信息",
    "mj.stopErrorFallback": "未能停止所有部分，请重试。",
  },
};

export function multiJobText(key: MultiJobKey, vars?: Record<string, string | number>, localeOverride?: Lang): string {
  const table = MULTI_JOB_COPY[localeOverride ?? lang()] ?? MULTI_JOB_COPY.en;
  const raw = table[key] ?? MULTI_JOB_COPY.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
