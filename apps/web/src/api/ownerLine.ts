import type { OwnerCard, ReplyAction } from "./types";

/// The rules of owner messages on LINE for practice mode and the console, the same as the API's
/// (`apps/api/src/owner-line-rules.ts` and `owner-line-store.ts`, and docs/pilot-api.md, "Owner messages on LINE"),
/// so the console shows in practice what it shows against the real backend. The two apps share no code, so a change
/// to a rule there is made here as well.

/// A link code is eight digits, works once, for 30 minutes.
export const LINK_CODE_DIGITS = 8;
export const LINK_CODE_TTL_MS = 30 * 60 * 1000;
/// Wrong codes one LINE user may send in an hour before no code from them is checked until the hour is over.
export const GUESS_LIMIT = 5;
export const GUESS_WINDOW_MS = 60 * 60 * 1000;
/// A card still being pushed after this was cut off, and may be pushed again.
export const CLAIM_LEASE_MS = 2 * 60 * 1000;

/// Thai digits (๐ to ๙) and full-width digits read as the ASCII digits they stand for.
function asciiDigits(text: string): string {
  return text.replace(/[๐-๙０-９]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0xff10 ? code - 0xff10 : code - 0x0e50);
  });
}

/// The code a message holds, as eight ASCII digits, or null for a message that is not a code. Spaces and hyphens are
/// ignored and nothing else may be in the message.
export function linkCodeAttempt(text: string): string | null {
  const plain = asciiDigits(text).replace(/[\s-]/g, "");
  return new RegExp(`^[0-9]{${LINK_CODE_DIGITS}}$`).test(plain) ? plain : null;
}

/// "1234 5678": two groups of four, easier to read aloud.
export function formatLinkCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

/// Whether the operator may push a reply's card: the reply still waits for the owner, and it has no card for the owner
/// linked now (none was tried, or the one tried was for an owner link that is gone), or its card may not have arrived
/// (refused, not answered, or cut off while being pushed). The API refuses the rest. Call it only while the owner is
/// linked: a card goes nowhere otherwise.
export function canRetryOwnerCard(card: OwnerCard | undefined, replyState: ReplyAction["state"], now: number): boolean {
  if (replyState !== "proposed") return false;
  if (!card) return true;
  if (card.state === "failed" || card.state === "unknown") return true;
  return card.state === "sending" && now - Date.parse(card.lastTriedAt) >= CLAIM_LEASE_MS;
}

/// Whether `card` is an older record of one reply's card than `than`. The API counts a reply's pushes in `attempts` (`claimCard`,
/// apps/api/src/owner-line-store.ts): each claim is the next attempt, the count never goes back (it goes on across owner links), and an
/// attempt keeps its number as it goes from `sending` to its outcome and no further. So fewer attempts is older, and of one attempt the
/// card still `sending` is older than the one that has its outcome. Two cards of one attempt that both have their outcome are one record,
/// and neither is older.
///
/// The console asks it both ways round. Refresh reads the list again while a send is on its way, so a read asked before the send
/// answered can come back after it, and so can a send's answer that was held up come after a read asked later; whichever card is the
/// older of the two is the one that does not speak for the row. It is asked of two cards the API showed, so a read that shows no card
/// has no answer here; the console's rule for that read is in `answerStands` (apps/web/src/ops/console/WaitingReplies.tsx).
export function isOlderCard(card: OwnerCard, than: OwnerCard): boolean {
  if (card.attempts !== than.attempts) return card.attempts < than.attempts;
  return card.state === "sending" && than.state !== "sending";
}
