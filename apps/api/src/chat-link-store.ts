/// A shop's chat links (docs/pilot-api.md, "Chat links"; docs/decisions/gap-share-chat.md): a read-only copy of one of
/// Buddy's conversations as it was when the owner shared it, which anyone with the link can read for seven days. Kept in the
/// shop's TenantObject (`t:${tenant}`) beside the chat itself, so the tenant export reads it and every tenant wipe removes it.
/// The routes are chat-links.ts's.
///
/// Four kinds of key, each with the tenant in it but the way in, whose hash is unguessable:
///
/// - `chat-link:${tenant}:${id}`, the record the owner's list reads: its id, the conversation it copies, the conversation's
///   title then, whether details were included, who made it, when it was made and when it stops, how often it was opened,
///   how many messages it holds, and the SHA-256 of the link's secret. The id is minted here (`chl-…`), never the secret.
/// - `chat-link-msg:${tenant}:${id}:${n}`, one message of the copy, numbered from 1, oldest first. A copy is many keys rather
///   than one record because a Durable Object keeps a value of at most a couple of megabytes, and a copy can hold
///   SNAPSHOT_MESSAGES of Buddy's longest answers.
/// - `chat-link-key:${hash}`, the public read's way in, by the SHA-256 of the link's secret, naming the tenant and the id.
/// - `chat-link-ask:${tenant}:${id}`, a share ask (below): the owner who opened it, approval-core's record, and the id of
///   the link its yes made. It is not in the tenant export: it is a question, kept a day past its expiry and then gone.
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
///
/// The ask (item 331f, docs/decisions/331f-share-ask.md). A link is public, so it is made only by the owner's yes to a
/// server-held approval-core ask of kind `public_post`, `chat-link-ask:${tenant}:${id}`: `/chat-links/ask` opens it for one
/// conversation, naming the conversation's id, the title the link will show, how many messages it holds now, whether details
/// are included, who can open the link and for how long; `/chat-links/ask/decision` settles the owner's press once, with
/// approval-core's transitions, and on a yes makes the link in the same transaction that writes the decision. There is no
/// other path to a new link here: the object has no route that makes one on a conversation's id alone, so no later Worker
/// route can skip the ask by calling an old path. The phone and the desktop go through the same two steps.

import { decideTransition, openTransition, type ApprovalRecord } from "@manut/approval-core";
import { maskSecrets } from "@manut/mask-secrets";
import { actorOr, auditPutSync, type AuditActor } from "./audit-log";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { shopPart } from "./artifact-store";
import { THREAD_ID, threadSnapshot } from "./chat-store";
import { isValidTenant } from "./companies";
import { OWNER_SESSION } from "./owner-session";
import { shopSessionWorks } from "./people-store";
import { keyPages, sortableId } from "./storage-ids";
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
const TOMBSTONE_MS = 30 * 24 * 60 * 60 * 1000;
/// The bytes a request to these paths may carry: ids and a flag only, since the copy is read here and never sent in.
const MAX_BODY_BYTES = 4 * 1024;
const SECRET = /^[A-Za-z0-9_-]{32}$/;
/// A chat link's id, as `sortableId` mints it.
export const CHAT_LINK_ID = /^chl-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;
const SYSTEM: AuditActor = { kind: "system" };
/// How long a share ask waits for the owner's answer, as a removal ask waits (removal-approval.ts).
export const SHARE_ASK_MS = 10 * 60 * 1000;
/// How long an ask's record stays after its own expiry, settled or not, so a replayed decision is refused as already
/// decided (naming the link it made) rather than as an ask that never was. Then it goes.
export const SHARE_ASK_KEPT_MS = 24 * 60 * 60 * 1000;
/// The most share asks one shop has waiting at a time (undecided and not yet expired). Past it a new ask is refused 409
/// `too_many_asks` until one is answered or expires. Settled and expired asks do not count (item 331g): they are kept
/// apart, under MAX_KEPT_SHARE_ASKS, only so a replayed decision is answered `already_decided` with its link (a decided
/// ask) or 410 `approval_expired` (an unanswered one past its ten minutes); 404 `approval_not_found` is an evicted record.
export const MAX_SHARE_ASKS = 50;
/// The most share asks one shop keeps, waiting and settled together. Opening an ask past it drops the settled or expired
/// ones that would expire first; a waiting ask is never dropped, and MAX_SHARE_ASKS is far below this, so there is always
/// room. A replay of a dropped ask is refused 404 `approval_not_found`, which still makes nothing: only the link id an
/// `already_decided` answer would name is lost.
export const MAX_KEPT_SHARE_ASKS = 500;
/// The two answers a share ask offers, and the only ones a decision can choose.
const SHARE_YES = "share";
const SHARE_NO = "keep";
/// What stands in the words for an amount or a person when details are not included: the same mark in every language.
export const HIDDEN = "•••";

/// One message of a copy. `file` is an attached file's name, kept only when details were included. `job` stands in place of words
/// in the message that says who was given a request (item 383c1): what the job is and whose, which name nobody but the team.
type SnapshotMessage = { from: "owner" | "buddy"; text: string; at: number; file?: string; job?: { kind: string; member: string } };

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
type ChatLinkView = { id: string; thread: string; title: string; includeDetails: boolean; by: string; createdAt: number;
  expiresAt: number; opens: number; messages: number };

const enc = encodeURIComponent;
const keys = {
  records: (tenant: string) => `chat-link:${enc(tenant)}:`,
  record: (tenant: string, id: string) => `chat-link:${enc(tenant)}:${id}`,
  messages: (tenant: string, id: string) => `chat-link-msg:${enc(tenant)}:${id}:`,
  message: (tenant: string, id: string, n: number) => `chat-link-msg:${enc(tenant)}:${id}:${String(n).padStart(6, "0")}`,
  allMessages: (tenant: string) => `chat-link-msg:${enc(tenant)}:`,
  link: (hash: string) => `chat-link-key:${hash}`,
  asks: (tenant: string) => `chat-link-ask:${enc(tenant)}:`,
  ask: (tenant: string, id: string) => `chat-link-ask:${enc(tenant)}:${id}`,
};

/// What a share ask names, all that its yes allows: this conversation of this shop, by its id, with the title the link
/// will show and the size it has now, with or without details, open to anyone who has the link, read-only, for
/// `linkLastsMs`, copying at most `copiesNewest` of its newest messages. A yes copies them only while the conversation still
/// holds exactly `messages` and shows exactly `title`, so what is shared is what the ask named (item 331g).
type ShareAskDetail = {
  action: "chat.link.create";
  tenant: string;
  shopName: string;
  threadId: string;
  title: string;
  messages: number;
  includeDetails: boolean;
  access: "anyone_with_link";
  readOnly: true;
  linkLastsMs: number;
  copiesNewest: number;
};
/// One ask as the object keeps it: the owner who opened it (the only one who may settle it), approval-core's record, and
/// the id of the link its yes made.
type StoredAsk = { owner: string; record: ApprovalRecord; linkId?: string };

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
/// A group a space joins to the number before it: a space, then exactly three digits.
const SPACE_GROUP = "[ \\u00a0\\u202f](?=" + D + "{3}(?!\\p{Nd}))";
const AMOUNT_BEFORE = "(?:" + CURRENCY_SIGN + ")\\s{0,8}[+\\-−]?" + NUM;
/// What may follow a number to make it an amount: up to eight spaces, then a currency word or sign.
const CURRENCY_AFTER = "\\s{0,8}(?:บาท|สตางค์|baht|satang|dollars?|ドル|円|원|元|块|" + CURRENCY_SIGN + ")";
/// A number with its currency after it starts only where no digit, and no digit with a `,` or `.` after it, comes before.
const AMOUNT_AFTER_ANY = "(?<!\\p{Nd})(?<!\\p{Nd}[,.])" + NUM + CURRENCY_AFTER;
/// In the fast pass it does not start at a group a space joins to a digit either (`234` of `1 234 234 …`): every start in one
/// number reaches the same last digit and the same words after it, so a read that fails from one fails from all, and reading
/// each group to the number's end again was quadratic. `detailSpans` finds the groups where it does succeed another way.
const AMOUNT_AFTER = "(?<!\\p{Nd}" + SPACE_GROUP + ")" + AMOUNT_AFTER_ANY;
/// The people a thing goes to, as far as their words show it: an email address, a phone number (Thai, or any with a `+`
/// country code) and a LINE id or handle written with `@`.
const LOCAL_PART = "[\\p{L}\\p{N}._%+-]";
const DOMAIN = "@[\\p{L}\\p{N}.-]+\\.[\\p{L}]{2,}";
/// In the fast pass an address starts only where a run of the characters a local part is made of starts, so a long run with
/// no `@` after it is read once and not again from each of its places. Its lookbehind holds `\p{N}` (every number character:
/// decimal digits in any script, and others such as `²` or `Ⅻ`) where the pattern before item maskline did not, so that one
/// also started an address after each number character inside a run, and a run like `1.1.1.…` was quadratic.
const ADDRESS = "(?<!" + LOCAL_PART + ")" + LOCAL_PART + "+" + DOMAIN;
const ADDRESS_ANY = "(?<![\\p{L}._%+-])" + LOCAL_PART + "+" + DOMAIN;
const OTHER_PEOPLE =
  // Phone digits are any decimal digits (`๐๘๑ ๒๓๔ ๕๖๗๘`, `０８１`), and their edges are lookarounds because `\b` does not see a Thai digit.
  "\\+" + D + "{1,3}[\\s-]?" + D + "{1,4}(?:[\\s-]?" + D + "{2,4}){2,3}" +
  "|(?<![\\p{L}\\p{N}])\\([0๐０]" + D + "{1,2}\\)[\\s-]?" + D + "{3}[\\s-]?" + D + "{3,4}(?![\\w\\p{Nd}])" +
  "|(?<![\\w\\p{Nd}])[0๐０]" + D + "{1,2}[\\s-]?" + D + "{3}[\\s-]?" + D + "{3,4}(?![\\w\\p{Nd}])" +
  "|(?<![\\p{L}\\p{N}])@[\\p{L}\\p{N}._-]{2,}";
/// A long run of digits such as a bank account or PromptPay number. It is tried last at each place, so an amount that
/// starts at the same place (`12345678.90 baht`) is read whole, while the same digits with decimals and no currency
/// (`Account 12345678.90`) are still hidden and not left in the copy.
/// Its edges are lookarounds, not `\b`, because `\b` does not see a Thai digit as a word character.
const DIGITS = "(?<!\\p{Nd})" + D + "(?:-?" + D + "){7,}(?!\\p{Nd})";
/// All of them in one pass over the original words, so each span is found in the text as written: the people first at any
/// one place (an address with an amount-like piece inside it), then an amount, then a bare digit run. An amount that
/// starts earlier (`USD 12345678.90`) is read whole and not cut by a recipient pattern first.
/// `DETAILS_ANY` is the one pattern `hideDetails` used before item maskline, alternative for alternative, which a test holds
/// to `test/details-before-maskline.ts`. `DETAILS` is the same with the two starts named above left out, and every other
/// place reads the same in both; it is the fast pass, and `DETAILS_ANY` is tried only at one place at a time.
const DETAILS = new RegExp(`${ADDRESS}|${OTHER_PEOPLE}|${AMOUNT_BEFORE}|${AMOUNT_AFTER}|${DIGITS}`, "giu");
const DETAILS_ANY = new RegExp(`${ADDRESS_ANY}|${OTHER_PEOPLE}|${AMOUNT_BEFORE}|${AMOUNT_AFTER_ANY}|${DIGITS}`, "iuy");
/// A run of local-part characters, and the place after a number character. These and the patterns below are sticky, so
/// each is tried at the one place `detailSpans` sets and nowhere after (`RUNS` alone walks the words). Every one carries
/// `i`, as `DETAILS` does: under `i` a class such as `[\p{L}\p{N}._%+-]` also takes U+0345 (it case-folds to a letter),
/// so a helper without it split a run there that `DETAILS` read through, and an address after it showed (the second
/// review of #682, 7 Dec 2026).
const RUNS = new RegExp(LOCAL_PART + "+", "giu");
const AFTER_NUMBER = /(?<=\p{N})/iuy;
/// A group a space joins to a digit before it, and the rest of its number, read to find where the number ends.
const JOINED_GROUPS = new RegExp("(?<=\\p{Nd}" + SPACE_GROUP + ")" + D, "giu");
const NUMBER_AT = new RegExp(NUM, "iuy");
const CURRENCY_AT = new RegExp(CURRENCY_AFTER, "iuy");
/// The place right after a local-part character, at a local-part character or an `@`: a detail that ends here ends inside a
/// run an address may take.
const INSIDE_RUN = new RegExp("(?<=" + LOCAL_PART + ")(?=" + LOCAL_PART + "|@)", "iuy");
const RUN_REST = new RegExp(LOCAL_PART + "*", "iuy");
const DOMAIN_AT = new RegExp(DOMAIN, "iuy");
/// What the handle pattern would take from the `@` of a domain on: it runs on through `_`, digits and `-` after the domain.
const HANDLE_TAIL = new RegExp("@[\\p{L}\\p{N}._-]*", "iuy");

/// The places where the pattern before item maskline started a detail that `DETAILS` does not start, in order: an address
/// after a number character inside a run whose end has a domain, and an amount at a space-joined group of a number with a
/// currency after it. Everywhere else the two patterns read alike (and at the other places of those two kinds the extra
/// start finds nothing, since the run has no domain or the number no currency). Each run and each number is read once.
function startsOnlyBefore(text: string): number[] {
  const addressStarts: number[] = [];
  RUNS.lastIndex = 0;
  for (let run = RUNS.exec(text); run !== null; run = RUNS.exec(text)) {
    const runEnd = run.index + run[0].length;
    DOMAIN_AT.lastIndex = runEnd;
    if (!DOMAIN_AT.test(text)) continue;
    for (let at = run.index; at < runEnd; at += (text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1) {
      AFTER_NUMBER.lastIndex = at;
      if (AFTER_NUMBER.test(text)) addressStarts.push(at);
    }
  }
  const amountStarts: number[] = [];
  // The number the last group was in, and whether a currency follows it: every group before its end is in it too.
  let numberEnd = -1;
  let hasCurrency = false;
  JOINED_GROUPS.lastIndex = 0;
  for (let group = JOINED_GROUPS.exec(text); group !== null; group = JOINED_GROUPS.exec(text)) {
    if (group.index >= numberEnd) {
      NUMBER_AT.lastIndex = group.index;
      NUMBER_AT.test(text);
      numberEnd = NUMBER_AT.lastIndex;
      CURRENCY_AT.lastIndex = numberEnd;
      hasCurrency = CURRENCY_AT.test(text);
    }
    if (hasCurrency) amountStarts.push(group.index);
  }
  // Both lists are in order, so one merge puts them in order together.
  const starts: number[] = [];
  let a = 0;
  let b = 0;
  while (a < addressStarts.length || b < amountStarts.length) {
    const address = addressStarts[a] ?? Infinity;
    const amount = amountStarts[b] ?? Infinity;
    if (address < amount) {
      starts.push(address);
      a++;
    } else {
      starts.push(amount);
      b++;
    }
  }
  return starts;
}

/// Where amounts of money and the people things go to are in the words, as `[start, end]` pairs in order, none overlapping.
///
/// First it finds exactly what the one pattern before item maskline found, the same details at the same places, in linear
/// time: the fast pass `DETAILS`, and at each place `startsOnlyBefore` names that comes before the fast pass's next find,
/// `DETAILS_ANY` tried at that place alone. So nothing hidden before is shown now (docs/decisions/maskline-mask-linear.md).
///
/// Then, since an address the pattern found is cut where an earlier detail ends inside its run (`฿500` of `฿500@example.com`
/// left `@example.com` showing), after each detail that ends inside a run the rest of the run is read: when a domain follows
/// it, the rest is hidden as well, as far as the domain or as far as a handle would run from its `@`, whichever is later, and
/// the read repeats while that end is inside a run again and a domain follows (`@me@gmail.com1@corp.com`). A detail inside
/// what was hidden adds nothing, a run with no domain after it is remembered, so it is not read again after the next detail
/// in it (`12345678.12345678.…`), and each read starts past the last, so this stays linear as well.
export function detailSpans(text: string): Array<[number, number]> {
  const starts = startsOnlyBefore(text);
  const spans: Array<[number, number]> = [];
  let next = 0;
  // Everything before this is hidden already.
  let hiddenUntil = 0;
  // The end of the last run whose rest was read and had no domain after it: a detail ending before it needs no second read.
  let noDomainBefore = -1;
  // The fast pass's next find from `from` on. A find stays right while `from` has not passed its start, since a find at a
  // place does not depend on where the search began.
  let fast: RegExpExecArray | null = null;
  let fastDone = false;
  // The shared global pattern is safe to drive by hand: the loop runs to its end with no await, and sets it before each use.
  for (let from = 0; ;) {
    if (!fastDone && (fast === null || fast.index < from)) {
      DETAILS.lastIndex = from;
      fast = DETAILS.exec(text);
      fastDone = fast === null;
    }
    while ((starts[next] ?? Infinity) < from) next++;
    const start = starts[next] ?? Infinity;
    let found: RegExpExecArray | null = fast;
    if (start < Infinity && (fast === null || start <= fast.index)) {
      DETAILS_ANY.lastIndex = start;
      found = DETAILS_ANY.exec(text) ?? fast;
    }
    if (found === null) break;
    const detailEnd = found.index + found[0].length;
    from = detailEnd;
    if (detailEnd <= hiddenUntil) continue;
    spans.push([Math.max(found.index, hiddenUntil), detailEnd]);
    let end = detailEnd;
    while (end >= noDomainBefore) {
      INSIDE_RUN.lastIndex = end;
      if (!INSIDE_RUN.test(text)) break;
      RUN_REST.lastIndex = end;
      RUN_REST.test(text);
      const runEnd = RUN_REST.lastIndex;
      DOMAIN_AT.lastIndex = runEnd;
      if (!DOMAIN_AT.test(text)) {
        noDomainBefore = runEnd + 1;
        break;
      }
      HANDLE_TAIL.lastIndex = runEnd;
      HANDLE_TAIL.test(text);
      end = Math.max(DOMAIN_AT.lastIndex, HANDLE_TAIL.lastIndex);
    }
    if (end > detailEnd) spans.push([detailEnd, end]);
    hiddenUntil = end;
  }
  return spans;
}

/// The words with amounts of money and the people things go to taken out, each replaced by `HIDDEN`: what a copy keeps of a
/// message when "Include details" is not ticked. It reads the words, not a record, so a name with nothing around it to
/// mark it as one (a customer called by name alone) stays; docs/decisions/gap-share-chat.md says so.
export function hideDetails(text: string): string {
  let out = "";
  let from = 0;
  for (const [start, end] of detailSpans(text)) {
    out += text.slice(from, start) + HIDDEN;
    from = end;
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
  // A share ask for the conversation loses its title, the conversation's own words, and keeps its decision and its replay
  // protection, as a removal ask's words go when a fact is forgotten. A yes to it then finds no conversation.
  for (const [key, ask] of [...kv.list<StoredAsk>({ prefix: keys.asks(tenant) })]) {
    const detail = ask.record.request.detail as ShareAskDetail | undefined;
    if (detail?.threadId !== thread || detail.title === "") continue;
    kv.put(key, { ...ask, record: { ...ask.record, request: { ...ask.record.request, detail: { ...detail, title: "" } } } });
  }
}

/// `/chat-links/*` on a TenantObject. `selfId` is the object's own id, which a new link names.
/// - `GET /chat-links?tenant=&by=`: the open links, newest first, only those `by` made when it is given;
/// - `GET /chat-links/export?tenant=`: every record with its copy, never the secret's hash;
/// - `GET /chat-links/open` with `x-chat-link-secret`: the copy, counted as one open; 410 for a link that ended; 404 else;
/// - `POST /chat-links/ask` `{ tenant, thread, includeDetails, owner, ownerSessionHash?, shopName, actor }`: opens the ask;
/// - `POST /chat-links/ask/decision` `{ tenant, approval, seenRevision, approve, owner, ownerSessionHash?, actor }`: settles
///   it once, and on a yes makes the link it names;
/// - `POST /chat-links/stop` `{ tenant, id, by?, actor }` (`by`: only a link that person made).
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
  if (route === "POST /chat-links/ask" || route === "POST /chat-links/ask/decision") {
    if (typeof body.owner !== "string" || body.owner.length === 0 ||
        (body.ownerSessionHash !== undefined && typeof body.ownerSessionHash !== "string")) {
      return json({ error: "invalid_request" }, 400);
    }
    const owner = { id: body.owner, sessionHash: body.ownerSessionHash };
    if (route === "POST /chat-links/ask") {
      if (typeof body.thread !== "string" || !THREAD_ID.test(body.thread) || typeof body.includeDetails !== "boolean" ||
          typeof body.shopName !== "string") return json({ error: "invalid_request" }, 400);
      const { tenant, thread, includeDetails, shopName } = { tenant: body.tenant, thread: body.thread,
        includeDetails: body.includeDetails, shopName: body.shopName };
      const answer = storage.transactionSync(() =>
        asOwner(storage.kv, tenant, owner, (now) => openAsk(storage.kv, tenant, owner.id, thread, includeDetails, shopName, now)));
      return json(answer.body, answer.status);
    }
    if (typeof body.approval !== "string" || !ASK_ID.test(body.approval) || typeof body.approve !== "boolean" ||
        !Number.isSafeInteger(body.seenRevision) || (body.seenRevision as number) < 1) return json({ error: "invalid_request" }, 400);
    return decideAsk(storage, body.tenant, owner, body.approval, body.seenRevision as number, body.approve, actor, selfId);
  }
  if (route === "POST /chat-links/stop") {
    if (typeof body.id !== "string" || !CHAT_LINK_ID.test(body.id)) return json({ error: "invalid_request" }, 400);
    const { tenant, id, by } = { tenant: body.tenant, id: body.id, by: body.by };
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

type Answer = { status: number; body: unknown };
const refused = (status: number, error: string, more: Record<string, unknown> = {}): Answer =>
  ({ status, body: { error, ...more } });
/// An ask's id, as `openAsk` mints it (a UUID); the Worker checks the same shape.
const ASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/// The title a link of `title` shows: masked, and with details hidden unless they are included. The ask names the same
/// words, so the owner agrees to exactly what the page will show.
const shownTitle = (title: string, details: boolean) => details ? maskSecrets(title) : hideTitle(maskSecrets(title));

/// A step of the ask for the owner the Worker named: the shop's own owner session, or a linked owner whose session still
/// works, checked inside the same transaction as the step, so a sign-out, an unlink or a transfer between the Worker's read
/// and this write cannot carry an old owner's yes (as chat-store.ts checks its removal steps).
function asOwner(kv: SyncKvStorage, tenant: string, owner: { id: string; sessionHash: string | undefined },
  step: (now: number) => Answer): Answer {
  const now = Date.now();
  if (owner.id !== OWNER_SESSION && (owner.sessionHash === undefined || !shopSessionWorks(kv, tenant, owner.sessionHash, now))) {
    return refused(403, "approval_owner_mismatch");
  }
  return step(now);
}

/// An ask the owner can still answer: undecided and not expired.
const isWaiting = (ask: StoredAsk, now: number) => ask.record.status === "pending" && (ask.record.request.expiresAt ?? 0) > now;

/// The shop's kept asks, after those past SHARE_ASK_KEPT_MS beyond their expiry went: how many are waiting, and the
/// settled or expired ones, soonest to expire first, which `makeRoomForAsk` may drop.
function sweepAsks(kv: SyncKvStorage, tenant: string, now: number): { waiting: number; done: [string, StoredAsk][] } {
  let waiting = 0;
  const done: [string, StoredAsk][] = [];
  for (const [key, ask] of [...kv.list<StoredAsk>({ prefix: keys.asks(tenant) })]) {
    if ((ask.record.request.expiresAt ?? 0) + SHARE_ASK_KEPT_MS <= now) kv.delete(key);
    else if (isWaiting(ask, now)) waiting += 1;
    else done.push([key, ask]);
  }
  done.sort(([, a], [, b]) => (a.record.request.expiresAt ?? 0) - (b.record.request.expiresAt ?? 0));
  return { waiting, done };
}

/// Drops the settled or expired asks that would expire first until one more fits under MAX_KEPT_SHARE_ASKS. Called only
/// once the new ask will be written, so a refused ask drops nothing.
function makeRoomForAsk(kv: SyncKvStorage, swept: { waiting: number; done: [string, StoredAsk][] }): void {
  const over = swept.waiting + swept.done.length + 1 - MAX_KEPT_SHARE_ASKS;
  for (const [key] of swept.done.slice(0, Math.max(0, over))) kv.delete(key);
}

/// Opens the ask to share `thread`, naming exactly what a yes makes. Refused 404 `thread_not_found` for a conversation the
/// shop does not have, 409 `too_many` while the shop already has MAX_LIVE_CHAT_LINKS open (a yes could make nothing), and
/// 409 `too_many_asks` while MAX_SHARE_ASKS are waiting. Answers approval-core's request, which the device shows as it is.
function openAsk(kv: SyncKvStorage, tenant: string, owner: string, thread: string, details: boolean, shopName: string,
  now: number): Answer {
  const links = sweep(kv, tenant, now);
  if (links.filter((link) => isLive(link, now)).length >= MAX_LIVE_CHAT_LINKS) {
    return refused(409, "too_many", { max: MAX_LIVE_CHAT_LINKS });
  }
  const swept = sweepAsks(kv, tenant, now);
  if (swept.waiting >= MAX_SHARE_ASKS) return refused(409, "too_many_asks", { max: MAX_SHARE_ASKS });
  const snapshot = threadSnapshot(kv, tenant, thread, 1);
  if (!snapshot) return refused(404, "thread_not_found");
  const id = crypto.randomUUID();
  const detail: ShareAskDetail = { action: "chat.link.create", tenant, shopName, threadId: thread,
    title: shownTitle(snapshot.title, details), messages: snapshot.count, includeDetails: details,
    access: "anyone_with_link", readOnly: true, linkLastsMs: CHAT_LINK_MS, copiesNewest: SNAPSHOT_MESSAGES };
  const { result, next } = openTransition(kv.get<StoredAsk>(keys.ask(tenant, id))?.record, {
    id, kind: "public_post", detail, expiresAt: now + SHARE_ASK_MS,
    options: [{ id: SHARE_YES, label: "Share link", effect: "approve" }, { id: SHARE_NO, label: "Cancel", effect: "decline" }],
  }, now);
  if (!result.ok || !next) return refused(500, "chat_links_unavailable");
  makeRoomForAsk(kv, swept);
  kv.put(keys.ask(tenant, id), { owner, record: next } satisfies StoredAsk);
  return { status: 200, body: { request: result.request } };
}

/// Settles ask `approval` with the owner's press, once, by approval-core's rules. A no is written, audited and answered. A yes makes
/// the link the ask names in the same transaction that writes the decision, so a yes is never written without its link
/// and a link is never made without its yes. When the link cannot be made (the conversation is gone, or its title or its
/// number of messages changed, the shop has MAX_LIVE_CHAT_LINKS open) nothing is written and the ask is left waiting, so the owner can try again once
/// a link is stopped. A second decision is refused 409 `already_decided`, with the id of the link the first one made, so
/// a device whose answer was lost learns that a link exists (its secret is not kept anywhere, so it cannot be shown again)
/// and can stop it.
async function decideAsk(storage: DurableObjectStorage, tenant: string, owner: { id: string; sessionHash: string | undefined },
  approval: string, seenRevision: number, approve: boolean, actor: AuditActor | undefined, selfId: string): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(selfId)) return json({ error: "chat_links_unavailable" }, 500);
  const secret = base64url(crypto.getRandomValues(new Uint8Array(24)));
  // Hashed before the transaction, which cannot wait for anything. A no or a refusal leaves it unused.
  const linkHash = await sha256Hex(secret);
  const answer = storage.transactionSync(() => asOwner(storage.kv, tenant, owner, (now) => {
    const kv = storage.kv;
    const stored = kv.get<StoredAsk>(keys.ask(tenant, approval));
    if (!stored) return refused(404, "approval_not_found");
    if (stored.owner !== owner.id) return refused(403, "approval_owner_mismatch");
    const detail = stored.record.request.detail as ShareAskDetail | undefined;
    if (stored.record.request.kind !== "public_post" || detail?.action !== "chat.link.create" || detail.tenant !== tenant) {
      return refused(409, "approval_mismatch");
    }
    const { result, next } = decideTransition(stored.record, { requestId: approval, optionId: approve ? SHARE_YES : SHARE_NO,
      seenRevision, decidedBy: owner.id, role: "owner" }, { running: {}, now });
    if (!result.ok) {
      if (result.refused === "already_decided") {
        return refused(409, "already_decided", stored.linkId ? { linkId: stored.linkId } : {});
      }
      return result.refused === "expired" ? refused(410, "approval_expired") : refused(409, result.refused);
    }
    if (!next) return refused(500, "chat_links_unavailable");
    if (!approve) {
      kv.put(keys.ask(tenant, approval), { ...stored, record: next } satisfies StoredAsk);
      // A no is audited as a yes is (item 331g), in the same transaction as the decision, naming the ask and its
      // conversation by their ids only. A yes is the link it made, `chat.link_created`.
      auditPutSync(kv, tenant, actor ? { actor, action: "approval.decided",
        subject: { requestId: approval, threadId: detail.threadId }, outcome: "declined" } : null, "approval.decided");
      return { status: 200, body: { decision: result.decision } };
    }
    const made = makeLink(kv, tenant, detail, owner.id, actor, linkHash, now);
    if (!made.ok) return made.answer;
    kv.put(keys.ask(tenant, approval), { ...stored, record: next, linkId: made.link.id } satisfies StoredAsk);
    return { status: 200, body: { decision: result.decision, link: view(made.link), key: `${shopPart(selfId)}.${secret}` } };
  }));
  return json(answer.body, answer.status);
}

/// A new link to a copy of the asked conversation as it is now, inside the decision's transaction, and only from there.
/// Refused 404 `thread_not_found` for a conversation the shop no longer has, 409 `thread_changed` when the title the ask
/// named is no longer the one the link would show or the conversation no longer holds the number of messages it named, and 409 `too_many` once the shop has MAX_LIVE_CHAT_LINKS open. Nothing
/// is written by a refusal: `sweep` runs only once the yes is certain to make the link.
function makeLink(kv: SyncKvStorage, tenant: string, asked: ShareAskDetail, by: string, actor: AuditActor | undefined,
  linkHash: string, nowMs: number): { ok: true; link: StoredChatLink } | { ok: false; answer: Answer } {
  const { threadId: thread, includeDetails: details } = asked;
  // Every refusal is decided from reads alone, before `sweep` writes anything: the transaction commits when this returns
  // normally, so a sweep ahead of a refusal would delete an expired link's copy on a yes that made no link. Sweep only
  // removes links that are not live, so the live count is the same before and after it.
  if (stored(kv, tenant).filter((link) => isLive(link, nowMs)).length >= MAX_LIVE_CHAT_LINKS) {
    return { ok: false, answer: refused(409, "too_many", { max: MAX_LIVE_CHAT_LINKS }) };
  }
  const snapshot = threadSnapshot(kv, tenant, thread, SNAPSHOT_MESSAGES);
  if (!snapshot) return { ok: false, answer: refused(404, "thread_not_found") };
  const title = shownTitle(snapshot.title, details);
  // The yes covers the conversation as the ask named it: its title and its size. A message added or taken away since
  // would be shared without the owner having seen it named, so the yes is refused and the ask stays waiting.
  if (title !== asked.title || snapshot.count !== asked.messages) {
    return { ok: false, answer: refused(409, "thread_changed") };
  }
  let links = sweep(kv, tenant, nowMs);
  // Room for one more record: the oldest ended ones go first. They are tombstones only, so nothing that opens is lost.
  for (const old of links.filter((link) => !isLive(link, nowMs))) {
    if (links.length < MAX_KEPT) break;
    kv.delete(keys.record(tenant, old.id));
    kv.delete(keys.link(old.linkHash));
    links = links.filter((link) => link.id !== old.id);
  }
  const id = sortableId("chl", nowMs, 0);
  snapshot.messages.forEach((message, i) => {
    const text = maskSecrets(message.text);
    const kept: SnapshotMessage = { from: message.from, text: details ? text : hideDetails(text), at: message.at,
      ...(details && message.file ? { file: maskSecrets(message.file) } : {}), ...(message.job ? { job: message.job } : {}) };
    kv.put(keys.message(tenant, id, i + 1), kept);
  });
  const record: StoredChatLink = { id, thread, title, details, by, createdAt: nowMs, expiresAt: nowMs + CHAT_LINK_MS, opens: 0,
    messages: snapshot.messages.length, cut: snapshot.count > snapshot.messages.length, linkHash };
  kv.put(keys.record(tenant, id), record);
  kv.put(keys.link(linkHash), { tenant, id });
  auditPutSync(kv, tenant, actor ? { actor, action: "chat.link_created", subject: { chatLinkId: id, threadId: thread },
    outcome: "ok" } : null, "chat.link_created");
  return { ok: true, link: record };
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
    if (!way || !link) return { status: 404, body: { error: "not_found" } };
    // Retention holds on this read too, not only on the owner's next list: past it the record and its way in go, and the
    // link is one that never was.
    if (!isLive(link, nowMs) && endOf(link) + TOMBSTONE_MS <= nowMs) {
      clearMessages(kv, way.tenant, link.id);
      kv.delete(keys.record(way.tenant, link.id));
      kv.delete(keys.link(hash));
      return { status: 404, body: { error: "not_found" } };
    }
    if (link.ended !== undefined) return { status: 410, body: { error: "switched_off" } };
    if (link.expiresAt <= nowMs) {
      if (!link.cleared) endLink(kv, way.tenant, link, null, nowMs);
      return { status: 410, body: { error: "expired" } };
    }
    const messages = [...kv.list<SnapshotMessage>({ prefix: keys.messages(way.tenant, link.id) })].map(([, message]) => message);
    kv.put(keys.record(way.tenant, link.id), { ...link, opens: link.opens + 1 });
    return { status: 200, body: { title: link.title, createdAt: link.createdAt, expiresAt: link.expiresAt, cut: link.cut,
      messages } };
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

/// Part of the TenantObject's tenant wipe: every record, every copy's messages, every link's way in and every share ask, so no chat link of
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
      // The share asks go too: they name conversations, and at most MAX_KEPT_SHARE_ASKS are kept, so one pass takes them all.
      const asks = [...kv.list({ prefix: keys.asks(tenant) })];
      for (const [key] of asks) kv.delete(key);
      return records.length + asks.length;
    });
    const doomed: string[] = [];
    for await (const page of keyPages(storage, keys.allMessages(tenant))) doomed.push(...page);
    // Durable Object storage takes at most 128 keys per delete call.
    for (let i = 0; i < doomed.length; i += 128) await storage.delete(doomed.slice(i, i + 128));
    if (found === 0 && doomed.length === 0) return;
  }
}

/// Every shop's asks in this object share this prefix, so the alarm can sweep them without knowing a tenant.
const ALL_ASKS_PREFIX = "chat-link-ask:";

/// When the soonest ask will be past its kept time (expiry plus SHARE_ASK_KEPT_MS), or null with none stored. The tenant
/// alarm sets itself for this, so an ask with its chat title does not outlast the one day the decision says, even when the
/// owner opens no new ask (the only other place `sweepAsks` runs).
export function nextAskSweepAt(kv: SyncKvStorage): number | null {
  let soonest: number | null = null;
  for (const [, ask] of kv.list<StoredAsk>({ prefix: ALL_ASKS_PREFIX })) {
    const at = (ask.record.request.expiresAt ?? 0) + SHARE_ASK_KEPT_MS;
    if (soonest === null || at < soonest) soonest = at;
  }
  return soonest;
}

/// Whether any ask is already past its kept time.
export function asksExpired(kv: SyncKvStorage, nowMs: number): boolean {
  const next = nextAskSweepAt(kv);
  return next !== null && next <= nowMs;
}

/// Deletes each ask past its kept time. An ask still inside it stays, so a replayed decision still finds its record.
export function sweepExpiredAsks(kv: SyncKvStorage, nowMs: number): void {
  for (const [key, ask] of [...kv.list<StoredAsk>({ prefix: ALL_ASKS_PREFIX })]) {
    if ((ask.record.request.expiresAt ?? 0) + SHARE_ASK_KEPT_MS <= nowMs) kv.delete(key);
  }
}
