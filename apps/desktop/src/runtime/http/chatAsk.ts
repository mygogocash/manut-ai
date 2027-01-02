// The owner's words read as a request for the team before they go to Manut as a message (item 383c3c; the route is docs/pilot-api.md, "A job
// asked for in the chat"). `POST /v1/chat/jobs` starts the one job the words ask for, or says why it started none. This asks it about one
// press of Send, reads what became of that press, and says whether the words are still Manut's to answer. What is shown, and the message
// itself, are chat.ts's.
//
// Rules this module keeps:
// - One press starts one job at most. Every press has an id of its own, the API makes one job of an id however often it comes, and nothing
//   here ever asks about the same press under another.
// - Nothing is said of a press that is not known. An answer that was lost, or that says only that the press was sent, may stand for a job that
//   has started: the same press is sent again until the API says what it came to, for a little longer than the API can take over one. If
//   nothing does by then its end is not known, and the words do not go on as a message, which could ask for the work a second time.
// - A refusal is read by what it says of the press. The first delivery's, but for the few that say so, means that nothing was started. A later
//   one's means that only where the API could not have given it to a press it had taken before.
// - The words of a press whose end is not known are held in memory with its id for as long as the API keeps how it ended, so sending them
//   again asks about the same press. Nothing is kept on disk, and a sign-out forgets it all (`forget`).
import { isObj } from "../../lib/guards";
import type { OnlyJobParam, RemainingJobItem, RemainingJobStatus } from "../../lib/protocol";
import type { ShopAnswer } from "./shops";

export const CHAT_JOBS_PATH = "/v1/chat/jobs";

/** An id of the API's, to send back: short and plain. */
export const API_ID = /^[A-Za-z0-9._-]{1,64}$/;
/** A name the API gives a kind of work or a member of the team, as its own store checks one. */
const CODE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const MAX_REMAINING_JOBS = 4;
const MAX_TO_CHARS = 64;
const LETTER = /[\p{L}\p{N}]/u;
const REMAINING_STATUSES = new Set<RemainingJobStatus>([
  "waiting",
  "member_paused",
  "member_off",
  "never",
  "customer_not_found",
  "customer_ambiguous",
]);

/** The longest request the route takes, once trimmed. Longer words are a message like any other. */
export const MAX_REQUEST_CHARS = 500;
/** How long is waited before each further delivery of a press nobody heard about, one after the other. */
export const AGAIN_MS = [1_000, 3_000, 6_000, 10_000, 10_000] as const;
/** How long after the first lost answer another delivery may still go. The API waits 15 seconds for the reading and 10 for the start, and a
 *  request whose app has gone is given 30 at most, so whatever became of the press is kept by then. The last delivery is waited for as any
 *  request is, for up to the shell's own limit, so a press can take that much longer to end. */
export const GIVE_UP_MS = 32_000;
/** How many deliveries one after the other may fail to get through before this computer is taken to be away from the API. */
export const AWAY_TRIES = 3;
/** The waits before asking again about a job that has started and whose chat could not be written: the same press writes it when it can. */
export const KEEP_MS = [1_000, 3_000] as const;
/** How long a workspace whose API said that this is not on is left alone. */
export const OFF_MS = 600_000;
/** How long the API keeps why a press started nothing, and so how long its id says anything. */
export const OPEN_MS = 3_600_000;
/** The most presses held whose end is not known. The oldest goes first. */
export const MAX_OPEN = 20;

/** A job by its kind and the member who has it, in the API's names. */
export interface JobGiven {
  kind: string;
  member: string;
}

/** An answer of the API's that is not a success. */
export type Refused = Exclude<ShopAnswer, { kind: "ok" }>;

type Given = {
  kind: "given";
  job: JobGiven;
  /** the job's task */
  taskId: string;
  /** why its chat does not have it, in the API's word, or null when `json` has the chat */
  notKept: string | null;
  /** the whole answer, which has the chat as a message's answer does */
  json: unknown;
  /** remaining parts from a multi-job message (item 383k), if any */
  remaining?: RemainingJobItem[];
  withBefore?: true;
  costSatang?: number;
};
/** Multiple jobs were asked in one message and none could start right now (item 383k); each part names why. */
type SeveralBlocked = {
  kind: "several_blocked";
  remaining: RemainingJobItem[];
  withBefore?: true;
  costSatang?: number;
};
/** The API would not start the job. Which it was is there but for the press of a workspace the app is not in any more. */
type Held = { kind: "refused"; code: string; job: JobGiven | null };
/** Nothing was started, and nothing can go now: the person's place or session ended, or the press never left this computer.
 *  `unsent`: true ONLY on the first delivery when the server itself rejected before starting any job (e.g. direct 401). */
type Stopped = { kind: "stopped"; answer: Refused; unsent?: true };

/** What one delivery of a press says. `talk`: nothing was started, so the words are Manut's to answer, and `read` says that they were read as
 *  a request first. `unknown`: it does not say what the press came to; `retry` is whether asking again may, `away` that it never got through,
 *  and `costSatang` what the reading cost, when it was paid for already, which no later answer says. */
export type PressEnd =
  | Given
  | SeveralBlocked
  | { kind: "talk"; read: boolean; off?: true; unclear?: string; found?: number; costSatang?: number }
  | Held
  | Stopped
  | { kind: "unknown"; retry: boolean; away: boolean; costSatang?: number };

/** What a press came to in the end. `press` names it for the message that follows, when its words were read (docs/pilot-api.md, `press`). */
export type Asked =
  | Given
  | (SeveralBlocked & { press: string })
  | { kind: "talk"; press: string | null; unclear?: string; found?: number; costSatang?: number }
  | Held
  | Stopped
  | { kind: "unknown" };

/** How many characters `s` has as the API counts them: by code point, so Thai counts as any other and an emoji as one. */
export function characters(s: string): number {
  let n = 0;
  for (const _ of s) n += 1;
  return n;
}

/** A kind of work and a member as the API names them, or null when `v` is not that. A field this build does not know is not taken along. */
export function jobGiven(v: unknown): JobGiven | null {
  return isObj(v) && typeof v.kind === "string" && CODE.test(v.kind) && typeof v.member === "string" && CODE.test(v.member) ? { kind: v.kind, member: v.member } : null;
}

/** What an answer says its reading cost, when that is a whole number of satang; nothing otherwise. */
const costOf = (json: unknown): { costSatang?: number } =>
  isObj(json) && typeof json.costSatang === "number" && Number.isSafeInteger(json.costSatang) && json.costSatang >= 0 ? { costSatang: json.costSatang } : {};

/** A failure of the API's that comes before anything is started, by its code. Any other failure may have come after. */
const BEFORE_ANYTHING = new Set(["rate_limit_unavailable", "people_unavailable", "not_configured", "meter_unavailable", "provider_error", "chat_unavailable"]);
/** The refusals of a later delivery that settle the press. The words alone decide the first five, so the first delivery was refused for them
 *  too. A chat that is gone or full, the cap and a workspace not counted in are said only of a press that was not taken before, and a failed
 *  reading is this delivery's own. */
const SETTLES = new Set([
  "invalid_request", "invalid_json", "body_too_large", "invalid_text", "text_too_long",
  "thread_not_found", "thread_full", "threads_full", "chats_full", "companion_full",
  "budget_exceeded", "not_counted_in", "provider_error",
]);

const OPEN = { kind: "unknown", retry: true, away: false } as const satisfies PressEnd;
const TALK = { kind: "talk", read: false } as const satisfies PressEnd;

/** What an answer to a press says of it. `again`: it is not the first delivery, so the press may have been taken by one before it. */
export function readPress(answer: ShopAnswer, again: boolean): PressEnd {
  switch (answer.kind) {
    case "ok":
      return readSuccess(answer.json);
    case "signed_out":
    case "left":
      return { kind: "stopped", answer };
    case "offline":
      return answer.unsent && !again ? { kind: "stopped", answer } : { ...OPEN, away: true };
    case "unavailable":
      if (answer.unsent && !again) return { kind: "stopped", answer };
      return answer.code === undefined ? OPEN : readRefusal(answer.code, answer.json, again, BEFORE_ANYTHING.has(answer.code));
    case "refused":
      return readRefusal(answer.code, answer.json, again, true);
  }
}

/** Validates an explicit single-part follow-up (`onlyJob`, item 383k). */
export function isOnlyJob(v: unknown): v is OnlyJobParam {
  if (!isObj(v) || typeof v.kind !== "string" || !CODE.test(v.kind)) return false;
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === "kind") return true;
  if (keys.length !== 2 || v.kind !== "reply" || typeof v.to !== "string") return false;
  const to = v.to.trim();
  return to !== "" && LETTER.test(to) && [...to].length <= MAX_TO_CHARS && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(to);
}

/** Decodes bounded remaining job parts from a multi-job response (item 383k); null on malformed input. */
function decodeRemainingJobs(v: unknown): RemainingJobItem[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_REMAINING_JOBS) return null;
  const out: RemainingJobItem[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!isObj(item)) return null;
    if (typeof item.kind !== "string" || !CODE.test(item.kind)) return null;
    if (typeof item.member !== "string" || !CODE.test(item.member)) return null;
    if (typeof item.status !== "string" || !REMAINING_STATUSES.has(item.status as RemainingJobStatus)) return null;
    let to: string | undefined;
    if (item.to !== undefined) {
      if (item.kind !== "reply" || typeof item.to !== "string") return null;
      const clean = item.to.trim();
      if (!clean || !LETTER.test(clean) || [...clean].length > MAX_TO_CHARS || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(clean)) return null;
      to = clean;
    }
    const key = `${item.kind}\0${to ? to.toLowerCase() : ""}`;
    if (seen.has(key)) return null;
    seen.add(key);
    out.push({
      kind: item.kind,
      member: item.member,
      ...(to !== undefined ? { to } : {}),
      status: item.status as RemainingJobStatus,
    });
  }
  return out.length > 0 ? out : null;
}

function readSuccess(json: unknown): PressEnd {
  if (isObj(json)) {
    const cost = costOf(json);
    const job = jobGiven(json.job);
    if (job && typeof json.taskId === "string" && API_ID.test(json.taskId)) {
      const remaining = decodeRemainingJobs(json.remaining);
      return {
        kind: "given",
        job,
        taskId: json.taskId,
        notKept: typeof json.notKept === "string" ? json.notKept : null,
        json,
        ...(remaining ? { remaining, ...(json.withBefore === true ? { withBefore: true as const } : {}) } : {}),
        ...cost,
      };
    }
    if (json.job === undefined && typeof json.unclear === "string") {
      if (json.unclear === "several") {
        const remaining = decodeRemainingJobs(json.remaining);
        if (remaining && remaining.length >= 2) {
          return {
            kind: "several_blocked",
            remaining,
            ...(json.withBefore === true ? { withBefore: true as const } : {}),
            ...cost,
          };
        }
      }
      const found =
        typeof json.found === "number" && Number.isSafeInteger(json.found) && json.found >= 0 ? json.found : undefined;
      return {
        kind: "talk",
        read: true,
        ...(json.unclear === "customer" && found !== undefined ? { unclear: "customer", found } : {}),
        ...cost,
      };
    }
  }
  // It worked, and this build cannot tell what it did. The same press would be answered the same.
  return { kind: "unknown", retry: false, away: false };
}

/** `first`: whether a first delivery refused so has started nothing. */
function readRefusal(code: string, json: unknown, again: boolean, first: boolean): PressEnd {
  // The job was handed over and did not say that it began, or the press is still being read: asking again says.
  if (code === "start_unconfirmed" || code === "already_sent") return { ...OPEN, ...costOf(json) };
  const said = isObj(json) ? json : {};
  const job = jobGiven(said.job);
  if (job) return { kind: "refused", code, job };
  if (code === "shop_mismatch") return { kind: "refused", code, job: null };
  // The API kept how this press ended, and tells it.
  if (said.already === true) return TALK;
  if (again) return SETTLES.has(code) || (code === "rate_limited" && said.perHour !== undefined) ? TALK : OPEN;
  if (!first) return OPEN;
  return code === "feature_disabled" || code === "not_found" ? { ...TALK, off: true } : TALK;
}

/** What this needs of the chat: a request with the workspace's own session, a wait, and the clock. */
export interface PressLink {
  write(shop: string, path: string, body: unknown): Promise<ShopAnswer>;
  wait(ms: number): Promise<void>;
  now(): number;
}

/** A press of Send: the id it goes under, when it first did, and what its reading cost, from an answer that did not say how it ended until the
 *  cost is told with its end. */
interface Press {
  id: string;
  at: number;
  costSatang?: number;
}

/** What names a press whose end is not known: its workspace, its words, and optionally an explicit follow-up part. */
const keyOf = (shop: string, words: string, onlyJob?: OnlyJobParam): string =>
  onlyJob === undefined
    ? JSON.stringify([shop, words])
    : JSON.stringify([shop, words, onlyJob.kind, onlyJob.to === undefined ? null : onlyJob.to.trim().toLowerCase()]);

/** The presses of Send whose words are read as a request, one instance for each chat module. */
export class ChatPresses {
  /** The presses whose end is not known, by workspace and words (`keyOf`). */
  private readonly open = new Map<string, Press>();
  /** The workspaces whose API said that this is not on, and when. */
  private readonly off = new Map<string, number>();

  constructor(private readonly link: PressLink) {}

  /** The press of these words whose end is not known, for as long as the API keeps how it ended. */
  private held(shop: string, words: string, onlyJob?: OnlyJobParam): Press | undefined {
    const press = this.open.get(keyOf(shop, words, onlyJob));
    return press && this.link.now() - press.at < OPEN_MS ? press : undefined;
  }

  /** Whether the route would take these words, and is worth asking at `shop` now. Words whose press may have started a job are asked about
   *  even at a workspace that is left alone: they would go on as a message otherwise, beside the job they may have started. */
  takes(shop: string, words: string, onlyJob?: OnlyJobParam): boolean {
    if (this.held(shop, words, onlyJob)) return true;
    const since = this.off.get(shop);
    return (since === undefined || this.link.now() - since >= OFF_MS) && characters(words) <= MAX_REQUEST_CHARS;
  }

  /** The person signed out: nothing they sent is asked about again, and nothing learned under their sign-in is kept. */
  forget(): void {
    this.open.clear();
    this.off.clear();
  }

  /** Asks about one press of Send with `words`, for the chat `thread` (null: a new one), until its end is known or nothing more can be learned.
   *  `look` is called after every answer and every wait: it throws when the press is nobody's any more, and says whether another delivery
   *  may go. Words whose press is still open are asked about under that press's id, whatever chat they are sent in now. */
  async ask(p: { shop: string; words: string; thread: string | null; onlyJob?: OnlyJobParam; withBefore?: true; beforeTaskId?: string; look: () => boolean }): Promise<Asked> {
    const key = keyOf(p.shop, p.words, p.onlyJob);
    const was = this.held(p.shop, p.words, p.onlyJob);
    const press: Press = was ?? { id: crypto.randomUUID(), at: this.link.now() };
    const body = {
      requestId: press.id,
      expectedShop: p.shop,
      words: p.words,
      ...(p.thread === null ? {} : { thread: p.thread }),
      ...(p.onlyJob === undefined ? {} : { onlyJob: p.onlyJob }),
      ...(p.onlyJob !== undefined && p.withBefore === true ? { withBefore: true } : {}),
      ...(p.onlyJob !== undefined && p.withBefore === true && p.beforeTaskId !== undefined ? { beforeTaskId: p.beforeTaskId } : {}),
    };
    const deliver = async (again: boolean): Promise<PressEnd> => {
      const end = readPress(await this.link.write(p.shop, CHAT_JOBS_PATH, body), again);
      // Direct 401 on the first delivery provably started nothing (even though the 401 already triggered chat.forget()):
      // return before `p.look()` with `unsent: true` so callers can distinguish direct pre-execution 401 from mid-POST expiry.
      if (!again && end.kind === "stopped" && end.answer.kind === "signed_out") return { ...end, unsent: true };
      p.look();
      return end;
    };
    let lost: number | null = null;
    let away = 0;
    for (let n = 0; ; n += 1) {
      const end = await deliver(n > 0 || press === was);
      if (end.kind !== "unknown") {
        this.open.delete(key);
        return this.settle(p, press, end, deliver);
      }
      if (end.costSatang !== undefined) press.costSatang = end.costSatang;
      this.hold(key, press);
      lost ??= this.link.now();
      away = end.away ? away + 1 : 0;
      const wait = AGAIN_MS[n];
      if (!end.retry || away >= AWAY_TRIES || wait === undefined || this.link.now() + wait - lost > GIVE_UP_MS) return { kind: "unknown" };
      await this.link.wait(wait);
      if (!p.look()) return { kind: "unknown" };
    }
  }

  private async settle(p: { shop: string; look: () => boolean }, press: Press, end: Exclude<PressEnd, { kind: "unknown" }>, deliver: (again: boolean) => Promise<PressEnd>): Promise<Asked> {
    if (end.kind !== "given" && end.kind !== "talk" && end.kind !== "several_blocked") return end;
    // An answer that says how a press ended has a cost only when its own delivery was paid for. One paid for before is told with it, once: two
    // chats may ask about one press at the same time.
    const costSatang = end.costSatang ?? press.costSatang;
    delete press.costSatang;
    const paid = costSatang === undefined ? {} : { costSatang };
    if (end.kind === "given") return this.keep({ ...end, ...paid }, p.look, deliver);
    if (end.kind === "several_blocked") return { ...end, press: press.id, ...paid };
    if (end.off) this.off.set(p.shop, this.link.now());
    return {
      kind: "talk",
      press: end.read ? press.id : null,
      ...(end.unclear !== undefined ? { unclear: end.unclear } : {}),
      ...(end.found !== undefined ? { found: end.found } : {}),
      ...paid,
    };
  }

  /** The job has started, whatever is said from here. When its chat could not be written the same press is sent a few times more, since the
   *  API then writes it if it can, and says when the chat has it or never will. */
  private async keep(given: Given, look: () => boolean, deliver: (again: boolean) => Promise<PressEnd>): Promise<Given> {
    let last = given;
    for (const wait of KEEP_MS) {
      if (last.notKept !== "chat_unavailable") break;
      await this.link.wait(wait);
      if (!look()) break;
      const next = await deliver(true);
      // only the first delivery was paid for, so only its answer says a cost, and preserve first-answer remaining parts
      if (next.kind === "given") {
        last = {
          ...next,
          ...(given.remaining ? { remaining: given.remaining } : {}),
          ...(given.withBefore ? { withBefore: given.withBefore } : {}),
          ...(given.costSatang === undefined ? {} : { costSatang: given.costSatang }),
        };
      }
    }
    return last;
  }

  private hold(key: string, press: Press): void {
    this.open.delete(key);
    this.open.set(key, press);
    for (const oldest of this.open.keys()) {
      if (this.open.size <= MAX_OPEN) break;
      this.open.delete(oldest);
    }
  }
}
