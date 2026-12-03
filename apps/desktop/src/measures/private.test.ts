// No counter of item 212 leaves the computer. The counters are numbers kept by the shell on this Mac; the page tells it three
// things and reads one back, and the report shows them to the person, who sends it or does not. So: no request of any kind is made,
// the only thing the shell is ever given is one of three fixed commands carrying numbers and fixed words, and nothing is written to
// the log a report sends (the problems list) or to the console, even when the shell fails. The shell's own half is scanned in
// src-tauri/src/measures.rs.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askReachedWithoutDial, personAnswered, resetDial } from "./dial";
import { setMeasures, tell, type MeasuresSnapshot } from "./shell";
import { chatContinues, chatSpoke, listDrawn, resetStart, watchFirstPaint } from "./start";
import { RecordingShell } from "./testkit";
import { buildReport } from "../report/report";
import { gather } from "../report/gather";
import { clearErrors, recentErrors } from "../report/errors";

const reading: MeasuresSnapshot = {
  since: 1_000,
  now: 2_000,
  launches: [{ at: 1_000, loads: 3, ends: 2, pages: [{ beganMs: 10, firstPaintMs: 300, listMs: 400, chatsMs: [500] }] }],
  asks: { answered: 2, allowed: 1, refused: 1 },
};

/** Every way the page could reach out, each one recording that it was tried. */
function watchTheWire() {
  const reached: string[] = [];
  const stop = (name: string) => (..._args: unknown[]) => {
    reached.push(name);
    throw new Error(`${name} was used`);
  };
  const ctor = (name: string) =>
    class {
      constructor() {
        reached.push(name);
        throw new Error(`${name} was used`);
      }
    };
  vi.stubGlobal("fetch", stop("fetch"));
  vi.stubGlobal("XMLHttpRequest", ctor("XMLHttpRequest"));
  vi.stubGlobal("WebSocket", ctor("WebSocket"));
  vi.stubGlobal("EventSource", ctor("EventSource"));
  vi.stubGlobal("Image", ctor("Image"));
  vi.stubGlobal("navigator", { sendBeacon: stop("sendBeacon"), userAgent: "test" });
  return reached;
}

/** What goes to the console is visible to anyone who opens the web inspector and may land in a log: nothing of this goes there. */
function watchTheConsole() {
  return (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
}

beforeEach(() => {
  resetStart();
  resetDial();
  clearErrors();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => {
  setMeasures(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Every counter told, then read back into a report, as a launch of the app does. */
async function everyCounter() {
  vi.stubGlobal("PerformanceObserver", undefined);
  // two frames, drawn at once: the page's start as it is when it paints
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => f());
  watchFirstPaint(() => 120);
  listDrawn(() => 200);
  chatContinues("agent:1");
  chatSpoke("agent:1", () => 300);
  askReachedWithoutDial("agent:1", "r1", "allow");
  askReachedWithoutDial("agent:1", "r2", "refuse");
  askReachedWithoutDial("agent:1", "r3", "ask");
  personAnswered("agent:1", "r1");
  personAnswered("agent:1", "r2");
  personAnswered("agent:1", "r3");
  // as Report a problem's page gathers it, the one place that asks for the counters
  const report = buildReport(await gather({ measures: true }));
  // the tells are not awaited by their callers: let them finish
  await new Promise((r) => setTimeout(r, 0));
  return report;
}

describe("no counter leaves the computer", () => {
  it("makes no request of any kind while every counter is told, kept, read and written into a report", async () => {
    const reached = watchTheWire();
    const shell = new RecordingShell();
    shell.answer = (c) => (c === "measures_read" ? reading : undefined);
    setMeasures(shell);
    const report = await everyCounter();
    expect(reached).toEqual([]);
    // it did all of it: the counters are in the report the person reads
    expect(report).toContain("- Asks you answered that Kit's dial was never given: 2; its rules would have allowed 1 and refused 1 by themselves");
    expect(shell.calls.length).toBeGreaterThan(5);
  });

  // The report a paired phone with Manage access is sent (remote/state.ts) comes from the same builder and is not looked at on this Mac
  // first, so a counter in it would leave the computer unread. It is gathered with no asking: nothing is read for it, and nothing of
  // the counters is in what it says, whatever the shell holds.
  it("puts no counter in the report a paired phone is sent, and reads none for it", async () => {
    const shell = new RecordingShell();
    shell.answer = (c) => (c === "measures_read" ? reading : undefined);
    setMeasures(shell);
    await everyCounter();
    const reads = () => shell.calls.filter((c) => c.command === "measures_read").length;
    const before = reads();
    expect(before).toBeGreaterThan(0);
    const forAPhone = buildReport(await gather());
    expect(reads()).toBe(before);
    expect(forAPhone).not.toMatch(/Measures|page loaded again|content process ended|Kit's dial/);
  });

  it("gives the shell only its three commands, each carrying numbers and fixed words and nothing else", async () => {
    const shell = new RecordingShell();
    shell.answer = (c) => (c === "measures_read" ? reading : undefined);
    setMeasures(shell);
    await everyCounter();
    const commands = new Set(shell.calls.map((c) => c.command));
    expect([...commands].sort()).toEqual(["measures_ask", "measures_mark", "measures_read"]);
    for (const { command, args } of shell.calls) {
      if (command === "measures_read") expect(args).toBeUndefined();
      else if (command === "measures_mark") {
        const a = args as { kind: string; ms: number };
        expect(Object.keys(a).sort()).toEqual(["kind", "ms"]);
        expect(["first_paint", "list", "chat"]).toContain(a.kind);
        expect(typeof a.ms).toBe("number");
      } else {
        const a = args as { verdict: string };
        expect(Object.keys(a)).toEqual(["verdict"]);
        expect(["ask", "allow", "refuse"]).toContain(a.verdict);
      }
    }
    // no chat's id, no request's id and no command's text went with them: the count is of what happened, not of what it was
    expect(JSON.stringify(shell.calls)).not.toMatch(/agent:1|r1|r2|r3/);
  });

  it("writes nothing to the problems log a report sends, nor to the console, whether the shell answers or not", async () => {
    for (const answer of [(c: string) => (c === "measures_read" ? reading : undefined), () => new Error("the shell is gone")]) {
      const out = watchTheConsole();
      const shell = new RecordingShell();
      shell.answer = answer;
      setMeasures(shell);
      await everyCounter();
      expect(recentErrors()).toEqual([]);
      for (const spy of out) expect(spy).not.toHaveBeenCalled();
      vi.restoreAllMocks();
      resetStart();
      resetDial();
    }
  });

  it("lets a failing shell reach no one: no throw, no unhandled rejection that the page's error watch would keep as a problem", async () => {
    const shell = new RecordingShell();
    shell.answer = () => new Error("the shell is gone");
    setMeasures(shell);
    const seen: unknown[] = [];
    const onRejection = (r: unknown) => seen.push(r);
    process.on("unhandledRejection", onRejection);
    try {
      expect(() => tell((h) => h.mark("list", 1))).not.toThrow();
      expect(() => tell((h) => h.ask("allow"))).not.toThrow();
      await new Promise((r) => setTimeout(r, 10));
    } finally {
      process.off("unhandledRejection", onRejection);
    }
    expect(seen).toEqual([]);
  });
});

// A test that reads the code: something a person adds later that opens a connection, starts a program or names a chat is caught here
// before it is a release. Comments are not code, so they are not read.
describe("the page's counters hold nothing that could reach out", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const code = readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^testkit\./.test(f))
    .map((f) => ({ f, text: readFileSync(`${dir}/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1") }));

  it("is the files this item added, and only them", () => {
    expect(code.map((c) => c.f).sort()).toEqual(["dial.ts", "shell.ts", "start.ts"]);
  });

  it("names no way of making a request, opening a program or a page, or beaconing", () => {
    const words = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|Image|RTCPeerConnection|Worker|SharedWorker|ServiceWorker|importScripts|postMessage|BroadcastChannel)\b|https?:\/\/|plugin-http|plugin-shell|plugin-opener|plugin-fs|openUrl|window\.open|new Function|\beval\(/;
    for (const { f, text } of code) expect([f, words.exec(text)?.[0]]).toEqual([f, undefined]);
  });

  it("imports only the shell's bridge and its own files", () => {
    const allowed = /^(\.\/(shell|start|dial)|\.\.\/lib\/tauri|@tauri-apps\/api\/core)$/;
    for (const { f, text } of code) {
      const specs = [...text.matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map((m) => m[1]!);
      for (const s of specs) expect([f, s, allowed.test(s)]).toEqual([f, s, true]);
    }
  });

  it("gives the shell only commands of its own, named measures_*", () => {
    const shell = code.find((c) => c.f === "shell.ts")!.text;
    const commands = [...shell.matchAll(/invoke\(\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(commands.sort()).toEqual(["measures_ask", "measures_mark", "measures_read"]);
  });
});

// The other half of the phone's report: which code gathers it. A call of `gather` anywhere in the remote code that asks for the
// counters would send them to a paired phone, so none may name them, and the call that makes the phone's report must still be there.
describe("the report a paired phone is sent is gathered without the counters", () => {
  const remote = fileURLToPath(new URL("../remote", import.meta.url));
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const calls = walk(remote)
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\/testkit\//.test(f))
    .flatMap((f) => {
      const text = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      return [...text.matchAll(/\bgather\(([^)]*)\)/g)].map((m) => ({ f: f.slice(remote.length + 1), args: m[1]! }));
    });

  it("still has the call that gathers the phone's report", () => {
    expect(calls.map((c) => c.f)).toContain("state.ts");
  });

  it("names the counters in no call of gather in the remote code", () => {
    for (const c of calls) expect([c.f, /measures/.test(c.args)]).toEqual([c.f, false]);
  });
});
