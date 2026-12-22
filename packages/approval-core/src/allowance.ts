import type { ApprovalStore } from "./store";
import type { ApprovalOption, ApprovalRecord, ApprovalRequest, DecideResult, Role, Running } from "./types";

/// Standing allowances: the one way a reply may settle without a person pressing a button, and
/// only because the owner said so beforehand, for one routine, one kind of reply and one window.
///
/// The owner answered on 4 Dec 2026 ("yes that's ok") that order-status replies at night may go out
/// without asking first. That is not a second way round the asks: an allowed reply is still opened
/// as an ordinary request in the same store, and still settled exactly once by `store.decide`,
/// which applies every rule a button press meets (who may decide, the binding, expiry, revision,
/// the option offered). The allowance only stands in for the press, and the settled decision names
/// it (`decidedBy` is `allowance:<id>`), so the record keeps who allowed it beside the request's
/// exact text. Everything this file does not recognise as plainly an order status still waits for
/// a person.
///
/// `types.ts` says there is no "approve always" option effect, and there still is none: an
/// allowance is not an option a request offers, it is a grant the owner makes on a routine, off
/// until made, and revoked at once.

/// The only scope an allowance can have today: replies to a customer that only say where an order
/// is. Any other scope is something the owner has not agreed to, so it is not expressible.
export const ALLOWANCE_SCOPES = ["order_status_reply"] as const;
export type AllowanceScope = (typeof ALLOWANCE_SCOPES)[number];

/// What a decision settled by an allowance names as its decider, followed by the allowance's id.
export const ALLOWANCE_DECIDER_PREFIX = "allowance:";

/// The part of a routine an allowance reads. `@manut/routine-rules`' `Routine` fits it, so a
/// caller passes the routine as stored without this package depending on that one.
export interface AllowanceRoutine {
  readonly id: string;
  readonly action: string;
  readonly timeZone: string;
  readonly trigger: { readonly kind: string; readonly from?: string; readonly to?: string };
}

/// The night window an allowance holds for, in the shop's time zone. It is copied from the
/// routine when the owner grants it, so changing the routine's hours later does not quietly widen
/// what the owner agreed to: the owner grants again.
export interface AllowanceWindow {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
}

export interface StandingAllowance {
  readonly id: string;
  readonly scope: AllowanceScope;
  readonly routineId: string;
  readonly window: AllowanceWindow;
  /// The owner's account id, as a decision's `decidedBy` would hold it.
  readonly grantedBy: string;
  readonly grantedAt: number;
  /// When the owner took it back. From that instant nothing settles by it.
  readonly revokedAt?: number;
}

export type GrantResult =
  | { readonly ok: true; readonly allowance: StandingAllowance }
  /// Only the owner grants: a helper may decide a reply, but not decide that replies need nobody.
  | { readonly ok: false; readonly refused: "not_permitted" }
  /// Only a routine that replies can carry a reply allowance.
  | { readonly ok: false; readonly refused: "not_a_reply_routine" }
  /// Only a routine that runs in a window crossing midnight, the night the owner agreed to.
  | { readonly ok: false; readonly refused: "not_a_night_window" }
  | { readonly ok: false; readonly refused: "invalid"; readonly problem: string };

/// The widest overnight window an allowance may cover: 12 hours (720 minutes, docs/design/redesign/flows/more.md).
export const MAX_NIGHT_WINDOW_MINUTES = 12 * 60;

/// Length in minutes of a window crossing midnight from `from` to `to`, or null when either time is not HH:MM or the
/// window does not cross midnight.
export function nightWindowMinutes(from: unknown, to: unknown): number | null {
  const fromMinute = minutesOf(from);
  const toMinute = minutesOf(to);
  if (fromMinute === null || toMinute === null || fromMinute <= toMinute) return null;
  return 24 * 60 - fromMinute + toMinute;
}

/// Whether `from` to `to` is a valid night window for an allowance: crosses midnight and spans at most 12 hours.
export function isNightWindow(from: unknown, to: unknown): boolean {
  const span = nightWindowMinutes(from, to);
  return span !== null && span <= MAX_NIGHT_WINDOW_MINUTES;
}

/// The owner grants a standing allowance on one reply routine. Nothing calls this on its own: a
/// shop has no allowance until its owner turns one on.
export function grantAllowance(input: {
  readonly id: string;
  readonly routine: AllowanceRoutine;
  readonly role: Role;
  readonly grantedBy: string;
  readonly now: number;
}): GrantResult {
  if (input.role !== "owner") return { ok: false, refused: "not_permitted" };
  if (typeof input.id !== "string" || input.id.length === 0) {
    return { ok: false, refused: "invalid", problem: "An allowance needs an id." };
  }
  if (typeof input.grantedBy !== "string" || input.grantedBy.length === 0) {
    return { ok: false, refused: "invalid", problem: "An allowance needs the owner who granted it." };
  }
  if (!Number.isFinite(input.now)) return { ok: false, refused: "invalid", problem: "The time is not a time." };
  const routine = input.routine;
  if (routine.action !== "reply") return { ok: false, refused: "not_a_reply_routine" };
  const { kind, from, to } = routine.trigger;
  // A window that crosses midnight and spans at most 12 hours (such as 21:00 to 08:00 or 20:00 to 08:00) is a night.
  // A daytime window or one wider than 12 hours is refused rather than read as one.
  if (kind !== "window" || !isNightWindow(from, to)) {
    return { ok: false, refused: "not_a_night_window" };
  }
  if (wallMinute(routine.timeZone, input.now) === null) {
    return { ok: false, refused: "invalid", problem: "That is not a time zone." };
  }
  return {
    ok: true,
    allowance: {
      id: input.id,
      scope: "order_status_reply",
      routineId: routine.id,
      window: { from: from as string, to: to as string, timeZone: routine.timeZone },
      grantedBy: input.grantedBy,
      grantedAt: input.now,
    },
  };
}

/// The owner takes the allowance back. It counts from `now`, and revoking twice keeps the first
/// time, so the record says when it really stopped.
export function revokeAllowance(allowance: StandingAllowance, now: number): StandingAllowance {
  if (allowance.revokedAt !== undefined) return allowance;
  return { ...allowance, revokedAt: now };
}

/// What the runtime says about a reply it asks under a routine, inside the request's `detail`.
/// The model decides what a customer asked, so this is only a claim; the rules below take it only
/// when every part of it says plainly "an order status, for an order the shop found", and then
/// still read the text itself for money.
export interface OrderStatusReplyDetail {
  /// The exact text that goes to the customer, kept in the record as the audit's copy.
  readonly text: string;
  readonly routineId: string;
  readonly topic: "order_status";
  /// The order the customer asked about, as the shop's own records name it.
  readonly orderId: string;
  /// The shop found that order. A reply about an order it cannot find is a question for a person.
  readonly orderFound: true;
}

/// Why an allowance did not cover a request, so the request waits for a person as any other does.
export type NotCoveredReason =
  | "revoked"
  | "not_granted_yet"
  | "not_a_reply"
  | "not_this_routine"
  | "not_order_status"
  | "order_not_found"
  | "touches_money"
  | "outside_window"
  | "no_single_approve";

export type Coverage =
  | { readonly covered: true; readonly option: ApprovalOption }
  | { readonly covered: false; readonly reason: NotCoveredReason };

/// The longest reply an allowance covers. An order status is a line or two; a long reply is
/// saying something else as well.
export const MAX_ALLOWED_REPLY_LENGTH = 400;

/// Words that mean money, a refund, a payment or a complaint, in Thai and English. A reply that
/// says any of them is not plainly an order status, whatever the runtime claimed, so it asks.
/// This list only ever makes the allowance narrower: a word missing here is still caught by the
/// runtime's own claim, and a word wrongly here only means one more ask.
const NOT_ORDER_STATUS = [
  "฿",
  "บาท",
  "baht",
  "thb",
  // Other currencies, so an amount in dollars or euros is no more an order status than one in baht.
  "$",
  "usd",
  "dollar",
  "€",
  "euro",
  "£",
  "¥",
  "yen",
  "total",
  "satang",
  "สตางค์",
  "refund",
  "คืนเงิน",
  "เงินคืน",
  "โอน",
  "transfer",
  "ชำระ",
  "จ่าย",
  "pay",
  "price",
  "ราคา",
  "discount",
  "ส่วนลด",
  "โค้ด",
  "coupon",
  "คูปอง",
  "compensat",
  "ชดเชย",
  "ขอโทษ",
  "sorry",
  "apolog",
  "complain",
  "ร้องเรียน",
  "cancel",
  "ยกเลิก",
  "account",
  "บัญชี",
  "deposit",
  "มัดจำ",
  "invoice",
  "ใบแจ้งหนี้",
  "ค่าส่ง",
  "promptpay",
  "พร้อมเพย์",
  "http",
  "www.",
];

/// Whether `allowance` covers `request` at `now`, and the option it would choose if so.
///
/// Every check must pass, and each failure names its reason. The order puts the owner's own
/// switch first, then what was asked, then the text, then the clock, so a revoked allowance says
/// "revoked" whatever else is wrong.
export function allowanceCovers(allowance: StandingAllowance, request: ApprovalRequest, now: number): Coverage {
  if (allowance.revokedAt !== undefined && now >= allowance.revokedAt) return { covered: false, reason: "revoked" };
  if (now < allowance.grantedAt) return { covered: false, reason: "not_granted_yet" };
  if (allowance.scope !== "order_status_reply") return { covered: false, reason: "not_order_status" };
  if (request.kind !== "reply") return { covered: false, reason: "not_a_reply" };
  const detail = readDetail(request.detail);
  if (detail === null) return { covered: false, reason: "not_order_status" };
  if (detail.routineId !== allowance.routineId) return { covered: false, reason: "not_this_routine" };
  if (detail.topic !== "order_status") return { covered: false, reason: "not_order_status" };
  if (detail.orderFound !== true || typeof detail.orderId !== "string" || detail.orderId.trim() === "") {
    return { covered: false, reason: "order_not_found" };
  }
  const text = detail.text;
  if (typeof text !== "string" || text.trim() === "" || [...text].length > MAX_ALLOWED_REPLY_LENGTH) {
    return { covered: false, reason: "not_order_status" };
  }
  if (touchesMoney(text)) return { covered: false, reason: "touches_money" };
  if (!inNightWindow(allowance.window, now)) return { covered: false, reason: "outside_window" };
  // The allowance presses approve, and only when there is exactly one approve to press: with two,
  // choosing between them is a person's call.
  const approves = request.options.filter((option) => option.effect === "approve");
  const only = approves[0];
  if (approves.length !== 1 || only === undefined) return { covered: false, reason: "no_single_approve" };
  return { covered: true, option: only };
}

export type AllowanceSettleResult =
  | { readonly settled: true; readonly result: DecideResult & { readonly ok: true } }
  /// The allowance did not cover the request, so it was left waiting for a person.
  | { readonly settled: false; readonly reason: NotCoveredReason }
  /// The store refused, for the same reasons it refuses a button press (already decided,
  /// superseded, expired, ...). The request is as it was.
  | { readonly settled: false; readonly result: DecideResult & { readonly ok: false } };

/// Settles a pending request by the allowance when it covers it, through the store's own `decide`,
/// so it settles once and meets every rule a person's press meets. The decision acts with the
/// owner's role because the owner granted it, and names the allowance as its decider.
///
/// The coverage is read against the revision decided, so a revision that changed the text after
/// the check is refused by the store as `changed` rather than sent unread.
export async function settleByAllowance(
  store: ApprovalStore,
  allowance: StandingAllowance,
  requestId: string,
  context: { readonly running: Running; readonly now: number },
): Promise<AllowanceSettleResult> {
  const record: ApprovalRecord | undefined = await store.get(requestId);
  // A request that is not pending is answered as the store would answer a press on it, without
  // asking the store to decide anything.
  if (record === undefined) return { settled: false, result: { ok: false, refused: "not_found" } };
  if (record.status === "decided") {
    return { settled: false, result: { ok: false, refused: "already_decided", decision: record.decision } };
  }
  if (record.status === "withdrawn") {
    return { settled: false, result: { ok: false, refused: "superseded", reason: "withdrawn" } };
  }
  const coverage = allowanceCovers(allowance, record.request, context.now);
  if (!coverage.covered) return { settled: false, reason: coverage.reason };
  const result = await store.decide(
    {
      requestId,
      optionId: coverage.option.id,
      seenRevision: record.request.revision,
      decidedBy: deciderOf(allowance),
      role: "owner",
    },
    { running: context.running },
  );
  return result.ok ? { settled: true, result } : { settled: false, result };
}

/// The decider a settled decision names when an allowance settled it.
export function deciderOf(allowance: StandingAllowance): string {
  return `${ALLOWANCE_DECIDER_PREFIX}${allowance.id}`;
}

/// The allowance id a decision was settled by, or null when a person settled it.
export function allowanceIdOf(decidedBy: string): string | null {
  return decidedBy.startsWith(ALLOWANCE_DECIDER_PREFIX) ? decidedBy.slice(ALLOWANCE_DECIDER_PREFIX.length) : null;
}

/// Whether the text says anything about money, a refund or a complaint. Read in lower case, so
/// "Refund" and "REFUND" are the same word. The text is first folded to its compatibility form
/// (full-width "ｒｅｆｕｎｄ" becomes "refund") and stripped of invisible format characters
/// (a zero-width space inside a word), because a customer's words can reach the drafted reply and
/// this check is the only content control before an unattended send.
export function touchesMoney(text: string): boolean {
  const lower = foldForMoneyCheck(text);
  return FOLDED_NOT_ORDER_STATUS.some((word) => lower.includes(word));
}

/// The one folding both the text and the word list go through. The list must be folded too:
/// compatibility folding splits the Thai sara am into two marks, so an unfolded "มัดจำ" would
/// never match folded text.
function foldForMoneyCheck(text: string): string {
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase();
}

const FOLDED_NOT_ORDER_STATUS = NOT_ORDER_STATUS.map(foldForMoneyCheck);

/// Whether `now` is inside a valid night window (crossing midnight and at most 12 hours wide), in the window's own
/// time zone. A window that does not cross midnight or is wider than 12 hours fails closed.
export function inNightWindow(window: AllowanceWindow, now: number): boolean {
  const from = minutesOf(window.from);
  const to = minutesOf(window.to);
  const minute = wallMinute(window.timeZone, now);
  if (from === null || to === null || minute === null || !isNightWindow(window.from, window.to)) return false;
  return minute >= from || minute < to;
}

/// Reads the detail as an order-status claim, keeping each field only when it has the right type.
function readDetail(detail: unknown): Partial<OrderStatusReplyDetail> | null {
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) return null;
  return detail as Partial<OrderStatusReplyDetail>;
}

/// "21:00" to minutes after midnight, or null when it is not exactly HH:MM, as routine-rules reads it.
function minutesOf(at: unknown): number | null {
  if (typeof at !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/// Minutes after midnight on the wall clock of `zone` at the instant `now`, or null for a zone this
/// runtime does not know or a time that is not one. Only the wall minute is needed, so this reads
/// it straight from `Intl` rather than repeating routine-rules' offset arithmetic.
function wallMinute(zone: string, now: number): number | null {
  if (typeof zone !== "string" || zone === "" || !Number.isFinite(now)) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(
      new Date(now),
    );
  } catch {
    return null;
  }
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  const minute = Number(parts.find((p) => p.type === "minute")?.value);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  return (hour % 24) * 60 + minute;
}
