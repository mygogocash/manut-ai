import {
  ALLOWANCE_DECIDER_PREFIX,
  grantAllowance,
  type AllowanceRoutine,
  type ApprovalRecord,
  type Role,
  type StandingAllowance,
} from "@manut/approval-core";
import { powersOf } from "./powers";
import { DEFAULT_ROSTER, type Roster } from "./roster";

/// When the owner is offered a standing allowance for one routine (item 237p, docs/decisions/237p-allowance-offer.md):
/// after the routine's asks were approved unchanged several times in a row, a card on the Manut page offers it. The offer
/// grants nothing. It only says the owner might want approval-core's allowance (allowance.ts), which the owner then turns
/// on through its own confirm, so every rule here can only make the offer rarer, never make anything go unasked.

/// How many asks in a row, each approved unchanged by a person, before the allowance is offered.
export const OFFER_AFTER_UNCHANGED = 5;
/// How long a Not now (or a Turn off) keeps the offer away, in milliseconds: 30 days.
export const OFFER_REST_MS = 30 * 24 * 60 * 60 * 1000;
/// How many request ids one routine's tally remembers having counted, the oldest dropped first. Ten times the count, so a
/// settle reported late still finds its id and is not counted twice.
export const OFFER_SEEN_LIMIT = 50;

/// What a routine keeps towards an offer: the asks approved unchanged since the count last started again (`approved`),
/// every ask already counted either way (`seen`, at most OFFER_SEEN_LIMIT), and when the owner last said Not now.
export interface OfferTally {
  readonly approved: readonly string[];
  readonly seen: readonly string[];
  readonly declinedAt?: number;
}

export const EMPTY_TALLY: OfferTally = { approved: [], seen: [] };

/// What one settled ask says towards the offer: approved as asked, approved after its words were changed, or declined.
export type TallyOutcome = "unchanged" | "changed" | "declined";

/// What a settled ask counts as, or null when it counts for nothing: an ask of any kind but a reply (money, a public post,
/// a payment confirmation, a message or a command is never counted), one still waiting or withdrawn (an expiry included),
/// and one the allowance itself settled, which no person looked at.
export function tallyOutcome(record: ApprovalRecord): TallyOutcome | null {
  if (record.request.kind !== "reply" || record.status !== "decided") return null;
  if (record.decision.decidedBy.startsWith(ALLOWANCE_DECIDER_PREFIX)) return null;
  const chosen = record.request.options.find((option) => option.id === record.decision.optionId);
  if (chosen?.effect !== "approve") return "declined";
  // Revision 1 is the ask as the member first wrote it; a Change (237n) revises it through approval-core first.
  return record.request.revision === 1 && record.decision.seenRevision === 1 ? "unchanged" : "changed";
}

/// The tally after one settled ask. An id already counted changes nothing, so a settle reported twice counts once. An ask
/// approved unchanged adds to the count; a changed or declined one starts it again.
export function addToTally(tally: OfferTally, requestId: string, outcome: TallyOutcome): OfferTally {
  if (requestId === "" || tally.seen.includes(requestId)) return tally;
  const seen = [...tally.seen, requestId].slice(-OFFER_SEEN_LIMIT);
  const approved = outcome === "unchanged" ? [...tally.approved, requestId].slice(-OFFER_SEEN_LIMIT) : [];
  return { ...tally, approved, seen };
}

/// The owner said Not now: the count starts again and the offer rests from `now`.
export function declineTally(tally: OfferTally, now: number): OfferTally {
  return { approved: [], seen: tally.seen, declinedAt: now };
}

/// The owner turned the allowance on: what was counted towards the offer is spent.
export function spendTally(tally: OfferTally): OfferTally {
  return { ...tally, approved: [] };
}

export type OfferRefusal =
  | "not_owner"
  | "already_allowed"
  | "not_a_reply_routine"
  | "not_a_night_window"
  | "not_a_reply_member"
  | "resting"
  | "too_few";

export type OfferAnswer = { readonly offer: true } | { readonly offer: false; readonly why: OfferRefusal };

/// Whether the person reading should see the allowance offered for `routine`. Only the owner, who alone may grant one;
/// only on a routine approval-core's `grantAllowance` would take (one that replies, in a window crossing midnight); only
/// when the routine's member does that work as a reply in the roster, so a member whose work is money, a public post, a
/// payment confirmation, a message or a command is never offered one; never while one holds; not within OFFER_REST_MS of
/// a Not now or a Turn off; and only after OFFER_AFTER_UNCHANGED asks in a row were approved unchanged.
export function allowanceOffer(input: {
  readonly role: Role;
  readonly routine: AllowanceRoutine & { readonly member: string };
  readonly allowance?: StandingAllowance;
  readonly tally?: OfferTally;
  readonly now: number;
  readonly roster?: Roster;
}): OfferAnswer {
  if (input.role !== "owner") return { offer: false, why: "not_owner" };
  const { allowance } = input;
  if (allowance !== undefined && allowance.revokedAt === undefined) return { offer: false, why: "already_allowed" };
  const grant = grantAllowance({ id: "offer-check", routine: input.routine, role: "owner", grantedBy: "owner", now: input.now });
  if (!grant.ok) {
    if (grant.refused === "not_a_reply_routine" || grant.refused === "not_a_night_window") return { offer: false, why: grant.refused };
    // Anything else (a zone that is not one, a time that is not one) is not offered: an offer that cannot be granted is none.
    return { offer: false, why: "not_a_night_window" };
  }
  const replies = powersOf(input.routine.member, input.roster ?? DEFAULT_ROSTER)
    .some((c) => c.access === "write" && c.kind === "reply");
  if (!replies) return { offer: false, why: "not_a_reply_member" };
  const tally = input.tally ?? EMPTY_TALLY;
  const rested = Math.max(tally.declinedAt ?? Number.NEGATIVE_INFINITY, allowance?.revokedAt ?? Number.NEGATIVE_INFINITY);
  if (input.now - rested < OFFER_REST_MS) return { offer: false, why: "resting" };
  if (tally.approved.length < OFFER_AFTER_UNCHANGED) return { offer: false, why: "too_few" };
  return { offer: true };
}

/// A tally as it was stored, or the empty one for anything else: ids are short strings, the time a finite number.
export function tallyOf(value: unknown): OfferTally {
  if (typeof value !== "object" || value === null) return EMPTY_TALLY;
  const v = value as Record<string, unknown>;
  const ids = (list: unknown) => (Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && x !== "" &&
    x.length <= 128).slice(-OFFER_SEEN_LIMIT) : []);
  const declinedAt = typeof v.declinedAt === "number" && Number.isFinite(v.declinedAt) ? v.declinedAt : undefined;
  return { approved: ids(v.approved), seen: ids(v.seen), ...(declinedAt === undefined ? {} : { declinedAt }) };
}
