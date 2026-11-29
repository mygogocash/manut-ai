// Main's start-up, which moved out of `src/main.tsx` into `windows/main.tsx` (item 163d), is the one it was: the same steps in the same
// order, each once, however often it is asked. The reset that stops what an earlier load of the page left running is the step that
// matters most, since a second window that ran it would stop work the first one owns.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as string[]);
const note = (name: string) => () => void calls.push(name);
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: note("render") }) }));
vi.mock("../lib/firstPaint", () => ({ startMotionDriver: note("startMotionDriver") }));
vi.mock("../app/hidden", () => ({ startHiddenMark: note("startHiddenMark") }));
vi.mock("../app/App", () => ({ App: () => null }));
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({ reset: () => (calls.push("reset"), Promise.resolve()) }) }));
vi.mock("../app/resumeBoot", () => ({ bootResume: note("bootResume") }));
vi.mock("../sessions/termLinkOpen", () => ({ startTermLinks: note("startTermLinks") }));
vi.mock("../sessions/termShare", () => ({ startTermShare: note("startTermShare") }));
vi.mock("../computer/snapshot", () => ({ startSnapshots: note("startSnapshots") }));
vi.mock("../app/theme", () => ({ resolveTheme: (saved: string) => (calls.push(`resolveTheme:${saved}`), "dark") }));
vi.mock("../theme/apply", () => ({ bootTheme: note("bootTheme") }));
vi.mock("../state/store", () => ({ readTheme: () => "system" }));
vi.mock("../terminal/host", () => ({ learnThisHost: note("learnThisHost") }));
vi.mock("../report/errors", () => ({ watchPageErrors: note("watchPageErrors") }));
vi.mock("../ui/ErrorBoundary", () => ({ ErrorBoundary: () => null }));
vi.mock("../pages/MenuPage", () => ({ LoadFailed: () => null }));
vi.mock("../lib/secrets", () => ({ maskSecrets: (text: string) => text }));
vi.mock("../remote/state", () => ({ resumeRemote: note("resumeRemote") }));
vi.mock("../machines/client", () => ({ resumeMachines: note("resumeMachines") }));

const page = globalThis as unknown as { document?: unknown };
const dataset: Record<string, string> = {};
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  calls.length = 0;
  for (const key of Object.keys(dataset)) delete dataset[key];
  page.document = { documentElement: { dataset }, getElementById: (id: string) => ({ id }) };
  vi.resetModules();
});

describe("the owner window's start-up", () => {
  it("runs each step once, in the order it ran in when it was the top of main.tsx", async () => {
    const { startMain } = await import("./main");
    startMain();
    await settle();
    expect(calls).toEqual([
      "resolveTheme:system",
      "bootTheme",
      "watchPageErrors",
      "reset",
      "learnThisHost",
      "bootResume",
      "startTermLinks",
      "startTermShare",
      "startSnapshots",
      "startMotionDriver",
      "startHiddenMark",
      "render",
      // the two that are loaded when they are wanted come back once the steps above have run
      "resumeRemote",
      "resumeMachines",
    ]);
    expect(dataset.theme).toBe("dark");
  });

  it("sets the theme before it draws anything, and resets before the page has any interface", async () => {
    const { startMain } = await import("./main");
    startMain();
    expect(calls.indexOf("resolveTheme:system")).toBeLessThan(calls.indexOf("render"));
    expect(calls.indexOf("reset")).toBeLessThan(calls.indexOf("bootResume"));
    expect(calls.indexOf("reset")).toBeLessThan(calls.indexOf("render"));
  });

  it("does nothing the second time it is asked, so the reset and the services run once for the page", async () => {
    const { startMain } = await import("./main");
    startMain();
    startMain();
    startMain();
    await settle();
    for (const step of ["reset", "bootResume", "startTermLinks", "startTermShare", "startSnapshots", "resumeRemote", "resumeMachines", "render"]) {
      expect(calls.filter((c) => c === step), step).toHaveLength(1);
    }
  });

  it("is run once by the bootstrap, whatever the number of times the entry asks", async () => {
    vi.doMock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
    vi.doMock("@tauri-apps/api/event", () => ({ emitTo: vi.fn(), listen: vi.fn() }));
    const { bootstrapDesktop } = await import("./bootstrap");
    await Promise.all([bootstrapDesktop(), bootstrapDesktop()]);
    await settle();
    expect(calls.filter((c) => c === "reset")).toHaveLength(1);
    expect(calls.filter((c) => c === "render")).toHaveLength(1);
  });
});

describe("the page's entry", () => {
  it("asks the bootstrap once and imports nothing of the application itself", async () => {
    const bootstrapDesktop = vi.fn(async () => {});
    vi.doMock("./bootstrap", () => ({ bootstrapDesktop }));
    await import("../main");
    expect(bootstrapDesktop).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });
});
