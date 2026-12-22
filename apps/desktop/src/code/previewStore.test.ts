// Each lane's preview while the app runs (src/code/previewStore.ts), driven through a host the test stands in for and a clock it moves
// by hand: the folder read before each Start, what the shell is asked to run and with what, the lines and the end it says, Stop, the
// minute's wait for an address, a refusal, one preview per lane, and a lane whose session closes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { portHints } from "../running/portHints";
import type { Need } from "./preview";
import type { AdoptedPreview, ListedPreview, PreviewEvent, PreviewHost } from "./previewHost";
import { TAIL, type PreviewProject } from "./previewRun";
import {
  adoptPreviews,
  applyPreviewPorts,
  cancelPreviewRead,
  chatOfPreview,
  forgetPreview,
  holdPreviewAdoption,
  openPreview,
  previewDisplayRun,
  previewKeyFor,
  previewRecord,
  readPreview,
  releasePreviewAdoptionHold,
  resetPreviewRuns,
  setPreviewTestHooks,
  startPreview,
  stopPreview,
  type PreviewClock,
} from "./previewStore";
import { answerScriptCard, getScriptHost, MockScriptHost, resetScriptCards, scriptCards, setScriptHost, subscribeScriptCards, type ScriptMockGlobals } from "./laneScripts";

const KEY = "agent:s1";
const DIR = "/home/you/.manut/lanes/northlight-portal/promptpay-qr";
const PACKAGE = JSON.stringify({ scripts: { dev: "vite" } });
const SHOP: Need = { name: "PROMPTPAY_ID", kind: "shop_id" };

type Call = { op: string; [k: string]: unknown };

/** A shell the test answers: what each folder holds, how each call goes, and every call it was asked. */
class FakeHost implements PreviewHost {
  startScripts?: PreviewHost["startScripts"];
  readonly kind = "mock" as const;
  startWait = 60_000;
  calls: Call[] = [];
  project: PreviewProject = { packageJson: PACKAGE, files: ["package.json", "pnpm-lock.yaml"], envExample: "STRIPE_SECRET_KEY=sk_test_x\nPORT=3000\n" };
  readError: string | null = null;
  startError: string | null = null;
  stopAnswer: "stopping" | "gone" | Error = "stopping";
  openError: Error | null = null;
  /** Each start's events go here, and its answer waits until the test lets it go. */
  emit: ((ev: PreviewEvent) => void) | null = null;
  private release: (() => void) | null = null;
  hold = false;
  next = 0;
  async read(dir: string) {
    this.calls.push({ op: "read", dir });
    if (this.readError) throw new Error(this.readError);
    return { ...this.project, files: [...this.project.files] };
  }
  async start(dir: string, argv: string[], packageJson: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void) {
    this.calls.push({ op: "start", dir, argv, packageJson, env });
    if (this.hold) await new Promise<void>((r) => (this.release = r));
    if (this.startError) throw new Error(this.startError);
    this.emit = onEvent;
    return ++this.next;
  }
  letGo() {
    this.release?.();
  }
  async stop(id: number) {
    this.calls.push({ op: "stop", id });
    if (this.stopAnswer instanceof Error) throw this.stopAnswer;
    return this.stopAnswer;
  }
  async open(url: string) {
    this.calls.push({ op: "open", url });
    if (this.openError) throw this.openError;
  }
  ops() {
    return this.calls.map((c) => c.op);
  }
}

/** A clock moved by hand, with the timers it holds. */
class Clock implements PreviewClock {
  at = 1_000;
  timers: { at: number; fn: () => void; gone: boolean }[] = [];
  now = () => this.at;
  setTimer = (fn: () => void, ms: number) => {
    const t = { at: this.at + ms, fn, gone: false };
    this.timers.push(t);
    return t;
  };
  clearTimer = (t: unknown) => {
    (t as { gone: boolean }).gone = true;
  };
  move(ms: number) {
    this.at += ms;
    for (const t of this.timers) if (!t.gone && t.at <= this.at) {
      t.gone = true;
      t.fn();
    }
  }
  live() {
    return this.timers.filter((t) => !t.gone).length;
  }
}

let host: FakeHost;
let clock: Clock;
const run = () => previewRecord(KEY).run;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  host = new FakeHost();
  clock = new Clock();
  setPreviewTestHooks({ host, clock });
});
afterEach(() => {
  resetScriptCards();
  setScriptHost(null);
  resetPreviewRuns();
  setPreviewTestHooks({ host: null, clock: null });
});

describe("a project's Run list uses the preview's Start and its exact-list card", () => {
  const custom = () => {
    const run = { commands: ["pnpm prepare", "pnpm dev"], hash: "run-one", allowed: false, refused: null };
    const laneScripts = { source: ".manut/lane.json", worktree: DIR, unreadable: false, setup: null, teardown: null, run };
    const globals: ScriptMockGlobals = { __manutMockLaneScripts: { [DIR]: laneScripts } };
    setScriptHost(new MockScriptHost(globals));
    host.project = { packageJson: null, files: [], envExample: null, laneScripts };
    host.startScripts = async (dir, hash, env, onEvent) => {
      host.calls.push({ op: "scripts", dir, hash, env });
      host.emit = onEvent;
      return ++host.next;
    };
    return globals;
  };

  it("shows the full list before Start and starts nothing until Allow, even without package.json", async () => {
    custom();
    await readPreview(KEY, DIR);
    expect(previewRecord(KEY).plan).toMatchObject({ label: "pnpm prepare\n$ pnpm dev", scriptHash: "run-one" });
    const start = startPreview(KEY, DIR, []); await settle();
    expect(host.ops()).not.toContain("scripts");
    answerScriptCard(scriptCards()[0].id, false); await start;
    expect(host.ops()).not.toContain("scripts");
    // an answered Run card goes: the preview says what runs and how it ends
    expect(scriptCards()).toHaveLength(0);
    const allow = startPreview(KEY, DIR, []); await settle();
    answerScriptCard(scriptCards()[scriptCards().length - 1].id, true); await allow;
    expect(host.ops().filter((op) => op === "scripts")).toHaveLength(1);
    expect(host.ops()).not.toContain("start");
    expect(scriptCards()).toHaveLength(0);
  });

  it("an unreadable lane-commands file starts neither the Run list nor the package's own script", async () => {
    const laneScripts = { source: ".manut/lane.json", worktree: DIR, unreadable: true, setup: null, teardown: null, run: null };
    host.project = { packageJson: PACKAGE, files: [], envExample: null, laneScripts };
    host.startScripts = async () => { throw new Error("nothing may start"); };
    await readPreview(KEY, DIR);
    expect(previewRecord(KEY).plan).toEqual({ none: "lane_scripts" });
    await startPreview(KEY, DIR, []);
    expect(host.ops()).not.toContain("start"); expect(host.ops()).not.toContain("scripts");
  });

  it("a list already allowed starts at once with no card of its own, since the preview showed its commands whole", async () => {
    custom();
    await getScriptHost().allow(DIR, "run", "run-one");
    await readPreview(KEY, DIR);
    // not even drawn and taken away again: every change of the cards is looked at
    let drawn = 0;
    const off = subscribeScriptCards(() => { drawn = Math.max(drawn, scriptCards().length); });
    await startPreview(KEY, DIR, []);
    off();
    expect(drawn).toBe(0);
    expect(scriptCards()).toHaveLength(0);
    expect(host.ops().filter((op) => op === "scripts")).toHaveLength(1);
  });

  it("a Run list changed since it was displayed is displayed again and starts nothing", async () => {
    const globals = custom(); await readPreview(KEY, DIR);
    const next = { ...host.project.laneScripts!, run: { ...host.project.laneScripts!.run!, hash: "run-two", commands: ["pnpm changed"] } };
    host.project = { ...host.project, laneScripts: next };
    globals.__manutMockLaneScripts![DIR] = next;
    await startPreview(KEY, DIR, []);
    expect(previewRecord(KEY).plan).toMatchObject({ label: "pnpm changed" });
    expect(host.ops()).not.toContain("scripts"); expect(scriptCards()).toHaveLength(0);
  });
});

describe("reading a lane's folder", () => {
  it("chooses the command from what it holds, and says why when it could not be read", async () => {
    await readPreview(KEY, DIR);
    expect(previewRecord(KEY)).toMatchObject({ dir: DIR, reading: false, plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev" }, readWhy: null });
    host.readError = "not_a_lane";
    await readPreview(KEY, DIR);
    expect(previewRecord(KEY)).toMatchObject({ plan: null, project: null, readWhy: "not_a_lane" });
  });
});

describe("Start", () => {
  it("reads the folder again, then asks the shell to run the chosen command with the samples and nothing else", async () => {
    await startPreview(KEY, DIR, [SHOP]);
    expect(host.ops()).toEqual(["read", "start"]);
    expect(host.calls[1]).toEqual({
      op: "start",
      dir: DIR,
      argv: ["pnpm", "run", "dev"],
      packageJson: PACKAGE,
      // Kit's change reads the shop ID, the folder's .env.example names a Stripe key: both on samples; PORT is left to the project
      env: [
        ["PROMPTPAY_ID", "0000000000"],
        ["STRIPE_SECRET_KEY", "sample-value"],
      ],
    });
    expect(run()).toMatchObject({ phase: "starting", id: 1, label: "pnpm run dev", since: 1_000 });
    expect(chatOfPreview(1)).toBe(KEY);
    expect(chatOfPreview(2)).toBeNull();
  });

  it("requests a new port read immediately when its own output prints Local", async () => {
    await startPreview(KEY, DIR, []);
    const hint = vi.fn();
    const off = portHints.subscribe(hint);
    try {
      host.emit!({ event: "lines", lines: ["Compiling"] });
      expect(hint).not.toHaveBeenCalled();
      host.emit!({ event: "lines", lines: ["Local: http://localhost:3000/"] });
      expect(hint).toHaveBeenCalledTimes(1);
    } finally { off(); }
  });

  it("frames a silent preview only from its own shell id, kind and folder, and drops a vanished listener", async () => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: ["Compiling the first build"] });
    const row = { kind: "preview" as const, session: 1, folder: DIR, ports: [3000], config: null, url: "http://localhost:3000/" };
    for (const other of [{ ...row, kind: "pty" as const }, { ...row, session: 2 }, { ...row, folder: DIR + "-other" }]) {
      applyPreviewPorts([other]);
      expect(previewDisplayRun(previewRecord(KEY)).url).toBeNull();
    }
    applyPreviewPorts([row]);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "running", url: row.url });
    clock.move(host.startWait);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "running", url: row.url });
    await openPreview(KEY);
    expect(host.calls.at(-1)).toEqual({ op: "open", url: row.url });
    applyPreviewPorts([]);
    expect(previewDisplayRun(previewRecord(KEY)).url).toBeNull();
    applyPreviewPorts([row]);
    await stopPreview(KEY);
    expect(previewDisplayRun(previewRecord(KEY)).phase).toBe("stopping");
  });

  it.each([
    "http://192.168.1.5:5173/",
    "http://localhost.evil.example:5173/",
    "http://localhost:65536/",
  ])("never substitutes a listener for the refused printed address %s", async (url) => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: [`Local: \u001b[36m${url}\u001b[39m`] });
    applyPreviewPorts([{ kind: "preview", session: 1, folder: DIR, ports: [5173], config: null, url: "http://localhost:5173/" }]);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "starting", url: null });
    clock.move(host.startWait);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "quiet", url: null });
    await openPreview(KEY);
    expect(host.ops()).toEqual(["read", "start"]);
  });

  it("remembers a refused address after its line leaves the tail, and resets that rule for a new run", async () => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: ["Local: HTTP://192.168.1.5:5173/", ...Array.from({ length: TAIL }, () => "Still compiling")] });
    expect(run().lines).toHaveLength(TAIL);
    expect(run().lines.every(line => line === "Still compiling")).toBe(true);
    const row = { kind: "preview" as const, session: 1, folder: DIR, ports: [5173], config: null, url: "http://localhost:5173/" };
    applyPreviewPorts([row]);
    clock.move(host.startWait);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "quiet", url: null });
    host.emit!({ event: "lines", lines: ["Local: http://localhost:3000/"] });
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "running", url: "http://localhost:3000/" });
    host.emit!({ event: "exit", code: null, stopped: true });
    await startPreview(KEY, DIR, []);
    applyPreviewPorts([{ ...row, session: 2 }]);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "running", url: row.url });
  });

  it("is Running at the address it prints, Open sends that address, and Stop ends it as Stopped", async () => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: ["> vite", "  ➜  Local:   http://localhost:5173/"] });
    expect(run()).toMatchObject({ phase: "running", url: "http://localhost:5173/" });
    expect(clock.live()).toBe(1);
    await openPreview(KEY);
    expect(host.calls.at(-1)).toEqual({ op: "open", url: "http://localhost:5173/" });
    await stopPreview(KEY);
    expect(run().phase).toBe("stopping");
    expect(host.calls.at(-1)).toEqual({ op: "stop", id: 1 });
    host.emit!({ event: "exit", code: null, stopped: true });
    expect(run()).toMatchObject({ phase: "stopped", id: null });
    // the minute's wait went with it
    expect(clock.live()).toBe(0);
    // and nothing more is taken from that run
    host.emit!({ event: "lines", lines: ["late"] });
    expect(run().lines).not.toContain("late");
  });

  it("says when it ended by itself, with its code, and a Start after that is a new run", async () => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: ["Error: Cannot find module 'vite'"] });
    host.emit!({ event: "exit", code: 1, stopped: false });
    expect(run()).toMatchObject({ phase: "ended", code: 1, lines: ["Error: Cannot find module 'vite'"] });
    await startPreview(KEY, DIR, []);
    expect(run()).toMatchObject({ phase: "starting", id: 2, lines: [] });
    expect(host.ops()).toEqual(["read", "start", "read", "start"]);
  });

  it("runs at most one preview per lane: a second Start while one is live asks the shell nothing", async () => {
    await startPreview(KEY, DIR, []);
    await startPreview(KEY, DIR, []);
    expect(host.ops()).toEqual(["read", "start"]);
    // another lane has its own
    await startPreview("agent:s2", "/home/you/.manut/lanes/northlight-portal/invoice-sync", []);
    expect(host.ops()).toEqual(["read", "start", "read", "start"]);
  });

  it("blocks a second concurrent startPreview while the first is awaiting read and clears starting in finally", async () => {
    let releaseRead!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      const origRead = host.read.bind(host);
      host.read = async (dir) => {
        resolve();
        await new Promise<void>((r) => (releaseRead = r));
        return origRead(dir);
      };
    });
    const first = startPreview(KEY, DIR, []);
    expect(previewRecord(KEY).starting).toBe(true);
    await readStarted;
    const second = startPreview(KEY, DIR, []);
    releaseRead();
    await Promise.all([first, second]);
    expect(host.ops()).toEqual(["read", "start"]);
    expect(previewRecord(KEY).starting).toBe(false);
  });

  it("claims as samples only the names the keychain read covered, not one Start's fresh read added", async () => {
    // the pane asked the keychain about no names; the fresh read of .env.example then adds STRIPE_SECRET_KEY, which the shell may
    // still put a saved real value over, so it is not claimed
    await startPreview(KEY, DIR, [], { asked: [], kept: [] });
    expect(previewRecord(KEY).launchSamples?.names).toEqual([]);
    host.emit!({ event: "exit", code: 0, stopped: false });
    // when the read did cover it and found nothing kept, it is a sample
    await startPreview(KEY, DIR, [], { asked: ["STRIPE_SECRET_KEY"], kept: [] });
    expect(previewRecord(KEY).launchSamples?.names).toEqual(["STRIPE_SECRET_KEY"]);
    host.emit!({ event: "exit", code: 0, stopped: false });
    await startPreview(KEY, DIR, [], { asked: ["STRIPE_SECRET_KEY"], kept: ["STRIPE_SECRET_KEY"] });
    expect(previewRecord(KEY).launchSamples?.names).toEqual([]);
  });

  it("starts nothing when the folder has no command, or could not be read", async () => {
    host.project = { ...host.project, packageJson: JSON.stringify({ scripts: { build: "vite build" } }) };
    await startPreview(KEY, DIR, []);
    expect(host.ops()).toEqual(["read"]);
    expect(previewRecord(KEY).plan).toEqual({ none: "no_script" });
    expect(run().phase).toBe("idle");
    host.readError = "not_a_lane";
    await startPreview(KEY, DIR, []);
    expect(host.ops()).toEqual(["read", "read"]);
  });

  it("says Could not start with the shell's word, and reads the folder again when package.json changed under it", async () => {
    host.startError = "missing:pnpm";
    await startPreview(KEY, DIR, []);
    expect(run()).toMatchObject({ phase: "failed", why: "missing:pnpm" });
    expect(clock.live()).toBe(0);
    host.startError = "changed";
    host.project = { ...host.project, packageJson: JSON.stringify({ scripts: { start: "vite" } }) };
    await startPreview(KEY, DIR, []);
    await settle();
    expect(run()).toMatchObject({ phase: "failed", why: "changed" });
    expect(host.ops()).toEqual(["read", "start", "read", "start", "read"]);
    expect(previewRecord(KEY).plan).toEqual({ argv: ["pnpm", "run", "start"], label: "pnpm run start", script: { name: "start", text: "vite" } });
  });

  it("stops saying it is starting after the host's wait with no address, and an address later still counts", async () => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: ["Compiling…"] });
    clock.move(59_999);
    expect(run().phase).toBe("starting");
    clock.move(1);
    expect(run().phase).toBe("quiet");
    host.emit!({ event: "lines", lines: ["Local: http://localhost:3000"] });
    expect(run()).toMatchObject({ phase: "running", url: "http://localhost:3000/" });
    // a host can make the wait shorter (a test's mock)
    resetPreviewRuns();
    host.startWait = 500;
    await startPreview(KEY, DIR, []);
    clock.move(500);
    expect(run().phase).toBe("quiet");
  });
});

describe("Stop", () => {
  it("pressed before the shell answered the start, stops it as soon as it does", async () => {
    host.hold = true;
    const started = startPreview(KEY, DIR, []);
    await settle();
    expect(run()).toMatchObject({ phase: "starting", id: null });
    await stopPreview(KEY);
    expect(run().phase).toBe("stopping");
    expect(host.ops()).toEqual(["read", "start"]);
    host.letGo();
    await started;
    await settle();
    expect(host.calls.at(-1)).toEqual({ op: "stop", id: 1 });
    host.emit!({ event: "exit", code: null, stopped: true });
    expect(run().phase).toBe("stopped");
  });

  it("that the shell answers gone says Stopped, since the run's own end may never come", async () => {
    await startPreview(KEY, DIR, []);
    host.stopAnswer = "gone";
    await stopPreview(KEY);
    expect(run().phase).toBe("stopped");
  });

  it("that the shell does not answer leaves the run as it was, so Stop can be pressed again", async () => {
    await startPreview(KEY, DIR, []);
    host.emit!({ event: "lines", lines: ["Local: http://localhost:5173/"] });
    host.stopAnswer = new Error("no shell");
    await stopPreview(KEY);
    expect(run().phase).toBe("running");
  });
});

describe("Open", () => {
  it("is nothing until there is an address, and says when the browser could not be reached", async () => {
    await startPreview(KEY, DIR, []);
    await openPreview(KEY);
    expect(host.ops()).not.toContain("open");
    host.emit!({ event: "lines", lines: ["Local: http://localhost:5173/"] });
    host.openError = new Error("no browser");
    await openPreview(KEY);
    expect(previewRecord(KEY).openFailed).toBe(true);
    // once it has stopped, its old address is opened no more: nothing listens there
    host.openError = null;
    await stopPreview(KEY);
    host.emit!({ event: "exit", code: null, stopped: true });
    expect(run().url).toBe("http://localhost:5173/");
    const asked = host.ops().filter((o) => o === "open").length;
    await openPreview(KEY);
    expect(host.ops().filter((o) => o === "open").length).toBe(asked);
  });
});

describe("a lane whose session closes", () => {
  it("stops its preview and forgets it", async () => {
    await startPreview(KEY, DIR, []);
    forgetPreview(KEY);
    expect(host.calls.at(-1)).toEqual({ op: "stop", id: 1 });
    expect(run().phase).toBe("idle");
    expect(chatOfPreview(1)).toBeNull();
    expect(clock.live()).toBe(0);
  });

  it("stops a preview the shell was still starting, as soon as it answers, so none runs unseen", async () => {
    host.hold = true;
    const started = startPreview(KEY, DIR, []);
    await settle();
    forgetPreview(KEY);
    host.letGo();
    await started;
    await settle();
    expect(host.calls.at(-1)).toEqual({ op: "stop", id: 1 });
    expect(run().phase).toBe("idle");
  });

  it("asks nothing when it had no preview", () => {
    forgetPreview("agent:none");
    expect(host.calls).toEqual([]);
  });
});

describe("re-adopting shell-owned previews across a reload (item 269b)", () => {
  it("retries a failed listing within a bound and adopts once it answers", async () => {
    let tries = 0;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => {
        if (++tries < 3) throw new Error("ipc closed");
        return [{ id: 41, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }];
      },
      adopt: async (id): Promise<AdoptedPreview> => ({ id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    expect(tries).toBe(3);
    expect(run()).toMatchObject({ id: 41 });
  });

  it("keeps a listing that failed every attempt as unknown and asks again before Start launches", async () => {
    let fail = true;
    let lists = 0;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => {
        lists++;
        if (fail) throw new Error("ipc closed");
        return [{ id: 42, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }];
      },
      adopt: async (id): Promise<AdoptedPreview> => ({ id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    expect(lists).toBe(3);
    expect(run().phase).toBe("idle");
    fail = false;
    await startPreview(KEY, DIR, []);
    expect(lists).toBe(4);
    expect(run()).toMatchObject({ id: 42 });
    expect(host.calls.filter((c) => c.op === "start")).toEqual([]);
  });

  it("does not launch when the listing is still unconfirmed at Start, and says it could not confirm", async () => {
    let lists = 0;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => {
        lists++;
        throw new Error("ipc closed");
      },
      adopt: async (id): Promise<AdoptedPreview> => ({ id, folder: DIR, label: "x", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await startPreview(KEY, DIR, []);
    expect(lists).toBe(6);
    expect(host.calls.filter((c) => c.op === "start")).toEqual([]);
    expect(run()).toMatchObject({ phase: "failed", why: "unconfirmed" });
  });

  it("keeps an orphan whose stop failed as unknown, and lists again before Start or another stop", async () => {
    let lists = 0;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => {
        lists++;
        return [{ id: 77, folder: "/home/you/.manut/lanes/other", label: "pnpm run dev", since: 1_000, sessionKey: "agent:other", exited: false }];
      },
      adopt: async (id): Promise<AdoptedPreview> => ({ id, folder: DIR, label: "x", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    host.stopAnswer = new Error("ipc closed");
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([{ op: "stop", id: 77 }]);
    host.stopAnswer = "stopping";
    await startPreview(KEY, DIR, []);
    // Start asked the shell again, so the orphan is stopped once more and the listing is confirmed before it launches.
    expect(lists).toBe(2);
    expect(host.calls.filter((c) => c.op === "stop")).toHaveLength(2);
    expect(host.calls.filter((c) => c.op === "start")).toHaveLength(1);
  });

  it("buffers live events arriving before adopt resolves, stops orphans, and keeps stale or attached previews untouched", async () => {
    const listed: ListedPreview[] = [
      { id: 21, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false },
      { id: 22, folder: "/home/you/.manut/lanes/shop/orphan", label: "pnpm run dev", since: 1_000, sessionKey: "agent:s9", exited: false },
      { id: 23, folder: "/home/you/.manut/lanes/shop/stale", label: "pnpm run dev", since: 1_000, sessionKey: "agent:s2", exited: false },
    ];
    let releaseAdopt!: () => void;
    let adoptEmit: ((ev: PreviewEvent) => void) | null = null;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => listed,
      adopt: async (id, onEvent): Promise<AdoptedPreview> => {
        if (id === 23) throw new Error("stale");
        adoptEmit = onEvent;
        await new Promise<void>((r) => (releaseAdopt = r));
        return {
          id,
          folder: DIR,
          label: "pnpm run dev",
          since: 1_000,
          sessionKey: KEY,
          urlLines: ["  Local:   http://localhost:5173/"],
          lines: ["initial line"],
          exit: null,
        };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const lanes = [
      { key: KEY, dir: DIR },
      { key: "agent:s2", dir: "/home/you/.manut/lanes/shop/stale" },
    ];
    const p = adoptPreviews(() => lanes);
    await settle();
    // A live line arriving before adopt resolves is buffered and delivered after the snapshot, never dropped.
    adoptEmit!({ event: "lines", lines: ["arrived mid-adopt"] });
    releaseAdopt();
    await p;
    expect(run()).toMatchObject({ phase: "running", id: 21, url: "http://localhost:5173/" });
    expect(run().lines).toEqual(["initial line", "arrived mid-adopt"]);
    // Orphan id 22 was stopped; stale id 23 was NOT stopped because a newer page load owns it.
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([{ op: "stop", id: 22 }]);
    expect(previewKeyFor("s4", null)).toBe("term:s4");
    expect(previewKeyFor("s4", "agent:s4")).toBe("agent:s4");
  });

  it("stops an adopted preview immediately if its lane closed while adopt was in flight", async () => {
    let open = true;
    let releaseAdopt!: () => void;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 31, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id) => {
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const p = adoptPreviews(() => (open ? [{ key: KEY, dir: DIR }] : []));
    await settle();
    open = false;
    forgetPreview(KEY);
    releaseAdopt();
    await p;
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([{ op: "stop", id: 31 }]);
    expect(run().phase).toBe("idle");
  });

  it("retains an exit event arriving after the adoption line buffer fills past 500 events", async () => {
    let releaseAdopt!: () => void;
    let adoptEmit: ((ev: PreviewEvent) => void) | null = null;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 41, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id, onEvent) => {
        adoptEmit = onEvent;
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: ["http://localhost:5173/"], lines: ["boot"], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const p = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    for (let i = 0; i < 505; i++) adoptEmit!({ event: "lines", lines: [`flood-${i}`] });
    adoptEmit!({ event: "exit", code: 2, stopped: false });
    releaseAdopt();
    await p;
    expect(run()).toMatchObject({ phase: "ended", code: 2, id: null });
  });

  it("leaves a preview alone when its adoption is refused as attached, the same as stale", async () => {
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 51, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async () => {
        throw new Error("attached");
      },
    };
    setPreviewTestHooks({ host: h, clock });
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([]);
    expect(run().phase).toBe("idle");
  });

  it("makes Start wait for the shell's listing, so it cannot launch beside a preview about to be adopted", async () => {
    let releaseList!: () => void;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => {
        await new Promise<void>((r) => (releaseList = r));
        return [{ id: 61, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }];
      },
      adopt: async (id) => ({ id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: ["http://localhost:5173/"], lines: [], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    const adopting = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    const started = startPreview(KEY, DIR, []);
    await settle();
    // The listing is still pending, so Start has launched nothing.
    expect(host.ops()).not.toContain("start");
    releaseList();
    await adopting;
    await started;
    expect(host.ops()).not.toContain("start");
    expect(run()).toMatchObject({ phase: "running", id: 61 });
  });

  it("keeps a loopback address printed after a remote one, past a flood of later events", async () => {
    let releaseAdopt!: () => void;
    let adoptEmit: ((ev: PreviewEvent) => void) | null = null;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 71, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id, onEvent) => {
        adoptEmit = onEvent;
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const p = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    adoptEmit!({ event: "lines", lines: ["docs: https://docs.example.com/guide"] });
    adoptEmit!({ event: "lines", lines: ["  Local:   http://localhost:5173/"] });
    for (let i = 0; i < 505; i++) adoptEmit!({ event: "lines", lines: [`flood-${i}`] });
    releaseAdopt();
    await p;
    expect(run()).toMatchObject({ phase: "running", url: "http://localhost:5173/" });
  });

  it("drops only a display read whose own signal was aborted, and a Start's read still completes", async () => {
    const control = new AbortController();
    const shown = readPreview(KEY, DIR, control.signal);
    control.abort();
    expect(await shown).toBeNull();
    expect(previewRecord(KEY).reading).toBe(false);
    expect(previewRecord(KEY).project).toBeNull();
    await startPreview(KEY, DIR, []);
    expect(previewRecord(KEY).project).not.toBeNull();
    expect(host.ops()).toContain("start");
  });

  it("matches symlinked lane folders through matchedFolder returned by preview_list and ports", async () => {
    const symlinkDir = "/var/home/you/.manut/lanes/northlight-portal/promptpay-qr";
    const canonicalDir = "/private/var/home/you/.manut/lanes/northlight-portal/promptpay-qr";
    let listedArg: readonly string[] | undefined;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async (folders) => {
        listedArg = folders;
        return [{ id: 51, folder: canonicalDir, matchedFolder: symlinkDir, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }];
      },
      adopt: async (id) => ({ id, folder: canonicalDir, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: ["ready"], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    await adoptPreviews(() => [{ key: KEY, dir: symlinkDir }]);
    expect(listedArg).toEqual([symlinkDir]);
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([]);
    expect(run()).toMatchObject({ phase: "starting", id: 51 });
    applyPreviewPorts([{ kind: "preview", session: 51, folder: canonicalDir, ports: [5173], config: null, url: "http://localhost:5173/" }]);
    expect(previewDisplayRun(previewRecord(KEY))).toMatchObject({ phase: "running", url: "http://localhost:5173/" });
  });

  it("gates Start behind an in-flight adoption so pressing Start never kills the live preview being adopted", async () => {
    let releaseAdopt!: () => void;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 61, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id) => {
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: ["http://localhost:5173/"], lines: ["boot"], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const adoptingP = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    const startP = startPreview(KEY, DIR, []);
    releaseAdopt();
    await Promise.all([adoptingP, startP]);
    expect(host.calls.filter((c) => c.op === "start")).toEqual([]);
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([]);
    expect(run()).toMatchObject({ phase: "running", id: 61, url: "http://localhost:5173/" });
  });

  it("stops a non-exited preview when adoption is refused with not_a_lane even while the lane stays open", async () => {
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 71, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async () => {
        throw new Error("not_a_lane");
      },
    };
    setPreviewTestHooks({ host: h, clock });
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([{ op: "stop", id: 71 }]);
  });

  it("drops a pending read when the pane closes, with no replacement read to supersede it", async () => {
    let resolveRead!: (p: PreviewProject) => void;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: () => new Promise<PreviewProject>((r) => (resolveRead = r)),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
    };
    setPreviewTestHooks({ host: h, clock });
    const pending = readPreview(KEY, DIR);
    cancelPreviewRead(KEY);
    expect(previewRecord(KEY).reading).toBe(false);
    resolveRead({ packageJson: PACKAGE, files: ["package.json"], envExample: null });
    await expect(pending).resolves.toBeNull();
    expect(previewRecord(KEY).plan).toBeNull();
    expect(previewRecord(KEY).project).toBeNull();
  });

  it("invalidates a stale readPreview response superseded by a newer read", async () => {
    let resolveFirst!: (p: PreviewProject) => void;
    let callCount = 0;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<PreviewProject>((r) => {
            resolveFirst = r;
          });
        }
        return { packageJson: JSON.stringify({ scripts: { dev: "vite" } }), files: ["package.json", "pnpm-lock.yaml"], envExample: null };
      },
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
    };
    setPreviewTestHooks({ host: h, clock });
    const first = readPreview(KEY, DIR);
    const second = readPreview(KEY, DIR);
    await second;
    expect(previewRecord(KEY).plan).toMatchObject({ label: "pnpm run dev" });
    // First (stale, no-script) response resolves late and must not overwrite the newer command.
    resolveFirst({ packageJson: JSON.stringify({ scripts: { build: "vite build" } }), files: ["package.json"], envExample: null });
    await first;
    expect(previewRecord(KEY).plan).toMatchObject({ label: "pnpm run dev" });
  });

  it("keeps the first printed address and the newest lines when the adoption buffer overflows", async () => {
    let releaseAdopt!: () => void;
    let adoptEmit: ((ev: PreviewEvent) => void) | null = null;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 81, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id, onEvent) => {
        adoptEmit = onEvent;
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const p = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    adoptEmit!({ event: "lines", lines: ["  Local:   http://localhost:5173/"] });
    for (let i = 0; i < 600; i++) adoptEmit!({ event: "lines", lines: [`flood-${i}`] });
    releaseAdopt();
    await p;
    expect(run()).toMatchObject({ phase: "running", id: 81, url: "http://localhost:5173/" });
    expect(run().lines.at(-1)).toBe("flood-599");
  });

  it("Start does not read or launch after its session closed while it waited for an adoption", async () => {
    let releaseAdopt!: () => void;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 91, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: true }],
      adopt: async (id) => {
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: { code: 0, stopped: false } };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const adopted = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    const start = startPreview(KEY, DIR, []);
    await settle();
    forgetPreview(KEY);
    releaseAdopt();
    await adopted;
    await start;
    expect(host.ops()).not.toContain("start");
    expect(host.ops()).not.toContain("read");
    expect(previewRecord(KEY).dir).toBe("");
  });

  it("Start waits for an adoption that began during Run approval and launches nothing over it", async () => {
    const run1 = { commands: ["pnpm dev"], hash: "run-one", allowed: false, refused: null };
    const laneScripts = { source: ".manut/lane.json", worktree: DIR, unreadable: false, setup: null, teardown: null, run: run1 };
    setScriptHost(new MockScriptHost({ __manutMockLaneScripts: { [DIR]: laneScripts } }));
    host.project = { packageJson: null, files: [], envExample: null, laneScripts };
    host.startScripts = async (dir, hash, env, onEvent) => {
      host.calls.push({ op: "scripts", dir, hash, env });
      host.emit = onEvent;
      return ++host.next;
    };
    let releaseAdopt!: () => void;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      startScripts: (...a) => host.startScripts!(...a),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 95, folder: DIR, label: "pnpm dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id) => {
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm dev", since: 1_000, sessionKey: KEY, urlLines: ["http://localhost:5173/"], lines: [], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const start = startPreview(KEY, DIR, []);
    await settle();
    // The Run card is open; an adoption begins while the person decides, then they allow.
    const adopted = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    answerScriptCard(scriptCards()[0].id, true);
    await settle();
    releaseAdopt();
    await adopted;
    await start;
    expect(host.ops()).not.toContain("scripts");
    expect(run()).toMatchObject({ phase: "running", id: 95 });
    expect(host.calls.filter((c) => c.op === "stop")).toEqual([]);
  });

  it("keeps at most 500 events while an adoption is in flight: the oldest go, the newest stay", async () => {
    let releaseAdopt!: () => void;
    let adoptEmit: ((ev: PreviewEvent) => void) | null = null;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 82, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id, onEvent) => {
        adoptEmit = onEvent;
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    let hints = 0;
    const off = portHints.subscribe(() => hints++);
    const p = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    // The oldest event holds a port hint and is the first the cap drops; the newest holds one too and stays. The queue is read
    // through what reaches the hint reader on delivery (the displayed log keeps only its own last 200 lines either way).
    adoptEmit!({ event: "lines", lines: ["listening on port 4000"] });
    for (let i = 0; i < 600; i++) adoptEmit!({ event: "lines", lines: [`flood-${i}`] });
    adoptEmit!({ event: "lines", lines: ["listening on port 4001"] });
    releaseAdopt();
    await p;
    off();
    // 601 + 1 events were sent; 500 are kept, so the early hint was dropped: one hint from the late event and one from the adoption itself.
    expect(hints).toBe(2);
    expect(run().lines.at(-1)).toBe("listening on port 4001");
  });

  it("counts an address printed after a line that only holds :// as printed, even when both are evicted from the buffer", async () => {
    let releaseAdopt!: () => void;
    let adoptEmit: ((ev: PreviewEvent) => void) | null = null;
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 83, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id, onEvent) => {
        adoptEmit = onEvent;
        await new Promise<void>((r) => (releaseAdopt = r));
        return { id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: [], lines: [], exit: null };
      },
    };
    setPreviewTestHooks({ host: h, clock });
    const p = adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await settle();
    adoptEmit!({ event: "lines", lines: ["checking :// support"] });
    adoptEmit!({ event: "lines", lines: ["  Network: http://192.168.1.5:5173/"] });
    for (let i = 0; i < 600; i++) adoptEmit!({ event: "lines", lines: [`flood-${i}`] });
    releaseAdopt();
    await p;
    // The server printed an address that is not this computer's, so a listener found later must not stand in for it.
    expect(run().printedAddress).toBe(true);
  });

  it("does not let an older read pass for a newer one after the lane was forgotten and read again", async () => {
    const resolvers: Array<(p: PreviewProject) => void> = [];
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: () => new Promise<PreviewProject>((r) => resolvers.push(r)),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
    };
    setPreviewTestHooks({ host: h, clock });
    const older = readPreview(KEY, DIR);
    forgetPreview(KEY);
    const newer = readPreview(KEY, DIR);
    resolvers[1]({ packageJson: JSON.stringify({ scripts: { dev: "newer" } }), files: ["package.json"], envExample: null });
    await newer;
    // The older read answers last, and a repeated number would let it overwrite the newer project.
    resolvers[0]({ packageJson: JSON.stringify({ scripts: { dev: "older" } }), files: ["package.json"], envExample: null });
    expect(await older).toBeNull();
    expect(previewRecord(KEY).project?.packageJson).toContain("newer");
  });

  it("lets a pane that opens while Start rereads the folder share that read instead of cancelling the Start", async () => {
    const resolvers: Array<(p: PreviewProject) => void> = [];
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: () => new Promise<PreviewProject>((r) => resolvers.push(r)),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
    };
    setPreviewTestHooks({ host: h, clock });
    const started = startPreview(KEY, DIR, []);
    await settle();
    // The pane was closed and reopened: its display read of the same folder must not supersede Start's.
    const display = readPreview(KEY, DIR);
    expect(resolvers).toHaveLength(1);
    resolvers[0]({ packageJson: PACKAGE, files: ["package.json"], envExample: null });
    await Promise.all([started, display]);
    expect(host.ops()).toContain("start");
  });

  it("holds Start while the restored lanes' adoption is still to register, so the retained preview is adopted and not stopped", async () => {
    const h: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: (dir) => host.read(dir),
      start: (dir, argv, pkg, env, onEvent) => host.start(dir, argv, pkg, env, onEvent),
      stop: (id) => host.stop(id),
      open: (url) => host.open(url),
      list: async () => [{ id: 71, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, exited: false }],
      adopt: async (id) => ({ id, folder: DIR, label: "pnpm run dev", since: 1_000, sessionKey: KEY, urlLines: ["http://localhost:5173/"], lines: ["boot"], exit: null }),
    };
    setPreviewTestHooks({ host: h, clock });
    // The session store holds the adoption as it restores the lanes, before the shell is ready to be asked.
    holdPreviewAdoption();
    const started = startPreview(KEY, DIR, []);
    await settle();
    expect(host.ops()).toEqual([]);
    await adoptPreviews(() => [{ key: KEY, dir: DIR }]);
    await started;
    expect(host.ops()).not.toContain("start");
    expect(host.ops()).not.toContain("stop");
    expect(run()).toMatchObject({ phase: "running", id: 71 });
  });

  it("lets Start go on when the hold is released without an adoption", async () => {
    holdPreviewAdoption();
    const started = startPreview(KEY, DIR, []);
    await settle();
    expect(host.ops()).toEqual([]);
    releasePreviewAdoptionHold();
    await started;
    expect(host.ops()).toContain("start");
  });
});
