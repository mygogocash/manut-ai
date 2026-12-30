// The workspace's reads through the shared cloud client (item 341e, docs/decisions/341e-phone-cloud-reads.md): its
// conversations, a page of one, and Manut's update feed (item 333a), each read field by field from the answer, and kept
// in the page's memory only. The lifelong conversation's own rules are companion.ts, lifted from `/app/`; `companionApi`
// hands them this client, with no `reopen`: a refused session is handed back to the phone's own account check once and the person retries by hand, so the phone pages through it exactly as `/app/` does.
//
// What a read came to is said once, here, for every screen: a list, nothing usable (`failed`, shown as the plain error line
// and Retry), or the session's end (`ended`: a 401, or a 403 that is not the route's own owner-only rule), which the frame
// hands to the account so it checks the session the way item 341c does, and nothing is read again by itself.
import type { CloudAnswer, CloudClient, CloudResult } from "./client";
import { refusalOf, type CompanionApi, type CompanionRefusal, type WebAnswer } from "./companion";
import { parseMessageJob, type MessageJob } from "./given";
import { cloudReadsEn } from "../strings/cloudReads";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const plainId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
const msOf = (v: unknown): number | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

/** The shared conversation rules' three calls over the cloud client. No network is no answer (a throw, which the rules say
 *  as offline); an answer the client could not use is said as a status of 0, which the rules read as unavailable. */
export function companionApi(client: CloudClient): CompanionApi {
  const of = async (result: Promise<CloudResult<CloudAnswer>>): Promise<WebAnswer> => {
    const read = await result;
    if (read.ok) return read.value;
    if (read.refusal.kind === "offline") throw new Error("offline");
    return { status: 0, body: {} };
  };
  return {
    companion: (shop) => of(client.companion(shop)),
    thread: (shop, id, page) => of(client.thread(shop, id, page)),
    send: async (input) => {
      const read = await client.companionSend(input.shop, input.text, input.file, input.characterId);
      if (read.ok) return read.value;
      // Once a send left the device, either a lost connection ("offline") or an unreadable body ("failed", such as a
      // gateway error page after the server committed) is unconfirmed, never a definite server refusal.
      throw new Error(read.refusal.kind);
    },
  };
}

/** What a read came to. */
export type ReadOf<T> = { ok: true; value: T } | { ok: false; why: "failed" | "offline" | "ended" };

/** Whether an answer ends the session: any 401, and a 403 other than `owner_only` (a helper on an owner's route, which the
 *  screens never ask, and which says nothing about the session). */
export function endsSession(answer: WebAnswer): boolean {
  if (answer.status === 401) return true;
  return answer.status === 403 && !(isObj(answer.body) && answer.body.error === "owner_only");
}

/** A read's answer through `read`: a 200 whose body `read` can use, else why not. */
export function readAnswer<T>(result: CloudResult<CloudAnswer>, read: (body: Obj) => T | null): ReadOf<T> {
  if (!result.ok) return { ok: false, why: result.refusal.kind === "offline" ? "offline" : "failed" };
  const answer = result.value;
  if (endsSession(answer)) return { ok: false, why: "ended" };
  if (answer.status !== 200 || !isObj(answer.body)) return { ok: false, why: "failed" };
  const value = read(answer.body);
  return value === null ? { ok: false, why: "failed" } : { ok: true, value };
}

/** A conversation the workspace keeps in the cloud, as the chat list draws it. */
export interface CloudThread {
  readonly id: string;
  readonly title: string;
  /** When it was last written, in milliseconds. */
  readonly at: number;
  readonly pinned?: true;
}

/** Opaque recency cursor `<updatedAt15>:<threadId>` returned by paged `GET /v1/web/chat/threads` (item 383f). */
export const THREAD_LIST_CURSOR = /^\d{15}:cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;
/** Default page size, max page size, and bounded head-walk limits matching `docs/design/team-first/more-than-500-chats.md`. */
export const THREADS_PAGE_SIZE = 50;
export const THREADS_PAGE_MAX = 200;
export const MAX_HEAD_RECONCILE_PAGES = 4;
export const MAX_HEAD_RECONCILE_ROWS = MAX_HEAD_RECONCILE_PAGES * THREADS_PAGE_SIZE;
export const MAX_HEAD_RECONCILE_RETRIES = 2;

export interface CloudThreadsPage {
  readonly threads: CloudThread[];
  readonly next: string | null;
  readonly orderRev: number | null;
}

/** Single-page `taskThreadsOf` preserves server/input order on equal timestamps; multi-page `mergeCloudThreads` uses
 *  descending `id` tie-breaks matching server `chat-order:` and desktop `chatListPaging.ts`. */
const compareCloudThreadsByTime = (a: CloudThread, b: CloudThread): number => b.at - a.at;
const compareCloudThreadsMerged = (a: CloudThread, b: CloudThread): number => {
  if (b.at !== a.at) return b.at - a.at;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
};

/** Merges two cloud thread lists deduplicated by `id`, `primary` winning on conflicts, sorted newest-first with
 *  descending `id` tie-breaks matching server `chat-order:` across page boundaries. */
export function mergeCloudThreads(primary: readonly CloudThread[], secondary: readonly CloudThread[]): CloudThread[] {
  const byId = new Map<string, CloudThread>();
  for (const t of secondary) byId.set(t.id, t);
  for (const t of primary) byId.set(t.id, t);
  return [...byId.values()].sort(compareCloudThreadsMerged);
}

/** The task conversations of a `GET /v1/web/chat/threads` answer, newest first: a companion segment (`companion: true`)
 *  is the Manut tab's and left out, as the API's drawer does; an entry that is not whole is left out too. */
export function taskThreadsOf(body: Obj): CloudThread[] | null {
  if (!Array.isArray(body.threads)) return null;
  const seen = new Set<string>();
  const out: CloudThread[] = [];
  for (const t of body.threads) {
    if (!isObj(t) || t.companion === true || !plainId(t.id) || seen.has(t.id) || typeof t.title !== "string") continue;
    const at = msOf(t.updatedAt) ?? msOf(t.createdAt);
    if (at === null) continue;
    seen.add(t.id);
    out.push({ id: t.id, title: t.title, at, ...(t.pinned === true ? { pinned: true as const } : {}) });
  }
  return out.toSorted(compareCloudThreadsByTime);
}

/** One page of a `GET /v1/web/chat/threads` answer with its `next` cursor and `orderRev` (item 383f). Fails closed (`null`)
 *  if `next` or `orderRev` is present with an invalid shape. */
export function taskThreadsPageOf(body: Obj): CloudThreadsPage | null {
  const threads = taskThreadsOf(body);
  if (threads === null) return null;
  let next: string | null = null;
  if ("next" in body && body.next !== undefined) {
    if (body.next === null) next = null;
    else if (typeof body.next === "string" && THREAD_LIST_CURSOR.test(body.next)) next = body.next;
    else return null;
  }
  let orderRev: number | null = null;
  if ("orderRev" in body && body.orderRev !== undefined) {
    if (typeof body.orderRev === "number" && Number.isSafeInteger(body.orderRev) && body.orderRev >= 0) {
      orderRev = body.orderRev;
    } else {
      return null;
    }
  }
  return { threads, next, orderRev };
}

/** Fetches the next page of cloud task threads after `state.next` and runs bounded head-walk reconciliation when `orderRev`
 *  changes across pages, discarding mixed-revision pages on retry exhaustion. */
export async function fetchNextCloudThreadsPage(
  state: CloudThreadsPage,
  fetchPage: (page: { before?: string; limit: number; includeCompanion?: boolean }) => Promise<ReadOf<CloudThreadsPage>>,
  limit = THREADS_PAGE_SIZE,
): Promise<ReadOf<{ page: CloudThreadsPage; mode: "append" | "head_merged" | "head_replaced" | "reset_page1" }>> {
  if (state.next === null) return { ok: true, value: { page: state, mode: "append" } };
  const pageLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, THREADS_PAGE_MAX) : THREADS_PAGE_SIZE;
  const maxWalkPages = Math.max(1, Math.min(MAX_HEAD_RECONCILE_PAGES, Math.floor(MAX_HEAD_RECONCILE_ROWS / pageLimit)));
  const boundary = state.next;
  const nextRead = await fetchPage({ before: boundary, limit: pageLimit });
  if (!nextRead.ok) return nextRead;
  const page = nextRead.value;
  // Fail closed on a non-advancing or reversed cursor so a misbehaving server/proxy cannot cause an infinite scroll loop.
  if (page.next !== null && page.next >= boundary) return { ok: false, why: "failed" };
  if (state.orderRev === null || page.orderRev === null || page.orderRev === state.orderRev) {
    return {
      ok: true,
      value: {
        mode: "append",
        page: {
          threads: mergeCloudThreads(page.threads, state.threads),
          next: page.next,
          orderRev: page.orderRev ?? state.orderRev,
        },
      },
    };
  }

  for (let attempt = 0; attempt <= MAX_HEAD_RECONCILE_RETRIES; attempt += 1) {
    let walked: CloudThread[] = [];
    let walkOrderRev: number | null = null;
    let cursor: string | null = null;
    let mixed = false;
    let reached = false;

    for (let step = 0; step < maxWalkPages; step += 1) {
      const headRead = await fetchPage(cursor === null ? { limit: pageLimit, includeCompanion: false } : { before: cursor, limit: pageLimit });
      if (!headRead.ok) return headRead;
      const head = headRead.value;
      if (cursor !== null && head.next !== null && head.next >= cursor) return { ok: false, why: "failed" };
      if (step === 0) {
        walkOrderRev = head.orderRev;
      } else if (head.orderRev !== walkOrderRev) {
        mixed = true;
        break;
      }
      walked = mergeCloudThreads(head.threads, walked);
      cursor = head.next;
      if (cursor === null || cursor <= boundary) {
        reached = true;
        break;
      }
    }

    if (mixed) continue;

    if (reached) {
      const canUseOriginalPage =
        walkOrderRev !== null &&
        page.orderRev === walkOrderRev &&
        cursor !== null &&
        (cursor === boundary || page.next === null || page.next < cursor);
      const consistent = canUseOriginalPage ? mergeCloudThreads(walked, page.threads) : walked;
      const nextCursor = canUseOriginalPage ? page.next : cursor;
      return {
        ok: true,
        value: {
          mode: "head_merged",
          page: {
            threads: consistent,
            next: nextCursor,
            orderRev: walkOrderRev,
          },
        },
      };
    }

    return {
      ok: true,
      value: {
        mode: "head_replaced",
        page: { threads: walked, next: cursor, orderRev: walkOrderRev },
      },
    };
  }

  const fresh = await fetchPage({ limit: pageLimit, includeCompanion: false });
  if (!fresh.ok) return fresh;
  return {
    ok: true,
    value: {
      mode: "reset_page1",
      page: {
        threads: mergeCloudThreads(fresh.value.threads, []),
        next: fresh.value.next,
        orderRev: fresh.value.orderRev,
      },
    },
  };
}

/** Whether one chat still exists on the server from `GET /v1/web/chat/threads/{id}?shop=`: only 404 `thread_not_found`
 *  proves the chat is gone; a valid 200 page means it still exists; anything else (offline, 5xx, other 404, malformed 200)
 *  is `unknown`, and an ended session is `ended` for the account check. */
export type ThreadPresence = "exists" | "gone" | "unknown" | "ended";

export function threadPresenceOf(result: CloudResult<CloudAnswer>, threadId?: string): ThreadPresence {
  if (!result.ok) return "unknown";
  const answer = result.value;
  if (endsSession(answer)) return "ended";
  if (answer.status === 404 && isObj(answer.body) && answer.body.error === "thread_not_found") return "gone";
  if (
    answer.status === 200 &&
    isObj(answer.body) &&
    isObj(answer.body.thread) &&
    typeof answer.body.thread.id === "string" &&
    (threadId === undefined ? answer.body.thread.id.length > 0 : answer.body.thread.id === threadId) &&
    Array.isArray(answer.body.messages) &&
    answer.body.messages.every((m) => messageOf(m) !== null && isObj(m) && msOf(m.at) !== null)
  ) {
    return "exists";
  }
  return "unknown";
}

/** A message of a cloud conversation, as a page draws it. */
export interface CloudMessage {
  readonly id: string;
  readonly from: "owner" | "buddy";
  readonly text: string;
  readonly at: number;
  readonly job?: MessageJob;
}

/** One page of a `GET /v1/web/chat/threads/{id}` answer: its messages, oldest first, and where the page before starts. */
export interface ThreadPage {
  readonly messages: readonly CloudMessage[];
  readonly next: string | null;
}

const messageOf = (m: unknown): CloudMessage | null => {
  if (!isObj(m) || !plainId(m.id) || typeof m.text !== "string" || (m.from !== "owner" && m.from !== "buddy")) return null;
  const job = m.from === "buddy" ? parseMessageJob(m.job) : undefined;
  return { id: m.id, from: m.from, text: m.text, at: msOf(m.at) ?? 0, ...(job ? { job } : {}) };
};

export function threadPageOf(body: Obj): ThreadPage | null {
  if (!Array.isArray(body.messages)) return null;
  const messages: CloudMessage[] = [];
  for (const m of body.messages) {
    const one = messageOf(m);
    if (one) messages.push(one);
  }
  return { messages, next: plainId(body.next) ? body.next : null };
}

/** Why a reply to a task chat was not taken: the lifelong conversation's refusals, and the four a task chat adds. */
export type TaskReplyRefusal = CompanionRefusal | "thread_full" | "chats_full" | "chat_files_full" | "thread_gone";

/** What a reply came to: written (with the messages the server wrote, the person's and Manut's answer), refused with the
 *  server's word (nothing was written), or unknown (no answer came, so the words may or may not have been written). */
export type TaskReply =
  | { ok: true; written: readonly CloudMessage[]; thread: string }
  | { ok: false; kind: "refused"; why: TaskReplyRefusal }
  | { ok: false; kind: "unknown" };

/** The reply to one task chat, through the shared client. A write is never sent again by the client or here: an answer that
 *  did not come is `unknown`, and the caller reads the chat before the person tries again (CodeRabbit's rule 7). */
export async function replyToTask(client: CloudClient, workspace: string, thread: string, text: string): Promise<TaskReply> {
  const sent = await client.chatSend(workspace, thread, text);
  if (!sent.ok) return { ok: false, kind: "unknown" };
  const { status, body } = sent.value;
  if (status === 200) {
    // A 200 whose body is not an object (null, an array, a number) is still a write that happened: nothing in it is trusted
    // and the caller reads the chat to see it (CodeRabbit rule 9: every input shape).
    const obj = isObj(body) ? body : {};
    const written = [messageOf(obj.message), messageOf(obj.answer)].filter((one): one is CloudMessage => one !== null);
    const named = isObj(obj.thread) && typeof obj.thread.id === "string" ? obj.thread.id : null;
    return { ok: true, written, thread: named ?? "" };
  }
  const error = isObj(body) && typeof body.error === "string" ? body.error : "";
  // The API turns a failed commit into this 503 after the model answered, so the two messages may already be stored: it
  // does not prove the reply was refused, and the person must read the chat before trying again (CodeRabbit rule 7).
  if (status === 503 && error === "chat_unavailable") return { ok: false, kind: "unknown" };
  if (status === 404 && error === "thread_not_found") return { ok: false, kind: "refused", why: "thread_gone" };
  if (status === 409 && (error === "thread_full" || error === "chats_full" || error === "chat_files_full")) {
    return { ok: false, kind: "refused", why: error };
  }
  return { ok: false, kind: "refused", why: refusalOf({ status, body }) };
}

/** Whether a refusal is the session's end, which the account checks. */
export const replyEndsSession = (why: TaskReplyRefusal): boolean => why === "signed_out" || why === "session_ended";

/** The kinds of Manut's updates (docs/pilot-api.md, "Manut's updates"). A kind this build does not know is left out, since
 *  it has no sentence to say it with. */
export const FEED_KINDS = ["job.done", "job.failed", "routine.done", "routine.failed", "night.replied", "team.paused_long", "device.new", "budget.near", "summary", "summary.skipped"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
const KINDS: ReadonlySet<string> = new Set(FEED_KINDS);

/** The team members a post can be from, and how each is named on screen. */
const MEMBERS = { manut: "Manut", nam: "Nam", pim: "Pim", ton: "Ton" } as const;
type Member = keyof typeof MEMBERS;

/** One update, as the feed card draws it: its kind, whose it is, when, and the counts its sentence is filled with. */
export interface FeedPost {
  readonly id: string;
  readonly kind: FeedKind;
  readonly member: Member;
  readonly at: number;
  readonly count: number | null;
  readonly waiting?: number | null;
  readonly failed?: number | null;
  readonly hours: number | null;
  readonly percent: number | null;
  /** What tapping the post opens, by kind alone: the ids it names are not kept, since the phone has no page of a job or a
   *  routine to open them on (item 341g, `destinationOf`). Null when the post names none this build knows. */
  readonly opens: FeedOpens | null;
  /** A daily summary's words (item 333b), masked and capped by the API; null on every other kind, which has none. */
  readonly text: string | null;
}

/** What a post opens, as the API names it (docs/pilot-api.md, "Manut's updates"). */
export type FeedOpens = "task" | "routine" | "people" | "team" | "budget";

const opensOf = (v: unknown): FeedOpens | null => {
  if (!isObj(v) || Object.keys(v).length !== 1) return null;
  if (plainId(v.task)) return "task";
  if (plainId(v.routine)) return "routine";
  return v.page === "people" || v.page === "team" || v.page === "budget" ? v.page : null;
};

/** The places the phone's frame can take a post to. */
export type FeedPlace = "manut" | "more" | "settings";

/** Where a post goes on the phone, by what it opens. The phone has no page for one job or one routine, so a job's end opens
 *  the Manut tab, where the team's work is told and its requests wait; a routine opens More, where the controls are; the
 *  app's own pages open Settings where the host has it. A place the host does not have gives null, and the post is read
 *  only, never a tap that goes nowhere. */
export function destinationOf(opens: FeedOpens | null, has: { settings: boolean }): FeedPlace | null {
  if (opens === null) return null;
  if (opens === "task") return "manut";
  if (opens === "routine") return "more";
  return has.settings ? "settings" : null;
}

const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** The posts of a `GET /v1/web/feed` answer, newest first, and where the page after starts. Only the counts a sentence says
 *  are kept of `params`, and of `opens` only its kind; ids and codes are not. */
export function feedOf(body: Obj): { posts: FeedPost[]; next: string | null } | null {
  if (!Array.isArray(body.posts)) return null;
  const posts: FeedPost[] = [];
  for (const p of body.posts) {
    if (!isObj(p) || !plainId(p.id) || typeof p.kind !== "string" || !KINDS.has(p.kind)) continue;
    if (typeof p.member !== "string" || !Object.hasOwn(MEMBERS, p.member)) continue;
    const at = msOf(p.at);
    if (at === null) continue;
    // A summary is its words, so one without any has nothing to say and is left out (item 350a).
    const text = p.kind === "summary" ? (typeof p.text === "string" && p.text.trim() !== "" ? p.text : null) : null;
    if (p.kind === "summary" && text === null) continue;
    const params = isObj(p.params) ? p.params : {};
    const waiting = count(params.waiting);
    const failed = count(params.failed);
    posts.push({
      id: p.id,
      kind: p.kind as FeedKind,
      member: p.member as Member,
      at,
      count: count(params.count),
      ...(waiting !== null ? { waiting } : {}),
      ...(failed !== null ? { failed } : {}),
      hours: count(params.hours),
      percent: count(params.percent),
      opens: opensOf(p.opens),
      text,
    });
  }
  return { posts, next: plainId(body.next) ? body.next : null };
}

/** Optional morning-note keys for night replies (item 374); hosts passing desktop `mfeed` supply them, and older hosts fall back to `cloudReadsEn`. */
export type NightFeedKey =
  | "mfeed.night.quiet"
  | "mfeed.night.answeredWaitingOne"
  | "mfeed.night.answeredWaitingMany"
  | "mfeed.night.waitingOne"
  | "mfeed.night.waitingMany"
  | "mfeed.night.failedOne"
  | "mfeed.night.failedMany";

/** The feed's words, by the desktop's `mfeed` keys (item 333a), so the phone says each kind as the desktop does. The host
 *  hands them over (apps/phone hands `apps/desktop/src/i18n/en/mfeed.ts`); a host with none shows no feed card. */
export type FeedWords = Readonly<
  Record<`mfeed.kind.${Exclude<FeedKind, "summary">}` | "mfeed.title" | "mfeed.empty" | "mfeed.failed" | "mfeed.retry" | "mfeed.loading", string> &
    Partial<Record<NightFeedKey, string>>
>;

function fillSlots(template: string, slots: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => slots[name] ?? whole);
}

/** A post's one sentence, its `{slot}`s filled from the post alone. */
export function feedSentence(words: FeedWords, post: FeedPost): string {
  // A summary says its own words; every other kind says its one sentence.
  if (post.kind === "summary") return post.text ?? "";
  const slots: Record<string, string> = { who: MEMBERS[post.member] };
  if (post.count !== null) slots.count = String(post.count);
  if (post.hours !== null) slots.hours = String(post.hours);
  if (post.percent !== null) slots.percent = String(post.percent);
  if (post.kind === "night.replied") {
    const answered = post.count ?? 0;
    const waiting = post.waiting ?? 0;
    const failed = post.failed ?? 0;
    slots.count = String(answered);
    slots.waiting = String(waiting);
    slots.failed = String(failed);
    const pick = (key: NightFeedKey, fallback: string) => fillSlots(words[key] ?? fallback, slots);
    if (answered === 0 && waiting === 0 && failed === 0) return pick("mfeed.night.quiet", cloudReadsEn.nightQuiet);
    let main = "";
    if (answered > 0 && waiting > 0) {
      main = waiting === 1
        ? pick("mfeed.night.answeredWaitingOne", cloudReadsEn.nightAnsweredWaitingOne)
        : pick("mfeed.night.answeredWaitingMany", cloudReadsEn.nightAnsweredWaitingMany);
    } else if (answered > 0) {
      main = fillSlots(words["mfeed.kind.night.replied"], slots);
    } else if (waiting > 0) {
      main = waiting === 1
        ? pick("mfeed.night.waitingOne", cloudReadsEn.nightWaitingOne)
        : pick("mfeed.night.waitingMany", cloudReadsEn.nightWaitingMany);
    }
    const err = failed > 0
      ? (failed === 1
        ? pick("mfeed.night.failedOne", cloudReadsEn.nightFailedOne)
        : pick("mfeed.night.failedMany", cloudReadsEn.nightFailedMany))
      : "";
    return main && err ? `${main} ${err}` : main || err;
  }
  return fillSlots(words[`mfeed.kind.${post.kind}`], slots);
}
