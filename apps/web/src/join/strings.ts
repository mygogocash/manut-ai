import { linkLocale, type LinkLocale } from "../ui/locale";
import { signInEn, type SignInStrings } from "../signin/strings.en";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

export type { SignInStrings };

/// Every word on the join page, in one table, as the owner's pages keep theirs (approve/strings.ts): one table for each
/// language (strings.th.ts, .ja.ts, .ko.ts and .zh.ts beside this one), all of this type. Sentences that hold a name or a number are functions, because Thai puts them in a different
/// place. Copy rules from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The
/// sign-in words are the canvas's ("States: sign-in, files and forms"), and the invite's are its people board's, without
/// the names the page cannot know: the API names the shop and its owner only after a signed-in accept, and never the
/// account an invite is for. The endings and the checking state are the redesign's (docs/design/redesign/flows/weblinks.md,
/// "Join link"), in the code's own words where they say what the flow says.

export type JoinStrings = SignInStrings & {
  /// The tab's title while the page asks for the address and the code. Each ending has its own (its heading).
  documentTitle: string;
  practiceMode: string;

  inviteTitle: string;
  inviteBody: string;

  offTitle: string;
  offBody: string;

  signedInAs: (email: string) => string;
  /// The card the page shows while the invite is being answered: it never goes blank.
  checking: string;
  sessionEnded: string;
  joinFailedTitle: string;
  joinFailed: string;
  tryAgain: string;

  joinedTag: string;
  joinedTitle: (shop: string) => string;
  joinedBody: (owner: string) => string;
  nextTitle: string;
  nextBody: (email: string, shop: string) => string;
  joinedHint: string;
  /// The owner's web app (`/app/`), where a helper can carry on from this phone or computer.
  continueInBrowser: string;

  /// The wrong account's heading. Who is signed in is a line of its own under it (`signedInAs`), so a heading stays one
  /// short sentence.
  wrongEmailTitle: (shop: string) => string;
  wrongEmailHint: (owner: string) => string;
  wrongLineTitle: (shop: string) => string;
  wrongLineHint: (owner: string) => string;
  switchAccount: string;

  expiredTitle: string;
  expiredBody: string;
  revokedTitle: string;
  revokedBody: string;
  usedTitle: string;
  usedBody: string;
  openManut: string;
  /// The shop already has its three helpers (item 237i), so the invite cannot be used now; it stays as it was.
  fullTitle: string;
  fullBody: string;
  unknownTitle: string;
  unknownBody: string;
};

export const en: JoinStrings = {
  ...signInEn,
  documentTitle: "Join a workspace",
  practiceMode: "Practice mode. This page uses sample data and sends no email.",

  inviteTitle: "You've been invited to help with a workspace on Manut AI",
  inviteBody: "Sign in with the email address the invite was sent to. Then you'll see whose workspace it is.",

  offTitle: "Joining by email isn't on yet",
  offBody: "Manut AI can't sign you in with an email code yet, so this invite can't be used today. Ask the workspace's owner to try again later.",

  signedInAs: (email) => `Signed in as ${email}`,
  checking: "Checking your link…",
  sessionEnded: "Your sign-in ended before you joined. Sign in again.",
  joinFailedTitle: "Couldn't check this link",
  joinFailed: "We could not confirm whether you joined. Check your connection and try again.",
  tryAgain: "Try again",

  joinedTag: "Joined",
  joinedTitle: (shop) => `You've joined ${shop}.`,
  joinedBody: (owner) =>
    `${owner} invited you to help. You can approve messages and replies to customers. Money, public posts and everything else still wait for ${owner}.`,
  nextTitle: "What comes next",
  nextBody: (email, shop) => `Open Manut AI on a Mac and sign in with ${email}. ${shop} is listed there, ready to open.`,
  joinedHint: "This page has signed you out, so you can close it.",
  continueInBrowser: "Continue in the browser",

  wrongEmailTitle: (shop) => `This invite to ${shop} is for another email address`,
  wrongEmailHint: (owner) => `Sign in with the address ${owner} sent the invite to, or ask ${owner} for a new one.`,
  wrongLineTitle: (shop) => `This invite to ${shop} is for a LINE account`,
  wrongLineHint: (owner) => `Manut AI can't sign you in with LINE yet. Ask ${owner} to invite your email address instead.`,
  switchAccount: "Switch account",

  expiredTitle: "This invite has expired",
  expiredBody: "Ask the workspace's owner for a new one. Invites work for 7 days.",
  revokedTitle: "This invite was cancelled",
  revokedBody: "The workspace's owner cancelled it. Ask them for a new one if you still need it.",
  usedTitle: "This invite has already been used",
  usedBody:
    "Each invite works once. If you joined with it, open Manut AI on a Mac and sign in with that email. If not, ask the workspace's owner for a new one.",
  openManut: "Open Manut AI",
  fullTitle: "This workspace already has 3 helpers",
  fullBody: "A workspace can have up to 3 helpers. Ask the workspace's owner to remove one, then open this link again.",
  unknownTitle: "This invite link does not work",
  unknownBody: "It may be cut short or changed. Ask the workspace's owner to send it again.",
};

const TABLES: Record<LinkLocale, JoinStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function joinStrings(locale: LinkLocale = linkLocale()): JoinStrings {
  return TABLES[locale];
}
