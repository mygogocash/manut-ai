// What a press on a line's number in the pane's Diff does (item 249, `useOpenLine` in PaneDiff.tsx): it opens the file at that line through
// `openFileInEditor`, so by the shell's own path and with only an editor the shell found, and it keeps why a press opened nothing in the
// app's own words. React's state and memo are stood in for, as useLaneFolder.test.ts does; the host and the editor lookup are real. The
// numbers that are buttons, and the line each one opens, are in LanePane.test.tsx.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import type { EditorAt, EditorHost, EditorInfo } from "./editor";

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = initial;
    return [hooks.slots[i], (next: unknown) => void (hooks.slots[i] = next)];
  },
  // the value is made again only when what it is made from changed, as React does
  useMemo: (make: () => unknown, deps: unknown[]) => {
    const i = hooks.cursor++;
    const old = hooks.slots[i] as { deps: unknown[]; value: unknown } | undefined;
    if (old && old.deps.length === deps.length && deps.every((d, n) => Object.is(d, old.deps[n]))) return old.value;
    hooks.slots[i] = { deps, value: make() };
    return (hooks.slots[i] as { value: unknown }).value;
  },
}));
const { useOpenLine } = await import("./PaneDiff");

const VS: EditorInfo = { id: "vscode", label: "Visual Studio Code" };
const FILE: DiffFile = { path: "src/app.ts", kind: "update", lines: ["@@ -10,1 +20,1 @@", "+x"], added: 1, removed: 0 };

/** A shell that finds `installed` and records each open; `refuse` is what it answers when it will not open. */
function shell(installed: EditorInfo[] = [VS], refuse?: string) {
  const opened: [string, string, EditorAt | undefined][] = [];
  const host: EditorHost = {
    async editors() {
      return installed;
    },
    async openInEditor(cwd, editor, at) {
      opened.push([cwd, editor, at]);
      if (refuse) throw new Error(refuse);
    },
  };
  return { host, opened };
}

function render<T>(hook: () => T): T {
  hooks.cursor = 0;
  return hook();
}

beforeEach(() => {
  hooks.slots = [];
  setLang("en");
  // the saved choice is Automatic: the first editor the shell found
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
});

describe("pressing a line's number", () => {
  it("opens the file in the editor the shell found, at that line, in the folder the Diff's paths are relative to", async () => {
    const a = shell();
    const useAt = () => useOpenLine({ host: a.host, folder: "/Users/fon/shop", name: VS.label });
    const { open } = render(useAt);
    expect(open?.name).toBe("Visual Studio Code");
    open!.go(FILE, 20);
    await vi.waitFor(() => expect(a.opened).toHaveLength(1));
    expect(a.opened).toEqual([["/Users/fon/shop", "vscode", { path: "src/app.ts", row: 20 }]]);
    // never a command or a path the page made up: the editor is one of the shell's own list, the file is the Diff's own path
    expect(render(useAt).failed).toBe("");
  });

  it("has no press where there is no editor to open in, so the numbers stay plain", () => {
    const useNone = () => useOpenLine(undefined);
    expect(render(useNone)).toEqual({ open: undefined, failed: "" });
  });

  it("is the same object while the editor and the folder are, so the lines already drawn are not drawn again, and another when either changes", () => {
    const a = shell();
    const useShop = () => useOpenLine({ host: a.host, folder: "/Users/fon/shop", name: VS.label });
    const useOther = () => useOpenLine({ host: a.host, folder: "/Users/fon/other", name: VS.label });
    const first = render(useShop).open;
    // a new object from the caller each render, with the same editor in it
    expect(render(useShop).open).toBe(first);
    expect(render(useOther).open).not.toBe(first);
  });

  it("says why nothing opened in the app's own words, never the shell's, and stops saying it once a press opens the file", async () => {
    const refusing = shell([VS], "the folder is not there: /Users/fon/secret/place");
    const useRefused = () => useOpenLine({ host: refusing.host, folder: "/Users/fon/shop", name: VS.label });
    render(useRefused).open!.go(FILE, 20);
    await vi.waitFor(() => expect(render(useRefused).failed).not.toBe(""));
    expect(render(useRefused).failed).toBe("The folder is not there any more, so it was not opened.");
    expect(render(useRefused).failed).not.toContain("secret");

    // the next press is answered, so the old words go
    const fine = shell();
    const useAgain = () => useOpenLine({ host: fine.host, folder: "/Users/fon/shop", name: VS.label });
    render(useAgain).open!.go(FILE, 21);
    await vi.waitFor(() => expect(fine.opened).toHaveLength(1));
    await vi.waitFor(() => expect(render(useAgain).failed).toBe(""));
  });

  it("says no editor was found when none is installed, and opens nothing", async () => {
    const none = shell([]);
    const useNoEditor = () => useOpenLine({ host: none.host, folder: "/Users/fon/shop", name: "Visual Studio Code" });
    render(useNoEditor).open!.go(FILE, 3);
    await vi.waitFor(() => expect(render(useNoEditor).failed).toBe("No editor was found on this computer, so nothing was opened."));
    expect(none.opened).toEqual([]);
  });
});
