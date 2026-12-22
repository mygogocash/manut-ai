import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { MAX_SPLIT_SATANG } from "@manut/format";
import { describe, expect, it, vi } from "vitest";
import { ApiProvider, type PilotApi } from "../src/api";
import { stubApi, renderWithApi } from "./helpers";
import { DEMO_RECEIPT_TOKENS, loadDemoReceipt } from "../src/receipt/demo";
import { announceSessionEnded } from "../src/app/sessionSignal";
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

// A live receipt (item 331j): the page reads `GET /v1/web/receipt` and keeps four states apart.
describe("a live receipt", () => {
  const WORKSPACE = "0123456789abcdef0123456789abcdef";
  const TOKEN = `${WORKSPACE}.sub-0abcdefgh-001-0a1b2c3d`;
  const RECEIPT = {
    reference: "sub-0abcdefgh-001-0a1b2c3d",
    item: "subscription",
    amountSatang: 49900,
    currency: "thb",
    paidAt: "2026-12-04T07:05:00Z",
    business: "Northlight Studio",
  };
  const renderLive = (webReceipt: PilotApi["webReceipt"], token = TOKEN) =>
    renderWithApi(<ReceiptPage token={token} />, stubApi({ webReceipt }), "live");

  it("draws the owner's receipt in whole satang with the workspace it is billed to and its reference, and offers no file", async () => {
    const webReceipt = vi.fn(async (_token: string) => ({ status: 200, body: { receipt: RECEIPT } }));
    renderLive(webReceipt);
    const card = await screen.findByRole("article", { name: "Receipt" });
    expect(webReceipt).toHaveBeenCalledWith(TOKEN);
    expect(rows()).toEqual([
      ["Manut AI subscription", "฿499.00"],
      ["VAT 7% (included)", "฿32.64"],
      ["Total", "฿499.00"],
    ]);
    expect(within(card).getByText("Paid", { selector: ".tag" })).toBeTruthy();
    expect(within(card).getByText("Paid 4 Dec 2026 14:05")).toBeTruthy();
    expect(within(card).getByText("Billed to Northlight Studio")).toBeTruthy();
    expect(within(card).getByText("Payment reference: sub-0abcdefgh-001-0a1b2c3d")).toBeTruthy();
    // No PDF is made for a live receipt, so none is offered, and nothing says one is coming.
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows loading while the read is out", () => {
    renderLive(() => new Promise(() => undefined));
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("article", { name: "Receipt" })).toBeNull();
  });

  it("says the same words for every refusal, and sends nothing for a token of the wrong shape", async () => {
    const refused = vi.fn(async (_token: string) => ({ status: 404, body: { error: "receipt_not_found" } }));
    const first = renderLive(refused);
    const card = await screen.findByRole("article", { name: "This receipt can't be opened" });
    const shown = card.textContent;
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(`/app/?next=%2Freceipt%2F${encodeURIComponent(TOKEN)}`);
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();

    for (const bad of ["", "nope", TOKEN.toUpperCase(), `${TOKEN}0`, TOKEN.replace(".", "-"), "demo-receipt"]) {
      const none = vi.fn(async (_token: string) => ({ status: 200, body: { receipt: RECEIPT } }));
      const view = renderLive(none, bad);
      expect((await screen.findByRole("article", { name: "This receipt can't be opened" })).textContent).toBe(shown);
      expect(none).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("keeps a failed read apart from not found, and reads again when asked", async () => {
    const webReceipt = vi.fn<PilotApi["webReceipt"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ status: 503, body: { error: "web_unavailable" } })
      // A 404 that is not the API's own refusal (an older API, a proxy) is a read that failed, not "not found".
      .mockResolvedValueOnce({ status: 404, body: { error: "not_found" } })
      .mockResolvedValue({ status: 200, body: { receipt: RECEIPT } });
    renderLive(webReceipt);
    for (let tried = 0; tried < 3; tried += 1) {
      expect(await screen.findByRole("heading", { level: 1, name: "Couldn't load this receipt." })).toBeTruthy();
      expect(screen.queryByText("This receipt can't be opened")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    }
    expect(await screen.findByRole("article", { name: "Receipt" })).toBeTruthy();
    expect(webReceipt).toHaveBeenCalledTimes(4);
  });

  it("treats an answer that is not exactly a receipt as a failed read, never a half-drawn card", async () => {
    for (const receipt of [
      { ...RECEIPT, amountSatang: 499.5 },
      { ...RECEIPT, amountSatang: -1 },
      // A paid card splits out its VAT, which takes 1 satang up to MAX_SPLIT_SATANG: zero and the limit plus one are refused
      // where they are read, never thrown while the card is drawn (CodeRabbit on #867).
      { ...RECEIPT, amountSatang: 0 },
      { ...RECEIPT, amountSatang: MAX_SPLIT_SATANG + 1 },
      { ...RECEIPT, amountSatang: Number.MAX_SAFE_INTEGER },
      { ...RECEIPT, amountSatang: "49900" },
      { ...RECEIPT, currency: "usd" },
      { ...RECEIPT, item: "domain" },
      { ...RECEIPT, business: "" },
      { ...RECEIPT, paidAt: "not a date" },
      null,
    ]) {
      const view = renderLive(async () => ({ status: 200, body: { receipt } }));
      expect(await screen.findByRole("heading", { level: 1, name: "Couldn't load this receipt." })).toBeTruthy();
      expect(screen.queryByRole("table")).toBeNull();
      view.unmount();
    }
  });

  // A receipt is private to the owner's session, so a sign-out in another tab takes the card off this one at once and asks for
  // a sign-in (CodeRabbit on #867).
  it("stops showing the receipt when another tab signs out", async () => {
    renderLive(async () => ({ status: 200, body: { receipt: RECEIPT } }));
    await screen.findByRole("article", { name: "Receipt" });
    announceSessionEnded();
    await waitFor(() => expect(screen.queryByRole("article", { name: "Receipt" })).toBeNull());
    expect(screen.queryByText("Billed to Northlight Studio")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(`/app/?next=%2Freceipt%2F${encodeURIComponent(TOKEN)}`);
  });

  it("drops a read that was still out when another tab signed out", async () => {
    let late: (answer: { status: number; body: unknown }) => void = () => undefined;
    renderLive(() => new Promise((resolve) => { late = resolve; }));
    announceSessionEnded();
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    await act(async () => {
      late({ status: 200, body: { receipt: RECEIPT } });
    });
    expect(screen.queryByRole("article", { name: "Receipt" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(signIn.isConnected).toBe(true);
  });

  it("drops an answer that lands after the person moved to another receipt", async () => {
    let late: (answer: { status: number; body: unknown }) => void = () => undefined;
    const other = `${WORKSPACE}.sub-0abcdefgh-002-0a1b2c3d`;
    const webReceipt = vi.fn((token: string) => token === TOKEN
      ? new Promise<{ status: number; body: unknown }>((resolve) => { late = resolve; })
      : Promise.resolve({ status: 200, body: { receipt: { ...RECEIPT, reference: "sub-0abcdefgh-002-0a1b2c3d", amountSatang: 12300 } } }));
    const view = renderLive(webReceipt);
    view.rerender(
      <ApiProvider value={{ api: stubApi({ webReceipt }), mode: "live" }}><ReceiptPage token={other} /></ApiProvider>,
    );
    expect(await screen.findByText("Payment reference: sub-0abcdefgh-002-0a1b2c3d")).toBeTruthy();
    await act(async () => {
      late({ status: 200, body: { receipt: RECEIPT } });
    });
    expect(screen.getByText("Payment reference: sub-0abcdefgh-002-0a1b2c3d")).toBeTruthy();
    expect(screen.queryByText("Payment reference: sub-0abcdefgh-001-0a1b2c3d")).toBeNull();
  });
});
