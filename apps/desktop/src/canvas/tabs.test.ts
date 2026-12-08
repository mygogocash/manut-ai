// Tests for multi-job canvas tabs (item 325b): deduplicating chat job references, bounding at CANVAS_TABS_MAX + 1,
// ordering working jobs first, and WAI-ARIA tablist arrow/Home/End navigation.
import { describe, expect, it } from "vitest";
import { CANVAS_TABS_MAX, chatJobRefs, nextTabIndex, orderCanvasTabs } from "./tabs";

describe("chat job tabs (item 325b)", () => {
  it("extracts distinct jobs from chat items, keeps latest view kind, and caps at CANVAS_TABS_MAX", () => {
    const refs = chatJobRefs([
      { job: { id: "a", draft: false } },
      {},
      { job: { id: "b", draft: true, who: "Pim" } },
      { job: { id: "a", draft: true } },
    ]);
    expect(refs).toEqual([
      { id: "b", kind: "draft", who: "Pim" },
      { id: "a", kind: "draft" },
    ]);

    // Limit plus one keeps the newest CANVAS_TABS_MAX distinct jobs.
    const many = Array.from({ length: CANVAS_TABS_MAX + 1 }, (_, i) => ({ job: { id: `job-${i}`, draft: false } }));
    const capped = chatJobRefs(many);
    expect(capped).toHaveLength(CANVAS_TABS_MAX);
    expect(capped[0].id).toBe("job-1");
    expect(capped.at(-1)?.id).toBe(`job-${CANVAS_TABS_MAX}`);
  });

  it("orders working jobs first, then waiting or paused jobs, then ended jobs while preserving relative order", () => {
    const refs = [
      { id: "done-1", kind: "job" as const },
      { id: "wait-1", kind: "draft" as const },
      { id: "work-1", kind: "job" as const },
      { id: "done-2", kind: "job" as const },
      { id: "work-2", kind: "job" as const },
    ];
    const ordered = orderCanvasTabs(refs, {
      "done-1": { title: "First finished", stage: "checked" },
      "wait-1": { title: "Waiting post", stage: "proposed" },
      "work-1": { title: "Working now", stage: "working" },
      "done-2": { title: "Second finished", stage: "sent" },
      "work-2": { title: "Approved next", stage: "approved" },
    });
    expect(ordered.map((t) => t.id)).toEqual(["work-1", "work-2", "wait-1", "done-1", "done-2"]);
    expect(ordered[0]).toMatchObject({ title: "Working now", stage: "working" });
  });

  it("wraps ArrowLeft and ArrowRight and jumps on Home and End", () => {
    expect(nextTabIndex(0, 3, "ArrowRight")).toBe(1);
    expect(nextTabIndex(2, 3, "ArrowRight")).toBe(0);
    expect(nextTabIndex(0, 3, "ArrowLeft")).toBe(2);
    expect(nextTabIndex(1, 3, "Home")).toBe(0);
    expect(nextTabIndex(1, 3, "End")).toBe(2);
    expect(nextTabIndex(0, 3, "Enter")).toBeNull();
    expect(nextTabIndex(0, 0, "ArrowRight")).toBeNull();
  });
});
