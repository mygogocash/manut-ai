// @vitest-environment jsdom
// SessionView coding composer and layered Escape behaviors:
// - Post-turn coding starter prompt renders as an external clickable chip (never ghost placeholder in textarea)
// - Coding box upward expansion CSS floor (2 visible lines up to 40vh viewport cap)
// - Context-gated `@` file mention dropdown listing strictly safe files inside the opened folder
// - SendMode "cmd" respects plain Enter as newline inside coding chats
// - Layered Escape steps through side panels one layer at a time (inner control -> panel root -> close)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDraft } from "../app/drafts";
import { setLang } from "../i18n";
import { reloadBoxKeys, setSendMode } from "../chat/box/keys";
import { emptyLane } from "../code/lane";
import { loadFiles } from "../code/fileStore";
import { resetOwnerPreviewState, setOwnerPreviewOpen } from "../code/ownerPreviewState";
import { resetPreviewRuns } from "../code/previewStore";
import { resetTermPreviewState, setTermPreviewOpen } from "../code/termPreviewPane";
import type { SessionRec } from "./agents";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WORKSPACE = "/Users/dev/projects/sample-app";

const state = vi.hoisted(() => ({
  suggestion: null as string | null,
  cleared: [] as string[],
  dispatched: [] as unknown[],
  sent: [] as string[],
  composerProps: [] as Record<string, unknown>[],
  codeView: "developer" as "developer" | "owner",
  chatKey: "agent:s1" as string | null,
  laneChat: true,
  rec: {
    id: "s1",
    agent: "claude",
    openAs: "chat",
    view: "chat",
    status: "running",
    cwd: "/Users/dev/projects/sample-app",
    lane: { name: "kit/demo", base: "main", dir: "/Users/dev/projects/sample-app", worktree: "/Users/dev/projects/sample-app" },
  } as unknown as SessionRec,
}));

vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  useStore: () => ({ ui: { session: state.rec.id, theme: "light", panelOpen: false }, chats: {}, shops: { current: "ws-1" } }),
  getStore: () => ({
    getState: () => ({ ui: { session: state.rec.id, theme: "light", panelOpen: false }, chats: {}, shops: { current: "ws-1" } }),
    subscribe: () => () => undefined,
    dispatch: (action: unknown) => state.dispatched.push(action),
  }),
  asksIn: () => [],
  subagentEnded: () => false,
}));

const emptyTurns = { marks: {}, whyNot: {}, busy: {}, notes: {} };
const turnsBook = { subscribe: () => () => undefined, getState: () => emptyTurns };
vi.mock("./sessions", async (original) => ({
  ...(await original<typeof import("./sessions")>()),
  useSessions: () => ({ list: [state.rec], agents: [{ id: "claude", label: "Claude Code", mode: "chat", path: "/usr/bin/claude" }], unseen: {}, home: "/Users/dev", live: {}, notes: {}, recent: [], models: {} }),
  getSessions: () => ({
    chatKey: () => state.chatKey,
    taskLaneWaiting: () => false,
    termRun: () => 1,
    hasTerm: () => true,
    attach: () => () => undefined,
    setLook: () => undefined,
    seen: () => undefined,
    send: (_id: string, text: string) => {
      state.sent.push(text);
    },
    modesFor: () => [],
    skipConfirmed: () => false,
    dropOnTerminal: () => undefined,
    openInEditor: () => undefined,
    getState: () => ({ agents: [] }),
    turns: turnsBook,
    reachOffered: () => false,
  }),
}));

vi.mock("../windows/termPlacement", () => ({
  useSessionAway: () => false,
  sessionAway: () => false,
  returnSessionTerminal: () => undefined,
}));
vi.mock("../windows/displayState", () => ({
  useDisplayState: () => ({ phase: "main", laneId: null }),
  useLaneAway: () => false,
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
vi.mock("../settings/accounts/useAccounts", () => ({ useAccounts: () => ({ groups: [], accounts: [], active: null }) }));
vi.mock("../chat/suggestion", () => ({
  useSuggestion: () => state.suggestion,
  clearSuggestion: (key: string) => {
    state.cleared.push(key);
    state.suggestion = null;
  },
}));
vi.mock("./ContinueMenu", () => ({ AgentContinue: () => null, ContinueLines: () => null, useLaneWait: () => null }));
vi.mock("./TermShareCard", () => ({ TermShareCards: () => null }));
vi.mock("../terminal/terms", () => ({ wireFileDrop: () => () => undefined, isWindows: () => false }));
vi.mock("../chat/parts/Timeline", () => ({ Timeline: () => null }));
vi.mock("../code/LanePane", () => ({ LanePane: () => null, ownFolderOf: () => false }));
vi.mock("../code/LaneSplitTop", () => ({ LaneSplitTop: () => null }));
vi.mock("../code/LaneStep", () => ({ LaneHeadTags: () => null }));
vi.mock("../code/CodeViewSwitch", () => ({ LaneViewSwitch: () => null }));
vi.mock("../code/SecretNeed", () => ({ SecretNeed: () => null }));
vi.mock("../jobs/HelpersSwitch", () => ({ HelpersSwitch: () => null }));
vi.mock("../jobs/MayReach", () => ({ MayReach: () => null }));
vi.mock("./ForkLaneAction", () => ({ ForkLaneAction: () => null }));
vi.mock("../windows/MovedLane", () => ({ LaneDisplayNote: () => null, MovedLane: () => null, MovedTerminal: () => null, OpenLaneAction: () => null }));

// Lightweight Composer stub that faithfully mirrors textarea input, placeholder, and Enter send behavior.
vi.mock("../chat/parts/Composer", () => ({
  Composer: (props: { suggestion?: string | null; onSend: (text: string) => void; bot: { display_name: string } }) => {
    state.composerProps.push(props);
    const [val, setVal] = useState("");
    return (
      <div className="cw">
        <div className="composer" data-testid="composer-box">
          <textarea
            data-testid="composer"
            placeholder={props.suggestion || `Message ${props.bot.display_name}`}
            value={val}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                props.onSend(val);
              }
            }}
          />
        </div>
      </div>
    );
  },
}));

const { SessionView } = await import("./SessionView");

function setTextarea(el: HTMLTextAreaElement, value: string, caret = value.length) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(el, value);
  el.setSelectionRange(caret, caret);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("SessionView coding composer, file mentions, and layered Escape", () => {
  beforeEach(async () => {
    setLang("en");
    state.suggestion = null;
    state.cleared = [];
    state.dispatched = [];
    state.sent = [];
    state.composerProps = [];
    state.codeView = "developer";
    state.chatKey = "agent:s1";
    state.laneChat = true;
    state.rec = {
      id: "s1",
      agent: "claude",
      openAs: "chat",
      view: "chat",
      status: "running",
      cwd: WORKSPACE,
      lane: { name: "kit/demo", base: "main", dir: WORKSPACE, worktree: WORKSPACE },
    } as unknown as SessionRec;
    setDraft("agent:s1", "");
    setSendMode("enter");
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    await loadFiles(WORKSPACE, {
      laneFiles: async () => ({
        paths: ["README.md", "src/app.ts", "src/keys.ts", ".env", ".env.local", "../outside.ts"],
        cut: false,
      }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    reloadBoxKeys();
    resetOwnerPreviewState();
    resetTermPreviewState();
    resetPreviewRuns();
  });

  it("renders coding post-turn follow-up as an external clickable chip instead of textarea ghost placeholder", () => {
    state.suggestion = "Add a regression test for empty input";
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));

      // Composer receives NO ghost suggestion prop; textarea keeps its plain placeholder.
      const lastProps = state.composerProps[state.composerProps.length - 1];
      expect(lastProps?.suggestion).toBeUndefined();
      const box = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      expect(box.placeholder).toBe("Message Claude Code");

      // External clickable chip is shown and populates draft without auto-sending.
      const chip = host.querySelector<HTMLButtonElement>('[data-testid="session-follow-up-use"]')!;
      expect(chip).not.toBeNull();
      expect(chip.textContent).toContain("Add a regression test for empty input");

      act(() => chip.click());
      expect(state.cleared).toEqual(["agent:s1"]);
      expect(state.dispatched).toContainEqual({
        type: "ui.draft",
        bot: "agent:s1",
        text: "Add a regression test for empty input",
      });
      expect(state.sent).toEqual([]);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("opens context-gated @ file picker strictly inside the opened folder, excluding secrets, and inserts @path on Enter", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));
      const box = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      act(() => box.focus());

      // Email does NOT trigger @ file picker
      act(() => setTextarea(box, "mail user@example.com"));
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();

      // Context-gated @ after whitespace opens picker with ONLY safe workspace files
      act(() => setTextarea(box, "check @src/"));
      const picker = host.querySelector('[data-testid="at-file-picker"]');
      expect(picker).not.toBeNull();
      const options = [...host.querySelectorAll<HTMLElement>('[data-testid="at-file-option"]')].map((el) => el.dataset.path);
      expect(options).toEqual(["src/app.ts", "src/keys.ts"]);
      expect(options).not.toContain(".env");
      expect(options).not.toContain(".env.local");
      expect(options).not.toContain("../outside.ts");

      // ArrowDown moves selection to src/keys.ts, Enter inserts `@src/keys.ts ` without sending
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      });
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(box.value).toBe("check @src/keys.ts ");
      expect(state.sent).toEqual([]);
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();

      // Escape dismisses open @ picker without closing anything else
      act(() => setTextarea(box, "@REA"));
      expect(host.querySelector('[data-testid="at-file-picker"]')).not.toBeNull();
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("lets plain Enter insert a newline instead of sending when SendMode is cmd", () => {
    setSendMode("cmd");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));
      const box = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      act(() => {
        box.focus();
        setTextarea(box, "line one");
      });

      const plainEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      act(() => {
        box.dispatchEvent(plainEnter);
      });
      // Not prevented so textarea natively inserts newline, and onSend was NOT invoked.
      expect(plainEnter.defaultPrevented).toBe(false);
      expect(state.sent).toEqual([]);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("steps Escape one layer at a time inside owner-preview-pane: inner control -> panel root -> close to toggle", () => {
    state.codeView = "owner";
    setOwnerPreviewOpen("agent:s1", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));
      const pane = host.querySelector<HTMLElement>('[data-testid="owner-preview-pane"]')!;
      const closeBtn = host.querySelector<HTMLButtonElement>('[data-testid="owner-preview-close"]')!;
      expect(pane).not.toBeNull();
      act(() => closeBtn.focus());
      expect(document.activeElement).toBe(closeBtn);

      // Escape #1: focuses panel root without closing the pane
      act(() => {
        closeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="owner-preview-pane"]')).not.toBeNull();
      expect(document.activeElement).toBe(pane);

      // Escape #2: closes the pane and restores focus to the header toggle
      act(() => {
        pane.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="owner-preview-pane"]')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="owner-preview-toggle"]'));
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("steps Escape one layer at a time inside terminal-preview-pane: inner control -> panel root -> close to toggle", () => {
    state.codeView = "developer";
    state.chatKey = null;
    state.laneChat = false;
    state.rec = {
      id: "s1",
      agent: "shell",
      openAs: "terminal",
      view: "terminal",
      status: "running",
      cwd: WORKSPACE,
      lane: { name: "kit/demo", base: "main", dir: WORKSPACE, worktree: WORKSPACE },
    } as unknown as SessionRec;
    setTermPreviewOpen("term:s1", true);

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));
      const pane = host.querySelector<HTMLElement>('[data-testid="terminal-preview-pane"]')!;
      const closeBtn = host.querySelector<HTMLButtonElement>('[data-testid="terminal-preview-close"]')!;
      expect(pane).not.toBeNull();
      act(() => closeBtn.focus());
      expect(document.activeElement).toBe(closeBtn);

      // Escape #1: focuses panel root without closing the terminal preview pane
      act(() => {
        closeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="terminal-preview-pane"]')).not.toBeNull();
      expect(document.activeElement).toBe(pane);

      // Escape #2: closes the terminal preview pane and restores focus to its header toggle
      act(() => {
        pane.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="terminal-preview-pane"]')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="terminal-preview-toggle"]'));
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("sets a two-visible-line resting floor and 40vh cap on coding chat composers in sessionBox.css", () => {
    const css = readFileSync(join(__dirname, "sessionBox.css"), "utf8");
    expect(css).toMatch(/\.ss-chat\s+\.composer\s+textarea\s*\{[^}]*min-height:\s*calc\(var\(--lh-box,\s*20px\)\s*\*\s*2/s);
    expect(css).toMatch(/\.ss-chat\s+\.composer\s+textarea\s*\{[^}]*max-height:\s*max\(200px,\s*40vh\)/s);
  });
});
