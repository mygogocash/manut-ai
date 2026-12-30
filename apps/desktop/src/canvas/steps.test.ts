// The job canvas's rules: how each step reads, what the header's tag says, when a job has ended, and how a long job folds.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { JobStage, TraceStep } from "../runtime/mission";
import { canvasSteps, canvasTag, foldSteps, FOLD_OVER, isExternalStepTool, jobEnded, liveStep, multiJobPartSteps, PLANNED_STEPS_MAX, PLANNED_STEP_CHARS_MAX, preservedStepEvidence, replaySteps, SLOW_MS, stepSaid, type CanvasStep } from "./steps";

const step = (found: string, more: Partial<TraceStep> = {}): TraceStep => ({ tool: "tool", found, ms: 1_000, costSatang: null, tokens: null, result: null, ...more });

afterEach(() => setLang("en"));

describe("a job's steps on the canvas", () => {
  it("ticks finished steps and marks the one under way as current, in the runtime's own words, with its time and cost", () => {
    const steps = canvasSteps({ stage: "working", trace: [step("3 found", { costSatang: 120 }), step("writing the reply", { result: "running", ms: 4_000 })] });
    expect(steps.map((s) => [s.words, s.state])).toEqual([
      ["3 found", "done"],
      ["writing the reply", "current"],
    ]);
    expect(steps[0]).toMatchObject({ time: "1.0 s", cost: "฿1.20" });
    expect(steps[1]).toMatchObject({ cost: null, slow: false });
  });

  it("says a step under way for 30 seconds or more is slow, and only the current one", () => {
    const steps = canvasSteps({ stage: "working", trace: [step("read", { ms: SLOW_MS + 5 }), step("check", { result: "running", ms: SLOW_MS })] });
    expect(steps.map((s) => s.slow)).toEqual([false, true]);
  });

  it("ends a job that waits for the owner's yes with that wait, which takes no time", () => {
    const steps = canvasSteps({ stage: "proposed", trace: [step("drafted the post")] });
    expect(steps.at(-1)).toEqual({ words: "Waiting for your yes", state: "waiting", time: null, cost: null, slow: false });
  });

  it("strikes the step a stop or a pause cut short, keeps finished steps ticked, and reds a failed one", () => {
    for (const stage of ["cancelled", "paused", "unconfirmed", "partly"] as JobStage[]) {
      expect(canvasSteps({ stage, trace: [step("read"), step("sending", { result: "running" })] }).map((s) => s.state)).toEqual(["done", "stopped"]);
    }
    expect(canvasSteps({ stage: "failed", trace: [step("read"), step("budget", { result: "fail" })] }).map((s) => s.state)).toEqual(["done", "failed"]);
  });

  it("strikes a step a stop ended on Connected, which the trace says is stopped, rather than ticking it", () => {
    expect(canvasSteps({ stage: "cancelled", trace: [step("read", { result: "pass" }), step("cancelled", { result: "stopped" })] }).map((s) => s.state)).toEqual(["done", "stopped"]);
  });

  it("shows a run still marked running on a job that waits for the owner as waiting with it, never as the work under way", () => {
    const steps = canvasSteps({ stage: "proposed", trace: [step("read"), step("asked the owner", { result: "running" })] });
    expect(steps.map((s) => s.state)).toEqual(["done", "waiting", "waiting"]);
    expect(steps.some((s) => s.state === "current")).toBe(false);
    // what is announced is the owner's wait, the last row
    expect(liveStep(steps)?.words).toBe("Waiting for your yes");
  });

  it("counts a step still marked running on a finished job as done, since the job ended well", () => {
    expect(canvasSteps({ stage: "checked", trace: [step("sent", { result: "running" })] })[0].state).toBe("done");
  });

  it("has no steps at all for a job the runtime has not traced yet, so the canvas says it is getting started", () => {
    expect(canvasSteps({ stage: "working", trace: [] })).toEqual([]);
  });
});

describe("what a screen reader hears, and what is announced", () => {
  it("reads each step's state first", () => {
    expect(stepSaid({ state: "done", words: "read the last 6 messages" })).toBe("Done: read the last 6 messages");
    expect(stepSaid({ state: "current", words: "writing" })).toBe("Now: writing");
    expect(stepSaid({ state: "waiting", words: "Waiting for your yes" })).toBe("Waiting for you: Waiting for your yes");
    setLang("ja");
    expect(stepSaid({ state: "failed", words: "x" })).toBe("失敗: x");
  });

  it("announces the step under way, and nothing once every step is", () => {
    const done: CanvasStep = { words: "a", state: "done", time: null, cost: null, slow: false };
    expect(liveStep([done, { ...done, words: "b", state: "current" }])?.words).toBe("b");
    expect(liveStep([done, done])).toBeNull();
  });

  it("announces a live attempt over an earlier failed one, and a failure or a stop only when nothing goes on", () => {
    const done: CanvasStep = { words: "a", state: "done", time: null, cost: null, slow: false };
    const failed = { ...done, words: "budget", state: "failed" as const };
    expect(liveStep([failed, { ...done, words: "trying again", state: "current" }])?.words).toBe("trying again");
    expect(liveStep([failed, { ...done, words: "Waiting for your yes", state: "waiting" }])?.words).toBe("Waiting for your yes");
    expect(liveStep([done, failed])?.words).toBe("budget");
    expect(liveStep([failed, { ...done, words: "cut", state: "stopped" }])?.words).toBe("cut");
    // a retry that finished is announced as nothing more, not as the failure before it
    expect(liveStep([failed, { ...done, words: "retry" }])).toBeNull();
  });
});

describe("the header", () => {
  it("says Working, Waiting for you, Done, Stopped, Not confirmed or Needs a look, in the kit's tones", () => {
    expect(canvasTag("working")).toEqual({ word: "canvas.tag.working", tone: "work" });
    expect(canvasTag("proposed")).toEqual({ word: "canvas.tag.waiting", tone: "wait" });
    for (const s of ["sent", "checked", "drafted"] as JobStage[]) expect(canvasTag(s).word).toBe("canvas.tag.done");
    expect(canvasTag("cancelled").word).toBe("canvas.tag.stopped");
    expect(canvasTag("failed")).toEqual({ word: "canvas.tag.look", tone: "bad" });
    expect(canvasTag("unconfirmed")).toEqual({ word: "canvas.tag.unconfirmed", tone: "wait" });
  });

  it("treats a job as ended once it no longer works, waits or is paused", () => {
    expect((["proposed", "approved", "working", "paused"] as JobStage[]).map(jobEnded)).toEqual([false, false, false, false]);
    expect((["sent", "checked", "drafted", "cancelled", "failed", "unconfirmed", "partly"] as JobStage[]).map(jobEnded)).toEqual([true, true, true, true, true, true, true]);
  });
});

describe("a long job", () => {
  const many = (n: number, current: number): CanvasStep[] =>
    Array.from({ length: n }, (_, i) => ({ words: `s${i}`, state: i < current ? "done" : i === current ? "current" : "done", time: null, cost: null, slow: false }));

  it("folds the finished steps before the current one into a count past 12 steps, and shows them all when asked", () => {
    const steps = many(20, 14);
    const f = foldSteps(steps, false);
    expect(f.folded).toBe(14);
    expect(f.rest[0].words).toBe("s14");
    expect(foldSteps(steps, true)).toEqual({ folded: 0, rest: steps });
  });

  it("does not fold 12 steps or fewer, and keeps the last step of a finished long job in view", () => {
    expect(foldSteps(many(FOLD_OVER, 5), false).folded).toBe(0);
    const ended = many(15, 99);
    expect(foldSteps(ended, false)).toMatchObject({ folded: 14 });
    expect(foldSteps(ended, false).rest).toHaveLength(1);
  });
});

describe("planned upcoming steps and replay steps (item 325b)", () => {
  it("appends non-empty plannedSteps as hollow planned rows while going, caps at PLANNED_STEPS_MAX, and omits them once ended", () => {
    const working = canvasSteps({
      stage: "working",
      trace: [step("read"), step("drafting", { result: "running" })],
      plannedSteps: ["  Send summary  ", "", "   ", "Check delivery"],
    });
    expect(working.map((s) => [s.words, s.state])).toEqual([
      ["read", "done"],
      ["drafting", "current"],
      ["Send summary", "planned"],
      ["Check delivery", "planned"],
    ]);
    expect(stepSaid(working[2])).toBe("Next: Send summary");
    // Planned steps are never announced as live work and never folded into finished steps.
    expect(liveStep(working)?.words).toBe("drafting");
    expect(liveStep([working[0], working[2]])).toBeNull();
    // Limit plus one caps planned rows at PLANNED_STEPS_MAX.
    const capped = canvasSteps({
      stage: "working",
      trace: [],
      plannedSteps: Array.from({ length: PLANNED_STEPS_MAX + 1 }, (_, i) => `later ${i}`),
    });
    expect(capped).toHaveLength(PLANNED_STEPS_MAX);
    // Planned steps never outlive the job's end: a stopped job draws none either (item 325c).
    expect(
      canvasSteps({ stage: "cancelled", trace: [step("read")], plannedSteps: ["Send summary"] }).map((s) => [s.words, s.state]),
    ).toEqual([["read", "done"]]);
    // A step's text is cut at PLANNED_STEP_CHARS_MAX; one at the limit is kept whole.
    const exact = "a".repeat(PLANNED_STEP_CHARS_MAX);
    const long = canvasSteps({ stage: "working", trace: [], plannedSteps: [exact, exact + "b"] });
    expect(long[0].words).toBe(exact);
    expect(long[1].words).toBe("a".repeat(PLANNED_STEP_CHARS_MAX - 1) + "…");
    expect(canvasSteps({ stage: "checked", trace: [step("read")], plannedSteps: ["Send summary"] })).toHaveLength(1);
    // A proposed job with upcoming plannedSteps places the explicit approval wait row at trace.length followed by planned rows.
    const proposed = canvasSteps({
      stage: "proposed",
      trace: [step("read"), step("drafting", { result: "running" })],
      plannedSteps: ["Send once approved"],
    });
    expect(proposed.map((s) => s.state)).toEqual(["done", "waiting", "waiting", "planned"]);
    expect(proposed[2].words).toBe("Waiting for your yes");
  });

  it("shapes executed trace steps for the step-by-step Replay scrubber with optional saw snapshots", () => {
    const rows = replaySteps({
      stage: "checked",
      trace: [
        step("3 overdue invoices", { tool: "invoices.list", ms: 800, costSatang: null, tokens: null, saw: "Ploy, Mint, Tee" }),
        step("drafted replies", { tool: "draft_reply", ms: 31_000, costSatang: 98, tokens: 1_412, result: "pass" }),
      ],
    });
    expect(rows).toEqual([
      { tool: "invoices.list", words: "3 overdue invoices", state: "done", time: "0.8 s", cost: null, tokens: null, saw: "Ploy, Mint, Tee" },
      { tool: "draft_reply", words: "drafted replies", state: "done", time: "31 s", cost: "฿0.98", tokens: "1,412 tokens", saw: null },
    ]);
  });

  it("preserves completed prior step evidence before a middle-step failure and flags external write tools (#1156)", () => {
    expect(isExternalStepTool("email.send")).toBe(true);
    expect(isExternalStepTool("google.sheets.append")).toBe(true);
    expect(isExternalStepTool("invoices.list")).toBe(false);
    const kept = preservedStepEvidence({
      stage: "failed",
      trace: [
        step("Found 3 invoices", { tool: "invoices.list", saw: "Ploy, Mint, Tee", costSatang: 10 }),
        step("Email refused", { tool: "email.send", result: "fail" }),
        step("Follow-up", { tool: "summary.write", result: "pass" }),
      ],
    });
    expect(kept).toEqual([
      { index: 0, tool: "invoices.list", words: "Found 3 invoices", saw: "Ploy, Mint, Tee", time: "1.0 s", cost: "฿0.10" },
    ]);
  });

  it("enforces fail-closed completion and stepId deduplication on live steps (item 384b)", () => {
    // Live step with confirmedDone=false NEVER renders done even on a finished job stage.
    const unconfirmedOnFinished = canvasSteps({
      stage: "checked",
      trace: [
        step("Preparing the draft", {
          stepId: "a1:step:call_model",
          result: "running",
          confirmedDone: false,
          live: { kind: "call_model", status: "running", customerMasked: false },
        }),
      ],
    });
    expect(unconfirmedOnFinished).toHaveLength(1);
    expect(unconfirmedOnFinished[0].state).toBe("stopped");

    // Duplicate stepId rows collapse into one canvas step, keeping confirmed terminal state.
    const deduped = canvasSteps({
      stage: "working",
      trace: [
        step("Reading confirmed facts", {
          stepId: "a1:step:read_facts",
          result: "running",
          confirmedDone: false,
          live: { kind: "read_facts", status: "running", customerMasked: false },
        }),
        step("3 confirmed facts", {
          stepId: "a1:step:read_facts",
          result: "pass",
          confirmedDone: true,
          live: { kind: "read_facts", status: "done", customerMasked: false },
        }),
        step("Reading confirmed facts", {
          stepId: "a1:step:read_facts",
          result: "running",
          confirmedDone: false,
          live: { kind: "read_facts", status: "running", customerMasked: false },
        }),
      ],
    });
    expect(deduped).toHaveLength(1);
    expect(deduped[0]).toMatchObject({ words: "3 confirmed facts", state: "done" });

    // Terminal failure takes precedence over live.status="waiting", and non-terminal running never overwrites waiting (M3).
    const failedOverWaiting = canvasSteps({
      stage: "working",
      trace: [
        step("Waiting on approval", {
          stepId: "a1:step:ask",
          result: "fail",
          confirmedDone: false,
          live: { kind: "ask_approval", status: "waiting", customerMasked: false },
        }),
      ],
    });
    expect(failedOverWaiting[0]?.state).toBe("failed");

    const waitingPreserved = canvasSteps({
      stage: "working",
      trace: [
        step("Waiting on approval", {
          stepId: "a1:step:wait",
          result: "running",
          confirmedDone: false,
          ms: -1,
          live: { kind: "ask_approval", status: "waiting", customerMasked: false },
        }),
        step("Still running", {
          stepId: "a1:step:wait",
          result: "running",
          confirmedDone: false,
          ms: 500,
          live: { kind: "ask_approval", status: "running", customerMasked: false },
        }),
      ],
    });
    expect(waitingPreserved).toHaveLength(1);
    expect(waitingPreserved[0]?.state).toBe("waiting");
  });

  it("masks secrets and PII in multiJobPartSteps titles and blocked notes (M3)", () => {
    const masked = multiJobPartSteps([
      { partId: "p1", member: "ton", title: "Check 081-234-5678 token=secret1234", dependsOn: [], status: "failed" },
      { partId: "p2", member: "pim", title: "Post for ploy@shop.example", dependsOn: ["p1"], status: "blocked", blockedBy: "p1" },
    ]);
    expect(masked[0]?.title).not.toContain("081-234-5678");
    expect(masked[0]?.title).not.toContain("secret1234");
    expect(masked[1]?.title).not.toContain("ploy@shop.example");
    expect(masked[1]?.note).not.toContain("081-234-5678");
    expect(masked[1]?.note).not.toContain("secret1234");
  });

  it("projects multi-member job parts with waiting, blocked-by-failure, and stopped copy (item 385d)", () => {
    const waitingRows = multiJobPartSteps(
      [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
      ],
      (id) => (id === "ton" ? "Ton" : "Pim"),
    );
    expect(waitingRows).toEqual([
      { partId: "prices", member: "ton", title: "the prices", state: "current", note: null },
      { partId: "post", member: "pim", title: "Promo post", state: "planned", note: "Starts when Ton finishes the prices" },
    ]);

    const blockedRows = multiJobPartSteps([
      { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "failed", reason: "budget" },
      {
        partId: "post",
        member: "pim",
        title: "Promo post",
        dependsOn: ["prices"],
        status: "blocked",
        blockedBy: "prices",
        reason: "dependency_failed",
      },
      { partId: "stopped", member: "nam", title: "Customer reply", dependsOn: [], status: "cancelled", reason: "owner_stopped" },
    ]);
    expect(blockedRows).toEqual([
      { partId: "prices", member: "ton", title: "the prices", state: "failed", note: null },
      {
        partId: "post",
        member: "pim",
        title: "Promo post",
        state: "stopped",
        note: "Stopped because the prices could not finish",
        blockedBy: "prices",
      },
      {
        partId: "stopped",
        member: "nam",
        title: "Customer reply",
        state: "stopped",
        note: "Stopped with the rest of the job",
      },
    ]);
  });
});
