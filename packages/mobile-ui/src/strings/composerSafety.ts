// Five-language strings for web and phone composer draft safety, long-paste collapse,
// rate-limit reset times, and model attribution (en, th, ja, ko, zh).
// Kept inside `@manut/mobile-ui` so web `/app/` and the phone app share exact key and
// placeholder parity without crossing package boundaries. Plain words everywhere:
// zero Thai polite particles, zero shop words, zero em-dashes, zero emojis, zero dev jargon.

export const COMPOSER_SAFETY_LOCALES = ["en", "th", "ja", "ko", "zh"] as const;
export type ComposerSafetyLang = (typeof COMPOSER_SAFETY_LOCALES)[number];

export interface ComposerSafetyWords {
  readonly lang: ComposerSafetyLang;
  readonly reattachNote: string;
  readonly dismissNote: string;
  readonly rateLimitedAt: string;
  readonly whenToday: string;
  readonly whenTomorrow: string;
  readonly whenOn: string;
  readonly pastedText: string;
  readonly pastedTextNumbered: string;
  readonly chars: string;
  readonly removePasted: string;
  readonly pasteTooLong: string;
  readonly pasteBinary: string;
  readonly pasteWithFile: string;
  readonly answeredByModel: string;
}

export const COMPOSER_SAFETY_WORDS: Readonly<Record<ComposerSafetyLang, ComposerSafetyWords>> = {
  en: {
    lang: "en",
    reattachNote: "Your attached file wasn't kept. Add it again before sending.",
    dismissNote: "Dismiss",
    rateLimitedAt: "That's a lot of messages this hour. Try again at {when}.",
    whenToday: "{clock} today",
    whenTomorrow: "{clock} tomorrow",
    whenOn: "{clock} on {date}",
    pastedText: "pasted text",
    pastedTextNumbered: "pasted text ({n})",
    chars: "{count} characters",
    removePasted: "Remove {name}",
    pasteTooLong: "That pasted text is too long ({max} characters at most). Nothing was cut off. Send it in smaller parts.",
    pasteBinary: "Only plain text can be pasted here.",
    pasteWithFile: "A file is already attached. Remove it or send it first before pasting a long block.",
    answeredByModel: "Answered by {model}",
  },
  th: {
    lang: "th",
    reattachNote: "ไฟล์ที่แนบไม่ได้ถูกเก็บไว้ แนบใหม่อีกครั้งก่อนส่ง",
    dismissNote: "ปิด",
    rateLimitedAt: "ชั่วโมงนี้ส่งข้อความเยอะแล้ว ลองอีกครั้งตอน {when}",
    whenToday: "{clock} วันนี้",
    whenTomorrow: "{clock} พรุ่งนี้",
    whenOn: "{clock} วันที่ {date}",
    pastedText: "ข้อความที่วาง",
    pastedTextNumbered: "ข้อความที่วาง ({n})",
    chars: "{count} ตัวอักษร",
    removePasted: "เอา {name} ออก",
    pasteTooLong: "ข้อความที่วางยาวเกินไป (สูงสุด {max} ตัวอักษร) ระบบไม่ได้ตัดข้อความออก ลองแบ่งส่งทีละส่วน",
    pasteBinary: "วางได้เฉพาะข้อความธรรมดาเท่านั้น",
    pasteWithFile: "แนบไฟล์อยู่แล้ว เอาไฟล์ออกหรือส่งไฟล์ก่อนวางข้อความยาว",
    answeredByModel: "ตอบโดย {model}",
  },
  ja: {
    lang: "ja",
    reattachNote: "添付したファイルは保持されませんでした。送る前にもう一度添付してください。",
    dismissNote: "閉じる",
    rateLimitedAt: "この1時間の送信回数が上限に達しました。{when} にやり直してください。",
    whenToday: "今日 {clock}",
    whenTomorrow: "明日 {clock}",
    whenOn: "{date} {clock}",
    pastedText: "貼り付けたテキスト",
    pastedTextNumbered: "貼り付けたテキスト ({n})",
    chars: "{count} 文字",
    removePasted: "{name} を外す",
    pasteTooLong: "貼り付けたテキストが長すぎます（最大 {max} 文字）。途中で切らずに残しています。分けて送ってください。",
    pasteBinary: "ここにはテキストのみ貼り付けられます。",
    pasteWithFile: "ファイルがすでに添付されています。長いテキストを貼る前に外すか送信してください。",
    answeredByModel: "{model} による回答",
  },
  ko: {
    lang: "ko",
    reattachNote: "첨부한 파일은 유지되지 않았어요. 보내기 전에 다시 첨부해 주세요.",
    dismissNote: "닫기",
    rateLimitedAt: "이번 시간 메시지 한도에 도달했어요. {when}에 다시 시도해 주세요.",
    whenToday: "오늘 {clock}",
    whenTomorrow: "내일 {clock}",
    whenOn: "{date} {clock}",
    pastedText: "붙여넣은 텍스트",
    pastedTextNumbered: "붙여넣은 텍스트 ({n})",
    chars: "{count}자",
    removePasted: "{name} 제거",
    pasteTooLong: "붙여넣은 내용이 너무 길어요(최대 {max}자). 잘라내지 않았으니 나누어 보내 주세요.",
    pasteBinary: "여기에는 일반 텍스트만 붙여넣을 수 있어요.",
    pasteWithFile: "이미 파일이 첨부되어 있어요. 긴 내용을 붙여넣기 전에 먼저 보내거나 제거해 주세요.",
    answeredByModel: "{model}의 답변",
  },
  zh: {
    lang: "zh",
    reattachNote: "之前附加的文件没有保留，发送前请重新添加。",
    dismissNote: "关闭",
    rateLimitedAt: "这一小时的消息次数已达上限，请在 {when} 后再试。",
    whenToday: "今天 {clock}",
    whenTomorrow: "明天 {clock}",
    whenOn: "{date} {clock}",
    pastedText: "粘贴的文本",
    pastedTextNumbered: "粘贴的文本 ({n})",
    chars: "{count} 个字符",
    removePasted: "移除 {name}",
    pasteTooLong: "粘贴的内容太长（最多 {max} 个字符），没有被截断，请分段发送。",
    pasteBinary: "这里只能粘贴纯文本。",
    pasteWithFile: "已附加一个文件，请先发送或移除后再粘贴长文本。",
    answeredByModel: "由 {model} 回复",
  },
};

/** Resolves a BCP 47 locale tag (such as "th-TH", "ja", "ko-KR", "zh-Hans", "en-GB") to one of the five supported languages. */
export function composerSafetyLangOf(locale?: string | null): ComposerSafetyLang {
  const tag = (locale ?? "").trim().toLowerCase();
  if (tag === "th" || tag.startsWith("th-") || tag.startsWith("th_")) return "th";
  if (tag === "ja" || tag.startsWith("ja-") || tag.startsWith("ja_")) return "ja";
  if (tag === "ko" || tag.startsWith("ko-") || tag.startsWith("ko_")) return "ko";
  if (tag === "zh" || tag.startsWith("zh-") || tag.startsWith("zh_")) return "zh";
  return "en";
}

export function composerSafetyWordsFor(locale?: string | null): ComposerSafetyWords {
  return COMPOSER_SAFETY_WORDS[composerSafetyLangOf(locale)];
}
