// @vitest-environment jsdom
// The close question of a tab with unsaved edits (FileTabs.tsx, item 352), drawn where it lives. The store is a stand-in that refuses a
// close of an unsaved tab as the real one does, so the test sees only what the tab row decides.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileView } from "./fileRead";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = vi.hoisted(() => ({ probe: ((_dir: string, _path: string) => false) as (dir: string, path: string) => boolean, closed: [] as string[] }));
vi.mock("./fileStore", () => ({
  setUnsavedProbe: (p: (dir: string, path: string) => boolean) => { store.probe = p; },
  isUnsaved: (dir: string, path: string) => store.probe(dir, path),
  closeFileTab: (dir: string, path: string, discarded = false) => {
    if (!discarded && store.probe(dir, path)) return false;
    store.closed.push(path);
    return true;
  },
  keepFileTab: vi.fn(),
  publishFile: vi.fn(),
}));
vi.mock("./autoSave", () => ({ autoSaveOn: () => false }));
vi.mock("../sessions/host", () => ({ getHost: () => ({}) }));

const { FileTabs } = await import("./FileTabs");
const { forgetBuffers, heldBuffer, openBuffer } = await import("./editBuffers");

const hash = "a".repeat(64);
const file: FileView = { path: "a.ts", kind: "text", content: "original", cut: false, hash, tracked: true };

describe("the question a tab with unsaved edits asks", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = (id: string) => act(async () => { q(id)!.click(); });
  const setup = (save: () => Promise<{ status: "saved"; hash: string } | { status: "conflict"; hash: string }>) => {
    const flow = openBuffer("/lane", file, { laneFileSave: save });
    flow.begin();
    flow.change("my draft");
    return flow;
  };
  const draw = () => act(async () => { root.render(<FileTabs dir="/lane" tabs={[{ path: "a.ts", preview: false }]} selected="a.ts" onOpen={() => {}} />); });

  beforeEach(() => {
    forgetBuffers();
    store.closed.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("refuses Discard while the save is going, and keeps the tab when that save does not go through", async () => {
    let finish!: (v: { status: "conflict"; hash: string }) => void;
    const flow = setup(() => new Promise((r) => { finish = r as typeof finish; }));
    await draw();
    await press("lane-file-tab-close");
    expect(q("lane-file-tab-ask")).not.toBeNull();
    await press("lane-file-tab-ask-save");
    await press("lane-file-tab-ask-discard");
    await press("lane-file-tab-ask-cancel");
    expect(store.closed).toEqual([]);
    expect(flow.get().text).toBe("my draft");
    await act(async () => { finish({ status: "conflict", hash: "b".repeat(64) }); });
    // the save did not go through: the tab is still there with its words, and the person is told
    expect(store.closed).toEqual([]);
    expect(heldBuffer("/lane", "a.ts")).toBe(flow);
    expect(flow.get().text).toBe("my draft");
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't save a.ts. It's still open, with your changes. Try saving again.");
    // the question is gone and focus is back on the tab the person can try again from
    expect(q("lane-file-tab-ask")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[role="tab"]'));
  });

  it("ends the edit session and lets the buffer go once Save and close has saved", async () => {
    const flow = setup(async () => ({ status: "saved", hash: "c".repeat(64) }));
    await draw();
    await press("lane-file-tab-close");
    await press("lane-file-tab-ask-save");
    expect(store.closed).toEqual(["a.ts"]);
    expect(flow.get().editing).toBe(false);
    expect(heldBuffer("/lane", "a.ts")).toBeUndefined();
  });

  it("moves the focus to a stable control when the last tab closes", async () => {
    const flow = openBuffer("/lane", file, {});
    await act(async () => {
      root.render(<div className="lf"><button type="button" data-testid="lane-files-quick" /><FileTabs dir="/lane" tabs={[{ path: "a.ts", preview: false }]} selected="a.ts" onOpen={() => {}} /></div>);
    });
    expect(flow.get().editing).toBe(false);
    const tabButton = host.querySelector<HTMLElement>('[role="tab"]')!;
    tabButton.focus();
    await act(async () => { tabButton.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    expect(document.activeElement).toBe(q("lane-files-quick"));
  });
});
