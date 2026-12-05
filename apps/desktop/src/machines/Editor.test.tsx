// The desktop's Open on that machine, in an editor there (item 278k, Editor.tsx): offered only with the editors the machine's
// status names (none without Work and Terminal), each opening sent through the shared client's `openInEditor` with exactly the
// chat or a listed project and an editor the machine named, and nothing sent while another operation waits.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { MacRemote } from "@manut/machine-client";
import type { RemoteEditorId } from "@manut/remote-channel";
import { t } from "../i18n";
import { MachineEditorPanel } from "./Editor";

// Match the repository's element-handler tests, keeping hook state between explicit redraws without a DOM.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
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
const text = (node: Element | undefined): string => [node?.props.children].flat().filter((c) => typeof c === "string").join("");
beforeEach(() => { hooks.values = []; hooks.index = 0; });

const PROJECTS = [{ id: "p-site", name: "site", identity: null }, { id: "p-till", name: "till", identity: null }];

/// A stand-in for the shared client: the editors its machine named, whether an operation waits, and its answer to an opening.
function stand(chat?: string) {
  const state = { editors: ["vscode", "zed"] as RemoteEditorId[], busy: false, answer: { t: "done" } as Record<string, unknown> | null };
  const remote = {
    editors: () => state.editors,
    get view() { return { phase: "paired", projects: PROJECTS, operation: { busy: state.busy, confirm: null } }; },
    openInEditor: vi.fn(async () => state.answer),
  };
  const draw = () => {
    hooks.index = 0;
    return elements(MachineEditorPanel({ remote: remote as unknown as MacRemote, name: "Studio Mac", ...(chat ? { chat } : {}) }));
  };
  const submit = async () => {
    byId(draw(), "machine-editor").flatMap((s) => elements(s.props.children)).find((e) => e.type === "form")!.props.onSubmit({ preventDefault() {} });
    await Promise.resolve(); await Promise.resolve();
    return draw();
  };
  return { state, remote, draw, submit };
}

it("is not offered when the machine names no editor for this connection", () => {
  const s = stand("agent:fix-cart");
  s.state.editors = [];
  expect(s.draw()).toEqual([]);
});

it("offers only the editors the machine named, by their own names", () => {
  const s = stand("agent:fix-cart");
  const pick = byId(s.draw(), "machine-editor-pick")[0]!;
  expect(elements(pick.props.children).map((o) => [o.props.value, text(o)])).toEqual([["vscode", "VS Code"], ["zed", "Zed"]]);
  // a chat's card names no project
  expect(byId(s.draw(), "machine-editor-project")).toEqual([]);
});

it("opens the chat's lane in the picked editor, and says where it opened", async () => {
  const s = stand("agent:fix-cart");
  byId(s.draw(), "machine-editor-pick")[0]!.props.onChange({ target: { value: "zed" } });
  const after = await s.submit();
  expect(s.remote.openInEditor).toHaveBeenCalledExactlyOnceWith({ chat: "agent:fix-cart" }, "zed");
  expect(text(byId(after, "machine-editor-opened")[0])).toBe(t("machines.editor.opened", { editor: "Zed", machine: "Studio Mac" }));
});

it("opens a project the machine listed, the first until the person picks another", async () => {
  const s = stand();
  await s.submit();
  expect(s.remote.openInEditor).toHaveBeenLastCalledWith({ project: "p-site" }, "vscode");
  byId(s.draw(), "machine-editor-project")[0]!.props.onChange({ target: { value: "p-till" } });
  await s.submit();
  expect(s.remote.openInEditor).toHaveBeenLastCalledWith({ project: "p-till" }, "vscode");
});

it("says nothing opened when the machine refused, and is locked while another operation waits", async () => {
  const s = stand("agent:fix-cart");
  s.state.answer = { t: "refused", reason: "no_editor" };
  expect(byId(await s.submit(), "machine-editor-opened")).toEqual([]);
  s.state.busy = true;
  expect(byId(s.draw(), "machine-editor-open")[0]!.props.disabled).toBe(true);
});

it("falls back to an editor the machine still names when the picked one is gone", () => {
  const s = stand("agent:fix-cart");
  byId(s.draw(), "machine-editor-pick")[0]!.props.onChange({ target: { value: "zed" } });
  s.state.editors = ["vscode"];
  expect(byId(s.draw(), "machine-editor-pick")[0]!.props.value).toBe("vscode");
});
