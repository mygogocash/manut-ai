// @vitest-environment jsdom
// Chat routing guard tests (item 405):
// - Asking in team chat for money received opens Library (Artifacts) without calling the API/model.
// - Attaching any marketplace spreadsheet (.xlsx, .xlsm, .xls, or marketplace income CSV) in chat
//   NEVER reads the file bytes, NEVER calls `chat.attach`, NEVER calls `chat.send`, and routes to Library.
// - Coding chats (`agent:*`) are unaffected.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { createStore } from "../state/createStore";
import type { OutFile } from "../state/store";
import type { RuntimeAdapter } from "../runtime";
import {
  consumePendingMoneyReceivedSignal,
  isMarketplaceCsvContent,
  isMarketplaceSpreadsheetFile,
  isMoneyReceivedChatRequest,
} from "./chatRoute";

function spyBridge() {
  const calls: Array<{ op: string; params: unknown }> = [];
  const bridge: RuntimeAdapter = {
    async request(op: string, params: unknown) {
      calls.push({ op, params });
      return {} as never;
    },
    subscribe() {
      return () => {};
    },
    disconnect() {},
    isConnected() {
      return true;
    },
  } as unknown as RuntimeAdapter;
  return { bridge, calls };
}

beforeEach(() => {
  setLang("en");
  consumePendingMoneyReceivedSignal();
});

describe("chatRoute helpers", () => {
  it("detects marketplace spreadsheets and money received prompts in English and Thai", () => {
    expect(isMarketplaceSpreadsheetFile("shopee-income-2026-12.xlsx")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("macro.xlsm")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("legacy.xls")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("lazada_payout_dec.csv")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("orders.csv")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("Order.completed.20261201.csv")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("คำสั่งซื้อ.csv")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("statement_2026_12.csv")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("รายรับของฉัน.csv")).toBe(true);
    expect(isMarketplaceSpreadsheetFile("menu-notes.txt")).toBe(false);
    expect(isMarketplaceSpreadsheetFile("photo.png")).toBe(false);
    expect(isMarketplaceSpreadsheetFile("prices.csv")).toBe(false);

    expect(isMarketplaceCsvContent("foo.csv", "Order ID,Original Price,Buyer Name\nSHP-1,290,CANARY-BUYER\n")).toBe(true);
    expect(isMarketplaceCsvContent("foo.csv", "Item,Phone Number\nMug,089-555-0199\n")).toBe(true);
    expect(isMarketplaceCsvContent("foo.csv", "Item,Email Address\nMug,alice@example.invalid\n")).toBe(true);
    expect(isMarketplaceCsvContent("foo.csv", "Item,e-mail\nMug,alice@example.invalid\n")).toBe(true);
    expect(isMarketplaceCsvContent("foo.csv", "Item,Mobile,Address\nMug,089-555-0199,99 Soi 1\n")).toBe(true);
    expect(isMarketplaceCsvContent("foo.csv", "Item,Tel,Shipping_Address\nMug,089-555-0199,99 Soi 1\n")).toBe(true);
    expect(isMarketplaceCsvContent("foo.csv", "สินค้า,อีเมล,เบอร์มือถือ\nแก้ว,alice@example.invalid,089-555-0199\n")).toBe(true);
    // More than 5 preamble lines before a buyer PII or marketplace header must still be blocked.
    const preamble = Array.from({ length: 10 }, (_, i) => `Report Line ${i + 1},Generated 2026-12-27`).join("\n");
    expect(isMarketplaceCsvContent("foo.csv", `${preamble}\nRef,Email Address,Recipient\n1,alice@example.invalid,Nida\n`)).toBe(true);
    expect(
      isMarketplaceCsvContent(
        "foo.csv",
        `${preamble}\n${preamble}\n"Order ID","Original Price"\nSHP-1,290.00\n`,
      ),
    ).toBe(true);
    // Plain non-PII CSVs stay allowed.
    expect(isMarketplaceCsvContent("prices.csv", "rice,48\neggs,5\n")).toBe(false);
    expect(isMarketplaceCsvContent("menu.csv", "Item,Price\nCeramic Mug,290\nTea Cup,150\n")).toBe(false);

    expect(isMoneyReceivedChatRequest("Check my money received from Shopee")).toBe(true);
    expect(isMoneyReceivedChatRequest("เช็คยอดโอนจริง Shopee เดือนนี้")).toBe(true);
    expect(isMoneyReceivedChatRequest("Write a thank-you note for a customer")).toBe(false);
  });
});

describe("createStore chat routing for Money Received", () => {
  it("routes a money-received prompt in team chat to Library with zero API calls", async () => {
    const { bridge, calls } = spyBridge();
    const store = createStore(bridge);
    store.dispatch({ type: "select", bot: "buddy" });

    await store.actions.send("Show my money received from Shopee");

    expect(store.getState().ui.view).toBe("artifacts");
    expect(calls).toEqual([]);
    const sig = consumePendingMoneyReceivedSignal();
    expect(sig).toMatchObject({ fromChat: true, blockedSpreadsheet: false });
  });

  it("blocks a marketplace spreadsheet in sendWithFiles, sendTo, newThreadWith, and threadSendWithFiles without reading bytes", async () => {
    const { bridge, calls } = spyBridge();
    const store = createStore(bridge);
    store.dispatch({ type: "select", bot: "ton" });

    const readSpy = vi.fn(async () => btoa("CANARY-BUYER-NAME,081-555-0199"));
    const xlsxFile: OutFile = {
      name: "shopee-income-dec.xlsx",
      size: 1024,
      kind: "file",
      url: null,
      attach: "file",
      read: readSpy,
    };

    await store.actions.sendWithFiles("Check this file", [xlsxFile], undefined, "ton");
    expect(store.getState().ui.view).toBe("artifacts");
    expect(readSpy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(consumePendingMoneyReceivedSignal()).toMatchObject({ blockedSpreadsheet: true });

    await store.actions.sendTo("ton", "", [xlsxFile]);
    expect(readSpy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);

    const created = await store.actions.newThreadWith("ton", "Here is the file", false, { files: [xlsxFile] });
    expect(created).toBeNull();
    expect(readSpy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);

    await store.actions.threadSendWithFiles("ton", "t1", "", [xlsxFile]);
    expect(readSpy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);

    // sendAway must also route BEFORE calling loadChat / chat.open over the network.
    await store.actions.sendAway("ton", "Show my money received", [xlsxFile]);
    expect(store.getState().ui.view).toBe("artifacts");
    expect(readSpy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("does not hijack coding agent chats mentioning seller payouts", async () => {
    const { bridge, calls } = spyBridge();
    const store = createStore(bridge);
    store.dispatch({ type: "select", bot: "agent:s1" });

    await store.actions.send("Fix tests for seller payout reconciliation");

    expect(store.getState().ui.view).not.toBe("artifacts");
    expect(calls.some((c) => c.op === "chat.send")).toBe(true);
  });
});
