// What the card of an ask of Manut or a team member says, as data only (item 380b, docs/decisions/380b-approval-card.md): which asks
// have that card, the message a yes would send, and what the main button does, in words. Nothing here answers an ask.
//
// A coding agent's ask (a lane's, Manut's own computer) keeps its own buttons, order and words: answerButtons.ts.
import { APPROVAL_KINDS } from "@manut/approval-core";
import { formatMoney } from "@manut/format";
import { t, type Key } from "../../i18n";
import { revealHidden, showCommand } from "../../lib/secrets";
import type { ApprovalItem } from "../../state/store";

const KINDS: ReadonlySet<string> = new Set(APPROVAL_KINDS);
/** The kinds whose act is to send words to someone. */
const SENDS: ReadonlySet<string> = new Set(["reply", "message"]);

/** Whether an ask is Manut's or a team member's: it carries the words it would send, or a kind approval-core names. One that names the
 *  step of an agent (`tool`) or starts on its plan is the agent's, whatever else it says, and one of a kind this build does not know is
 *  left as it is. */
export function isTeamAsk(item: ApprovalItem): boolean {
  if (item.tool || item.plan) return false;
  return item.words !== undefined || KINDS.has(item.approvalKind ?? "");
}

/** The exact words a yes would send, or null when the ask holds none of its own: never cut out of its sentence. An ask read whole (a
 *  browser write, the books) is its sentence, and a payment, a post or a command sends no message. */
export function messageOf(item: ApprovalItem): string | null {
  if (item.whole) return null;
  const words = item.words ?? (SENDS.has(item.approvalKind ?? "") ? item.copyText : undefined);
  return words?.trim() ? words : null;
}

export interface ShownMessage {
  /** The words, with each character that does not show drawn as a mark. */
  readonly text: string;
  /** Something in it reads as a key or a password. It is not masked, since it would be sent: the card says so instead. */
  readonly key: boolean;
  /** It holds characters that do not show, or that reorder what does. */
  readonly hidden: boolean;
}

/** A message as the card draws it: exactly what would be sent, and what the person must know about it (item 121's two notes). */
export function shownMessage(words: string): ShownMessage {
  const text = revealHidden(words);
  const masked = showCommand(words);
  return { text, key: masked.unmasked || masked.text !== text, hidden: text !== words };
}

const ACT: Partial<Record<string, Key>> = { reply: "card.sendIt", message: "card.sendIt", public_post: "card.postIt" };

/** What the main button does, in words: Send it, Post it, or Pay with the exact sum when the ask carries one. An ask with words and no
 *  kind sends them. Where the ask does not say what its act is the button keeps "Approve", so it is never false: money without a sum can
 *  be a refund or a changed order (approval-core's `money`), a payment confirmation tells a customer that their payment arrived and pays
 *  nobody, and a command changes the workspace's own records. */
export function actText(item: ApprovalItem): string {
  if (item.approvalKind === "money" && item.amountSatang !== undefined) return t("card.payAmount", { amount: formatMoney(item.amountSatang, { always: true }) });
  return t(item.approvalKind === undefined ? "card.sendIt" : (ACT[item.approvalKind] ?? "card.allowOnce"));
}

/** What kind of act an ask is, in a word or two ("Customer reply"), as its review names it and as Home's list does for one with no title of its
 *  own (item 382c). Null where the ask does not say. */
export function kindText(item: Pick<ApprovalItem, "approvalKind" | "words">): string | null {
  switch (item.approvalKind) {
    case "reply":
    case "message":
      return t("card.review.sourceReply");
    case "money":
    case "payment_confirmation":
      return t("card.review.sourceMoney");
    case "public_post":
      return t("card.review.sourcePost");
    default:
      return item.words !== undefined ? t("card.review.sourceReply") : null;
  }
}

/** Whether a yes to this ask reaches someone else: it sends, posts or pays, or tells a customer that their payment arrived. The button that
 *  does it, the card's act or Save and send in its editor, then has the one colour that means yes (item 380c, cards.css
 *  `.card-btn.yes`). Every kind approval-core names does but a command, which changes the workspace's own records. */
export const goesOut = (item: ApprovalItem): boolean => isTeamAsk(item) && item.approvalKind !== "command";

/** Thai script. It leaves out the baht sign, which stands in the same block: an English message that names a sum is still English. */
const THAI = /\p{Script=Thai}/u;

/** The language of a message a screen reader must be told of: Thai words in an app shown in another language. */
export const langOf = (text: string): "th" | undefined => (THAI.test(text) ? "th" : undefined);
