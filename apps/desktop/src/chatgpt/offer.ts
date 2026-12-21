// The one-time ChatGPT import offer (item 311d, updated in UX G01 #1110): never opens a blocking modal over Home after
// setup. Instead, finishing a first run arms the offer (`"pending"` in `manut.chatgptOffer`), and the offer renders inline
// once after the user's first completed live chat result (or anytime on an explicit request in chat or Settings › General).
// Nothing is read from disk or `chatStore` before the user selects an export file; storage holds only `manut.chatgptOffer`
// (`"pending"` while armed, `"1"` once shown, accepted, or dismissed) and `manut.chatgptOffer.dismissed` (bounded list of
// dismissed durable explicit-request scopes).
import { useSyncExternalStore } from "react";
import type { ImportRecord } from "../importPast/offer";
import type { ChatItem } from "../state/types";

const OFFER_KEY = "manut.chatgptOffer";
const OFFER_PENDING = "pending";
const OFFER_DONE = "1";
const EXPLICIT_DISMISSED_KEY = "manut.chatgptOffer.dismissed";

/** Maximum characters inspected when matching an explicit chat request to import from ChatGPT. */
export const MAX_CHATGPT_MATCH_CHARS = 500;

/** Maximum dismissed explicit-request scopes (`shop:chat:msgId`) kept in memory and storage; oldest entries drop past this cap. */
export const MAX_DISMISSED_EXPLICIT_SCOPES = 200;

/** Maximum chat scopes tracked in memory as having completed a live assistant result in this app run. */
export const MAX_LIVE_RESULT_SCOPES = 200;

type OfferStatus = "unset" | "pending" | "done";

interface ActiveAutoOffer {
  shop: string | null;
  chat: string;
}

let status: OfferStatus | null = null;
let activeAutoOffer: ActiveAutoOffer | null = null;
let dismissedExplicit: string[] | null = null;
let dismissedEphemeralExplicit: string[] = [];
let liveCompletedChats: string[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function readStatus(): OfferStatus {
  if (status === null) {
    try {
      const raw = localStorage.getItem(OFFER_KEY);
      if (raw === OFFER_DONE) status = "done";
      else if (raw === OFFER_PENDING) status = "pending";
      else status = "unset";
    } catch {
      // Storage that cannot be read counts as done so the offer never nags repeatedly; Settings › General stays reachable.
      status = "done";
    }
  }
  return status;
}

function readDismissedExplicit(): string[] {
  if (dismissedExplicit === null) {
    try {
      const raw = localStorage.getItem(EXPLICIT_DISMISSED_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        const unique: string[] = [];
        for (const item of parsed) {
          if (typeof item === "string" && item.length > 0 && !unique.includes(item)) unique.push(item);
        }
        dismissedExplicit = unique.slice(-MAX_DISMISSED_EXPLICIT_SCOPES);
      } else {
        dismissedExplicit = [];
      }
    } catch {
      dismissedExplicit = [];
    }
  }
  return dismissedExplicit;
}

/** Whether a message id is an unhydrated client-local id (`local-N`) whose counter restarts at 0 on app restart. */
export function isEphemeralMessageId(messageId: string): boolean {
  return messageId.startsWith("local-");
}

/** Stable workspace- and message-scoped key for an explicit inline ChatGPT import offer. */
export function explicitOfferScope(shop: string | null, chat: string, messageId: string): string {
  return `${shop ?? ""}:${chat}:${messageId}`;
}

function liveResultScope(shop: string | null, chat: string): string {
  return `${shop ?? ""}:${chat}`;
}

/** Whether the explicit inline offer for `scope` was already dismissed or accepted (either in-memory for an unhydrated
 *  `local-N` message in this run or persisted for a durable runtime message id). */
export function isExplicitChatgptOfferDismissed(scope: string): boolean {
  return scope.length > 0 && (dismissedEphemeralExplicit.includes(scope) || readDismissedExplicit().includes(scope));
}

/** Records an explicit inline offer scope as dismissed. Durable runtime ids persist in `manut.chatgptOffer.dismissed`
 *  (capped at `MAX_DISMISSED_EXPLICIT_SCOPES`); ephemeral `local-N` ids stay in memory only so restarting `localSeq` at 0
 *  never collides with a fresh request, and reconcile to durable storage when history hydration replaces the local row. */
export function dismissExplicitChatgptOffer(scope: string, ephemeral = false): void {
  if (!scope) return;
  if (ephemeral) {
    if (dismissedEphemeralExplicit.includes(scope)) return;
    dismissedEphemeralExplicit = [...dismissedEphemeralExplicit, scope].slice(-MAX_DISMISSED_EXPLICIT_SCOPES);
    emit();
    return;
  }
  const current = readDismissedExplicit();
  if (current.includes(scope)) return;
  const next = [...current, scope].slice(-MAX_DISMISSED_EXPLICIT_SCOPES);
  dismissedExplicit = next;
  try {
    localStorage.setItem(EXPLICIT_DISMISSED_KEY, JSON.stringify(next));
  } catch {
    /* no storage: stays dismissed in memory for this run */
  }
  emit();
}

/** Reconciles an in-memory dismissal of an unhydrated `local-N` message onto its durable runtime id when history hydration
 *  replaces the local row (`applyOpened`), persisting the durable scope so dismissal survives reloads and workspace switches. */
export function reconcileExplicitChatgptOfferId(shop: string | null, chat: string, localId: string, durableId: string): void {
  const oldScope = explicitOfferScope(shop, chat, localId);
  if (!dismissedEphemeralExplicit.includes(oldScope)) return;
  dismissedEphemeralExplicit = dismissedEphemeralExplicit.filter((s) => s !== oldScope);
  dismissExplicitChatgptOffer(explicitOfferScope(shop, chat, durableId), isEphemeralMessageId(durableId));
}

/** Marks that a live (non-hydrated, non-replay) assistant result completed in `{ shop, chat }` during this run, so
 *  restored chat history alone never claims or burns the pending one-time offer. */
export function recordLiveChatResult(shop: string | null, chat: string): void {
  const key = liveResultScope(shop, chat);
  if (liveCompletedChats.includes(key)) return;
  liveCompletedChats = [...liveCompletedChats, key].slice(-MAX_LIVE_RESULT_SCOPES);
  emit();
}

/** Whether `{ shop, chat }` has completed a live assistant result in this run. */
export function hasLiveChatResult(shop: string | null, chat: string): boolean {
  return liveCompletedChats.includes(liveResultScope(shop, chat));
}

/** Whether the one-time offer was already made or dismissed on this computer. Storage that cannot be read says yes, so
 *  the offer is never drawn again and again over someone whose storage fails: the rows in Settings are still there. */
export function chatgptOfferMade(): boolean {
  return readStatus() === "done";
}

/** Whether the one-time inline offer is armed and waiting for the user's first completed result. */
export function chatgptOfferPending(): boolean {
  return readStatus() === "pending";
}

/** Arms the one-time inline offer when a first-time user completes or skips initial setup. No-op if already offered. */
export function armChatgptOffer(): void {
  if (readStatus() !== "unset") return;
  status = "pending";
  try {
    localStorage.setItem(OFFER_KEY, OFFER_PENDING);
  } catch {
    /* no storage: stays armed in memory for this run only */
  }
  emit();
}

/** The offer was made: it does not appear automatically again. */
export function markChatgptOffered(): void {
  if (readStatus() === "done") return;
  status = "done";
  try {
    localStorage.setItem(OFFER_KEY, OFFER_DONE);
  } catch {
    /* no storage: stays marked done until the app is closed */
  }
  emit();
}

/** Claims the one-time auto inline offer for the given workspace and chat, marking `manut.chatgptOffer` done immediately so
 *  reloading or switching workspaces can never show it a second time, while keeping it visible in this chat until dismissed,
 *  accepted, or scoped away. Idempotent for the same `{ shop, chat }` so React StrictMode double-effects keep it visible. */
export function claimChatgptAutoOffer(shop: string | null, chat: string): boolean {
  if (activeAutoOffer && activeAutoOffer.shop === shop && activeAutoOffer.chat === chat) return true;
  if (readStatus() !== "pending") return false;
  activeAutoOffer = { shop, chat };
  status = "done";
  try {
    localStorage.setItem(OFFER_KEY, OFFER_DONE);
  } catch {
    /* no storage: stays marked done in memory */
  }
  emit();
  return true;
}

/** Whether this workspace and chat currently owns the active one-time inline offer. */
export function isActiveChatgptAutoOffer(shop: string | null, chat: string): boolean {
  return activeAutoOffer !== null && activeAutoOffer.shop === shop && activeAutoOffer.chat === chat;
}

/** Closes the currently shown one-time inline offer (after Yes or Not now). */
export function dismissChatgptAutoOffer(): void {
  if (!activeAutoOffer) return;
  activeAutoOffer = null;
  emit();
}

/** Clears any active auto inline offer when the person switches to a different workspace or chat, so switching back never resurrects it. */
export function clearChatgptAutoOfferOnScopeChange(shop: string | null, chat?: string): void {
  if (activeAutoOffer && (activeAutoOffer.shop !== shop || (chat !== undefined && activeAutoOffer.chat !== chat))) {
    activeAutoOffer = null;
    emit();
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useChatgptOfferMade(): boolean {
  return useSyncExternalStore(subscribe, chatgptOfferMade, chatgptOfferMade);
}

export function useChatgptOfferPending(): boolean {
  return useSyncExternalStore(subscribe, chatgptOfferPending, chatgptOfferPending);
}

export function useActiveChatgptAutoOffer(shop: string | null, chat: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isActiveChatgptAutoOffer(shop, chat),
    () => isActiveChatgptAutoOffer(shop, chat),
  );
}

export function useExplicitChatgptOfferDismissed(scope: string | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () => scope !== null && isExplicitChatgptOfferDismissed(scope),
    () => scope !== null && isExplicitChatgptOfferDismissed(scope),
  );
}

export function useHasLiveChatResult(shop: string | null, chat: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => hasLiveChatResult(shop, chat),
    () => hasLiveChatResult(shop, chat),
  );
}

/** For tests: forget what was read, active inline claim, ephemeral dismissals, and live completion markers. */
export function resetChatgptOfferForTests(): void {
  status = null;
  activeAutoOffer = null;
  dismissedExplicit = null;
  dismissedEphemeralExplicit = [];
  liveCompletedChats = [];
}

/** Whether a launch is eligible for the ChatGPT offer: first-run setup is out of the way, the offer was not made yet,
 *  and Bring over's own coding offer is not still waiting to open on this launch. */
export function shouldOfferChatgpt(o: { firstRun: boolean; made: boolean; bring: ImportRecord; bringComes: boolean }): boolean {
  if (o.firstRun || o.made) return false;
  return !(o.bringComes && !o.bring.offered);
}

/** Whether the one-time inline ChatGPT offer should appear now: eligible, armed after first run, and a first live chat
 *  result has completed so the offer never blocks the first composer or burns on restored history. */
export function shouldShowInlineChatgptOffer(o: {
  firstRun: boolean;
  pending: boolean;
  made: boolean;
  bring: ImportRecord;
  bringComes: boolean;
  hasResult: boolean;
}): boolean {
  if (!o.pending || !o.hasResult) return false;
  return shouldOfferChatgpt(o);
}

/** What the offer remembers of the first-run setup within this run of the app: `saw` that it was open, and `finished` once it
 *  closed after being open. A launch that begins with the setup already done never finishes one. */
export interface SetupSeen {
  saw: boolean;
  finished: boolean;
}

export function setupSeen(s: SetupSeen, firstRun: boolean): SetupSeen {
  if (firstRun) return s.saw ? s : { saw: true, finished: false };
  return s.saw && !s.finished ? { saw: true, finished: true } : s;
}

/** Whether a chat has at least one completed assistant result following a user message (ignoring pre-seeded demo
 *  history, in-flight turns, partial/stopped answers, and watch notices). Paired with `hasLiveChatResult` so restored
 *  history never claims the pending offer on its own. */
export function hasCompletedChatResult(items: readonly ChatItem[] | undefined, running: boolean): boolean {
  if (running || !items || items.length === 0) return false;
  let sawUser = false;
  for (const item of items) {
    if (item.kind === "user" && !item.error && !item.held && !item.id.startsWith("seed-")) {
      sawUser = true;
      continue;
    }
    if (sawUser && item.kind === "assistant" && !item.partial && !item.watch && !item.id.startsWith("seed-") && item.text.trim().length > 0) {
      return true;
    }
  }
  return false;
}

/** Returns the newest non-seeded user message in a chat timeline, used to detect explicit ChatGPT import requests. */
export function latestChatUserMessage(items: readonly ChatItem[] | undefined): { id: string; text: string } | null {
  if (!items || items.length === 0) return null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item && item.kind === "user" && !item.error && !item.id.startsWith("seed-") && item.text.trim()) {
      return { id: item.id, text: item.text };
    }
  }
  return null;
}

const MENTIONS_CHATGPT = /\bchat\s*gpt\b|แชตจีพีที|แชทจีพีที/i;

/** Unambiguous import/export intent across EN, TH, JA, KO, and ZH. */
const SPECIFIC_IMPORT_INTENT =
  /\b(?:import|bring\s*over|bring\s+in|bring\s+my|migrate|export)\b|นำเข้า|ย้ายแชต|ย้ายประวัติ|ดึงแชต|ส่งออก|取り込|インポート|移行|持ち込|エクスポート|가져오|불러오|옮기|이전|내보내|导入|迁移|带入|转移|导出/i;

/** Generic English action verbs require ChatGPT-history/import context so prompts like "Move the ChatGPT draft into my notes" do not match. */
const GENERIC_EN_IMPORT_VERB = /\b(?:move|transfer|load|upload)\b/i;
const CHATGPT_HISTORY_CONTEXT =
  /\b(?:from\s+chat\s*gpt|chat\s*gpt\s+(?:chats?|conversations?|history|export|data|memor(?:y|ies)|zip)|chats?|conversations?|history|export|over|into\s+manut)\b/i;

const NEGATED_IMPORT =
  /\b(?:don['\u2019]?t|do\s+not|never|no\s+need\s+to|not\s+going\s+to|stop)\s+(?:(?:ever|really|actually|just|even|yet|now|again|please|want\s+to|need\s+to|try\s+to)\s+)*(?:import|bring|migrate|transfer|move|export|load|upload)\b|(?:ไม่|อย่า)[^.,!?\n]{0,16}(?:นำเข้า|ย้าย|ดึง|ส่งออก)|(?:取り込ま|持ち込ま|インポートし|移行し|エクスポートし)(?:ない|なくて|ません|たくない)|(?:取り込み|持ち込み|インポート|移行|エクスポート)(?:は|も)?(?:しない|しません|不要|いらない|いりません)|(?:가져오|불러오|옮기|내보내|이전하)지|(?:가져올|불러올|옮길|내보낼|이전할)\s*필요\s*없|(?:가져오기|불러오기|옮기기|내보내기|이전)\s*(?:는|은)?\s*필요\s*없|(?:不要|不用|不想|不需要)\s*(?:导入|迁移|带入|转移|导出)/i;

// Lookbehind-free Chinese 别 refusal check (macOS 11 Safari forbids regex lookbehinds in built bundles).
const ZH_BIE_NEGATED_IMPORT = /别\s*(?:导入|迁移|带入|转移|导出)/g;
const ZH_FEN_WORD_PREFIX = /[部成身充十水养]/;

function hasZhBieNegation(text: string): boolean {
  ZH_BIE_NEGATED_IMPORT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ZH_BIE_NEGATED_IMPORT.exec(text)) !== null) {
    const idx = m.index;
    if (idx === 0 || text[idx - 1] !== "分") return true;
    if (idx >= 2 && ZH_FEN_WORD_PREFIX.test(text[idx - 2]!)) return true;
  }
  return false;
}

/** Matches an explicit user request in chat to import from ChatGPT (EN, TH, JA, KO, ZH). Pure and side-effect free:
 *  opening the inline offer never reads or accesses any file before selection and consent. */
export function matchChatgptImportRequest(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.length > MAX_CHATGPT_MATCH_CHARS) return false;
  if (!MENTIONS_CHATGPT.test(clean)) return false;
  if (NEGATED_IMPORT.test(clean) || hasZhBieNegation(clean)) return false;
  if (SPECIFIC_IMPORT_INTENT.test(clean)) return true;
  return GENERIC_EN_IMPORT_VERB.test(clean) && CHATGPT_HISTORY_CONTEXT.test(clean);
}
