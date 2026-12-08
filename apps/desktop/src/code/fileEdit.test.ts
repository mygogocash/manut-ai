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
  expect(changed).toHaveBeenCalledWith(null, { kind: "delete", path: expect.any(String) }); expect(actions.get()).toBeNull();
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

// Compare (item 255)
const saving = (...results: { status: "saved" | "conflict"; hash: string }[]) => {
  const save = vi.fn();
  for (const r of results) save.mockResolvedValueOnce(r);
  return save.mockResolvedValue(results.at(-1) ?? { status: "saved", hash: b });
};
it("Compare shows the draft against the saved words, and closing, discarding or loading from disk puts the comparison away", async () => {
  const flow = setup({ laneFileSave: saving(), laneFile: async () => file({ content: "from disk", hash: c }) });
  expect(flow.get()).toMatchObject({ compare: null, disk: null });
  flow.compareSaved();
  expect(flow.get()).toMatchObject({ compare: "saved", disk: null, text: "my draft", baseline: "original" });
  flow.endCompare(); expect(flow.get().compare).toBeNull();
  // the draft is unsaved, so Close asks first and the comparison stays while it does
  flow.compareSaved(); flow.close();
  expect(flow.get()).toMatchObject({ discarding: true, compare: "saved" });
  flow.discard(); expect(flow.get()).toMatchObject({ editing: false, compare: null });
  flow.begin(); flow.compareSaved(); await flow.loadDisk();
  expect(flow.get()).toMatchObject({ compare: null, disk: null, text: "from disk" });
  // a file that is not being edited has no draft to compare
  const idle = new FileEditorFlow("/lane", file(), {}); idle.compareSaved();
  expect(idle.get().compare).toBeNull();
});
it("Compare with disk reads the file as it is now and leaves the draft, its hash and the conflict as they were", async () => {
  const read = vi.fn().mockResolvedValue(file({ content: "from disk", hash: c }));
  const flow = setup({ laneFileSave: saving({ status: "conflict", hash: c }), laneFile: read });
  await flow.save(); await flow.compareDisk();
  expect(read).toHaveBeenCalledExactlyOnceWith("/lane", "src/a.ts");
  expect(flow.get()).toMatchObject({ compare: "disk", disk: "from disk", text: "my draft", baseline: "original", hash: a, conflict: c, busy: false, error: null });
  flow.keepEditing();
  expect(flow.get()).toMatchObject({ compare: "disk", conflict: null });
});
it("Compare with disk refuses a view that is not the file's whole words, says when the file could not be read, and keeps the draft", async () => {
  const read = vi.fn()
    .mockResolvedValueOnce(file({ content: "token=••••", hash: undefined }))
    .mockRejectedValueOnce(new Error("unread"))
    .mockResolvedValueOnce(file({ path: "other.ts", content: "of another file", hash: c }));
  const flow = setup({ laneFileSave: saving(), laneFile: read });
  await flow.compareDisk();
  expect(flow.get()).toMatchObject({ compare: null, disk: null, error: "not_comparable", text: "my draft", busy: false });
  await flow.compareDisk();
  expect(flow.get()).toMatchObject({ compare: null, error: "compare_unread", text: "my draft" });
  await flow.compareDisk();
  expect(flow.get()).toMatchObject({ compare: null, error: "compare_unread", busy: false });
  const blind = setup({ laneFileSave: saving() });
  await blind.compareDisk();
  expect(blind.get()).toMatchObject({ error: "compare_unread", compare: null });
});
it("a save ends the comparison with the disk, which it has written over, and keeps the comparison with the saved words, which then shows what is left", async () => {
  const flow = setup({ laneFileSave: saving({ status: "conflict", hash: c }, { status: "saved", hash: b }), laneFile: async () => file({ content: "from disk", hash: c }) });
  await flow.save(); await flow.compareDisk();
  await flow.save(true);
  expect(flow.get()).toMatchObject({ compare: null, disk: null, saved: true, baseline: "my draft" });
  flow.compareSaved(); flow.change("my draft, more"); await flow.save();
  expect(flow.get()).toMatchObject({ compare: "saved", baseline: "my draft, more" });
});

// Auto save (item 255)
it("auto save writes the draft with the opened hash and never overwrites; a draft that is already saved is not written again", async () => {
  const save = saving({ status: "saved", hash: b });
  const flow = setup({ laneFileSave: save });
  await flow.autoSave();
  expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "src/a.ts", "my draft", a);
  expect(flow.get()).toMatchObject({ baseline: "my draft", hash: b, saved: true, busy: false, autoSaving: false, autoPaused: false });
  await flow.autoSave();
  expect(save).toHaveBeenCalledTimes(1);
  flow.change("more words"); await flow.autoSave();
  expect(save).toHaveBeenLastCalledWith("/lane", "src/a.ts", "more words", b);
  // a conflict's hash is the Overwrite's to use, never auto save's
  const refused = saving({ status: "conflict", hash: c });
  const other = setup({ laneFileSave: refused });
  await other.autoSave();
  expect(refused.mock.calls.every((call) => call[3] === a)).toBe(true);
});
it("auto save does nothing for a file that is not being edited, a draft that is being discarded, or a flow that cannot save", async () => {
  const save = saving();
  const idle = new FileEditorFlow("/lane", file(), { laneFileSave: save });
  await idle.autoSave();
  const asking = setup({ laneFileSave: save });
  asking.close(); expect(asking.get().discarding).toBe(true);
  await asking.autoSave();
  const unable = setup({});
  await unable.autoSave();
  expect(save).not.toHaveBeenCalled();
});
it("auto save that finds the file changed on disk pauses, and stays paused through Keep editing until a save of the person's own goes through", async () => {
  const save = saving({ status: "conflict", hash: c }, { status: "saved", hash: b });
  const flow = setup({ laneFileSave: save });
  await flow.autoSave();
  expect(flow.get()).toMatchObject({ conflict: c, autoPaused: true, text: "my draft", hash: a, busy: false, autoSaving: false });
  // the open conflict holds it, and then so does the pause: Keep editing is not a reason to try the same hash again every second
  await flow.autoSave(); flow.keepEditing(); await flow.autoSave(); flow.change("my draft 2"); await flow.autoSave();
  expect(save).toHaveBeenCalledTimes(1);
  await flow.save();
  expect(save).toHaveBeenLastCalledWith("/lane", "src/a.ts", "my draft 2", a);
  expect(flow.get()).toMatchObject({ autoPaused: false, conflict: null, saved: true });
});
it("auto save pauses after a write that failed and after a draft that is too large, and starts again after Load from disk or a new edit session", async () => {
  const save = vi.fn().mockRejectedValue(new Error("unwritten"));
  const flow = setup({ laneFileSave: save, laneFile: async () => file({ content: "from disk", hash: c }) });
  await flow.autoSave();
  expect(flow.get()).toMatchObject({ error: "unwritten", autoPaused: true, text: "my draft" });
  await flow.autoSave();
  expect(save).toHaveBeenCalledTimes(1);
  await flow.loadDisk();
  expect(flow.get().autoPaused).toBe(false);
  flow.change("文".repeat(MAX_EDIT_BYTES / 3 + 1)); await flow.autoSave();
  expect(flow.get()).toMatchObject({ error: "too_large", autoPaused: true });
  expect(save).toHaveBeenCalledTimes(1);
  flow.close(); flow.discard();
  expect(flow.get().autoPaused).toBe(false);
  flow.begin();
  expect(flow.get().autoPaused).toBe(false);
});
it("the person goes on typing while an auto save is in flight: what they typed is not marked saved, and the next save writes it against the new hash", async () => {
  let finish!: (v: { status: "saved"; hash: string }) => void;
  const save = vi.fn().mockImplementationOnce(() => new Promise((r) => { finish = r; })).mockResolvedValue({ status: "saved", hash: c });
  const flow = setup({ laneFileSave: save });
  const pending = flow.autoSave();
  expect(flow.get()).toMatchObject({ busy: true, autoSaving: true });
  flow.change("my draft, and more");
  expect(flow.get().text).toBe("my draft, and more");
  finish({ status: "saved", hash: b }); await pending;
  expect(flow.get()).toMatchObject({ text: "my draft, and more", baseline: "my draft", hash: b, saved: false, busy: false, autoSaving: false });
  await flow.autoSave();
  expect(save).toHaveBeenLastCalledWith("/lane", "src/a.ts", "my draft, and more", b);
  expect(flow.get()).toMatchObject({ baseline: "my draft, and more", saved: true });
});
it("a conflict found by an auto save keeps every word typed during it", async () => {
  let finish!: (v: { status: "conflict"; hash: string }) => void;
  const flow = setup({ laneFileSave: () => new Promise((r) => { finish = r; }) });
  const pending = flow.autoSave();
  flow.change("my draft, and more");
  finish({ status: "conflict", hash: c }); await pending;
  expect(flow.get()).toMatchObject({ text: "my draft, and more", conflict: c, autoPaused: true, baseline: "original" });
});
it("during an auto save nothing else starts: not a save, a close, a discard, a load from disk or a comparison", async () => {
  let finish!: (v: { status: "saved"; hash: string }) => void;
  const save = vi.fn(() => new Promise<{ status: "saved"; hash: string }>((r) => { finish = r; }));
  const read = vi.fn().mockResolvedValue(file({ content: "from disk", hash: c }));
  const flow = setup({ laneFileSave: save, laneFile: read });
  const pending = flow.autoSave();
  await flow.save(); flow.close(); flow.discard(); flow.keepEditing(); await flow.loadDisk(); await flow.compareDisk();
  expect(save).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
  expect(flow.get()).toMatchObject({ editing: true, discarding: false, text: "my draft" });
  finish({ status: "saved", hash: b }); await pending;
  expect(flow.get()).toMatchObject({ editing: true, saved: true, busy: false });
});
