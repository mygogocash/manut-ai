import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type NewLineConnection, type Shop } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { LineConnect } from "../src/ops/LineConnect";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { renderWithApi, stubApi } from "./helpers";

// Connecting a shop's LINE account from the console (docs/turning-on.md, "Turning on for Cohort A"): the three things LINE's
// console shows, never the bot's id, which the API asks LINE for; the webhook URL back, with what to do with it; and the
// API's refusals in words, nothing stored for any of them.

const SHOP: Shop = { tenant: "pilot:sabai", name: "Willow Tutoring", ownerName: "Dao", consent: false };
const WEBHOOK = "https://dev.manut.test/v1/inbound/line/conn-1";

function fill(channelId: string, secret: string, token: string) {
  fireEvent.change(screen.getByLabelText("Channel ID"), { target: { value: channelId } });
  fireEvent.change(screen.getByLabelText("Channel secret"), { target: { value: secret } });
  fireEvent.change(screen.getByLabelText("Channel access token (long-lived)"), { target: { value: token } });
}

describe("connecting a workspace's LINE account", () => {
  it("sends the channel's id, secret and token alone, then shows the webhook URL and what to do with it", async () => {
    const sent: NewLineConnection[] = [];
    const createLineConnection = vi.fn(async (input: NewLineConnection) => {
      sent.push(input);
      return { connectionId: "conn-1", webhookUrl: WEBHOOK };
    });
    const onConnected = vi.fn();
    renderWithApi(<LineConnect shop={SHOP} onConnected={onConnected} onForget={() => undefined} />,
      stubApi({ createLineConnection }));

    const connect = screen.getByRole("button", { name: "Connect" });
    // The secret and the token are password fields, and nothing goes until all three are there.
    expect(screen.getByLabelText("Channel secret").getAttribute("type")).toBe("password");
    expect(screen.getByLabelText("Channel access token (long-lived)").getAttribute("type")).toBe("password");
    expect((connect as HTMLButtonElement).disabled).toBe(true);
    fill(" 2000000001 ", "channel-secret-1", "long-lived-token-1\n");
    fireEvent.click(connect);
    fireEvent.click(connect);

    const done = await screen.findByRole("status");
    expect(within(done).getByText(WEBHOOK)).toBeTruthy();
    expect(within(done).getByRole("button", { name: "Copy the webhook URL" })).toBeTruthy();
    expect(done.textContent).toContain("press Verify, and turn on Use webhook");
    // One request, naming no bot: the API asks LINE for it with the token.
    expect(createLineConnection).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ tenant: SHOP.tenant, channelId: "2000000001", channelSecret: "channel-secret-1",
      channelAccessToken: "long-lived-token-1" }]);
    expect(onConnected).toHaveBeenCalledTimes(1);
    // The form is gone, and with it the secret and the token.
    expect(screen.queryByLabelText("Channel secret")).toBeNull();
    expect(document.body.textContent).not.toContain("channel-secret-1");
    expect(document.body.textContent).not.toContain("long-lived-token-1");
  });

  it("says why LINE or the API refused, keeps what was typed for another try, and stores nothing", async () => {
    const refusals = [
      [new ApiError(400, "line_token_rejected"), "LINE did not accept that channel access token"],
      [new ApiError(503, "line_unavailable"), "LINE could not be asked which account the token is for"],
      [new ApiError(400, "invalid_request"), "Enter the Channel ID, the Channel secret and the channel access token"],
      [new ApiError(503, "not_configured"), "no public address set (PUBLIC_API_ORIGIN)"],
    ] as const;
    for (const [error, words] of refusals) {
      const createLineConnection = vi.fn(() => Promise.reject(error));
      const onConnected = vi.fn();
      const { unmount } = renderWithApi(<LineConnect shop={SHOP} onConnected={onConnected} onForget={() => undefined} />,
        stubApi({ createLineConnection }));
      fill("2000000001", "channel-secret-1", "long-lived-token-1");
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(words);
      expect(alert.textContent).toContain("Nothing was saved");
      expect(onConnected).not.toHaveBeenCalled();
      expect((screen.getByLabelText("Channel secret") as HTMLInputElement).value).toBe("channel-secret-1");
      unmount();
    }
  });

  it("offers to connect a connected workspace again, saying first that it replaces the connection", async () => {
    const createLineConnection = vi.fn(async () => ({ connectionId: "conn-2", webhookUrl: WEBHOOK }));
    renderWithApi(
      <LineConnect shop={{ ...SHOP, lineConnectionId: "conn-1" }} onConnected={() => undefined} onForget={() => undefined} />,
      stubApi({ createLineConnection }));
    expect(screen.queryByLabelText("Channel ID")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(screen.getByText(/replaces this connection: its webhook URL stops receiving/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Channel ID")).toBeNull();
    expect(createLineConnection).not.toHaveBeenCalled();
  });

  it("connects a practice workspace from its LINE account tab, and the workspace then says LINE is connected", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = createFakeApi({ operatorKey: readOperatorKey, now: () => Date.parse("2026-12-01T03:00:00Z"),
      webOrigin: "https://web.test" });
    renderWithApi(<OpsConsole />, api);
    // The console opens on the Shops table, so the shop's own page is opened from the side menu, on its LINE account.
    const menu = await screen.findByRole("navigation", { name: "Console" });
    fireEvent.click(await within(menu).findByRole("button", { name: "Willow Tutoring" }));
    expect(screen.getByRole("tab", { name: "LINE account" }).getAttribute("aria-selected")).toBe("true");
    await screen.findByText("LINE not connected");
    fill("2000000002", "practice-secret", "practice-token");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByText("LINE is connected.");
    await waitFor(() => expect(screen.getByText("LINE connected")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Connect again" })).toBeTruthy();
  });
});
