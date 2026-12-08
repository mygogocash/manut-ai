import { describe, expect, it } from "vitest";
import { InMemoryApprovalStore, openTransition, type ApprovalRecord } from "../src/index";
import {
  DEEP,
  ID,
  NO,
  YES,
  describeOp,
  explore,
  same,
  sameResult,
  specStep,
  viaWire,
  type AnyResult,
  type Op,
  type Report,
  type World,
} from "./model";

/// The search itself, its spec and its world, are in `model.ts`, which `cases.test.ts` also
/// walks to write the steps the Rust port must answer alike.
let explored: Report | undefined;
const report = (): Report => (explored ??= explore());

describe("every history in a small world keeps the approval rules", () => {
  it("finds no history that breaks a rule", { timeout: DEEP ? 600_000 : 30_000 }, () => {
    expect(report().violations).toEqual([]);
  });

  // A search that reached too little would pass by checking nothing, so it must have given every
  // answer the rules can give and every standing a surface can show.
  it("reaches every answer and every standing", { timeout: DEEP ? 600_000 : 30_000 }, () => {
    const { answers, standings, byStatus } = report();
    expect([...answers].sort()).toEqual(
      [
        "open:ok", "open:already_exists", "open:invalid",
        "revise:ok", "revise:not_found", "revise:already_decided", "revise:withdrawn", "revise:invalid",
        "withdraw:ok", "withdraw:not_found", "withdraw:already_decided",
        "decide:ok", "decide:not_found", "decide:already_decided", "decide:not_permitted", "decide:superseded",
        "decide:expired", "decide:changed", "decide:not_offered",
      ].sort(),
    );
    expect([...standings].sort()).toEqual(
      ["changed", "decided", "expired", "open", "superseded:attempt_ended", "superseded:not_found", "superseded:turn_ended", "superseded:withdrawn"].sort(),
    );
    expect(byStatus.pending ?? 0).toBeGreaterThan(0);
    expect(byStatus.decided ?? 0).toBeGreaterThan(0);
    expect(byStatus.withdrawn ?? 0).toBeGreaterThan(0);
  });

  // The edge of standing.ts's promise, kept visible for anyone adding a surface: a request someone
  // may not decide can read as open to them, and only `mayDecide` keeps the buttons away.
  it("shows that a surface must ask mayDecide as well as the standing", { timeout: DEEP ? 600_000 : 30_000 }, () => {
    expect(report().openToSomeoneRefused).toBeGreaterThan(0);
  });
});

describe("the in-memory store does what the rules do, and shares nothing with its callers", () => {
  /// Every sequence of up to four calls from a small set, through the store and through the rules
  /// side by side. After each call the caller scribbles on everything it handed in and got back;
  /// the store's record must still be the rules' record.
  const calls: readonly Op[] = [
    { op: "open", input: { id: ID, kind: "money", options: [YES, NO], expiresAt: 20, turnId: "t1", attemptId: "a1", detail: { amount: 125_000 } } },
    { op: "open", input: { id: ID, kind: "message", options: [YES] } },
    { op: "open", input: { id: ID, kind: "money", options: [] } },
    { op: "revise", input: { options: [YES], expiresAt: 30, turnId: "t2", detail: { amount: 99_000 } } },
    { op: "revise", input: { options: [YES, YES] } },
    { op: "withdraw" },
    { op: "decide", decision: { requestId: ID, optionId: "yes", seenRevision: 1, decidedBy: "o", role: "owner" }, running: { turnId: "t1", attemptId: "a1" } },
    { op: "decide", decision: { requestId: ID, optionId: "yes", seenRevision: 2, decidedBy: "o", role: "owner" }, running: { turnId: "t2" } },
    { op: "decide", decision: { requestId: ID, optionId: "no", seenRevision: 1, decidedBy: "h", role: "helper" }, running: {} },
    { op: "decide", decision: { requestId: ID, optionId: "ghost", seenRevision: 1, decidedBy: "o", role: "owner" }, running: {} },
    { op: "tick" },
  ];

  function scribble(value: unknown): void {
    if (typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) scribble(item);
      value.push({ id: "scribbled", label: "x", effect: "approve" });
      return;
    }
    for (const field of Object.keys(value)) {
      const inner = (value as Record<string, unknown>)[field];
      if (typeof inner === "object" && inner !== null) scribble(inner);
      else (value as Record<string, unknown>)[field] = typeof inner === "number" ? inner + 1 : "scribbled";
    }
  }

  /// Clones plain data directly without HTML structured-clone serialization overhead, preserving full isolation before `scribble`.
  function clonePlain<T>(value: T): T {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map((item) => clonePlain(item)) as unknown as T;
    const copy: Record<string, unknown> = {};
    for (const key in value as Record<string, unknown>) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        copy[key] = clonePlain((value as Record<string, unknown>)[key]);
      }
    }
    return copy as T;
  }

  async function run(sequence: readonly Op[]): Promise<string | undefined> {
    let now = 0;
    const store = new InMemoryApprovalStore({ now: () => now });
    let world: World = { now: 0 };
    for (const [index, template] of sequence.entries()) {
      const op = clonePlain(template);
      if (op.op === "tick") {
        now += 10;
        world = { ...world, now };
        continue;
      }
      const spec = specStep(world, op);
      // A copy, taken before any scribbling, because the rules' record shares `detail` with the call.
      if (spec.next !== undefined) world = { ...world, record: clonePlain(spec.next) };
      const result: AnyResult =
        op.op === "open" ? await store.open(op.input)
        : op.op === "revise" ? await store.revise(ID, op.input)
        : op.op === "withdraw" ? await store.withdraw(ID)
        : await store.decide(op.decision, { running: op.running });
      if (!sameResult(result, spec.result)) {
        return `call ${index + 1} answered ${JSON.stringify(result)}, the rules say ${JSON.stringify(spec.result)}`;
      }
      scribble(op);
      scribble(result);
      const stored = await store.get(ID);
      if (!same(stored, world.record)) {
        return `after call ${index + 1} the store holds ${JSON.stringify(stored)}, the rules ${JSON.stringify(world.record)}`;
      }
      scribble(stored);
    }
    return undefined;
  }

  it("agrees with the rules on every sequence of up to four calls", { timeout: 30_000 }, async () => {
    const failures: string[] = [];
    let sequences = 0;
    const prefix: Op[] = [];
    const walk = async (): Promise<void> => {
      if (prefix.length > 0) {
        sequences++;
        const problem = await run(prefix);
        if (problem !== undefined && failures.length < 5) failures.push(`${prefix.map(describeOp).join(" -> ")}\n  ${problem}`);
      }
      if (prefix.length === 4) return;
      for (const call of calls) {
        prefix.push(call);
        await walk();
        prefix.pop();
      }
    };
    await walk();
    expect(failures).toEqual([]);
    expect(sequences).toBe(11 + 11 ** 2 + 11 ** 3 + 11 ** 4);
  });
});

describe("what a request carries survives the wire", () => {
  /// `detail` is the one field the rules never read and store as given, so the search leaves it
  /// out. These are values a runtime can plausibly attach. `null` is stored as no detail, as the
  /// decoder reads it (wire.test.ts), so the record that comes back is the record that went.
  const details: readonly (readonly [string, unknown])[] = [
    ["none", undefined],
    ["null", null],
    ["empty text", ""],
    ["zero", 0],
    ["false", false],
    ["text", "Order #42"],
    ["an amount in satang", { amount: 125_000 }],
    ["a list", [1, 2]],
  ];

  it.each(details)("detail: %s", (_label, detail) => {
    const opened = openTransition(undefined, { id: ID, kind: "money", options: [YES, NO], ...(detail !== undefined ? { detail } : {}) }, 0);
    expect(opened.next).toBeDefined();
    const record = opened.next as ApprovalRecord;
    expect(viaWire.record(record)).toEqual(record);
  });
});
