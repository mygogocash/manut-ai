// The Move to another machine sheet as the person sees it (item 108i): the list drawn whole before anything moves, what was held back
// and left out named, Move enabled only for this list, a machine and a folder, and a reason for every way a move stops. Drawn as the
// repository's other sheet tests are, with the hooks held in an array and no DOM; the steps behind it are moveRun.test.ts's.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { MoveList, MovePlan } from "@manut/machine-client";
import { t } from "../i18n";
import { MoveProjectView, machineWord, type MovePhase, type MoveViewProps } from "./MoveProject";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: () => {}, useId: () => "move-test",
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
const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join("") : isValidElement<Record<string, any>>(node) ? text(node.props.children) : node === null || node === undefined || typeof node === "boolean" ? "" : String(node));
const draw = (props: MoveViewProps) => elements(MoveProjectView(props));
const byId = (nodes: Element[], id: string) => {
  const found = nodes.filter((e) => e.props["data-testid"] === id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
};
const has = (nodes: Element[], id: string) => nodes.some((e) => e.props["data-testid"] === id);
beforeEach(() => { hooks.values = []; hooks.index = 0; });

const HEX = "a".repeat(64);
const plan = (extra: Partial<MovePlan> = {}): MovePlan => ({
  v: 1, name: "shop", current: "feat", branches: [{ name: "feat", tip: "a".repeat(40) }, { name: "main", tip: "b".repeat(40) }], remote: "https://example.com/shop/till.git",
  patch: { bytes: 2048, sha256: HEX, files: [{ path: "app.txt", bytes: 1024 }, { path: "src/x.txt", bytes: 1024 }] },
  files: [{ path: "notes.txt", bytes: 300, sha256: HEX, exec: false }, { path: "run.sh", bytes: 40, sha256: HEX, exec: true }],
  held: [], leftOut: [], submodules: false, ...extra,
});
const list = (p = plan()): MoveList => ({
  plan: p,
  available: [{ name: "feat", tip: "a".repeat(40), current: true, base: false }, { name: "main", tip: "b".repeat(40), current: false, base: true }, { name: "extra", tip: "c".repeat(40), current: false, base: false }],
  estimate: 5 * 1024 * 1024,
});
const view = (phase: MovePhase, extra: Partial<MoveViewProps> = {}): MoveViewProps => ({
  phase, picks: null, targets: [{ id: "H1", name: "Mac mini" }], target: "", folder: "", onPick: vi.fn(), onTarget: vi.fn(), onFolder: vi.fn(), onMove: vi.fn(), onCancel: vi.fn(), onClose: vi.fn(), onAgain: vi.fn(), ...extra,
});

it("draws the list whole: the branches picked, the changes, the new files, the remote without a user, the size, and what never moves", () => {
  const nodes = draw(view({ at: "ready", list: list() }));
  expect(byId(nodes, "move-project").props["aria-label"]).toBe("Move shop to another machine");
  const box = (name: string) => byId(nodes, `move-branch-${name}`).props;
  expect([box("feat").checked, box("main").checked, box("extra").checked]).toEqual([true, true, false]);
  // the branch checked out here always goes: its box is checked and cannot be changed
  expect(box("feat").disabled).toBe(true);
  expect(box("main").disabled).toBe(false);
  const lines = text(byId(nodes, "move-list").props.children);
  expect(lines).toContain("2 files, 2.0 KB");
  expect(lines).toContain("2 files, 340 B");
  expect(lines).toContain("About 5.0 MB in all");
  expect(text(byId(nodes, "move-remote").props.children)).toBe("Remote address, without any user or password: https://example.com/shop/till.git");
  const all = text(nodes.map((n) => n.props.children));
  expect(all).toContain("Nothing is deleted here or there");
  expect(all).toContain("Never moved: files git ignores (such as .env)");
  expect(has(nodes, "move-held")).toBe(false);
  expect(has(nodes, "move-left")).toBe(false);
});

it("says so when no remote address goes, and when submodules do not", () => {
  const nodes = draw(view({ at: "ready", list: list(plan({ remote: null, submodules: true })) }));
  expect(text(byId(nodes, "move-remote").props.children)).toContain("No remote address goes");
  expect(text(nodes.map((n) => n.props.children))).toContain("Submodules are not carried");
});

it("names what was held back, with where and why, so the person can take the key out or leave the file out", () => {
  const held = plan({ held: [{ path: ".env.local", why: "key", in: "file" }, { path: "src/config.ts", why: "key", in: "patch" }, { path: "big.bin", why: "unread", in: "file" }] });
  const nodes = draw(view({ at: "ready", list: list(held) }));
  const rows = nodes.filter((n) => n.props["data-testid"] === "move-row").map((n) => text(n.props.children));
  expect(rows).toEqual([
    ".env.local (new file): looks like it holds a key", "src/config.ts (its changes): looks like it holds a key", "big.bin (new file): too large to check for a key",
  ]);
  const box = text(byId(nodes, "move-held").props.children);
  expect(box).toContain("They stay here");
  expect(box).toContain("look again to move it");
});

it("names what was left out and why, so nothing is dropped silently", () => {
  const left = plan({ leftOut: [{ path: "vendor/thing", why: "repository" }, { path: "inner-lane", why: "lane" }, { path: "passwd-link", why: "link" }, { path: "pipe", why: "special" }, { path: "tab\tname", why: "name" }] });
  const nodes = draw(view({ at: "ready", list: list(left) }));
  const rows = nodes.filter((n) => n.props["data-testid"] === "move-row").map((n) => text(n.props.children));
  expect(rows).toEqual(["vendor/thing: a project of its own", "inner-lane: a lane's folder", "passwd-link: a link", "pipe: not a plain file", "tab\tname: a name this move cannot carry"]);
  expect(text(byId(nodes, "move-left").props.children)).toContain("nothing is dropped silently");
});

it("masks a key a name or an address holds, as everything shown of a machine is", () => {
  const key = "sk-FAKE0000000000000000TEST";
  const nodes = draw(view({ at: "ready", list: list(plan({ held: [{ path: `${key}.txt`, why: "key", in: "file" }], leftOut: [{ path: `${key}-dir`, why: "repository" }] })) }));
  const shown = text(nodes.map((n) => n.props.children));
  expect(shown).not.toContain("FAKE0000");
  expect(shown).toContain("••••");
});

it("enables Move only for a list that is shown, a machine that was chosen and a folder that was typed, and sends nothing else", () => {
  const phase: MovePhase = { at: "ready", list: list() };
  const enabled = (extra: Partial<MoveViewProps>) => !byId(draw(view(phase, extra)), "move-start").props.disabled;
  expect(enabled({})).toBe(false);
  expect(enabled({ target: "H1" })).toBe(false);
  expect(enabled({ folder: "~/Developer/shop" })).toBe(false);
  expect(enabled({ target: "H1", folder: "   " })).toBe(false);
  expect(enabled({ target: "H1", folder: "~/Developer/shop" })).toBe(true);
  // pressing Move (the form's own submit) calls it once, and only when it is enabled
  const ready = view(phase, { target: "H1", folder: "~/Developer/shop" });
  const prevent = vi.fn();
  byId(draw(ready), "move-project").props.onSubmit({ preventDefault: prevent });
  expect(prevent).toHaveBeenCalled();
  expect(ready.onMove).toHaveBeenCalledTimes(1);
  const idle = view(phase, { target: "H1" });
  byId(draw(idle), "move-project").props.onSubmit({ preventDefault() {} });
  expect(idle.onMove).not.toHaveBeenCalled();
});

it("passes the branch the person ticks or clears, the machine, and the folder as typed", () => {
  const v = view({ at: "ready", list: list() });
  const nodes = draw(v);
  byId(nodes, "move-branch-extra").props.onChange({ target: { checked: true } });
  byId(nodes, "move-branch-main").props.onChange({ target: { checked: false } });
  expect(v.onPick).toHaveBeenNthCalledWith(1, "extra", true);
  expect(v.onPick).toHaveBeenNthCalledWith(2, "main", false);
  byId(nodes, "move-target").props.onChange({ target: { value: "H1" } });
  expect(v.onTarget).toHaveBeenCalledWith("H1");
  byId(nodes, "move-folder").props.onChange({ target: { value: "~/Developer/shop" } });
  expect(v.onFolder).toHaveBeenCalledWith("~/Developer/shop");
  // the machines on offer are named, an unnamed one by the word for it
  const names = byId(nodes, "move-target").props.children.flat().filter((c: Element) => c.type === "option").map((o: Element) => text(o.props.children));
  expect(names).toEqual(["Choose a machine", "Mac mini"]);
  expect(machineWord("  ")).toBe(t("machines.unnamed"));
  expect(machineWord("Mac mini")).toBe("Mac mini");
});

it("says no machine can take the move, and offers no choice, when none gives this Mac Work", () => {
  const nodes = draw(view({ at: "ready", list: list() }, { targets: [] }));
  expect(text(byId(nodes, "move-no-target").props.children)).toBe("No machine to move to. A machine has to give this Mac Work.");
  expect(has(nodes, "move-target")).toBe(false);
  expect(byId(nodes, "move-start").props.disabled).toBe(true);
});

it("reads, moves, finishes and stops in words, and offers Look again only after a stop", () => {
  const reading = draw(view({ at: "reading" }));
  expect(text(byId(reading, "move-reading").props.children)).toBe("Reading what would go...");
  expect(has(reading, "move-start")).toBe(false);
  const moving = draw(view({ at: "moving", done: 3 * 1024 * 1024, total: 5 * 1024 * 1024 }));
  expect(text(byId(moving, "move-progress").props.children)).toBe("Moving: 3.0 MB of 5.0 MB");
  expect(has(moving, "move-cancel")).toBe(true);
  expect(has(moving, "move-close")).toBe(false);
  expect(has(moving, "move-start")).toBe(false);
  const done = draw(view({ at: "done", name: "shop-copy", machine: "Mac mini" }));
  expect(text(byId(done, "move-done").props.children)).toBe("Moved. shop-copy is on Mac mini. The copy on this Mac is untouched.");
  expect(has(done, "move-again")).toBe(false);
  expect(has(done, "move-close")).toBe(true);
  const stopped = draw(view({ at: "stopped", machine: "Mac mini", why: "exists" }));
  expect(text(byId(stopped, "move-stopped").props.children)).toBe("Not moved: that folder already exists there; pick one that does not");
  expect(text(stopped.map((n) => n.props.children))).toContain("Nothing was built on Mac mini.");
  expect(has(stopped, "move-again")).toBe(true);
  const unreadable = draw(view({ at: "unreadable", why: "config_risk" }));
  expect(text(byId(unreadable, "move-unreadable").props.children)).toContain("git settings name a program git would run");
  expect(has(unreadable, "move-again")).toBe(true);
  // the buttons call what they are given
  const v = view({ at: "stopped", machine: "x", why: "changed" });
  const nodes = draw(v);
  byId(nodes, "move-again").props.onClick();
  byId(nodes, "move-close").props.onClick();
  expect(v.onAgain).toHaveBeenCalledTimes(1);
  expect(v.onClose).toHaveBeenCalledTimes(1);
  const running = view({ at: "moving", done: 0, total: 1 });
  byId(draw(running), "move-cancel").props.onClick();
  expect(running.onCancel).toHaveBeenCalledTimes(1);
});
