import { expect, it, vi } from "vitest";
import { FileActions, FileEditorFlow, MAX_EDIT_BYTES } from "./fileEdit";
import type { FileView, FilesHost } from "./fileRead";
const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
const file = (over: Partial<FileView> = {}): FileView => ({ path: "src/a.ts", kind: "text", content: "original", cut: false, hash: a, tracked: true, ...over });
function setup(host: FilesHost = {}) {
  const flow = new FileEditorFlow("/lane", file(), host);
  flow.begin(); flow.change("my draft");
  return flow;
}
it("saves only on Save, with the opened hash, and refuses duplicate presses while pending", async () => {
  let finish!: (v: {status: "saved"; hash: string}) => void;
  const save = vi.fn(() => new Promise<{status: "saved"; hash: string}>((r) => { finish = r; }));
  const flow = setup({ laneFileSave: save });
  expect(save).not.toHaveBeenCalled();
  const pending = flow.save(); await flow.save(); flow.change("ignored during save");
  expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "src/a.ts", "my draft", a);
  finish({ status: "saved", hash: b }); await pending;
  expect(flow.get()).toMatchObject({ baseline: "my draft", hash: b, busy: false, saved: true });
});
it("Keep editing keeps the draft and its original hash, so another Save checks again", async () => {
  const save = vi.fn().mockResolvedValue({ status: "conflict", hash: b });
  const flow = setup({ laneFileSave: save });
  await flow.save(); expect(flow.get()).toMatchObject({ text: "my draft", conflict: b, hash: a });
  flow.keepEditing(); expect(flow.get().conflict).toBeNull();
  flow.change("still my draft"); await flow.save();
  expect(save).toHaveBeenLastCalledWith("/lane", "src/a.ts", "still my draft", a);
});
it("Load from disk replaces the draft and uses the freshly read hash; a failed read preserves it", async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error("unread")).mockResolvedValue(file({ content: "from disk", hash: c }));
  const flow = setup({ laneFileSave: async () => ({ status: "conflict", hash: b }), laneFile: read });
  await flow.save(); await flow.loadDisk();
  expect(flow.get()).toMatchObject({ text: "my draft", conflict: b, error: "unread" });
  await flow.loadDisk();
  expect(read).toHaveBeenCalledWith("/lane", "src/a.ts");
  expect(flow.get()).toMatchObject({ text: "from disk", baseline: "from disk", hash: c, conflict: null });
});
it("Overwrite acknowledges the conflicting hash and a second race remains a conflict, never an automatic merge", async () => {
  const save = vi.fn().mockResolvedValueOnce({ status: "conflict", hash: b }).mockResolvedValueOnce({ status: "conflict", hash: c }).mockResolvedValue({ status: "saved", hash: a });
  const flow = setup({ laneFileSave: save });
  await flow.save(true); expect(save).not.toHaveBeenCalled();
  await flow.save(); await flow.save(true);
  expect(save).toHaveBeenLastCalledWith("/lane", "src/a.ts", "my draft", b);
  expect(flow.get()).toMatchObject({ text: "my draft", conflict: c });
  await flow.save(true);
  expect(save).toHaveBeenLastCalledWith("/lane", "src/a.ts", "my draft", c);
  expect(flow.get()).toMatchObject({ saved: true, conflict: null, hash: a });
});
it("caps UTF-8 bytes, preserves drafts on errors, refuses masked reads and asks before discarding", async () => {
  const save = vi.fn().mockRejectedValue(new Error("unwritten"));
  const flow = setup({ laneFileSave: save });
  flow.change("文".repeat(MAX_EDIT_BYTES / 3 + 1)); await flow.save();
  expect(flow.get().error).toBe("too_large"); expect(save).not.toHaveBeenCalled();
  flow.change("my draft"); await flow.save();
  expect(flow.get()).toMatchObject({ error: "unwritten", text: "my draft" });
  flow.accept(file({ content: "external refresh", hash: b })); expect(flow.get().text).toBe("my draft");
  flow.close(); expect(flow.get().discarding).toBe(true); expect(flow.get().editing).toBe(true);
  flow.keepDraft(); expect(flow.get().discarding).toBe(false);
  flow.close(); flow.discard(); expect(flow.get()).toMatchObject({ editing: false, text: "original" });
  // a view the shell masked comes with no hash (item 205), so it never opens as an editor
  const masked = new FileEditorFlow("/lane", file({ content: "token=••••", hash: undefined }), { laneFileSave: save });
  masked.begin(); expect(masked.get().editing).toBe(false);
});
it("shows saved words that look like a key masked, as the shell would, and never reopens them as an editor", async () => {
  const save = vi.fn().mockResolvedValue({ status: "saved", hash: b });
  const flow = setup({ laneFileSave: save });
  // made up, never a real key: the person's own words, which never came from the shell
  const typed = `token=ghp_${"X".repeat(36)}\n`;
  flow.change(typed); await flow.save();
  expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "src/a.ts", typed, a);
  expect(flow.get().file.content).toBe("token=••••\n");
  expect(flow.get().file.hash).toBeUndefined();
  expect(flow.get()).toMatchObject({ text: typed, baseline: typed, hash: b, saved: true });
});
it("Delete asks with the filename and untracked warning; Cancel writes nothing, Yes is sent once", async () => {
  const remove = vi.fn().mockResolvedValue(undefined), changed = vi.fn();
  const actions = new FileActions("/lane", { laneFileRemove: remove }, changed);
  actions.ask("delete", file({ tracked: false }));
  expect(actions.get()).toMatchObject({ path: "src/a.ts", tracked: false }); expect(remove).not.toHaveBeenCalled();
  actions.cancel(); await actions.confirm(); expect(remove).not.toHaveBeenCalled();
  actions.ask("delete", file({ tracked: false }));
  const pending = actions.confirm(); await actions.confirm(); await pending;
  expect(remove).toHaveBeenCalledExactlyOnceWith("/lane", "src/a.ts", true);
  expect(changed).toHaveBeenCalledWith(null); expect(actions.get()).toBeNull();
});
it("a file becoming untracked reopens the Delete warning; path failures preserve the action", async () => {
  const remove = vi.fn().mockRejectedValueOnce(new Error("untracked")).mockResolvedValue(undefined);
  const actions = new FileActions("/lane", { laneFileRemove: remove }, vi.fn());
  actions.ask("delete", file()); await actions.confirm();
  expect(actions.get()).toMatchObject({ tracked: false, busy: false, error: "untracked" });
  await actions.confirm(); expect(remove).toHaveBeenLastCalledWith("/lane", "src/a.ts", true);
});
it("new, rename and move use relative paths and rename stays in the same folder", async () => {
  const create = vi.fn(), rename = vi.fn(), changed = vi.fn();
  const actions = new FileActions("/lane", { laneFileNew: create, laneFileRename: rename }, changed);
  actions.ask("new"); actions.target("../outside"); await actions.confirm(); expect(create).not.toHaveBeenCalled();
  actions.target("new.txt"); await actions.confirm(); expect(create).toHaveBeenCalledWith("/lane", "new.txt");
  actions.ask("rename", file()); actions.target("renamed.ts"); await actions.confirm();
  expect(rename).toHaveBeenLastCalledWith("/lane", "src/a.ts", "src/renamed.ts");
  actions.ask("move", file()); actions.target("lib/a.ts"); await actions.confirm();
  expect(rename).toHaveBeenLastCalledWith("/lane", "src/a.ts", "lib/a.ts");
  actions.ask("rename", file()); actions.target("lib/a.ts"); await actions.confirm();
  expect(actions.get()?.error).toBe("path_refused");
});
it("publishes saves and disk reloads so a closed editor remounts with the current file", async () => {
  const { showFile, filesState, publishFile } = await import("./fileStore");
  const dir = "/lane/remount-test";
  await showFile(dir, "src/a.ts", { laneFile: async () => file() });
  const flow = new FileEditorFlow(dir, filesState(dir).file!, { laneFileSave: async () => ({ status: "saved", hash: b }), laneFile: async () => file({ content: "from disk", hash: c }) }, (f) => publishFile(dir, f));
  flow.begin(); flow.change("saved draft"); await flow.save(); flow.close();
  const remount = new FileEditorFlow(dir, filesState(dir).file!, {});
  expect(remount.get()).toMatchObject({ text: "saved draft", hash: b });
  flow.begin(); await flow.loadDisk(); flow.close();
  expect(new FileEditorFlow(dir, filesState(dir).file!, {}).get()).toMatchObject({ text: "from disk", hash: c });
});
