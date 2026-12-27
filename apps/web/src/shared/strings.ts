import { linkLocale, type LinkLocale } from "../ui/locale";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

/// Every word on a shared chat's page (gap-share-chat; docs/design/redesign/flows/account.md, "Sharing a chat or an artifact"),
/// in one table for each language (strings.th.ts, .ja.ts, .ko.ts and .zh.ts beside this one), as the other link pages keep
/// theirs. Copy rules from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. A link that
/// does not exist and one that never did are one card, so the page never confirms that a key was real.

export type SharedStrings = {
  /// The BCP 47 tag dates are written with.
  locale: string;
  practiceMode: string;
  loading: string;
  /// The tab's title for a chat that opened: its own title, and what kind of page this is.
  tab: (title: string) => string;
  tag: string;
  readOnly: string;
  until: (date: string) => string;
  cut: string;
  owner: string;
  buddy: string;
  gaveTo: (who: string) => string;
  file: (name: string) => string;
  offTitle: string;
  offBody: string;
  expiredTitle: string;
  expiredBody: string;
  missingTitle: string;
  missingBody: string;
  errorTitle: string;
  errorBody: string;
  retry: string;
  retrying: string;
};

const en: SharedStrings = {
  locale: "en-GB",
  practiceMode: "Practice mode. This page uses sample data.",
  loading: "Loading the shared chat",
  tab: (title) => `${title} · Shared chat`,
  tag: "Shared chat",
  readOnly: "A copy of this chat, shared to read. Nothing here can be changed or answered.",
  until: (date) => `Shared until ${date}`,
  cut: "Only the newest messages are shown.",
  owner: "Workspace owner",
  buddy: "Manut",
  gaveTo: (who) => `Manut gave this to ${who}`,
  file: (name) => `File: ${name}`,
  offTitle: "This link was switched off",
  offBody: "The person who shared this chat stopped sharing it.",
  expiredTitle: "This link has expired",
  expiredBody: "A shared chat can be opened for 7 days.",
  missingTitle: "Can't open this",
  missingBody: "This link doesn't work. Check that it was copied whole.",
  errorTitle: "Couldn't load this chat",
  errorBody: "Check your connection and try again.",
  retry: "Try again",
  retrying: "Trying again…",
};

const TABLES: Record<LinkLocale, SharedStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function sharedStrings(locale: LinkLocale = linkLocale()): SharedStrings {
  return TABLES[locale];
}
