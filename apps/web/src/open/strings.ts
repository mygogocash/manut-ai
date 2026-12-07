import { linkLocale, type LinkLocale } from "../ui/locale";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

/// Every word on the hand-off page, in one table for each language (strings.th.ts, .ja.ts, .ko.ts and .zh.ts beside this
/// one), all of this type (the other link pages keep theirs the same way). Copy rules from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The words are
/// the flow's (docs/design/redesign/flows/weblinks.md, "Open in the web app"): one message for a chat that does not exist and
/// one the visitor may not see, so the page never confirms that something is there.

export type OpenStrings = {
  practiceMode: string;
  /// The tab's title while the app is being opened: it names what is opening (a chat), as the flow asks, and never the chat's
  /// title, since the visitor may not be allowed to see it (item 331b).
  tabOpeningChat: string;
  tabMissing: string;
  tabMac: string;
  openingTitle: string;
  ifNothing: string;
  useBrowser: string;
  missingTitle: string;
  missingBody: string;
  goToChats: string;
  macTitle: string;
  macBody: string;
};

const en: OpenStrings = {
  practiceMode: "Practice mode. This page uses sample data and opens nothing.",
  tabOpeningChat: "Opening a chat in Manut AI",
  tabMissing: "Can't open this",
  tabMac: "Open on your Mac",
  openingTitle: "Opening Manut AI…",
  ifNothing: "If nothing happens:",
  useBrowser: "Use the browser instead",
  missingTitle: "Can't open this",
  missingBody: "This chat doesn't exist or you can't see it.",
  goToChats: "Go to my chats",
  macTitle: "Open on your Mac",
  macBody: "Terminals and local files live on your Mac, so the browser cannot show them.",
};

const TABLES: Record<LinkLocale, OpenStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function openStrings(locale: LinkLocale = linkLocale()): OpenStrings {
  return TABLES[locale];
}
