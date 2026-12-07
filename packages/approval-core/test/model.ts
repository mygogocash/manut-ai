import {
  APPROVAL_KINDS,
  decideTransition,
  decodeDecision,
  decodeRecord,
  decodeStanding,
  encodeDecision,
  encodeRecord,
  encodeStanding,
  openTransition,
  requestStanding,
  reviseTransition,
  withdrawTransition,
  type ApprovalKind,
  type ApprovalOption,
  type ApprovalRecord,
  type ApprovalRequest,
  type DecideResult,
  type Decision,
  type NewApprovalRequest,
  type OpenResult,
  type RequestRevision,
  type ReviseResult,
  type Role,
  type Running,
  type SettledDecision,
  type Standing,
  type WireRecord,
  type WireStanding,
  type WithdrawResult,
} from "../src/index";

/// An exhaustive check of the approval rules: every history of opening, revising, withdrawing,
/// deciding and letting time pass in a small world, each step compared with the rules as the
/// comments in `src/` state them.
///
/// Why a small world is enough. The rules do no arithmetic on what they compare except a
/// revision's `+ 1`. They ask whether two ids are equal or one is missing, whether now is before,
/// at or after an expiry, whether a revision is lower than, equal to or higher than the one seen,
/// whether a role may decide a kind, and whether an option was offered. The values below give
/// every answer to every one of those questions, in every order the operations can be called. So
/// a rule that holds for every history here holds for every case the code tells apart, and a
/// broken rule shows up as the shortest history that breaks it. It is exhaustive over the values
/// it generates, not over every input the rules could be given.
///
/// The expected answers come from the `spec*` functions, written from the comments alone and
/// never by calling the code under test, so a disagreement means the code or its comment is wrong.
///
/// The gate runs a reduced search of about a second. `APPROVAL_MODEL_DEEP=1` runs it without the
/// reductions (every kind, `null` stamps, opening at every time, settled requests checked again at
/// every later time, one revision more), which takes under a minute. Each reduction
/// rests on something the source shows, named where it is made, and the deep run is how to check
/// that a change to the source has not broken one.
export const DEEP = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.APPROVAL_MODEL_DEEP === "1";

export const YES: ApprovalOption = { id: "yes", label: "Yes", effect: "approve" };
export const NO: ApprovalOption = { id: "no", label: "No", effect: "decline" };

/// What a request may offer: both answers, or approve alone, so "no" is offered at one revision
/// and not at the next.
const OFFERED: readonly (readonly ApprovalOption[])[] = [[YES, NO], [YES]];

/// What no request may ask: nothing to choose, one id twice, and an effect that is neither approve
/// nor decline (the "approve always" a standing approval would need).
const UNASKABLE: readonly (readonly ApprovalOption[])[] = [
  [],
  [YES, YES],
  [{ id: "", label: "Yes", effect: "approve" }],
  [{ id: "always", label: "Always", effect: "always" as ApprovalOption["effect"] }],
];

/// The clock only moves forward through these. Expiries at 10 and 20 put each time before, at and
/// after one of them, and two expiries tell the current revision's expiry from an old one.
const TIMES = [0, 10, 20, 30] as const;
const EXPIRIES = [undefined, 10, 20] as const;

/// A stamp or a running value may be missing, `null` (as a database row reads back), or one of two
/// ids, which gives missing, equal and different against any other. Reduced: `binding.ts` and
/// `buildRequest` treat `null` exactly as missing (`== null`), which `rules.test.ts` checks pair by
/// pair, so the gate's search leaves `null` to the opens and to the deep run.
const ALL_TURNS = [undefined, null, "t1", "t2"] as const;
const ALL_ATTEMPTS = [undefined, null, "a1", "a2"] as const;
const TURNS: readonly (string | null | undefined)[] = DEEP ? ALL_TURNS : [undefined, "t1", "t2"];
const ATTEMPTS: readonly (string | null | undefined)[] = DEEP ? ALL_ATTEMPTS : [undefined, "a1", "a2"];

/// A role and a kind this build does not know, as a newer client might send.
const UNKNOWN_ROLE = "admin" as Role;
const UNKNOWN_KIND = "refund_everything" as ApprovalKind;
const ROLES_TRIED: readonly Role[] = ["owner", "helper", UNKNOWN_ROLE];
const OPTION_IDS = ["yes", "no", "ghost"] as const;

/// Every kind may be opened, but the search goes on from one kind a helper may decide and one only
/// the owner may. Reduced: the rules read a request's kind only through `mayDecide` and
/// `requestProblem` (transitions.ts), so kinds with the same row in `mayDecide` behave alike.
const KINDS_SEARCHED: ReadonlySet<string> = new Set<string>(DEEP ? APPROVAL_KINDS : ["message", "money"]);

/// Revisions go up to `MAX_REVISION + 1`: a request at the cap is still decided and withdrawn, but
/// not revised again.
const MAX_REVISION = DEEP ? 3 : 2;
export const ID = "r";

export type Op =
  | { readonly op: "tick" }
  | { readonly op: "open"; readonly input: NewApprovalRequest }
  | { readonly op: "revise"; readonly input: RequestRevision }
  | { readonly op: "withdraw" }
  | { readonly op: "decide"; readonly decision: Decision; readonly running: Running };

/// One point in a history: the record as stored, the time, and two facts the history itself
/// remembers apart from the record, so a record that lost or replaced them would be caught.
export interface World {
  readonly record?: ApprovalRecord;
  readonly now: number;
  /// The first decision the rules accepted in this history.
  readonly first?: SettledDecision;
  /// When the request was first withdrawn in this history.
  readonly withdrawnAt?: number;
}

export type AnyResult = OpenResult | ReviseResult | WithdrawResult | DecideResult;
export interface Step {
  readonly result: AnyResult;
  readonly next?: ApprovalRecord;
}

/// What a tick answers, for both sides; it changes only the clock.
const TICKED: AnyResult = { ok: true, withdrawnAt: -1 };

function stamp(turnId: string | null | undefined, attemptId: string | null | undefined): Running {
  return { ...(turnId !== undefined ? { turnId } : {}), ...(attemptId !== undefined ? { attemptId } : {}) };
}

function expiry(expiresAt: number | undefined): { expiresAt?: number } {
  return expiresAt !== undefined ? { expiresAt } : {};
}

// ---------------------------------------------------------------------------------------------
// The rules, restated from the comments.
// ---------------------------------------------------------------------------------------------

const KNOWN_KINDS: ReadonlySet<string> = new Set<string>(APPROVAL_KINDS);
const isKnownKind = (kind: string): boolean => KNOWN_KINDS.has(kind);
const known = (value: string | null | undefined): value is string => value != null;

/// roles.ts: the owner decides every kind; a helper decides private messages and replies only;
/// a role or kind this build does not recognise decides nothing.
function specMayDecide(role: Role, kind: ApprovalKind): boolean {
  if (!isKnownKind(kind)) return false;
  return role === "owner" || (role === "helper" && (kind === "message" || kind === "reply"));
}

/// transitions.ts `requestProblem`: a known kind, at least one option, unique non-empty ids, every
/// effect approve or decline, and an expiry that is a finite time when there is one.
function specAskable(kind: ApprovalKind, body: { readonly options: readonly ApprovalOption[]; readonly expiresAt?: number }): boolean {
  const options = body.options;
  const count = options.length;
  if (!isKnownKind(kind) || count === 0) return false;
  // Check ids, uniqueness, and effects without allocating intermediate arrays for the common 1- or 2-option lists.
  let seen: Set<string> | undefined;
  for (let i = 0; i < count; i++) {
    const option = options[i]!;
    if (typeof option.id !== "string" || option.id === "") return false;
    if (option.effect !== "approve" && option.effect !== "decline") return false;
    if (count === 2) {
      if (i === 1 && options[0]!.id === option.id) return false;
    } else if (count > 2) {
      seen ??= new Set<string>();
      if (seen.has(option.id)) return false;
      seen.add(option.id);
    }
  }
  return body.expiresAt === undefined || Number.isFinite(body.expiresAt);
}

/// types.ts and binding.ts: the stored request keeps known fields only; a stamp or a detail that is
/// missing or `null` is left out, since `null` is how a stored row says "none"; a revision replaces
/// everything asked, stamps and expiry included.
function specRequest(id: string, kind: ApprovalKind, body: RequestRevision, revision: number, createdAt: number): ApprovalRequest {
  return {
    id,
    kind,
    options: body.options.map((option) => ({ id: option.id, label: option.label, effect: option.effect })),
    revision,
    createdAt,
    ...(body.turnId != null ? { turnId: body.turnId } : {}),
    ...(body.attemptId != null ? { attemptId: body.attemptId } : {}),
    ...(body.expiresAt !== undefined ? { expiresAt: body.expiresAt } : {}),
    ...(body.detail != null ? { detail: body.detail } : {}),
  };
}

/// standing.ts, in its stated order: decided, withdrawn, a turn then an attempt no longer running
/// (two ids disagree only when both are known), expired (`expiresAt` is the first instant it can no
/// longer be decided), then a revision other than the one seen.
function specStanding(record: ApprovalRecord | undefined, seen: number, running: Running, now: number): Standing {
  if (record === undefined) return { state: "superseded", reason: "not_found" };
  if (record.status === "decided") return { state: "decided", reason: "decided", decision: record.decision };
  if (record.status === "withdrawn") return { state: "superseded", reason: "withdrawn" };
  const request = record.request;
  if (known(request.turnId) && known(running.turnId) && request.turnId !== running.turnId) {
    return { state: "superseded", reason: "turn_ended" };
  }
  if (known(request.attemptId) && known(running.attemptId) && request.attemptId !== running.attemptId) {
    return { state: "superseded", reason: "attempt_ended" };
  }
  if (request.expiresAt !== undefined && now >= request.expiresAt) {
    return { state: "expired", reason: "expired", expiredAt: request.expiresAt };
  }
  if (seen !== request.revision) return { state: "changed", reason: "revised", currentRevision: request.revision };
  return { state: "open", reason: "waiting" };
}

/// transitions.ts `evaluateDecision` and store.ts: a decided request answers who decided first,
/// before anything else; then who may decide comes before when; then the standing; then whether
/// the option was offered at the revision seen. Only an accepted decision writes.
function specDecide(record: ApprovalRecord | undefined, decision: Decision, running: Running, now: number): Step {
  if (record === undefined || record.request.id !== decision.requestId) return { result: { ok: false, refused: "not_found" } };
  if (record.status === "decided") return { result: { ok: false, refused: "already_decided", decision: record.decision } };
  if (!specMayDecide(decision.role, record.request.kind)) return { result: { ok: false, refused: "not_permitted" } };
  const standing = specStanding(record, decision.seenRevision, running, now);
  switch (standing.state) {
    case "superseded":
      return standing.reason === "not_found"
        ? { result: { ok: false, refused: "not_found" } }
        : { result: { ok: false, refused: "superseded", reason: standing.reason } };
    case "expired":
      return { result: { ok: false, refused: "expired", expiredAt: standing.expiredAt } };
    case "changed":
      return { result: { ok: false, refused: "changed", currentRevision: standing.currentRevision } };
    case "decided":
      throw new Error("a decided record was handled above");
    case "open":
      break;
  }
  if (!record.request.options.some((option) => option.id === decision.optionId)) {
    return { result: { ok: false, refused: "not_offered" } };
  }
  const settled: SettledDecision = {
    requestId: decision.requestId,
    optionId: decision.optionId,
    seenRevision: decision.seenRevision,
    decidedBy: decision.decidedBy,
    role: decision.role,
    decidedAt: now,
  };
  return { result: { ok: true, decision: settled }, next: { status: "decided", request: record.request, decision: settled } };
}

/// What each operation should do, from the comments on `openTransition`, `reviseTransition` and
/// `withdrawTransition`.
export function specStep(world: World, op: Op): Step {
  const record = world.record;
  switch (op.op) {
    case "tick":
      return { result: TICKED };
    case "open": {
      if (record !== undefined) return { result: { ok: false, refused: "already_exists" } };
      if (typeof op.input.id !== "string" || op.input.id === "" || !specAskable(op.input.kind, op.input)) {
        return { result: { ok: false, refused: "invalid", problem: "" } };
      }
      const request = specRequest(op.input.id, op.input.kind, op.input, 1, world.now);
      return { result: { ok: true, request }, next: { status: "pending", request } };
    }
    case "revise": {
      if (record === undefined) return { result: { ok: false, refused: "not_found" } };
      if (record.status === "decided") return { result: { ok: false, refused: "already_decided", decision: record.decision } };
      if (record.status === "withdrawn") return { result: { ok: false, refused: "withdrawn" } };
      const current = record.request;
      if (!specAskable(current.kind, op.input)) return { result: { ok: false, refused: "invalid", problem: "" } };
      const request = specRequest(current.id, current.kind, op.input, current.revision + 1, current.createdAt);
      return { result: { ok: true, request }, next: { status: "pending", request } };
    }
    case "withdraw": {
      if (record === undefined) return { result: { ok: false, refused: "not_found" } };
      if (record.status === "decided") return { result: { ok: false, refused: "already_decided", decision: record.decision } };
      if (record.status === "withdrawn") return { result: { ok: true, withdrawnAt: record.withdrawnAt } };
      return {
        result: { ok: true, withdrawnAt: world.now },
        next: { status: "withdrawn", request: record.request, withdrawnAt: world.now },
      };
    }
    case "decide":
      return specDecide(record, op.decision, op.running, world.now);
  }
}

/// What the code under test does for the same step.
export function codeStep(world: World, op: Op): Step {
  switch (op.op) {
    case "tick":
      return { result: TICKED };
    case "open":
      return openTransition(world.record, op.input, world.now);
    case "revise":
      return reviseTransition(world.record, op.input);
    case "withdraw":
      return withdrawTransition(world.record, world.now);
    case "decide":
      return decideTransition(world.record, op.decision, { running: op.running, now: world.now });
  }
}

// ---------------------------------------------------------------------------------------------
// The search.
// ---------------------------------------------------------------------------------------------

/// Structural equality for the plain data the rules return. Key order is ignored, and zero temporary key arrays are allocated
/// because the model checker calls this millions of times per run.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!same(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  let countA = 0;
  for (const key in left) {
    if (!Object.prototype.hasOwnProperty.call(left, key)) continue;
    countA++;
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!same(left[key], right[key])) return false;
  }
  let countB = 0;
  for (const key in right) {
    if (Object.prototype.hasOwnProperty.call(right, key)) countB++;
  }
  return countA === countB;
}

/// Two invalid refusals agree whatever sentence explains them; the sentence must not be empty.
export function sameResult(code: AnyResult, spec: AnyResult): boolean {
  if (!code.ok && !spec.ok && code.refused === "invalid" && spec.refused === "invalid") {
    const problem = (code as { problem?: unknown }).problem;
    return typeof problem === "string" && problem.length > 0;
  }
  return same(code, spec);
}

export function describeOp(op: Op): string {
  switch (op.op) {
    case "tick":
      return "tick (10 later)";
    case "open":
      return `open ${JSON.stringify(op.input)}`;
    case "revise":
      return `revise ${JSON.stringify(op.input)}`;
    case "withdraw":
      return "withdraw";
    case "decide":
      return `decide ${JSON.stringify(op.decision)} while running ${JSON.stringify(op.running)}`;
  }
}

/// Every open from the empty store: every kind, the unknown kind, askable and unaskable options,
/// every expiry and a non-finite one, every stamp, and an empty id.
function opensFromEmpty(): Op[] {
  const opens: Op[] = [];
  for (const id of [ID, ""]) {
    for (const kind of [...APPROVAL_KINDS, UNKNOWN_KIND]) {
      for (const options of [...OFFERED, ...UNASKABLE]) {
        for (const expiresAt of [...EXPIRIES, Number.NaN]) {
          for (const turnId of ALL_TURNS) {
            for (const attemptId of ALL_ATTEMPTS) {
              opens.push({ op: "open", input: { id, kind, options, ...expiry(expiresAt), ...stamp(turnId, attemptId) } });
            }
          }
        }
      }
    }
  }
  return opens;
}

/// Once the id exists every open must be refused whatever it asks. One askable and one unaskable
/// input stand for the rest, since `openTransition` refuses before it reads the input.
const REOPENS: readonly Op[] = [
  { op: "open", input: { id: ID, kind: "message", options: [YES, NO] } },
  { op: "open", input: { id: ID, kind: "money", options: [], expiresAt: Number.NaN } },
];

function revisesFor(): Op[] {
  const revises: Op[] = [];
  for (const options of OFFERED) {
    for (const expiresAt of EXPIRIES) {
      for (const turnId of TURNS) {
        for (const attemptId of ATTEMPTS) {
          revises.push({ op: "revise", input: { options, ...expiry(expiresAt), ...stamp(turnId, attemptId) } });
        }
      }
    }
  }
  for (const options of UNASKABLE) revises.push({ op: "revise", input: { options } });
  revises.push({ op: "revise", input: { options: [YES], expiresAt: Number.NaN } });
  return revises;
}

/// Decisions on a request at `revision`. The revision seen is one lower, the same and one higher,
/// which are the only answers to `seenRevision !== revision`; the deep run tries every revision.
function decidesFor(revision: number): Op[] {
  const seens = DEEP ? Array.from({ length: MAX_REVISION + 3 }, (_, index) => index) : [revision - 1, revision, revision + 1];
  const decides: Op[] = [];
  for (const optionId of OPTION_IDS) {
    for (const seenRevision of seens) {
      for (const role of ROLES_TRIED) {
        for (const turnId of TURNS) {
          for (const attemptId of ATTEMPTS) {
            decides.push({
              op: "decide",
              decision: { requestId: ID, optionId, seenRevision, decidedBy: `${role}-person`, role },
              running: stamp(turnId, attemptId),
            });
          }
        }
      }
    }
  }
  decides.push({
    op: "decide",
    decision: { requestId: "ghost", optionId: "yes", seenRevision: revision, decidedBy: "owner-person", role: "owner" },
    running: {},
  });
  return decides;
}

function worldAfter(world: World, op: Op, step: Step): World {
  if (op.op === "tick") {
    const later = TIMES[TIMES.indexOf(world.now as (typeof TIMES)[number]) + 1];
    return later === undefined ? world : { ...world, now: later };
  }
  if (step.next === undefined) return world;
  const accepted = op.op === "decide" && step.result.ok ? (step.result as { decision: SettledDecision }).decision : undefined;
  const first = world.first ?? accepted;
  const withdrawnAt = world.withdrawnAt ?? (step.next.status === "withdrawn" ? step.next.withdrawnAt : undefined);
  return {
    record: step.next,
    now: world.now,
    ...(first !== undefined ? { first } : {}),
    ...(withdrawnAt !== undefined ? { withdrawnAt } : {}),
  };
}

/// A value through the encoder, JSON and the decoder, as it travels between the server and a surface.
export const viaWire = {
  record: (record: ApprovalRecord): unknown => decodeRecord(JSON.parse(JSON.stringify(encodeRecord(record as unknown as WireRecord)))),
  standing: (standing: Standing): unknown =>
    decodeStanding(JSON.parse(JSON.stringify(encodeStanding(standing as unknown as WireStanding)))),
  decision: (decision: SettledDecision): unknown => decodeDecision(JSON.parse(JSON.stringify(encodeDecision(decision)))),
};

export interface Report {
  readonly worlds: number;
  readonly steps: number;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly answers: ReadonlySet<string>;
  readonly standings: ReadonlySet<string>;
  readonly openToSomeoneRefused: number;
  readonly violations: readonly string[];
}

/// Length-prefixed field encoding so injective cache keys avoid JSON.stringify overhead without delimiter collisions.
const tagStr = (value: string): string => `${value.length}:${value}`;
const tagOptStr = (value: string | null | undefined): string => (value === undefined ? "u" : value === null ? "n" : `s${value.length}:${value}`);
const tagNum = (value: number | undefined): string => (value === undefined ? "u" : `n${value}`);

function optionsKey(options: readonly ApprovalOption[]): string {
  let out = `${options.length}:`;
  for (let i = 0; i < options.length; i++) {
    const o = options[i]!;
    out += `${tagStr(o.id)}|${tagStr(o.label)}|${tagStr(o.effect)};`;
  }
  return out;
}

function requestKey(r: ApprovalRequest): string {
  const detail = r.detail === undefined ? "u" : `d${JSON.stringify(r.detail)}`;
  return `${tagStr(r.id)}|${tagStr(r.kind)}|${r.revision}|${r.createdAt}|${tagOptStr(r.turnId)}|${tagOptStr(r.attemptId)}|${tagNum(r.expiresAt)}|${optionsKey(r.options)}|${detail}`;
}

function decisionKey(d: SettledDecision): string {
  return `${tagStr(d.requestId)}|${tagStr(d.optionId)}|${d.seenRevision}|${tagStr(d.decidedBy)}|${tagStr(d.role)}|${d.decidedAt}`;
}

function recordKey(record: ApprovalRecord | undefined): string {
  if (record === undefined) return "empty";
  if (record.status === "pending") return `p|${requestKey(record.request)}`;
  if (record.status === "decided") return `d|${requestKey(record.request)}|${decisionKey(record.decision)}`;
  return `w|${requestKey(record.request)}|${record.withdrawnAt}`;
}

function worldKey(world: World): string {
  return `${world.now}|${recordKey(world.record)}|${world.first ? decisionKey(world.first) : "u"}|${tagNum(world.withdrawnAt)}`;
}

function standingKey(standing: Standing): string {
  switch (standing.state) {
    case "open":
      return "open";
    case "expired":
      return `expired|${standing.expiredAt}`;
    case "changed":
      return `changed|${standing.currentRevision}`;
    case "superseded":
      return `superseded|${standing.reason}`;
    case "decided":
      return `decided|${decisionKey(standing.decision)}`;
  }
}

/// Walks every world reachable from the empty store, breadth first so the first violation found
/// has the shortest history, and checks every operation from every world. `onStep` hears every
/// step the code took, with the world it started from, so `cases.test.ts` can share them with the
/// desktop's Rust port of the rules.
export function explore(onStep?: (world: World, op: Op, code: Step) => void): Report {
  const opens = opensFromEmpty();
  const revises = revisesFor();
  const decidesByRevision = new Map<number, Op[]>();
  const tickOnly: readonly Op[] = [{ op: "tick" }];
  const withdrawOnly: readonly Op[] = [{ op: "withdraw" }];
  const emptyOps: readonly Op[] = [];
  const parent = new Map<string, { readonly from: string | undefined; readonly op: Op | undefined }>();
  const worlds = new Map<string, World>();
  const queue: string[] = [];
  const violations: string[] = [];
  const answers = new Set<string>();
  const standings = new Set<string>();
  const wireChecked = new Set<string>();
  const byStatus: Record<string, number> = {};
  let steps = 0;
  let openToSomeoneRefused = 0;

  const visit = (world: World, from: string | undefined, op: Op | undefined): void => {
    const key = worldKey(world);
    if (parent.has(key)) return;
    parent.set(key, { from, op });
    worlds.set(key, world);
    queue.push(key);
  };
  const history = (at: string, op: Op | undefined): string => {
    const ops: string[] = op ? [describeOp(op)] : [];
    for (let cursor: string | undefined = at; cursor !== undefined; ) {
      const link = parent.get(cursor);
      if (link?.op) ops.unshift(describeOp(link.op));
      cursor = link?.from;
    }
    return ops.map((line, index) => `  ${index + 1}. ${line}`).join("\n");
  };
  const fail = (at: string, op: Op | undefined, message: string): void => {
    if (violations.length < 5) violations.push(`${message}\n${history(at, op)}`);
  };
  const wireOnce = (kind: keyof typeof viaWire, value: ApprovalRecord | Standing | SettledDecision, at: string, op: Op | undefined) => {
    const key =
      kind === "standing" ? `s:${standingKey(value as Standing)}`
      : kind === "record" ? `r:${recordKey(value as ApprovalRecord)}`
      : `d:${decisionKey(value as SettledDecision)}`;
    if (wireChecked.has(key)) return;
    wireChecked.add(key);
    const back = (viaWire[kind] as (value: unknown) => unknown)(value);
    if (!same(back, value)) fail(at, op, `a ${kind} does not survive the wire: ${JSON.stringify(value)} comes back ${JSON.stringify(back)}`);
  };

  visit({ now: 0 }, undefined, undefined);
  for (let head = 0; head < queue.length && violations.length < 5; head++) {
    const at = queue[head] as string;
    const world = worlds.get(at) as World;
    const record = world.record;
    const settled = record !== undefined && record.status !== "pending";
    byStatus[record?.status ?? "empty"] = (byStatus[record?.status ?? "empty"] ?? 0) + 1;

    if (record !== undefined) wireOnce("record", record, at, undefined);
    if (record?.status === "decided" && !same(record.decision, world.first)) {
      fail(at, undefined, "a decided record holds a decision other than the first one accepted");
    }
    if (record?.status === "withdrawn" && record.withdrawnAt !== world.withdrawnAt) {
      fail(at, undefined, "a withdrawn record changed when it was withdrawn");
    }

    const revision = record?.request.revision ?? 1;
    let decides = decidesByRevision.get(revision);
    if (decides === undefined) decidesByRevision.set(revision, (decides = decidesFor(revision)));
    // Reduced: the empty store is opened at time 0 only, since the time of opening becomes the
    // request's `createdAt`, which no rule reads. A settled request is checked at the time it
    // settled only, since no answer about a decided request reads the clock. A withdrawn request is
    // also checked at later times: withdrawing it again answers with its first time, whatever now is.
    const ticks = DEEP || (record !== undefined && (!settled || record.status === "withdrawn"));
    const segments: readonly (readonly Op[])[] = [
      ticks ? tickOnly : emptyOps,
      withdrawOnly,
      record === undefined ? opens : REOPENS,
      revision <= MAX_REVISION ? revises : emptyOps,
      decides,
    ];

    for (const segment of segments) {
      for (const op of segment) {
        steps++;
        const code = codeStep(world, op);
        const spec = specStep(world, op);
        onStep?.(world, op, code);
        if (op.op !== "tick") answers.add(`${op.op}:${code.result.ok ? "ok" : code.result.refused}`);
        if (!sameResult(code.result, spec.result)) {
          fail(at, op, `answered ${JSON.stringify(code.result)}, the rules say ${JSON.stringify(spec.result)}`);
          continue;
        }
        if (!same(code.next, spec.next)) {
          fail(at, op, `wrote ${JSON.stringify(code.next)}, the rules say ${JSON.stringify(spec.next)}`);
          continue;
        }

        // Settle once: a request that left pending never changes again, a refusal never writes, and
        // no history accepts two decisions.
        if (code.next !== undefined && settled) fail(at, op, "a settled request was written again");
        if (!code.result.ok && code.next !== undefined) fail(at, op, "a refusal wrote");
        if (op.op === "decide" && code.result.ok && world.first !== undefined) fail(at, op, "a second decision was accepted");
        // A revision only goes up, by one, and only on a revise; id, kind and creation time never change.
        if (code.next !== undefined && record !== undefined) {
          const before = record.request;
          const after = code.next.request;
          const revisionAfter = op.op === "revise" ? before.revision + 1 : before.revision;
          if (after.revision !== revisionAfter || after.id !== before.id || after.kind !== before.kind || after.createdAt !== before.createdAt) {
            fail(at, op, "a write changed the request's revision, id, kind or creation time out of turn");
          }
        }

        if (op.op === "decide") {
          const view = { seenRevision: op.decision.seenRevision, running: op.running, now: world.now };
          const standing = requestStanding(record, view);
          standings.add(standing.state === "superseded" ? `superseded:${standing.reason}` : standing.state);
          if (!same(standing, specStanding(record, view.seenRevision, view.running, view.now))) {
            fail(at, op, `standing ${JSON.stringify(standing)} differs from the rules`);
          }
          wireOnce("standing", standing, at, op);
          if (code.result.ok && "decision" in code.result) wireOnce("decision", code.result.decision, at, op);
          // standing.ts promises a surface the answer the store gives. That holds for a person who
          // may decide the kind and an option the request offers. For anyone else a request can read
          // as open while every press is refused, which is why every surface also asks `mayDecide`
          // and draws only offered options (counted, not a failure).
          const offered = record?.request.options.some((option) => option.id === op.decision.optionId) ?? false;
          const mayDecideKind = record !== undefined && specMayDecide(op.decision.role, record.request.kind);
          if (op.decision.requestId === ID && mayDecideKind && offered && (standing.state === "open") !== code.result.ok) {
            fail(at, op, "the standing and the decision disagree for someone who may decide");
          }
          if (op.decision.requestId === ID && standing.state === "open" && !mayDecideKind) openToSomeoneRefused++;
        }

        const next = worldAfter(world, op, code);
        if (next === world) continue;
        if (next.record !== undefined && record === undefined && !KINDS_SEARCHED.has(next.record.request.kind)) continue;
        visit(next, at, op);
      }
    }
  }
  return { worlds: queue.length, steps, byStatus, answers, standings, openToSomeoneRefused, violations };
}

