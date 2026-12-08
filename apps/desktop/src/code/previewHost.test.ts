// Where a lane's preview runs (src/code/previewHost.ts): what the desktop asks the shell (the shell's own bridge stood in by a
// function), what it reads of the shell's events, and the browser's fake run, which also lists itself with what keeps running.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockRunningHost } from "../running/host";
import { TauriHost } from "../sessions/host";
import {
  MOCK_PROJECT,
  MOCK_URL,
  MockPreviewHost,
  readAdoptedPreview,
  readEvent,
  readListedPreviews,
  StubbedPreviewHost,
  TauriPreviewHost,
  type MockPreviewCall,
  type PreviewEvent,
  type PreviewShellStub,
} from "./previewHost";
import { findDevUrl } from "@manut/dev-url";
import { START_WAIT_MS } from "./previewRun";

/** The shell's bridge stood in by a function, recording what the page invoked. */
class Bridged extends TauriPreviewHost {
  calls: { cmd: string; args?: Record<string, unknown> }[] = [];
  constructor(private answer: (cmd: string, args?: Record<string, unknown>) => unknown) {
    super();
  }
  protected override async core() {
    class Channel<T> {
      onmessage: (m: T) => void = () => {};
    }
    const invoke = async (cmd: string, args?: Record<string, unknown>) => {
      this.calls.push({ cmd, args });
      const a = this.answer(cmd, args);
      if (a instanceof Error) throw a;
      return a as never;
    };
    return { Channel: Channel as never, invoke: invoke as never };
  }
}

describe("the shell", () => {
  it("is asked for the lane's folder by its path, and its answer is read whole", async () => {
    const h = new Bridged(() => ({ packageJson: "{}", files: ["package.json"], envExample: null }));
    expect(await h.read("/home/you/.manut/lanes/a/b")).toEqual({ packageJson: "{}", files: ["package.json"], envExample: null });
    expect(h.calls).toEqual([{ cmd: "preview_read", args: { cwd: "/home/you/.manut/lanes/a/b" } }]);
    await expect(new Bridged(() => new Error("not_a_lane")).read("/x")).rejects.toThrow("not_a_lane");
    // a shell older than the preview: it cannot run one
    await expect(new Bridged(() => new Error("command preview_read not found")).read("/x")).rejects.toThrow("unsupported");
    await expect(new Bridged(() => "nonsense").read("/x")).rejects.toThrow("unsupported");
  });

  it("is told only the command, the package.json it was chosen from and the secrets, and its events reach the page", async () => {
    let channel: { onmessage: (m: unknown) => void } | null = null;
    const h = new Bridged((cmd, args) => {
      if (cmd === "preview_start") channel = args?.onEvent as never;
      return 4;
    });
    const got: PreviewEvent[] = [];
    const id = await h.start("/lanes/a/b", ["pnpm", "run", "dev"], '{"scripts":{"dev":"vite"}}', [["PROMPTPAY_ID", "0000000000"]], (ev) => got.push(ev));
    expect(id).toBe(4);
    const { onEvent: _ch, ...sent } = h.calls[0].args!;
    expect(h.calls[0].cmd).toBe("preview_start");
    expect(sent).toEqual({ cwd: "/lanes/a/b", argv: ["pnpm", "run", "dev"], package: '{"scripts":{"dev":"vite"}}', env: [["PROMPTPAY_ID", "0000000000"]] });
    channel!.onmessage({ event: "lines", lines: ["ready", 3] });
    channel!.onmessage({ event: "nonsense" });
    channel!.onmessage({ event: "exit", code: 1, stopped: false });
    expect(got).toEqual([
      { event: "lines", lines: ["ready"] },
      { event: "exit", code: 1, stopped: false },
    ]);
    await expect(new Bridged(() => new Error("missing:pnpm")).start("/x", [], "", [], () => {})).rejects.toThrow("missing:pnpm");
  });

  it("stops a preview by its id, and opens an address through its own command", async () => {
    const h = new Bridged((cmd) => (cmd === "preview_stop" ? "gone" : null));
    expect(await h.stop(4)).toBe("gone");
    await h.open("http://localhost:5173/");
    expect(h.calls).toEqual([
      { cmd: "preview_stop", args: { id: 4 } },
      { cmd: "preview_open", args: { url: "http://localhost:5173/" } },
    ]);
    expect(await new Bridged(() => "stopping").stop(4)).toBe("stopping");
    expect(new Bridged(() => null).startWait).toBe(START_WAIT_MS);
  });

  it("reads an end with no code as a signal's, and anything that is not an event as nothing", () => {
    expect(readEvent({ event: "exit", code: null, stopped: true })).toEqual({ event: "exit", code: null, stopped: true });
    expect(readEvent({ event: "exit", code: 1.5 })).toEqual({ event: "exit", code: null, stopped: false });
    for (const bad of [null, "lines", {}, { event: "lines", lines: "x" }, { event: "start" }]) expect(readEvent(bad), JSON.stringify(bad)).toBeNull();
  });

  it("lists and adopts detached previews, passes optional sessionKey on start, and drops malformed payloads", async () => {
    let channel: { onmessage: (m: unknown) => void } | null = null;
    const h = new Bridged((cmd, args) => {
      if (cmd === "preview_list") {
        return [
          { id: 3, folder: "/private/lanes/a/b", matchedFolder: "/lanes/a/b", label: "pnpm run dev", since: 100, sessionKey: "agent:s1", exited: false },
          { id: -1, folder: "/lanes/bad", label: "x", since: 1 },
          "not-an-object",
        ];
      }
      if (cmd === "preview_adopt") {
        // The shell looks the preview up by this id, so a missing or wrong one must fail here as it would there.
        if (args?.id !== 3) throw new Error(`preview_adopt asked for id ${String(args?.id)}`);
        channel = args?.onEvent as never;
        return {
          id: 3,
          folder: "/lanes/a/b",
          label: "pnpm run dev",
          since: 100,
          sessionKey: "agent:s1",
          urlLines: ["Local: http://localhost:5173/"],
          lines: ["ready"],
          exit: null,
        };
      }
      return 9;
    });
    expect(await h.list(["/lanes/a/b"])).toEqual([
      { id: 3, folder: "/private/lanes/a/b", matchedFolder: "/lanes/a/b", label: "pnpm run dev", since: 100, sessionKey: "agent:s1", exited: false },
    ]);
    expect(h.calls[0]).toEqual({ cmd: "preview_list", args: { folders: ["/lanes/a/b"] } });
    const got: PreviewEvent[] = [];
    const adopted = await h.adopt(3, (ev) => got.push(ev));
    expect(adopted).toMatchObject({ id: 3, folder: "/lanes/a/b", urlLines: ["Local: http://localhost:5173/"], exit: null });
    channel!.onmessage({ event: "lines", lines: ["live line"] });
    expect(got).toEqual([{ event: "lines", lines: ["live line"] }]);

    await h.start("/lanes/a/b", ["pnpm", "run", "dev"], "{}", [], () => {}, "term:s2");
    const { onEvent: _ch, ...sent } = h.calls.at(-1)!.args!;
    expect(sent).toMatchObject({ sessionKey: "term:s2" });

    // Older shells without preview_list resolve to an empty list rather than throwing.
    expect(await new Bridged(() => new Error("command preview_list not found")).list()).toEqual([]);
    // A failed read is not "nothing kept": it is thrown so the store can retry.
    await expect(new Bridged(() => new Error("ipc channel closed")).list()).rejects.toThrow("ipc channel closed");
    expect(readListedPreviews("bad")).toEqual([]);
    expect(readAdoptedPreview(null)).toBeNull();
    expect(readAdoptedPreview({ id: 0, folder: "/a", label: "x", since: 1 })).toBeNull();
  });
});

describe("the browser's fake preview", () => {
  type G = { __manutPreviewCalls?: MockPreviewCall[] };
  let g: G;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    g = {};
  });
  afterEach(() => vi.useRealTimers());

  it("holds the canvas's project unless a test says what a folder holds, and records each call", async () => {
    const h = new MockPreviewHost(g);
    expect(await h.read("/lanes/a/b")).toEqual(MOCK_PROJECT);
    h.control.projects["/lanes/a/c"] = { packageJson: null, files: [], envExample: null };
    expect((await h.read("/lanes/a/c")).packageJson).toBeNull();
    h.control.readError = "not_a_lane";
    await expect(h.read("/lanes/a/b")).rejects.toThrow("not_a_lane");
    expect(g.__manutPreviewCalls?.map((c) => c.op)).toEqual(["read", "read", "read"]);
  });

  it("serves: prints a dev server's lines, then its address, and Stop ends it as stopped", async () => {
    const h = new MockPreviewHost(g);
    const got: PreviewEvent[] = [];
    const id = await h.start("/lanes/a/b", ["pnpm", "run", "dev"], "{}", [["PROMPTPAY_ID", "0000000000"]], (ev) => got.push(ev));
    await vi.advanceTimersByTimeAsync(h.control.delay);
    const lines = got.flatMap((e) => (e.event === "lines" ? e.lines : []));
    expect(lines.join("\n")).toContain("http://localhost:");
    expect(g.__manutPreviewCalls?.[0]).toEqual({ op: "start", dir: "/lanes/a/b", argv: ["pnpm", "run", "dev"], env: [["PROMPTPAY_ID", "0000000000"]], id });
    // one per lane, as the shell has it
    await expect(h.start("/lanes/a/b", ["pnpm", "run", "dev"], "{}", [], () => {})).rejects.toThrow("running");
    expect(await h.stop(id)).toBe("stopping");
    await vi.advanceTimersByTimeAsync(200);
    expect(got.at(-1)).toEqual({ event: "exit", code: null, stopped: true });
    expect(await h.stop(id)).toBe("gone");
  });

  it("crashes when told: an error with a key in it, and an end with exit 1 by itself", async () => {
    const h = new MockPreviewHost(g);
    h.control.mode = "crash";
    const got: PreviewEvent[] = [];
    await h.start("/lanes/a/b", ["npm", "run", "start"], "{}", [], (ev) => got.push(ev));
    await vi.advanceTimersByTimeAsync(h.control.delay);
    expect(got.flatMap((e) => (e.event === "lines" ? e.lines : [])).join("\n")).toContain("sk-FAKE");
    expect(got.at(-1)).toEqual({ event: "exit", code: 1, stopped: false });
  });

  it("prints the address a test gives it, as Vite prints one, and lists that port; Vite's own default otherwise", async () => {
    const printed = async (url?: string) => {
      const h = new MockPreviewHost(g);
      if (url) h.control.url = url;
      const got: PreviewEvent[] = [];
      const id = await h.start(`/lanes/a/${url ?? "default"}`, ["pnpm", "run", "dev"], "{}", [], (ev) => got.push(ev));
      await vi.advanceTimersByTimeAsync(h.control.delay);
      // stopped again, so it leaves the page's list of what keeps running as it found it
      await h.stop(id);
      await vi.advanceTimersByTimeAsync(200);
      return got.flatMap((e) => (e.event === "lines" ? e.lines : []));
    };
    expect(MOCK_URL).toBe("http://localhost:5173/");
    expect(findDevUrl(await printed())?.url).toBe(MOCK_URL);
    // the port in bold, as Vite writes it: the app reads the address through the escapes
    const stand = await printed("http://localhost:5373/");
    expect(stand.join("\n")).toContain(`http://localhost:\u001b[1m5373\u001b[22m/`);
    expect(findDevUrl(stand)?.url).toBe("http://localhost:5373/");
    expect(findDevUrl(await printed("http://[::1]:5374/"))?.url).toBe("http://[::1]:5374/");
    // an address of another computer is printed, and never read as where it runs
    expect(findDevUrl(await printed("http://192.168.1.5:5173/"))).toBeNull();
  });

  it("refuses when told, with the shell's word", async () => {
    const h = new MockPreviewHost(g);
    h.control.mode = "refuse:missing:pnpm";
    await expect(h.start("/lanes/a/b", ["pnpm", "run", "dev"], "{}", [], () => {})).rejects.toThrow("missing:pnpm");
  });
});

describe("the fake preview with what keeps running", () => {
  it("lists itself as a preview once it serves, leaves the list when it ends, and its row's Stop stops it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      // the page's own mock of what keeps running, as getRunningHost makes it in a plain browser
      const running = (await import("../running/host")).getRunningHost();
      expect(running).toBeInstanceOf(MockRunningHost);
      // The expect above has just checked it is the MockRunningHost getRunningHost made.
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment
      const list = (running as MockRunningHost).control;
      const h = new MockPreviewHost({});
      const got: PreviewEvent[] = [];
      const id = await h.start("/lanes/a/b", ["pnpm", "run", "dev"], "{}", [], (ev) => got.push(ev));
      expect(list.rows).toEqual([]);
      await vi.advanceTimersByTimeAsync(h.control.delay);
      expect(list.rows).toHaveLength(1);
      expect(list.rows[0]).toMatchObject({ kind: "preview", session: id, folder: "/lanes/a/b", ports: [5173] });
      // as the system holds a pnpm run, which the row shows as `pnpm run dev` (running/model.ts)
      expect(list.rows[0].argv).toEqual(["node", "/usr/local/lib/node_modules/pnpm/bin/pnpm.cjs", "run", "dev"]);
      const row = list.rows[0];
      expect(await running.stop({ kind: "preview", session: row.session, pid: row.pid, started: row.started })).toBe("stopping");
      await vi.advanceTimersByTimeAsync(200);
      expect(got.at(-1)).toEqual({ event: "exit", code: null, stopped: true });
      expect(list.rows).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a stubbed shell", () => {
  /** A test's stand-in for the shell's preview commands, as a Playwright spec puts one in `window.__manutPreviewShell`. */
  const stub = () => {
    const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
    let channel: { onmessage: (m: unknown) => void } | null = null;
    class Channel {
      onmessage: (m: unknown) => void = () => {};
    }
    const shell: PreviewShellStub = {
      Channel,
      invoke: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === "preview_read") return { packageJson: "{}", files: ["package.json"], envExample: null };
        if (cmd === "preview_start") {
          channel = args?.onEvent as never;
          return 7;
        }
        if (cmd === "preview_stop") return "stopping";
        return null;
      },
    };
    return { shell, calls, send: (m: unknown) => channel!.onmessage(m) };
  };

  it("runs the desktop's own host against it: the same commands, arguments and reading of its events", async () => {
    const { shell, calls, send } = stub();
    const h = new StubbedPreviewHost(shell);
    expect(h).toBeInstanceOf(TauriPreviewHost);
    expect(await h.read("/lanes/a/b")).toEqual({ packageJson: "{}", files: ["package.json"], envExample: null });
    const got: PreviewEvent[] = [];
    expect(await h.start("/lanes/a/b", ["pnpm", "run", "dev"], "{}", [], (ev) => got.push(ev))).toBe(7);
    send({ event: "lines", lines: ["Local: http://localhost:5373/", 4] });
    send({ event: "nonsense" });
    expect(got).toEqual([{ event: "lines", lines: ["Local: http://localhost:5373/"] }]);
    expect(await h.stop(7)).toBe("stopping");
    await h.open("http://localhost:5373/");
    expect(calls.map((c) => c.cmd)).toEqual(["preview_read", "preview_start", "preview_stop", "preview_open"]);
    expect(calls[3].args).toEqual({ url: "http://localhost:5373/" });
  });

  it("is used only in a plain browser: inside the desktop app the shell is the real one, whatever a page sets", async () => {
    const g = globalThis as { __manutPreviewShell?: PreviewShellStub; __TAURI_INTERNALS__?: unknown; window?: unknown };
    const hadWindow = "window" in g;
    try {
      vi.resetModules();
      g.window = globalThis;
      g.__manutPreviewShell = stub().shell;
      expect((await import("./previewHost")).getPreviewHost()).toBeInstanceOf((await import("./previewHost")).StubbedPreviewHost);
      vi.resetModules();
      g.__TAURI_INTERNALS__ = {};
      const inApp = await import("./previewHost");
      const host = inApp.getPreviewHost();
      expect(host).toBeInstanceOf(inApp.TauriPreviewHost);
      expect(host).not.toBeInstanceOf(inApp.StubbedPreviewHost);
      vi.resetModules();
      delete g.__TAURI_INTERNALS__;
      delete g.__manutPreviewShell;
      const plain = await import("./previewHost");
      expect(plain.getPreviewHost()).toBeInstanceOf(plain.MockPreviewHost);
    } finally {
      delete g.__TAURI_INTERNALS__;
      delete g.__manutPreviewShell;
      if (!hadWindow) delete g.window;
      vi.resetModules();
    }
  });
});

describe("a page that loads again", () => {
  /** The sessions' host, whose reset the page runs as it loads, over a stand-in shell that refuses the commands it is told to. */
  class Reset extends TauriHost {
    sent: string[] = [];
    constructor(private refuse: string[] = []) {
      super();
    }
    protected override async core() {
      const invoke = async (cmd: string) => {
        this.sent.push(cmd);
        if (this.refuse.includes(cmd)) throw new Error(`command ${cmd} not found`);
        return null;
      };
      return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
    }
  }

  it("stops every preview with the terminals and chats, and a shell older than the preview stops those all the same", async () => {
    const h = new Reset();
    await h.reset();
    expect([...h.sent].sort()).toEqual(["chat_close_all", "preview_close_all", "preview_view_close_all", "session_close_all"]);
    const old = new Reset(["preview_close_all"]);
    await expect(old.reset()).resolves.toBeUndefined();
    expect([...old.sent].sort()).toEqual(["chat_close_all", "preview_close_all", "preview_view_close_all", "session_close_all"]);
  });

  it("closes the window a remote client was looking at, whose views this page's memory no longer names, and a shell older than it stops the rest all the same", async () => {
    const h = new Reset();
    await h.reset();
    expect(h.sent).toContain("preview_view_close_all");
    const old = new Reset(["preview_view_close_all"]);
    await expect(old.reset()).resolves.toBeUndefined();
    expect([...old.sent].sort()).toEqual(["chat_close_all", "preview_close_all", "preview_view_close_all", "session_close_all"]);
  });
});
