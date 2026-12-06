// A shop's approvals as `/app/` reads them. The reading moved to the shared package (packages/mobile-ui/src/cloud/asks.ts,
// item 341e), so the phone's Manut tab reads a request by the same rules; `/app/` keeps importing it from here.
import type { Outcome } from "@manut/mobile-ui";
export {
  answerable,
  askId,
  choicesOf,
  decodeApprovals,
  detailOf,
  isAsk,
  optionFor,
  parseAskId,
  readDecision,
  readListing,
  type AskDetail,
  type Left,
  type Listing,
  type Outcome,
  type ShopApproval,
} from "@manut/mobile-ui";

/** Whether a decision's answer leaves the request settled. These outcomes leave it open, so its buttons stay and voice stays
 *  silent: nothing was read as taken or lost (`unclear`), the request was not offered or needs a step first, the feature is
 *  switched off, or the session ended. Every other answer means the request is no longer waiting on this person. */
export function outcomeSettles(outcome: Outcome | null | undefined): boolean {
  return outcome != null && outcome.kind !== "unclear" && outcome.kind !== "not_offered" && outcome.kind !== "consent_required" && outcome.kind !== "switched_off" && outcome.kind !== "session_ended";
}
