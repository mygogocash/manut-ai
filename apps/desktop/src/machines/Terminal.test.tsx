// The Terminal card on a machine's row in Settings, Machines (item 108f): shown only while this connection may open one,
// the folder is the machine's own list or home, a failed open says so, Close ends the terminal, and a permission taken away
// ends an open one. The emulator itself needs a window; its rules are tested in terminalIo.test.ts.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { MachineTerminal, type MacRemote } from "@manut/machine-client";
import { MachineTerminalPanel } from "./Terminal";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: (run: () => unknown) => { hooks.effects.push(run); },
  useRef: (initial: unknown) => { const index = hooks.index++; hooks.values[index] ??= { current: initial }; return hooks.values[index]; },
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
function draw(view: () => ReactNode) { hooks.index = 0; hooks.effects = []; return elements(view()); }
const byId = (nodes: Element[], id: string) => { const found = nodes.filter((e) => e.props["data-testid"] === id); expect(found, id).toHaveLength(1); return found[0]!; };
const has = (nodes: Element[], id: string) => nodes.some((e) => e.props["data-testid"] === id);
const words = (nodes: Element[]) => nodes.flatMap((n) => typeof n.props.children === "string" ? [n.props.children] : []);
beforeEach(() => { hooks.values = []; hooks.index = 0; hooks.effects = []; });

function stand(opening: () => Promise<MachineTerminal | null> = async () => null) {
  const state = { allowed: true, phase: "paired" as "paired" | "unpaired", busy: false, confirm: null as unknown };
  const openTerminal = vi.fn(opening);
  const remote = {
    get view() { return { phase: state.phase, projects: [{ id: "shop", name: "Shop", identity: null }, { id: "till", name: "Till", identity: null }], operation: { busy: state.busy, note: null, confirm: state.confirm } }; },
    may: (name: string) => name === "term_open" && state.allowed,
    openTerminal,
  } as unknown as MacRemote;
  const view = () => <MachineTerminalPanel remote={remote} name="Mini" />;
  return { state, remote, openTerminal, view };
}
// The submit handler starts the open and returns nothing, so the answer is awaited by letting what is ready run.
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const submit = async (nodes: Element[]) => { nodes.find((n) => n.type === "form")!.props.onSubmit({ preventDefault() {} }); await flush(); };
const terminalOf = () => { const sent: string[] = []; const t = new MachineTerminal("0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f", async (name) => { sent.push(name); return true; }); return { t, sent }; };

it("shows nothing while this connection may not open a terminal", () => {
  const s = stand(); s.state.allowed = false;
  expect(draw(s.view)).toEqual([]);
});
it("offers home and the machine's own projects, and nothing else, once it is allowed", () => {
  const s = stand();
  const nodes = draw(s.view);
  expect(nodes.filter((n) => n.type === "option").map((n) => [n.props.value, n.props.children])).toEqual([["", "Home folder"], ["shop", "Shop"], ["till", "Till"]]);
  expect(byId(nodes, "machine-terminal-open").props.disabled).toBe(false);
  expect(nodes.find((n) => n.type === "section")?.props["aria-label"]).toBe("Terminal on Mini");
  expect(words(nodes).some((w) => w.includes("Mini") && w.includes("15 minutes"))).toBe(true);
});
it("cannot be pressed while the machine is busy, asking for a passkey, or unreachable", () => {
  for (const change of [(s: ReturnType<typeof stand>) => { s.state.busy = true; }, (s: ReturnType<typeof stand>) => { s.state.confirm = () => {}; }, (s: ReturnType<typeof stand>) => { s.state.phase = "unpaired"; }]) {
    hooks.values = []; const s = stand(); change(s);
    const nodes = draw(s.view);
    expect(byId(nodes, "machine-terminal-open").props.disabled).toBe(true);
    expect(nodes.find((n) => n.type === "select")?.props.disabled).toBe(true);
  }
});
it("opens in home, or in the project chosen, and says plainly when it could not", async () => {
  const s = stand();
  let nodes = draw(s.view);
  expect(words(nodes)).not.toContain("The terminal could not open. Try again.");
  await submit(nodes);
  expect(s.openTerminal).toHaveBeenLastCalledWith(null);
  nodes = draw(s.view);
  expect(words(nodes)).toContain("The terminal could not open. Try again.");
  nodes.find((n) => n.type === "select")!.props.onChange({ target: { value: "till" } });
  await submit(draw(s.view));
  expect(s.openTerminal).toHaveBeenLastCalledWith("till"); expect(s.openTerminal).toHaveBeenCalledTimes(2);
});
it("shows the screen and Close once opened, and Close ends the terminal and goes back to the form", async () => {
  const { t, sent } = terminalOf();
  const s = stand(async () => t);
  let nodes = draw(s.view);
  await submit(nodes);
  nodes = draw(s.view);
  expect(has(nodes, "machine-terminal-screen")).toBe(true); expect(has(nodes, "machine-terminal-open")).toBe(false);
  byId(nodes, "machine-terminal-close").props.onClick();
  await flush();
  expect(t.closed).toBe(true); expect(sent).toEqual(["term_close"]);
  nodes = draw(s.view);
  expect(has(nodes, "machine-terminal-open")).toBe(true); expect(has(nodes, "machine-terminal-screen")).toBe(false);
});
it("a permission taken away ends an open terminal and takes the card away", async () => {
  const { t, sent } = terminalOf();
  const s = stand(async () => t);
  let nodes = draw(s.view);
  await submit(nodes);
  nodes = draw(s.view);
  expect(has(nodes, "machine-terminal-screen")).toBe(true);
  s.state.allowed = false;
  nodes = draw(s.view);
  // The panel still shows the terminal until its effect has run, then ends it and goes.
  expect(has(nodes, "machine-terminal-screen")).toBe(true);
  for (const run of hooks.effects) run();
  await flush();
  expect(t.closed).toBe(true); expect(sent).toEqual(["term_close"]);
  expect(draw(s.view)).toEqual([]);
});
it("a terminal that opens after the card has gone is closed, not left open on the machine", async () => {
  const { t, sent } = terminalOf();
  let finish!: (term: MachineTerminal | null) => void;
  const s = stand(() => new Promise<MachineTerminal | null>((resolve) => { finish = resolve; }));
  const nodes = draw(s.view);
  // The first effect is the card's own: what it returns runs when the card goes.
  const unmount = hooks.effects[0]!() as () => void;
  nodes.find((n) => n.type === "form")!.props.onSubmit({ preventDefault() {} });
  unmount();
  finish(t); await flush();
  expect(t.closed).toBe(true); expect(sent).toEqual(["term_close"]);
  // An opening that failed after the card went has nothing to close and nothing to show.
  const again = stand(() => new Promise<MachineTerminal | null>((resolve) => { finish = resolve; }));
  hooks.values = [];
  const redrawn = draw(again.view); const gone = hooks.effects[0]!() as () => void;
  redrawn.find((n) => n.type === "form")!.props.onSubmit({ preventDefault() {} });
  gone(); finish(null); await flush();
  expect(words(draw(again.view))).not.toContain("The terminal could not open. Try again.");
});
