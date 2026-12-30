// What keeps running inside an open session (items 270 and 270b), both chat lanes and terminal sessions: pure props
// rendering with react-dom/server plus component integration tests for `TerminalRunning` and `TerminalPane`.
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
  const listeners = new Set<() => void>();
  let feedState: RunningState = { supported: true, loaded: true, rows: [], seen: {}, stopping: {}, failed: {} };
  const stopFeedStart = vi.fn();
  const feed = {
    start: vi.fn(() => stopFeedStart),
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getState: () => feedState,
    stop: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
  };
  const setFeedState = (next: Partial<RunningState>) => {
    feedState = { ...feedState, ...next };
    for (const fn of [...listeners]) fn();
  };
  const resetFeedState = (next?: Partial<RunningState>) => {
    feedState = { supported: true, loaded: true, rows: [], seen: {}, stopping: {}, failed: {}, ...next };
    for (const fn of [...listeners]) fn();
  };
  const ptyBySession = new Map<string, number | null>();
  return { feed, stopFeedStart, setFeedState, resetFeedState, ptyBySession };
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
  getSessions: () => ({
    ptyOf: (id: string) => mocks.ptyBySession.get(id) ?? null,
    chatIdOf: () => null,
    byKey: () => null,
    attach: () => () => undefined,
    setLook: () => undefined,
    dropOnTerminal: () => undefined,
    copyLink: () => Promise.resolve(false),
    getState: () => ({ agents: [] }),
  }),
}));

vi.mock("../windows/termPlacement", () => ({
  useSessionAway: () => false,
  sessionAway: () => false,
  returnSessionTerminal: () => undefined,
}));

vi.mock("../sessions/TermShareCard", () => ({ TermShareCards: () => null }));
vi.mock("../terminal/terms", () => ({ wireFileDrop: () => () => undefined, isWindows: () => false }));
vi.mock("../sessions/splitActions", () => ({ useSplitKeys: () => undefined }));

const { SessionRunningView, TerminalRunning, sessionItems } = await import("./SessionRunning");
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
  mocks.feed.start.mockClear();
  mocks.stopFeedStart.mockClear();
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

describe("TerminalRunning", () => {
  it("renders only the terminal's own pty rows (including detached commands) and excludes other ptys, chats, and previews", () => {
    mocks.ptyBySession.set("s-term", 11);
    const devServer = row({ kind: "pty", session: 11, pid: 201, started: NOW - 42 * 60_000, ports: [3000] });
    // Detached/leaver process reported by running.rs under the same pty session id.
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
      expect(view.host.querySelector('[data-testid="session-running"]')).not.toBeNull();
      const commands = [...view.host.querySelectorAll('[data-testid="session-running-command"]')].map((el) => el.textContent);
      expect(commands).toEqual(["pnpm dev", "python3 -m http.server 8000"]);
      expect(view.host.textContent).not.toContain("vite");
      expect(view.host.textContent).not.toContain("sleep 999");
      expect(view.host.textContent).not.toContain("pnpm preview");
    } finally {
      view.unmount();
    }
    expect(mocks.stopFeedStart).toHaveBeenCalledTimes(1);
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
  });
});

describe("TerminalPane running list", () => {
  it("shows the terminal's running commands inside TerminalPane and renders nothing when ptyId is null, unsupported, or empty", () => {
    const cmd = row({ kind: "pty", session: 11, pid: 401, started: NOW - 8 * 60_000, ports: [3000] });
    mocks.ptyBySession.set("s-term", 11);
    mocks.resetFeedState({ rows: [cmd] });

    const view = mount(<TerminalPane rec={termRec} />);
    try {
      const term = view.host.querySelector('[data-testid="terminal"][data-session="s-term"]');
      expect(term).not.toBeNull();
      expect(term?.querySelector('[data-testid="session-running"]')).not.toBeNull();
      expect(term?.querySelector('[data-testid="session-running-command"]')?.textContent).toBe("pnpm dev");

      // ptyId is null -> TerminalRunning renders nothing.
      mocks.ptyBySession.set("s-term", null);
      view.rerender(<TerminalPane rec={termRec} />);
      expect(term?.querySelector('[data-testid="session-running"]')).toBeNull();

      // supported is false -> TerminalRunning renders nothing even with a valid ptyId and rows.
      mocks.ptyBySession.set("s-term", 11);
      act(() => mocks.setFeedState({ supported: false, rows: [cmd] }));
      expect(term?.querySelector('[data-testid="session-running"]')).toBeNull();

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
      expect(term?.querySelector('[data-testid="session-running"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });
});
