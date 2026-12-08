// Matching a chat message that asks to add a team member (item 327b): detects explicit owner requests to add an AI team member
// and maps clear role hints to a ready template ("nam", "pim", or "ton"), or null to open Add a member on its role picker.
// Pure and side-effect free: opening the dialog never adds a member silently.
import type { ChatItem } from "../state/types";

export type ReadyTemplate = "nam" | "pim" | "ton";

export interface AddFromChatMatch {
  /** Ready role to pre-fill on step 2, or null to open Add a member on step 1. */
  template: ReadyTemplate | null;
}

const MAX_MATCH_CHARS = 500;
const READY_TEMPLATES: readonly ReadyTemplate[] = ["nam", "pim", "ton"];

/** Negations and human-helper invite requests that must never suggest adding an AI team member. */
const NEGATED =
  /\b(?:don['\u2019]?t|do\s+not|never|no\s+need\s+to|not\s+going\s+to|stop)\s+(?:(?:ever|really|actually|just|even|yet|now|again|please|try\s+to)\s+)*(?:add|create|hire|set\s+up|setup|get|bring\s+on|need|want)\b|(?:ไม่|อย่า)[^.,!?\n]{0,16}(?:เพิ่ม|สร้าง|เอา)|(?:追加|作成)し(?:ない|なくて|ません|たくない)|(?:追加|作成)せず|雇わ(?:ない|なくて|ません)|入れ(?:ない|なくて|ません)|不要|(?:추가|고용)하지|만들지|추가\s*안|필요\s*없|不要(?:添加|新增|增加)|不用(?:添加|新增|增加|创建)|不要(?:添加|新增|增加|创建)/i;

// Lookbehind-free Chinese 别 refusal check (macOS 11 Safari forbids regex lookbehinds in built bundles).
// Skips 别 after 分 because "分别创建" means "create separately", yet 分 that ends a word such as 部分 ("part")
// still lets 别 be a refusal ("这部分别创建成员"). 区分 is left out because "各区分别创建" is far likelier.
const ZH_BIE_NEGATION = /别(?:添加|新增|增加|创建)/g;
const ZH_FEN_WORD_PREFIX = /[部成身充十水养]/;

function hasZhBieNegation(text: string): boolean {
  ZH_BIE_NEGATION.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ZH_BIE_NEGATION.exec(text)) !== null) {
    const idx = m.index;
    if (idx === 0 || text[idx - 1] !== "分") return true;
    if (idx >= 2 && ZH_FEN_WORD_PREFIX.test(text[idx - 2]!)) return true;
  }
  return false;
}

const HUMAN_INVITE = /\binvite\s+(?:a\s+|my\s+)?(?:helper|person|staff|someone|teammate)\b|เชิญผู้ช่วย|ヘルパーを招待|도우미.*초대|邀请助手/i;

/** Explicit intent to add a team member (EN, TH, JA, KO, ZH). */
const ADD_INTENT =
  /\b(?:add|create|hire|set\s+up|setup|bring\s+on)\s+(?:(?:a|an|another|one\s+more)\s+)?(?:new\s+)?(?:team\s*member|member|teammate|assistant|bot|agent|someone)\b|\b(?:add|set\s+up|setup|hire|bring\s+on)\s+(?:nam|pim|ton)\b|\b(?:need|want)\s+(?:(?:a|an|another)\s+)?(?:new\s+)?(?:team\s*member|member|teammate|assistant|bot|someone)\s+(?:to|for)\b|(?:เพิ่ม|สร้าง|เอา)(?:สมาชิก|ทีมงาน|ผู้ช่วย|บอท|น้อง|คนช่วย|น้ำ|พิมพ์|ต้น)|(?:メンバー|チームメンバー|アシスタント|担当).{0,10}(?:追加|入れ|雇|作成)|(?:追加|作成).{0,6}(?:メンバー|アシスタント)|(?:멤버|팀원|어시스턴트|담당자).{0,10}(?:추가|만들|고용)|(?:添加|新增|增加|创建|招聘).{0,10}(?:成员|团队成员|助手|机器人)/i;

/** Role-specific hints mapping cleanly to the three ready templates. */
const ROLE_HINTS: readonly { template: ReadyTemplate; pattern: RegExp }[] = [
  {
    template: "nam",
    pattern:
      /\b(?:nam|customer\s*repl(?:y|ies)|customer\s*messages?|customers?|line\s*(?:oa|messages?|chat|repl(?:y|ies))?|dm|dms|inbox|orders?)\b|น้ำ|ตอบลูกค้า|ลูกค้า|ไลน์|顧客|接客|お客様|고객|응대|客服|回复客户/i,
  },
  {
    template: "pim",
    pattern:
      /\b(?:pim|marketing|social(?:\s+media)?|posts?|instagram|ig|facebook|fb|tiktok|content|captions?)\b|พิมพ์|โพสต์|การตลาด|โซเชียล|投稿|マーケ|SNS|게시물|마케팅|소셜|发帖|营销|社媒/i,
  },
  {
    template: "ton",
    pattern:
      /\b(?:ton|accounting|bookkeeping|books?|receipts?|slips?|invoices?|payments?|expenses?|ledger)\b|ต้น|บัญชี|สลิป|ใบเสร็จ|รายรับ|รายจ่าย|経理|会計|帳簿|회계|장부|영수증|记账|财务|账本/i,
  },
];

/** Matches an explicit owner request in chat to add a team member, returning the inferred template (or null for the role picker).
 *  Returns null for ordinary messages, negated sentences, human-helper invite requests, or overly long pastes. */
export function matchAddFromChat(text: string): AddFromChatMatch | null {
  const clean = text.trim();
  if (!clean || clean.length > MAX_MATCH_CHARS) return null;
  if (NEGATED.test(clean) || hasZhBieNegation(clean) || HUMAN_INVITE.test(clean)) return null;
  if (!ADD_INTENT.test(clean)) return null;
  const matched = ROLE_HINTS.filter((r) => r.pattern.test(clean)).map((r) => r.template);
  // Only pre-fill a specific role when exactly one ready role matches unambiguously; otherwise open on the role picker.
  return { template: matched.length === 1 ? matched[0]! : null };
}

/** Filters a chat match against the workspace's current roster so we never suggest adding a role that is already on the team
 *  or suggest adding when the runtime has a fixed team. */
export function availableChatAdd(
  match: AddFromChatMatch | null,
  bots: readonly { name: string }[],
  canChooseTeam: boolean,
): AddFromChatMatch | null {
  if (!match || !canChooseTeam) return null;
  const onTeam = new Set(bots.map((b) => b.name));
  if (match.template !== null) {
    return onTeam.has(match.template) ? null : match;
  }
  return READY_TEMPLATES.some((r) => !onTeam.has(r)) ? match : null;
}

/** Returns the newest user message in a chat timeline (for matching add-member requests without surfacing stale history). */
export function latestUserMessage(items: readonly ChatItem[] | undefined): { id: string; text: string } | null {
  if (!items || items.length === 0) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item && item.kind === "user" && item.text.trim()) {
      return { id: item.id, text: item.text };
    }
  }
  return null;
}
