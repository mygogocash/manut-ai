// A shop's approvals as `/app/` reads them. The reading moved to the shared package (packages/mobile-ui/src/cloud/asks.ts,
// item 341e), so the phone's Manut tab reads a request by the same rules; `/app/` keeps importing it from here.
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
