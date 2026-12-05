import { linkLocale, type LinkLocale } from "../ui/locale";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

/// Every word on the page Stripe sends a shop's owner back to after they pay for Manut AI (PaidPage.tsx), in one table, as
/// the other link pages keep theirs: one for each language (strings.th.ts, .ja.ts, .ko.ts and .zh.ts), all of this type. Copy rules from the
/// canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. It never says the payment is recorded:
/// only Stripe's confirmation to the API records it, and this page cannot know when that happens. Nor does it say the
/// visitor paid (Qodo's review of 2 Dec 2026): anyone can open the page by hand, and it reads no payment.

export type PaidStrings = {
  documentTitle: string;
  title: string;
  body: string;
  close: string;
};

const en: PaidStrings = {
  documentTitle: "Thank you",
  title: "Thank you",
  body: "If you have just paid on Stripe's page, there is nothing more to do here. Manut AI records the payment as soon as Stripe confirms it.",
  close: "You can close this page.",
};

const TABLES: Record<LinkLocale, PaidStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function paidStrings(locale: LinkLocale = linkLocale()): PaidStrings {
  return TABLES[locale];
}
