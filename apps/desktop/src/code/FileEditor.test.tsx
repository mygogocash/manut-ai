import { Button, type ButtonProps } from "@manut/ui-kit";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { FileEditorView, fileEditError } from "./FileEditor";
import { FileActionView } from "./FileActions";
import { FileActions, FileEditorFlow } from "./fileEdit";
const file = { path: "src/a.ts", kind: "text" as const, content: "original", cut: false, hash: "a".repeat(64), tracked: false };
type Drawn = ReactElement<{ children: ReactNode; onClick(): void }>;
/** The page's buttons. The kit's button (item 328) is a plain function, drawn here into its own <button> as a render draws it. */
function buttons(node: ReactNode): Drawn[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const el = node as ReactElement<{children?: ReactNode}>;
  if (el.type === Button) return buttons(Button(el.props as unknown as ButtonProps));
  return (el.type === "button" ? [el as Drawn] : []).concat(buttons(el.props.children));
}
/** What a button says while it is idle: its words, or the first of the two faces a kit button holds when it has a busy verb (the second). */
type Faces = ReactElement<{ className?: string; children: ReactElement<{ children: ReactNode }>[] }>;
function says(b: Drawn): ReactNode {
  const inside = b.props.children;
  if (isValidElement(inside) && (inside as Faces).props.className === "k-faces") return (inside as Faces).props.children[0].props.children;
  return inside;
}
it("the editor's buttons invoke Save and each conflict answer, and the running warning is visible", async () => {
  const save = vi.fn().mockResolvedValue({ status: "conflict", hash: "b".repeat(64) });
  const flow = new FileEditorFlow("/lane", file, { laneFileSave: save, laneFile: async () => file });
  flow.begin(); flow.change("draft");
  let tree = FileEditorView({ state: flow.get(), flow, running: true, writable: true });
  buttons(tree).find((b) => says(b) === "Save")!.props.onClick();
  await vi.waitFor(() => expect(flow.get().conflict).not.toBeNull());
  tree = FileEditorView({ state: flow.get(), flow, running: true, writable: true });
  const html = renderToStaticMarkup(tree);
  expect(html).toContain("lane-file-agent"); expect(html).toContain("lane-file-conflict");
  for (const [label, method] of [["Keep editing", "keepEditing"], ["Load from disk", "loadDisk"], ["Overwrite", "save"]] as const) {
    const spy = vi.spyOn(flow, method);
    buttons(tree).find((b) => says(b) === label)!.props.onClick();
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

// Compare and auto save (item 255)
function find(node: ReactNode, test: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, test));
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return (test(el) ? [el] : []).concat(find(el.props.children as ReactNode, test));
}
const press = (tree: ReactNode, label: string) => buttons(tree).find((b) => says(b) === label)!.props.onClick();
const rows = (html: string, kind: string) => [...html.matchAll(new RegExp(`<div class="dv-l ${kind} n"[^>]*>.*?<span class="dv-t">(.*?)</span></div>`, "g"))].map((m) => m[1]);
it("Compare with saved shows the lines the draft adds and removes against the saved file, and closes again", () => {
  const flow = new FileEditorFlow("/lane", file, { laneFileSave: vi.fn() });
  flow.begin(); flow.change("draft");
  const view = () => FileEditorView({ state: flow.get(), flow, running: false, writable: true });
  expect(renderToStaticMarkup(view())).not.toContain('data-testid="lane-file-compare"');
  press(view(), "Compare with saved");
  expect(flow.get().compare).toBe("saved");
  const html = renderToStaticMarkup(view());
  expect(html).toContain("Your draft against the saved file");
  expect(rows(html, "del")).toEqual(["original"]);
  expect(rows(html, "add")).toEqual(["draft"]);
  expect(html).toContain("Hide comparison");
  press(view(), "Hide comparison");
  expect(flow.get().compare).toBeNull();
  // a draft that is the saved file says so, and a line break at the end is told in words since it is no line
  flow.change("original");
  press(view(), "Compare with saved");
  expect(renderToStaticMarkup(view())).toContain("Nothing is different.");
  flow.change("original\n");
  const ends = renderToStaticMarkup(view());
  expect(ends).toContain("lane-file-compare-ends");
  expect(ends).toContain("adds a line break at the very end");
  expect(ends).not.toContain("lane-file-compare-diff");
});
it("a file that changed on disk can be compared with the draft before choosing: the lines are the disk's against the draft's", async () => {
  const flow = new FileEditorFlow("/lane", file, { laneFileSave: vi.fn().mockResolvedValue({ status: "conflict", hash: "b".repeat(64) }), laneFile: async () => ({ ...file, content: "from disk" }) });
  flow.begin(); flow.change("draft");
  await flow.save();
  const view = () => FileEditorView({ state: flow.get(), flow, running: false, writable: true });
  expect(buttons(view()).map(says)).toContain("Compare with disk");
  press(view(), "Compare with disk");
  await vi.waitFor(() => expect(flow.get().compare).toBe("disk"));
  const html = renderToStaticMarkup(view());
  expect(html).toContain("Your draft against the file on disk");
  expect(rows(html, "del")).toEqual(["from disk"]);
  expect(rows(html, "add")).toEqual(["draft"]);
  // the choices of the conflict are all still there, and the draft was not touched
  expect(buttons(view()).map(says)).toEqual(expect.arrayContaining(["Keep editing", "Load from disk", "Overwrite"]));
  expect(flow.get().text).toBe("draft");
});
it("the auto save choice is drawn where a place gives one, with what it promises, and says when it is paused", async () => {
  const flow = new FileEditorFlow("/lane", file, { laneFileSave: vi.fn().mockResolvedValue({ status: "conflict", hash: "b".repeat(64) }) });
  flow.begin(); flow.change("draft");
  const plain = renderToStaticMarkup(FileEditorView({ state: flow.get(), flow, running: false, writable: true }));
  expect(plain).not.toContain("lane-file-autosave");
  expect(plain).not.toContain("lane-file-auto-hint");
  const onAutoSave = vi.fn();
  const off = FileEditorView({ state: flow.get(), flow, running: false, writable: true, autoSave: false, onAutoSave });
  const box = find(off, (el) => el.type === "input" && el.props.type === "checkbox");
  expect(box).toHaveLength(1);
  expect(box[0].props.checked).toBe(false);
  (box[0].props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: true } });
  expect(onAutoSave).toHaveBeenCalledExactlyOnceWith(true);
  const offHtml = renderToStaticMarkup(off);
  expect(offHtml).toContain("Auto save");
  expect(offHtml).not.toContain("lane-file-auto-hint");
  const on = renderToStaticMarkup(FileEditorView({ state: flow.get(), flow, running: false, writable: true, autoSave: true, onAutoSave }));
  expect(on).toContain("checked");
  expect(on).toContain("lane-file-auto-hint");
  expect(on).toContain("never replaces a file that changed on disk");
  // a save that did not go through pauses it, and the page says so in place of the promise
  await flow.save();
  const paused = renderToStaticMarkup(FileEditorView({ state: flow.get(), flow, running: false, writable: true, autoSave: true, onAutoSave }));
  expect(paused).toContain("lane-file-auto-paused");
  expect(paused).toContain("Auto save is paused");
  expect(paused).not.toContain("lane-file-auto-hint");
  // off, there is nothing to say about a pause
  expect(renderToStaticMarkup(FileEditorView({ state: flow.get(), flow, running: false, writable: true, autoSave: false, onAutoSave }))).not.toContain("lane-file-auto-paused");
});
it("says under the switch that the choice is for this run only, whether it is on or off, and says nothing where the choice is kept or no switch is drawn", () => {
  const flow = new FileEditorFlow("/lane", file, { laneFileSave: vi.fn() });
  flow.begin();
  const onAutoSave = vi.fn();
  const html = (props: { autoSave?: boolean; autoUnkept?: boolean; onAutoSave?: () => void }) => renderToStaticMarkup(FileEditorView({ state: flow.get(), flow, running: false, writable: true, ...props }));
  for (const autoSave of [true, false]) {
    const unkept = html({ autoSave, autoUnkept: true, onAutoSave });
    expect(unkept).toContain("lane-file-auto-unkept");
    expect(unkept).toContain("holds only until you close the app");
    expect(html({ autoSave, autoUnkept: false, onAutoSave })).not.toContain("lane-file-auto-unkept");
  }
  // the note is about the switch, so it is not drawn where a place gives no switch
  expect(html({ autoUnkept: true })).not.toContain("lane-file-auto-unkept");
});
it("says why a comparison could not be made", () => {
  expect(fileEditError("compare_unread")).toContain("could not be read");
  expect(fileEditError("not_comparable")).toContain("cannot be compared");
  expect(fileEditError("too_large")).toContain("too large");
});
