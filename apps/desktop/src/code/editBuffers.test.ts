// @vitest-environment jsdom
// Unsaved buffer tracking per folder (UX E01, #1116, src/code/editBuffers.ts): unsavedIn(dir) and useUnsavedIn(dir)
// isolate buffers per worktree and notify synchronously when a buffer turns dirty or clean.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBuffers, openBuffer, releaseBuffer, unsavedIn, useUnsavedIn } from "./editBuffers";
import type { FileSaved, FilesHost, FileView } from "./fileRead";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DIR_A = "/home/you/.manut/lanes/app/a";
const DIR_B = "/home/you/.manut/lanes/app/b";

const HASH_1 = "a".repeat(64);
const HASH_2 = "b".repeat(64);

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
});

describe("unsavedIn", () => {
  it("counts only dirty or busy buffers in the named folder and isolates other folders", async () => {
    expect(unsavedIn(null)).toBe(0);
    expect(unsavedIn(undefined)).toBe(0);
    expect(unsavedIn("")).toBe(0);
    expect(unsavedIn(DIR_A)).toBe(0);

    const host = saveHost();
    const a1 = openBuffer(DIR_A, fileView("src/a.ts"), host);
    const a2 = openBuffer(DIR_A, fileView("src/b.ts"), host);
    const b1 = openBuffer(DIR_B, fileView("src/c.ts"), host);
    expect(unsavedIn(DIR_A)).toBe(0);
    expect(unsavedIn(DIR_B)).toBe(0);

    a1.begin();
    a1.change("changed\n");
    expect(unsavedIn(DIR_A)).toBe(1);
    expect(unsavedIn(DIR_B)).toBe(0);

    b1.begin();
    b1.change("other lane\n");
    expect(unsavedIn(DIR_A)).toBe(1);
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

describe("useUnsavedIn", () => {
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
    return createElement("span", { "data-testid": "count" }, String(n));
  }

  it("updates synchronously when a buffer in the watched folder turns dirty or clean and when dir switches", () => {
    const host = saveHost();
    const fA = openBuffer(DIR_A, fileView("src/a.ts"), host);
    const fB = openBuffer(DIR_B, fileView("src/b.ts"), host);
    fA.begin();
    fB.begin();

    act(() => root.render(createElement(Probe, { dir: DIR_A })));
    expect(el.textContent).toBe("0");

    // Editing in DIR_B leaves DIR_A at 0
    act(() => fB.change("dirty b"));
    expect(el.textContent).toBe("0");

    // Editing in DIR_A updates in the same render
    act(() => fA.change("dirty a"));
    expect(el.textContent).toBe("1");

    // Switching dir reads DIR_B immediately
    act(() => root.render(createElement(Probe, { dir: DIR_B })));
    expect(el.textContent).toBe("1");

    // Discarding clears to 0 synchronously
    act(() => fB.discard());
    expect(el.textContent).toBe("0");
  });
});
