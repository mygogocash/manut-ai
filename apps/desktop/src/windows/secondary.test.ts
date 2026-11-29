// What a second window may be (item 163d): a view of main's lane, and nothing that owns anything. Started through the real bootstrap
// with every owner module stood in for, none of them is loaded and no command but the shell's window commands is called; and the
// modules a secondary can reach are counted from the source, so an import that would bring an owner in fails here even when nothing
// calls it yet.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "@typescript/typescript6";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { seen, ownerModule } = vi.hoisted(() => {
  const seen = { evaluated: [] as string[], commands: [] as string[], listened: [] as string[], emitted: [] as string[][] };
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
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string) => {
    seen.commands.push(command);
    if (command === "windows_bootstrap") return { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
    // main has published nothing yet
    if (command === "windows_snapshot") throw "snapshot_required";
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
    expect(seen.commands).toEqual(["windows_bootstrap", "windows_snapshot"]);
    expect(seen.listened).toEqual(["windows-changed"]);
  });

  it("calls only the commands that read its own view, however long it runs and whatever it hears", async () => {
    const { bootstrapDesktop } = await import("./bootstrap");
    await bootstrapDesktop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(new Set(seen.commands)).toEqual(new Set(["windows_bootstrap", "windows_snapshot"]));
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
/** The modules a file names: `static` for import and export-from declarations, `dynamic` for `import("...")` calls. */
function edges(file: string): { static: string[]; dynamic: string[] } {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = { static: [] as string[], dynamic: [] as string[] };
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.static.push(node.moduleSpecifier.text);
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
  const queue = [resolve(SRC, entry)];
  const stops = new Set(stopAt.map((f) => resolve(SRC, f)));
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const found = edges(file);
    for (const spec of [...found.static, ...found.dynamic]) {
      const path = local(file, spec);
      if (path === null) packages.add(spec);
      else if (!stops.has(path)) queue.push(path);
    }
  }
  return { files: [...files].map((f) => relative(SRC, f)).sort(), packages: [...packages].sort() };
}

describe("what a window's entry can reach", () => {
  it("is, for a secondary, the view client, the shell commands and the protocol, and nothing else", () => {
    expect(reach("windows/secondary.ts")).toEqual({
      files: ["windows/bridge.ts", "windows/protocol.ts", "windows/secondary.ts", "windows/types.ts", "windows/viewClient.ts"],
      packages: ["@tauri-apps/api/core", "@tauri-apps/api/event"],
    });
  });

  it("is, for the bootstrap before the shell has answered, the shell commands and the question whether this is a shell", () => {
    // `./main` and `./secondary` are loaded only after the answer, so they are where this walk stops
    expect(reach("windows/bootstrap.ts", ["windows/main.tsx", "windows/secondary.ts"])).toEqual({
      files: ["lib/tauri.ts", "windows/bootstrap.ts", "windows/bridge.ts", "windows/protocol.ts", "windows/types.ts"],
      packages: ["@tauri-apps/api/core", "@tauri-apps/api/event"],
    });
  });

  it("is, for the page's entry, the bootstrap and the question whether there is a shell", () => {
    expect(edges(join(SRC, "main.tsx"))).toEqual({ static: ["./lib/tauri", "./windows/bootstrap"], dynamic: [] });
  });

  it("loads the owner's start-up and the secondary's entry only by a dynamic import, after the answer", () => {
    expect(edges(join(SRC, "windows/bootstrap.ts"))).toEqual({ static: ["../lib/tauri", "./bridge"], dynamic: ["./main", "./secondary"] });
  });
});
