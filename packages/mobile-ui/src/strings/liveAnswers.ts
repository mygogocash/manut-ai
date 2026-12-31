// Five-language strings for web and phone live streamed answers, Stop/Continue controls,
// honest elapsed-time status cues, 1-slot follow-up queueing, and Quote-to-Reply
// (en, th, ja, ko, zh). Plain everyday words everywhere: zero Thai polite particles,
// zero em-dashes, zero emojis, zero dev jargon, and matching placeholders across locales.

import { composerSafetyLangOf, type ComposerSafetyLang } from "./composerSafety";

export const LIVE_ANSWERS_LOCALES = ["en", "th", "ja", "ko", "zh"] as const;
export type LiveAnswersLang = ComposerSafetyLang;

export interface LiveAnswersWords {
  readonly lang: LiveAnswersLang;
  readonly seen: string;
  readonly stop: string;
  readonly stopping: string;
  readonly continueBtn: string;
  readonly continuePrompt: string;
  readonly continueStillSaving: string;
  readonly continueOffline: string;
  readonly tryAgain: string;
  readonly connecting: string;
  readonly connectingSeconds: string;
  readonly thinking: string;
  readonly thinkingSeconds: string;
  readonly tryingAgain: string;
  readonly tryingAgainSeconds: string;
  readonly slowHint: string;
  readonly verySlowHint: string;
  readonly stopped: string;
  readonly timedOut: string;
  readonly interrupted: string;
  readonly streamError: string;
  readonly checkingSaved: string;
  readonly queueSend: string;
  readonly queuedLabel: string;
  readonly pausedLabel: string;
  readonly pausedSwapHint: string;
  readonly queuedFullHint: string;
  readonly editQueued: string;
  readonly removeQueued: string;
  readonly quote: string;
  readonly quoteReply: string;
  readonly quotedPrefix: string;
  readonly removeQuote: string;
  readonly quoteTooLong: string;
  readonly announceStart: string;
  readonly announceRetrying: string;
  readonly announceDone: string;
  readonly announceStopped: string;
  readonly announceFailed: string;
}

export const LIVE_ANSWERS_WORDS: Readonly<Record<LiveAnswersLang, LiveAnswersWords>> = {
  en: {
    lang: "en",
    seen: "Seen",
    stop: "Stop",
    stopping: "Stopping…",
    continueBtn: "Continue",
    continuePrompt: "Continue from where you stopped.",
    continueStillSaving: "Still saving. Try Continue again in a moment.",
    continueOffline: "No connection. Check your connection and try Continue again.",
    tryAgain: "Try again",
    connecting: "Connecting…",
    connectingSeconds: "Connecting · {s}s",
    thinking: "Thinking",
    thinkingSeconds: "Thinking · {s}s",
    tryingAgain: "Trying again…",
    tryingAgainSeconds: "Trying again · {s}s",
    slowHint: "Taking a little longer…",
    verySlowHint: "Still waiting. You can stop and try again.",
    stopped: "Stopped",
    timedOut: "Timed out before finishing",
    interrupted: "Stopped early because the connection dropped",
    streamError: "Could not finish the answer",
    checkingSaved: "Checking if it finished…",
    queueSend: "Queue message",
    queuedLabel: "Queued",
    pausedLabel: "Paused",
    pausedSwapHint: "Clear or send the current draft first, then edit the paused message.",
    queuedFullHint: "One message is already queued. Edit or remove it first.",
    editQueued: "Edit",
    removeQueued: "Remove",
    quote: "Quote",
    quoteReply: "Quote reply",
    quotedPrefix: "Quoted:",
    removeQuote: "Remove quote",
    quoteTooLong: "That quote and message together are too long ({max} characters at most).",
    announceStart: "Manut is answering",
    announceRetrying: "Trying again",
    announceDone: "Manut finished answering",
    announceStopped: "Answer stopped",
    announceFailed: "Could not finish answering",
  },
  th: {
    lang: "th",
    seen: "อ่านแล้ว",
    stop: "หยุด",
    stopping: "กำลังหยุด…",
    continueBtn: "ทำต่อ",
    continuePrompt: "เขียนต่อจากตรงที่หยุดไว้",
    continueStillSaving: "กำลังบันทึกคำตอบอยู่ ลองกดทำต่ออีกครั้งในอีกสักครู่",
    continueOffline: "ไม่มีการเชื่อมต่อ เช็กอินเทอร์เน็ตแล้วลองกดทำต่ออีกครั้ง",
    tryAgain: "ลองอีกครั้ง",
    connecting: "กำลังเชื่อมต่อ…",
    connectingSeconds: "กำลังเชื่อมต่อ · {s} วินาที",
    thinking: "กำลังคิด",
    thinkingSeconds: "กำลังคิด · {s} วินาที",
    tryingAgain: "กำลังลองอีกครั้ง…",
    tryingAgainSeconds: "กำลังลองอีกครั้ง · {s} วินาที",
    slowHint: "ใช้เวลานานกว่าปกตินิดหน่อย…",
    verySlowHint: "ยังรออยู่ กดหยุดแล้วลองอีกครั้งได้",
    stopped: "หยุดแล้ว",
    timedOut: "หมดเวลาก่อนคำตอบจะจบ",
    interrupted: "คำตอบหยุดกลางคันเพราะการเชื่อมต่อหลุด",
    streamError: "ตอบต่อจนจบไม่ได้",
    checkingSaved: "กำลังเช็กว่าคำตอบบันทึกแล้วหรือยัง…",
    queueSend: "ต่อคิวส่งข้อความ",
    queuedLabel: "รอคิวส่ง",
    pausedLabel: "พักไว้",
    pausedSwapHint: "ล้างหรือส่งข้อความที่พิมพ์อยู่ก่อน แล้วค่อยแก้ไขข้อความที่พักไว้",
    queuedFullHint: "มีข้อความรอคิวส่งอยู่แล้ว 1 ข้อความ แก้ไขหรือเอาออกก่อน",
    editQueued: "แก้ไข",
    removeQueued: "เอาออก",
    quote: "อ้างถึง",
    quoteReply: "อ้างถึงคำตอบนี้",
    quotedPrefix: "อ้างถึง:",
    removeQuote: "เอาข้อความที่อ้างถึงออก",
    quoteTooLong: "ข้อความที่อ้างถึงกับข้อความที่พิมพ์รวมกันยาวเกินไป (สูงสุด {max} ตัวอักษร)",
    announceStart: "Manut กำลังตอบ",
    announceRetrying: "กำลังลองอีกครั้ง",
    announceDone: "Manut ตอบเสร็จแล้ว",
    announceStopped: "หยุดคำตอบแล้ว",
    announceFailed: "ตอบไม่สำเร็จ",
  },
  ja: {
    lang: "ja",
    seen: "確認済み",
    stop: "停止",
    stopping: "停止中…",
    continueBtn: "続ける",
    continuePrompt: "止まったところから続けてください。",
    continueStillSaving: "保存中です。少ししてからもう一度「続ける」を押してください。",
    continueOffline: "接続がありません。接続を確認してから、もう一度「続ける」を押してください。",
    tryAgain: "やり直す",
    connecting: "接続中…",
    connectingSeconds: "接続中 · {s}秒",
    thinking: "考えています",
    thinkingSeconds: "考えています · {s}秒",
    tryingAgain: "もう一度試しています…",
    tryingAgainSeconds: "もう一度試しています · {s}秒",
    slowHint: "もう少し時間がかかっています…",
    verySlowHint: "まだ待っています。停止してやり直せます。",
    stopped: "停止しました",
    timedOut: "完了する前にタイムアウトしました",
    interrupted: "接続が切れたため途中で止まりました",
    streamError: "回答を最後まで完了できませんでした",
    checkingSaved: "完了したか確認しています…",
    queueSend: "送信を予約",
    queuedLabel: "送信待ち",
    pausedLabel: "保留中",
    pausedSwapHint: "入力中の下書きを送信または消去してから、保留中のメッセージを編集してください。",
    queuedFullHint: "すでに1件送信待ちです。先に編集するか外してください。",
    editQueued: "編集",
    removeQueued: "外す",
    quote: "引用",
    quoteReply: "この回答を引用",
    quotedPrefix: "引用：",
    removeQuote: "引用を外す",
    quoteTooLong: "引用とメッセージを合わせると長すぎます（最大 {max} 文字）。",
    announceStart: "Manut が回答しています",
    announceRetrying: "もう一度試しています",
    announceDone: "Manut の回答が終わりました",
    announceStopped: "回答を停止しました",
    announceFailed: "回答を完了できませんでした",
  },
  ko: {
    lang: "ko",
    seen: "확인됨",
    stop: "중지",
    stopping: "중지하는 중…",
    continueBtn: "계속하기",
    continuePrompt: "멈춘 부분부터 이어서 답해 주세요.",
    continueStillSaving: "아직 저장하는 중이에요. 잠시 후 계속하기를 다시 눌러 주세요.",
    continueOffline: "연결되어 있지 않아요. 인터넷 연결을 확인한 뒤 계속하기를 다시 눌러 주세요.",
    tryAgain: "다시 시도",
    connecting: "연결하는 중…",
    connectingSeconds: "연결 중 · {s}초",
    thinking: "생각하는 중",
    thinkingSeconds: "생각 중 · {s}초",
    tryingAgain: "다시 시도하는 중…",
    tryingAgainSeconds: "다시 시도 중 · {s}초",
    slowHint: "조금 더 걸리고 있어요…",
    verySlowHint: "계속 기다리고 있어요. 중지하고 다시 시도할 수 있어요.",
    stopped: "중지됨",
    timedOut: "답변이 끝나기 전에 시간이 초과되었어요",
    interrupted: "연결이 끊겨 중간에 멈췄어요",
    streamError: "답변을 끝까지 완료하지 못했어요",
    checkingSaved: "완료되었는지 확인하는 중…",
    queueSend: "메시지 예약",
    queuedLabel: "대기 중",
    pausedLabel: "보류됨",
    pausedSwapHint: "작성 중인 내용을 먼저 보내거나 지운 뒤 보류된 메시지를 수정해 주세요.",
    queuedFullHint: "이미 1개의 메시지가 대기 중이에요. 먼저 수정하거나 제거해 주세요.",
    editQueued: "수정",
    removeQueued: "제거",
    quote: "인용",
    quoteReply: "이 답변 인용",
    quotedPrefix: "인용:",
    removeQuote: "인용 제거",
    quoteTooLong: "인용과 메시지를 합친 길이가 너무 길어요(최대 {max}자).",
    announceStart: "Manut가 답변하는 중이에요",
    announceRetrying: "다시 시도하는 중이에요",
    announceDone: "Manut의 답변이 끝났어요",
    announceStopped: "답변이 중지되었어요",
    announceFailed: "답변을 완료하지 못했어요",
  },
  zh: {
    lang: "zh",
    seen: "已读",
    stop: "停止",
    stopping: "正在停止…",
    continueBtn: "继续",
    continuePrompt: "请从刚才停下的地方继续。",
    continueStillSaving: "还在保存中，请稍后再点一次继续。",
    continueOffline: "没有网络连接。请检查网络后再点一次继续。",
    tryAgain: "重试",
    connecting: "正在连接…",
    connectingSeconds: "正在连接 · {s}秒",
    thinking: "正在思考",
    thinkingSeconds: "正在思考 · {s}秒",
    tryingAgain: "正在重试…",
    tryingAgainSeconds: "正在重试 · {s}秒",
    slowHint: "比平时多花了一点时间…",
    verySlowHint: "仍在等待，你可以停止后再重试。",
    stopped: "已停止",
    timedOut: "回答完成前已超时",
    interrupted: "连接中断，回答提前停止",
    streamError: "未能完成这次回答",
    checkingSaved: "正在检查是否已完成…",
    queueSend: "加入待发队列",
    queuedLabel: "待发送",
    pausedLabel: "已暂停",
    pausedSwapHint: "请先发送或清空当前草稿，再编辑已暂停的消息。",
    queuedFullHint: "已有 1 条消息在排队，请先编辑或移除。",
    editQueued: "编辑",
    removeQueued: "移除",
    quote: "引用",
    quoteReply: "引用这条回复",
    quotedPrefix: "引用：",
    removeQuote: "移除引用",
    quoteTooLong: "引用和消息合起来太长（最多 {max} 个字符）。",
    announceStart: "Manut 正在回复",
    announceRetrying: "正在重试",
    announceDone: "Manut 已回复完成",
    announceStopped: "已停止回复",
    announceFailed: "未能完成回复",
  },
};

export function liveAnswersLangOf(locale?: string | null): LiveAnswersLang {
  return composerSafetyLangOf(locale);
}

export function liveAnswersWordsFor(locale?: string | null): LiveAnswersWords {
  return LIVE_ANSWERS_WORDS[liveAnswersLangOf(locale)];
}

/** Maps a persisted incomplete `stopReason` (or terminal stream outcome) to its localized user-facing note, or null when complete. */
export function stopReasonNoteFor(words: LiveAnswersWords, stopReason?: string | null): string | null {
  switch (stopReason) {
    case "stopped":
      return words.stopped;
    case "stream_timeout":
      return words.timedOut;
    case "cut":
      return words.interrupted;
    case "stream_error":
    case "error":
      return words.streamError;
    default:
      return null;
  }
}
