import { describe, expect, it } from "vitest";
import {
  MAX_MULTI_JOB_PARTS,
  awaitOwnerPart,
  completePart,
  createMultiJobPlan,
  failPart,
  nextRunnableParts,
  startPart,
  stopMultiJob,
  summarizeMultiJob,
} from "../src/multiJob";

const T0 = 1_700_000_000_000;

describe("multi-member job DAG orchestration (item 385d)", () => {
  it("validates acyclic plans and rejects cycles, self-dependencies, unknown deps, duplicates, and over-cap plans", () => {
    expect(createMultiJobPlan("g1", [])).toEqual({ ok: false, reason: "empty_parts" });
    expect(
      createMultiJobPlan("g1", [
        { partId: "a", member: "ton", title: "Prices", dependsOn: ["a"] },
      ]),
    ).toEqual({ ok: false, reason: "self_dependency" });
    expect(
      createMultiJobPlan("g1", [
        { partId: "a", member: "ton", title: "Prices", dependsOn: ["missing"] },
      ]),
    ).toEqual({ ok: false, reason: "unknown_dependency" });
    expect(
      createMultiJobPlan("g1", [
        { partId: "a", member: "ton", title: "Prices", dependsOn: ["b"] },
        { partId: "b", member: "pim", title: "Post", dependsOn: ["a"] },
      ]),
    ).toEqual({ ok: false, reason: "dependency_cycle" });
    expect(
      createMultiJobPlan("g1", [
        { partId: "a", member: "ton", title: "Step A", dependsOn: ["c"] },
        { partId: "b", member: "pim", title: "Step B", dependsOn: ["a"] },
        { partId: "c", member: "nam", title: "Step C", dependsOn: ["b"] },
      ]),
    ).toEqual({ ok: false, reason: "dependency_cycle" });
    expect(
      createMultiJobPlan("g1", [
        { partId: "dup", member: "ton", title: "One", dependsOn: [] },
        { partId: "dup", member: "pim", title: "Two", dependsOn: [] },
      ]),
    ).toEqual({ ok: false, reason: "duplicate_part_id" });
    expect(
      createMultiJobPlan(
        "g1",
        Array.from({ length: MAX_MULTI_JOB_PARTS + 1 }, (_, i) => ({
          partId: `p${i}`,
          member: "ton",
          title: `Part ${i}`,
          dependsOn: [],
        })),
      ),
    ).toEqual({ ok: false, reason: "too_many_parts" });
  });

  it("runs independent parts first and unblocks waiting dependents only once every dependency finishes done", () => {
    const made = createMultiJobPlan("grp-1", [
      { partId: "prices", member: "ton", title: "Get prices", dependsOn: [] },
      { partId: "photos", member: "pim", title: "Pick copy", dependsOn: [] },
      { partId: "reply", member: "nam", title: "Draft reply", dependsOn: ["prices", "photos"] },
    ]);
    expect(made.ok).toBe(true);
    if (!made.ok) return;

    expect(nextRunnableParts(made.plan).map((p) => p.partId)).toEqual(["prices", "photos"]);

    let plan = made.plan;
    const s1 = startPart(plan, "prices", "task-prices", T0);
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;
    plan = s1.plan;

    const s2 = startPart(plan, "photos", "task-photos", T0);
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;
    plan = s2.plan;

    // Cannot start `reply` before both dependencies are done.
    expect(startPart(plan, "reply", "task-reply", T0 + 100)).toEqual({ ok: false, reason: "not_ready" });

    // Completing only `prices` keeps `reply` waiting on `photos`.
    plan = completePart(plan, "prices", T0 + 1_000);
    expect(nextRunnableParts(plan)).toEqual([]);

    // Completing `photos` unblocks `reply`.
    plan = completePart(plan, "photos", T0 + 2_000);
    expect(nextRunnableParts(plan).map((p) => p.partId)).toEqual(["reply"]);

    const s3 = startPart(plan, "reply", "task-reply", T0 + 2_100);
    expect(s3.ok).toBe(true);
    if (!s3.ok) return;
    plan = completePart(s3.plan, "reply", T0 + 3_000);
    expect(summarizeMultiJob(plan)).toMatchObject({ stage: "done", done: 3, waiting: 0, running: 0 });
  });

  it("stops every direct and transitive part that waits for a failed part (fail-closed dependency propagation)", () => {
    const made = createMultiJobPlan("grp-fail", [
      { partId: "prices", member: "ton", title: "Get prices", dependsOn: [] },
      { partId: "post", member: "pim", title: "Write promo post", dependsOn: ["prices"] },
      { partId: "reply", member: "nam", title: "Reply to customer", dependsOn: ["post"] },
      { partId: "independent", member: "pim", title: "Unrelated page", dependsOn: [] },
    ]);
    expect(made.ok).toBe(true);
    if (!made.ok) return;

    const s1 = startPart(made.plan, "prices", "task-prices", T0);
    if (!s1.ok) throw new Error("expected start");

    const propagated = failPart(s1.plan, "prices", "budget", T0 + 1_000);
    expect(propagated.blockedPartIds).toEqual(["post", "reply"]);
    expect(propagated.plan.parts.find((p) => p.partId === "prices")).toMatchObject({
      status: "failed",
      reason: "budget",
    });
    expect(propagated.plan.parts.find((p) => p.partId === "post")).toMatchObject({
      status: "blocked",
      blockedBy: "prices",
      reason: "dependency_failed",
    });
    expect(propagated.plan.parts.find((p) => p.partId === "reply")).toMatchObject({
      status: "blocked",
      blockedBy: "prices",
      reason: "dependency_failed",
    });
    // Independent part is unaffected and still runnable, while neither blocked part can ever start.
    expect(nextRunnableParts(propagated.plan).map((p) => p.partId)).toEqual(["independent"]);
    expect(startPart(propagated.plan, "post", "task-post", T0 + 1_500)).toEqual({ ok: false, reason: "not_ready" });
    expect(startPart(propagated.plan, "reply", "task-reply", T0 + 1_500)).toEqual({ ok: false, reason: "not_ready" });
  });

  it("cascades Stop across every pending, waiting, and running part and prevents any new part from starting", () => {
    const made = createMultiJobPlan("grp-stop", [
      { partId: "done-part", member: "ton", title: "Already finished", dependsOn: [] },
      { partId: "running-a", member: "nam", title: "Drafting reply", dependsOn: [] },
      { partId: "running-b", member: "pim", title: "Drafting post", dependsOn: [] },
      { partId: "waiting-c", member: "ton", title: "Final summary", dependsOn: ["running-a", "running-b"] },
      { partId: "pending-d", member: "pim", title: "Unstarted page", dependsOn: [] },
    ]);
    expect(made.ok).toBe(true);
    if (!made.ok) return;

    let plan = made.plan;
    plan = (startPart(plan, "done-part", "task-done", T0) as { ok: true; plan: typeof plan }).plan;
    plan = completePart(plan, "done-part", T0 + 500);
    plan = (startPart(plan, "running-a", "task-a", T0 + 600) as { ok: true; plan: typeof plan }).plan;
    plan = (startPart(plan, "running-b", "task-b", T0 + 600) as { ok: true; plan: typeof plan }).plan;

    const stopped = stopMultiJob(plan, "owner_stopped", T0 + 1_000);
    expect(stopped.plan.stopped).toBe(true);
    expect(stopped.cancelledPartIds).toEqual(["running-a", "running-b", "waiting-c", "pending-d"]);
    expect(stopped.cancelledTaskIds).toEqual(["task-a", "task-b"]);
    expect(stopped.plan.parts.find((p) => p.partId === "done-part")?.status).toBe("done");
    for (const id of ["running-a", "running-b", "waiting-c", "pending-d"]) {
      expect(stopped.plan.parts.find((p) => p.partId === id)?.status).toBe("cancelled");
    }
    expect(nextRunnableParts(stopped.plan)).toEqual([]);
    expect(startPart(stopped.plan, "pending-d", "task-d", T0 + 1_200)).toEqual({ ok: false, reason: "stopped" });
    expect(summarizeMultiJob(stopped.plan)).toMatchObject({ stage: "cancelled", stopped: true, running: 0, waiting: 0 });

    // Idempotent second Stop does nothing further.
    const secondStop = stopMultiJob(stopped.plan, "owner_stopped", T0 + 2_000);
    expect(secondStop.cancelledPartIds).toEqual([]);
    expect(secondStop.cancelledTaskIds).toEqual([]);
  });

  it("keeps an awaiting_owner part open rather than cancelling its approval when Stop runs", () => {
    const made = createMultiJobPlan("grp-ask", [
      { partId: "ask", member: "ton", title: "Append books", dependsOn: [] },
      { partId: "after", member: "pim", title: "Post summary", dependsOn: ["ask"] },
    ]);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    let plan = (startPart(made.plan, "ask", "task-ask", T0) as { ok: true; plan: typeof made.plan }).plan;
    plan = awaitOwnerPart(plan, "ask", T0 + 500);
    const stopped = stopMultiJob(plan, "owner_stopped", T0 + 1_000);
    expect(stopped.plan.parts.find((p) => p.partId === "ask")?.status).toBe("awaiting_owner");
    expect(stopped.plan.parts.find((p) => p.partId === "after")?.status).toBe("cancelled");
  });

  it("does not cascade blocked from an already-done or blocked part, classifies mixed done+cancelled+blocked as partly, and sanitizes titles (H4 / M5 / M3)", () => {
    const made = createMultiJobPlan(
      "grp-edge",
      [
        { partId: "a", member: "ton", title: "Prices \u202Esecret=topsecret123", dependsOn: [] },
        { partId: "b", member: "pim", title: "Promo post", dependsOn: ["a"] },
        { partId: "c", member: "nam", title: "Customer note", dependsOn: [] },
      ],
      (s) => s.replace("topsecret123", "••••"),
    );
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    // Control/bidi stripped and mask applied.
    expect(made.plan.parts[0]?.title).toBe("Prices secret=••••");

    // Complete `a` cleanly, then call failPart on already-done `a`: MUST NOT block `b`!
    let plan = (startPart(made.plan, "a", "task-a", T0) as { ok: true; plan: typeof made.plan }).plan;
    plan = completePart(plan, "a", T0 + 100);
    const noopOnDone = failPart(plan, "a", "late_err", T0 + 200);
    expect(noopOnDone.blockedPartIds).toEqual([]);
    expect(noopOnDone.plan.parts.find((p) => p.partId === "b")?.status).toBe("pending");

    // Now test failPart on an already-blocked part: MUST keep status "blocked" (not overwrite to "failed").
    const chainPlan = createMultiJobPlan("grp-blocked-noop", [
      { partId: "p1", member: "ton", title: "Step 1", dependsOn: [] },
      { partId: "p2", member: "pim", title: "Step 2", dependsOn: ["p1"] },
      { partId: "p3", member: "nam", title: "Step 3", dependsOn: ["p2"] },
    ]);
    if (!chainPlan.ok) return;
    const p1Started = (startPart(chainPlan.plan, "p1", "t1", T0) as { ok: true; plan: typeof chainPlan.plan }).plan;
    const afterP1Fail = failPart(p1Started, "p1", "budget", T0 + 100);
    const afterP2Fail = failPart(afterP1Fail.plan, "p2", "other_err", T0 + 200);
    expect(afterP2Fail.blockedPartIds).toEqual([]);
    expect(afterP2Fail.plan.parts.find((p) => p.partId === "p2")?.status).toBe("blocked");

    // Mixed terminal state { done: 1, cancelled: 1, blocked: 1, failed: 0, stopped: false } -> "partly".
    const mixedPlan = createMultiJobPlan("grp-mixed", [
      { partId: "ok", member: "ton", title: "Done part", dependsOn: [] },
      { partId: "canc", member: "pim", title: "Cancelled part", dependsOn: [] },
      { partId: "dep", member: "nam", title: "Waiting on canc", dependsOn: ["canc"] },
    ]);
    if (!mixedPlan.ok) return;
    let mp = (startPart(mixedPlan.plan, "ok", "t-ok", T0) as { ok: true; plan: typeof mixedPlan.plan }).plan;
    mp = completePart(mp, "ok", T0 + 50);
    mp = (startPart(mp, "canc", "t-canc", T0 + 60) as { ok: true; plan: typeof mixedPlan.plan }).plan;
    mp = failPart(mp, "canc", "member_paused", T0 + 100, "cancelled").plan;
    expect(summarizeMultiJob(mp)).toMatchObject({
      stage: "partly",
      stopped: false,
      done: 1,
      cancelled: 1,
      blocked: 1,
      failed: 0,
    });
  });
});
