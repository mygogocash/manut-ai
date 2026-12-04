// What a quiet AutoPull and KeptLanes still do (item 251e). The owner's view draws neither the pull's line nor the kept folders, and
// keeps what each does for the person without being asked: Settings › Source control › Automatically pull, and Settings › Worktrees'
// removal of the folders of lanes whose pull request merged. A view changes what is drawn and never what is done, so a switch the
// person turned on keeps working when the view changes.
//
// A component's effects do not run when it is drawn with react-dom/server, so the effects a draw asks for are collected here and run as
// a mounted component would run them, against the browser stand-in for the shell, whose calls are recorded.
import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { getHost, type MockCall } from "../sessions/host";
import { getSessions } from "../sessions/sessions";
import { setSourceSettings } from "../lib/sourceControl";
import { setWorktreeSettings } from "../lib/worktrees";
import { AutoPull, pullIfDue, resetAutoPull } from "./AutoPull";
import { KeptLanes } from "./KeptLanes";

const effects = vi.hoisted(() => ({ asked: [] as (() => void | (() => void))[] }));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useEffect: (run: () => void | (() => void)) => void effects.asked.push(run) }));

const ROOT = "/w/shop";
let saved: Map<string, string>;
let calls: MockCall[];
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  calls = [];
  Object.assign(globalThis, { __manutSessionCalls: calls, __manutPulled: { [ROOT]: { done: true, why: "pulled", branch: "main", remote: "origin", from: "a1b2c3d", to: "e4f5a6b", count: 3 } } });
  resetAutoPull();
  setLang("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (globalThis as { __manutPulled?: unknown }).__manutPulled;
});

/** Draws `el`, then runs the effects it asked for, as mounting it would. */
function mount(el: ReactElement): { html: string; unmount: () => void } {
  effects.asked.length = 0;
  const html = renderToString(el);
  const cleanups = effects.asked.map((run) => run()).filter((c): c is () => void => typeof c === "function");
  return { html, unmount: () => cleanups.forEach((c) => c()) };
}
const ops = (op: string) => calls.filter((c) => c.op === op);

describe("Automatically pull, in the owner's view", () => {
  it("draws the line of what the last pull did, and a quiet one draws nothing of it", async () => {
    setSourceSettings({ autoPull: true });
    await pullIfDue(ROOT, 1_000_000);
    expect(renderToString(createElement(AutoPull, { root: ROOT }))).toContain('data-testid="auto-pull"');
    expect(renderToString(createElement(AutoPull, { root: ROOT, quiet: true }))).toBe("");
  });

  it("still asks for the pull while the switch is on, drawing nothing", () => {
    setSourceSettings({ autoPull: true });
    const m = mount(createElement(AutoPull, { root: ROOT, quiet: true }));
    m.unmount();
    expect(m.html).toBe("");
    expect(ops("source.pull").map((c) => c.cwd)).toEqual([ROOT]);
  });

  it("asks for nothing while the switch is off, as the developer's does not either", () => {
    mount(createElement(AutoPull, { root: ROOT, quiet: true })).unmount();
    mount(createElement(AutoPull, { root: ROOT })).unmount();
    expect(ops("source.pull")).toEqual([]);
  });

  it("asks as often as the developer's does: once for the project, not again within fifteen minutes", () => {
    setSourceSettings({ autoPull: true });
    mount(createElement(AutoPull, { root: ROOT })).unmount();
    mount(createElement(AutoPull, { root: ROOT, quiet: true })).unmount();
    expect(ops("source.pull")).toHaveLength(1);
  });
});

describe("removing the folders of merged lanes, in the owner's view", () => {
  const board = { root: ROOT, board: true };

  it("draws the kept folders' list, and a quiet one draws nothing of it", () => {
    expect(renderToString(createElement(KeptLanes, board))).toContain("No lanes here.");
    expect(renderToString(createElement(KeptLanes, { ...board, quiet: true }))).toBe("");
  });

  it("still removes the folders of merged lanes while its switch is on, drawing nothing", () => {
    setWorktreeSettings({ cleanMerged: true });
    const m = mount(createElement(KeptLanes, { root: ROOT, quiet: true }));
    m.unmount();
    expect(m.html).toBe("");
    expect(ops("lane.clean").map((c) => c.cwd)).toEqual([ROOT]);
  });

  it("removes nothing while its switch is off, quiet or not", () => {
    mount(createElement(KeptLanes, { root: ROOT, quiet: true })).unmount();
    mount(createElement(KeptLanes, { root: ROOT })).unmount();
    expect(ops("lane.clean")).toEqual([]);
  });

  it("reads no list of kept folders when it draws none, and the developer's reads it", () => {
    const read = vi.spyOn(getHost(), "laneList");
    setWorktreeSettings({ cleanMerged: true });
    mount(createElement(KeptLanes, { root: ROOT, quiet: true })).unmount();
    expect(read).not.toHaveBeenCalled();
    mount(createElement(KeptLanes, { root: ROOT })).unmount();
    expect(read).toHaveBeenCalledWith(ROOT);
  });

  it("passes the folders its sessions still hold to the clean-up, so a lane in use is never removed, whichever way it is drawn", () => {
    getSessions().restore([{ id: "held", agent: "claude", cwd: ROOT, title: "Fix the totals", view: "chat", running: false, messages: [], lane: { name: "kit/totals", base: "main", dir: "/lanes/shop/totals", worktree: "/lanes/shop/totals" } }] as never);
    setWorktreeSettings({ cleanMerged: true });
    mount(createElement(KeptLanes, { root: ROOT, quiet: true })).unmount();
    expect(ops("lane.clean")[0]).toMatchObject({ cwd: ROOT, held: ["/lanes/shop/totals"] });
  });
});
