// @vitest-environment jsdom
// Unsaved buffer and last-save tracking per folder (UX E01, #1116, src/code/editBuffers.ts): unsavedIn(dir),
// useUnsavedIn(dir), savedAt(dir), and useSavedAt(dir) isolate buffers by exact folder path and notify synchronously.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBuffers, openBuffer, releaseBuffer, savedAt, unsavedIn, useSavedAt, useUnsavedIn } from "./editBuffers";
import type { FileSaved, FilesHost, FileView } from "./fileRead";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DIR_A = "/home/you/.manut/lanes/app/a";
const DIR_A2 = "/home/you/.manut/lanes/app/a2";
const DIR_A_SUB = "/home/you/.manut/lanes/app/a/sub";
const DIR_B = "/home/you/.manut/lanes/app/b";

const HASH_1 = "a".repeat(64);
const HASH_2 = "b".repeat(64);
const HASH_3 = "c".repeat(64);

const fileView = (path: string, content = "hello\n"): FileView => ({
  path,
  kind: "text",
  content,
  cut: false,
  hash: HASH_1,
  tracked: true,
});

const saveHost = (): FilesHost => ({
  laneFileSave: vi.fn(async () => ({ status: "saved" as const, hash: HASH_2 })),
});

beforeEach(() => {
  forgetBuffers();
});

afterEach(() => {
  forgetBuffers();
  vi.useRealTimers();
});

describe("unsavedIn", () => {
  it("counts only dirty or busy buffers in the exact named folder, isolating prefix siblings and subfolders", async () => {
    expect(unsavedIn(null)).toBe(0);
    expect(unsavedIn(undefined)).toBe(0);
    expect(unsavedIn("")).toBe(0);
    expect(unsavedIn(DIR_A)).toBe(0);

    const host = saveHost();
    const a1 = openBuffer(DIR_A, fileView("src/a.ts"), host);
    const a2 = openBuffer(DIR_A, fileView("src/b.ts"), host);
    const sib = openBuffer(DIR_A2, fileView("src/a.ts"), host);
    const sub = openBuffer(DIR_A_SUB, fileView("src/a.ts"), host);
    const b1 = openBuffer(DIR_B, fileView("src/c.ts"), host);
    expect(unsavedIn(DIR_A)).toBe(0);
    expect(unsavedIn(DIR_A2)).toBe(0);
    expect(unsavedIn(DIR_A_SUB)).toBe(0);
    expect(unsavedIn(DIR_B)).toBe(0);

    a1.begin();
    a1.change("changed\n");
    expect(unsavedIn(DIR_A)).toBe(1);
    expect(unsavedIn(DIR_A2)).toBe(0);
    expect(unsavedIn(DIR_A_SUB)).toBe(0);
    expect(unsavedIn(DIR_B)).toBe(0);

    sib.begin();
    sib.change("sibling\n");
    sub.begin();
    sub.change("subfolder\n");
    b1.begin();
    b1.change("other lane\n");
    expect(unsavedIn(DIR_A)).toBe(1);
    expect(unsavedIn(DIR_A2)).toBe(1);
    expect(unsavedIn(DIR_A_SUB)).toBe(1);
    expect(unsavedIn(DIR_B)).toBe(1);

    a2.begin();
    a2.change("also changed\n");
    expect(unsavedIn(DIR_A)).toBe(2);

    a1.discard();
    expect(unsavedIn(DIR_A)).toBe(1);

    await a2.save();
    expect(unsavedIn(DIR_A)).toBe(0);

    releaseBuffer(DIR_A, "src/a.ts", a1);
    forgetBuffers();
    expect(unsavedIn(DIR_B)).toBe(0);
  });

  it("counts a buffer with an in-flight save as unsaved until save resolves", async () => {
    let finish!: (v: FileSaved) => void;
    const host: FilesHost = {
      laneFileSave: vi.fn(() => new Promise<FileSaved>((resolve) => { finish = resolve; })),
    };
    const f = openBuffer(DIR_A, fileView("src/a.ts"), host);
    f.begin();
    f.change("v2\n");
    const saving = f.save();
    expect(unsavedIn(DIR_A)).toBe(1);
    finish({ status: "saved", hash: HASH_2 });
    await saving;
    expect(unsavedIn(DIR_A)).toBe(0);
  });
});

describe("savedAt", () => {
  it("records the save timestamp only when a buffer save resolves, isolated by exact folder path", async () => {
    vi.useFakeTimers({ now: 10_000 });
    expect(savedAt(null)).toBeNull();
    expect(savedAt(undefined)).toBeNull();
    expect(savedAt("")).toBeNull();
    expect(savedAt(DIR_A)).toBeNull();

    const host = saveHost();
    const fA = openBuffer(DIR_A, fileView("src/a.ts"), host);
    fA.begin();
    fA.change("edited\n");
    // Unsaved edits do not stamp savedAt yet.
    expect(savedAt(DIR_A)).toBeNull();

    vi.setSystemTime(12_345);
    await fA.save();
    expect(savedAt(DIR_A)).toBe(12_345);
    expect(savedAt(DIR_A2)).toBeNull();
    expect(savedAt(DIR_A_SUB)).toBeNull();
    expect(savedAt(DIR_B)).toBeNull();

    // A save conflict, failed save, or loadDisk must not stamp savedAt.
    const conflictHost: FilesHost = {
      laneFileSave: vi.fn(async () => ({ status: "conflict" as const, hash: HASH_3 })),
      laneFile: vi.fn(async () => fileView("src/x.ts", "from disk\n")),
    };
    const fB = openBuffer(DIR_B, fileView("src/x.ts"), conflictHost);
    fB.begin();
    fB.change("attempt\n");
    await fB.save();
    expect(savedAt(DIR_B)).toBeNull();
    await fB.loadDisk();
    expect(savedAt(DIR_B)).toBeNull();

    forgetBuffers();
    expect(savedAt(DIR_A)).toBeNull();
  });
});

describe("useUnsavedIn and useSavedAt", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
  });

  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  function Probe({ dir }: { dir: string | null }) {
    const n = useUnsavedIn(dir);
    const at = useSavedAt(dir);
    return createElement("span", { "data-testid": "probe" }, `${n}|${at ?? "none"}`);
  }

  it("updates synchronously when a buffer in the watched folder turns dirty, saves, or switches dir", async () => {
    vi.useFakeTimers({ now: 50_000 });
    const host = saveHost();
    const fA = openBuffer(DIR_A, fileView("src/a.ts"), host);
    const fA2 = openBuffer(DIR_A2, fileView("src/a.ts"), host);
    const fSub = openBuffer(DIR_A_SUB, fileView("src/a.ts"), host);
    const fB = openBuffer(DIR_B, fileView("src/b.ts"), host);
    fA.begin();
    fA2.begin();
    fSub.begin();
    fB.begin();

    act(() => root.render(createElement(Probe, { dir: DIR_A })));
    expect(el.textContent).toBe("0|none");

    // Editing in DIR_A2, DIR_A_SUB, or DIR_B leaves DIR_A untouched.
    act(() => {
      fA2.change("dirty a2");
      fSub.change("dirty sub");
      fB.change("dirty b");
    });
    expect(el.textContent).toBe("0|none");

    // Editing in DIR_A updates in the same render.
    act(() => fA.change("dirty a"));
    expect(el.textContent).toBe("1|none");

    // Saving in DIR_A clears unsaved and stamps savedAt synchronously on resolve.
    vi.setSystemTime(55_000);
    await act(async () => {
      await fA.save();
    });
    expect(el.textContent).toBe("0|55000");

    // Switching dir reads DIR_B immediately.
    act(() => root.render(createElement(Probe, { dir: DIR_B })));
    expect(el.textContent).toBe("1|none");

    // Discarding clears to 0 synchronously.
    act(() => fB.discard());
    expect(el.textContent).toBe("0|none");
  });
});
