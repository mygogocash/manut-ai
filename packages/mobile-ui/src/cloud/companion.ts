import { maskSecrets } from "@manut/mask-secrets";
import {
  generateRequestId,
  type ChatSendStreamOutcome,
  type ChatStopResult,
  type ChatStreamCallbacks,
  type ChatStreamOutcome,
} from "./chatStream";
import { parseMessageJob, type MessageJob } from "./given";

/// The workspace's lifelong conversation with Manut (item 342, Gate G4; docs/pilot-api.md, "Chat", "The companion"), apart
/// from how it is drawn, so each rule is tested on its own (apps/web/test/appCompanion.test.ts, test/cloudReads.test.ts).
/// Lifted from `/app/` (apps/web/src/app/companion.ts, which now hands its `PilotApi` to it) by item 341e, so the phone reads
/// the same conversation by the same rules through the shared cloud client (`companionApi` in reads.ts).
///
/// The API keeps the companion as segments, each an ordinary thread of at most 1,000 messages; a new one starts when the live
/// one is full. The person sees one conversation: the newest page of the live segment first, then, as they scroll up, the
/// pages before it, and past a segment's first message the newest page of the segment before, with nothing drawn between
/// them. A page that ends at a segment's start is topped up from the segment before in the same read, so a rollover never
/// shows as a short page or an empty screen.
///
/// Everything here is read field by field from the answer, as the app reads approvals (asks.ts), and kept in the page's
/// memory only. Sending is the one write, `thread: "companion"`, the owner's words alone.

/// A web route's answer: its status and its JSON body, whatever the status. `retryAfter` carries whole seconds from a
/// `retry-after` header when a transport provides it alongside the body.
export type WebAnswer = { status: number; body: unknown; retryAfter?: number };

/// The four calls the conversation needs, each answering whatever the status and throwing only when no answer came: `/app/`
/// gives its `PilotApi`'s web routes, the phone the shared cloud client. `reopen` reads the person's workspaces, which opens
/// a workspace session that ended (`POST /v1/web/shops`).
export interface CompanionApi {
  companion(shop: string): Promise<WebAnswer>;
  thread(shop: string, id: string, page?: { before?: string; limit?: number }): Promise<WebAnswer>;
  send(input: { shop: string; text: string; file?: { name: string; text: string }; characterId?: string }): Promise<WebAnswer>;
  /** Content-negotiated streaming send (`Accept: application/x-ndjson, application/json`, `X-Manut-Request-Id`). */
  sendStream?(
    input: { shop: string; text: string; file?: { name: string; text: string }; characterId?: string },
    callbacks: ChatStreamCallbacks,
  ): Promise<ChatSendStreamOutcome>;
  /** Graceful stop for an active streamed turn (`POST /v1/web/chat/stop` `{ shop, requestId }`). */
  stopChatTurn?(shop: string, requestId: string): Promise<ChatStopResult>;
  /// Absent where the host wants a refused session handed back to its own account check instead (the phone, item 341e).
  reopen?(): Promise<unknown>;
}

/// How many messages one read brings, at least, when there are that many.
export const COMPANION_PAGE = 30;

export type CompanionMessage = {
  /// Unique in the whole conversation: the segment's id and the message's (`m1`, `m2`, … restart in each segment).
  key: string;
  from: "owner" | "buddy";
  text: string;
  /// ms
  at: number;
  /// The owner's message only (item 343): when the server let it through to the model, in ms. Only a message with one shows
  /// Seen; none is ever assumed, so a message kept before item 343, or one whose `seenAt` cannot be read, shows none.
  seenAt?: number;
  /// The owner's message only: the text file that went with it, by name and length (the words stay on the server).
  file?: { name: string; chars: number };
  /// A buddy message with no words of its own that says a request was given to a team member (item 383c5).
  job?: MessageJob;
  /// Assistant replies only: the sanitized model name that wrote this answer, never a key, account, secret, or price.
  model?: string;
  /// Assistant replies only: how the server ended the reply (for example `"stopped"` or `"end_turn"`).
  stopReason?: string;
};

export type Segment = { id: string; segment: number };

/// Why the companion could not be read or a message not sent, as the person is told it.
export type CompanionRefusal =
  | "offline"
  | "signed_out"
  | "session_ended"
  | "owner_only"
  | "switched_off"
  | "consent_required"
  | "rate_limited"
  | "budget_exceeded"
  | "companion_full"
  | "not_configured"
  | "too_long"
  | "bad_file"
  | "unavailable";

/// The refusals sending the same words again cannot change until someone does something elsewhere (the operator, the
/// owner's consent, the budget, a segment removed): the message says why, with no Try again.
const FINAL: ReadonlySet<CompanionRefusal> = new Set(["owner_only", "switched_off", "consent_required", "budget_exceeded", "companion_full", "not_configured", "too_long", "bad_file", "signed_out"]);
export const finalCompanionRefusal = (why: CompanionRefusal): boolean => FINAL.has(why);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

const MODEL_NAME_MAX_CHARS = 80;
const KNOWN_PROVIDER_PREFIX = /^(?:anthropic|openai|google|deepseek|mistral|xai|qwen|meta-llama|meta|cohere)\//i;
const MODEL_SAFE_CHARS = /^[A-Za-z0-9][A-Za-z0-9 ._:()-]{0,79}$/;
const MODEL_HAS_LETTER = /[A-Za-z]/;
const MODEL_KEY_PATTERN =
  /(?:^|[\s:(/_])(?:(?:sk|pk|rk|ak|pat)[-_][A-Za-z0-9_-]{4,}|(?:ghp|gho|ghu|ghs|xox[baprs])_[A-Za-z0-9_-]{4,}|(?:AIza|eyJ)[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{8,}|(?:Bearer|Basic|Token)\s+\S+)/i;
const MODEL_FORBIDDEN_WORDS =
  /(?<![A-Za-z])(?:api[_-]?key|secret|token|tokens|password|passwd|auth|cookie|session|account|acct|email|user|owner|org|usd|thb|eur|gbp|jpy|baht|satang|cost|price|cent|cents|micros)(?![A-Za-z])|(?:^|[^A-Za-z])per\s*1m(?![A-Za-z])|\/\s*1m(?![A-Za-z])/i;
const MODEL_FORBIDDEN_SYMBOLS = /[฿$€£¥@?&=]|[\p{Cc}\p{Zl}\p{Zp}]|:\/\//u;
const MODEL_BARE_HOSTNAME =
  /(?:^|[\s:(/])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|co|dev|app|xyz|edu|gov|local|internal|example|test|localhost)(?=$|[\s:)/])/i;
const MODEL_LONG_DIGIT_SEQ = /(?:\d[\s-]?){10,}/;

/// Extracts a safe displayable model name only, rejecting keys, tokens, secrets, accounts, emails, hostnames, URLs,
/// payment/phone numbers, and prices.
export function sanitizeModelName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "" || [...trimmed].length > MODEL_NAME_MAX_CHARS) return null;
  if (MODEL_FORBIDDEN_SYMBOLS.test(trimmed) || MODEL_BARE_HOSTNAME.test(trimmed)) return null;
  if (maskSecrets(trimmed) !== trimmed) return null;
  const candidate = trimmed.replace(KNOWN_PROVIDER_PREFIX, "").trim();
  if (candidate === "" || [...candidate].length > MODEL_NAME_MAX_CHARS) return null;
  if (!MODEL_SAFE_CHARS.test(candidate) || !MODEL_HAS_LETTER.test(candidate)) return null;
  if (MODEL_LONG_DIGIT_SEQ.test(candidate)) return null;
  if (MODEL_KEY_PATTERN.test(candidate) || MODEL_FORBIDDEN_WORDS.test(candidate) || MODEL_BARE_HOSTNAME.test(candidate)) return null;
  if (maskSecrets(candidate) !== candidate) return null;
  return candidate;
}

export const MAX_RETRY_AFTER_SECONDS = 7 * 24 * 60 * 60;
export const MAX_DATE_MS = 8_640_000_000_000_000;
const STRICT_ISO_TIMESTAMP_RE =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function positiveSeconds(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return undefined;
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.ceil(v)));
}

/// Whole seconds until the next request is allowed, read from the JSON body first and falling back to a transport header.
export function retryAfterOf(answer: WebAnswer): number | undefined {
  const fromBody = isObj(answer.body) ? positiveSeconds(answer.body.retryAfter) : undefined;
  return fromBody ?? positiveSeconds(answer.retryAfter);
}

/// Absolute reset timestamp in milliseconds when the server provides a valid future `resetAt` (strict ISO-8601 string
/// or epoch ms bounded to `[nowMs + 1, min(MAX_DATE_MS, nowMs + 7d)]`). Rejects loose strings, past timestamps, and
/// out-of-range numbers that would throw `RangeError` when formatted.
export function resetAtOf(answer: WebAnswer, nowMs: number = Date.now()): number | undefined {
  if (!isObj(answer.body) || answer.body.resetAt === undefined) return undefined;
  const raw = answer.body.resetAt;
  let parsed: number;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!STRICT_ISO_TIMESTAMP_RE.test(trimmed)) return undefined;
    parsed = Date.parse(trimmed);
  } else if (typeof raw === "number" && Number.isSafeInteger(raw)) {
    parsed = raw;
  } else {
    return undefined;
  }
  if (!Number.isFinite(parsed) || !Number.isFinite(nowMs)) return undefined;
  const maxAllowed = Math.min(MAX_DATE_MS, nowMs + MAX_RETRY_AFTER_SECONDS * 1000);
  return parsed > nowMs && parsed <= maxAllowed ? parsed : undefined;
}

function segmentOf(v: unknown): Segment | null {
  if (!isObj(v) || typeof v.id !== "string" || v.id === "") return null;
  return { id: v.id, segment: typeof v.segment === "number" && Number.isFinite(v.segment) ? v.segment : 0 };
}

function messageOf(segment: string, v: unknown): CompanionMessage | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.text !== "string" || (v.from !== "owner" && v.from !== "buddy")) return null;
  const at = typeof v.at === "string" ? Date.parse(v.at) : Number.NaN;
  const mine = v.from === "owner";
  const seenAt = mine && typeof v.seenAt === "string" ? Date.parse(v.seenAt) : Number.NaN;
  const file = mine && isObj(v.file) && typeof v.file.name === "string" && typeof v.file.chars === "number" && Number.isSafeInteger(v.file.chars)
    ? { name: v.file.name, chars: v.file.chars } : null;
  const job = !mine ? parseMessageJob(v.job) : undefined;
  const model = !mine && !job ? sanitizeModelName(v.model) : null;
  const stopReason = !mine && typeof v.stopReason === "string" && v.stopReason ? v.stopReason : null;
  return { key: `${segment}/${v.id}`, from: v.from, text: v.text, at: Number.isNaN(at) ? 0 : at,
    ...(Number.isNaN(seenAt) ? {} : { seenAt }), ...(file ? { file } : {}), ...(job ? { job } : {}), ...(model ? { model } : {}),
    ...(stopReason ? { stopReason } : {}) };
}

/// What a refused answer means, by its status and `error`.
export function refusalOf(answer: WebAnswer): CompanionRefusal {
  const error = isObj(answer.body) && typeof answer.body.error === "string" ? answer.body.error : "";
  if (answer.status === 401) return error === "signed_out" ? "signed_out" : "session_ended";
  switch (error) {
    case "owner_only":
      return "owner_only";
    case "feature_disabled":
      return "switched_off";
    case "consent_required":
      return "consent_required";
    case "rate_limited":
      return "rate_limited";
    case "budget_exceeded":
    case "not_counted_in":
      return "budget_exceeded";
    case "companion_full":
      return "companion_full";
    case "not_configured":
      return "not_configured";
    case "text_too_long":
      return "too_long";
    // The server's own checks of an attached file (item 343): the sheet checks the same first, so this is rare.
    case "invalid_file":
    case "file_too_long":
      return "bad_file";
    default:
      // A 403 for any other reason ends the session as it does for every other read (`endsSession`); a 503 stays
      // unavailable (CodeRabbit on #571).
      return answer.status === 403 ? "session_ended" : "unavailable";
  }
}

/// The conversation as far as it has been read.
export type Pager = {
  /// Oldest first.
  messages: CompanionMessage[];
  /// The segments not yet begun, newest first.
  queue: Segment[];
  /// Where the next read starts: the segment being read and the message to read before, or null to begin the next one.
  cursor: { segment: Segment; before: string } | null;
  /// Every message there is has been read.
  done: boolean;
  /// The live segment's id, or null before the first message.
  live: string | null;
  /// Whether the API would accept a message now (its `buddyChat` switch is on). Voice and Call send on their own, so they are
  /// offered only when this is true; an older API that does not say is taken as able, as it was before the field.
  canSend: boolean;
};

export type Read<T> = { ok: true; value: T } | { ok: false; why: CompanionRefusal; retryAfter?: number; resetAt?: number };

function failRead(why: CompanionRefusal, retryAfter?: number, resetAt?: number): Extract<Read<never>, { ok: false }> {
  return {
    ok: false,
    why,
    ...(retryAfter !== undefined ? { retryAfter } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
  };
}

async function ask(run: () => Promise<WebAnswer>): Promise<Read<Obj> & { status?: number; error?: string; callId?: string }> {
  let answer: WebAnswer;
  try {
    answer = await run();
  } catch {
    return { ok: false, why: "offline" };
  }
  if (answer.status !== 200 || !isObj(answer.body)) {
    const error = isObj(answer.body) && typeof answer.body.error === "string" ? answer.body.error : "";
    const callId = isObj(answer.body) && typeof answer.body.callId === "string" ? answer.body.callId : "";
    const why = refusalOf(answer);
    const retryAfter = why === "rate_limited" ? retryAfterOf(answer) : undefined;
    const resetAt = why === "rate_limited" ? resetAtOf(answer) : undefined;
    return {
      ok: false,
      why,
      status: answer.status,
      ...(error ? { error } : {}),
      ...(callId ? { callId } : {}),
      ...(retryAfter !== undefined ? { retryAfter } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}),
    };
  }
  return { ok: true, value: answer.body };
}

/// Reads the earlier messages until at least `want` more are held or none are left, crossing from a segment's first
/// message into the segment before it as if there were no boundary. Returns the pager it was given, grown.
export async function readOlder(api: CompanionApi, shop: string, pager: Pager, want = COMPANION_PAGE): Promise<Read<Pager>> {
  let { queue, cursor } = pager;
  // Each page read, newest first; they go above what is held, oldest first, once the reading stops.
  const pages: CompanionMessage[][] = [];
  const held = new Set(pager.messages.map((one) => one.key));
  const messages = () => [...pages.toReversed().flat(), ...pager.messages];
  let gathered = 0;
  let reopened = false;
  while (gathered < want) {
    if (cursor === null) {
      const [next, ...rest] = queue;
      if (!next) return { ok: true, value: { ...pager, messages: messages(), queue, cursor: null, done: true } };
      queue = rest;
      cursor = { segment: next, before: "" };
    }
    const { segment, before } = cursor;
    const read = await ask(() => api.thread(shop, segment.id, { ...(before ? { before } : {}), limit: Math.min(200, Math.max(want - gathered, 1)) }));
    if (!read.ok && read.status === 404) {
      // The owner removed this segment since the companion was read (its removal approval): the conversation reads on
      // from the segment before it.
      cursor = null;
      continue;
    }
    if (!read.ok && read.why === "session_ended" && !reopened && api.reopen) {
      // The workspace session ended since the conversation was opened. It is opened again once, as openCompanion does, and
      // this page is read again, so pressing Show earlier messages never repeats a read that cannot succeed.
      reopened = true;
      try {
        await api.reopen?.();
      } catch {
        return { ok: false, why: "offline" };
      }
      continue;
    }
    if (!read.ok) return failRead(read.why, read.retryAfter, read.resetAt);
    const page = Array.isArray(read.value.messages) ? read.value.messages : [];
    const older = page.map((one) => messageOf(segment.id, one)).filter((one): one is CompanionMessage => one !== null);
    const fresh = older.filter((one) => !held.has(one.key));
    for (const one of fresh) held.add(one.key);
    pages.push(fresh);
    gathered += older.length;
    const next = read.value.next;
    cursor = typeof next === "string" && next !== "" && older.length > 0 ? { segment, before: next } : null;
  }
  return { ok: true, value: { ...pager, messages: messages(), queue, cursor, done: cursor === null && queue.length === 0 } };
}

/// Opens the conversation: which segments there are, and the newest page of it.
export async function openCompanion(api: CompanionApi, shop: string, want = COMPANION_PAGE): Promise<Read<Pager>> {
  let read = await ask(() => api.companion(shop));
  // A person still signed in whose workspace session ended gets it opened again, once, by reading their workspaces (as
  // needs.ts does), and the read is made again. Otherwise the conversation would stay shut until the tab was left and opened.
  if (!read.ok && read.why === "session_ended" && api.reopen) {
    try {
      await api.reopen?.();
    } catch {
      return { ok: false, why: "offline" };
    }
    read = await ask(() => api.companion(shop));
  }
  if (!read.ok) return failRead(read.why, read.retryAfter, read.resetAt);
  const current = segmentOf(read.value.current);
  const earlier = (Array.isArray(read.value.earlier) ? read.value.earlier : []).map(segmentOf).filter((one): one is Segment => one !== null);
  // Newest first by number, whatever order the answer came in; a segment named twice is read once.
  const seen = new Set<string>();
  const queue = [...(current ? [current] : []), ...earlier]
    .toSorted((a, b) => b.segment - a.segment)
    .filter((one) => (seen.has(one.id) ? false : (seen.add(one.id), true)));
  const empty: Pager = { messages: [], queue, cursor: null, done: queue.length === 0, live: current?.id ?? null, canSend: read.value.canSend !== false };
  return queue.length === 0 ? { ok: true, value: empty } : readOlder(api, shop, empty, want);
}

/// How long a send waits on the reread of history after the server has taken its words.
export const RECONCILE_MS = 8000;

/// Whether the owner's chat switch lets a message through now, read alone (no messages), so an open conversation learns of a
/// switch turned off or back on without paging. Null when the read failed: the caller keeps what it knew.
export async function readCanSend(api: CompanionApi, shop: string): Promise<boolean | null> {
  const read = await readCanSendWhy(api, shop);
  return read.ok ? read.value : null;
}

/// The same read with its refusal kept, so a caller can tell an ended session (which it must act on) from a transport
/// failure (where it keeps what it knew).
export async function readCanSendWhy(api: CompanionApi, shop: string): Promise<Read<boolean>> {
  const read = await ask(() => api.companion(shop));
  return read.ok ? { ok: true, value: read.value.canSend !== false } : failRead(read.why, read.retryAfter, read.resetAt);
}

/** Merges one confirmed `{ thread, message, answer, model? }` receipt into `pager`, reconciling any missed tail from
 *  other devices or a segment rollover inside `RECONCILE_MS`. Always uses the exact server-saved `answer`. */
async function mergeConfirmedExchange(
  api: CompanionApi,
  shop: string,
  pager: Pager,
  receipt: Obj,
): Promise<Read<Pager & { answer: CompanionMessage; ended?: CompanionRefusal }>> {
  const thread = segmentOf(receipt.thread);
  const sentMessage = thread ? messageOf(thread.id, receipt.message) : null;
  const rawAnswer = thread ? messageOf(thread.id, receipt.answer) : null;
  const topModel = rawAnswer && !rawAnswer.model && !rawAnswer.job ? sanitizeModelName(receipt.model) : null;
  const answer = rawAnswer ? (topModel ? { ...rawAnswer, model: topModel } : rawAnswer) : null;
  // A 200 whose receipt lacks a valid segment or exchange cannot prove the commit landed safely: treat as unconfirmed
  // ("offline", never clearing the outgoing message or inviting a second POST).
  if (!thread || !sentMessage || !answer) return { ok: false, why: "offline" };
  const written = [sentMessage, answer];
  const held = new Set(pager.messages.map((one) => one.key));
  const fresh = written.filter((one) => !held.has(one.key));
  const appended = { ...pager, messages: [...pager.messages, ...fresh], live: thread.id, answer };
  // A pager that holds nothing takes the shortcut only for the conversation's first send, which is segment 1. A later
  // segment's m1 after an empty pager is a rollover, and the older history is still to be offered, so it reads again.
  if (fresh.length === 0 || (continues(pager.messages.at(-1), thread.id, fresh[0]!) && (pager.messages.length > 0 || thread.segment === 1))) {
    return { ok: true, value: appended };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gave = new Promise<"late">((done) => {
    timer = setTimeout(() => done("late"), RECONCILE_MS);
  });
  if (pager.messages.length === 0) {
    const reopened = await Promise.race([openCompanion(api, shop, Math.max(COMPANION_PAGE, written.length + 2)), gave]);
    clearTimeout(timer);
    if (reopened === "late") return { ok: true, value: appended };
    if (!reopened.ok) return reopened.why === "signed_out" || reopened.why === "session_ended" ? { ok: true, value: { ...appended, ended: reopened.why } } : { ok: true, value: appended };
    return written.every((one) => reopened.value.messages.some((m) => m.key === one.key)) ? { ok: true, value: { ...reopened.value, answer } } : { ok: true, value: appended };
  }
  const missing = await Promise.race([readTail(api, shop, pager.messages.at(-1)?.key.split("/")[0], thread.id, held), gave]);
  clearTimeout(timer);
  if (missing === "late") return { ok: true, value: appended };
  if (!Array.isArray(missing)) {
    return missing === "signed_out" || missing === "session_ended" ? { ok: true, value: { ...appended, ended: missing } } : { ok: true, value: appended };
  }
  const merged = new Set(held);
  const tail = [...missing, ...fresh].filter((one) => !merged.has(one.key) && (merged.add(one.key), true));
  return { ok: true, value: { ...pager, messages: [...pager.messages, ...tail], live: thread.id, answer } };
}

/// Sends the owner's words to the companion. On success the pager holds the message and Manut's answer at its end, and
/// knows the segment they were written to (a new one at a rollover, which needs nothing else from the page).
export async function sendToCompanion(
  api: CompanionApi,
  shop: string,
  text: string,
  pager: Pager,
  file?: { name: string; text: string },
  characterId?: string,
): Promise<Read<Pager & { answer: CompanionMessage | null; ended?: CompanionRefusal }>> {
  const payload = { shop, text, ...(file ? { file } : {}), ...(characterId ? { characterId } : {}) };
  let read = await ask(() => api.send(payload));
  // As in openCompanion: an ended workspace session is opened again once and the send made again. A 401 means the message
  // was not accepted, so sending it again cannot write it twice.
  if (!read.ok && read.why === "session_ended" && api.reopen) {
    try {
      await api.reopen?.();
    } catch {
      return { ok: false, why: "offline" };
    }
    read = await ask(() => api.send(payload));
  }
  if (!read.ok) {
    // A 200 whose receipt could not be read as an object (e.g. JSON null) or a failed commit after the model answered
    // (503 `chat_unavailable` with `callId`) may already have stored the exchange: treat as unconfirmed ("offline").
    // Pre-admission 503 `chat_unavailable` carries no `callId` and stays retryable (`"unavailable"`).
    const unconfirmed =
      read.status === 200 || (read.status === 503 && read.error === "chat_unavailable" && Boolean(read.callId));
    return unconfirmed ? { ok: false, why: "offline" } : failRead(read.why, read.retryAfter, read.resetAt);
  }
  return mergeConfirmedExchange(api, shop, pager, read.value);
}

export type StreamSendResult =
  | {
      readonly ok: true;
      readonly value: Pager & {
        readonly answer: CompanionMessage | null;
        readonly outcome: ChatStreamOutcome;
        readonly committed: boolean;
        readonly ended?: CompanionRefusal;
      };
    }
  | {
      readonly ok: false;
      readonly why: CompanionRefusal;
      readonly retryAfter?: number;
      readonly resetAt?: number;
      readonly dropped?: true;
      readonly aborted?: true;
      readonly retryable?: boolean;
    };

/** Content-negotiated streaming send to the companion: streams NDJSON deltas when the server answers
 *  `200 application/x-ndjson`, falls back cleanly to `200 application/json` in 1 round trip with zero retry,
 *  replaces streamed text with the exact saved server `answer` on `done`, and signals dropped streams for reload reconciliation. */
export async function sendToCompanionStream(
  api: CompanionApi,
  shop: string,
  text: string,
  pager: Pager,
  options: {
    file?: { name: string; text: string };
    characterId?: string;
    requestId?: string;
    signal?: AbortSignal;
    onStart?: ChatStreamCallbacks["onStart"];
    onDelta?: ChatStreamCallbacks["onDelta"];
    onDone?: ChatStreamCallbacks["onDone"];
    onErrorFrame?: ChatStreamCallbacks["onErrorFrame"];
  } = {},
): Promise<StreamSendResult> {
  if (!api.sendStream) {
    const plain = await sendToCompanion(api, shop, text, pager, options.file, options.characterId);
    if (!plain.ok) return plain;
    return { ok: true, value: { ...plain.value, outcome: "done", committed: true } };
  }

  const payload = {
    shop,
    text,
    ...(options.file ? { file: options.file } : {}),
    ...(options.characterId ? { characterId: options.characterId } : {}),
  };

  const runOnce = async (reqId: string): Promise<ChatSendStreamOutcome | null> => {
    try {
      return await api.sendStream!(payload, {
        requestId: reqId,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onStart ? { onStart: options.onStart } : {}),
        ...(options.onDelta ? { onDelta: options.onDelta } : {}),
        ...(options.onDone ? { onDone: options.onDone } : {}),
        ...(options.onErrorFrame ? { onErrorFrame: options.onErrorFrame } : {}),
      });
    } catch {
      return options.signal?.aborted ? { kind: "stream_aborted" } : null;
    }
  };

  const requestId = options.requestId ?? generateRequestId();
  let outcome = await runOnce(requestId);
  if (
    outcome !== null &&
    outcome.kind === "json" &&
    outcome.status === 401 &&
    refusalOf(outcome) === "session_ended" &&
    api.reopen &&
    !options.signal?.aborted
  ) {
    try {
      await api.reopen();
    } catch {
      return { ok: false, why: "offline" };
    }
    if (options.signal?.aborted) return { ok: false, why: "offline", aborted: true };
    outcome = await runOnce(requestId);
  }

  if (outcome === null) return { ok: false, why: "offline" };
  if (outcome.kind === "stream_aborted") return { ok: false, why: "offline", aborted: true };
  if (outcome.kind === "stream_dropped") return { ok: false, why: "offline", dropped: true };

  if (outcome.kind === "json") {
    if (outcome.status !== 200 || !isObj(outcome.body)) {
      const error = isObj(outcome.body) && typeof outcome.body.error === "string" ? outcome.body.error : "";
      const callId = isObj(outcome.body) && typeof outcome.body.callId === "string" ? outcome.body.callId : "";
      const why = refusalOf(outcome);
      const retryAfter = why === "rate_limited" ? retryAfterOf(outcome) : undefined;
      const resetAt = why === "rate_limited" ? resetAtOf(outcome) : undefined;
      const unconfirmed =
        outcome.status === 200 ||
        (outcome.status === 409 && error === "already_sent") ||
        (outcome.status === 503 && error === "chat_unavailable" && Boolean(callId));
      return unconfirmed ? { ok: false, why: "offline" } : failRead(why, retryAfter, resetAt);
    }
    const merged = await mergeConfirmedExchange(api, shop, pager, outcome.body);
    if (!merged.ok) return merged;
    return { ok: true, value: { ...merged.value, outcome: "done", committed: true } };
  }

  if (outcome.kind === "stream_done") {
    const frame = outcome.frame;
    if (frame.committed) {
      const merged = await mergeConfirmedExchange(api, shop, pager, {
        thread: frame.thread,
        message: frame.message,
        answer: frame.answer,
        model: frame.model,
      });
      if (!merged.ok) return { ok: false, why: "offline", dropped: true };
      return { ok: true, value: { ...merged.value, outcome: frame.outcome, committed: true } };
    }
    if (frame.error) {
      // A failed post-model commit (`chat_unavailable`) may already have persisted on the server — including after an
      // explicit Stop (`outcome: "stopped"`, `committed: false`, `error: "chat_unavailable"`): reconcile via reload
      // instead of treating it as a confirmed uncommitted stop or inviting a double-send.
      if (frame.error === "chat_unavailable") {
        return { ok: false, why: "offline", dropped: true };
      }
      const why = refusalOf({ status: 503, body: { error: frame.error } });
      return { ok: false, why, retryable: !finalCompanionRefusal(why) };
    }
    if (frame.outcome === "stopped") {
      return { ok: true, value: { ...pager, answer: null, outcome: "stopped", committed: false } };
    }
    return { ok: false, why: "unavailable", retryable: true };
  }

  // `stream_error` frame
  const errFrame = outcome.frame;
  if (errFrame.committed && errFrame.thread && errFrame.message && errFrame.answer) {
    const merged = await mergeConfirmedExchange(api, shop, pager, {
      thread: errFrame.thread,
      message: errFrame.message,
      answer: errFrame.answer,
    });
    if (merged.ok) {
      return { ok: true, value: { ...merged.value, outcome: "error", committed: true } };
    }
  }
  const why = refusalOf({ status: 503, body: { error: errFrame.error } });
  const unconfirmed = errFrame.error === "chat_unavailable" && Boolean(errFrame.callId);
  return unconfirmed
    ? { ok: false, why: "offline", dropped: true }
    : { ok: false, why, ...(errFrame.retryable !== undefined ? { retryable: errFrame.retryable } : {}) };
}

export type ReconcileDroppedResult =
  | { readonly status: "landed"; readonly pager: Pager; readonly answer: CompanionMessage }
  | { readonly status: "not_yet"; readonly pager: Pager }
  | { readonly status: "ended"; readonly why: "signed_out" | "session_ended" }
  | { readonly status: "offline" };

/** Finds the buddy reply for an exchange added strictly after `beforeKeys` whose immediately preceding
 *  owner message matches `expectedOwnerText` (raw trimmed or secret-masked trimmed). Zero fallback guessing. */
export function findSavedCompanionAnswer(
  messages: readonly CompanionMessage[],
  expectedOwnerText: string,
  beforeKeys: ReadonlySet<string>,
): CompanionMessage | null {
  const trimmedExpected = expectedOwnerText.trim();
  const maskedExpected = maskSecrets(trimmedExpected).trim();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    if (beforeKeys.has(msg.key)) continue;
    if (msg.from === "buddy") {
      const prev = i > 0 ? messages[i - 1] : undefined;
      const prevTrimmed = prev?.text.trim();
      if (
        prev &&
        prev.from === "owner" &&
        !beforeKeys.has(prev.key) &&
        (prevTrimmed === trimmedExpected || prevTrimmed === maskedExpected)
      ) {
        return msg;
      }
    }
  }
  return null;
}

/** Re-reads the companion from the server after an unexpected dropped stream or unconfirmed Stop to check whether
 *  the server finished saving the answer in the background (`waitUntil`), without ever sending a second POST. */
export async function reconcileDroppedCompanion(
  api: CompanionApi,
  shop: string,
  expectedOwnerText: string,
  beforeKeys: ReadonlySet<string>,
): Promise<ReconcileDroppedResult> {
  const read = await openCompanion(api, shop, COMPANION_PAGE);
  if (!read.ok) {
    if (read.why === "signed_out" || read.why === "session_ended") return { status: "ended", why: read.why };
    return { status: "offline" };
  }
  const answer = findSavedCompanionAnswer(read.value.messages, expectedOwnerText, beforeKeys);
  if (answer) return { status: "landed", pager: read.value, answer };
  return { status: "not_yet", pager: read.value };
}

/// The number in a message's id (`m33` is 33), or null for an id this build cannot order.
const numberOf = (key: string): number | null => {
  const match = /^m(\d+)$/.exec(key.slice(key.indexOf("/") + 1));
  return match ? Number(match[1]) : null;
};

/// Whether `first` follows `tail` with nothing between: the next number in the same segment, or the first message of an empty
/// conversation. A new segment (a rollover) is never taken on trust, since the old one may have grown after `tail`.
function continues(tail: CompanionMessage | undefined, segment: string, first: CompanionMessage): boolean {
  const at = numberOf(first.key);
  if (!tail) return at === 1;
  if (!tail.key.startsWith(`${segment}/`)) return false;
  const was = numberOf(tail.key);
  return at !== null && was !== null && at === was + 1;
}

/// The newest pages of a segment, read back until one holds a message already held (or the segment's start): what the page
/// has not seen of it, oldest first. Null when a read failed, so the caller keeps what it has.
async function readNewest(api: CompanionApi, shop: string, segment: string, held: ReadonlySet<string>): Promise<CompanionMessage[] | CompanionRefusal> {
  const pages: CompanionMessage[][] = [];
  let before = "";
  // A segment holds at most 1,000 messages, so five pages of 200 reach its start; the bound only guards a bad answer.
  for (let round = 0; round < 6; round += 1) {
    const read = await ask(() => api.thread(shop, segment, { ...(before ? { before } : {}), limit: 200 }));
    if (!read.ok) return read.why;
    const page = (Array.isArray(read.value.messages) ? read.value.messages : []).map((one) => messageOf(segment, one)).filter((one): one is CompanionMessage => one !== null);
    // On the page that reaches the held messages, everything up to the last one held is older than what the phone shows (a
    // 200-message page can reach back past the first held message), so only the suffix after it is new. Filtering by id alone
    // would append those older messages after the newest held one.
    const lastHeld = page.findLastIndex((one) => held.has(one.key));
    pages.push(page.slice(lastHeld + 1).filter((one) => !held.has(one.key)));
    const next = read.value.next;
    if (page.some((one) => held.has(one.key)) || typeof next !== "string" || next === "" || page.length === 0) break;
    before = next;
  }
  return pages.toReversed().flat();
}

/// What the page missed: the segment it last read to its end first (so a rollover leaves nothing behind), then the segment
/// the exchange was written to when that is another.
async function readTail(api: CompanionApi, shop: string, tailSegment: string | undefined, written: string, held: ReadonlySet<string>): Promise<CompanionMessage[] | CompanionRefusal> {
  const segments = tailSegment && tailSegment !== written ? [tailSegment, written] : [written];
  const out: CompanionMessage[] = [];
  for (const segment of segments) {
    const more = await readNewest(api, shop, segment, held);
    if (!Array.isArray(more)) return more;
    out.push(...more);
  }
  return out;
}

/// Tab-scoped draft persistence (`sessionStorage` only, never `localStorage`): keyed strictly by person and workspace,
/// cleared immediately on sign-out, and never storing attached file bytes, text, or filenames.
export const COMPANION_DRAFT_PREFIX = "manut.companion.draft.v1:";
export const COMPANION_SIGN_OUT_EVENT = "manut:sign-out";
const COMPANION_DRAFT_ENTRY_MAX_CHARS = 8_000;
const COMPANION_DRAFT_QUOTE_MAX_CHARS = 1_000;
const COMPANION_DRAFT_MAX_PAUSED = 8;
export const COMPANION_DRAFT_MAX_KNOWN_IDS = 100;
const COMPANION_DRAFT_KNOWN_ID_MAX_CHARS = 128;
const COMPANION_DRAFT_REQUEST_ID_MAX_CHARS = 128;

function capCodePoints(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

export interface CompanionDraftScope {
  readonly person: string;
  readonly workspace: string;
}

export interface CompanionPausedDraft {
  readonly text: string;
  readonly quote?: string;
  readonly hadFile?: true;
}

/** One dispatched message whose server receipt has not yet landed: kept separate from unsent composer `text` so a
 *  mid-answer reload never puts an already-accepted question back into the box, while still recovering the words if
 *  the request never reached the server. Never stores file bytes or filenames. */
export interface CompanionUnconfirmedSend {
  readonly text: string;
  readonly quote?: string;
  readonly hadFile?: true;
  readonly requestId?: string;
  readonly knownIds: readonly string[];
}

export interface CompanionDraft {
  readonly text: string;
  readonly quote?: string;
  readonly hadFile?: true;
  readonly paused?: readonly CompanionPausedDraft[];
  readonly unconfirmed?: CompanionUnconfirmedSend;
}

function sanitizePausedEntries(raw: unknown): CompanionPausedDraft[] {
  if (!Array.isArray(raw)) return [];
  const out: CompanionPausedDraft[] = [];
  for (const item of raw) {
    if (out.length >= COMPANION_DRAFT_MAX_PAUSED) break;
    if (!isObj(item) || typeof item.text !== "string") continue;
    const text = capCodePoints(item.text, COMPANION_DRAFT_ENTRY_MAX_CHARS);
    const rawQuote = typeof item.quote === "string" && item.quote.trim() !== "" ? capCodePoints(item.quote, COMPANION_DRAFT_QUOTE_MAX_CHARS) : undefined;
    const hadFile = item.hadFile === true;
    if (text === "" && !rawQuote && !hadFile) continue;
    out.push({
      text,
      ...(rawQuote ? { quote: rawQuote } : {}),
      ...(hadFile ? { hadFile: true as const } : {}),
    });
  }
  return out;
}

function sanitizeUnconfirmedSend(raw: unknown): CompanionUnconfirmedSend | undefined {
  if (!isObj(raw) || typeof raw.text !== "string") return undefined;
  const text = capCodePoints(raw.text, COMPANION_DRAFT_ENTRY_MAX_CHARS);
  const quote =
    typeof raw.quote === "string" && raw.quote.trim() !== ""
      ? capCodePoints(raw.quote, COMPANION_DRAFT_QUOTE_MAX_CHARS)
      : undefined;
  const hadFile = raw.hadFile === true;
  if (text === "" && !quote && !hadFile) return undefined;
  const requestId =
    typeof raw.requestId === "string" && raw.requestId.trim() !== ""
      ? capCodePoints(raw.requestId.trim(), COMPANION_DRAFT_REQUEST_ID_MAX_CHARS)
      : undefined;
  const rawKnown = Array.isArray(raw.knownIds) ? raw.knownIds : [];
  const seen = new Set<string>();
  const knownAll: string[] = [];
  for (const id of rawKnown) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (!trimmed) continue;
    const bounded = capCodePoints(trimmed, COMPANION_DRAFT_KNOWN_ID_MAX_CHARS);
    if (seen.has(bounded)) continue;
    seen.add(bounded);
    knownAll.push(bounded);
  }
  const knownIds = knownAll.length <= COMPANION_DRAFT_MAX_KNOWN_IDS ? knownAll : knownAll.slice(-COMPANION_DRAFT_MAX_KNOWN_IDS);
  return {
    text,
    ...(quote ? { quote } : {}),
    ...(hadFile ? { hadFile: true as const } : {}),
    ...(requestId ? { requestId } : {}),
    knownIds,
  };
}

/** Checks whether the server's loaded messages already contain the owner message for an unconfirmed in-flight send
 *  strictly outside `unconfirmed.knownIds` (matching raw trimmed or secret-masked trimmed wire text, or a new
 *  file-bearing owner message for file-only / quote-only-with-file sends). Zero fallback guessing. */
export function hasSavedUnconfirmedSend(
  messages: readonly {
    readonly key?: string;
    readonly id?: string;
    readonly from: "owner" | "buddy";
    readonly text: string;
    readonly file?: unknown;
  }[],
  unconfirmed: CompanionUnconfirmedSend,
): boolean {
  const known = new Set(unconfirmed.knownIds);
  const quotePrefix = unconfirmed.quote
    ? unconfirmed.quote
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n")
    : null;
  const expectedWire = quotePrefix
    ? unconfirmed.text.trim() !== ""
      ? `${quotePrefix}\n\n${unconfirmed.text}`
      : quotePrefix
    : unconfirmed.text;
  const trimmedExpected = expectedWire.trim();
  const maskedExpected = maskSecrets(trimmedExpected).trim();
  const maskedQuotePrefix = quotePrefix ? maskSecrets(quotePrefix.trim()).trim() : null;

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    const msgId = msg.key ?? msg.id ?? "";
    if (msgId !== "" && known.has(msgId)) return false;
    if (msg.from !== "owner") continue;
    const msgTrimmed = msg.text.trim();
    if (trimmedExpected !== "" && (msgTrimmed === trimmedExpected || msgTrimmed === maskedExpected)) {
      return true;
    }
    if (unconfirmed.hadFile && unconfirmed.text.trim() === "") {
      if (quotePrefix !== null) {
        const prefixMatch =
          msgTrimmed === quotePrefix.trim() ||
          msgTrimmed.startsWith(`${quotePrefix.trim()}\n\n`) ||
          (maskedQuotePrefix !== null &&
            (msgTrimmed === maskedQuotePrefix || msgTrimmed.startsWith(`${maskedQuotePrefix}\n\n`)));
        if (prefixMatch) return true;
      } else if (msg.file !== undefined) {
        return true;
      }
    }
  }
  return false;
}

/** Maximum extra older pages walked beyond page 1 when newer messages scrolled the pre-send boundary off page 1
 *  (3 pages total: up to 90 messages in ManutThread and 150 messages in CloudChatPage). */
export const UNCONFIRMED_MAX_EXTRA_PAGES = 2;

/** Returns true when older pages remain (`hasMorePages`) and either no pre-send `knownIds` exist (brand-new thread
 *  not yet scanned to its start) or none of those `knownIds` appeared in `messages`, meaning newer messages may have
 *  pushed an accepted send off the scanned pages. */
export function isUnconfirmedBoundaryBeyondPage(
  messages: readonly { readonly key?: string; readonly id?: string }[],
  unconfirmed: CompanionUnconfirmedSend,
  hasMorePages: boolean,
): boolean {
  if (!hasMorePages) return false;
  if (unconfirmed.knownIds.length === 0) return true;
  const known = new Set(unconfirmed.knownIds);
  for (const msg of messages) {
    const msgId = msg.key ?? msg.id ?? "";
    if (msgId !== "" && known.has(msgId)) return false;
  }
  return true;
}

function defaultTabStorage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function companionDraftKey(scope: CompanionDraftScope | null | undefined): string | null {
  if (!scope) return null;
  const person = scope.person.trim();
  const workspace = scope.workspace.trim();
  if (!person || !workspace) return null;
  return `${COMPANION_DRAFT_PREFIX}${encodeURIComponent(person)}/${encodeURIComponent(workspace)}`;
}

/// Reads the tab-scoped draft for `(person, workspace)`, returning null when absent, empty, unscoped, or unreadable.
export function readCompanionDraft(
  scope: CompanionDraftScope | null | undefined,
  storage: Storage | null = defaultTabStorage(),
): CompanionDraft | null {
  const key = companionDraftKey(scope);
  if (!key || !storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isObj(parsed) || typeof parsed.text !== "string") return null;
    const text = capCodePoints(parsed.text, COMPANION_DRAFT_ENTRY_MAX_CHARS);
    const quote =
      typeof parsed.quote === "string" && parsed.quote.trim() !== ""
        ? capCodePoints(parsed.quote, COMPANION_DRAFT_QUOTE_MAX_CHARS)
        : undefined;
    const hadFile = parsed.hadFile === true;
    const paused = sanitizePausedEntries(parsed.paused);
    const unconfirmed = sanitizeUnconfirmedSend(parsed.unconfirmed);
    if (text === "" && !quote && !hadFile && paused.length === 0 && !unconfirmed) return null;
    return {
      text,
      ...(quote ? { quote } : {}),
      ...(hadFile ? { hadFile: true as const } : {}),
      ...(paused.length > 0 ? { paused } : {}),
      ...(unconfirmed ? { unconfirmed } : {}),
    };
  } catch {
    return null;
  }
}

/// Saves typed draft text, optional quote text, optional paused entries, an optional unconfirmed send entry, and only a
/// boolean `hadFile` flag (never file bytes or names) into tab-scoped `sessionStorage`. Removes the key when empty so idle
/// sessions write nothing to browser storage.
export function writeCompanionDraft(
  scope: CompanionDraftScope | null | undefined,
  draft: CompanionDraft,
  storage: Storage | null = defaultTabStorage(),
): void {
  const key = companionDraftKey(scope);
  if (!key || !storage) return;
  try {
    const text = capCodePoints(draft.text, COMPANION_DRAFT_ENTRY_MAX_CHARS);
    const quote =
      typeof draft.quote === "string" && draft.quote.trim() !== ""
        ? capCodePoints(draft.quote, COMPANION_DRAFT_QUOTE_MAX_CHARS)
        : undefined;
    const hadFile = draft.hadFile === true;
    const paused = sanitizePausedEntries(draft.paused);
    const unconfirmed = sanitizeUnconfirmedSend(draft.unconfirmed);
    if (text === "" && !quote && !hadFile && paused.length === 0 && !unconfirmed) {
      storage.removeItem(key);
      return;
    }
    const payload: CompanionDraft = {
      text,
      ...(quote ? { quote } : {}),
      ...(hadFile ? { hadFile: true as const } : {}),
      ...(paused.length > 0 ? { paused } : {}),
      ...(unconfirmed ? { unconfirmed } : {}),
    };
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore blocked or full sessionStorage; in-memory composer state stays intact.
  }
}

/// Removes saved tab drafts: one exact `(person, workspace)` key, one person's drafts, one workspace's drafts, or every draft on sign-out.
export function clearCompanionDrafts(
  scope?: Partial<CompanionDraftScope>,
  storage: Storage | null = defaultTabStorage(),
): void {
  if (!storage) return;
  try {
    const person = scope?.person?.trim() ?? "";
    const workspace = scope?.workspace?.trim() ?? "";
    if (person && workspace) {
      const exact = companionDraftKey({ person, workspace });
      if (exact) storage.removeItem(exact);
      return;
    }
    if (person) {
      const prefix = `${COMPANION_DRAFT_PREFIX}${encodeURIComponent(person)}/`;
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
      return;
    }
    if (workspace) {
      const suffix = `/${encodeURIComponent(workspace)}`;
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(COMPANION_DRAFT_PREFIX) && key.endsWith(suffix)) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
      return;
    }
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(COMPANION_DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Ignore blocked sessionStorage.
  }
}

/// Immediately purges any tab drafts belonging to a different person when a new person opens this tab.
export function purgeOtherPersonCompanionDrafts(
  person: string,
  storage: Storage | null = defaultTabStorage(),
): void {
  const active = person.trim();
  if (!active || !storage) return;
  const keepPrefix = `${COMPANION_DRAFT_PREFIX}${encodeURIComponent(active)}/`;
  try {
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(COMPANION_DRAFT_PREFIX) && !key.startsWith(keepPrefix)) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
  } catch {
    // Ignore blocked sessionStorage.
  }
}
