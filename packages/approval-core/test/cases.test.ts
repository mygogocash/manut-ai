import { describe, expect, it } from "vitest";
import { InMemoryApprovalStore, type ApprovalStore } from "../src/index";
import {
  PACKAGE_RULES,
  modelClass,
  parseCases,
  recordingStore,
  runModelCase,
  toCaseJson,
  writeCases,
  type Cases,
  type ContractCase,
  type ContractStep,
  type ModelCase,
  type Rules,
} from "./cases";
import casesText from "./cases.json?raw";
import { DEEP, explore } from "./model";
import { approvalStoreContract } from "./store-contract";

/// The case file the desktop's Rust port of the rules passes too (`cases.ts` says what it holds).
///
/// This file writes it and holds the package to it. The contract suite runs here once more, on a
/// store that records each call, and the model check's search runs once more, keeping a step of
/// every class. The text that gives must be the file's text, so CI fails when a change to the
/// rules or their tests has not been written to the file: run
/// `UPDATE_APPROVAL_CASES=1 pnpm --filter @manut/approval-core exec vitest run test/cases.test.ts`
/// and commit the file with the change, and the Rust port is then held to the new answers too.

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const UPDATE = env?.UPDATE_APPROVAL_CASES === "1";

const recorded: ContractCase[] = [];
const storesPerTest = new Map<string, number>();

approvalStoreContract("cases", (now) => {
  const test = (expect.getState().currentTestName ?? "a test with no name").replace(/^cases: /, "");
  const count = (storesPerTest.get(test) ?? 0) + 1;
  storesPerTest.set(test, count);
  const steps: ContractStep[] = [];
  recorded.push({ name: count === 1 ? test : `${test} (store ${count})`, steps });
  return recordingStore(now, steps);
});

let fresh: string | undefined;
/** The file's text as the package answers now, made once, after the contract tests have recorded their cases. */
const freshText = (): string => (fresh ??= writeCases(generate()));

function generate(): Cases {
  const model = new Map<string, ModelCase>();
  const report = explore((world, op, code) => {
    if (op.op === "tick") return;
    const key = modelClass(world, op, code);
    if (model.has(key)) return;
    model.set(key, { record: world.record ?? null, now: world.now, op, result: code.result, next: code.next ?? null });
  });
  // A rule that differs from the specification must fail here, before any case from it is written to the shared file.
  if (report.violations.length > 0) throw new Error(`the model check found violations, so cases.json was not written:\n${report.violations.join("\n")}`);
  return { contract: recorded, model: [...model.values()] };
}

/// The first line where two texts part, for a failure that says where rather than printing both.
function firstDifference(want: string, have: string): string | undefined {
  if (want === have) return undefined;
  const a = want.split("\n");
  const b = have.split("\n");
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    if (a[index] !== b[index]) return `line ${index + 1}:\n  the file:    ${a[index] ?? "(none)"}\n  the package: ${b[index] ?? "(none)"}`;
  }
  return "the texts differ in their line ends";
}

/// Structural equality on the case file's plain JSON. Key order is ignored.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/// Replays every contract case on a fresh store from `makeStore`, its clock set to each step's
/// time, and returns the steps whose answer differs.
async function replayContract(cases: readonly ContractCase[], makeStore: (now: () => number) => ApprovalStore): Promise<string[]> {
  const failures: string[] = [];
  for (const c of cases) {
    let clock = 0;
    const store = makeStore(() => clock);
    for (const [index, step] of c.steps.entries()) {
      clock = step.now;
      const answer =
        step.call === "open" ? await store.open(step.input)
        : step.call === "revise" ? await store.revise(step.requestId, step.input)
        : step.call === "withdraw" ? await store.withdraw(step.requestId)
        : step.call === "decide" ? await store.decide(step.decision, { running: step.running })
        : step.call === "get" ? await store.get(step.requestId)
        : await store.standing(step.requestId, step.view);
      const have = toCaseJson(answer ?? null);
      if (!same(have, toCaseJson(step.result))) {
        failures.push(`${c.name}, step ${index + 1} (${step.call}): answered ${JSON.stringify(have)}, the file says ${JSON.stringify(step.result)}`);
      }
    }
  }
  return failures;
}

function replayModel(cases: readonly ModelCase[], rules: Rules): string[] {
  const failures: string[] = [];
  for (const [index, c] of cases.entries()) {
    const have = runModelCase(rules, c);
    const want = { result: toCaseJson(c.result), next: toCaseJson(c.next) };
    if (!same(have, want)) failures.push(`model case ${index + 1}: answered ${JSON.stringify(have)}, the file says ${JSON.stringify(want)}`);
  }
  return failures;
}

describe("cases.json, the rules' one case file", () => {
  // The search's reductions decide which steps are kept, so the file is written from the gate's
  // search; the deep run checks the rules and leaves the file alone.
  it.skipIf(DEEP)("is exactly what the package answers now", { timeout: 30_000 }, async () => {
    const text = freshText();
    if (UPDATE) {
      // Node's own module, imported by a name the type check does not resolve, since the package
      // has no Node types (raw.d.ts) and only this one path, run by hand, writes a file.
      const nodeFs: string = "node:fs";
      const fs = (await import(/* @vite-ignore */ nodeFs)) as { writeFileSync(path: URL, text: string): void };
      fs.writeFileSync(new URL("./cases.json", import.meta.url), text);
      return;
    }
    const difference = firstDifference(casesText, text);
    expect(difference, "cases.json is not current: run UPDATE_APPROVAL_CASES=1 vitest run test/cases.test.ts").toBeUndefined();
  });

  // In update mode the file was just rewritten from the search, so the same text is what is replayed; otherwise the committed
  // file is, and the first test above checks it for drift. It is read when a test first needs it, not while the tests are being
  // collected, since the contract cases it holds are recorded by the contract tests as they run.
  let loaded: Cases | undefined;
  const load = (): Cases => (loaded ??= parseCases(UPDATE ? freshText() : casesText));
  const cases = {
    get contract() { return load().contract; },
    get model() { return load().model; },
  };

  it("holds every contract test and the search's classes", () => {
    expect(cases.contract.length).toBeGreaterThanOrEqual(30);
    expect(cases.model.length).toBeGreaterThanOrEqual(1_000);
    const calls = new Set(cases.contract.flatMap((c) => c.steps.map((step) => step.call)));
    expect([...calls].sort()).toEqual(["decide", "get", "open", "revise", "standing", "withdraw"]);
    // A non-finite expiry, which only the marked form can carry, is among them.
    expect(cases.model.some((c) => c.op.op !== "withdraw" && c.op.op !== "decide" && Number.isNaN(c.op.input.expiresAt))).toBe(true);
  });

  it("holds a withdrawal repeated at a later time, an option with an empty id, and keeps an own __proto__ key", () => {
    expect(cases.model.some((c) => c.op.op === "withdraw" && c.record?.status === "withdrawn" && c.now > c.record.withdrawnAt && c.next === null)).toBe(true);
    expect(cases.model.some((c) => c.op.op === "open" && c.op.input.options.some((o) => o.id === ""))).toBe(true);
    const copy = toCaseJson(JSON.parse('{"__proto__": {"a": 1}, "b": undefined}'.replace(', "b": undefined', ""))) as Record<string, unknown>;
    expect(Object.keys(copy)).toEqual(["__proto__"]);
  });

  it("the package's store answers every contract case as the file says", async () => {
    expect(await replayContract(cases.contract, (now) => new InMemoryApprovalStore({ now }))).toEqual([]);
  });

  it("the package's transitions answer every model case as the file says", () => {
    expect(replayModel(cases.model, PACKAGE_RULES)).toEqual([]);
  });

  // The file is only a gate if it catches a wrong rule. Each mutant is a mistake a port could make;
  // `asks.rs` has the same ones.
  const mutants: Record<string, Rules> = {
    "an expiry one moment late": {
      ...PACKAGE_RULES,
      decide: (record, decision, context) =>
        PACKAGE_RULES.decide(record, decision, { ...context, now: record?.request.expiresAt === context.now ? context.now - 1 : context.now }),
    },
    "a helper may decide money": {
      ...PACKAGE_RULES,
      decide: (record, decision, context) => {
        const step = PACKAGE_RULES.decide(record, { ...decision, role: decision.role === "helper" ? "owner" : decision.role }, context);
        if (!step.result.ok || step.next?.status !== "decided") return step;
        const settled = { ...step.result.decision, role: decision.role };
        return { result: { ok: true, decision: settled }, next: { ...step.next, decision: settled } };
      },
    },
    "a decided request settles again": {
      ...PACKAGE_RULES,
      decide: (record, decision, context) =>
        PACKAGE_RULES.decide(record?.status === "decided" ? { status: "pending", request: record.request } : record, decision, context),
    },
    "a revision keeps the stamps it does not name": {
      ...PACKAGE_RULES,
      revise: (record, next) => PACKAGE_RULES.revise(record, { turnId: record?.request.turnId ?? null, attemptId: record?.request.attemptId ?? null, ...next }),
    },
    // Writes nothing and changes only the time it returns, so only a case asked after the first withdrawal can catch it.
    "a second withdrawal answers with the clock": {
      ...PACKAGE_RULES,
      withdraw: (record, now) => {
        const step = PACKAGE_RULES.withdraw(record, now);
        return record?.status === "withdrawn" && step.result.ok ? { ...step, result: { ok: true, withdrawnAt: now } } : step;
      },
    },
  };

  it.each(Object.keys(mutants))("catches a mutant of the rules: %s", (name) => {
    expect(replayModel(cases.model, mutants[name] as Rules).length).toBeGreaterThan(0);
  });

  it("catches a store that settles a request twice", async () => {
    const twice = (now: () => number): ApprovalStore => {
      const store = new InMemoryApprovalStore({ now });
      return {
        open: (input) => store.open(input),
        revise: (id, next) => store.revise(id, next),
        withdraw: (id) => store.withdraw(id),
        get: (id) => store.get(id),
        standing: (id, view) => store.standing(id, view),
        // Every decision is weighed on a fresh copy of the request, so none ever hears that it
        // came second.
        decide: async (decision, context) => {
          const record = await store.get(decision.requestId);
          if (record?.status !== "decided") return store.decide(decision, context);
          const fresh = new InMemoryApprovalStore({ now });
          await fresh.open({ ...record.request });
          return fresh.decide({ ...decision, seenRevision: 1 }, context);
        },
      };
    };
    expect((await replayContract(cases.contract, twice)).length).toBeGreaterThan(0);
  });
});
