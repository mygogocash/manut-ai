import {
  APPROVAL_KINDS,
  InMemoryApprovalStore,
  decideTransition,
  openTransition,
  reviseTransition,
  withdrawTransition,
  type ApprovalOption,
  type ApprovalRecord,
  type ApprovalStore,
  type Decision,
  type NewApprovalRequest,
  type RequestRevision,
  type Running,
} from "../src/index";
import type { Op, Step, World } from "./model";

/// The one case file the rules are held to in both languages (item 215): `test/cases.json`, read
/// by `cases.test.ts` here and by `apps/desktop/src-tauri/src/session_core/asks.rs` under
/// `cargo test`, as `mask-secrets` shares `secrets.cases.json` with `mask.rs` (item 205).
///
/// It holds two kinds of case, both written by running this package and never by hand:
///
/// - `contract`: every store the contract suite (`store-contract.ts`) made, as the calls it made
///   in order, each with the time on the store's clock and what the store answered. A port's store
///   replays the calls with its clock set to each time and must answer the same.
/// - `model`: steps of the model check's search (`model.ts`), each a record, a time, one operation
///   and what the transition answered and wrote. The search takes 1.2 million steps, far more than
///   a file in the repository should hold, so the file keeps the first step of every class the
///   rules tell apart (`modelClass`), which is about the size of the contract's part.
///
/// JSON has no `NaN` or infinity, and the rules refuse an expiry that is one, so a number that is
/// not finite is written as `{"$number": "NaN"}` (or `"Infinity"`, `"-Infinity"`) and read back.

export type ContractStep =
  | { readonly call: "open"; readonly now: number; readonly input: NewApprovalRequest; readonly result: unknown }
  | { readonly call: "revise"; readonly now: number; readonly requestId: string; readonly input: RequestRevision; readonly result: unknown }
  | { readonly call: "withdraw"; readonly now: number; readonly requestId: string; readonly result: unknown }
  | { readonly call: "decide"; readonly now: number; readonly decision: Decision; readonly running: Running; readonly result: unknown }
  | { readonly call: "get"; readonly now: number; readonly requestId: string; readonly result: unknown }
  | {
      readonly call: "standing";
      readonly now: number;
      readonly requestId: string;
      readonly view: { readonly seenRevision: number; readonly running: Running };
      readonly result: unknown;
    };

export interface ContractCase {
  readonly name: string;
  readonly steps: readonly ContractStep[];
}

export interface ModelCase {
  readonly record: ApprovalRecord | null;
  readonly now: number;
  readonly op: Exclude<Op, { readonly op: "tick" }>;
  readonly result: unknown;
  readonly next: ApprovalRecord | null;
}

export interface Cases {
  readonly contract: readonly ContractCase[];
  readonly model: readonly ModelCase[];
}

/// A value as the case file holds it: plain JSON, with `undefined` keys left out as JSON leaves
/// them, and numbers that are not finite marked so they survive.
export function toCaseJson(value: unknown): unknown {
  if (typeof value === "number") return Number.isFinite(value) ? value : { $number: String(value) };
  if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : toCaseJson(item)));
  if (typeof value === "object" && value !== null) {
    // Own data properties, so a detail's own `__proto__` key is kept and not taken for the copy's prototype.
    return Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined).map(([key, inner]) => [key, toCaseJson(inner)]));
  }
  return value;
}

/// Reads the case file's text, turning each marked number back into the number it stands for.
export function parseCases(text: string): Cases {
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const marked = (value as { $number?: unknown }).$number;
      if (typeof marked === "string" && Object.keys(value).length === 1) return Number(marked);
    }
    return value;
  }) as Cases;
}

/// The case file's text: one case to a line, so a change to the rules shows in a diff as the
/// cases it changed.
export function writeCases(cases: Cases): string {
  const lines = (items: readonly unknown[]): string => items.map((item) => JSON.stringify(toCaseJson(item))).join(",\n");
  return `{"contract": [\n${lines(cases.contract)}\n],\n"model": [\n${lines(cases.model)}\n]}\n`;
}

/// A store that records every call made on it and what it answered, around a real one.
///
/// Each call is written down when it is made, before its answer comes back, so calls the contract
/// races with `Promise.all` are kept in the order the store took them. The inner store does its
/// whole read and write before it returns its promise (`InMemoryApprovalStore`'s class comment), so
/// that order is the order it applied them.
export function recordingStore(now: () => number, steps: ContractStep[]): ApprovalStore {
  const inner = new InMemoryApprovalStore({ now });
  const record = <R>(step: { readonly call: ContractStep["call"]; readonly [field: string]: unknown }, answer: Promise<R>): Promise<R> => {
    const entry = { ...(toCaseJson(step) as object), now: now(), result: undefined as unknown } as { result: unknown };
    steps.push(entry as ContractStep);
    return answer.then((result) => {
      entry.result = toCaseJson(result ?? null);
      return result;
    });
  };
  return {
    open: (input) => record({ call: "open", input }, inner.open(input)),
    revise: (requestId, input) => record({ call: "revise", requestId, input }, inner.revise(requestId, input)),
    withdraw: (requestId) => record({ call: "withdraw", requestId }, inner.withdraw(requestId)),
    decide: (decision, context) => record({ call: "decide", decision, running: context.running }, inner.decide(decision, context)),
    get: (requestId) => record({ call: "get", requestId }, inner.get(requestId)),
    standing: (requestId, view) =>
      record({ call: "standing", requestId, view: { seenRevision: view.seenRevision, running: view.running } }, inner.standing(requestId, view)),
  };
}

/// The rules a port must follow, as functions, so a test can hand the replay a mutant of them and
/// see the case file catch it.
export interface Rules {
  readonly open: typeof openTransition;
  readonly revise: typeof reviseTransition;
  readonly withdraw: typeof withdrawTransition;
  readonly decide: typeof decideTransition;
}

export const PACKAGE_RULES: Rules = {
  open: openTransition,
  revise: reviseTransition,
  withdraw: withdrawTransition,
  decide: decideTransition,
};

/// What a set of rules answers and writes for one model case, in the case file's form.
export function runModelCase(rules: Rules, c: ModelCase): { result: unknown; next: unknown } {
  const record = c.record ?? undefined;
  const step =
    c.op.op === "open" ? rules.open(record, c.op.input, c.now)
    : c.op.op === "revise" ? rules.revise(record, c.op.input)
    : c.op.op === "withdraw" ? rules.withdraw(record, c.now)
    : rules.decide(record, c.op.decision, { running: c.op.running, now: c.now });
  return { result: toCaseJson(step.result), next: toCaseJson(step.next ?? null) };
}

/// Which class of the rules' distinctions a step of the search falls in. The case file keeps the
/// first step of each.
///
/// The class names the operation, the answer (with a superseded request's reason and an invalid
/// one's sentence), and what the rules read to reach it: the record's status, and for a pending
/// request whether the decider's role may decide its kind, whether the decision names it, whether
/// the option is offered, how the revision seen compares with the current one, how each stamp
/// compares with what runs (unknown on either side, equal or different), and where now stands
/// against the expiry. For an open or a revision it names the shape of what is asked: the kind, the
/// options, and whether each stamp, the expiry and the detail are missing, `null` or given. A
/// settled request answers the same whatever is asked of it, so its class is its status and the
/// answer. A rule that read anything else would be a new class, and a step of it would be missed
/// here; the model check itself still walks every step in this package.
const KNOWN_KINDS: ReadonlySet<string> = new Set<string>(APPROVAL_KINDS);
const PLAIN_TOKEN = /^[A-Za-z0-9_-]*$/;
const quoteJson = (value: string): string => (PLAIN_TOKEN.test(value) ? `"${value}"` : JSON.stringify(value));

/// Formats the JSON shape of an options list without allocating intermediate tuple arrays for the common 0-2 option lists.
function optionsClass(options: readonly ApprovalOption[]): string {
  const n = options.length;
  if (n === 0) return "[]";
  if (n === 1) {
    const o0 = options[0]!;
    return `[[${quoteJson(o0.id)},${quoteJson(o0.effect)}]]`;
  }
  if (n === 2) {
    const o0 = options[0]!;
    const o1 = options[1]!;
    return `[[${quoteJson(o0.id)},${quoteJson(o0.effect)}],[${quoteJson(o1.id)},${quoteJson(o1.effect)}]]`;
  }
  return JSON.stringify(options.map((option) => [option.id, option.effect]));
}

const presence = (value: unknown): string => (
  value === undefined ? "missing"
  : value === null ? "null"
  : typeof value === "number" && !Number.isFinite(value) ? "nonfinite"
  : "given"
);

const pair = (stamp: string | null | undefined, running: string | null | undefined): string =>
  stamp == null || running == null ? "unknown" : stamp === running ? "same" : "different";

const asked = (body: RequestRevision): string =>
  `${optionsClass(body.options)}|turn:${presence(body.turnId)}|attempt:${presence(body.attemptId)}|expiry:${presence(body.expiresAt)}|detail:${presence(body.detail)}`;

export function modelClass(world: World, op: Op, code: Step): string {
  const record = world.record;
  const answer = code.result.ok
    ? "ok"
    : code.result.refused === "superseded"
      ? `superseded:${code.result.reason}`
      : code.result.refused === "invalid"
        ? `invalid:${code.result.problem}`
        : code.result.refused;
  const head = `${op.op}|${record?.status ?? "empty"}|${answer}`;
  // A second withdrawal keeps the first one's time, so whether now has moved on from it is part of the class.
  if (op.op === "withdraw" && record?.status === "withdrawn") {
    return `${head}|${world.now === record.withdrawnAt ? "same-time" : "later"}`;
  }
  if (record !== undefined && record.status !== "pending") return head;
  switch (op.op) {
    case "tick":
    case "withdraw":
      return head;
    case "open": {
      const id = op.input.id === "" ? "id:empty" : "id:given";
      // A refused open writes nothing and answers only a sentence, so its class is which of the
      // things `requestProblem` checks are wrong, and not the stamps it never reached.
      if (!code.result.ok) {
        return `${head}|${id}|known:${KNOWN_KINDS.has(op.input.kind)}|${optionsClass(op.input.options)}|expiry:${presence(op.input.expiresAt)}`;
      }
      return `${head}|${id}|kind:${op.input.kind}|${asked(op.input)}`;
    }
    case "revise":
      // What the request carried before is in the class too: a revision replaces it, a missing
      // stamp included, and a port that kept an old stamp would differ only where there was one.
      return `${head}|revision:${record?.request.revision ?? 0}|had-turn:${presence(record?.request.turnId)}|had-attempt:${presence(record?.request.attemptId)}|had-expiry:${presence(record?.request.expiresAt)}|${asked(op.input)}`;
    case "decide": {
      if (record === undefined) return head;
      const request = record.request;
      const matched = request.options.find((option) => option.id === op.decision.optionId);
      const expiry =
        request.expiresAt === undefined ? "none"
        : world.now < request.expiresAt ? "before"
        : world.now === request.expiresAt ? "at"
        : "after";
      return `${head}|kind:${request.kind}|role:${op.decision.role}|named:${op.decision.requestId === request.id}|offered:${matched !== undefined}|effect:${matched?.effect ?? "none"}|seen:${Math.sign(op.decision.seenRevision - request.revision)}|turn:${pair(request.turnId, op.running.turnId)}|attempt:${pair(request.attemptId, op.running.attemptId)}|expiry:${expiry}`;
    }
  }
}
