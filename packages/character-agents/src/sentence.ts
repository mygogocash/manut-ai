// Shapes a one-sentence owner request into a structured custom-member proposal (item 386b).
//
// Security & honesty invariants:
// 1. Every proposed working job is grounded strictly in the chat-startable worker jobs registered in `@manut/shop-jobs`.
//    Fake or unbuilt jobs (paying bills, drawing pictures, publishing websites) NEVER map to a working job — they
//    honestly propose a talk-only member (`jobKind: null`, `canWork: false`).
// 2. Write powers NEVER default to `"allowed"` (only `"ask"` or `"never"`). If the sentence asks for draft-only
//    or never-send behavior, write powers default conservatively to `"never"` (or keep `"ask"` with `draftOnlyHint`
//    for jobs whose primary capability already drafts for approval rather than auto-sending).
// 3. Any sentence attempting to weaken approvals or bypass asking the owner is refused fail-closed before any
//    preview is returned. Secrets are masked and fence delimiters are spread so untrusted text cannot escape.
import {
  customJobMatchOrder,
  customJobSeedFor,
  instructionCharCount,
  normalizeAnswerInstructions,
  weakensApprovals,
} from "@manut/agent-prompts";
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
  const seed = jobKind ? customJobSeedFor(jobKind) : undefined;
  if (!seed) {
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
    for (const kind of customJobMatchOrder()) {
      const seed = customJobSeedFor(kind);
      if (!seed) continue;
      let score = 0;
      for (const kw of seed.keywords) {
        if (matchesTerm(lower, kw.term)) score += kw.weight;
      }
      if (score > bestScore) {
        bestScore = score;
        matchedKind = kind;
      }
    }
  }

  const seed = matchedKind ? customJobSeedFor(matchedKind) : undefined;
  if (matchedKind === null || !seed) {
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

  const name = explicitName ?? pickUnusedName(seed.defaultNames, existingNames);
  const role = summarizeRole(safeSentence, seed.defaultRole);
  const blockWriteCap =
    !seed.hasExternalWrite || neverAct || (draftOnly && seed.draftOnlyKeepsAsk !== true);
  const draftOnlyHint = seed.draftOnlyKeepsAsk === true && draftOnly && !neverAct;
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
