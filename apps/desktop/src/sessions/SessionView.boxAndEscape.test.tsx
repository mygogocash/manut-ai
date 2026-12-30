// @vitest-environment jsdom
// SessionView coding composer, workspace `@` file mentions, and layered Escape behaviors:
// - Post-turn coding starter renders as an external clickable chip (never ghost placeholder) and hides when chips are carried
// - Coding box upward expansion CSS floor (2 visible lines up to 40vh viewport cap) and centered alignment
// - Context-gated `@` file mention dropdown runs only for lane chats (distinct lane.dir vs cwd), hides secrets,
//   supports Thai/spaced filenames, prefix-gated Enter selection, Shift+Arrow text selection, per-chat reset, and valid ARIA
// - Bubble-phase Escape preserves 1-press owner preview close, 1-press stop while running, and 2-step idle panel close
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDraft } from "../app/drafts";
import { setLang } from "../i18n";
import { carry, noteChip, setCarried, setCarryStorage, type CarryStorage } from "../chat/box/carry";
import { emptyLane } from "../code/lane";
import { loadFiles } from "../code/fileStore";
import { resetOwnerPreviewState, setOwnerPreviewOpen } from "../code/ownerPreviewState";
import { forgetPane, paneState } from "../code/paneState";
import { resetPreviewRuns } from "../code/previewStore";
import { resetTermPreviewState, setTermPreviewOpen } from "../code/termPreviewPane";
import type { SessionRec } from "./agents";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT_DIR = "/Users/dev/projects/sample-app";
const LANE_DIR = "/Users/dev/.manut/lanes/sample-app/demo";

class MemCarry implements CarryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const state = vi.hoisted(() => ({
  suggestion: null as string | null,
  cleared: [] as string[],
  dispatched: [] as unknown[],
  sent: [] as string[],
  composerProps: [] as Record<string, unknown>[],
  codeView: "developer" as "developer" | "owner",
  chatKey: "agent:s1" as string | null,
  laneChat: true,
  runningTurn: false,
  rec: {
    id: "s1",
    agent: "claude",
    openAs: "chat",
    view: "chat",
    status: "running",
    cwd: "/Users/dev/projects/sample-app",
    lane: { name: "kit/demo", base: "main", dir: "/Users/dev/.manut/lanes/sample-app/demo", worktree: "/Users/dev/.manut/lanes/sample-app/demo" },
  } as unknown as SessionRec,
}));

vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  useStore: () => ({
    ui: { session: state.rec.id, theme: "light", panelOpen: false },
    chats: state.chatKey && state.runningTurn ? { [state.chatKey]: { items: [], turn: { id: "t1", status: "working", startedAt: 1, steps: [] } } } : {},
    shops: { current: "ws-1" },
  }),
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
  useSessions: () => ({
    list: [state.rec],
    agents: [{ id: "claude", label: "Claude Code", mode: "chat", path: "/usr/bin/claude" }],
    unseen: {},
    home: "/Users/dev",
    live: {},
    notes: {},
    recent: [],
    models: {},
  }),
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
vi.mock("../code/LanePane", () => ({
  LanePane: () => (
    <aside className="lpane" data-testid="lane-pane">
      <button type="button" data-testid="lane-pane-inner-btn">
        Diff
      </button>
    </aside>
  ),
  ownFolderOf: () => false,
}));
vi.mock("../code/LaneSplitTop", () => ({ LaneSplitTop: () => null }));
vi.mock("../code/LaneStep", () => ({ LaneHeadTags: () => null }));
vi.mock("../code/CodeViewSwitch", () => ({ LaneViewSwitch: () => null }));
vi.mock("../code/SecretNeed", () => ({ SecretNeed: () => null }));
vi.mock("../jobs/HelpersSwitch", () => ({ HelpersSwitch: () => null }));
vi.mock("../jobs/MayReach", () => ({ MayReach: () => null }));
vi.mock("./ForkLaneAction", () => ({ ForkLaneAction: () => null }));
vi.mock("../windows/MovedLane", () => ({ LaneDisplayNote: () => null, MovedLane: () => null, MovedTerminal: () => null, OpenLaneAction: () => null }));

vi.mock("../chat/parts/Composer", () => ({
  Composer: (props: { suggestion?: string | null; onSend: (text: string) => void; bot: { name: string; display_name: string } }) => {
    state.composerProps.push(props);
    const [val, setVal] = useState("");
    const [cmdOpen, setCmdOpen] = useState(false);
    const sendNow = () => {
      const text = val;
      setVal("");
      setDraft(props.bot.name, "");
      props.onSend(text);
    };
    return (
      <div className="cw">
        <div className="composer" data-testid="composer-box">
          {cmdOpen && <div data-testid="command-picker" role="listbox" />}
          <textarea
            data-testid="composer"
            placeholder={props.suggestion || `Message ${props.bot.display_name}`}
            value={val}
            onChange={(e) => {
              setVal(e.target.value);
              setDraft(props.bot.name, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                props.onSend(val);
              }
            }}
          />
          <button type="button" data-testid="send" onClick={sendNow}>
            Send
          </button>
          <button
            type="button"
            data-testid="open-actions"
            onClick={() => setCmdOpen(true)}
          >
            Actions
          </button>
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
    setCarryStorage(new MemCarry());
    state.suggestion = null;
    state.cleared = [];
    state.dispatched = [];
    state.sent = [];
    state.composerProps = [];
    state.codeView = "developer";
    state.chatKey = "agent:s1";
    state.laneChat = true;
    state.runningTurn = false;
    state.rec = {
      id: "s1",
      agent: "claude",
      openAs: "chat",
      view: "chat",
      status: "running",
      cwd: PROJECT_DIR,
      lane: { name: "kit/demo", base: "main", dir: LANE_DIR, worktree: LANE_DIR },
    } as unknown as SessionRec;
    setDraft("agent:s1", "");
    setCarried("agent:s1", []);
    forgetPane();
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    await loadFiles(LANE_DIR, {
      laneFiles: async () => ({
        paths: ["README.md", "src/app.ts", "src/keys.ts", "src/helper-render.ts", "docs/ราคา 2026.csv", ".env", ".env-local", "../outside.ts"],
        cut: false,
      }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    forgetPane();
    resetOwnerPreviewState();
    resetTermPreviewState();
    resetPreviewRuns();
  });

  it("renders coding post-turn follow-up as an external clickable chip instead of ghost placeholder and hides when chips are carried", () => {
    state.suggestion = "Add a regression test for empty input";
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));

      const lastProps = state.composerProps[state.composerProps.length - 1];
      expect(lastProps?.suggestion).toBeUndefined();
      const box = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      expect(box.placeholder).toBe("Message Claude Code");

      const chip = host.querySelector<HTMLButtonElement>('[data-testid="session-follow-up-use"]')!;
      expect(chip).not.toBeNull();
      expect(chip.textContent).toContain("Add a regression test for empty input");

      // Carrying a quote chip hides the follow-up chip just like the composer draft does
      act(() => {
        carry("agent:s1", noteChip("quoted line", "", {})!);
      });
      expect(host.querySelector('[data-testid="session-follow-up-use"]')).toBeNull();

      // Removing carried chip restores the follow-up chip, and clicking fills draft without sending
      act(() => {
        setCarried("agent:s1", []);
      });
      const restored = host.querySelector<HTMLButtonElement>('[data-testid="session-follow-up-use"]')!;
      act(() => restored.click());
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

  it("opens context-gated @ file picker for lane chats (distinct lane.dir vs cwd), gates Enter to prefix or arrow move, and quotes spaced Thai names", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<SessionView />));
      const box = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      act(() => box.focus());

      // Email does not open picker and leaves ARIA 1.2 combobox attributes absent
      act(() => setTextarea(box, "mail user@example.com"));
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();
      expect(box.getAttribute("role")).toBeNull();
      expect(box.getAttribute("aria-expanded")).toBeNull();
      expect(box.getAttribute("aria-controls")).toBeNull();
      expect(box.getAttribute("aria-activedescendant")).toBeNull();

      // Non-prefix fuzzy match (@here -> src/helper-render.ts) does NOT hijack Enter; Enter sends normally
      act(() => setTextarea(box, "ping @here"));
      const fuzzyPicker = host.querySelector('[data-testid="at-file-picker"]');
      expect(fuzzyPicker).not.toBeNull();
      expect(box.getAttribute("role")).toBe("combobox");
      expect(box.getAttribute("aria-expanded")).toBe("true");
      expect(box.getAttribute("aria-controls")).toBe(fuzzyPicker?.id);
      expect(box.getAttribute("aria-activedescendant")).toBeNull();
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(state.sent).toEqual(["ping @here"]);

      // Prefix match (@src/) pre-selects first item and exposes valid ARIA 1.2 combobox attributes; Shift+ArrowDown does not move picker
      state.sent = [];
      act(() => setTextarea(box, "check @src/"));
      const pickerEl = host.querySelector<HTMLElement>('[data-testid="at-file-picker"]')!;
      const optionEls = [...host.querySelectorAll<HTMLElement>('[data-testid="at-file-option"]')];
      const options = optionEls.map((el) => el.dataset.path);
      expect(options).toEqual(["src/app.ts", "src/keys.ts", "src/helper-render.ts"]);
      expect(options).not.toContain(".env");
      expect(options).not.toContain(".env-local");
      expect(options).not.toContain("../outside.ts");
      expect(box.getAttribute("role")).toBe("combobox");
      expect(box.getAttribute("aria-expanded")).toBe("true");
      expect(box.getAttribute("aria-controls")).toBe(pickerEl.id);
      expect(box.getAttribute("aria-activedescendant")).toBe(optionEls[0].id);

      // Shift+ArrowDown is ignored by picker (stays on index 0)
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, cancelable: true }));
      });
      expect(host.querySelectorAll<HTMLElement>('[data-testid="at-file-option"]')[0].getAttribute("aria-selected")).toBe("true");

      // Modified Escape (Ctrl+Escape) does not dismiss the open picker
      const modPickerEsc = new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => {
        box.dispatchEvent(modPickerEsc);
      });
      expect(modPickerEsc.defaultPrevented).toBe(false);
      expect(host.querySelector('[data-testid="at-file-picker"]')).not.toBeNull();

      // Plain ArrowDown moves to index 1 (src/keys.ts), Enter inserts without sending and cleans up ARIA combobox attributes
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      });
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(box.value).toBe("check @src/keys.ts ");
      expect(state.sent).toEqual([]);
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();
      expect(box.getAttribute("role")).toBeNull();
      expect(box.getAttribute("aria-expanded")).toBeNull();
      expect(box.getAttribute("aria-controls")).toBeNull();
      expect(box.getAttribute("aria-activedescendant")).toBeNull();

      // Thai spaced file name inserts quoted
      act(() => setTextarea(box, "ดู @ราคา"));
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(box.value).toBe('ดู @"docs/ราคา 2026.csv" ');

      // Moving focus from textarea to a sibling Composer button (Send / + / menu) closes AtFilePicker immediately
      act(() => {
        box.focus();
        setTextarea(box, "@src/");
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).not.toBeNull();
      const sendBtn = host.querySelector<HTMLButtonElement>('[data-testid="send"]')!;
      act(() => {
        sendBtn.focus();
        sendBtn.click();
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();

      // Programmatic draft clear (e.g. stash or async send) while focused closes AtFilePicker immediately
      act(() => {
        box.focus();
        setTextarea(box, "@src/");
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).not.toBeNull();
      act(() => {
        setDraft("agent:s1", "");
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();

      // If Composer's CommandPicker opens while @src/ is active, AtFilePicker yields instead of hijacking keys
      act(() => {
        box.focus();
        setTextarea(box, "@src/");
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).not.toBeNull();
      const actionsBtn = host.querySelector<HTMLButtonElement>('[data-testid="open-actions"]')!;
      act(() => {
        actionsBtn.focus();
        actionsBtn.click();
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("offers no @ file picker and no error line in a coding chat without a lane folder, and resets picker when switching chats", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      // First open picker in chat s1, then switch to chat s2 in same lane folder -> picker resets cleanly
      act(() => root.render(<SessionView />));
      const box1 = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      act(() => {
        box1.focus();
        setTextarea(box1, "@src/");
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).not.toBeNull();

      state.chatKey = "agent:s2";
      state.rec = { ...state.rec, id: "s2" };
      act(() => root.render(<SessionView />));
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();

      // Now render a coding chat with NO lane (only cwd) -> @ stays plain text, no picker, no error
      state.chatKey = "agent:s3";
      state.laneChat = false;
      state.rec = {
        id: "s3",
        agent: "claude",
        openAs: "chat",
        view: "chat",
        status: "running",
        cwd: PROJECT_DIR,
      } as unknown as SessionRec;
      act(() => root.render(<SessionView />));
      const box3 = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
      act(() => {
        box3.focus();
        setTextarea(box3, "@README");
      });
      expect(host.querySelector('[data-testid="at-file-picker"]')).toBeNull();
      expect(host.querySelector('[data-testid="at-file-failed"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("keeps 1-press owner preview Escape, 1-press running-turn Escape, and 2-step Escape on idle lane-pane and terminal-preview-pane", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      // 1. Owner preview pane still closes in 1 press (matches e2e/lane-owner.spec.ts contract)
      state.codeView = "owner";
      setOwnerPreviewOpen("agent:s1", true);
      act(() => root.render(<SessionView />));
      const ownerStop = host.querySelector<HTMLButtonElement>('[data-testid="owner-preview-close"]')!;
      act(() => ownerStop.focus());
      act(() => {
        ownerStop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="owner-preview-pane"]')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="owner-preview-toggle"]'));

      // 2. Developer lane-pane while a turn is running: Escape bubbles cleanly without being consumed by lane-pane
      state.codeView = "developer";
      state.runningTurn = true;
      act(() => root.render(<SessionView />));
      const innerRunning = host.querySelector<HTMLButtonElement>('[data-testid="lane-pane-inner-btn"]')!;
      act(() => innerRunning.focus());
      const runningEsc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        innerRunning.dispatchEvent(runningEsc);
      });
      expect(runningEsc.defaultPrevented).toBe(false);
      expect(paneState().hidden).toBe(false);

      // 3. Developer lane-pane while idle: Escape #1 focuses panel root, Escape #2 hides pane and restores focus to toggle
      state.runningTurn = false;
      act(() => root.render(<SessionView />));
      const pane = host.querySelector<HTMLElement>('[data-testid="lane-pane"]')!;
      const innerIdle = host.querySelector<HTMLButtonElement>('[data-testid="lane-pane-inner-btn"]')!;
      act(() => innerIdle.focus());
      act(() => {
        innerIdle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(paneState().hidden).toBe(false);
      expect(document.activeElement).toBe(pane);
      act(() => {
        pane.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(paneState().hidden).toBe(true);
      expect(document.activeElement).toBe(host.querySelector('[data-testid="lane-pane-toggle"]'));

      // 4. Terminal preview pane: Escape #1 focuses panel root, Escape #2 closes pane to toggle
      state.chatKey = null;
      state.laneChat = false;
      state.rec = {
        id: "s1",
        agent: "shell",
        openAs: "terminal",
        view: "terminal",
        status: "running",
        cwd: PROJECT_DIR,
        lane: { name: "kit/demo", base: "main", dir: LANE_DIR, worktree: LANE_DIR },
      } as unknown as SessionRec;
      setTermPreviewOpen("term:s1", true);
      act(() => root.render(<SessionView />));
      const termPane = host.querySelector<HTMLElement>('[data-testid="terminal-preview-pane"]')!;
      const termClose = host.querySelector<HTMLButtonElement>('[data-testid="terminal-preview-close"]')!;
      act(() => termClose.focus());
      act(() => {
        termClose.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="terminal-preview-pane"]')).not.toBeNull();
      expect(document.activeElement).toBe(termPane);
      act(() => {
        termPane.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('[data-testid="terminal-preview-pane"]')).toBeNull();
      expect(document.activeElement).toBe(host.querySelector('[data-testid="terminal-preview-toggle"]'));
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("sets a two-visible-line resting floor, 40vh cap, and centered column alignment in sessionBox.css", () => {
    const css = readFileSync(join(__dirname, "sessionBox.css"), "utf8");
    expect(css).toMatch(/\.ss-chat\s+\.composer\s+textarea\s*\{[^}]*min-height:\s*calc\(var\(--lh-box,\s*20px\)\s*\*\s*2/s);
    expect(css).toMatch(/\.ss-chat\s+\.composer\s+textarea\s*\{[^}]*max-height:\s*max\(200px,\s*40vh\)/s);
    expect(css).toMatch(/\.ss-next-prompt\s*\{[^}]*width:\s*min\(var\(--thread-w\),\s*calc\(100%\s*-\s*56px\)\)/s);
    expect(css).toMatch(/\.ss-at-pop\s*\{[^}]*width:\s*min\(var\(--thread-w\),\s*calc\(100%\s*-\s*56px\)\)/s);
  });
});
