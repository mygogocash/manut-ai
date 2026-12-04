// The desktop's Files for a remote lane (item 278h, Files.tsx): offered only with Work, listed on the person's press, a file
// opened only through the shared client and only while nothing else waits, and what a machine sends shown, never run (R13):
// markdown as plain text with no link to press, a picture only as an image's data, nothing of a binary file.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { FilesView, MacRemote, RemoteFile } from "@manut/machine-client";
import { t } from "../i18n";
import { MachineFilesPanel, RemoteFileView } from "./Files";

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
  const state = { allowed: new Set(["files_list", "file_read"]), busy: false, files };
  const remote = {
    may: (name: string) => state.allowed.has(name),
    get view() { return { phase: "paired", operation: { busy: state.busy, confirm: null } }; },
    listFiles: vi.fn(async () => {}),
    openFile: vi.fn(async () => {}),
    closeFile: vi.fn(),
  };
  const draw = () => {
    hooks.index = 0;
    return elements(MachineFilesPanel({ remote: remote as unknown as MacRemote, files: state.files, note: (n) => <p role="alert" data-note={n}>{n}</p> }));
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
  const binary = renderToString(<RemoteFileView file={{ path: "a.bin", kind: "binary", content: "", cut: false }} />);
  expect(binary).not.toMatch(/<pre|<img/);
  expect(binary).toContain(t("files.binary"));
  const cut = elements(RemoteFileView({ file: { ...CART, cut: true } }));
  expect(text(byId(cut, "machine-file-cut")[0])).toBe(t("machines.files.fileCut"));
  expect(byId(elements(RemoteFileView({ file: CART })), "machine-file-cut")).toEqual([]);
});
