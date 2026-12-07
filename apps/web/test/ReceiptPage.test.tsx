import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { stubApi, renderWithApi } from "./helpers";
import { DEMO_RECEIPT_TOKENS, loadDemoReceipt } from "../src/receipt/demo";
import { ReceiptPage } from "../src/receipt/ReceiptPage";
import { receiptStrings } from "../src/receipt/strings";

// The receipt page (item 331, docs/design/redesign/flows/weblinks.md, "A payment's receipt page"): a practice page, drawn only
// for sample data. Money is whole satang and shows two decimals every time; the lines are a table with a total row.

function renderReceipt(token: string) {
  return renderWithApi(<ReceiptPage token={token} />, stubApi({}), "fake");
}

/// The table's rows as [what, amount] pairs.
function rows(): string[][] {
  const table = screen.getByRole("table", { name: "What was paid for" });
  return within(table)
    .getAllByRole("row")
    .map((row) => [...row.children].map((cell) => cell.textContent ?? ""));
}

describe("a paid receipt", () => {
  it("shows what was bought, the amount with two decimals, the VAT in it, and the total, as one card", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.paid);
    const card = await screen.findByRole("article", { name: "Receipt" });
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    // The VAT is the 7 percent in a price that already has it, in whole satang: 34900 satang is 32617 before VAT and 2283 of it.
    expect(rows()).toEqual([
      ["baandang.co · 1 year", "฿349.00"],
      ["VAT 7% (included)", "฿22.83"],
      ["Total", "฿349.00"],
    ]);
    expect(within(card).getByText("Paid 4 Dec 2026 14:05 · approved by Fon")).toBeTruthy();
    expect(within(card).getByText("Paid", { selector: ".tag" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();
    // The title is set in a passive effect, which can run just after the content is in the page.
    await waitFor(() => expect(document.title).toBe("Receipt"));
  });

  it("reads the lines as a table with row headers and a total row, for a screen reader", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.paid);
    await screen.findByRole("article");
    const table = screen.getByRole("table", { name: "What was paid for" });
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual([
      "baandang.co · 1 year",
      "VAT 7% (included)",
      "Total",
    ]);
    const total = table.querySelector("tfoot");
    expect(total?.textContent).toBe("Total฿349.00");
  });

  it("names nothing that was bought in the tab's title, which a browser keeps", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.paid);
    await screen.findByRole("article");
    // Wait for the real title first, or a not-yet-set one would pass for the wrong reason.
    await waitFor(() => expect(document.title).toBe("Receipt"));
    expect(document.title).not.toMatch(/baandang|349/);
  });

  it("makes no file in practice, and says so when Download PDF is pressed", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.paid);
    fireEvent.click(await screen.findByRole("button", { name: "Download PDF" }));
    expect(screen.getByRole("status").textContent).toBe("Practice mode: there is no file to download here.");
  });
});

describe("a receipt for a payment still settling", () => {
  it("says Pending in place of Paid, shows the one line, and offers no PDF yet", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.pending);
    const card = await screen.findByRole("article", { name: "Receipt" });
    expect(within(card).getByText("Pending", { selector: ".tag" })).toBeTruthy();
    expect(within(card).queryByText("Paid", { selector: ".tag" })).toBeNull();
    expect(rows()).toEqual([["baandang.co · 1 year", "฿349.00"]]);
    expect(within(card).getByText("The payment is still settling. The PDF is ready when it is final.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
    // Nothing is claimed that is not yet so: no VAT split, no total, no payment time.
    expect(card.textContent).not.toMatch(/VAT|Total|Paid 4 Dec|approved by/);
  });
});

describe("a refunded receipt", () => {
  it("keeps both lines, the charge and the refund, with the refund's amount below zero", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.refunded);
    const card = await screen.findByRole("article", { name: "Receipt" });
    expect(rows()).toEqual([
      ["baandang.co · 1 year", "฿349.00"],
      ["Refunded 5 Dec", "-฿349.00"],
    ]);
    expect(within(card).getByText("Refunded", { selector: ".tag" })).toBeTruthy();
    // It is final, so the PDF stays.
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();
  });
});

describe("a visitor with no right to a receipt", () => {
  it("sees only a sign-in, and the same card whether the receipt is not theirs or does not exist", async () => {
    const first = renderReceipt(DEMO_RECEIPT_TOKENS.signedOut);
    const card = await screen.findByRole("article", { name: "Sign in to see this receipt" });
    const shown = card.textContent;
    expect(within(card).getByText("Receipts are not public.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/app/?next=%2Freceipt%2Fdemo-receipt-signed-out");
    expect(screen.queryByRole("table")).toBeNull();
    expect(card.textContent).not.toMatch(/baandang|฿/);
    // The title is set in a passive effect, which can run just after the card is in the page.
    await waitFor(() => expect(document.title).toBe("Sign in to see this receipt"));
    first.unmount();

    renderReceipt("a-receipt-that-never-was");
    const other = await screen.findByRole("article", { name: "Sign in to see this receipt" });
    expect(other.textContent).toBe(shown);
  });

  it("does not take a name that an object inherits for a receipt", async () => {
    renderReceipt("constructor");
    expect(await screen.findByRole("article", { name: "Sign in to see this receipt" })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("a receipt that cannot be loaded", () => {
  it("says so, puts the focus on Try again, and asks again when it is pressed", async () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.error);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("heading", { level: 1, name: "Couldn't load this receipt." })).toBeTruthy();
    expect(document.activeElement).toBe(retry);
    await waitFor(() => expect(document.title).toBe("Couldn't load this receipt."));
    fireEvent.click(retry);
    // It goes back to loading, then fails the same way in practice.
    expect(screen.getByRole("status", { name: "" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
  });
});

describe("a receipt that is loading", () => {
  it("is the card's own shape, said aloud as loading, and stays so while nothing answers", () => {
    renderReceipt(DEMO_RECEIPT_TOKENS.loading);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Loading the receipt");
    expect(screen.queryByRole("article", { name: "Receipt" })).toBeNull();
  });
});

describe("the receipt's practice answers", () => {
  it("answers a sign-in for anything it does not know, and never a receipt", async () => {
    await expect(loadDemoReceipt("whatever")).resolves.toEqual({ kind: "signIn" });
    await expect(loadDemoReceipt("__proto__")).resolves.toEqual({ kind: "signIn" });
    await expect(loadDemoReceipt(DEMO_RECEIPT_TOKENS.error)).rejects.toThrow();
  });

  it("keeps every amount a whole number of satang, so none is a float", async () => {
    for (const token of [DEMO_RECEIPT_TOKENS.paid, DEMO_RECEIPT_TOKENS.pending, DEMO_RECEIPT_TOKENS.refunded]) {
      const outcome = await loadDemoReceipt(token);
      if (outcome.kind !== "receipt") throw new Error("a practice receipt was expected");
      expect(Number.isSafeInteger(outcome.receipt.totalSatang)).toBe(true);
    }
  });

  it("has a table of words with every function and string the page reads", () => {
    const s = receiptStrings("en");
    expect(s.domainLine("baandang.co", 2)).toBe("baandang.co · 2 years");
    expect(s.refundedLine("5 Dec")).toBe("Refunded 5 Dec");
  });
});
