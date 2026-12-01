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
  officeSharing: false, shopFeed: false, artifactLinks: false, skillLinks: false, buddyChat: false };

/// An API whose switches start as `start` and change as the API changes them.
function switchesApi(start: FeatureFlags = OFF, failWith?: unknown) {
  let flags = { ...start };
  const setFlag = vi.fn(async (flag: FeatureFlag, on: boolean) => {
    if (failWith) throw failWith;
    flags = { ...flags, [flag]: on };
    return { ...flags };
  });
  const getFlags = vi.fn(async () => ({ ...flags }));
  return { api: stubApi({ getFlags, setFlag }), setFlag, getFlags };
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
    expect(within(row("Buddy's chat")).getByText("buddyChat")).toBeTruthy();
  });

  it("asks in the row before turning a switch on, sends one request for a double press, and reads the switches again", async () => {
    const { api, setFlag, getFlags } = switchesApi();
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(screen.getByRole("button", { name: "Turn on Buddy's chat" }));
    const question = screen.getByRole("dialog", { name: "Turn on Buddy's chat?" });
    expect(question.textContent).toContain("Each message is one model call billed to the shop's monthly cap");
    expect(setFlag).not.toHaveBeenCalled();
    // Keeping it as it is sends nothing.
    fireEvent.click(within(question).getByRole("button", { name: "Keep it as it is" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setFlag).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Turn on Buddy's chat" }));
    const again = screen.getByRole("dialog", { name: "Turn on Buddy's chat?" });
    const yes = within(again).getByRole("button", { name: "Turn on" });
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(await screen.findByText("Buddy's chat is on now.")).toBeTruthy();
    expect(setFlag).toHaveBeenCalledTimes(1);
    expect(setFlag).toHaveBeenCalledWith("buddyChat", true);
    await waitFor(() => expect(within(row("Buddy's chat")).getByText("On")).toBeTruthy());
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

  it("says a change was not made, and reads the switches again so they show where each stands", async () => {
    const { api, getFlags } = switchesApi(OFF, new ApiError(503, "auth_unavailable"));
    renderWithApi(<SwitchesView onForget={() => undefined} />, api);
    await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(screen.getByRole("button", { name: "Turn on Cloud work" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn on" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The switches below were read again");
    await waitFor(() => expect(getFlags).toHaveBeenCalledTimes(2));
    expect(within(row("Cloud work")).getByText("Off")).toBeTruthy();
  });

  it("offers another key when the API refuses the operator key", async () => {
    const getFlags = vi.fn(() => Promise.reject(new ApiError(403, "forbidden")));
    const onForget = vi.fn();
    renderWithApi(<SwitchesView onForget={onForget} />, stubApi({ getFlags }));
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Enter another key" }));
    expect(onForget).toHaveBeenCalledTimes(1);
  });

  it("is in the console's side menu, and turns practice mode's switches", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = createFakeApi({ operatorKey: readOperatorKey, now: () => Date.parse("2026-12-01T03:00:00Z"),
      webOrigin: "https://web.test" });
    renderWithApi(<OpsConsole />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Switches" }));
    expect(await screen.findByRole("heading", { name: "Switches", level: 1 })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Turn on Messages in" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("Messages in is on now.")).toBeTruthy();
    expect((await api.getFlags()).officeInbound).toBe(true);
  });
});
