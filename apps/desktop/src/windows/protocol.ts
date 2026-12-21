import { LIMITS, OWN_WORDS, PROTOCOL_VERSION, type Generation, type Intent, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity, type Target, type TerminalTarget } from "./types";
export * from "./types";

type ObjectValue = Record<string, unknown>;
class Invalid extends Error {
  constructor(readonly reason: Refusal) { super(reason); }
}
function refuse(reason: Refusal): never { throw new Invalid(reason); }
const encoder = new TextEncoder();
export function byteLength(text: string): number { return encoder.encode(text).length; }

function object(value: unknown, keys: readonly string[]): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) refuse("malformed");
  const o = value as ObjectValue;
  if (Object.keys(o).length !== keys.length || keys.some((key) => !Object.hasOwn(o, key))) refuse("malformed");
  return o;
}
function integer(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) refuse("malformed");
}
function text(value: unknown, max: number, nonempty = false): asserts value is string {
  if (typeof value !== "string" || (nonempty && value.length === 0)) refuse("malformed");
  if (value.length > max || byteLength(value) > max) refuse("too_large");
  // Rust strings cannot represent isolated surrogates, so both sides must reject them.
  for (const char of value) {
    const point = char.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) refuse("malformed");
  }
}
function id(value: unknown): void { text(value, LIMITS.idBytes, true); }
/** Whether `value` is an id the protocol carries: not empty, within `LIMITS.idBytes` in UTF-8, and with no lone surrogate, which a Rust
 *  string cannot hold (a surrogate pair, such as an emoji's, is one character and is carried). It is the decoders' own check (`id`), so a
 *  row built only from ids that pass it is never refused for one of them, where one such id would refuse the whole view it is in. */
export function carriesId(value: string): boolean {
  try {
    id(value);
    return true;
  } catch (error) {
    if (error instanceof Invalid) return false;
    throw error;
  }
}
function choice(value: unknown, options: readonly unknown[]): void {
  if (!options.includes(value)) refuse("malformed");
}
function array(value: unknown, max: number): asserts value is unknown[] {
  if (!Array.isArray(value)) refuse("malformed");
  if (value.length > max) refuse("too_large");
}

// Clone plain JSON before using it. This refuses accessors, callbacks and excessive work as well as
// detaching and freezing the result so a caller cannot change a body after its id has been reserved.
function jsonCopy(input: unknown, maxBytes: number): unknown {
  let budget = LIMITS.nodes;
  let strings = 0;
  function copy(value: unknown, depth: number): unknown {
    if (--budget < 0 || depth > LIMITS.depth) refuse("too_large");
    if (typeof value === "string") {
      if (value.length > maxBytes) refuse("too_large");
      strings += byteLength(value);
      if (strings > maxBytes) refuse("too_large");
      return value;
    }
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (!value || typeof value !== "object") refuse("malformed");
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value)) {
      array(value, LIMITS.arrayItems);
      if (Reflect.ownKeys(value).length !== value.length + 1) refuse("malformed");
      const result: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
        if (!descriptor || !Object.hasOwn(descriptor, "value")) refuse("malformed");
        result.push(copy(descriptor.value, depth + 1));
      }
      return Object.freeze(result);
    }
    if (prototype !== Object.prototype && prototype !== null) refuse("malformed");
    const keys = Reflect.ownKeys(value);
    if (keys.length > LIMITS.fields) refuse("too_large");
    if (keys.some((key) => typeof key !== "string")) refuse("malformed");
    const result: ObjectValue = Object.create(null);
    for (const key of (keys as string[]).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
      if (key.length > LIMITS.idBytes || byteLength(key) > LIMITS.idBytes) refuse("too_large");
      strings += byteLength(key);
      if (strings > maxBytes) refuse("too_large");
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) refuse("malformed");
      result[key] = copy(descriptor.value, depth + 1);
    }
    return Object.freeze(result);
  }
  let parsed = input;
  if (typeof input === "string") {
    if (input.length > maxBytes || byteLength(input) > maxBytes) refuse("too_large");
    parsed = JSON.parse(input);
  }
  const result = copy(parsed, 0);
  if (byteLength(JSON.stringify(result)) > maxBytes) refuse("too_large");
  return result;
}
function decode<T>(input: unknown, max: number, validate: (value: unknown) => void): Result<T> {
  try {
    const value = jsonCopy(input, max);
    validate(value);
    return { ok: true, value: value as T };
  } catch (error) {
    return { ok: false, reason: error instanceof Invalid ? error.reason : "malformed" };
  }
}

function target(value: unknown): void {
  const kind = (value as ObjectValue | null)?.kind;
  switch (kind) {
    case "lane": id(object(value, ["kind", "laneId"]).laneId); break;
    case "session-terminal": id(object(value, ["kind", "sessionId"]).sessionId); break;
    case "panel-pane": {
      const o = object(value, ["kind", "tabId", "paneId"]);
      integer(o.tabId); integer(o.paneId); break;
    }
    default: refuse("malformed");
  }
}
function identity(value: unknown): asserts value is SnapshotIdentity {
  const o = object(value, ["version", "ownerEpoch", "scopeGeneration", "target", "displayGeneration", "sequence"]);
  if (o.version !== PROTOCOL_VERSION) refuse("unsupported_version");
  integer(o.ownerEpoch); integer(o.scopeGeneration); integer(o.displayGeneration); integer(o.sequence);
  target(o.target);
}
const panes = ["diff", "preview", "tests", "files"];
function askReference(o: ObjectValue): void {
  id(o.itemId); id(o.requestId); id(o.renderReceipt); integer(o.presentationVersion);
}
function optionsList(value: unknown): void {
  array(value, LIMITS.options);
  if (value.length === 0) refuse("malformed");
  const ids = new Set<unknown>();
  for (const option of value) {
    const p = object(option, ["id", "label"]);
    id(p.id); text(p.label, LIMITS.labelBytes, true);
    if (ids.has(p.id)) refuse("malformed");
    ids.add(p.id);
  }
}
function uniqueChoiceIds(value: unknown, min: number): string[] {
  array(value, LIMITS.options);
  if (value.length < min) refuse("malformed");
  const ids = new Set<string>();
  for (const entry of value) {
    id(entry);
    const s = entry as string;
    if (ids.has(s)) refuse("malformed");
    ids.add(s);
  }
  return value as string[];
}
function item(value: unknown): void {
  if ((value as ObjectValue | null)?.kind === "text") {
    const o = object(value, ["kind", "itemId", "text"]);
    id(o.itemId); text(o.text, LIMITS.textBytes); return;
  }
  const has = (key: string) => !!value && typeof value === "object" && Object.hasOwn(value, key);
  const hasMulti = has("multi");
  const hasQuestions = has("questions");
  if (hasMulti && hasQuestions) refuse("malformed");
  const keys = ["kind", "askKind", "itemId", "requestId", "renderReceipt", "presentationVersion", "title", "exactAction", "options", "state", ...(hasMulti ? ["multi"] : []), ...(hasQuestions ? ["questions"] : [])];
  const o = object(value, keys);
  choice(o.kind, ["ask"]); choice(o.askKind, ["approval", "clarification"]); askReference(o);
  text(o.title, LIMITS.labelBytes); text(o.exactAction, LIMITS.askBytes);
  choice(o.state, ["open", "pending", "settled"]);
  optionsList(o.options);
  if (hasMulti) {
    if (o.askKind !== "clarification" || o.state === "settled" || o.multi !== true) refuse("malformed");
  }
  if (hasQuestions) {
    if (o.askKind !== "clarification" || o.state === "settled") refuse("malformed");
    array(o.questions, LIMITS.questions);
    if (o.questions.length < 2) refuse("malformed");
    const qids = new Set<unknown>();
    for (const q of o.questions) {
      const pq = object(q, ["id", "question", "multi", "options"]);
      id(pq.id);
      if (qids.has(pq.id)) refuse("malformed");
      qids.add(pq.id);
      text(pq.question, LIMITS.textBytes);
      choice(pq.multi, [true, false]);
      optionsList(pq.options);
    }
  }
}
function chunk(o: ObjectValue, field: "text" | "data", max: number): void {
  text(o[field], max); integer(o.offset, 0, LIMITS.viewBytes); integer(o.totalBytes, 0, LIMITS.viewBytes);
  if (o.offset + byteLength(o[field]) > o.totalBytes) refuse("malformed");
}
function dimensions(o: ObjectValue): void {
  integer(o.columns, 1, LIMITS.dimension); integer(o.rows, 1, LIMITS.dimension);
}
const fileStates = ["clean", "dirty", "busy", "saved"];
const fileErrors = ["too_large", "path_refused", "not_a_lane", "already_exists", "untracked", "not_editable", "write_unsupported", "unwritten"];
function pane(value: unknown): void {
  const o = object(value, ["kind", "pane", "resourceId", "offset", "hasMore", "text", "frame", "entries"]);
  choice(o.pane, panes); id(o.resourceId); integer(o.offset, 0, LIMITS.viewBytes);
  choice(o.hasMore, [true, false]); text(o.text, LIMITS.textBytes);
  if (o.frame !== null) text(o.frame, LIMITS.labelBytes, true);
  array(o.entries, LIMITS.items);
  const ids = new Set<unknown>();
  for (const entry of o.entries) {
    const p = object(entry, ["id", "label"]);
    id(p.id); text(p.label, LIMITS.labelBytes, true);
    if (ids.has(p.id)) refuse("malformed");
    ids.add(p.id);
  }
}
function file(value: unknown): void {
  const o = object(value, ["kind", "bufferId", "bufferVersion", "offset", "totalBytes", "text", "path", "editable", "cut", "state", "conflict", "error"]);
  id(o.bufferId); integer(o.bufferVersion); chunk(o, "text", LIMITS.fileChunkBytes);
  text(o.path, LIMITS.labelBytes, true); choice(o.editable, [true, false]); choice(o.cut, [true, false]); choice(o.state, fileStates);
  if (o.conflict !== null) id(o.conflict);
  if (o.error !== null) choice(o.error, fileErrors);
}
function view(value: unknown, assigned: Target): void {
  const kind = (value as ObjectValue | null)?.kind;
  if ((kind === "terminal") !== (assigned.kind !== "lane")) refuse("wrong_target");
  switch (kind) {
    case "lane": {
      // `side` is the pane beside the lane (item 163h): absent when main publishes none, and when there it is a pane page or a file, never
      // another lane view and never null, so a view has one way to say it has no pane
      // `turn` is the core's number of the turn the lane runs (item 221f): absent when none runs or main knows none, never null
      const has = (key: string) => !!value && typeof value === "object" && Object.hasOwn(value, key);
      const o = object(value, ["kind", "title", "draft", "offset", "hasMore", "items", ...(has("side") ? ["side"] : []), ...(has("turn") ? ["turn"] : [])]);
      if (has("turn")) integer(o.turn);
      text(o.title, LIMITS.labelBytes); text(o.draft, LIMITS.draftBytes); integer(o.offset, 0, LIMITS.viewBytes);
      choice(o.hasMore, [true, false]); array(o.items, LIMITS.items); o.items.forEach(item);
      const ids = o.items.map((i) => (i as ObjectValue).itemId);
      if (new Set(ids).size !== ids.length) refuse("malformed");
      if (Object.hasOwn(o, "side")) {
        const side = (o.side as ObjectValue | null)?.kind;
        if (side === "pane") pane(o.side); else if (side === "file") file(o.side); else refuse("malformed");
      }
      break;
    }
    case "pane": pane(value); break;
    case "file": file(value); break;
    case "terminal": {
      const o = object(value, ["kind", "offset", "totalBytes", "data", "columns", "rows"]);
      chunk(o, "data", LIMITS.terminalBatchBytes); dimensions(o); break;
    }
    default: refuse("malformed");
  }
}
export function decodeSnapshot(input: unknown): Result<Snapshot> {
  return decode(input, LIMITS.snapshotBytes, (value) => {
    const o = object(value, ["kind", "identity", "view"]);
    choice(o.kind, ["snapshot"]); identity(o.identity); view(o.view, o.identity.target);
  });
}
function action(value: unknown, assigned: Target): void {
  const kind = (value as ObjectValue | null)?.kind;
  if (kind === "focus" || kind === "return") { object(value, ["kind"]); return; }
  if (kind === "terminal-input" || kind === "terminal-resize" || kind === "terminal-delivered") {
    if (assigned.kind === "lane") refuse("wrong_target");
    if (kind === "terminal-input") {
      const o = object(value, ["kind", "generation", "data"]);
      integer(o.generation); text(o.data, LIMITS.terminalBatchBytes, true);
    } else if (kind === "terminal-resize") {
      const o = object(value, ["kind", "generation", "columns", "rows"]);
      integer(o.generation); dimensions(o);
    } else object(value, ["kind"]);
    return;
  }
  if (assigned.kind !== "lane") refuse("wrong_target");
  switch (kind) {
    case "draft": case "send": text(object(value, ["kind", "text"]).text, LIMITS.draftBytes, kind === "send"); break;
    // a Stop names the turn the window was shown running (item 221f), or none for a lane whose runtime numbers no turns
    case "interrupt": {
      const named = !!value && typeof value === "object" && Object.hasOwn(value, "turn");
      const o = object(value, named ? ["kind", "turn"] : ["kind"]);
      if (named) integer(o.turn);
      break;
    }
    case "pane-read": {
      const o = object(value, ["kind", "pane", "resourceId", "offset"]);
      choice(o.pane, panes); id(o.resourceId); integer(o.offset, 0, LIMITS.viewBytes); break;
    }
    case "file-edit": {
      const o = object(value, ["kind", "bufferId", "bufferVersion", "offset", "totalBytes", "text"]);
      id(o.bufferId); integer(o.bufferVersion); chunk(o, "text", LIMITS.fileChunkBytes); break;
    }
    case "file-save": case "file-reload": case "file-close": case "file-discard": {
      const o = object(value, kind === "file-save" ? ["kind", "bufferId", "bufferVersion", "conflict"] : ["kind", "bufferId", "bufferVersion"]);
      id(o.bufferId); integer(o.bufferVersion);
      if (kind === "file-save") choice(o.conflict, ["check", "overwrite"]);
      break;
    }
    case "preview-reload": id(object(value, ["kind", "resourceId"]).resourceId); break;
    case "approval-response": {
      const o = object(value, ["kind", "itemId", "requestId", "renderReceipt", "presentationVersion", "choiceId"]);
      askReference(o); id(o.choiceId);
      break;
    }
    case "clarification-response": {
      const has = (key: string) => !!value && typeof value === "object" && Object.hasOwn(value, key);
      const base = ["kind", "itemId", "requestId", "renderReceipt", "presentationVersion"];
      const variants = Number(has("choiceId")) + Number(has("choiceIds")) + Number(has("answers"));
      if (variants !== 1) refuse("malformed");
      if (has("choiceId")) {
        // single-pick question (item 265), kept backward-compatible
        const o = object(value, [...base, "choiceId", "text"]);
        askReference(o); id(o.choiceId); text(o.text, LIMITS.draftBytes);
      } else if (has("choiceIds")) {
        // multi-pick question (item 265b): unique choice ids and free text only when "other" is selected
        const o = object(value, [...base, "choiceIds", "text"]);
        askReference(o);
        const picked = uniqueChoiceIds(o.choiceIds, 1);
        text(o.text, LIMITS.draftBytes);
        const hasOther = picked.includes(OWN_WORDS);
        if (!hasOther && o.text !== "") refuse("malformed");
        if (hasOther && o.text.trim() === "") refuse("malformed");
      } else {
        // multi-question interview (item 265b): bounded per-question entries, each with unique ids and text only for "other"
        const o = object(value, [...base, "answers"]);
        askReference(o);
        array(o.answers, LIMITS.questions);
        if (o.answers.length === 0) refuse("malformed");
        const qids = new Set<unknown>();
        for (const entry of o.answers) {
          const e = object(entry, ["questionId", "choiceIds", "text"]);
          id(e.questionId);
          if (qids.has(e.questionId)) refuse("malformed");
          qids.add(e.questionId);
          const picked = uniqueChoiceIds(e.choiceIds, 0);
          text(e.text, LIMITS.draftBytes);
          const hasOther = picked.includes(OWN_WORDS);
          if (!hasOther && e.text !== "") refuse("malformed");
          if (hasOther && e.text.trim() === "") refuse("malformed");
        }
      }
      break;
    }
    default: refuse("malformed");
  }
}
export function decodeIntent(input: unknown): Result<Intent> {
  return decode(input, LIMITS.intentBytes, (value) => {
    const o = object(value, ["kind", "operationId", "startDeadline", "seen", "action"]);
    choice(o.kind, ["intent"]); integer(o.operationId); integer(o.startDeadline); identity(o.seen); action(o.action, o.seen.target);
  });
}
const refusals: readonly Refusal[] = ["malformed", "unsupported_version", "too_large", "stale_owner", "stale_scope", "wrong_target", "stale_display", "stale_sequence", "sequence_gap", "snapshot_required", "expired", "deadline_too_far", "operation_conflict", "queue_full", "not_available"];
// The shell's masked command rejections are plain strings: only one of these closed names may reach a view.
export function isRefusal(input: unknown): input is Refusal {
  return typeof input === "string" && (refusals as readonly string[]).includes(input);
}
// A target the shell assigned to a window, checked by the same rules as the one inside a snapshot or an intent.
export function decodeTarget(input: unknown): Result<Target> {
  return decode(input, LIMITS.labelBytes, target);
}
export function decodeReceipt(input: unknown): Result<Receipt> {
  return decode(input, LIMITS.receiptBytes, (value) => {
    const o = object(value, ["kind", "operationId", "identity", "state", "reason"]);
    choice(o.kind, ["receipt"]); integer(o.operationId); identity(o.identity);
    switch (o.state) {
      case "accepted": choice(o.reason, ["completed"]); break;
      case "refused": choice(o.reason, refusals); break;
      case "pending": choice(o.reason, ["queued", "started"]); break;
      case "unknown": choice(o.reason, ["evicted", "owner_timeout", "outcome_unknown"]); break;
      default: refuse("malformed");
    }
  });
}

/** A target that is a terminal, of either kind: what the terminal binding carries and a terminal's window shows. */
export function isTerminalTarget(target: Target): target is TerminalTarget {
  return target.kind !== "lane";
}
export function sameTarget(a: Target, b: Target): boolean {
  return a.kind === "lane" ? b.kind === "lane" && a.laneId === b.laneId
    : a.kind === "session-terminal" ? b.kind === "session-terminal" && a.sessionId === b.sessionId
      : b.kind === "panel-pane" && a.tabId === b.tabId && a.paneId === b.paneId;
}
export function generationRefusal(seen: Generation, current: Generation): Refusal | null {
  if (seen.version !== current.version) return "unsupported_version";
  if (seen.ownerEpoch !== current.ownerEpoch) return "stale_owner";
  if (seen.scopeGeneration !== current.scopeGeneration) return "stale_scope";
  if (!sameTarget(seen.target, current.target)) return "wrong_target";
  if (seen.displayGeneration !== current.displayGeneration) return "stale_display";
  return null;
}
export function startRefusal(intent: Intent, current: SnapshotIdentity, now: number): Refusal | null {
  const generation = generationRefusal(intent.seen, current);
  if (generation) return generation;
  // A lane is acted on as the screen the person saw, so an older sequence is stale. A terminal's screen moves with its program, not
  // with the person, and its intents name their own stream (types.ts), so only a sequence from the future is refused for one.
  if (intent.seen.sequence > current.sequence) return "sequence_gap";
  if (intent.seen.sequence < current.sequence && intent.seen.target.kind === "lane") return "stale_sequence";
  if (!Number.isSafeInteger(now) || now < 0) return "malformed";
  if (intent.startDeadline <= now) return "expired";
  if (intent.startDeadline - now > LIMITS.startWindowMs) return "deadline_too_far";
  return null;
}

// The shell supplies the assignment. No incoming snapshot can promote itself into a new generation.
export class SnapshotCursor {
  readonly #assigned: Generation;
  #sequence = 0;
  #floor = 0;
  #ready = false;
  constructor(assigned: Generation) {
    this.#assigned = { ...assigned, target: { ...assigned.target } };
  }
  get ready(): boolean { return this.#ready; }
  disconnect(): void { this.#ready = false; }
  receive(input: unknown, source: "fresh" | "update" | "page"): Result<Snapshot> {
    const decoded = decodeSnapshot(input);
    if (!decoded.ok) return decoded;
    const next = decoded.value.identity;
    const reason = generationRefusal(next, this.#assigned);
    if (reason) return { ok: false, reason };
    if (source === "page") {
      if (!this.#ready) return { ok: false, reason: "snapshot_required" };
      return next.sequence === this.#sequence ? decoded : { ok: false, reason: "stale_sequence" };
    }
    if (next.sequence <= this.#sequence) return { ok: false, reason: "stale_sequence" };
    if (source === "update" && !this.#ready) {
      this.#floor = Math.max(this.#floor, next.sequence);
      return { ok: false, reason: "snapshot_required" };
    }
    if (source === "update" && next.sequence !== this.#sequence + 1) {
      this.#floor = Math.max(this.#floor, next.sequence);
      this.#ready = false;
      return { ok: false, reason: "sequence_gap" };
    }
    if (next.sequence < this.#floor) return { ok: false, reason: "sequence_gap" };
    this.#sequence = next.sequence;
    this.#ready = true;
    return decoded;
  }
}
