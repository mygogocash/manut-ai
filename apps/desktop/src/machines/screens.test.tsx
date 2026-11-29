import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { MachinesView, revokeMachine, type MachinesViewProps } from "../settings/MachinesPage";
import { MachineChip } from "./MachineChip";
import { MachineRowsView } from "./MachineRows";
import { NewMachineThreadForm } from "./NewMachineThread";
import { machineChats, summaryOf } from "./view";
import { clientFixture, HOST } from "./testkit/client";

// Match the repository's element-handler tests, retaining hook state between explicit redraws without a DOM.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: () => {}, useId: () => "test-control",
  useState: (initial: unknown) => {
    const index = hooks.index++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === "function" ? next(hooks.values[index]) : next; }];
  },
}));
type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  if (typeof node.type === "function") return elements((node.type as (p: any) => ReactNode)(node.props));
  return [node, ...elements(node.props.children)];
}
function draw(view: () => ReactNode) { hooks.index = 0; return elements(view()); }
function byId(nodes: Element[], id: string) {
  const found = nodes.filter((e) => e.props["data-testid"] === id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
}
const event = { preventDefault() {} };
beforeEach(() => { hooks.values = []; hooks.index = 0; });

it("Start is disabled until the chip names Freest or a picked machine, including an unnamed machine", async () => {
  const s = await clientFixture();
  try {
    const initial = { agent: "claude", target: "freest", folder: null };
    const view = () => NewMachineThreadForm({ machines: s.machines, initial, close: vi.fn() });
    let nodes = draw(view);
    expect(byId(nodes, "machine-chip").props.children).toBe("Freest: Shop Mac");
    expect(byId(nodes, "machine-new-start").props.disabled).toBe(true);
    byId(nodes, "machine-new-title").props.onChange({ target: { value: "Checks" } });
    byId(nodes, "machine-new-message").props.onChange({ target: { value: "Run tests" } });
    nodes = draw(view);
    expect(byId(nodes, "machine-new-start").props.disabled).toBe(false);
    byId(nodes, "machine-new-machine").props.onChange({ target: { value: HOST } });
    s.state.name = "";
    await s.remote.refreshProjects();
    nodes = draw(view);
    expect(byId(nodes, "machine-chip").props.children).toBe("A machine");
    expect(byId(nodes, "machine-new-start").props.disabled).toBe(false);
    s.state.ready = false;
    await s.remote.refreshProjects();
    nodes = draw(view);
    expect(byId(nodes, "machine-new-start").props.disabled).toBe(true);
    await byId(nodes, "machine-new-thread").props.onSubmit(event);
    expect(s.sent.filter((m) => m.t === "start")).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("sends to the named machine only after Start, with the chip held while its passkey is in flight", async () => {
  const s = await clientFixture();
  try {
    let unlock!: () => void;
    const sign = s.keyring.signPasskey;
    s.keyring.signPasskey = async (request) => { await new Promise<void>((resolve) => { unlock = resolve; }); return sign(request); };
    const close = vi.fn();
    const view = () => NewMachineThreadForm({ machines: s.machines, initial: { agent: "claude", target: HOST, folder: null }, close });
    let nodes = draw(view);
    byId(nodes, "machine-new-title").props.onChange({ target: { value: "Checks" } });
    byId(nodes, "machine-new-message").props.onChange({ target: { value: "Run tests" } });
    nodes = draw(view);
    const pending = byId(nodes, "machine-new-thread").props.onSubmit(event);
    await vi.waitFor(() => expect(unlock).toBeTypeOf("function"));
    s.state.name = "Changed after Start";
    await s.remote.refreshProjects();
    expect(byId(draw(view), "machine-chip").props.children).toBe("Shop Mac");
    unlock(); await pending;
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(s.sent.filter((m) => m.t === "start").at(-1)).toMatchObject({ project: "shop", agent: "claude", title: "Checks", message: "Run tests", passkey: expect.any(Object) });
  } finally { s.machines.dispose(); }
});

it.each(["menu", "band"] as const)("marks %s rows by machine and opens exactly that machine's chat", async (variant) => {
  const s = await clientFixture();
  try {
    const chats = machineChats(s.machines), onOpen = vi.fn();
    const tree = MachineRowsView({ chats, variant, onOpen });
    expect(renderToString(tree)).toContain("Shop Mac");
    byId(elements(tree), `machine-row-open-${variant}`).props.onClick();
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ host: HOST, chat: "agent:one" }));
    expect(s.keyring.signed).toEqual([]);
    s.machines.setOnline(false);
    expect(machineChats(s.machines)).toEqual([]);
  } finally { s.machines.dispose(); }
});

function pageProps(over: Partial<MachinesViewProps> = {}): MachinesViewProps {
  return { availability: "ok", machines: [], pairing: null, onPair: vi.fn(), onCode: vi.fn(), onAgain: vi.fn(), onCancel: vi.fn(), onMakeKey: vi.fn(), onForget: vi.fn(), onRevoke: vi.fn(), ...over };
}
it("Machines shows none paired, paired, unreachable and revoked, keeping Forget available", async () => {
  const s = await clientFixture();
  try {
    let html = renderToString(<MachinesView {...pageProps()} />);
    expect(html).toContain("No machine is paired yet");
    expect(html).toContain('data-testid="machines-pair"');
    for (const [state, down, words] of [["live", null, "Connected"], ["down", "mac_away", "away or asleep"], ["forgotten", "revoked", "no longer knows this Mac"]] as const) {
      const machine = { ...summaryOf(HOST, s.remote), state, down, canRevoke: state === "live" };
      html = renderToString(<MachinesView {...pageProps({ machines: [machine] })} />);
      expect(html).toContain(words);
      expect(html).toContain('data-testid="machine-forget"');
      expect(html.includes('data-testid="machine-revoke"')).toBe(state === "live");
    }
  } finally { s.machines.dispose(); }
});

it("Forget and Revoke require separate deliberate presses and call different handlers", async () => {
  const s = await clientFixture();
  try {
    const props = pageProps({ machines: [summaryOf(HOST, s.remote)] });
    const view = () => MachinesView(props);
    let nodes = draw(view);
    byId(nodes, "machine-forget").props.onClick();
    expect(props.onForget).not.toHaveBeenCalled();
    byId(draw(view), "machine-forget-yes").props.onClick();
    expect(props.onForget).toHaveBeenCalledWith(HOST);
    expect(props.onRevoke).not.toHaveBeenCalled();
    nodes = draw(view);
    byId(nodes, "machine-revoke").props.onClick();
    nodes = draw(view);
    byId(nodes, "machine-revoke-card").props.onSubmit(event);
    expect(props.onRevoke).toHaveBeenLastCalledWith(HOST, "");
    byId(nodes, "machine-revoke-device").props.onChange({ target: { value: " other-device " } });
    byId(draw(view), "machine-revoke-card").props.onSubmit(event);
    expect(props.onRevoke).toHaveBeenLastCalledWith(HOST, "other-device");
  } finally { s.machines.dispose(); }
});

it("offers the shell's retry for a closed Revoke sheet in Settings", async () => {
  const s = await clientFixture("watch");
  try {
    const confirm = vi.fn();
    const machine = { ...summaryOf(HOST, s.remote), operation: { busy: false, note: "confirm" as const, confirm } };
    const nodes = draw(() => MachinesView(pageProps({ machines: [machine] })));
    byId(nodes, "machine-op-confirm").props.onClick();
    expect(confirm).toHaveBeenCalledOnce();
  } finally { s.machines.dispose(); }
});

it("the + menu's chip offers This Mac, Freest and named machines explicitly", () => {
  const targets = [{ id: "one", name: "Mac mini" }, { id: "two", name: "Laptop" }], onChange = vi.fn();
  const view = () => MachineChip({ targets, value: "one", onChange });
  expect(byId(draw(view), "session-machine-label").props.children).toBe("Mac mini");
  byId(draw(view), "session-machine").props.onClick();
  const nodes = draw(view);
  byId(nodes, "session-machine-freest").props.onClick();
  expect(onChange).toHaveBeenCalledWith("freest");
});

it("Settings reports self-revoke as Asked only when connected and able to send", async () => {
  const s = await clientFixture("watch");
  try {
    expect(await revokeMachine(s.remote, "")).toBe("machines.revokeAsked");
    s.machines.setOnline(false);
    s.sent.length = 0;
    expect(await revokeMachine(s.remote, "")).toBe("machines.revokeFailed");
    expect(s.sent).toEqual([]);
  } finally { s.machines.dispose(); }
});

it("pairing starts only from its code form and offers the shell's key from a deliberate press", () => {
  const onCode = vi.fn(), onMakeKey = vi.fn();
  let props = pageProps({ pairing: { phase: "form" }, onCode, onMakeKey });
  let nodes = draw(() => MachinesView(props));
  expect(byId(nodes, "machines-code-send").props.disabled).toBe(true);
  byId(nodes, "machines-code").props.onChange({ target: { value: "a pairing code" } });
  nodes = draw(() => MachinesView(props));
  nodes.find((e) => e.type === "form")!.props.onSubmit(event);
  expect(onCode).toHaveBeenCalledWith("a pairing code");
  props = pageProps({ pairing: { phase: "step", step: { step: "digits", digits: "1234" } }, onMakeKey });
  expect(renderToString(<MachinesView {...props} />)).toContain("1234");
  props = pageProps({ pairing: { phase: "step", step: { step: "passkey", make: vi.fn(), cancelled: true } }, onMakeKey });
  byId(draw(() => MachinesView(props)), "machines-make-key").props.onClick();
  expect(onMakeKey).toHaveBeenCalledOnce();
});
