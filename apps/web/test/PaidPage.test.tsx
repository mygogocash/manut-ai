import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { stubApi } from "./helpers";

// The page Stripe sends a shop's owner back to after paying (paid/PaidPage.tsx; the `success_url` of every payment link in
// apps/api/src/stripe-payments.ts). It thanks them, asks the API nothing and never says the payment is recorded, which
// only Stripe's confirmation to the API does, nor that the visitor paid, since anyone can open it by hand (Qodo's review
// of 2 Dec 2026).

describe("the page after paying on Stripe", () => {
  it("thanks the owner from its own path, asks the API nothing, and claims nothing it cannot know", () => {
    window.history.replaceState(null, "", "/paid");
    // Every call on this stand-in rejects as unexpected, so a page that asked anything would show an error.
    render(<App setup={{ api: stubApi({}), mode: "live" }} />);
    expect(screen.getByRole("heading", { level: 1, name: "Thank you" })).toBeTruthy();
    expect(screen.getByText(
      "If you have just paid on Stripe's page, there is nothing more to do here. Manut AI records the payment as soon as Stripe confirms it.",
    )).toBeTruthy();
    expect(screen.getByText("You can close this page.")).toBeTruthy();
    expect(document.title).toBe("Thank you");
    expect(document.body.textContent).not.toMatch(/\byou paid\b|recorded|received|confirmed/i);
    expect(screen.queryByRole("link")).toBeNull();
    window.history.replaceState(null, "", "/");
  });
});
