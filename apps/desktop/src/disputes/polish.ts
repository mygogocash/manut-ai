// Optional "Improve the wording" flow through the person's own AI key (item 391, S5 final commit).
//
// Rules:
// - Uses the existing `OwnKeyHost` road as it stands (zero edits to `own_key.rs` or `ownKey.ts`), never Manut's servers.
// - Sends ONLY the ticked fact sentences to the model (never file lines, never files, never order numbers, notes, or
//   names), and re-appends the deterministic attached-file lines unchanged after validation so file metadata numbers
//   can never be repurposed into invented facts.
// - Requires every numeric fact phrase (e.g. "น้ำหนักพัสดุตอนจัดส่ง 520 กรัม") to survive verbatim so weights or
//   counts can never be swapped.
// - Rejects any reply containing any extra digit (across all Unicode decimal scripts), Thai/English/CJK spelled-out
//   number word (using `Intl.Segmenter("th")` for whole-word Thai matching), calendar/date/relative-day word, HTML
//   markup, URL, Thai polite particle, accusatory word, or AI refusal preamble.
// - Hidden whenever no own key is configured or no facts are ticked.
import {
  aiChoice,
  PROVIDERS,
  validKeyStatus,
  type KeyEvent,
  type KeyFailure,
  type OwnKeyHost,
  type Provider,
} from "../runtime/ownKey";
import { sanitizeOrderSlug } from "./evidence";

const THAI_NUMBER_WORDS = new Set<string>([
  "ศูนย์",
  "หนึ่ง",
  "เอ็ด",
  "สอง",
  "ยี่",
  "สาม",
  "สี่",
  "ห้า",
  "หก",
  "เจ็ด",
  "แปด",
  "เก้า",
  "สิบ",
  "ร้อย",
  "พัน",
  "หมื่น",
  "แสน",
  "ล้าน",
]);

const ENGLISH_NUMBER_RE =
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/i;

const CJK_NUMBER_RE = /[零〇一二三四五六七八九十百千万億萬]/;

/** Calendar, month, weekday, and relative-time words (all NFC-normalized; never NFKC so Thai sara am does not split). */
const THAI_CALENDAR_WORDS: readonly string[] = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค.",
  "พ.ศ.",
  "ค.ศ.",
  "วันที่",
  "วันจันทร์",
  "วันอังคาร",
  "วันพุธ",
  "วันพฤหัสบดี",
  "วันพฤหัส",
  "วันศุกร์",
  "วันเสาร์",
  "วันอาทิตย์",
  "เมื่อวาน",
  "วานนี้",
  "วันนี้",
  "พรุ่งนี้",
  "เมื่อคืน",
  "คืนนี้",
  "เดือนที่แล้ว",
  "เดือนก่อน",
  "สัปดาห์ที่แล้ว",
  "อาทิตย์ที่แล้ว",
  "ปีที่แล้ว",
  "เมื่อกี้",
  "ชั่วโมง",
  "นาที",
  "วินาที",
].map((w) => w.normalize("NFC"));

const ENGLISH_CALENDAR_RE =
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|monday|tuesday|wednesday|thursday|friday|saturday|sunday|yesterday|today|tomorrow|tonight|last\s+week|last\s+month|last\s+year)\b/i;

const DATE_SEP_RE = /\b\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{1,4})?\b/;
const URL_OR_LINK_RE = /https?:\/\/|\bwww\.|\[[^\]]+\]\([^)]+\)/i;
// Avoid RegExp lookbehind (`(?<!...)`) for macOS 11 WebKit compatibility (`bundleCompatibility.test.ts`).
const POLITE_PARTICLE_RE = /นะ?ค่ะ|นะคะ|ครับ|ค่ะ|(?:^|[^ก-๛])คะ(?![ก-๛])/;
const ACCUSATORY_RE = /โกง|หลอกลวง|มิจฉาชีพ|ขโมย|ทุจริต|ต้มตุ๋น|ปลอมแปลง|\b(?:fraud|scam|scammer|thief|liar)\b/i;
const REFUSAL_PREAMBLE_RE = /ขออภัย|ไม่สามารถช่วย|ไม่สามารถดำเนินการ|as an ai|i cannot|i'm sorry|sorry,\s*i/i;

const MAX_REPLY_CHARS = 4000;

let thaiSegmenter: Intl.Segmenter | null = null;
function segmentThaiWords(text: string): string[] {
  if (!thaiSegmenter && typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    thaiSegmenter = new Intl.Segmenter("th", { granularity: "word" });
  }
  if (!thaiSegmenter) return text.split(/\s+/);
  const words: string[] = [];
  for (const seg of thaiSegmenter.segment(text)) {
    if (seg.isWordLike) words.push(seg.segment);
  }
  return words;
}

/** Pick which saved own-key provider to use (honoring `aiChoice().provider` first), or `null` if none is saved. */
export function resolveOwnKeyProvider(
  status: unknown,
  preferred: Provider = aiChoice().provider,
): Provider | null {
  if (!validKeyStatus(status)) return null;
  if (status[preferred]) return preferred;
  return PROVIDERS.find((p) => status[p]) ?? null;
}

/**
 * Extract the exact numeric fact clauses that must survive verbatim in the model's rewrite so sent/returned weights
 * or expected/received item counts can never be swapped or reassigned.
 */
export function requiredNumericPhrases(factSentences: readonly string[]): string[] {
  const out: string[] = [];
  const clausePatterns = [
    /น้ำหนักพัสดุตอนจัดส่ง\s+\d+\s+กรัม/g,
    /น้ำหนักพัสดุที่ได้รับคืน\s+\d+\s+กรัม/g,
    /น้ำหนักพัสดุขณะจัดส่งอยู่ที่\s+\d+\s+กรัม/g,
    /พบสินค้า\s+\d+\s+ชิ้น/g,
    /จัดส่งไป\s+\d+\s+ชิ้น/g,
    /บรรจุสินค้าครบ\s+\d+\s+ชิ้น/g,
  ];
  for (const line of factSentences) {
    const nfc = line.normalize("NFC");
    for (const pat of clausePatterns) {
      for (const m of nfc.matchAll(pat)) {
        out.push(m[0]);
      }
    }
  }
  return out;
}

function asciiNumberMultiset(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of text.match(/\d+(?:[.,]\d+)*/g) ?? []) {
    counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  return counts;
}

export type PolishValidationResult =
  | { ok: true; text: string }
  | {
      ok: false;
      reason: "empty" | "too_long" | "invented_number_or_date" | "unsafe_markup" | "unsafe_content" | "unusable_reply";
    };

/**
 * Validate a model's rewritten Thai fact sentences strictly against `factSentences` alone (never file metadata).
 * Rejects the entire answer if it invents/swaps/drops any numeric fact, introduces any non-ASCII or spelled-out
 * number word, introduces any date/calendar word, includes HTML/links/polite particles/accusations, or looks like
 * a refusal or truncated stub.
 */
export function validatePolishedStatement(
  factSentences: readonly string[],
  replyRaw: string,
): PolishValidationResult {
  const reply = replyRaw.normalize("NFC").trim();
  if (!reply) return { ok: false, reason: "empty" };
  if ([...reply].length > MAX_REPLY_CHARS) return { ok: false, reason: "too_long" };
  if (/<\/?[a-z][^>]*>/i.test(reply)) return { ok: false, reason: "unsafe_markup" };
  if (URL_OR_LINK_RE.test(reply) || POLITE_PARTICLE_RE.test(reply) || ACCUSATORY_RE.test(reply)) {
    return { ok: false, reason: "unsafe_content" };
  }
  if (REFUSAL_PREAMBLE_RE.test(reply)) {
    return { ok: false, reason: "unusable_reply" };
  }
  const sourceJoined = factSentences.map((s) => s.normalize("NFC")).join("\n");
  if (([...sourceJoined].length >= 25 && [...reply].length < 15) || /(\.\.\.|…)$/.test(reply)) {
    return { ok: false, reason: "unusable_reply" };
  }

  // 1. Refuse ANY non-ASCII decimal digit (Thai, Lao, Arabic-Indic, full-width, etc.) and CJK/English number words.
  for (const m of reply.match(/\p{Nd}/gu) ?? []) {
    if (m < "0" || m > "9") {
      return { ok: false, reason: "invented_number_or_date" };
    }
  }
  if (CJK_NUMBER_RE.test(reply) || ENGLISH_NUMBER_RE.test(reply)) {
    return { ok: false, reason: "invented_number_or_date" };
  }

  // 2. Refuse any Thai spelled-out number word not present as a whole word in the source facts.
  const sourceWords = new Set(segmentThaiWords(sourceJoined));
  for (const word of segmentThaiWords(reply)) {
    if (THAI_NUMBER_WORDS.has(word) && !sourceWords.has(word)) {
      return { ok: false, reason: "invented_number_or_date" };
    }
  }

  // 3. Verify exact ASCII number tokens: reply may not invent any number OR repeat a number more times than facts do.
  const allowedCounts = asciiNumberMultiset(sourceJoined);
  const replyCounts = asciiNumberMultiset(reply);
  for (const [num, count] of replyCounts) {
    if (count > (allowedCounts.get(num) ?? 0)) {
      return { ok: false, reason: "invented_number_or_date" };
    }
  }

  // 4. Every required numeric phrase from the ticked facts must survive verbatim (prevents swapping sent/received).
  for (const phrase of requiredNumericPhrases(factSentences)) {
    if (!reply.includes(phrase)) {
      return { ok: false, reason: "invented_number_or_date" };
    }
  }

  // 5. Refuse any calendar, month, weekday, relative-day word, or numeric date separator not present in facts.
  if (DATE_SEP_RE.test(reply) && !DATE_SEP_RE.test(sourceJoined)) {
    return { ok: false, reason: "invented_number_or_date" };
  }
  if (ENGLISH_CALENDAR_RE.test(reply) && !ENGLISH_CALENDAR_RE.test(sourceJoined)) {
    return { ok: false, reason: "invented_number_or_date" };
  }
  for (const word of THAI_CALENDAR_WORDS) {
    if (reply.includes(word) && !sourceJoined.includes(word)) {
      return { ok: false, reason: "invented_number_or_date" };
    }
  }

  return { ok: true, text: reply };
}

export interface PolishPromptPayload {
  system: string;
  userText: string;
  factSentences: readonly string[];
}

const POLISH_SYSTEM_PROMPT = [
  "You rewrite a Thai marketplace return-dispute statement so it reads clearly and concisely.",
  "Rules you must strictly obey:",
  "1. Use ONLY the ticked facts provided by the seller. Do not mention file counts, file sizes, or dates.",
  "2. Keep every weight or item-count phrase word for word. Do NOT add, guess, spell out, or change ANY number or date.",
  "3. Do NOT accuse anyone or add emotional or defamatory language. Describe only what was observed.",
  "4. Write natural Thai without polite particles (no ค่ะ, คะ, ครับ) and without links or HTML.",
  "5. Return ONLY the rewritten Thai sentences as plain text, with no markdown, preamble, or commentary.",
].join("\n");

/**
 * Build the exact payload sent to `OwnKeyHost.ownKeyChat`.
 * Sends ONLY the ticked fact sentences (never file lines, never files, never order numbers, notes, or names).
 * Also performs a defense-in-depth check that `orderNumberToExclude` does not appear in the outgoing payload.
 */
export function buildPolishPayload(
  factSentences: readonly string[],
  orderNumberToExclude?: string,
): PolishPromptPayload {
  if (factSentences.length === 0) {
    throw new Error("no_facts_to_polish");
  }
  const factBlock = factSentences.map((s) => `- ${s}`).join("\n");
  const userText = `ข้อเท็จจริงที่ผู้ขายยืนยัน:\n${factBlock}`;

  if (orderNumberToExclude) {
    const trimmed = orderNumberToExclude.trim();
    const slug = sanitizeOrderSlug(trimmed);
    if (trimmed.length >= 4 && userText.includes(trimmed)) {
      throw new Error("order_number_in_payload");
    }
    if (slug !== "order" && slug.length >= 4 && userText.includes(slug)) {
      throw new Error("order_number_in_payload");
    }
  }

  return {
    system: POLISH_SYSTEM_PROMPT,
    userText,
    factSentences: [...factSentences],
  };
}

export type PolishRunResult =
  | { ok: true; text: string }
  | { ok: false; kind: "cancelled" | "validation" | "provider_error"; reason: string };

export interface RunningPolish {
  readonly promise: Promise<PolishRunResult>;
  stop(): void;
}

/**
 * Execute one wording-improvement call through `ownKeyHost.ownKeyChat` (the person's own key, never Manut's servers),
 * streaming deltas and validating the complete reply strictly against `payload.factSentences` before accepting it.
 */
export function startOwnKeyPolish(
  ownKeyHost: Pick<OwnKeyHost, "ownKeyChat" | "ownKeyStop">,
  provider: Provider,
  payload: PolishPromptPayload,
): RunningPolish {
  let stopped = false;
  let settled = false;
  let chatId: number | null = null;
  let buffer = "";
  let resolveRun!: (r: PolishRunResult) => void;

  const finish = (res: PolishRunResult) => {
    if (settled) return;
    settled = true;
    resolveRun(res);
  };

  const promise = new Promise<PolishRunResult>((resolve) => {
    resolveRun = resolve;
  });

  const onEvent = (ev: KeyEvent) => {
    if (stopped || settled) return;
    if (ev.event === "delta") {
      buffer += ev.text;
      if (buffer.length > MAX_REPLY_CHARS * 2) {
        stopped = true;
        if (chatId !== null) void ownKeyHost.ownKeyStop(chatId).catch(() => {});
        finish({ ok: false, kind: "validation", reason: "too_long" });
      }
      return;
    }
    if (ev.event === "warning") {
      // An 80% spending-cap warning does not stop an in-flight wording polish reply.
      return;
    }
    if (ev.event === "done") {
      const checked = validatePolishedStatement(payload.factSentences, buffer);
      if (checked.ok) finish({ ok: true, text: checked.text });
      else finish({ ok: false, kind: "validation", reason: checked.reason });
      return;
    }
    const kind: KeyFailure = ev.kind;
    finish({ ok: false, kind: "provider_error", reason: kind });
  };

  void ownKeyHost
    .ownKeyChat(provider, payload.system, [{ role: "user", text: payload.userText }], onEvent)
    .then((id) => {
      chatId = id;
      if (stopped) {
        void ownKeyHost.ownKeyStop(id).catch(() => {});
      }
    })
    .catch((e: unknown) => {
      const code = e instanceof Error ? e.message : typeof e === "string" ? e : "failed";
      finish({ ok: false, kind: "provider_error", reason: code });
    });

  return {
    promise,
    stop() {
      if (stopped) return;
      stopped = true;
      if (chatId !== null) void ownKeyHost.ownKeyStop(chatId).catch(() => {});
      finish({ ok: false, kind: "cancelled", reason: "cancelled" });
    },
  };
}
