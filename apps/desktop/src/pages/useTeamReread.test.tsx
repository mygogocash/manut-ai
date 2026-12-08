// @vitest-environment jsdom
// The Team page reads the team again when the host says the team's own state changed (CodeRabbit on #726).
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { BridgeEvent } from "../lib/protocol";
import { useTeamReread } from "./useTeamReread";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
  const fns = new Set<(ev: BridgeEvent) => void>();
  const on = (fn: (ev: BridgeEvent) => void) => { fns.add(fn); return () => void fns.delete(fn); };
  const seen: number[] = [];
  const Probe = () => { seen.push(useTeamReread(on)); return null; };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(h(Probe)));
  const say = (ev: BridgeEvent) => act(() => { for (const fn of [...fns]) fn(ev); });
  return { fns, seen, root, say };
}

describe("useTeamReread", () => {
  it("counts a bots.update for the team and nothing else", () => {
    const m = mount();
    m.say({ event: "bots.update", bot: "nam" });
    m.say({ event: "bots.refresh", bot: "buddy" } as unknown as BridgeEvent);
    expect(m.seen.at(-1)).toBe(0);
    m.say({ event: "bots.update", bot: "buddy" });
    expect(m.seen.at(-1)).toBe(1);
    m.say({ event: "bots.update", bot: "buddy" });
    expect(m.seen.at(-1)).toBe(2);
  });

  it("stops listening when the page closes", () => {
    const m = mount();
    expect(m.fns.size).toBe(1);
    act(() => m.root.unmount());
    expect(m.fns.size).toBe(0);
  });
});
