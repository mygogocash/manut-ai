import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type FeatureFlag, type FeatureFlags } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { SwitchesView } from "../src/ops/SwitchesView";
import { switchesWords } from "../src/ops/words";
import { renderWithApi, stubApi } from "./helpers";

// The console's Switches page (docs/turning-on.md, "Turning on for Cohort A"): every switch as the API reads it, each turned
// only after a question in its row, one request at a time, and read again after every change, whether it went through or not.

const OFF: FeatureFlags = { officeCloud: false, officeRoutines: false, officeExternalWrites: false, officeInbound: false,
  officeSharing: false, shopFeed: false, artifactLinks: false, skillLinks: false, chatLinks: false, buddyChat: false, chatJobs: false,
  ownerLine: false, stripePayments: false, reports: false };

/// An API whose switches start as `start` and change as the API changes them. `reads.fail` makes every read from then on fail.
function switchesApi(start: FeatureFlags = OFF, failWith?: unknown) {
  let flags = { ...start };
  const reads = { fail: null as unknown };
  const setFlag = vi.fn(async (flag: FeatureFlag, on: boolean) => {
    if (failWith) throw failWith;
    flags = { ...flags, [flag]: on };
    return { ...flags };
  });
  const getFlags = vi.fn(async () => {
    if (reads.fail) throw reads.fail;
    return { ...flags };
  });
  return { api: stubApi({ getFlags, setFlag }), setFlag, getFlags, reads, set: (next: FeatureFlags) => (flags = { ...next }) };
}

const row = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

describe("the Switches page", () => {
  it("lists every switch the API has, each with its words, and all of them off as every environment starts", async () => {
    const { api } = switchesApi();
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    const list = await screen.findByRole("list", { name: "Switches" });
    const rows = within(list).getAllByRole("listitem");
    // The page names every switch the API's type has, once.
    expect(switchesWords.rows.map((one) => one.flag).sort()).toEqual(Object.keys(OFF).sort());
    expect(rows).toHaveLength(Object.keys(OFF).length);
    for (const item of rows) expect(within(item).getByText("Off")).toBeTruthy();
    expect(within(row("Manut's chat")).getByText("buddyChat")).toBeTruthy();
  });

  it("asks in the row before turning a switch on, sends one request for a double press, and reads the switches again", async () => {
    const { api, setFlag, getFlags } = switchesApi();
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(screen.getByRole("button", { name: "Turn on Manut's chat" }));
    const question = screen.getByRole("dialog", { name: "Turn on Manut's chat?" });
    expect(question.textContent).toContain("Each message is one model call billed to the workspace's monthly cap");
    expect(setFlag).not.toHaveBeenCalled();
    // Keeping it as it is sends nothing.
    fireEvent.click(within(question).getByRole("button", { name: "Keep it as it is" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setFlag).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Turn on Manut's chat" }));
    const again = screen.getByRole("dialog", { name: "Turn on Manut's chat?" });
    const yes = within(again).getByRole("button", { name: "Turn on" });
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(await screen.findByText("Manut's chat is on now.")).toBeTruthy();
    expect(setFlag).toHaveBeenCalledTimes(1);
    expect(setFlag).toHaveBeenCalledWith("buddyChat", true);
    await waitFor(() => expect(within(row("Manut's chat")).getByText("On")).toBeTruthy());
    expect(getFlags).toHaveBeenCalledTimes(2);
    // Only that switch changed.
    expect(within(row("Cloud work")).getByText("Off")).toBeTruthy();
  });

  it("turns a switch off after saying that what it allows stops at once", async () => {
    const { api, setFlag } = switchesApi({ ...OFF, officeInbound: true });
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    expect(within(row("Messages in")).getByText("On")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off Messages in" }));
    const question = screen.getByRole("dialog", { name: "Turn off Messages in?" });
    expect(question.textContent).toContain("What it allows stops at once");
    fireEvent.click(within(question).getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Messages in is off now.")).toBeTruthy();
    expect(setFlag).toHaveBeenCalledWith("officeInbound", false);
  });

  it("says a change may or may not have landed, and shows each switch again once a read says where it stands", async () => {
    const { api, getFlags } = switchesApi(OFF, new ApiError(503, "auth_unavailable"));
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(screen.getByRole("button", { name: "Turn on Cloud work" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn on" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The switch may or may not have changed.");
    expect(alert.textContent).not.toContain("read again");
    await waitFor(() => expect(getFlags).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(row("Cloud work")).getByText("Off")).toBeTruthy());
  });

  it("shows no switch as on or off once a read fails after a change, and offers to read them again", async () => {
    const { api, reads, set } = switchesApi(OFF, new ApiError(503, "auth_unavailable"));
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    reads.fail = new ApiError(0, "network");
    fireEvent.click(screen.getByRole("button", { name: "Turn on Cloud work" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn on" }));
    // Both are said: the change may or may not have landed, and the switches could not be read to tell.
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    const said = screen.getAllByRole("alert").map((alert) => alert.textContent ?? "");
    expect(said[0]).toContain("The switch may or may not have changed.");
    expect(said[1]).toContain("could not be read again, so none is shown as on or off");
    // No row shows what the first read said, and none can be turned until the switches are read.
    const list = screen.getByRole("list", { name: "Switches" });
    for (const item of within(list).getAllByRole("listitem")) {
      expect(within(item).getByText("Not read")).toBeTruthy();
      expect(within(item).queryByText("Off")).toBeNull();
      expect(within(item).queryByRole("button")).toBeNull();
    }
    // The change had landed after all: reading again shows it.
    reads.fail = null;
    set({ ...OFF, officeCloud: true });
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    await waitFor(() => expect(within(row("Cloud work")).getByText("On")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Turn off Cloud work" })).toBeTruthy();
    expect(screen.queryByText(/could not be read again/)).toBeNull();
  });

  it("says a change went through even when the read after it fails, and still shows no stale state", async () => {
    const { api, reads, setFlag } = switchesApi();
    // The client reads the switches inside setFlag, so a change that resolves was confirmed; the page's own read then fails.
    setFlag.mockImplementationOnce(async (flag: FeatureFlag, on: boolean) => {
      reads.fail = new ApiError(503, "auth_unavailable");
      return { ...OFF, [flag]: on };
    });
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(screen.getByRole("button", { name: "Turn on Routines" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("Routines is on now.")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("could not be read again");
    expect(within(row("Routines")).getByText("Not read")).toBeTruthy();
    expect(within(row("Routines")).queryByText("Off")).toBeNull();
  });

  it("says Reading in each row while the switches are read again, never the last read's state", async () => {
    let answer: (flags: FeatureFlags) => void = () => undefined;
    const getFlags = vi.fn()
      .mockResolvedValueOnce({ ...OFF })
      .mockImplementationOnce(() => new Promise<FeatureFlags>((resolve) => (answer = resolve)));
    renderWithApi(<SwitchesView onForget={() => undefined} />, stubApi({ getFlags }));
    await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(within(row("Messages in")).getByText("Reading")).toBeTruthy());
    expect(within(row("Messages in")).queryByText("Off")).toBeNull();
    answer({ ...OFF, officeInbound: true });
    await waitFor(() => expect(within(row("Messages in")).getByText("On")).toBeTruthy());
  });

  it("offers another key when the API refuses the operator key", async () => {
    const getFlags = vi.fn(() => Promise.reject(new ApiError(403, "forbidden")));
    const onForget = vi.fn();
    renderWithApi(<SwitchesView onForget={onForget} />, stubApi({ getFlags }));
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Enter another key" }));
    expect(onForget).toHaveBeenCalledTimes(1);
  });

  it("is in the console's side menu, and turns practice mode's switches, which stop practice work as the API's do", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = createFakeApi({ operatorKey: readOperatorKey, now: () => Date.parse("2026-12-01T03:00:00Z"),
      webOrigin: "https://web.test" });
    renderWithApi(<OpsConsole />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Switches" }));
    expect(await screen.findByRole("heading", { name: "Switches", level: 1 })).toBeTruthy();
    // Practice is a pilot under way: Messages in starts on there (test/practiceSwitches.test.ts has what each switch stops).
    fireEvent.click(await screen.findByRole("button", { name: "Turn off Messages in" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Messages in is off now.")).toBeTruthy();
    expect((await api.getFlags()).officeInbound).toBe(false);
  });
});
