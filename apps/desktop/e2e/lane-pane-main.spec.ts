// The pane beside a lane while the lane is in its own window, and after it comes back, as the main window shows it (item 163h, src/windows/
// paneOwner.ts): the real app in a browser with the shell and its window bridge stood in the page, and the window's own part played by the
// test, which asks main for things the way the second window's page does (e2e/lane-pane-window.spec.ts is that page). What is read is main's
// own: that its pane gives way with the chat, that a read of the window's is of the lane it was given and no other, that an edit made from
// the window is in main's edit buffer (not written, and still there when the lane is back), and that a save conflict is main's too.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";

/** The shell and its bridge, stood in the page before it loads (as e2e/lane-display.spec.ts does). `__window.ask` is the second window asking:
 *  a request against the view it last read, handed over as a started one. */
async function standIn(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    const state = {
      view: "unviewed" as "unviewed" | "viewed" | "revoked" | "gone",
      published: [] as any[],
      queue: [] as any[],
      active: null as any,
      completed: [] as any[],
      listeners: new Set<() => void>(),
      target: null as any,
    };
    w.__standIn = state;
    w.__MANUT_DISPLAY_STAND_IN__ = {
      shell: {
        open: async (target: any) => {
          state.target = target;
          state.view = "unviewed";
          return { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
        },
        close: async () => {
          state.view = "revoked";
        },
        read: async () => (state.view === "gone" ? null : { target: state.target, lifecycle: state.view === "revoked" ? "revoked" : "ready", displayGeneration: 2, viewed: state.view === "viewed" }),
      },
      bridge: {
        bootstrap: async () => {
          throw new Error("not main's");
        },
        snapshot: async () => ({ ok: false, reason: "not_available" }),
        enqueue: async () => ({ ok: false, reason: "not_available" }),
        receipt: async () => ({ ok: false, reason: "not_available" }),
        publish: async (input: any) => {
          state.published.push(input);
          if (state.view === "unviewed") setTimeout(() => (state.view === "unviewed" ? (state.view = "viewed") : 0), 60);
          return { ok: true, value: undefined };
        },
        drain: async () => {
          if (state.active || state.view === "revoked") return { ok: true, value: null };
          const next = state.queue.shift();
          if (!next) return { ok: true, value: null };
          state.active = next;
          return { ok: true, value: next };
        },
        complete: async (input: any) => {
          state.completed.push(input);
          if (state.active && state.active.intent.operationId === input.operationId && input.state !== "unknown") state.active = null;
          return { ok: true, value: input };
        },
        forget: async () => ({ ok: true, value: undefined }),
        listen: async (wake: () => void) => {
          state.listeners.add(wake);
          return () => void state.listeners.delete(wake);
        },
        hint: async () => {},
      },
    };
    let op = 0;
    w.__window = {
      ask: (action: unknown) => {
        const last = state.published.at(-1);
        const intent = { kind: "intent", operationId: ++op, startDeadline: Date.now() + 10_000, seen: last.identity, action };
        state.queue.push({ sender: "secondary", target: state.target, intent, receipt: { kind: "receipt", operationId: intent.operationId, identity: last.identity, state: "pending", reason: "started" } });
        state.listeners.forEach((wake) => wake());
        return intent.operationId;
      },
    };
  });
}

type Side = Record<string, any> | undefined;
const sideOf = (page: Page): Promise<Side> => page.evaluate(() => (window as any).__standIn.published.at(-1)?.view?.side);
const published = (page: Page): Promise<number> => page.evaluate(() => (window as any).__standIn.published.length);
const completed = (page: Page): Promise<{ id: number; state: string; reason: string }[]> => page.evaluate(() => (window as any).__standIn.completed.map((r: any) => ({ id: r.operationId, state: r.state, reason: r.reason })));
const display = (page: Page, call: "open" | "giveBack", ...args: unknown[]) => page.evaluate(([name, rest]) => (window as any).__manutDisplay[name as string](...(rest as unknown[])), [call, args] as const);

/** One request from the window, to the end: main took it and finished, and the view it published afterwards is the one returned. */
async function ask(page: Page, action: Record<string, unknown>): Promise<{ state: string; reason: string; side: Side }> {
  const id = await page.evaluate((a) => (window as any).__window.ask(a) as number, action);
  await expect.poll(async () => (await completed(page)).some((r) => r.id === id), { timeout: 10_000 }).toBe(true);
  // the view main published after it, which the window reads next
  await page.waitForTimeout(150);
  const r = (await completed(page)).find((c) => c.id === id)!;
  return { state: r.state, reason: r.reason, side: await sideOf(page) };
}

async function startLane(page: Page, first = "Add a PromptPay QR to the checkout."): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, first],
  );
}
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
const laneDir = (page: Page, id: string) => page.evaluate((i) => (window as any).__manutSessions.getState().list.find((r: any) => r.id === i).lane?.dir as string | undefined, id);
const onDisk = (page: Page, path = "src/main.ts") => page.evaluate((p) => (window as any).__manutLaneFolder["*"].contents[p]?.content, path);
const saves = (page: Page) => page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: any) => c.op === "lane.file.save").length as number);
const source = (page: Page) => page.getByRole("textbox", { name: "File source", exact: true });

test.beforeEach(async ({ page }) => {
  // Wide enough that the Files tree sits beside the file: a lane pane under 560px folds it behind a button (item 352).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.lane.pane");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
    (window as any).__manutLaneFolder = {
      "*": {
        files: { paths: ["src/main.ts", "new.txt"], cut: false },
        contents: {
          "src/main.ts": { path: "src/main.ts", kind: "text", content: "const original = 1;\n", cut: false, tracked: true },
          "new.txt": { path: "new.txt", kind: "text", content: "not committed", cut: false, tracked: false },
        },
      },
    };
  }, ROOT);
  await standIn(page);
  await page.goto("/");
});

/** A lane in view with its pane on Files, moved into the window. */
async function laneInWindow(page: Page) {
  const id = await startLane(page);
  await openSession(page, id);
  await page.getByTestId("lane-chip-files").click();
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  expect(await display(page, "open", id)).toEqual({ ok: true });
  await expect(page.getByTestId("session-moved")).toHaveAttribute("data-phase", "secondary");
  return id;
}
/** Opens src/main.ts for the window, and returns the file page main published for it. */
async function windowOpens(page: Page) {
  const list = await ask(page, { kind: "pane-read", pane: "files", resourceId: "files", offset: 0 });
  expect(list.state).toBe("accepted");
  await expect.poll(async () => ((await sideOf(page))?.entries ?? []).length, { timeout: 5_000 }).toBe(2);
  const entry = ((await sideOf(page))!.entries as { id: string; label: string }[]).find((e) => e.label === "src/main.ts")!;
  const opened = await ask(page, { kind: "pane-read", pane: "files", resourceId: entry.id, offset: 0 });
  expect(opened.state).toBe("accepted");
  await expect.poll(async () => (await sideOf(page))?.kind, { timeout: 5_000 }).toBe("file");
  return (await sideOf(page))!;
}

test("main's pane gives way with the chat while the lane is in its window, and is drawn again, with the chip it had, when the lane is back", async ({ page }) => {
  const id = await startLane(page);
  await openSession(page, id);
  await page.getByTestId("lane-chip-tests").click();
  await expect(page.getByTestId("lane-pane")).toHaveAttribute("data-view", "tests");
  expect(await display(page, "open", id)).toEqual({ ok: true });
  await expect(page.getByTestId("session-moved")).toHaveAttribute("data-phase", "secondary");
  // the lane has one interactive display: no chat, no box, and no pane to edit a file or run a preview beside the window's
  await expect(page.getByTestId("session-chat")).toHaveCount(0);
  await expect(page.getByTestId("lane-pane")).toHaveCount(0);
  await expect(page.getByTestId("lane-files")).toHaveCount(0);
  await display(page, "giveBack");
  await expect(page.getByTestId("session-moved")).toHaveCount(0);
  await expect(page.getByTestId("lane-pane")).toHaveAttribute("data-view", "tests");
  await expect(page.getByTestId("session-chat")).toBeVisible();
});

test("the window's first page is the lane's own chip, read from the lane's own folder, and the files it names are that lane's", async ({ page }) => {
  const a = await startLane(page, "Fix lane A");
  const b = await startLane(page, "Fix lane B");
  const dirA = await laneDir(page, a);
  expect(dirA).toBeTruthy();
  // lane A's folder holds a file of its own; every other folder holds the default pair
  await page.evaluate((dir) => {
    (window as any).__manutLaneFolder[dir] = { files: { paths: ["only-in-a.ts"], cut: false }, contents: { "only-in-a.ts": { path: "only-in-a.ts", kind: "text", content: "A's own file\n", cut: false, tracked: true } } };
  }, dirA!);
  // lane B is the chat in view, with its pane on Files: that is what a read by the selected chat would reach
  await openSession(page, b);
  await page.getByTestId("lane-chip-files").click();
  // the tree (item 255) draws a folder and a file of the default pair, and a row's name is not its whole path
  await expect(page.getByTestId("lane-files-list").locator('[data-path="src"], [data-path="new.txt"]')).toHaveCount(2);
  expect(await display(page, "open", a)).toEqual({ ok: true });
  await expect.poll(() => published(page)).toBeGreaterThan(0);
  const side = await ask(page, { kind: "pane-read", pane: "files", resourceId: "files", offset: 0 });
  expect(side.state).toBe("accepted");
  await expect.poll(async () => ((await sideOf(page))?.entries ?? []).map((e: { label: string }) => e.label), { timeout: 5_000 }).toEqual(["only-in-a.ts"]);
  // A's file opens, and B's file is not a thing the window can name
  const entry = ((await sideOf(page))!.entries as { id: string }[])[0];
  expect((await ask(page, { kind: "pane-read", pane: "files", resourceId: entry.id, offset: 0 })).state).toBe("accepted");
  await expect.poll(async () => (await sideOf(page))?.text, { timeout: 5_000 }).toBe("A's own file\n");
  const stale = await ask(page, { kind: "pane-read", pane: "files", resourceId: "src/main.ts", offset: 0 });
  expect(stale).toMatchObject({ state: "refused", reason: "not_available" });
  const traversal = await ask(page, { kind: "pane-read", pane: "files", resourceId: "../../etc/passwd", offset: 0 });
  expect(traversal).toMatchObject({ state: "refused", reason: "not_available" });
  expect((await sideOf(page))?.path).toBe("only-in-a.ts");
});

test("an edit made from the window is main's own buffer: nothing is written, and main's editor has the words when the lane is back", async ({ page }) => {
  await laneInWindow(page);
  const file = await windowOpens(page);
  expect(file).toMatchObject({ path: "src/main.ts", text: "const original = 1;\n", editable: true, state: "clean" });
  const text = "const fromTheWindow = 2;\n";
  const edit = await ask(page, { kind: "file-edit", bufferId: file.bufferId, bufferVersion: file.bufferVersion, offset: 0, totalBytes: Buffer.byteLength(text), text });
  expect(edit.state).toBe("accepted");
  await expect.poll(async () => (await sideOf(page))?.state, { timeout: 5_000 }).toBe("dirty");
  // the disk and the shell's save are untouched
  expect(await onDisk(page)).toBe("const original = 1;\n");
  expect(await saves(page)).toBe(0);
  await display(page, "giveBack");
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await page.getByTestId("lane-chip-files").click();
  // main's own editor: open on that file, with the words typed in the window and the unsaved mark, and still not written
  await expect(page.getByTestId("lane-file-edit")).toBeVisible();
  await expect(source(page)).toHaveText("const fromTheWindow = 2;");
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  expect(await onDisk(page)).toBe("const original = 1;\n");
  expect(await saves(page)).toBe(0);
  // and it is saved from there, once, as any edit of main's is
  await page.getByTestId("lane-file-save").click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await onDisk(page)).toBe("const fromTheWindow = 2;\n");
  expect(await saves(page)).toBe(1);
});

test("a save from the window writes once, and a save conflict it finds is held in main, shown there with the words, and never merged", async ({ page }) => {
  await laneInWindow(page);
  const file = await windowOpens(page);
  const text = "const mine = 3;\n";
  expect((await ask(page, { kind: "file-edit", bufferId: file.bufferId, bufferVersion: file.bufferVersion, offset: 0, totalBytes: Buffer.byteLength(text), text })).state).toBe("accepted");
  // the agent changes the file on disk before the save
  await page.evaluate(() => ((window as any).__manutLaneFolder["*"].contents["src/main.ts"].content = "const theAgent = 9;\n"));
  const side = (await sideOf(page))!;
  const saved = await ask(page, { kind: "file-save", bufferId: side.bufferId, bufferVersion: side.bufferVersion, conflict: "check" });
  // the request ran to its end: main took it, and the buffer says what became of it
  expect(saved.state).toBe("accepted");
  await expect.poll(async () => (await sideOf(page))?.conflict, { timeout: 5_000 }).not.toBeNull();
  // nothing was merged and nothing written: the disk is the agent's, and the shell was asked to write nothing
  expect(await onDisk(page)).toBe("const theAgent = 9;\n");
  expect(await saves(page)).toBe(0);
  expect((await sideOf(page))?.state).toBe("dirty");
  // the person's choice to overwrite writes their words, once, over the version they were told of
  const held = (await sideOf(page))!;
  expect((await ask(page, { kind: "file-save", bufferId: held.bufferId, bufferVersion: held.bufferVersion, conflict: "overwrite" })).state).toBe("accepted");
  await expect.poll(async () => (await sideOf(page))?.state, { timeout: 5_000 }).toBe("saved");
  expect(await onDisk(page)).toBe("const mine = 3;\n");
  expect(await saves(page)).toBe(1);
  // and there is no conflict left to overwrite: a second overwrite is refused and writes nothing
  const done = (await sideOf(page))!;
  expect(await ask(page, { kind: "file-save", bufferId: done.bufferId, bufferVersion: done.bufferVersion, conflict: "overwrite" })).toMatchObject({ state: "refused", reason: "not_available" });
  expect(await saves(page)).toBe(1);
});

test("a save conflict main holds is still there, with the person's words, in main's own editor when the lane comes back", async ({ page }) => {
  await laneInWindow(page);
  const file = await windowOpens(page);
  const text = "const mine = 4;\n";
  await ask(page, { kind: "file-edit", bufferId: file.bufferId, bufferVersion: file.bufferVersion, offset: 0, totalBytes: Buffer.byteLength(text), text });
  await page.evaluate(() => ((window as any).__manutLaneFolder["*"].contents["src/main.ts"].content = "const theAgent = 10;\n"));
  const side = (await sideOf(page))!;
  await ask(page, { kind: "file-save", bufferId: side.bufferId, bufferVersion: side.bufferVersion, conflict: "check" });
  await expect.poll(async () => (await sideOf(page))?.conflict, { timeout: 5_000 }).not.toBeNull();
  await display(page, "giveBack");
  await page.getByTestId("lane-chip-files").click();
  const banner = page.getByTestId("lane-file-conflict");
  await expect(banner).toBeVisible();
  await expect(source(page)).toHaveText("const mine = 4;");
  // main's own three choices are the same ones, and the disk is still the agent's
  await expect(banner.getByRole("button")).toHaveText(["Keep editing", "Load from disk", "Overwrite"]);
  expect(await onDisk(page)).toBe("const theAgent = 10;\n");
  expect(await saves(page)).toBe(0);
});

test("a request the window may not make is refused with no effect: an edit of a buffer main never issued, a stale base, and a path for an id", async ({ page }) => {
  await laneInWindow(page);
  const file = await windowOpens(page);
  const before = await published(page);
  for (const action of [
    { kind: "file-edit", bufferId: "b:99", bufferVersion: 1, offset: 0, totalBytes: 1, text: "x" },
    { kind: "file-edit", bufferId: file.bufferId, bufferVersion: file.bufferVersion + 9, offset: 0, totalBytes: 1, text: "x" },
    { kind: "file-save", bufferId: "b:99", bufferVersion: 1, conflict: "check" },
    { kind: "file-reload", bufferId: "b:99", bufferVersion: 1 },
    { kind: "preview-reload", resourceId: "preview" },
  ]) {
    const r = await ask(page, action);
    expect(r.state, JSON.stringify(action)).toBe("refused");
  }
  expect(await saves(page)).toBe(0);
  expect(await onDisk(page)).toBe("const original = 1;\n");
  // the buffer is as it was
  expect((await sideOf(page))?.state).toBe("clean");
  expect(await published(page)).toBeGreaterThanOrEqual(before);
});
