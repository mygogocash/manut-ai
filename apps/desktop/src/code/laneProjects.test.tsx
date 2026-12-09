// @vitest-environment jsdom
// The lanes' projects as every reader sees them (KeptLanes.tsx `useLaneProjectsRead`): a reader that mounts after Kit's panel has read
// them (the terminal panel's scope, workspaceScope.ts) starts from that answer, never from an empty list, and says whether any answer has
// come, so a size is never written under a project that is about to change (CodeRabbit on #830).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answers: Array<(p: string[]) => void> = [];
const host = { laneProjects: vi.fn(() => new Promise<string[]>((resolve) => answers.push(resolve))) };
vi.mock("../sessions/host", () => ({ getHost: () => host }));

const { forgetLaneProjects, useLaneProjectsRead } = await import("./KeptLanes");

const seen: Record<string, { projects: string[]; read: boolean }> = {};
function Reader({ name }: { name: string }) {
  seen[name] = useLaneProjectsRead();
  return null;
}

describe("the lanes' projects, read by more than one place", () => {
  let el: HTMLDivElement;
  let root: Root;
  const draw = (...names: string[]) =>
    act(() => {
      root.render(createElement("div", null, ...names.map((n) => createElement(Reader, { key: n, name: n }))));
    });

  beforeEach(() => {
    forgetLaneProjects();
    answers.length = 0;
    host.laneProjects.mockClear();
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  it("are not read until the shell answers, and then are", async () => {
    draw("panel");
    expect(seen.panel).toEqual({ projects: [], read: false });
    await act(async () => answers[0]!(["/code/p"]));
    expect(seen.panel).toEqual({ projects: ["/code/p"], read: true });
  });

  it("start from what another reader already read, while their own read is still out", async () => {
    draw("panel");
    await act(async () => answers[0]!(["/code/p"]));
    draw("panel", "terminal");
    // the terminal panel's own read is out, unanswered
    expect(answers.length).toBe(2);
    expect(seen.terminal).toEqual({ projects: ["/code/p"], read: true });
  });

  it("drops an answer that comes after its reader was unmounted, so a later reader does not start from it (CodeRabbit on #888)", async () => {
    draw("panel");
    draw();
    await act(async () => answers[0]!(["/code/removed"]));
    draw("later");
    expect(seen.later).toEqual({ projects: [], read: false });
  });
});
