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

/// A web route's answer: its status and its JSON body, whatever the status.
export type WebAnswer = { status: number; body: unknown };

/// The four calls the conversation needs, each answering whatever the status and throwing only when no answer came: `/app/`
/// gives its `PilotApi`'s web routes, the phone the shared cloud client. `reopen` reads the person's workspaces, which opens
/// a workspace session that ended (`POST /v1/web/shops`).
export interface CompanionApi {
  companion(shop: string): Promise<WebAnswer>;
  thread(shop: string, id: string, page?: { before?: string; limit?: number }): Promise<WebAnswer>;
  send(input: { shop: string; text: string; file?: { name: string; text: string } }): Promise<WebAnswer>;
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
  return { key: `${segment}/${v.id}`, from: v.from, text: v.text, at: Number.isNaN(at) ? 0 : at,
    ...(Number.isNaN(seenAt) ? {} : { seenAt }), ...(file ? { file } : {}) };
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
      return "unavailable";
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
};

export type Read<T> = { ok: true; value: T } | { ok: false; why: CompanionRefusal };

async function ask(run: () => Promise<WebAnswer>): Promise<Read<Obj> & { status?: number }> {
  let answer: WebAnswer;
  try {
    answer = await run();
  } catch {
    return { ok: false, why: "offline" };
  }
  if (answer.status !== 200 || !isObj(answer.body)) return { ok: false, why: refusalOf(answer), status: answer.status };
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
    if (!read.ok) return { ok: false, why: read.why };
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
  if (!read.ok) return { ok: false, why: read.why };
  const current = segmentOf(read.value.current);
  const earlier = (Array.isArray(read.value.earlier) ? read.value.earlier : []).map(segmentOf).filter((one): one is Segment => one !== null);
  // Newest first by number, whatever order the answer came in; a segment named twice is read once.
  const seen = new Set<string>();
  const queue = [...(current ? [current] : []), ...earlier]
    .toSorted((a, b) => b.segment - a.segment)
    .filter((one) => (seen.has(one.id) ? false : (seen.add(one.id), true)));
  const empty: Pager = { messages: [], queue, cursor: null, done: queue.length === 0, live: current?.id ?? null };
  return queue.length === 0 ? { ok: true, value: empty } : readOlder(api, shop, empty, want);
}

/// How long, and how many pages, a send waits on the reread of history after the server has taken its words.
export const RECONCILE_MS = 8000;
const RECONCILE_PAGES = 10;

/// Sends the owner's words to the companion. On success the pager holds the message and Manut's answer at its end, and
/// knows the segment they were written to (a new one at a rollover, which needs nothing else from the page).
export async function sendToCompanion(api: CompanionApi, shop: string, text: string, pager: Pager, file?: { name: string; text: string }): Promise<Read<Pager & { answer: CompanionMessage | null; ended?: CompanionRefusal }>> {
  let read = await ask(() => api.send({ shop, text, ...(file ? { file } : {}) }));
  // As in openCompanion: an ended workspace session is opened again once and the send made again. A 401 means the message
  // was not accepted, so sending it again cannot write it twice.
  if (!read.ok && read.why === "session_ended" && api.reopen) {
    try {
      await api.reopen?.();
    } catch {
      return { ok: false, why: "offline" };
    }
    read = await ask(() => api.send({ shop, text, ...(file ? { file } : {}) }));
  }
  if (!read.ok) return { ok: false, why: read.why };
  const thread = segmentOf(read.value.thread);
  if (!thread) return { ok: false, why: "unavailable" };
  const written = [messageOf(thread.id, read.value.message), messageOf(thread.id, read.value.answer)].filter((one): one is CompanionMessage => one !== null);
  const held = new Set(pager.messages.map((one) => one.key));
  // The answer this send wrote is named apart from the history, so a caller announces it and not another tab's later answer
  // that a reread brought in.
  const answer = messageOf(thread.id, read.value.answer);
  const appended = { ok: true as const, value: { ...pager, messages: [...pager.messages, ...written.filter((one) => !held.has(one.key))], live: thread.id, answer } };
  // A pager that holds nothing takes the shortcut only for the conversation's first send, which is segment 1. A later
  // segment's m1 after an empty pager is a rollover, and the older history is still to be offered, so it reads again.
  if (continues(pager.messages.at(-1) ?? null, written[0] ?? null) && (pager.messages.length > 0 || thread.segment === 1)) return appended;
  // Another tab wrote between the last message held and these, or the segment rolled over: appending would leave a hole
  // the pager would never offer to fill, since it may say it is done. The newest page is read again, and the pager comes
  // from that. If that read fails the sent words still show, which beats losing them.
  // The send is already committed, so the receipt must not wait on history without a bound: the reread has a page budget
  // and a deadline, and past either the appended pager is the answer, as when the read fails.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gave = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), RECONCILE_MS);
  });
  const reread = async (): Promise<Read<Pager>> => {
    let fresh = await openCompanion(api, shop, Math.max(COMPANION_PAGE, written.length + 2));
    // Other exchanges may have finished before that read, pushing this send's own messages below the newest page. The pager
    // pages backward until they are in it, so the send does not vanish and the messages between stay contiguous.
    const has = (value: Pager) => written.every((one) => value.messages.some((m) => m.key === one.key));
    for (let pages = 0; fresh.ok && !fresh.value.done && !has(fresh.value) && pages < RECONCILE_PAGES; pages++) {
      const before = fresh.value.messages.length;
      fresh = await readOlder(api, shop, fresh.value, COMPANION_PAGE);
      if (fresh.ok && !fresh.value.done && fresh.value.messages.length === before) break;
    }
    return fresh.ok && !has(fresh.value) ? { ok: false, why: "unavailable" } : fresh;
  };
  const fresh = await Promise.race([reread(), gave]);
  clearTimeout(timer);
  if (fresh?.ok) return { ok: true, value: { ...joinHeld(pager, fresh.value), answer } };
  // The send committed, but the reread may have found the session over. That refusal is kept beside the success, so a
  // caller that checks the account for it on any other read still does, and keeps nothing of the old scope.
  const why = fresh?.why;
  return why === "signed_out" || why === "session_ended" ? { ok: true, value: { ...appended.value, ended: why } } : appended;
}

/// The pager a reread gives, with what the phone had already loaded kept. When the newest page read overlaps the history
/// held, the held messages older than the overlap stay above it and the held pager's own place in the older pages stays,
/// so a send never takes away messages the person scrolled up to load. When the two do not overlap, the reread alone is
/// the truth, as its pager says, because a hole between them could never be offered to fill.
function joinHeld(held: Pager, fresh: Pager): Pager {
  const first = fresh.messages[0];
  const at = first ? held.messages.findIndex((one) => one.key === first.key) : -1;
  if (at <= 0) return fresh;
  return { ...fresh, messages: [...held.messages.slice(0, at), ...fresh.messages], queue: held.queue, cursor: held.cursor, done: held.done };
}

/// Whether `next` follows `last` with nothing between: the same segment and the next number, or the first message of an
/// empty conversation. A message whose id is not `m<number>` is never taken for contiguous, so it reads again.
function continues(last: CompanionMessage | null, next: CompanionMessage | null): boolean {
  if (!next) return true;
  const number = (key: string) => /^(.*)\/m(\d+)$/.exec(key);
  const to = number(next.key);
  if (!to) return false;
  if (!last) return to[2] === "1";
  const from = number(last.key);
  return !!from && from[1] === to[1] && Number(to[2]) === Number(from[2]) + 1;
}
