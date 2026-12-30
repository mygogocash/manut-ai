import { describe, expect, it } from "vitest";
import {
  LIVE_STEP_MASK,
  LIVE_STEP_VERSION,
  buildLiveStepEnd,
  buildLiveStepStart,
  decodeLiveStepEvent,
  decodeProviderEvent,
  foldLiveSteps,
  maskLiveStepText,
} from "../src/index";

const T0 = "2026-12-30T05:00:00.000Z";
const T1 = "2026-12-30T05:00:02.000Z";
const T2 = "2026-12-30T05:00:05.000Z";

describe("live step wire contract (item 384b)", () => {
  it("builds ProviderEvent-compatible start and end events that round-trip cleanly", () => {
    const start = buildLiveStepStart({
      stepId: "step:read_facts",
      kind: "read_facts",
      title: "Read confirmed facts",
      member: "nam",
      page: "facts",
      startedAt: T0,
    });
    const end = buildLiveStepEnd({
      stepId: "step:read_facts",
      kind: "read_facts",
      status: "done",
      detail: "3 confirmed facts",
      member: "nam",
      page: "facts",
      sources: [{ kind: "facts", lineIds: ["fact-1", "fact-2"], masked: true }],
      endedAt: T1,
    });

    // Standard ProviderEvent decoder accepts them without throwing or dropping as unknown.
    expect(decodeProviderEvent(start)).toMatchObject({ type: "toolStarted", id: "step:read_facts", call: { status: "running" } });
    expect(decodeProviderEvent(end)).toMatchObject({ type: "toolUpdated", id: "step:read_facts", update: { status: "completed" } });

    const folded = foldLiveSteps([
      { attemptId: "att-1", at: T0, event: start },
      { attemptId: "att-1", at: T1, event: end },
    ]);
    expect(folded).toHaveLength(1);
    expect(folded[0]).toMatchObject({
      stepId: "step:read_facts",
      attemptId: "att-1",
      kind: "read_facts",
      status: "done",
      serviceConfirmedDone: true,
      ms: 2_000,
      sources: [{ kind: "facts", lineIds: ["fact-1", "fact-2"], masked: true }],
      eventCount: 2,
    });
  });

  it("deduplicates duplicate or redelivered start and end reports into one step", () => {
    const start = buildLiveStepStart({
      stepId: "step:call_model",
      kind: "call_model",
      title: "Draft reply",
      member: "nam",
      startedAt: T0,
    });
    const end = buildLiveStepEnd({
      stepId: "step:call_model",
      kind: "call_model",
      status: "done",
      detail: "Draft ready",
      costSatang: 14,
      tokens: 420,
      endedAt: T1,
    });

    const folded = foldLiveSteps([
      { attemptId: "att-1", at: T0, event: start },
      { attemptId: "att-1", at: T0, event: start },
      { attemptId: "att-1", at: T1, event: end },
      { attemptId: "att-1", at: T1, event: end },
      // Late duplicate start after end must not duplicate or regress terminal done state.
      { attemptId: "att-1", at: T2, event: start },
      // Late conflicting end after done must not overwrite the settled verdict.
      { attemptId: "att-1", at: T2, event: buildLiveStepEnd({ stepId: "step:call_model", kind: "call_model", status: "failed", reason: "late_noise", endedAt: T2 }) },
    ]);

    expect(folded).toHaveLength(1);
    expect(folded[0]).toMatchObject({
      stepId: "step:call_model",
      status: "done",
      serviceConfirmedDone: true,
      startedAt: T0,
      endedAt: T1,
      ms: 2_000,
      costSatang: 14,
      tokens: 420,
      eventCount: 6,
    });
  });

  it("keeps same stepId across different attempts distinct", () => {
    const s1 = buildLiveStepStart({ stepId: "step:permissions", kind: "check_permissions", title: "Check permissions", member: "nam", startedAt: T0 });
    const s2 = buildLiveStepStart({ stepId: "step:permissions", kind: "check_permissions", title: "Check permissions", member: "ton", startedAt: T1 });
    const folded = foldLiveSteps([
      { attemptId: "att-1", at: T0, event: s1 },
      { attemptId: "att-2", at: T1, event: s2 },
    ]);
    expect(folded).toHaveLength(2);
    expect(folded.map((s) => s.attemptId)).toEqual(["att-1", "att-2"]);
  });

  it("never shows a step as done before the service explicitly confirms it (fail-closed)", () => {
    // 1. Plain start stays running.
    const started = buildLiveStepStart({ stepId: "step:a", kind: "call_model", title: "Drafting", startedAt: T0 });
    const runningFold = foldLiveSteps([{ attemptId: "att-1", at: T0, event: started }], { nowMs: Date.parse(T1) });
    expect(runningFold[0]).toMatchObject({ status: "running", serviceConfirmedDone: false, ms: 2_000 });

    // 2. Spoofed toolStarted claiming call.status="completed" and liveStep.status="done" STILL decodes as running!
    const spoofedStart = {
      type: "toolStarted",
      id: "step:spoof",
      call: { kind: "other", title: "Fake done", output: "", status: "completed", edits: [], startedAt: T0 },
      liveStep: { v: LIVE_STEP_VERSION, stepId: "step:spoof", kind: "call_model", status: "done" },
    };
    expect(decodeLiveStepEvent(spoofedStart)).toMatchObject({ phase: "started", stepId: "step:spoof" });
    const spoofedFold = foldLiveSteps([{ attemptId: "att-1", at: T0, event: spoofedStart }]);
    expect(spoofedFold[0]).toMatchObject({ status: "running", serviceConfirmedDone: false });

    // 3. toolUpdated with completed but cutOff=true NEVER confirms done.
    const cutOffUpdate = {
      type: "toolUpdated",
      id: "step:cut",
      update: { status: "completed", cutOff: true },
      liveStep: { v: LIVE_STEP_VERSION, stepId: "step:cut", kind: "call_model", status: "done" },
    };
    expect(decodeLiveStepEvent(cutOffUpdate)).toMatchObject({ phase: "ended", status: "stopped", serviceConfirmedDone: false });

    // 4. toolUpdated with missing/unknown liveStep.status NEVER confirms done even if update.status="completed".
    const ambiguousUpdate = {
      type: "toolUpdated",
      id: "step:ambig",
      update: { status: "completed" },
      liveStep: { v: LIVE_STEP_VERSION, stepId: "step:ambig", kind: "call_model", status: "almost_done" },
    };
    expect(decodeLiveStepEvent(ambiguousUpdate)).toMatchObject({ phase: "ended", status: "running", serviceConfirmedDone: false });

    // 5. An unclosed step whose parent attempt already ended (even outcome="done") becomes stopped, NEVER done!
    const unclosedOnEnded = foldLiveSteps(
      [{ attemptId: "att-1", at: T0, event: started }],
      { attemptOutcomes: new Map([["att-1", { status: "done", outcome: "done", live: false }]]) },
    );
    expect(unclosedOnEnded[0]).toMatchObject({ status: "stopped", serviceConfirmedDone: false });

    // 6. An unclosed step whose parent attempt ended awaiting_owner becomes waiting, NEVER done.
    const unclosedWaiting = foldLiveSteps(
      [{ attemptId: "att-1", at: T0, event: started }],
      { attemptOutcomes: new Map([["att-1", { status: "done", outcome: "awaiting_owner", live: false }]]) },
    );
    expect(unclosedWaiting[0]).toMatchObject({ status: "waiting", serviceConfirmedDone: false });
  });

  it("masks customer words, phone numbers, emails, Thai IDs, cards, and secrets identically to the job", () => {
    const customerWords = "Deliver pad thai to 99 Sukhumvit Soi 11, call 081-234-5678 or ploy@shop.example";
    // Valid Thai 13-digit national ID check digit: 1-1017-00203-45-0 (synthetic fixture).
    const thaiId = "1-1017-00203-45-0";
    const cardNumber = ["4111", "1111", "1111", "1111"].join("-");
    const syntheticPat = ["ghp", "1234567890abcdef1234567890"].join("_");
    const masked = maskLiveStepText(
      `Read: ${customerWords} ID ${thaiId} card ${cardNumber} token=supersecret123 ${syntheticPat}`,
      { customerTexts: [customerWords] },
    );
    expect(masked).not.toContain("Sukhumvit");
    expect(masked).not.toContain("081-234-5678");
    expect(masked).not.toContain("ploy@shop.example");
    expect(masked).not.toContain(thaiId);
    expect(masked).not.toContain(cardNumber);
    expect(masked).not.toContain("supersecret123");
    expect(masked).not.toContain(syntheticPat);
    expect(masked).not.toMatch(/\d+=/);
    expect(masked).toContain(LIVE_STEP_MASK);

    // Build + decode pipeline also masks customer words and PII out of start/end events.
    const start = buildLiveStepStart({
      stepId: "step:read_message",
      kind: "read_message",
      title: `Read message: ${customerWords}`,
      detail: "Customer phone 089-555-1234 and email user@example.com",
      customerMasked: true,
      mask: { customerTexts: [customerWords] },
      startedAt: T0,
    });
    const serialized = JSON.stringify(start);
    expect(serialized).not.toContain("Sukhumvit");
    expect(serialized).not.toContain("081-234-5678");
    expect(serialized).not.toContain("089-555-1234");
    expect(serialized).not.toContain("user@example.com");
  });

  it("rejects mismatched wire id and liveStep.stepId fail-closed", () => {
    const mismatched = {
      type: "toolStarted",
      id: "step:one",
      call: { kind: "read", title: "Read", output: "", status: "running", edits: [], startedAt: T0 },
      liveStep: { v: LIVE_STEP_VERSION, stepId: "step:two", kind: "read_facts" },
    };
    expect(decodeLiveStepEvent(mismatched)).toBeNull();
  });
});
