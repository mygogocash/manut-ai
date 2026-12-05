// Another machine's phone simulators on the desktop (item 277, Simulators.tsx): offered only with Work, listed once the person
// opens the card, Start and Shut down through the machine, a screen on 108g's picture screen with control only for an Android
// device, and no Erase anywhere. Hook state is kept between explicit redraws, as the other element-handler tests here do.
import { Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MachinePreview, type MacRemote, type SimListing } from "@manut/machine-client";
import { MachineSimulatorsPanel } from "./Simulators";
import { PreviewScreen } from "./Preview";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useCallback: (run: () => unknown) => run,
  useEffect: (run: () => unknown) => { hooks.effects.push(run); },
  useRef: (initial: unknown) => { const index = hooks.index++; hooks.values[index] ??= { current: initial }; return hooks.values[index]; },
  useState: (initial: unknown) => {
    const index = hooks.index++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === "function" ? next(hooks.values[index]) : next; }];
  },
}));
type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const draw = (remote: MacRemote) => { hooks.index = 0; hooks.effects = []; return elements(<>{MachineSimulatorsPanel({ remote })}</>); };
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const byId = (nodes: Element[], id: string) => nodes.filter((n) => n.props["data-testid"] === id);
const ID = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";
const LISTING: SimListing = { ios: "ready", android: "ready", devices: [
  { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" },
  { id: PIXEL, name: "Pixel_Test_API_36", platform: "android", system: "Android", state: "off" },
] };

beforeEach(() => { hooks.values = []; hooks.index = 0; hooks.effects = []; vi.useFakeTimers(); vi.stubGlobal("document", { visibilityState: "visible" }); });
const stops: (() => void)[] = [];
afterEach(() => { stops.splice(0).forEach((stop) => stop()); vi.useRealTimers(); vi.unstubAllGlobals(); });

function stand(listing: SimListing | null = LISTING) {
  const state = { allowed: true };
  const preview = new MachinePreview(ID, async () => ({ t: "done" }));
  const remote = {
    may: (name: string) => state.allowed && name === "sim_list",
    get view() { return { phase: "paired", operation: { busy: false, confirm: null } }; },
    listSimulators: vi.fn(async () => listing),
    powerSimulator: vi.fn(async () => ({ t: "done" })),
    openSimulator: vi.fn(async () => preview),
  } as unknown as MacRemote & { listSimulators: ReturnType<typeof vi.fn>; powerSimulator: ReturnType<typeof vi.fn<() => Promise<unknown>>>; openSimulator: ReturnType<typeof vi.fn> };
  return { state, remote, preview };
}
/** Opens the card and lets its first listing come, as the person's press does. */
async function opened(s: ReturnType<typeof stand>) {
  draw(s.remote);
  byId(draw(s.remote), "machine-simulators-toggle")[0]!.props.onClick();
  draw(s.remote);
  // The card stays mounted for the rest of the test (its `here` mark must stay true); the effects end when the test does.
  stops.push(...hooks.effects.map((run) => run()).filter((c) => typeof c === "function") as (() => void)[]);
  await flush();
  return { nodes: draw(s.remote), cleanup: () => undefined };
}

it("is offered only with Work, and asks the machine for nothing until the card is opened", () => {
  const s = stand();
  s.state.allowed = false;
  expect(draw(s.remote).filter((n) => n.type !== Fragment)).toEqual([]);
  s.state.allowed = true;
  const nodes = draw(s.remote);
  expect(byId(nodes, "machine-simulators")).toHaveLength(1);
  expect(byId(nodes, "machine-simulators-toggle")[0]!.props["aria-expanded"]).toBe(false);
  expect(s.remote.listSimulators).not.toHaveBeenCalled();
});

it("lists the devices once opened, offers Start for an off device and Show screen for an on one, and never Erase", async () => {
  const s = stand();
  const { nodes, cleanup } = await opened(s);
  cleanup();
  expect(s.remote.listSimulators).toHaveBeenCalledTimes(1);
  expect(byId(nodes, "machine-simulator")).toHaveLength(2);
  expect(byId(nodes, "machine-simulator-start")).toHaveLength(1);
  expect(byId(nodes, "machine-simulator-show")).toHaveLength(1);
  expect(byId(nodes, "machine-simulator-stop")).toHaveLength(1);
  expect(nodes.some((n) => n.type === "button" && /erase/i.test(String(n.props.children)))).toBe(false);
});

it("says a machine with neither tool has no simulators, and a failed listing as failed", async () => {
  let s = stand({ ios: "missing", android: "missing", devices: [] });
  let r = await opened(s); r.cleanup();
  expect(r.nodes.some((n) => n.type === "p" && String(n.props.children).includes("neither Xcode nor Android Studio"))).toBe(true);
  hooks.values = [];
  s = stand(null);
  r = await opened(s); r.cleanup();
  expect(r.nodes.find((n) => n.props.role === "alert")?.props.children).toContain("did not list");
});

it("starts a device through the machine and offers nothing until a listing asked afterwards has come", async () => {
  const s = stand();
  const { nodes, cleanup } = await opened(s);
  cleanup();
  const start = byId(nodes, "machine-simulator-start")[0]!;
  let release!: () => void;
  s.remote.powerSimulator.mockImplementation(() => new Promise<unknown>((r) => { release = () => { r({ t: "done" }); }; }));
  const pending = start.props.onClick();
  await flush();
  expect(byId(draw(s.remote), "machine-simulator-start")[0]!.props.disabled).toBe(true);
  release();
  await pending;
  await flush();
  expect(s.remote.powerSimulator).toHaveBeenCalledWith(PIXEL, "boot");
  expect(s.remote.listSimulators).toHaveBeenCalledTimes(2);
  expect(byId(draw(s.remote), "machine-simulator-start")[0]!.props.disabled).toBe(false);
});

it("shows an iPhone screen as pictures only", async () => {
  const s = stand(withOn());
  const { nodes, cleanup } = await opened(s);
  cleanup();
  await byId(nodes, "machine-simulator-show")[0]!.props.onClick();
  await flush();
  const screen = draw(s.remote).find((n) => n.type === PreviewScreen)!;
  expect(s.remote.openSimulator).toHaveBeenCalledWith(IPHONE);
  expect(screen.props.controls).toBe(false);
});

it("shows an Android screen with control, and checks typing before anything is sent", async () => {
  const s = stand(withOn());
  const { nodes, cleanup } = await opened(s);
  cleanup();
  await byId(nodes, "machine-simulator-show")[1]!.props.onClick();
  await flush();
  const screen = draw(s.remote).find((n) => n.type === PreviewScreen)!;
  expect(s.remote.openSimulator).toHaveBeenCalledWith(PIXEL);
  expect(screen.props.controls).toBe(true);
  const typable = screen.props.typable as (text: string) => string | null;
  expect(typable("hello world 100%sure")).toBeNull();
  expect(typable("สวัสดี")).toContain("English letters");
  expect(typable("a%sb%sc%sd%se%sf%sg%sh%si")).toContain("seven");
});

it("says so when a screen cannot open", async () => {
  const s = stand(withOn());
  s.remote.openSimulator.mockResolvedValue(null);
  const { nodes, cleanup } = await opened(s);
  cleanup();
  await byId(nodes, "machine-simulator-show")[0]!.props.onClick();
  await flush();
  expect(draw(s.remote).find((n) => n.props.role === "alert")?.props.children).toContain("could not open");
});

/** Both devices on, so each has a screen to show. */
function withOn(): SimListing { return { ...LISTING, devices: LISTING.devices.map((d) => ({ ...d, state: "on" as const })) }; }

it("keeps a screen that closed itself after a failure on show until the person closes it", async () => {
  const s = stand(withOn());
  const { nodes, cleanup } = await opened(s);
  cleanup();
  await byId(nodes, "machine-simulator-show")[0]!.props.onClick();
  await flush();
  // The picture screen closes its preview when a picture fails, and says so; a later redraw must not take the message away.
  await s.preview.close();
  const screen = draw(s.remote).find((n) => n.type === PreviewScreen)!;
  expect(screen).toBeTruthy();
  screen.props.close();
  expect(draw(s.remote).find((n) => n.type === PreviewScreen)).toBeUndefined();
});
