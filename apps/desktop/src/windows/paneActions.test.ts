// The pane beside a lane in its own window (item 163h), end to end over the shell stand-in: main's real pane owner and lane binding, the real
// view client, and the window's real pane actions on the other side. Every claim is read off what main did, which is the one effect that
// counts: which folder was read, which file was opened, what the edit buffer holds and what was written to the disk, and how often.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBuffers, heldBuffer, openBuffer } from "../code/editBuffers";
import { readFile } from "../code/fileRead";
import { filesState, loadFiles, showFile } from "../code/fileStore";
import type { LaneTests } from "../code/lane";
import { NOT_STARTED, type PreviewRun } from "../code/previewRun";
import type { PreviewRecord } from "../code/previewStore";
import { setLang } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { maskSecrets } from "../lib/secrets";
import { sha256Hex } from "../runtime/http/sha256";
import type { SessionHost } from "../sessions/host";
import type { WindowBridge } from "./bridge";
import { createIntentRunner, SETTLE_MS, type Outcome } from "./intentRunner";
import { createLaneActions, DRAFT_MS, type LaneActions } from "./laneActions";
import { bindLaneOwner, type LaneAccess } from "./laneOwner";
import { ASK_MS, createPaneActions, FILE_FLUSH_MS, FILE_MS, type PaneActions } from "./paneActions";
import { createPaneOwner, type PanePort } from "./paneOwner";
import { decodeSnapshot, type Action, type Pane, type Result, type Snapshot } from "./protocol";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient } from "./viewClient";

const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Runs the fake clock until `work` has settled, as a person's wait would: an action reads its receipt on a timer. */
async function drive<T>(work: Promise<T>, limit = 120_000): Promise<T> {
  let settled = false;
  let value!: T;
  let failure: unknown;
  work.then(
    (v) => ((value = v), (settled = true)),
    (e) => ((failure = e), (settled = true)),
  );
  for (let waited = 0; !settled && waited < limit; waited += 25) await vi.advanceTimersByTimeAsync(25);
  if (!settled) throw new Error("the action did not settle");
  if (failure) throw failure;
  return value;
}

// ---- the lane's folder, as the shell reads it: an in-memory disk, with every read and write noted --------------------------------------

interface Calls {
  diff: string[];
  list: string[];
  read: string[][];
  save: { dir: string; path: string; content: string; hash: string }[];
}
function fakeHost(initial: Record<string, string>, diff: () => DiffFile[]) {
  const disk = new Map(Object.entries(initial));
  const calls: Calls = { diff: [], list: [], read: [], save: [] };
  const hashOf = (text: string) => sha256Hex(text);
  const host = {
    laneDiff: async (dir: string) => {
      calls.diff.push(dir);
      return { files: diff(), moreFiles: 0 };
    },
    laneFiles: async (dir: string) => {
      calls.list.push(dir);
      return { paths: [...disk.keys()], cut: false };
    },
    laneFile: async (dir: string, path: string) => {
      calls.read.push([dir, path]);
      const content = disk.get(path);
      if (content === undefined) throw new Error("unread");
      // as the shell answers (lane_files.rs view_of, item 205): the text masked, and a hash only when nothing was
      const shown = maskSecrets(content);
      return { path, kind: "text", content: shown, cut: false, ...(shown === content ? { hash: hashOf(content) } : {}), tracked: true };
    },
    laneFileSave: async (dir: string, path: string, content: string, hash: string) => {
      calls.save.push({ dir, path, content, hash });
      const now = disk.get(path);
      if (now === undefined) throw "not_a_lane";
      if (hashOf(now) !== hash) return { status: "conflict", hash: hashOf(now) };
      disk.set(path, content);
      return { status: "saved", hash: hashOf(content) };
    },
  } as unknown as SessionHost;
  return { host, disk, calls, hashOf };
}

const diffFile = (path: string, lines = 3): DiffFile => ({ path, kind: "update", lines: ["@@ -1 +1 @@", ...Array.from({ length: lines }, (_, i) => `+line ${i} of ${path}`)], added: lines, removed: 0 });
const NO_TESTS: LaneTests = { running: [], last: null, stale: false };
const record = (run: Partial<PreviewRun>): PreviewRecord => ({ dir: "/w", reading: false, project: null, plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev" }, readWhy: null, run: { ...NOT_STARTED, ...run }, openFailed: false, token: 1 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let counter = 0;
interface Rig {
  dir: string;
  host: ReturnType<typeof fakeHost>;
  win: PaneActions;
  actions: LaneActions;
  /** The kinds of intent the window asked main for, in order. */
  asked: string[];
  /** The window's raw runner, for what no action of the window can ask: a hostile or a stale request. */
  raw(action: Action): Promise<Outcome>;
  shell: FakeShell;
  port: PanePort & { wake(): void };
  binding: Awaited<ReturnType<typeof bindLaneOwner>>;
  returned: () => number;
  setTests(t: LaneTests): void;
  setPreview(r: PreviewRecord): void;
  setDiff(files: DiffFile[]): void;
}
interface Options {
  files?: Record<string, string>;
  diff?: DiffFile[];
  chip?: Pane;
  dir?: string | null;
  tests?: LaneTests;
  preview?: PreviewRecord;
  wrap?: (bridge: WindowBridge) => WindowBridge;
}

async function rig(o: Options = {}): Promise<Rig> {
  const dir = o.dir === undefined ? `/work/lane-${++counter}` : o.dir;
  let diff = o.diff ?? [diffFile("src/a.ts")];
  // what the chat's events say moves with the lane's work, and it is what tells main to read the folder again
  let mark = "idle";
  let tests = o.tests ?? NO_TESTS;
  let preview = o.preview ?? record({});
  const fake = fakeHost(o.files ?? { "README.md": "# Northlight\n", "src/a.ts": "export const a = 1;\n" }, () => diff);
  const wakers = new Set<() => void>();
  const wake = () => wakers.forEach((w) => w());
  const port: PanePort & { wake(): void } = {
    wake,
    folder: () => dir,
    chip: () => o.chip ?? "diff",
    events: () => ({ mark, files: () => [] }),
    readFolder: async () => (dir ? ((await (fake.host as unknown as { laneDiff(d: string): Promise<{ files: DiffFile[]; moreFiles: number }> }).laneDiff(dir)) ?? null) : null),
    tests: () => tests,
    preview: () => preview,
    readPreview: () => {},
    files: () => filesState(dir),
    loadFiles: () => (dir ? loadFiles(dir, fake.host) : Promise.resolve()),
    showFile: (path) => (dir ? showFile(dir, path, fake.host) : Promise.resolve()),
    buffer: (file) => openBuffer(dir!, file, fake.host),
    canSave: () => true,
    subscribe: (w) => (wakers.add(w), () => void wakers.delete(w)),
  };
  const shell = new FakeShell(assignedTo(lane("lane-1")));
  let draft = "";
  let returns = 0;
  const pane = createPaneOwner(port);
  const access: LaneAccess = {
    scope: () => "mock|shop-a",
    read: () => ({ title: "Fix the totals", draft, shop: null, items: [] }),
    subscribe: (w) => (wakers.add(w), () => void wakers.delete(w)),
    draft: (_t, text) => void (draft = text),
    send: async () => true,
    interrupt: async () => true,
    requestReturn: () => void (returns += 1),
    pane: () => pane,
  };
  const binding = await bindLaneOwner(shell.assigned, shell.bridgeFor("main"), access);
  await flush(200);
  const asked: string[] = [];
  const secondary = shell.bridgeFor("secondary");
  const bridge: WindowBridge = {
    ...secondary,
    enqueue: async (input) => {
      asked.push(input.action.kind);
      return secondary.enqueue(input);
    },
  };
  const wrapped = o.wrap ? o.wrap(bridge) : bridge;
  const client = createViewClient(shell.assigned, wrapped);
  await client.connect();
  await flush(200);
  const runner = createIntentRunner({ client, bridge: wrapped });
  const win = createPaneActions({ client, runner });
  const view = client.getSnapshot().snapshot!.view;
  const actions = createLaneActions({ client, bridge: wrapped, draft: view.kind === "lane" ? view.draft : "", runner, beforeReturn: () => win.flush() });
  return {
    dir: dir!,
    host: fake,
    win,
    actions,
    asked,
    raw: (action) => drive(runner.run(() => action)),
    shell,
    port,
    binding,
    returned: () => returns,
    setTests: (t) => ((tests = t), wake()),
    setPreview: (r) => ((preview = r), wake()),
    setDiff: (files) => ((diff = files), (mark += "x"), wake()),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T09:00:00Z"));
  setLang("en");
  (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {} };
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  forgetBuffers();
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
});

/** The window with `path` open, from the list. */
async function openFile(t: Rig, path = "src/a.ts") {
  await drive(t.win.choose("files"));
  await flush(300);
  const entry = t.win.getState().page!.entries.find((e) => e.label === path)!;
  await drive(t.win.open(entry.id));
  await flush(300);
  return t.win.getState().file!;
}

describe("a pane read is of the lane the window was given, through that lane's own folder", () => {
  it("starts on the lane's own chip, with that lane's folder read once and nothing else", async () => {
    const t = await rig({ diff: [diffFile("src/a.ts"), diffFile("src/b.ts")] });
    const state = t.win.getState();
    expect(state.chip).toBe("diff");
    expect(state.page?.pane).toBe("diff");
    expect(state.page?.text).toContain("src/a.ts (+3 -0)");
    expect(state.page?.text).toContain("+line 0 of src/b.ts");
    expect(t.host.calls.diff).toEqual([t.dir]);
    expect(t.host.calls.read).toEqual([]);
    expect(t.host.calls.save).toEqual([]);
  });

  it("reads the Tests and the Preview from the lane's own record when the window asks, and the folder is not read again for them", async () => {
    const t = await rig({ preview: record({ phase: "running", url: "http://localhost:5173/", label: "pnpm run dev", id: 1 }) });
    t.setTests({ running: [], last: { say: { key: "lane.pane.tests.at", vars: { time: "09:30" } }, tone: "ok", names: [], more: 0, at: 0, command: "pnpm test" }, stale: false });
    await drive(t.win.choose("tests"));
    await flush(300);
    expect(t.win.getState().page?.text).toContain("$ pnpm test");
    await drive(t.win.choose("preview"));
    await flush(300);
    const preview = t.win.getState().page!;
    expect(preview.pane).toBe("preview");
    expect(preview.text).toContain("Running at http://localhost:5173/");
    expect(preview.frame).toBe("http://localhost:5173/");
    // the run stops, and the frame goes with it
    t.setPreview(record({ phase: "stopped" }));
    await flush(300);
    expect(t.win.getState().page?.frame).toBeNull();
    expect(t.host.calls.diff).toHaveLength(1);
  });

  it("pages a long Diff by the text it has: each page asked for by the resource it names, and a changed text starts again at its top", async () => {
    const big = Array.from({ length: 12 }, (_, i) => diffFile(`src/file${i}.ts`, 400));
    const t = await rig({ diff: big });
    const first = t.win.getState().page!;
    expect(first.hasMore).toBe(true);
    expect(first.text.length).toBeGreaterThan(1000);
    const seen = [first.text.length];
    for (let guard = 0; t.win.getState().page!.hasMore && guard < 40; guard++) {
      await drive(t.win.more());
      await flush(300);
      seen.push(t.win.getState().page!.text.length);
    }
    const whole = t.win.getState().page!;
    expect(whole.hasMore).toBe(false);
    expect(seen.every((n, i) => i === 0 || n > seen[i - 1])).toBe(true);
    expect(whole.text.startsWith(first.text)).toBe(true);
    expect(whole.text).toContain("src/file11.ts (+400 -0)");
    expect(whole.text.endsWith("\n")).toBe(false);
    // a text that changed under it starts the new one at its top, and no page of the old one is joined to it
    const was = whole.resourceId;
    t.setDiff([diffFile("src/only.ts")]);
    await flush(2500);
    const now = t.win.getState().page!;
    expect(now.resourceId).not.toBe(was);
    expect(now.text).toBe("src/only.ts (+3 -0)\n@@ -1 +1 @@\n+line 0 of src/only.ts\n+line 1 of src/only.ts\n+line 2 of src/only.ts");
    expect(now.hasMore).toBe(false);
  });

  it("opens a file only by an id of the list main gave, reading that path of that lane's folder and no other", async () => {
    const t = await rig();
    await drive(t.win.choose("files"));
    await flush(300);
    const list = t.win.getState().page!;
    expect(list.entries.map((e) => e.label)).toEqual(["README.md", "src/a.ts"]);
    expect(t.host.calls.list).toEqual([t.dir]);
    const file = await openFile(t);
    expect(t.host.calls.read).toEqual([[t.dir, "src/a.ts"]]);
    expect(file).toMatchObject({ path: "src/a.ts", text: "export const a = 1;\n", editable: true, editing: false, state: "clean" });
  });

  it("reads nothing for a path, a traversal or an id of an older list, which is no way to name a file", async () => {
    const t = await rig();
    await drive(t.win.choose("files"));
    await flush(300);
    const reads = () => t.host.calls.read.length;
    const listId = t.win.getState().page!.resourceId;
    const stale = `e:00000000.0`;
    for (const id of ["../../etc/passwd", "/etc/passwd", "src/a.ts", "e:", `${listId}.0`, stale, `e:${listId.slice(6)}.99`]) {
      const outcome = await t.raw({ kind: "pane-read", pane: "files", resourceId: id, offset: 0 });
      expect(outcome.kind, id).toBe("refused");
    }
    expect(reads()).toBe(0);
    // an id of this list, asked for from a byte that is not its start, names nothing either
    const good = t.win.getState().page!.entries[0].id;
    expect((await t.raw({ kind: "pane-read", pane: "files", resourceId: good, offset: 5 })).kind).toBe("refused");
    expect(reads()).toBe(0);
  });

  it("shows a file that is not text as a line that says so, and makes no buffer for it", async () => {
    const t = await rig();
    // the host says the file is a picture
    (t.host.host as unknown as { laneFile: unknown }).laneFile = async (_d: string, path: string) => ({ path, kind: "binary", content: "", cut: false });
    await drive(t.win.choose("files"));
    await flush(300);
    await drive(t.win.open(t.win.getState().page!.entries[1].id));
    await flush(300);
    const state = t.win.getState();
    expect(state.file).toBeNull();
    expect(state.page?.text).toContain("src/a.ts");
    expect(state.page?.text).toContain("Binary file");
    expect(heldBuffer(t.dir, "src/a.ts")).toBeUndefined();
    // the words are the answer: it is not left asking, and does not say later that the page could not be read
    await flush(ASK_MS + 100);
    expect(t.win.getState()).toMatchObject({ asking: false, note: null });
  });

  it("is not left asking for a pane main already shows, which main publishes nothing new for, and says so when a page does not come", async () => {
    const t = await rig();
    expect(t.win.getState().chip).toBe("diff");
    await drive(t.win.choose("diff"));
    await flush(50);
    expect(t.win.getState()).toMatchObject({ chip: "diff", asking: false, note: null });
    // a file main cannot read: the request is taken, the list stays with words that say why, and nothing more is waited for
    (t.host.host as unknown as { laneFile: unknown }).laneFile = async () => {
      throw new Error("unread");
    };
    await drive(t.win.choose("files"));
    await flush(300);
    await drive(t.win.open(t.win.getState().page!.entries[0].id));
    await flush(300);
    expect(t.win.getState()).toMatchObject({ asking: false, note: null, file: null });
    expect(t.win.getState().page?.text).toContain("This file could not be read");
    await flush(ASK_MS + 100);
    expect(t.win.getState()).toMatchObject({ asking: false, note: null });
  });

  it("waits for the page of the last read it asked for: an earlier read that ends later says nothing of it", async () => {
    // a window with no owner behind it: the snapshot never changes, and each read ends when the test says
    const first = deferred<Outcome>();
    const second = deferred<Outcome>();
    const turns = [first, second];
    const snapshot = { kind: "snapshot", identity: { version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: { kind: "lane", laneId: "lane-1" }, sequence: 1 }, view: { kind: "lane", title: "t", draft: "", offset: 0, hasMore: false, items: [], side: { kind: "pane", pane: "diff", resourceId: "diff:1", offset: 0, hasMore: true, text: "a", frame: null, entries: [] } } };
    const decoded = decodeSnapshot(snapshot);
    if (!decoded.ok) throw new Error("fixture");
    const win = createPaneActions({
      client: { getSnapshot: () => ({ snapshot: decoded.value, ready: true, reason: null }), subscribe: () => () => {}, resync: async () => {} },
      runner: { run: () => turns.shift()!.promise, dispose() {} },
    });
    const more = win.more();
    const tests = win.choose("tests");
    await flush(0);
    expect(win.getState()).toMatchObject({ chip: "tests", asking: true });
    // the first read ends, and the page it asked for is the page main shows: that is no answer to the Tests
    first.resolve({ kind: "done" });
    await more;
    expect(win.getState()).toMatchObject({ chip: "tests", asking: true });
    second.resolve({ kind: "done" });
    await tests;
    // main shows the Diff still, so the Tests have not come: it keeps waiting, and says so when the wait is over
    expect(win.getState()).toMatchObject({ chip: "tests", asking: true, note: null });
    await flush(ASK_MS + 100);
    expect(win.getState()).toMatchObject({ asking: false, note: "not_read" });
    win.dispose();
  });

  it("offers a lane in the developer's own folder no file and no folder to read", async () => {
    const t = await rig({ dir: null, chip: "files" });
    expect(t.win.getState().page?.entries).toEqual([]);
    expect(t.win.getState().page?.text).toContain("Files could not be read");
    expect(t.host.calls.list).toEqual([]);
    expect(t.host.calls.diff).toEqual([]);
    expect((await t.raw({ kind: "pane-read", pane: "files", resourceId: "e:00000000.0", offset: 0 })).kind).toBe("refused");
  });
});

describe("an edit is main's buffer, copied to it while it is typed", () => {
  it("is passed on as one edit after a pause, puts the words in the buffer the main window's editor holds, and writes nothing", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    for (const text of ["export const a = 12;\n", "export const a = 123;\n"]) {
      t.win.change(text);
      await flush(FILE_MS - 100);
    }
    expect(t.asked.filter((k) => k === "file-edit")).toEqual([]);
    await flush(FILE_MS + 200);
    expect(t.asked.filter((k) => k === "file-edit")).toHaveLength(1);
    const flow = heldBuffer(t.dir, "src/a.ts")!;
    expect(flow.get()).toMatchObject({ text: "export const a = 123;\n", editing: true });
    expect(flow.get().text).not.toBe(flow.get().baseline);
    expect(t.win.getState().file).toMatchObject({ unsent: false, text: "export const a = 123;\n" });
    // main's buffer is dirty, and the disk has not been touched
    await flush(500);
    expect(t.win.getState().file?.state).toBe("dirty");
    expect(t.host.calls.save).toEqual([]);
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 1;\n");
  });

  it("is refused when the base it was made on is not the buffer's now, or for a buffer main never issued, with the buffer as it was", async () => {
    const t = await rig();
    await openFile(t);
    const flow = heldBuffer(t.dir, "src/a.ts")!;
    const side = () => t.shell.snapshot!.view.kind === "lane" ? t.shell.snapshot!.view.side : undefined;
    const file = side()!;
    if (file.kind !== "file") throw new Error("a file page was expected");
    const edit = (over: object) => t.raw({ kind: "file-edit", bufferId: file.bufferId, bufferVersion: file.bufferVersion, offset: 0, totalBytes: 3, text: "abc", ...over } as Action);
    expect((await edit({ bufferVersion: file.bufferVersion + 7 })).kind).toBe("refused");
    expect((await edit({ bufferId: "b:99" })).kind).toBe("refused");
    expect((await edit({ bufferId: "b:1\u0000" })).kind).toBe("refused");
    // a chunk that is only part of a buffer is no edit, and one longer than the editor's own limit is refused
    expect((await edit({ totalBytes: 99 })).kind).toBe("refused");
    expect((await edit({ offset: 3, totalBytes: 6 })).kind).toBe("refused");
    expect((await edit({ totalBytes: 300 * 1024 })).kind).toBe("refused");
    expect(flow.get().text).toBe("export const a = 1;\n");
    expect(flow.get().editing).toBe(false);
  });

  it("keeps words that look like a key exactly as the person typed them: saved as typed, and never given back as the mask", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    // made up, never a real key
    const typed = `const token = "ghp_${"X".repeat(36)}";\n`;
    t.win.change(typed);
    await flush(FILE_MS + 500);
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe(typed);
    await drive(t.win.save());
    await flush(500);
    // the save moved the buffer's base, and what the window was told of the buffer is the words as they are
    const view = t.shell.snapshot!.view;
    if (view.kind !== "lane" || view.side?.kind !== "file") throw new Error("a file page was expected");
    expect(view.side.text).toBe(typed);
    expect(view.side.editable).toBe(true);
    expect(t.win.getState().file?.text).toBe(typed);
    expect(t.host.disk.get("src/a.ts")).toBe(typed);
    expect(t.host.calls.save).toHaveLength(1);
  });

  it("is not made for a file the window is shown but may not edit: a file cut short, or one with a key in it", async () => {
    const t = await rig({ files: { "keys.env": `TOKEN=ghp_${"X".repeat(36)}\n`, "src/a.ts": "ok\n" } });
    await drive(t.win.choose("files"));
    await flush(300);
    await drive(t.win.open(t.win.getState().page!.entries.find((e) => e.label === "keys.env")!.id));
    await flush(300);
    const file = t.win.getState().file!;
    // the shell masked it before main had it, so what the window has is not the file and it is read only
    expect(file.editable).toBe(false);
    expect(file.text).not.toContain("ghp_");
    t.win.startEdit();
    expect(t.win.getState().file?.editing).toBe(false);
    const view = t.shell.snapshot!.view;
    if (view.kind !== "lane" || view.side?.kind !== "file") throw new Error("a file page was expected");
    const outcome = await t.raw({ kind: "file-edit", bufferId: view.side.bufferId, bufferVersion: view.side.bufferVersion, offset: 0, totalBytes: 1, text: "x" });
    expect(outcome.kind).toBe("refused");
    expect(t.host.calls.save).toEqual([]);
  });
});

describe("what the window may edit is what it was shown whole", () => {
  const big = `${"a line of a long file\n".repeat(4_000)}end\n`;

  it("is read only when the file is longer than one page of the wire: no editor, and an edit made over its head is refused", async () => {
    const t = await rig({ files: { "big.txt": big, "src/a.ts": "ok\n" } });
    const file = await openFile(t, "big.txt");
    expect(file).toMatchObject({ editable: false, partial: true, editing: false });
    expect(file.text.length).toBeLessThan(big.length);
    t.win.startEdit();
    expect(t.win.getState().file?.editing).toBe(false);
    const view = t.shell.snapshot!.view;
    if (view.kind !== "lane" || view.side?.kind !== "file") throw new Error("a file page was expected");
    const side = view.side;
    expect((await t.raw({ kind: "file-edit", bufferId: side.bufferId, bufferVersion: side.bufferVersion, offset: 0, totalBytes: 3, text: "abc" })).kind).toBe("refused");
    expect((await t.raw({ kind: "file-save", bufferId: side.bufferId, bufferVersion: side.bufferVersion, conflict: "check" })).kind).toBe("refused");
    expect(heldBuffer(t.dir, "big.txt")!.get().text).toBe(big);
    expect(t.host.calls.save).toEqual([]);
  });

  it("leaves the editor, with the words kept to read, when a file that was edited whole has grown past one page and is loaded from disk: nothing is written over its tail", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'mine';\n");
    await flush(FILE_MS + 500);
    // the agent makes the file longer than a page, and the save finds it
    t.host.disk.set("src/a.ts", big);
    await drive(t.win.save());
    await flush(500);
    expect(t.win.getState().file?.conflict).not.toBeNull();
    await drive(t.win.loadDisk());
    await flush(500);
    const file = t.win.getState().file!;
    expect(file).toMatchObject({ editing: false, editable: false, partial: true });
    // the editor is gone, so a key does nothing and a save asks nothing; the buffer holds the whole file as the disk has it
    const asked = t.asked.length;
    t.win.change("x");
    expect((await t.win.save()).kind).toBe("unavailable");
    await flush(FILE_MS + 1_500);
    expect(t.asked.length).toBe(asked);
    // and main, which still holds the buffer open, takes no save of it either: it is longer than the page the window was shown
    const view = t.shell.snapshot!.view;
    if (view.kind !== "lane" || view.side?.kind !== "file") throw new Error("a file page was expected");
    expect((await t.raw({ kind: "file-save", bufferId: view.side.bufferId, bufferVersion: view.side.bufferVersion, conflict: "check" })).kind).toBe("refused");
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe(big);
    expect(t.host.disk.get("src/a.ts")).toBe(big);
    expect(t.host.calls.save).toHaveLength(1);
  });

  it("edits a file that begins with a byte order mark, whole: the mark is part of its words and goes back as it was", async () => {
    const t = await rig({ files: { "table.csv": "\uFEFFname,price\nmali,590\n" } });
    const file = await openFile(t, "table.csv");
    expect(file).toMatchObject({ editable: true, partial: false, text: "\uFEFFname,price\nmali,590\n" });
    t.win.startEdit();
    t.win.change("\uFEFFname,price\nmali,600\n");
    await drive(t.win.save());
    await flush(500);
    expect(t.host.disk.get("table.csv")).toBe("\uFEFFname,price\nmali,600\n");
  });
});

describe("a buffer held from before is brought up to the file as it is now", () => {
  it("shows the file as the disk has it for a buffer that was only open, and keeps the words of one that was being edited", async () => {
    const t = await rig();
    // the main window's editor had src/a.ts open and clean: its buffer is held, with the old words
    const file = readFile({ path: "src/a.ts", kind: "text", content: "export const a = 1;\n", cut: false, hash: t.host.hashOf("export const a = 1;\n"), tracked: true });
    const held = openBuffer(t.dir, file, t.host.host);
    held.begin();
    expect(held.get()).toMatchObject({ editing: true, text: "export const a = 1;\n" });
    // the agent rewrote it since
    t.host.disk.set("src/a.ts", "export const a = 'the agent';\n");
    const opened = await openFile(t);
    expect(opened).toMatchObject({ text: "export const a = 'the agent';\n", editable: true, state: "clean" });
    // a buffer with unsaved words is not touched by a file that moved on: the words stay, and a save checks the disk
    t.win.dispose();
    const second = await rig({ dir: t.dir, files: Object.fromEntries(t.host.disk) });
    const again = heldBuffer(t.dir, "src/a.ts")!;
    again.begin();
    again.change("export const a = 'my words';\n");
    t.host.disk.set("src/a.ts", "export const a = 'moved on again';\n");
    const reopened = await openFile(second);
    expect(reopened).toMatchObject({ text: "export const a = 'my words';\n", state: "dirty", editing: true });
  });
});

describe("a save", () => {
  it("writes once the words main holds, with the hash it read the file at, and says so; a second press while it goes is no second save", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 2;\n");
    const first = t.win.save();
    const second = t.win.save();
    expect((await drive(second)).kind).toBe("unavailable");
    expect((await drive(first)).kind).toBe("done");
    await flush(500);
    expect(t.host.calls.save).toEqual([{ dir: t.dir, path: "src/a.ts", content: "export const a = 2;\n", hash: t.host.hashOf("export const a = 1;\n") }]);
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 2;\n");
    expect(t.win.getState().file).toMatchObject({ state: "saved", conflict: null, unsent: false });
    // nothing is written again, whatever the window does next
    await flush(10_000);
    expect(t.host.calls.save).toHaveLength(1);
    expect(t.asked.filter((k) => k === "file-save")).toHaveLength(1);
  });

  it("is never made again when its outcome could not be known: the window says nothing came back, and the disk was written once", async () => {
    // the window's reads of the save's receipt all fail, as when the answer is lost: the save was begun, and its end is not known to the window
    const kinds = new Map<number, string>();
    const t = await rig({
      wrap: (b) => ({
        ...b,
        enqueue: async (input) => (kinds.set(input.operationId, input.action.kind), b.enqueue(input)),
        receipt: async (seen, id) => (kinds.get(id) === "file-save" ? { ok: false, reason: "not_available" } : b.receipt(seen, id)),
      }),
    });
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 3;\n");
    await flush(FILE_MS + 500);
    const outcome = await drive(t.win.save(), SETTLE_MS * 3);
    expect(outcome.kind).toBe("unknown");
    await flush(SETTLE_MS * 2);
    expect(t.host.calls.save).toHaveLength(1);
    expect(t.asked.filter((k) => k === "file-save")).toHaveLength(1);
  });

  it("is refused, not taken as done, when the write failed, and says why in the editor's words; nothing is tried again", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 5;\n");
    await flush(FILE_MS + 500);
    (t.host.host as unknown as { laneFileSave: unknown }).laneFileSave = async () => {
      throw new Error("disk full");
    };
    const outcome = await drive(t.win.save());
    expect(outcome).toEqual({ kind: "refused", reason: "not_available" });
    await flush(500);
    expect(t.win.getState().file).toMatchObject({ error: "unwritten", unsent: false });
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 5;\n");
    expect(t.asked.filter((k) => k === "file-save")).toHaveLength(1);
    await flush(10_000);
    expect(t.asked.filter((k) => k === "file-save")).toHaveLength(1);
  });

  it("keeps words typed while main's save goes: the save is of the words it was asked for, and main's base is not taken over the later words", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 6;\n");
    await flush(FILE_MS + 500);
    // the write takes a while, as a slow disk does
    const gate = deferred<void>();
    const write = (t.host.host as unknown as { laneFileSave(...a: unknown[]): Promise<unknown> }).laneFileSave.bind(t.host.host);
    (t.host.host as unknown as { laneFileSave: unknown }).laneFileSave = async (...args: unknown[]) => {
      await gate.promise;
      return write(...args);
    };
    const saving = t.win.save();
    await flush(300);
    // typed after the save began, while main is writing
    t.win.change("export const a = 6;\n// and more\n");
    gate.resolve();
    await drive(saving);
    await flush(FILE_MS + 2_500);
    // the save moved main's base, and what the window shows is still the person's words, which have now reached main too
    expect(t.win.getState().file?.text).toBe("export const a = 6;\n// and more\n");
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 6;\n// and more\n");
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 6;\n");
    expect(t.host.calls.save).toHaveLength(1);
    expect(t.win.getState().file).toMatchObject({ unsent: false, state: "dirty" });
  });

  it("refuses an overwrite when the buffer holds no conflict, a save of a buffer that is not being edited, and one for a version it did not see", async () => {
    const t = await rig();
    await openFile(t);
    const view = () => {
      const v = t.shell.snapshot!.view;
      if (v.kind !== "lane" || v.side?.kind !== "file") throw new Error("a file page was expected");
      return v.side;
    };
    const f = view();
    // not editing yet: there is no buffer being edited to save
    expect((await t.raw({ kind: "file-save", bufferId: f.bufferId, bufferVersion: f.bufferVersion, conflict: "check" })).kind).toBe("refused");
    t.win.startEdit();
    t.win.change("export const a = 4;\n");
    await flush(FILE_MS + 500);
    const g = view();
    expect((await t.raw({ kind: "file-save", bufferId: g.bufferId, bufferVersion: g.bufferVersion, conflict: "overwrite" })).kind).toBe("refused");
    expect((await t.raw({ kind: "file-save", bufferId: g.bufferId, bufferVersion: g.bufferVersion + 5, conflict: "check" })).kind).toBe("refused");
    expect((await t.raw({ kind: "file-save", bufferId: "b:77", bufferVersion: 1, conflict: "check" })).kind).toBe("refused");
    expect(t.host.calls.save).toEqual([]);
  });
});

describe("a save conflict is main's, and is never merged", () => {
  /** A file edited in the window while the agent changed it on disk, then saved. */
  async function conflicted() {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'mine';\n");
    await flush(FILE_MS + 500);
    t.host.disk.set("src/a.ts", "export const a = 'the agent';\n");
    const outcome = await drive(t.win.save());
    await flush(500);
    return { t, outcome };
  }

  it("is found by the save, held in the buffer with the person's words in it, and shown with the disk's token; nothing was written", async () => {
    const { t, outcome } = await conflicted();
    // the request ran to its end: main took it, and the buffer says what became of it
    expect(outcome.kind).toBe("done");
    const flow = heldBuffer(t.dir, "src/a.ts")!;
    expect(flow.get().conflict).toBe(t.host.hashOf("export const a = 'the agent';\n"));
    expect(flow.get().text).toBe("export const a = 'mine';\n");
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 'the agent';\n");
    expect(t.host.calls.save).toHaveLength(1);
    expect(t.win.getState().file).toMatchObject({ conflict: t.host.hashOf("export const a = 'the agent';\n"), text: "export const a = 'mine';\n", state: "dirty" });
  });

  it("is dismissed by Keep editing, in the window alone, and comes again with the next save that finds it", async () => {
    const { t } = await conflicted();
    const before = t.asked.length;
    t.win.keepEditing();
    expect(t.win.getState().file?.conflict).toBeNull();
    // nothing was asked of main and nothing written, and main still holds the conflict
    expect(t.asked.length).toBe(before);
    expect(heldBuffer(t.dir, "src/a.ts")!.get().conflict).not.toBeNull();
    expect(t.host.calls.save).toHaveLength(1);
    await drive(t.win.save());
    await flush(500);
    expect(t.win.getState().file?.conflict).not.toBeNull();
    // checked again against the file as it is, and still not written
    expect(t.host.calls.save).toHaveLength(2);
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 'the agent';\n");
  });

  it("is overwritten only by the person's choice, checked against the version they were told of, and then saves", async () => {
    const { t } = await conflicted();
    await drive(t.win.save(true));
    await flush(500);
    const last = t.host.calls.save.at(-1)!;
    expect(last.content).toBe("export const a = 'mine';\n");
    // the version it replaced is the one the conflict named, not the one first read
    expect(last.hash).toBe(t.host.hashOf("export const a = 'the agent';\n"));
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 'mine';\n");
    expect(t.win.getState().file).toMatchObject({ state: "saved", conflict: null });
    // and the file moved again before the overwrite is no longer one: the disk is then the one that wins, and it is a conflict again
    expect(t.host.calls.save).toHaveLength(2);
  });

  it("gives up the words not yet in main when the person chooses Load from disk, and sends them nowhere", async () => {
    const { t } = await conflicted();
    // typed after the conflict, and before the pause that would have sent it
    t.win.change("export const a = 'typed just now';\n");
    const edits = t.asked.filter((k) => k === "file-edit").length;
    await drive(t.win.loadDisk());
    await flush(FILE_MS + 1_500);
    expect(t.win.getState().file).toMatchObject({ text: "export const a = 'the agent';\n", unsent: false, conflict: null });
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 'the agent';\n");
    expect(t.asked.filter((k) => k === "file-edit")).toHaveLength(edits);
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 'the agent';\n");
  });

  it("replaces the words with the file on disk when the person chooses Load from disk, and not before", async () => {
    const { t } = await conflicted();
    expect(t.win.getState().file?.text).toBe("export const a = 'mine';\n");
    await drive(t.win.loadDisk());
    await flush(500);
    const file = t.win.getState().file!;
    expect(file.text).toBe("export const a = 'the agent';\n");
    expect(file).toMatchObject({ conflict: null, unsent: false });
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ text: "export const a = 'the agent';\n", conflict: null });
    expect(t.host.calls.save).toHaveLength(1);
  });
});

// item 163o: Close and Discard stayed in the window, so main's buffer stayed open (and kept for good), and Discard was a Load from disk, which
// main would carry out over unsaved words on the window's prompt alone. Each is now a verb of its own that main judges, and Load from disk
// is refused where it would drop unsaved words with no conflict held.
describe("closing and discarding reach main (item 163o)", () => {
  const bufferOf = (t: Rig) => {
    const side = t.shell.snapshot!.view.kind === "lane" ? t.shell.snapshot!.view.side : undefined;
    if (side?.kind !== "file") throw new Error("a file page was expected");
    return { bufferId: side.bufferId, bufferVersion: side.bufferVersion };
  };
  /** A file edited, passed on and saved: main's buffer is open and has nothing unsaved. */
  async function savedEdit() {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 2;\n");
    await flush(FILE_MS + 500);
    await drive(t.win.save());
    await flush(500);
    return t;
  }

  it("tells main to close its editor when the person closes one with nothing unsaved, and main's buffer is no longer open", async () => {
    const t = await savedEdit();
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true, text: "export const a = 2;\n", baseline: "export const a = 2;\n" });
    t.win.closeEdit();
    // the editor closes at once in the window, and main is asked
    expect(t.win.getState().file).toMatchObject({ editing: false, discarding: false });
    await flush(1_000);
    expect(t.asked.filter((k) => k === "file-close")).toHaveLength(1);
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: false, text: "export const a = 2;\n" });
    // nothing was written or read again for it
    expect(t.host.calls.save).toHaveLength(1);
    expect(t.asked).not.toContain("file-reload");
  });

  it("asks first when words are not saved, tells main nothing for it, and keeps the editor open on Keep editing", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    t.win.closeEdit();
    expect(t.win.getState().file).toMatchObject({ discarding: true, editing: true });
    t.win.keepDraft();
    await flush(1_000);
    expect(t.win.getState().file).toMatchObject({ discarding: false, editing: true });
    expect(t.asked.filter((k) => k === "file-close" || k === "file-discard")).toEqual([]);
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true, text: "export const a = 'unsaved';\n" });
  });

  it("tells main to discard the unsaved words when the person says so, and main's buffer is back to the file and closed, with a discard of its own and no reload", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    t.win.closeEdit();
    expect((await drive(t.win.discard())).kind).toBe("done");
    await flush(500);
    expect(t.asked.filter((k) => k === "file-discard")).toHaveLength(1);
    expect(t.asked).not.toContain("file-reload");
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: false, text: "export const a = 1;\n", baseline: "export const a = 1;\n" });
    expect(t.win.getState().file).toMatchObject({ editing: false, text: "export const a = 1;\n", unsent: false, state: "clean" });
    // the disk was never touched
    expect(t.host.calls.save).toEqual([]);
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 1;\n");
  });

  it("keeps the editor and the words when main does not take the discard", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    t.win.closeEdit();
    // main stops answering the window's requests
    t.shell.failNext.set("enqueue", 1000);
    expect((await drive(t.win.discard())).kind).not.toBe("done");
    expect(t.win.getState().file).toMatchObject({ editing: true, text: "export const a = 'unsaved';\n" });
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true, text: "export const a = 'unsaved';\n" });
  });

  it("refuses Close for a buffer with unsaved words, and Discard for a base it did not see, and drops nothing either way", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    const { bufferId, bufferVersion } = bufferOf(t);
    expect(await t.raw({ kind: "file-close", bufferId, bufferVersion })).toEqual({ kind: "refused", reason: "not_available" });
    expect(await t.raw({ kind: "file-discard", bufferId, bufferVersion: bufferVersion + 7 })).toEqual({ kind: "refused", reason: "stale_sequence" });
    expect(await t.raw({ kind: "file-discard", bufferId: "b:99", bufferVersion })).toEqual({ kind: "refused", reason: "not_available" });
    expect(await t.raw({ kind: "file-close", bufferId: "b:99", bufferVersion })).toEqual({ kind: "refused", reason: "not_available" });
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true, text: "export const a = 'unsaved';\n" });
  });

  it("refuses Close for a base it did not see, and leaves main's editor open", async () => {
    const t = await savedEdit();
    const { bufferId, bufferVersion } = bufferOf(t);
    expect(await t.raw({ kind: "file-close", bufferId, bufferVersion: bufferVersion + 7 })).toEqual({ kind: "refused", reason: "stale_sequence" });
    expect(heldBuffer(t.dir, "src/a.ts")!.get().editing).toBe(true);
    // and the same request on the base the window sees is taken
    expect(await t.raw({ kind: "file-close", bufferId, bufferVersion })).toEqual({ kind: "done" });
    expect(heldBuffer(t.dir, "src/a.ts")!.get().editing).toBe(false);
  });

  it("refuses Load from disk over unsaved words when its buffer holds no conflict, and takes it where nothing is unsaved", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    // the agent changed the file on disk, and nothing has found that: no conflict is held
    t.host.disk.set("src/a.ts", "export const a = 'the agent';\n");
    const { bufferId, bufferVersion } = bufferOf(t);
    expect(await t.raw({ kind: "file-reload", bufferId, bufferVersion })).toEqual({ kind: "refused", reason: "not_available" });
    const flow = heldBuffer(t.dir, "src/a.ts")!;
    expect(flow.get()).toMatchObject({ text: "export const a = 'unsaved';\n", editing: true, conflict: null });
    // with nothing unsaved a reload loses nothing, and reads the file again
    t.win.change("export const a = 1;\n");
    await flush(FILE_MS + 500);
    expect(flow.get().text).toBe(flow.get().baseline);
    const again = bufferOf(t);
    expect(await t.raw({ kind: "file-reload", bufferId: again.bufferId, bufferVersion: again.bufferVersion })).toEqual({ kind: "done" });
    expect(flow.get()).toMatchObject({ text: "export const a = 'the agent';\n" });
  });
});

// Item 163p, the lead's review of 163o: Discard (and Load from disk, which also throws words away) was made against the base the window saw when its
// turn came, and again against a view read again when the first try was refused for an older one. A buffer that moved in main between the person's
// answer and that retry was discarded as it then was, which is not what they were asked about.
describe("an action that throws words away is made against the version the person confirmed it on (item 163p)", () => {
  /** A rig whose first request of kind `kind` finds main's buffer changed, as something in main can change it between the person's answer and
   *  the request (the main window's own editor, or a save). The request that follows is refused for an older base, and is made again. */
  async function movedAtFirst(kind: "file-discard" | "file-reload") {
    let t: Rig | undefined;
    let moved = false;
    t = await rig({
      wrap: (bridge) => ({
        ...bridge,
        enqueue: async (input) => {
          if (input.action.kind === kind && !moved) {
            moved = true;
            heldBuffer(t!.dir, "src/a.ts")!.change("export const a = 'typed in main after the prompt';\n");
          }
          return bridge.enqueue(input);
        },
      }),
    });
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    return t;
  }

  it("refuses Discard when main's buffer has moved since the answer, and does not discard the words it holds now", async () => {
    const t = await movedAtFirst("file-discard");
    t.win.closeEdit();
    expect(t.win.getState().file).toMatchObject({ discarding: true });
    const outcome = await drive(t.win.discard());
    expect(outcome.kind).not.toBe("done");
    // main's buffer is as the move left it, still being edited, and the window's editor is open with the words it held
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true, text: "export const a = 'typed in main after the prompt';\n" });
    expect(t.win.getState().file).toMatchObject({ editing: true });
    // the first request was refused for an older base, and the second was never made against the newer one
    expect(t.asked.filter((k) => k === "file-discard")).toHaveLength(1);
  });

  it("takes the version at the press, not after the editor's last words have gone: a buffer that moves meanwhile is refused too", async () => {
    let t: Rig | undefined;
    let moved = false;
    t = await rig({
      wrap: (bridge) => ({
        ...bridge,
        enqueue: async (input) => {
          // the buffer moves in main while the window's last words are on their way to it (any change of the buffer's state moves its version,
          // and the window's own edits do not)
          if (input.action.kind === "file-edit" && !moved) {
            moved = true;
            heldBuffer(t!.dir, "src/a.ts")!.keepDraft();
          }
          return bridge.enqueue(input);
        },
      }),
    });
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    // the pause after typing ends and the words start to go; the person has already asked to close the editor and says discard
    vi.advanceTimersByTime(FILE_MS);
    t.win.closeEdit();
    expect(t.win.getState().file).toMatchObject({ discarding: true });
    const outcome = await drive(t.win.discard());
    expect(moved).toBe(true);
    expect(outcome.kind).not.toBe("done");
    expect(t.asked).not.toContain("file-discard");
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true });
    expect(t.win.getState().file).toMatchObject({ editing: true });
  });

  it("still discards in one request when nothing moved, and the person's answer is the version it carries", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'unsaved';\n");
    await flush(FILE_MS + 500);
    t.win.closeEdit();
    expect((await drive(t.win.discard())).kind).toBe("done");
    expect(t.asked.filter((k) => k === "file-discard")).toHaveLength(1);
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: false, text: "export const a = 1;\n" });
  });

  it("refuses Load from disk when main's buffer has moved since the answer, and keeps the words", async () => {
    const t = await movedAtFirst("file-reload");
    // a conflict: the agent changed the file, and the window's save found it
    t.host.disk.set("src/a.ts", "export const a = 'the agent';\n");
    await drive(t.win.save());
    await flush(500);
    expect(t.win.getState().file?.conflict).not.toBeNull();
    const outcome = await drive(t.win.loadDisk());
    expect(outcome.kind).not.toBe("done");
    expect(heldBuffer(t.dir, "src/a.ts")!.get()).toMatchObject({ editing: true, text: "export const a = 'typed in main after the prompt';\n" });
    expect(t.asked.filter((k) => k === "file-reload")).toHaveLength(1);
  });
});

describe("a return to main never loses an unsaved edit", () => {
  it("passes the editor's words on before it asks for the lane back, and the buffer is still main's, unsaved, when the binding is let go", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    // typed just now: no pause has passed, so the words are not yet in main
    t.win.change("export const a = 'half done';\n");
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 1;\n");
    const outcome = await drive(t.actions.giveBack());
    expect(outcome.kind).toBe("done");
    // the edit reached main first, then the return
    expect(t.asked.filter((k) => k === "file-edit" || k === "return")).toEqual(["file-edit", "return"]);
    expect(t.returned()).toBe(1);
    await t.binding.quiesce();
    t.binding.stop();
    // what main's pane finds when it is drawn again: the same buffer, being edited, not saved
    const flow = heldBuffer(t.dir, "src/a.ts")!;
    expect(flow.get()).toMatchObject({ text: "export const a = 'half done';\n", editing: true });
    expect(flow.get().text).not.toBe(flow.get().baseline);
    expect(t.host.calls.save).toEqual([]);
    expect(t.host.disk.get("src/a.ts")).toBe("export const a = 1;\n");
  });

  it("does not ask for the lane back when the edit could not be passed on, since the window would take it away, and says so", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'not yet in main';\n");
    // main stops answering the window's requests
    t.shell.failNext.set("enqueue", 1000);
    const outcome = await drive(t.actions.giveBack(), FILE_FLUSH_MS * 4);
    expect(outcome.kind).toBe("unavailable");
    expect(t.actions.getState().note).toBe("not_kept");
    expect(t.asked.filter((k) => k === "return")).toEqual([]);
    expect(t.returned()).toBe(0);
    // it is still in the window, and goes to main when main answers again
    expect(t.win.getState().file?.text).toBe("export const a = 'not yet in main';\n");
    t.shell.failNext.clear();
    await flush(2_500);
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 'not yet in main';\n");
  });

  it("keeps what main was told when the window goes away without a return: the last words that reached it, and no more", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'told';\n");
    await flush(FILE_MS + 500);
    t.win.change("export const a = 'told, then more';\n");
    // the window is gone before the pause that would have sent it
    t.win.dispose();
    await flush(5_000);
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 'told';\n");
  });

  it("opens a file whose buffer main holds unsaved words for in the editor with them, as a lane that went back and came again finds it", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'kept in main';\n");
    await drive(t.win.flush());
    t.binding.stop();
    t.win.dispose();
    // a new window for the same lane
    const again = await rig({ dir: t.dir, files: Object.fromEntries(t.host.disk) });
    await drive(again.win.choose("files"));
    await flush(300);
    await drive(again.win.open(again.win.getState().page!.entries.find((e) => e.label === "src/a.ts")!.id));
    await flush(300);
    expect(again.win.getState().file).toMatchObject({ editing: true, text: "export const a = 'kept in main';\n", state: "dirty" });
  });

  it("stays on the file while a save or a load from disk goes: a press of another pane waits for it and asks main nothing", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 7;\n");
    await flush(FILE_MS + 500);
    const gate = deferred<void>();
    const write = (t.host.host as unknown as { laneFileSave(...a: unknown[]): Promise<unknown> }).laneFileSave.bind(t.host.host);
    (t.host.host as unknown as { laneFileSave: unknown }).laneFileSave = async (...args: unknown[]) => {
      await gate.promise;
      return write(...args);
    };
    const saving = t.win.save();
    await flush(300);
    const reads = t.asked.filter((k) => k === "pane-read").length;
    expect(t.win.getState().file?.busy).toBe(true);
    expect((await t.win.choose("tests")).kind).toBe("unavailable");
    expect((await t.win.back()).kind).toBe("unavailable");
    expect(t.asked.filter((k) => k === "pane-read")).toHaveLength(reads);
    expect(t.win.getState().chip).toBe("files");
    gate.resolve();
    await drive(saving);
    await flush(500);
    expect((await drive(t.win.choose("tests"))).kind).toBe("done");
  });

  it("asks before it closes an editor whose words have reached main but whose state main has not yet published", async () => {
    // the window reads the state main published a moment ago: nothing unsaved, as it was when the file was opened
    let frozen: Result<Snapshot> | null = null;
    const t = await rig({ wrap: (b) => ({ ...b, snapshot: async (seen) => frozen ?? b.snapshot(seen) }) });
    await openFile(t);
    t.win.startEdit();
    frozen = await t.shell.bridgeFor("secondary").snapshot(t.shell.snapshot!.identity);
    t.win.change("export const a = 9;\n");
    await drive(t.win.flush());
    expect(t.win.getState().file).toMatchObject({ unsent: false, state: "clean" });
    t.win.closeEdit();
    expect(t.win.getState().file).toMatchObject({ discarding: true, editing: true });
  });

  it("keeps the words when the person moves to another pane, by passing them on first", async () => {
    const t = await rig();
    await openFile(t);
    t.win.startEdit();
    t.win.change("export const a = 'on my way out';\n");
    await drive(t.win.choose("tests"));
    await flush(300);
    expect(heldBuffer(t.dir, "src/a.ts")!.get().text).toBe("export const a = 'on my way out';\n");
    expect(t.win.getState().chip).toBe("tests");
    expect(t.win.getState().file).toBeNull();
  });
});

describe("a Design note is words in the lane's box, and nothing is sent", () => {
  it("is added to what is typed as a paragraph of its own, passed on as a draft and never as a message", async () => {
    const t = await rig();
    t.actions.type("Please look at the pay button.");
    expect(t.actions.append("> a button\nNote: make it blue")).toBe(true);
    expect(t.actions.getState().text).toBe("Please look at the pay button.\n\n> a button\nNote: make it blue");
    await flush(DRAFT_MS + 500);
    expect(t.asked.filter((k) => k === "send")).toEqual([]);
    expect(t.asked.filter((k) => k === "draft")).toHaveLength(1);
    // an empty note, or one the box has no room for, is not added
    expect(t.actions.append("")).toBe(false);
    expect(t.actions.append("x".repeat(20_001))).toBe(false);
  });
});
