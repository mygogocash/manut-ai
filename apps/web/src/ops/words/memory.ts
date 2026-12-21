import { MAX_FACTS, MAX_TEXT } from "@manut/shop-memory";
import { ApiError, type FactSource } from "../../api";
import { formatDate } from "../../format";
import { errorText } from "./errors";
import { isAuthError } from "./helpers";

/// The Memory page: what Buddy's team knows about one shop, laid out as the design canvas's "Customize: memory and
/// routines" board. The titles and labels are the board's own words. The operator acts for the owner, so the words that say
/// what an action does name the owner, and a fact is never shown again once it is forgotten.
export const memoryWords = {
  nav: "Memory",
  title: "Memory",
  intro: (owner: string) =>
    `What Manut's team knows about this workspace, and where each fact came from. Correct or forget a fact only when ${owner} asks you to. What a customer said is not used until ${owner} says it is true, and is not shown in this console.`,
  /// Stands where a fact is when a customer said it. The console does not hold the words or the chat (`withoutCustomerWords`), so the
  /// row says what it is and has no Correct, Forget or It's true: an operator cannot relay the owner's say over words they cannot read.
  customerFact: (confirmed: boolean, owner: string) =>
    confirmed
      ? `Something a customer said, which ${owner} said is true. Its words are not shown in this console.`
      : `Something a customer said, waiting for ${owner}. Its words are not shown in this console.`,
  /// The same, for what a customer said that the team keeps but does not use (item 378): its reason says why under it.
  customerNotUsed: "Something a customer said. Its words are not shown in this console.",
  /// Stands where the words are of any other fact the team keeps but does not use (item 378). The console does not hold them
  /// (`withoutNotUsedWords`): they look like they hold a password or a PIN, a card number or a full ID number, and are the owner's
  /// to see. Where it came from and the reason are under it, and its Forget is relayed by the fact's id.
  notUsedHidden: "A fact the team keeps. Its words are not shown in this console.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading what the team knows",
  noShops: "No workspaces yet.",
  unavailable: "The API could not read what the team knows. Try again.",

  // The board's groups: each band has its title, and a note on what its rows are
  knownTitle: "What your team knows",
  sourceLabel: "Where it came from",
  knownEmpty: "Nothing yet. Tell Manut something to remember below.",
  waitingTitle: "Waiting for your OK",
  waitingNote: "Not used until you confirm",
  /// The group's one name for a list or a screen reader: the band's two parts as the plan writes them.
  waitingLabel: "Waiting for your OK: not used until you confirm",
  /// Facts the team keeps but does not use for their words (item 378: kept before memory refused words that look like a password
  /// or a PIN, a card number or a full ID number), whatever their state, each with the reason and Forget.
  notUsedTitle: "Kept, not used",
  notUsedNote: "Each one says why",
  notUsedLabel: "Kept, not used: each one says why",
  tellTitle: "Tell Manut something to remember",

  // One fact
  corrected: "Corrected",
  notConfirmed: "Not confirmed",
  confirm: "It's true",
  correct: "Correct",
  forget: "Forget",
  correctLabel: "Corrected words",
  saveCorrection: "Save correction",
  saving: "Saving",
  cancel: "Cancel",
  forgetAsk: (owner: string) =>
    `Forget this fact? The team stops using it and will not learn it again unless ${owner} says it again.`,
  /// The same question of a fact the team already does not use (item 378), which it cannot stop using. It says to tell the rest
  /// again without the private part: "unless the owner says it again" would promise what item 364 refuses.
  forgetAskNotUsed: (owner: string) =>
    `Forget this fact? The team already doesn't use it, and forgetting removes it for good. If the team still needs the rest, ${owner} can tell it again without the password or number.`,
  /// The same question when the reason is one this console does not know, which cannot say what the words hold, so it names no
  /// password or number (`forgetAskNotUsedText`).
  forgetAskNotUsedOther: "Forget this fact? The team already doesn't use it, and forgetting removes it for good.",
  forgetYes: "Yes, forget it",
  forgetNo: "Keep it",
  forgottenNote: (n: number) =>
    n === 1
      ? "1 text was forgotten. Only a fingerprint of it is kept, so the team does not learn it again."
      : `${n.toLocaleString("en-US")} texts were forgotten. Only a fingerprint of each is kept, so the team does not learn them again.`,

  // Telling the team something new
  tellHelp: (n: number) =>
    `${n.toLocaleString("en-US")} of ${MAX_TEXT} characters. The team uses it as soon as you save it.`,
  remember: "Remember",

  // What an action did, and why one did not
  remembered: "Remembered.",
  confirmed: "Confirmed.",
  correctedDone: "Corrected.",
  forgotten: "Forgotten.",
  alreadyKnown: "The team already knows this: a fact says the same.",
  full: `The team already holds ${MAX_FACTS} facts. Forget one to make room.`,
  invalidText: `Write between 1 and ${MAX_TEXT} characters.`,
  // Words given that look like they hold a password, a card number or a full ID number (item 364): the kind of thing they
  // looked like, never the words, and that these words are not kept.
  looksLikePassword:
    "That looks like it holds a password or a PIN, so the team won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the password or PIN out.",
  looksLikeCardNumber:
    "That looks like it holds a card number, so the team won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the card number out.",
  looksLikeIdNumber:
    "That looks like it holds a full ID number, so the team won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the ID number out.",
  // The same, of a fact kept before item 364 that "It's true" would let the team use: it is still kept, so these never say it
  // is not, and they say how to remove it.
  looksLikePasswordKept:
    "That fact looks like it holds a password or a PIN. The team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell the team again without the password or PIN if it's needed.",
  looksLikeCardNumberKept:
    "That fact looks like it holds a card number. The team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell the team again without the card number if it's needed.",
  looksLikeIdNumberKept:
    "That fact looks like it holds a full ID number. The team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell the team again without the ID number if it's needed.",
  // Why a fact kept before item 364 is not used (item 378), said under it: what its words look like they hold, and that the team
  // keeps it but does not use it. These say what and why, never what to do, since what a customer said has no Forget here; the
  // row's Forget says that. `notUsedOther` is a reason this console does not know, which still never says the fact is used.
  notUsedTag: "Not used",
  notUsedPassword:
    "It looks like it holds a password or a PIN. The team still keeps it but doesn't use it, because what it uses can end up in its answers to anyone.",
  notUsedCardNumber:
    "It looks like it holds a card number. The team still keeps it but doesn't use it, because what it uses can end up in its answers to anyone.",
  notUsedIdNumber:
    "It looks like it holds a full ID number. The team still keeps it but doesn't use it, because what it uses can end up in its answers to anyone.",
  notUsedOther: "The team still keeps it but doesn't use it, for a reason this console can't show.",
  gone: "That fact is already gone. The list was refreshed.",
  saveUnavailable: "The API could not read or save what the team knows. Try again.",
} as const;

const UNKNOWN_SOURCE = "From somewhere this console does not know yet";

/// A fact's source as the board says it: "From your price list, 3 November", "Learned from 12 of your edits", "From the
/// last 90 days of orders", "From your cost sheet in Google Sheets". It never fails on what it cannot read: a date that is not one is left out, and a kind
/// this console does not know yet is shown as it is.
export function factSourceText(source: FactSource, ownerName: string): string {
  if (typeof source !== "object" || source === null) return UNKNOWN_SOURCE;
  switch (source.kind) {
    case "owner":
      return `Told to the team by ${ownerName}`;
    case "document": {
      const date = new Date(source.date);
      return Number.isNaN(date.getTime()) ? `From ${source.name}` : `From ${source.name}, ${formatDate(date.toISOString())}`;
    }
    case "edits":
      return `Learned from ${source.count} of your edits`;
    case "orders":
      return source.days === 1 ? "From the last day of orders" : `From the last ${source.days} days of orders`;
    case "connection": {
      const detail = source.detail.trim();
      return detail ? `From your ${detail} in ${source.name}` : `From ${source.name}`;
    }
    // The chat is never said: it identifies the customer, and the console does not hold it (`withoutCustomerWords`).
    case "customer":
      return "A customer said it";
    default: {
      const kind: unknown = (source as { kind?: unknown }).kind;
      return typeof kind === "string" && kind ? `From ${kind}` : UNKNOWN_SOURCE;
    }
  }
}

/// Why the team keeps a fact but does not use it (item 378), from the API's `notUsed`: the kind of thing its words look like they
/// hold, never the words, and for a reason this console does not know, only that it is kept and not used.
export function notUsedText(reason: string): string {
  switch (reason) {
    case "looks_like_password":
      return memoryWords.notUsedPassword;
    case "looks_like_card_number":
      return memoryWords.notUsedCardNumber;
    case "looks_like_id_number":
      return memoryWords.notUsedIdNumber;
    default:
      return memoryWords.notUsedOther;
  }
}

/// Forget's question of a fact the team keeps but does not use (item 378), from the API's `notUsed`: it says to tell the rest again
/// without the password or number only of a reason this console knows, and for any other it says only that the fact is not used
/// and that forgetting removes it.
export function forgetAskNotUsedText(reason: string, owner: string): string {
  return notUsedText(reason) === memoryWords.notUsedOther ? memoryWords.forgetAskNotUsedOther : memoryWords.forgetAskNotUsed(owner);
}

/// What the API said to a change in the team's memory that changed nothing: its own refusals in the board's words, and
/// the console's usual words for the rest.
export function memoryErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "already_known":
        return memoryWords.alreadyKnown;
      case "full":
        return memoryWords.full;
      case "invalid_text":
        return memoryWords.invalidText;
      case "looks_like_password":
        return memoryWords.looksLikePassword;
      case "looks_like_card_number":
        return memoryWords.looksLikeCardNumber;
      case "looks_like_id_number":
        return memoryWords.looksLikeIdNumber;
      case "not_found":
        return memoryWords.gone;
      case "memory_unavailable":
        return memoryWords.saveUnavailable;
    }
  }
  return errorText(error);
}

/// What the API said to "It's true" that changed nothing. A fact kept before item 364 whose words look private is refused
/// for them and is still kept, so that is said in words that never say it is not; the rest as `memoryErrorText`.
export function confirmErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "looks_like_password":
        return memoryWords.looksLikePasswordKept;
      case "looks_like_card_number":
        return memoryWords.looksLikeCardNumberKept;
      case "looks_like_id_number":
        return memoryWords.looksLikeIdNumberKept;
    }
  }
  return memoryErrorText(error);
}
