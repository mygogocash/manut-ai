import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeApi, DEMO_JOIN_TOKENS } from "../src/api/fake";
import { App } from "../src/App";
import { ApprovePage } from "../src/approve/ApprovePage";
import { ownerStrings } from "../src/approve/strings";
import { DeletePage } from "../src/delete/DeletePage";
import { deleteStrings } from "../src/delete/strings";
import { joinStrings } from "../src/join/strings";
import { DEMO_OPEN_TOKENS } from "../src/open/demo";
import { OpenPage } from "../src/open/OpenPage";
import { openStrings } from "../src/open/strings";
import { paidStrings } from "../src/paid/strings";
import { DEMO_RECEIPT_TOKENS } from "../src/receipt/demo";
import { ReceiptPage } from "../src/receipt/ReceiptPage";
import { receiptStrings } from "../src/receipt/strings";
import { LINK_LANG_TAG, LINK_LOCALES, type LinkLocale } from "../src/ui/locale";
import { renderWithApi, sampleDeletionView, sampleView, stubApi } from "./helpers";

// The link pages follow the language of the browser that opens them (item 331, ui/locale.ts): a visitor has no sign-in and no
// setting to keep a choice in. Each page here is opened in each other language, to see that it reads its own table and not
// another page's or the English one, that the page's language is set for a screen reader, and that what is the shop's own
// stays as it was written: a customer's words, the reply, a shop's name, a domain, a chat's title and a time.

const OTHER_LANGUAGES = LINK_LOCALES.filter((locale): locale is Exclude<LinkLocale, "en"> => locale !== "en");

/// The language a browser is set to, for the test that follows.
function speak(locale: LinkLocale): void {
  vi.spyOn(navigator, "languages", "get").mockReturnValue([locale]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(OTHER_LANGUAGES)("a visitor whose browser is set to %s", (locale) => {
  it("sees the approval in that language, with the customer's words and the reply left as they were written", async () => {
    speak(locale);
    const s = ownerStrings(locale);
    const view = sampleView();
    renderWithApi(<ApprovePage token="tok_abc" />, stubApi({ getApproval: () => Promise.resolve(view) }));
    expect(await screen.findByRole("button", { name: s.approve })).toBeTruthy();
    expect(screen.getByRole("button", { name: s.no })).toBeTruthy();
    expect(screen.getByText(s.customerWrote(view.customerName))).toBeTruthy();
    expect(screen.getByTestId("reply-text").textContent).toBe(view.replyText);
    expect(screen.getByText(view.customerMessage).getAttribute("lang")).toBe("th");
    // The title is set in a passive effect, which can run just after the content is in the page.
    await waitFor(() => expect(document.title).toBe(s.documentTitle));
    expect(document.documentElement.lang).toBe(LINK_LANG_TAG[locale]);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("sees the deletion in that language, with the typed shop name still the shop's own", async () => {
    speak(locale);
    const s = deleteStrings(locale);
    renderWithApi(<DeletePage token="del_abc" />, stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()) }));
    const card = await screen.findByRole("article", { name: s.title("Northlight Studio") });
    expect(within(card).getByText(s.goesMessages(7))).toBeTruthy();
    expect(screen.getByRole("button", { name: s.deleteAll })).toBeTruthy();
    expect(screen.getByRole("button", { name: s.keep })).toBeTruthy();
    expect(screen.getByLabelText(s.nameLabel)).toBeTruthy();
    expect(document.documentElement.lang).toBe(LINK_LANG_TAG[locale]);
  });

  it("sees the invitation in that language, and the sign-in steps under it", async () => {
    speak(locale);
    const s = joinStrings(locale);
    window.history.replaceState(null, "", `/join/${DEMO_JOIN_TOKENS.joined}`);
    render(<App setup={{ api: createFakeApi(), mode: "fake" }} />);
    expect(await screen.findByRole("heading", { level: 1, name: s.inviteTitle })).toBeTruthy();
    expect(screen.getByLabelText(s.emailLabel)).toBeTruthy();
    expect(screen.getByRole("button", { name: s.sendCode })).toBeTruthy();
    expect(screen.getByRole("note").textContent).toBe(s.practiceMode);
    expect(document.documentElement.lang).toBe(LINK_LANG_TAG[locale]);
  });

  it("sees the page after paying on Stripe in that language", () => {
    speak(locale);
    const s = paidStrings(locale);
    window.history.replaceState(null, "", "/paid");
    render(<App setup={{ api: stubApi({}), mode: "live" }} />);
    expect(screen.getByRole("heading", { level: 1, name: s.title })).toBeTruthy();
    expect(screen.getByText(s.body)).toBeTruthy();
    expect(screen.getByText(s.close)).toBeTruthy();
    expect(document.title).toBe(s.documentTitle);
    expect(document.documentElement.lang).toBe(LINK_LANG_TAG[locale]);
  });

  it("sees the hand-off in that language, with a title that says a chat is opening and never which (item 331b)", () => {
    speak(locale);
    const s = openStrings(locale);
    renderWithApi(<OpenPage token={DEMO_OPEN_TOKENS.chat} />, stubApi({}), "fake");
    expect(screen.getByRole("article", { name: s.openingTitle })).toBeTruthy();
    expect(screen.getByRole("link", { name: s.useBrowser }).getAttribute("href")).toBe("/app/");
    expect(document.title).toBe(s.tabOpeningChat);
    expect(document.title).toContain("Manut AI");
    expect(document.documentElement.lang).toBe(LINK_LANG_TAG[locale]);
  });

  it("sees one message for a chat that is not there or not theirs, in that language", () => {
    speak(locale);
    const s = openStrings(locale);
    renderWithApi(<OpenPage token={DEMO_OPEN_TOKENS.missing} />, stubApi({}), "fake");
    const card = screen.getByRole("article", { name: s.missingTitle });
    expect(within(card).getByText(s.missingBody)).toBeTruthy();
    expect(screen.getByRole("link", { name: s.goToChats })).toBeTruthy();
  });

  it("sees the receipt in that language, with the amounts, the domain and the approver's name as they are", async () => {
    speak(locale);
    const s = receiptStrings(locale);
    renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.paid} />, stubApi({}), "fake");
    const card = await screen.findByRole("article", { name: s.title });
    const table = screen.getByRole("table", { name: s.tableLabel });
    const rows = within(table)
      .getAllByRole("row")
      .map((row) => [...row.children].map((cell) => cell.textContent ?? ""));
    expect(rows).toEqual([
      [s.domainLine("baandang.co", 1), "฿349.00"],
      [s.vatLine, "฿22.83"],
      [s.totalLine, "฿349.00"],
    ]);
    expect(within(card).getByText(s.tagPaid, { selector: ".tag" })).toBeTruthy();
    expect(card.textContent).toContain("14:05");
    expect(card.textContent).toContain("Fon");
    expect(screen.getByRole("button", { name: s.download })).toBeTruthy();
    expect(document.documentElement.lang).toBe(LINK_LANG_TAG[locale]);
  });
});

describe("the dates on a receipt, in the shop's own calendar and each language's way of writing one", () => {
  async function receiptNote(token: string): Promise<string> {
    renderWithApi(<ReceiptPage token={token} />, stubApi({}), "fake");
    await screen.findByRole("table");
    return screen.getByRole("table").parentElement?.textContent ?? "";
  }

  it("writes the Thai date with the Gregorian year, as the canvas does, and never 2569", async () => {
    speak("th");
    const text = await receiptNote(DEMO_RECEIPT_TOKENS.paid);
    expect(text).toContain("ชำระเมื่อ 4 ธ.ค. 2026 14:05 · อนุมัติโดย Fon");
    expect(text).not.toContain("2569");
  });

  it("says a refund's day and month only, when it is in the year of the payment, in every language", async () => {
    for (const locale of ["en", "th", "ja", "ko", "zh"] as const) {
      speak(locale);
      const s = receiptStrings(locale);
      const view = renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.refunded} />, stubApi({}), "fake");
      const table = await screen.findByRole("table", { name: s.tableLabel });
      const refund = within(table).getAllByRole("row")[1]?.children[0]?.textContent ?? "";
      expect(refund, locale).toContain(s.refundedLine("").trim());
      expect(refund, locale).not.toContain("2026");
      expect(refund, locale).toMatch(/5/);
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  it("says the year of a refund that comes in another year than the payment, in every language", async () => {
    for (const locale of ["en", "th", "ja", "ko", "zh"] as const) {
      speak(locale);
      const s = receiptStrings(locale);
      const view = renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.refundedNextYear} />, stubApi({}), "fake");
      const table = await screen.findByRole("table", { name: s.tableLabel });
      const refund = within(table).getAllByRole("row")[1]?.children[0]?.textContent ?? "";
      expect(refund, locale).toContain("2027");
      expect(refund, locale).not.toContain("2569");
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  it("writes the English one as it always has", async () => {
    speak("en");
    renderWithApi(<ReceiptPage token={DEMO_RECEIPT_TOKENS.refundedNextYear} />, stubApi({}), "fake");
    const table = await screen.findByRole("table", { name: "What was paid for" });
    expect(within(table).getAllByRole("row")[1]?.children[0]?.textContent).toBe("Refunded 3 Jan 2027");
  });
});
