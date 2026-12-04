// The owner's header line for a running preview (item 251b): its Stop goes through the pane's own `stopPreview`, never a second way.
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stopPreview = vi.fn(async (_key: string) => {});
const state = vi.hoisted(() => ({ phase: "running" as string }));
vi.mock("./previewStore", () => ({
  stopPreview: (key: string) => stopPreview(key),
  usePreviewRecord: () => ({ run: { phase: state.phase } }),
  previewDisplayRun: (r: { run: unknown }) => r.run,
}));

import { OwnerPreview } from "./ownerLane";

describe("OwnerPreview", () => {
  beforeEach(() => stopPreview.mockClear());

  it("draws nothing for a lane with no preview", () => {
    state.phase = "idle";
    const el = OwnerPreview({ chatKey: "agent:s1" }) as ReactElement<{ state: unknown }>;
    expect(el.props.state).toBeNull();
  });

  it("draws starting and running", () => {
    for (const [phase, want] of [["starting", "starting"], ["running", "running"]] as const) {
      state.phase = phase;
      expect((OwnerPreview({ chatKey: "agent:s1" }) as ReactElement<{ state: unknown }>).props.state).toBe(want);
    }
  });

  it("Stop calls the pane's stopPreview with the lane's key, once", () => {
    state.phase = "running";
    const el = OwnerPreview({ chatKey: "agent:s1" }) as ReactElement<{ onStop: () => void }>;
    el.props.onStop();
    expect(stopPreview).toHaveBeenCalledTimes(1);
    expect(stopPreview).toHaveBeenCalledWith("agent:s1");
  });
});
