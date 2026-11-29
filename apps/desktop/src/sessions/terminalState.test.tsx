import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { laneMarkOf } from "../code/laneMark";
import { followTerminalState, terminalMark, TerminalStateMark, type TerminalState } from "./terminalState";

const rec = (state: TerminalState["state"]) => ({ status: "running" as const, terminalState: { state, at: 1000 } });
afterEach(() => vi.useRealTimers());

describe("a terminal's one mark", () => {
  it.each(["working", "needs_you"] as const)("%s has the lane's exact tone, words and movement", (state) => {
    expect(terminalMark(rec(state))).toEqual(laneMarkOf(state));
    const html = renderToStaticMarkup(<TerminalStateMark mark={terminalMark(rec(state))!} />);
    expect(html.match(/class="lane-dot/g)).toHaveLength(1);
    expect(html).toContain(`data-status="${state}"`);
    expect(html).not.toContain("trm live");
  });
  it("done is neutral, can be not looked at, and a working or waiting turn cannot be", () => {
    expect(terminalMark(rec("done"), "end")).toMatchObject({ tone: "", pulses: false, notLooked: true });
    expect(renderToStaticMarkup(<TerminalStateMark mark={terminalMark(rec("done"), "end")!} />)).toContain("Not opened yet");
    expect(terminalMark(rec("needs_you"), "end")?.notLooked).toBe(false);
    expect(terminalMark(rec("working"), "end")?.notLooked).toBe(false);
    expect(terminalMark(rec("done"))?.notLooked).toBe(false);
    expect(terminalMark({ ...rec("needs_you"), status: "exited" })).toBeNull();
    expect(terminalMark({ status: "running" })).toBeNull();
  });
});

describe("following just one terminal run", () => {
  it("reads serially and ignores a response once disposed", async () => {
    vi.useFakeTimers();
    let resolve!: (s: TerminalState) => void;
    const read = vi.fn(() => new Promise<TerminalState>((r) => { resolve = r; }));
    const accept = vi.fn();
    const stop = followTerminalState(read, accept);
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
    resolve({ state: "needs_you", at: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(accept).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("continues after a failed read, never accepts malformed state, and stops polling on disposal", async () => {
    vi.useFakeTimers();
    const read = vi.fn<() => Promise<TerminalState | null>>()
      .mockRejectedValueOnce(new Error("stand-in"))
      .mockResolvedValueOnce({ state: "allow", at: 1 } as unknown as TerminalState)
      .mockResolvedValue({ state: "done", at: 2 });
    const accept = vi.fn();
    const stop = followTerminalState(read, accept);
    await vi.advanceTimersByTimeAsync(1001);
    expect(accept).toHaveBeenCalledExactlyOnceWith({ state: "done", at: 2 });
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
