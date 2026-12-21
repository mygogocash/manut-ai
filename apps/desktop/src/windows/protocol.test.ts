import { describe, expect, it } from "vitest";
import { IntentLedger } from "./intentLedger";
import { LIMITS, PROTOCOL_VERSION, SnapshotCursor, byteLength, carriesId, decodeIntent, decodeReceipt, decodeSnapshot, startRefusal, type Action, type Receipt, type Result, type SnapshotIdentity, type Target } from "./protocol";

const now = 10_000;
const lane: Target = { kind: "lane", laneId: "lane-1" };
const session: Target = { kind: "session-terminal", sessionId: "session-1" };
const panel: Target = { kind: "panel-pane", tabId: 1, paneId: 2 };
const identity = (overrides: Partial<SnapshotIdentity> = {}): SnapshotIdentity => ({ version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, target: lane, displayGeneration: 1, sequence: 1, ...overrides });
const reference = { itemId: "item-1", requestId: "request-1", renderReceipt: "owner-token", presentationVersion: 1 };
const ask = (exactAction = "pnpm test\ngit push origin main") => ({ kind: "ask", askKind: "approval", ...reference, title: "Run these commands", exactAction, options: [{ id: "yes", label: "Allow once" }, { id: "no", label: "Decline" }], state: "open" });
const snapshot = (sequence = 1, items: unknown[] = [ask()]) => ({ kind: "snapshot", identity: identity({ sequence }), view: { kind: "lane", title: "Lane", draft: "", offset: 0, hasMore: false, items } });
// the pane beside a lane (item 163h): a page of text or a list, and a text file with the edit buffer main holds for it
const paneView = (over: Record<string, unknown> = {}) => ({ kind: "pane", pane: "diff", resourceId: "diff:3fa9c2d1", offset: 0, hasMore: false, text: "src/a.ts (+1 -1)", frame: null, entries: [], ...over });
const fileView = (over: Record<string, unknown> = {}) => ({ kind: "file", bufferId: "b:1", bufferVersion: 1, offset: 0, totalBytes: 3, text: "abc", path: "src/a.ts", editable: true, cut: false, state: "clean", conflict: null, error: null, ...over });
const withSide = (side: unknown) => ({ ...snapshot(), view: { ...snapshot().view, side } });
const intent = (operationId = 1, action: Action = { kind: "send", text: "hello" }, target: Target = lane) => ({ kind: "intent", operationId, startDeadline: now + 1000, seen: identity({ target }), action });
const receipt = (operationId = 1, result: Pick<Receipt, "state" | "reason"> = { state: "accepted", reason: "completed" }, sequence = 1) => ({ kind: "receipt", operationId, identity: identity({ sequence }), ...result });
function value<T>(result: Result<T>): T {
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}
function finish(ledger: IntentLedger, id: number): void {
  expect(ledger.startNext(identity(), now)?.intent.operationId).toBe(id);
  value(ledger.complete(receipt(id)));
}

describe("bounded JSON and closed contracts", () => {
  it.each([null, undefined, false, 0, [], {}, "{", '"snapshot"', { kind: "dispatch", method: "approve" }, { ...snapshot(), extra: true }, { ...snapshot(), identity: { ...identity(), version: 2 } }])("refuses malformed or unknown snapshots: %j", (input) => {
    expect(decodeSnapshot(input).ok).toBe(false);
  });

  it("takes the lane's running turn as a whole number from one, or none, and nothing else (item 221f)", () => {
    const withTurn = (turn: unknown) => ({ ...snapshot(), view: { ...snapshot().view, turn } });
    expect(value(decodeSnapshot(withTurn(3))).view).toMatchObject({ turn: 3 });
    for (const turn of [0, null, "3", 2.5, Number.MAX_SAFE_INTEGER + 1]) expect(decodeSnapshot(withTurn(turn)).ok, JSON.stringify(turn)).toBe(false);
  });

  it.each([decodeSnapshot, decodeIntent, decodeReceipt])("never throws, including hostile non-JSON input", (decode) => {
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    const accessor = Object.defineProperty({}, "kind", { enumerable: true, get() { throw new Error("must not read"); } });
    const proxy = new Proxy({}, { ownKeys() { throw new Error("untrusted"); } });
    let deep: unknown = null;
    for (let i = 0; i <= LIMITS.depth; i++) deep = { nested: deep };
    for (const input of [cycle, accessor, proxy, deep, Symbol(), 1n, () => {}, new Date(), { toJSON: () => snapshot() }, { [Symbol()]: 1 }, { a: NaN }, { a: Infinity }, Array(3)]) {
      expect(() => decode(input)).not.toThrow();
      expect(decode(input).ok).toBe(false);
    }
  });

  it("accepts wire JSON and returns detached, deeply immutable data", () => {
    const input = snapshot();
    const decoded = value(decodeSnapshot(JSON.stringify(input)));
    expect(decoded).toEqual(input);
    const copy = value(decodeSnapshot(input));
    input.view.items[0] = ask("different");
    expect(copy.view.kind === "lane" && copy.view.items[0]).toEqual(ask());
    expect(Object.isFrozen(copy)).toBe(true);
    expect(Object.isFrozen(copy.identity.target)).toBe(true);
    expect(Object.isFrozen(copy.view)).toBe(true);
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, "1", null])("refuses invalid identity counters: %j", (counter) => {
    for (const key of ["ownerEpoch", "scopeGeneration", "displayGeneration", "sequence"]) {
      expect(decodeSnapshot({ ...snapshot(), identity: { ...identity(), [key]: counter } }).ok).toBe(false);
    }
    expect(decodeIntent({ ...intent(), operationId: counter }).ok).toBe(false);
    expect(decodeIntent({ ...intent(), startDeadline: counter }).ok).toBe(false);
  });

  it.each([
    { kind: "panel-pane", tabId: "1", paneId: 2 }, { kind: "panel-pane", tabId: 1, paneId: "2" },
    { kind: "session-terminal", paneId: 2 }, { kind: "lane", laneId: "lane-1", hostId: "process" },
    { kind: "lane", laneId: "" }, { kind: "lane", laneId: "x".repeat(LIMITS.idBytes + 1) },
  ])("keeps lane, session and panel identities distinct: %j", (target) => {
    expect(decodeIntent({ ...intent(), seen: { ...identity(), target } }).ok).toBe(false);
  });

  const actions: [Action, Target][] = [
    [{ kind: "draft", text: "" }, lane], [{ kind: "send", text: "hello" }, lane], [{ kind: "interrupt" }, lane], [{ kind: "interrupt", turn: 7 }, lane],
    [{ kind: "pane-read", pane: "diff", resourceId: "projection-resource", offset: 0 }, lane],
    [{ kind: "file-edit", bufferId: "owner-buffer", bufferVersion: 1, offset: 0, totalBytes: 3, text: "abc" }, lane],
    [{ kind: "file-save", bufferId: "owner-buffer", bufferVersion: 1, conflict: "check" }, lane],
    [{ kind: "file-reload", bufferId: "owner-buffer", bufferVersion: 1 }, lane],
    [{ kind: "file-close", bufferId: "owner-buffer", bufferVersion: 1 }, lane],
    [{ kind: "file-discard", bufferId: "owner-buffer", bufferVersion: 1 }, lane],
    [{ kind: "preview-reload", resourceId: "preview-1" }, lane],
    [{ kind: "approval-response", ...reference, choiceId: "yes" }, lane],
    [{ kind: "clarification-response", ...reference, choiceId: "answer", text: "a reply" }, lane],
    [{ kind: "clarification-response", ...reference, choiceIds: ["c0", "c1"], text: "" }, lane],
    [{ kind: "clarification-response", ...reference, choiceIds: ["c0", "other"], text: "custom" }, lane],
    // U+0085 is not white space to JavaScript's trim, and the shell reads blank as it does (`js_blank` in windows.rs, item 265b)
    [{ kind: "clarification-response", ...reference, choiceIds: ["other"], text: "\u0085" }, lane],
    [{ kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["other"], text: "\u0085" }] }, lane],
    [{ kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }, { questionId: "q1", choiceIds: [], text: "" }] }, lane],
    [{ kind: "terminal-input", generation: 1, data: "\u0000\r" }, session], [{ kind: "terminal-resize", generation: 2, columns: 80, rows: 24 }, panel],
    [{ kind: "terminal-delivered" }, session], [{ kind: "terminal-delivered" }, panel],
    [{ kind: "return" }, lane], [{ kind: "focus" }, session],
  ];
  it.each(actions)("accepts the explicit action %j for %j", (action, target) => {
    expect(value(decodeIntent(intent(1, action, target)))).toEqual(intent(1, action, target));
  });
  it.each([
    { kind: "dispatch", method: "respondApproval", args: [] }, { kind: "invoke", command: "session_start" },
    { kind: "send", text: "hi", callback: () => {} }, { kind: "send", text: "hi", selectedBot: "other" },
    { kind: "file-save", path: "/etc/passwd", bufferVersion: 1, conflict: "overwrite" },
    { kind: "approval-response", ...reference, choiceId: "yes", by: "owner" },
    { kind: "approval-response", ...reference, choiceId: "yes", command: "replacement" },
    { kind: "approval-response", ...reference, choiceId: "yes", renderReceipt: "" },
    { kind: "approval-response", ...reference, choiceId: "yes", presentationVersion: 0 },
    // multi-pick & interview clarification-response fail closed on empty, duplicate, smuggled text, blank other, or mixed variants (item 265b)
    { kind: "clarification-response", ...reference, choiceIds: [], text: "" },
    { kind: "clarification-response", ...reference, choiceIds: ["c0", "c0"], text: "" },
    { kind: "clarification-response", ...reference, choiceIds: ["c0"], text: "smuggled" },
    { kind: "clarification-response", ...reference, choiceIds: ["other"], text: "   " },
    // U+FEFF is white space to JavaScript's trim, and so to the shell's `js_blank` too (item 265b)
    { kind: "clarification-response", ...reference, choiceIds: ["other"], text: "\uFEFF" },
    { kind: "clarification-response", ...reference, choiceId: "c0", choiceIds: ["c0"], text: "" },
    { kind: "clarification-response", ...reference, answers: [] },
    { kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }, { questionId: "q0", choiceIds: ["c1"], text: "" }] },
    { kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: [], text: "smuggled" }] },
    { kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["c0"], text: "smuggled" }] },
    { kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["other"], text: "" }] },
    { kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["other"], text: "\uFEFF" }] },
    { kind: "clarification-response", ...reference, answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }], text: "" },
    { kind: "terminal-resize", generation: 1, columns: 0, rows: 24 }, { kind: "terminal-resize", generation: 1, columns: 80, rows: LIMITS.dimension + 1 },
    // a Stop names a turn by a whole number from one, or none (item 221f)
    { kind: "interrupt", turn: 0 }, { kind: "interrupt", turn: null }, { kind: "interrupt", turn: "7" }, { kind: "interrupt", turn: 1.5 },
  ])("refuses arbitrary dispatch, authority and malformed action fields: %j", (action) => {
    expect(decodeIntent({ ...intent(), action }).ok).toBe(false);
  });
  // a terminal's key and size name the stream they were made against (types.ts), and a delivery receipt names nothing but the page it saw
  it.each([
    { kind: "terminal-input", data: "x" }, { kind: "terminal-input", generation: 0, data: "x" }, { kind: "terminal-input", generation: 1.5, data: "x" },
    { kind: "terminal-input", generation: Number.MAX_SAFE_INTEGER + 1, data: "x" }, { kind: "terminal-input", generation: 1, data: "" },
    { kind: "terminal-resize", columns: 80, rows: 24 }, { kind: "terminal-resize", generation: "1", columns: 80, rows: 24 },
    { kind: "terminal-delivered", generation: 1 }, { kind: "terminal-delivered", sequence: 1, offset: 0 },
  ])("refuses a terminal action without its stream or with one it does not take: %j", (action) => {
    for (const target of [session, panel]) expect(decodeIntent(intent(1, action as Action, target)), JSON.stringify(action)).toEqual({ ok: false, reason: "malformed" });
  });
  it.each([[{ kind: "terminal-input", generation: 1, data: "x" }, lane], [{ kind: "terminal-delivered" }, lane], [{ kind: "send", text: "x" }, session], [{ kind: "interrupt" }, panel]] as const)("refuses an action for the wrong target: %j", (action, target) => {
    expect(decodeIntent(intent(1, action, target))).toEqual({ ok: false, reason: "wrong_target" });
  });

  it("bounds total wire bytes, including whitespace, escaping and multibyte text", () => {
    for (const [decode, input, max] of [[decodeSnapshot, snapshot(), LIMITS.snapshotBytes], [decodeIntent, intent(), LIMITS.intentBytes], [decodeReceipt, receipt(), LIMITS.receiptBytes]] as const) {
      const json = JSON.stringify(input);
      expect(decode(json + " ".repeat(max - byteLength(json))).ok).toBe(true);
      expect(decode(json + " ".repeat(max - byteLength(json) + 1))).toEqual({ ok: false, reason: "too_large" });
    }
    expect(byteLength("ไทย")).toBe(9);
    const large = snapshot(1, Array.from({ length: 9 }, (_, i) => ({ kind: "text", itemId: `item-${i}`, text: "x".repeat(LIMITS.textBytes) })));
    expect(decodeSnapshot(large)).toEqual({ ok: false, reason: "too_large" });
    expect(decodeSnapshot(snapshot(1, [{ kind: "text", itemId: "item", text: "\u0000".repeat(LIMITS.textBytes) }])).ok).toBe(true);
    expect(decodeSnapshot(snapshot(1, [{ kind: "text", itemId: "item", text: "\ud800" }])).ok).toBe(false);
  });

  it.each([
    ["id", LIMITS.idBytes, (s: string) => ({ ...intent(), seen: { ...identity(), target: { kind: "lane", laneId: s } } }), decodeIntent],
    ["label", LIMITS.labelBytes, (s: string) => ({ ...snapshot(), view: { ...snapshot().view, title: s } }), decodeSnapshot],
    ["draft", LIMITS.draftBytes, (s: string) => intent(1, { kind: "draft", text: s }), decodeIntent],
    ["ask", LIMITS.askBytes, (s: string) => snapshot(1, [ask(s)]), decodeSnapshot],
    ["text", LIMITS.textBytes, (s: string) => snapshot(1, [{ kind: "text", itemId: "text", text: s }]), decodeSnapshot],
    ["file", LIMITS.fileChunkBytes, (s: string) => ({ ...snapshot(), view: fileView({ totalBytes: LIMITS.viewBytes, text: s }) }), decodeSnapshot],
    ["pane page", LIMITS.textBytes, (s: string) => ({ ...snapshot(), view: paneView({ text: s }) }), decodeSnapshot],
    ["pane beside the lane", LIMITS.textBytes, (s: string) => withSide(paneView({ text: s })), decodeSnapshot],
    ["file beside the lane", LIMITS.fileChunkBytes, (s: string) => withSide(fileView({ totalBytes: LIMITS.viewBytes, text: s })), decodeSnapshot],
    // a terminal's input names the generation of the owner's stream it is for (item 163j)
    ["terminal", LIMITS.terminalBatchBytes, (s: string) => intent(1, { kind: "terminal-input", generation: 1, data: s }, session), decodeIntent],
  ] as const)("enforces the %s field's UTF-8 byte limit at both boundaries", (_, max, make, decode) => {
    expect(decode(make("x".repeat(max))).ok).toBe(true);
    expect(decode(make("x".repeat(max + 1)))).toEqual({ ok: false, reason: "too_large" });
    expect(decode(make("界".repeat(Math.floor(max / 3) + 1)))).toEqual({ ok: false, reason: "too_large" });
  });

  it("keeps exact ask text whole, including its final action and whitespace", () => {
    const suffix = "\n\tgit push origin main  ";
    const exact = "x".repeat(LIMITS.askBytes - byteLength(suffix)) + suffix;
    const decoded = value(decodeSnapshot(snapshot(1, [ask(exact)])));
    expect(decoded.view.kind === "lane" && decoded.view.items[0].kind === "ask" && decoded.view.items[0].exactAction).toBe(exact);
    expect(decodeSnapshot(snapshot(1, [ask(exact + "!")]))).toEqual({ ok: false, reason: "too_large" });
    expect(decodeSnapshot(snapshot(1, [ask("界".repeat(Math.floor(LIMITS.askBytes / 3)) + suffix)]))).toEqual({ ok: false, reason: "too_large" });
  });

  it("bounds counts and refuses duplicate ask options or transcript identities", () => {
    const items = Array.from({ length: LIMITS.items }, (_, i) => ({ kind: "text", itemId: `i-${i}`, text: "x" }));
    expect(decodeSnapshot(snapshot(1, items)).ok).toBe(true);
    expect(decodeSnapshot(snapshot(1, [...items, { kind: "text", itemId: "last", text: "x" }]))).toEqual({ ok: false, reason: "too_large" });
    const options = Array.from({ length: LIMITS.options }, (_, i) => ({ id: `option-${i}`, label: "Choice" }));
    expect(decodeSnapshot(snapshot(1, [{ ...ask(), options }])).ok).toBe(true);
    expect(decodeSnapshot(snapshot(1, [{ ...ask(), options: [...options, { id: "last", label: "More" }] }]))).toEqual({ ok: false, reason: "too_large" });
    for (const bad of [{ ...ask(), options: [] }, { ...ask(), options: [options[0], options[0]] }]) expect(decodeSnapshot(snapshot(1, [bad])).ok).toBe(false);
    // multi-pick & interview ask snapshot bounds at limit and limit + 1 (item 265b)
    const subQ = (i: number) => ({ id: `q${i}`, question: `Q${i}?`, multi: i % 2 === 1, options: [{ id: "c0", label: "Yes" }, { id: "other", label: "Other" }] });
    const clarifyAsk = { ...ask(), askKind: "clarification", exactAction: "" };
    expect(decodeSnapshot(snapshot(1, [{ ...clarifyAsk, multi: true }])).ok).toBe(true);
    const maxQs = Array.from({ length: LIMITS.questions }, (_, i) => subQ(i));
    expect(decodeSnapshot(snapshot(1, [{ ...clarifyAsk, questions: maxQs }])).ok).toBe(true);
    expect(decodeSnapshot(snapshot(1, [{ ...clarifyAsk, questions: [...maxQs, subQ(LIMITS.questions)] }]))).toEqual({ ok: false, reason: "too_large" });
    for (const bad of [
      { ...clarifyAsk, multi: false },
      { ...ask(), multi: true },
      { ...clarifyAsk, state: "settled", multi: true },
      { ...clarifyAsk, multi: true, questions: [subQ(0), subQ(1)] },
      { ...clarifyAsk, questions: [subQ(0)] },
      { ...clarifyAsk, questions: [subQ(0), subQ(0)] },
      { ...clarifyAsk, state: "settled", questions: [subQ(0), subQ(1)] },
    ]) expect(decodeSnapshot(snapshot(1, [bad])).ok, JSON.stringify(bad)).toBe(false);
    // multi-pick choiceIds and interview answers limits at limit and limit + 1
    const maxChoiceIds = Array.from({ length: LIMITS.options }, (_, i) => `c${i}`);
    expect(decodeIntent(intent(1, { kind: "clarification-response", ...reference, choiceIds: maxChoiceIds, text: "" })).ok).toBe(true);
    expect(decodeIntent(intent(1, { kind: "clarification-response", ...reference, choiceIds: [...maxChoiceIds, "extra"], text: "" }))).toEqual({ ok: false, reason: "too_large" });
    const maxAnswers = Array.from({ length: LIMITS.questions }, (_, i) => ({ questionId: `q${i}`, choiceIds: ["c0"], text: "" }));
    expect(decodeIntent(intent(1, { kind: "clarification-response", ...reference, answers: maxAnswers })).ok).toBe(true);
    expect(decodeIntent(intent(1, { kind: "clarification-response", ...reference, answers: [...maxAnswers, { questionId: "q_extra", choiceIds: ["c0"], text: "" }] }))).toEqual({ ok: false, reason: "too_large" });
    expect(decodeSnapshot(snapshot(1, [ask(), ask()])).ok).toBe(false);
    expect(decodeSnapshot({ ...snapshot(), ...Object.fromEntries(Array.from({ length: LIMITS.fields + 1 }, (_, i) => [`extra-${i}`, i])) })).toEqual({ ok: false, reason: "too_large" });
    expect(decodeSnapshot(snapshot(1, Array(LIMITS.arrayItems + 1).fill(null)))).toEqual({ ok: false, reason: "too_large" });
  });

  it("bounds structural depth, visited nodes and field names before serialization", () => {
    let deep: unknown = null;
    for (let i = 0; i <= LIMITS.depth; i++) deep = { nested: deep };
    expect(decodeSnapshot(deep)).toEqual({ ok: false, reason: "too_large" });
    const wide = Array.from({ length: LIMITS.arrayItems }, () => Array(LIMITS.arrayItems).fill(0));
    expect(decodeSnapshot(wide)).toEqual({ ok: false, reason: "too_large" });
    expect(decodeSnapshot({ ["x".repeat(LIMITS.idBytes + 1)]: 1 })).toEqual({ ok: false, reason: "too_large" });
  });

  it.each([0, -1, 1.5, LIMITS.dimension + 1])("bounds terminal dimensions for terminal targets: %j", (dimension) => {
    for (const target of [session, panel]) {
      expect(decodeIntent(intent(1, { kind: "terminal-resize", generation: 1, columns: dimension, rows: 24 }, target)).ok).toBe(false);
      expect(decodeIntent(intent(1, { kind: "terminal-resize", generation: 1, columns: 80, rows: dimension }, target)).ok).toBe(false);
    }
  });

  it("carries bounded file and terminal chunks with the same snapshot identity", () => {
    const cursor = new SnapshotCursor(identity());
    const file = (offset: number, text: string) => ({ ...snapshot(), view: fileView({ offset, totalBytes: 6, text }) });
    expect(value(cursor.receive(file(0, "abc"), "fresh")).identity).toEqual(identity());
    expect(value(cursor.receive(file(3, "def"), "page")).identity).toEqual(identity());
    expect(cursor.receive({ ...file(3, "def"), identity: identity({ sequence: 2 }) }, "page")).toEqual({ ok: false, reason: "stale_sequence" });
    expect(decodeSnapshot(file(4, "def")).ok).toBe(false);
    expect(decodeSnapshot({ ...file(0, "abc"), view: { ...file(0, "abc").view, totalBytes: LIMITS.viewBytes + 1 } }).ok).toBe(false);
    for (const target of [session, panel]) {
      expect(decodeSnapshot({ kind: "snapshot", identity: identity({ target }), view: { kind: "terminal", offset: 0, totalBytes: 3, data: "abc", columns: LIMITS.dimension, rows: LIMITS.dimension } }).ok).toBe(true);
    }
    expect(decodeSnapshot({ ...snapshot(), identity: identity({ target: session }) }).ok).toBe(false);
  });

  it.each([
    ["accepted", "completed"], ["pending", "queued"], ["pending", "started"], ["refused", "expired"], ["unknown", "evicted"], ["unknown", "owner_timeout"], ["unknown", "outcome_unknown"],
  ] as const)("decodes %s/%s without exposing arbitrary error text", (state, reason) => {
    expect(decodeReceipt(receipt(1, { state, reason })).ok).toBe(true);
  });
  it.each([
    { state: "success", reason: "completed" }, { state: "accepted", reason: "queued" }, { state: "pending", reason: "completed" },
    { state: "refused", reason: "private command /private/secret" }, { state: "unknown", reason: "expired" },
  ])("refuses unknown or conflicting receipt states: %j", (result) => {
    expect(decodeReceipt({ ...receipt(), ...result }).ok).toBe(false);
  });
});

describe("the pane beside a lane (item 163h)", () => {
  it("is optional in a lane view, and when it is there it is a pane page or a file, whole", () => {
    expect(decodeSnapshot(snapshot()).ok).toBe(true);
    for (const side of [paneView(), fileView(), paneView({ pane: "files", resourceId: "files:a1", text: "", entries: [{ id: "e:a1.0", label: "src/a.ts" }], hasMore: true })]) {
      const decoded = value(decodeSnapshot(withSide(side)));
      expect(decoded.view.kind === "lane" && decoded.view.side).toEqual(side);
      expect(decoded.view.kind === "lane" && Object.isFrozen(decoded.view.side)).toBe(true);
    }
    // no second way to say there is none, no lane inside a lane, no terminal beside a lane, and nothing that is not a view
    for (const side of [null, undefined, "pane", 1, [], {}, snapshot().view, { kind: "terminal", offset: 0, totalBytes: 0, data: "", columns: 80, rows: 24 }, { ...paneView(), kind: "other" }]) {
      expect(decodeSnapshot(withSide(side)).ok, JSON.stringify(side)).toBe(false);
    }
    expect(decodeSnapshot(withSide(paneView({ privateState: true }))).ok).toBe(false);
    expect(decodeSnapshot(withSide(fileView({ privateState: true }))).ok).toBe(false);
  });

  it.each(["diff", "preview", "tests", "files"])("names only the four panes: %s", (pane) => {
    expect(decodeSnapshot(withSide(paneView({ pane }))).ok).toBe(true);
  });
  it.each(["", "terminal", "Diff", 1, null])("refuses any other pane: %j", (pane) => {
    expect(decodeSnapshot(withSide(paneView({ pane }))).ok).toBe(false);
  });

  it("carries the Preview's address as one bounded word, or nothing, and a page of text or entries as bounded lists with their own ids", () => {
    expect(decodeSnapshot(withSide(paneView({ pane: "preview", frame: "http://localhost:5173/" }))).ok).toBe(true);
    for (const frame of ["", 1, false, undefined, "x".repeat(LIMITS.labelBytes + 1)]) expect(decodeSnapshot(withSide(paneView({ frame }))).ok, String(frame)).toBe(false);
    const entries = Array.from({ length: LIMITS.items }, (_, i) => ({ id: `e:a1.${i}`, label: `src/f${i}.ts` }));
    expect(decodeSnapshot(withSide(paneView({ pane: "files", entries }))).ok).toBe(true);
    expect(decodeSnapshot(withSide(paneView({ pane: "files", entries: [...entries, { id: "e:a1.last", label: "x" }] })))).toEqual({ ok: false, reason: "too_large" });
    expect(decodeSnapshot(withSide(paneView({ entries: [entries[0], entries[0]] }))).ok).toBe(false);
    for (const bad of [{ id: "", label: "x" }, { id: "a", label: "" }, { id: "a" }, { id: "a", label: "x", path: "/etc/passwd" }, { id: 1, label: "x" }, null]) {
      expect(decodeSnapshot(withSide(paneView({ entries: [bad] }))).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(decodeSnapshot(withSide(paneView({ entries: [{ id: "a", label: "界".repeat(Math.floor(LIMITS.labelBytes / 3) + 1) }] })))).toEqual({ ok: false, reason: "too_large" });
  });

  it("carries a file's buffer as a closed state, with a conflict token and an error from the editor's own list", () => {
    for (const state of ["clean", "dirty", "busy", "saved"]) expect(decodeSnapshot(withSide(fileView({ state }))).ok, state).toBe(true);
    for (const state of ["", "conflict", "Saved", null, 1]) expect(decodeSnapshot(withSide(fileView({ state }))).ok, String(state)).toBe(false);
    for (const error of ["too_large", "path_refused", "not_a_lane", "already_exists", "untracked", "not_editable", "write_unsupported", "unwritten", null]) {
      expect(decodeSnapshot(withSide(fileView({ error }))).ok, String(error)).toBe(true);
    }
    for (const error of ["EACCES: /Users/x/.ssh", "", 1, undefined]) expect(decodeSnapshot(withSide(fileView({ error }))).ok, String(error)).toBe(false);
    expect(decodeSnapshot(withSide(fileView({ conflict: "a".repeat(64) }))).ok).toBe(true);
    for (const conflict of ["", 1, "a".repeat(LIMITS.idBytes + 1), undefined]) expect(decodeSnapshot(withSide(fileView({ conflict }))).ok, String(conflict)).toBe(false);
    for (const field of ["editable", "cut"]) for (const bad of ["yes", 1, null, undefined]) expect(decodeSnapshot(withSide(fileView({ [field]: bad }))).ok, `${field} ${String(bad)}`).toBe(false);
    for (const path of ["", 1, "x".repeat(LIMITS.labelBytes + 1)]) expect(decodeSnapshot(withSide(fileView({ path }))).ok, String(path)).toBe(false);
    expect(decodeSnapshot(withSide(fileView({ bufferVersion: 0 }))).ok).toBe(false);
  });

  it("holds a file's chunk inside its total, and refuses a chunk past it", () => {
    expect(decodeSnapshot(withSide(fileView({ offset: 3, totalBytes: 6, text: "def" }))).ok).toBe(true);
    expect(decodeSnapshot(withSide(fileView({ offset: 4, totalBytes: 6, text: "def" }))).ok).toBe(false);
  });

  it("asks main for a pane or a file only by the closed actions, each naming a resource main issued", () => {
    for (const action of [
      { kind: "pane-read", pane: "files", resourceId: "e:a1.3", offset: 0 },
      { kind: "file-edit", bufferId: "b:1", bufferVersion: 1, offset: 0, totalBytes: 3, text: "abc" },
      { kind: "file-save", bufferId: "b:1", bufferVersion: 1, conflict: "check" },
      { kind: "file-save", bufferId: "b:1", bufferVersion: 1, conflict: "overwrite" },
      { kind: "file-reload", bufferId: "b:1", bufferVersion: 1 },
      { kind: "file-close", bufferId: "b:1", bufferVersion: 1 },
      { kind: "file-discard", bufferId: "b:1", bufferVersion: 1 },
      { kind: "preview-reload", resourceId: "preview" },
    ] as const) expect(decodeIntent(intent(1, action)).ok, action.kind).toBe(true);
    // a path of the window's own is no field of any of them, and a resource id is bounded like every id
    for (const action of [
      { kind: "pane-read", pane: "files", resourceId: "e:a1.3", offset: 0, path: "../../etc/passwd" },
      { kind: "file-save", bufferId: "b:1", bufferVersion: 1, conflict: "check", path: "x" },
      { kind: "file-reload", bufferId: "b:1", bufferVersion: 1, text: "x" },
      { kind: "file-close", bufferId: "b:1", bufferVersion: 1, path: "x" },
      { kind: "file-discard", bufferId: "b:1", bufferVersion: 1, text: "x" },
      { kind: "file-discard", bufferId: "b:1" },
      { kind: "file-close", bufferVersion: 1 },
      { kind: "file-close", bufferId: "", bufferVersion: 1 },
      { kind: "pane-read", pane: "files", resourceId: "x".repeat(LIMITS.idBytes + 1), offset: 0 },
      { kind: "file-save", bufferId: "b:1", bufferVersion: 1, conflict: "force" },
    ]) expect(decodeIntent(intent(1, action as unknown as Action)).ok, JSON.stringify(action)).toBe(false);
  });
});

describe("snapshot freshness and mutation generations", () => {
  it.each([
    [{ ownerEpoch: 0 }, "malformed"], [{ ownerEpoch: 2 }, "stale_owner"], [{ scopeGeneration: 2 }, "stale_scope"],
    [{ displayGeneration: 2 }, "stale_display"], [{ target: { kind: "lane", laneId: "other" } }, "wrong_target"],
  ] as const)("requires the shell's exact assignment: %j", (overrides, reason) => {
    const cursor = new SnapshotCursor(identity());
    expect(cursor.receive({ ...snapshot(), identity: identity(overrides) }, "fresh")).toEqual({ ok: false, reason });
    expect(cursor.ready).toBe(false);
  });
  it("ignores old/duplicate sequences and old owner epochs", () => {
    const cursor = new SnapshotCursor(identity({ ownerEpoch: 2 }));
    const snap = (sequence: number) => ({ ...snapshot(sequence), identity: identity({ ownerEpoch: 2, sequence }) });
    value(cursor.receive(snap(5), "fresh"));
    for (const seq of [4, 5]) expect(cursor.receive(snap(seq), "update")).toEqual({ ok: false, reason: "stale_sequence" });
    expect(cursor.receive(snapshot(100), "fresh")).toEqual({ ok: false, reason: "stale_owner" });
    value(cursor.receive(snap(6), "update"));
    expect(cursor.ready).toBe(true);
  });
  it("latches a gap until a fresh snapshot covers it, even if a late update fills the gap", () => {
    const cursor = new SnapshotCursor(identity());
    expect(cursor.receive(snapshot(), "update")).toEqual({ ok: false, reason: "snapshot_required" });
    value(cursor.receive(snapshot(), "fresh"));
    expect(cursor.receive(snapshot(3), "update")).toEqual({ ok: false, reason: "sequence_gap" });
    expect(cursor.ready).toBe(false);
    expect(cursor.receive(snapshot(2), "update")).toEqual({ ok: false, reason: "snapshot_required" });
    expect(cursor.receive(snapshot(2), "fresh")).toEqual({ ok: false, reason: "sequence_gap" });
    value(cursor.receive(snapshot(3), "fresh"));
    expect(cursor.ready).toBe(true);
    cursor.disconnect();
    expect(cursor.ready).toBe(false);
    expect(cursor.receive(snapshot(4), "page")).toEqual({ ok: false, reason: "snapshot_required" });
    expect(cursor.receive(snapshot(4), "update")).toEqual({ ok: false, reason: "snapshot_required" });
    value(cursor.receive(snapshot(4), "fresh"));
  });
  it("does not accept a fresh read older than an update observed during resync", () => {
    const cursor = new SnapshotCursor(identity());
    value(cursor.receive(snapshot(), "fresh"));
    expect(cursor.receive(snapshot(3), "update")).toEqual({ ok: false, reason: "sequence_gap" });
    expect(cursor.receive(snapshot(5), "update")).toEqual({ ok: false, reason: "snapshot_required" });
    expect(cursor.receive(snapshot(4), "fresh")).toEqual({ ok: false, reason: "sequence_gap" });
    expect(cursor.ready).toBe(false);
    value(cursor.receive(snapshot(5), "fresh"));
  });
  it.each([
    [{ ownerEpoch: 2 }, "stale_owner"], [{ scopeGeneration: 2 }, "stale_scope"], [{ displayGeneration: 2 }, "stale_display"],
    [{ target: panel }, "wrong_target"], [{ sequence: 2 }, "stale_sequence"],
  ] as const)("rechecks what the person saw against current owner state: %j", (overrides, reason) => {
    expect(startRefusal(value(decodeIntent(intent())), identity(overrides), now)).toBe(reason);
  });
  it("judges a lane by the screen it saw and a terminal by its stream: only the lane's older sequence is stale, and the future is a gap for both", () => {
    const decode = (action: Action, target: Target, sequence: number) => value(decodeIntent({ ...intent(1, action, target), seen: identity({ target, sequence }) }));
    const key: Action = { kind: "terminal-input", generation: 3, data: "k" };
    for (const target of [session, panel]) {
      // typed against the screen of sequence 4 while the program's echo made 9
      expect(startRefusal(decode(key, target, 4), identity({ target, sequence: 9 }), now)).toBeNull();
      expect(startRefusal(decode({ kind: "terminal-delivered" }, target, 4), identity({ target, sequence: 9 }), now)).toBeNull();
      expect(startRefusal(decode({ kind: "return" }, target, 4), identity({ target, sequence: 9 }), now)).toBeNull();
      expect(startRefusal(decode(key, target, 10), identity({ target, sequence: 9 }), now)).toBe("sequence_gap");
      // the generations still decide who may act
      expect(startRefusal(decode(key, target, 4), identity({ target, sequence: 9, displayGeneration: 2 }), now)).toBe("stale_display");
    }
    expect(startRefusal(decode({ kind: "send", text: "x" }, lane, 4), identity({ sequence: 9 }), now)).toBe("stale_sequence");
    expect(startRefusal(decode({ kind: "send", text: "x" }, lane, 10), identity({ sequence: 9 }), now)).toBe("sequence_gap");
  });
  it("checks start deadlines at the boundary and caps a queued mutation's lifetime", () => {
    const decoded = value(decodeIntent(intent()));
    expect(startRefusal(decoded, identity(), now + 999)).toBeNull();
    expect(startRefusal(decoded, identity(), now + 1000)).toBe("expired");
    expect(startRefusal({ ...decoded, startDeadline: now + LIMITS.startWindowMs }, identity(), now)).toBeNull();
    expect(startRefusal({ ...decoded, startDeadline: now + LIMITS.startWindowMs + 1 }, identity(), now)).toBe("deadline_too_far");
  });
});

describe("a terminal's intents in the ledger", () => {
  it("are queued and started whatever screen sequence they saw, so a key typed while the program echoes is not refused", () => {
    const at = (sequence: number) => identity({ target: session, sequence });
    const ledger = new IntentLedger(at(1));
    const key = (operationId: number, sequence: number) => ({ ...intent(operationId, { kind: "terminal-input", generation: 2, data: "k" }, session), seen: at(sequence) });
    expect(value(ledger.enqueue(key(1, 3), at(8), now))).toMatchObject({ state: "pending", reason: "queued" });
    expect(value(ledger.enqueue(key(2, 8), at(8), now))).toMatchObject({ state: "pending", reason: "queued" });
    // the screen moved on again before the first was started
    expect(ledger.startNext(at(11), now)).toMatchObject({ receipt: { state: "pending", reason: "started" }, intent: { operationId: 1 } });
    value(ledger.complete({ ...receipt(1), identity: at(11) }));
    expect(ledger.startNext(at(11), now)?.intent.operationId).toBe(2);
    value(ledger.complete({ ...receipt(2), identity: at(11) }));
    // from the future it is still refused, and the receipt says so
    expect(value(ledger.enqueue(key(3, 12), at(11), now))).toMatchObject({ state: "refused", reason: "sequence_gap" });
  });
});

describe("per-generation operation replay and serialization", () => {
  it("returns the same receipt on identical replay before start, during execution and after completion", () => {
    const ledger = new IntentLedger(identity());
    const input = intent();
    const queued = value(ledger.enqueue(input, identity(), now));
    expect(queued).toMatchObject({ state: "pending", reason: "queued" });
    expect(value(ledger.enqueue(JSON.stringify(input), identity(), now))).toBe(queued);
    const started = ledger.startNext(identity(), now)!;
    expect(started.receipt).toMatchObject({ state: "pending", reason: "started" });
    expect(value(ledger.enqueue(input, identity(), now))).toBe(started.receipt);
    expect(ledger.startNext(identity(), now)).toBeNull();
    const completed = value(ledger.complete(receipt(1, { state: "accepted", reason: "completed" }, 2)));
    expect(value(ledger.enqueue(input, identity({ sequence: 2 }), now + 5000))).toBe(completed);
    expect(ledger.startNext(identity({ sequence: 2 }), now)).toBeNull();
  });

  it.each([
    (i: ReturnType<typeof intent>) => ({ ...i, action: { kind: "send", text: "different" } }),
    (i: ReturnType<typeof intent>) => ({ ...i, startDeadline: i.startDeadline + 1 }),
    (i: ReturnType<typeof intent>) => ({ ...i, seen: { ...i.seen, sequence: 2 } }),
  ])("refuses an operation id with another body and preserves its real receipt", (change) => {
    const ledger = new IntentLedger(identity());
    const original = value(ledger.enqueue(intent(), identity(), now));
    expect(value(ledger.enqueue(change(intent()), identity(), now))).toMatchObject({ state: "refused", reason: "operation_conflict" });
    expect(value(ledger.enqueue(intent(), identity(), now))).toBe(original);
    finish(ledger, 1);
    expect(ledger.startNext(identity(), now)).toBeNull();
  });

  it("canonicalizes key order without changing action whitespace", () => {
    const ledger = new IntentLedger(identity());
    const i = intent();
    const first = value(ledger.enqueue(i, identity(), now));
    expect(value(ledger.enqueue({ action: { text: "hello", kind: "send" }, seen: i.seen, startDeadline: i.startDeadline, operationId: 1, kind: "intent" }, identity(), now))).toBe(first);
    expect(value(ledger.enqueue(intent(1, { kind: "send", text: "hello " }), identity(), now))).toMatchObject({ state: "refused", reason: "operation_conflict" });
  });

  it("refuses replay after count eviction as unknown and never runs the old or skipped id", () => {
    const ledger = new IntentLedger(identity());
    for (let id = 2; id <= LIMITS.retainedReceipts + 2; id++) {
      value(ledger.enqueue(intent(id), identity(), now)); finish(ledger, id);
    }
    expect(ledger.retained).toBe(LIMITS.retainedReceipts);
    expect(ledger.highWater).toBe(LIMITS.retainedReceipts + 2);
    for (const id of [1, 2]) {
      expect(value(ledger.enqueue(intent(id), identity(), now))).toMatchObject({ state: "unknown", reason: "evicted" });
      expect(value(ledger.enqueue(intent(id, { kind: "send", text: "changed after eviction" }), identity(), now))).toMatchObject({ state: "unknown", reason: "evicted" });
    }
    expect(ledger.queued).toBe(0);
    expect(ledger.startNext(identity(), now)).toBeNull();
  });

  it("bounds retained bodies by bytes as well as receipt count", () => {
    const ledger = new IntentLedger(identity());
    for (let id = 1; id <= 20; id++) {
      value(ledger.enqueue(intent(id, { kind: "draft", text: "x".repeat(LIMITS.draftBytes) }), identity(), now)); finish(ledger, id);
      expect(ledger.retainedBytes).toBeLessThanOrEqual(LIMITS.retainedBytes);
    }
    expect(ledger.retained).toBeLessThan(20);
    expect(value(ledger.enqueue(intent(1, { kind: "draft", text: "x".repeat(LIMITS.draftBytes) }), identity(), now))).toMatchObject({ state: "unknown", reason: "evicted" });
    expect(ledger.startNext(identity(), now)).toBeNull();
  });

  it("bounds queue count, including replay of a queue refusal", () => {
    const ledger = new IntentLedger(identity());
    for (let id = 1; id <= LIMITS.queuedIntents; id++) expect(value(ledger.enqueue(intent(id), identity(), now)).state).toBe("pending");
    const refused = value(ledger.enqueue(intent(LIMITS.queuedIntents + 1), identity(), now));
    expect(refused).toMatchObject({ state: "refused", reason: "queue_full" });
    expect(ledger.queued).toBe(LIMITS.queuedIntents);
    finish(ledger, 1);
    expect(value(ledger.enqueue(intent(LIMITS.queuedIntents + 1), identity(), now))).toBe(refused);
  });

  it("bounds queue bytes without evicting queued or started receipts", () => {
    const ledger = new IntentLedger(identity());
    const body = (id: number) => intent(id, { kind: "draft", text: "x".repeat(LIMITS.draftBytes) });
    const first = value(ledger.enqueue(body(1), identity(), now));
    for (let id = 2; id <= LIMITS.queuedIntents + 5; id++) ledger.enqueue(body(id), identity(), now);
    expect(ledger.queued).toBeLessThan(LIMITS.queuedIntents);
    expect(ledger.queuedBytes).toBeLessThanOrEqual(LIMITS.queuedBytes);
    expect(ledger.retainedBytes).toBeLessThanOrEqual(LIMITS.retainedBytes);
    expect(value(ledger.enqueue(body(1), identity(), now))).toBe(first);
    expect(ledger.startNext(identity(), now)?.intent.operationId).toBe(1);
    for (let id = 40; id <= 60; id++) ledger.enqueue(body(id), identity(), now);
    expect(value(ledger.enqueue(body(1), identity(), now))).toMatchObject({ state: "pending", reason: "started" });
  });

  it.each([
    [identity(), now + 1000, "expired"], [identity({ scopeGeneration: 2 }), now, "stale_scope"],
    [identity({ ownerEpoch: 2 }), now, "stale_owner"], [identity({ displayGeneration: 2 }), now, "stale_display"],
    [identity({ target: panel }), now, "wrong_target"], [identity({ sequence: 2 }), now, "stale_sequence"],
  ] as const)("refuses queued work before starting when its context changed: %j", (current, at, reason) => {
    const ledger = new IntentLedger(identity());
    value(ledger.enqueue(intent(), identity(), now));
    expect(ledger.startNext(current, at)).toBeNull();
    expect(value(ledger.enqueue(intent(), identity(), now))).toMatchObject({ state: "refused", reason });
  });

  it("records an expired refusal so extending its deadline cannot resurrect the id", () => {
    const ledger = new IntentLedger(identity());
    const expired = value(ledger.enqueue(intent(), identity(), now + 1000));
    expect(expired).toMatchObject({ state: "refused", reason: "expired" });
    expect(value(ledger.enqueue(intent(), identity(), now))).toBe(expired);
    expect(value(ledger.enqueue({ ...intent(), startDeadline: now + 2000 }, identity(), now))).toMatchObject({ state: "refused", reason: "operation_conflict" });
    expect(ledger.startNext(identity(), now)).toBeNull();
  });

  it("serializes one target, and a timeout after start is unknown until reconciled", () => {
    const ledger = new IntentLedger(identity());
    value(ledger.enqueue(intent(), identity(), now)); value(ledger.enqueue(intent(2), identity(), now));
    expect(ledger.startNext(identity(), now)?.intent.operationId).toBe(1);
    const unknown = ledger.timeout();
    expect(unknown).toMatchObject({ state: "unknown", reason: "owner_timeout" });
    expect(value(ledger.enqueue(intent(), identity(), now + 5000))).toBe(unknown);
    expect(ledger.startNext(identity(), now)).toBeNull();
    expect(ledger.complete(receipt(2)).ok).toBe(false);
    expect(ledger.complete(receipt(1, { state: "pending", reason: "started" })).ok).toBe(false);
    expect(ledger.complete({ ...receipt(), identity: identity({ ownerEpoch: 2 }) })).toEqual({ ok: false, reason: "stale_owner" });
    value(ledger.complete(receipt(1, { state: "unknown", reason: "outcome_unknown" })));
    expect(ledger.startNext(identity(), now)).toBeNull();
    value(ledger.complete(receipt()));
    expect(ledger.startNext(identity(), now)?.intent.operationId).toBe(2);
  });

  it("does not treat a malformed or wrong-generation envelope as a reservation", () => {
    const ledger = new IntentLedger(identity());
    expect(ledger.enqueue({ ...intent(), action: { kind: "dispatch" } }, identity(), now).ok).toBe(false);
    expect(ledger.enqueue({ ...intent(), seen: identity({ ownerEpoch: 2 }) }, identity(), now)).toEqual({ ok: false, reason: "stale_owner" });
    expect(ledger.highWater).toBe(0);
    expect(ledger.queued).toBe(0);
  });

  it("rejects far-future and future-snapshot mutations before queuing", () => {
    const ledger = new IntentLedger(identity());
    expect(value(ledger.enqueue({ ...intent(), startDeadline: now + LIMITS.startWindowMs + 1 }, identity(), now))).toMatchObject({ state: "refused", reason: "deadline_too_far" });
    expect(value(ledger.enqueue({ ...intent(2), seen: identity({ sequence: 2 }) }, identity(), now))).toMatchObject({ state: "refused", reason: "sequence_gap" });
    expect(ledger.queued).toBe(0);
  });

  it("refuses completion regression, replacement and a receipt before start", () => {
    const ledger = new IntentLedger(identity());
    value(ledger.enqueue(intent(), identity(), now));
    expect(ledger.complete(receipt())).toEqual({ ok: false, reason: "not_available" });
    ledger.startNext(identity(), now);
    value(ledger.complete(receipt(1, { state: "unknown", reason: "outcome_unknown" }, 3)));
    expect(ledger.complete(receipt(1, { state: "accepted", reason: "completed" }, 2))).toEqual({ ok: false, reason: "stale_sequence" });
    const confirmed = value(ledger.complete(receipt(1, { state: "accepted", reason: "completed" }, 3)));
    expect(ledger.complete(receipt(1, { state: "refused", reason: "not_available" }, 3))).toEqual({ ok: false, reason: "not_available" });
    expect(value(ledger.enqueue(intent(), identity({ sequence: 3 }), now))).toBe(confirmed);
  });
});

// Item 265b: the rows main draws are built only from ids that pass `carriesId`, so it must read every id as the decoders do. Each shape an
// id can take: plain, an emoji (a surrogate pair is one character), at the limit and one byte over in UTF-8 (with an emoji's four bytes
// too), empty, and each way a surrogate can stand alone.
describe("an id the protocol carries", () => {
  const EMOJI = "\uD83D\uDE00";
  it.each([
    ["plain", "approval-r1", true],
    ["an emoji", `clarify-${EMOJI}`, true],
    ["at the limit", "a".repeat(LIMITS.idBytes), true],
    ["at the limit with an emoji last", `${"a".repeat(LIMITS.idBytes - 4)}${EMOJI}`, true],
    ["one byte over", "a".repeat(LIMITS.idBytes + 1), false],
    ["one byte over with an emoji last", `${"a".repeat(LIMITS.idBytes - 3)}${EMOJI}`, false],
    ["empty", "", false],
    ["a lone high surrogate", "clarify-\uD83D", false],
    ["a lone low surrogate", "clarify-\uDE00", false],
    ["a low surrogate before a high one", "\uDE00\uD83D", false],
  ])("reads an id that is %s as the decoders read it", (_shape, value, carried) => {
    expect(carriesId(value)).toBe(carried);
    for (const field of ["itemId", "requestId"] as const) {
      const action = { kind: "approval-response", ...reference, choiceId: "yes", [field]: value } as Action;
      expect(decodeIntent(intent(1, action)).ok, field).toBe(carried);
    }
  });
});
