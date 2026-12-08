// The desktop's Files for a remote lane (item 278h, Files.tsx): offered only with Work, listed on the person's press, a file
// opened only through the shared client and only while nothing else waits, and what a machine sends shown, never run (R13):
// markdown as plain text with no link to press, a picture only as an image's data, nothing of a binary file.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { FilesView, MacRemote, RemoteDraft, RemoteFile } from "@manut/machine-client";
import { t } from "../i18n";
import { MachineDrafts, MachineFilesPanel, RemoteFileView } from "./Files";

const LANE = "agent:fix-cart";

// Match the repository's element-handler tests, keeping hook state between explicit redraws without a DOM.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useMemo: (run: () => unknown) => run(),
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
  if (typeof node.type === "function") return elements((node.type as (p: any) => ReactNode)(node.props));
  return [node, ...elements(node.props.children)];
}
const byId = (nodes: Element[], id: string) => nodes.filter((e) => e.props["data-testid"] === id);
const names = (nodes: Element[]) => nodes.filter((e) => e.props.className === "mcs-file-name");
const text = (node: Element | undefined): string => [node?.props.children].flat().filter((c) => typeof c === "string").join("");
beforeEach(() => { hooks.values = []; hooks.index = 0; });

const listed = (paths: string[], changes: Partial<FilesView> = {}): FilesView => ({ list: { paths, cut: false }, listing: false, file: null, reading: null, note: null, ...changes });
const CART: RemoteFile = { path: "src/cart.ts", kind: "text", content: "export const total = 0;\n", cut: false, hash: "a".repeat(64) };

/// A stand-in for the shared client: what it may send, whether an operation waits, and the files view it holds.
function stand(files?: FilesView) {
  const state = { allowed: new Set(["files_list", "file_read"]), busy: false, files, draft: null as RemoteDraft | null };
  const remote = {
    may: (name: string) => state.allowed.has(name),
    get view() { return { phase: "paired", operation: { busy: state.busy, confirm: null } }; },
    listFiles: vi.fn(async () => {}),
    openFile: vi.fn(async () => {}),
    closeFile: vi.fn(),
    draftOf: (chat: string, path: string) => (state.draft?.chat === chat && state.draft.path === path ? state.draft : null),
    editFile: vi.fn(),
    saveFile: vi.fn(async () => {}),
    overwriteFile: vi.fn(async () => {}),
    keepEditing: vi.fn(),
    loadFromMachine: vi.fn(async () => {}),
    discardDraft: vi.fn(),
    lookAgain: vi.fn(async () => {}),
  };
  const draw = () => {
    hooks.index = 0;
    return elements(MachineFilesPanel({ remote: remote as unknown as MacRemote, files: state.files, chat: LANE, machine: "Studio Mac", note: (n) => <p role="alert" data-note={n}>{n}</p> }));
  };
  // The panel opens on the person's press, as it does on screen.
  const show = () => { byId(draw(), "machine-files-toggle")[0]!.props.onClick(); return draw(); };
  return { state, remote, draw, show };
}

it("offers Files only with the machine's Work grant, and lists on the person's press", () => {
  const s = stand();
  s.state.allowed.clear();
  expect(s.draw()).toEqual([]);
  s.state.allowed = new Set(["files_list", "file_read"]);
  expect(text(byId(s.draw(), "machine-files-toggle")[0])).toBe(t("machines.files.open"));
  // Nothing is asked of the machine until the person shows the files.
  expect(s.remote.listFiles).not.toHaveBeenCalled();
  const nodes = s.show();
  expect(s.remote.listFiles).toHaveBeenCalledTimes(1);
  expect(text(byId(nodes, "machine-files-toggle")[0])).toBe(t("machines.files.close"));
  byId(nodes, "machine-files-refresh")[0]!.props.onClick();
  expect(s.remote.listFiles).toHaveBeenCalledTimes(2);
  // Hiding them lets go of the file shown.
  byId(nodes, "machine-files-toggle")[0]!.props.onClick();
  expect(s.remote.closeFile).toHaveBeenCalledTimes(1);
  expect(byId(s.draw(), "machine-files-list")).toEqual([]);
});

it("lists the machine's paths, finds among them, and opens one only while nothing else waits", () => {
  const s = stand(listed(["src/cart.ts", "README.md", "src/cart.test.ts"]));
  let nodes = s.show();
  expect(names(nodes).map(text)).toEqual(["src/cart.ts", "README.md", "src/cart.test.ts"]);
  byId(nodes, "machine-files-find")[0]!.props.onChange({ target: { value: "cart" } });
  nodes = s.draw();
  expect(names(nodes).map(text).sort()).toEqual(["src/cart.test.ts", "src/cart.ts"]);
  names(nodes).find((n) => text(n) === "src/cart.ts")!.props.onClick();
  expect(s.remote.openFile).toHaveBeenCalledWith("src/cart.ts");
  // A file on its way, an operation waiting on its passkey, or a level without reads: no file can be pressed.
  s.state.files = listed(["src/cart.ts"], { reading: "src/cart.ts" });
  nodes = s.draw();
  expect(names(nodes).every((n) => n.props.disabled)).toBe(true);
  expect(text(byId(nodes, "machine-file-reading")[0])).toBe(t("machines.files.reading", { path: "src/cart.ts" }));
  s.state.files = listed(["src/cart.ts"]);
  s.state.busy = true;
  expect(names(s.draw()).every((n) => n.props.disabled)).toBe(true);
  s.state.busy = false;
  s.state.allowed.delete("file_read");
  expect(names(s.draw()).every((n) => n.props.disabled)).toBe(true);
  s.state.allowed.add("file_read");
  expect(names(s.draw()).some((n) => n.props.disabled)).toBe(false);
  byId(s.draw(), "machine-files-find")[0]!.props.onChange({ target: { value: "nothing-like-it" } });
  expect(names(s.draw())).toEqual([]);
});

it("draws 200 paths at a time", () => {
  const s = stand(listed(Array.from({ length: 450 }, (_, i) => `f${i}.ts`)));
  let nodes = s.show();
  expect(names(nodes)).toHaveLength(200);
  const more = () => nodes.find((n) => n.type === "button" && text(n) === t("files.more", { n: 450 - names(nodes).length }));
  more()!.props.onClick();
  nodes = s.draw();
  expect(names(nodes)).toHaveLength(400);
  more()!.props.onClick();
  nodes = s.draw();
  expect(names(nodes)).toHaveLength(450);
  expect(nodes.some((n) => n.type === "button" && String(text(n)).startsWith("Show more"))).toBe(false);
});

it("says when the list was cut or is empty, and shows why a list came to nothing", () => {
  const s = stand(listed(["src/cart.ts"], { list: { paths: ["src/cart.ts"], cut: true } }));
  expect(text(byId(s.show(), "machine-files-cut")[0])).toBe(t("machines.files.listCut"));
  s.state.files = listed([]);
  expect(s.draw().some((n) => text(n) === t("files.empty"))).toBe(true);
  s.state.files = { ...listed([]), list: null, note: "no_lane" };
  expect(s.draw().find((n) => n.props.role === "alert")?.props["data-note"]).toBe("no_lane");
});

it("shows a file read only with Back, and hides the list while it is shown", () => {
  const s = stand(listed(["src/cart.ts"], { file: CART }));
  const nodes = s.show();
  expect(byId(nodes, "machine-files-list")).toEqual([]);
  expect(byId(nodes, "machine-files-refresh")).toEqual([]);
  expect(text(byId(nodes, "machine-file-text")[0])).toBe(CART.content);
  byId(nodes, "machine-file-back")[0]!.props.onClick();
  expect(s.remote.closeFile).toHaveBeenCalledTimes(1);
});

it("shows what a machine sent and never runs it: markdown as plain text, a picture as its data, nothing of a binary file", () => {
  const markdown = renderToString(<RemoteFileView file={{ path: "README.md", kind: "markdown", content: "[pay](https://pay.test) <script>alert(1)</script> <SCRIPT>alert(2)</SCRIPT> <ScRiPt>alert(3)</ScRiPt> <a href=\"https://pay.test\">x</a>", cut: false }} />);
  expect(markdown).toContain("<pre");
  expect(markdown).toContain("[pay](https://pay.test)");
  expect(markdown).not.toMatch(/<a[\s>]|<script/i);
  expect(markdown).toContain("&lt;script&gt;");
  expect(markdown).toContain("&lt;SCRIPT&gt;");
  expect(markdown).toContain("&lt;ScRiPt&gt;");
  const picture = renderToString(<RemoteFileView file={{ path: "logo.png", kind: "image", content: "data:image/png;base64,AAAA", cut: false }} />);
  expect(picture).toContain("<img src=\"data:image/png;base64,AAAA\"");
  // Reject non-allowlisted image sources (external URLs, SVG data URLs, javascript:) as binary placeholders.
  for (const bad of ["https://evil.example/pixel.png", "data:image/svg+xml;base64,PHN2Zz4=", "javascript:alert(1)"]) {
    const rejected = renderToString(<RemoteFileView file={{ path: "x.png", kind: "image", content: bad, cut: false }} />);
    expect(rejected, bad).not.toContain("<img");
    expect(rejected, bad).toContain('data-testid="machine-file-binary"');
  }
  const binary = renderToString(<RemoteFileView file={{ path: "a.bin", kind: "binary", content: "", cut: false }} />);
  expect(binary).not.toMatch(/<pre|<img/);
  expect(binary).toContain(t("files.binary"));
  const cut = elements(RemoteFileView({ file: { ...CART, cut: true } }));
  expect(text(byId(cut, "machine-file-cut")[0])).toBe(t("machines.files.fileCut"));
  expect(byId(elements(RemoteFileView({ file: CART })), "machine-file-cut")).toEqual([]);
});

// Item 278i: the editor for a remote lane's file.
const draft = (changes: Partial<RemoteDraft> = {}): RemoteDraft => ({ chat: LANE, path: "src/cart.ts", text: "export const total = 1;\n", base: "a".repeat(64), state: "editing", theirs: null, found: null, gone: false, ...changes });
const SAVE = ["files_list", "file_read", "file_save"];

it("opens a whole text read only without Terminal and says why, and a masked file read only with its reason", () => {
  const s = stand(listed(["src/cart.ts"], { file: CART }));
  let nodes = s.show();
  expect(byId(nodes, "machine-file-edit")).toEqual([]);
  expect(text(byId(nodes, "machine-file-needs-terminal")[0])).toBe(t("machines.files.needsTerminal", { machine: "Studio Mac" }));
  expect(text(byId(nodes, "machine-file-text")[0])).toBe(CART.content);
  s.state.allowed = new Set(SAVE);
  s.state.files = listed(["src/cart.ts"], { file: { ...CART, hash: undefined } });
  nodes = s.draw();
  expect(byId(nodes, "machine-file-edit")).toEqual([]);
  expect(text(byId(nodes, "machine-file-not-editable")[0])).toBe(t("files.notEditable"));
});

it("edits a whole text with Terminal, and Save, Copy and Discard act on the draft", () => {
  const s = stand(listed(["src/cart.ts"], { file: CART }));
  s.state.allowed = new Set(SAVE);
  let nodes = s.show();
  expect(byId(nodes, "machine-file-edit")[0]?.props["data-state"]).toBe("clean");
  // nothing to save before the person types
  expect(byId(nodes, "machine-file-save")[0]?.props.disabled).toBe(true);
  expect(byId(nodes, "machine-file-unsaved")).toEqual([]);
  s.state.draft = draft();
  nodes = s.draw();
  expect(text(byId(nodes, "machine-file-unsaved")[0])).toBe(t("machines.files.notSaved", { machine: "Studio Mac" }));
  byId(nodes, "machine-file-save")[0]!.props.onClick();
  expect(s.remote.saveFile).toHaveBeenCalledTimes(1);
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  byId(nodes, "machine-file-copy")[0]!.props.onClick();
  expect(writeText).toHaveBeenCalledWith("export const total = 1;\n");
  vi.unstubAllGlobals();
  byId(nodes, "machine-file-discard")[0]!.props.onClick();
  expect(s.remote.discardDraft).toHaveBeenCalledWith(LANE, "src/cart.ts");
  // a save on its way: no second press, and the edits cannot be discarded under it
  s.state.draft = draft({ state: "saving" });
  nodes = s.draw();
  expect(byId(nodes, "machine-file-save")[0]?.props.disabled).toBe(true);
  expect(byId(nodes, "machine-file-discard")[0]?.props.disabled).toBe(true);
});

it("shows 165's banner for a changed file, with Overwrite only when there is a hash to save against", () => {
  const s = stand(listed(["src/cart.ts"], { file: CART }));
  s.state.allowed = new Set(SAVE);
  s.state.draft = draft({ state: "conflict", theirs: "c".repeat(64) });
  let nodes = s.show();
  expect(text(byId(nodes, "machine-file-conflict")[0]?.props.children[0])).toBe(t("machines.files.conflict", { machine: "Studio Mac" }));
  byId(nodes, "machine-file-keep")[0]!.props.onClick();
  byId(nodes, "machine-file-load")[0]!.props.onClick();
  byId(nodes, "machine-file-overwrite")[0]!.props.onClick();
  expect([s.remote.keepEditing, s.remote.loadFromMachine, s.remote.overwriteFile].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  expect(byId(nodes, "machine-file-save")[0]?.props.disabled).toBe(true);
  s.state.draft = draft({ state: "conflict", theirs: null, found: "changed" });
  nodes = s.draw();
  expect(byId(nodes, "machine-file-overwrite")).toEqual([]);
  expect(text(byId(nodes, "machine-file-conflict")[0]?.props.children[0])).toBe(t("machines.files.foundChanged", { machine: "Studio Mac" }));
});

it("a save that is not known offers Look again and no Save, and says what Look again found", () => {
  const s = stand(listed(["src/cart.ts"], { file: CART }));
  s.state.allowed = new Set(SAVE);
  s.state.draft = draft({ state: "unknown" });
  let nodes = s.show();
  expect(text(byId(nodes, "machine-draft-unknown")[0])).toBe(t("machines.files.unknown", { machine: "Studio Mac" }));
  expect(byId(nodes, "machine-file-save")).toEqual([]);
  byId(nodes, "machine-file-look")[0]!.props.onClick();
  expect(s.remote.lookAgain).toHaveBeenCalledWith("src/cart.ts");
  expect(s.remote.saveFile).not.toHaveBeenCalled();
  for (const [found, key] of [["edits", "machines.files.foundEdits"], ["opened", "machines.files.foundOpened"]] as const) {
    s.state.draft = draft({ found });
    nodes = s.draw();
    expect(text(byId(nodes, "machine-draft-found")[0])).toBe(t(key, { machine: "Studio Mac" }));
  }
});

it("keeps edits not open in the editor with Copy and Discard, and leaves out the one the editor shows", () => {
  const remote = { discardDraft: vi.fn() } as unknown as MacRemote;
  const drafts = [draft(), draft({ path: "README.md", text: "# Shop", gone: true })];
  const nodes = elements(MachineDrafts({ remote, drafts, machine: "Studio Mac", shown: { chat: LANE, path: "src/cart.ts" } }));
  const rows = byId(nodes, "machine-draft");
  expect(rows).toHaveLength(1);
  expect(text(byId(nodes, "machine-draft-gone")[0])).toBe(t("machines.files.laneGone", { machine: "Studio Mac" }));
  byId(nodes, "machine-draft-discard")[0]!.props.onClick();
  expect(remote.discardDraft).toHaveBeenCalledWith(LANE, "README.md");
  // after the greyed view's clear nothing is open, and every draft shows
  expect(byId(elements(MachineDrafts({ remote, drafts, machine: "Studio Mac", shown: null })), "machine-draft")).toHaveLength(2);
  expect(elements(MachineDrafts({ remote, drafts: [], machine: "Studio Mac", shown: null }))).toEqual([]);
});
