/// A leaf module, so the stores can name the owner's session without importing people.ts (which reaches pilot.ts and from
/// there the stores): item rfc2. Moved out of people.ts as it was.

/// Who a decision or a change names when the shop's own session makes it, as `owner-link` names the owner's link
/// (pilot.ts). An owner session names the account linked to the shop instead (docs/several-shops.md).
export const OWNER_SESSION = "owner-session";
