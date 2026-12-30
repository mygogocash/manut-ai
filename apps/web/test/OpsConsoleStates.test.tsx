import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type Shop } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { IDLE_MS } from "../src/ops/console/useIdleTimeout";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { deferred, renderWithApi } from "./helpers";

const NOW = Date.parse("2026-11-23T03:00:00Z");
const KEY = "manut.pilot.operatorKey";
const NOT_STAFF = "This page is for Manut AI staff";
const SIGNED_OUT = "Signed out after 30 minutes";

function fakeApi() {
  return createFakeApi({ operatorKey: readOperatorKey, now: () => NOW, webOrigin: "https://web.test" });
}

function signedIn() {
  sessionStorage.setItem(KEY, "op-key-123");
}

/// The browser's own word for it: `navigator.onLine` and the event that follows a change of it.
function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
}

async function menu() {
  const nav = await screen.findByRole("navigation", { name: "Console" });
  await within(nav).findByRole("button", { name: "Northlight Studio" });
  return nav;
}

describe("a key the API refuses", () => {
  it("draws only the not-staff page: no menu, no shop, no number, and two ways out", async () => {
    signedIn();
    const api = fakeApi();
    vi.spyOn(api, "listShops").mockRejectedValue(new ApiError(403, "forbidden"));
    const { container } = renderWithApi(<OpsConsole />, api);

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { name: NOT_STAFF })).toBeTruthy();
    expect(alert.textContent).toContain("The API refused the operator key.");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByText("Pilot console")).toBeNull();
    expect(screen.queryByRole("button", { name: "Forget" })).toBeNull();
    // The two things to do: enter another key, or go to the owner's own app, which is a page of its own.
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Enter another key"]);
    expect(screen.getByRole("link", { name: "Go to my workspace" }).getAttribute("href")).toBe("/app/");
    expect(container.textContent).not.toMatch(/Northlight Studio|Willow Tutoring|Khun/);
  });

  it("does the same when it is only one shop's own read that is refused", async () => {
    signedIn();
    const api = fakeApi();
    vi.spyOn(api, "listActions").mockRejectedValue(new ApiError(401, "unauthorized"));
    renderWithApi(<OpsConsole />, api);

    // The console opens on the Shops table, and a shop's own page, with its own reads, is opened from a row of it.
    const table = await screen.findByRole("table", { name: "Every workspace" });
    fireEvent.click(await within(table).findByRole("button", { name: "Northlight Studio" }));
    expect(await screen.findByRole("heading", { name: NOT_STAFF })).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("does the same when the Shops table's own reads are refused", async () => {
    signedIn();
    const api = fakeApi();
    vi.spyOn(api, "getModelUsage").mockRejectedValue(new ApiError(403, "forbidden"));
    renderWithApi(<OpsConsole />, api);

    fireEvent.click(await within(await menu()).findByRole("button", { name: "Workspaces" }));
    expect(await screen.findByRole("heading", { name: NOT_STAFF })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("forgets the key on Enter another key, and asks for one", async () => {
    signedIn();
    const api = fakeApi();
    vi.spyOn(api, "listShops").mockRejectedValue(new ApiError(403, "forbidden"));
    renderWithApi(<OpsConsole />, api);

    fireEvent.click(await screen.findByRole("button", { name: "Enter another key" }));
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(await screen.findByLabelText("Operator key")).toBeTruthy();
    expect(screen.queryByText(NOT_STAFF)).toBeNull();
  });

  it("is not drawn for someone who has entered no key: they are asked for one", () => {
    renderWithApi(<OpsConsole />, fakeApi());
    expect(screen.getByLabelText("Operator key")).toBeTruthy();
    expect(screen.queryByText(NOT_STAFF)).toBeNull();
  });
});

describe("a session left alone for 30 minutes", () => {
  it("forgets the key and says so, with nothing else on the page, until the person signs in again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    await menu();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_MS);
    });
    const alert = screen.getByRole("alert");
    expect(within(alert).getByRole("heading", { name: SIGNED_OUT })).toBeTruthy();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByText("Northlight Studio")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(screen.getByLabelText("Operator key")).toBeTruthy();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
  });

  it("does not end while the person is using it: a key press puts the end back by 30 minutes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    await menu();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_MS - 60_000);
    });
    fireEvent.keyDown(document.body, { key: "a" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_MS - 60_000);
    });
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
    expect(screen.getByRole("button", { name: "Forget" })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(screen.getByRole("heading", { name: SIGNED_OUT })).toBeTruthy();
  });

  it("does not run for a console with no key to forget", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWithApi(<OpsConsole />, fakeApi());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    });
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
    expect(screen.getByLabelText("Operator key")).toBeTruthy();
  });
});

describe("while the browser is offline", () => {
  it("freezes the Shops page at its last good read, with the time and its actions off, and reads again when back", async () => {
    signedIn();
    const api = fakeApi();
    const listShops = vi.spyOn(api, "listShops");
    renderWithApi(<OpsConsole />, api);
    fireEvent.click(await within(await menu()).findByRole("button", { name: "Workspaces" }));
    await screen.findByRole("table", { name: "Every workspace" });

    setOnline(false);
    expect(screen.getByRole("status").textContent).toMatch(/^Offline\. Showing workspaces as of \d\d:\d\d\. Actions are off\.$/);
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();

    const calls = listShops.mock.calls.length;
    setOnline(true);
    await waitFor(() => expect(listShops.mock.calls.length).toBe(calls + 1));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps the shop list as it was when its answer comes in after the browser went offline, and reads it again when back", async () => {
    signedIn();
    const api = fakeApi();
    const real = api.listShops.bind(api);
    const slow = deferred<Shop[]>();
    let calls = 0;
    const listShops = vi.spyOn(api, "listShops").mockImplementation(() => (++calls === 2 ? slow.promise : real()));
    renderWithApi(<OpsConsole />, api);
    fireEvent.click(await within(await menu()).findByRole("button", { name: "Workspaces" }));
    await screen.findByRole("table", { name: "Every workspace" });

    // A read of the list is on its way when the browser goes offline, and its answer is an empty list.
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(listShops).toHaveBeenCalledTimes(2));
    setOnline(false);
    await act(async () => {
      slow.resolve([]);
    });
    // The page says it is frozen, so the answer does not take the shops away.
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
    expect(screen.queryByText("No workspaces yet.")).toBeNull();

    setOnline(true);
    await waitFor(() => expect(listShops).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole("table", { name: "Every workspace" })).toBeTruthy();
  });

  it("says so in one line on every other page, whose own actions it cannot switch off, and drops the line when back", async () => {
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    const nav = await menu();
    // The console opens on Shops, which says its own offline state, so the one line is for the pages after it: here, a shop's own.
    fireEvent.click(within(nav).getByRole("button", { name: "Northlight Studio" }));
    await screen.findByRole("tab", { name: "PromptPay" });

    setOnline(false);
    expect(
      screen.getByText("Offline. What is on screen was loaded earlier, and changes will not go through until you are back."),
    ).toBeTruthy();
    setOnline(true);
    expect(screen.queryByText(/^Offline\./)).toBeNull();
  });

  it("shows no offline line to someone who has entered no key, since there is nothing to freeze", () => {
    renderWithApi(<OpsConsole />, fakeApi());
    setOnline(false);
    expect(screen.queryByText(/^Offline\./)).toBeNull();
    expect(screen.getByLabelText("Operator key")).toBeTruthy();
  });
});

describe("the side menu", () => {
  it("lists the console's pages under a Console label, in order, and marks the one that is open", async () => {
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    const nav = await menu();

    expect(nav.textContent).toContain("Console");
    expect(
      within(nav)
        .getAllByRole("button")
        .slice(0, 11)
        .map((button) => button.textContent),
    ).toEqual(["Workspaces", "Pilot gate", "Audit", "Memory", "Drafts", "People", "Model spend", "Connections", "Routines", "Reports", "Switches"]);
    // The console opens on the Shops page, as the spec says, so that page is the one marked and no workspace is.
    expect(within(nav).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(within(nav).getByRole("button", { name: "Pilot gate" }));
    expect(within(nav).getByRole("button", { name: "Pilot gate" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBeNull();
    // A shop's own entry is marked only on its own page.
    fireEvent.click(within(nav).getByRole("button", { name: "Northlight Studio" }));
    expect(within(nav).getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: "Pilot gate" }).getAttribute("aria-current")).toBeNull();
  });

  it("has one main landmark beside the menu, holding the page, so a screen reader can skip the menu", async () => {
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    const nav = await menu();
    const main = screen.getByRole("main");
    expect(main.contains(nav)).toBe(false);
    fireEvent.click(within(nav).getByRole("button", { name: "Workspaces" }));
    expect(await within(main).findByRole("heading", { name: "Workspaces" })).toBeTruthy();
  });

  it("opens the Shops table from Shops, one shop from its row, and another page on that shop from its Open links", async () => {
    signedIn();
    const api = fakeApi();
    const listAudit = vi.spyOn(api, "listAudit");
    renderWithApi(<OpsConsole />, api);
    const nav = await menu();

    fireEvent.click(within(nav).getByRole("button", { name: "Workspaces" }));
    const table = await screen.findByRole("table", { name: "Every workspace" });
    fireEvent.click(within(table).getByRole("button", { name: "Willow Tutoring" }));
    expect(await screen.findByRole("heading", { name: "Willow Tutoring" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Audit for Willow Tutoring" }));
    expect(within(nav).getByRole("button", { name: "Audit" }).getAttribute("aria-current")).toBe("page");
    await waitFor(() => expect(listAudit).toHaveBeenCalled());
    expect(listAudit.mock.calls[0]![0]).toBe("shop_sabaitea");
  });

  it("starts the Shops page again from its table each time Shops is pressed, even from inside one shop", async () => {
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    const nav = await menu();

    fireEvent.click(within(nav).getByRole("button", { name: "Workspaces" }));
    fireEvent.click(within(await screen.findByRole("table", { name: "Every workspace" })).getByRole("button", { name: "Willow Tutoring" }));
    await screen.findByRole("heading", { name: "Willow Tutoring" });
    expect(screen.queryByRole("table", { name: "Every workspace" })).toBeNull();

    fireEvent.click(within(nav).getByRole("button", { name: "Workspaces" }));
    expect(await screen.findByRole("table", { name: "Every workspace" })).toBeTruthy();
  });
});

describe("the Shops page in practice mode", () => {
  it("reads every practice shop into a settled table: each state in words, and nothing left Checking, Loading or unread", async () => {
    signedIn();
    renderWithApi(<OpsConsole />, fakeApi());
    fireEvent.click(await within(await menu()).findByRole("button", { name: "Workspaces" }));
    const table = await screen.findByRole("table", { name: "Every workspace" });

    await waitFor(() => {
      const rows = within(table).getAllByRole("row").slice(1);
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.textContent).not.toMatch(/Checking|Loading|Could not be read/);
        expect(row.textContent).toMatch(/฿\d/);
      }
    });
    // The practice shops' owners are not on the page, and no message is.
    expect(table.textContent).not.toMatch(/Fon|Dao|Khun/);
  });
});
