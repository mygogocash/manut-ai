// @vitest-environment jsdom
// The Remove question under a lane's row (LaneFolderRemove.tsx `useFolderRemove`), drawn as List's row draws it, which always
// places `panel`: a lane that starts working, or comes to wait on the person, while the question is open takes the question
// away, and a read that answers after that opens nothing (CodeRabbit on #829). The shell checks the folder's numbers, not the
// agent, so nothing else would keep a working lane's folder.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { LaneStatus } from "./lane";
import type { KeptLane } from "./laneBranch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WT = "/Users/fon/.manut/lanes/web/qr";
const LANE = { worktree: WT, branch: "manut/qr", base: "main", exists: true, changed: 2, ahead: 1 } as unknown as KeptLane;
const host = { laneStatus: vi.fn(async (_wt: string) => LANE), laneRemove: vi.fn(async () => ({ removed: true })) };
vi.mock("../sessions/host", () => ({ getHost: () => host }));
vi.mock("../sessions/sessions", () => ({ useSessions: () => ({ home: null }) }));

const { useFolderRemove } = await import("./LaneFolderRemove");

/** As LaneRowLine.tsx's row: the menu's entry presses `press`, and `panel` is always placed. */
function Row({ status, onPress }: { status: LaneStatus; onPress: (press: () => void) => void }) {
  const r = useFolderRemove(WT, status);
  onPress(r.press);
  return createElement("div", null, r.panel);
}

describe("the Remove question under a List row", () => {
  let el: HTMLDivElement;
  let root: Root;
  let press: () => void = () => undefined;
  const draw = (status: LaneStatus) =>
    act(() => {
      root.render(createElement(Row, { status, onPress: (p) => { press = p; } }));
    });
  const panel = () => el.querySelector('[data-testid="kept-confirm"]');

  beforeEach(() => {
    setLang("en");
    host.laneStatus.mockClear();
    host.laneRemove.mockClear();
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  it("goes when the lane starts working while it is open, and does not come back with old numbers", async () => {
    draw("checked");
    await act(async () => press());
    expect(panel()).not.toBeNull();
    draw("working");
    expect(panel()).toBeNull();
    draw("checked");
    expect(panel()).toBeNull();
    expect(host.laneRemove).not.toHaveBeenCalled();
  });

  it("does not open again when the lane is removable again before its delayed read answers (CodeRabbit on #888)", async () => {
    let answer: (lane: KeptLane) => void = () => undefined;
    host.laneStatus.mockImplementationOnce(() => new Promise<KeptLane>((resolve) => { answer = resolve; }));
    draw("checked");
    act(() => press());
    draw("working");
    draw("checked");
    await act(async () => answer(LANE));
    expect(panel()).toBeNull();
  });

  it("does not bring the question back when a delayed refusal of Delete answers after the lane went to work and returned", async () => {
    let refuse: (e: Error) => void = () => undefined;
    host.laneRemove.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    draw("checked");
    await act(async () => press());
    act(() => { el.querySelector<HTMLElement>('[data-testid="kept-confirm-remove"]')?.click(); });
    expect(host.laneRemove).toHaveBeenCalledTimes(1);
    draw("working");
    draw("checked");
    await act(async () => refuse(new Error("refused")));
    expect(panel()).toBeNull();
  });

  it("goes when the lane comes to wait on the person", async () => {
    draw("failed");
    await act(async () => press());
    expect(panel()).not.toBeNull();
    draw("needs_you");
    expect(panel()).toBeNull();
  });

  it("opens nothing when its read answers after the lane started working", async () => {
    let answer: (lane: KeptLane) => void = () => undefined;
    host.laneStatus.mockImplementationOnce(() => new Promise<KeptLane>((resolve) => { answer = resolve; }));
    draw("checked");
    act(() => press());
    draw("working");
    await act(async () => answer(LANE));
    expect(panel()).toBeNull();
    // a press on a working lane asks the shell nothing
    act(() => press());
    expect(host.laneStatus).toHaveBeenCalledTimes(1);
  });
});
