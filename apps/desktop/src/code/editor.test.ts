// Open a folder in the person's editor (item 107): the saved choice, which editor an open uses, the words a failure is said in,
// and that every call goes to the host it is given and carries only an id from the fixed list and the folder.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { MockHost, type MockCall } from "../sessions/host";
import { projectEditorPlace, editorPrefFor, editorsOf, editorWhy, EDITOR_IDS, openFileInEditor, openFolderInEditor, parseProjectEditors, projectEditor, projectOfFolder, projectsWithOwnEditor, readEditorPref, resolveEditor, setEditorPref, setFolderRows, setProjectEditor, type EditorAt, type EditorHost, type EditorInfo } from "./editor";

const VS = { id: "vscode", label: "Visual Studio Code" };
const CUR = { id: "cursor", label: "Cursor" };
const ZED = { id: "zed", label: "Zed" };

function storage() {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  return m;
}

/** A stand-in for the shell: says which editors are installed, records each open and may refuse. */
function fake(installed: EditorInfo[], refuse?: string) {
  const opened: [string, string][] = [];
  let asked = 0;
  const host: EditorHost = {
    async editors() {
      asked++;
      return installed;
    },
    async openInEditor(cwd, editor) {
      opened.push([cwd, editor]);
      if (refuse) throw new Error(refuse);
    },
  };
  return { host, opened, asked: () => asked };
}

beforeEach(() => {
  storage();
  setLang("en");
});
afterEach(() => setLang("en"));

describe("the saved choice", () => {
  it("is Automatic until an editor of the list is named, and a damaged or unknown value is Automatic", () => {
    expect(readEditorPref()).toBe("auto");
    setEditorPref("zed");
    expect(readEditorPref()).toBe("zed");
    setEditorPref("auto");
    expect(readEditorPref()).toBe("auto");
    // a command or a path is not an editor: nothing is saved for it
    for (const bad of ["/usr/bin/code", "code --wait", "idea", "", "vscode; rm -rf ~"]) {
      setEditorPref(bad);
      expect(readEditorPref(), bad).toBe("auto");
    }
    (globalThis as { localStorage: Storage }).localStorage.setItem("manut.editor", "/bin/sh");
    expect(readEditorPref()).toBe("auto");
    expect([...EDITOR_IDS]).toEqual(["vscode", "cursor", "windsurf", "zed", "xcode"]);
  });
});

describe("which editor opens", () => {
  it("is the one named when it is installed, else the first installed, else none", () => {
    expect(resolveEditor("auto", [VS, CUR])).toBe(VS);
    expect(resolveEditor("cursor", [VS, CUR])).toBe(CUR);
    // the named one was removed since: the first installed
    expect(resolveEditor("zed", [VS, CUR])).toBe(VS);
    expect(resolveEditor("auto", [])).toBeNull();
    expect(resolveEditor("cursor", [])).toBeNull();
  });
});

describe("the palette's project editor place (CodeRabbit on #888)", () => {
  it("opens the folder, and says a failure once in the app's words, through `say`, not on a line that can be hidden", async () => {
    const ok = fake([VS]);
    const said: string[] = [];
    const place = projectEditorPlace("/w/shop", ok.host, (w) => said.push(w));
    expect(place.folder).toBe("/w/shop");
    place.open();
    await vi.waitFor(() => expect(ok.opened).toEqual([["/w/shop", "vscode"]]));
    expect(said).toEqual([]);
    const none = fake([]);
    projectEditorPlace("/w/shop", none.host, (w) => said.push(w)).open();
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(said[0]).toBe("No editor was found on this computer, so nothing was opened.");
  });
});

describe("opening a folder", () => {
  it("sends the folder and the id of the editor chosen, to the host it was given", async () => {
    const a = fake([VS, CUR]);
    const b = fake([ZED]);
    await openFolderInEditor(a.host, "/w/shop", "auto");
    await openFolderInEditor(a.host, "/w/shop", "cursor");
    await openFolderInEditor(b.host, "/w/other");
    expect(a.opened).toEqual([["/w/shop", "vscode"], ["/w/shop", "cursor"]]);
    expect(b.opened).toEqual([["/w/other", "zed"]]);
  });

  it("asks the host which are installed once, and again when asked to", async () => {
    const a = fake([VS]);
    await openFolderInEditor(a.host, "/w", "auto");
    await openFolderInEditor(a.host, "/w", "auto");
    expect(a.asked()).toBe(1);
    await editorsOf(a.host, true);
    expect(a.asked()).toBe(2);
  });

  it("reads the saved choice when none is given", async () => {
    const a = fake([VS, CUR]);
    setEditorPref("cursor");
    await openFolderInEditor(a.host, "/w");
    expect(a.opened).toEqual([["/w", "cursor"]]);
  });

  it("opens nothing, and says so plainly, when no editor is installed or the host cannot open", async () => {
    const none = fake([]);
    await expect(openFolderInEditor(none.host, "/w")).rejects.toThrow("No editor was found on this computer, so nothing was opened.");
    expect(none.opened).toEqual([]);
    const old: EditorHost = { editors: async () => [VS] };
    await expect(openFolderInEditor(old, "/w")).rejects.toThrow("No editor was found");
    expect(await editorsOf({})).toEqual([]);
  });

  it("says why in the app's own words, never the shell's text", async () => {
    const cases: [string, string][] = [
      ["the folder is not there", "The folder is not there any more, so it was not opened."],
      ["not a folder", "That is not a folder, so it was not opened."],
      ["the editor is not installed", "No editor was found on this computer, so nothing was opened."],
      ["the editor did not start: No such file or directory (os error 2) /Users/x/secret", "The editor did not open. Nothing was changed."],
    ];
    for (const [shell, plain] of cases) {
      const a = fake([VS], shell);
      await expect(openFolderInEditor(a.host, "/w"), shell).rejects.toThrow(new RegExp(plain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      expect(editorWhy(shell)).toBe(plain);
    }
    expect(editorWhy(undefined)).toBe("The editor did not open. Nothing was changed.");
  });

  it("is said in every language", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      for (const text of ["the folder is not there", "not a folder", "not installed", "boom"]) expect(editorWhy(text), `${lang} ${text}`).not.toMatch(/^[\x20-\x7e]+$/);
    }
  });
});

describe("opening a file at a line (item 148)", () => {
  /** As `fake`, and the file each open names. */
  function files(installed: EditorInfo[], refuse?: string) {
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

  it("sends the folder, the editor's id from the shell's list and the file with its line and column", async () => {
    const a = files([VS, CUR]);
    await openFileInEditor(a.host, "/w/shop", { path: "src/app.ts", row: 12, col: 5 }, "auto");
    await openFileInEditor(a.host, "/w/shop", { path: "README.md" }, "cursor");
    expect(a.opened).toEqual([
      ["/w/shop", "vscode", { path: "src/app.ts", row: 12, col: 5 }],
      ["/w/shop", "cursor", { path: "README.md" }],
    ]);
  });

  it("only ever names an editor the shell found: a choice that is not installed, or not an editor at all, is the first installed", async () => {
    const a = files([VS, CUR]);
    for (const pref of ["zed", "xcode", "/usr/bin/code", "vscode; rm -rf ~", "", "VSCODE", "idea"]) await openFileInEditor(a.host, "/w/shop", { path: "a.ts", row: 1 }, pref);
    expect(a.opened.map((o) => o[1])).toEqual(Array(7).fill("vscode"));
    for (const id of a.opened.map((o) => o[1])) expect([VS.id, CUR.id]).toContain(id);
  });

  it("opens nothing, and says so plainly, with no editor installed or when the host cannot open", async () => {
    const none = files([]);
    await expect(openFileInEditor(none.host, "/w/shop", { path: "a.ts" }, "auto")).rejects.toThrow("No editor was found");
    expect(none.opened).toEqual([]);
    await expect(openFileInEditor({ editors: async () => [VS] }, "/w/shop", { path: "a.ts" }, "auto")).rejects.toThrow("No editor was found");
    const gone = files([VS], "the folder is not there");
    await expect(openFileInEditor(gone.host, "/w/shop", { path: "a.ts" }, "auto")).rejects.toThrow("The folder is not there any more");
    const out = files([VS], "not a file inside the folder");
    // the shell's own words never reach the person
    await expect(openFileInEditor(out.host, "/w/shop", { path: "a.ts" }, "auto")).rejects.toThrow("The editor did not open. Nothing was changed.");
  });

  it("the mock host records the file and its line, and answers which paths are files inside the folder", async () => {
    const g: Record<string, unknown> = {};
    const host = new MockHost(g);
    await openFileInEditor(host, "/w/shop", { path: "src/app.ts", row: 3, col: 9 }, "auto");
    expect((g.__manutSessionCalls as MockCall[]).filter((c) => c.op === "editor")).toEqual([{ op: "editor", cwd: "/w/shop", editor: "vscode", file: "src/app.ts", row: 3, col: 9 }]);
    expect(await host.filesInFolder("/w/shop", ["src/app.ts", "/w/shop/README.md", "./src/checkout/cart.ts", "../x/src/app.ts", "/etc/passwd", "src/../../src/app.ts", "nope.ts", ""])).toEqual(["src/app.ts", "README.md", "src/checkout/cart.ts", null, null, null, null, null]);
    g.__manutFiles = ["a/b.ts"];
    expect(await host.filesInFolder("/w/shop/", ["a/b.ts", "src/app.ts"])).toEqual(["a/b.ts", null]);
  });
});

describe("the mock host", () => {
  it("records the open and lists two editors unless a spec says otherwise, and can refuse in the shell's words", async () => {
    const g: Record<string, unknown> = {};
    const host = new MockHost(g);
    expect((await host.editors()).map((e) => e.id)).toEqual(["vscode", "cursor"]);
    await openFolderInEditor(host, "/w/shop");
    expect((g.__manutSessionCalls as MockCall[]).filter((c) => c.op === "editor")).toEqual([{ op: "editor", cwd: "/w/shop", editor: "vscode" }]);
    g.__manutEditorFails = "the folder is not there";
    await expect(openFolderInEditor(host, "/w/shop")).rejects.toThrow("not there any more");
    g.__manutEditors = [];
    expect(await host.editors()).toEqual([]);
  });
});

describe("an editor chosen for one project (item 280)", () => {
  const rows = [
    { cwd: "/w/shop", lane: { dir: "/w/shop-lanes/a" } },
    { cwd: "/w/blog" },
  ];

  it("keeps an id of the list by the project's folder, and nothing else", () => {
    expect(projectEditor("/w/shop")).toBeNull();
    expect(setProjectEditor("/w/shop/", "zed")).toBe(true);
    // the trailing slash is the same project
    expect(projectEditor("/w/shop")).toBe("zed");
    expect(projectsWithOwnEditor()).toEqual(["/w/shop"]);
    // a command, a path or an empty folder is refused and changes nothing
    for (const bad of ["/usr/bin/code", "code --wait", "", "idea"]) expect(setProjectEditor("/w/shop", bad)).toBe(false);
    expect(setProjectEditor("", "zed")).toBe(false);
    expect(projectEditor("/w/shop")).toBe("zed");
    expect(setProjectEditor("/w/shop", null)).toBe(true);
    expect(projectEditor("/w/shop")).toBeNull();
    expect(projectsWithOwnEditor()).toEqual([]);
  });

  it("reads a damaged or foreign record as none, and drops a value outside the list or a relative folder", () => {
    expect(parseProjectEditors("{not json")).toEqual({});
    expect(parseProjectEditors("[1]")).toEqual({});
    expect(parseProjectEditors(JSON.stringify({ "/w/a": "cursor", "/w/b": "sh", rel: "zed", "C:\\w\\c": "vscode", "\\\\srv\\s": "zed" }))).toEqual({ "/w/a": "cursor", "C:\\w\\c": "vscode", "\\\\srv\\s": "zed" });
  });

  it("finds a folder's project: a lane's own folder, a folder inside it, the project itself, else the folder", () => {
    expect(projectOfFolder("/w/shop-lanes/a", rows)).toBe("/w/shop");
    expect(projectOfFolder("/w/shop-lanes/a/src", rows)).toBe("/w/shop");
    expect(projectOfFolder("/w/shop/", rows)).toBe("/w/shop");
    expect(projectOfFolder("/w/shop-lanes/ab", rows)).toBe("/w/shop-lanes/ab");
    expect(projectOfFolder("/w/other", rows)).toBe("/w/other");
    // the longest working folder wins: a lane of another project inside this project's folder
    const nested = [...rows, { cwd: "/w/blog", lane: { dir: "/w/shop/lane" } }];
    expect(projectOfFolder("/w/shop/lane/x", nested)).toBe("/w/blog");
  });

  it("opens a project's folders, a lane's too, in its own editor and every other in the one for all projects", async () => {
    setFolderRows(() => rows);
    setEditorPref("vscode");
    setProjectEditor("/w/shop", "zed");
    const f = fake([VS, ZED]);
    await openFolderInEditor(f.host, "/w/shop");
    await openFolderInEditor(f.host, "/w/shop-lanes/a");
    await openFolderInEditor(f.host, "/w/blog");
    expect(f.opened).toEqual([["/w/shop", "zed"], ["/w/shop-lanes/a", "zed"], ["/w/blog", "vscode"]]);
    expect(editorPrefFor("/w/shop")).toBe("zed");
    expect(editorPrefFor(null)).toBe("vscode");
    // a project's editor removed from this computer falls back to the first found, as the one for all projects does
    const g = fake([VS]);
    await openFolderInEditor(g.host, "/w/shop");
    expect(g.opened).toEqual([["/w/shop", "vscode"]]);
    setFolderRows(() => []);
  });

  it("opens a file the same way", async () => {
    setFolderRows(() => rows);
    setProjectEditor("/w/shop", "cursor");
    const seen: [string, string, string | undefined][] = [];
    const host: EditorHost = { editors: async () => [VS, CUR], openInEditor: async (cwd, id, at) => void seen.push([cwd, id, at?.path]) };
    await openFileInEditor(host, "/w/shop-lanes/a", { path: "a.ts" });
    expect(seen).toEqual([["/w/shop-lanes/a", "cursor", "a.ts"]]);
    setFolderRows(() => []);
  });
});
