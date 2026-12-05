import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError } from "../src/api";
import { ApprovePage } from "../src/approve/ApprovePage";
import { DeletePage } from "../src/delete/DeletePage";
import { DEMO_OPEN_TOKENS } from "../src/open/demo";
import { OpenPage } from "../src/open/OpenPage";
import { DEMO_RECEIPT_TOKENS } from "../src/receipt/demo";
import { ReceiptPage } from "../src/receipt/ReceiptPage";
import { renderWithApi, sampleDeletionView, sampleView, stubApi } from "./helpers";

/// Every button an owner can press on a phone is at least 44px tall. The Playwright specs in apps/web/e2e measure that
/// in a browser for every state they open; this reads the markup of each state that offers a button, so a new button
/// without the size fails here at once, whether or not a browser spec opens its state. (The first one it caught: the
/// "Try again" of a request that cannot be loaded, 34px tall on both pages.)
const pressed = () =>
  screen.getAllByRole("button").map((button) => [button.textContent, (button as HTMLElement).style.minHeight]);

describe("the buttons on the owner's two pages are 44px tall in every state that offers one", () => {
  it("the approval page asks for Approve or No", async () => {
    renderWithApi(<ApprovePage token="t" />, stubApi({ getApproval: () => Promise.resolve(sampleView()) }));
    await screen.findByRole("button", { name: "Approve" });
    expect(pressed()).toEqual([["Approve", "44px"], ["Not now", "44px"]]);
  });

  it("the approval page asks for the one-time permission", async () => {
    renderWithApi(
      <ApprovePage token="t" />,
      stubApi({ getApproval: () => Promise.resolve(sampleView({ needsConsent: true })) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByRole("button", { name: "Allow and send this reply" });
    expect(pressed()).toEqual([["Allow and send this reply", "44px"], ["Not now", "44px"]]);
  });

  it("the approval page cannot load the request", async () => {
    renderWithApi(<ApprovePage token="t" />, stubApi({ getApproval: () => Promise.reject(new ApiError(0, "network")) }));
    await screen.findByRole("button", { name: "Try again" });
    expect(pressed()).toEqual([["Try again", "44px"]]);
  });

  it("the deletion page asks to delete forever or keep the data", async () => {
    renderWithApi(<DeletePage token="t" />, stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()) }));
    await screen.findByRole("button", { name: "Delete forever" });
    // Delete forever is off until the name is typed, and is as tall as ever.
    expect(pressed()).toEqual([["Delete forever", "44px"], ["Keep it", "44px"]]);
  });

  it("the deletion page cannot load the request", async () => {
    renderWithApi(<DeletePage token="t" />, stubApi({ getDeletion: () => Promise.reject(new ApiError(0, "network")) }));
    await screen.findByRole("button", { name: "Try again" });
    expect(pressed()).toEqual([["Try again", "44px"]]);
  });

  it("the receipt page offers Download PDF, and Try again when it cannot be loaded", async () => {
    const paid = renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.paid} />, stubApi({}), "fake");
    await screen.findByRole("button", { name: "Download PDF" });
    expect(pressed()).toEqual([["Download PDF", "44px"]]);
    paid.unmount();
    renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.error} />, stubApi({}), "fake");
    await screen.findByRole("button", { name: "Try again" });
    expect(pressed()).toEqual([["Try again", "44px"]]);
  });

  it("the receipt page's sign-in and the hand-off page's ways on are links as tall as a button", async () => {
    const link = () => screen.getAllByRole("link").map((a) => [a.textContent, (a as HTMLElement).style.minHeight]);
    const receipt = renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.signedOut} />, stubApi({}), "fake");
    await screen.findByRole("link", { name: "Sign in" });
    expect(link()).toEqual([["Sign in", "44px"]]);
    receipt.unmount();
    renderWithApi(<OpenPage token={DEMO_OPEN_TOKENS.chat} />, stubApi({}), "fake");
    expect(link()).toEqual([["Use the browser instead", "44px"]]);
  });
});
