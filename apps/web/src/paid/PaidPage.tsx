import { LinkCard, LinkPage } from "../ui/link";
import { linkLocale } from "../ui/locale";
import { paidStrings } from "./strings";

/// Where Stripe sends a shop's owner after they pay on Stripe's page: the `success_url` of every payment link
/// (apps/api/src/stripe-payments.ts; docs/pilot-api.md, "Stripe payment links"). It thanks them and says what happens
/// next, and nothing else, as one card (item 331, docs/design/redesign/flows/weblinks.md): the mark, one heading and two
/// short lines. It reads no session, asks the API nothing and claims nothing it cannot know: Stripe's webhook records a
/// payment, never this page being opened, so opening it by hand changes nothing. It has no button and no link for the same
/// reason: there is nothing it can do for a visitor it knows nothing about.
export function PaidPage() {
  const locale = linkLocale();
  const s = paidStrings(locale);
  return (
    <LinkPage title={s.documentTitle} locale={locale}>
      <LinkCard title={s.title}>
        <p>{s.body}</p>
        <p className="hint">{s.close}</p>
      </LinkCard>
    </LinkPage>
  );
}
