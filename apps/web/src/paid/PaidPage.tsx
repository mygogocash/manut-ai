import { useEffect } from "react";
import { BrandMark, useColorScheme } from "../ui/marks";
import { paidStrings } from "./strings";

/// Where Stripe sends a shop's owner after they pay on Stripe's page: the `success_url` of every payment link
/// (apps/api/src/stripe-payments.ts; docs/pilot-api.md, "Stripe payment links"). It thanks them and says what happens
/// next, and nothing else. It reads no session, asks the API nothing and claims nothing it cannot know: Stripe's webhook
/// records a payment, never this page being opened, so opening it by hand changes nothing.
export function PaidPage() {
  const s = paidStrings();
  const scheme = useColorScheme();

  useEffect(() => {
    document.title = s.documentTitle;
  }, [s]);

  return (
    <div className="r" data-t={scheme} style={{ minHeight: "100vh" }}>
      <main className="col" style={{ maxWidth: 560, padding: "24px 16px 40px" }}>
        <header style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrandMark />
          <span style={{ fontWeight: 600 }}>{s.brand}</span>
        </header>
        <h1 className="big">{s.title}</h1>
        <p style={{ margin: 0 }}>{s.body}</p>
        <p className="hint" style={{ margin: 0 }}>
          {s.close}
        </p>
      </main>
    </div>
  );
}
