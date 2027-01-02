/// Pilot records (docs/pilot-api.md), stored in the objects that already own
/// each concern so the existing boundaries hold without a new object class:
///
/// - Per shop, in that shop's TenantObject (`t:${tenant}`): the shop profile,
///   inbound customer messages with their deduplication markers, cached LINE
///   display names, reply records binding each proposed reply to the message
///   it answers, customers' order payments, the shop's own subscription
///   payments to Manut AI, and the Stripe payment links made for those
///   (stripe-payments.ts). Tenant export reads them, tenant deletion wipes
///   them with the rest of the tenant object, and the retention sweep ages
///   customer messages out after the source-snapshot window.
/// - Globally, in AuthObject: one registry row per pilot shop, so the
///   operator console can list shops. The row names only the tenant and goes
///   last of all when the tenant is deleted, after the shop's own data, so a
///   deletion that stops part way leaves the shop listed (tenant-data.ts).
///   Making a shop is the mirror: the row is written last, in the write that
///   ends the shop's make on the journal of makes (shops-store.ts), so a make
///   that stops part way lists nothing, and the same request finishes it.
///
/// Only the Worker reaches these paths. Writes additionally require the
/// `x-pilot` (or, for the registry, `x-admin`) header the Worker sets, the
/// same defence in depth as `x-inbound` and `x-wipe`. Every key embeds the
/// URI-encoded tenant, like the object's other keys, so no prefix scan can
/// reach another tenant's rows.

import {
  decideTransition,
  openTransition,
  requestStanding,
  ROLES,
  withdrawTransition,
  type ApprovalOption,
  type ApprovalRecord,
  type DecideResult,
  type Role,
} from "@manut/approval-core";
import { DELETION_LINK_TTL_MS } from "./approval-link";
import { actorOr, auditPut, type AuditActor, type AuditRecord } from "./audit-log";
import { readJsonBody } from "./body";
import { LINE_USER_ID } from "./connectors/line";
import { forgetModelAlerts } from "./model-alerts";
import type { OwnerCard } from "./owner-line-store";
import { keptName, ownerMadeRecord } from "./people-store";
import { bangkokDay } from "./pilot-gate";
import { isExpired, RETENTION } from "./retention";
import { newShopState, routineStateKey, templateSetupOf, type RoutineState, type TemplateSetup } from "./routine-store";
import { pilotShopKey } from "./shop-waits";
import { countPrefix, keyPages, sortableId } from "./storage-ids";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

const MAX_BODY_BYTES = 256 * 1024;
/// A shop template's id (`@manut/shop-templates`), as the shop's own record and the journal of makes keep one: the Worker
/// checked the template itself, and this keeps what is stored to an id's shape.
export const TEMPLATE_ID = /^[a-z][a-z0-9_-]{0,31}$/;
/// Lists the console reads. Export always reads everything.
const MAX_LISTED_MESSAGES = 500;
const MAX_LISTED_REPLIES = 200;
export const MAX_LISTED_PAYMENTS = 500;
/// Durable Object storage takes at most 128 keys per put or delete call.
const STORAGE_BATCH = 128;
/// Events one delivery may carry. LINE batches a handful; the body limit
/// already bounds this, and the cap keeps one call's work bounded too.
const MAX_EVENTS_PER_CALL = 1000;

export type PilotShopRecord = {
  tenant: string;
  name: string;
  ownerName: string;
  /// The one task every reply for this shop is proposed on. Its id is fixed
  /// at shop creation; the task itself is created with the first reply.
  taskId: string;
  lineConnectionId?: string;
  createdAt: string;
  /// When the shop's free trial started: its first LINE connection (pilot-gate.ts). Set once, by the connection
  /// that first points the shop at LINE, and never moved by a later one. A shop connected before this field
  /// existed has none, and the gate reads its first connection's time from the vault.
  trialStartedAt?: string;
  /// The shop template it was made from (`@manut/shop-templates`), when it was: its team, routines and first-week
  /// questions are the routines' records (routine-store.ts).
  template?: string;
  /// The shop was made by its owner, signed in, with no operator (self-serve.ts), rather than by an operator in the
  /// console. The console marks it, and the pilot gate leaves it out of the cohort (pilot-gate.ts). Absent for every shop
  /// an operator made.
  selfServe?: true;
  /// When an operator added this self-serve shop to the pilot gate's cohort (pilot-gate.ts); absent while it is left out.
  /// Until it is set, the shop's team waits: no model call and no routine run (shop-waits.ts).
  addedToCohortAt?: string;
  /// The owner's LINE user id on Manut AI's own LINE account, once the owner sent a link code there, and when
  /// (owner-line-store.ts). Approval cards and the morning brief go to it. It is the shop's data: exported with the
  /// shop and deleted with it, and never shown to operators.
  ownerLineUserId?: string;
  ownerLinkedAt?: string;
  /// The shop's owner link on LINE (owner-line-store.ts): a count, 0 when absent, that moves on with every link to a new
  /// LINE user and every unlink. Codes, cards, briefs and the approval links Manut AI's account sends are each made under
  /// one, and stop counting once the shop has moved on.
  ownerLineGeneration?: number;
};

export type InboundMessage = {
  id: string;
  connectionId: string;
  lineUserId: string;
  displayName?: string;
  text: string;
  receivedAt: string;
  replyActionId?: string;
};

/// Binds one proposed reply to the message it answers. Author and connection
/// are copied from the stored message when the record is written, never from
/// the request, so the broker can check before sending that the reply goes
/// to the person who wrote, through the connection they wrote to.
export type PilotReplyRecord = {
  taskId: string;
  actionId: string;
  messageId: string;
  connectionId: string;
  lineUserId: string;
  proposedAt: string;
  expiresAt: string;
  /// When the owner's link decided it. The task object stamps approvals but
  /// not rejections, so the link route records both here.
  decidedAt?: string;
  /// The card about this reply sent to the owner on LINE, once one was tried (owner-line-store.ts).
  ownerCard?: OwnerCard;
};

export type Payment = {
  id: string;
  tenant: string;
  orderRef: string;
  amountSatang: number;
  promptPayId: string;
  slipNote?: string;
  confirmedAt: string;
};

/// The shop's own payment to Manut AI for its subscription, recorded by an operator once the money is seen in
/// Manut AI's bank account, as order payments are checked in the shop's, or by Stripe's webhook once Stripe says a
/// payment link was paid (stripe-payments.ts). Nothing is charged or moved here.
/// `slipRef` is the reference printed on the bank slip, or for a Stripe payment its PaymentIntent id (`pi_…`): every
/// record names the slip it was checked against, and one slip is recorded once, so two halves of the price can never be
/// counted as a whole by recording one twice. `source` and `checkoutId` are there only for a Stripe payment.
export type SubscriptionPayment = {
  id: string;
  tenant: string;
  amountSatang: number;
  slipRef: string;
  slipNote?: string;
  source?: "stripe";
  checkoutId?: string;
  confirmedAt: string;
};

/// A Stripe payment link an operator made for the shop (stripe-payments.ts): Stripe's Checkout Session id, what it asks
/// for, and when it was made and expires. The link itself is not kept. Once Stripe's webhook records its payment,
/// `paymentId` names that payment and `paidAt` says when. Only a checkout kept here can have a payment recorded for it,
/// at its own amount and currency.
export type SubscriptionCheckout = {
  id: string;
  tenant: string;
  amountSatang: number;
  currency: string;
  createdAt: string;
  expiresAt: string;
  paymentId?: string;
  paidAt?: string;
};

/// A subscription payment's own id, as `sortableId("sub", ...)` makes it: a prefix, nine base 36 digits of the time, three of
/// a sequence and eight hex of a random part. Exactly 26 characters, so a receipt link's token has a fixed length.
export const SUBSCRIPTION_PAYMENT_ID = /^sub-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;

/// Stripe's ids (connectors/stripe.ts): a Checkout Session's and a PaymentIntent's.
const CHECKOUT_ID = /^cs_[A-Za-z0-9_]{1,250}$/;
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9_]{1,250}$/;

type NameRecord = { displayName: string; at: number };
type EventMarker = { messageId: string; at: number };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function bounded(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const enc = encodeURIComponent;
const keys = {
  shop: pilotShopKey,
  messages: (tenant: string) => `pilot-msg:${enc(tenant)}:`,
  message: (tenant: string, id: string) => `pilot-msg:${enc(tenant)}:${id}`,
  events: (tenant: string) => `pilot-line-event:${enc(tenant)}:`,
  event: (tenant: string, eventId: string) => `pilot-line-event:${enc(tenant)}:${eventId}`,
  names: (tenant: string) => `pilot-name:${enc(tenant)}:`,
  name: (tenant: string, lineUserId: string) => `pilot-name:${enc(tenant)}:${lineUserId}`,
  replies: (tenant: string) => `pilot-reply:${enc(tenant)}:`,
  reply: (tenant: string, actionId: string) => `pilot-reply:${enc(tenant)}:${enc(actionId)}`,
  payments: (tenant: string) => `pilot-pay:${enc(tenant)}:`,
  payment: (tenant: string, id: string) => `pilot-pay:${enc(tenant)}:${id}`,
  subscriptions: (tenant: string) => `pilot-sub:${enc(tenant)}:`,
  subscription: (tenant: string, id: string) => `pilot-sub:${enc(tenant)}:${id}`,
  /// Stripe payment links made for the shop, by Stripe's Checkout Session id (stripe-payments.ts).
  checkouts: (tenant: string) => `pilot-checkout:${enc(tenant)}:`,
  checkout: (tenant: string, id: string) => `pilot-checkout:${enc(tenant)}:${id}`,
  /// The owner's morning briefs on LINE, one per Bangkok date (owner-line-store.ts).
  briefs: (tenant: string) => `pilot-brief:${enc(tenant)}:`,
  brief: (tenant: string, date: string) => `pilot-brief:${enc(tenant)}:${date}`,
};

/// The key layout, for owner-line-store.ts, which keeps the owner's link, cards and briefs in these same records.
export { keys as pilotKeys };

async function putAll(storage: DurableObjectStorage, entries: [string, unknown][]): Promise<void> {
  for (let i = 0; i < entries.length; i += STORAGE_BATCH) {
    await storage.put(Object.fromEntries(entries.slice(i, i + STORAGE_BATCH)));
  }
}

async function deleteAll(storage: DurableObjectStorage, list: string[]): Promise<void> {
  for (let i = 0; i < list.length; i += STORAGE_BATCH) {
    await storage.delete(list.slice(i, i + STORAGE_BATCH));
  }
}

async function values<T>(storage: DurableObjectStorage, prefix: string, options: { reverse?: boolean; limit?: number } = {}) {
  return [...(await storage.list<T>({ prefix, ...options })).values()];
}

/// The audit entry a write records, in the same put as the record it describes (audit-log.ts), by the actor the
/// Worker named: the operator's Access identity for the console's writes, the owner for the owner's link. A write
/// that names nobody is the system's. An actor the log cannot keep becomes a counted miss rather than a wrong name.
function audited(storage: DurableObjectStorage, tenant: string, actor: unknown, fallback: AuditActor,
  record: Omit<AuditRecord, "actor">, nowMs?: number): Promise<Record<string, unknown>> {
  const who = actorOr(actor, fallback);
  return auditPut(storage, tenant, who ? { ...record, actor: who } : null, record.action, nowMs);
}

/// `/pilot/*` on a TenantObject. Reads need only the tenant; writes need the
/// Worker's `x-pilot` header as well.
export async function pilotTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!bounded(tenant)) return json({ error: "invalid_request" }, 400);
    switch (route) {
      case "GET /pilot/shop": {
        const shop = await storage.get<PilotShopRecord>(keys.shop(tenant));
        return shop ? json({ shop }) : json({ error: "not_found" }, 404);
      }
      case "GET /pilot/messages":
        return json({
          messages: await values<InboundMessage>(storage, keys.messages(tenant), { reverse: true, limit: MAX_LISTED_MESSAGES }),
        });
      case "GET /pilot/message": {
        const id = url.searchParams.get("id") ?? "";
        const message = bounded(id, 128) ? await storage.get<InboundMessage>(keys.message(tenant, id)) : undefined;
        return message ? json({ message }) : json({ error: "not_found" }, 404);
      }
      case "GET /pilot/reply": {
        const actionId = url.searchParams.get("actionId") ?? "";
        const reply = bounded(actionId) ? await storage.get<PilotReplyRecord>(keys.reply(tenant, actionId)) : undefined;
        return reply ? json({ reply }) : json({ error: "not_found" }, 404);
      }
      case "GET /pilot/replies": {
        const replies = await values<PilotReplyRecord>(storage, keys.replies(tenant));
        replies.sort((a, b) => (a.proposedAt < b.proposedAt ? 1 : a.proposedAt > b.proposedAt ? -1 : 0));
        return json({ replies: replies.slice(0, MAX_LISTED_REPLIES) });
      }
      case "GET /pilot/context":
        return readContext(storage, tenant, url.searchParams.get("actionId") ?? "");
      case "GET /pilot/summary":
        return readSummary(storage, tenant);
      case "GET /pilot/payments":
        return json({
          payments: await values<Payment>(storage, keys.payments(tenant), { reverse: true, limit: MAX_LISTED_PAYMENTS }),
        });
      case "GET /pilot/subscription-payments":
        return json({
          payments: await values<SubscriptionPayment>(storage, keys.subscriptions(tenant), { reverse: true,
            limit: MAX_LISTED_PAYMENTS }),
        });
      case "GET /pilot/receipt":
        return readReceipt(storage, tenant, url.searchParams.get("id") ?? "");
      case "GET /pilot/gate":
        return readGateRecords(storage, tenant);
      case "GET /pilot/export":
        return json(await exportPilot(storage, tenant));
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-pilot") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (body === null || typeof body !== "object" || Array.isArray(body) || !bounded(body.tenant)) {
    return json({ error: "invalid_request" }, 400);
  }
  const tenant = body.tenant;
  switch (route) {
    case "POST /pilot/shop":
      return createShop(storage, tenant, body);
    case "POST /pilot/shop-connection":
      return setShopConnection(storage, tenant, body);
    case "POST /pilot/shop-cohort":
      return setShopCohort(storage, tenant, body);
    case "POST /pilot/shop-name":
      return renameShop(storage, tenant, body);
    case "POST /pilot/messages":
      return storeMessages(storage, tenant, body);
    case "POST /pilot/names":
      return recordName(storage, tenant, body);
    case "POST /pilot/replies":
      return recordReply(storage, tenant, body);
    case "POST /pilot/reply-decided":
      return recordDecided(storage, tenant, body);
    case "POST /pilot/payments":
      return recordPayment(storage, tenant, body);
    case "POST /pilot/subscription-payments":
      return recordSubscriptionPayment(storage, tenant, body);
    case "POST /pilot/subscription-checkouts":
      return recordCheckout(storage, tenant, body);
    case "POST /pilot/stripe-payments":
      return recordStripePayment(storage, tenant, body);
    case "POST /pilot/prune":
      return pruneMessages(storage, tenant, body);
  }
  return json({ error: "not_found" }, 404);
}

/// Makes the shop: its record, its people record when its owner makes it, its template's setup when it has one, and an audit
/// entry for each, all in one write, so the shop's object holds either nothing of the shop or all of it, and its log never
/// says the shop was made, or set up, when it was not. A shop that is already here answers 409 `already_exists` and changes
/// nothing, so a make that stopped after this write, with its answer lost, finds the shop whole when it goes on.
async function createShop(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  if (!bounded(body.name, 200) || !bounded(body.ownerName, 200) || !bounded(body.taskId)) {
    return json({ error: "invalid_request" }, 400);
  }
  if (body.template !== undefined && !(typeof body.template === "string" && TEMPLATE_ID.test(body.template))) {
    return json({ error: "invalid_request" }, 400);
  }
  // A shop made from a template comes with its setup: checked as the template route checks one (routine-store.ts), the
  // template the record names, and no more routines than a shop keeps. Anything else makes no shop.
  let setup: TemplateSetup | null = null;
  let routines: RoutineState | null = null;
  if (body.setup !== undefined) {
    setup = isRecord(body.setup) ? templateSetupOf(body.setup) : null;
    routines = setup && setup.template === body.template ? newShopState(setup, body.owner !== undefined) : null;
    if (!setup || !routines) return json({ error: "invalid_request" }, 400);
  } else if (body.owner !== undefined) {
    // A shop its owner makes starts with no member on the team, template or none, and the owner adds each (item 237e).
    routines = newShopState(null, true);
  }
  if (await storage.get(keys.shop(tenant))) return json({ error: "already_exists" }, 409);
  // A shop its owner makes (self-serve.ts) starts owned: the owner's account linked and their device's first owner session,
  // in the people record (people-store.ts), go into this same put, so the shop never exists without its owner. Anything
  // that is not a whole owner makes no shop.
  const nowMs = Date.now();
  const owned = body.owner === undefined ? null : ownerMadeRecord(tenant, body.owner, nowMs);
  if (body.owner !== undefined && !owned) return json({ error: "invalid_request" }, 400);
  const shop: PilotShopRecord = {
    tenant,
    name: body.name,
    ownerName: body.ownerName,
    taskId: body.taskId,
    createdAt: new Date(nowMs).toISOString(),
    ...(typeof body.template === "string" ? { template: body.template } : {}),
    ...(owned ? { selfServe: true as const } : {}),
  };
  // Each entry is minted after the one before, so the log reads them in this order (audit-log.ts), and every one of them
  // says the write's own moment, the shop's `createdAt`. The owner's entries name the account by its link id only, as
  // `owner.linked` does when an operator links one: never its subject or an email.
  const byOwner = owned ? { kind: "owner" as const, id: owned.accountId } : null;
  const about = owned ? { ownerAccountId: owned.accountId } : {};
  const entries = [await audited(storage, tenant, body.actor, { kind: "system" }, { action: "shop.created", subject: {},
    outcome: "ok" }, nowMs)];
  if (byOwner) {
    for (const action of ["shop.made_by_owner", "owner.linked", "owner.session_opened"] as const) {
      entries.push(await audited(storage, tenant, byOwner, { kind: "system" }, { action, subject: about, outcome: "ok" }, nowMs));
    }
  }
  // The template's, by whoever made the shop: one entry for the template and one for each routine, as the template route
  // writes them.
  if (setup) {
    entries.push(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "template.applied",
      subject: { templateId: setup.template }, outcome: "ok" }, nowMs));
    for (const routine of setup.routines) {
      entries.push(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "routine.created",
        subject: { routineId: routine.id }, outcome: "ok" }, nowMs));
    }
  }
  await storage.put(Object.assign({ [keys.shop(tenant)]: shop }, owned ? { [owned.key]: owned.record } : {},
    routines ? { [routineStateKey(tenant)]: routines } : {}, ...entries));
  return json({ shop });
}

/// An operator adds a self-serve shop to the pilot gate's cohort, or leaves it out again (`{ counted, actor }`), in one write
/// with its audit entry. Only a shop its owner made can be added or left out: every shop an operator made is counted. Asking
/// for what already holds changes and records nothing.
async function setShopCohort(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  if (typeof body.counted !== "boolean") return json({ error: "invalid_request" }, 400);
  const shop = await storage.get<PilotShopRecord>(keys.shop(tenant));
  if (!shop) return json({ error: "not_found" }, 404);
  if (!shop.selfServe) return json({ error: "not_self_serve" }, 409);
  if (body.counted === (shop.addedToCohortAt !== undefined)) return json({ shop });
  const { addedToCohortAt: _left, ...rest } = shop;
  const next: PilotShopRecord = body.counted ? { ...rest, addedToCohortAt: new Date().toISOString() } : rest;
  await storage.put({
    [keys.shop(tenant)]: next,
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, {
      action: body.counted ? "cohort.added" : "cohort.removed", subject: {}, outcome: "ok" })),
  });
  return json({ shop: next });
}

/// The owner renames the workspace from Settings (item 237u, shops.ts): `{ name, actor }`, the name already read as a made
/// workspace's is (`keptName`, people-store.ts), written with its `shop.renamed` entry in one put, so the log never says it
/// was renamed when it was not. The entry names neither name. The same name again writes and records nothing. A
/// confirmation of deleting the workspace that is waiting keeps the name it was opened with (`DeletionDetail.shopName`),
/// which is the name its mail and its page show and the owner types.
async function renameShop(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  if (typeof body.name !== "string" || keptName(body.name) !== body.name) return json({ error: "invalid_request" }, 400);
  const name = body.name;
  // Storage reads and writes keep the object's input gate shut, as `setShopCohort` relies on, so no other write to the shop
  // lands between this read and the put below.
  const shop = await storage.get<PilotShopRecord>(keys.shop(tenant));
  if (!shop) return json({ error: "not_found" }, 404);
  if (shop.name === name) return json({ shop });
  const next: PilotShopRecord = { ...shop, name };
  await storage.put({
    [keys.shop(tenant)]: next,
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "shop.renamed", subject: {},
      outcome: "ok" })),
  });
  return json({ shop: next });
}

/// Points the shop at its LINE connection and answers with the one it
/// replaced, which the Worker then revokes.
///
/// The shop's first connection starts its free trial (pilot-gate.ts): it is
/// when the service can start working for the shop, so days spent setting a
/// shop up before its LINE account is connected never count against it. A
/// later connection (a rotated token) never moves the start. A shop that was
/// connected before trial starts were recorded is left without one here
/// rather than given this connection's time; the gate reads its first
/// connection's time from the vault instead.
async function setShopConnection(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  if (!bounded(body.lineConnectionId)) return json({ error: "invalid_request" }, 400);
  const shop = await storage.get<PilotShopRecord>(keys.shop(tenant));
  if (!shop) return json({ error: "not_found" }, 404);
  const first = shop.trialStartedAt === undefined && shop.lineConnectionId === undefined;
  const replaced = shop.lineConnectionId !== undefined && shop.lineConnectionId !== body.lineConnectionId;
  await storage.put({
    [keys.shop(tenant)]: {
      ...shop,
      lineConnectionId: body.lineConnectionId,
      ...(first ? { trialStartedAt: new Date().toISOString() } : {}),
    },
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, {
      action: "line.connected",
      subject: { connectionId: body.lineConnectionId, ...(replaced ? { previousConnectionId: shop.lineConnectionId } : {}) },
      outcome: "ok",
    })),
  });
  return json({ previous: shop.lineConnectionId ?? null });
}

/// Stores the text messages of one verified delivery. `webhookEventId` is the
/// idempotency key: LINE's redelivery of an event finds its marker and stores
/// nothing. The object's input gate holds other requests while these reads
/// and writes are in flight, so two copies of one delivery cannot both store.
/// Answers which messages are new and whether their author's name is known,
/// so the Worker looks up only names it does not have.
type IncomingEvent = { webhookEventId: string; lineUserId: string; text: string };

function isIncomingEvent(value: unknown): value is IncomingEvent {
  if (value === null || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    bounded(event.webhookEventId, 128) &&
    typeof event.lineUserId === "string" &&
    LINE_USER_ID.test(event.lineUserId) &&
    typeof event.text === "string" &&
    event.text.length > 0
  );
}

async function storeMessages(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const events = body.events;
  if (!bounded(body.connectionId) || !Array.isArray(events) || events.length > MAX_EVENTS_PER_CALL ||
      !events.every(isIncomingEvent)) {
    return json({ error: "invalid_request" }, 400);
  }
  const now = Date.now();
  const receivedAt = new Date(now).toISOString();
  const seen = new Set<string>();
  const created: { id: string; lineUserId: string; named: boolean }[] = [];
  const entries: [string, unknown][] = [];
  for (const [index, event] of events.entries()) {
    const marker = keys.event(tenant, event.webhookEventId);
    if (seen.has(marker) || (await storage.get(marker)) !== undefined) continue;
    seen.add(marker);
    const name = await storage.get<NameRecord>(keys.name(tenant, event.lineUserId));
    const message: InboundMessage = {
      id: sortableId("msg", now, index),
      connectionId: body.connectionId,
      lineUserId: event.lineUserId,
      ...(name ? { displayName: name.displayName } : {}),
      text: event.text,
      receivedAt,
    };
    // A message and its marker land in the same batch, so a crash can never
    // leave a marker whose message was lost.
    entries.push([keys.message(tenant, message.id), message], [marker, { messageId: message.id, at: now } satisfies EventMarker]);
    created.push({ id: message.id, lineUserId: message.lineUserId, named: Boolean(name) });
  }
  await putAll(storage, entries);
  return json({ created });
}

/// Remembers a customer's display name and fills it in on their recent
/// messages that arrived before it was known.
async function recordName(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { lineUserId, displayName } = body;
  if (typeof lineUserId !== "string" || !LINE_USER_ID.test(lineUserId) || !bounded(displayName)) {
    return json({ error: "invalid_request" }, 400);
  }
  const entries: [string, unknown][] = [[keys.name(tenant, lineUserId), { displayName, at: Date.now() } satisfies NameRecord]];
  for (const message of await values<InboundMessage>(storage, keys.messages(tenant), { reverse: true, limit: MAX_LISTED_MESSAGES })) {
    if (message.lineUserId === lineUserId && message.displayName === undefined) {
      entries.push([keys.message(tenant, message.id), { ...message, displayName }]);
    }
  }
  await putAll(storage, entries);
  return json({ updated: entries.length - 1 });
}

/// Writes the reply record and marks the message answered, in one put. The
/// caller says which reply it saw on the message (`expectedReplyActionId`);
/// if another reply landed in between, this refuses rather than letting two
/// open replies answer one message.
async function recordReply(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { taskId, actionId, messageId, proposedAt, expiresAt, expectedReplyActionId } = body;
  if (!bounded(taskId) || !bounded(actionId) || !bounded(messageId, 128) || !bounded(proposedAt, 64) ||
      !bounded(expiresAt, 64) || (expectedReplyActionId !== null && !bounded(expectedReplyActionId))) {
    return json({ error: "invalid_request" }, 400);
  }
  const message = await storage.get<InboundMessage>(keys.message(tenant, messageId));
  if (!message) return json({ error: "message_not_found" }, 404);
  if ((message.replyActionId ?? null) !== expectedReplyActionId) return json({ error: "reply_pending" }, 409);
  const reply: PilotReplyRecord = {
    taskId,
    actionId,
    messageId,
    connectionId: message.connectionId,
    lineUserId: message.lineUserId,
    proposedAt,
    expiresAt,
  };
  await storage.put({
    [keys.reply(tenant, actionId)]: reply,
    [keys.message(tenant, messageId)]: { ...message, replyActionId: actionId },
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "reply.proposed",
      subject: { taskId, actionId, messageId }, outcome: "ok" })),
  });
  return json({ reply });
}

/// First decision time wins; a later call never moves it. The owner's decision is written to the audit log with
/// it, once, when it is first recorded: `approve` says which way the owner decided.
async function recordDecided(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  if (!bounded(body.actionId) || !bounded(body.decidedAt, 64)) return json({ error: "invalid_request" }, 400);
  const reply = await storage.get<PilotReplyRecord>(keys.reply(tenant, body.actionId));
  if (!reply) return json({ error: "not_found" }, 404);
  if (reply.decidedAt === undefined) {
    const outcome = body.approve === true ? "approved" : body.approve === false ? "declined" : "ok";
    await storage.put({
      [keys.reply(tenant, body.actionId)]: { ...reply, decidedAt: body.decidedAt },
      ...(await audited(storage, tenant, body.actor, { kind: "owner" }, { action: "reply.decided",
        subject: { taskId: reply.taskId, actionId: body.actionId }, outcome })),
    });
  }
  return json({ recorded: true });
}

async function recordPayment(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { orderRef, amountSatang, promptPayId, slipNote } = body;
  if (!bounded(orderRef, 128) || !bounded(promptPayId, 64) || typeof amountSatang !== "number" ||
      !Number.isSafeInteger(amountSatang) || amountSatang <= 0 ||
      (slipNote !== undefined && (typeof slipNote !== "string" || slipNote.length > 1000))) {
    return json({ error: "invalid_request" }, 400);
  }
  const now = Date.now();
  const payment: Payment = {
    id: sortableId("pay", now, 0),
    tenant,
    orderRef,
    amountSatang,
    promptPayId,
    ...(typeof slipNote === "string" && slipNote.length > 0 ? { slipNote } : {}),
    confirmedAt: new Date(now).toISOString(),
  };
  await storage.put({
    [keys.payment(tenant, payment.id)]: payment,
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "payment.recorded",
      subject: { paymentId: payment.id }, outcome: "ok", amountSatang })),
  });
  return json({ payment });
}

/// The same slip however its reference was typed: spaces and capitals aside.
function sameSlip(a: string, b: string): boolean {
  const plain = (ref: string) => ref.replace(/\s+/g, "").toUpperCase();
  return plain(a) === plain(b);
}

/// Records one subscription payment, refusing a slip already recorded for the
/// shop. The object's input gate holds other requests while this read and
/// write are in flight, so two copies of one slip cannot both be stored.
async function recordSubscriptionPayment(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { amountSatang, slipRef, slipNote } = body;
  if (typeof amountSatang !== "number" || !Number.isSafeInteger(amountSatang) || amountSatang <= 0 ||
      !bounded(slipRef, 128) || (slipNote !== undefined && (typeof slipNote !== "string" || slipNote.length > 1000))) {
    return json({ error: "invalid_request" }, 400);
  }
  for (const recorded of await values<SubscriptionPayment>(storage, keys.subscriptions(tenant))) {
    if (sameSlip(recorded.slipRef, slipRef)) return json({ error: "slip_already_recorded" }, 409);
  }
  const now = Date.now();
  const payment: SubscriptionPayment = {
    id: sortableId("sub", now, 0),
    tenant,
    amountSatang,
    slipRef,
    ...(typeof slipNote === "string" && slipNote.length > 0 ? { slipNote } : {}),
    confirmedAt: new Date(now).toISOString(),
  };
  await storage.put({
    [keys.subscription(tenant, payment.id)]: payment,
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "subscription_payment.recorded",
      subject: { paymentId: payment.id }, outcome: "ok", amountSatang })),
  });
  return json({ payment });
}

/// Keeps a Stripe payment link an operator made for the shop (`{ checkoutId, amountSatang, currency, expiresAt, actor }`),
/// with its audit entry in the same write, before the Worker answers the link: so a payment can only ever arrive for a
/// checkout that is already here. Stripe never gives one id to two sessions, so an id already kept answers 409 and
/// changes nothing.
async function recordCheckout(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { checkoutId, amountSatang, currency, expiresAt } = body;
  if (typeof checkoutId !== "string" || !CHECKOUT_ID.test(checkoutId) || typeof amountSatang !== "number" ||
      !Number.isSafeInteger(amountSatang) || amountSatang <= 0 || currency !== "thb" || !bounded(expiresAt, 64) ||
      !Number.isFinite(Date.parse(expiresAt))) {
    return json({ error: "invalid_request" }, 400);
  }
  if (!(await storage.get(keys.shop(tenant)))) return json({ error: "not_found" }, 404);
  if ((await storage.get(keys.checkout(tenant, checkoutId))) !== undefined) return json({ error: "already_exists" }, 409);
  const nowMs = Date.now();
  const checkout: SubscriptionCheckout = { id: checkoutId, tenant, amountSatang, currency, createdAt: new Date(nowMs).toISOString(),
    expiresAt };
  await storage.put({
    [keys.checkout(tenant, checkoutId)]: checkout,
    ...(await audited(storage, tenant, body.actor, { kind: "system" }, { action: "subscription_checkout.created",
      subject: { checkoutId }, outcome: "ok", amountSatang }, nowMs)),
  });
  return json({ checkout });
}

/// Why a paid Stripe checkout recorded no payment: a checkout this shop never made, a currency or an amount other than
/// the checkout's own. Each is written to the shop's log as a refusal, since only a signed event from Stripe gets here.
type StripeRefusal = "unknown_checkout" | "wrong_currency" | "wrong_amount";

/// Records the payment Stripe's webhook says one of the shop's checkouts took (`{ checkoutId, paymentIntent,
/// amountSatang, currency }`, from a signed event), exactly once:
/// - only for a checkout kept here (`recordCheckout`), at that checkout's own currency and amount; anything else records
///   nothing and writes `subscription_payment.refused` with why;
/// - at most once per checkout and once per PaymentIntent: a checkout already paid, or a PaymentIntent already a slip of
///   this shop's by either path, answers `already_recorded` and writes nothing, so Stripe's retries, a replayed event and
///   the second of `completed` and `async_payment_succeeded` count nothing more;
/// - in one write with the checkout marked paid and the audit entry, by the system.
/// The object's input gate holds other requests while these reads and this write are in flight, as for slips, so two
/// deliveries of one payment cannot both be stored. A shop that is gone answers 404.
async function recordStripePayment(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { checkoutId, paymentIntent, amountSatang, currency } = body;
  if (typeof checkoutId !== "string" || !CHECKOUT_ID.test(checkoutId) || typeof paymentIntent !== "string" ||
      !PAYMENT_INTENT_ID.test(paymentIntent) || typeof amountSatang !== "number" || !Number.isSafeInteger(amountSatang) ||
      amountSatang < 0 || typeof currency !== "string" || !/^[a-z]{3}$/.test(currency)) {
    return json({ error: "invalid_request" }, 400);
  }
  if (!(await storage.get(keys.shop(tenant)))) return json({ error: "not_found" }, 404);
  const nowMs = Date.now();
  const refuse = async (reason: StripeRefusal) => {
    await storage.put(await audited(storage, tenant, undefined, { kind: "system" }, { action: "subscription_payment.refused",
      subject: { checkoutId }, outcome: "refused", reason, amountSatang }, nowMs));
    return json({ recorded: false, reason });
  };
  const checkout = await storage.get<SubscriptionCheckout>(keys.checkout(tenant, checkoutId));
  if (!checkout) return refuse("unknown_checkout");
  if (checkout.paymentId !== undefined) return json({ recorded: false, reason: "already_recorded", paymentId: checkout.paymentId });
  for (const recorded of await values<SubscriptionPayment>(storage, keys.subscriptions(tenant))) {
    if (sameSlip(recorded.slipRef, paymentIntent)) {
      return json({ recorded: false, reason: "already_recorded", paymentId: recorded.id });
    }
  }
  if (currency !== checkout.currency) return refuse("wrong_currency");
  if (amountSatang !== checkout.amountSatang) return refuse("wrong_amount");
  const payment: SubscriptionPayment = {
    id: sortableId("sub", nowMs, 0),
    tenant,
    amountSatang,
    slipRef: paymentIntent,
    source: "stripe",
    checkoutId,
    confirmedAt: new Date(nowMs).toISOString(),
  };
  await storage.put({
    [keys.subscription(tenant, payment.id)]: payment,
    [keys.checkout(tenant, checkoutId)]: { ...checkout, paymentId: payment.id, paidAt: payment.confirmedAt },
    ...(await audited(storage, tenant, undefined, { kind: "system" }, { action: "subscription_payment.recorded",
      subject: { paymentId: payment.id, checkoutId }, outcome: "ok", amountSatang }, nowMs)),
  });
  return json({ recorded: true, payment });
}

/// What a payment's receipt page shows (receipt.ts, item 331j): only the fields a receipt draws, never the slip's reference or
/// note, the PaymentIntent, the checkout or the operator's name. A payment is stored only once it is confirmed (Stripe's
/// webhook, or the operator who saw the money), so a pending one has no record here and answers 404 like an unknown id.
/// Every payment here was made in Thai baht, since an amount is whole satang and a Stripe payment is recorded only at its
/// checkout's own currency, which is checked to be the one this backend asked for.
async function readReceipt(storage: DurableObjectStorage, tenant: string, id: string) {
  if (!SUBSCRIPTION_PAYMENT_ID.test(id)) return json({ error: "not_found" }, 404);
  const [payment, shop] = await Promise.all([
    storage.get<SubscriptionPayment>(keys.subscription(tenant, id)),
    storage.get<PilotShopRecord>(keys.shop(tenant)),
  ]);
  if (!payment || !shop || !Number.isSafeInteger(payment.amountSatang)) return json({ error: "not_found" }, 404);
  return json({
    receipt: {
      reference: payment.id,
      item: "subscription",
      amountSatang: payment.amountSatang,
      currency: "thb",
      paidAt: payment.confirmedAt,
      business: shop.name,
    },
  });
}

/// What the pilot gate reads for the shop (pilot-gate.ts): the shop with its
/// trial start, when its owner decided replies, and its subscription
/// payments. Every reply record is read, not the console's newest 200, so a
/// busy shop's day-14 decisions never fall out of the count. Only the latest
/// decision of each Bangkok calendar day is answered: whether a day holds a
/// decision, and when the latest one was, is all the gate asks, and one time
/// a day keeps the answer small however many replies the shop has.
async function readGateRecords(storage: DurableObjectStorage, tenant: string) {
  const latestOfDay = new Map<number, { at: string; ms: number }>();
  for (const { decidedAt } of await values<PilotReplyRecord>(storage, keys.replies(tenant))) {
    if (decidedAt === undefined) continue;
    const ms = Date.parse(decidedAt);
    if (!Number.isFinite(ms)) continue;
    const day = bangkokDay(ms);
    const kept = latestOfDay.get(day);
    if (!kept || ms > kept.ms) latestOfDay.set(day, { at: decidedAt, ms });
  }
  return json({
    shop: (await storage.get<PilotShopRecord>(keys.shop(tenant))) ?? null,
    decisions: [...latestOfDay.values()].sort((a, b) => a.ms - b.ms).map((decision) => decision.at),
    subscriptionPayments: await values<SubscriptionPayment>(storage, keys.subscriptions(tenant)),
  });
}

/// Everything a link view needs in one read: the shop, the reply record, and
/// the message it answers. Any of them may be missing.
async function readContext(storage: DurableObjectStorage, tenant: string, actionId: string) {
  if (!bounded(actionId)) return json({ error: "invalid_request" }, 400);
  const [shop, reply] = await Promise.all([
    storage.get<PilotShopRecord>(keys.shop(tenant)),
    storage.get<PilotReplyRecord>(keys.reply(tenant, actionId)),
  ]);
  const message = reply ? await storage.get<InboundMessage>(keys.message(tenant, reply.messageId)) : undefined;
  return json({ shop: shop ?? null, reply: reply ?? null, message: message ?? null });
}

/// What a deletion of the shop would take, counted now: the shop itself (null once it is gone), and how many
/// customer messages, reply records and payment records it holds. The owner's deletion page shows these. Payment
/// records are both ledgers, customers' order payments and the shop's own subscription payments, because the
/// deletion takes both.
async function readSummary(storage: DurableObjectStorage, tenant: string) {
  const count = (prefix: string) => countPrefix(storage, prefix);
  return json({
    shop: (await storage.get<PilotShopRecord>(keys.shop(tenant))) ?? null,
    messages: await count(keys.messages(tenant)),
    replies: await count(keys.replies(tenant)),
    payments: (await count(keys.payments(tenant))) + (await count(keys.subscriptions(tenant))),
  });
}

async function exportPilot(storage: DurableObjectStorage, tenant: string) {
  const names = await storage.list<NameRecord>({ prefix: keys.names(tenant) });
  return {
    shop: (await storage.get<PilotShopRecord>(keys.shop(tenant))) ?? null,
    messages: await values<InboundMessage>(storage, keys.messages(tenant)),
    replies: await values<PilotReplyRecord>(storage, keys.replies(tenant)),
    payments: await values<Payment>(storage, keys.payments(tenant)),
    subscriptionPayments: await values<SubscriptionPayment>(storage, keys.subscriptions(tenant)),
    subscriptionCheckouts: await values<SubscriptionCheckout>(storage, keys.checkouts(tenant)),
    briefs: await values<unknown>(storage, keys.briefs(tenant)),
    displayNames: [...names].map(([key, record]) => ({
      lineUserId: key.slice(keys.names(tenant).length),
      displayName: record.displayName,
    })),
  };
}

/// Customer messages are source snapshots in the retention policy
/// (`RETENTION.sourceSnapshotDays`, 7 days): the operator needs a message
/// only long enough to answer it, and its link lives 24 hours. Their
/// redelivery markers and cached display names age out on the same clock.
/// Shop profiles, reply records (ids only) and both kinds of payment stay
/// until the tenant is deleted. The clock comes from the Worker's sweep; an unusable
/// value falls back to the server clock and one ahead of it is clamped to
/// it, so no caller can age a message out early.
async function pruneMessages(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const nowMs = typeof body.nowMs === "number" && Number.isFinite(body.nowMs) ? Math.min(body.nowMs, Date.now()) : Date.now();
  const days = RETENTION.sourceSnapshotDays;
  const expired: string[] = [];
  let messagesPruned = 0;
  for (const [key, message] of await storage.list<InboundMessage>({ prefix: keys.messages(tenant) })) {
    const at = Date.parse(message.receivedAt);
    if (Number.isFinite(at) && isExpired(nowMs, at, days)) {
      expired.push(key);
      messagesPruned++;
    }
  }
  for (const [key, marker] of await storage.list<EventMarker>({ prefix: keys.events(tenant) })) {
    if (isExpired(nowMs, marker.at, days)) expired.push(key);
  }
  for (const [key, name] of await storage.list<NameRecord>({ prefix: keys.names(tenant) })) {
    if (isExpired(nowMs, name.at, days)) expired.push(key);
  }
  await deleteAll(storage, expired);
  return json({ messagesPruned });
}

/// Part of the TenantObject's tenant wipe: every pilot row for the tenant.
export async function wipePilotTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed: string[] = [keys.shop(tenant)];
  for (const prefix of [keys.messages(tenant), keys.events(tenant), keys.names(tenant), keys.replies(tenant),
    keys.payments(tenant), keys.subscriptions(tenant), keys.checkouts(tenant), keys.briefs(tenant)]) {
    for await (const page of keyPages(storage, prefix)) doomed.push(...page);
  }
  await deleteAll(storage, doomed);
}

/// The AuthObject registry row for a pilot shop.
export function pilotRegistryKey(tenant: string): string {
  return `pilot-registry:${enc(tenant)}`;
}

/// A shop that is being made, as AuthObject's journal of makes keeps it (shops-store.ts): one row from before anything of
/// the shop is written until the write that lists it, so a make that stopped part way can always be found again.
export const MAKING_PREFIX = "pilot-making:";

export function pilotMakingKey(tenant: string): string {
  return `${MAKING_PREFIX}${enc(tenant)}`;
}

/// Lists `tenant` on the registry and takes its make off the journal, in the caller's transaction, so a shop is listed
/// exactly when its make is over. A shop already listed keeps its place on the list: asking again, as a make does when
/// the answer to its first ask was lost, moves nothing.
export function listShop(kv: SyncKvStorage, tenant: string, nowMs: number): void {
  const kept = kv.get<{ createdAt: string }>(pilotRegistryKey(tenant));
  kv.put(pilotRegistryKey(tenant), { tenant, createdAt: kept?.createdAt ?? new Date(nowMs).toISOString() });
  kv.delete(pilotMakingKey(tenant));
}

/// `/pilot-shops` on AuthObject:
/// - `GET`: the pilot tenants, oldest first;
/// - `GET ?tenant=`: whether that one is still listed;
/// - `POST`: list one and end its make (`listShop`), with the Worker's `x-admin` header, like the other global index
///   writes. It answers the same again, so a make may ask twice;
/// - `DELETE ?tenant=`: take one off, with its alert near the cap (model-alerts.ts), with the Worker's `x-wipe` header,
///   as the tenant deletion's last step (tenant-data.ts).
export async function pilotRegistryRoute(storage: DurableObjectStorage, request: Request): Promise<Response> {
  const tenant = new URL(request.url).searchParams.get("tenant");
  if (request.method === "GET") {
    // A shop stays listed until its deletion has finished, so this tells a deletion that stopped part way from one
    // that finished but could not complete its record.
    if (tenant !== null) {
      if (!bounded(tenant)) return json({ error: "invalid_request" }, 400);
      return json({ registered: (await storage.get(pilotRegistryKey(tenant))) !== undefined });
    }
    const rows = await values<{ tenant: string; createdAt: string }>(storage, "pilot-registry:");
    rows.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    return json({ tenants: rows.map((row) => row.tenant) });
  }
  if (request.method === "DELETE") {
    if (request.headers.get("x-wipe") !== "1") return json({ error: "forbidden" }, 403);
    if (!bounded(tenant)) return json({ error: "invalid_request" }, 400);
    // The one row that names this tenant and its alert near the cap (model-alerts.ts), and nothing else: no prefix
    // scan, so no other shop's row can go with them. One transaction, so a crossing the shop sent late finds it off the
    // list and is not kept.
    storage.transactionSync(() => {
      storage.kv.delete(pilotRegistryKey(tenant));
      forgetModelAlerts(storage.kv, tenant);
    });
    return json({ removed: true });
  }
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  if (request.headers.get("x-admin") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<{ tenant?: unknown }>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  if (!bounded(parsed.value?.tenant)) return json({ error: "invalid_request" }, 400);
  const listed = parsed.value.tenant;
  storage.transactionSync(() => listShop(storage.kv, listed, Date.now()));
  return json({ registered: true });
}

/// One pilot shop's deletion, kept by AuthObject apart from the shop's own
/// objects so it outlives them: whose request it was (`deletedBy`: the
/// operator's Access identity, when Access gives one), when it was asked for,
/// and once the wipe finished, when and what it removed. Operators share one
/// bearer key, so the Access identity is the only name an operator can be
/// known by. For a live shop the record is written when the operator asks,
/// together with the owner confirmation it names (`confirmationId`), and the
/// wipe waits for the owner's answer.
export type PilotDeletionRecord = {
  tenant: string;
  name: string;
  requestedAt: string;
  deletedBy: string | null;
  /// The owner's linked account, by its id, when the owner asked from their own app by deleting their account (item 124,
  /// account-deletion.ts); `deletedBy` is then null, since no operator asked. Absent when an operator asked.
  askedBy?: string;
  confirmationId?: string;
  deletedAt?: string;
  counts?: Record<string, number>;
};

/// What a deletion takes, as the owner's page shows it.
export type DeletionGoes = { messages: number; replies: number; payments: number; lineConnected: boolean };

/// Who asked for a workspace deletion: the owner from Settings or account deletion, or the Manut AI team from the
/// operator console. Fixed on the confirmation's detail so the web page always says what is true.
export type DeletionRequester = "owner" | "operator";

/// The link lifetime bucket (in hours) a confirmation was opened with: 1 hour for a Settings mailed link, or 24 hours
/// for an operator console or account-deletion confirmation.
export type DeletionLifetimeHours = 1 | 24;

/// What the owner is asked about (approval-core's `detail`), fixed when the
/// confirmation opens: which shop, what it held then, who asked, and the
/// lifetime bucket it opened with. The page counts afresh while the shop's
/// data is still there and shows these once it is gone.
export type DeletionDetail = {
  tenant: string;
  shopName: string;
  goes: DeletionGoes;
  requestedBy?: DeletionRequester;
  lifetimeHours?: DeletionLifetimeHours;
};

/// The two choices a confirmation offers. approval-core records the option
/// chosen and, apart from its label, what it does, so the record says whether
/// the deletion was approved without anyone reading a label.
const DELETION_OPTIONS: readonly ApprovalOption[] = [
  { id: "delete", label: "Delete everything", effect: "approve" },
  { id: "keep", label: "Keep my data", effect: "decline" },
];

/// Confirmations are never revised: a changed request is a new confirmation
/// with a link of its own. So the one revision an owner can have seen is the
/// first, and every decision names it; a revision added later would make every
/// older link's decision refused as changed, never applied to something unseen.
const CONFIRMATION_REVISION = 1;

/// Deleting a shop's data changes the shop's own records, which approval-core
/// calls a `command`: an owner-only kind, so no helper may decide it, approving
/// or declining.
const CONFIRMATION_KIND = "command";

/// Every deletion record's key starts with this. A confirmation's key starts `pilot-deletion-confirmation:`, which it
/// does not match, so listing it reads the records alone (`confirmedDeletions`).
const PILOT_DELETION_PREFIX = "pilot-deletion:";

function pilotDeletionKey(tenant: string): string {
  return `${PILOT_DELETION_PREFIX}${enc(tenant)}`;
}

function pilotDeletionConfirmationKey(tenant: string, id: string): string {
  return `pilot-deletion-confirmation:${enc(tenant)}:${enc(id)}`;
}

function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isDeletionDetail(value: unknown): value is DeletionDetail {
  if (value === null || typeof value !== "object") return false;
  const detail = value as Record<string, unknown>;
  const goes = detail.goes as Record<string, unknown> | null | undefined;
  const requester = detail.requestedBy;
  const lifetimeHours = detail.lifetimeHours;
  return bounded(detail.tenant) && bounded(detail.shopName, 200) && goes !== null && typeof goes === "object" &&
    isCount(goes.messages) && isCount(goes.replies) && isCount(goes.payments) && typeof goes.lineConnected === "boolean" &&
    (requester === undefined || requester === "owner" || requester === "operator") &&
    (lifetimeHours === undefined || lifetimeHours === 1 || lifetimeHours === 24);
}

/// Whether the owner said yes. The option's effect decides, not its id or label.
export function approvedDeletion(record: ApprovalRecord | null | undefined): boolean {
  if (record?.status !== "decided") return false;
  const chosen = record.request.options.find((option) => option.id === record.decision.optionId);
  return chosen?.effect === "approve";
}

/// Whether the owner can still answer: approval-core's standing, at the one revision a confirmation has.
export function confirmationOpen(record: ApprovalRecord, now: number): boolean {
  return requestStanding(record, { seenRevision: CONFIRMATION_REVISION, running: {}, now }).state === "open";
}

/// A shop's deletion record with one of its confirmations: `id` names it, or
/// else the one the record points at.
export type StoredDeletion = { deletion: PilotDeletionRecord | null; confirmation: ApprovalRecord | null };

/// A shop whose owner said yes to deleting it, as its deletion record keeps it after the shop is gone: the name the record
/// kept, when the owner said yes (approval-core's decision time), and when the deletion finished, once the record says
/// so. The pilot gate leaves such a shop out from that yes and names it instead (pilot-gate.ts).
export type ConfirmedDeletion = { tenant: string; name: string; confirmedAt: string; deletedAt?: string };

/// `/pilot-deletions` on AuthObject:
/// - `GET ?tenant=`: the shop's deletion record and its current confirmation;
/// - `GET /confirmed`: every deletion an owner said yes to, finished or not, for the pilot gate;
/// - `GET /confirmation?tenant=&id=`: the record and one confirmation, for the owner's link;
/// - `POST`: write the record, for a shop that never went live;
/// - `POST /open`: open the owner's confirmation, or answer the one already open;
/// - `POST /decide`: settle the owner's answer;
/// - `POST /withdraw`: withdraw one confirmation an owner's deletion claimed, before the operator unlinks that owner.
///
/// Writes need the Worker's `x-admin` header, like the registry. Opening and
/// deciding each read, apply approval-core's transition and write in one
/// storage transaction, so of any number of concurrent calls exactly one opens
/// or settles and every other one reads what it wrote (transitions.ts and
/// store.ts in approval-core).
export async function pilotDeletionRoute(storage: DurableObjectStorage, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const tenant = url.searchParams.get("tenant") ?? "";
  if (request.method === "GET") {
    // The one read that names no shop: the gate asks for every shop that has left it, finished or not.
    if (url.pathname === "/pilot-deletions/confirmed") return json({ confirmed: await confirmedDeletions(storage) });
    if (!bounded(tenant)) return json({ error: "invalid_request" }, 400);
    if (url.pathname === "/pilot-deletions") return json(await readDeletionState(storage, tenant, null));
    if (url.pathname === "/pilot-deletions/confirmation") {
      const id = url.searchParams.get("id") ?? "";
      if (!bounded(id)) return json({ error: "invalid_request" }, 400);
      return json(await readDeletionState(storage, tenant, id));
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  if (request.headers.get("x-admin") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (body === null || typeof body !== "object" || Array.isArray(body) || !bounded(body.tenant)) {
    return json({ error: "invalid_request" }, 400);
  }
  switch (url.pathname) {
    case "/pilot-deletions":
      await storage.put(pilotDeletionKey(body.tenant), body);
      return json({ recorded: true });
    case "/pilot-deletions/open":
      return openConfirmation(storage, body.tenant, body);
    case "/pilot-deletions/decide":
      return decideConfirmation(storage, body.tenant, body);
    case "/pilot-deletions/withdraw":
      return withdrawConfirmation(storage, body.tenant, body);
    case "/pilot-deletions/mail":
      return deletionMailStep(storage, body.tenant, body);
  }
  return json({ error: "not_found" }, 404);
}

/// Where the mail of one confirmation's link stands (item 237u): claimed before it is handed to the mail service, and sent
/// once the service took it. `nonce` names the claim, so only the request that made it can give it back or mark it sent.
export type DeletionMail = { state: "claimed" | "sent"; nonce: string; at: number };

/// What `POST /pilot-deletions/mail` came to. `claimed`: this request may send, under `nonce`. `already`: a claim or a send
/// is recorded for this confirmation, so nothing is sent again. `closed`: the confirmation is not one that waits (decided,
/// withdrawn, expired or not there), so there is nothing to mail. `done`: a release or a mark was applied (or had nothing
/// left to apply to).
export type DeletionMailAnswer =
  | { outcome: "claimed"; nonce: string }
  | { outcome: "already"; state: DeletionMail["state"] }
  | { outcome: "closed" }
  | { outcome: "done" };

function deletionMailKey(tenant: string, id: string): string {
  return `pilot-deletion-mail:${enc(tenant)}:${enc(id)}`;
}

/// One step of mailing a confirmation's link, each in one storage transaction, so of two requests at once exactly one
/// claims (rule 3: a second delivery does nothing):
/// - `{ id, step: "claim" }`: claims the mail while the confirmation waits and nothing is claimed for it yet;
/// - `{ id, step: "release", nonce }`: gives a claim back after a send the service refused, so asking again mails;
/// - `{ id, step: "sent", nonce }`: marks the claim sent.
/// A claim whose send's answer was lost is neither given back nor marked: it stays claimed, since the mail may have gone.
/// The record holds no address and no link. It is one small record per confirmation, kept beside the confirmation itself.
async function deletionMailStep(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { id, step, nonce } = body;
  if (!bounded(id) || (step !== "claim" && step !== "release" && step !== "sent") ||
      (step !== "claim" && !bounded(nonce))) {
    return json({ error: "invalid_request" }, 400);
  }
  const answer = await storage.transaction(async (txn): Promise<DeletionMailAnswer> => {
    const key = deletionMailKey(tenant, id);
    const kept = await txn.get<DeletionMail>(key);
    if (step === "claim") {
      const confirmation = await txn.get<ApprovalRecord>(pilotDeletionConfirmationKey(tenant, id));
      if (!confirmation || confirmation.status !== "pending" || !confirmationOpen(confirmation, Date.now())) {
        return { outcome: "closed" };
      }
      if (kept) return { outcome: "already", state: kept.state };
      const fresh: DeletionMail = { state: "claimed", nonce: crypto.randomUUID(), at: Date.now() };
      await txn.put(key, fresh);
      return { outcome: "claimed", nonce: fresh.nonce };
    }
    if (!kept || kept.nonce !== nonce || kept.state !== "claimed") return { outcome: "done" };
    if (step === "release") await txn.delete(key);
    else await txn.put(key, { ...kept, state: "sent", at: Date.now() } satisfies DeletionMail);
    return { outcome: "done" };
  });
  return json(answer);
}

/// What `POST /pilot-deletions/withdraw` came to: `approved` when the owner had already said yes, which nothing takes
/// back; otherwise `withdrawn`, which also answers a confirmation that was withdrawn, declined or never there, since none
/// of those can approve anything from now on.
export type WithdrawnConfirmation = { outcome: "approved" | "withdrawn" };

/// Withdraws one confirmation through approval-core's rule (`withdrawTransition`) in one storage transaction, so it and
/// the owner's decision, which settles in a transaction of its own (`decideConfirmation`), are one after the other: the
/// decision that comes second is refused as withdrawn, or this one finds the yes and answers `approved`. The operator's
/// unlink of an owner whose own deletion claimed the shop asks this first (item 169; people-store.ts, `unlink-owner`).
async function withdrawConfirmation(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { id } = body;
  if (!bounded(id)) return json({ error: "invalid_request" }, 400);
  const answer = await storage.transaction(async (txn): Promise<WithdrawnConfirmation> => {
    const key = pilotDeletionConfirmationKey(tenant, id);
    const stored = await txn.get<ApprovalRecord>(key);
    const { next } = withdrawTransition(stored, Date.now());
    if (next) await txn.put(key, next);
    return { outcome: approvedDeletion(stored) ? "approved" : "withdrawn" };
  });
  return json(answer);
}

/// Every deletion an owner said yes to, finished or not, for the pilot gate (pilot.ts, `readGate`). The records outlive the
/// shops, so a shop whose deletion finished at once is still here, and that is the usual case: the yes runs the wipe. A
/// record with no confirmation is an operator's deletion of a shop that never went live: nobody was asked, and such a shop
/// had no trial, so it was never counted. A confirmation that waits, was declined or was withdrawn is no yes. The
/// confirmations are read STORAGE_BATCH at a time, the most one read can name.
async function confirmedDeletions(storage: DurableObjectStorage): Promise<ConfirmedDeletion[]> {
  const records = await storage.list<PilotDeletionRecord>({ prefix: PILOT_DELETION_PREFIX });
  const asked = [...records.values()].flatMap((record) => record.confirmationId
    ? [{ record, key: pilotDeletionConfirmationKey(record.tenant, record.confirmationId) }]
    : []);
  const confirmed: ConfirmedDeletion[] = [];
  for (let i = 0; i < asked.length; i += STORAGE_BATCH) {
    const batch = asked.slice(i, i + STORAGE_BATCH);
    const confirmations = await storage.get<ApprovalRecord>(batch.map((one) => one.key));
    for (const { record, key } of batch) {
      const confirmation = confirmations.get(key);
      if (confirmation?.status !== "decided" || !approvedDeletion(confirmation)) continue;
      confirmed.push({
        tenant: record.tenant,
        name: record.name,
        confirmedAt: new Date(confirmation.decision.decidedAt).toISOString(),
        ...(record.deletedAt ? { deletedAt: record.deletedAt } : {}),
      });
    }
  }
  return confirmed;
}

async function readDeletionState(storage: DurableObjectStorage, tenant: string, id: string | null): Promise<StoredDeletion> {
  const deletion = (await storage.get<PilotDeletionRecord>(pilotDeletionKey(tenant))) ?? null;
  const which = id ?? deletion?.confirmationId;
  const confirmation = which
    ? ((await storage.get<ApprovalRecord>(pilotDeletionConfirmationKey(tenant, which))) ?? null)
    : null;
  return { deletion, confirmation };
}

/// What `POST /pilot-deletions/open` did: `approved`, the owner already said
/// yes and nothing was written (the Worker finishes that deletion); `open`, the
/// confirmation already waiting is answered unchanged; `opened`, a new one.
export type OpenedConfirmation = {
  outcome: "approved" | "open" | "opened";
  deletion: PilotDeletionRecord;
  confirmation: ApprovalRecord;
};

/// Opens the owner's confirmation of deleting the shop and records who asked,
/// in one write, or answers the one already open. A confirmation that expired
/// unanswered is withdrawn as the new one opens, so a shop never has two that a
/// decision could settle. Who asked and when are those of the request that
/// opened the confirmation; asking again while it waits changes neither.
async function openConfirmation(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { name, deletedBy, detail, askedBy, ttlMs } = body;
  if (!bounded(name, 200) || (deletedBy !== null && !bounded(deletedBy)) || !isDeletionDetail(detail) ||
      detail.tenant !== tenant || (askedBy !== undefined && !bounded(askedBy)) ||
      (ttlMs !== undefined && !(Number.isSafeInteger(ttlMs) && Number(ttlMs) > 0 && Number(ttlMs) <= DELETION_LINK_TTL_MS))) {
    return json({ error: "invalid_request" }, 400);
  }
  // A link the owner asked to be mailed to themselves lasts less than the one an operator sends (item 237u): `ttlMs`, never
  // longer than the operator's.
  const lifeMs = typeof ttlMs === "number" ? ttlMs : DELETION_LINK_TTL_MS;
  const answer = await storage.transaction(async (txn): Promise<OpenedConfirmation> => {
    const now = Date.now();
    const deletion = await txn.get<PilotDeletionRecord>(pilotDeletionKey(tenant));
    const currentKey = deletion?.confirmationId ? pilotDeletionConfirmationKey(tenant, deletion.confirmationId) : null;
    const current = currentKey ? await txn.get<ApprovalRecord>(currentKey) : undefined;
    if (deletion && current && approvedDeletion(current)) return { outcome: "approved", deletion, confirmation: current };
    if (deletion && current?.status === "pending") {
      if (confirmationOpen(current, now)) return { outcome: "open", deletion, confirmation: current };
      const withdrawn = withdrawTransition(current, now).next;
      if (withdrawn && currentKey) await txn.put(currentKey, withdrawn);
    }
    const id = crypto.randomUUID();
    const key = pilotDeletionConfirmationKey(tenant, id);
    const opened = openTransition(await txn.get<ApprovalRecord>(key), {
      id,
      kind: CONFIRMATION_KIND,
      options: DELETION_OPTIONS,
      expiresAt: now + lifeMs,
      detail,
    }, now);
    if (!opened.result.ok || !opened.next) throw new Error("confirmation_not_opened");
    const record: PilotDeletionRecord = {
      tenant,
      name,
      requestedAt: new Date(now).toISOString(),
      deletedBy,
      ...(askedBy === undefined ? {} : { askedBy }),
      confirmationId: id,
    };
    await txn.put({ [pilotDeletionKey(tenant)]: record, [key]: opened.next });
    return { outcome: "opened", deletion: record, confirmation: opened.next };
  });
  return json(answer);
}

/// What `POST /pilot-deletions/decide` did, with the records as they now stand.
export type DecidedConfirmation = {
  result: DecideResult;
  deletion: PilotDeletionRecord | null;
  confirmation: ApprovalRecord | null;
};

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/// Settles one confirmation through approval-core's rules, in their order: a
/// decided one answers who decided; then who may decide its kind; then
/// whether it is still open (a withdrawn one is superseded, an expired one
/// expired); then whether the option was offered. The decision is in storage
/// before this answers, so the Worker starts a wipe only once it is recorded.
/// Opening withdraws an expired confirmation before it opens the next, so the
/// one confirmation a decision can settle is always the shop's current one.
async function decideConfirmation(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>) {
  const { id, approve, role, decidedBy } = body;
  if (!bounded(id) || typeof approve !== "boolean" || !isRole(role) || !bounded(decidedBy)) {
    return json({ error: "invalid_request" }, 400);
  }
  const answer = await storage.transaction(async (txn): Promise<DecidedConfirmation> => {
    const key = pilotDeletionConfirmationKey(tenant, id);
    const stored = await txn.get<ApprovalRecord>(key);
    const { result, next } = decideTransition(stored, {
      requestId: id,
      optionId: approve ? "delete" : "keep",
      seenRevision: CONFIRMATION_REVISION,
      decidedBy,
      role,
    }, { running: {}, now: Date.now() });
    if (next) await txn.put(key, next);
    const deletion = (await txn.get<PilotDeletionRecord>(pilotDeletionKey(tenant))) ?? null;
    return { result, deletion, confirmation: next ?? stored ?? null };
  });
  return json(answer);
}

/// The broker's view of a reply: which message, author and connection the
/// owner's approval answers. Null when there is no record, which the broker
/// treats as a reply nothing authorized.
export async function readReplyBinding(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
  actionId: string,
): Promise<PilotReplyRecord | null> {
  const response = await tenantCall(
    env,
    tenant,
    `/pilot/reply?tenant=${encodeURIComponent(tenant)}&actionId=${encodeURIComponent(actionId)}`,
  );
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { reply?: PilotReplyRecord } | null;
  return body?.reply ?? null;
}

/// Fail-closed variant of `readReplyBinding`: answers `null` only on an explicit 404 (no binding exists)
/// and `undefined` when the tenant object cannot be read, so duplicate-reply checks never mistake a 503
/// outage for an unanswered message (item 383g).
export async function readReplyBindingStrict(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
  actionId: string,
): Promise<PilotReplyRecord | null | undefined> {
  try {
    const response = await tenantCall(
      env,
      tenant,
      `/pilot/reply?tenant=${encodeURIComponent(tenant)}&actionId=${encodeURIComponent(actionId)}`,
    );
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const body = (await response.json().catch(() => null)) as { reply?: PilotReplyRecord } | null;
    return body?.reply ?? undefined;
  } catch {
    return undefined;
  }
}
