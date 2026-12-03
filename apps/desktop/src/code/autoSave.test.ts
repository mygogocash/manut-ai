import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_SAVE_DELAY, autoSaveOn, forgetAutoSave, setAutoSave, watchAutoSave, watchEditor } from "./autoSave";
import { FileEditorFlow } from "./fileEdit";

const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
const view = { path: "a.txt", kind: "text" as const, content: "original", cut: false, hash: a, tracked: true };
/** An editor that has begun, whose saves go to `save`. */
function editor(save = vi.fn().mockResolvedValue({ status: "saved", hash: b })) {
  const flow = new FileEditorFlow("/lane", view, { laneFileSave: save });
  flow.begin();
  return { flow, save };
}
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("the watch that saves a draft a moment after the person stops typing", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("saves once, a second after the last word, and the second starts again with each change of the words", async () => {
    const { flow, save } = editor();
    const watch = watchAutoSave(flow, () => true);
    flow.change("a");
    await later(AUTO_SAVE_DELAY - 1);
    expect(save).not.toHaveBeenCalled();
    flow.change("ab");
    await later(AUTO_SAVE_DELAY - 1);
    expect(save).not.toHaveBeenCalled();
    await later(1);
    expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "a.txt", "ab", a);
    expect(flow.get()).toMatchObject({ baseline: "ab", saved: true, hash: b });
    await later(AUTO_SAVE_DELAY * 5);
    expect(save).toHaveBeenCalledTimes(1);
    watch.stop();
  });
  it("does not start the second again for a change that is not in the words, such as the editor drawing a comparison", async () => {
    const { flow, save } = editor();
    const watch = watchAutoSave(flow, () => true);
    flow.change("typed");
    await later(AUTO_SAVE_DELAY / 2);
    flow.compareSaved();
    flow.endCompare();
    await later(AUTO_SAVE_DELAY / 2);
    expect(save).toHaveBeenCalledTimes(1);
    watch.stop();
  });
  it("saves nothing when the words are back to what is saved, or while it is off, and takes up a draft that waited when it is turned on", async () => {
    const { flow, save } = editor();
    let on = false;
    const watch = watchAutoSave(flow, () => on);
    flow.change("typed");
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).not.toHaveBeenCalled();
    on = true;
    watch.poke();
    flow.change("original");
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).not.toHaveBeenCalled();
    flow.change("typed again");
    await later(AUTO_SAVE_DELAY);
    expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "a.txt", "typed again", a);
    watch.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("turned off while a draft waits, drops the wait and saves nothing", async () => {
    const { flow, save } = editor();
    let on = true;
    const watch = watchAutoSave(flow, () => on);
    flow.change("typed");
    on = false;
    watch.poke();
    expect(vi.getTimerCount()).toBe(0);
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).not.toHaveBeenCalled();
    watch.stop();
    expect(save).not.toHaveBeenCalled();
  });
  it("waits for the person's own answer once a save has not gone through: Keep editing does not start it again", async () => {
    const save = vi.fn().mockResolvedValue({ status: "conflict", hash: c });
    const { flow } = editor(save);
    const watch = watchAutoSave(flow, () => true);
    flow.change("first");
    await later(AUTO_SAVE_DELAY);
    expect(save).toHaveBeenCalledTimes(1);
    expect(flow.get()).toMatchObject({ conflict: c, autoPaused: true });
    flow.keepEditing();
    flow.change("second");
    await later(AUTO_SAVE_DELAY * 5);
    expect(save).toHaveBeenCalledTimes(1);
    expect(flow.get()).toMatchObject({ text: "second", conflict: null, autoPaused: true });
    watch.stop();
    // stopping does not write over a file that changed either
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("starts no save while the editor asks whether to discard, and takes the draft up again when the person keeps it", async () => {
    const { flow, save } = editor();
    const watch = watchAutoSave(flow, () => true);
    flow.change("typed");
    flow.close();
    expect(flow.get().discarding).toBe(true);
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).not.toHaveBeenCalled();
    flow.keepDraft();
    await later(AUTO_SAVE_DELAY);
    expect(save).toHaveBeenCalledTimes(1);
    watch.stop();
  });
  it("lets the person go on typing during a save, and saves what they typed a second after they stop, with the hash the first save gave", async () => {
    let finish!: (v: { status: "saved"; hash: string }) => void;
    const save = vi.fn().mockImplementationOnce(() => new Promise((r) => { finish = r; })).mockResolvedValue({ status: "saved", hash: c });
    const { flow } = editor(save);
    const watch = watchAutoSave(flow, () => true);
    flow.change("one");
    await later(AUTO_SAVE_DELAY);
    expect(flow.get()).toMatchObject({ busy: true, autoSaving: true });
    flow.change("one two");
    await later(AUTO_SAVE_DELAY * 3);
    // nothing else starts while one is in flight
    expect(save).toHaveBeenCalledTimes(1);
    finish({ status: "saved", hash: b });
    await later(0);
    expect(flow.get()).toMatchObject({ text: "one two", baseline: "one", saved: false });
    await later(AUTO_SAVE_DELAY);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("/lane", "a.txt", "one two", b);
    expect(flow.get()).toMatchObject({ baseline: "one two", saved: true, hash: c });
    watch.stop();
  });
  it("on stopping saves a draft that was still waiting, so words typed just before leaving a file are on disk", async () => {
    const { flow, save } = editor();
    const watch = watchAutoSave(flow, () => true);
    flow.change("last words");
    await later(AUTO_SAVE_DELAY / 2);
    watch.stop();
    await later(0);
    expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "a.txt", "last words", a);
    expect(vi.getTimerCount()).toBe(0);
    // and a stopped watch hears nothing more
    flow.change("later still");
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("on stopping while an auto save is in flight, saves the words typed during it once it is done, with the hash it gave", async () => {
    let finish!: (v: { status: "saved"; hash: string }) => void;
    const save = vi.fn().mockImplementationOnce(() => new Promise((r) => { finish = r; })).mockResolvedValue({ status: "saved", hash: c });
    const { flow } = editor(save);
    const watch = watchAutoSave(flow, () => true);
    flow.change("one");
    await later(AUTO_SAVE_DELAY);
    expect(flow.get()).toMatchObject({ busy: true, autoSaving: true });
    flow.change("one two");
    // the person goes to another file before the save is done: this watch hears the flow no more
    watch.stop();
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).toHaveBeenCalledTimes(1);
    finish({ status: "saved", hash: b });
    await later(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("/lane", "a.txt", "one two", b);
    expect(flow.get()).toMatchObject({ baseline: "one two", saved: true, hash: c, busy: false });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("on stopping while an auto save is in flight, saves nothing more when nothing was typed, when it is off, or when the save did not go through", async () => {
    type Answer = { status: "saved" | "conflict"; hash: string };
    const inFlight = (on: () => boolean) => {
      let finish!: (v: Answer) => void;
      const save = vi.fn().mockImplementationOnce(() => new Promise((r) => { finish = r; })).mockResolvedValue({ status: "saved", hash: c });
      const { flow } = editor(save);
      const watch = watchAutoSave(flow, on);
      flow.change("one");
      return { flow, save, watch, finish: (v: Answer) => finish(v) };
    };
    // nothing was typed during it
    const quiet = inFlight(() => true);
    await later(AUTO_SAVE_DELAY);
    quiet.watch.stop();
    quiet.finish({ status: "saved", hash: b });
    await later(AUTO_SAVE_DELAY * 3);
    expect(quiet.save).toHaveBeenCalledTimes(1);
    // the person turned auto save off before leaving
    let on = true;
    const off = inFlight(() => on);
    await later(AUTO_SAVE_DELAY);
    off.flow.change("one two");
    on = false;
    off.watch.stop();
    off.finish({ status: "saved", hash: b });
    await later(AUTO_SAVE_DELAY * 3);
    expect(off.save).toHaveBeenCalledTimes(1);
    // the file changed on disk meanwhile: the words typed are not written over it
    const conflict = inFlight(() => true);
    await later(AUTO_SAVE_DELAY);
    conflict.flow.change("one two");
    conflict.watch.stop();
    conflict.finish({ status: "conflict", hash: c });
    await later(AUTO_SAVE_DELAY * 3);
    expect(conflict.save).toHaveBeenCalledTimes(1);
    expect(conflict.flow.get()).toMatchObject({ conflict: c, autoPaused: true, text: "one two" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("on stopping saves nothing when auto save is off or the draft is already saved", async () => {
    const off = editor();
    const stopOff = watchAutoSave(off.flow, () => false);
    off.flow.change("typed");
    stopOff.stop();
    const saved = editor();
    const stopSaved = watchAutoSave(saved.flow, () => true);
    stopSaved.stop();
    await later(AUTO_SAVE_DELAY * 3);
    expect(off.save).not.toHaveBeenCalled();
    expect(saved.save).not.toHaveBeenCalled();
  });
});

describe("the watch of a mounted editor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    forgetAutoSave();
  });
  /** An editor whose first save is held until `finish` is called, and in which a word is typed while it is in flight and the editor then goes. */
  async function leftDuringASave() {
    let finish!: (v: { status: "saved"; hash: string }) => void;
    const save = vi.fn().mockImplementationOnce(() => new Promise((r) => { finish = r; })).mockResolvedValue({ status: "saved", hash: c });
    const { flow } = editor(save);
    const watch = watchEditor(flow);
    flow.change("one");
    await later(AUTO_SAVE_DELAY);
    flow.change("one two");
    watch.stop();
    return { flow, save, finish: () => finish({ status: "saved", hash: b }) };
  }
  it("follows the choice as it is when the save is done: still on, the words typed during it are saved", async () => {
    setAutoSave(true);
    const { save, finish } = await leftDuringASave();
    finish();
    await later(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("/lane", "a.txt", "one two", b);
  });
  it("follows the choice as it is when the save is done: turned off meanwhile (as in the next file's editor), nothing more is saved", async () => {
    setAutoSave(true);
    const { flow, save, finish } = await leftDuringASave();
    // the person turns it off in another editor, which this one's own render knows nothing about
    setAutoSave(false);
    finish();
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(flow.get()).toMatchObject({ text: "one two", baseline: "one" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("saves nothing while the choice is off, and a draft that waited is taken up when it is turned on", async () => {
    const { flow, save } = editor();
    const watch = watchEditor(flow);
    flow.change("typed");
    await later(AUTO_SAVE_DELAY * 3);
    expect(save).not.toHaveBeenCalled();
    setAutoSave(true);
    watch.poke();
    await later(AUTO_SAVE_DELAY);
    expect(save).toHaveBeenCalledExactlyOnceWith("/lane", "a.txt", "typed", a);
    watch.stop();
  });
});

describe("the choice to have auto save", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetAutoSave();
  });
  it("is off until the person turns it on, and stays as they left it on this computer", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); } });
    expect(autoSaveOn()).toBe(false);
    setAutoSave(true);
    expect(autoSaveOn()).toBe(true);
    expect([...stored]).toEqual([["manut.files.autosave", "1"]]);
    setAutoSave(false);
    expect(autoSaveOn()).toBe(false);
    expect(stored.get("manut.files.autosave")).toBe("0");
  });
  it("holds for this run where storage can keep nothing", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } });
    expect(autoSaveOn()).toBe(false);
    setAutoSave(true);
    expect(autoSaveOn()).toBe(true);
    setAutoSave(false);
    expect(autoSaveOn()).toBe(false);
  });
  it("holds for this run where storage can be read and not written, so the person can still turn it off and on", () => {
    // a storage that keeps an older choice and refuses a new one (it is full, or blocked for writes)
    const stored = new Map<string, string>([["manut.files.autosave", "1"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: () => { throw new Error("full"); } });
    expect(autoSaveOn()).toBe(true);
    setAutoSave(false);
    expect(autoSaveOn()).toBe(false);
    setAutoSave(true);
    expect(autoSaveOn()).toBe(true);
    // from off to on
    stored.set("manut.files.autosave", "0");
    forgetAutoSave();
    expect(autoSaveOn()).toBe(false);
    setAutoSave(true);
    expect(autoSaveOn()).toBe(true);
    // once a write reaches storage again, storage is the truth again, and a change made elsewhere is read
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); } });
    setAutoSave(false);
    expect(stored.get("manut.files.autosave")).toBe("0");
    expect(autoSaveOn()).toBe(false);
    stored.set("manut.files.autosave", "1");
    expect(autoSaveOn()).toBe(true);
  });
  it("takes the stored yes away when turning it off cannot be written, so it does not come back at the next start", () => {
    // a full storage: it keeps what it has and takes no write, but a removal needs no room
    const stored = new Map<string, string>([["manut.files.autosave", "1"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: (k: string) => { stored.delete(k); } });
    expect(autoSaveOn()).toBe(true);
    setAutoSave(false);
    expect(stored.has("manut.files.autosave")).toBe(false);
    expect(autoSaveOn()).toBe(false);
    // the next start holds nothing in memory and reads storage as it is: off
    forgetAutoSave();
    expect(autoSaveOn()).toBe(false);
    // turning it on needs the write, so it holds for this run only and storage is left as it is
    setAutoSave(true);
    expect(autoSaveOn()).toBe(true);
    expect(stored.has("manut.files.autosave")).toBe(false);
    forgetAutoSave();
    expect(autoSaveOn()).toBe(false);
  });
  it("lets the older yes outlive the run only where the removal is refused as well, and still lets the person turn it off for the run", () => {
    const stored = new Map<string, string>([["manut.files.autosave", "1"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } });
    setAutoSave(false);
    expect(autoSaveOn()).toBe(false);
    expect(stored.get("manut.files.autosave")).toBe("1");
    // the app closes and starts again: nothing held, storage still says yes
    forgetAutoSave();
    expect(autoSaveOn()).toBe(true);
  });
});
