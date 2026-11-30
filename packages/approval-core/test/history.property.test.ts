import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { APPROVAL_KINDS, InMemoryApprovalStore, type ApprovalRecord, type Decision, type NewApprovalRequest, type SettledDecision } from "../src/index";

const text = fc.string({ unit: "binary", minLength: 1, maxLength: 40 });
const options = [{ id: "yes", label: "Approve", effect: "approve" }, { id: "no", label: "Decline", effect: "decline" }] as const;
const kind = fc.constantFrom(...APPROVAL_KINDS);
const event = fc.record({
  type: fc.constantFrom("open", "revise", "withdraw", "decide", "tick"),
  choice: fc.constantFrom("yes", "no", "not-offered"),
  role: fc.constantFrom("owner", "helper", "unknown"),
  seen: fc.integer({ min: 0, max: 60 }),
  tick: fc.integer({ min: 0, max: 10 }),
});

describe("approval histories", () => {
  it("matches an independent settle-once model for arbitrary histories", async () => {
    await fc.assert(fc.asyncProperty(text, kind, fc.array(event, { minLength: 1, maxLength: 60 }), async (id, approvalKind, events) => {
      let now = 0;
      const store = new InMemoryApprovalStore({ now: () => now });
      const request: NewApprovalRequest = { id, kind: approvalKind, options, expiresAt: 30 };
      let state: "missing" | "pending" | "withdrawn" | "decided" = "missing";
      let revision = 0;
      let first: SettledDecision | undefined;
      for (const [index, step] of events.entries()) {
        if (step.type === "tick") now += step.tick;
        if (step.type === "open") {
          const result = await store.open(request);
          expect(result.ok).toBe(state === "missing");
          if (state === "missing") { state = "pending"; revision = 1; }
        }
        if (step.type === "revise") {
          const result = await store.revise(id, { options, expiresAt: 30 });
          expect(result.ok).toBe(state === "pending");
          if (state === "pending") revision++;
        }
        if (step.type === "withdraw") {
          const result = await store.withdraw(id);
          expect(result.ok).toBe(state === "pending" || state === "withdrawn");
          if (state === "pending") state = "withdrawn";
        }
        if (step.type === "decide") {
          const authorized = step.role === "owner" || (step.role === "helper" && (approvalKind === "message" || approvalKind === "reply"));
          const accepted = state === "pending" && authorized && now < 30 && step.seen === revision && step.choice !== "not-offered";
          const decision = { requestId: id, optionId: step.choice, seenRevision: step.seen, decidedBy: `surface-${index}`, role: step.role } as Decision;
          const result = await store.decide(decision, { running: {} });
          expect(result.ok).toBe(accepted);
          if (accepted) {
            first = { requestId: id, optionId: step.choice, seenRevision: revision, decidedBy: decision.decidedBy, role: decision.role, decidedAt: now };
            state = "decided";
          }
        }
        const record = await store.get(id);
        expect(record?.status ?? "missing").toBe(state);
        if (record) expect(record.request.revision).toBe(revision);
        if (record?.status === "decided") expect(record.decision).toEqual(first);
      }
    }), propertyOptions);
  });

  it("concurrent surfaces settle exactly once and cannot reopen, revise or withdraw the winner", async () => {
    await fc.assert(fc.asyncProperty(text, kind, fc.array(fc.record({ who: text, no: fc.boolean() }), { minLength: 2, maxLength: 20 }), async (id, approvalKind, surfaces) => {
      const store = new InMemoryApprovalStore({ now: () => 1 });
      const request: NewApprovalRequest = { id, kind: approvalKind, options };
      expect((await store.open(request)).ok).toBe(true);
      const results = await Promise.all(surfaces.map(({ who, no }) => store.decide({ requestId: id, optionId: no ? "no" : "yes", seenRevision: 1, decidedBy: who, role: "owner" }, { running: {} })));
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      const winner = (await store.get(id)) as Extract<ApprovalRecord, { status: "decided" }>;
      for (const result of results.slice(1)) expect(result).toEqual({ ok: false, refused: "already_decided", decision: winner.decision });
      expect((await store.open(request)).ok).toBe(false);
      expect((await store.revise(id, { options })).ok).toBe(false);
      expect((await store.withdraw(id)).ok).toBe(false);
      expect(await store.get(id)).toEqual(winner);
    }), propertyOptions);
  });

  it("a stale revision or ended turn or attempt never settles a new ask", async () => {
    await fc.assert(fc.asyncProperty(text, text, fc.integer({ min: 1, max: 12 }), async (turn, attempt, revisions) => {
      const store = new InMemoryApprovalStore({ now: () => 1 });
      const running = { turnId: turn, attemptId: attempt };
      await store.open({ id: "request", kind: "command", options, ...running });
      for (let i = 0; i < revisions; i++) await store.revise("request", { options, ...running });
      const decision: Decision = { requestId: "request", optionId: "yes", seenRevision: revisions + 1, decidedBy: "owner", role: "owner" };
      expect((await store.decide({ ...decision, seenRevision: revisions }, { running })).ok).toBe(false);
      expect((await store.decide(decision, { running: { ...running, turnId: turn + "!" } })).ok).toBe(false);
      expect((await store.decide(decision, { running: { ...running, attemptId: attempt + "!" } })).ok).toBe(false);
      expect((await store.get("request"))?.status).toBe("pending");
      expect((await store.decide(decision, { running })).ok).toBe(true);
    }), propertyOptions);
  });

  it("mutating inputs and returned records never changes a stored request or decision", async () => {
    await fc.assert(fc.asyncProperty(text, text, async (original, replacement) => {
      const store = new InMemoryApprovalStore({ now: () => 1 });
      const input = { id: "request", kind: "message" as const, options: options.map((option) => ({ ...option })), detail: { text: original } };
      await store.open(input);
      input.detail.text = replacement;
      input.options.length = 0;
      const record = await store.get("request");
      if (!record) throw new Error("The opened request is missing.");
      (record.request.detail as { text: string }).text = replacement;
      expect((await store.get("request"))?.request.detail).toEqual({ text: original });
      const result = await store.decide({ requestId: "request", optionId: "yes", seenRevision: 1, decidedBy: original, role: "owner" }, { running: {} });
      expect(result.ok).toBe(true);
      if (result.ok) (result.decision as { decidedBy: string }).decidedBy = replacement + "!";
      expect(await store.get("request")).toMatchObject({ status: "decided", decision: { decidedBy: original } });
    }), propertyOptions);
  });
});
