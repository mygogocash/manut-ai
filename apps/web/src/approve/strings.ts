import { linkLocale, type LinkLocale } from "../ui/locale";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

/// Every word on the owner's page, in one table: one table for each language (strings.th.ts, .ja.ts, .ko.ts and .zh.ts beside
/// this one), all of this type, so nothing else changes when a language is added. Sentences that hold a name are functions, because Thai puts the name in a different place.
/// Copy rules from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The error and the
/// offline line are the redesign's (docs/design/redesign/flows/weblinks.md, "Approve from a link").

export type OwnerStrings = {
  /// For dates written by Intl, such as "24 November".
  locale: string;
  /// The tab's title while the ask is open. Each ending has a title of its own below, which names no customer, because a tab's
  /// title is kept in the browser's history.
  documentTitle: string;
  practiceMode: string;
  loading: string;
  /// The page's tab titles for each ending.
  tabConsent: string;
  tabSending: string;
  tabSent: string;
  tabDeclined: string;
  tabExpired: string;
  /// The tab title for a request that ended because its team member was removed (item 373).
  tabWithdrawn: string;
  tabFailed: string;
  tabUnknown: string;
  /// The page cannot ask Manut AI while the phone is offline, so both answers wait. It says only that the phone is offline and
  /// what to do: a press whose answer never came back may have landed, so a line about what was or was not sent could be false.
  offline: string;
  /// A way into the owner's web app from an ending.
  openApp: string;

  kindLineReply: string;
  memberLine: (member: string, role: string) => string;
  consequence: (customer: string) => string;
  customerWrote: (customer: string) => string;
  replyLabel: (member: string) => string;
  approve: string;
  approving: string;
  no: string;
  declining: string;
  expiresHint: (when: string) => string;
  whenToday: (clock: string) => string;
  whenTomorrow: (clock: string) => string;
  whenOn: (clock: string, date: string) => string;
  /// An Approve or a No that got no answer, once the request was read again and still waits. One line for both, and it says
  /// only that the answer could not be confirmed: never that the reply was or was not sent, not even "not yet", and not
  /// "nothing was sent" after a No either. The call may still be on its way, the line stays on screen after the reply goes
  /// out, a reply cannot be taken back, and an earlier lost Approve can settle after a later No fails too (the first valid
  /// decision wins and an earlier call is not cancelled). Pressing again is safe, since the backend settles a decision once.
  decisionFailed: string;
  decisionUnclear: string;

  consentTitle: (shop: string) => string;
  consentIntro: (member: string, shop: string) => string;
  consentPoints: (shop: string) => string[];
  consentAllow: string;
  consentAllowing: string;
  consentNotNow: string;
  consentNeeded: string;
  consentFailed: string;

  sendingTag: string;
  sendingTitle: (customer: string) => string;
  sendingHint: string;
  sentTag: string;
  sentTitle: (member: string, customer: string) => string;
  sentLabel: string;
  answeredAt: (clock: string) => string;
  declinedTag: string;
  declinedTitle: (customer: string) => string;
  declinedHint: (member: string) => string;
  expiredTag: string;
  expiredTitle: (member: string, customer: string) => string;
  /// A request that ended because the owner removed its team member (item 373). Nothing was sent: a request ends this way
  /// only while it still waits, and its reply can never go once it has.
  withdrawnTag: string;
  withdrawnTitle: (member: string, customer: string) => string;
  failedTag: string;
  failedTitle: (customer: string) => string;
  failedHint: (member: string) => string;
  unknownTag: string;
  unknownTitle: string;
  alreadyAnswered: (clock: string | null) => string;
  nothingSentTwice: string;
  /// Over the ended card when the owner's press found the request already ended by its member's removal (item 373):
  /// nobody answered it, and the press changed nothing.
  endedBeforeAnswer: string;

  /// When one of the owner's helpers decided (docs/people.md): the canvas's "Approved by Mint at 19:42." under the
  /// outcome, and the outcome's own sentence with the helper in it instead of "You".
  approvedBy: (helper: string, clock: string | null) => string;
  declinedBy: (helper: string, clock: string | null) => string;
  helperDeclinedTitle: (helper: string, customer: string) => string;
  helperFailedTitle: (helper: string, customer: string) => string;
  alreadyAnsweredBy: (helper: string, approved: boolean, clock: string | null) => string;

  linkExpiredTitle: string;
  /// The API checks a link's expiry before it reads the request, so a request answered through this very link lands here
  /// too, a day later. The words claim nothing about what was sent.
  linkExpiredBody: string;
  linkInvalidTitle: string;
  /// A link that never worked, or one taken back with the owner's LINE link, which the API answers the same way. The words
  /// claim nothing about what was sent.
  linkInvalidBody: string;
  loadErrorTitle: string;
  loadErrorBody: string;
  tryAgain: string;
  /// Accessible confirmation and recipient verification cues (item #1152, UX B01).
  checkRecipient: (customer: string, kind: string) => string;
  twoStepConfirm: string;
  holdToConfirm: string;
  holdingLabel: string;
  releaseLabel: string;
  confirmSend: string;
  cancelConfirm: string;
  confirmCancelled: string;
  confirmDisarmed: string;
  armedAnnouncement: string;
  /// Status reconciliation and separate delivery stages (item #1153, UX B02).
  checkStatus: string;
  checkingStatus: string;
  stageAccepted: string;
  stageDelivered: string;
};

/// "a customer" opens a sentence as "A customer". Thai has no capitals, so only the English table uses it.
function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const en: OwnerStrings = {
  locale: "en-GB",
  documentTitle: "Approve a reply",
  practiceMode: "Practice mode. This page uses sample data and sends nothing.",
  loading: "Loading the request",
  tabConsent: "Allow Manut AI to send",
  tabSending: "Sending the reply",
  tabSent: "Reply sent",
  tabDeclined: "Reply declined",
  tabExpired: "Request expired",
  tabWithdrawn: "Request ended",
  tabFailed: "Reply not sent",
  tabUnknown: "Not sure it was sent",
  offline: "You're offline. Connect to answer.",
  openApp: "Open the app",

  kindLineReply: "LINE reply",
  memberLine: (member, role) => `${member}, ${role}`,
  consequence: (customer) => `Sends a reply to ${customer} on LINE. It can't be unsent.`,
  customerWrote: (customer) => `${cap(customer)} wrote`,
  replyLabel: (member) => `${member}'s reply, exactly as it will be sent`,
  approve: "Approve",
  approving: "Approving",
  no: "Not now",
  declining: "Saying no",
  expiresHint: (when) => `If nobody answers by ${when}, nothing is sent.`,
  whenToday: (clock) => `${clock} today`,
  whenTomorrow: (clock) => `${clock} tomorrow`,
  whenOn: (clock, date) => `${clock} on ${date}`,
  decisionFailed: "Couldn't confirm your answer. Try again.",
  decisionUnclear: "We could not reach Manut AI to check your answer. Try again.",

  consentTitle: (shop) => `Allow Manut AI to send messages for ${shop} on LINE`,
  consentIntro: (member, shop) =>
    `${member} writes replies to ${shop}'s customers. Before the first one goes out, Manut AI needs your permission to send messages from your LINE account.`,
  consentPoints: (shop) => [
    `Only replies you approve are sent, from ${shop}'s LINE account.`,
    "Each link shows one reply and stops working after 24 hours.",
    "You give this permission once. To take it back, tell the Manut AI team.",
  ],
  consentAllow: "Allow and send this reply",
  consentAllowing: "Allowing",
  consentNotNow: "Not now",
  consentNeeded: "Manut AI needs your permission before it can send this reply.",
  consentFailed: "Your permission did not get through. Nothing was sent. Try again.",

  sendingTag: "Sending",
  sendingTitle: (customer) => `Approved. Sending the reply to ${customer}.`,
  sendingHint: "This page updates by itself. You can close it and the reply is still sent.",
  sentTag: "Sent",
  sentTitle: (member, customer) => `Approved. ${member} sent the reply to ${customer}.`,
  sentLabel: "What was sent",
  answeredAt: (clock) => `Answered at ${clock}.`,
  declinedTag: "Declined",
  declinedTitle: (customer) => `You said no. Nothing was sent to ${customer}.`,
  declinedHint: (member) => `${member} can see your answer.`,
  expiredTag: "Expired",
  expiredTitle: (member, customer) =>
    `${member} asked to send a reply to ${customer}. Nobody answered in 24 hours, so nothing was sent.`,
  withdrawnTag: "Ended",
  withdrawnTitle: (member, customer) =>
    `${member} was removed from the team, so this request ended. Nothing was sent to ${customer}.`,
  failedTag: "Failed",
  failedTitle: (customer) => `You approved, but LINE did not accept the reply. Nothing was sent to ${customer}.`,
  failedHint: (member) => `${member} can see that it failed.`,
  unknownTag: "Not sure",
  unknownTitle: "We are not sure it was sent. Do not send it again; we will check.",
  alreadyAnswered: (clock) =>
    clock
      ? `This request was already answered at ${clock}, so your answer was not used.`
      : "This request was already answered, so your answer was not used.",
  nothingSentTwice: "Nothing was sent twice.",
  endedBeforeAnswer: "This request had already ended, so your answer was not used.",

  approvedBy: (helper, clock) => (clock ? `Approved by ${helper} at ${clock}.` : `Approved by ${helper}.`),
  declinedBy: (helper, clock) => (clock ? `Declined by ${helper} at ${clock}.` : `Declined by ${helper}.`),
  helperDeclinedTitle: (helper, customer) => `${helper} said no. Nothing was sent to ${customer}.`,
  helperFailedTitle: (helper, customer) =>
    `${helper} approved, but LINE did not accept the reply. Nothing was sent to ${customer}.`,
  alreadyAnsweredBy: (helper, approved, clock) =>
    `${helper} ${approved ? "approved" : "declined"} this${clock ? ` at ${clock}` : ""}, so your answer was not used.`,

  linkExpiredTitle: "This link has expired",
  linkExpiredBody:
    "Links work for 24 hours, and this one has run out. If you answered before then, your answer stands. To answer now, ask the Manut AI team for a new link.",
  linkInvalidTitle: "This link does not work",
  linkInvalidBody: "It may be cut short or changed. Open it again from the LINE message.",
  loadErrorTitle: "Could not load this request",
  loadErrorBody: "Check your internet connection and try again.",
  tryAgain: "Try again",
  checkRecipient: (customer, kind) => `Check recipient before sending: ${customer} (${kind})`,
  twoStepConfirm: "Two-step confirm",
  holdToConfirm: "Hold to approve",
  holdingLabel: "Keep holding…",
  releaseLabel: "Release to approve",
  confirmSend: "Confirm and send",
  cancelConfirm: "Cancel",
  confirmCancelled: "Confirmation cancelled. Nothing was sent.",
  confirmDisarmed: "This reply changed. Review and confirm again.",
  armedAnnouncement: "Step 2 ready. Confirm and send, or press Escape to cancel.",
  checkStatus: "Check status",
  checkingStatus: "Checking status…",
  stageAccepted: "Accepted · Waiting for delivery · Read: not reported",
  stageDelivered: "Accepted · Delivered · Read: not reported",
};

const TABLES: Record<LinkLocale, OwnerStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function ownerStrings(locale: LinkLocale = linkLocale()): OwnerStrings {
  return TABLES[locale];
}
