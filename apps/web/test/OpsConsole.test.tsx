import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { promptPayPayload } from "@manut/promptpay";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { renderWithApi } from "./helpers";

vi.mock("@manut/promptpay", () => ({
  promptPayPayload: vi.fn((input: { id: string; amountSatang?: number }) => {
    if (!/^0\d{9}$/.test(input.id)) throw new Error("invalid_id");
    return `00020101021229370016A000000677010111011300668${input.id.slice(1)}5802TH5303764${input.amountSatang ?? ""}6304ABCD`;
  }),
}));

const NOW = Date.parse("2026-11-23T03:00:00Z");

function fakeApi() {
  return createFakeApi({ operatorKey: readOperatorKey, now: () => NOW, webOrigin: "https://web.test" });
}

/// The console opens on the Shops table, so a shop's own page, with its tabs, is opened from the side menu.
async function openShopPage(name: "Northlight Studio" | "Willow Tutoring" = "Northlight Studio") {
  const nav = await screen.findByRole("navigation", { name: "Console" });
  fireEvent.click(await within(nav).findByRole("button", { name }));
  await screen.findByRole("tab", { name: "PromptPay" });
}

describe("the operator console", () => {
  beforeEach(() => {
    vi.mocked(promptPayPayload).mockClear();
  });

  it("keeps the operator key in sessionStorage only, then opens on Shops with every workspace listed and no page of messages", async () => {
    const api = fakeApi();
    // The messages and replies a workspace holds are still in the API; the console must not even ask for them.
    const messages = vi.spyOn(api, "listMessages");
    const actions = vi.spyOn(api, "listActions");
    renderWithApi(<OpsConsole />, api);

    const field = screen.getByLabelText("Operator key");
    expect(field.getAttribute("type")).toBe("password");
    fireEvent.change(field, { target: { value: "op-key-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this key" }));

    expect(sessionStorage.getItem("manut.pilot.operatorKey")).toBe("op-key-123");
    expect(Object.values({ ...localStorage })).not.toContain("op-key-123");

    // The first page is Shops, first in the menu, as the spec says (docs/design/redesign/flows/weblinks.md), and not one shop's page.
    const nav = await screen.findByRole("navigation", { name: "Console" });
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBe("page"));
    expect(await screen.findByRole("heading", { level: 1, name: "Workspaces" })).toBeTruthy();
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("button", { name: "Northlight Studio" })).toBeTruthy();
    expect(within(table).getByRole("button", { name: "Willow Tutoring" })).toBeTruthy();
    // Both shops are in the menu, and neither is the page shown: no tab of a shop's page is drawn.
    expect(within(nav).getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBeNull();
    expect(within(nav).getByRole("button", { name: "Willow Tutoring" }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    // No page of customer messages, and no customer's name on the page.
    expect(screen.queryByRole("region", { name: "Customer messages" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Khun Ploy|Khun Arthit|Khun Nok|Khun Mai|Khun Fah|Khun Joy/);
    expect(messages).not.toHaveBeenCalled();
    expect(actions).not.toHaveBeenCalled();
  });

  it("opens on Shops again when a key is entered after the last was forgotten, even from one shop's own page", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    renderWithApi(<OpsConsole />, fakeApi());

    // Away from Shops, on one shop's own page.
    await openShopPage();
    const nav = screen.getByRole("navigation", { name: "Console" });
    expect(within(nav).getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBeNull();

    // Forget the key, then give one again: the console starts from its first page, not from the shop it was on.
    fireEvent.click(within(nav).getByRole("button", { name: "Forget" }));
    expect(sessionStorage.getItem("manut.pilot.operatorKey")).toBeNull();
    fireEvent.change(screen.getByLabelText("Operator key"), { target: { value: "op-key-456" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this key" }));

    const again = await screen.findByRole("navigation", { name: "Console" });
    await waitFor(() => expect(within(again).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBe("page"));
    expect(await screen.findByRole("heading", { level: 1, name: "Workspaces" })).toBeTruthy();
    expect(within(again).getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("starts the Shops table over from inside a shop when Shops is pressed in the menu", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    renderWithApi(<OpsConsole />, fakeApi());
    await openShopPage("Willow Tutoring");
    const nav = screen.getByRole("navigation", { name: "Console" });
    fireEvent.click(within(nav).getByRole("button", { name: "Workspaces" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Workspaces" })).toBeTruthy();
    expect(within(nav).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("opens a shop pressed in the menu on its LINE account, not on the Shop data tab the last shop was left on", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    renderWithApi(<OpsConsole />, fakeApi());
    await openShopPage("Northlight Studio");

    // The Shop data tab holds a shop's deletion, so a menu press must not carry it over to the next shop.
    fireEvent.click(screen.getByRole("tab", { name: "Workspace data" }));
    expect(screen.getByRole("tab", { name: "Workspace data" }).getAttribute("aria-selected")).toBe("true");

    const nav = screen.getByRole("navigation", { name: "Console" });
    fireEvent.click(within(nav).getByRole("button", { name: "Willow Tutoring" }));
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Willow Tutoring" }).getAttribute("aria-current")).toBe("page"));
    expect(screen.getByRole("tab", { name: "LINE account" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Workspace data" }).getAttribute("aria-selected")).toBe("false");
  });

  it("shows the PromptPay QR and records a payment checked in the bank app", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    const record = vi.spyOn(api, "recordPayment");
    renderWithApi(<OpsConsole />, api);

    await openShopPage();
    fireEvent.click(await screen.findByRole("tab", { name: "PromptPay" }));
    const id = (await screen.findByLabelText("Workspace's PromptPay id")) as HTMLInputElement;
    await waitFor(() => expect(id.value).toBe("0812345678"));

    fireEvent.change(screen.getByLabelText("Amount in baht", { selector: "#pp-amount" }), { target: { value: "1,290" } });
    expect(promptPayPayload).toHaveBeenLastCalledWith({ id: "0812345678", amountSatang: 129000 });
    expect(screen.getByRole("img", { name: "PromptPay QR code, ฿1,290 to 0812345678" })).toBeTruthy();

    fireEvent.change(id, { target: { value: "12345" } });
    expect(screen.getByText("This is not a PromptPay phone number, national id, tax id or e-wallet id.")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /PromptPay QR code/ })).toBeNull();
    fireEvent.change(id, { target: { value: "0812345678" } });

    const form = screen.getByRole("form", { name: "Slip checked in the bank app" });
    fireEvent.change(within(form).getByLabelText("Order"), { target: { value: "NL-2310" } });
    fireEvent.change(within(form).getByLabelText("Amount in baht"), { target: { value: "1,290.50" } });
    fireEvent.change(within(form).getByLabelText("Note (optional)"), { target: { value: "Slip time 14:02" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record payment" }));

    expect((await within(form).findByRole("status")).textContent).toBe("Recorded. Order NL-2310, ฿1,290.50.");
    expect(record).toHaveBeenCalledWith({
      tenant: "shop_northlight",
      orderRef: "NL-2310",
      amountSatang: 129050,
      promptPayId: "0812345678",
      slipNote: "Slip time 14:02",
    });
    const payments = await screen.findByRole("list", { name: "Recorded payments" });
    await within(payments).findByText("Order NL-2310, ฿1,290.50");
    expect(within(payments).getByText("Order NL-2301, ฿1,290")).toBeTruthy();
  });

  it("refuses to record a payment with no order or a bad amount", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    const record = vi.spyOn(api, "recordPayment");
    renderWithApi(<OpsConsole />, api);
    await openShopPage();
    fireEvent.click(await screen.findByRole("tab", { name: "PromptPay" }));
    const form = await screen.findByRole("form", { name: "Slip checked in the bank app" });
    fireEvent.change(within(form).getByLabelText("Amount in baht"), { target: { value: "12.345" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record payment" }));
    expect(within(form).getByText("Write the order number, like NL-2301.")).toBeTruthy();
    expect(within(form).getByText("Write the amount in baht, like 1,290 or 1,290.50.")).toBeTruthy();
    expect(record).not.toHaveBeenCalled();
  });

  it("says so when the API refuses the key, and lets the operator enter another", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "wrong");
    const api = fakeApi();
    vi.spyOn(api, "listShops").mockRejectedValue(new ApiError(403, "forbidden"));
    renderWithApi(<OpsConsole />, api);

    expect((await screen.findByRole("alert")).textContent).toMatch(/The API refused the operator key/);
    fireEvent.click(screen.getByRole("button", { name: "Enter another key" }));
    expect(sessionStorage.getItem("manut.pilot.operatorKey")).toBeNull();
    expect(screen.getByLabelText("Operator key")).toBeTruthy();
  });
});
