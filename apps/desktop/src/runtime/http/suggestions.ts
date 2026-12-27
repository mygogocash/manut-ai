// Manut's proactive job suggestions on the connected runtime (item 383e; docs/pilot-api.md, "Manut's job suggestions").
//
// Rules this module keeps:
// - Owner-only: a helper workspace returns `{ suggestion: null }` on read without calling the API, and refuses writes
//   with `owner_only`.
// - When the API answers `403 feature_disabled` or `404 not_found` (`chatJobs` stays off by default), this workspace is
//   quietly backed off in memory for `OFF_MS` (10 minutes) so opening Manut's chat does not spam requests; sign-out
//   clears the backoff and advances `forgetGen` so a late 403/404 from the previous session cannot poison the next one.
// - Strictly decodes every field of `JobSuggestion` and rejects `books_sheet` or unknown job kinds.
// - `chat.suggestion.accept` sends ONLY `{ key, requestId, expectedShop }` — never job kind, member, topic, or messageId.
//   Definite pre-start 503 refusals (`BEFORE_START`) report unavailable; only `start_unconfirmed`, codeless 5xx, or a
//   lost reply after leaving reports `UNCONFIRMED`.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import type { Msg } from "../../lib/protocol";
import { UNKEPT_LINE } from "../../threads/types";
import { OpError, UNCONFIRMED } from "../opError";
import { SUGGESTION_KEY_RE, type JobSuggestion, type SuggestionAcceptResult, type SuggestionEvent, type SuggestionOps } from "../suggestions";
import { API_ID, jobGiven, OFF_MS } from "./chatAsk";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";
import { TEAM } from "./view";

export const CHAT_SUGGESTIONS_PATH = "/v1/chat/suggestions";
export const CHAT_SUGGESTIONS_DISMISS_PATH = "/v1/chat/suggestions/dismiss";
export const CHAT_SUGGESTIONS_ACCEPT_PATH = "/v1/chat/suggestions/accept";

const EVENTS: ReadonlySet<string> = new Set<SuggestionEvent>([
  "new_year",
  "valentine",
  "songkran",
  "mothers_day",
  "double_11",
  "double_12",
]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CUSTOMER = 64;

/** Server 5xx codes that fail deterministically before any job is started (mirroring `chatAsk.ts`), so the UI does not
 *  claim the start was unconfirmed when nothing started. */
const BEFORE_START = new Set([
  "suggestions_unavailable",
  "rate_limit_unavailable",
  "people_unavailable",
  "not_configured",
  "meter_unavailable",
  "team_unavailable",
  "chat_unavailable",
]);

/** Decodes `{ suggestion }` from `GET /v1/chat/suggestions`, returning null for none, malformed shapes, or `books_sheet`. */
export function decodeSuggestion(json: unknown): JobSuggestion | null {
  if (!isObj(json) || json.suggestion === null || json.suggestion === undefined) return null;
  const s = json.suggestion;
  if (!isObj(s) || typeof s.key !== "string" || !SUGGESTION_KEY_RE.test(s.key) || !isObj(s.job)) return null;
  const { kind, member } = s.job;
  if (s.reason === "upcoming_date") {
    if (
      kind !== "post" ||
      member !== "pim" ||
      typeof s.event !== "string" ||
      !EVENTS.has(s.event) ||
      typeof s.daysUntil !== "number" ||
      !Number.isSafeInteger(s.daysUntil) ||
      s.daysUntil < 1 ||
      s.daysUntil > 31
    ) {
      return null;
    }
    return {
      key: s.key,
      reason: "upcoming_date",
      event: s.event as SuggestionEvent,
      daysUntil: s.daysUntil,
      job: { kind: "post", member: "pim" },
    };
  }
  if (s.reason === "yesterday_sales") {
    if (kind !== "daily_summary" || member !== "ton" || typeof s.day !== "string" || !ISO_DAY.test(s.day)) {
      return null;
    }
    return {
      key: s.key,
      reason: "yesterday_sales",
      day: s.day,
      job: { kind: "daily_summary", member: "ton" },
    };
  }
  if (s.reason === "waiting_customer") {
    if (
      kind !== "reply" ||
      member !== "nam" ||
      typeof s.waitingCount !== "number" ||
      !Number.isSafeInteger(s.waitingCount) ||
      s.waitingCount < 1
    ) {
      return null;
    }
    if (s.customerName !== undefined && (typeof s.customerName !== "string" || [...s.customerName].length > MAX_CUSTOMER)) {
      return null;
    }
    const customerName = typeof s.customerName === "string" && s.customerName.trim() ? s.customerName.trim() : undefined;
    return {
      key: s.key,
      reason: "waiting_customer",
      waitingCount: s.waitingCount,
      ...(customerName ? { customerName } : {}),
      job: { kind: "reply", member: "nam" },
    };
  }
  return null;
}

function isoMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function decodeAccept(
  shop: string,
  json: unknown,
  nowMs: number,
  rememberThread?: (shop: string, threadJson: unknown) => string | null,
): SuggestionAcceptResult | null {
  if (!isObj(json) || typeof json.taskId !== "string" || !API_ID.test(json.taskId)) return null;
  const job = jobGiven(json.job);
  if (!job || job.kind === "books_sheet") return null;
  const taskId = json.taskId;
  const already = json.already === true;

  // Register the created non-companion task chat in BuddyChat so openThread + Recents see it immediately.
  const registeredId = rememberThread ? rememberThread(shop, json.thread) : null;
  const threadId = registeredId ?? (isObj(json.thread) && typeof json.thread.id === "string" && API_ID.test(json.thread.id) && json.thread.companion !== true ? json.thread.id : null);
  const msg = isObj(json.message) ? json.message : null;
  const ans = isObj(json.answer) ? json.answer : null;
  if (
    threadId &&
    msg &&
    ans &&
    typeof msg.id === "string" &&
    typeof msg.text === "string" &&
    typeof ans.id === "string"
  ) {
    const msgAt = isoMs(msg.at) ?? nowMs;
    const ansAt = isoMs(ans.at) ?? msgAt;
    const line: Msg = {
      id: `${threadId}/${ans.id}`,
      role: "assistant",
      text: "",
      ts: ansAt / 1000,
      job: { id: taskId, draft: false },
      given: job,
    };
    return {
      shop,
      job,
      task_id: taskId,
      thread_id: threadId,
      ...(already ? { already: true } : {}),
      user: { id: `${threadId}/${msg.id}`, text: msg.text, ts: msgAt / 1000 },
      given: { line },
    };
  }

  // Job started, even if writing the chat line failed (e.g. threads_full): report honestly with note.
  const unkept = `${UNKEPT_LINE}${taskId}`;
  const line: Msg = {
    id: unkept,
    role: "assistant",
    text: "",
    ts: nowMs / 1000,
    job: { id: taskId, draft: false },
    given: job,
  };
  return {
    shop,
    job,
    task_id: taskId,
    ...(already ? { already: true } : {}),
    given: { line, note: t("rt.chat.askNotKept") },
  };
}

type Handlers = { [K in keyof SuggestionOps]: (p: SuggestionOps[K]["params"]) => Promise<SuggestionOps[K]["result"]> };

export interface SuggestionHandlerOpts {
  now: () => number;
  called: (shop: string, member: string) => string;
  accepted: () => void;
  rememberThread?: (shop: string, threadJson: unknown) => string | null;
  onForget: (clear: () => void) => void;
}

/** Manut's job suggestion ops over `link`. */
export function suggestionHandlers(link: OwnerLink, opts: SuggestionHandlerOpts): Handlers {
  // Back off workspaces where `chatJobs` is switched off so revisiting Manut's chat does not spam 403/404.
  const offUntil = new Map<string, number>();
  let forgetGen = 0;
  opts.onForget(() => {
    forgetGen += 1;
    offUntil.clear();
  });

  const markOff = (shop: string, gen: number): void => {
    if (forgetGen === gen) offUntil.set(shop, opts.now() + OFF_MS);
  };

  const ownedShop = (shop: unknown): string => {
    if (typeof shop !== "string" || !shop) throw new OpError("invalid_request", t("rt.notFound"));
    const role = link.roleAt(shop);
    if (!role) throw new OpError("not_found", t("rt.notFound"));
    if (role !== "owner") throw new OpError("owner_only", t("rt.chat.ownerOnly", { owner: "", shop: "" }));
    return shop;
  };

  const refuseWrite = (answer: Exclude<ShopAnswer, { kind: "ok" }>, shop: string, kind: "dismiss" | "accept", gen: number): OpError => {
    if (answer.kind === "left") return link.departed(shop, answer.departure);
    if (answer.kind === "signed_out") return new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") {
      return kind === "accept" && !answer.unsent
        ? new OpError(UNCONFIRMED, t("chat.suggest.unconfirmed"))
        : new OpError("offline", t("rt.offline"));
    }
    if (answer.kind === "unavailable") {
      if (kind === "accept") {
        if (answer.code && BEFORE_START.has(answer.code)) {
          return new OpError(answer.code, t("rt.unavailable"));
        }
        if (!answer.unsent) return new OpError(UNCONFIRMED, t("chat.suggest.unconfirmed"));
      }
      return new OpError(answer.code || "unavailable", kind === "dismiss" ? t("chat.suggest.dismissFailed") : t("rt.unavailable"));
    }
    const code = answer.code;
    if (code === "shop_mismatch") return new OpError(code, t("chat.notSentMoved"));
    if (code === "feature_disabled" || code === "not_found") {
      markOff(shop, gen);
      return new OpError(code, t("chat.suggest.stale"));
    }
    if (code === "suggestion_stale") return new OpError(code, t("chat.suggest.stale"));
    if (code === "team_paused") return new OpError(code, t("rt.chat.askTeamPaused"));
    if (code === "consent_required") return new OpError(code, t("rt.chat.consent"));
    const job = isObj(answer.json) ? jobGiven(answer.json.job) : null;
    const who = opts.called(shop, job?.member ?? TEAM);
    if (code === "member_paused") return new OpError(code, t("rt.chat.askMemberPaused", { who }));
    if (code === "member_off") return new OpError(code, t("rt.chat.askMemberOff", { who }));
    return new OpError(code || "refused", kind === "dismiss" ? t("chat.suggest.dismissFailed") : t("rt.chat.askNotStarted", { who }));
  };

  return {
    "chat.suggestion": async (p) => {
      try {
        link.live();
      } catch {
        return { shop: null, suggestion: null };
      }
      const myGen = forgetGen;
      const viewed = await link.viewed();
      if (!viewed || viewed.role !== "owner") return { shop: viewed?.shop ?? null, suggestion: null };
      if (p.shop && p.shop !== viewed.shop) return { shop: viewed.shop, suggestion: null };
      const until = offUntil.get(viewed.shop);
      if (until !== undefined && opts.now() < until) return { shop: viewed.shop, suggestion: null };
      const answer = await link.read(viewed.shop, CHAT_SUGGESTIONS_PATH);
      if (forgetGen !== myGen) return { shop: null, suggestion: null };
      if (answer.kind === "refused" && (answer.code === "feature_disabled" || answer.code === "not_found")) {
        markOff(viewed.shop, myGen);
        return { shop: viewed.shop, suggestion: null };
      }
      if (answer.kind !== "ok") return { shop: viewed.shop, suggestion: null };
      return { shop: viewed.shop, suggestion: decodeSuggestion(answer.json) };
    },

    "chat.suggestion.dismiss": async (p) => {
      link.live();
      const myGen = forgetGen;
      const shop = ownedShop(p.shop);
      if (typeof p.key !== "string" || !SUGGESTION_KEY_RE.test(p.key)) {
        throw new OpError("invalid_request", t("chat.suggest.dismissFailed"));
      }
      const answer = await link.write(shop, CHAT_SUGGESTIONS_DISMISS_PATH, { key: p.key, expectedShop: shop });
      if (answer.kind !== "ok") throw refuseWrite(answer, shop, "dismiss", myGen);
      return { ok: true, key: p.key };
    },

    "chat.suggestion.accept": async (p) => {
      link.live();
      const myGen = forgetGen;
      const shop = ownedShop(p.shop);
      if (typeof p.key !== "string" || !SUGGESTION_KEY_RE.test(p.key) || typeof p.request_id !== "string" || !API_ID.test(p.request_id)) {
        throw new OpError("invalid_request", t("rt.unavailable"));
      }
      const answer = await link.write(shop, CHAT_SUGGESTIONS_ACCEPT_PATH, {
        key: p.key,
        requestId: p.request_id,
        expectedShop: shop,
      });
      if (answer.kind !== "ok") throw refuseWrite(answer, shop, "accept", myGen);
      const decoded = decodeAccept(shop, answer.json, opts.now(), forgetGen === myGen ? opts.rememberThread : undefined);
      if (!decoded) throw new OpError(UNCONFIRMED, t("chat.suggest.unconfirmed"));
      if (forgetGen === myGen) opts.accepted();
      return decoded;
    },
  };
}
