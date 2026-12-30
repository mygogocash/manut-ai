/// One register of the jobs the team can run (item 399; docs/decisions/399-shop-jobs-register.md).
///
/// Every kind lives here once: its input shape, the capability it needs from `@manut/member-grants`, the most output tokens
/// one draft may run to, what it makes, where it may be started from, its activity icon, and where it runs. The register
/// never names a team member: whoever holds the capability on the roster does the job (`ownerOf` in `@manut/member-grants`).
///
/// Order matters for `CHAT_JOB_KINDS`: the chat classifier lists the chat-startable kinds in this order, so keeping the five
/// chat-startable kinds in their existing order preserves the exact prompt sent to the model.

export const JOB_INPUT_SHAPES = ["messageId", "topic", "month", "none"] as const;
export type JobInputShape = (typeof JOB_INPUT_SHAPES)[number];

export const JOB_MAKES = ["draft", "file", "rows"] as const;
export type JobMakes = (typeof JOB_MAKES)[number];

export const JOB_START_SOURCES = ["chat", "admin", "routine", "google"] as const;
export type JobStartFrom = (typeof JOB_START_SOURCES)[number];

/// The activity-log icon kinds (`ACTIVITY_KINDS` in apps/desktop/src/runtime/mission.ts).
export const JOB_ICON_KINDS = ["msg", "money", "post", "code", "signin", "settings"] as const;
export type JobIcon = (typeof JOB_ICON_KINDS)[number];

export const JOB_PLACES = ["api", "computer", "cloud"] as const;
export type JobPlace = (typeof JOB_PLACES)[number];

/// One row of the register: pure data, never naming a team member.
export interface JobDefinition {
  readonly input: JobInputShape;
  /// Capability id from `@manut/member-grants`, never an invented name.
  readonly capability: string;
  /// Longest answer in output tokens; 0 means the job calls no model.
  readonly maxOutputTokens: number;
  readonly makes: JobMakes;
  readonly startedFrom: readonly JobStartFrom[];
  readonly icon: JobIcon;
  readonly place: JobPlace;
}

export type JobRegister = Readonly<Record<string, JobDefinition>>;

/// The longest topic a job may be given, in Unicode characters (Thai counted the same as English).
export const MAX_TOPIC = 500;
/// The longest message id a reply job may name (apps/api/src/pilot-store.ts).
export const MAX_MESSAGE_ID = 128;
/// Upper bound on a per-job budget cap in integer satang, matching the API's money cap.
export const MAX_CAP_SATANG = 1_000_000_000_000;
/// Upper bound on the capabilities listed in one job sheet, matching `@manut/member-grants` (`MAX_NEVER_POWERS`).
export const MAX_MAY = 32;

/// The single source of truth for the six team jobs today.
///
/// `books_sheet` is intentionally absent from `"chat"` in `startedFrom`: the first time a month goes to Google Sheets it
/// creates a spreadsheet in the owner's Drive before asking to append rows, so Manut does not start it from a chat until
/// the owner decides on that behavior.
export const SHOP_JOBS = {
  reply: {
    input: "messageId",
    capability: "reply_customers",
    maxOutputTokens: 600,
    makes: "draft",
    startedFrom: ["chat", "admin", "routine"],
    icon: "msg",
    place: "api",
  },
  post: {
    input: "topic",
    capability: "draft_posts",
    maxOutputTokens: 1200,
    makes: "draft",
    startedFrom: ["chat", "admin", "routine"],
    icon: "post",
    place: "api",
  },
  page: {
    input: "topic",
    capability: "draft_posts",
    maxOutputTokens: 4000,
    makes: "file",
    startedFrom: ["chat", "admin"],
    icon: "post",
    place: "api",
  },
  price_sheet: {
    input: "topic",
    capability: "draft_books",
    maxOutputTokens: 4000,
    makes: "rows",
    startedFrom: ["chat", "admin"],
    icon: "money",
    place: "api",
  },
  daily_summary: {
    input: "none",
    capability: "draft_books",
    maxOutputTokens: 600,
    makes: "draft",
    startedFrom: ["chat", "admin", "routine"],
    icon: "money",
    place: "api",
  },
  books_sheet: {
    input: "month",
    capability: "append_books",
    maxOutputTokens: 0,
    makes: "rows",
    startedFrom: ["admin", "google"],
    icon: "money",
    place: "api",
  },
} as const satisfies JobRegister;

/// Short UI/i18n label suffixes for each registered job kind so screens never repeat internal job kind keys.
export const JOB_LABEL_IDS = Object.freeze({
  reply: "reply",
  post: "post",
  page: "page",
  price_sheet: "prices",
  daily_summary: "summary",
  books_sheet: "books",
} as const);
export type JobLabelId = (typeof JOB_LABEL_IDS)[keyof typeof JOB_LABEL_IDS];

/// Least-privilege capability ids (lifted 1:1 from `@manut/member-grants` `DEFAULT_ROSTER`) granted to a
/// workspace-created custom member assigned each chat-startable job kind (item 386b).
export const CUSTOM_JOB_CAPABILITY_IDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  reply: Object.freeze(["read_orders", "order_status", "reply_customers"]),
  post: Object.freeze(["draft_posts", "publish_posts"]),
  page: Object.freeze(["draft_posts"]),
  price_sheet: Object.freeze(["draft_books"]),
  daily_summary: Object.freeze(["read_payments", "check_slips", "draft_books", "send_books"]),
});

/// Tie-break matching order when shaping a one-sentence owner request into a working custom member (more specific
/// jobs first so phrases like "price list" or "daily sales summary" win over generic words like "chat" or "post").
export const CUSTOM_JOB_MATCH_ORDER: readonly string[] = Object.freeze([
  "price_sheet",
  "daily_summary",
  "page",
  "post",
  "reply",
]);

/// Pure template seed metadata for one chat-startable custom member job kind.
export interface CustomJobSeed {
  readonly defaultNames: readonly string[];
  readonly defaultRole: string;
  readonly look: {
    readonly colour: "peach" | "sky" | "mint" | "lilac" | "butter" | "rose" | "aqua";
    readonly accessory: "none" | "headset" | "cap" | "glasses" | "beret" | "coin" | "flower" | "bowtie";
    readonly head: "mali" | "ploy" | "arm" | "nok" | "guest";
  };
  readonly tone: "friendly" | "plain" | "formal";
  readonly length: "short" | "normal" | "detailed";
  readonly boundaries: string;
  readonly skills: readonly string[];
  readonly writeCapabilities: readonly string[];
  readonly hasExternalWrite: boolean;
  /** True when a draft-only / never-send hint keeps the primary write capability at `"ask"` (because the job itself
   *  always drafts and waits for owner approval rather than auto-sending, while `"never"` stops drafting too). */
  readonly draftOnlyKeepsAsk?: boolean;
  readonly keywords: readonly { readonly term: string; readonly weight: number }[];
}

function freezeSeed(seed: CustomJobSeed): CustomJobSeed {
  return Object.freeze({
    ...seed,
    defaultNames: Object.freeze([...seed.defaultNames]),
    look: Object.freeze({ ...seed.look }),
    skills: Object.freeze([...seed.skills]),
    writeCapabilities: Object.freeze([...seed.writeCapabilities]),
    keywords: Object.freeze(seed.keywords.map((kw) => Object.freeze({ ...kw }))),
  });
}

/// Canonical sentence-matching and template seeds for each chat-startable custom member job kind (item 386b).
export const CUSTOM_JOB_SEEDS: Readonly<Record<string, CustomJobSeed>> = Object.freeze({
  reply: freezeSeed({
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
    draftOnlyKeepsAsk: true,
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
  }),
  post: freezeSeed({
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
  }),
  page: freezeSeed({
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
  }),
  price_sheet: freezeSeed({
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
  }),
  daily_summary: freezeSeed({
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
  }),
});
