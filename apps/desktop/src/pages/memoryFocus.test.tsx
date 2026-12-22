// @vitest-environment jsdom
// Where the focus goes on the memory pane when a Forget question closes or its row goes (CodeRabbit on #1168): back to the
// row's Forget after Keep or Escape, to the question's Keep after a refusal, and beside the row once it is forgotten, the other
// side of a disagreement first, or the Remember box when no row is left. The page is drawn for real; each move waits for a
// frame, which the test runs itself.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { MemoryFact } from "../runtime/memory";
import { CustomizeView, type MemoryPaneProps, type RoutinesPaneProps } from "./CustomizePage";
import { MEMORY_START, type MemoryUi } from "./memory";
import { factNear, focusAfterForget, focusInFact } from "./memoryFocus";
import { ROUTINES_START } from "./routines";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 10, 22, 3, 0);
const noop = () => {};
const fact = (id: string, text: string, status: MemoryFact["status"] = "confirmed", disputes: string | null = null): MemoryFact =>
  ({ id, text, status, disputes, source: { kind: "owner" }, at: 1, correctedAt: null, notUsed: null });
const memory = (facts: MemoryFact[], ui: Partial<MemoryUi> = {}): MemoryPaneProps => ({
  state: { kind: "ready", value: facts },
  ui: { ...MEMORY_START, ...ui },
  nowMs: NOW,
  dispatch: noop,
  onRemember: noop,
  onConfirm: noop,
  onPick: noop,
  onCorrect: noop,
  onForget: noop,
});
const routines: RoutinesPaneProps = { state: { kind: "ready", value: [] }, ui: ROUTINES_START, nowMs: NOW, dispatch: noop, onAdd: noop, onSwitch: noop, onRemove: noop, onNight: noop };

// A side of a disagreement kept before item 364 whose words look private, and the side it disagrees with (made-up PIN).
const PAIR = [fact("f1", "Ships in 2 days", "disputed", "f2"), fact("f2", "Ships in 2 days, PIN 4821", "disputed", "f1")];

let host: HTMLDivElement;
let root: Root;
let frames: FrameRequestCallback[] = [];
const draw = (facts: MemoryFact[], ui: Partial<MemoryUi> = {}) => act(async () => root.render(<CustomizeView memory={memory(facts, ui)} routines={routines} />));
/** Runs the frames the helpers asked for, as the browser would before its next paint. */
const nextFrame = () => act(async () => {
  const due = frames;
  frames = [];
  for (const run of due) run(0);
});
const focusedTestId = () => document.activeElement?.getAttribute("data-testid");
const focusedFact = () => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-fact]")?.dataset.fact;

beforeEach(() => {
  setLang("en");
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
  // jsdom has no CSS namespace; the browser's escapes what a selector's quoted value needs.
  if (typeof CSS === "undefined" || typeof CSS.escape !== "function") vi.stubGlobal("CSS", { escape: (s: string) => s.replace(/["\\]/g, "\\$&") });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the focus when a fact is forgotten", () => {
  it("goes to the other side of a disagreement, wherever that side is drawn once its pair is gone", async () => {
    await draw([...PAIR, fact("k1", "Open until 8 pm")]);
    const near = factNear("f2");
    expect(near).toBe("f1");
    await draw([PAIR[0]!, fact("k1", "Open until 8 pm")]);
    focusAfterForget(near);
    expect(focusedFact()).toBeUndefined();
    await nextFrame();
    expect(focusedFact()).toBe("f1");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("fact-check");
  });

  it("goes to the next row in the list, or the one before it at the list's end, and else to the next row on the pane", async () => {
    await draw([fact("k1", "One"), fact("k2", "Two"), fact("k3", "Three"), fact("w1", "Closed on Mondays", "waiting")]);
    expect(factNear("k2")).toBe("k3");
    expect(factNear("k3")).toBe("k2");
    // The only row in its list: the row before it on the pane.
    expect(factNear("w1")).toBe("k3");
    expect(factNear("gone")).toBeNull();
  });

  it("goes to the Remember box when no row is left", async () => {
    await draw([fact("k1", "One")]);
    const near = factNear("k1");
    expect(near).toBeNull();
    await draw([]);
    focusAfterForget(near);
    await nextFrame();
    expect(focusedTestId()).toBe("remember-input");
  });

  it("goes to the Remember box when the row beside it went too", async () => {
    await draw([fact("k1", "One"), fact("k2", "Two")]);
    const near = factNear("k1");
    expect(near).toBe("k2");
    await draw([]);
    focusAfterForget(near);
    await nextFrame();
    expect(focusedTestId()).toBe("remember-input");
  });
});

describe("the focus when a Forget question closes or is refused", () => {
  it("goes back to the row's Forget after Keep or Escape, on a side of a disagreement too", async () => {
    await draw(PAIR, { ask: { kind: "forget", fact: "f2" } });
    expect(focusedTestId()).toBe("forget-keep");
    await draw(PAIR);
    focusInFact("f2", "fact-forget");
    await nextFrame();
    expect(focusedTestId()).toBe("fact-forget");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Forget: Ships in 2 days, PIN 4821");
  });

  it("goes to the question's Keep after a refusal, and to the row when the row has no such control", async () => {
    await draw(PAIR, { ask: { kind: "forget", fact: "f2" } });
    (document.activeElement as HTMLElement).blur();
    focusInFact("f2", "forget-keep");
    await nextFrame();
    expect(focusedTestId()).toBe("forget-keep");
    expect(focusedFact()).toBe("f2");
    // The side with nothing private offers no Forget: its row takes the focus.
    await draw(PAIR);
    focusInFact("f1", "fact-forget");
    await nextFrame();
    expect(document.activeElement?.getAttribute("data-fact")).toBe("f1");
  });

  it("leaves the focus where it is when the row is gone", async () => {
    await draw([fact("k1", "One")]);
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    focusInFact("gone", "fact-forget");
    await nextFrame();
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe("the focus on a fact the team keeps but does not use (item 378)", () => {
  // Facts kept before item 364 whose words look private (made-up numbers), beside one the team uses.
  const notUsed = (id: string, text: string): MemoryFact => ({ ...fact(id, text), notUsed: "looks_like_password" });
  const LIST = [fact("k1", "Open until 8 pm"), notUsed("n1", "Door PIN 4821"), notUsed("n2", "Wifi password 5555")];

  it("goes back to its Forget after Keep or Escape, a button that names why the fact is not used", async () => {
    await draw(LIST, { ask: { kind: "forget", fact: "n1" } });
    expect(focusedTestId()).toBe("forget-keep");
    expect(document.querySelector('[data-testid="forget-question"]')?.textContent).toBe("Forget this? Your team already doesn't use it, and forgetting removes it for good. If your team still needs the rest, tell it again without the password or number.");
    await draw(LIST);
    focusInFact("n1", "fact-forget");
    await nextFrame();
    expect(focusedTestId()).toBe("fact-forget");
    expect(focusedFact()).toBe("n1");
    const why = document.activeElement?.getAttribute("aria-describedby");
    expect(why).toBe("not-used-n1");
    expect(document.getElementById(why!)?.textContent).toMatch(/^That fact looks like it holds a password or a PIN\./);
  });

  it("goes to the next fact the team does not use once it is forgotten, and else to the row before it on the pane", async () => {
    await draw(LIST);
    expect(factNear("n1")).toBe("n2");
    expect(factNear("n2")).toBe("n1");
    await draw([LIST[0]!, LIST[2]!]);
    focusAfterForget("n2");
    await nextFrame();
    expect(focusedFact()).toBe("n2");
    expect(focusedTestId()).toBe("fact-not-used");
    await draw([LIST[0]!, LIST[2]!]);
    expect(factNear("n2")).toBe("k1");
  });
});
