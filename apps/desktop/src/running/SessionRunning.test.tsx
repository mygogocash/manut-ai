// What keeps running inside an open session (items 270 and 270b), both chat lanes and terminal sessions: pure props
// rendering with react-dom/server plus component integration tests for `SessionRunning`, `TerminalRunning`, and `TerminalPane`.
// @vitest-environment jsdom
import { act, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { SessionRec } from "../sessions/agents";
import type { RunningState } from "./feed";
import { rowKey, type RunningRow } from "./model";

const NOW = 10_000_000;

const mocks = vi.hoisted(() => {
  const feedListeners = new Set<() => void>();
  const sessionListeners = new Set<() => void>();
  let feedState: RunningState = { supported: true, loaded: true, rows: [], seen: {}, stopping: {}, failed: {} };
  let readers = 0;
  const feed = {
    start: vi.fn(() => {
      readers++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        readers--;
      };
    }),
    subscribe: (fn: () => void) => {
      feedListeners.add(fn);
      return () => {
        feedListeners.delete(fn);
      };
    },
    getState: () => feedState,
    stop: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
  };
  const setFeedState = (next: Partial<RunningState>) => {
    feedState = { ...feedState, ...next };
    for (const fn of [...feedListeners]) fn();
  };
  const resetFeedState = (next?: Partial<RunningState>) => {
    feedState = { supported: true, loaded: true, rows: [], seen: {}, stopping: {}, failed: {}, ...next };
    for (const fn of [...feedListeners]) fn();
  };
  const ptyBySession = new Map<string, number | null>();
  const chatIdBySession = new Map<string, number | null>();
  const sessionByChatKey = new Map<string, { id: string }>();
  const notifySessions = () => {
    for (const fn of [...sessionListeners]) fn();
  };
  let partialSessionsMock: Record<string, unknown> | null = null;
  const defaultSessions = {
    subscribe: (fn: () => void) => {
      sessionListeners.add(fn);
      return () => {
        sessionListeners.delete(fn);
      };
    },
    ptyOf: (id: string) => ptyBySession.get(id) ?? null,
    chatIdOf: (id: string) => chatIdBySession.get(id) ?? null,
    byKey: (key: string) => sessionByChatKey.get(key) ?? null,
    attach: () => () => undefined,
    setLook: () => undefined,
    dropOnTerminal: () => undefined,
    copyLink: () => Promise.resolve(false),
    getState: () => ({ agents: [] }),
  };
  return {
    feed,
    getReaders: () => readers,
    getSessionListenerCount: () => sessionListeners.size,
    resetReaders: () => {
      readers = 0;
    },
    setFeedState,
    resetFeedState,
    ptyBySession,
    chatIdBySession,
    sessionByChatKey,
    notifySessions,
    getSessionsObj: () => partialSessionsMock ?? defaultSessions,
    setPartialSessionsMock: (m: Record<string, unknown> | null) => {
      partialSessionsMock = m;
    },
  };
});

vi.mock("./feed", async (original) => ({
  ...(await original<typeof import("./feed")>()),
  getRunningFeed: () => mocks.feed,
}));

vi.mock("../elsewhere/useNow", () => ({
  useNow: () => NOW,
}));

vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  useStore: () => ({ ui: { session: "s-term", theme: "light", panelOpen: false }, chats: {}, shops: { current: "ws-1" } }),
  getStore: () => ({
    getState: () => ({ ui: { session: "s-term", theme: "light", panelOpen: false }, chats: {}, shops: { current: "ws-1" } }),
    subscribe: () => () => undefined,
  }),
}));

vi.mock("../sessions/sessions", async (original) => ({
  ...(await original<typeof import("../sessions/sessions")>()),
  getSessions: () => mocks.getSessionsObj(),
}));

vi.mock("../windows/termPlacement", () => ({
  useSessionAway: () => false,
  sessionAway: () => false,
  returnSessionTerminal: () => undefined,
}));

vi.mock("../sessions/TermShareCard", () => ({ TermShareCards: () => null }));
vi.mock("../terminal/terms", () => ({ wireFileDrop: () => () => undefined, isWindows: () => false }));
vi.mock("../sessions/splitActions", () => ({ useSplitKeys: () => undefined }));

const { SessionRunning, SessionRunningView, TerminalRunning, sessionItems } = await import("./SessionRunning");
const { TerminalPane } = await import("../sessions/SessionView");

const row = (o: Partial<RunningRow> = {}): RunningRow => ({
  kind: "chat",
  session: 7,
  folder: "/home/you/code/app",
  pid: 100,
  started: NOW - 42 * 60_000,
  argv: ["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "dev"],
  ports: [3000],
  ...o,
});
const state = (rows: RunningRow[], o: Partial<{ stopping: Record<string, number>; failed: Record<string, true> }> = {}) => ({
  rows,
  seen: {},
  stopping: {},
  failed: {},
  ...o,
});

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}

function mount(node: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    rerender: (next: ReactNode) => act(() => root.render(next)),
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

const termRec: SessionRec = {
  id: "s-term",
  agent: "shell",
  view: "terminal",
  status: "running",
  cwd: "/home/you/code/app",
  startedAt: NOW - 60_000,
};

beforeEach(() => {
  mocks.ptyBySession.clear();
  mocks.chatIdBySession.clear();
  mocks.sessionByChatKey.clear();
  mocks.setPartialSessionsMock(null);
  mocks.resetReaders();
  mocks.feed.start.mockClear();
  mocks.feed.stop.mockClear();
  mocks.resetFeedState();
});

afterEach(() => setLang("en"));

describe("a session's own commands", () => {
  it("are the rows of that chat alone: not another chat's, a terminal's with the same number, nor a preview", () => {
    const mine = row({ pid: 1 });
    const rows = [mine, row({ pid: 2, session: 8 }), row({ pid: 3, kind: "pty" }), row({ pid: 4, kind: "preview" })];
    expect(sessionItems(state(rows), "chat", 7, NOW).map((i) => i.row.pid)).toEqual([1]);
  });

  it("are none for a session the shell has no id for", () => {
    expect(sessionItems(state([row()]), "chat", null, NOW)).toEqual([]);
  });

  it("leave out a command that has run under five seconds, as the Code page does", () => {
    expect(sessionItems(state([row({ started: NOW - 1_000 })]), "chat", 7, NOW)).toEqual([]);
  });
});

describe("the view", () => {
  it("draws nothing while the session has no command", () => {
    expect(renderToString(createElement(SessionRunningView, { items: [], onStop: vi.fn() }))).toBe("");
  });

  it("says what runs, for how long and on which port, in each language, with a Stop that names the command", () => {
    const items = sessionItems(state([row()]), "chat", 7, NOW);
    const out = renderToString(createElement(SessionRunningView, { items, onStop: vi.fn() }));
    for (const text of ["Running in this session", "pnpm dev", "42m", "port 3000", "Stop pnpm dev"]) expect(out).toContain(text);
    setLang("ja");
    expect(renderToString(createElement(SessionRunningView, { items, onStop: vi.fn() }))).toContain("このセッションで実行中");
  });

  it("stops the one command that was pressed, once, and says when it would not stop", () => {
    const r = row();
    const onStop = vi.fn();
    const press = (items: ReturnType<typeof sessionItems>) => {
      const stop = drawn(SessionRunningView({ items, onStop })).find((e) => e.props["data-testid"] === "session-running-stop");
      if (!stop) throw new Error("no Stop drawn");
      // the kit's button calls preventDefault while it is busy, so a press carries an event, as a real one does
      (stop.props.onClick as (e: { preventDefault: () => void }) => void)({ preventDefault: () => undefined });
    };
    press(sessionItems(state([r]), "chat", 7, NOW));
    expect(onStop).toHaveBeenCalledExactlyOnceWith(r);
    // while it is stopping, a second press asks nothing more
    press(sessionItems(state([r], { stopping: { [rowKey(r)]: NOW } }), "chat", 7, NOW));
    expect(onStop).toHaveBeenCalledTimes(1);
    const failed = renderToString(createElement(SessionRunningView, { items: sessionItems(state([r], { failed: { [rowKey(r)]: true } }), "chat", 7, NOW), onStop }));
    expect(failed).toContain("Could not stop it. Try again.");
  });
});

describe("SessionRunning (mounted chat lane regression)", () => {
  it("reacts to async chatId attachment, filters strictly to chat rows, and stops via feed.stop", () => {
    mocks.sessionByChatKey.set("agent:s-chat", { id: "s-chat" });
    const chatCmd = row({ kind: "chat", session: 7, pid: 151, started: NOW - 10 * 60_000, ports: [3000] });
    const sameIdPty = row({ kind: "pty", session: 7, pid: 152, argv: ["vite"], ports: [5173] });
    const sameIdPreview = row({ kind: "preview", session: 7, pid: 153, argv: ["pnpm", "preview"], ports: [4173] });
    mocks.resetFeedState({ rows: [chatCmd, sameIdPty, sameIdPreview] });

    const view = mount(<SessionRunning chatKey="agent:s-chat" />);
    try {
      expect(view.host.querySelector('[data-testid="session-running"]')).toBeNull();

      // Async chatId attachment via sessions.subscribe alone (no rerender, no setFeedState).
      mocks.chatIdBySession.set("s-chat", 7);
      act(() => mocks.notifySessions());

      const commands = [...view.host.querySelectorAll('[data-testid="session-running-command"]')].map((el) => el.textContent);
      expect(commands).toEqual(["pnpm dev"]);
      expect(view.host.textContent).not.toContain("vite");
      expect(view.host.textContent).not.toContain("pnpm preview");

      act(() => view.host.querySelector<HTMLButtonElement>('[data-testid="session-running-stop"]')!.click());
      expect(mocks.feed.stop).toHaveBeenCalledExactlyOnceWith(chatCmd);
    } finally {
      view.unmount();
    }
    expect(mocks.getReaders()).toBe(0);
    expect(mocks.getSessionListenerCount()).toBe(0);
  });
});

describe("TerminalRunning", () => {
  it("renders only the terminal's own pty rows (including detached commands) and excludes other ptys, chats, and previews", () => {
    mocks.ptyBySession.set("s-term", 11);
    const devServer = row({ kind: "pty", session: 11, pid: 201, started: NOW - 42 * 60_000, ports: [3000] });
    // Detached/leaver process reported by running.rs under the same Shell pty session id.
    const leaver = row({
      kind: "pty",
      session: 11,
      pid: 202,
      started: NOW - 15 * 60_000,
      argv: ["python3", "-m", "http.server", "8000"],
      ports: [8000],
    });
    const otherPty = row({ kind: "pty", session: 12, pid: 203, argv: ["vite"], ports: [5173] });
    const sameIdChat = row({ kind: "chat", session: 11, pid: 204, argv: ["sleep", "999"], ports: [] });
    const sameIdPreview = row({ kind: "preview", session: 11, pid: 205, argv: ["pnpm", "preview"], ports: [4173] });
    mocks.resetFeedState({ rows: [devServer, leaver, otherPty, sameIdChat, sameIdPreview] });

    const view = mount(<TerminalRunning sessionId="s-term" />);
    try {
      expect(mocks.feed.start).toHaveBeenCalledTimes(1);
      expect(mocks.getReaders()).toBe(1);
      expect(mocks.getSessionListenerCount()).toBe(1);
      expect(view.host.querySelector('[data-testid="session-running"]')).not.toBeNull();
      const commands = [...view.host.querySelectorAll('[data-testid="session-running-command"]')].map((el) => el.textContent);
      expect(commands).toEqual(["pnpm dev", "python3 -m http.server 8000"]);
      expect(view.host.textContent).not.toContain("vite");
      expect(view.host.textContent).not.toContain("sleep 999");
      expect(view.host.textContent).not.toContain("pnpm preview");
    } finally {
      view.unmount();
    }
    expect(mocks.getReaders()).toBe(0);
    expect(mocks.getSessionListenerCount()).toBe(0);
  });

  it("reacts immediately to async null -> 11 ptyId attachment and 11 -> null reset via sessions.subscribe without rerender or feed change", () => {
    const cmd = row({ kind: "pty", session: 11, pid: 251, started: NOW - 10 * 60_000, ports: [3000] });
    // Feed is already loaded with the matching pty row before hostId attaches.
    mocks.resetFeedState({ loaded: true, supported: true, rows: [cmd] });

    const view = mount(<TerminalRunning sessionId="s-term" />);
    try {
      expect(view.host.querySelector('[data-testid="session-running"]')).toBeNull();

      // Only sessions.subscribe fires: no view.rerender(), no mocks.setFeedState().
      mocks.ptyBySession.set("s-term", 11);
      act(() => mocks.notifySessions());
      expect(view.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("pnpm dev");

      // Reset hostId -> null via sessions.subscribe alone clears the view immediately.
      mocks.ptyBySession.set("s-term", null);
      act(() => mocks.notifySessions());
      expect(view.host.querySelector('[data-testid="session-running"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("renders nothing while the feed has not loaded yet (loaded: false) or when a partial sessions mock lacks ptyOf/subscribe", () => {
    mocks.ptyBySession.set("s-term", 11);
    const cmd = row({ kind: "pty", session: 11, pid: 261, started: NOW - 10 * 60_000, ports: [3000] });
    mocks.resetFeedState({ loaded: false, supported: true, rows: [cmd] });

    const view = mount(<TerminalRunning sessionId="s-term" />);
    try {
      expect(view.host.querySelector('[data-testid="session-running"]')).toBeNull();
      act(() => mocks.setFeedState({ loaded: true }));
      expect(view.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("pnpm dev");
    } finally {
      view.unmount();
    }

    mocks.setPartialSessionsMock({});
    const partialView = mount(<TerminalRunning sessionId="s-term" />);
    try {
      expect(partialView.host.querySelector('[data-testid="session-running"]')).toBeNull();
    } finally {
      partialView.unmount();
    }
  });

  it("switches rows when sessionId prop changes without remounting and refcounts multi-pane mounts independently", () => {
    mocks.ptyBySession.set("s-a", 11);
    mocks.ptyBySession.set("s-b", 12);
    const cmdA = row({ kind: "pty", session: 11, pid: 271, started: NOW - 10 * 60_000, argv: ["pnpm", "dev"], ports: [3000] });
    const cmdB = row({ kind: "pty", session: 12, pid: 272, started: NOW - 10 * 60_000, argv: ["vite"], ports: [5173] });
    mocks.resetFeedState({ rows: [cmdA, cmdB] });

    const single = mount(<TerminalRunning sessionId="s-a" />);
    try {
      expect(single.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("pnpm dev");
      single.rerender(<TerminalRunning sessionId="s-b" />);
      expect(single.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("vite");
    } finally {
      single.unmount();
    }
    expect(mocks.getReaders()).toBe(0);

    // Multi-pane SplitView mount/unmount refcounting: unmounting pane A keeps feed active for pane B.
    const paneA = mount(<TerminalRunning sessionId="s-a" />);
    const paneB = mount(<TerminalRunning sessionId="s-b" />);
    try {
      expect(mocks.getReaders()).toBe(2);
      expect(mocks.getSessionListenerCount()).toBe(2);
      expect(paneA.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("pnpm dev");
      expect(paneB.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("vite");

      paneA.unmount();
      expect(mocks.getReaders()).toBe(1);
      expect(mocks.getSessionListenerCount()).toBe(1);
      expect(paneB.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("vite");

      // Pane B still receives live feed updates while active.
      const cmdB2 = row({ kind: "pty", session: 12, pid: 273, started: NOW - 8 * 60_000, argv: ["vitest", "--watch"], ports: [] });
      act(() => mocks.setFeedState({ rows: [cmdA, cmdB2] }));
      expect(paneB.host.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("vitest --watch");
    } finally {
      paneB.unmount();
    }
    expect(mocks.getReaders()).toBe(0);
    expect(mocks.getSessionListenerCount()).toBe(0);
  });

  it("stops the pressed command via feed.stop once and shows busy and failure states identically to chat lanes", () => {
    mocks.ptyBySession.set("s-term", 11);
    const cmd = row({ kind: "pty", session: 11, pid: 301, started: NOW - 10 * 60_000, ports: [3000] });
    mocks.resetFeedState({ rows: [cmd] });

    const view = mount(<TerminalRunning sessionId="s-term" />);
    try {
      const stopBtn = () => view.host.querySelector<HTMLButtonElement>('[data-testid="session-running-stop"]')!;
      expect(stopBtn()).not.toBeNull();

      act(() => stopBtn().click());
      expect(mocks.feed.stop).toHaveBeenCalledExactlyOnceWith(cmd);

      // Busy state: clicking again while stopping must not trigger a second stop call.
      act(() => mocks.setFeedState({ stopping: { [rowKey(cmd)]: NOW } }));
      expect(stopBtn().getAttribute("aria-busy")).toBe("true");
      expect(stopBtn().getAttribute("aria-disabled")).toBe("true");
      expect(stopBtn().querySelector('.k-face:not([aria-hidden="true"])')?.textContent).toBe("Stopping");
      act(() => stopBtn().click());
      expect(mocks.feed.stop).toHaveBeenCalledTimes(1);

      // Failure state: displays the same retry message and allows stopping again.
      act(() => mocks.setFeedState({ stopping: {}, failed: { [rowKey(cmd)]: true } }));
      expect(view.host.querySelector('[data-testid="session-running-failed"]')?.textContent).toBe("Could not stop it. Try again.");
      expect(stopBtn().getAttribute("aria-busy")).not.toBe("true");
      expect(stopBtn().querySelector('.k-face:not([aria-hidden="true"])')?.textContent).toBe("Stop");
      act(() => stopBtn().click());
      expect(mocks.feed.stop).toHaveBeenCalledTimes(2);
    } finally {
      view.unmount();
    }
    expect(mocks.getReaders()).toBe(0);
    expect(mocks.getSessionListenerCount()).toBe(0);
  });
});

describe("TerminalPane running list", () => {
  it("docks the running list below .term-wrap (never inside it) and renders nothing when ptyId is null, unloaded, unsupported, or empty", () => {
    const cmd = row({ kind: "pty", session: 11, pid: 401, started: NOW - 8 * 60_000, ports: [3000] });
    mocks.resetFeedState({ rows: [cmd] });

    const view = mount(<TerminalPane rec={termRec} />);
    try {
      const term = () => view.host.querySelector('[data-testid="terminal"][data-session="s-term"]');
      const running = () => view.host.querySelector('[data-testid="session-running"]');

      // Starts with ptyId null -> TerminalRunning renders nothing.
      expect(term()).not.toBeNull();
      expect(running()).toBeNull();

      // Async ptyId attachment via sessions.subscribe docks session-running right after .term-wrap (never inside it).
      mocks.ptyBySession.set("s-term", 11);
      act(() => mocks.notifySessions());
      expect(running()).not.toBeNull();
      expect(term()?.querySelector('[data-testid="session-running"]')).toBeNull();
      expect(term()?.nextElementSibling).toBe(running());
      expect(running()?.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("pnpm dev");

      // loaded is false -> renders nothing.
      act(() => mocks.setFeedState({ loaded: false }));
      expect(running()).toBeNull();

      // supported is false -> renders nothing even when loaded with valid ptyId and rows.
      act(() => mocks.setFeedState({ loaded: true, supported: false, rows: [cmd] }));
      expect(running()).toBeNull();

      // supported is true, valid ptyId, zero running commands for this pty -> renders nothing.
      act(() =>
        mocks.setFeedState({
          supported: true,
          rows: [
            row({ kind: "pty", session: 99, pid: 402 }),
            row({ kind: "chat", session: 11, pid: 403 }),
            row({ kind: "preview", session: 11, pid: 404 }),
          ],
        }),
      );
      expect(running()).toBeNull();
    } finally {
      view.unmount();
    }
    expect(mocks.getReaders()).toBe(0);
    expect(mocks.getSessionListenerCount()).toBe(0);
  });
});
