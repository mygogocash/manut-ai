import { expect, it } from "vitest";
import { TauriHost } from "./host.tauri";
import { MockHost } from "./host.mock";

it("passes only a lane, relative path, query and editor id through the typed shell commands", async () => {
  const calls: { command: string; args: unknown }[] = [];
  class Host extends TauriHost {
    protected override async core() {
      const invoke = async (command: string, args: unknown) => {
        calls.push({ command, args });
        if (command === "lane_files") return { paths: ["README.md"], cut: true };
        if (command === "lane_file") return { path: "README.md", kind: "markdown", content: "# Hello", cut: false };
        if (command === "lane_find_files") return { hits: [], cut: false };
      };
      return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
    }
  }
  const host = new Host();
  expect(await host.laneFiles("/lane")).toEqual({ paths: ["README.md"], cut: true });
  expect((await host.laneFile("/lane", "README.md")).kind).toBe("markdown");
  await host.laneFindFiles("/lane", "--help");
  await host.laneFileEditor("/lane", "README.md", "vscode", 4);
  expect(calls).toEqual([
    { command: "lane_files", args: { worktree: "/lane" } },
    { command: "lane_file", args: { worktree: "/lane", path: "README.md" } },
    { command: "lane_find_files", args: { worktree: "/lane", query: "--help" } },
    { command: "lane_file_editor", args: { worktree: "/lane", path: "README.md", editor: "vscode", row: 4 } },
  ]);
});

it("the browser host uses the same bounded parsers and never opens an outside path", async () => {
  const host = new MockHost({ __manutLaneFolder: { "*": { files: { paths: ["a.txt", "../outside"], cut: false }, contents: { "a.txt": { path: "a.txt", kind: "text", content: "hello", cut: true } } } } });
  expect(await host.laneFiles("/lane")).toEqual({ paths: ["a.txt"], cut: false });
  expect((await host.laneFile("/lane", "a.txt")).cut).toBe(true);
  await expect(host.laneFile("/lane", "../outside")).rejects.toThrow();
  await expect(host.laneFileEditor("/lane", "/outside", "vscode")).rejects.toThrow();
});

it("the browser host masks as the shell does, since the page shows a file's text as it arrives (item 205)", async () => {
  // made up, never a real key; staged as the file is on disk, with a hash a save would have left
  const key = `ghp_${"X".repeat(36)}`;
  const host = new MockHost({ __manutLaneFolder: { "*": {
    files: { paths: ["keys.env", "notes.md"], cut: false },
    contents: {
      "keys.env": { path: "keys.env", kind: "text", content: `TOKEN=${key}\nPORT=1\n`, cut: false, hash: "a".repeat(64) },
      "notes.md": { path: "notes.md", kind: "markdown", content: "# Notes\n", cut: false },
    },
    search: { PORT: { hits: [{ path: "keys.env", row: 2, text: "PORT=1" }], cut: false }, Notes: { hits: [{ path: "notes.md", row: 1, text: "# Notes" }], cut: false } },
  } } });
  // a view is masked and has no hash, so it is never saved over the file; one with nothing masked has its own
  const masked = await host.laneFile("/lane", "keys.env");
  expect(masked.content).toBe("TOKEN=••••\nPORT=1\n");
  expect(masked.hash).toBeUndefined();
  expect((await host.laneFile("/lane", "notes.md")).hash).toMatch(/^[a-f0-9]{64}$/);
  // a found line of a file that needs masking is withheld whole, even a line with no key in it
  expect((await host.laneFindFiles("/lane", "PORT")).hits).toEqual([{ path: "keys.env", row: 2, text: "••••" }]);
  expect((await host.laneFindFiles("/lane", "Notes")).hits).toEqual([{ path: "notes.md", row: 1, text: "# Notes" }]);
});
