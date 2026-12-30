/// The shop's audit log (docs/pilot-api.md, "Audit log"): one append-only list per tenant, kept in that tenant's
/// TenantObject (`t:${tenant}`) beside its other records, of who did what and when. Operators read it a page at a
/// time through `GET /v1/admin/audit`; the tenant export carries all of it, and the tenant deletion wipes it. The
/// deletion's own record is not here: it outlives the shop in AuthObject (pilot-store.ts).
///
/// Metadata only. An entry names its actor, a fixed action, the ids it is about, a fixed outcome, and at most a short
/// reason code, an amount in satang and a few fixed counts. The shape is checked on every write rather than trusted: ids and codes are
/// refused when they hold a space or any character outside a narrow set, so a customer's words, a draft's text or a
/// secret cannot be written into the log even by mistake.
///
/// How an entry is written depends on where the record it describes lives, so that writing it never blocks or fails
/// the action it records:
///
/// - When that record lives in the same TenantObject (the shop, its LINE pointer, a reply's record and decision time,
///   payments, consent, the model cap and a month's crossings of it, what the team knows), the entry goes into the same
///   storage write (`auditPut`, `auditPutSync`), so
///   the entry exists exactly when the record does. An entry that cannot be made as given (a malformed actor from a
///   caller) is not written; the shop's miss count goes up in that same write instead, and the action goes ahead.
/// - When the record lives in another object (task objects, AuthObject), the entry is appended after the action
///   succeeded, best effort (`appendAudit`). An append that fails, or that the log refuses as malformed, is counted
///   in the shop's miss count by a second, smaller write; if even that fails, the Worker logs the action and the
///   tenant (never anything else). The action has already happened and its own record says so; the miss count tells
///   anyone reading the log that it is not complete, rather than letting a gap pass for a full history.

import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { sortableId } from "./storage-ids";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

/// What happened. Fixed, so the log can be read without parsing sentences, and so the console has words for each.
// @public The web audit coverage tests read this declaration by name from the raw source.
export const AUDIT_ACTIONS = [
  // Operators, through the console
  "shop.created",
  "line.connected",
  "reply.proposed",
  "payment.recorded",
  "subscription_payment.recorded",
  "model.cap_set",
  "model.cap_cleared",
  "deletion.requested",
  // The owner, through a signed link or a session
  "reply.decided",
  "deletion.decided",
  "consent.given",
  "consent.withdrawn",
  // The broker
  "dispatch.started",
  "dispatch.settled",
  // The job flow (job-flow.ts)
  "attempt.started",
  "attempt.ended",
  "approval.requested",
  "approval.decided",
  "approval.superseded",
  // What the team knows about the shop (memory-store.ts): the owner's changes from their own session or relayed by an
  // operator through the console, and what a worker learned. Each names the fact by its id and never by its words.
  "memory.remembered",
  "memory.proposed",
  "memory.confirmed",
  "memory.corrected",
  "memory.forgotten",
  // Memory's doubts (item 237w): the owner picked one side of a disagreement, and a worker saw a fact's source change.
  "memory.picked",
  "memory.doubted",
  // The team's routines and setup (routine-store.ts): changes by an operator or the shop's own session, each run of a
  // routine by the system, a shop template applied, and a first-week question answered. Each names a routine, a
  // template, a question or a fact by its id, never a routine's name, a question or an answer.
  "routine.created",
  "routine.paused",
  "routine.resumed",
  "routine.removed",
  "routine.ran",
  "team.paused",
  "team.resumed",
  // A member's display name or face changed (item 238h): the member by its id, never the name or the picture.
  "team.renamed",
  "team.face_changed",
  // The owner adding a member to the team from its template, or removing one through the shared removal approval (item
  // 237e). Each names the member by its roster id (`nam`, `pim`, `ton`), which no person wrote.
  "team.member_added",
  "team.member_removed",
  // The owner pausing one member, or resuming it (the redesign's "Pause or remove one member"), by the member's roster id.
  "team.member_paused",
  "team.member_resumed",
  // The owner saving or removing a custom AI character (routine-store.ts): names the character by its id only.
  "team.character_saved",
  "team.character_removed",
  // The owner changing a write power for a built-in or custom team member (`ask` or `never`, never `allowed`): member id only.
  "team.power_changed",
  "template.applied",
  "question.answered",
  // The people around the shop (people-store.ts): the owner's changes from their own session or through the console, and
  // what a helper did. Each names an invite, a helper or a request by its id, never a name, a note or an identity's value.
  "invite.created",
  "invite.revoked",
  "helper.joined",
  "helper.session_opened",
  "helper.removed",
  // A helper deleted their own account from the app (account-deletion.ts): they leave the shop as a removal would, and the
  // log says it was their doing. Names the helper by their id.
  "helper.left",
  "away.set",
  "away.cleared",
  "request.passed_on",
  // The owner letting one helper see more than the requests that wait, or taking it back (item 237i, people-store.ts):
  // one entry for each switch that changed, naming the helper by their id and the switch (`access`: `sales` or `chats`).
  "helper.access_granted",
  "helper.access_revoked",
  // Several shops (shops.ts, people-store.ts): the operator links or unlinks the account the shop's owner signs in with,
  // and that account opens the shop. Each names the link by its id, never the account itself or the code. A device's
  // sign-out ends its own shop session, an owner's or a helper's, and names the account or the helper by its id too.
  "owner.linked",
  "owner.unlinked",
  "owner.session_opened",
  "owner.session_ended",
  "helper.session_ended",
  // What the owner lets one helper do (item 237k, people-store.ts): the `hours` grant turned on or off for them, the usual
  // hours a helper with it writes or clears for themselves, and the owner signing one of a helper's devices out from the
  // Security page. Each names the helper by their id, never the hours, a device or a name.
  "helper.hours_allowed",
  "helper.hours_disallowed",
  "helper.hours_set",
  "helper.hours_cleared",
  "helper.device_signed_out",
  // The owner's own devices on the Security page (item 237u, people-store.ts): one of their other devices signed out, or
  // every other one at once. Each names the account by its link id, never a device or a name.
  "owner.device_signed_out",
  "owner.devices_signed_out",
  // The owner renamed the workspace from Settings (item 237u, pilot-store.ts). Names nothing: never the old or the new name.
  "shop.renamed",
  // Owner messages on LINE (owner-line.ts, owner-line-store.ts): an operator gets a link code for the shop's owner, the owner
  // sends it to Manut AI's LINE account and is linked, and an operator unlinks them. Whoever is linked receives the shop's
  // approval cards, with its customers' words, so each change is logged; none names the code, the LINE account or its user
  // id. The cards and briefs themselves are kept on their own records, not here.
  "owner_line.code_issued",
  "owner_line.linked",
  "owner_line.unlinked",
  // A shop its owner made, signed in, with no operator (self-serve.ts): written with `shop.created`, `owner.linked` and
  // `owner.session_opened` in the one write that makes the shop, by the owner's linked account, named by its id.
  "shop.made_by_owner",
  // An operator adds a shop its owner made to the pilot gate's cohort, or leaves it out again (pilot.ts). No id: the shop.
  "cohort.added",
  "cohort.removed",
  // Browser control (browser-control.ts): the vault's site sign-ins and the outposts that type them. Each names the
  // sign-in or the outpost by its id, never an account, a password or a credential.
  "signin.created",
  "signin.password_replaced",
  "signin.removed",
  "signin.broken",
  "signin.requested",
  "signin.redeemed",
  // The owner choosing who may use a sign-in, from Customize › Connections, or an operator on the owner's word. Its subject
  // is the sign-in's id only: who may use it is on the sign-in's own record.
  "signin.members_changed",
  // The owner changing a sign-in's account or its addresses, from Customize › Connections: `changed` with its password typed
  // again in the same change, as anything that could send the password somewhere new must be; `narrowed` with addresses
  // only taken away and the password kept. The subject is the sign-in's id only: never the account or an address.
  // The owner renaming a sign-in's site, from Customize › Connections. Its subject is the sign-in's id only: never the name.
  "signin.renamed",
  "signin.changed",
  "signin.narrowed",
  // The shop's vault sealed again under the current key after a rotation (vault-reseal.ts). It names no id: it is the
  // shop's whole vault, and the counts are in the operator's answer.
  "vault.resealed",
  // One page of the operator's walk over every webhook address after a rotation (hooks-reseal.ts, item 109b), in the
  // platform's own log (`platform:hooks`), never a shop's. It names no id, no Mac and no secret: only the page's counts.
  "hooks.resealed",
  "outpost.registered",
  "outpost.removed",
  "outpost.credential_rotated",
  // The owner renaming an outpost from Customize › Connections. Its subject is the outpost's id: never the name typed.
  "outpost.renamed",
  // The step channel: a worker's browser step queued for an outpost, handed out to it, and how it went. Each names the
  // step and what it is bound to by id, never its page, what it read, or anything typed.
  "browser_step.queued",
  "browser_step.fetched",
  "browser_step.reported",
  // Google Sheets for Ton's books (google-connect.ts, books-sheet.ts): the owner connecting their Google account (or
  // saying no on Google's page) and disconnecting it, Google refusing the grant so the connection broke, the sheet made
  // in the owner's Drive, and each approved month appended, with how it settled. Each names the connection, the task or
  // the action by its id, never a token, a sheet's title, or a row.
  "google.connected",
  "google.disconnected",
  "google.broken",
  "google.sheet_created",
  "google.appended",
  // The model gateway (model-meter.ts): the system noting that the shop's charged model spend in a Bangkok month reached
  // 80% of its cap, and then 100%, in the transaction of the charge or cap change that got it there. Each names the month
  // (`month`) and carries the cap it was measured against (`amountSatang`), never what any call said.
  "model.cap_near",
  "model.cap_reached",
  // Artifact links (artifact-store.ts): the owner publishing a page as a link anyone with it can open, after the desktop's
  // ask, and removing one. Each names the link by its id, never its title, its text or the link itself.
  "artifact.published",
  "artifact.removed",
  // What a member made and the app keeps (item 237q2, made-store.ts): a page or a sheet kept for the workspace, renamed by the
  // owner, and deleted after the owner's removal ask. Each names the item by its id alone, never its name or a word of it.
  "made.kept",
  "made.renamed",
  "made.removed",
  // Buddy's chat with the owner (chat-store.ts, docs/connected-chat.md): an exchange kept, the owner's message and Buddy's
  // answer, and a thread the owner deleted. Each names the thread and the owner's message by their ids, never a word of
  // either, a thread's title or what the model was sent. A pin the owner set or cleared on a thread (item 343) names the
  // thread by its id alone.
  "chat.message_sent",
  "chat.thread_deleted",
  // Chat links (chat-link-store.ts): a read-only copy of a conversation made as a link anyone with it can read for seven days,
  // after the desktop's ask, and one stopped. Each names the link and its conversation by their ids, never a title, a word
  // of the copy or the link itself.
  "chat.link_created",
  "chat.link_stopped",
  "chat.thread_pinned",
  "chat.thread_unpinned",
  // The owner renaming a chat thread (item 366, chat-store.ts): names the thread by its id alone, never the old or new title.
  "chat.thread_renamed",
  // The owner choosing the model Buddy answers with (item 238i); its subject names the model, a key of the gateway's price table.
  "chat.model_changed",
  // The owner turning Manut's daily summary on or off (item 333c, summary-store.ts): the summary spends the shop's model budget
  // every day it is on, so the switch is logged. Neither names a word, an hour or a language: the switch's own record holds those.
  "summary.turned_on",
  "summary.turned_off",
  // Stripe payment links for the shop's subscription (stripe-payments.ts): an operator makes a link, which sends nothing;
  // a payment Stripe reports is written as `subscription_payment.recorded` by the system, and a signed report that cannot
  // count (a checkout the shop never made, another currency or amount) as refused, with why. Each names the checkout by
  // Stripe's id, never the link or anything about who paid.
  "subscription_checkout.created",
  "subscription_payment.refused",
  // The owner's standing allowance for night order-status replies (item 237j, routine-store.ts, approval-core's
  // allowance.ts): turned on and off from the owner's own session, and each reply it settled and sent, by the system. Each
  // names the routine and the allowance by their ids, and a sent reply its task, action and message: the reply's exact
  // text is on the action and its approval record, which these ids name, never in the log.
  "allowance.granted",
  "allowance.revoked",
  "reply.allowed",
  // The owner's Not now on the allowance offered for a routine (item 237p): it grants and revokes nothing, and names only
  // the routine.
  "allowance.declined",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/// How it ended. `ok` is an action done as asked; the rest name the result an action of that kind can have.
// @public The web audit coverage tests read this declaration by name from the raw source.
export const AUDIT_OUTCOMES = [
  "ok",
  "approved",
  "declined",
  "refused",
  "awaiting_owner",
  "confirmed",
  "failed",
  "unknown",
  "done",
  "cancelled",
  "superseded",
  // A routine's run that did not start: paused, refused by a switch or consent, or too late to run (routine-store.ts).
  "skipped",
  "missed",
] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/// The ids an entry may name. Only ids: what they point at is read from its own record.
// @public The web audit coverage tests read this declaration by name from the raw source.
export const AUDIT_SUBJECT_KEYS = [
  "taskId",
  "actionId",
  "messageId",
  "attemptId",
  "requestId",
  "paymentId",
  "connectionId",
  "previousConnectionId",
  "confirmationId",
  "factId",
  "routineId",
  "templateId",
  "questionId",
  "inviteId",
  "helperId",
  "signInId",
  "outpostId",
  "stepId",
  "grantId",
  "ownerAccountId",
  // A Bangkok month (`YYYY-MM`), which names that month's total in the model meter (model-meter.ts).
  "month",
  // An artifact link's id (`art-…`, artifact-store.ts), which is not the link's secret.
  "artifactId",
  // An item a member made and the app keeps (`made-…`, made-store.ts).
  "madeId",
  // A chat thread's id (`cht-…`, chat-store.ts). Its message ids (`m1`, `m2`, …) go in `messageId`.
  "threadId",
  // A chat link's id (`chl-…`, chat-link-store.ts), which is not the link's secret.
  "chatLinkId",
  // A Stripe Checkout Session's id (`cs_…`, stripe-payments.ts): the payment link it stands for is never kept.
  "checkoutId",
  // A member of the AI team, by its roster id (`nam`, `pim`, `ton`, routine-store.ts): added, removed, renamed or given a face (item 238h).
  "memberId",
  // Which of a helper's two switches the owner turned on or off (`sales`, `chats`; `HELPER_ACCESS` in @manut/people-rules).
  "access",
  // A standing allowance's id (`alw-…`, routine-store.ts), which a decision it settled names as `allowance:<id>`.
  "allowanceId",
  // A model of the gateway's price table (`claude-haiku-5-5`), which the owner chose for Buddy (item 238i).
  "model",
] as const;
export type AuditSubject = Partial<Record<(typeof AUDIT_SUBJECT_KEYS)[number], string>>;

/// What an action counted, for the ones that report counts (the webhook walk's page, item 109b): fixed names, each a whole
/// number, so nothing but a count can be written there.
const AUDIT_COUNT_KEYS = ["addresses", "resealed", "current", "unreadable", "remaining"] as const;
type AuditCounts = Partial<Record<(typeof AUDIT_COUNT_KEYS)[number], number>>;

/// Who did it:
/// - an operator, known only by the Cloudflare Access identity of the request (operators share one bearer key), or
///   `null` for a service token;
/// - the shop's owner, through a signed link (no id) or a signed-in surface (its account or device id);
/// - a helper the owner trusts with conversations, by account or device id;
/// - a worker, by the attempt it was given;
/// - an outpost, by its id, for what it did with its own credential (browser-control.ts);
/// - the system: the control plane or the broker acting on its own.
export type AuditActor =
  | { kind: "operator"; email: string | null }
  | { kind: "owner"; id?: string }
  | { kind: "helper"; id: string }
  | { kind: "worker"; attemptId: string }
  | { kind: "outpost"; id: string }
  | { kind: "system" };

export type AuditEntry = {
  /// Sorts by the time the log stored it, so pages read newest first by key order. A page's cursor.
  id: string;
  /// When the log stored it.
  at: string;
  actor: AuditActor;
  action: AuditAction;
  subject: AuditSubject;
  outcome: AuditOutcome;
  /// Why, as a code, for outcomes that need one: an attempt's `budget`, a refusal's `already_decided`.
  reason?: string;
  /// Money the action was about, in satang: a payment recorded, a cap set.
  amountSatang?: number;
  /// What the action counted: the webhook walk's page (item 109b).
  counts?: AuditCounts;
};

/// What a writer supplies. The log adds the id and the time.
export type AuditRecord = Omit<AuditEntry, "id" | "at">;

/// What the log could not write for the shop: how many entries, and the last one's action and time.
export type AuditMissed = { count: number; lastAt: string; lastAction: string };

type AuditPage = { entries: AuditEntry[]; next: string | null; missed: AuditMissed | null };

const MAX_BODY_BYTES = 16 * 1024;
/// Entries one page reads when the caller does not say, and the most it may ask for.
const DEFAULT_PAGE = 50;
const MAX_PAGE = 200;
/// Durable Object storage takes at most 128 keys per delete call.
const STORAGE_BATCH = 128;
/// Ids every object here mints (UUIDs, sortable ids, `pilot-task-…`) and nothing a person writes: no spaces, no
/// letters outside ASCII.
const ID = /^[A-Za-z0-9._:-]{1,256}$/;
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const ENTRY_ID = /^aud-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;
const EMAIL_MAX = 254;
/// The most satang an entry can name: far above any real payment or cap, and a safe integer.
const MAX_AMOUNT = 1_000_000_000_000;
/// The most one count may be: far above a page of the walk (forty addresses).
const MAX_COUNT = 1_000_000;

const ACTIONS: ReadonlySet<string> = new Set(AUDIT_ACTIONS);
const OUTCOMES: ReadonlySet<string> = new Set(AUDIT_OUTCOMES);
const SUBJECT_KEYS: ReadonlySet<string> = new Set(AUDIT_SUBJECT_KEYS);
const COUNT_KEYS: ReadonlySet<string> = new Set(AUDIT_COUNT_KEYS);
const RECORD_KEYS: ReadonlySet<string> = new Set(["actor", "action", "subject", "outcome", "reason", "amountSatang", "counts"]);

/// The audit log's own list of actor kinds, held to `AuditActor["kind"]` at compile time so callers such as `JobSheetV1`
/// validate against the one list rather than keeping a second copy.
const ACTOR_KIND_MAP: Readonly<Record<AuditActor["kind"], true>> = {
  operator: true,
  owner: true,
  helper: true,
  worker: true,
  outpost: true,
  system: true,
};
export const AUDIT_ACTOR_KINDS = Object.keys(ACTOR_KIND_MAP) as readonly AuditActor["kind"][];

/// Whether `value` is one of the audit log's own actor kinds.
export function isAuditActorKind(value: unknown): value is AuditActor["kind"] {
  return typeof value === "string" && Object.hasOwn(ACTOR_KIND_MAP, value);
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOnly(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isAuditActor(value: unknown): value is AuditActor {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "operator":
      return hasOnly(value, ["kind", "email"]) && (value.email === null ||
        (typeof value.email === "string" && value.email.length > 0 && value.email.length <= EMAIL_MAX &&
          !/\s/.test(value.email)));
    case "owner":
      return hasOnly(value, ["kind", "id"]) && (value.id === undefined || (typeof value.id === "string" && ID.test(value.id)));
    case "helper":
      return hasOnly(value, ["kind", "id"]) && typeof value.id === "string" && ID.test(value.id);
    case "worker":
      return hasOnly(value, ["kind", "attemptId"]) && typeof value.attemptId === "string" && ID.test(value.attemptId);
    case "outpost":
      return hasOnly(value, ["kind", "id"]) && typeof value.id === "string" && ID.test(value.id);
    case "system":
      return hasOnly(value, ["kind"]);
    default:
      return false;
  }
}

/// Whether `value` is a record the log can keep as it is: every field known, every id and code free of anything a
/// person could have written. A field the log does not know is refused, not dropped, so a caller's mistake shows.
function isAuditRecord(value: unknown): value is AuditRecord {
  if (!isRecord(value) || !Object.keys(value).every((key) => RECORD_KEYS.has(key))) return false;
  const { actor, action, subject, outcome, reason, amountSatang, counts } = value;
  if (!isAuditActor(actor) || typeof action !== "string" || !ACTIONS.has(action)) return false;
  if (typeof outcome !== "string" || !OUTCOMES.has(outcome)) return false;
  if (!isRecord(subject) || !Object.entries(subject).every(([key, id]) =>
    SUBJECT_KEYS.has(key) && typeof id === "string" && ID.test(id))) {
    return false;
  }
  if (reason !== undefined && (typeof reason !== "string" || !CODE.test(reason))) return false;
  if (amountSatang !== undefined && (typeof amountSatang !== "number" || !Number.isSafeInteger(amountSatang) ||
    amountSatang < 0 || amountSatang > MAX_AMOUNT)) {
    return false;
  }
  if (counts !== undefined && (!isRecord(counts) || !Object.entries(counts).every(([key, n]) =>
    COUNT_KEYS.has(key) && typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= MAX_COUNT))) {
    return false;
  }
  return true;
}

/// The actor a caller named, or `fallback` when it named none. Undefined when it named one the log cannot keep.
export function actorOr(value: unknown, fallback: AuditActor): AuditActor | undefined {
  if (value === undefined) return fallback;
  return isAuditActor(value) ? value : undefined;
}

const enc = encodeURIComponent;
const keys = {
  entries: (tenant: string) => `audit:${enc(tenant)}:`,
  entry: (tenant: string, id: string) => `audit:${enc(tenant)}:${id}`,
  missed: (tenant: string) => `audit-missed:${enc(tenant)}`,
};

/// The entry a record becomes when stored at `nowMs`. The id is minted inside the shop's own object, which handles
/// one request at a time, so ids sort in the order entries were stored.
function entryOf(record: AuditRecord, nowMs: number): AuditEntry {
  return {
    id: sortableId("aud", nowMs, 0),
    at: new Date(nowMs).toISOString(),
    actor: record.actor,
    action: record.action,
    subject: record.subject,
    outcome: record.outcome,
    ...(record.reason !== undefined ? { reason: record.reason } : {}),
    ...(record.amountSatang !== undefined ? { amountSatang: record.amountSatang } : {}),
    ...(record.counts !== undefined ? { counts: record.counts } : {}),
  };
}

function missedAfter(prior: AuditMissed | undefined, action: string, nowMs: number): AuditMissed {
  return { count: (prior?.count ?? 0) + 1, lastAt: new Date(nowMs).toISOString(), lastAction: action };
}

/// The storage entries that record `record` in the same write as the record it describes: the entry, or when the
/// entry cannot be kept as given, the shop's miss count raised by one. Spread into that write's `put`, so the two
/// land together or not at all; never throws, so the action never fails for its entry. `nowMs` is the write's own moment
/// when it has one, so a record and its entries say the same time.
export async function auditPut(
  storage: DurableObjectStorage,
  tenant: string,
  record: AuditRecord | null,
  missedAction: AuditAction,
  nowMs: number = Date.now(),
): Promise<Record<string, unknown>> {
  if (record !== null && isAuditRecord(record)) {
    const entry = entryOf(record, nowMs);
    return { [keys.entry(tenant, entry.id)]: entry };
  }
  const prior = await storage.get<AuditMissed>(keys.missed(tenant));
  return { [keys.missed(tenant)]: missedAfter(prior, missedAction, nowMs) };
}

/// `auditPut` for a write inside `transactionSync` (model-meter.ts): puts the entry, or the raised miss count,
/// through the synchronous API, so it commits or rolls back with the rest of the transaction.
export function auditPutSync(kv: SyncKvStorage, tenant: string, record: AuditRecord | null, missedAction: AuditAction): void {
  const nowMs = Date.now();
  if (record !== null && isAuditRecord(record)) {
    const entry = entryOf(record, nowMs);
    kv.put(keys.entry(tenant, entry.id), entry);
    return;
  }
  kv.put(keys.missed(tenant), missedAfter(kv.get<AuditMissed>(keys.missed(tenant)), missedAction, nowMs));
}

/// `/audit` on a TenantObject:
/// - `GET /audit?tenant=&before=&limit=`: one page, newest first, with the cursor of the next and the miss count;
/// - `GET /audit/export?tenant=`: every entry, oldest first, with the miss count;
/// - `POST /audit` `{ tenant, record }`: append one entry, for the Worker's best-effort writer;
/// - `POST /audit/missed` `{ tenant, action }`: count one entry that could not be written.
/// Writes need the Worker's `x-audit` header, the same defence in depth as `x-pilot` and `x-model`.
export async function auditTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    if (route === "GET /audit") {
      const query = pageQuery(url);
      if (!query) return json({ error: "invalid_request" }, 400);
      return json(await readPage(storage, tenant, query));
    }
    if (route === "GET /audit/export") return json(await exportAudit(storage, tenant));
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-audit") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  if (route === "POST /audit") {
    if (!isAuditRecord(body.record)) return json({ error: "invalid_request" }, 400);
    const entry = entryOf(body.record, Date.now());
    await storage.put(keys.entry(tenant, entry.id), entry);
    return json({ entry });
  }
  if (route === "POST /audit/missed") {
    // The action names what was missed; a name the log does not know is still a miss worth counting.
    const action = typeof body.action === "string" && CODE.test(body.action.replaceAll(".", "_")) ? body.action
      : "unknown";
    const missed = missedAfter(await storage.get<AuditMissed>(keys.missed(tenant)), action, Date.now());
    await storage.put(keys.missed(tenant), missed);
    return json({ missed });
  }
  return json({ error: "not_found" }, 404);
}

type PageQuery = { before: string | null; limit: number };

/// The page asked for, or null when the cursor is not an entry's id or the size is not a whole number in range.
function pageQuery(url: URL): PageQuery | null {
  const before = url.searchParams.get("before");
  const rawLimit = url.searchParams.get("limit");
  if (before !== null && !ENTRY_ID.test(before)) return null;
  const limit = rawLimit === null ? DEFAULT_PAGE : Number(rawLimit);
  if (!/^\d+$/.test(rawLimit ?? "1") || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) return null;
  return { before, limit };
}

/// Walks the keys backwards from the cursor, reading one entry past the page to learn whether another page exists.
async function readPage(storage: DurableObjectStorage, tenant: string, query: PageQuery): Promise<AuditPage> {
  const listed = await storage.list<AuditEntry>({
    prefix: keys.entries(tenant),
    ...(query.before !== null ? { end: keys.entry(tenant, query.before) } : {}),
    reverse: true,
    limit: query.limit + 1,
  });
  const found = [...listed.values()];
  const entries = found.slice(0, query.limit);
  const last = entries[entries.length - 1];
  return {
    entries,
    next: found.length > query.limit && last ? last.id : null,
    missed: (await storage.get<AuditMissed>(keys.missed(tenant))) ?? null,
  };
}

async function exportAudit(storage: DurableObjectStorage, tenant: string) {
  return {
    entries: [...(await storage.list<AuditEntry>({ prefix: keys.entries(tenant) })).values()],
    missed: (await storage.get<AuditMissed>(keys.missed(tenant))) ?? null,
  };
}

/// Part of the TenantObject's tenant wipe: every entry and the miss count.
export async function wipeAuditTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed: string[] = [keys.missed(tenant), ...(await storage.list({ prefix: keys.entries(tenant) })).keys()];
  for (let i = 0; i < doomed.length; i += STORAGE_BATCH) {
    await storage.delete(doomed.slice(i, i + STORAGE_BATCH));
  }
}

function auditWrite(env: Pick<TenantDataEnv, "TENANT">, tenant: string, path: string, body: Record<string, unknown>) {
  return tenantCall(env, tenant, path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-audit": "1" },
    body: JSON.stringify({ tenant, ...body }),
  });
}

/// Appends an entry for an action whose own record lives in another object, after that action has happened. Never
/// throws and never answers anything the caller must act on: the action stands either way. What could not be
/// appended is counted (`countAuditMiss`).
export async function appendAudit(env: Pick<TenantDataEnv, "TENANT">, tenant: string, record: AuditRecord): Promise<void> {
  try {
    const response = await auditWrite(env, tenant, "/audit", { record });
    await response.body?.cancel();
    if (response.ok) return;
  } catch {
    // Counted below.
  }
  await countAuditMiss(env, tenant, record.action);
}

/// Counts one entry the shop's log could not take, so a reader sees that the log is incomplete. If the shop's object
/// cannot be reached for this either, the Worker's log is the last place left to say so: it names the action and
/// the tenant id, never anything the entry was about.
export async function countAuditMiss(env: Pick<TenantDataEnv, "TENANT">, tenant: string, action: AuditAction): Promise<void> {
  try {
    const response = await auditWrite(env, tenant, "/audit/missed", { action });
    await response.body?.cancel();
    if (response.ok) return;
  } catch {
    // Logged below.
  }
  console.error(`audit entry not written and not counted: ${action} for ${tenant}`);
}

/// `GET /v1/admin/audit?tenant=&before=&limit=`, after the admin gate's exact ADMIN_METHODS entry (index.ts). Answers
/// null for any other path.
export async function auditAdminRoute(request: Request, url: URL, env: Pick<TenantDataEnv, "TENANT">): Promise<Response | null> {
  if (url.pathname !== "/v1/admin/audit") return null;
  if (request.method !== "GET") return json({ error: "not_found" }, 404);
  const tenant = url.searchParams.get("tenant") ?? "";
  if (!isValidTenant(tenant)) return json({ error: "tenant_required" }, 400);
  const query = pageQuery(url);
  if (!query) return json({ error: "invalid_request" }, 400);
  const search = new URLSearchParams({ tenant, limit: String(query.limit) });
  if (query.before !== null) search.set("before", query.before);
  let response: Response;
  try {
    response = await tenantCall(env, tenant, `/audit?${search.toString()}`);
  } catch {
    return json({ error: "audit_unavailable" }, 503);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return json({ error: "audit_unavailable" }, 503);
  }
  const page = await response.json<AuditPage>();
  return json({ tenant, entries: page.entries, next: page.next, missed: page.missed });
}
