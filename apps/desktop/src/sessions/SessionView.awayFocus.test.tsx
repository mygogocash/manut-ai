// Integration test verifying focus fallback in SessionView when a terminal-only lane moves to another window
// while its preview pane holds keyboard focus and no other enabled header controls exist (PR #773 CR).
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionRec } from "./agents";
import { resetPreviewRuns } from "../code/previewStore";
import { resetTermPreviewState, setTermPreviewOpen } from "../code/termPreviewPane";

const state = vi.hoisted(() => ({
  away: false,
  rec: {
    id: "s1",
    agent: "shell",
    openAs: "terminal",
    view: "terminal",
    status: "running",
    cwd: "/home/you/.manut/lanes/shop/qr",
    lane: { id: "l1", taskId: "t1", title: "Lane", dir: "/home/you/.manut/lanes/shop/qr", source: "main" },
  } as unknown as SessionRec,
}));

vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  useStore: () => ({ ui: { session: "s1", theme: "light" }, chats: {} }),
  getStore: () => ({ getState: () => ({ ui: { session: "s1", theme: "light" }, chats: {} }), subscribe: () => () => undefined }),
  asksIn: () => [],
  subagentEnded: () => false,
}));

vi.mock("./sessions", () => ({
  useSessions: () => ({ list: [state.rec], agents: [], unseen: {}, home: "/home/you", live: {}, notes: {} }),
  getSessions: () => ({
    chatKey: () => null,
    taskLaneWaiting: () => false,
    termRun: () => 1,
    hasTerm: () => true,
    attach: () => () => undefined,
    setLook: () => undefined,
    seen: () => undefined,
    dropOnTerminal: () => undefined,
    openInEditor: () => undefined,
    getState: () => ({ agents: [] }),
  }),
}));

vi.mock("../windows/termPlacement", () => ({
  useSessionAway: () => state.away,
  sessionAway: () => state.away,
  returnSessionTerminal: () => undefined,
}));

vi.mock("../windows/holder", async (original) => ({
  ...(await original<typeof import("../windows/holder")>()),
  bringLaneForward: vi.fn(),
  bringTerminalForward: vi.fn(),
}));

vi.mock("../windows/displayState", () => ({
  useDisplayState: () => ({ phase: "main", laneId: null }),
  useLaneAway: () => false,
  useLaneNote: () => null,
}));

vi.mock("../code/codeView", () => ({ useCodeView: () => "developer" }));
vi.mock("../code/laneStore", () => ({ useLanesVersion: () => 0, isLaneChat: () => false, laneOf: () => null }));
vi.mock("./splitState", async (original) => ({
  ...(await original<typeof import("./splitState")>()),
  useSplit: () => ({ groups: [] }),
}));
vi.mock("../palette/places", () => ({ usePlace: () => undefined }));
vi.mock("../tasks/pulls", () => ({ usePullsVersion: () => 0 }));
vi.mock("../code/chatPull", () => ({ useChatPullsVersion: () => 0, chatPullOf: () => undefined }));
vi.mock("../settings/accounts/useAccounts", () => ({ useAccounts: () => ({ accounts: [], active: null }) }));
vi.mock("../chat/suggestion", () => ({ useSuggestion: () => null, clearSuggestion: () => undefined }));
vi.mock("./ContinueMenu", () => ({ AgentContinue: () => null, ContinueLines: () => null, useLaneWait: () => false }));
vi.mock("./TermShareCard", () => ({ TermShareCards: () => null }));
vi.mock("../terminal/terms", () => ({ wireFileDrop: () => () => undefined, isWindows: () => false }));

const { SessionView } = await import("./SessionView");

describe("SessionView away focus fallback on a terminal-only lane", () => {
  beforeEach(() => {
    state.away = false;
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetTermPreviewState();
    resetPreviewRuns();
  });

  it("moves focus to the moved-terminal placeholder button when the preview toggle disables and no other header button exists", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setTermPreviewOpen("term:s1", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));

      const headButtons = host.querySelectorAll('[data-testid="head-right"] button');
      expect(headButtons).toHaveLength(1);

      const closeBtn = host.querySelector<HTMLButtonElement>('[data-testid="terminal-preview-close"]')!;
      expect(closeBtn).not.toBeNull();
      act(() => closeBtn.focus());
      expect(document.activeElement).toBe(closeBtn);

      state.away = true;
      act(() => root.render(<SessionView />));

      expect(host.querySelector('[data-testid="terminal-preview-pane"]')).toBeNull();
      const headBtn = host.querySelector<HTMLButtonElement>('[data-testid="terminal-preview-toggle"]')!;
      expect(headBtn.disabled).toBe(true);

      const showWindowBtn = host.querySelector<HTMLButtonElement>('[data-testid="session-terminal-moved-show"]')!;
      expect(showWindowBtn).not.toBeNull();
      expect(document.activeElement).toBe(showWindowBtn);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
