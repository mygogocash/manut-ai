import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, test } from "vitest";
import { projectWorktrees, setProjectWorktrees, startOf, worktreeSettings } from "../lib/worktrees";
import { SparseFoldersView, type SparseFoldersProps } from "./SparseFolders";

beforeEach(() => {
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) } });
});

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

test("add and remove save only the picked project's folders, and an empty list restores a whole checkout", () => {
  let text = "apps/web";
  let project = "/w/shop";
  const props = (): SparseFoldersProps => ({ folders: projectWorktrees(project).sparse ?? [], text, onText: (v) => { text = v; }, onSave: (sparse) => setProjectWorktrees(project, { sparse: sparse.length ? sparse : null }) });
  const press = (testId: string) => elements(SparseFoldersView(props())).find((e) => e.props["data-testid"] === testId)!.props.onClick();
  press("worktrees-sparse-add");
  expect(text).toBe("");
  expect(startOf(worktreeSettings(project)).sparse).toEqual(["apps/web"]);
  project = "/w/other";
  expect(renderToString(<SparseFoldersView {...props()} />)).toContain("New lanes check out the whole repository.");
  text = "packages/shared";
  press("worktrees-sparse-add");
  project = "/w/shop";
  const remove = elements(SparseFoldersView(props())).find((e) => e.type === "button" && e.props["aria-label"] === "Remove apps/web from new lanes")!;
  remove.props.onClick();
  expect(startOf(worktreeSettings(project)).sparse).toBeUndefined();
  expect(projectWorktrees("/w/other").sparse).toEqual(["packages/shared"]);
});

test.each([
  ["/outside", "Use a relative folder"], ["apps/../web", "cannot contain a .. path segment"], ["--help", "cannot start with a hyphen"],
  ["apps\tweb", "cannot contain control characters"], ["apps\nweb", "cannot contain control characters"], ["é".repeat(101), "at most 200 UTF-8 bytes"],
])("a refused draft %j says why and neither a press nor Enter can save it", (text, why) => {
  let saved = false;
  const props = { folders: [], text, onText: () => {}, onSave: () => { saved = true; } };
  const view = SparseFoldersView(props);
  const html = renderToString(view);
  expect(html).toContain(why);
  expect(html).toContain('role="alert"');
  expect(html).toContain('aria-invalid="true"');
  const nodes = elements(view);
  const add = nodes.find((e) => e.props["data-testid"] === "worktrees-sparse-add")!;
  expect(add.props.disabled).toBe(true);
  add.props.onClick();
  nodes.find((e) => e.type === "textarea")!.props.onKeyDown({ key: "Enter", preventDefault: () => {} });
  expect(saved).toBe(false);
});

test("the list stops at 50 and says why", () => {
  const html = renderToString(<SparseFoldersView folders={Array(50).fill("apps")} text="next" onText={() => {}} onSave={() => {}} />);
  expect(html).toContain("Use at most 50 folders.");
});
