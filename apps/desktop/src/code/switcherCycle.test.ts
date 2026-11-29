import { describe, expect, it } from "vitest";
import type { LaneRow } from "./Lanes";
import { bucketLanes, moveLaneCycle, startLaneCycle } from "./switcherCycle";

const row = (id: string, status: LaneRow["status"], lastAt = 0, notLooked = false) => ({ id, status, lastAt, notLooked }) as LaneRow;

describe("lanes by what needs the person", () => {
  it("orders every bucket, retains needs and working precedence over unseen, and never moves the current lane to Recent", () => {
    const rows = [row("old", "not_run", 1), row("running", "working", 9, true), row("unseen", "checked", 4, true), row("ask", "needs_you", 2, true), row("new", "failed", 8), row("seen", "checked", 5)];
    expect(bucketLanes(rows).map((g) => [g.bucket, g.rows.map((r) => r.id)])).toEqual([
      ["needs", ["ask"]], ["unseen", ["unseen"]], ["working", ["running"]], ["recent", ["new", "seen", "old"]],
    ]);
    expect(rows.map((r) => r.id)).toEqual(["old", "running", "unseen", "ask", "new", "seen"]);
  });

  it("uses the latest move, finish, turn or start; ties keep the supplied order and empty buckets vanish", () => {
    const rows = [row("a", "not_run", 4), row("b", "not_run", 4), { ...row("finish", "checked"), finishedAt: 7 }, { ...row("start", "not_run"), startedAt: 8 }];
    expect(bucketLanes(rows).flatMap((g) => g.rows.map((r) => r.id))).toEqual(["start", "finish", "a", "b"]);
    expect(bucketLanes([])).toEqual([]);
  });
});

describe("held cycling without side effects", () => {
  const ids = ["asking", "done", "working"];
  it("opens on the next lane, steps forward and back with Shift, and wraps", () => {
    let state = startLaneCycle(ids, null)!;
    expect(state.selected).toBe("asking");
    state = moveLaneCycle(state, { kind: "step", back: false }).state!;
    expect(state.selected).toBe("done");
    state = moveLaneCycle(state, { kind: "step", back: true }).state!;
    expect(state.selected).toBe("asking");
    expect(moveLaneCycle(state, { kind: "step", back: true }).state?.selected).toBe("working");
    expect(startLaneCycle(ids, "done")?.selected).toBe("working");
    expect(startLaneCycle(ids, "working")?.selected).toBe("asking");
    expect(startLaneCycle(ids, null, true)?.selected).toBe("working");
  });
  it("release chooses only the selection and Esc cancels, with no destination", () => {
    const state = startLaneCycle(ids, "asking")!;
    expect(moveLaneCycle(state, { kind: "release" })).toEqual({ state: null, open: "done" });
    expect(moveLaneCycle(state, { kind: "cancel" })).toEqual({ state: null, open: null });
    expect(startLaneCycle([], null)).toBeNull();
  });
});
