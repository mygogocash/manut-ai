import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { mayRequest, type MachineInfo, type MacRemote, type Machines } from "@manut/machine-client";
import type { Preference } from "@manut/remote-channel";
import { MachineManagement, MachineTelemetry, UpdateAll } from "../src/app/mac/Management";
import { en } from "../src/app/strings";

const info = (): MachineInfo => ({ binding: "test", grant: { level: "work", terminal: false, manage: true }, requests: ["status", "report", "update", "set_level", "pair_code", "pair_allow", "revoke"], status: {
  name: "Mini", atOnce: 3, working: 1, waiting: 2, asks: 1, disk: { level: "ok", free: 1e10 },
  version: "1.0.0", update: { newest: "1.1.0", state: "waiting", reason: null }, lanes: [{ id: "one", title: "Check receipts" }],
  keepAwake: true, tailscale: "on", roads: { relay: true, tailnet: true }, agents: [{ id: "claude", name: "Claude Code", ready: true, installed: true, enabled: true, signedIn: true }],
} });
function fixture() {
  const machine = info(); let preference: Preference = "normal";
  const view = { phase: "paired" as const, link: "live", machine, operation: { busy: false, confirm: null, note: null } };
  const update = vi.fn(async () => ({ t: "done" })), pairAllow = vi.fn(async () => ({ t: "done" }));
  const remote = { view, deviceId: "own", may: (name: string, request = {}, own = false) => view.link === "live" && mayRequest(machine, name, request, own),
    update, pairAllow, setLevel: vi.fn(async () => ({ t: "done" })), revoke: vi.fn(async () => ({ t: "done" })),
    details: vi.fn(async () => ({ t: "report", report: "masked report", connections: [{ id: "phone", name: "Phone", grant: { level: "answer", terminal: false, manage: false }, lastSeen: 1 }] })),
    pairCode: vi.fn(async () => ({ t: "pair_code", pairing: { phase: "showing", link: "made-up-code" } })),
  } as unknown as MacRemote;
  const machines = { entries: [{ id: "mini", remote }], preference: () => preference, setPreference: (_id: string, value: Preference) => { preference = value; } } as unknown as Machines;
  return { machine, remote, machines, update, pairAllow, view };
}
it("shows machine state and the remembered provider sign-out list after a loss", () => {
  const s = fixture(); render(<MachineTelemetry m={en.mac} info={s.machine} lastSeen={1} live={false} />);
  for (const text of ["Version: 1.0.0; newest: 1.1.0", "1 of 3 agents; 2 waiting; 1 asks waiting", "Keep awake: On", "Tailscale: On", "Roads on: Relay, Tailscale"]) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(/After a loss, sign out at these providers: Claude Code/)).toBeTruthy();
});
it("shows details only with Manage and the advertised report request, keeping options below the manager's ceiling", async () => {
  const s = fixture(); const shown = render(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  fireEvent.click(screen.getByTestId("machine-manage-details")); await screen.findByText("masked report");
  expect(screen.getByText("Phone")).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Work and Terminal" })).toBeNull(); expect(screen.queryByRole("option", { name: "Work, Terminal and Manage" })).toBeNull();
  s.machine.grant = { level: "work", terminal: false, manage: false };
  shown.rerender(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.queryByText("masked report")).toBeNull(); expect(screen.queryByTestId("machine-manage-details")).toBeNull(); expect(screen.queryByTestId("machine-manage-pair")).toBeNull();
  s.machine.grant = { level: "work", terminal: false, manage: true }; s.machine.requests = ["status"];
  shown.rerender(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.queryByTestId("machine-manage-details")).toBeNull();
});
it("carries the new device's digits and chosen level only after its form is submitted", async () => {
  const s = fixture(); render(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  fireEvent.click(screen.getByTestId("machine-manage-pair")); await screen.findByText("made-up-code");
  fireEvent.change(screen.getByLabelText("New device’s four digits"), { target: { value: "1234" } });
  expect(s.pairAllow).not.toHaveBeenCalled(); fireEvent.submit(screen.getByTestId("machine-pair-form"));
  await waitFor(() => expect(s.pairAllow).toHaveBeenCalledExactlyOnceWith("1234", { level: "answer", terminal: false, manage: false }));
});
it("names versions, restarts and turns in the confirmation, then Now sends only the named turns", async () => {
  const s = fixture(); const shown = render(<UpdateAll m={en.mac} machines={s.machines} />);
  fireEvent.click(screen.getByTestId("machines-update-open")); expect(screen.getByText(/Mini: 1.0.0 → 1.1.0; 1 lanes working; Will restart/)).toBeTruthy();
  expect(screen.getByText("Now stops these turns first: Check receipts")).toBeTruthy(); expect(screen.getByText(/Nothing resumes by itself/)).toBeTruthy();
  fireEvent.click(screen.getByTestId("machines-update-now"));
  await waitFor(() => expect(s.update).toHaveBeenCalledExactlyOnceWith(true, ["one"]));
});
it("lists a skipped machine and never sends it update", async () => {
  const s = fixture(); s.machines.setPreference("mini", "manual"); render(<UpdateAll m={en.mac} machines={s.machines} />);
  fireEvent.click(screen.getByTestId("machines-update-open")); expect(screen.getByText(/Skipped: Manual only/)).toBeTruthy(); fireEvent.click(screen.getByTestId("machines-update-idle"));
  expect(s.update).not.toHaveBeenCalled();
});

it("requires a fresh confirmation when the shown update version changes", async () => {
  const s = fixture(); const shown = render(<UpdateAll m={en.mac} machines={s.machines} />);
  fireEvent.click(screen.getByTestId("machines-update-open"));
  s.machine.status.update!.newest = "1.2.0"; shown.rerender(<UpdateAll m={en.mac} machines={s.machines} />);
  expect(screen.getByText(/Mini: 1.0.0 → 1.1.0/)).toBeTruthy(); fireEvent.click(screen.getByTestId("machines-update-now"));
  await screen.findByText(/The machine did not confirm this request/);
  expect(s.update).not.toHaveBeenCalled();
});
it("drops details when disconnected and never revives them after reconnect", async () => {
  const s = fixture(); const shown = render(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  fireEvent.click(screen.getByTestId("machine-manage-details")); await screen.findByText("masked report");
  s.view.link = "down"; shown.rerender(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.queryByText("masked report")).toBeNull();
  s.view.link = "live"; shown.rerender(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.queryByText("masked report")).toBeNull();
});
it("shows the road in use and a translated update failure without reflecting a machine's raw error", () => {
  const s = fixture(); s.machine.status.update = { newest: "1.1.0", state: "failed", reason: "expired" };
  const shown = render(<MachineTelemetry m={en.mac} info={s.machine} lastSeen={1} live={true} road="tailnet" />);
  expect(screen.getByText("Road in use: Tailscale")).toBeTruthy();
  expect(screen.getByText(/Did not become idle within a day/)).toBeTruthy();
  s.machine.status.update.reason = "unknown /private/machine-error";
  shown.rerender(<MachineTelemetry m={en.mac} info={s.machine} lastSeen={1} live={true} road="relay" />);
  expect(screen.queryByText(/private\/machine-error/)).toBeNull();
  expect(screen.getByText(/The update did not finish/)).toBeTruthy();
});

// Item 278g: what the machine is kept for, changed from afar. The browser's passkey prompt names nothing, so the page names the new role before the
// button; the client sends exactly the role chosen, and only where the machine serves `set_role` to this connection.
it("names the new role on the page before the passkey and sends exactly it, only where the machine serves set_role", async () => {
  const s = fixture();
  s.machine.requests = [...s.machine.requests, "projects", "set_role"];
  s.machine.status.role = { kind: "named" };
  const setRole = vi.fn(async () => ({ t: "done" }));
  Object.assign(s.remote, { setRole });
  Object.assign(s.view, { projects: [{ id: "shop", name: "Shop website", identity: null }, { id: "till", name: "Till", identity: null }] });
  const shown = render(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.getByText("Now: Only when picked by name")).toBeTruthy();
  expect((screen.getByTestId("machine-role-apply") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByTestId("machine-role-projects"));
  fireEvent.click(screen.getByTestId("machine-role-project-till"));
  expect(screen.getByTestId("machine-role-next").textContent).toBe("Your passkey is asked to change it to: Kept for Till");
  fireEvent.click(screen.getByTestId("machine-role-apply"));
  await waitFor(() => expect(setRole).toHaveBeenCalledExactlyOnceWith({ kind: "projects", projects: ["till"] }));
  await screen.findByText(/Changed\. Every device/);
  // Without Manage, or on a machine that does not serve it, there is nothing to change.
  s.machine.grant = { level: "work", terminal: false, manage: false };
  shown.rerender(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.queryByTestId("machine-role")).toBeNull();
  s.machine.grant = { level: "work", terminal: false, manage: true }; s.machine.requests = s.machine.requests.filter((r) => r !== "set_role");
  shown.rerender(<MachineManagement m={en.mac} remote={s.remote} machines={s.machines} id="mini" />);
  expect(screen.queryByTestId("machine-role")).toBeNull();
});
