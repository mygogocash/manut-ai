// Reload persistence and re-adoption of lane previews (item 269b): `TauriHost.reset` sends kept lane folders to
// `preview_close_all` only when restored lanes have folders, and `sessions.restore` re-adopts detached previews kept by
// the shell while stopping orphans.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { TauriHost, type SessionHost } from "./host";
import type { PreviewEvent, PreviewHost } from "../code/previewHost";
import { previewRecord, resetPreviewRuns, setPreviewTestHooks } from "../code/previewStore";

class StubTauriHost extends TauriHost {
  sent: [string, unknown][] = [];
  protected override async core() {
    const invoke = async (cmd: string, args?: unknown) => {
      this.sent.push([cmd, args]);
      return null;
    };
    return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}

const LANE_DIR = "/home/you/.manut/lanes/shop/checkout";
const OTHER_DIR = "/home/you/.manut/lanes/shop/closed-lane";

afterEach(() => {
  resetPreviewRuns();
  setPreviewTestHooks({ host: null, clock: null });
});

describe("TauriHost.reset preview keep list", () => {
  it("sends preview_close_all with no args when no lanes are kept, and with keep folders when restored lanes exist", async () => {
    const none = new StubTauriHost();
    await none.reset();
    expect(none.sent.filter(([c]) => c === "preview_close_all")).toEqual([["preview_close_all", undefined]]);

    const some = new StubTauriHost();
    await some.reset([], [], [LANE_DIR]);
    expect(some.sent.filter(([c]) => c === "preview_close_all")).toEqual([["preview_close_all", { keep: [LANE_DIR] }]]);
  });
});

describe("sessions.restore preview adoption", () => {
  it("passes restored lane folders to reset and re-adopts matching live previews while stopping orphans", async () => {
    const resets: unknown[][] = [];
    const stopped: number[] = [];
    let adoptedEmit: ((ev: PreviewEvent) => void) | null = null;
    const previewHost: PreviewHost = {
      kind: "mock",
      startWait: 60_000,
      read: async () => ({ packageJson: JSON.stringify({ scripts: { dev: "vite" } }), files: ["package.json", "pnpm-lock.yaml"], envExample: null }),
      start: async () => 99,
      list: async () => [
        { id: 11, folder: LANE_DIR, label: "pnpm run dev", since: 1_000, sessionKey: "agent:s1", exited: false },
        { id: 12, folder: OTHER_DIR, label: "pnpm run dev", since: 1_000, sessionKey: "agent:s99", exited: false },
      ],
      adopt: async (id, onEvent) => {
        adoptedEmit = onEvent;
        return {
          id,
          folder: LANE_DIR,
          label: "pnpm run dev",
          since: 1_000,
          sessionKey: "agent:s1",
          urlLines: ["  Local:   http://localhost:5173/"],
          lines: ["ready after reload"],
          exit: null,
        };
      },
      stop: async (id) => {
        stopped.push(id);
        return "stopping";
      },
      open: async () => {},
    };
    setPreviewTestHooks({ host: previewHost });

    const bridge: BridgeLike = {
      connect: async () => undefined,
      onAny: () => () => {},
      onStatus: () => () => {},
      request: (async () => ({})) as BridgeLike["request"],
    };
    const store = createStore(bridge);
    const sessionHost = {
      kind: "mock",
      reset: async (...args: unknown[]) => {
        resets.push(args);
      },
      agents: async () => [{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" }],
      home: async () => "/home/you",
      pruneFiles: async () => {},
      historyPrune: async () => {},
    } as unknown as SessionHost;

    const ss = createSessions(sessionHost, () => store);
    ss.restore([
      {
        id: "s1",
        agent: "claude",
        cwd: "/home/you/code/shop",
        startedAt: 100,
        view: "terminal",
        running: false,
        lane: { name: "kit/checkout", base: "main", dir: LANE_DIR, worktree: LANE_DIR },
      },
    ]);
    await vi.waitFor(() => {
      expect(previewRecord("agent:s1").run.phase).toBe("running");
    });
    expect(resets).toEqual([[[], [], [LANE_DIR]]]);
    expect(previewRecord("agent:s1").run).toMatchObject({
      phase: "running",
      id: 11,
      url: "http://localhost:5173/",
      label: "pnpm run dev",
    });
    // The orphaned preview from a lane closed before reload was stopped automatically.
    expect(stopped).toEqual([12]);
    // Subsequent live output continues reaching the adopted preview record.
    adoptedEmit!({ event: "lines", lines: ["HMR update"] });
    expect(previewRecord("agent:s1").run.lines).toContain("HMR update");
  });
});
