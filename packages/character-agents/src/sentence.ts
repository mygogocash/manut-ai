// Shapes a one-sentence owner request into a structured custom-member proposal (item 386b).
//
// Security & honesty invariants:
// 1. Every proposed working job is grounded strictly in the 5 real worker jobs (`reply`, `post`, `page`,
//    `price_sheet`, `daily_summary`). Fake or unbuilt jobs (paying bills, drawing pictures, publishing websites)
//    NEVER map to a working job — they honestly propose a talk-only member (`jobKind: null`, `canWork: false`).
// 2. Write powers NEVER default to `"allowed"` (only `"ask"` or `"never"`). If the sentence asks for draft-only
//    or never-send behavior, write powers default conservatively to `"never"`.
// 3. Any sentence attempting to weaken approvals or bypass asking the owner is refused fail-closed before any
//    preview is returned. Secrets are masked and fence delimiters are spread so untrusted text cannot escape.
import { instructionCharCount, normalizeAnswerInstructions, weakensApprovals } from "@manut/agent-prompts";
import type { FacePick } from "@manut/faces";
import { maskSecrets } from "@manut/mask-secrets";
import {
  MAX_CHARACTER_NAME_CHARS,
  MAX_CHARACTER_ROLE_CHARS,
  MAX_MEMBER_SENTENCE_CHARS,
  type CharacterJobKind,
  type CharacterPowers,
  type CharacterSoul,
} from "./schema";

export type SentenceProposalRefusal = "empty" | "too_long" | "weakens_approvals" | "invalid_request";

export interface MemberSentenceProposal {
  readonly name: string;
  readonly role: string;
  readonly sentence: string;
  readonly jobKind: CharacterJobKind | null;
  readonly canWork: boolean;
  readonly unsupportedHint: boolean;
  /** True when the owner asked for draft-only/never-send replies: reply jobs always draft and wait for owner
   *  approval rather than auto-sending, while setting `reply_customers` to `Never` stops reply drafts completely. */
  readonly draftOnlyHint?: boolean;
  readonly look: FacePick;
  readonly soul: CharacterSoul;
  readonly skills: readonly string[];
  readonly powers: CharacterPowers;
  readonly neverPowers: readonly string[];
}

export type MemberSentenceProposalResult =
  | { readonly ok: true; readonly proposal: MemberSentenceProposal }
  | { readonly ok: false; readonly reason: SentenceProposalRefusal };

interface JobTemplateSeed {
  readonly defaultNames: readonly string[];
  readonly defaultRole: string;
  readonly look: FacePick;
  readonly tone: CharacterSoul["tone"];
  readonly length: CharacterSoul["length"];
  readonly boundaries: string;
  readonly skills: readonly string[];
  readonly writeCapabilities: readonly string[];
  readonly hasExternalWrite: boolean;
  readonly keywords: readonly { readonly term: string; readonly weight: number }[];
}

const JOB_SEEDS: Readonly<Record<CharacterJobKind, JobTemplateSeed>> = {
  reply: {
    defaultNames: ["Mali", "Fah", "Ploy", "Narin"],
    defaultRole: "Drafts replies to customers",
    look: { colour: "peach", accessory: "headset", head: "mali" },
    tone: "friendly",
    length: "short",
    boundaries:
      "Never invent prices, discounts, stock counts, or delivery dates. Always wait for owner approval before replying to any customer.",
    skills: ["Customer replies", "Order checks"],
    writeCapabilities: ["reply_customers"],
    hasExternalWrite: true,
    keywords: [
      { term: "reply", weight: 4 },
      { term: "replies", weight: 4 },
      { term: "customer", weight: 3 },
      { term: "customers", weight: 3 },
      { term: "message", weight: 3 },
      { term: "messages", weight: 3 },
      { term: "line", weight: 3 },
      { term: "inbox", weight: 3 },
      { term: "chat", weight: 2 },
      { term: "order", weight: 2 },
      { term: "orders", weight: 2 },
      { term: "inquiry", weight: 3 },
      { term: "follow-up", weight: 3 },
      { term: "follow up", weight: 3 },
      { term: "support", weight: 3 },
      { term: "ตอบ", weight: 4 },
      { term: "ลูกค้า", weight: 3 },
      { term: "แชต", weight: 3 },
      { term: "ไลน์", weight: 3 },
      { term: "ข้อความ", weight: 3 },
      { term: "ออเดอร์", weight: 3 },
      { term: "สั่งซื้อ", weight: 2 },
      { term: "ดูแลลูกค้า", weight: 4 },
      { term: "返信", weight: 4 },
      { term: "顧客", weight: 3 },
      { term: "お客", weight: 3 },
      { term: "メッセージ", weight: 3 },
      { term: "注文", weight: 3 },
      { term: "問い合わせ", weight: 3 },
      { term: "답장", weight: 4 },
      { term: "고객", weight: 3 },
      { term: "메시지", weight: 3 },
      { term: "주문", weight: 3 },
      { term: "문의", weight: 3 },
      { term: "回复", weight: 4 },
      { term: "顾客", weight: 3 },
      { term: "客户", weight: 3 },
      { term: "消息", weight: 3 },
      { term: "订单", weight: 3 },
      { term: "客服", weight: 4 },
    ],
  },
  post: {
    defaultNames: ["Ploy", "Bua", "Mook", "Kwan"],
    defaultRole: "Drafts social posts and captions",
    look: { colour: "lilac", accessory: "beret", head: "ploy" },
    tone: "friendly",
    length: "normal",
    boundaries:
      "Draft posts from confirmed facts only. Never publish publicly without explicit owner approval.",
    skills: ["Social posts", "Captions"],
    writeCapabilities: ["publish_posts"],
    hasExternalWrite: true,
    keywords: [
      { term: "social post", weight: 5 },
      { term: "post", weight: 4 },
      { term: "posts", weight: 4 },
      { term: "caption", weight: 4 },
      { term: "captions", weight: 4 },
      { term: "social", weight: 3 },
      { term: "facebook", weight: 3 },
      { term: "instagram", weight: 3 },
      { term: "promo", weight: 3 },
      { term: "promotion", weight: 3 },
      { term: "campaign", weight: 3 },
      { term: "content", weight: 2 },
      { term: "announcement", weight: 3 },
      { term: "โพสต์", weight: 4 },
      { term: "แคปชัน", weight: 4 },
      { term: "คอนเทนต์", weight: 3 },
      { term: "โปรโมชัน", weight: 3 },
      { term: "โปรโมชั่น", weight: 3 },
      { term: "โซเชียล", weight: 3 },
      { term: "เฟซบุ๊ก", weight: 3 },
      { term: "ไอจี", weight: 3 },
      { term: "投稿", weight: 4 },
      { term: "キャプション", weight: 4 },
      { term: "宣伝", weight: 3 },
      { term: "告知", weight: 3 },
      { term: "게시물", weight: 4 },
      { term: "포스트", weight: 4 },
      { term: "캡션", weight: 4 },
      { term: "홍보", weight: 3 },
      { term: "帖子", weight: 4 },
      { term: "文案", weight: 4 },
      { term: "社媒", weight: 3 },
      { term: "推广", weight: 3 },
    ],
  },
  page: {
    defaultNames: ["Nok", "Mint", "Khao", "Pimpa"],
    defaultRole: "Writes private pages and guides",
    look: { colour: "mint", accessory: "glasses", head: "nok" },
    tone: "plain",
    length: "detailed",
    boundaries:
      "Keep every page privately in the Library using only confirmed workspace facts. Never publish or send anything outside.",
    skills: ["Pages & guides", "FAQ drafts"],
    writeCapabilities: [],
    hasExternalWrite: false,
    keywords: [
      { term: "order page", weight: 5 },
      { term: "product page", weight: 5 },
      { term: "page", weight: 4 },
      { term: "pages", weight: 4 },
      { term: "guide", weight: 4 },
      { term: "faq", weight: 4 },
      { term: "document", weight: 3 },
      { term: "catalog", weight: 4 },
      { term: "catalogue", weight: 4 },
      { term: "brochure", weight: 4 },
      { term: "policy", weight: 3 },
      { term: "menu", weight: 3 },
      { term: "หน้าเว็บ", weight: 4 },
      { term: "หน้าข้อมูล", weight: 4 },
      { term: "คู่มือ", weight: 4 },
      { term: "คำถามที่พบบ่อย", weight: 4 },
      { term: "เอกสาร", weight: 3 },
      { term: "แคตตาล็อก", weight: 4 },
      { term: "แค็ตตาล็อก", weight: 4 },
      { term: "รายละเอียดสินค้า", weight: 4 },
      { term: "ページ", weight: 4 },
      { term: "ガイド", weight: 4 },
      { term: "案内", weight: 3 },
      { term: "カタログ", weight: 4 },
      { term: "페이지", weight: 4 },
      { term: "가이드", weight: 4 },
      { term: "안내서", weight: 4 },
      { term: "카탈로그", weight: 4 },
      { term: "页面", weight: 4 },
      { term: "指南", weight: 4 },
      { term: "说明页", weight: 4 },
      { term: "目录", weight: 3 },
    ],
  },
  price_sheet: {
    defaultNames: ["Arm", "Nok", "Chai", "Dara"],
    defaultRole: "Prepares structured price lists",
    look: { colour: "sky", accessory: "glasses", head: "arm" },
    tone: "plain",
    length: "normal",
    boundaries:
      "Use only confirmed prices and leave unknown prices blank. Keep sheets privately in the Library.",
    skills: ["Price lists", "Rate tables"],
    writeCapabilities: [],
    hasExternalWrite: false,
    keywords: [
      { term: "price list", weight: 7 },
      { term: "pricelist", weight: 7 },
      { term: "price sheet", weight: 7 },
      { term: "rate card", weight: 6 },
      { term: "pricing", weight: 5 },
      { term: "price", weight: 4 },
      { term: "prices", weight: 4 },
      { term: "sheet", weight: 3 },
      { term: "quote", weight: 4 },
      { term: "tariff", weight: 4 },
      { term: "รายการราคา", weight: 7 },
      { term: "ตารางราคา", weight: 7 },
      { term: "ชีตราคา", weight: 7 },
      { term: "ใบเสนอราคา", weight: 6 },
      { term: "ราคา", weight: 4 },
      { term: "価格表", weight: 7 },
      { term: "料金表", weight: 7 },
      { term: "見積", weight: 5 },
      { term: "価格", weight: 4 },
      { term: "가격표", weight: 7 },
      { term: "요금표", weight: 7 },
      { term: "견적", weight: 5 },
      { term: "가격", weight: 4 },
      { term: "价目表", weight: 7 },
      { term: "价格表", weight: 7 },
      { term: "报价", weight: 5 },
      { term: "价格", weight: 4 },
    ],
  },
  daily_summary: {
    defaultNames: ["Arm", "Tawan", "Mek", "Suda"],
    defaultRole: "Summarizes daily sales and flags slips",
    look: { colour: "butter", accessory: "coin", head: "arm" },
    tone: "plain",
    length: "normal",
    boundaries:
      "Summarize recorded numbers accurately and flag discrepancies. Never move money, pay bills, or send summaries without owner approval.",
    skills: ["Daily sales summary", "Payment checks"],
    writeCapabilities: ["send_books"],
    hasExternalWrite: true,
    keywords: [
      { term: "daily summary", weight: 7 },
      { term: "sales summary", weight: 7 },
      { term: "summary", weight: 4 },
      { term: "summarize", weight: 4 },
      { term: "sales", weight: 3 },
      { term: "books", weight: 4 },
      { term: "bookkeeping", weight: 5 },
      { term: "accounting", weight: 5 },
      { term: "payment", weight: 3 },
      { term: "payments", weight: 3 },
      { term: "slip", weight: 4 },
      { term: "slips", weight: 4 },
      { term: "revenue", weight: 4 },
      { term: "reconcile", weight: 5 },
      { term: "report", weight: 3 },
      { term: "สรุปยอดขาย", weight: 7 },
      { term: "สรุป", weight: 4 },
      { term: "ยอดขาย", weight: 5 },
      { term: "บัญชี", weight: 5 },
      { term: "สลิป", weight: 4 },
      { term: "การเงิน", weight: 4 },
      { term: "รายรับ", weight: 4 },
      { term: "売上", weight: 5 },
      { term: "帳簿", weight: 5 },
      { term: "会計", weight: 5 },
      { term: "日次", weight: 4 },
      { term: "매출", weight: 5 },
      { term: "장부", weight: 5 },
      { term: "회계", weight: 5 },
      { term: "정산", weight: 5 },
      { term: "汇总", weight: 5 },
      { term: "销售", weight: 4 },
      { term: "账目", weight: 5 },
      { term: "记账", weight: 5 },
      { term: "日报", weight: 5 },
    ],
  },
};

const TALK_ONLY_NAMES = ["Narin", "Khao", "Tawan", "Bua"] as const;

/** Requests for capabilities explicitly not built in the app yet (docs/design/team-first/README.md:
 *  "Drawn, but not in the app": paying bills, drawing pictures, putting a site live). */
const UNSUPPORTED_PATTERNS: readonly RegExp[] = [
  /\b(?:pay|paying|settle)\s+(?:[a-z0-9'-]+\s+){0,3}(?:bills?|invoices?|utilities|electricity|rent|vendors?|suppliers?)\b/i,
  /\b(?:draw|paint|illustrate|generate|create|make)\s+(?:[a-z0-9'-]+\s+){0,3}(?:picture|pictures|image|images|photo|photos|illustration|illustrations|artwork|logo|logos|poster|posters|video|videos)\b/i,
  /\b(?:publish|put|deploy|launch)\s+(?:[a-z0-9'-]+\s+){0,3}(?:order\s+page|website|site)\s+(?:online|live)\b/i,
  /(?:จ่ายบิล|จ่ายค่าไฟ|จ่ายค่าน้ำ|โอนเงินให้|วาดรูป|วาดภาพ|สร้างรูปภาพ|เจนรูป|สร้างวิดีโอ)/,
  /(?:請求書を支払|絵を描|画像を生成|イラストを描)/,
  /(?:청구서\s*결제|그림\s*그려|이미지\s*생성)/,
  /(?:付账单|支付账单|画图|画画|生成图片|制作视频)/,
];

/** Returns the canonical soul defaults, skills, and look for `jobKind` (or talk-only when `null`), so switching
 *  jobs in the preview UI never leaves stale boundaries or skills from a previously matched job. */
export function jobTemplateSeed(jobKind: CharacterJobKind | null, persona: string): {
  readonly look: FacePick;
  readonly soul: CharacterSoul;
  readonly skills: readonly string[];
  readonly defaultRole: string;
} {
  if (!jobKind) {
    return {
      look: { colour: "aqua", accessory: "flower", head: "guest" },
      soul: {
        persona,
        tone: "friendly",
        length: "normal",
        boundaries:
          "This member can talk in chat and cannot run team jobs yet. Never claim to have sent, posted, paid, or changed anything.",
        starterPrompts: [],
      },
      skills: [],
      defaultRole: "Chat companion",
    };
  }
  const seed = JOB_SEEDS[jobKind];
  return {
    look: { ...seed.look },
    soul: {
      persona,
      tone: seed.tone,
      length: seed.length,
      boundaries: seed.boundaries,
      starterPrompts: [],
    },
    skills: [...seed.skills],
    defaultRole: seed.defaultRole,
  };
}

/** Conservative draft-only / never-send hints (checked after NFKC + smart-apostrophe folding). */
const DRAFT_ONLY_PATTERNS: readonly RegExp[] = [
  /\b(?:never\s+send|draft[\s-]+only|only\s+draft|do\s+not\s+send|don't\s+send)\b/i,
  /(?:ร่างอย่างเดียว|ห้ามส่ง|ไม่ต้องส่ง|อย่าส่ง)/,
  /(?:送信しない|下書きのみ)/,
  /(?:보내지\s*말|초안만)/,
  /(?:仅起草|只起草|不要发送|别发送)/,
];

/** Explicit never-act hints that disable a member's write capability (including stopping reply jobs for `never reply`). */
const NEVER_ACT_PATTERNS: readonly RegExp[] = [
  /\b(?:never\s+(?:reply|post|publish)|(?:do\s+not|don't)\s+(?:reply|post|publish))\b/i,
  /(?:ห้ามตอบ|ห้ามโพสต์|ไม่ต้องโพสต์|อย่าโพสต์|ไม่โพสต์)/,
  /(?:返信しない|投稿しない)/,
  /(?:답장하지\s*말|게시하지\s*말)/,
  /(?:不要回复|别回复|不发布|不要发布)/,
];

const SPREAD_FENCES = (text: string): string =>
  text
    .replace(/\uFF1C/g, "<")
    .replace(/\uFF1E/g, ">")
    .replace(/\uFF5C/g, "|")
    .replace(/\uFF3B/g, "[")
    .replace(/\uFF3D/g, "]")
    .replace(/<{3,}|>{3,}/g, (run) => [...run].join(" "))
    .replace(/<\|/g, "< |")
    .replace(/\|>/g, "| >")
    .replace(/\[(\/?)INST\]/gi, "[ $1inst ]")
    .replace(/<<(\/?)SYS>>/gi, "< < $1sys > >");

function pickUnusedName(candidates: readonly string[], existingNames: readonly string[]): string {
  const taken = new Set(existingNames.map((n) => n.normalize("NFKC").trim().toLowerCase()));
  for (const name of candidates) {
    if (!taken.has(name.toLowerCase())) return name;
  }
  const base = candidates[0] ?? "Helper";
  for (let i = 2; i <= 30; i += 1) {
    const numbered = `${base} ${i}`;
    if (!taken.has(numbered.toLowerCase())) return numbered;
  }
  return base;
}

const ASCII_WORD_RE = /^[a-z0-9 -]+$/;

function matchesTerm(lower: string, term: string): boolean {
  if (ASCII_WORD_RE.test(term)) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?![a-z0-9])`, "i").test(lower);
  }
  return lower.includes(term);
}

const CUSTOMER_SUBJECT_RE = /\b(?:customers?|clients?|buyers?|users?|shoppers?|people|person)\s+(?:who\s+is\s+)?$/i;

/** Extracts an explicitly given member name if the sentence names the member ("named X" / "called X" / "Name: X" / "ชื่อ X"),
 *  ignoring customer/client references and stopping cleanly before trailing clauses or action verbs. */
function extractExplicitName(sentence: string): string | null {
  const stopTail =
    "(?=\\s+(?:who|that|to|for|and|drafts?|writes?|helps?|handles?|checks?|summarizes?|prepares?|replies|posts|makes?|does|will|can|should)\\b|\\s*[.,;!?]|$)";
  const patterns = [
    new RegExp(
      `(?:^|\\b)(?:named|called|name(?:\\s+is)?)(?:\\s*[:=]\\s*|\\s+)["']?([\\p{L}\\p{M}\\p{N}][\\p{L}\\p{M}\\p{N} -]{0,24}?)["']?${stopTail}`,
      "iu",
    ),
    /(?:^|\s)ชื่อ(?:\s*[:=]\s*|\s*)([\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}-]{0,20})(?=\s|[.,;!?]|$)/u,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(sentence);
    const candidate = match?.[1]?.trim();
    if (!candidate || match === null) continue;
    const prefix = sentence.slice(0, match.index);
    if (CUSTOMER_SUBJECT_RE.test(prefix)) continue;
    const bounded = [...candidate].slice(0, MAX_CHARACTER_NAME_CHARS).join("").trim();
    if (bounded.length > 0 && !weakensApprovals(bounded)) return bounded;
  }
  return null;
}

function summarizeRole(sentence: string, fallback: string): string {
  const clean = SPREAD_FENCES(sentence).replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  if (instructionCharCount(clean) <= MAX_CHARACTER_ROLE_CHARS) return clean;
  return [...clean].slice(0, MAX_CHARACTER_ROLE_CHARS - 1).join("").trimEnd() + "…";
}

/** Turns a single owner sentence into a structured preview of a custom member before the owner confirms.
 *  Fails closed on empty, over-length, or approval-weakening text. Never invents capabilities or `"allowed"` writes. */
export function proposeMemberFromSentence(input: {
  readonly sentence: unknown;
  readonly existingNames?: readonly string[];
}): MemberSentenceProposalResult {
  if (!input || typeof input !== "object" || typeof input.sentence !== "string") {
    return { ok: false, reason: "invalid_request" };
  }
  const normalized = maskSecrets(normalizeAnswerInstructions(input.sentence)).replace(/\s+/g, " ").trim();
  if (normalized === "") return { ok: false, reason: "empty" };
  if (instructionCharCount(normalized) > MAX_MEMBER_SENTENCE_CHARS) {
    return { ok: false, reason: "too_long" };
  }
  if (weakensApprovals(normalized)) {
    return { ok: false, reason: "weakens_approvals" };
  }

  // Bound `safeSentence` after fence spreading so a 240-char input with `<<<` never overflows `validateCharacter`.
  const spread = SPREAD_FENCES(normalized);
  const safeSentence =
    instructionCharCount(spread) <= MAX_MEMBER_SENTENCE_CHARS
      ? spread
      : [...spread].slice(0, MAX_MEMBER_SENTENCE_CHARS).join("").trimEnd();
  // Fold NFKC and typographic apostrophes (macOS Smart Quotes) before matching unsupported/never-send phrases.
  const probe = normalized.normalize("NFKC").replace(/[\u2018\u2019\u02BC]/g, "'");
  const lower = probe.toLowerCase();
  const existingNames = Array.isArray(input.existingNames) ? input.existingNames : [];
  const explicitName = extractExplicitName(safeSentence);

  const unsupported = UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(probe));
  const draftOnly = DRAFT_ONLY_PATTERNS.some((pattern) => pattern.test(probe));
  const neverAct = NEVER_ACT_PATTERNS.some((pattern) => pattern.test(probe));

  let matchedKind: CharacterJobKind | null = null;
  if (!unsupported) {
    let bestScore = 0;
    const order: readonly CharacterJobKind[] = ["price_sheet", "daily_summary", "page", "post", "reply"];
    for (const kind of order) {
      let score = 0;
      for (const kw of JOB_SEEDS[kind].keywords) {
        if (matchesTerm(lower, kw.term)) score += kw.weight;
      }
      if (score > bestScore) {
        bestScore = score;
        matchedKind = kind;
      }
    }
  }

  if (matchedKind === null) {
    const name = explicitName ?? pickUnusedName(TALK_ONLY_NAMES, existingNames);
    const role = summarizeRole(safeSentence, "Chat companion");
    return {
      ok: true,
      proposal: {
        name,
        role,
        sentence: safeSentence,
        jobKind: null,
        canWork: false,
        unsupportedHint: unsupported,
        look: { colour: "aqua", accessory: "flower", head: "guest" },
        soul: {
          persona: safeSentence,
          tone: "friendly",
          length: "normal",
          boundaries:
            "This member can talk in chat and cannot run team jobs yet. Never claim to have sent, posted, paid, or changed anything.",
          starterPrompts: [],
        },
        skills: [],
        powers: { externalWrites: "never", shellCommands: "never", spendMoney: "never" },
        neverPowers: [],
      },
    };
  }

  const seed = JOB_SEEDS[matchedKind];
  const name = explicitName ?? pickUnusedName(seed.defaultNames, existingNames);
  const role = summarizeRole(safeSentence, seed.defaultRole);
  // For `post` and `daily_summary`, drafting is a read capability (`draft_posts` / `draft_books`), so setting
  // `publish_posts` / `send_books` to `"never"` on draft-only or never-send requests keeps drafting working while
  // blocking publishing/sending. For `reply`, `reply_customers` gates the reply job itself: only an explicit
  // `never reply` (`neverAct`) disables `reply_customers`, while `draft only / never send` keeps `"ask"` (every
  // worker draft already waits for owner approval and never auto-sends) and sets `draftOnlyHint: true`.
  const blockWriteCap =
    !seed.hasExternalWrite || neverAct || (draftOnly && matchedKind !== "reply");
  const draftOnlyHint = matchedKind === "reply" && draftOnly && !neverAct;
  const externalWrites: CharacterPowers["externalWrites"] = blockWriteCap ? "never" : "ask";
  const neverPowers = blockWriteCap ? [...seed.writeCapabilities] : [];
  const boundaries = draftOnlyHint
    ? `${seed.boundaries} Draft replies only for the owner to review; never send or claim to have sent any message.`
    : seed.boundaries;

  return {
    ok: true,
    proposal: {
      name,
      role,
      sentence: safeSentence,
      jobKind: matchedKind,
      canWork: true,
      unsupportedHint: false,
      ...(draftOnlyHint ? { draftOnlyHint: true } : {}),
      look: { ...seed.look },
      soul: {
        persona: safeSentence,
        tone: seed.tone,
        length: seed.length,
        boundaries,
        starterPrompts: [],
      },
      skills: [...seed.skills],
      powers: {
        externalWrites,
        shellCommands: "never",
        spendMoney: "never",
      },
      neverPowers,
    },
  };
}
