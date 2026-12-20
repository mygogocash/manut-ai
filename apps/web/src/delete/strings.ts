import { linkLocale, type LinkLocale } from "../ui/locale";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

/// Every word on the owner's deletion page, in one table, as the approval page keeps its own: one table for each language, all
/// of this type. Sentences that hold a name or a number are functions, because Thai puts them in a different place. Copy
/// rules from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The page never says
/// "maybe" about deletion: it says what is deleted, what is not, and that it cannot be undone. The typed name, the buttons'
/// words and the error are the redesign's (docs/design/redesign/flows/weblinks.md, "Confirm a delete from a link").

export type DeleteStrings = {
  /// For dates written by Intl, such as "24 November".
  locale: string;
  documentTitle: string;
  practiceMode: string;
  loading: string;

  kindTag: string;
  title: (shop: string) => string;
  intro: string;
  operatorIntro: string;
  unknownIntro: string;
  whatGoes: string;
  goesDetails: string;
  goesMessages: (count: number) => string;
  goesReplies: (count: number) => string;
  goesPayments: (count: number) => string;
  goesLine: string;
  cantUndo: string;
  /// The workspace's name, typed before Delete forever turns on, and what the field says while it has not been.
  nameLabel: string;
  typeToEnable: string;
  nameMatches: string;
  /// The page cannot ask Manut AI while the phone is offline, so both answers wait. It says only that the phone is offline and
  /// what to do: a Delete forever whose answer never came back may have landed, so a line about what was or was not deleted
  /// could be false.
  offline: string;
  deleteAll: string;
  deleting: string;
  keep: string;
  keeping: string;
  expiresHint: (when: string) => string;
  whenToday: (clock: string) => string;
  whenTomorrow: (clock: string) => string;
  whenOn: (clock: string, date: string) => string;
  /// A Delete forever or a Keep it that got no answer, once the request was read again and still waits. One line for both,
  /// and it says only that the answer could not be confirmed: never that the data was or was not deleted, not even "not
  /// yet", and not "nothing was removed" after a Keep it either. The call may still be on its way, the line stays on screen
  /// after the deletion runs, a deletion cannot be undone, and an earlier lost Delete forever can run after a later Keep it
  /// fails too (the first valid decision wins and an earlier call is not cancelled). Pressing again is safe, since the
  /// backend settles a decision once.
  decisionFailed: string;
  decisionUnclear: string;

  deletingTitle: (shop: string) => string;
  deletingHint: string;
  deletedTag: string;
  deletedTitle: (shop: string) => string;
  deletedBody: string;
  answeredAt: (clock: string) => string;
  keptTag: string;
  keptTitle: string;
  keptHint: string;
  operatorKeptHint: string;
  expiredTag: string;
  expiredTitle: string;
  expiredTitle24: string;
  unknownExpiredTitle: string;
  expiredHint: string;
  operatorExpiredHint: string;
  unknownExpiredHint: string;
  alreadyAnswered: (clock: string | null) => string;

  linkExpiredTitle: string;
  linkExpiredBody: string;
  ownerLinkExpiredBody24: string;
  ownerLinkExpiredBodyUnknown: string;
  operatorLinkExpiredBody: string;
  operatorLinkExpiredBodyUnknown: string;
  unknownLinkExpiredBody24: string;
  unknownLinkExpiredBody: string;
  linkInvalidTitle: string;
  /// A link that never worked, or one this backend holds no confirmation for. Nothing can have been deleted through
  /// either, so these words may say so (the approval link's do not: a link taken back with the owner's LINE link answers
  /// the same way after it sent a reply).
  linkInvalidBody: string;
  loadErrorTitle: string;
  loadErrorBody: string;
  tryAgain: string;
};

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

export const en: DeleteStrings = {
  locale: "en-GB",
  documentTitle: "Delete your workspace's data",
  practiceMode: "Practice mode. This page uses sample data and deletes nothing real.",
  loading: "Loading the request",

  kindTag: "Delete data",
  title: (shop) => `Delete everything Manut AI stores for ${shop}?`,
  intro: "You asked to delete your workspace's data. Nothing is deleted unless you say yes here.",
  operatorIntro: "The Manut AI team asked to delete your workspace's data. Nothing is deleted unless you say yes here.",
  unknownIntro: "A deletion of your workspace's data was requested. Nothing is deleted unless you say yes here.",
  whatGoes: "This deletes:",
  goesDetails: "Your workspace's details",
  goesMessages: (n) => count(n, "customer message", "customer messages"),
  goesReplies: (n) => count(n, "reply", "replies"),
  goesPayments: (n) => count(n, "payment record", "payment records"),
  goesLine: "The connection to your LINE account, so new messages stop arriving at Manut AI",
  cantUndo: "It can't be undone. Your chats in LINE itself are not touched.",
  nameLabel: "Type the workspace's name to confirm",
  typeToEnable: "Type the workspace's name to enable",
  nameMatches: "The name matches. Delete forever is on.",
  offline: "You're offline. Connect to answer.",
  deleteAll: "Delete forever",
  deleting: "Deleting",
  keep: "Keep it",
  keeping: "Keeping",
  expiresHint: (when) => `If you do not answer by ${when}, nothing is deleted.`,
  whenToday: (clock) => `${clock} today`,
  whenTomorrow: (clock) => `${clock} tomorrow`,
  whenOn: (clock, date) => `${clock} on ${date}`,
  decisionFailed: "Couldn't confirm your answer. Try again.",
  decisionUnclear: "We could not reach Manut AI to check your answer. Try again.",

  deletingTitle: (shop) => `Deleting ${shop}'s data…`,
  deletingHint: "You said yes. Manut AI finishes it even if you close this page.",
  deletedTag: "Deleted",
  deletedTitle: (shop) => `Done. ${shop}'s data is deleted.`,
  deletedBody:
    "Manut AI no longer stores your workspace's customer messages, replies or payments. Your chats in LINE itself are not touched.",
  answeredAt: (clock) => `Answered at ${clock}.`,
  keptTag: "Kept",
  keptTitle: "You kept your data. Nothing was deleted.",
  keptHint: "Your workspace is still there. You can close this page.",
  operatorKeptHint: "The Manut AI team can see your answer.",
  expiredTag: "Expired",
  expiredTitle: "Nobody answered in 1 hour, so nothing was deleted.",
  expiredTitle24: "Nobody answered in 24 hours, so nothing was deleted.",
  unknownExpiredTitle: "Nobody answered in time, so nothing was deleted.",
  expiredHint: "To delete your data, request a new link in Settings.",
  operatorExpiredHint: "To delete your data, ask the Manut AI team for a new link.",
  unknownExpiredHint: "To delete your data, request a new link in Settings or ask the Manut AI team.",
  alreadyAnswered: (clock) =>
    clock
      ? `This request was already answered at ${clock}, so your answer was not used.`
      : "This request was already answered, so your answer was not used.",

  linkExpiredTitle: "This link has expired",
  linkExpiredBody:
    "Links for deletes last 1 hour, and this one has run out. If you answered before then, your answer stands. To delete your data now, request a new link in Settings.",
  ownerLinkExpiredBody24:
    "This deletion link lasted 24 hours, and it has run out. If you answered before then, your answer stands. To delete your data now, request a new link in Settings.",
  ownerLinkExpiredBodyUnknown:
    "This link has run out. If you answered before then, your answer stands. To delete your data now, request a new link in Settings.",
  operatorLinkExpiredBody:
    "Links from the Manut AI team work for 24 hours, and this one has run out. If you answered before then, your answer stands. To delete your data now, ask the Manut AI team for a new link.",
  operatorLinkExpiredBodyUnknown:
    "This link has run out. If you answered before then, your answer stands. To delete your data now, ask the Manut AI team for a new link.",
  unknownLinkExpiredBody24:
    "This deletion link lasted 24 hours, and it has run out. If you answered before then, your answer stands. To delete your data now, request a new link in Settings or ask the Manut AI team.",
  unknownLinkExpiredBody:
    "This link has run out. If you answered before then, your answer stands. To delete your data now, request a new link in Settings or ask the Manut AI team.",
  linkInvalidTitle: "This link does not work",
  linkInvalidBody:
    "It may be cut short or changed. Open it again from the email or message it came in. Nothing was deleted from it.",
  loadErrorTitle: "Could not load this request",
  loadErrorBody: "Check your internet connection and try again.",
  tryAgain: "Try again",
};

const TABLES: Record<LinkLocale, DeleteStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function deleteStrings(locale: LinkLocale = linkLocale()): DeleteStrings {
  return TABLES[locale];
}
