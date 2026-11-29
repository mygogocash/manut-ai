import { expect, it } from "vitest";
import { TauriHost } from "./host.tauri";
import { MockHost } from "./host.mock";
const hash = "a".repeat(64);
it("sends the exact save/hash, create, rename/move and confirmed delete contracts to the shell", async () => {
  const calls: unknown[] = [];
  class Host extends TauriHost {
    protected override async core() {
      return { invoke: async (command: string, args: unknown) => { calls.push({ command, args }); return { status: "saved", hash }; }, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
    }
  }
  const host = new Host();
  expect(await host.laneFileSave("/lane", "a.txt", "draft", hash)).toEqual({ status: "saved", hash });
  await host.laneFileCreate("/lane", "new.txt");
  await host.laneFileRename("/lane", "a.txt", "src/a.txt");
  await host.laneFileRemove("/lane", "new.txt", true);
  expect(calls).toEqual([
    { command: "lane_file_save", args: { worktree: "/lane", path: "a.txt", content: "draft", hash } },
    { command: "lane_file_create", args: { worktree: "/lane", path: "new.txt" } },
    { command: "lane_file_rename", args: { worktree: "/lane", path: "a.txt", to: "src/a.txt" } },
    { command: "lane_file_remove", args: { worktree: "/lane", path: "new.txt", untracked: true } },
  ]);
});
it("the mock uses real hashes, conflicts after an external change, and supports local file operations", async () => {
  const staged = { files: { paths: ["a.txt"], cut: false }, contents: { "a.txt": { path: "a.txt", kind: "text", content: "original", cut: false, tracked: true } } };
  const globals = { __manutLaneFolder: { "*": staged }, __manutSessionCalls: [] as any[] };
  const host = new MockHost(globals);
  const opened = await host.laneFile("/lane", "a.txt");
  expect(opened.hash).toMatch(/^[a-f0-9]{64}$/);
  staged.contents["a.txt"].content = "disk change";
  const conflict = await host.laneFileSave("/lane", "a.txt", "draft", opened.hash!);
  expect(conflict.status).toBe("conflict"); expect(staged.contents["a.txt"].content).toBe("disk change");
  expect((await host.laneFileSave("/lane", "a.txt", "draft", conflict.hash)).status).toBe("saved");
  await host.laneFileCreate("/lane", "new.txt");
  await expect(host.laneFileCreate("/lane", "new.txt")).rejects.toThrow("already_exists");
  await host.laneFileRename("/lane", "new.txt", "moved.txt");
  await expect(host.laneFileRemove("/lane", "moved.txt", false)).rejects.toThrow("untracked");
  await host.laneFileRemove("/lane", "moved.txt", true);
  expect((await host.laneFiles("/lane"))?.paths).toEqual(["a.txt"]);
  await expect(host.laneFileCreate("/lane", "../outside")).rejects.toThrow("path_refused");
  expect(JSON.stringify(globals.__manutSessionCalls)).not.toContain("draft");
});
