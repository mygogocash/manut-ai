// Main's commands about the second window, as the page believes them (item 163g): what it sends, and what it will accept back. The
// shell's own rules are tested in src-tauri/src/windows.rs.
import { beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: shell.invoke }));

import { displayView, LANE_CLEAR_WAIT_MS, shellDisplay } from "./displayShell";
import { laneCleared, resetLaneClearingForTests } from "../sessions/windowHeld";

const lane = { kind: "lane", laneId: "lane-1" } as const;
const made = { label: "secondary", role: "secondary", target: lane, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
const view = { target: lane, lifecycle: "ready", displayGeneration: 2, viewed: false, focused: false };

// a block body: a mock's reset returns the mock, which a hook would call afterwards as its cleanup
beforeEach(() => {
  shell.invoke.mockReset();
  // a word a test left unconfirmed or unanswered holds up no other test's open
  resetLaneClearingForTests();
});

describe("opening the window", () => {
  it("sends the target and nothing else, and returns the registration the shell gave", async () => {
    shell.invoke.mockResolvedValue(made);
    expect(await shellDisplay.open(lane)).toEqual(made);
    expect(shell.invoke.mock.calls).toEqual([["windows_open_secondary", { target: lane }]]);
  });

  it("refuses an answer that is not a ready secondary's registration", async () => {
    for (const answer of [null, undefined, { ...made, role: "main", label: "main", target: null }, { ...made, lifecycle: "revoked" }, { ...made, target: null }, "secondary"]) {
      shell.invoke.mockResolvedValue(answer);
      await expect(shellDisplay.open(lane)).rejects.toThrow("window_registration_invalid");
    }
  });

  it("lets a refusal of the shell through as a rejection, which is all a page learns of why", async () => {
    shell.invoke.mockRejectedValue("not_available");
    await expect(shellDisplay.open(lane)).rejects.toBe("not_available");
  });
});

// CodeRabbit on #1180, its fifth round: the shell fences the lane window registered when a deliberate sign-out's word about lane windows
// arrives (`core_lane_cleared`, `Windows::fence_lane`). A window the next person opens is asked for only once that word is answered, so
// it is registered after it and is never the one fenced.
describe("a lane's window opened after a deliberate sign-out", () => {
  it("is asked of the shell only once the sign-out's word about lane windows is answered", async () => {
    let answer: () => void = () => {};
    let asked: () => void = () => {};
    const clearAsked = new Promise<void>((r) => (asked = r));
    shell.invoke.mockImplementation((command: string) => {
      if (command !== "core_lane_cleared") return Promise.resolve(made);
      asked();
      return new Promise<void>((r) => (answer = r));
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try {
      laneCleared();
      await clearAsked;
      const opening = shellDisplay.open(lane);
      await Promise.resolve();
      expect(shell.invoke.mock.calls.map(([command]) => command)).toEqual(["core_lane_cleared"]);
      answer();
      expect(await opening).toEqual(made);
      expect(shell.invoke.mock.calls.map(([command]) => command)).toEqual(["core_lane_cleared", "windows_open_secondary"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  /** The shell's answers to each `core_lane_cleared`, held until the test gives them, and a signal that `n` were asked. */
  function heldWords() {
    const answers: (() => void)[] = [];
    let waiting: { n: number; go: () => void }[] = [];
    shell.invoke.mockImplementation((command: string) => {
      if (command !== "core_lane_cleared") return Promise.resolve(made);
      const p = new Promise<void>((r) => answers.push(r));
      const due = waiting.filter((x) => answers.length >= x.n);
      waiting = waiting.filter((x) => answers.length < x.n);
      for (const x of due) x.go();
      return p;
    });
    return {
      answers,
      asked: (n: number) => new Promise<void>((go) => (answers.length >= n ? go() : waiting.push({ n, go }))),
      commands: () => shell.invoke.mock.calls.map(([command]) => command),
    };
  }

  // CodeRabbit on #1180, its sixth round: the first word answered, the second never, so the open waits on and then fails, with the clock
  // controlled rather than a count of turns guessed
  it("waits for a second sign-out's word said while it waited, and asks for no window while that one is not answered", async () => {
    const w = heldWords();
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try {
      laneCleared();
      await w.asked(1);
      vi.useFakeTimers();
      let outcome: unknown = null;
      const opening = shellDisplay.open(lane).then(
        (r) => (outcome = r),
        (e: unknown) => (outcome = e),
      );
      laneCleared();
      await w.asked(2);
      w.answers[0]!();
      await vi.advanceTimersByTimeAsync(LANE_CLEAR_WAIT_MS);
      await opening;
      expect(String(outcome)).toContain("lane_clear_late");
      expect(w.commands()).toEqual(["core_lane_cleared", "core_lane_cleared"]);
    } finally {
      for (const a of w.answers) a();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  // CodeRabbit on #1180, its seventh round: a word refused or lost may have left the window open then unfenced, so it is not taken as answered
  it("fails with no window asked for while the sign-out's word was not confirmed, and opens again once a later sign-out's word is", async () => {
    let refuse = true;
    shell.invoke.mockImplementation((command: string) => {
      if (command !== "core_lane_cleared") return Promise.resolve(made);
      return refuse ? Promise.reject(new Error("refused")) : Promise.resolve(null);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try {
      laneCleared();
      await expect(shellDisplay.open(lane)).rejects.toThrow("lane_clear_failed");
      // and again: nothing tries the word again by itself
      await expect(shellDisplay.open(lane)).rejects.toThrow("lane_clear_failed");
      expect(shell.invoke.mock.calls.map(([command]) => command)).toEqual(["core_lane_cleared"]);
      refuse = false;
      laneCleared();
      expect(await shellDisplay.open(lane)).toEqual(made);
      expect(shell.invoke.mock.calls.map(([command]) => command)).toEqual(["core_lane_cleared", "core_lane_cleared", "windows_open_secondary"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // CodeRabbit on #1180, its eighth round: the sign-out's fence governs a lane's window alone (windows.rs `shown_lane`)
  it("opens a terminal's window while a sign-out's word is on its way and after it was refused, and a lane's not after the refusal", async () => {
    const term = { kind: "session-terminal", sessionId: "s1" } as const;
    const termMade = { ...made, target: term };
    let refuse: (e: Error) => void = () => {};
    let asked: () => void = () => {};
    const clearAsked = new Promise<void>((r) => (asked = r));
    shell.invoke.mockImplementation((command: string, args?: { target?: { kind: string } }) => {
      if (command !== "core_lane_cleared") return Promise.resolve(args?.target?.kind === "lane" ? made : termMade);
      asked();
      return new Promise<void>((_, reject) => (refuse = reject));
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try {
      laneCleared();
      await clearAsked;
      expect(await shellDisplay.open(term)).toEqual(termMade);
      refuse(new Error("refused"));
      await expect(shellDisplay.open(lane)).rejects.toThrow("lane_clear_failed");
      expect(await shellDisplay.open(term)).toEqual(termMade);
      const opened = shell.invoke.mock.calls.map(([command, args]) => (command === "windows_open_secondary" ? `open ${(args as { target: { kind: string } }).target.kind}` : command));
      expect(opened).toEqual(["core_lane_cleared", "open session-terminal", "open session-terminal"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fails with no window asked for when the shell has not answered within LANE_CLEAR_WAIT_MS, and not a moment before", async () => {
    const w = heldWords();
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try {
      laneCleared();
      await w.asked(1);
      vi.useFakeTimers();
      let failed: unknown = null;
      const opening = shellDisplay.open(lane).then(
        () => "opened",
        (e: unknown) => (failed = e),
      );
      await vi.advanceTimersByTimeAsync(LANE_CLEAR_WAIT_MS - 1);
      expect(failed).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await opening;
      expect(String(failed)).toContain("lane_clear_late");
      expect(w.commands()).toEqual(["core_lane_cleared"]);
    } finally {
      for (const a of w.answers) a();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("giving the display back and reading it", () => {
  it("closes with no argument, so nothing the page says names the window to close", async () => {
    shell.invoke.mockResolvedValue(null);
    await shellDisplay.close();
    expect(shell.invoke.mock.calls).toEqual([["windows_close_secondary"]]);
  });

  it("reads the display with no argument, and reads none as none", async () => {
    shell.invoke.mockResolvedValueOnce(view).mockResolvedValueOnce(null);
    expect(await shellDisplay.read()).toEqual(view);
    expect(await shellDisplay.read()).toBeNull();
    expect(shell.invoke.mock.calls).toEqual([["windows_display"], ["windows_display"]]);
  });
});

describe("bringing a window forward (item 163l)", () => {
  it("sends the target and nothing else, and says the window came forward only for the shell's one true", async () => {
    shell.invoke.mockResolvedValueOnce(true);
    expect(await shellDisplay.focus(lane)).toBe(true);
    expect(shell.invoke.mock.calls).toEqual([["windows_focus_target", { target: lane }]]);
    // anything else that answers is not the window coming forward, whatever it looks like
    for (const answer of [false, null, undefined, "true", 1, {}, [true]]) {
      shell.invoke.mockResolvedValueOnce(answer);
      expect(await shellDisplay.focus(lane), JSON.stringify(answer)).toBe(false);
    }
  });

  it("lets a refusal of the shell through as a rejection, so the caller goes on as if nothing came forward", async () => {
    shell.invoke.mockRejectedValue("not_available");
    await expect(shellDisplay.focus(lane)).rejects.toBe("not_available");
    await expect(shellDisplay.focusMain()).rejects.toBe("not_available");
  });

  it("brings main forward with no argument, so nothing the page says names the window", async () => {
    shell.invoke.mockResolvedValue(null);
    await shellDisplay.focusMain();
    expect(shell.invoke.mock.calls).toEqual([["windows_focus_main"]]);
  });
});

describe("a display is believed only when it is exactly what the shell says", () => {
  it("reads a ready and a revoked window, frozen, with only the five facts", () => {
    expect(displayView(view)).toEqual(view);
    expect(displayView({ ...view, lifecycle: "revoked", viewed: true })).toMatchObject({ lifecycle: "revoked", viewed: true });
    expect(displayView({ ...view, focused: true })).toMatchObject({ focused: true });
    expect(Object.isFrozen(displayView(view))).toBe(true);
    expect(displayView({ ...view, owner: true })).toEqual(view);
  });

  it.each([
    ["a string", "ready"],
    ["undefined", undefined],
    ["a lifecycle that is neither", { ...view, lifecycle: "opening" }],
    ["a viewed that is not a boolean", { ...view, viewed: "yes" }],
    ["no viewed", { ...view, viewed: undefined }],
    ["a focused that is not a boolean", { ...view, focused: 1 }],
    ["no focused", { ...view, focused: undefined }],
    ["a generation of zero", { ...view, displayGeneration: 0 }],
    ["a fractional generation", { ...view, displayGeneration: 1.5 }],
    ["no target", { ...view, target: null }],
    ["a target of no known kind", { ...view, target: { kind: "dispatch", method: "approve" } }],
    ["a lane with no id", { ...view, target: { kind: "lane" } }],
  ])("refuses %s", (_name, input) => {
    expect(() => displayView(input)).toThrow("window_display_invalid");
  });
});
