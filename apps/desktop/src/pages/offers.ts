// The allowance offer on the Manut page (item 237p; docs/design/redesign/flows/approvals.md, "Standing allowances", and
// docs/decisions/237p-allowance-offer.md): after a reply routine's asks were approved unchanged five times in a row, a card at the top
// of Updates offers night replies for that routine, with Allow for this routine and Not now.
//
// The card grants nothing. Allow reads the routines again and, only while the same routine is still offered for the same workspace,
// opens Customize with row 237j's night-replies confirm open for it, whose Turn on is the one press that grants, by the same call as
// from Customize itself. Not now only records the decline. Whether a routine is offered is the runtime's word (`allowanceOffer`, from
// `@manut/member-grants`' offer.ts), which is never offered to a helper, for money, posts or deletes, or while night replies are on.
import type { RoutineRow } from "../runtime/routines";

/** The most offer cards shown at once; the others wait until one is answered. */
export const OFFERS_SHOWN = 3;

/** Whether a routine row is offered now: the runtime says so, and it is a routine the night-replies confirm can open for (allowable,
 *  with its window, and not already on). A row missing any of them is no offer, whatever the runtime said. */
export function isOffered(row: RoutineRow): boolean {
  return row.allowanceOffer && row.nightRepliesAllowable && row.nightReplies === null && row.nightWindow !== null;
}

/** The routines offered now, in the list's order, at most OFFERS_SHOWN. */
export function offersOf(rows: readonly RoutineRow[]): RoutineRow[] {
  return rows.filter(isOffered).slice(0, OFFERS_SHOWN);
}

export interface OfferCalls {
  routineList(opts?: { fresh?: boolean }): Promise<{ shop: string | null; routines: RoutineRow[] }>;
}

/** What Allow found when it read the routines again: still offered for the workspace the card was read for (`open`), or not (`gone`,
 *  with the routines as they now are), or a list for another workspace (`moved`), which says nothing about this card. */
export type OfferCheck =
  | { kind: "open"; row: RoutineRow }
  | { kind: "gone"; rows: RoutineRow[] }
  | { kind: "moved" };

/** Reads the routines again before the grant's confirm opens (rule 4: an offer read before an await is checked again after it). */
export async function checkOffer(calls: OfferCalls, shop: string | null, routine: string): Promise<OfferCheck> {
  // `fresh`: the offer may have been declined from another device, and a kept read, one offline or a snapshot a failed read fell back to
  // would say it is still open (CodeRabbit on #860). A read that cannot be made fails the check, and nothing opens.
  const listed = await calls.routineList({ fresh: true });
  if (listed.shop !== shop) return { kind: "moved" };
  const row = listed.routines.find((r) => r.id === routine);
  return row && isOffered(row) ? { kind: "open", row } : { kind: "gone", rows: listed.routines };
}
