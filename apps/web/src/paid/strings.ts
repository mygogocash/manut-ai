/// Every word on the page Stripe sends a shop's owner back to after they pay for Manut AI (PaidPage.tsx), in one table, as
/// the other link pages keep theirs. English for now; a Thai table is a second object of the same type. Copy rules from the
/// canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. It never says the payment is recorded:
/// only Stripe's confirmation to the API records it, and this page cannot know when that happens.

export type PaidStrings = {
  documentTitle: string;
  brand: string;
  title: string;
  body: string;
  close: string;
};

const en: PaidStrings = {
  documentTitle: "Thank you",
  brand: "Manut AI",
  title: "Thank you",
  body: "You paid on Stripe's page. Manut AI records the payment as soon as Stripe confirms it, so there is nothing more to do here.",
  close: "You can close this page.",
};

export function paidStrings(): PaidStrings {
  return en;
}
