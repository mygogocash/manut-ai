import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { FromBranchView, type FromBranchProps } from "./FromBranch";

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...elements(el.props.children as ReactNode)];
}
const props = (over: Partial<FromBranchProps> = {}): FromBranchProps => ({ rows: [{ branch: "feature/local", remote: "" }, { branch: "feature/remote", remote: "origin" }], error: null, onPick: vi.fn(), onRetry: vi.fn(), ...over });

test("From a branch lists local and remote branches, and picking carries their names as data", () => {
  const p = props();
  const html = renderToString(<FromBranchView {...p} />);
  expect(html).toContain("feature/local");
  expect(html).toContain("origin/feature/remote");
  expect(html).toContain("Local");
  expect(html).toContain("Remote");
  const buttons = elements(FromBranchView(p)).filter((e) => e.props["data-testid"] === "lane-branch");
  for (const button of buttons) (button.props.onClick as () => void)();
  expect(p.onPick).toHaveBeenNthCalledWith(1, { kind: "branch", branch: "feature/local", remote: "" });
  expect(p.onPick).toHaveBeenNthCalledWith(2, { kind: "branch", branch: "feature/remote", remote: "origin" });
});

test("the branch list shows loading, empty and failed reads with retry", () => {
  expect(renderToString(<FromBranchView {...props({ rows: null })} />)).toContain("Reading branches");
  expect(renderToString(<FromBranchView {...props({ rows: [] })} />)).toContain("No branches found");
  const p = props({ error: "not_a_repository" });
  const view = FromBranchView(p);
  // a failed read is not a failed start: nothing was started
  expect(renderToString(view)).toContain("Could not read this project&#x27;s branches: not_a_repository");
  const retry = elements(view).find((e) => e.type === "button")!;
  (retry.props.onClick as () => void)();
  expect(p.onRetry).toHaveBeenCalledOnce();
  expect(p.onPick).not.toHaveBeenCalled();
});

test("a local branch named like a remote branch keeps its own choice", () => {
  const p = props({ rows: [{ branch: "origin/feature", remote: "" }, { branch: "feature", remote: "origin" }] });
  const buttons = elements(FromBranchView(p)).filter((e) => e.props["data-testid"] === "lane-branch");
  expect(new Set(buttons.map((b) => b.key)).size).toBe(2);
  for (const button of buttons) (button.props.onClick as () => void)();
  expect(p.onPick).toHaveBeenNthCalledWith(1, { kind: "branch", branch: "origin/feature", remote: "" });
  expect(p.onPick).toHaveBeenNthCalledWith(2, { kind: "branch", branch: "feature", remote: "origin" });
});
