// Main's start-up, which moved out of `src/main.tsx` into `windows/main.tsx` (item 163d), is the one it was: the same steps in the same
// order, each once, however often it is asked. The reset that stops what an earlier load of the page left running is the step that
// matters most, since a second window that ran it would stop work the first one owns.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as string[]);
const note = (name: string) => () => void calls.push(name);
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: note("render") }) }));
vi.mock("../lib/firstPaint", () => ({ startMotionDriver: note("startMotionDriver") }));
vi.mock("../app/hidden", () => ({ startHiddenMark: note("startHiddenMark") }));
vi.mock("../measures/start", () => ({ watchFirstPaint: note("watchFirstPaint") }));
vi.mock("../app/App", () => ({ App: () => null }));
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({ reset: () => (calls.push("reset"), Promise.resolve()) }) }));
vi.mock("../app/resumeBoot", () => ({ bootResume: note("bootResume") }));
vi.mock("../app/signOutClear", () => ({ startSignOutClear: note("startSignOutClear") }));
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
vi.mock("../code/codeView", () => ({ codeView: note("codeView") }));
// item 221: the kept window's take-up, noted (whether the page is in the app is set by each test that cares, with `vi.doMock`)
vi.mock("./display", () => ({ adoptCarriedWindow: () => (calls.push("adoptCarriedWindow"), Promise.resolve("none")) }));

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
      // item 251b: the view is decided before the reset and before anything is resumed, so no session of this run can be a fact in it
      "codeView",
      // item 377: what a deliberate sign-out clears is taken on before any screen exists, so a Sign out from any of them runs it
      "startSignOutClear",
      "reset",
      "learnThisHost",
      "bootResume",
      "startTermLinks",
      "startTermShare",
      "startSnapshots",
      "startMotionDriver",
      "startHiddenMark",
      // item 212: the start's first paint is watched before the page draws anything, so the paint it times is the first one
      "watchFirstPaint",
      "render",
      // both come back once the steps above have run: the machines one on a microtask (its module is a static import since rfc5),
      // the remote one when its chunk loads
      "resumeMachines",
      "resumeRemote",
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

  it("decides the code view before the reset and before anything is resumed or drawn (item 251b)", async () => {
    const { startMain } = await import("./main");
    startMain();
    expect(calls.indexOf("codeView")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("codeView")).toBeLessThan(calls.indexOf("reset"));
    expect(calls.indexOf("codeView")).toBeLessThan(calls.indexOf("bootResume"));
    expect(calls.indexOf("codeView")).toBeLessThan(calls.indexOf("render"));
  });

  it("does nothing the second time it is asked, so the reset and the services run once for the page", async () => {
    const { startMain } = await import("./main");
    startMain();
    startMain();
    startMain();
    await settle();
    for (const step of ["codeView", "startSignOutClear", "reset", "bootResume", "startTermLinks", "startTermShare", "startSnapshots", "watchFirstPaint", "resumeRemote", "resumeMachines", "render"]) {
      expect(calls.filter((c) => c === step), step).toHaveLength(1);
    }
  });

  it("draws nothing and opens no link until the core's session list is back, then runs the rest in its order (item 218)", async () => {
    let back!: () => void;
    vi.doMock("../app/resumeBoot", () => ({
      bootResume: () => (calls.push("bootResume"), new Promise<void>((resolve) => { back = resolve; })),
    }));
    const { startMain } = await import("./main");
    startMain();
    await settle();
    expect(calls).toEqual(["resolveTheme:system", "bootTheme", "watchPageErrors", "codeView", "startSignOutClear", "reset", "learnThisHost", "bootResume"]);
    back();
    await settle();
    expect(calls.slice(8)).toEqual(["startTermLinks", "startTermShare", "startSnapshots", "startMotionDriver", "startHiddenMark", "watchFirstPaint", "render", "resumeMachines", "resumeRemote"]);
    // the other tests have the stand-in that returns nothing again
    vi.doMock("../app/resumeBoot", () => ({ bootResume: note("bootResume") }));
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
  const added: { type?: string; src?: string }[] = [];
  const bootstrapDesktop = vi.fn(async () => {});
  /** `src/main.tsx` loaded afresh on a page that is, or is not, in a shell, in a dev build or a built one, and with or without a
   *  document. */
  async function enter(o: { shell: boolean; dev?: boolean; document?: boolean }) {
    vi.resetModules();
    vi.stubEnv("DEV", o.dev ?? true);
    if (o.document === false) delete page.document;
    else page.document = { documentElement: { dataset }, head: { append: (el: { type?: string; src?: string }) => added.push(el) }, createElement: () => ({}) };
    vi.doMock("../lib/tauri", () => ({ inTauri: () => o.shell }));
    vi.doMock("./bootstrap", () => ({ bootstrapDesktop }));
    await import("../main");
  }
  beforeEach(() => {
    added.length = 0;
    bootstrapDesktop.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("asks the bootstrap once in a shell, adds nothing to the page and imports nothing of the application", async () => {
    await enter({ shell: true });
    expect(bootstrapDesktop).toHaveBeenCalledTimes(1);
    expect(added).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("starts a page with no shell, in a dev server, as a script of the page, which holds the load event until main has started", async () => {
    await enter({ shell: false });
    expect(added).toEqual([{ type: "module", src: "/src/windows/browserStart.ts" }]);
    expect(bootstrapDesktop).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("leaves that out of a built page, and out of a page with no document, which ask the bootstrap as any other", async () => {
    await enter({ shell: false, dev: false });
    expect(added).toEqual([]);
    expect(bootstrapDesktop).toHaveBeenCalledTimes(1);
    bootstrapDesktop.mockClear();
    await enter({ shell: false, document: false });
    expect(bootstrapDesktop).toHaveBeenCalledTimes(1);
  });

  it("names a file that is there, and that file starts main once and nothing else", async () => {
    expect(readFileSync(join(__dirname, "../main.tsx"), "utf8")).toContain('"/src/windows/browserStart.ts"');
    expect(existsSync(join(__dirname, "browserStart.ts"))).toBe(true);
    vi.resetModules();
    await import("./browserStart");
    await settle();
    expect(calls.filter((c) => c === "reset")).toHaveLength(1);
    expect(calls.filter((c) => c === "render")).toHaveLength(1);
  });
});

// Item 221: a lane window the page before this one left open is taken up once the session list is back, and only in the app.
describe("a window kept through a load of main's page", () => {
  it("is taken up after the list is back in the app, once, and never asked about in a browser", async () => {
    vi.doMock("../lib/tauri", () => ({ inTauri: () => true }));
    const { startMain } = await import("./main");
    startMain();
    startMain();
    await settle();
    expect(calls.filter((c) => c === "adoptCarriedWindow")).toHaveLength(1);
    expect(calls.indexOf("bootResume")).toBeLessThan(calls.indexOf("adoptCarriedWindow"));
  });

  it("is not asked about with no shell", async () => {
    vi.doMock("../lib/tauri", () => ({ inTauri: () => false }));
    const { startMain } = await import("./main");
    startMain();
    await settle();
    expect(calls).not.toContain("adoptCarriedWindow");
  });
});
