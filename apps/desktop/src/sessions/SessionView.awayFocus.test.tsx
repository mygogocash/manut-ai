// Integration test verifying focus fallback in SessionView when a terminal-only lane moves to another window
// while its preview pane holds keyboard focus and no other enabled header controls exist (PR #773 CR).
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionRec } from "./agents";
import { emptyLane } from "../code/lane";
import { resetPreviewRuns } from "../code/previewStore";
import { resetOwnerPreviewState, setOwnerPreviewOpen } from "../code/ownerPreviewState";
import { resetTermPreviewState, setTermPreviewOpen } from "../code/termPreviewPane";

const state = vi.hoisted(() => ({
  away: false,
  laneAway: false,
  codeView: "developer" as "developer" | "owner",
  chatKey: null as string | null,
  laneChat: false,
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
  useStore: () => ({ ui: { session: state.rec.id, theme: "light", panelOpen: false }, chats: {}, shops: { current: "ws-1" } }),
  getStore: () => ({ getState: () => ({ ui: { session: state.rec.id, theme: "light", panelOpen: false }, chats: {}, shops: { current: "ws-1" } }), subscribe: () => () => undefined }),
  asksIn: () => [],
  subagentEnded: () => false,
}));

const emptyTurns = { marks: {}, whyNot: {}, busy: {}, notes: {} };
const turnsBook = { subscribe: () => () => undefined, getState: () => emptyTurns };
vi.mock("./sessions", async (original) => ({
  ...(await original<typeof import("./sessions")>()),
  useSessions: () => ({ list: [state.rec], agents: [], unseen: {}, home: "/home/you", live: {}, notes: {}, recent: [], models: {} }),
  getSessions: () => ({
    chatKey: () => state.chatKey,
    taskLaneWaiting: () => false,
    termRun: () => 1,
    hasTerm: () => true,
    attach: () => () => undefined,
    setLook: () => undefined,
    seen: () => undefined,
    dropOnTerminal: () => undefined,
    openInEditor: () => undefined,
    getState: () => ({ agents: [] }),
    turns: turnsBook,
    reachOffered: () => false,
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
  useDisplayState: () => ({ phase: state.laneAway ? "secondary" : "main", laneId: state.laneAway ? state.rec.id : null }),
  useLaneAway: () => state.laneAway,
  useLaneNote: () => null,
}));

vi.mock("../code/codeView", async (original) => ({
  ...(await original<typeof import("../code/codeView")>()),
  useCodeView: () => state.codeView,
  useCodeViewUnkept: () => false,
}));
vi.mock("../code/laneStore", () => ({ useLanesVersion: () => 0, isLaneChat: () => state.laneChat, laneOf: () => emptyLane() }));
vi.mock("./splitState", async (original) => ({
  ...(await original<typeof import("./splitState")>()),
  useSplit: () => ({ groups: [] }),
}));
vi.mock("../palette/places", () => ({ usePlace: () => undefined }));
vi.mock("../tasks/pulls", async (original) => ({
  ...(await original<typeof import("../tasks/pulls")>()),
  usePullsVersion: () => 0,
  useLanePulls: () => ({ open: new Map(), merged: new Set() }),
}));
vi.mock("../code/chatPull", () => ({ useChatPullsVersion: () => 0, chatPullOf: () => undefined }));
vi.mock("../settings/accounts/useAccounts", () => ({ useAccounts: () => ({ accounts: [], active: null }) }));
vi.mock("../chat/suggestion", () => ({ useSuggestion: () => null, clearSuggestion: () => undefined }));
vi.mock("./ContinueMenu", () => ({ AgentContinue: () => null, ContinueLines: () => null, useLaneWait: () => false }));
vi.mock("./TermShareCard", () => ({ TermShareCards: () => null }));
vi.mock("../terminal/terms", () => ({ wireFileDrop: () => () => undefined, isWindows: () => false }));
vi.mock("../chat/parts/Timeline", () => ({ Timeline: () => null }));
vi.mock("../chat/box/Composer", () => ({ Composer: () => null }));

const { SessionView, focusTerminalAwayFallback } = await import("./SessionView");

describe("SessionView away focus fallback on a terminal-only lane", () => {
  beforeEach(() => {
    state.away = false;
    state.laneAway = false;
    state.codeView = "developer";
    state.chatKey = null;
    state.laneChat = false;
    state.rec = {
      id: "s1",
      agent: "shell",
      openAs: "terminal",
      view: "terminal",
      status: "running",
      cwd: "/home/you/.manut/lanes/shop/qr",
      lane: { id: "l1", taskId: "t1", title: "Lane", dir: "/home/you/.manut/lanes/shop/qr", source: "main" },
    } as unknown as SessionRec;
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetOwnerPreviewState();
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

  it("moves focus to the moved chat lane placeholder button when no enabled header button exists", () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <header>
        <div class="head-right" data-testid="head-right">
          <button type="button" data-testid="owner-preview-toggle" disabled>Preview</button>
        </div>
      </header>
      <div data-testid="session-moved">
        <button type="button" data-testid="session-moved-show">Show window</button>
      </div>
    `;
    document.body.appendChild(wrap);
    try {
      const toggle = wrap.querySelector<HTMLButtonElement>('[data-testid="owner-preview-toggle"]')!;
      const showBtn = wrap.querySelector<HTMLButtonElement>('[data-testid="session-moved-show"]')!;
      focusTerminalAwayFallback(toggle);
      expect(document.activeElement).toBe(showBtn);
    } finally {
      wrap.remove();
    }
  });

  it("recovers focus when a Simple-view chat lane moves away while owner-preview-pane holds focus, and does not steal focus after blur outside", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    state.codeView = "owner";
    state.chatKey = "agent:s2";
    state.laneChat = true;
    state.rec = {
      id: "s2",
      agent: "claude",
      openAs: "chat",
      view: "chat",
      status: "running",
      cwd: "/home/you/code/northlight",
      lane: { name: "kit/qr", base: "main", dir: "/home/you/.manut/lanes/northlight/qr", worktree: "/home/you/.manut/lanes/northlight/qr" },
    } as unknown as SessionRec;
    setOwnerPreviewOpen("agent:s2", true);

    const outer = document.createElement("div");
    const outsideBtn = document.createElement("button");
    outsideBtn.type = "button";
    outsideBtn.dataset.testid = "outside-btn";
    const host = document.createElement("div");
    outer.append(outsideBtn, host);
    document.body.appendChild(outer);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));

      // Disable any other header button so fallback must reach the moved chat lane placeholder ([data-testid="session-moved"]).
      for (const b of host.querySelectorAll<HTMLButtonElement>('[data-testid="head-right"] button')) {
        if (b.dataset.testid !== "owner-preview-toggle") b.disabled = true;
      }

      const closeBtn = host.querySelector<HTMLButtonElement>('[data-testid="owner-preview-close"]')!;
      expect(closeBtn).not.toBeNull();
      act(() => closeBtn.focus());
      expect(document.activeElement).toBe(closeBtn);

      state.laneAway = true;
      act(() => root.render(<SessionView />));

      expect(host.querySelector('[data-testid="owner-preview-pane"]')).toBeNull();
      const movedShow = host.querySelector<HTMLButtonElement>('[data-testid="session-moved-show"]')!;
      expect(movedShow).not.toBeNull();
      expect(document.activeElement).toBe(movedShow);

      // Return lane to main, focus inside owner-preview-pane, then blur out to an outside button before away flips again.
      state.laneAway = false;
      act(() => root.render(<SessionView />));
      const closeBtn2 = host.querySelector<HTMLButtonElement>('[data-testid="owner-preview-close"]')!;
      act(() => closeBtn2.focus());
      expect(document.activeElement).toBe(closeBtn2);
      act(() => outsideBtn.focus());
      expect(document.activeElement).toBe(outsideBtn);

      // Even if outsideBtn loses focus (e.g. removed), focusInOwnerPreview was cleared by onBlur so away does NOT steal focus.
      outsideBtn.remove();
      expect(document.activeElement).toBe(document.body);
      state.laneAway = true;
      act(() => root.render(<SessionView />));
      expect(document.activeElement).toBe(document.body);
    } finally {
      act(() => root.unmount());
      outer.remove();
    }
  });
});
