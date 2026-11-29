import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { FileEditorView } from "./FileEditor";
import { FileActionView } from "./FileActions";
import { FileActions, FileEditorFlow } from "./fileEdit";
const file = { path: "src/a.ts", kind: "text" as const, content: "original", cut: false, hash: "a".repeat(64), tracked: false };
function buttons(node: ReactNode): ReactElement<{children: string; onClick(): void}>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const el = node as ReactElement<{children?: ReactNode}>;
  return (el.type === "button" ? [el as ReactElement<{children: string; onClick(): void}>] : []).concat(buttons(el.props.children));
}
it("the editor's buttons invoke Save and each conflict answer, and the running warning is visible", async () => {
  const save = vi.fn().mockResolvedValue({ status: "conflict", hash: "b".repeat(64) });
  const flow = new FileEditorFlow("/lane", file, { laneFileSave: save, laneFile: async () => file });
  flow.begin(); flow.change("draft");
  let tree = FileEditorView({ state: flow.get(), flow, running: true, writable: true });
  buttons(tree).find((b) => b.props.children === "Save")!.props.onClick();
  await vi.waitFor(() => expect(flow.get().conflict).not.toBeNull());
  tree = FileEditorView({ state: flow.get(), flow, running: true, writable: true });
  const html = renderToStaticMarkup(tree);
  expect(html).toContain("lane-file-agent"); expect(html).toContain("lane-file-conflict");
  for (const [label, method] of [["Keep editing", "keepEditing"], ["Load from disk", "loadDisk"], ["Overwrite", "save"]] as const) {
    const spy = vi.spyOn(flow, method);
    buttons(tree).find((b) => b.props.children === label)!.props.onClick();
    expect(spy).toHaveBeenCalled(); spy.mockRestore();
  }
  await vi.waitFor(() => expect(flow.get().busy).toBe(false));
});
it("Delete names the file, warns for untracked files, and renders separate Cancel and Delete controls", () => {
  const flow = new FileActions("/lane", {}, vi.fn()); flow.ask("delete", file);
  const html = renderToStaticMarkup(createElement(FileActionView, { flow, state: flow.get()! }));
  expect(html).toContain("src/a.ts"); expect(html).toContain("cannot be brought back");
  expect(html).toContain('role="alertdialog"'); expect(html).toContain('type="button"');
  expect(html).toContain("Cancel"); expect(html).toContain("Delete");
});
