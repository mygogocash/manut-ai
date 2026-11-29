// How a window starts (item 163d): the shell says which window it is, and only then is the entry that window may run loaded. A page
// the shell does not name as main or as a secondary starts nothing, and a page with no shell at all (the web build, Practice, the
// browser stand-in the tests drive) is the ordinary single window, main.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ evaluated: [] as string[], started: [] as string[], invoke: vi.fn(), startMainFails: false, startSecondaryFails: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: seen.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: vi.fn(), listen: vi.fn() }));
// Loading either entry is the thing to count: `evaluated` says a module was loaded at all, `started` that its start-up ran. They are
// registered again before every fresh load, since vitest keeps a factory's first result across `resetModules`.
const entries = {
  "./main": () => {
    seen.evaluated.push("main");
    return {
      startMain: () => {
        seen.started.push("main");
        if (seen.startMainFails) throw new Error("main failed to start");
      },
    };
  },
  "./secondary": () => {
    seen.evaluated.push("secondary");
    return {
      startSecondary: async (role: { target: { laneId: string } | null }) => {
        seen.started.push(`secondary:${role.target?.laneId}`);
        if (seen.startSecondaryFails) throw new Error("secondary failed to start");
      },
    };
  },
};

const main = { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
const secondary = { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
const win = globalThis as unknown as { window?: Record<string, unknown> };

/** A fresh copy of the module, since it remembers that it started. */
async function load() {
  vi.resetModules();
  for (const [path, factory] of Object.entries(entries)) vi.doMock(path, factory);
  return (await import("./bootstrap")).bootstrapDesktop;
}
const inShell = (location: Record<string, string> = {}) => {
  win.window = { __TAURI_INTERNALS__: {}, location };
};

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  seen.evaluated.length = 0;
  seen.started.length = 0;
  seen.startMainFails = false;
  seen.startSecondaryFails = false;
  seen.invoke.mockReset();
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete win.window;
  errors.mockRestore();
});

describe("a page with no shell is the ordinary single window", () => {
  it("starts main once, and asks no shell anything", async () => {
    const bootstrap = await load();
    await bootstrap();
    expect(seen.started).toEqual(["main"]);
    expect(seen.evaluated).toEqual(["main"]);
    expect(seen.invoke).not.toHaveBeenCalled();
  });

  it("is the same with a window object that has no shell in it, and with a hash or a query that names a secondary", async () => {
    win.window = { location: { hash: "#secondary", search: "?role=secondary&window=secondary" } };
    const bootstrap = await load();
    await bootstrap();
    expect(seen.started).toEqual(["main"]);
    expect(seen.evaluated).toEqual(["main"]);
    expect(seen.invoke).not.toHaveBeenCalled();
  });
});

describe("in the shell, the shell's answer decides", () => {
  it("starts main once when the shell names this window main, asking with no arguments", async () => {
    inShell();
    seen.invoke.mockResolvedValue(main);
    const bootstrap = await load();
    await bootstrap();
    expect(seen.started).toEqual(["main"]);
    expect(seen.evaluated).toEqual(["main"]);
    expect(seen.invoke.mock.calls).toEqual([["windows_bootstrap"]]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("starts a secondary's entry with the registration, and never loads main's start-up", async () => {
    inShell();
    seen.invoke.mockResolvedValue(secondary);
    const bootstrap = await load();
    await bootstrap();
    expect(seen.started).toEqual(["secondary:lane-1"]);
    expect(seen.evaluated).toEqual(["secondary"]);
  });

  it("is not moved by what the address says: a hash or query that says main does not make a secondary main, nor the reverse", async () => {
    inShell({ hash: "#main", search: "?role=main" });
    seen.invoke.mockResolvedValue(secondary);
    await (await load())();
    expect(seen.started).toEqual(["secondary:lane-1"]);
    seen.started.length = 0;
    seen.evaluated.length = 0;
    inShell({ hash: "#secondary", search: "?role=secondary" });
    seen.invoke.mockResolvedValue(main);
    await (await load())();
    expect(seen.started).toEqual(["main"]);
    expect(seen.evaluated).toEqual(["main"]);
  });

  it("starts once however often and however many times at once it is asked", async () => {
    inShell();
    seen.invoke.mockResolvedValue(main);
    const bootstrap = await load();
    const together = await Promise.all([bootstrap(), bootstrap(), bootstrap()]);
    await bootstrap();
    expect(together).toHaveLength(3);
    expect(seen.started).toEqual(["main"]);
    expect(seen.invoke).toHaveBeenCalledTimes(1);
  });

  it("starts nothing, and loads nothing, until the shell has answered", async () => {
    inShell();
    let answer: (v: unknown) => void = () => {};
    seen.invoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const bootstrap = await load();
    const starting = bootstrap();
    await new Promise((r) => setTimeout(r, 5));
    expect(seen.evaluated).toEqual([]);
    expect(seen.started).toEqual([]);
    answer(main);
    await starting;
    expect(seen.started).toEqual(["main"]);
  });
});

// The rule the lead checks: a shell that fails, or names a role this page does not know, never gets main's start-up.
describe("a shell that does not name this window as main or as a secondary starts nothing", () => {
  it.each([
    ["a refusal", () => seen.invoke.mockRejectedValue("not_available")],
    ["a rejection that carries a path and a key", () => seen.invoke.mockRejectedValue(new Error("/Users/someone/.config/token sk-test-0000 denied"))],
    ["a call that throws before it answers", () =>
      seen.invoke.mockImplementation(() => {
        throw new Error("no ipc");
      })],
    ["no answer value", () => seen.invoke.mockResolvedValue(undefined)],
    ["null, which a stand-in with no window registry answers", () => seen.invoke.mockResolvedValue(null)],
    ["a string", () => seen.invoke.mockResolvedValue("main")],
    ["a role this page does not know", () => seen.invoke.mockResolvedValue({ ...main, role: "owner", label: "owner" })],
    ["the outpost's label", () => seen.invoke.mockResolvedValue({ ...main, role: "outpost", label: "outpost" })],
    ["a role this page does not know, with a lane to go with it", () => seen.invoke.mockResolvedValue({ ...secondary, role: "owner", label: "owner" })],
    ["a label that is not the role", () => seen.invoke.mockResolvedValue({ ...main, label: "secondary" })],
    ["an empty role", () => seen.invoke.mockResolvedValue({ ...main, role: "", label: "" })],
    ["a role that is not text", () => seen.invoke.mockResolvedValue({ ...main, role: { main: true }, label: "main" })],
    ["a window that is not ready", () => seen.invoke.mockResolvedValue({ ...main, lifecycle: "revoked" })],
    ["main with a target", () => seen.invoke.mockResolvedValue({ ...main, target: { kind: "lane", laneId: "lane-1" } })],
    ["a secondary with no target", () => seen.invoke.mockResolvedValue({ ...secondary, target: null })],
    ["a secondary with a target of no known kind", () => seen.invoke.mockResolvedValue({ ...secondary, target: { kind: "dispatch" } })],
    ["generations that are not numbers", () => seen.invoke.mockResolvedValue({ ...main, ownerEpoch: "1" })],
  ])("%s", async (_name, arrange) => {
    inShell({ hash: "#main", search: "?role=main" });
    arrange();
    await (await load())();
    expect(seen.started).toEqual([]);
    expect(seen.evaluated).toEqual([]);
    // it says only that it failed: nothing of the rejection reaches the console, where a path or a key could be read
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]).toEqual(["Window bootstrap failed"]);
  });

  it("stays shut for later asks too, and does not ask the shell again", async () => {
    inShell();
    seen.invoke.mockRejectedValue("not_available");
    const bootstrap = await load();
    await bootstrap();
    await bootstrap();
    expect(seen.started).toEqual([]);
    expect(seen.invoke).toHaveBeenCalledTimes(1);
  });
});

describe("a start-up that fails", () => {
  it("is left to the page's own error handlers, and does not start the other entry", async () => {
    inShell();
    seen.invoke.mockResolvedValue(main);
    seen.startMainFails = true;
    await expect((await load())()).rejects.toThrow("main failed to start");
    expect(seen.evaluated).toEqual(["main"]);
    seen.startSecondaryFails = true;
    seen.evaluated.length = 0;
    seen.invoke.mockResolvedValue(secondary);
    await expect((await load())()).rejects.toThrow("secondary failed to start");
    expect(seen.evaluated).toEqual(["secondary"]);
  });
});
