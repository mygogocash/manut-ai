import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { MachineInfo } from "@manut/machine-client";
import { MachineManagement, MachineTelemetry, UpdateAll } from "./Management";
import { clientFixture, DEVICE, HOST, OTHER, settle } from "./testkit/client";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(), useEffect: () => {}, useId: () => "manage-test",
  useState: (initial: unknown) => { const index = hooks.index++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === "function" ? next(hooks.values[index]) : next; }]; },
}));
type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  if (typeof node.type === "function") return elements((node.type as (p: any) => ReactNode)(node.props));
  return [node, ...elements(node.props.children)];
}
function draw(view: () => ReactNode) { hooks.index = 0; return elements(view()); }
function byId(nodes: Element[], id: string) { const found = nodes.filter((e) => e.props["data-testid"] === id); expect(found, id).toHaveLength(1); return found[0]!; }
beforeEach(() => { hooks.values = []; hooks.index = 0; });
const info: MachineInfo = { binding: "channel", grant: { level: "work", terminal: false, manage: true }, requests: ["status", "list", "set_level", "report", "pair_code", "pair_allow", "update", "revoke"], status: {
  name: "Mini", version: "1.0.0", update: { newest: "1.1.0", state: "waiting", reason: null }, atOnce: 3, working: 2, waiting: 1, asks: 1,
  disk: { level: "low", free: 2e9 }, keepAwake: true, tailscale: "on", roads: { relay: true, tailnet: true }, lanes: [{ id: "one", title: "Check receipts" }],
  agents: [{ id: "claude", name: "Claude Code", ready: true, installed: true, enabled: true, signedIn: true }],
} };
async function fixture(manage = true, requests = info.requests) {
  const s = await clientFixture(); const ask = s.link.request;
  s.link.request = async (message) => {
    if (message.t === "status") return { t: "status", ...info, grant: { ...info.grant, manage } };
    if (message.t === "report") return { t: "report", report: "masked report", connections: [{ id: OTHER, name: "Phone", grant: { level: "answer", terminal: false, manage: false }, lastSeen: 1 }] };
    if (message.t === "pair_code") return { t: "pair_code", pairing: { phase: "showing", link: "made-up-code" } };
    return ask(message);
  };
  const old = s.link.request;
  s.link.request = async (message) => { const answer = await old(message); return message.t === "status" && answer ? { ...answer, requests } : answer; };
  await s.remote.refreshProjects();
  return s;
}
it("renders the complete status row and the last reported provider sign-outs after loss", () => {
  const html = renderToString(<MachineTelemetry info={info} lastSeen={1} live={false} />);
  for (const word of ["1.0.0", "1.1.0", "2 of 3 agents", "1 waiting", "1 asks waiting", "Low", "2.0 GB", "Keep awake: On", "Tailscale: On", "Relay, Tailscale", "installed On", "enabled On", "signed in On", "After a loss", "Waiting for idle"]) expect(html).toContain(word);
});
it("names the local network among the roads a machine has on, and as the road in use, only when the machine says so (item 108j)", () => {
  const withLocal: MachineInfo = { ...info, status: { ...info.status, roads: { relay: true, tailnet: false, local: true } } };
  const html = renderToString(<MachineTelemetry info={withLocal} lastSeen={1} live road="local" />);
  expect(html).toContain("Roads on: Relay, Local network");
  expect(html).toContain("Road in use: Local network");
  // a status with the door off, or one from a machine older than this road, says nothing of it
  const off: MachineInfo = { ...info, status: { ...info.status, roads: { relay: true, tailnet: true, local: false } } };
  expect(renderToString(<MachineTelemetry info={off} lastSeen={1} live road="relay" />)).not.toContain("Local network");
  expect(renderToString(<MachineTelemetry info={info} lastSeen={1} live road="relay" />)).not.toContain("Local network");
});
it("hides management on a connection without Manage or on an older machine that does not advertise the requests", async () => {
  for (const [manage, requests] of [[false, info.requests], [true, ["status", "list"]]] as const) {
    const s = await fixture(manage, [...requests]);
    try { const nodes = draw(() => <MachineManagement remote={s.remote} machines={s.machines} id={HOST} />);
      expect(nodes.some((n) => n.props["data-testid"] === "machine-manage-details")).toBe(false);
      expect(nodes.some((n) => n.props["data-testid"] === "machine-manage-pair")).toBe(false);
    } finally { s.machines.dispose(); hooks.values = []; }
  }
});
it("shows masked details and offers only levels within the manager's ceiling", async () => {
  const s = await fixture();
  try {
    const view = () => <MachineManagement remote={s.remote} machines={s.machines} id={HOST} />;
    byId(draw(view), "machine-manage-details").props.onClick(); await settle();
    const nodes = draw(view), options = nodes.filter((n) => n.type === "option").map((n) => n.props.children);
    expect(nodes.some((n) => n.type === "pre" && n.props.children === "masked report")).toBe(true);
    expect(options).toContain("Work and Manage"); expect(options).not.toContain("Work and Terminal"); expect(options).not.toContain("Work, Terminal and Manage");
    expect(nodes.some((n) => n.type === "strong" && n.props.children === "Phone")).toBe(true);
  } finally { s.machines.dispose(); }
});
it("forwards the new device's digits and selected bounded level, without pairing locally", async () => {
  const s = await fixture(); const pair = vi.spyOn(s.remote, "pairAllow").mockResolvedValue({ t: "done" });
  try {
    const view = () => <MachineManagement remote={s.remote} machines={s.machines} id={HOST} />;
    byId(draw(view), "machine-manage-pair").props.onClick(); await settle();
    let nodes = draw(view); byId(nodes, "machine-pair-digits").props.onChange({ target: { value: "1234" } });
    nodes = draw(view); await byId(nodes, "machine-pair-form").props.onSubmit({ preventDefault() {} });
    expect(pair).toHaveBeenCalledWith("1234", { level: "answer", terminal: false, manage: false });
    expect(s.remote.deviceId).toBe(DEVICE);
  } finally { s.machines.dispose(); }
});
it("confirms exact named turns and versions before Now, and sends no version or feed choice", async () => {
  const s = await fixture(); const update = vi.spyOn(s.remote, "update").mockResolvedValue({ t: "done" });
  try {
    const view = () => <UpdateAll machines={s.machines} />;
    byId(draw(view), "machines-update-open").props.onClick();
    const nodes = draw(view); expect(nodes.some((n) => typeof n.props.children === "string" && n.props.children.includes("Check receipts"))).toBe(true);
    byId(nodes, "machines-update-now").props.onClick(); await settle(); expect(update).toHaveBeenCalledExactlyOnceWith(true, ["one"]);
  } finally { s.machines.dispose(); }
});
it("lists Manual only as skipped and never sends its update", async () => {
  const s = await fixture(); const update = vi.spyOn(s.remote, "update");
  try {
    s.machines.setPreference(HOST, "manual"); const view = () => <UpdateAll machines={s.machines} />;
    byId(draw(view), "machines-update-open").props.onClick(); const nodes = draw(view);
    expect(byId(nodes, "machines-update-idle").props.disabled).toBe(true);
    expect(nodes.some((n) => typeof n.props.children === "string" && n.props.children.includes("Skipped: Manual only"))).toBe(true);
    byId(nodes, "machines-update-now").props.onClick(); await settle(); expect(update).not.toHaveBeenCalled();
  } finally { s.machines.dispose(); }
});
it("names the simulator tools a machine has, and says unknown for a machine that does not say (item 277)", () => {
  const both: MachineInfo = { ...info, status: { ...info.status, tools: { ios: true, android: true } } };
  expect(renderToString(<MachineTelemetry info={both} lastSeen={1} live />)).toContain("Phone simulator tools: Xcode, Android Studio");
  const ios: MachineInfo = { ...info, status: { ...info.status, tools: { ios: true, android: false } } };
  expect(renderToString(<MachineTelemetry info={ios} lastSeen={1} live />)).toContain("Phone simulator tools: Xcode<");
  const none: MachineInfo = { ...info, status: { ...info.status, tools: { ios: false, android: false } } };
  expect(renderToString(<MachineTelemetry info={none} lastSeen={1} live />)).toMatch(/Phone simulator tools: None/i);
  expect(renderToString(<MachineTelemetry info={info} lastSeen={1} live />)).toMatch(/Phone simulator tools: Not reported/);
});

it("adds each tool's version when the machine names one, and the plain name when it does not (item 277b)", () => {
  const withVersions: MachineInfo = { ...info, status: { ...info.status, tools: { ios: true, android: true, versions: { xcode: "16.2", emulator: "35.4.9" } } } };
  expect(renderToString(<MachineTelemetry info={withVersions} lastSeen={1} live />)).toContain("Phone simulator tools: Xcode 16.2, Android Studio (emulator 35.4.9)");
  const partly: MachineInfo = { ...info, status: { ...info.status, tools: { ios: true, android: true, versions: { xcode: "16.2" } } } };
  expect(renderToString(<MachineTelemetry info={partly} lastSeen={1} live />)).toContain("Phone simulator tools: Xcode 16.2, Android Studio<");
});

// Item 278g: what the machine is kept for, changed from afar. Offered only where the machine lets this connection send `set_role`, the new role
// is named on screen before the passkey, and Apply hands the client exactly the role chosen, which the passkey's sheet names again.
it("offers the role only where the machine serves set_role to this connection, names the new role, and sends exactly it", async () => {
  const s = await fixture(true, [...info.requests, "projects", "set_role"]);
  const setRole = vi.spyOn(s.remote, "setRole").mockResolvedValue({ t: "done" });
  try {
    const view = () => <MachineManagement remote={s.remote} machines={s.machines} id={HOST} />;
    let nodes = draw(view);
    expect(nodes.some((n) => typeof n.props.children === "string" && n.props.children.includes("Now: Takes any project"))).toBe(true);
    expect(byId(nodes, "machine-role-apply").props.disabled).toBe(true);
    byId(nodes, "machine-role-projects").props.onChange();
    nodes = draw(view);
    // None ticked yet: the new role takes nothing from afar, and says so before anything is sent.
    expect(byId(nodes, "machine-role-next").props.children).toBe("Your passkey is asked to change it to: Kept for projects it does not list now");
    byId(nodes, "machine-role-project-shop").props.onChange({ target: { checked: true } });
    nodes = draw(view);
    expect(byId(nodes, "machine-role-next").props.children).toBe("Your passkey is asked to change it to: Kept for Shop");
    await byId(nodes, "machine-role-apply").props.onClick(); await settle();
    expect(setRole).toHaveBeenCalledExactlyOnceWith({ kind: "projects", projects: ["shop"] });
    nodes = draw(view);
    byId(nodes, "machine-role-named").props.onChange();
    await byId(draw(view), "machine-role-apply").props.onClick(); await settle();
    expect(setRole).toHaveBeenLastCalledWith({ kind: "named" });
  } finally { s.machines.dispose(); }
});
it("shows no role change to a connection without Manage, or on a machine that does not serve it", async () => {
  for (const [manage, requests] of [[false, [...info.requests, "projects", "set_role"]], [true, [...info.requests, "projects"]]] as const) {
    const s = await fixture(manage, [...requests]);
    try { expect(draw(() => <MachineManagement remote={s.remote} machines={s.machines} id={HOST} />).some((n) => n.props["data-testid"] === "machine-role")).toBe(false); }
    finally { s.machines.dispose(); hooks.values = []; }
  }
});
