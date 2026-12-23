import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, isAwaitingOwner, type DeletedShop, type PilotApi } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { captureDownloads, deferred, renderWithApi } from "./helpers";

const NOW = Date.parse("2026-11-23T03:00:00Z");
/// The time part depends on whether the test runs on the shop's 23 November, so both forms are accepted. Willow Tutoring
/// never went live: it has no LINE connection and no tasks, so only its messages and payments are named.
const DELETED_SABAI_TEA = /^Deleted Willow Tutoring (at|on 23 November at) 10:00\. Removed the workspace's messages and payments\.$/;

function fakeApi() {
  return createFakeApi({ operatorKey: readOperatorKey, now: () => NOW, webOrigin: "https://web.test" });
}

/// Opens the Shop data tab of `shop`: Northlight Studio, the first shop, is live (its LINE account is connected); Sabai
/// Tea never went live. `menu` is the shop's name in the side menu, which marks a shop whose deletion has not finished. The console
/// opens on the Shops table, so the shop's own page is opened from the side menu.
async function openShopData(api: PilotApi, shop: "Northlight Studio" | "Willow Tutoring" = "Northlight Studio", menu: string = shop):
  Promise<HTMLElement> {
  sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
  renderWithApi(<OpsConsole />, api);
  const nav = await screen.findByRole("navigation", { name: "Console" });
  fireEvent.click(await within(nav).findByRole("button", { name: menu }));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(shop));
  fireEvent.click(screen.getByRole("tab", { name: "Workspace data" }));
  return screen.findByRole("tabpanel", { name: "Workspace data" });
}

function openDeletion(panel: HTMLElement, shop = "Northlight Studio"): HTMLElement {
  fireEvent.click(within(panel).getByRole("button", { name: "Delete this workspace" }));
  return within(panel).getByRole("form", { name: `Delete ${shop}?` });
}

/// Types the shop's name and presses the form's last button: "Ask Fon to confirm" for live Northlight Studio, "Delete for
/// good" for Willow Tutoring.
function typeNameAndSend(form: HTMLElement, shop = "Northlight Studio"): void {
  fireEvent.change(within(form).getByLabelText(`Type the workspace's name to confirm: ${shop}`), { target: { value: shop } });
  const last = shop === "Northlight Studio" ? "Ask Fon to confirm" : "Delete for good";
  fireEvent.click(within(form).getByRole("button", { name: last }));
}

describe("exporting a workspace's data", () => {
  it("downloads the fake's export as one JSON file named after the workspace and the date", async () => {
    const api = fakeApi();
    const exportShop = vi.spyOn(api, "exportShop");
    const { blobs, downloads } = captureDownloads();
    const panel = await openShopData(api);

    fireEvent.click(within(panel).getByRole("button", { name: "Export workspace data" }));

    expect((await within(panel).findByRole("status")).textContent).toBe(
      "Exported as northlight-studio-export-2026-11-23.json. It holds customer messages, so give it only to Fon.",
    );
    expect(exportShop).toHaveBeenCalledWith("shop_northlight");
    expect(downloads).toEqual([
      { name: "northlight-studio-export-2026-11-23.json", href: "blob:https://web.test/download-1", attached: true },
    ]);
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.type).toBe("application/json");
    // Saved whole and as the API sent it: the same JSON, neither reshaped nor re-indented.
    const text = await blobs[0]!.text();
    const answer = await api.exportShop("shop_northlight");
    expect(text).toBe(JSON.stringify(answer));
    expect(JSON.parse(text)).toEqual(answer);
  });

  it("says so when the export fails, and downloads nothing", async () => {
    const api = fakeApi();
    vi.spyOn(api, "exportShop").mockRejectedValueOnce(new ApiError(0, "network"));
    const { downloads } = captureDownloads();
    const panel = await openShopData(api);

    fireEvent.click(within(panel).getByRole("button", { name: "Export workspace data" }));

    expect((await within(panel).findByRole("alert")).textContent).toBe(
      "Could not reach the API. Check the connection and try again.",
    );
    expect(downloads).toEqual([]);
  });
});

describe("deleting a workspace", () => {
  it("says what goes, and keeps the last button disabled until the exact name is typed", async () => {
    const api = fakeApi();
    const remove = vi.spyOn(api, "deleteShop");
    const panel = await openShopData(api);

    const opener = within(panel).getByRole("button", { name: "Delete this workspace" });
    expect(opener.className).toBe("btn danger");
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    const form = openDeletion(panel);
    expect(opener.getAttribute("aria-expanded")).toBe("true");

    expect(form.textContent).toContain(
      "This removes everything stored for Northlight Studio: customer messages, replies, recorded payments and the LINE connection.",
    );
    expect(form.textContent).toContain(
      "Fon's approval links stop working, and new messages to the workspace's LINE account stop arriving here.",
    );
    expect(form.textContent).toContain(
      "Northlight Studio is live, so Fon confirms the deletion. You get a link to send Fon on LINE, and nothing is deleted until Fon says yes.",
    );
    expect(form.textContent).toContain("It can't be undone.");

    const name = within(form).getByLabelText("Type the workspace's name to confirm: Northlight Studio");
    const last = within(form).getByRole("button", { name: "Ask Fon to confirm" }) as HTMLButtonElement;
    expect(last.className).toBe("btn danger solid");
    expect(last.disabled).toBe(true);
    for (const nearly of ["Northlight Studi", "northlight studio", "NORTHLIGHT STUDIO", "Northlight Studio ", " Northlight Studio", "Northlight  Studio"]) {
      fireEvent.change(name, { target: { value: nearly } });
      expect(last.disabled, nearly).toBe(true);
    }
    // Enter in the field sends nothing while the name is wrong.
    fireEvent.submit(form);
    fireEvent.change(name, { target: { value: "Northlight Studio" } });
    expect(last.disabled).toBe(false);

    fireEvent.click(within(form).getByRole("button", { name: "Keep the workspace" }));
    expect(within(panel).queryByRole("form")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(remove).not.toHaveBeenCalled();
  });

  it("deletes a workspace that never went live at once, refreshes the list and says what was deleted", async () => {
    const api = fakeApi();
    const remove = vi.spyOn(api, "deleteShop");
    const listShops = vi.spyOn(api, "listShops");
    const panel = await openShopData(api, "Willow Tutoring");
    const listedBefore = listShops.mock.calls.length;
    const form = openDeletion(panel, "Willow Tutoring");
    expect(form.textContent).not.toContain("confirms the deletion");

    typeNameAndSend(form, "Willow Tutoring");

    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith({ tenant: "shop_sabaitea", confirmName: "Willow Tutoring" });
    await waitFor(() => expect(listShops.mock.calls.length).toBeGreaterThan(listedBefore));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Willow Tutoring" })).toBeNull());
    expect(screen.getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Northlight Studio");
    // The operator lands on the next shop's LINE account, not on its delete button.
    expect(screen.getByRole("tab", { name: "LINE account" }).getAttribute("aria-selected")).toBe("true");
    expect((await api.listShops()).map((shop) => shop.name)).toEqual(["Northlight Studio"]);
  });

  it("says nothing was deleted when the API answers name_mismatch", async () => {
    const api = fakeApi();
    vi.spyOn(api, "deleteShop").mockRejectedValueOnce(new ApiError(409, "name_mismatch"));
    const panel = await openShopData(api);
    const form = openDeletion(panel);

    typeNameAndSend(form);

    expect((await within(form).findByRole("alert")).textContent).toBe(
      "Nothing was deleted. The name did not match the workspace's name exactly. Check the name and type it again.",
    );
    expect(screen.getByRole("button", { name: "Northlight Studio" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect((await api.listShops()).map((shop) => shop.name)).toContain("Northlight Studio");
  });

  it("says when only part was deleted, and running it again finishes the job", async () => {
    const api = fakeApi();
    const remove = vi.spyOn(api, "deleteShop").mockRejectedValueOnce(
      new ApiError(500, "wipe_incomplete", undefined, { failed: ["connections"] }));
    const panel = await openShopData(api, "Willow Tutoring");

    typeNameAndSend(openDeletion(panel, "Willow Tutoring"), "Willow Tutoring");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Deleting Willow Tutoring did not finish. Part of its data is deleted and the rest is still stored. Run it again to finish the job.",
    );
    // The form has closed in favour of the note above every tab, and focus is back on the button that opened it.
    expect(within(panel).queryByRole("form")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Delete this workspace" })),
    );
    const finish = within(alert).getByRole("button", { name: "Finish deleting" });
    expect(finish.className).toBe("btn danger solid");
    fireEvent.click(finish);

    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenLastCalledWith({ tenant: "shop_sabaitea", confirmName: "Willow Tutoring" });
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Willow Tutoring" })).toBeNull());
  });

  it("keeps the way to finish a partial wipe after the workspace has left the list", async () => {
    const api = fakeApi();
    // The console keeps its own note of a deletion that stopped part way, whatever the list says next. Here the
    // shop is not listed at all, as the API left such a shop before it kept it listed until the deletion finished.
    const listAll = api.listShops;
    let offTheList = false;
    vi.spyOn(api, "listShops").mockImplementation(async () =>
      (await listAll()).filter((shop) => !(offTheList && shop.tenant === "shop_sabaitea")),
    );
    const remove = vi.spyOn(api, "deleteShop").mockImplementationOnce(async () => {
      offTheList = true;
      throw new ApiError(500, "wipe_incomplete");
    });
    const panel = await openShopData(api, "Willow Tutoring");

    typeNameAndSend(openDeletion(panel, "Willow Tutoring"), "Willow Tutoring");

    await screen.findByRole("alert");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Willow Tutoring" })).toBeNull());
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Finish deleting" }));

    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
    expect(remove).toHaveBeenLastCalledWith({ tenant: "shop_sabaitea", confirmName: "Willow Tutoring" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the API could not be reached, and that running it again is safe", async () => {
    const api = fakeApi();
    vi.spyOn(api, "deleteShop").mockRejectedValueOnce(new ApiError(0, "network"));
    const panel = await openShopData(api, "Willow Tutoring");

    typeNameAndSend(openDeletion(panel, "Willow Tutoring"), "Willow Tutoring");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "It is not clear whether Willow Tutoring was deleted. Could not reach the API. Check the connection and try again. Running it again is safe, and finishes the job if anything is left.",
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Run it again" }));

    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the workspace is already gone when the answer to a delete was lost", async () => {
    const api = fakeApi();
    const reallyDelete = api.deleteShop;
    vi.spyOn(api, "deleteShop").mockImplementationOnce(async (input) => {
      await reallyDelete(input);
      throw new ApiError(0, "network");
    });
    const panel = await openShopData(api, "Willow Tutoring");

    typeNameAndSend(openDeletion(panel, "Willow Tutoring"), "Willow Tutoring");
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Run it again" }));

    expect((await screen.findByRole("status")).textContent).toBe(
      "Willow Tutoring is already deleted. Nothing of it was left to delete.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Willow Tutoring" })).toBeNull());
  });

  it("holds the form open while the deletion is on its way", async () => {
    const api = fakeApi();
    const answer = deferred<DeletedShop>();
    vi.spyOn(api, "deleteShop").mockReturnValueOnce(answer.promise);
    const panel = await openShopData(api, "Willow Tutoring");
    const form = openDeletion(panel, "Willow Tutoring");

    typeNameAndSend(form, "Willow Tutoring");

    const busy = within(form).getByRole("button", { name: "Deleting" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect((within(form).getByRole("button", { name: "Keep the workspace" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(panel).getByRole("button", { name: "Delete this workspace" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(within(form).getByLabelText("Type the workspace's name to confirm: Willow Tutoring"), { key: "Escape" });
    expect(within(panel).getByRole("form", { name: "Delete Willow Tutoring?" })).toBe(form);

    const deleted = await createFakeApi({ now: () => NOW }).deleteShop({ tenant: "shop_sabaitea", confirmName: "Willow Tutoring" });
    if (isAwaitingOwner(deleted)) throw new Error("Willow Tutoring never went live, so it is deleted at once");
    answer.resolve(deleted);
    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
  });

  it("closes the form on Escape when nothing is on its way", async () => {
    const panel = await openShopData(fakeApi());
    const form = openDeletion(panel);

    fireEvent.keyDown(within(form).getByLabelText("Type the workspace's name to confirm: Northlight Studio"), { key: "Escape" });

    expect(within(panel).queryByRole("form")).toBeNull();
    expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Delete this workspace" }));
  });

  it("says nothing was deleted when the API could not record the deletion, and keeps the form for another try", async () => {
    const api = fakeApi();
    const remove = vi.spyOn(api, "deleteShop").mockRejectedValueOnce(new ApiError(503, "audit_unavailable"));
    const panel = await openShopData(api, "Willow Tutoring");
    const form = openDeletion(panel, "Willow Tutoring");

    typeNameAndSend(form, "Willow Tutoring");

    expect((await within(form).findByRole("alert")).textContent).toBe(
      "Nothing was deleted. The API could not record the deletion, so it did not start. It is safe to try again.",
    );
    // A refusal is not an unfinished deletion: nothing is shown above the tabs, and the shop stays.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Willow Tutoring" })).toBeTruthy();

    fireEvent.click(within(form).getByRole("button", { name: "Delete for good" }));

    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("says the workspace is already deleted when the API answers tenant_deleted", async () => {
    const api = fakeApi();
    vi.spyOn(api, "deleteShop").mockRejectedValueOnce(new ApiError(404, "tenant_deleted"));
    const panel = await openShopData(api);

    typeNameAndSend(openDeletion(panel));

    expect((await screen.findByRole("status")).textContent).toBe(
      "Northlight Studio is already deleted. Nothing of it was left to delete.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Northlight Studio" })).toBeNull();
  });

  it("shows any other refusal in the form, where nothing was deleted", async () => {
    const api = fakeApi();
    vi.spyOn(api, "deleteShop").mockRejectedValueOnce(new ApiError(403, "forbidden"));
    const panel = await openShopData(api);
    const form = openDeletion(panel);

    typeNameAndSend(form);

    expect((await within(form).findByRole("alert")).textContent).toBe(
      "Nothing was deleted. The API refused the operator key. Check the key, and that this browser is signed in to Cloudflare Access.",
    );
    // The form stays open with the name, so the operator can send it again once the key is right.
    expect((within(form).getByRole("button", { name: "Ask Fon to confirm" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Northlight Studio" })).toBeTruthy();
  });
});

describe("deleting a live workspace: waiting for its owner", () => {
  it("shows the link to copy and send the owner, and the workspace as waiting, deleting nothing", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const api = fakeApi();
    const panel = await openShopData(api);

    typeNameAndSend(openDeletion(panel));

    const box = await within(panel).findByRole("status");
    expect(within(box).getByText("Deletion link for Fon")).toBeTruthy();
    const link = within(box).getByLabelText("Deletion link") as HTMLInputElement;
    expect(link.value).toMatch(/^https:\/\/web\.test\/delete\/.+/);
    // The link expires at 10:00 on 24 November, which the console writes as "10:00" when the browser's clock says it is
    // that day, so both forms are accepted, as for DELETED_SABAI_TEA.
    expect(box.textContent).toMatch(
      /Send it to Fon on LINE\. Nothing is deleted until Fon says yes\. It works until (24 November )?10:00\./);
    fireEvent.click(within(box).getByRole("button", { name: "Copy deletion link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link.value));
    // The form has closed, focus is back on the button that opened it, and the shop says it is waiting.
    expect(within(panel).queryByRole("form")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Delete this workspace" })),
    );
    expect(screen.getByText("Deletion waiting for Fon")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Northlight Studio" })).toBeTruthy();
    expect(await api.listMessages("shop_northlight")).toHaveLength(7);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still shows the workspace as waiting, with the same link, after the console is opened again", async () => {
    const api = fakeApi();
    // Asked from an earlier visit to the console: this one knows of it only through the shop list.
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const asked = await api.deleteShop({ tenant: "shop_northlight", confirmName: "Northlight Studio" });
    if (!isAwaitingOwner(asked)) throw new Error("Northlight Studio is live, so its owner is asked");
    const panel = await openShopData(api);

    expect(screen.getByText("Deletion waiting for Fon")).toBeTruthy();
    expect((within(panel).getByLabelText("Deletion link") as HTMLInputElement).value).toBe(asked.confirmUrl);
  });

  it("shows the owner's answer once the list is refreshed", async () => {
    const api = fakeApi();
    const panel = await openShopData(api);
    typeNameAndSend(openDeletion(panel));
    const link = (await within(panel).findByLabelText("Deletion link")) as HTMLInputElement;
    const token = decodeURIComponent(link.value.split("/delete/")[1]!);

    await api.decideDeletion(token, false);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await within(panel).findByText(/^Fon chose to keep Northlight Studio's data (at|on 23 November at) 10:00\. Nothing was deleted\.$/))
      .toBeTruthy();
    expect(within(panel).queryByLabelText("Deletion link")).toBeNull();
    expect(screen.queryByText("Deletion waiting for Fon")).toBeNull();

    // Asked again, the owner says yes: the shop leaves the list.
    typeNameAndSend(openDeletion(panel));
    const again = (await within(panel).findByLabelText("Deletion link")) as HTMLInputElement;
    expect(again.value).not.toBe(link.value);
    await api.decideDeletion(decodeURIComponent(again.value.split("/delete/")[1]!), true);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Northlight Studio" })).toBeNull());
  });

  it("says when nobody answered in time, so a new request makes a new link", async () => {
    const api = fakeApi();
    const listAll = api.listShops;
    vi.spyOn(api, "listShops").mockImplementation(async () => (await listAll()).map((shop) =>
      shop.tenant === "shop_northlight"
        ? { ...shop, deletion: { state: "expired" as const, confirmUrl: "https://web.test/delete/old",
          expiresAt: "2026-11-23T02:00:00Z" } }
        : shop));
    const panel = await openShopData(api);

    expect(within(panel).getByText("Fon did not answer within 24 hours, so nothing was deleted. Delete again for a new link."))
      .toBeTruthy();
    expect(screen.queryByText("Deletion waiting for Fon")).toBeNull();
  });

  it("offers to finish a deletion the owner said yes to that did not finish", async () => {
    const api = fakeApi();
    const listAll = api.listShops;
    // As the API lists it: the owner's yes, and the deletion that has not finished.
    vi.spyOn(api, "listShops").mockImplementation(async () => (await listAll()).map((shop) =>
      shop.tenant === "shop_northlight"
        ? { ...shop, deletion: { state: "deleting" as const, confirmUrl: "https://web.test/delete/yes",
          expiresAt: "2026-11-24T02:00:00Z", decidedAt: "2026-11-23T02:30:00Z" }, deleting: { shopRecord: true } }
        : shop));
    const done: DeletedShop = { tasksWiped: 1, connectionsWiped: 1, schedulesWiped: 0, occurrencesWiped: 0,
      sessionsWiped: 0, deletedAt: "2026-11-23T03:00:00Z" };
    const remove = vi.spyOn(api, "deleteShop").mockResolvedValueOnce(done);
    const panel = await openShopData(api, "Northlight Studio", "Northlight Studio Deleting");

    expect(screen.getByText("Deletion not finished")).toBeTruthy();
    const alert = within(panel).getByRole("alert");
    expect(alert.textContent).toMatch(
      /^Fon said yes (at|on 23 November at) 09:30, but deleting Northlight Studio did not finish\. Part of its data is still stored\./);
    // One way to finish it, not a second note above the tabs.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(within(alert).getByRole("button", { name: "Finish deleting" }));

    expect((await screen.findByRole("status")).textContent).toMatch(
      /^Deleted Northlight Studio (at|on 23 November at) 10:00\. Removed 1 task with its replies, 1 LINE connection and the workspace's messages and payments\.$/);
    expect(remove).toHaveBeenCalledWith({ tenant: "shop_northlight", confirmName: "Northlight Studio" });
  });
});

describe("a deletion that stopped part way, as the workspace list reports it", () => {
  it("marks a workspace that never went live as deleting, and finishes its deletion with the same request", async () => {
    const api = fakeApi();
    const listAll = api.listShops;
    let stopped = true;
    vi.spyOn(api, "listShops").mockImplementation(async () => (await listAll()).map((shop) =>
      stopped && shop.tenant === "shop_sabaitea" ? { ...shop, deleting: { shopRecord: true } } : shop));
    const remove = vi.spyOn(api, "deleteShop");
    const panel = await openShopData(api, "Willow Tutoring", "Willow Tutoring Deleting");

    // The side menu, the shop's header and its data tab all say the deletion has not finished.
    expect(within(screen.getByRole("button", { name: "Willow Tutoring Deleting" })).getByText("Deleting")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Northlight Studio" })).toBeTruthy();
    expect(screen.getByText("Deletion not finished")).toBeTruthy();
    const alert = within(panel).getByRole("alert");
    expect(alert.textContent).toBe(
      "Deleting Willow Tutoring did not finish. Part of its data is deleted and the rest is still stored. Run it again to finish the job.Finish deleting",
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    stopped = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Finish deleting" }));

    expect((await screen.findByRole("status")).textContent).toMatch(DELETED_SABAI_TEA);
    expect(remove).toHaveBeenCalledWith({ tenant: "shop_sabaitea", confirmName: "Willow Tutoring" });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Willow Tutoring/ })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says it once when this console's own deletion stopped part way and the list then says so too", async () => {
    const api = fakeApi();
    const listAll = api.listShops;
    let stopped = false;
    vi.spyOn(api, "listShops").mockImplementation(async () => (await listAll()).map((shop) =>
      stopped && shop.tenant === "shop_sabaitea" ? { ...shop, deleting: { shopRecord: true } } : shop));
    vi.spyOn(api, "deleteShop").mockImplementationOnce(async () => {
      stopped = true;
      throw new ApiError(500, "wipe_incomplete", undefined, { failed: ["index"] });
    });
    const panel = await openShopData(api, "Willow Tutoring");

    typeNameAndSend(openDeletion(panel, "Willow Tutoring"), "Willow Tutoring");

    await screen.findByRole("button", { name: "Willow Tutoring Deleting" });
    expect(screen.getByText("Deletion not finished")).toBeTruthy();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain("Deleting Willow Tutoring did not finish.");
    expect(within(panel).queryByRole("alert")).toBeNull();
  });

  it("keeps a workspace whose own record is gone off the pages, and offers to finish its deletion above them", async () => {
    const api = fakeApi();
    const listAll = api.listShops;
    let stopped = true;
    // The API lists such a shop from its record of the deletion: its tenant and name, and nothing of its data.
    vi.spyOn(api, "listShops").mockImplementation(async () => [...(await listAll()),
      ...(stopped ? [{ tenant: "shop_khaosoi", name: "Noi Photography", ownerName: "", consent: false,
        deleting: { shopRecord: false } }] : [])]);
    const done: DeletedShop = { tasksWiped: 0, connectionsWiped: 0, schedulesWiped: 0, occurrencesWiped: 0,
      sessionsWiped: 0, deletedAt: "2026-11-23T03:00:00Z" };
    const remove = vi.spyOn(api, "deleteShop").mockImplementationOnce(async () => {
      stopped = false;
      return done;
    });
    await openShopData(api);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Deleting Noi Photography did not finish. Part of its data is deleted and the rest is still stored. Run it again to finish the job.Finish deleting",
    );
    // It cannot be opened, so it is in no list of shops to open.
    expect(screen.queryByRole("button", { name: /Noi Photography/ })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Northlight Studio");
    fireEvent.click(within(alert).getByRole("button", { name: "Finish deleting" }));

    expect((await screen.findByRole("status")).textContent).toMatch(
      /^Deleted Noi Photography (at|on 23 November at) 10:00\. Removed the workspace's messages and payments\.$/);
    expect(remove).toHaveBeenCalledWith({ tenant: "shop_khaosoi", confirmName: "Noi Photography" });
    expect(screen.queryByRole("alert")).toBeNull();
    // Northlight Studio, the shop on screen, stays where it was.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Northlight Studio");
  });

  it("shows one note, with the latest answer, when finishing such a deletion stops again", async () => {
    const api = fakeApi();
    const listAll = api.listShops;
    vi.spyOn(api, "listShops").mockImplementation(async () => [...(await listAll()),
      { tenant: "shop_khaosoi", name: "Noi Photography", ownerName: "", consent: false, deleting: { shopRecord: false } }]);
    const remove = vi.spyOn(api, "deleteShop")
      .mockRejectedValue(new ApiError(500, "wipe_incomplete", undefined, { failed: ["registry"] }));
    await openShopData(api);
    // The button is named "Deleting" while a run is on its way, so finding it by its own name waits that out.
    const finish = () => within(screen.getByRole("alert")).getByRole("button", { name: "Finish deleting" });

    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Finish deleting" }));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((finish() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(finish());

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(
      "Deleting Noi Photography still did not finish after 2 tries."));
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenLastCalledWith({ tenant: "shop_khaosoi", confirmName: "Noi Photography" });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
