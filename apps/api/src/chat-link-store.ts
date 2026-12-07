/// A shop's chat links (docs/pilot-api.md, "Chat links"; docs/decisions/gap-share-chat.md): a read-only copy of one of
/// Buddy's conversations as it was when the owner shared it, which anyone with the link can read for seven days. Kept in the
/// shop's TenantObject (`t:${tenant}`) beside the chat itself, so the tenant export reads it and every tenant wipe removes it.
/// The routes are chat-links.ts's.
///
/// Three kinds of key, each with the tenant in it as every other store here has:
///
/// - `chat-link:${tenant}:${id}`, the record the owner's list reads: its id, the conversation it copies, the conversation's
///   title then, whether details were included, who made it, when it was made and when it stops, how often it was opened,
///   how many messages it holds, and the SHA-256 of the link's secret. The id is minted here (`chl-…`), never the secret.
/// - `chat-link-msg:${tenant}:${id}:${n}`, one message of the copy, numbered from 1, oldest first. A copy is many keys rather
///   than one record because a Durable Object keeps a value of at most a couple of megabytes, and a copy can hold
///   SNAPSHOT_MESSAGES of Buddy's longest answers.
/// - `chat-link-key:${hash}`, the public read's way in, by the SHA-256 of the link's secret, naming the tenant and the id.
///
/// A link is `<web origin>/shared/<shop>.<secret>`, built exactly as an artifact link is (artifact-store.ts): `<shop>` is this
/// object's own id in base64url, so the Worker reaches the object without a lookup anywhere global and without the tenant's
/// name in a public URL, and `<secret>` is 24 random bytes (192 bits). Neither part holds the title or anything of the chat.
/// Only the secret's hash is kept, so the link itself is shown once, when it is made, and is not in any list or export.
///
/// What a copy holds. The conversation's newest SNAPSHOT_MESSAGES messages at the moment it was made, the owner's and Buddy's,
/// each masked again by the app's one masker (chat.ts masked them as they were kept). Nothing written later reaches it.
/// Without "Include details" (`details: false`, the default the desktop shows) amounts of money and the people things go to
/// are taken out of the words (`hideDetails`), and an attached file is left out entirely; with it, a file is named, never its
/// words. A copy holds no ids of the shop's tasks or approvals, so nothing on the page can act.
///
/// When it ends. A link stops at `expiresAt`, seven days after it was made, when the owner stops sharing it, and when the
/// conversation it copies is deleted (chat-store.ts calls `endThreadLinks` in the deletion's own transaction). Each takes the
/// copy's messages away at once (an expired one at the first read, list or new link after its time), and leaves the record,
/// without its messages, for TOMBSTONE_MS, so the page can say "This link was switched off" or that it expired rather than
/// "not found". Then the record and its way in go too.
///
/// Opens. Unlike an artifact link, a chat link counts its opens, because the owner's list shows them (account.md,
/// "Sharing a chat or an artifact"). The count is the one thing a visitor's read writes: one number on the record, in the
/// read's own transaction, after the Worker counted the visit against the public read's rate limit.
///
/// Atomicity. Every write runs inside `transactionSync` with the synchronous KV API: the cap, the record, the copy, the way in
/// and the audit entry are written together or not at all, so a link that was stopped never opens again.
///
/// Only the Worker reaches these paths, with its `x-chat-links` header, the same defence in depth as `x-artifacts`.

import { maskSecrets } from "@manut/mask-secrets";
import { actorOr, auditPutSync, type AuditActor } from "./audit-log";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { shopPart } from "./artifact-store";
import { THREAD_ID, threadSnapshot } from "./chat-store";
import { isValidTenant } from "./companies";
import { keyPages, sortableId } from "./pilot-store";
import { base64url } from "./relay";

/// How long a link opens: seven days from when it was made (account.md: "หมดอายุใน 7 วัน").
export const CHAT_LINK_MS = 7 * 24 * 60 * 60 * 1000;
/// The most links one shop has open at a time.
export const MAX_LIVE_CHAT_LINKS = 50;
/// The most records one shop keeps, open and ended together. Past it the oldest ended records go first.
const MAX_KEPT = 200;
/// The newest messages a copy holds. A conversation holds up to 1,000; the page says when a copy starts later than its first.
export const SNAPSHOT_MESSAGES = 200;
/// How long an ended link's record stays, without its messages, so its page can say why it does not open.
export const TOMBSTONE_MS = 30 * 24 * 60 * 60 * 1000;
/// The bytes a request to these paths may carry: ids and a flag only, since the copy is read here and never sent in.
const MAX_BODY_BYTES = 4 * 1024;
const SECRET = /^[A-Za-z0-9_-]{32}$/;
/// A chat link's id, as `sortableId` mints it.
export const CHAT_LINK_ID = /^chl-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;
const SYSTEM: AuditActor = { kind: "system" };
/// What stands in the words for an amount or a person when details are not included: the same mark in every language.
export const HIDDEN = "•••";

/// One message of a copy. `file` is an attached file's name, kept only when details were included.
export type SnapshotMessage = { from: "owner" | "buddy"; text: string; at: number; file?: string };

/// Why a link stopped before its time: the owner stopped it, or the conversation was deleted.
type Ended = "stopped" | "deleted";

type StoredChatLink = {
  id: string;
  thread: string;
  title: string;
  details: boolean;
  /// Who made it, as the audit log names a person: an owner's account id or `owner-session`, or a helper's id.
  by: string;
  createdAt: number;
  expiresAt: number;
  endedAt?: number;
  ended?: Ended;
  /// Its messages are gone (it ended); only the record stays, until TOMBSTONE_MS after it ended.
  cleared?: true;
  opens: number;
  messages: number;
  /// The conversation held more than SNAPSHOT_MESSAGES messages, so the copy starts with a later one.
  cut: boolean;
  linkHash: string;
};

/// A link as the owner's list shows it: everything but the secret's hash, times in milliseconds.
export type ChatLinkView = { id: string; thread: string; title: string; includeDetails: boolean; by: string; createdAt: number;
  expiresAt: number; opens: number; messages: number };

const enc = encodeURIComponent;
const keys = {
  records: (tenant: string) => `chat-link:${enc(tenant)}:`,
  record: (tenant: string, id: string) => `chat-link:${enc(tenant)}:${id}`,
  messages: (tenant: string, id: string) => `chat-link-msg:${enc(tenant)}:${id}:`,
  message: (tenant: string, id: string, n: number) => `chat-link-msg:${enc(tenant)}:${id}:${String(n).padStart(6, "0")}`,
  allMessages: (tenant: string) => `chat-link-msg:${enc(tenant)}:`,
  link: (hash: string) => `chat-link-key:${hash}`,
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const view = (link: StoredChatLink): ChatLinkView => ({ id: link.id, thread: link.thread, title: link.title,
  includeDetails: link.details, by: link.by, createdAt: link.createdAt, expiresAt: link.expiresAt, opens: link.opens,
  messages: link.messages });

const isLive = (link: StoredChatLink, nowMs: number) => link.ended === undefined && link.expiresAt > nowMs;
/// When a link stopped opening: the moment it was ended, or its time.
const endOf = (link: StoredChatLink) => link.endedAt ?? link.expiresAt;

/// Amounts of money: a number with a currency before or after it (baht in Thai, English and its sign, satang, and the few
/// other currencies a Thai shop meets), with any grouping or decimals.
/// Up to eight spaces may sit between a number and its currency, and a number only starts where no digit or comma comes
/// before it, so a long run of digits is read once and not again from each of its digits. A comma before a number only
/// forbids a start when a digit comes before the comma too (a grouping comma, as in `1,250`): a comma after a word or a
/// currency is a list separator, so `100 baht,500 baht` hides both.
/// A full stop between digits forbids a start the same way (`1.250` is one run), so a long dotted run is read once.
/// A digit is any decimal digit (`\p{Nd}`: ASCII, Thai `๕๐๐`, full-width `５００`), since `\d` alone reads only ASCII and a shop writes amounts in each script.
/// A sign after a currency is `+`, `-` or the typographic minus `−`, so `THB +500` and `THB −500` are hidden like `THB -500`.
const D = "\\p{Nd}";
/// One number as written anywhere: digits, with a `,` or `.` only where a digit follows it, so `1,250.50` and the European
/// `1.250,50` are each read whole, while a comma or full stop that ends a sentence (`THB 500, thanks`) is left outside it.
/// A space (or a no-break or narrow no-break space) groups thousands too (`12 500`, French and Swedish style), but only when
/// exactly three digits follow it, so `on 5 Dec` and `table 12 5` are never read as one number. Each step of the loop
/// still consumes one character and the three branches start with different characters, so it cannot backtrack badly.
const NUM = D + "(?:\\p{Nd}|[,.](?=" + D + ")|[ \\u00a0\\u202f](?=" + D + "{3}(?!\\p{Nd})))*";
/// The currency signs and codes, one list for both sides of a number: the standard won sign `₩` and the rupee, dong,
/// peso, ruble and shekel signs beside the full-width ones, and the codes of the currencies a Thai business meets.
const CURRENCY_SIGN = "฿|THB|USD|EUR|GBP|JPY|KRW|CNY|RMB|US\\$|\\$|€|£|¥|￥|＄|￡|￦|₩|₹|₫|₱|₽|₪";
const AMOUNT = new RegExp(
  "(?:" + CURRENCY_SIGN + ")\\s{0,8}[+\\-−]?" + NUM +
  "|(?<!\\p{Nd})(?<!\\p{Nd}[,.])" + NUM + "\\s{0,8}(?:บาท|สตางค์|baht|satang|dollars?|ドル|円|원|元|块|" + CURRENCY_SIGN + ")",
  "giu");
/// The people a thing goes to, as far as their words show it: an email address, a phone number (Thai, or any with a `+`
/// country code) and a LINE id or handle written with `@`.
/// An address starts only where a run of the characters an address's local part is made of starts, so a long run with no `@`
/// after it is read once and not again from each of its places (it was read from every place after a digit, which made a
/// run like `1.1.1.…` quadratic). Where an earlier detail ends inside such a run (`USD 500.orders@example.com`), the rest of
/// the run is read once more by `hideDetails`, so the address after it is still hidden.
const LOCAL_PART = "[\\p{L}\\p{N}._%+-]";
const DOMAIN = "@[\\p{L}\\p{N}.-]+\\.[\\p{L}]{2,}";
const PEOPLE = new RegExp(
  "(?<!" + LOCAL_PART + ")" + LOCAL_PART + "+" + DOMAIN +
  // Phone digits are any decimal digits (`๐๘๑ ๒๓๔ ๕๖๗๘`, `０８１`), and their edges are lookarounds because `\b` does not see a Thai digit.
  "|\\+" + D + "{1,3}[\\s-]?" + D + "{1,4}(?:[\\s-]?" + D + "{2,4}){2,3}" +
  "|(?<![\\p{L}\\p{N}])\\([0๐０]" + D + "{1,2}\\)[\\s-]?" + D + "{3}[\\s-]?" + D + "{3,4}(?![\\w\\p{Nd}])" +
  "|(?<![\\w\\p{Nd}])[0๐０]" + D + "{1,2}[\\s-]?" + D + "{3}[\\s-]?" + D + "{3,4}(?![\\w\\p{Nd}])" +
  "|(?<![\\p{L}\\p{N}])@[\\p{L}\\p{N}._-]{2,}",
  "gu");
/// A long run of digits such as a bank account or PromptPay number. It is tried last at each place, so an amount that
/// starts at the same place (`12345678.90 baht`) is read whole, while the same digits with decimals and no currency
/// (`Account 12345678.90`) are still hidden and not left in the copy.
/// Its edges are lookarounds, not `\b`, because `\b` does not see a Thai digit as a word character.
const DIGITS = "(?<!\\p{Nd})" + D + "(?:-?" + D + "){7,}(?!\\p{Nd})";
/// All three in one pass over the original words, so each span is found in the text as written: the people first at any
/// one place (an address with an amount-like piece inside it), then an amount, then a bare digit run. An amount that
/// starts earlier (`USD 12345678.90`) is read whole and not cut by a recipient pattern first.
const DETAILS = new RegExp(`${PEOPLE.source}|${AMOUNT.source}|${DIGITS}`, "giu");
/// The place right after a local-part character, at a local-part character or an `@`: a detail that ends here ends inside a
/// run an address may take. These three are sticky, so each is tried at the one place `hideDetails` sets and nowhere after.
const INSIDE_RUN = new RegExp("(?<=" + LOCAL_PART + ")(?=" + LOCAL_PART + "|@)", "uy");
const RUN_REST = new RegExp(LOCAL_PART + "*", "uy");
const DOMAIN_AT = new RegExp(DOMAIN, "uy");

/// The words with amounts of money and the people things go to taken out, each replaced by `HIDDEN`: what a copy keeps of a
/// message when "Include details" is not ticked. It reads the words, not a record, so a name with nothing around it to
/// mark it as one (a customer called by name alone) stays; docs/decisions/gap-share-chat.md says so.
///
/// Since an address starts only at the start of a run, a detail that ends inside a run would leave the rest of that run's
/// address showing (`USD 500` of `USD 500.orders@example.com`, or `฿500` of `฿500@example.com`). So after each such detail the
/// rest of its run is read once: when an address's domain follows it, the rest is hidden as well, from the end of the detail
/// (docs/decisions/maskline-mask-linear.md). A run that has no domain after it is remembered, so its rest is not read again
/// after the next detail in it (`12345678.12345678.…`), and the whole pass stays linear in the length of the words.
export function hideDetails(text: string): string {
  let out = "";
  let from = 0;
  // The end of the last run whose rest was read and had no domain after it: a detail ending before it needs no second read.
  let noDomainBefore = -1;
  // The shared global pattern is safe to drive by hand: the loop runs to its end with no await, and starts it at 0.
  const details = DETAILS;
  details.lastIndex = 0;
  for (let found = details.exec(text); found !== null; found = details.exec(text)) {
    let end = found.index + found[0].length;
    out += text.slice(from, found.index) + HIDDEN;
    INSIDE_RUN.lastIndex = end;
    if (end >= noDomainBefore && INSIDE_RUN.test(text)) {
      RUN_REST.lastIndex = end;
      RUN_REST.test(text);
      const runEnd = RUN_REST.lastIndex;
      DOMAIN_AT.lastIndex = runEnd;
      if (DOMAIN_AT.test(text)) {
        out += HIDDEN;
        end = DOMAIN_AT.lastIndex;
      } else {
        noDomainBefore = runEnd + 1;
      }
    }
    from = end;
    details.lastIndex = end;
  }
  return out + text.slice(from);
}

/// A title for a copy without details. The title is the first message cut at a length, so its currency word may be cut away
/// and leave a bare number, which `hideDetails` cannot know for an amount: a number at a cut end is hidden whatever follows it.
/// The cut can equally leave the front of an address, a phone number or a handle (`somchai` of `somchai.orders@example.com`),
/// which no pattern can know either, so a cut title also loses its last word when that holds any printable ASCII, the
/// script an address, number or handle is written in (a word that mixes it with others, as `yamada山` cut from
/// `yamada山田@example.com`, goes too). Thai and CJK have no spaces, so a word with none of it is never dropped on this
/// account: it would take the whole title. The thread keeps only its cut title, not the first message, so the words cannot
/// be hidden before the cut, and this is the nearest the server can come.
function hideTitle(title: string): string {
  if (!title.endsWith("…")) return hideDetails(title);
  const whole = title.slice(0, -1).replace(/(?<=^|\s)\S*[\x21-\x7e]\S*$/u, "").trimEnd();
  return `${hideDetails(whole.replace(/\p{Nd}[\p{Nd},.\s]*\p{L}{0,8}$/u, HIDDEN))}…`;
}

function stored(kv: SyncKvStorage, tenant: string): StoredChatLink[] {
  return [...kv.list<StoredChatLink>({ prefix: keys.records(tenant) })].map(([, value]) => value);
}

function clearMessages(kv: SyncKvStorage, tenant: string, id: string): void {
  for (const [key] of [...kv.list({ prefix: keys.messages(tenant, id) })]) kv.delete(key);
}

/// Ends a link: its messages go at once, and its record stays to say why it does not open.
function endLink(kv: SyncKvStorage, tenant: string, link: StoredChatLink, ended: Ended | null, nowMs: number): StoredChatLink {
  clearMessages(kv, tenant, link.id);
  const next: StoredChatLink = { ...link, cleared: true, ...(ended ? { ended, endedAt: nowMs } : {}) };
  kv.put(keys.record(tenant, link.id), next);
  return next;
}

/// What time has done to the shop's links, inside the caller's transaction: an expired link's messages go, and an ended
/// link's record and way in go TOMBSTONE_MS after it ended. Answers the records that are left, oldest first.
function sweep(kv: SyncKvStorage, tenant: string, nowMs: number): StoredChatLink[] {
  const left: StoredChatLink[] = [];
  for (const link of stored(kv, tenant)) {
    if (!isLive(link, nowMs) && endOf(link) + TOMBSTONE_MS <= nowMs) {
      clearMessages(kv, tenant, link.id);
      kv.delete(keys.record(tenant, link.id));
      kv.delete(keys.link(link.linkHash));
      continue;
    }
    left.push(!isLive(link, nowMs) && !link.cleared ? endLink(kv, tenant, link, null, nowMs) : link);
  }
  return left;
}

/// Part of a conversation's deletion (chat-store.ts, `remove`), inside its transaction: every link of that conversation is
/// switched off with it, and its copy goes.
export function endThreadLinks(kv: SyncKvStorage, tenant: string, thread: string, nowMs: number): void {
  for (const link of stored(kv, tenant)) {
    if (link.thread !== thread) continue;
    if (isLive(link, nowMs)) endLink(kv, tenant, link, "deleted", nowMs);
    // An expired link whose copy no sweep has cleared yet loses it too, with no new reason: it still reads as expired.
    else if (!link.cleared) endLink(kv, tenant, link, null, nowMs);
  }
}

/// `/chat-links/*` on a TenantObject. `selfId` is the object's own id, which a new link names.
/// - `GET /chat-links?tenant=&by=`: the open links, newest first, only those `by` made when it is given;
/// - `GET /chat-links/export?tenant=`: every record with its copy, never the secret's hash;
/// - `GET /chat-links/open` with `x-chat-link-secret`: the copy, counted as one open; 410 for a link that ended; 404 else;
/// - `POST /chat-links/create` `{ tenant, thread, includeDetails, by, actor }` and `POST /chat-links/stop`
///   `{ tenant, id, by?, actor }` (`by`: only a link that person made).
export async function chatLinkTenantRoute(storage: DurableObjectStorage, request: Request, url: URL, selfId: string):
  Promise<Response> {
  if (request.headers.get("x-chat-links") !== "1") return json({ error: "forbidden" }, 403);
  const route = `${request.method} ${url.pathname}`;
  if (route === "GET /chat-links/open") return open(storage, request.headers.get("x-chat-link-secret") ?? "");
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    if (route === "GET /chat-links") {
      const by = url.searchParams.get("by");
      const nowMs = Date.now();
      const links = storage.transactionSync(() => sweep(storage.kv, tenant, nowMs));
      return json({ links: links.filter((link) => isLive(link, nowMs) && (by === null || link.by === by)).reverse().map(view) });
    }
    if (route === "GET /chat-links/export") return json({ links: exportLinks(storage, tenant) });
    return json({ error: "not_found" }, 404);
  }
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant) || typeof body.by !== "string" && body.by !== undefined) {
    return json({ error: "invalid_request" }, 400);
  }
  const actor = actorOr(body.actor, SYSTEM);
  if (route === "POST /chat-links/create") {
    if (typeof body.thread !== "string" || !THREAD_ID.test(body.thread) || typeof body.includeDetails !== "boolean" ||
        typeof body.by !== "string" || body.by.length === 0) return json({ error: "invalid_request" }, 400);
    return create(storage, body.tenant, body.thread, body.includeDetails, body.by, actor, selfId);
  }
  if (route === "POST /chat-links/stop") {
    if (typeof body.id !== "string" || !CHAT_LINK_ID.test(body.id)) return json({ error: "invalid_request" }, 400);
    const { tenant, id, by } = { tenant: body.tenant, id: body.id, by: body.by as string | undefined };
    const answer = storage.transactionSync(() => {
      const kv = storage.kv;
      const nowMs = Date.now();
      const link = kv.get<StoredChatLink>(keys.record(tenant, id));
      // Someone else's link, one that ended and one that never was are one answer, so nothing tells them apart.
      if (!link || !isLive(link, nowMs) || (by !== undefined && link.by !== by)) return { status: 404, body: { error: "not_found" } };
      endLink(kv, tenant, link, "stopped", nowMs);
      auditPutSync(kv, tenant, actor ? { actor, action: "chat.link_stopped", subject: { chatLinkId: id }, outcome: "ok" } : null,
        "chat.link_stopped");
      return { status: 200, body: { id } };
    });
    return json(answer.body, answer.status);
  }
  return json({ error: "not_found" }, 404);
}

/// A new link to a copy of `thread` as it is now. Refused 404 `thread_not_found` for a conversation the shop does not have,
/// and 409 `too_many` once the shop has MAX_LIVE_CHAT_LINKS open.
async function create(storage: DurableObjectStorage, tenant: string, thread: string, details: boolean, by: string,
  actor: AuditActor | undefined, selfId: string): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(selfId)) return json({ error: "chat_links_unavailable" }, 500);
  const secret = base64url(crypto.getRandomValues(new Uint8Array(24)));
  // Hashed before the transaction, which cannot wait for anything.
  const linkHash = await sha256Hex(secret);
  const answer = storage.transactionSync(() => {
    const kv = storage.kv;
    const nowMs = Date.now();
    let links = sweep(kv, tenant, nowMs);
    if (links.filter((link) => isLive(link, nowMs)).length >= MAX_LIVE_CHAT_LINKS) {
      return { status: 409, body: { error: "too_many", max: MAX_LIVE_CHAT_LINKS } as unknown };
    }
    // Room for one more record: the oldest ended ones go first. They are tombstones only, so nothing that opens is lost.
    for (const old of links.filter((link) => !isLive(link, nowMs))) {
      if (links.length < MAX_KEPT) break;
      kv.delete(keys.record(tenant, old.id));
      kv.delete(keys.link(old.linkHash));
      links = links.filter((link) => link.id !== old.id);
    }
    const snapshot = threadSnapshot(kv, tenant, thread, SNAPSHOT_MESSAGES);
    if (!snapshot) return { status: 404, body: { error: "thread_not_found" } as unknown };
    const id = sortableId("chl", nowMs, 0);
    snapshot.messages.forEach((message, i) => {
      const text = maskSecrets(message.text);
      const kept: SnapshotMessage = { from: message.from, text: details ? text : hideDetails(text), at: message.at,
        ...(details && message.file ? { file: maskSecrets(message.file) } : {}) };
      kv.put(keys.message(tenant, id, i + 1), kept);
    });
    const record: StoredChatLink = { id, thread, title: details ? maskSecrets(snapshot.title) : hideTitle(maskSecrets(snapshot.title)), details, by, createdAt: nowMs,
      expiresAt: nowMs + CHAT_LINK_MS, opens: 0, messages: snapshot.messages.length,
      cut: snapshot.count > snapshot.messages.length, linkHash };
    kv.put(keys.record(tenant, id), record);
    kv.put(keys.link(linkHash), { tenant, id });
    auditPutSync(kv, tenant, actor ? { actor, action: "chat.link_created", subject: { chatLinkId: id, threadId: thread },
      outcome: "ok" } : null, "chat.link_created");
    return { status: 200, body: { link: view(record), key: `${shopPart(selfId)}.${secret}` } as unknown };
  });
  return json(answer.body, answer.status);
}

/// The public read's lookup, by the link's secret: the copy, counted as one open. 410 `switched_off` for a link stopped or
/// whose conversation was deleted, 410 `expired` for one past its time, 404 for a secret that names no link.
async function open(storage: DurableObjectStorage, secret: string): Promise<Response> {
  if (!SECRET.test(secret)) return json({ error: "not_found" }, 404);
  const hash = await sha256Hex(secret);
  const answer = storage.transactionSync(() => {
    const kv = storage.kv;
    const nowMs = Date.now();
    const way = kv.get<{ tenant: string; id: string }>(keys.link(hash));
    const link = way ? kv.get<StoredChatLink>(keys.record(way.tenant, way.id)) : undefined;
    if (!way || !link) return { status: 404, body: { error: "not_found" } as unknown };
    // Retention holds on this read too, not only on the owner's next list: past it the record and its way in go, and the
    // link is one that never was.
    if (!isLive(link, nowMs) && endOf(link) + TOMBSTONE_MS <= nowMs) {
      clearMessages(kv, way.tenant, link.id);
      kv.delete(keys.record(way.tenant, link.id));
      kv.delete(keys.link(hash));
      return { status: 404, body: { error: "not_found" } as unknown };
    }
    if (link.ended !== undefined) return { status: 410, body: { error: "switched_off" } as unknown };
    if (link.expiresAt <= nowMs) {
      if (!link.cleared) endLink(kv, way.tenant, link, null, nowMs);
      return { status: 410, body: { error: "expired" } as unknown };
    }
    const messages = [...kv.list<SnapshotMessage>({ prefix: keys.messages(way.tenant, link.id) })].map(([, message]) => message);
    kv.put(keys.record(way.tenant, link.id), { ...link, opens: link.opens + 1 });
    return { status: 200, body: { title: link.title, createdAt: link.createdAt, expiresAt: link.expiresAt, cut: link.cut,
      messages } as unknown };
  });
  return json(answer.body, answer.status);
}

/// The most characters (UTF-16 units) of copied messages one export carries. Copies repeat what the chat already holds, and a
/// shop may keep 50 open links to one long conversation, so the copies alone could pass the Worker's 128 MB when the tenant
/// export builds and parses its one response. Links are read newest first, one at a time; the first copy that would pass the
/// budget, and every older one, is left out and says so (`snapshotOmitted`, with its `messages` count). Its record and the
/// conversation itself are still in the export, so nothing the owner wrote is lost.
export const EXPORT_SNAPSHOT_CHARS = 4_000_000;

/// Every record, open or ended, with its copy (empty once ended), for the tenant export: never the secret's hash, so a
/// live link is not in a file the owner keeps and may pass around. Time is applied first, as a list or a public read would
/// apply it, so an expired copy is empty here too and a record past its retention is not exported.
function exportLinks(storage: DurableObjectStorage, tenant: string) {
  const kv = storage.kv;
  const records = storage.transactionSync(() => sweep(kv, tenant, Date.now()));
  let chars = 0;
  let full = true;
  const out = [];
  for (const link of [...records].reverse()) {
    const head = { ...view(link), ...(link.ended ? { ended: link.ended, endedAt: link.endedAt } : {}) };
    const snapshot = full ? [...kv.list<SnapshotMessage>({ prefix: keys.messages(tenant, link.id) })].map(([, message]) => message) : [];
    const size = snapshot.reduce((sum, message) => sum + message.text.length + (message.file?.length ?? 0), 0);
    if (full && chars + size > EXPORT_SNAPSHOT_CHARS) full = false;
    if (full) chars += size;
    out.push(full ? { ...head, snapshot } : { ...head, snapshot: [], snapshotOmitted: link.messages > 0 && !link.cleared });
  }
  return out.reverse();
}

/// Part of the TenantObject's tenant wipe: every record, every copy's messages and every link's way in, so no chat link of
/// the shop opens after its deletion. A create that was already running when the wipe began commits its record, copy and way
/// in in one synchronous transaction, so each pass lists and deletes the records in one too and cannot see half of a link;
/// it then repeats until a pass finds no record, which catches a link that committed while the previous pass was deleting
/// messages.
export async function wipeChatLinksTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  for (;;) {
    const found = storage.transactionSync(() => {
      const kv = storage.kv;
      const records = [...kv.list<StoredChatLink>({ prefix: keys.records(tenant) })];
      for (const [key, record] of records) {
        kv.delete(key);
        kv.delete(keys.link(record.linkHash));
      }
      return records.length;
    });
    const doomed: string[] = [];
    for await (const page of keyPages(storage, keys.allMessages(tenant))) doomed.push(...page);
    // Durable Object storage takes at most 128 keys per delete call.
    for (let i = 0; i < doomed.length; i += 128) await storage.delete(doomed.slice(i, i + 128));
    if (found === 0 && doomed.length === 0) return;
  }
}
