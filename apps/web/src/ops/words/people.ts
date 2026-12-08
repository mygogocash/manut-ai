import type { ApprovalKind } from "@manut/approval-core";
import { ApiError, type HelperRemoval, type Identity } from "../../api";
import { formatClock, formatDate, formatWeekdayDate } from "../../format";
import { errorText } from "./errors";
import { countOf, isAuthError, listOf } from "./helpers";

/// A request's short name as a tag, by approval-core's kind. Typed to hold a name for every kind, so a kind added there
/// cannot be left without one.
const KIND_TAGS = {
  message: "Message",
  reply: "Reply",
  money: "Money",
  public_post: "Public post",
  payment_confirmation: "Payment confirmation",
  command: "Command",
} as const satisfies Record<ApprovalKind, string>;

/// The People page: who can use Manut AI for one shop, laid out from the design canvas's "Settings: people" and "States:
/// people and roles" boards, whose own words it keeps wherever the pilot can say them. The operator acts on the owner's word,
/// and since the owner's own routes (docs/several-shops.md, slice 4) the owner can change the list too, from the account linked
/// as theirs, so the words say which of the two can, name the owner, and say what a helper may and may not approve. What each
/// role may approve is read from approval-core's `mayDecide`, and only named here. Sentences that hold a name or a date are
/// functions.
export const peopleWords = {
  nav: "People",
  title: "People",
  /// Whether the owner can change the list themselves is whether an account is linked as theirs (`owner.account` of the people
  /// list): the API lets the linked account invite, cancel, remove and set cover as an operator does, and nothing else can.
  intro: (owner: string, linked: boolean) =>
    linked
      ? `Who can use Manut AI for this workspace. ${owner} can invite, cancel, remove and set cover from their own sign-in too, so a change may be theirs. Make a change here when ${owner} asks you to.`
      : `Who can use Manut AI for this workspace. ${owner} has no account linked yet, so only an operator can change this list. Make a change here when ${owner} asks you to.`,
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading people",
  noShops: "No workspaces yet.",
  unavailable: "The API could not read this workspace's people. Try again.",
  saveUnavailable: "The API could not read or save this workspace's people. Check the list, then try again.",
  /// The API names the setting an invite's link needs: where the web app lives, or the secret that signs the link.
  notConfigured: (setting?: string) =>
    `The API cannot make invite links: ${setting ? `its setting ${setting}` : "one of its link settings"} is missing or cannot be read. Ask whoever deploys the API to fix it, then try again.`,

  // Who can use Manut AI
  whoTitle: (shop: string) => `Who can use Manut AI for ${shop}`,
  listLabel: (shop: string) => `${shop}'s people`,
  count: (people: number, invited: number) =>
    `${people} ${people === 1 ? "person" : "people"}${invited > 0 ? `, ${invited} invited` : ""}`,
  ownerRole: "Owner",
  helperRole: "Helper",
  invitedTag: "Invited",
  expiredTag: "Expired",
  coveringTag: "Covering",
  ownerCan: "Approves everything: messages and replies, money and public posts.",
  helperCan: (owner: string) =>
    `Approves messages and replies to customers. Money and public posts stay with ${owner}.`,
  helperSince: (joinedAt: string) => `Helper since ${formatDate(joinedAt)}.`,
  devices: (n: number) =>
    n === 0 ? "Not signed in on any device." : `Signed in on ${n} ${n === 1 ? "device" : "devices"}.`,
  identityText: (identity: Identity) => (identity.kind === "email" ? identity.address : `LINE ID ${identity.id}`),
  noHelpers: (owner: string, shop: string) =>
    `No helpers yet. ${owner} is the only person who can use Manut AI for ${shop}. Invite a helper to let someone approve messages and replies.`,
  remove: "Remove",
  cancelInvite: "Cancel invite",
  copyLink: "Copy link",
  /// What a copy button says it copies, after "Copy link": a waiting invite's, or the one just made.
  copyInviteOf: (name: string) => `for ${name}'s invite`,
  copyNewInvite: "for the new invite",

  // The owner's account (docs/several-shops.md): linked by a one-use code the owner reads out from their app. The operator checks
  // the code came from the owner; the API only knows it names an account that was signed in a moment ago.
  ownerLinked: (linkedAt: string) => `Linked to the owner's account on ${formatDate(linkedAt)}`,
  ownerNotLinked: "Not linked to an account yet",
  linkTitle: "Link the owner's account",
  codeLabel: "Link code",
  codeHelp:
    "8 letters and numbers, as the owner's app shows them: like K7M4-X9RQ. Capitals or small letters, with or without the dash.",
  /// How an operator confirms a code is not settled by the owner yet (docs/decisions.md): until it is, the page says where a code
  /// may be taken from.
  codeTake: "Take the code only from the owner, on a call or in the workspace's own chat.",
  link: "Link",
  linking: "Linking",
  linked: (owner: string, shop: string) => `Linked. ${shop} now shows in ${owner}'s app.`,
  unlink: "Unlink",
  unlinkTitle: (owner: string) => `Unlink ${owner}'s account?`,
  unlinkEffect: (owner: string) => `${owner}'s app will be signed out of this workspace on every device.`,
  unlinkNote: (owner: string) => `${owner} can link the account again later with a new code.`,
  unlinkYes: (owner: string) => `Unlink ${owner}'s account`,
  unlinkNo: "Keep the link",
  unlinking: "Unlinking",
  /// What the API's own answer says it did: how many sessions of the account ended with the link.
  unlinked: (sessionsEnded: number) => `Unlinked. ${countOf(sessionsEnded, "session", "sessions")} ended.`,

  // Removing a helper asks once more, in the board's own words
  removeTitle: (name: string) => `Remove ${name}?`,
  removeEffect: (name: string, shop: string) =>
    `${name} can no longer sign in to ${shop}. Requests ${name} was looking at go back to you.`,
  removeKept: (name: string) => `What ${name} approved stays in the activity log, with ${name}'s name.`,
  removeYes: (name: string) => `Remove ${name}`,
  removeNo: (name: string) => `Keep ${name}`,
  removing: "Removing",
  /// What the API's own answer says it did: it signed them out everywhere, and it may also have cancelled their invites and
  /// ended their cover, which is said only when it happened.
  removed: (name: string, result: HelperRemoval) => {
    const parts = [`${name} was removed and signed out on every device.`];
    const invites = result.invitesRevoked.length;
    if (invites > 0) parts.push(`${invites} pending ${invites === 1 ? "invite" : "invites"} for them ${invites === 1 ? "was" : "were"} cancelled.`);
    if (result.coverEnded) parts.push("Their cover has ended.");
    return parts.join(" ");
  },
  removedNote: (names: string[]) =>
    `Removed helpers: ${listOf(names)}. What they approved stays in the activity log, with their names.`,

  // Inviting a helper: nothing is sent, so the operator gets a link to send
  formTitle: "Invite a helper",
  nameLabel: "Name",
  nameHelp: "1 to 80 characters. A helper's name shows in the activity log.",
  badName: "Write a name of 1 to 80 characters.",
  contactLabel: "LINE ID or email",
  identityHelp:
    "A LINE ID, or an email address. Manut AI does not send the invite: you get a link to send yourself. It works once, for 7 days.",
  signInNote:
    "Signing in with LINE is not built yet, so an invite to a LINE ID cannot be opened until it is. An email invite opens only for someone whose Apple ID uses that email.",
  inviteCan: (name: string, owner: string) =>
    `${name || "A helper"} can approve messages and replies to customers. Money and public posts stay with ${owner}.`,
  makeLink: "Make invite link",
  makingLink: "Making the link",
  cancel: "Cancel",
  inviteReady: (name: string) => `The invite for ${name} is ready.`,
  linkLabel: "Invite link",
  sendYourself: "Send this link yourself; Manut AI does not send it.",
  done: "Done",
  inviteMade: (createdAt: string, expiresAt: string) =>
    `Invite made ${formatDate(createdAt)} at ${formatClock(createdAt)}. It works once, until ${formatWeekdayDate(expiresAt)} at ${formatClock(expiresAt)}.`,
  inviteRanOut: (expiresAt: string) =>
    `This invite ran out on ${formatWeekdayDate(expiresAt)} at ${formatClock(expiresAt)}. Invite again for a new link.`,
  noLink:
    "The API could not make this invite's link just now. Cancel the invite and make a new one, or ask whoever deploys the API to check its link settings.",
  inviteCancelled: (name: string) => `The invite for ${name} was cancelled.`,

  // What each role may approve, read from approval-core's rule
  rolesTitle: "What each role can approve",
  rolesNote: (owner: string) =>
    `A request a helper cannot approve waits for ${owner}, and the helper can pass it on with a note.`,
  columns: { what: "What", owner: "Owner", helper: "Helper" },
  yes: "Yes",
  no: "No",
  noAsks: (owner: string) => `No, asks ${owner}`,
  kindRow: {
    message: "Messages to customers",
    reply: "Replies to customers",
    money: "Money: refunds, discounts and payments",
    public_post: "Public posts",
    payment_confirmation: "Confirming that a payment arrived",
    command: "Commands the team asks to run",
  } satisfies Record<ApprovalKind, string>,
  kindTag: KIND_TAGS,
  /// A request's short name as a tag, or the kind as the API wrote it when this console does not know it yet.
  kindOf: (kind: string) => (Object.hasOwn(KIND_TAGS, kind) ? KIND_TAGS[kind as ApprovalKind] : kind),

  // While the owner is away
  coverTitle: "While you are away",
  coverNote: (owner: string) => `Money and public posts still wait for ${owner}.`,
  coverInForce: (helper: string, until: string) =>
    `You are away until ${formatWeekdayDate(until)}. ${helper} is covering messages.`,
  coverOver: (helper: string, until: string) =>
    `The cover for ${helper} ended on ${formatWeekdayDate(until)}. Nobody is covering now.`,
  noCover: (owner: string) =>
    `Nobody is covering. Choose a helper and a day to let them approve messages while ${owner} is away.`,
  needHelper: (owner: string) =>
    `Invite a helper first: cover needs someone to approve messages while ${owner} is away.`,
  helperLabel: "Helper who covers",
  untilLabel: "Away until",
  untilHelp: "Cover lasts to the end of that day.",
  setCover: "Set cover",
  settingCover: "Setting cover",
  endCover: "End cover",
  endingCover: "Ending cover",
  coverSet: (helper: string, until: string) => `${helper} covers messages until ${formatWeekdayDate(until)}.`,
  coverEnded: "The cover has ended.",

  // The notes helpers passed on
  notesTitle: "Notes helpers passed on",
  notesNote: (owner: string) => `${owner} still decides`,
  notesLabel: (shop: string) => `Notes passed on to ${shop}'s owner`,
  notePassedBy: (name: string) => `Passed on by ${name}`,
  noteWhen: (at: string) => `${formatDate(at)} at ${formatClock(at)}`,
  noteRequest: (requestId: string) => `request ${requestId}`,
  /// A note is often about what a customer asked for, so the console does not hold its words (`withoutNoteWords`): who passed it on,
  /// when and for which kind of request is all it keeps.
  notesHidden: "The words of a note are not shown in this console.",
  noNotes: (owner: string) =>
    `No notes yet. When a helper cannot approve a request, they can pass it to ${owner} with a note, and it shows here.`,

  // Who changed the list: the shop's audit log, read for the changes to its people. The people list itself does not say who made
  // a change, and the log does, for the owner's changes as well as an operator's (docs/pilot-api.md, "Audit log").
  changesTitle: "Who changed this list",
  changesNote: "Newest first",
  changesLabel: (shop: string) => `Changes to ${shop}'s list of people`,
  changesLoading: "Loading who changed the list",
  changesNone: "No change to the list is recorded yet.",
  /// The page reads the newest entries only, so when it found no change and the log goes back further, it does not say there was none.
  changesNoneNewest: (entries: number) =>
    `No change to the list in the newest ${entries.toLocaleString("en-US")} audit entries. The Audit page has older ones.`,
  changesMore: (shown: number) => `Showing the newest ${shown}. The Audit page has the rest.`,
  changesUnavailable: "The API could not read the audit log, so who changed the list is not shown. Press Refresh to try again.",
  changedByOwner: (owner: string) => `By ${owner}`,
  changedByOperator: "By an operator",
} as const;

/// What the API said to a change of the people that changed nothing: its own refusals in the page's words, and the console's
/// usual words for the rest. Each refusal that says the list moved on is followed by the page reading the list again.
export function peopleErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "already_invited":
        return "That account already has an invite waiting. Send its link, or cancel it first.";
      case "already_helper":
        return "That person is already a helper.";
      case "helper_limit":
        return "A workspace can have up to 3 helpers, and invites that wait count too. Remove a helper or cancel an invite first.";
      case "bad_identity":
        return "Write a LINE ID, or an email address like name@example.com.";
      case "invalid_request":
        return "Write a name of 1 to 80 characters, and a LINE ID or an email address.";
      case "unknown_invite":
        return "That invite is already gone. The list was refreshed.";
      case "not_pending":
        return "That invite was already used or cancelled, so it cannot be cancelled. The list was refreshed.";
      case "not_a_helper":
        return "That person is no longer a helper. The list was refreshed.";
      case "bad_date":
        return "Choose a day that has not passed yet.";
      case "people_unavailable":
        return peopleWords.saveUnavailable;
      case "not_configured":
        return peopleWords.notConfigured(error.setting);
    }
  }
  return errorText(error);
}

/// What the API said to linking or unlinking the owner's account that did not do it, in the page's words, and the console's usual
/// words for the rest. The same code can mean another thing on the other route (`invalid_request` is a bad code only when linking),
/// so the route says which words apply. A refusal that means the list moved on is followed by the page reading the list again.
export function ownerAccountErrorText(error: unknown, action: "link" | "unlink"): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    if (action === "link") {
      switch (error.code) {
        case "unknown_code":
          return "That code is not known or has run out. Ask the owner for a new one.";
        case "code_expired":
          return "That code has run out. A code works for 15 minutes. Ask the owner for a new one.";
        case "already_linked":
          return "This workspace is already linked to an account. Unlink it first.";
        case "invalid_request":
          return "Write the code the owner's app shows: 8 letters and numbers, like K7M4-X9RQ.";
        // The link was made, but the account's list of shops could not be written, so the shop is not on the owner's list yet.
        case "index_unavailable":
          return "The account is linked, but the owner's app cannot list the workspace yet. Ask the owner for a new code and link again to put it there.";
        // The code was used up first, so it may or may not have linked: the operator reads the list to see.
        case "shops_unavailable":
          return "The API could not link the account just now. Press Refresh to see whether it did, then try again with a new code from the owner.";
      }
    } else {
      switch (error.code) {
        case "not_linked":
          return "This workspace has no linked account now. The list was refreshed.";
        case "shops_unavailable":
          return peopleWords.saveUnavailable;
      }
    }
  }
  return errorText(error);
}
