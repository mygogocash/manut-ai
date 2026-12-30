// @vitest-environment jsdom
// ThinkingText live elapsed timer, auto-fold lifecycle (preserving explicit manual toggles),
// screen-reader quietness during ticks, and redacted-thinking notice across all five locales.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang, t } from "../../i18n";
import type { BridgeEvent } from "../../lib/protocol";
import { resetCodeView, setCodeView } from "../../code/codeView";
import { initialState, reduce, type ActivityItem, type AppState } from "../../state/store";
import Activity, { MAX_THINK_TRACK, rememberThinkTrack, resetThinkTrack, thinkTrackCount } from "./Activity.slot";
import {
  MAX_THINK_TIMERS,
  parseThinkingText,
  REDACTED_THINKING_MARKER,
  rememberThinkTimer,
  resetThinkTimers,
  ThinkingText,
  thinkTimerCount,
} from "./Work";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_800_000_000_000;
const BOT = "agent:s1";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: ReactNode): HTMLDivElement {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => {
    root!.render(node);
  });
  return host;
}

function unmount() {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
}

function feed(state: AppState, evs: { ev: BridgeEvent; at: number }[]): AppState {
  return evs.reduce((s, step) => reduce(s, { type: "event", ev: step.ev, now: step.at }), state);
}

function activityOf(state: AppState, bot = BOT): ActivityItem {
  const item = state.chats[bot]?.items.find((i): i is ActivityItem => i.kind === "activity");
  if (!item) throw new Error(`missing activity item for ${bot}`);
  return item;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  setLang("en");
  resetCodeView();
  setCodeView("developer");
  resetThinkTrack();
  resetThinkTimers();
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
  setLang("en");
  resetCodeView();
  resetThinkTrack();
  resetThinkTimers();
});

describe("parseThinkingText", () => {
  it("keeps ordinary thinking prose unchanged and unmarked", () => {
    expect(parseThinkingText("  Check `add` and `mul`.  ")).toEqual({
      visible: "Check `add` and `mul`.",
      redacted: false,
    });
  });

  it("extracts redacted-only and mixed thinking without leaking marker bytes", () => {
    expect(parseThinkingText(REDACTED_THINKING_MARKER)).toEqual({
      visible: "",
      redacted: true,
    });
    expect(parseThinkingText(`Step 1.\n${REDACTED_THINKING_MARKER}\nStep 2.`)).toEqual({
      visible: "Step 1.\n\nStep 2.",
      redacted: true,
    });
  });

  it("recognises and strips a truncated trailing redacted marker, trailing spaces, and stray RS chars cleanly", () => {
    const truncated = `Long \u001e reasoning text${REDACTED_THINKING_MARKER.slice(0, 8)}`;
    const parsed = parseThinkingText(truncated);
    expect(parsed).toEqual({ visible: "Long  reasoning text", redacted: true });
    expect(parsed.visible).not.toContain("\u001e");
    expect(parsed.visible).not.toContain("manut:redacted");

    // Trailing whitespace after a truncated sentinel must never leak raw prefix text like "manut:r".
    const padded = "Reasoning.\u001emanut:r   ";
    const parsedPadded = parseThinkingText(padded);
    expect(parsedPadded).toEqual({ visible: "Reasoning.", redacted: true });
    expect(parsedPadded.visible).not.toContain("manut:r");
  });
});

describe("ThinkingText live elapsed timer and accessibility", () => {
  it("ticks live while thinking, keeps screen readers silent on ticks, auto-folds on completion, and cleans up timers", () => {
    const el = mount(<ThinkingText text="Checking `routes.ts`" live startedAt={T0} />);
    const row = el.querySelector('[data-testid="thinking"]')!;
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    const elapsedEl = el.querySelector('[data-testid="thinking-elapsed"]')!;
    const statusEl = el.querySelector('[data-testid="thinking-status"]')!;

    expect(row.getAttribute("data-live")).toBe("true");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector('[data-testid="thinking-text"]')?.textContent).toBe("Checking routes.ts");
    expect(elapsedEl.textContent).toBe("0s");
    // Ticking elapsed counter is hidden from screen readers and has no live region so it never spams every second.
    expect(elapsedEl.getAttribute("aria-hidden")).toBe("true");
    expect(elapsedEl.getAttribute("aria-live")).toBeNull();
    expect(statusEl.getAttribute("role")).toBe("status");
    expect(statusEl.getAttribute("aria-live")).toBe("polite");
    expect(statusEl.textContent).toBe("");

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("3s");
    expect(el.querySelector('[data-testid="thinking-status"]')?.textContent).toBe("");

    // Complete thinking: auto-folds cleanly, freezes final duration, announces once, and drops clock timer.
    mount(<ThinkingText text="Checking `routes.ts`" live={false} startedAt={T0} />);
    expect(el.querySelector('[data-testid="thinking"]')?.getAttribute("data-live")).toBeNull();
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector('[data-testid="thinking-text"]')).toBeNull();
    expect(el.querySelector('[data-testid="thinking-elapsed"]')).toBeNull();
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 3s");
    expect(el.querySelector('[data-testid="thinking-status"]')?.textContent).toBe("Thought for 3s");
    expect(vi.getTimerCount()).toBe(0);

    // Further clock ticks never mutate the frozen duration.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 3s");
  });

  it("cleans up its shared clock subscription on unmount while still live", () => {
    mount(<ThinkingText text="Still thinking" live startedAt={T0} />);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not subscribe to the clock or render when text is whitespace-only", () => {
    const el = mount(<ThinkingText text={"   \n\t  "} live startedAt={T0} />);
    expect(el.querySelector('[data-testid="thinking"]')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("catches up symmetrically on hidden-tab resume and settle without billing hidden pause time", () => {
    const origVis = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      // Initial 2s thinking while hidden with a frozen parent clock (`now={T0}`).
      const el = mount(<ThinkingText text="Hidden part 1" live now={T0} startedAt={T0} />);
      vi.advanceTimersByTime(2_000);
      mount(<ThinkingText text="Hidden part 1" live={false} now={T0} startedAt={T0} />);
      expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 2s");

      // 10s hidden pause (e.g. tool call) must NOT be billed when thinking resumes for 3s while still hidden.
      vi.advanceTimersByTime(10_000);
      mount(<ThinkingText text="Hidden part 2" live now={T0} startedAt={T0} />);
      vi.advanceTimersByTime(3_000);
      mount(<ThinkingText text="Hidden part 2" live={false} now={T0} startedAt={T0} />);
      expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 5s");
    } finally {
      if (origVis) Object.defineProperty(document, "visibilityState", origVis);
      else Reflect.deleteProperty(document, "visibilityState");
    }
  });

  it("returns keyboard focus to the toggle button if auto-fold closes a focused body", () => {
    const el = mount(<ThinkingText text="Long reasoning body" live startedAt={T0} />);
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    const body = el.querySelector<HTMLDivElement>('[data-testid="thinking-text"]')!;
    body.tabIndex = 0;
    act(() => {
      body.focus();
    });
    expect(document.activeElement).toBe(body);

    // Auto-fold unmounts the focused body -> focus moves safely to the toggle button instead of document.body.
    mount(<ThinkingText text="Long reasoning body" live={false} startedAt={T0} />);
    expect(el.querySelector('[data-testid="thinking-text"]')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("starts closed without fabricating a duration when mounted from history", () => {
    const el = mount(<ThinkingText text="Past reasoning" live={false} />);
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Thinking");
    expect(toggle.textContent).not.toContain("Thought for");
    expect(el.querySelector('[data-testid="thinking-text"]')).toBeNull();
    expect(el.querySelector('[data-testid="thinking-status"]')?.textContent).toBe("");

    act(() => {
      toggle.click();
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector('[data-testid="thinking-text"]')?.textContent).toBe("Past reasoning");
  });

  it("preserves an explicit manual open across auto-fold and preserves a manual close while live", () => {
    // 1. Live -> user closes -> stays closed -> user explicitly opens -> completion keeps it open.
    const el = mount(<ThinkingText text="Step by step" live startedAt={T0} />);
    const toggle = () => el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");

    act(() => {
      toggle().click();
    });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");

    // More streaming text while live respects the person's manual close.
    mount(<ThinkingText text="Step by step, part two" live startedAt={T0} />);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");

    // Person explicitly opens it again.
    act(() => {
      toggle().click();
    });
    expect(toggle().getAttribute("aria-expanded")).toBe("true");

    // Thinking finishes -> manual open is preserved!
    mount(<ThinkingText text="Step by step, part two" live={false} startedAt={T0} />);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector('[data-testid="thinking-text"]')?.textContent).toBe("Step by step, part two");
  });
});

describe("Activity integration: auto-fold on answer start, multi-segment timing, and waiting pause", () => {
  it("auto-folds when the answer begins and stays folded through message and turn.end", () => {
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: "Inspecting the file." }, at: T0 + 100 },
    ]);
    const el = mount(<Activity bot={BOT} item={activityOf(s)} live />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("0s");

    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("4s");

    // First answer delta arrives -> auto-folds immediately and freezes thinking time at 4s.
    s = feed(s, [{ ev: { event: "delta", bot: BOT, text: "Here is the answer." }, at: T0 + 4_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 4s");

    // Final message clears turn.streaming briefly before turn.end -> must NOT flicker back open.
    s = feed(s, [{ ev: { event: "message", bot: BOT, id: "m1", text: "Here is the answer." }, at: T0 + 4_500 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");

    // Turn completes -> remains folded with frozen 4s duration and zero active timers.
    s = feed(s, [{ ev: { event: "turn.end", bot: BOT, outcome: "done" }, at: T0 + 5_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live={false} />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 4s");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps thinking open through turn.end if the person explicitly opened it after answer start", () => {
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: "Checking details." }, at: T0 + 100 },
    ]);
    const el = mount(<Activity bot={BOT} item={activityOf(s)} live />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    s = feed(s, [{ ev: { event: "delta", bot: BOT, text: "Answer text" }, at: T0 + 2_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live />);
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    // Person opens thinking while the answer is streaming.
    act(() => {
      toggle.click();
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    // Turn finishes -> stays open because the person explicitly opened it.
    s = feed(s, [{ ev: { event: "turn.end", bot: BOT, outcome: "done" }, at: T0 + 3_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live={false} />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
  });

  it("accumulates only active thinking time across tool calls and pauses while waiting on an approval card", () => {
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: "First thought." }, at: T0 },
    ]);
    const el = mount(<Activity bot={BOT} item={activityOf(s)} live />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("2s");

    // Tool runs for 5 seconds: thinking pauses and folds, tool time is not billed to thinking duration.
    s = feed(s, [{ ev: { event: "tool.start", bot: BOT, tool_id: "t1", name: "read_file", detail: "a.ts" }, at: T0 + 2_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    s = feed(s, [{ ev: { event: "tool.end", bot: BOT, tool_id: "t1", name: "read_file", ok: true, ms: 5_000 }, at: T0 + 7_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live />);

    // More thinking arrives for 3 seconds after the tool finishes -> resumes and totals 5s (2s + 3s).
    s = feed(s, [{ ev: { event: "thinking", bot: BOT, text: " Second thought." }, at: T0 + 7_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("5s");

    // Waiting on an approval pauses thinking too.
    mount(<Activity bot={BOT} item={activityOf(s)} live waiting />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      vi.advanceTimersByTime(4_000);
    });

    s = feed(s, [{ ev: { event: "turn.end", bot: BOT, outcome: "done" }, at: T0 + 14_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live={false} />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 5s");
  });

  it("does not resume thinking or bill wait time after a pre-tool card settles with empty status", () => {
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: "Need to clarify." }, at: T0 },
      { ev: { event: "clarify.request", bot: BOT, request_id: "q1", question: "Which folder?" }, at: T0 + 1_000 },
    ]);
    // Mounted while waiting on the pre-tool ask (steps is empty).
    const el = mount(<Activity bot={BOT} item={activityOf(s)} live waiting />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      vi.advanceTimersByTime(6_000);
    });

    // Answering the clarify card resets t.status to "" (doneWaiting) while steps is still empty.
    s = reduce(s, { type: "clarify.resolved", bot: BOT, request_id: "q1", answer: "docs" });
    mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector('[data-testid="thinking-elapsed"]')).toBeNull();

    // Only when fresh thinking arrives does thinking resume — counting from now, NOT from T0.
    s = feed(s, [{ ev: { event: "thinking", bot: BOT, text: " Using docs." }, at: T0 + 6_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    expect(el.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("0s");
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(el.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("2s");
  });

  it("preserves prior thinking duration and never bills pre-tool wait time across chat switch unmount and remount", () => {
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: "Checking plan." }, at: T0 },
    ]);
    const el1 = mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(el1.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("2s");

    // Pre-tool clarify card arrives at T0 + 2s -> pauses thinking at 2s.
    s = feed(s, [{ ev: { event: "clarify.request", bot: BOT, request_id: "q2", question: "Pick env?" }, at: T0 + 2_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live waiting />);
    expect(el1.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el1.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 2s");

    // Person switches away to another chat (unmounts Activity + ThinkingText) during a long 10s wait.
    unmount();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    // Card is answered (`doneWaiting` resets t.status to "") and person switches back (remounts Activity).
    s = reduce(s, { type: "clarify.resolved", bot: BOT, request_id: "q2", answer: "staging" });
    const el2 = mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 2s");
    expect(el2.querySelector('[data-testid="thinking-elapsed"]')).toBeNull();
    // Switching back to a paused row must not emit a duplicate polite screen-reader announcement.
    expect(el2.querySelector('[data-testid="thinking-status"]')?.textContent).toBe("");

    // Fresh thinking arrives after the wait -> resumes from 2s (NOT 12s!), ticks 3s to 5s, and settles at 5s.
    s = feed(s, [{ ev: { event: "thinking", bot: BOT, text: " Using staging." }, at: T0 + 12_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
    expect(el2.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("2s");
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(el2.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("5s");

    s = feed(s, [{ ev: { event: "delta", bot: BOT, text: "Ready." }, at: T0 + 15_000 }]);
    mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thought for 5s");
  });

  it("banks live thinking on mid-thought chat switch so an off-screen wait is never billed", () => {
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: "Starting analysis." }, at: T0 },
    ]);
    const el1 = mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(el1.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("2s");

    // Person switches chats away while thinking is still live; a wait happens off-screen for 10s.
    unmount();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    s = feed(s, [{ ev: { event: "thinking", bot: BOT, text: " Continuing." }, at: T0 + 12_000 }]);
    const el2 = mount(<Activity bot={BOT} item={activityOf(s)} live waiting={false} />);
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.getAttribute("aria-expanded")).toBe("true");
    // Preserves the 2s banked before unmount and does NOT bill the 10s away interval.
    expect(el2.querySelector('[data-testid="thinking-elapsed"]')?.textContent).toBe("2s");
  });

  it("isolates per-turn RAM caches by chat key, skips cold history entries, and enforces bounded LRU caps", () => {
    // Two chats with identical turn ids must never share cached thinking durations.
    const withSharedId = (item: ActivityItem): ActivityItem => ({ ...item, turn: { ...item.turn, id: "shared-t1" } });
    let s = feed(initialState(), [
      { ev: { event: "turn.start", bot: "agent:s1" }, at: T0 },
      { ev: { event: "thinking", bot: "agent:s1", text: "Chat 1 thinking." }, at: T0 },
      { ev: { event: "turn.start", bot: "agent:s2" }, at: T0 },
      { ev: { event: "thinking", bot: "agent:s2", text: "Chat 2 thinking." }, at: T0 },
    ]);
    mount(<Activity bot="agent:s1" item={withSharedId(activityOf(s, "agent:s1"))} live />);
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    s = feed(s, [{ ev: { event: "turn.end", bot: "agent:s1", outcome: "done" }, at: T0 + 4_000 }]);
    mount(<Activity bot="agent:s1" item={withSharedId(activityOf(s, "agent:s1"))} live={false} />);

    unmount();
    const trackBeforeCold = thinkTrackCount();
    const timerBeforeCold = thinkTimerCount();
    const s2Done = feed(s, [{ ev: { event: "turn.end", bot: "agent:s2", outcome: "done" }, at: T0 + 4_000 }]);
    const el2 = mount(<Activity bot="agent:s2" item={withSharedId(activityOf(s2Done, "agent:s2"))} live={false} />);
    // Chat 2 was never watched live, so it must NOT inherit Chat 1's "Thought for 4s" or pollute either cache.
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.textContent).toContain("Thinking");
    expect(el2.querySelector('[data-testid="thinking-toggle"]')?.textContent).not.toContain("Thought for");
    expect(thinkTrackCount()).toBe(trackBeforeCold);
    expect(thinkTimerCount()).toBe(timerBeforeCold);

    // Verify both RAM maps stay strictly bounded at their named caps (limit + 5).
    for (let i = 0; i < MAX_THINK_TRACK + 5; i++) {
      rememberThinkTrack(`bot\0t-${i}`, { thinkingLen: i, stepCount: 0, resumed: false, everWaited: false, answeredAtStep: -1 });
    }
    expect(thinkTrackCount()).toBe(MAX_THINK_TRACK);
    for (let i = 0; i < MAX_THINK_TIMERS + 5; i++) {
      rememberThinkTimer(`bot\0t-${i}`, { wasLive: false, segmentStart: null, accumulatedMs: i, everLive: true, everPaused: true });
    }
    expect(thinkTimerCount()).toBe(MAX_THINK_TIMERS);
  });
});

describe("Redacted thinking notice and 5-locale copy parity", () => {
  it("shows a plain-language redacted notice for redacted-only and mixed turns without leaking secrets or markers", () => {
    const secret = ["sk-", "FAKE", "0".repeat(16), "TEST"].join("");
    // Redacted-only turn
    const sOnly = feed(initialState(), [
      { ev: { event: "turn.start", bot: BOT }, at: T0 },
      { ev: { event: "thinking", bot: BOT, text: REDACTED_THINKING_MARKER }, at: T0 + 100 },
      { ev: { event: "turn.end", bot: BOT, outcome: "done" }, at: T0 + 2_000 },
    ]);
    const el = mount(<Activity bot={BOT} item={activityOf(sOnly)} live={false} />);
    const row = el.querySelector('[data-testid="thinking"]')!;
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    expect(row.getAttribute("data-redacted")).toBe("true");
    expect(toggle.textContent).toContain(t("think.redactedLabel"));
    expect(el.textContent).not.toContain("\u001e");
    expect(el.textContent).not.toContain("manut:redacted");

    act(() => {
      toggle.click();
    });
    expect(el.querySelector('[data-testid="thinking-text"]')).toBeNull();
    expect(el.querySelector('[data-testid="thinking-redacted"]')?.textContent).toBe(t("think.redactedNotice"));

    // Mixed prose + secret + redacted marker
    unmount();
    const mixEl = mount(<ThinkingText text={`Saw key ${secret}\n${REDACTED_THINKING_MARKER}\nContinuing.`} live={false} durationMs={4_000} />);
    const mixToggle = mixEl.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
    expect(mixToggle.textContent).toContain("Thought for 4s · part hidden");
    act(() => {
      mixToggle.click();
    });
    const prose = mixEl.querySelector('[data-testid="thinking-text"]')?.textContent ?? "";
    expect(prose).toContain("Continuing.");
    expect(prose).not.toContain(secret);
    expect(prose).toContain("••••");
    expect(mixEl.querySelector('[data-testid="thinking-redacted"]')?.textContent).toBe(t("think.redactedNotice"));
  });

  it("localises all thinking timer and redacted strings across all 5 languages with clean plain wording", () => {
    const keys = ["think.label", "think.for", "think.redactedLabel", "think.forRedacted", "think.redactedNotice"] as const;
    for (const lang of LANGS) {
      unmount();
      setLang(lang);
      for (const key of keys) {
        const val = DICT[lang][key];
        expect(val.trim(), `${lang}:${key}`).not.toBe("");
        expect(val, `${lang}:${key}`).not.toContain("—");
        expect(val, `${lang}:${key}`).not.toMatch(/buddy|shop|store|ร้าน|redacted_thinking|ciphertext|api|token/i);
        expect(val, `${lang}:${key}`).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
      }
      const el = mount(<ThinkingText text={REDACTED_THINKING_MARKER} live={false} durationMs={3_000} />);
      const toggle = el.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]')!;
      expect(toggle.textContent, lang).toContain(t("think.forRedacted", { t: t("unit.s", { n: 3 }) }));
      act(() => {
        toggle.click();
      });
      expect(el.querySelector('[data-testid="thinking-redacted"]')?.textContent, lang).toBe(t("think.redactedNotice"));
    }
  });
});
