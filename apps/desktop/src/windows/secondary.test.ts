// What a second window may be (item 163d): a view of main's lane, and nothing that owns anything. Started through the real bootstrap
// with every owner module stood in for, none of them is loaded and no command but the shell's window commands is called; and the
// modules a secondary can reach are counted from the source, so an import that would bring an owner in fails here even when nothing
// calls it yet. Since 163f it also draws the minimal screens (loading, disconnected, failed) over its view client: what it draws
// into and in what order is tested here, the screens themselves in SecondaryView.test.tsx and secondaryModel.test.ts.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "@typescript/typescript6";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { seen, ownerModule } = vi.hoisted(() => {
  const seen = {
    evaluated: [] as string[], commands: [] as string[], listened: [] as string[], emitted: [] as string[][],
    // every shell command and every draw, in the order they happened, and what was drawn
    order: [] as string[], rendered: [] as [unknown, { props: { model: { getSnapshot(): { kind: string } } } }][], unmounted: 0,
  };
  // A module that builds an owner: noted when it is loaded, and loud when anything is read from it.
  const ownerModule = (name: string) => () => {
    seen.evaluated.push(name);
    return new Proxy({}, { get: (_target, key) => (key === "then" || typeof key === "symbol" || key === "__esModule" ? undefined : (() => { throw new Error(`${name} was used by a secondary window`); })()) });
  };
  return { seen, ownerModule };
});
vi.mock("../state/store", ownerModule("state/store"));
vi.mock("../state/createStore", ownerModule("state/createStore"));
vi.mock("../state/chatRoutes", ownerModule("state/chatRoutes"));
vi.mock("../sessions/sessions", ownerModule("sessions/sessions"));
vi.mock("../sessions/host", ownerModule("sessions/host"));
vi.mock("../sessions/host.tauri", ownerModule("sessions/host.tauri"));
vi.mock("../sessions/host.mock", ownerModule("sessions/host.mock"));
vi.mock("../runtime", ownerModule("runtime"));
vi.mock("../app/App", ownerModule("app/App"));
vi.mock("../app/drafts", ownerModule("app/drafts"));
vi.mock("../app/resumeBoot", ownerModule("app/resumeBoot"));
vi.mock("../terminal/host", ownerModule("terminal/host"));
vi.mock("../remote/state", ownerModule("remote/state"));
vi.mock("../machines/client", ownerModule("machines/client"));
vi.mock("../computer/snapshot", ownerModule("computer/snapshot"));
vi.mock("./main", ownerModule("windows/main"));
vi.mock("./owner", ownerModule("windows/owner"));
vi.mock("./laneOwner", ownerModule("windows/laneOwner"));
vi.mock("./display", ownerModule("windows/display"));
vi.mock("./displayShell", ownerModule("windows/displayShell"));
// the page's draw, which a node test has no document for: what it is given and when is all that is read
vi.mock("react-dom/client", () => ({
  createRoot: (root: unknown) => ({
    render: (element: { props: { model: { getSnapshot(): { kind: string } } } }) => {
      seen.order.push("render");
      seen.rendered.push([root, element]);
    },
    unmount: () => void (seen.unmounted += 1),
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  // a channel the page makes and gives the shell (item 266): the shell writes its hints down it, so the page listens for no event
  Channel: class {
    onmessage: (word: unknown) => void = () => {};
  },
  invoke: async (command: string) => {
    seen.commands.push(command);
    seen.order.push(command);
    if (command === "windows_bootstrap") return { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
    // main has published nothing yet
    if (command === "windows_snapshot") throw "snapshot_required";
    if (command === "windows_hear") return undefined;
    throw new Error(`a secondary called ${command}`);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => (seen.listened.push(name), () => {}),
  emitTo: async (label: string, name: string) => void seen.emitted.push([label, name]),
}));

const win = globalThis as unknown as { window?: unknown };
beforeEach(() => {
  vi.useFakeTimers();
  seen.evaluated.length = 0;
  seen.commands.length = 0;
  seen.listened.length = 0;
  seen.emitted.length = 0;
  seen.order.length = 0;
  seen.rendered.length = 0;
  seen.unmounted = 0;
  win.window = { __TAURI_INTERNALS__: {}, addEventListener: () => {}, removeEventListener: () => {} };
  vi.resetModules();
});
afterEach(() => {
  vi.useRealTimers();
  delete win.window;
});

describe("a secondary window, started the way the shell starts it", () => {
  it("loads no owner module, so no store, host, runtime, service or persistence writer is made", async () => {
    const { bootstrapDesktop } = await import("./bootstrap");
    await bootstrapDesktop();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.evaluated).toEqual([]);
    // it did ask the shell, and it is listening for the shell's hints
    expect(seen.commands).toEqual(["windows_bootstrap", "windows_hear", "windows_snapshot"]);
    // the shell's hint of a change, and the one the menu's Close Window sends the window that has the keyboard (item 163l), come on the
    // channel the page gave `windows_hear` and no event is listened for (item 266): a hint asks the shell for this window's own request
    // and changes nothing by itself
    expect(seen.listened).toEqual([]);
  });

  it("calls only the commands that read its own view, however long it runs and whatever it hears", async () => {
    const { bootstrapDesktop } = await import("./bootstrap");
    await bootstrapDesktop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(new Set(seen.commands)).toEqual(new Set(["windows_bootstrap", "windows_hear", "windows_snapshot"]));
    // and it keeps asking while main has nothing for it, which is the timer that recovers a lost hint
    expect(seen.commands.filter((c) => c === "windows_snapshot").length).toBeGreaterThan(5);
    expect(seen.evaluated).toEqual([]);
    expect(seen.emitted).toEqual([]);
  });

  it("is refused a registration that is not a secondary's, and listens for nothing", async () => {
    const { startSecondary } = await import("./secondary");
    const main = { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 } as const;
    await expect(startSecondary(main)).rejects.toThrow("secondary_required");
    expect(seen.listened).toEqual([]);
    expect(seen.commands).toEqual([]);
  });
});

describe("a secondary window's screens, drawn the way the shell starts it", () => {
  const page = globalThis as unknown as { document?: unknown; window?: Record<string, unknown> };
  const root = { id: "root" };
  const html = { dataset: {} as Record<string, string> };
  beforeEach(() => {
    html.dataset = {};
    page.document = { documentElement: html, getElementById: (id: string) => (id === "root" ? root : null) };
  });
  afterEach(() => {
    delete page.document;
    vi.unstubAllGlobals();
  });
  /** Storage as main leaves it by the time a second window can exist (it has saved the language, as the dictionaries' first-run save does
   *  at its own start, and the person's theme when they chose one), with every write noted: a write caught inside the page would not fail
   *  a test by throwing. */
  const writes: string[] = [];
  const light = (saved: string | null, systemLight = false) => {
    writes.length = 0;
    const kept: Record<string, string | null> = { "manut.theme": saved, "manut.lang": "en", "manut.onboarded": "1" };
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept[key] ?? null,
      setItem: (key: string) => void writes.push(`set ${key}`),
      removeItem: (key: string) => void writes.push(`remove ${key}`),
      clear: () => void writes.push("clear"),
    });
    page.window = { ...page.window, matchMedia: () => ({ matches: systemLight }) };
  };

  it("draws into the page's root before it asks for its first snapshot, and what it first says is that it is loading", async () => {
    light(null);
    const { bootstrapDesktop } = await import("./bootstrap");
    await bootstrapDesktop();
    expect(seen.order.slice(0, 4)).toEqual(["windows_bootstrap", "render", "windows_hear", "windows_snapshot"]);
    expect(seen.rendered).toHaveLength(1);
    const [drawnInto, element] = seen.rendered[0];
    expect(drawnInto).toBe(root);
    expect(element.props.model.getSnapshot()).toEqual({ kind: "loading" });
    expect(seen.evaluated).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("says main is not answering once it has heard nothing for the patience, though it keeps reading", async () => {
    light(null);
    const { bootstrapDesktop } = await import("./bootstrap");
    await bootstrapDesktop();
    const { model } = { model: seen.rendered[0][1].props.model };
    await vi.advanceTimersByTimeAsync(9_000);
    expect(model.getSnapshot().kind).toBe("loading");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(model.getSnapshot().kind).toBe("disconnected");
    expect(seen.commands.filter((c) => c === "windows_snapshot").length).toBeGreaterThan(9);
  });

  it("takes the light or dark the person saved in the main window, follows the system when none is saved, and never writes", async () => {
    for (const [saved, systemLight, expected] of [["light", false, "light"], ["dark", true, "dark"], ["system", true, "light"], ["system", false, "dark"], [null, true, "light"], [null, false, "dark"], ["purple", false, "dark"]] as const) {
      vi.resetModules();
      html.dataset = {};
      light(saved, systemLight);
      const { startSecondary } = await import("./secondary");
      await startSecondary({ label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 });
      expect(html.dataset.theme, `${saved} ${systemLight}`).toBe(expected);
      expect(writes, `${saved} ${systemLight}`).toEqual([]);
    }
  });

  it("ends its screen and stops listening to the client when the page is done with them", async () => {
    light(null);
    const { mountSecondary } = await import("./secondaryPage");
    const listeners = new Set<() => void>();
    const feed = { getSnapshot: () => ({ status: "reading" as const, rows: [], cut: false, older: "none" as const, asks: new Set<string>(), answers: { answering: [], notes: {} }, olderRead: "idle" as const, canOlder: false }), subscribe: () => () => {}, answer: async () => "unavailable" as const, send: async () => "unavailable" as const, stopTurn: async () => "unavailable" as const, showOlder: async () => {}, heldReader: () => null, stop: vi.fn() };
    const stop = mountSecondary(
      root as unknown as HTMLElement,
      {
        getSnapshot: () => ({ snapshot: null, ready: false, reason: "snapshot_required" }),
        subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
        send: async () => ({ ok: false, reason: "not_available" }),
        resync: async () => {},
      },
      { receipt: async () => ({ ok: false, reason: "not_available" }) },
      feed,
    );
    expect(seen.rendered).toHaveLength(1);
    expect(listeners.size).toBe(1);
    stop();
    expect(listeners.size).toBe(0);
    // and the lane's own reading of the core (item 221b) ends with it
    expect(feed.stop).toHaveBeenCalledTimes(1);
    expect(seen.unmounted).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("draws a terminal's window with the minimal screens first and the terminal's own parts after, and a lane's window never loads them", async () => {
    light(null);
    const { startSecondary } = await import("./secondary");
    await startSecondary({ label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 });
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.rendered).toHaveLength(1);
    seen.rendered.length = 0;
    vi.resetModules();
    // a terminal reads the page's own monospace stack for its font; this page is a stand-in with no styles
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    const again = await import("./secondary");
    await again.startSecondary({ label: "secondary", role: "secondary", target: { kind: "session-terminal", sessionId: "session-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 });
    // the screens that say it is loading are drawn first, as any second window draws them, and the terminal's parts replace them after
    expect(Object.keys(seen.rendered[0][1].props)).toEqual(["model"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.rendered).toHaveLength(2);
    expect(Object.keys(seen.rendered[1][1].props).sort()).toEqual(["display", "model", "surface"]);
    expect(seen.evaluated).toEqual([]);
  });

  it("draws a bottom-panel pane's window as it draws a session terminal's: the window shows a screen and cannot tell where its terminal runs (item 163k)", async () => {
    light(null);
    // a terminal reads the page's own monospace stack for its font; this page is a stand-in with no styles
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    const { startSecondary } = await import("./secondary");
    await startSecondary({ label: "secondary", role: "secondary", target: { kind: "panel-pane", tabId: 2, paneId: 5 }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 });
    expect(Object.keys(seen.rendered[0][1].props)).toEqual(["model"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.rendered).toHaveLength(2);
    expect(Object.keys(seen.rendered[1][1].props).sort()).toEqual(["display", "model", "surface"]);
    expect(seen.evaluated).toEqual([]);
  });

  it("draws nothing for a page with no element to draw into, and still reads", async () => {
    light(null);
    page.document = { documentElement: html, getElementById: () => null };
    const { bootstrapDesktop } = await import("./bootstrap");
    await bootstrapDesktop();
    expect(seen.rendered).toEqual([]);
    expect(seen.commands).toEqual(["windows_bootstrap", "windows_hear", "windows_snapshot"]);
  });
});

// The modules a window's entry can reach, from the source. The mocks above only catch what a test run touches; this catches an import.
const SRC = resolve(__dirname, "..");
function local(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  throw new Error(`${relative(SRC, from)} imports ${spec}, which this check cannot find`);
}
/** Whether a declaration names only types: `import type`, `export type ... from`, or braces whose every name is marked `type`. The build
 *  erases each of them (the app's tsconfig sets neither `verbatimModuleSyntax` nor `preserveValueImports`, pinned below), so the page
 *  never loads the module through it and it adds nothing a window runs or downloads (item 221b). A default or namespace import, a bare
 *  `import "x"`, or braces holding one value name is code, and is followed. */
export function typeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly || (!!node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every((e) => e.isTypeOnly));
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) return false;
  return clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((e) => e.isTypeOnly);
}

/** The modules a file names: `static` for import and export-from declarations, `dynamic` for `import("...")` calls. A declaration
 *  that names only types is left out (`typeOnly`): it is erased before any window loads the file. */
function edges(file: string): { static: string[]; dynamic: string[] } {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = { static: [] as string[], dynamic: [] as string[] };
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!typeOnly(node)) found.static.push(node.moduleSpecifier.text);
    }
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments;
      // an import whose name is computed could name anything, so it is refused outright
      if (!arg || !ts.isStringLiteral(arg)) throw new Error(`${relative(SRC, file)} has a dynamic import whose name this check cannot read`);
      found.dynamic.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
function reach(entry: string, stopAt: readonly string[] = []) {
  const files = new Set<string>();
  const packages = new Set<string>();
  // a stylesheet holds no code the page runs, so it is listed and not followed; nor does a file of data (the picker's policy, item 163h)
  const styles = new Set<string>();
  const data = new Set<string>();
  const queue = [resolve(SRC, entry)];
  const stops = new Set(stopAt.map((f) => resolve(SRC, f)));
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const found = edges(file);
    for (const spec of [...found.static, ...found.dynamic]) {
      if (spec.startsWith(".") && spec.endsWith(".css")) {
        const sheet = resolve(dirname(file), spec);
        if (!existsSync(sheet)) throw new Error(`${relative(SRC, file)} imports ${spec}, which this check cannot find`);
        styles.add(relative(SRC, sheet));
        continue;
      }
      if (spec.startsWith(".") && spec.endsWith(".json")) {
        const table = resolve(dirname(file), spec);
        if (!existsSync(table)) throw new Error(`${relative(SRC, file)} imports ${spec}, which this check cannot find`);
        data.add(relative(SRC, table));
        continue;
      }
      const path = local(file, spec);
      if (path === null) packages.add(spec);
      else if (!stops.has(path)) queue.push(path);
    }
  }
  return { files: [...files].map((f) => relative(SRC, f)).sort(), packages: [...packages].sort(), styles: [...styles].sort(), data: [...data].sort() };
}

// Item 221b: the walk leaves out a declaration that names only types, and only that. Every shape a declaration can take is read here.
describe("which declarations the walk leaves out", () => {
  const first = (code: string) => {
    const node = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true).statements[0];
    if (!node || !(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) throw new Error(code);
    return typeOnly(node);
  };
  it.each([
    'import type { A } from "../state/store";',
    'import type A from "../state/store";',
    'import type * as A from "../state/store";',
    'import { type A } from "../state/store";',
    'import { type A, type B } from "../state/store";',
    'export type { A } from "../state/store";',
    'export { type A } from "../state/store";',
  ])("leaves out %s, which the build erases", (code) => expect(first(code)).toBe(true));
  it.each([
    'import { A } from "../state/store";',
    'import { type A, B } from "../state/store";',
    'import A from "../state/store";',
    'import A, { type B } from "../state/store";',
    'import * as A from "../state/store";',
    'import "../state/store";',
    'import {} from "../state/store";',
    'export { A } from "../state/store";',
    'export * from "../state/store";',
    'export * as A from "../state/store";',
    'export {} from "../state/store";',
  ])("follows %s, which loads the module", (code) => expect(first(code)).toBe(false));

  it("holds only while the build erases what names only types: neither setting that keeps such a declaration is on", () => {
    const options = (JSON.parse(readFileSync(resolve(SRC, "../tsconfig.json"), "utf8")) as { compilerOptions: Record<string, unknown> }).compilerOptions;
    expect(options.verbatimModuleSyntax).toBeUndefined();
    expect(options.preserveValueImports).toBeUndefined();
    expect(options.isolatedModules).toBe(true);
  });
});

describe("what a window's entry can reach", () => {
  it("is, for a secondary, the view client, the shell commands, the protocol, the screens, the lane view, the pane beside it and their actions, a terminal's display parts, and their words, and nothing else", () => {
    const { files, packages, styles, data } = reach("windows/secondary.ts");
    // the words are the four dictionaries, whose modules import each other and React and nothing of the app
    expect(files.filter((f) => f.startsWith("i18n/")).length).toBeGreaterThan(600);
    // `lib/ime.ts` is the one helper of the app the lane's box shares (an input method's Enter sends nothing): it imports nothing
    // The pane beside the lane (item 163h) draws the preview's page in the one frame the main window's pane draws it in, and reads what the
    // page sends through the one picker contract (`designPick.ts`, which holds no note and no store), so its frame and its origin are
    // judged by the same rules in both windows. `lib/secrets.ts` only names the app's masker, which the picker applies to what a page says.
    // Since item 221b a lane's window folds its session's journal itself (`windows/coreFeed.ts`), with the fold main's restore uses
    // (`sessions/journalFold.ts`) and so the store's reducer, and builds its words with main's own functions (`windows/laneWords.ts`).
    // What that adds is the reducer and the pure helpers it calls at run time: none reads storage, calls the shell or holds a store, a
    // route or a host. The modules it names only for their types are erased and are not here (`typeOnly`).
    expect(files.filter((f) => !f.startsWith("i18n/"))).toEqual([
      "app/time.ts",
      "chat/activity/turnLine.ts",
      "chat/box/quote.ts",
      // since item 221c the window draws its lane's asks from its own fold of the core as main's card draws them (`windows/askRows.ts`):
      // the card's buttons and words as data, the plain sentence of a step, and the reading of a computer use card's fields. None of them
      // answers, reads a store or calls the shell; respond.ts, which answers through the store, and computer.ts, which calls the shell's
      // computer commands, are not here.
      "chat/cards/answerButtons.ts",
      "chat/cards/computerCard.ts",
      "chat/cards/plain.ts",
      // item 396 (S11): pure key-paste guard reused by LaneView so pasting an API key in a secondary window is caught
      // before entering the draft or local storage. None of them reads a store, calls the shell, or holds a host.
      "chat/keyBox/KeyPasteGuard.tsx",
      "chat/keyBox/detectPastedKey.ts",
      "chat/keyBox/keyBoxFocus.ts",
      "code/designFrame.tsx",
      "code/designPick.ts",
      "code/fileRead.ts",
      "code/fuzzy-scorer.ts",
      // since item 358 the line under the pane's chips can be closed, and a close in either window is a close in both: the one flag in local
      // storage and the one function that reads and writes it, importing React and nothing of the app (so the window still holds no store)
      "code/paneHint.ts",
      // pure preview-frame crash inspection and same-origin non-password draft helpers shared by designFrame.tsx: holds no store, shell, or host
      "code/previewCrash.ts",
      "code/previewFrame.ts",
      "code/useDesignFrame.ts",
      // the choice of view (item 251b): its key, its two values and the one question the lane's view asks of them. The window reads the
      // choice that main keeps and never writes it, so nothing of `code/codeView.ts`, which decides a default from the app's stores, is here.
      "code/viewChoice.ts",
      "computer/computerAsk.ts",
      "jobs/helperBlocks.ts",
      "jobs/reachBlocks.ts",
      "jobs/shareBlocks.ts",
      "lib/ime.ts",
      "lib/linearText.ts",
      "lib/pad.ts",
      "lib/secrets.ts",
      "onboarding/shop.ts",
      "runtime/artifacts.ts",
      "sessions/journalFold.ts",
      // what a terminal's window adds (item 163j), reached only by a dynamic import when the window's target is a terminal: the display
      // and its passive xterm, the wire it is sent over, and the pure terminal modules that give it the main window's look, its input
      // method and its paste confirm. Not one of them starts, closes, acknowledges or answers anything, and none is an owner: the owner of
      // a terminal (sessions/termOwner.ts), the engine and the sessions store are not here.
      "sessions/term/appColors.ts",
      "sessions/term/engine-find.ts",
      "sessions/term/engine-ime.ts",
      "sessions/term/find-colors.ts",
      "sessions/term/fonts.ts",
      "sessions/term/input-origin.ts",
      "sessions/term/look.ts",
      "sessions/term/park.ts",
      "sessions/term/paste-guard.ts",
      "sessions/term/settings.ts",
      "sessions/term/themes-orca.ts",
      "sessions/term/themes.ts",
      "state/activity.ts",
      "state/blank.ts",
      "state/chatKeys.ts",
      "state/helpers.ts",
      "state/queue.ts",
      "state/reducer.ts",
      "state/selectors.ts",
      "state/types.ts",
      "state/usage.ts",
      "threads/types.ts",
      "windows/LaneView.tsx",
      "windows/PaneView.tsx",
      "windows/SecondaryView.tsx",
      "windows/TerminalView.tsx",
      "windows/askRows.ts",
      "windows/bridge.ts",
      "windows/codeViewRead.ts",
      "windows/coreFeed.ts",
      "windows/hearHints.ts",
      // since item 221e the list of messages the window held for main, read from the core through the feed and nothing else
      "windows/heldSends.ts",
      "windows/intentRunner.ts",
      "windows/laneActions.ts",
      "windows/laneWords.ts",
      "windows/menuRequest.ts",
      "windows/paneActions.ts",
      "windows/protocol.ts",
      "windows/questionParts.ts",
      // the one place a page hears an event of the shell: main's, since item 266 (the second window hears on a channel, hearHints.ts, and its
      // capability grants nothing), and what the second window falls back to only if the shell gave it no channel
      "windows/quietListen.ts",
      "windows/secondary.ts",
      "windows/secondaryMenu.ts",
      "windows/secondaryModel.ts",
      "windows/secondaryPage.tsx",
      "windows/terminalDisplay.ts",
      "windows/terminalPage.tsx",
      "windows/terminalPresentation.ts",
      "windows/terminalSurface.ts",
      "windows/terminalWire.ts",
      "windows/terminalWords.ts",
      "windows/types.ts",
      "windows/viewClient.ts",
      // since item 221d the words typed in the window that main has not taken, kept in local storage and nothing else
      "windows/windowDraft.ts",
    ]);
    expect(packages).toEqual([
      "@manut/mask-secrets",
      "@manut/model-catalog",
      "@manut/ui-kit",
      "@manut/ui-kit/controls.css",
      "@tauri-apps/api/core",
      "@tauri-apps/api/event",
      "@xterm/addon-fit",
      "@xterm/addon-search",
      "@xterm/addon-unicode-graphemes",
      "@xterm/xterm",
      "@xterm/xterm/css/xterm.css",
      "react",
      "react-dom/client",
    ]);
    expect(data).toEqual(["code/designModePolicy.json"]);
    expect(styles).toEqual(["sessions/term/fonts.css", "sessions/term/paste-guard.css", "theme/base.css", "theme/contrast.css", "theme/fonts.css", "theme/tokens.css", "windows/secondary.css"]);
  });

  // item 163o: the second window's capability grants `listen` and no event emit (src-tauri/capabilities/secondary.json, pinned in lib.rs; item
  // 163p took `unlisten` away too), so a page of it that tried to emit would be refused at run time. This is the other half: nothing it can
  // reach tries to, and the one place it hears an event is `quietListen.ts`, whose unlisten ignores the refusal.
  it("names only `listen` of the event module, and no raw emit, in everything a secondary's page can reach", () => {
    const { files } = reach("windows/secondary.ts");
    const named: string[] = [];
    for (const file of files.filter((f) => !f.startsWith("i18n/"))) {
      const path = join(SRC, file);
      const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "@tauri-apps/api/event") {
          const bindings = node.importClause?.namedBindings;
          if (!bindings || !ts.isNamedImports(bindings)) throw new Error(`${file} imports the event module in a way this check cannot read`);
          for (const element of bindings.elements) if (!element.isTypeOnly) named.push(`${file}: ${(element.propertyName ?? element.name).text}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect(readFileSync(path, "utf8"), file).not.toMatch(/plugin:event\|emit|__TAURI__|\.emitTo?\(/);
    }
    // only `listen`, in the one module the bridge and 163l's Close Window request (menuRequest.ts) both hear through, never an emit
    expect([...named].sort()).toEqual(["windows/quietListen.ts: listen"]);
  });

  it("reaches no owner of anything from the second window's entry, by name, including the owner of a terminal", () => {
    const { files } = reach("windows/secondary.ts");
    // 163h's owner of the pane and 163g's commands of main about the window are owners too (merged in train 18)
    // and the code that shows a notification, takes a person to a window or reads which window holds a lane: those are main's, so a second
    // window cannot show a second notification, bring a window forward or decide where a lane is (item 163l)
    // and since item 221b, when the window folds with the reducer: the route map that sends a chat's answers, main's first state read from
    // storage, the store, main's own fold of the store, and the hosts that start and answer chats
    for (const owner of ["state/chatRoutes.ts", "state/prefs.ts", "state/createStore.ts", "windows/laneProjection.ts", "sessions/host.ts", "sessions/host.tauri.ts", "sessions/host.mock.ts", "sessions/sessionCli.ts", "chat/cards/respond.ts", "sessions/coreAnswer.ts", "sessions/termOwner.ts", "sessions/terminals.ts", "sessions/sessions.ts", "sessions/term/engine.ts", "state/store.ts", "windows/terminalBinding.ts", "windows/terminalMove.ts", "windows/owner.ts", "windows/laneOwner.ts", "windows/paneOwner.ts", "windows/displayShell.ts", "windows/main.tsx", "lib/notify.ts", "windows/holder.ts", "windows/display.ts", "windows/displayState.ts", "windows/askDisplay.ts", "app/menuClose.ts", "computer/computer.ts"]) {
      expect(files, owner).not.toContain(owner);
    }
  });

  it("is, for the bootstrap before the shell has answered, the shell commands and the question whether this is a shell", () => {
    // `./main`, `./secondary` and the language (`../i18n`, which holds no store, runtime or service) are loaded only
    // after the answer, so they are where this walk stops
    expect(reach("windows/bootstrap.ts", ["windows/main.tsx", "windows/secondary.ts", "i18n/index.ts"])).toEqual({
      files: ["lib/tauri.ts", "windows/bootstrap.ts", "windows/bridge.ts", "windows/hearHints.ts", "windows/protocol.ts", "windows/quietListen.ts", "windows/types.ts"],
      packages: ["@tauri-apps/api/core", "@tauri-apps/api/event"],
      styles: [],
      data: [],
    });
  });

  it("is, for the page's entry, the bootstrap and the question whether there is a shell", () => {
    expect(edges(join(SRC, "main.tsx"))).toEqual({ static: ["./lib/tauri", "./windows/bootstrap"], dynamic: [] });
  });

  it("loads the language, the owner's start-up and the secondary's entry only by a dynamic import, after the answer", () => {
    expect(edges(join(SRC, "windows/bootstrap.ts"))).toEqual({ static: ["../lib/tauri", "./bridge"], dynamic: ["../i18n", "./main", "./secondary"] });
  });
});

// Item 163n, the packaged content policies. A release build serves the app's page to both windows under tauri.conf.json's `csp`, which
// refuses code made from a string ('wasm-unsafe-eval' only) and any address but the app's own for scripts, images and fonts, so a construct
// it refuses would leave the second window blank or broken in a release build alone, where no test runs. Read from the source of every
// module the window can reach, with its comments left out, and from its stylesheets. The header each window is given in a built app is
// docs/second-window-checks.md's to see (7.1).
describe("what the packaged content policy would refuse in the second window", () => {
  const config = JSON.parse(readFileSync(resolve(SRC, "..", "src-tauri", "tauri.conf.json"), "utf8")) as { app: { security: { csp: Record<string, string> } } };
  const printer = ts.createPrinter({ removeComments: true });
  const codeOf = (file: string) => {
    const path = resolve(SRC, file);
    return printer.printFile(ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  };

  it("is a policy that allows no code from a string and no other site's script, style, image or font", () => {
    const csp = config.app.security.csp;
    expect(csp["script-src"]).toBe("'self' 'wasm-unsafe-eval'");
    for (const directive of ["img-src", "font-src", "style-src", "worker-src"]) expect(csp[directive], directive).not.toMatch(/https?:|\*/);
  });

  it("is used nowhere in the window's code: no code from a string, no markup written as text, no request but the shell's", () => {
    const { files } = reach("windows/secondary.ts");
    const code = files.filter((f) => !f.startsWith("i18n/"));
    expect(code.length).toBeGreaterThan(30);
    const refused: [RegExp, string][] = [
      [/\beval\s*\(/, "eval"],
      [/\bnew\s+Function\s*\(/, "new Function"],
      [/\bset(?:Timeout|Interval)\s*\(\s*["'`]/, "a timer made from a string"],
      [/dangerouslySetInnerHTML|\.(?:inner|outer)HTML\s*=|insertAdjacentHTML|document\.write/, "markup written as text"],
      [/\bfetch\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/, "a request of its own"],
      [/["'`]javascript:/i, "a javascript: address"],
      // a host named after the scheme (a bare "http://" prefix, as previewFrame.ts reads one, names no site)
      [/["'`]https?:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\])[\w-]/, "another site's address"],
    ];
    const found = code.flatMap((file) => refused.filter(([pattern]) => pattern.test(codeOf(file))).map(([, what]) => `${file}: ${what}`));
    expect(found).toEqual([]);
  });

  it("loads no stylesheet, font or image from another site", () => {
    const { styles } = reach("windows/secondary.ts");
    expect(styles.length).toBeGreaterThan(0);
    for (const sheet of styles) {
      const text = readFileSync(resolve(SRC, sheet), "utf8");
      expect(text, sheet).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//i);
      expect(text, sheet).not.toMatch(/@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i);
    }
  });
});
